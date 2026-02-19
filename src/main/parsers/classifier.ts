import type { EventSeverity } from '../../shared/types';

const ERROR_PATTERNS = [
  /disconnected/i,
  /transport closed unexpectedly/i,
  /timeout/i,
  /failed to/i,
  /ECONNREFUSED/i,
  /ENOTFOUND/i,
];

const NOTABLE_PATTERNS = [
  /transport closed/i,     // expected close (not "unexpectedly")
  /reconnect/i,
  /retry/i,
  /warning/i,
];

const ROUTINE_PATTERNS = [
  /Server started/i,
  /Initializing server/i,
  /Shutting down/i,
  /Message from (?:client|server)/i,
  /Generated authentication token/i,
  /notifications\//i,
];

export function classifyEvent(level: string, message: string): EventSeverity {
  // Error-level log entries are always errors
  if (level === 'error') return 'error';

  // Check error patterns first (higher priority)
  for (const pattern of ERROR_PATTERNS) {
    if (pattern.test(message)) return 'error';
  }

  // Check notable patterns (but not if also routine)
  // "transport closed unexpectedly" is error, already caught above
  // "transport closed" alone is notable
  for (const pattern of NOTABLE_PATTERNS) {
    if (pattern.test(message)) {
      return 'notable';
    }
  }

  // Everything else is routine
  return 'routine';
}
