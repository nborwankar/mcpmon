// src/main/__tests__/integration.test.ts
// End-to-end integration tests verifying the full mcpmon main-process pipeline
// works together WITHOUT Electron. Tests real SQLite, real parsers, real classifier,
// and real RetentionManager/DiagnosisPipeline with mock Ollama.

// ---------------------------------------------------------------------------
// Mocks — must be declared before any imports that pull in 'electron' or 'fs'
// ---------------------------------------------------------------------------

jest.mock('electron', () => ({
  app: {
    getPath: jest.fn().mockReturnValue('/tmp/mcpmon-integration-test'),
  },
}));

jest.mock('fs', () => {
  const actualFs = jest.requireActual('fs');
  const actualPath = jest.requireActual('path');
  const projectRoot = actualPath.resolve(__dirname, '..', '..', '..');
  const schemaContent = actualFs.readFileSync(
    actualPath.join(projectRoot, 'sql', 'schema.sql'),
    'utf-8'
  );

  return {
    ...actualFs,
    readFileSync: (filePath: string, options?: unknown) => {
      if (String(filePath).endsWith('schema.sql')) {
        return schemaContent;
      }
      return actualFs.readFileSync(filePath, options);
    },
  };
});

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

import {
  initDatabase,
  getDatabase,
  insertEvent,
  getEvents,
  insertDiagnosis,
  insertFrozenWindow,
  pruneOldEvents,
  insertSummary,
} from '../db';
import { parseMcpLogLine, parsePerServerLogLine } from '../parsers/mcp-file-parser';
import { classifyEvent } from '../parsers/classifier';
import { DiagnosisPipeline, StoreDiagnosisFn } from '../llm/diagnosis-pipeline';
import { OllamaClient, OllamaResponse } from '../llm/ollama-client';
import { RetentionManager, RetentionDeps } from '../retention';
import type { McpEvent, ServerHealth, Diagnosis, EventSeverity } from '../../shared/types';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function makeOllamaResponse(response: string, model = 'llama3.2:3b'): OllamaResponse {
  return { model, response, done: true, total_duration: 500_000_000, eval_count: 20 };
}

function createMockOllamaClient(): jest.Mocked<OllamaClient> {
  const client = new OllamaClient() as jest.Mocked<OllamaClient>;
  client.triage = jest.fn();
  client.deepAnalysis = jest.fn();
  client.healthCheck = jest.fn();
  client.generate = jest.fn();
  return client;
}

/**
 * Minimal server-health computation mirroring the logic in index.ts.
 * Operates on an event array rather than calling getEvents() (which would
 * couple this test to db.ts module state). This verifies the same algorithm.
 */
function computeServerHealth(events: McpEvent[], now: number): ServerHealth[] {
  const servers = new Map<
    string,
    { lastEvent: McpEvent | null; errorCount: number; totalMessages: number; firstSeen: string }
  >();

  for (const evt of events) {
    let entry = servers.get(evt.server_name);
    if (!entry) {
      entry = { lastEvent: null, errorCount: 0, totalMessages: 0, firstSeen: evt.timestamp };
      servers.set(evt.server_name, entry);
    }
    entry.totalMessages++;
    if (evt.severity === 'error' || evt.severity === 'crash') {
      entry.errorCount++;
    }
    if (!entry.lastEvent || evt.timestamp > entry.lastEvent.timestamp) {
      entry.lastEvent = evt;
    }
    if (evt.timestamp < entry.firstSeen) {
      entry.firstSeen = evt.timestamp;
    }
  }

  const result: ServerHealth[] = [];
  for (const [serverName, entry] of servers) {
    const lastEventTime = entry.lastEvent
      ? new Date(entry.lastEvent.timestamp).getTime()
      : now;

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
      last_event_at: entry.lastEvent?.timestamp ?? new Date(now).toISOString(),
      uptime_seconds: uptimeSeconds,
      error_count: entry.errorCount,
      total_messages: entry.totalMessages,
    });
  }

  return result;
}

// ---------------------------------------------------------------------------
// Setup: fresh in-memory database for each test
// ---------------------------------------------------------------------------

beforeEach(() => {
  initDatabase(':memory:');
});

// =========================================================================
// 1. Database round-trip: init → insert → query → verify
// =========================================================================

