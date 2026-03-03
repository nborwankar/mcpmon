// src/main/db.ts — SQLite database module for mcpmon
//
// Manages all persistent storage: events, diagnoses, feedback,
// frozen crash windows, and event summaries. Uses better-sqlite3
// for synchronous access in the Electron main process.

import Database from 'better-sqlite3';
import { app } from 'electron';
import fs from 'fs';
import path from 'path';

import type {
  McpEvent,
  Diagnosis,
  Feedback,
  FrozenWindow,
  EventFilter,
} from '../shared/types';

let db: Database.Database | null = null;

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

/**
 * Initialize the SQLite database.
 *
 * @param dbPath  Optional path to the database file. When omitted, the
 *                database is created in Electron's userData directory.
 *                Pass a path (or ':memory:') in tests to avoid requiring
 *                a running Electron app context.
 */
export function initDatabase(dbPath?: string): Database.Database {
  const resolvedPath = dbPath ?? path.join(app.getPath('userData'), 'mcpmon.db');

  db = new Database(resolvedPath);

  // Performance & safety pragmas
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  // Load and execute schema
  // Compiled output lives at dist/main/main/db.js — schema is at project root sql/
  const schemaPath = path.join(__dirname, '..', '..', '..', 'sql', 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf-8');
  db.exec(schema);

  return db;
}

/**
 * Return the raw database handle. Throws if not yet initialized.
 */
export function getDatabase(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized — call initDatabase() first');
  }
  return db;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/**
 * Insert a parsed MCP event. Returns the auto-generated row id.
 */
export function insertEvent(event: Omit<McpEvent, 'id' | 'created_at'>): number {
  const d = getDatabase();
  const stmt = d.prepare(`
    INSERT INTO events (timestamp, source, server_name, event_type, severity, level, raw_message, json_rpc_data)
    VALUES (@timestamp, @source, @server_name, @event_type, @severity, @level, @raw_message, @json_rpc_data)
  `);
  const result = stmt.run({
    timestamp: event.timestamp,
    source: event.source,
    server_name: event.server_name,
    event_type: event.event_type,
    severity: event.severity,
    level: event.level,
    raw_message: event.raw_message,
    json_rpc_data: event.json_rpc_data ?? null,
  });
  return Number(result.lastInsertRowid);
}

/**
 * Query events with optional filters for severity, server, recency, and limit.
 */
export function getEvents(filter?: EventFilter): McpEvent[] {
  const d = getDatabase();

  const clauses: string[] = [];
  const params: Record<string, unknown> = {};

  if (filter?.severity && filter.severity.length > 0) {
    // Build IN-clause with positional placeholders
    const placeholders = filter.severity.map((_, i) => `@sev${i}`);
    clauses.push(`severity IN (${placeholders.join(', ')})`);
    filter.severity.forEach((s, i) => {
      params[`sev${i}`] = s;
    });
  }

  if (filter?.server_name) {
    clauses.push('server_name = @server_name');
    params.server_name = filter.server_name;
  }

  if (filter?.since) {
    clauses.push('timestamp >= @since');
    params.since = filter.since;
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = filter?.limit ? `LIMIT ${Number(filter.limit)}` : 'LIMIT 1000';

  const sql = `SELECT * FROM events ${where} ORDER BY timestamp DESC ${limit}`;
  const stmt = d.prepare(sql);
  return stmt.all(params) as McpEvent[];
}

// ---------------------------------------------------------------------------
// Diagnoses
// ---------------------------------------------------------------------------

/**
 * Insert an LLM diagnosis result. Returns the auto-generated row id.
 */
export function insertDiagnosis(diagnosis: Omit<Diagnosis, 'id' | 'created_at'>): number {
  const d = getDatabase();
  const stmt = d.prepare(`
    INSERT INTO diagnoses (event_id, tier, model, severity, category, summary, root_cause, evidence, recommendation, needs_deep, duration_ms)
    VALUES (@event_id, @tier, @model, @severity, @category, @summary, @root_cause, @evidence, @recommendation, @needs_deep, @duration_ms)
  `);
  const result = stmt.run({
    event_id: diagnosis.event_id,
    tier: diagnosis.tier,
    model: diagnosis.model,
    severity: diagnosis.severity,
    category: diagnosis.category,
    summary: diagnosis.summary,
    root_cause: diagnosis.root_cause ?? null,
    evidence: diagnosis.evidence ?? null,
    recommendation: diagnosis.recommendation ?? null,
    needs_deep: diagnosis.needs_deep ? 1 : 0,
    duration_ms: diagnosis.duration_ms,
  });
  return Number(result.lastInsertRowid);
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

/**
 * Insert user feedback on a diagnosis. Returns the auto-generated row id.
 */
export function insertFeedback(feedback: Omit<Feedback, 'id' | 'created_at'>): number {
  const d = getDatabase();
  const stmt = d.prepare(`
    INSERT INTO feedback (diagnosis_id, helpful, user_note)
    VALUES (@diagnosis_id, @helpful, @user_note)
  `);
  const result = stmt.run({
    diagnosis_id: feedback.diagnosis_id,
    helpful: feedback.helpful ? 1 : 0,
    user_note: feedback.user_note ?? null,
  });
  return Number(result.lastInsertRowid);
}

// ---------------------------------------------------------------------------
// Frozen Windows
// ---------------------------------------------------------------------------

/**
 * Insert a frozen crash window. Returns the auto-generated row id.
 */
export function insertFrozenWindow(
  window: Omit<FrozenWindow, 'id' | 'created_at'>
): number {
  const d = getDatabase();
  const stmt = d.prepare(`
    INSERT INTO frozen_windows (trigger_event_id, start_time, end_time, raw_logs, source, expires_at)
    VALUES (@trigger_event_id, @start_time, @end_time, @raw_logs, @source, @expires_at)
  `);
  const result = stmt.run({
    trigger_event_id: window.trigger_event_id,
    start_time: window.start_time,
    end_time: window.end_time,
    raw_logs: window.raw_logs,
    source: window.source,
    expires_at: window.expires_at ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  });
  return Number(result.lastInsertRowid);
}

// ---------------------------------------------------------------------------
// Event Summaries
// ---------------------------------------------------------------------------

/**
 * Insert an aggregated event summary row (used by RetentionManager before pruning).
 */
export function insertSummary(summary: {
  server_name: string;
  event_type: string;
  severity: string;
  count: number;
  time_bucket: string;
}): void {
  const d = getDatabase();
  const stmt = d.prepare(`
    INSERT INTO event_summaries (server_name, event_type, severity, count, time_bucket)
    VALUES (@server_name, @event_type, @severity, @count, @time_bucket)
  `);
  stmt.run(summary);
}

// ---------------------------------------------------------------------------
// Ring Buffer Pruning
// ---------------------------------------------------------------------------

/**
 * Prune old events to keep database size bounded.
 *
 * Retention policy:
 *   - routine MCP file events:  >24 hours old
 *   - routine system log events: >1 hour old
 *   - expired frozen windows:    past expires_at
 *
 * Notable/error/crash events are never pruned (small volume, high value).
 */
export function pruneOldEvents(): { deletedEvents: number; deletedWindows: number } {
  const d = getDatabase();

  // Delete routine MCP file events older than 24 hours
  const mcpPrune = d.prepare(`
    DELETE FROM events
    WHERE severity = 'routine'
      AND source = 'mcp_file'
      AND created_at < datetime('now', '-24 hours')
  `);
  const mcpResult = mcpPrune.run();

  // Delete routine system log events older than 1 hour
  const sysPrune = d.prepare(`
    DELETE FROM events
    WHERE severity = 'routine'
      AND source = 'system_log'
      AND created_at < datetime('now', '-1 hours')
  `);
  const sysResult = sysPrune.run();

  // Delete expired frozen windows
  const frozenPrune = d.prepare(`
    DELETE FROM frozen_windows
    WHERE expires_at < datetime('now')
  `);
  const frozenResult = frozenPrune.run();

  return {
    deletedEvents: mcpResult.changes + sysResult.changes,
    deletedWindows: frozenResult.changes,
  };
}
