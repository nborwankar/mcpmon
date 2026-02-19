// src/main/llm/ollama-client.ts
// Ollama REST API client for triage and deep analysis models.

export interface OllamaConfig {
  baseUrl: string;       // default: 'http://localhost:11434'
  triageModel: string;   // default: 'llama3.2:3b'
  deepModel: string;     // default: 'llama3.1:8b'
}

export interface OllamaResponse {
  model: string;
  response: string;
  done: boolean;
  total_duration?: number;
  eval_count?: number;
}

const DEFAULT_CONFIG: OllamaConfig = {
  baseUrl: 'http://localhost:11434',
  triageModel: 'llama3.2:3b',
  deepModel: 'llama3.1:8b',
};

/** Timeout for triage calls (fast, small model). */
const TRIAGE_TIMEOUT_MS = 30_000;

/** Timeout for deep analysis calls (slower, larger model). */
const DEEP_ANALYSIS_TIMEOUT_MS = 120_000;

/** Default timeout for generate calls when not using convenience methods. */
const DEFAULT_GENERATE_TIMEOUT_MS = 60_000;

export class OllamaClient {
  private config: OllamaConfig;

  constructor(config?: Partial<OllamaConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Check if Ollama is running and which models are available.
   * Returns { running: false, models: [] } if Ollama is not reachable.
   */
  async healthCheck(): Promise<{ running: boolean; models: string[] }> {
    try {
      const response = await fetch(`${this.config.baseUrl}/api/tags`);
      if (!response.ok) {
        return { running: false, models: [] };
      }
      const data = (await response.json()) as { models?: Array<{ name: string }> };
      const models = (data.models ?? []).map((m) => m.name);
      return { running: true, models };
    } catch {
      // Connection refused or any network error — Ollama is not running.
      return { running: false, models: [] };
    }
  }

  /**
   * Generate text from a given model (non-streaming).
   *
   * Calls POST /api/generate with stream: false.
   * Throws on HTTP errors or timeouts.
   */
  async generate(
    model: string,
    systemPrompt: string,
    userPrompt: string,
    timeoutMs: number = DEFAULT_GENERATE_TIMEOUT_MS,
  ): Promise<OllamaResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${this.config.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          system: systemPrompt,
          prompt: userPrompt,
          stream: false,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'unknown error');
        throw new Error(
          `Ollama generate failed (${response.status}): ${errorText}`,
        );
      }

      const data = (await response.json()) as OllamaResponse;
      return data;
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error(
          `Ollama generate timed out after ${timeoutMs}ms (model: ${model})`,
        );
      }
      // Node 18+ fetch throws TypeError with cause for ECONNREFUSED.
      // Re-wrap for a cleaner message when Ollama is not running.
      if (err instanceof TypeError) {
        throw new Error(
          `Cannot connect to Ollama at ${this.config.baseUrl}: ${(err as Error).message}`,
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Convenience: run the triage model (fast, small) with a 30s timeout.
   */
  async triage(
    systemPrompt: string,
    userPrompt: string,
  ): Promise<OllamaResponse> {
    return this.generate(
      this.config.triageModel,
      systemPrompt,
      userPrompt,
      TRIAGE_TIMEOUT_MS,
    );
  }

  /**
   * Convenience: run the deep analysis model (slower, larger) with a 120s timeout.
   */
  async deepAnalysis(
    systemPrompt: string,
    userPrompt: string,
  ): Promise<OllamaResponse> {
    return this.generate(
      this.config.deepModel,
      systemPrompt,
      userPrompt,
      DEEP_ANALYSIS_TIMEOUT_MS,
    );
  }
}