describe('Integration: Database round-trip', () => {
  test('insert events and query back with filters', () => {
    // Insert a mix of events
    const id1 = insertEvent({
      timestamp: '2026-03-03T10:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'message',
      severity: 'routine',
      level: 'info',
      raw_message: 'Message from server: {"jsonrpc":"2.0","method":"ping"}',
      json_rpc_data: '{"jsonrpc":"2.0","method":"ping"}',
    });

    const id2 = insertEvent({
      timestamp: '2026-03-03T10:01:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'transport_close',
      severity: 'error',
      level: 'error',
      raw_message: 'Server transport closed unexpectedly',
    });

    const id3 = insertEvent({
      timestamp: '2026-03-03T10:02:00.000Z',
      source: 'system_log',
      server_name: 'desktop-commander',
      event_type: 'init',
      severity: 'routine',
      level: 'info',
      raw_message: 'Server started successfully',
    });

    // IDs are auto-incremented positive integers
    expect(id1).toBe(1);
    expect(id2).toBe(2);
    expect(id3).toBe(3);

    // Query all events (no filter)
    const allEvents = getEvents();
    expect(allEvents).toHaveLength(3);

    // Query by severity filter
    const errors = getEvents({ severity: ['error'] });
    expect(errors).toHaveLength(1);
    expect(errors[0].server_name).toBe('github-mcp');
    expect(errors[0].event_type).toBe('transport_close');

    // Query by server name
    const dcEvents = getEvents({ server_name: 'desktop-commander' });
    expect(dcEvents).toHaveLength(1);
    expect(dcEvents[0].source).toBe('system_log');

    // Query by timestamp range
    const since = getEvents({ since: '2026-03-03T10:01:30.000Z' });
    expect(since).toHaveLength(1);
    expect(since[0].server_name).toBe('desktop-commander');

    // Query with limit
    const limited = getEvents({ limit: 1 });
    expect(limited).toHaveLength(1);

    // Verify JSON-RPC data stored correctly
    const withJson = getEvents({ server_name: 'github-mcp', severity: ['routine'] });
    expect(withJson).toHaveLength(1);
    expect(withJson[0].json_rpc_data).toBe('{"jsonrpc":"2.0","method":"ping"}');
  });

  test('insert diagnosis linked to event via foreign key', () => {
    const eventId = insertEvent({
      timestamp: '2026-03-03T10:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'transport_close',
      severity: 'error',
      level: 'error',
      raw_message: 'Server transport closed unexpectedly',
    });

    const diagId = insertDiagnosis({
      event_id: eventId,
      tier: 'triage',
      model: 'llama3.2:3b',
      severity: 'error',
      category: 'transport_failure',
      summary: 'MCP server transport closed unexpectedly',
      needs_deep: false,
      duration_ms: 850,
    });

    expect(diagId).toBeGreaterThan(0);

    // Read back from raw SQL
    const db = getDatabase();
    const row = db.prepare('SELECT * FROM diagnoses WHERE id = ?').get(diagId) as Record<string, unknown>;
    expect(row.event_id).toBe(eventId);
    expect(row.tier).toBe('triage');
    expect(row.model).toBe('llama3.2:3b');
    expect(row.category).toBe('transport_failure');
    expect(row.needs_deep).toBe(0); // SQLite stores boolean as 0/1
    expect(row.duration_ms).toBe(850);
  });

  test('insert frozen window linked to event', () => {
    const eventId = insertEvent({
      timestamp: '2026-03-03T12:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'crash',
      severity: 'crash',
      level: 'error',
      raw_message: 'Server process exited with code 137',
    });

    const windowId = insertFrozenWindow({
      trigger_event_id: eventId,
      start_time: '2026-03-03T11:55:00.000Z',
      end_time: '2026-03-03T12:01:00.000Z',
      raw_logs: 'Full raw log window content...',
      source: 'mcp_file',
      expires_at: '2026-04-02T12:00:00.000Z',
    });

    expect(windowId).toBeGreaterThan(0);

    const db = getDatabase();
    const row = db.prepare('SELECT * FROM frozen_windows WHERE id = ?').get(windowId) as Record<string, unknown>;
    expect(row.trigger_event_id).toBe(eventId);
    expect(row.raw_logs).toBe('Full raw log window content...');
    expect(row.source).toBe('mcp_file');
  });
});

