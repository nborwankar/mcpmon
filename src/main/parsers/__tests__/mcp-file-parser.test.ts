import { parseMcpLogLine, parsePerServerLogLine } from '../mcp-file-parser';

describe('parseMcpLogLine', () => {
  it('parses info line', () => {
    const line = '2026-02-19T07:26:01.915Z [info] [github] Server started and connected successfully';
    const result = parseMcpLogLine(line);
    expect(result).toEqual({
      timestamp: '2026-02-19T07:26:01.915Z',
      level: 'info',
      server_name: 'github',
      raw_message: 'Server started and connected successfully',
      json_rpc_data: undefined,
    });
  });

  it('parses error line', () => {
    const line = '2026-02-19T07:26:03.808Z [error] [gdrive] Server disconnected. For troubleshooting guidance...';
    const result = parseMcpLogLine(line);
    expect(result?.level).toBe('error');
    expect(result?.server_name).toBe('gdrive');
  });

  it('parses line with JSON-RPC message', () => {
    const line = '2026-02-19T07:26:02.132Z [info] [github] Message from client: {"method":"initialize","params":{},"jsonrpc":"2.0","id":0}';
    const result = parseMcpLogLine(line);
    expect(result?.json_rpc_data).toBeDefined();
    expect(JSON.parse(result!.json_rpc_data!).method).toBe('initialize');
  });

  it('returns null for unparseable lines', () => {
    expect(parseMcpLogLine('')).toBeNull();
    expect(parseMcpLogLine('garbage')).toBeNull();
  });

  it('handles server names with spaces', () => {
    const line = '2026-02-19T07:26:01.915Z [info] [Desktop Commander] Server started and connected successfully';
    const result = parseMcpLogLine(line);
    expect(result?.server_name).toBe('Desktop Commander');
  });

  it('handles server names with special chars', () => {
    const line = '2026-02-19T07:26:02.134Z [info] [B12 Website Generator] Message from server: {"result":{}}';
    const result = parseMcpLogLine(line);
    expect(result?.server_name).toBe('B12 Website Generator');
  });

  it('parses warn level', () => {
    const line = '2026-02-19T07:26:05.000Z [warn] [slack] Connection timeout after 30s';
    const result = parseMcpLogLine(line);
    expect(result?.level).toBe('warn');
    expect(result?.server_name).toBe('slack');
    expect(result?.raw_message).toBe('Connection timeout after 30s');
  });

  it('parses debug level', () => {
    const line = '2026-02-19T07:26:05.000Z [debug] [github] Heartbeat sent';
    const result = parseMcpLogLine(line);
    expect(result?.level).toBe('debug');
  });

  it('handles JSON-RPC from server messages', () => {
    const line = '2026-02-19T07:26:02.408Z [info] [Desktop Commander] Message from server: {"result":{"protocolVersion":"2024-11-05"},"jsonrpc":"2.0","id":0}';
    const result = parseMcpLogLine(line);
    expect(result?.json_rpc_data).toBeDefined();
    const parsed = JSON.parse(result!.json_rpc_data!);
    expect(parsed.result.protocolVersion).toBe('2024-11-05');
  });

  it('does not extract invalid JSON as json_rpc_data', () => {
    const line = '2026-02-19T07:26:02.132Z [info] [github] Message from client: {not valid json}';
    const result = parseMcpLogLine(line);
    expect(result).not.toBeNull();
    expect(result?.json_rpc_data).toBeUndefined();
  });

  it('handles Read and Write Apple Notes server name', () => {
    const line = '2026-02-19T07:26:02.132Z [info] [Read and Write Apple Notes] Message from client: {"method":"initialize","params":{},"jsonrpc":"2.0","id":0}';
    const result = parseMcpLogLine(line);
    expect(result?.server_name).toBe('Read and Write Apple Notes');
    expect(result?.json_rpc_data).toBeDefined();
  });
});

describe('parsePerServerLogLine', () => {
  it('parses per-server format (server before level)', () => {
    const line = '2025-06-20T02:11:44.042Z [github] [info] Initializing server... { metadata: undefined }';
    const result = parsePerServerLogLine(line);
    expect(result?.server_name).toBe('github');
    expect(result?.level).toBe('info');
    expect(result?.raw_message).toContain('Initializing server');
  });

  it('parses per-server error format', () => {
    const line = '2025-06-20T02:11:45.000Z [slack] [error] Connection refused on port 3000';
    const result = parsePerServerLogLine(line);
    expect(result?.server_name).toBe('slack');
    expect(result?.level).toBe('error');
    expect(result?.raw_message).toBe('Connection refused on port 3000');
  });

  it('returns null for unparseable lines', () => {
    expect(parsePerServerLogLine('')).toBeNull();
    expect(parsePerServerLogLine('just some text')).toBeNull();
  });

  it('extracts JSON-RPC data from per-server logs', () => {
    const line = '2025-06-20T02:11:44.500Z [github] [info] Message from server: {"result":{"tools":[]},"jsonrpc":"2.0","id":1}';
    const result = parsePerServerLogLine(line);
    expect(result?.json_rpc_data).toBeDefined();
    const parsed = JSON.parse(result!.json_rpc_data!);
    expect(parsed.jsonrpc).toBe('2.0');
  });
});
