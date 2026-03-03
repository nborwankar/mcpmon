// src/main/__tests__/retention.test.ts
// Unit tests for RetentionManager — all DB calls are mocked via dependency injection.

import { RetentionManager, RetentionDeps, EventSummary } from '../retention';
import type { McpEvent, FrozenWindow } from '../../shared/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal McpEvent for testing. */
function makeEvent(overrides?: Partial<McpEvent>): McpEvent {
  return {
    id: 1,
    timestamp: '2026-03-03T10:00:00.000Z',
    source: 'mcp_file',
    server_name: 'test-server',
    event_type: 'message',
    severity: 'routine',
    level: 'info',
    raw_message: 'test log line',
    created_at: '2026-03-03T10:00:00.000Z',
    ...overrides,
  };
}

/** Deps with all members guaranteed to be jest.Mock. */
interface MockDeps {
  pruneOldEvents: jest.Mock;
  insertFrozenWindow: jest.Mock;
  getEvents: jest.Mock;
  insertSummary: jest.Mock;
}

/** Build mock RetentionDeps with jest.fn() stubs. */
function makeDeps(overrides?: Partial<MockDeps>): MockDeps {
  return {
    pruneOldEvents: jest.fn().mockReturnValue({ deletedEvents: 5, deletedWindows: 1 }),
    insertFrozenWindow: jest.fn().mockReturnValue(42),
    getEvents: jest.fn().mockReturnValue([]),
    insertSummary: jest.fn(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('RetentionManager', () => {
  // Use fake timers throughout to control setInterval
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // -----------------------------------------------------------------------
  // 1. start() sets up interval, stop() clears it
  // -----------------------------------------------------------------------
  test('start() sets up interval and stop() clears it', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    expect(mgr.running).toBe(false);

    mgr.start(1000);
    expect(mgr.running).toBe(true);

    mgr.stop();
    expect(mgr.running).toBe(false);
  });

  test('start() calls summarizeAndPrune on interval tick', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    mgr.start(1000);

    // No calls yet
    expect(deps.pruneOldEvents).not.toHaveBeenCalled();

    // Advance one interval
    jest.advanceTimersByTime(1000);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);

    // Advance another interval
    jest.advanceTimersByTime(1000);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(2);

    mgr.stop();
  });

  test('start() replaces previous interval if called twice', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    mgr.start(500);
    mgr.start(2000); // should stop the 500ms one and start 2000ms

    expect(mgr.running).toBe(true);

    // Advance 1500ms — old 500ms would have fired 3 times, new 2000ms fires 0
    jest.advanceTimersByTime(1500);
    expect(deps.pruneOldEvents).not.toHaveBeenCalled();

    // Advance to 2000ms total
    jest.advanceTimersByTime(500);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);

    mgr.stop();
  });

  // -----------------------------------------------------------------------
  // 2. pruneNow() calls the pruneOldEvents callback
  // -----------------------------------------------------------------------
  test('pruneNow() calls pruneOldEvents and returns result', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    const result = mgr.pruneNow();

    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ deletedEvents: 5, deletedWindows: 1 });
  });

  // -----------------------------------------------------------------------
  // 3. freezeWindow() creates correct frozen window with proper expiration
  // -----------------------------------------------------------------------
  test('freezeWindow() creates frozen window with correct time boundaries', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    const event = makeEvent({
      id: 10,
      timestamp: '2026-03-03T12:00:00.000Z',
      source: 'mcp_file',
      severity: 'crash',
    });

    const id = mgr.freezeWindow(event, 'raw log content here');

    expect(id).toBe(42);
    expect(deps.insertFrozenWindow).toHaveBeenCalledTimes(1);

    const call = deps.insertFrozenWindow.mock.calls[0][0] as Omit<FrozenWindow, 'id' | 'created_at'>;

    // start_time = 5 minutes before event
    expect(call.start_time).toBe('2026-03-03T11:55:00.000Z');
    // end_time = 1 minute after event
    expect(call.end_time).toBe('2026-03-03T12:01:00.000Z');
    expect(call.trigger_event_id).toBe(10);
    expect(call.raw_logs).toBe('raw log content here');
    expect(call.source).toBe('mcp_file');
  });

  // -----------------------------------------------------------------------
  // 4. MCP file freeze = 30 days, system log freeze = 7 days
  // -----------------------------------------------------------------------
  test('freezeWindow() sets 30-day expiration for mcp_file source', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    const now = Date.now();
    jest.setSystemTime(now);

    const event = makeEvent({ id: 1, source: 'mcp_file', severity: 'error' });
    mgr.freezeWindow(event, 'logs');

    const call = deps.insertFrozenWindow.mock.calls[0][0];
    const expiresAt = new Date(call.expires_at).getTime();
    const expected = now + 30 * 24 * 60 * 60 * 1000;

    // Allow 1 second tolerance for test execution time
    expect(Math.abs(expiresAt - expected)).toBeLessThan(1000);
  });

  test('freezeWindow() sets 7-day expiration for system_log source', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    const now = Date.now();
    jest.setSystemTime(now);

    const event = makeEvent({ id: 2, source: 'system_log', severity: 'crash' });
    mgr.freezeWindow(event, 'system logs');

    const call = deps.insertFrozenWindow.mock.calls[0][0];
    const expiresAt = new Date(call.expires_at).getTime();
    const expected = now + 7 * 24 * 60 * 60 * 1000;

    expect(Math.abs(expiresAt - expected)).toBeLessThan(1000);
  });

  // -----------------------------------------------------------------------
  // 5. summarizeAndPrune() inserts summaries before pruning
  // -----------------------------------------------------------------------
  test('summarizeAndPrune() groups events and inserts summaries before pruning', () => {
    const deps = makeDeps({
      getEvents: jest.fn().mockReturnValue([
        makeEvent({ server_name: 'server-a', event_type: 'message' }),
        makeEvent({ server_name: 'server-a', event_type: 'message' }),
        makeEvent({ server_name: 'server-a', event_type: 'init' }),
        makeEvent({ server_name: 'server-b', event_type: 'message' }),
      ]),
    });
    const mgr = new RetentionManager(deps);

    const result = mgr.summarizeAndPrune();

    // Should have queried for routine events
    expect(deps.getEvents).toHaveBeenCalledWith({ severity: ['routine'] });

    // Should have inserted 3 summary groups:
    //   server-a::message (count: 2)
    //   server-a::init    (count: 1)
    //   server-b::message (count: 1)
    expect(deps.insertSummary).toHaveBeenCalledTimes(3);

    const summaries = deps.insertSummary.mock.calls.map(
      (c: [EventSummary]) => c[0]
    );

    // Find server-a::message
    const groupA = summaries.find(
      (s: EventSummary) => s.server_name === 'server-a' && s.event_type === 'message'
    );
    expect(groupA).toBeDefined();
    expect(groupA!.count).toBe(2);
    expect(groupA!.severity).toBe('routine');

    // Find server-a::init
    const groupAInit = summaries.find(
      (s: EventSummary) => s.server_name === 'server-a' && s.event_type === 'init'
    );
    expect(groupAInit).toBeDefined();
    expect(groupAInit!.count).toBe(1);

    // Find server-b::message
    const groupB = summaries.find(
      (s: EventSummary) => s.server_name === 'server-b' && s.event_type === 'message'
    );
    expect(groupB).toBeDefined();
    expect(groupB!.count).toBe(1);

    // Pruning still happens after summarization
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ deletedEvents: 5, deletedWindows: 1 });
  });

  test('summarizeAndPrune() skips summarization when getEvents not provided', () => {
    // Construct deps without optional callbacks
    const pruneOldEvents = jest.fn().mockReturnValue({ deletedEvents: 5, deletedWindows: 1 });
    const insertFrozenWindow = jest.fn().mockReturnValue(42);

    const mgr = new RetentionManager({ pruneOldEvents, insertFrozenWindow });
    const result = mgr.summarizeAndPrune();

    // Should still prune
    expect(pruneOldEvents).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ deletedEvents: 5, deletedWindows: 1 });
  });

  test('summarizeAndPrune() skips summarization when no routine events exist', () => {
    const deps = makeDeps({
      getEvents: jest.fn().mockReturnValue([]),
    });
    const mgr = new RetentionManager(deps);

    mgr.summarizeAndPrune();

    expect(deps.getEvents).toHaveBeenCalled();
    expect(deps.insertSummary).not.toHaveBeenCalled();
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);
  });

  // -----------------------------------------------------------------------
  // 6. Events are emitted on prune and freeze
  // -----------------------------------------------------------------------
  test('emits "pruned" event with result on successful prune', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    const handler = jest.fn();
    mgr.on('pruned', handler);

    mgr.pruneNow();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ deletedEvents: 5, deletedWindows: 1 });
  });

  test('emits "frozen" event with frozen window data on freeze', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    const handler = jest.fn();
    mgr.on('frozen', handler);

    const event = makeEvent({ id: 5, severity: 'crash', source: 'system_log' });
    mgr.freezeWindow(event, 'crash logs');

    expect(handler).toHaveBeenCalledTimes(1);
    const frozenData = handler.mock.calls[0][0] as FrozenWindow;
    expect(frozenData.id).toBe(42);
    expect(frozenData.trigger_event_id).toBe(5);
    expect(frozenData.source).toBe('system_log');
    expect(frozenData.raw_logs).toBe('crash logs');
  });

  // -----------------------------------------------------------------------
  // 7. Error in pruning doesn't crash (emits 'error' event)
  // -----------------------------------------------------------------------
  test('pruneNow() emits "error" and returns null on failure', () => {
    const deps = makeDeps({
      pruneOldEvents: jest.fn().mockImplementation(() => {
        throw new Error('DB locked');
      }),
    });
    const mgr = new RetentionManager(deps);

    const errorHandler = jest.fn();
    mgr.on('error', errorHandler);

    const result = mgr.pruneNow();

    expect(result).toBeNull();
    expect(errorHandler).toHaveBeenCalledTimes(1);
    expect(errorHandler.mock.calls[0][0]).toBeInstanceOf(Error);
    expect((errorHandler.mock.calls[0][0] as Error).message).toBe('DB locked');
  });

  test('freezeWindow() emits "error" and returns null on failure', () => {
    const deps = makeDeps({
      insertFrozenWindow: jest.fn().mockImplementation(() => {
        throw new Error('disk full');
      }),
    });
    const mgr = new RetentionManager(deps);

    const errorHandler = jest.fn();
    mgr.on('error', errorHandler);

    const event = makeEvent({ id: 3, severity: 'error' });
    const result = mgr.freezeWindow(event, 'logs');

    expect(result).toBeNull();
    expect(errorHandler).toHaveBeenCalledTimes(1);
    expect((errorHandler.mock.calls[0][0] as Error).message).toBe('disk full');
  });

  test('summarizeAndPrune() emits "error" and returns null when getEvents throws', () => {
    const deps = makeDeps({
      getEvents: jest.fn().mockImplementation(() => {
        throw new Error('query failed');
      }),
    });
    const mgr = new RetentionManager(deps);

    const errorHandler = jest.fn();
    mgr.on('error', errorHandler);

    const result = mgr.summarizeAndPrune();

    expect(result).toBeNull();
    expect(errorHandler).toHaveBeenCalledTimes(1);
    // pruneOldEvents should NOT have been called since error was in summarization
    expect(deps.pruneOldEvents).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------------------------
  // 8. Multiple start/stop cycles work correctly
  // -----------------------------------------------------------------------
  test('multiple start/stop cycles work correctly', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    // First cycle
    mgr.start(1000);
    expect(mgr.running).toBe(true);
    jest.advanceTimersByTime(1000);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);
    mgr.stop();
    expect(mgr.running).toBe(false);

    // After stop, no more ticks
    jest.advanceTimersByTime(5000);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);

    // Second cycle
    mgr.start(500);
    expect(mgr.running).toBe(true);
    jest.advanceTimersByTime(500);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(500);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(3);
    mgr.stop();
    expect(mgr.running).toBe(false);

    // Third cycle — different interval
    mgr.start(2000);
    jest.advanceTimersByTime(2000);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(4);
    mgr.stop();
  });

  test('stop() is idempotent — calling it multiple times does not throw', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    // Stop without start
    expect(() => mgr.stop()).not.toThrow();
    expect(mgr.running).toBe(false);

    // Start then stop multiple times
    mgr.start(1000);
    mgr.stop();
    mgr.stop();
    mgr.stop();
    expect(mgr.running).toBe(false);
  });

  // -----------------------------------------------------------------------
  // Edge cases
  // -----------------------------------------------------------------------
  test('default interval is 15 minutes (900000 ms)', () => {
    const deps = makeDeps();
    const mgr = new RetentionManager(deps);

    mgr.start(); // no argument — should use default

    // Should not fire at 14 minutes
    jest.advanceTimersByTime(14 * 60 * 1000);
    expect(deps.pruneOldEvents).not.toHaveBeenCalled();

    // Should fire at 15 minutes
    jest.advanceTimersByTime(1 * 60 * 1000);
    expect(deps.pruneOldEvents).toHaveBeenCalledTimes(1);

    mgr.stop();
  });

  test('summarizeAndPrune() sets time_bucket to current hour', () => {
    const deps = makeDeps({
      getEvents: jest.fn().mockReturnValue([
        makeEvent({ server_name: 'srv', event_type: 'msg' }),
      ]),
    });
    const mgr = new RetentionManager(deps);

    // Set a known time
    const knownTime = new Date('2026-03-03T14:37:22.000Z');
    jest.setSystemTime(knownTime);

    mgr.summarizeAndPrune();

    const summary = deps.insertSummary.mock.calls[0][0] as EventSummary;
    // time_bucket should be truncated to the hour
    const bucket = new Date(summary.time_bucket);
    expect(bucket.getMinutes()).toBe(0);
    expect(bucket.getSeconds()).toBe(0);
    expect(bucket.getMilliseconds()).toBe(0);
  });
});