// =========================================================================
// 2. Parser → Classifier → DB pipeline
// =========================================================================

describe('Integration: Parser → Classifier → DB pipeline', () => {
  test('parse mcp.log line → classify → insert → query back', () => {
    // A real MCP log line (main mcp.log format)
    const logLine =
      '2026-03-03T14:22:15.000Z [error] [github-mcp] Server transport closed unexpectedly';

    // Step 1: Parse
    const parsed = parseMcpLogLine(logLine);
    expect(parsed).not.toBeNull();
    expect(parsed!.timestamp).toBe('2026-03-03T14:22:15.000Z');
    expect(parsed!.level).toBe('error');
    expect(parsed!.server_name).toBe('github-mcp');
    expect(parsed!.raw_message).toBe('Server transport closed unexpectedly');

    // Step 2: Classify
    const severity = classifyEvent(parsed!.level, parsed!.raw_message);
    expect(severity).toBe('error');

    // Step 3: Insert into DB
    const eventId = insertEvent({
      timestamp: parsed!.timestamp,
      source: 'mcp_file',
      server_name: parsed!.server_name,
      event_type: 'transport_close',  // inferred from message
      severity,
      level: parsed!.level,
      raw_message: parsed!.raw_message,
      json_rpc_data: parsed!.json_rpc_data,
    });

    expect(eventId).toBeGreaterThan(0);

    // Step 4: Query back and verify the full round-trip
    const events = getEvents({ severity: ['error'], server_name: 'github-mcp' });
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe(eventId);
    expect(events[0].timestamp).toBe('2026-03-03T14:22:15.000Z');
    expect(events[0].server_name).toBe('github-mcp');
    expect(events[0].severity).toBe('error');
    expect(events[0].raw_message).toBe('Server transport closed unexpectedly');
  });

  test('parse per-server log line with JSON-RPC → classify → insert → query back', () => {
    // Per-server log format: TIMESTAMP [server-name] [level] message
    const logLine =
      '2026-03-03T14:30:00.000Z [Desktop Commander] [info] Message from client: {"jsonrpc":"2.0","id":1,"method":"tools/list"}';

    // Step 1: Parse
    const parsed = parsePerServerLogLine(logLine);
    expect(parsed).not.toBeNull();
    expect(parsed!.server_name).toBe('Desktop Commander');
    expect(parsed!.level).toBe('info');
    expect(parsed!.json_rpc_data).toBe('{"jsonrpc":"2.0","id":1,"method":"tools/list"}');

    // Step 2: Classify — "Message from client" is routine
    const severity = classifyEvent(parsed!.level, parsed!.raw_message);
    expect(severity).toBe('routine');

    // Step 3: Insert
    const eventId = insertEvent({
      timestamp: parsed!.timestamp,
      source: 'mcp_file',
      server_name: parsed!.server_name,
      event_type: 'client_message',
      severity,
      level: parsed!.level,
      raw_message: parsed!.raw_message,
      json_rpc_data: parsed!.json_rpc_data,
    });

    // Step 4: Verify
    const events = getEvents({ server_name: 'Desktop Commander' });
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe(eventId);
    expect(events[0].json_rpc_data).toBe('{"jsonrpc":"2.0","id":1,"method":"tools/list"}');
    expect(events[0].severity).toBe('routine');
  });

  test('classifier distinguishes routine, notable, and error from real messages', () => {
    const cases: Array<{ level: string; message: string; expected: EventSeverity }> = [
      { level: 'info', message: 'Initializing server...', expected: 'routine' },
      { level: 'info', message: 'Message from server: {"jsonrpc":"2.0"}', expected: 'routine' },
      { level: 'info', message: 'transport closed', expected: 'notable' },
      { level: 'info', message: 'reconnecting to server', expected: 'notable' },
      { level: 'error', message: 'something went wrong', expected: 'error' },
      { level: 'info', message: 'Server transport closed unexpectedly', expected: 'error' },
      { level: 'info', message: 'disconnected from server', expected: 'error' },
      { level: 'info', message: 'failed to start server', expected: 'error' },
      { level: 'info', message: 'ECONNREFUSED', expected: 'error' },
    ];

    for (const { level, message, expected } of cases) {
      const severity = classifyEvent(level, message);
      expect(severity).toBe(expected);

      // Each one should insert and round-trip through the DB
      const id = insertEvent({
        timestamp: new Date().toISOString(),
        source: 'mcp_file',
        server_name: 'test-server',
        event_type: 'test',
        severity,
        level,
        raw_message: message,
      });
      expect(id).toBeGreaterThan(0);
    }

    // Verify counts by severity
    const allEvents = getEvents();
    expect(allEvents).toHaveLength(cases.length);

    const routineCount = allEvents.filter((e) => e.severity === 'routine').length;
    const notableCount = allEvents.filter((e) => e.severity === 'notable').length;
    const errorCount = allEvents.filter((e) => e.severity === 'error').length;

    expect(routineCount).toBe(2);
    expect(notableCount).toBe(2);
    expect(errorCount).toBe(5);
  });
});

