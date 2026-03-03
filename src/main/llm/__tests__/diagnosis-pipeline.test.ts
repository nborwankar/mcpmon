// src/main/llm/__tests__/diagnosis-pipeline.test.ts
// Unit tests for DiagnosisPipeline — OllamaClient is mocked.

import { DiagnosisPipeline, StoreDiagnosisFn } from '../diagnosis-pipeline';
import { OllamaClient, OllamaResponse } from '../ollama-client';
import type { McpEvent, Diagnosis } from '../../../shared/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeEvent(overrides?: Partial<McpEvent>): McpEvent {
  return {
    id: 42,
    timestamp: '2026-02-19T10:30:00.000Z',
    source: 'mcp_file',
    server_name: 'github-mcp',
    event_type: 'transport_close',
    severity: 'error',
    level: 'error',
    raw_message: 'Server transport closed unexpectedly',
    ...overrides,
  };
}

function makeTriageJson(overrides?: Record<string, unknown>): string {
  return JSON.stringify({
    severity: 'error',
    category: 'transport_failure',
    summary: 'MCP server transport closed unexpectedly',
    needs_deep: false,
    ...overrides,
  });
}

function makeDeepJson(overrides?: Record<string, unknown>): string {
  return JSON.stringify({
    root_cause: 'The server process was killed by macOS jetsam due to memory pressure.',
    evidence: 'Log line: Killed: 9 — exit code 137 (128+9=SIGKILL)',
    recommendation: 'Increase memory limits or reduce server workload.',
    ...overrides,
  });
}

function makeOllamaResponse(response: string, model = 'llama3.2:3b'): OllamaResponse {
  return {
    model,
    response,
    done: true,
    total_duration: 1_200_000_000,
    eval_count: 42,
  };
}

const RAW_LOGS = [
  '2026-02-19T10:29:58.000Z [info] [github-mcp] Initializing server...',
  '2026-02-19T10:29:59.000Z [error] [github-mcp] spawn npx ENOENT',
  '2026-02-19T10:30:00.000Z [error] [github-mcp] Server transport closed unexpectedly',
].join('\n');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockClient(): jest.Mocked<OllamaClient> {
  const client = new OllamaClient() as jest.Mocked<OllamaClient>;
  client.triage = jest.fn();
  client.deepAnalysis = jest.fn();
  client.healthCheck = jest.fn();
  client.generate = jest.fn();
  return client;
}

