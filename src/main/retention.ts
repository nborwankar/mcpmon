// src/main/retention.ts — Retention manager with scheduled pruning and freeze-on-error
//
// Wraps the DB-layer pruneOldEvents() in a scheduled runner, adds freeze-on-error
// for crash/error events, and summarizes routine events before deletion.

import { EventEmitter } from 'events';

import type {
  McpEvent,
  FrozenWindow,
  EventFilter,
} from '../shared/types';

// ---------------------------------------------------------------------------
// Types for dependency injection
// ---------------------------------------------------------------------------

/** Shape of a single event_summaries row to insert. */
export interface EventSummary {
  server_name: string;
  event_type: string;
  severity: string;
  count: number;
  time_bucket: string;
}

/** Callbacks injected at construction time to avoid importing db.ts directly. */
export interface RetentionDeps {
  pruneOldEvents: () => { deletedEvents: number; deletedWindows: number };
  insertFrozenWindow: (
    window: Omit<FrozenWindow, 'id' | 'created_at'>
  ) => number;
  getEvents?: (filter?: EventFilter) => McpEvent[];
  insertSummary?: (summary: EventSummary) => void;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const FREEZE_WINDOW_BEFORE_MS = 5 * 60 * 1000; // 5 minutes before event
const FREEZE_WINDOW_AFTER_MS = 1 * 60 * 1000; // 1 minute after event
const MCP_FILE_FREEZE_DAYS = 30;
const SYSTEM_LOG_FREEZE_DAYS = 7;

// ---------------------------------------------------------------------------
// RetentionManager
// ---------------------------------------------------------------------------

export class RetentionManager extends EventEmitter {
  private deps: RetentionDeps;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;

  constructor(deps: RetentionDeps) {
    super();
    this.deps = deps;
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /**
   * Start scheduled pruning at the given interval (default: 15 minutes).
   * If already running, stops the previous interval first.
   */
  start(intervalMs: number = DEFAULT_INTERVAL_MS): void {
    if (this.intervalHandle !== null) {
      this.stop();
    }
    this.intervalHandle = setInterval(() => {
      this.summarizeAndPrune();
    }, intervalMs);
  }

  /** Stop scheduled pruning. Idempotent. */
  stop(): void {
    if (this.intervalHandle !== null) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  /** Whether the scheduled interval is currently running. */
  get running(): boolean {
    return this.intervalHandle !== null;
  }

  // -------------------------------------------------------------------------
  // Pruning
  // -------------------------------------------------------------------------

  /**
   * Run pruning immediately. Calls the injected pruneOldEvents callback.
   * Emits 'pruned' on success, 'error' on failure.
   */
  pruneNow(): { deletedEvents: number; deletedWindows: number } | null {
    try {
      const result = this.deps.pruneOldEvents();
      this.emit('pruned', result);
      return result;
    } catch (err) {
      this.emit('error', err);
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Freeze-on-error
  // -------------------------------------------------------------------------

  /**
   * Create a frozen window around an error/crash event.
   *
   * - start_time: 5 minutes before event timestamp
   * - end_time: 1 minute after event timestamp
   * - expires_at: 30 days for mcp_file, 7 days for system_log
   */
  freezeWindow(event: McpEvent, rawLogs: string): number | null {
    try {
      const eventTime = new Date(event.timestamp).getTime();
      const startTime = new Date(eventTime - FREEZE_WINDOW_BEFORE_MS).toISOString();
      const endTime = new Date(eventTime + FREEZE_WINDOW_AFTER_MS).toISOString();

      const freezeDays =
        event.source === 'mcp_file' ? MCP_FILE_FREEZE_DAYS : SYSTEM_LOG_FREEZE_DAYS;
      const expiresAt = new Date(
        Date.now() + freezeDays * 24 * 60 * 60 * 1000
      ).toISOString();

      const windowData: Omit<FrozenWindow, 'id' | 'created_at'> = {
        trigger_event_id: event.id!,
        start_time: startTime,
        end_time: endTime,
        raw_logs: rawLogs,
        source: event.source,
        expires_at: expiresAt,
      };

      const id = this.deps.insertFrozenWindow(windowData);

      const frozenWindow: FrozenWindow = {
        id,
        ...windowData,
      };
      this.emit('frozen', frozenWindow);

      return id;
    } catch (err) {
      this.emit('error', err);
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Summarize & Prune
  // -------------------------------------------------------------------------

  /**
   * Summarize routine events into the event_summaries table, then prune.
   *
   * Groups routine events by (server_name, event_type) and inserts aggregate
   * counts with the current hour as time_bucket. Then calls pruneNow().
   */
  summarizeAndPrune(): { deletedEvents: number; deletedWindows: number } | null {
    try {
      // Only summarize if both getEvents and insertSummary are provided
      if (this.deps.getEvents && this.deps.insertSummary) {
        const routineEvents = this.deps.getEvents({
          severity: ['routine'],
        });

        if (routineEvents.length > 0) {
          // Group by (server_name, event_type)
          const groups = new Map<string, { server_name: string; event_type: string; count: number }>();

          for (const evt of routineEvents) {
            const key = `${evt.server_name}::${evt.event_type}`;
            const existing = groups.get(key);
            if (existing) {
              existing.count++;
            } else {
              groups.set(key, {
                server_name: evt.server_name,
                event_type: evt.event_type,
                count: 1,
              });
            }
          }

          // Current hour as time bucket (ISO 8601 truncated to hour)
          const now = new Date();
          const timeBucket = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            now.getHours()
          ).toISOString();

          for (const group of groups.values()) {
            this.deps.insertSummary({
              server_name: group.server_name,
              event_type: group.event_type,
              severity: 'routine',
              count: group.count,
              time_bucket: timeBucket,
            });
          }
        }
      }

      // Now prune
      return this.pruneNow();
    } catch (err) {
      this.emit('error', err);
      return null;
    }
  }
}