// =========================================================================
// 3. Diagnosis pipeline with mock Ollama → DB storage
// =========================================================================

describe('Integration: DiagnosisPipeline with mock Ollama → real DB', () => {
  test('triage an error event → store diagnosis in DB → query back', async () => {
    // Insert an error event into the real DB first
    const eventId = insertEvent({
      timestamp: '2026-03-03T14:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'transport_close',
      severity: 'error',
      level: 'error',
      raw_message: 'Server transport closed unexpectedly',
    });

    // Build the event object with id (as it would come from DB)
    const event: McpEvent = {
      id: eventId,
      timestamp: '2026-03-03T14:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'transport_close',
      severity: 'error',
      level: 'error',
      raw_message: 'Server transport closed unexpectedly',
    };

    // Mock Ollama client
    const mockClient = createMockOllamaClient();
    mockClient.triage.mockResolvedValueOnce(
      makeOllamaResponse(
        JSON.stringify({
          severity: 'error',
          category: 'transport_failure',
          summary: 'MCP server transport closed unexpectedly — likely process crash',
          needs_deep: false,
        })
      )
    );

    // Use the REAL insertDiagnosis from db.ts as the store function
    const pipeline = new DiagnosisPipeline(mockClient, insertDiagnosis as StoreDiagnosisFn);

    // Run diagnosis
    const result = await pipeline.diagnose(event);

    expect(result).not.toBeNull();
    expect(result!.triage.tier).toBe('triage');
    expect(result!.triage.category).toBe('transport_failure');
    expect(result!.triage.id).toBeGreaterThan(0);

    // Verify stored in real SQLite
    const db = getDatabase();
    const diagRows = db
      .prepare('SELECT * FROM diagnoses WHERE event_id = ?')
      .all(eventId) as Array<Record<string, unknown>>;

    expect(diagRows).toHaveLength(1);
    expect(diagRows[0].tier).toBe('triage');
    expect(diagRows[0].model).toBe('llama3.2:3b');
    expect(diagRows[0].category).toBe('transport_failure');
    expect(diagRows[0].summary).toContain('transport closed');
    expect(diagRows[0].needs_deep).toBe(0);
    expect(diagRows[0].duration_ms).toBeGreaterThanOrEqual(0);
  });

  test('triage + deep analysis → both stored in DB', async () => {
    const eventId = insertEvent({
      timestamp: '2026-03-03T14:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'crash',
      severity: 'crash',
      level: 'error',
      raw_message: 'Server process exited with code 137',
    });

    const event: McpEvent = {
      id: eventId,
      timestamp: '2026-03-03T14:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'crash',
      severity: 'crash',
      level: 'error',
      raw_message: 'Server process exited with code 137',
    };

    const mockClient = createMockOllamaClient();
    mockClient.triage.mockResolvedValueOnce(
      makeOllamaResponse(
        JSON.stringify({
          severity: 'crash',
          category: 'process_crash',
          summary: 'Server killed by OOM — exit code 137 = SIGKILL',
          needs_deep: true,
        })
      )
    );
    mockClient.deepAnalysis.mockResolvedValueOnce(
      makeOllamaResponse(
        JSON.stringify({
          root_cause: 'macOS jetsam killed the process due to memory pressure',
          evidence: 'Exit code 137 = 128 + 9 (SIGKILL from jetsam)',
          recommendation: 'Increase memory limits or reduce server workload',
        }),
        'llama3.1:8b'
      )
    );

    const pipeline = new DiagnosisPipeline(mockClient, insertDiagnosis as StoreDiagnosisFn);
    const rawLogs = 'Some raw log window content for deep analysis context';

    const result = await pipeline.diagnose(event, rawLogs);

    expect(result).not.toBeNull();
    expect(result!.triage).toBeDefined();
    expect(result!.deep).toBeDefined();
    expect(result!.deep!.root_cause).toContain('jetsam');

    // Both diagnoses in DB
    const db = getDatabase();
    const diagRows = db
      .prepare('SELECT * FROM diagnoses WHERE event_id = ? ORDER BY id')
      .all(eventId) as Array<Record<string, unknown>>;

    expect(diagRows).toHaveLength(2);
    expect(diagRows[0].tier).toBe('triage');
    expect(diagRows[0].model).toBe('llama3.2:3b');
    expect(diagRows[0].needs_deep).toBe(1);
    expect(diagRows[1].tier).toBe('deep');
    expect(diagRows[1].model).toBe('llama3.1:8b');
    expect(diagRows[1].root_cause).toContain('jetsam');
    expect(diagRows[1].evidence).toContain('SIGKILL');
    expect(diagRows[1].recommendation).toContain('memory');
  });

  test('routine events are skipped by pipeline — no diagnosis stored', async () => {
    const eventId = insertEvent({
      timestamp: '2026-03-03T14:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'message',
      severity: 'routine',
      level: 'info',
      raw_message: 'Message from server: {"jsonrpc":"2.0"}',
    });

    const event: McpEvent = {
      id: eventId,
      timestamp: '2026-03-03T14:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'message',
      severity: 'routine',
      level: 'info',
      raw_message: 'Message from server: {"jsonrpc":"2.0"}',
    };

    const mockClient = createMockOllamaClient();
    const pipeline = new DiagnosisPipeline(mockClient, insertDiagnosis as StoreDiagnosisFn);

    const result = await pipeline.diagnose(event);

    expect(result).toBeNull();
    expect(mockClient.triage).not.toHaveBeenCalled();

    // No diagnosis rows
    const db = getDatabase();
    const diagRows = db.prepare('SELECT * FROM diagnoses').all();
    expect(diagRows).toHaveLength(0);
  });
});

