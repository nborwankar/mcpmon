/**
 * SystemLogWatcher — streams macOS system logs for MCP-related processes.
 *
 * Spawns `log stream --style compact` with a predicate that filters for
 * node, npx, claude, and electron processes. Parses each line with the
 * system log parser, classifies severity, and emits McpEvent objects
 * via a callback.
 *
 * Usage:
 *   const watcher = new SystemLogWatcher((event) => {
 *     insertEvent(event);
 *     mainWindow.webContents.send('mcpmon:event', event);
 *   });
 *   watcher.start();
 *   // ... later ...
 *   watcher.stop();
 */

import { spawn, type ChildProcess } from 'child_process';
import { parseSystemLogLine } from '../parsers/system-log-parser';
import { classifyEvent } from '../parsers/classifier';
import type { McpEvent } from '../../shared/types';

// Known MCP server names that might appear in system log messages.
// Used to extract server_name from raw message content.
const KNOWN_SERVER_PATTERNS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /mcp-server-(\S+)/i, name: '' },            // generic mcp-server-{name}
  { pattern: /\bgithub\b/i, name: 'github' },
  { pattern: /\bslack\b/i, name: 'slack' },
  { pattern: /\bgdrive\b/i, name: 'gdrive' },
  { pattern: /\bfilesystem\b/i, name: 'filesystem' },
  { pattern: /\bsqlite\b/i, name: 'sqlite' },
  { pattern: /\bpostgres\b/i, name: 'postgres' },
  { pattern: /\bbrave[-_]?search\b/i, name: 'brave-search' },
  { pattern: /\bpuppeteer\b/i, name: 'puppeteer' },
  { pattern: /\bfetch\b/i, name: 'fetch' },
  { pattern: /\bmemory\b/i, name: 'memory' },
];

/**
 * Map system log type to the `level` field used in McpEvent.
 * error/fault -> 'error', debug -> 'debug', info -> 'info', default -> 'info'
 */
function mapLogTypeToLevel(logType: string): string {
  switch (logType) {
    case 'error':
    case 'fault':
      return 'error';
    case 'debug':
      return 'debug';
    case 'info':
      return 'info';
    case 'default':
    default:
      return 'info';
  }
}

/**
 * Try to extract an MCP server name from the message content.
 * Falls back to the process name if no known server pattern matches.
 */
function extractServerName(message: string, processName: string): string {
  // Check for generic mcp-server-{name} pattern first
  const genericMatch = /mcp-server-(\S+)/i.exec(message);
  if (genericMatch) {
    return genericMatch[1];
  }

  // Check known server name patterns
  for (const { pattern, name } of KNOWN_SERVER_PATTERNS) {
    if (pattern.test(message)) {
      return name || processName;
    }
  }

  return processName;
}

/**
 * Determine event_type from the system log message content.
 * System logs capture process lifecycle and OS-level events that
 * the MCP file logs miss.
 */
function inferEventType(message: string, logType: string): string {
  const lower = message.toLowerCase();

  if (lower.includes('sandbox violation') || lower.includes('sandbox denied'))
    return 'sandbox_violation';
  if (lower.includes('crash') || lower.includes('abort'))
    return 'crash';
  if (lower.includes('memory') && (lower.includes('pressure') || lower.includes('limit')))
    return 'memory_pressure';
  if (lower.includes('sigkill') || lower.includes('sigterm') || lower.includes('signal'))
    return 'signal';
  if (lower.includes('spawn') || lower.includes('exec') || lower.includes('launch'))
    return 'process_lifecycle';
  if (lower.includes('exit') || lower.includes('terminate'))
    return 'process_lifecycle';

  if (logType === 'error' || logType === 'fault')
    return 'system_error';

  return 'system_log';
}

export type OnEventCallback = (event: McpEvent) => void;

export class SystemLogWatcher {
  private process: ChildProcess | null = null;
  private lineBuffer = '';
  private onEvent: OnEventCallback;

  constructor(onEvent: OnEventCallback) {
    this.onEvent = onEvent;
  }

  /**
   * Start streaming system logs. Spawns `log stream` as a child process
   * and begins parsing output line by line.
   */
  start(): void {
    if (this.process) {
      return; // Already running
    }

    const predicate = [
      'process CONTAINS "node"',
      'process CONTAINS "npx"',
      'process CONTAINS "claude"',
      'process CONTAINS "electron"',
    ].join(' OR ');

    this.process = spawn('log', [
      'stream',
      '--predicate', predicate,
      '--style', 'compact',
    ], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.process.stdout?.on('data', (chunk: Buffer) => {
      this.handleData(chunk.toString('utf-8'));
    });

    // stderr from `log stream` is usually empty, but capture it to avoid
    // unhandled stream errors
    this.process.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8').trim();
      if (text) {
        console.warn('[SystemLogWatcher] stderr:', text);
      }
    });

    this.process.on('error', (err) => {
      console.error('[SystemLogWatcher] spawn error:', err.message);
      this.process = null;
    });

    this.process.on('exit', (code, signal) => {
      if (code !== null && code !== 0) {
        console.warn(`[SystemLogWatcher] log stream exited with code ${code}`);
      } else if (signal) {
        // Normal — we killed it via stop()
      }
      this.process = null;
    });
  }

  /**
   * Stop the system log stream. Kills the child process.
   */
  stop(): void {
    if (this.process) {
      this.process.kill('SIGTERM');
      this.process = null;
    }
    this.lineBuffer = '';
  }

  /**
   * Whether the watcher is currently running.
   */
  get running(): boolean {
    return this.process !== null;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  /**
   * Handle raw data from stdout. Buffers partial lines and emits
   * complete lines for parsing.
   */
  private handleData(data: string): void {
    this.lineBuffer += data;
    const lines = this.lineBuffer.split('\n');

    // Last element may be a partial line — keep it in the buffer
    this.lineBuffer = lines.pop() ?? '';

    for (const line of lines) {
      this.processLine(line);
    }
  }

  /**
   * Parse a single complete line and emit an McpEvent if valid.
   */
  private processLine(line: string): void {
    const parsed = parseSystemLogLine(line);
    if (!parsed) return;

    const level = mapLogTypeToLevel(parsed.log_type);
    const severity = classifyEvent(level, parsed.raw_message);
    const serverName = extractServerName(parsed.raw_message, parsed.process_name);
    const eventType = inferEventType(parsed.raw_message, parsed.log_type);

    const event: McpEvent = {
      timestamp: parsed.timestamp,
      source: 'system_log',
      server_name: serverName,
      event_type: eventType,
      severity,
      level,
      raw_message: parsed.raw_message,
    };

    this.onEvent(event);
  }
}
