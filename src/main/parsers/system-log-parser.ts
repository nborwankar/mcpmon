/**
 * macOS system log parser — parses lines from `log stream --style compact`.
 *
 * Compact format columns:
 *   Timestamp               Ty Process[PID:TID]  Message
 *   2026-02-19 07:26:01.915 Df node[12345:67890] message text here
 *
 * Type codes:
 *   Df = default, Ef = error, Db = debug, Ib = info, Ft = fault
 *
 * The first two lines of `log stream` output are filter/header lines
 * that should be skipped (return null).
 */

export interface ParsedSystemLogLine {
  timestamp: string;      // ISO 8601 converted
  process_name: string;
  pid: number;
  log_type: string;       // 'default', 'error', 'debug', 'info', 'fault'
  raw_message: string;
}

// Map two-character type codes to human-readable log type names
const TYPE_CODE_MAP: Record<string, string> = {
  Df: 'default',
  Ef: 'error',
  Db: 'debug',
  Ib: 'info',
  Ft: 'fault',
};

// Compact format regex:
//   Group 1: date+time  e.g. "2026-02-19 07:26:01.915"  (up to 6 fractional digits)
//   Group 2: type code  e.g. "Df"
//   Group 3: process    e.g. "node"
//   Group 4: PID        e.g. "12345"
//   Group 5: rest       the message after "] "
//
// TID is present in the brackets but we don't need it.
// Process names may contain dots, dashes, underscores (e.g. "com.apple.WebKit.WebContent").
const COMPACT_LINE_RE =
  /^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d{3,6})\s+([A-Z][a-z])\s+([\w.\-]+)\[(\d+):[\da-fA-F]+\]\s+(.+)$/;

/**
 * Convert a macOS log stream timestamp ("YYYY-MM-DD HH:MM:SS.ffffff")
 * to ISO 8601 format. The system log uses local time, so we append
 * the local timezone offset.
 */
function convertTimestamp(raw: string): string {
  // Replace the space between date and time with 'T'
  const isoBase = raw.replace(/\s+/, 'T');

  // Compute local timezone offset (e.g. "-08:00", "+05:30")
  const now = new Date();
  const offsetMinutes = now.getTimezoneOffset();
  if (offsetMinutes === 0) {
    return isoBase + 'Z';
  }
  // getTimezoneOffset returns minutes *behind* UTC, so invert the sign
  const sign = offsetMinutes <= 0 ? '+' : '-';
  const absMinutes = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absMinutes / 60)).padStart(2, '0');
  const mins = String(absMinutes % 60).padStart(2, '0');
  return `${isoBase}${sign}${hours}:${mins}`;
}

/**
 * Parse a single line of macOS `log stream --style compact` output.
 *
 * Returns null for:
 *   - empty / whitespace-only lines
 *   - filter header lines ("Filtering the log data using ...")
 *   - column header lines ("Timestamp               Ty ...")
 *   - any line that does not match the compact format
 */
export function parseSystemLogLine(line: string): ParsedSystemLogLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // Skip the two header lines that `log stream` emits at startup
  if (trimmed.startsWith('Filtering the log data')) return null;
  if (trimmed.startsWith('Timestamp')) return null;

  const match = COMPACT_LINE_RE.exec(trimmed);
  if (!match) return null;

  const [, rawTimestamp, typeCode, processName, pidStr, message] = match;

  const logType = TYPE_CODE_MAP[typeCode];
  if (!logType) return null; // Unknown type code — skip

  return {
    timestamp: convertTimestamp(rawTimestamp),
    process_name: processName,
    pid: parseInt(pidStr, 10),
    log_type: logType,
    raw_message: message,
  };
}