// =========================================================================
// 4. Retention manager with real DB: insert → prune → verify
// =========================================================================

describe('Integration: RetentionManager with real DB', () => {
  test('pruneNow() removes old routine events but keeps errors', () => {
    const db = getDatabase();

    // Insert an old routine mcp_file event (>24h ago)
    db.prepare(`
      INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '-25 hours'))
    `).run('2026-03-02T10:00:00.000Z', 'mcp_file', 'github-mcp', 'message', 'routine', 'info', 'old routine msg');

    // Insert an old routine system_log event (>1h ago)
    db.prepare(`
      INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '-2 hours'))
    `).run('2026-03-03T08:00:00.000Z', 'system_log', 'desktop-commander', 'message', 'routine', 'info', 'old sys log');

    // Insert an old error event (should NOT be pruned)
    db.prepare(`
      INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '-48 hours'))
    `).run('2026-03-01T10:00:00.000Z', 'mcp_file', 'github-mcp', 'transport_close', 'error', 'error', 'old error — should survive');

    // Insert a recent routine event (should NOT be pruned)
    db.prepare(`
      INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
    `).run('2026-03-03T14:00:00.000Z', 'mcp_file', 'github-mcp', 'message', 'routine', 'info', 'fresh routine msg');

    // Verify we have 4 events
    expect(db.prepare('SELECT COUNT(*) as cnt FROM events').get()).toEqual({ cnt: 4 });

    // Run retention via real DB functions
    const deps: RetentionDeps = {
      pruneOldEvents,
      insertFrozenWindow,
      getEvents: getEvents as RetentionDeps['getEvents'],
      insertSummary,
    };
    const mgr = new RetentionManager(deps);
    const result = mgr.pruneNow();

    expect(result).not.toBeNull();
    expect(result!.deletedEvents).toBe(2); // 2 old routine events pruned

    // Check what survives
    const remaining = db.prepare('SELECT * FROM events ORDER BY id').all() as McpEvent[];
    expect(remaining).toHaveLength(2);

    // Error survives
    const errorEvent = remaining.find((e) => e.severity === 'error');
    expect(errorEvent).toBeDefined();
    expect(errorEvent!.raw_message).toBe('old error — should survive');

    // Fresh routine survives
    const freshRoutine = remaining.find((e) => e.raw_message === 'fresh routine msg');
    expect(freshRoutine).toBeDefined();
  });

  test('frozen windows survive pruning but expired ones are cleaned', () => {
    const db = getDatabase();

    // Insert a trigger event
    const eventId = insertEvent({
      timestamp: '2026-03-03T12:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'crash',
      severity: 'crash',
      level: 'error',
      raw_message: 'Server crashed',
    });

    // Insert a frozen window that has NOT expired (future date)
    insertFrozenWindow({
      trigger_event_id: eventId,
      start_time: '2026-03-03T11:55:00.000Z',
      end_time: '2026-03-03T12:01:00.000Z',
      raw_logs: 'Frozen crash window — should survive',
      source: 'mcp_file',
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });

    // Insert a frozen window that HAS expired
    insertFrozenWindow({
      trigger_event_id: eventId,
      start_time: '2026-02-01T11:55:00.000Z',
      end_time: '2026-02-01T12:01:00.000Z',
      raw_logs: 'Old expired window — should be pruned',
      source: 'mcp_file',
      expires_at: '2026-02-15T00:00:00.000Z', // well in the past
    });

    // Verify 2 frozen windows
    expect(db.prepare('SELECT COUNT(*) as cnt FROM frozen_windows').get()).toEqual({ cnt: 2 });

    // Prune
    const deps: RetentionDeps = {
      pruneOldEvents,
      insertFrozenWindow,
    };
    const mgr = new RetentionManager(deps);
    const result = mgr.pruneNow();

    expect(result).not.toBeNull();
    expect(result!.deletedWindows).toBe(1); // 1 expired window pruned

    // Surviving window
    const windows = db.prepare('SELECT * FROM frozen_windows').all() as Array<Record<string, unknown>>;
    expect(windows).toHaveLength(1);
    expect(windows[0].raw_logs).toBe('Frozen crash window — should survive');
  });

  test('summarizeAndPrune() creates summaries before pruning', () => {
    const db = getDatabase();

    // Insert some old routine events that will be pruned
    for (let i = 0; i < 5; i++) {
      db.prepare(`
        INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '-25 hours'))
      `).run(
        `2026-03-02T10:0${i}:00.000Z`,
        'mcp_file',
        'github-mcp',
        'message',
        'routine',
        'info',
        `routine msg ${i}`
      );
    }

    // Insert some old routine events for a different server
    for (let i = 0; i < 3; i++) {
      db.prepare(`
        INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '-25 hours'))
      `).run(
        `2026-03-02T11:0${i}:00.000Z`,
        'mcp_file',
        'desktop-commander',
        'init',
        'routine',
        'info',
        `dc routine msg ${i}`
      );
    }

    const deps: RetentionDeps = {
      pruneOldEvents,
      insertFrozenWindow,
      getEvents: getEvents as RetentionDeps['getEvents'],
      insertSummary,
    };
    const mgr = new RetentionManager(deps);
    const result = mgr.summarizeAndPrune();

    expect(result).not.toBeNull();
    // All 8 old routine events should be pruned
    expect(result!.deletedEvents).toBe(8);

    // Summaries should have been created before pruning
    const summaries = db.prepare('SELECT * FROM event_summaries ORDER BY server_name').all() as Array<Record<string, unknown>>;
    expect(summaries).toHaveLength(2); // 2 groups: github-mcp::message, desktop-commander::init

    const dcSummary = summaries.find((s) => s.server_name === 'desktop-commander');
    expect(dcSummary).toBeDefined();
    expect(dcSummary!.event_type).toBe('init');
    expect(dcSummary!.count).toBe(3);

    const ghSummary = summaries.find((s) => s.server_name === 'github-mcp');
    expect(ghSummary).toBeDefined();
    expect(ghSummary!.event_type).toBe('message');
    expect(ghSummary!.count).toBe(5);

    // All routine events gone from events table
    const remaining = db.prepare('SELECT * FROM events').all();
    expect(remaining).toHaveLength(0);
  });
});

