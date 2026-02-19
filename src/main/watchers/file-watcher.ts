/**
 * FileWatcher — watches ~/Library/Logs/Claude/*.log for new MCP events.
 *
 * Uses chokidar to watch the log directory. On each file change it reads
 * only the bytes appended since the last read, splits them into lines,
 * parses each line with the appropriate parser, classifies severity, infers
 * event_type, and calls the provided `onEvent` callback.
 *
 * Handles file truncation/rotation: if the current file size is smaller
 * than the recorded read position the position resets to 0.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as chokidar from 'chokidar';

import type { McpEvent, EventSeverity } from '../../shared/types';
import { parseMcpLogLine, parsePerServerLogLine } from '../parsers/mcp-file-parser';
import type { ParsedLogLine } from '../parsers/mcp-file-parser';
import { classifyEvent } from '../parsers/classifier';

// ---------------------------------------------------------------------------
// Event-type inference
// ---------------------------------------------------------------------------

const EVENT_TYPE_PATTERNS: Array<{ pattern: RegExp; type: string }> = [
  { pattern: /Initializing server/i,                        type: 'init' },
  { pattern: /transport closed unexpectedly/i,              type: 'transport_close' },
  { pattern: /transport closed/i,                           type: 'transport_close' },
  { pattern: /disconnected/i,                               type: 'disconnect' },
  { pattern: /Server started|Server connected/i,            type: 'connected' },
  { pattern: /Message from client/i,                        type: 'client_message' },
  { pattern: /Message from server/i,                        type: 'server_message' },
  { pattern: /Shutting down/i,                              type: 'shutdown' },
];

export function inferEventType(message: string): string {
  for (const { pattern, type } of EVENT_TYPE_PATTERNS) {
    if (pattern.test(message)) return type;
  }
  return 'other';
}

// ---------------------------------------------------------------------------
// FileWatcher
// ---------------------------------------------------------------------------

export interface FileWatcherOptions {
  /** Directory to watch. Defaults to ~/Library/Logs/Claude */
  logDir?: string;
  /** Called for every parsed MCP event */
  onEvent: (event: McpEvent) => void;
}

export class FileWatcher {
  private logDir: string;
  private onEvent: (event: McpEvent) => void;
  private watcher: chokidar.FSWatcher | null = null;

  /** Map of absolute file path -> byte offset of last read position */
  private filePositions: Map<string, number> = new Map();

  /** Leftover partial line from last read (file may be appended mid-line) */
  private partialLines: Map<string, string> = new Map();

  constructor(options: FileWatcherOptions) {
    this.logDir = options.logDir ?? path.join(os.homedir(), 'Library', 'Logs', 'Claude');
    this.onEvent = options.onEvent;
  }

  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  start(): void {
    if (this.watcher) return; // already running

    const globPattern = path.join(this.logDir, '*.log');

    this.watcher = chokidar.watch(globPattern, {
      persistent: true,
      ignoreInitial: false,      // we want `add` events for existing files
      awaitWriteFinish: false,   // read immediately
      alwaysStat: true,          // we need stat.size on every event
    });

    this.watcher.on('add', (filePath: string, stats?: fs.Stats) => {
      // Seed position to current EOF so we don't replay old content
      const size = stats?.size ?? this.safeFileSize(filePath);
      this.filePositions.set(filePath, size);
      this.partialLines.set(filePath, '');
    });

    this.watcher.on('change', (filePath: string, stats?: fs.Stats) => {
      this.processFile(filePath, stats);
    });
  }

  stop(): void {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    this.filePositions.clear();
    this.partialLines.clear();
  }

  // -----------------------------------------------------------------------
  // Internals
  // -----------------------------------------------------------------------

  private safeFileSize(filePath: string): number {
    try {
      return fs.statSync(filePath).size;
    } catch {
      return 0;
    }
  }

  private processFile(filePath: string, stats?: fs.Stats): void {
    const currentSize = stats?.size ?? this.safeFileSize(filePath);
    let lastPos = this.filePositions.get(filePath) ?? 0;

    // Handle truncation / rotation: file shrank
    if (currentSize < lastPos) {
      lastPos = 0;
      this.partialLines.set(filePath, '');
    }

    if (currentSize === lastPos) return; // nothing new

    // Read the new bytes
    const fd = fs.openSync(filePath, 'r');
    try {
      const bytesToRead = currentSize - lastPos;
      const buffer = Buffer.alloc(bytesToRead);
      fs.readSync(fd, buffer, 0, bytesToRead, lastPos);

      const chunk = buffer.toString('utf-8');
      const partial = this.partialLines.get(filePath) ?? '';
      const combined = partial + chunk;

      // Split into lines; last element may be a partial line if no trailing newline
      const parts = combined.split('\n');
      const trailingNewline = combined.endsWith('\n');

      // If chunk ends with newline, last part is '' and all are complete.
      // Otherwise the last part is a partial line we need to carry forward.
      if (trailingNewline) {
        this.partialLines.set(filePath, '');
      } else {
        this.partialLines.set(filePath, parts.pop()!);
      }

      // Process complete lines
      const basename = path.basename(filePath);
      const isPerServer = basename.startsWith('mcp-server-');

      for (const line of parts) {
        if (!line.trim()) continue;

        const parsed: ParsedLogLine | null = isPerServer
          ? parsePerServerLogLine(line)
          : parseMcpLogLine(line);

        if (!parsed) continue;

        const severity: EventSeverity = classifyEvent(parsed.level, parsed.raw_message);
        const event_type = inferEventType(parsed.raw_message);

        const event: McpEvent = {
          timestamp: parsed.timestamp,
          source: 'mcp_file',
          server_name: parsed.server_name,
          event_type,
          severity,
          level: parsed.level,
          raw_message: parsed.raw_message,
          json_rpc_data: parsed.json_rpc_data,
        };

        this.onEvent(event);
      }

      this.filePositions.set(filePath, currentSize);
    } finally {
      fs.closeSync(fd);
    }
  }
}
