// src/main/llm/__tests__/ollama-client.test.ts
// Unit tests for OllamaClient — all fetch calls are mocked.

import { OllamaClient, OllamaResponse } from '../ollama-client';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal successful OllamaResponse. */
function makeOllamaResponse(overrides?: Partial<OllamaResponse>): OllamaResponse {
  return {
    model: 'llama3.2:3b',
    response: 'Looks fine.',
    done: true,
    total_duration: 1_200_000_000,
    eval_count: 42,
    ...overrides,
  };
}

/** Create a mock Response for fetch. */
function mockFetchResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: new Headers(),
    redirected: false,
    statusText: 'OK',
    type: 'basic' as ResponseType,
    url: '',
    clone: () => mockFetchResponse(body, status),
    body: null,
    bodyUsed: false,
    arrayBuffer: async () => new ArrayBuffer(0),
    blob: async () => new Blob(),
    formData: async () => new FormData(),
    bytes: async () => new Uint8Array(0),
  } as Response;
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('OllamaClient', () => {
  let fetchSpy: jest.SpiedFunction<typeof global.fetch>;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      mockFetchResponse(makeOllamaResponse()),
    );
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  // -----------------------------------------------------------------------
  // 1. generate — correct request body
  // -----------------------------------------------------------------------
  test('generate sends correct request body to /api/generate', async () => {
    const client = new OllamaClient();
    await client.generate('llama3.2:3b', 'You are a triage bot.', 'Analyze this log line.');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://localhost:11434/api/generate');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });

    const body = JSON.parse(init?.body as string);
    expect(body).toEqual({
      model: 'llama3.2:3b',
      system: 'You are a triage bot.',
      prompt: 'Analyze this log line.',
      stream: false,
    });
  });

  // -----------------------------------------------------------------------
  // 2. generate — parses response correctly
  // -----------------------------------------------------------------------
  test('generate parses OllamaResponse correctly', async () => {
    const expected = makeOllamaResponse({
      model: 'llama3.1:8b',
      response: 'Root cause: timeout in transport layer.',
      eval_count: 100,
    });
    fetchSpy.mockResolvedValueOnce(mockFetchResponse(expected));

    const client = new OllamaClient();
    const result = await client.generate('llama3.1:8b', 'sys', 'usr');

    expect(result.model).toBe('llama3.1:8b');
    expect(result.response).toBe('Root cause: timeout in transport layer.');
    expect(result.done).toBe(true);
    expect(result.eval_count).toBe(100);
    expect(result.total_duration).toBe(1_200_000_000);
  });

  // -----------------------------------------------------------------------
  // 3. healthCheck — Ollama running
  // -----------------------------------------------------------------------
  test('healthCheck returns running=true and model list when Ollama responds', async () => {
    fetchSpy.mockResolvedValueOnce(
      mockFetchResponse({
        models: [
          { name: 'llama3.2:3b', size: 2_000_000_000 },
          { name: 'llama3.1:8b', size: 4_800_000_000 },
          { name: 'codellama:7b', size: 3_900_000_000 },
        ],
      }),
    );

    const client = new OllamaClient();
    const health = await client.healthCheck();

    expect(health.running).toBe(true);
    expect(health.models).toEqual(['llama3.2:3b', 'llama3.1:8b', 'codellama:7b']);

    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://localhost:11434/api/tags');
  });

  // -----------------------------------------------------------------------
  // 4. healthCheck — Ollama not running (ECONNREFUSED)
  // -----------------------------------------------------------------------
  test('healthCheck returns running=false when Ollama is not reachable', async () => {
    fetchSpy.mockRejectedValueOnce(
      new TypeError('fetch failed', {
        cause: { code: 'ECONNREFUSED' },
      }),
    );

    const client = new OllamaClient();
    const health = await client.healthCheck();

    expect(health.running).toBe(false);
    expect(health.models).toEqual([]);
  });

  // -----------------------------------------------------------------------
  // 5. Timeout handling via AbortController
  // -----------------------------------------------------------------------
  test('generate throws timeout error when AbortController fires', async () => {
    // Simulate an abort by making fetch reject with AbortError.
    fetchSpy.mockImplementationOnce((_url, init) => {
      return new Promise((_resolve, reject) => {
        // Listen for the abort signal and reject immediately.
        const signal = init?.signal as AbortSignal | undefined;
        if (signal) {
          signal.addEventListener('abort', () => {
            const err = new DOMException('The operation was aborted.', 'AbortError');
            reject(err);
          });
        }
      });
    });

    const client = new OllamaClient();
    // Use a very short timeout so the test doesn't hang.
    await expect(
      client.generate('llama3.2:3b', 'sys', 'usr', 50),
    ).rejects.toThrow(/timed out after 50ms/);
  });

  // -----------------------------------------------------------------------
  // 6. triage uses the configured triageModel
  // -----------------------------------------------------------------------
  test('triage calls generate with the triageModel', async () => {
    const client = new OllamaClient({ triageModel: 'phi3:mini' });
    await client.triage('system prompt', 'user prompt');

    const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string);
    expect(body.model).toBe('phi3:mini');
  });

  // -----------------------------------------------------------------------
  // 7. deepAnalysis uses the configured deepModel
  // -----------------------------------------------------------------------
  test('deepAnalysis calls generate with the deepModel', async () => {
    const client = new OllamaClient({ deepModel: 'mistral:7b' });
    await client.deepAnalysis('system prompt', 'user prompt');

    const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string);
    expect(body.model).toBe('mistral:7b');
  });

  // -----------------------------------------------------------------------
  // 8. Custom config overrides defaults
  // -----------------------------------------------------------------------
  test('custom config overrides all defaults', async () => {
    fetchSpy.mockResolvedValueOnce(
      mockFetchResponse({ models: [{ name: 'custom:1b' }] }),
    );

    const client = new OllamaClient({
      baseUrl: 'http://gpu-box:11434',
      triageModel: 'custom-triage:2b',
      deepModel: 'custom-deep:13b',
    });
    await client.healthCheck();

    const [url] = fetchSpy.mock.calls[0];
    expect(url).toBe('http://gpu-box:11434/api/tags');

    // Verify model names are stored by calling triage and deep.
    fetchSpy.mockResolvedValue(mockFetchResponse(makeOllamaResponse()));

    await client.triage('s', 'u');
    const triageBody = JSON.parse(fetchSpy.mock.calls[1][1]?.body as string);
    expect(triageBody.model).toBe('custom-triage:2b');

    await client.deepAnalysis('s', 'u');
    const deepBody = JSON.parse(fetchSpy.mock.calls[2][1]?.body as string);
    expect(deepBody.model).toBe('custom-deep:13b');
  });

  // -----------------------------------------------------------------------
  // Edge: generate with HTTP error status
  // -----------------------------------------------------------------------
  test('generate throws on non-OK HTTP status', async () => {
    fetchSpy.mockResolvedValueOnce(
      mockFetchResponse({ error: 'model not found' }, 404),
    );

    const client = new OllamaClient();
    await expect(
      client.generate('nonexistent:1b', 'sys', 'usr'),
    ).rejects.toThrow(/Ollama generate failed \(404\)/);
  });

  // -----------------------------------------------------------------------
  // Edge: generate when Ollama is not running (TypeError from fetch)
  // -----------------------------------------------------------------------
  test('generate throws connection error when Ollama is down', async () => {
    fetchSpy.mockRejectedValueOnce(
      new TypeError('fetch failed'),
    );

    const client = new OllamaClient();
    await expect(
      client.generate('llama3.2:3b', 'sys', 'usr'),
    ).rejects.toThrow(/Cannot connect to Ollama/);
  });
});