// =========================================================================
// 5. Server health computation
// =========================================================================

describe('Integration: Server health computation', () => {
  test('computes up/down/unknown status from event mix', () => {
    const now = new Date('2026-03-03T14:05:00.000Z').getTime();

    const events: McpEvent[] = [
      // github-mcp: last event is a disconnect 2 minutes ago → down
      {
        id: 1,
        timestamp: '2026-03-03T14:03:00.000Z',
        source: 'mcp_file',
        server_name: 'github-mcp',
        event_type: 'disconnect',
        severity: 'error',
        level: 'error',
        raw_message: 'Server disconnected',
      },
      // desktop-commander: last event is a routine message 1 minute ago → up
      {
        id: 2,
        timestamp: '2026-03-03T14:00:00.000Z',
        source: 'mcp_file',
        server_name: 'desktop-commander',
        event_type: 'init',
        severity: 'routine',
        level: 'info',
        raw_message: 'Server started',
      },
      {
        id: 3,
        timestamp: '2026-03-03T14:04:00.000Z',
        source: 'mcp_file',
        server_name: 'desktop-commander',
        event_type: 'message',
        severity: 'routine',
        level: 'info',
        raw_message: 'Message from client: {"jsonrpc":"2.0"}',
      },
      // old-server: last event was 10 minutes ago → unknown
      {
        id: 4,
        timestamp: '2026-03-03T13:55:00.000Z',
        source: 'mcp_file',
        server_name: 'old-server',
        event_type: 'message',
        severity: 'routine',
        level: 'info',
        raw_message: 'Some old message',
      },
    ];

    const health = computeServerHealth(events, now);

    expect(health).toHaveLength(3);

    // github-mcp → down
    const gh = health.find((h) => h.server_name === 'github-mcp');
    expect(gh).toBeDefined();
    expect(gh!.status).toBe('down');
    expect(gh!.error_count).toBe(1);

    // desktop-commander → up
    const dc = health.find((h) => h.server_name === 'desktop-commander');
    expect(dc).toBeDefined();
    expect(dc!.status).toBe('up');
    expect(dc!.total_messages).toBe(2);
    expect(dc!.error_count).toBe(0);

    // old-server → unknown (>5 min since last event)
    const old = health.find((h) => h.server_name === 'old-server');
    expect(old).toBeDefined();
    expect(old!.status).toBe('unknown');
  });

  test('crash severity event → server down', () => {
    const now = new Date('2026-03-03T14:05:00.000Z').getTime();

    const events: McpEvent[] = [
      {
        id: 1,
        timestamp: '2026-03-03T14:04:00.000Z',
        source: 'mcp_file',
        server_name: 'crash-server',
        event_type: 'crash',
        severity: 'crash',
        level: 'error',
        raw_message: 'Server process crashed',
      },
    ];

    const health = computeServerHealth(events, now);
    expect(health).toHaveLength(1);
    expect(health[0].status).toBe('down');
    expect(health[0].error_count).toBe(1);
  });

  test('transport_close event → server down', () => {
    const now = new Date('2026-03-03T14:05:00.000Z').getTime();

    const events: McpEvent[] = [
      {
        id: 1,
        timestamp: '2026-03-03T14:04:30.000Z',
        source: 'mcp_file',
        server_name: 'tc-server',
        event_type: 'transport_close',
        severity: 'error',
        level: 'error',
        raw_message: 'Server transport closed unexpectedly',
      },
    ];

    const health = computeServerHealth(events, now);
    expect(health).toHaveLength(1);
    expect(health[0].status).toBe('down');
  });

  test('server health with DB round-trip', () => {
    // Insert events into real DB, query them, then compute health
    insertEvent({
      timestamp: '2026-03-03T14:00:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'init',
      severity: 'routine',
      level: 'info',
      raw_message: 'Server started',
    });

    insertEvent({
      timestamp: '2026-03-03T14:02:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'message',
      severity: 'routine',
      level: 'info',
      raw_message: 'Message from server: ping',
    });

    insertEvent({
      timestamp: '2026-03-03T14:03:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'disconnect',
      severity: 'error',
      level: 'error',
      raw_message: 'Server disconnected',
    });

    // Query events from DB
    const dbEvents = getEvents({ server_name: 'github-mcp' });
    expect(dbEvents).toHaveLength(3);

    // Compute health (using a "now" that's within 5 min of the events)
    const now = new Date('2026-03-03T14:04:00.000Z').getTime();
    const health = computeServerHealth(dbEvents, now);

    expect(health).toHaveLength(1);
    expect(health[0].server_name).toBe('github-mcp');
    expect(health[0].status).toBe('down'); // last event is disconnect
    expect(health[0].error_count).toBe(1);
    expect(health[0].total_messages).toBe(3);
  });
});

