/**
 * MCP file log parser — parses lines from ~/Library/Logs/Claude/mcp.log
 * and per-server logs (mcp-server-{name}.log).
 *
 * Two formats exist:
 *   Main mcp.log:      TIMESTAMP [level] [server-name] message
 *   Per-server logs:   TIMESTAMP [server-name] [level] message
 *
 * Server names can contain spaces and special characters
 * (e.g. "Desktop Commander", "B12 Website Generator", "Read and Write Apple Notes").
 * Level is always a simple word: info, error, warn, debug.
 */

export interface ParsedLogLine {
  timestamp: string;
  level: string;
  server_name: string;
  raw_message: string;
  json_rpc_data?: string;
}

// Main mcp.log format: TIMESTAMP [level] [server-name] message
// Level is always a single word (info|error|warn|debug), so \w+ suffices.
// Server names can contain spaces/special chars, so we use [^\]]+ (anything except ']').
const MCP_LOG_RE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+\[(\w+)\]\s+\[([^\]]+)\]\s+(.+)$/;

// Per-server log format: TIMESTAMP [server-name] [level] message
// Same pattern but server and level are swapped.
const PER_SERVER_RE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+\[([^\]]+)\]\s+\[(\w+)\]\s+(.+)$/;

// Matches "Message from client: {json}" or "Message from server: {json}" at end of line.
const JSON_RPC_RE = /(?:Message from (?:client|server): )(\{.+\})$/;

/**
 * Parse a line from the main mcp.log file.
 * Format: TIMESTAMP [level] [server-name] message
 *
 * Returns null if the line does not match the expected format.
 */
export function parseMcpLogLine(line: string): ParsedLogLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const match = MCP_LOG_RE.exec(trimmed);
  if (!match) return null;

  const [, timestamp, level, server_name, message] = match;
  let json_rpc_data: string | undefined;

  const jsonMatch = JSON_RPC_RE.exec(message);
  if (jsonMatch) {
    try {
      JSON.parse(jsonMatch[1]);
      json_rpc_data = jsonMatch[1];
    } catch {
      // Not valid JSON — leave json_rpc_data undefined
    }
  }

  return { timestamp, level, server_name, raw_message: message, json_rpc_data };
}

/**
 * Parse a line from a per-server log file (mcp-server-{name}.log).
 * Format: TIMESTAMP [server-name] [level] message
 *
 * Returns null if the line does not match the expected format.
 */
export function parsePerServerLogLine(line: string): ParsedLogLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const match = PER_SERVER_RE.exec(trimmed);
  if (!match) return null;

  const [, timestamp, server_name, level, message] = match;
  let json_rpc_data: string | undefined;

  const jsonMatch = JSON_RPC_RE.exec(message);
  if (jsonMatch) {
    try {
      JSON.parse(jsonMatch[1]);
      json_rpc_data = jsonMatch[1];
    } catch {
      // Not valid JSON — leave json_rpc_data undefined
    }
  }

  return { timestamp, level, server_name, raw_message: message, json_rpc_data };
}
