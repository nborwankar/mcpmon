# mcpmon Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a local macOS Electron app that monitors MCP traffic from dual log sources (file + system), parses events, diagnoses issues via two-tier Ollama LLM pipeline, and displays results in a collapsible event stream UI.

**Architecture:** Electron main process handles log ingestion (chokidar + `log stream`), event parsing, SQLite storage, and Ollama API calls. React renderer shows event stream, server health, and diagnosis panels. IPC bridges main↔renderer.

**Tech Stack:** Electron, React, Tailwind CSS, shadcn/ui, TypeScript, chokidar, better-sqlite3, Ollama REST API, electron-builder.

**Design doc:** `docs/plans/2026-02-19-mcpmon-design.md`

---

## Phase 0: Electron + React Scaffold

### Task 0.1: Initialize Electron + React + TypeScript project

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `src/main/index.ts` (Electron main process entry)
- Create: `src/renderer/index.html`
- Create: `src/renderer/main.tsx` (React entry)
- Create: `src/renderer/App.tsx`
- Create: `electron-builder.yml`
- Create: `vite.config.ts` (for renderer bundling)

**Step 1: Initialize npm project and install dependencies**

```bash
cd /Users/nitin/Projects/github/mcpmon
npm init -y
npm install electron electron-builder --save-dev
npm install react react-dom
npm install -D @types/react @types/react-dom typescript vite @vitejs/plugin-react
npm install -D concurrently wait-on
```

**Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist",
    "rootDir": "src",
    "baseUrl": ".",
    "paths": {
      "@shared/*": ["src/shared/*"]
    }
  },
  "include": ["src/**/*"]
}
```

**Step 3: Create Electron main process entry**

`src/main/index.ts`:
```typescript
import { app, BrowserWindow } from 'electron';
import path from 'path';

let mainWindow: BrowserWindow | null = null;

function createWindow() {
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

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
```

`src/main/preload.ts`:
```typescript
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('mcpmon', {
  onEvent: (callback: (event: any) => void) =>
    ipcRenderer.on('mcp-event', (_e, data) => callback(data)),
  onDiagnosis: (callback: (diagnosis: any) => void) =>
    ipcRenderer.on('mcp-diagnosis', (_e, data) => callback(data)),
  onServerStatus: (callback: (status: any) => void) =>
    ipcRenderer.on('server-status', (_e, data) => callback(data)),
  getEvents: (filter?: any) => ipcRenderer.invoke('get-events', filter),
  getServerStatus: () => ipcRenderer.invoke('get-server-status'),
  submitFeedback: (diagnosisId: number, helpful: boolean, note?: string) =>
    ipcRenderer.invoke('submit-feedback', diagnosisId, helpful, note),
});
```

**Step 4: Create React renderer skeleton**

`src/renderer/index.html`:
```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>mcpmon</title>
</head>
<body>
  <div id="root"></div>
  <script type="module" src="/main.tsx"></script>
</body>
</html>
```

`src/renderer/main.tsx`:
```tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
```

`src/renderer/App.tsx`:
```tsx
import React from 'react';

export default function App() {
  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 p-4">
      <h1 className="text-2xl font-bold mb-4">mcpmon</h1>
      <p className="text-gray-400">MCP Traffic Monitor — starting up...</p>
    </div>
  );
}
```

**Step 5: Create vite config for renderer**

`vite.config.ts`:
```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: 'src/renderer',
  build: {
    outDir: '../../dist/renderer',
  },
});
```

**Step 6: Add npm scripts to package.json**

```json
{
  "scripts": {
    "dev:renderer": "vite --config vite.config.ts",
    "dev:main": "tsc -p tsconfig.main.json && electron dist/main/index.js",
    "dev": "concurrently \"npm run dev:renderer\" \"wait-on http://localhost:5173 && npm run dev:main\"",
    "build": "tsc && vite build --config vite.config.ts",
    "package": "npm run build && electron-builder"
  }
}
```

**Step 7: Verify Electron window launches with React content**

Run: `npm run dev`
Expected: Electron window opens showing "mcpmon — MCP Traffic Monitor — starting up..."

**Step 8: Commit**

```bash
git add -A
git commit -m "feat: scaffold Electron + React + TypeScript project"
```

---

### Task 0.2: Install and configure Tailwind CSS + shadcn/ui

**Files:**
- Create: `src/renderer/index.css` (Tailwind directives)
- Create: `tailwind.config.js`
- Create: `postcss.config.js`
- Modify: `package.json` (add tailwind deps)

**Step 1: Install Tailwind and shadcn/ui dependencies**

```bash
cd /Users/nitin/Projects/github/mcpmon
npm install -D tailwindcss postcss autoprefixer
npx tailwindcss init -p
npm install tailwindcss-animate class-variance-authority clsx tailwind-merge lucide-react
npm install @radix-ui/react-collapsible @radix-ui/react-tabs @radix-ui/react-tooltip
```

**Step 2: Configure tailwind.config.js**

Standard shadcn/ui-compatible config with dark mode, gray-950 palette.

**Step 3: Create index.css with Tailwind directives**

```css
@tailwind base;
@tailwind components;
@tailwind utilities;
```

**Step 4: Create utility function `src/renderer/lib/utils.ts`**

```typescript
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
```

**Step 5: Verify Tailwind classes render in Electron**

Run: `npm run dev`
Expected: Dark background (bg-gray-950), white text visible.

**Step 6: Commit**

```bash
git add -A
git commit -m "feat: add Tailwind CSS and shadcn/ui foundation"
```

---

## Phase 1: Shared Types + SQLite Schema

### Task 1.1: Define shared TypeScript types

**Files:**
- Create: `src/shared/types.ts`

**Step 1: Write type definitions**

```typescript
// src/shared/types.ts