// =========================================================================
// 6. Full pipeline: parse → classify → DB → diagnose → store → query
// =========================================================================

describe('Integration: Full pipeline end-to-end', () => {
  test('log line → parse → classify → insert event → diagnose → both in DB', async () => {
    // Step 1: Parse a real log line
    const logLine =
      '2026-03-03T14:22:15.000Z [error] [github-mcp] Server transport closed unexpectedly';
    const parsed = parseMcpLogLine(logLine);
    expect(parsed).not.toBeNull();

    // Step 2: Classify
    const severity = classifyEvent(parsed!.level, parsed!.raw_message);
    expect(severity).toBe('error');

    // Step 3: Insert event
    const eventId = insertEvent({
      timestamp: parsed!.timestamp,
      source: 'mcp_file',
      server_name: parsed!.server_name,
      event_type: 'transport_close',
      severity,
      level: parsed!.level,
      raw_message: parsed!.raw_message,
    });

    // Step 4: Diagnose via pipeline with mock Ollama
    const mockClient = createMockOllamaClient();
    mockClient.triage.mockResolvedValueOnce(
      makeOllamaResponse(
        JSON.stringify({
          severity: 'error',
          category: 'transport_failure',
          summary: 'Transport closed unexpectedly — possible crash or resource issue',
          needs_deep: true,
        })
      )
    );
    mockClient.deepAnalysis.mockResolvedValueOnce(
      makeOllamaResponse(
        JSON.stringify({
          root_cause: 'Server process was killed by macOS memory pressure (jetsam)',
          evidence: 'transport closed unexpectedly after init with no graceful shutdown',
          recommendation: 'Monitor memory usage; consider reducing concurrent server count',
        }),
        'llama3.1:8b'
      )
    );

    const pipeline = new DiagnosisPipeline(mockClient, insertDiagnosis as StoreDiagnosisFn);
    const event: McpEvent = {
      id: eventId,
      timestamp: parsed!.timestamp,
      source: 'mcp_file',
      server_name: parsed!.server_name,
      event_type: 'transport_close',
      severity,
      level: parsed!.level,
      raw_message: parsed!.raw_message,
    };

    const rawLogs = [logLine].join('\n');
    const result = await pipeline.diagnose(event, rawLogs);

    expect(result).not.toBeNull();
    expect(result!.triage.tier).toBe('triage');
    expect(result!.deep).toBeDefined();
    expect(result!.deep!.tier).toBe('deep');

    // Step 5: Verify everything in the database
    const db = getDatabase();

    // Event
    const events = getEvents({ server_name: 'github-mcp' });
    expect(events).toHaveLength(1);
    expect(events[0].severity).toBe('error');

    // Diagnoses
    const diagnoses = db
      .prepare('SELECT * FROM diagnoses WHERE event_id = ? ORDER BY id')
      .all(eventId) as Array<Record<string, unknown>>;
    expect(diagnoses).toHaveLength(2);
    expect(diagnoses[0].tier).toBe('triage');
    expect(diagnoses[0].category).toBe('transport_failure');
    expect(diagnoses[1].tier).toBe('deep');
    expect(diagnoses[1].root_cause).toContain('jetsam');
    expect(diagnoses[1].recommendation).toContain('memory');

    // Step 6: Compute server health from DB events
    const now = new Date(parsed!.timestamp).getTime() + 60_000; // 1 min after event
    const health = computeServerHealth(events, now);
    expect(health).toHaveLength(1);
    expect(health[0].server_name).toBe('github-mcp');
    expect(health[0].status).toBe('down'); // transport_close → down
    expect(health[0].error_count).toBe(1);
  });
});
