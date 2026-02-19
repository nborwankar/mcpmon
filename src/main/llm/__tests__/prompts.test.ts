import {
  TRIAGE_SYSTEM_PROMPT,
  DEEP_ANALYSIS_SYSTEM_PROMPT,
  buildTriageUserPrompt,
  buildDeepAnalysisUserPrompt,
} from '../prompts';
import type { McpEvent } from '../../../shared/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const sampleEvent: McpEvent = {
  timestamp: '2026-02-19T10:30:00.000Z',
  source: 'mcp_file',
  server_name: 'github-mcp',
  event_type: 'transport_close',
  severity: 'error',
  level: 'error',
  raw_message: 'Server transport closed unexpectedly',
};

const eventWithJsonRpc: McpEvent = {
  timestamp: '2026-02-19T10:31:00.000Z',
  source: 'mcp_file',
  server_name: 'filesystem-mcp',
  event_type: 'message',
  severity: 'error',
  level: 'error',
  raw_message: 'JSON-RPC error response',
  json_rpc_data: '{"jsonrpc":"2.0","id":5,"error":{"code":-32601,"message":"Method not found"}}',
};

const sampleTriageResult = {
  severity: 'error',
  category: 'spawn_failure',
  summary: 'MCP server failed to spawn due to npx not being found in PATH',
};

const sampleRawLogs = [
  '2026-02-19T10:29:58.000Z [info] [github-mcp] Initializing server...',
  '2026-02-19T10:29:59.000Z [error] [github-mcp] spawn npx ENOENT',
  '2026-02-19T10:30:00.000Z [error] [github-mcp] Server transport closed unexpectedly',
].join('\n');

const sampleConfig = JSON.stringify({
  mcpServers: {
    'github-mcp': {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: '***' },
    },
  },
}, null, 2);

// ---------------------------------------------------------------------------
// Tests: TRIAGE_SYSTEM_PROMPT
// ---------------------------------------------------------------------------

describe('TRIAGE_SYSTEM_PROMPT', () => {
  it('is a non-empty string', () => {
    expect(typeof TRIAGE_SYSTEM_PROMPT).toBe('string');
    expect(TRIAGE_SYSTEM_PROMPT.length).toBeGreaterThan(100);
  });

  it('contains MCP protocol context', () => {
    expect(TRIAGE_SYSTEM_PROMPT).toContain('MCP');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('JSON-RPC');
  });

  it('describes the required output format with severity', () => {
    expect(TRIAGE_SYSTEM_PROMPT).toContain('severity');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('category');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('summary');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('needs_deep');
  });

  it('instructs JSON-only output', () => {
    expect(TRIAGE_SYSTEM_PROMPT).toContain('ONLY valid JSON');
  });

  it('covers known failure patterns', () => {
    expect(TRIAGE_SYSTEM_PROMPT).toContain('ECONNREFUSED');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('SIGKILL');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('spawn');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('timeout');
    expect(TRIAGE_SYSTEM_PROMPT).toContain('sandbox');
  });
});

// ---------------------------------------------------------------------------
// Tests: DEEP_ANALYSIS_SYSTEM_PROMPT
// ---------------------------------------------------------------------------

describe('DEEP_ANALYSIS_SYSTEM_PROMPT', () => {
  it('is a non-empty string', () => {
    expect(typeof DEEP_ANALYSIS_SYSTEM_PROMPT).toBe('string');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT.length).toBeGreaterThan(100);
  });

  it('contains deep analysis output fields', () => {
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('root_cause');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('evidence');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('recommendation');
  });

  it('covers root cause patterns', () => {
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('API key');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('npx');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('OOM');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('Sandbox');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('ECONNREFUSED');
  });

  it('instructs JSON-only output', () => {
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('ONLY valid JSON');
  });

  it('explains MCP protocol in detail', () => {
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('JSON-RPC 2.0');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('stdio');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('SSE');
    expect(DEEP_ANALYSIS_SYSTEM_PROMPT).toContain('initialize');
  });
});

// ---------------------------------------------------------------------------
// Tests: buildTriageUserPrompt
// ---------------------------------------------------------------------------

describe('buildTriageUserPrompt', () => {
  it('includes timestamp, server, and message', () => {
    const prompt = buildTriageUserPrompt(sampleEvent);
    expect(prompt).toContain(sampleEvent.timestamp);
    expect(prompt).toContain(sampleEvent.server_name);
    expect(prompt).toContain(sampleEvent.raw_message);
  });

  it('includes event type and log level', () => {
    const prompt = buildTriageUserPrompt(sampleEvent);
    expect(prompt).toContain(sampleEvent.event_type);
    expect(prompt).toContain(sampleEvent.level);
  });

  it('includes source', () => {
    const prompt = buildTriageUserPrompt(sampleEvent);
    expect(prompt).toContain(sampleEvent.source);
  });

  it('includes JSON-RPC data when present', () => {
    const prompt = buildTriageUserPrompt(eventWithJsonRpc);
    expect(prompt).toContain('JSON-RPC Data');
    expect(prompt).toContain('-32601');
    expect(prompt).toContain('Method not found');
  });

  it('omits JSON-RPC section when not present', () => {
    const prompt = buildTriageUserPrompt(sampleEvent);
    expect(prompt).not.toContain('JSON-RPC Data');
  });
});

// ---------------------------------------------------------------------------
// Tests: buildDeepAnalysisUserPrompt
// ---------------------------------------------------------------------------

describe('buildDeepAnalysisUserPrompt', () => {
  it('includes triage result fields', () => {
    const prompt = buildDeepAnalysisUserPrompt(sampleTriageResult, sampleRawLogs);
    expect(prompt).toContain(sampleTriageResult.severity);
    expect(prompt).toContain(sampleTriageResult.category);
    expect(prompt).toContain(sampleTriageResult.summary);
  });

  it('includes raw logs', () => {
    const prompt = buildDeepAnalysisUserPrompt(sampleTriageResult, sampleRawLogs);
    expect(prompt).toContain('spawn npx ENOENT');
    expect(prompt).toContain('Initializing server');
    expect(prompt).toContain('transport closed unexpectedly');
  });

  it('includes config context when provided', () => {
    const prompt = buildDeepAnalysisUserPrompt(sampleTriageResult, sampleRawLogs, sampleConfig);
    expect(prompt).toContain('MCP Server Configuration');
    expect(prompt).toContain('github-mcp');
    expect(prompt).toContain('@modelcontextprotocol/server-github');
  });

  it('works without config context', () => {
    const prompt = buildDeepAnalysisUserPrompt(sampleTriageResult, sampleRawLogs);
    expect(prompt).not.toContain('MCP Server Configuration');
    // Should still have triage + logs
    expect(prompt).toContain('Triage Result');
    expect(prompt).toContain('Raw Log Window');
  });

  it('structures the prompt with clear sections', () => {
    const prompt = buildDeepAnalysisUserPrompt(sampleTriageResult, sampleRawLogs, sampleConfig);
    expect(prompt).toContain('## Triage Result');
    expect(prompt).toContain('## Raw Log Window');
    expect(prompt).toContain('## MCP Server Configuration');
  });
});
