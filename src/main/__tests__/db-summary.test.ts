// src/main/__tests__/db-summary.test.ts
// Unit tests for insertSummary and other db.ts functions against in-memory SQLite.

// Mock Electron's `app` module before any db.ts import.
jest.mock('electron', () => ({
  app: {
    getPath: jest.fn().mockReturnValue('/tmp/mcpmon-test'),
  },
}));

// Mock fs to intercept the schema.sql read (path differs in source vs compiled).
// db.ts uses `path.join(__dirname, '..', '..', '..', 'sql', 'schema.sql')` which
// resolves differently when running from source (ts-jest) vs compiled output.
// Note: jest.mock is hoisted, so we must use jest.requireActual inside the factory.
jest.mock('fs', () => {
  const actualFs = jest.requireActual('fs');
  const actualPath = jest.requireActual('path');
  // Read the real schema from the project root (3 levels up from src/main/__tests__)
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

import {
  initDatabase,
  insertSummary,
  getDatabase,
  insertEvent,
  getEvents,
} from '../db';

// ---------------------------------------------------------------------------
// Setup: initialize an in-memory database for each test
// ---------------------------------------------------------------------------

beforeEach(() => {
  initDatabase(':memory:');
});

// ---------------------------------------------------------------------------
// Tests: insertSummary
// ---------------------------------------------------------------------------

describe('insertSummary', () => {
  test('inserts a summary row and it can be read back', () => {
    const summary = {
      server_name: 'github-mcp',
      event_type: 'message',
      severity: 'routine',
      count: 42,
      time_bucket: '2026-03-03T14:00:00.000Z',
    };

    // Should not throw
    insertSummary(summary);

    // Verify the row exists
    const db = getDatabase();
    const rows = db
      .prepare('SELECT * FROM event_summaries WHERE server_name = ?')
      .all('github-mcp') as Array<{
      id: number;
      server_name: string;
      event_type: string;
      severity: string;
      count: number;
      time_bucket: string;
      created_at: string;
    }>;

    expect(rows).toHaveLength(1);
    expect(rows[0].server_name).toBe('github-mcp');
    expect(rows[0].event_type).toBe('message');
    expect(rows[0].severity).toBe('routine');
    expect(rows[0].count).toBe(42);
    expect(rows[0].time_bucket).toBe('2026-03-03T14:00:00.000Z');
    expect(rows[0].created_at).toBeDefined();
  });

  test('inserts multiple summary rows for different servers', () => {
    insertSummary({
      server_name: 'server-a',
      event_type: 'message',
      severity: 'routine',
      count: 10,
      time_bucket: '2026-03-03T14:00:00.000Z',
    });

    insertSummary({
      server_name: 'server-b',
      event_type: 'init',
      severity: 'routine',
      count: 3,
      time_bucket: '2026-03-03T14:00:00.000Z',
    });

    insertSummary({
      server_name: 'server-a',
      event_type: 'disconnect',
      severity: 'notable',
      count: 1,
      time_bucket: '2026-03-03T15:00:00.000Z',
    });

    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM event_summaries').all();
    expect(rows).toHaveLength(3);
  });

  test('allows duplicate time_bucket entries (append-only)', () => {
    const summary = {
      server_name: 'server-a',
      event_type: 'message',
      severity: 'routine',
      count: 5,
      time_bucket: '2026-03-03T14:00:00.000Z',
    };

    // Insert the same summary twice — should create two rows (append-only design)
    insertSummary(summary);
    insertSummary(summary);

    const db = getDatabase();
    const rows = db.prepare('SELECT * FROM event_summaries').all();
    expect(rows).toHaveLength(2);
  });

  test('auto-generates id and created_at', () => {
    insertSummary({
      server_name: 'test-server',
      event_type: 'message',
      severity: 'routine',
      count: 1,
      time_bucket: '2026-03-03T14:00:00.000Z',
    });

    const db = getDatabase();
    const row = db.prepare('SELECT * FROM event_summaries').get() as {
      id: number;
      created_at: string;
    };

    expect(row.id).toBeGreaterThan(0);
    expect(row.created_at).toBeDefined();
    expect(row.created_at).not.toBe('');
  });
});

// ---------------------------------------------------------------------------
// Tests: insertSummary integrates with the full event lifecycle
// ---------------------------------------------------------------------------

describe('insertSummary integration with events', () => {
  test('events and summaries coexist in the same database', () => {
    // Insert some events
    const eventId = insertEvent({
      timestamp: '2026-03-03T14:30:00.000Z',
      source: 'mcp_file',
      server_name: 'github-mcp',
      event_type: 'message',
      severity: 'routine',
      level: 'info',
      raw_message: 'test message',
    });

    expect(eventId).toBeGreaterThan(0);

    // Insert a summary for the same server
    insertSummary({
      server_name: 'github-mcp',
      event_type: 'message',
      severity: 'routine',
      count: 15,
      time_bucket: '2026-03-03T14:00:00.000Z',
    });

    // Both tables should have data
    const events = getEvents({ server_name: 'github-mcp' });
    expect(events).toHaveLength(1);

    const db = getDatabase();
    const summaries = db
      .prepare('SELECT * FROM event_summaries WHERE server_name = ?')
      .all('github-mcp');
    expect(summaries).toHaveLength(1);
  });
});