function createMockStore(): jest.Mock {
  let nextId = 1;
  return jest.fn((_diag: Omit<Diagnosis, 'id' | 'created_at'>) => nextId++);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('DiagnosisPipeline', () => {
  let client: jest.Mocked<OllamaClient>;
  let store: jest.Mock;
  let pipeline: DiagnosisPipeline;

  beforeEach(() => {
    client = createMockClient();
    store = createMockStore();
    pipeline = new DiagnosisPipeline(client, store as StoreDiagnosisFn);
  });

  // -----------------------------------------------------------------------
  // 1. Routine events are skipped
  // -----------------------------------------------------------------------
  test('returns null for routine events without calling Ollama', async () => {
    const event = makeEvent({ severity: 'routine' });
    const result = await pipeline.diagnose(event);

    expect(result).toBeNull();
    expect(client.triage).not.toHaveBeenCalled();
    expect(client.deepAnalysis).not.toHaveBeenCalled();
    expect(store).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------------------------
  // 2. Triage-only flow (needs_deep=false)
  // -----------------------------------------------------------------------
  test('runs triage only when needs_deep is false', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: false })),
    );

    const event = makeEvent();
    const result = await pipeline.diagnose(event);

    expect(result).not.toBeNull();
    expect(result!.triage).toBeDefined();
    expect(result!.deep).toBeUndefined();

    // Triage was called, deep was not
    expect(client.triage).toHaveBeenCalledTimes(1);
    expect(client.deepAnalysis).not.toHaveBeenCalled();

    // Store was called once (triage only)
    expect(store).toHaveBeenCalledTimes(1);

    // Verify stored diagnosis fields
    const storedDiag = store.mock.calls[0][0];
    expect(storedDiag.event_id).toBe(42);
    expect(storedDiag.tier).toBe('triage');
    expect(storedDiag.model).toBe('llama3.2:3b');
    expect(storedDiag.severity).toBe('error');
    expect(storedDiag.category).toBe('transport_failure');
    expect(storedDiag.summary).toBe('MCP server transport closed unexpectedly');
    expect(storedDiag.needs_deep).toBe(false);
    expect(storedDiag.duration_ms).toBeGreaterThanOrEqual(0);
  });

  // -----------------------------------------------------------------------
  // 3. Triage + deep analysis flow (needs_deep=true)
  // -----------------------------------------------------------------------
  test('runs deep analysis when triage returns needs_deep=true', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: true })),
    );
    client.deepAnalysis.mockResolvedValueOnce(
      makeOllamaResponse(makeDeepJson(), 'llama3.1:8b'),
    );

    const event = makeEvent();
    const result = await pipeline.diagnose(event, RAW_LOGS);

    expect(result).not.toBeNull();
    expect(result!.triage).toBeDefined();
    expect(result!.deep).toBeDefined();

    // Both models called
    expect(client.triage).toHaveBeenCalledTimes(1);
    expect(client.deepAnalysis).toHaveBeenCalledTimes(1);

    // Store called twice
    expect(store).toHaveBeenCalledTimes(2);

    // Check deep diagnosis fields
    const deepDiag = store.mock.calls[1][0];
    expect(deepDiag.tier).toBe('deep');
    expect(deepDiag.model).toBe('llama3.1:8b');
    expect(deepDiag.root_cause).toContain('jetsam');
    expect(deepDiag.evidence).toContain('SIGKILL');
    expect(deepDiag.recommendation).toContain('memory');
    expect(deepDiag.needs_deep).toBe(false); // deep doesn't cascade
  });

  // -----------------------------------------------------------------------
  // 4. Deep analysis skipped when no rawLogs provided
  // -----------------------------------------------------------------------
  test('skips deep analysis when needs_deep=true but no rawLogs provided', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: true })),
    );

    const event = makeEvent();
    const result = await pipeline.diagnose(event); // no rawLogs

    expect(result).not.toBeNull();
    expect(result!.triage).toBeDefined();
    expect(result!.deep).toBeUndefined();
    expect(client.deepAnalysis).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------------------------
  // 5. Processes notable and crash severities
  // -----------------------------------------------------------------------
  test.each(['notable', 'error', 'crash'] as const)(
    'processes %s severity events',
    async (severity) => {
      client.triage.mockResolvedValueOnce(
        makeOllamaResponse(makeTriageJson({ severity, needs_deep: false })),
      );

      const event = makeEvent({ severity });
      const result = await pipeline.diagnose(event);

      expect(result).not.toBeNull();
      expect(client.triage).toHaveBeenCalledTimes(1);
    },
  );

  // -----------------------------------------------------------------------
  // 6. Malformed JSON from triage LLM is handled gracefully
  // -----------------------------------------------------------------------
  test('handles malformed triage JSON with fallback values', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    client.triage.mockResolvedValueOnce(
      makeOllamaResponse('This is not valid JSON at all!'),
    );

    const event = makeEvent();
    const result = await pipeline.diagnose(event);

    expect(result).not.toBeNull();
    expect(result!.triage.severity).toBe('unknown');
    expect(result!.triage.category).toBe('unknown');
    expect(result!.triage.summary).toContain('malformed');
    expect(result!.triage.needs_deep).toBe(false);
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  // -----------------------------------------------------------------------
  // 7. Malformed JSON from deep analysis LLM is handled gracefully
  // -----------------------------------------------------------------------
  test('handles malformed deep analysis JSON with fallback values', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: true })),
    );
    client.deepAnalysis.mockResolvedValueOnce(
      makeOllamaResponse('Not JSON — just text rambling.', 'llama3.1:8b'),
    );

    const event = makeEvent();
    const result = await pipeline.diagnose(event, RAW_LOGS);

    expect(result).not.toBeNull();
    expect(result!.deep).toBeDefined();
    expect(result!.deep!.root_cause).toContain('malformed');
    expect(result!.deep!.recommendation).toContain('manually');
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  // -----------------------------------------------------------------------
  // 8. JSON wrapped in markdown fences is parsed correctly
  // -----------------------------------------------------------------------
  test('extracts JSON from markdown code fences', async () => {
    const fencedJson = '```json\n' + makeTriageJson() + '\n```';
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(fencedJson),
    );

    const event = makeEvent();
    const result = await pipeline.diagnose(event);

    expect(result).not.toBeNull();
    expect(result!.triage.severity).toBe('error');
    expect(result!.triage.category).toBe('transport_failure');
  });

  // -----------------------------------------------------------------------
  // 9. JSON with leading text is parsed correctly
  // -----------------------------------------------------------------------
  test('extracts JSON from response with leading text', async () => {
    const textThenJson = 'Here is my analysis:\n' + makeTriageJson();
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(textThenJson),
    );

    const event = makeEvent();
    const result = await pipeline.diagnose(event);

    expect(result).not.toBeNull();
    expect(result!.triage.severity).toBe('error');
    expect(result!.triage.category).toBe('transport_failure');
  });

  // -----------------------------------------------------------------------
  // 10. Ollama timeout/error on triage throws and emits 'error'
  // -----------------------------------------------------------------------
  test('emits error and throws when triage call fails', async () => {
    const ollamaError = new Error('Ollama generate timed out after 30000ms');
    client.triage.mockRejectedValueOnce(ollamaError);

    const errors: Error[] = [];
    pipeline.on('error', (err) => errors.push(err));

    const event = makeEvent();
    await expect(pipeline.diagnose(event)).rejects.toThrow(/timed out/);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBe(ollamaError);
    expect(store).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------------------------
  // 11. Ollama error on deep analysis does NOT crash pipeline
  // -----------------------------------------------------------------------
  test('deep analysis failure does not crash — triage result still returned', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: true })),
    );
    client.deepAnalysis.mockRejectedValueOnce(
      new Error('Cannot connect to Ollama'),
    );

    const errors: Error[] = [];
    pipeline.on('error', (err) => errors.push(err));

    const event = makeEvent();
    const result = await pipeline.diagnose(event, RAW_LOGS);

    // Triage succeeded
    expect(result).not.toBeNull();
    expect(result!.triage).toBeDefined();
    // Deep failed gracefully
    expect(result!.deep).toBeUndefined();
    // Error was emitted
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('Cannot connect');
    // Store called once (triage only)
    expect(store).toHaveBeenCalledTimes(1);
  });

  // -----------------------------------------------------------------------
  // 12. Triage event is emitted with the Diagnosis object
  // -----------------------------------------------------------------------
  test('emits triage event with correct Diagnosis object', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson()),
    );

    const emitted: Diagnosis[] = [];
    pipeline.on('triage', (diag) => emitted.push(diag));

    const event = makeEvent();
    await pipeline.diagnose(event);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].tier).toBe('triage');
    expect(emitted[0].event_id).toBe(42);
    expect(emitted[0].id).toBe(1); // from mock store
  });

  // -----------------------------------------------------------------------
  // 13. Deep-analysis event is emitted with the Diagnosis object
  // -----------------------------------------------------------------------
  test('emits deep-analysis event with correct Diagnosis object', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: true })),
    );
    client.deepAnalysis.mockResolvedValueOnce(
      makeOllamaResponse(makeDeepJson(), 'llama3.1:8b'),
    );

    const triageEmitted: Diagnosis[] = [];
    const deepEmitted: Diagnosis[] = [];
    pipeline.on('triage', (diag) => triageEmitted.push(diag));
    pipeline.on('deep-analysis', (diag) => deepEmitted.push(diag));

    const event = makeEvent();
    await pipeline.diagnose(event, RAW_LOGS);

    expect(triageEmitted).toHaveLength(1);
    expect(deepEmitted).toHaveLength(1);
    expect(deepEmitted[0].tier).toBe('deep');
    expect(deepEmitted[0].root_cause).toContain('jetsam');
    expect(deepEmitted[0].id).toBe(2); // second store call
  });

  // -----------------------------------------------------------------------
  // 14. duration_ms is tracked and positive
  // -----------------------------------------------------------------------
  test('records positive duration_ms for triage and deep calls', async () => {
    // Triage with a small artificial delay
    client.triage.mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return makeOllamaResponse(makeTriageJson({ needs_deep: true }));
    });
    client.deepAnalysis.mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return makeOllamaResponse(makeDeepJson(), 'llama3.1:8b');
    });

    const event = makeEvent();
    const result = await pipeline.diagnose(event, RAW_LOGS);

    expect(result!.triage.duration_ms).toBeGreaterThanOrEqual(5);
    expect(result!.deep!.duration_ms).toBeGreaterThanOrEqual(5);
  });

  // -----------------------------------------------------------------------
  // 15. storeDiagnosis callback receives correct Diagnosis shapes
  // -----------------------------------------------------------------------
  test('storeDiagnosis callback receives correct triage Diagnosis shape', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: false })),
    );

    const event = makeEvent();
    await pipeline.diagnose(event);

    expect(store).toHaveBeenCalledTimes(1);
    const diag = store.mock.calls[0][0];
    expect(diag).toEqual(
      expect.objectContaining({
        event_id: 42,
        tier: 'triage',
        model: 'llama3.2:3b',
        severity: 'error',
        category: 'transport_failure',
        summary: expect.any(String),
        needs_deep: false,
        duration_ms: expect.any(Number),
      }),
    );
    // Triage diagnosis should NOT have deep analysis fields
    expect(diag.root_cause).toBeUndefined();
    expect(diag.evidence).toBeUndefined();
    expect(diag.recommendation).toBeUndefined();
  });

  test('storeDiagnosis callback receives correct deep Diagnosis shape', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: true })),
    );
    client.deepAnalysis.mockResolvedValueOnce(
      makeOllamaResponse(makeDeepJson(), 'llama3.1:8b'),
    );

    const event = makeEvent();
    await pipeline.diagnose(event, RAW_LOGS);

    expect(store).toHaveBeenCalledTimes(2);
    const deepDiag = store.mock.calls[1][0];
    expect(deepDiag).toEqual(
      expect.objectContaining({
        event_id: 42,
        tier: 'deep',
        model: 'llama3.1:8b',
        root_cause: expect.any(String),
        evidence: expect.any(String),
        recommendation: expect.any(String),
        needs_deep: false,
        duration_ms: expect.any(Number),
      }),
    );
  });

  // -----------------------------------------------------------------------
  // 16. Throws if event.id is not set
  // -----------------------------------------------------------------------
  test('throws if event.id is not set', async () => {
    const event = makeEvent({ id: undefined });
    await expect(pipeline.diagnose(event)).rejects.toThrow(/event\.id is required/);
  });

  // -----------------------------------------------------------------------
  // 17. Config context is passed to deep analysis prompt
  // -----------------------------------------------------------------------
  test('passes config context to deep analysis when provided', async () => {
    client.triage.mockResolvedValueOnce(
      makeOllamaResponse(makeTriageJson({ needs_deep: true })),
    );
    client.deepAnalysis.mockResolvedValueOnce(
      makeOllamaResponse(makeDeepJson(), 'llama3.1:8b'),
    );

    const config = JSON.stringify({ mcpServers: { 'github-mcp': { command: 'npx' } } });
    const event = makeEvent();
    await pipeline.diagnose(event, RAW_LOGS, config);

    expect(client.deepAnalysis).toHaveBeenCalledTimes(1);
    const userPrompt = client.deepAnalysis.mock.calls[0][1];
    expect(userPrompt).toContain('MCP Server Configuration');
    expect(userPrompt).toContain('github-mcp');
  });
});
