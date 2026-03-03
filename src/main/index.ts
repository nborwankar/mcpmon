// src/main/index.ts — Electron main process entry point for mcpmon
//
// Initializes the SQLite database, creates watchers and the diagnosis
// pipeline, wires everything together via IPC, and manages the
// application lifecycle.

import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';

import {
  initDatabase,
  insertEvent,
  getEvents,
  insertDiagnosis,
  insertFeedback,
  insertFrozenWindow,
  insertSummary,
  pruneOldEvents,
} from './db';
import { FileWatcher } from './watchers/file-watcher';
import { SystemLogWatcher } from './watchers/system-log-watcher';
import { DiagnosisPipeline } from './llm/diagnosis-pipeline';
import { OllamaClient } from './llm/ollama-client';
import { RetentionManager } from './retention';
import type { McpEvent, EventFilter, ServerHealth } from '../shared/types';

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

let mainWindow: BrowserWindow | null = null;
let fileWatcher: FileWatcher | null = null;
let systemLogWatcher: SystemLogWatcher | null = null;
let retentionManager: RetentionManager | null = null;
let pipeline: DiagnosisPipeline | null = null;

// ---------------------------------------------------------------------------
// Window creation
// ---------------------------------------------------------------------------

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

// ---------------------------------------------------------------------------
// Event handling callback shared by both watchers
// ---------------------------------------------------------------------------

/**
 * Common handler invoked for every parsed event from file or system log watchers.
 *
 * 1. Persist the event to SQLite
 * 2. Forward to the renderer via IPC
 * 3. Kick off diagnosis for non-routine events
 */
function handleEvent(event: McpEvent): void {
  // 1. Store in database — sets event.id from the returned row id
  const id = insertEvent(event);
  event.id = id;

  // 2. Send to renderer
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('mcp-event', event);
  }

  // 3. Diagnose non-routine events asynchronously
  if (
    pipeline &&
    (event.severity === 'notable' ||
      event.severity === 'error' ||
      event.severity === 'crash')
  ) {
    pipeline.diagnose(event).catch((err) => {
      console.error('[mcpmon] Diagnosis failed:', err);
    });
  }
}

// ---------------------------------------------------------------------------
// IPC handler: compute server health from recent events
// ---------------------------------------------------------------------------

function computeServerStatus(): ServerHealth[] {
  // Get events from the last 5 minutes for status computation
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const recentEvents = getEvents({ since: fiveMinAgo, limit: 5000 });

  // Also get recent errors (last hour) for error_count
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const hourEvents = getEvents({ since: oneHourAgo, limit: 10000 });

  // Group by server_name
  const servers = new Map<
    string,
    {
      lastEvent: McpEvent | null;
      errorCount: number;
      totalMessages: number;
      firstSeen: string;
    }
  >();

  // Process the hour window for error counts and totals
  for (const evt of hourEvents) {
    let entry = servers.get(evt.server_name);
    if (!entry) {
      entry = { lastEvent: null, errorCount: 0, totalMessages: 0, firstSeen: evt.timestamp };
      servers.set(evt.server_name, entry);
    }
    entry.totalMessages++;
    if (evt.severity === 'error' || evt.severity === 'crash') {
      entry.errorCount++;
    }
    // Track latest event
    if (!entry.lastEvent || evt.timestamp > entry.lastEvent.timestamp) {
      entry.lastEvent = evt;
    }
    // Track earliest seen
    if (evt.timestamp < entry.firstSeen) {
      entry.firstSeen = evt.timestamp;
    }
  }

  const now = Date.now();
  const result: ServerHealth[] = [];

  for (const [serverName, entry] of servers) {
    const lastEventTime = entry.lastEvent
      ? new Date(entry.lastEvent.timestamp).getTime()
      : now;

    // Determine status: if last event was >5 minutes ago → unknown,
    // if last event was a disconnect/crash → down, otherwise → up
    let status: ServerHealth['status'] = 'up';
    if (now - lastEventTime > 5 * 60 * 1000) {
      status = 'unknown';
    } else if (
      entry.lastEvent &&
      (entry.lastEvent.event_type === 'disconnect' ||
        entry.lastEvent.event_type === 'transport_close' ||
        entry.lastEvent.event_type === 'crash' ||
        entry.lastEvent.severity === 'crash')
    ) {
      status = 'down';
    }

    const uptimeSeconds = Math.floor((now - new Date(entry.firstSeen).getTime()) / 1000);

    result.push({
      server_name: serverName,
      status,
      last_event_at: entry.lastEvent?.timestamp ?? new Date().toISOString(),
      uptime_seconds: uptimeSeconds,
      error_count: entry.errorCount,
      total_messages: entry.totalMessages,
    });
  }

  return result;
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

function bootstrap(): void {
  // 1. Initialize SQLite database
  initDatabase();

  // 2. Create OllamaClient with default config
  const ollamaClient = new OllamaClient();

  // 3. Create DiagnosisPipeline with OllamaClient and insertDiagnosis from db.ts
  pipeline = new DiagnosisPipeline(ollamaClient, insertDiagnosis);

  // 4. Wire pipeline events → renderer
  pipeline.on('triage', (diagnosis) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mcp-diagnosis', diagnosis);
    }
  });

  pipeline.on('deep-analysis', (diagnosis) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mcp-diagnosis', diagnosis);
    }
  });

  pipeline.on('error', (err) => {
    console.error('[mcpmon] Pipeline error:', err);
  });

  // 5. Create FileWatcher
  fileWatcher = new FileWatcher({ onEvent: handleEvent });

  // 6. Create SystemLogWatcher
  systemLogWatcher = new SystemLogWatcher(handleEvent);

  // 7. Create RetentionManager with injected db functions
  retentionManager = new RetentionManager({
    pruneOldEvents,
    insertFrozenWindow,
    getEvents,
    insertSummary,
  });

  // Wire retention events
  retentionManager.on('frozen', (frozenWindow) => {
    console.log('[mcpmon] Frozen window created:', frozenWindow.id);
  });

  retentionManager.on('pruned', (result) => {
    console.log(
      `[mcpmon] Pruned ${result.deletedEvents} events, ${result.deletedWindows} windows`
    );
  });

  retentionManager.on('error', (err) => {
    console.error('[mcpmon] Retention error:', err);
  });

  // 8. Register ipcMain handlers
  ipcMain.handle('get-events', (_event, filter?: EventFilter) => {
    return getEvents(filter);
  });

  ipcMain.handle('get-server-status', () => {
    return computeServerStatus();
  });

  ipcMain.handle(
    'submit-feedback',
    (_event, diagnosisId: number, helpful: boolean, note?: string) => {
      insertFeedback({
        diagnosis_id: diagnosisId,
        helpful,
        user_note: note,
      });
    }
  );

  // 9. Start everything
  fileWatcher.start();
  systemLogWatcher.start();
  retentionManager.start();

  console.log('[mcpmon] All subsystems started.');
}

// ---------------------------------------------------------------------------
// App lifecycle
// ---------------------------------------------------------------------------

app.whenReady().then(() => {
  createWindow();
  bootstrap();
});

app.on('window-all-closed', () => {
  // Stop all subsystems
  fileWatcher?.stop();
  systemLogWatcher?.stop();
  retentionManager?.stop();

  console.log('[mcpmon] All subsystems stopped.');

  app.quit();
});