export type EventSeverity = 'routine' | 'notable' | 'error' | 'crash';
export type LogSource = 'mcp_file' | 'system_log';
export type ServerStatus = 'up' | 'down' | 'unknown';

export interface McpEvent {
  id?: number;
  timestamp: string;          // ISO 8601
  source: LogSource;
  server_name: string;
  event_type: string;         // e.g. 'init', 'disconnect', 'transport_close', 'message'
  severity: EventSeverity;
  level: string;              // raw log level: info, error, warn, debug
  raw_message: string;
  json_rpc_data?: string;     // parsed JSON-RPC payload if present
  created_at?: string;
}

export interface Diagnosis {
  id?: number;
  event_id: number;
  tier: 'triage' | 'deep';
  model: string;
  severity: string;
  category: string;
  summary: string;
  root_cause?: string;
  evidence?: string;
  recommendation?: string;
  needs_deep: boolean;
  duration_ms: number;
  created_at?: string;
}

export interface Feedback {
  id?: number;
  diagnosis_id: number;
  helpful: boolean;
  user_note?: string;
  created_at?: string;
}

export interface ServerHealth {
  server_name: string;
  status: ServerStatus;
  last_event_at: string;
  uptime_seconds: number;
  error_count: number;
  total_messages: number;
}

export interface FrozenWindow {
  id?: number;
  trigger_event_id: number;
  start_time: string;
  end_time: string;
  raw_logs: string;           // full raw log text for the window
  source: LogSource;
  created_at?: string;
  expires_at?: string;
}

// IPC channel types
export interface McpMonAPI {
  onEvent: (callback: (event: McpEvent) => void) => void;
  onDiagnosis: (callback: (diagnosis: Diagnosis) => void) => void;
  onServerStatus: (callback: (status: ServerHealth[]) => void) => void;
  getEvents: (filter?: EventFilter) => Promise<McpEvent[]>;
  getServerStatus: () => Promise<ServerHealth[]>;
  submitFeedback: (diagnosisId: number, helpful: boolean, note?: string) => Promise<void>;
}

export interface EventFilter {
  severity?: EventSeverity[];
  server_name?: string;
  since?: string;
  limit?: number;
}
```

**Step 2: Commit**

```bash
git add src/shared/types.ts
git commit -m "feat: define shared TypeScript types for events, diagnoses, feedback"
```

---

### Task 1.2: Create SQLite schema and database module

**Files:**
- Create: `sql/schema.sql`
- Create: `src/main/db.ts`

**Step 1: Write SQL schema**

`sql/schema.sql`:
```sql
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('mcp_file', 'system_log')),
    server_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL CHECK(severity IN ('routine', 'notable', 'error', 'crash')),
    level TEXT NOT NULL,
    raw_message TEXT NOT NULL,
    json_rpc_data TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp);
