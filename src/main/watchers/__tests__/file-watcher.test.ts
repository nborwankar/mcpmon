/**
 * Tests for FileWatcher — verifies that new log lines appended to files
 * in the watched directory are parsed and delivered via the onEvent callback.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { FileWatcher } from '../file-watcher';
import type { McpEvent } from '../../../shared/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Create a unique temp directory for each test */
function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mcpmon-test-'));
}

/** Wait for a condition to become true, polling every `interval` ms */
function waitFor(
  predicate: () => boolean,
  timeout = 5000,
  interval = 50,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (predicate()) return resolve();
      if (Date.now() - start > timeout) return reject(new Error('waitFor timed out'));
      setTimeout(check, interval);
    };
    check();
  });
}

/** Small sleep helper */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('FileWatcher', () => {
  let tmpDir: string;
  let watcher: FileWatcher;
  const events: McpEvent[] = [];

  beforeEach(() => {
    tmpDir = makeTmpDir();
    events.length = 0;
  });

  afterEach(async () => {
    if (watcher) {
      watcher.stop();
    }
    // Clean up temp dir
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // -----------------------------------------------------------------------
  // 1. Main mcp.log format
  // -----------------------------------------------------------------------

  test('parses new lines appended to mcp.log', async () => {
    const logFile = path.join(tmpDir, 'mcp.log');

    // Create the file with some pre-existing content that should NOT be emitted
    fs.writeFileSync(logFile, '2025-01-01T00:00:00.000Z [info] [OldServer] Old line\n');

    watcher = new FileWatcher({
      logDir: tmpDir,
      onEvent: (e) => events.push(e),
    });
    watcher.start();

    // Wait for chokidar to finish its initial scan
    await sleep(300);

    // Append new lines — these SHOULD be emitted
    fs.appendFileSync(
      logFile,
      '2025-06-15T10:30:00.000Z [info] [MyServer] Initializing server\n' +
      '2025-06-15T10:30:01.000Z [error] [MyServer] disconnected\n',
    );

    await waitFor(() => events.length >= 2);

    expect(events).toHaveLength(2);

    // First event: init
    expect(events[0].timestamp).toBe('2025-06-15T10:30:00.000Z');
    expect(events[0].source).toBe('mcp_file');
    expect(events[0].server_name).toBe('MyServer');
    expect(events[0].event_type).toBe('init');
    expect(events[0].severity).toBe('routine');
    expect(events[0].level).toBe('info');
    expect(events[0].raw_message).toBe('Initializing server');

    // Second event: disconnect (error-level + disconnected pattern = error severity)
    expect(events[1].event_type).toBe('disconnect');
    expect(events[1].severity).toBe('error');
    expect(events[1].level).toBe('error');
  });

  // -----------------------------------------------------------------------
  // 2. Per-server log format
  // -----------------------------------------------------------------------

  test('parses per-server log files (mcp-server-*.log)', async () => {
    const logFile = path.join(tmpDir, 'mcp-server-Desktop Commander.log');

    // Create with existing content (should be skipped)
    fs.writeFileSync(logFile, '2025-01-01T00:00:00.000Z [Desktop Commander] [info] old\n');

    watcher = new FileWatcher({
      logDir: tmpDir,
      onEvent: (e) => events.push(e),
    });
    watcher.start();

    await sleep(300);

    // Append new per-server formatted lines
    fs.appendFileSync(
      logFile,
      '2025-06-15T12:00:00.000Z [Desktop Commander] [info] Message from client: {"jsonrpc":"2.0","method":"ping","id":1}\n' +
      '2025-06-15T12:00:01.000Z [Desktop Commander] [warn] transport closed\n',
    );

    await waitFor(() => events.length >= 2);

    expect(events).toHaveLength(2);

    // First event: client_message with JSON-RPC data
    expect(events[0].server_name).toBe('Desktop Commander');
    expect(events[0].event_type).toBe('client_message');
    expect(events[0].severity).toBe('routine');
    expect(events[0].json_rpc_data).toBe('{"jsonrpc":"2.0","method":"ping","id":1}');

    // Second event: transport_close, notable severity
    expect(events[1].event_type).toBe('transport_close');
    expect(events[1].severity).toBe('notable');
    expect(events[1].level).toBe('warn');
  });

  // -----------------------------------------------------------------------
  // 3. File truncation / rotation
  // -----------------------------------------------------------------------

  test('handles file truncation (log rotation)', async () => {
    const logFile = path.join(tmpDir, 'mcp.log');

    // Write initial content
    fs.writeFileSync(
      logFile,
      '2025-06-15T09:00:00.000Z [info] [ServerA] Initializing server\n',
    );

    watcher = new FileWatcher({
      logDir: tmpDir,
      onEvent: (e) => events.push(e),
    });
    watcher.start();

    await sleep(300);

    // Append so the watcher processes something first
    fs.appendFileSync(
      logFile,
      '2025-06-15T09:01:00.000Z [info] [ServerA] Server started\n',
    );

    await waitFor(() => events.length >= 1);
    expect(events.length).toBeGreaterThanOrEqual(1);

    const countBefore = events.length;

    // Now TRUNCATE the file (simulating log rotation) and write new content
    fs.writeFileSync(
      logFile,
      '2025-06-15T10:00:00.000Z [error] [ServerB] disconnected\n',
    );

    await waitFor(() => events.length > countBefore);

    // The watcher should have detected the truncation and read from the start
    const lastEvent = events[events.length - 1];
    expect(lastEvent.server_name).toBe('ServerB');
    expect(lastEvent.event_type).toBe('disconnect');
    expect(lastEvent.severity).toBe('error');
  });

  // -----------------------------------------------------------------------
  // 4. Skips existing content on startup
  // -----------------------------------------------------------------------

  test('does not replay existing file content on startup', async () => {
    const logFile = path.join(tmpDir, 'mcp.log');

    // Pre-fill with many lines
    const oldLines = Array.from({ length: 10 }, (_, i) =>
      `2025-01-01T00:00:0${i}.000Z [info] [Old] line ${i}`,
    ).join('\n') + '\n';
    fs.writeFileSync(logFile, oldLines);

    watcher = new FileWatcher({
      logDir: tmpDir,
      onEvent: (e) => events.push(e),
    });
    watcher.start();

    // Wait long enough for chokidar to have processed initial scan
    await sleep(500);

    // No events should have been emitted from old content
    expect(events).toHaveLength(0);

    // Now append a new line — only this should come through
    fs.appendFileSync(
      logFile,
      '2025-06-15T11:00:00.000Z [info] [Fresh] Shutting down\n',
    );

    await waitFor(() => events.length >= 1);

    expect(events).toHaveLength(1);
    expect(events[0].server_name).toBe('Fresh');
    expect(events[0].event_type).toBe('shutdown');
  });

  // -----------------------------------------------------------------------
  // 5. Multiple files watched concurrently
  // -----------------------------------------------------------------------

  test('watches multiple log files simultaneously', async () => {
    const mainLog = path.join(tmpDir, 'mcp.log');
    const serverLog = path.join(tmpDir, 'mcp-server-Notion.log');

    fs.writeFileSync(mainLog, '');
    fs.writeFileSync(serverLog, '');

    watcher = new FileWatcher({
      logDir: tmpDir,
      onEvent: (e) => events.push(e),
    });
    watcher.start();

    await sleep(300);

    fs.appendFileSync(
      mainLog,
      '2025-06-15T08:00:00.000Z [info] [Notion] Initializing server\n',
    );

    fs.appendFileSync(
      serverLog,
      '2025-06-15T08:00:01.000Z [Notion] [info] Message from server: {"jsonrpc":"2.0","result":{},"id":1}\n',
    );

    await waitFor(() => events.length >= 2);

    const serverNames = events.map((e) => e.server_name);
    expect(serverNames).toContain('Notion');

    const types = events.map((e) => e.event_type);
    expect(types).toContain('init');
    expect(types).toContain('server_message');
  });

  // -----------------------------------------------------------------------
  // 6. inferEventType coverage
  // -----------------------------------------------------------------------

  test('infers event types correctly from messages', () => {
    // Import the function directly for unit-level testing
    const { inferEventType } = require('../file-watcher');

    expect(inferEventType('Initializing server')).toBe('init');
    expect(inferEventType('Server connected')).toBe('connected');
    expect(inferEventType('Server started')).toBe('connected');
    expect(inferEventType('transport closed unexpectedly')).toBe('transport_close');
    expect(inferEventType('transport closed')).toBe('transport_close');
    expect(inferEventType('client disconnected')).toBe('disconnect');
    expect(inferEventType('Message from client: {"jsonrpc":"2.0"}')).toBe('client_message');
    expect(inferEventType('Message from server: {"jsonrpc":"2.0"}')).toBe('server_message');
    expect(inferEventType('Shutting down server')).toBe('shutdown');
    expect(inferEventType('Some random log line')).toBe('other');
  });

  // -----------------------------------------------------------------------
  // 7. Stop method cleans up
  // -----------------------------------------------------------------------

  test('stop() prevents further events from being emitted', async () => {
    const logFile = path.join(tmpDir, 'mcp.log');
    fs.writeFileSync(logFile, '');

    watcher = new FileWatcher({
      logDir: tmpDir,
      onEvent: (e) => events.push(e),
    });
    watcher.start();

    await sleep(300);

    // Append and verify event arrives
    fs.appendFileSync(
      logFile,
      '2025-06-15T07:00:00.000Z [info] [Test] Initializing server\n',
    );
    await waitFor(() => events.length >= 1);

    // Stop the watcher
    watcher.stop();

    const countAfterStop = events.length;

    // Append more — should NOT produce events
    fs.appendFileSync(
      logFile,
      '2025-06-15T07:01:00.000Z [info] [Test] Server started\n',
    );

    await sleep(400);

    expect(events.length).toBe(countAfterStop);
  });
});
