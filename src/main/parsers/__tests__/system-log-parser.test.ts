import { parseSystemLogLine } from '../system-log-parser';

describe('parseSystemLogLine', () => {
  // -----------------------------------------------------------------------
  // Standard compact format lines
  // -----------------------------------------------------------------------

  it('parses a default (Df) log line', () => {
    const line = '2026-02-19 07:26:01.915 Df node[12345:67890] message text here';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.process_name).toBe('node');
    expect(result!.pid).toBe(12345);
    expect(result!.log_type).toBe('default');
    expect(result!.raw_message).toBe('message text here');
  });

  it('parses an error (Ef) log line', () => {
    const line = '2026-02-19 07:26:02.132 Ef Claude[23456:78901] (com.apple.security) Sandbox violation denied file-read-data /private/tmp';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.process_name).toBe('Claude');
    expect(result!.pid).toBe(23456);
    expect(result!.log_type).toBe('error');
    expect(result!.raw_message).toContain('Sandbox violation');
  });

  it('parses a debug (Db) log line', () => {
    const line = '2026-02-19 07:26:03.808 Db npx[34567:89012] some debug message';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.process_name).toBe('npx');
    expect(result!.pid).toBe(34567);
    expect(result!.log_type).toBe('debug');
    expect(result!.raw_message).toBe('some debug message');
  });

  it('parses an info (Ib) log line', () => {
    const line = '2026-02-19 12:00:00.000 Ib electron[99999:11111] App ready';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.process_name).toBe('electron');
    expect(result!.pid).toBe(99999);
    expect(result!.log_type).toBe('info');
    expect(result!.raw_message).toBe('App ready');
  });

  it('parses a fault (Ft) log line', () => {
    const line = '2026-02-19 08:15:30.123456 Ft node[5678:9999] Fatal memory allocation failure';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.log_type).toBe('fault');
    expect(result!.raw_message).toBe('Fatal memory allocation failure');
  });

  // -----------------------------------------------------------------------
  // Complex process names
  // -----------------------------------------------------------------------

  it('handles process names with dots', () => {
    const line = '2026-02-19 07:26:01.915 Df com.apple.WebKit.WebContent[12345:67890] some webkit message';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.process_name).toBe('com.apple.WebKit.WebContent');
  });

  it('handles process names with dashes', () => {
    const line = '2026-02-19 07:26:01.915 Df mcp-server-github[12345:67890] server started';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.process_name).toBe('mcp-server-github');
  });

  it('handles process names with underscores', () => {
    const line = '2026-02-19 07:26:01.915 Df node_worker[12345:67890] thread pool ready';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.process_name).toBe('node_worker');
  });

  // -----------------------------------------------------------------------
  // Timestamp conversion
  // -----------------------------------------------------------------------

  it('converts timestamp to ISO 8601 with T separator', () => {
    const line = '2026-02-19 07:26:01.915 Df node[12345:67890] test';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    // Should have T separator and timezone info
    expect(result!.timestamp).toContain('T');
    expect(result!.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,6}/);
    // Should end with either Z or a timezone offset like +HH:MM or -HH:MM
    expect(result!.timestamp).toMatch(/(Z|[+-]\d{2}:\d{2})$/);
  });

  it('handles timestamps with 6-digit fractional seconds', () => {
    const line = '2026-02-19 07:26:01.915123 Df node[12345:67890] microsecond precision';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.timestamp).toContain('915123');
  });

  it('handles timestamps with 3-digit fractional seconds', () => {
    const line = '2026-02-19 07:26:01.915 Df node[12345:67890] millisecond precision';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.timestamp).toContain('915');
  });

  // -----------------------------------------------------------------------
  // Filter and header lines — should return null
  // -----------------------------------------------------------------------

  it('returns null for filter header line', () => {
    const line = 'Filtering the log data using "process CONTAINS "node" OR process CONTAINS "npx" OR process CONTAINS "claude""';
    expect(parseSystemLogLine(line)).toBeNull();
  });

  it('returns null for column header line', () => {
    const line = 'Timestamp               Ty Process[PID:TID]';
    expect(parseSystemLogLine(line)).toBeNull();
  });

  // -----------------------------------------------------------------------
  // Empty and garbage lines — should return null
  // -----------------------------------------------------------------------

  it('returns null for empty string', () => {
    expect(parseSystemLogLine('')).toBeNull();
  });

  it('returns null for whitespace-only string', () => {
    expect(parseSystemLogLine('   \t  ')).toBeNull();
  });

  it('returns null for random garbage', () => {
    expect(parseSystemLogLine('this is not a log line at all')).toBeNull();
  });

  it('returns null for partial/truncated lines', () => {
    expect(parseSystemLogLine('2026-02-19 07:26:01.915 Df')).toBeNull();
  });

  it('returns null for lines missing process brackets', () => {
    expect(parseSystemLogLine('2026-02-19 07:26:01.915 Df node message without brackets')).toBeNull();
  });

  // -----------------------------------------------------------------------
  // Hex thread IDs
  // -----------------------------------------------------------------------

  it('handles hex thread IDs in the PID:TID brackets', () => {
    const line = '2026-02-19 07:26:01.915 Df node[12345:abcdef] hex thread ID';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.pid).toBe(12345);
    expect(result!.raw_message).toBe('hex thread ID');
  });

  // -----------------------------------------------------------------------
  // Messages with special content
  // -----------------------------------------------------------------------

  it('preserves parenthetical subsystem prefixes in messages', () => {
    const line = '2026-02-19 07:26:02.132 Ef Claude[23456:78901] (com.apple.security) Sandbox violation';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.raw_message).toBe('(com.apple.security) Sandbox violation');
  });

  it('handles messages with colons and paths', () => {
    const line = '2026-02-19 07:26:02.132 Df node[12345:67890] Loading config from: /Users/test/.config/mcp.json';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.raw_message).toBe('Loading config from: /Users/test/.config/mcp.json');
  });

  it('handles messages with square brackets', () => {
    const line = '2026-02-19 07:26:02.132 Df node[12345:67890] [WARNING] connection pool exhausted';
    const result = parseSystemLogLine(line);
    expect(result).not.toBeNull();
    expect(result!.raw_message).toBe('[WARNING] connection pool exhausted');
  });
});