CREATE INDEX IF NOT EXISTS idx_events_severity ON events(severity);
CREATE INDEX IF NOT EXISTS idx_events_server ON events(server_name);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);

CREATE TABLE IF NOT EXISTS diagnoses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id),
    tier TEXT NOT NULL CHECK(tier IN ('triage', 'deep')),
    model TEXT NOT NULL,
    severity TEXT NOT NULL,
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    root_cause TEXT,
    evidence TEXT,
    recommendation TEXT,
    needs_deep BOOLEAN NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_diagnoses_event ON diagnoses(event_id);

CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    diagnosis_id INTEGER NOT NULL REFERENCES diagnoses(id),
    helpful BOOLEAN NOT NULL,
    user_note TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS frozen_windows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trigger_event_id INTEGER NOT NULL REFERENCES events(id),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    raw_logs TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('mcp_file', 'system_log')),
    created_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_frozen_expires ON frozen_windows(expires_at);

CREATE TABLE IF NOT EXISTS event_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    count INTEGER NOT NULL,
    time_bucket TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_summaries_bucket ON event_summaries(time_bucket);
```

**Step 2: Write database module**

`src/main/db.ts`:
```typescript
import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { app } from 'electron';
import type { McpEvent, Diagnosis, Feedback, FrozenWindow, EventFilter } from '../shared/types';

let db: Database.Database;

export function initDatabase(): void {
  const dbDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dbDir, { recursive: true });
  const dbPath = path.join(dbDir, 'mcpmon.db');

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const schema = fs.readFileSync(
    path.join(__dirname, '../../sql/schema.sql'), 'utf-8'
  );
  db.exec(schema);
}

export function insertEvent(event: Omit<McpEvent, 'id' | 'created_at'>): number {
  const stmt = db.prepare(`
    INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, json_rpc_data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    event.timestamp, event.source, event.server_name,
    event.event_type, event.severity, event.level,
    event.raw_message, event.json_rpc_data ?? null
  );
  return result.lastInsertRowid as number;
}

export function getEvents(filter?: EventFilter): McpEvent[] {
  let sql = 'SELECT * FROM events WHERE 1=1';
  const params: any[] = [];

  if (filter?.severity?.length) {
    sql += ` AND severity IN (${filter.severity.map(() => '?').join(',')})`;
    params.push(...filter.severity);
  }
  if (filter?.server_name) {
    sql += ' AND server_name = ?';
    params.push(filter.server_name);
  }
  if (filter?.since) {
    sql += ' AND timestamp >= ?';
    params.push(filter.since);
  }

  sql += ' ORDER BY timestamp DESC';

  if (filter?.limit) {
    sql += ' LIMIT ?';
    params.push(filter.limit);
  }

  return db.prepare(sql).all(...params) as McpEvent[];
}

export function insertDiagnosis(diagnosis: Omit<Diagnosis, 'id' | 'created_at'>): number {
  const stmt = db.prepare(`
    INSERT INTO diagnoses (event_id, tier, model, severity, category, summary, root_cause, evidence, recommendation, needs_deep, duration_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    diagnosis.event_id, diagnosis.tier, diagnosis.model,
    diagnosis.severity, diagnosis.category, diagnosis.summary,
    diagnosis.root_cause ?? null, diagnosis.evidence ?? null,
    diagnosis.recommendation ?? null, diagnosis.needs_deep ? 1 : 0,
    diagnosis.duration_ms
  );
  return result.lastInsertRowid as number;
}

export function insertFeedback(feedback: Omit<Feedback, 'id' | 'created_at'>): void {
  db.prepare(`
    INSERT INTO feedback (diagnosis_id, helpful, user_note)
    VALUES (?, ?, ?)
  `).run(feedback.diagnosis_id, feedback.helpful ? 1 : 0, feedback.user_note ?? null);
}

export function insertFrozenWindow(window: Omit<FrozenWindow, 'id' | 'created_at'>): void {
  db.prepare(`
    INSERT INTO frozen_windows (trigger_event_id, start_time, end_time, raw_logs, source, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(window.trigger_event_id, window.start_time, window.end_time,
    window.raw_logs, window.source, window.expires_at);
}

export function pruneOldEvents(): void {
  // Delete MCP file events older than 24h (keep summaries for 7d)
  db.prepare(`
    DELETE FROM events
    WHERE source = 'mcp_file'
      AND severity = 'routine'
      AND created_at < datetime('now', '-24 hours')
      AND id NOT IN (SELECT trigger_event_id FROM frozen_windows)
  `).run();

  // Delete system log events older than 1h
  db.prepare(`
    DELETE FROM events
    WHERE source = 'system_log'
      AND severity = 'routine'
      AND created_at < datetime('now', '-1 hour')
      AND id NOT IN (SELECT trigger_event_id FROM frozen_windows)
  `).run();

  // Delete expired frozen windows
  db.prepare(`
    DELETE FROM frozen_windows WHERE expires_at < datetime('now')
  `).run();
}

export function getDatabase(): Database.Database {
  return db;
}
```

**Step 3: Commit**

```bash
git add sql/schema.sql src/main/db.ts
git commit -m "feat: SQLite schema and database module with ring buffer pruning"
```

---

## Phase 2: Log Ingestion — MCP File Watcher

### Task 2.1: MCP file log parser

**Files:**
- Create: `src/main/parsers/mcp-file-parser.ts`
- Create: `src/main/parsers/__tests__/mcp-file-parser.test.ts`

**Step 1: Write failing tests for both MCP log formats**

`src/main/parsers/__tests__/mcp-file-parser.test.ts`:
```typescript
import { parseMcpLogLine, parsePerServerLogLine } from '../mcp-file-parser';

describe('parseMcpLogLine', () => {
  it('parses info line', () => {
    const line = '2026-02-19T07:26:01.915Z [info] [github] Server started and connected successfully';
    const result = parseMcpLogLine(line);
    expect(result).toEqual({
      timestamp: '2026-02-19T07:26:01.915Z',
      level: 'info',
      server_name: 'github',
      raw_message: 'Server started and connected successfully',
      json_rpc_data: undefined,
    });
  });

  it('parses error line', () => {
    const line = '2026-02-19T07:26:03.808Z [error] [gdrive] Server disconnected. For troubleshooting guidance...';
    const result = parseMcpLogLine(line);
    expect(result?.level).toBe('error');
    expect(result?.server_name).toBe('gdrive');
  });

  it('parses line with JSON-RPC message', () => {
    const line = '2026-02-19T07:26:02.132Z [info] [github] Message from client: {"method":"initialize","params":{},"jsonrpc":"2.0","id":0}';
    const result = parseMcpLogLine(line);
    expect(result?.json_rpc_data).toBeDefined();
    expect(JSON.parse(result!.json_rpc_data!).method).toBe('initialize');
  });

  it('returns null for unparseable lines', () => {
    expect(parseMcpLogLine('')).toBeNull();
    expect(parseMcpLogLine('garbage')).toBeNull();
  });
});

describe('parsePerServerLogLine', () => {
  it('parses per-server format (server before level)', () => {
    const line = '2025-06-20T02:11:44.042Z [github] [info] Initializing server... { metadata: undefined }';
    const result = parsePerServerLogLine(line);
    expect(result?.server_name).toBe('github');
    expect(result?.level).toBe('info');
    expect(result?.raw_message).toContain('Initializing server');
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
npx jest src/main/parsers/__tests__/mcp-file-parser.test.ts
```

Expected: FAIL — module not found.

**Step 3: Implement parsers**

`src/main/parsers/mcp-file-parser.ts`:
```typescript
export interface ParsedLogLine {
  timestamp: string;
  level: string;
  server_name: string;
  raw_message: string;
  json_rpc_data?: string;
}

// Main mcp.log format: TIMESTAMP [level] [server] message
const MCP_LOG_RE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+\[(\w+)\]\s+\[([^\]]+)\]\s+(.+)$/;

// Per-server format: TIMESTAMP [server] [level] message
const PER_SERVER_RE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+\[([^\]]+)\]\s+\[(\w+)\]\s+(.+)$/;

const JSON_RPC_RE = /(?:Message from (?:client|server): )(\{.+\})$/;

export function parseMcpLogLine(line: string): ParsedLogLine | null {
  const match = MCP_LOG_RE.exec(line.trim());
  if (!match) return null;

  const [, timestamp, level, server_name, message] = match;
  let json_rpc_data: string | undefined;

  const jsonMatch = JSON_RPC_RE.exec(message);
  if (jsonMatch) {
    try {
      JSON.parse(jsonMatch[1]);
      json_rpc_data = jsonMatch[1];
    } catch { /* not valid JSON, ignore */ }
  }

  return { timestamp, level, server_name, raw_message: message, json_rpc_data };
}

export function parsePerServerLogLine(line: string): ParsedLogLine | null {
  const match = PER_SERVER_RE.exec(line.trim());
  if (!match) return null;

  const [, timestamp, server_name, level, message] = match;
  let json_rpc_data: string | undefined;

  const jsonMatch = JSON_RPC_RE.exec(message);
  if (jsonMatch) {
    try {
      JSON.parse(jsonMatch[1]);
      json_rpc_data = jsonMatch[1];
    } catch { /* not valid JSON, ignore */ }
  }

  return { timestamp, level, server_name, raw_message: message, json_rpc_data };
}
```

**Step 4: Run tests to verify they pass**

```bash
npx jest src/main/parsers/__tests__/mcp-file-parser.test.ts
```

Expected: PASS

**Step 5: Commit**

```bash
git add src/main/parsers/
git commit -m "feat: MCP file log parser with both log format variants"
```

---

### Task 2.2: Event classifier

**Files:**
- Create: `src/main/parsers/classifier.ts`
- Create: `src/main/parsers/__tests__/classifier.test.ts`

**Step 1: Write failing tests**

```typescript
import { classifyEvent } from '../classifier';

describe('classifyEvent', () => {
  it('classifies init as routine', () => {
    expect(classifyEvent('info', 'Server started and connected successfully')).toBe('routine');
  });

  it('classifies tools/list as routine', () => {
    expect(classifyEvent('info', 'Message from client: {"method":"tools/list"}')).toBe('routine');
  });

  it('classifies disconnect as error', () => {
    expect(classifyEvent('error', 'Server disconnected')).toBe('error');
  });

  it('classifies transport close as error', () => {
    expect(classifyEvent('info', 'Server transport closed unexpectedly')).toBe('error');
  });

  it('classifies repeated errors as crash', () => {
    // This would need state tracking — tested at integration level
  });
});
```

**Step 2: Implement classifier**

Pattern-matching on log level + message content. Severity escalation (routine → notable → error → crash) based on patterns.

**Step 3: Run tests, verify pass**

**Step 4: Commit**

```bash
git commit -m "feat: event classifier (routine/notable/error/crash)"
```

---

### Task 2.3: File watcher with chokidar

**Files:**
- Create: `src/main/watchers/file-watcher.ts`

**Step 1: Implement file watcher**

```typescript
import chokidar from 'chokidar';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { parseMcpLogLine, parsePerServerLogLine } from '../parsers/mcp-file-parser';
import { classifyEvent } from '../parsers/classifier';
import { insertEvent } from '../db';
import type { McpEvent } from '../../shared/types';

const LOG_DIR = path.join(os.homedir(), 'Library/Logs/Claude');

export class FileWatcher {
  private watcher: chokidar.FSWatcher | null = null;
  private filePositions: Map<string, number> = new Map();
  private onEvent: (event: McpEvent) => void;

  constructor(onEvent: (event: McpEvent) => void) {
    this.onEvent = onEvent;
  }

  start(): void {
    this.watcher = chokidar.watch(path.join(LOG_DIR, '*.log'), {
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 50 },
    });

    // Initialize positions for existing files
    const existingFiles = fs.readdirSync(LOG_DIR).filter(f => f.endsWith('.log'));
    for (const file of existingFiles) {
      const fullPath = path.join(LOG_DIR, file);
      const stats = fs.statSync(fullPath);
      this.filePositions.set(fullPath, stats.size);
    }

    this.watcher.on('change', (filePath) => this.handleFileChange(filePath));
    this.watcher.on('add', (filePath) => {
      this.filePositions.set(filePath, 0);
      this.handleFileChange(filePath);
    });
  }

  private handleFileChange(filePath: string): void {
    const lastPos = this.filePositions.get(filePath) ?? 0;
    const stats = fs.statSync(filePath);

    if (stats.size <= lastPos) {
      // File was truncated/rotated, reset position
      this.filePositions.set(filePath, 0);
      return;
    }

    const fd = fs.openSync(filePath, 'r');
    const buffer = Buffer.alloc(stats.size - lastPos);
    fs.readSync(fd, buffer, 0, buffer.length, lastPos);
    fs.closeSync(fd);

    this.filePositions.set(filePath, stats.size);

    const newContent = buffer.toString('utf-8');
    const lines = newContent.split('\n').filter(l => l.trim());

    const isPerServerLog = path.basename(filePath).startsWith('mcp-server-');

    for (const line of lines) {
      const parsed = isPerServerLog
        ? parsePerServerLogLine(line)
        : parseMcpLogLine(line);

      if (!parsed) continue;

      const severity = classifyEvent(parsed.level, parsed.raw_message);
      const event: McpEvent = {
        timestamp: parsed.timestamp,
        source: 'mcp_file',
        server_name: parsed.server_name,
        event_type: this.inferEventType(parsed.raw_message),
        severity,
        level: parsed.level,
        raw_message: parsed.raw_message,
        json_rpc_data: parsed.json_rpc_data,
      };

      const id = insertEvent(event);
      this.onEvent({ ...event, id });
    }
  }

  private inferEventType(message: string): string {
    if (message.includes('Initializing server')) return 'init';
    if (message.includes('Server started')) return 'connected';
    if (message.includes('transport closed')) return 'transport_close';
    if (message.includes('disconnected')) return 'disconnect';
    if (message.includes('Message from client')) return 'client_message';
    if (message.includes('Message from server')) return 'server_message';
    if (message.includes('Shutting down')) return 'shutdown';
    return 'other';
  }

  stop(): void {
    this.watcher?.close();
  }
}
```

**Step 2: Manual test — verify it detects new log lines**

**Step 3: Commit**

```bash
git commit -m "feat: chokidar file watcher for MCP log directory"
```

---

## Phase 3: Log Ingestion — macOS System Logs

### Task 3.1: System log watcher

**Files:**
- Create: `src/main/watchers/system-log-watcher.ts`
- Create: `src/main/parsers/system-log-parser.ts`
- Create: `src/main/parsers/__tests__/system-log-parser.test.ts`

**Step 1: Write system log parser tests**

Test against real `log stream` output format:
```
2026-02-19 07:26:01.915123-0800  localhost node[12345]: (libsystem_kernel.dylib) message text
```

**Step 2: Implement system log parser**

**Step 3: Implement system log watcher**

Spawns `log stream --predicate 'process CONTAINS "node" OR process CONTAINS "npx" OR process CONTAINS "claude" OR process CONTAINS "electron"' --style compact` as a child process, parses stdout line-by-line.

**Step 4: Run tests, verify pass**

**Step 5: Commit**

```bash
git commit -m "feat: macOS system log watcher via log stream"
```

---

## Phase 4: Ollama LLM Pipeline

### Task 4.1: Ollama client

**Files:**
- Create: `src/main/llm/ollama-client.ts`
- Create: `src/main/llm/__tests__/ollama-client.test.ts`

**Step 1: Write Ollama REST client**

Thin wrapper around `fetch` to Ollama's `/api/generate` endpoint. Handles both triage and deep analysis models. Includes health check (is Ollama running?).

**Step 2: Test with mock server or integration test against local Ollama**

**Step 3: Commit**

```bash
git commit -m "feat: Ollama REST client for triage and deep analysis"
```

---

### Task 4.2: System prompts for triage and deep analysis

**Files:**
- Create: `src/main/llm/prompts.ts`

**Step 1: Write triage system prompt**

The triage prompt instructs the 3B model to:
- Accept a structured event (timestamp, server, event_type, severity, message)
- Return JSON: `{ severity, category, summary, needs_deep }`
- Categories: transport_failure, auth_failure, spawn_failure, timeout, protocol_error, resource_exhaustion, unknown

**Step 2: Write deep analysis system prompt**

The deep analysis prompt instructs the 8B model to:
- Accept the triage result + frozen raw log window + MCP config context
- Return JSON: `{ root_cause, evidence, recommendation }`
- Include MCP protocol knowledge, common macOS failure patterns

**Step 3: Commit**

```bash
git commit -m "feat: LLM system prompts for triage and deep analysis"
```

---

### Task 4.3: Diagnosis pipeline (triage → deep)

**Files:**
- Create: `src/main/llm/diagnosis-pipeline.ts`

**Step 1: Implement pipeline**

```typescript
export class DiagnosisPipeline {
  // On notable/error event: run triage
  // If triage returns needs_deep=true: run deep analysis
  // Store both results in SQLite
  // Emit diagnosis via callback (for IPC to renderer)
}
```

**Step 2: Integration test with real Ollama**

**Step 3: Commit**

```bash
git commit -m "feat: two-tier diagnosis pipeline (triage → deep analysis)"
```

---

## Phase 5: Ring Buffer + Pruning

### Task 5.1: Retention manager

**Files:**
- Create: `src/main/retention.ts`

**Step 1: Implement retention manager**

- Runs pruning every 15 minutes via `setInterval`
- On crash/error: freezes surrounding time window of raw logs
- MCP file: freeze 30 days, System: freeze 7 days
- Summarizes routine events before deletion

**Step 2: Commit**

```bash
git commit -m "feat: retention manager with ring buffer and freeze-on-error"
```

---

## Phase 6: Electron IPC Bridge

### Task 6.1: Wire main process → renderer IPC

**Files:**
- Modify: `src/main/index.ts` (add IPC handlers, start watchers)
- Modify: `src/main/preload.ts` (expose API)

**Step 1: Add IPC handlers for events, diagnoses, server status, feedback**

**Step 2: Start file watcher + system log watcher + diagnosis pipeline + retention on app ready**

**Step 3: Verify IPC works — events flow from watchers to renderer**

**Step 4: Commit**

```bash
git commit -m "feat: Electron IPC bridge connecting watchers to renderer"
```

---

## Phase 7: React UI

### Task 7.1: Event stream component (collapsible)

**Files:**
- Create: `src/renderer/components/EventStream.tsx`
- Create: `src/renderer/components/EventGroup.tsx`
- Create: `src/renderer/components/EventLine.tsx`

Collapsible groups per server. Routine collapsed, errors auto-expanded. Keyboard shortcut (Ctrl+O or click) to toggle.

**Commit:** `feat: collapsible event stream UI component`

---

### Task 7.2: Server health dashboard

**Files:**
- Create: `src/renderer/components/ServerHealth.tsx`

Table showing server name, status indicator (green/red), uptime, error count, last event.

**Commit:** `feat: server health dashboard component`

---

### Task 7.3: Diagnosis panel

**Files:**
- Create: `src/renderer/components/DiagnosisPanel.tsx`
- Create: `src/renderer/components/FeedbackButtons.tsx`

Shows triage + deep analysis results. Thumbs up/down feedback buttons.

**Commit:** `feat: diagnosis panel with feedback buttons`

---

### Task 7.4: Main layout with tabs

**Files:**
- Modify: `src/renderer/App.tsx`

Three-tab layout: Events | Health | Diagnoses. Wire up IPC hooks to populate components.

**Commit:** `feat: main app layout with tabbed navigation`

---

## Phase 8: Integration + Packaging

### Task 8.1: End-to-end integration test

**Step 1: Start app, verify it watches real MCP logs**
**Step 2: Trigger an MCP server restart, verify event appears in UI**
**Step 3: Verify Ollama triage runs on error events**
**Step 4: Verify diagnosis appears in diagnosis panel**

**Commit:** `test: end-to-end integration verification`

---

### Task 8.2: electron-builder packaging

**Files:**
- Create/modify: `electron-builder.yml`
- Modify: `package.json` (build config)

**Step 1: Configure electron-builder for macOS .dmg**
**Step 2: Build and verify .dmg installs and runs**

**Commit:** `feat: electron-builder packaging for macOS`

---

## Summary

| Phase | Tasks | What it delivers |
|-------|-------|-----------------|
| 0 | 0.1-0.2 | Working Electron + React + Tailwind skeleton |
| 1 | 1.1-1.2 | Types + SQLite schema + DB module |
| 2 | 2.1-2.3 | MCP file log parsing + watching |
| 3 | 3.1 | macOS system log ingestion |
| 4 | 4.1-4.3 | Ollama client + prompts + diagnosis pipeline |
| 5 | 5.1 | Retention/pruning ring buffer |
| 6 | 6.1 | IPC bridge wiring everything together |
| 7 | 7.1-7.4 | React UI (event stream, health, diagnosis) |
| 8 | 8.1-8.2 | Integration test + .dmg packaging |

**Total tasks**: ~18 discrete tasks across 9 phases.
**Estimated commits**: ~18-20
