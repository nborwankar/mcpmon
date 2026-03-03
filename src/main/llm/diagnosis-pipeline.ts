// src/main/llm/diagnosis-pipeline.ts
// Two-tier diagnosis pipeline: triage (3B) -> optional deep analysis (8B).
// Glues OllamaClient + prompts + SQLite storage together.

import { EventEmitter } from 'events';
import { OllamaClient, OllamaResponse } from './ollama-client';
import {
  TRIAGE_SYSTEM_PROMPT,
  DEEP_ANALYSIS_SYSTEM_PROMPT,
  buildTriageUserPrompt,
  buildDeepAnalysisUserPrompt,
} from './prompts';
import type { McpEvent, Diagnosis, EventSeverity } from '../../shared/types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface DiagnosisResult {
  triage: Diagnosis;
  deep?: Diagnosis;
}

/** Signature for the diagnosis storage callback (default: insertDiagnosis from db.ts). */
export type StoreDiagnosisFn = (diagnosis: Omit<Diagnosis, 'id' | 'created_at'>) => number;

/** Parsed triage JSON from the LLM. */
interface TriageOutput {
  severity: string;
  category: string;
  summary: string;
  needs_deep: boolean;
}

/** Parsed deep analysis JSON from the LLM. */
interface DeepAnalysisOutput {
  root_cause: string;
  evidence: string;
  recommendation: string;
}

/** Severities that trigger diagnosis (skip routine). */
const ACTIONABLE_SEVERITIES: EventSeverity[] = ['notable', 'error', 'crash'];

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

export class DiagnosisPipeline extends EventEmitter {
  private client: OllamaClient;
  private storeDiagnosis: StoreDiagnosisFn;

  constructor(client: OllamaClient, storeDiagnosis?: StoreDiagnosisFn) {
    super();
    this.client = client;
    // Default to a no-op that returns 0 — the real default (insertDiagnosis)
    // is injected by the caller to avoid importing db.ts here (which pulls
    // in Electron's app module and breaks unit tests).
    this.storeDiagnosis = storeDiagnosis ?? (() => 0);
  }

  /**
   * Run the two-tier diagnosis pipeline on an event.
   *
   * 1. Skip routine events (returns null).
   * 2. Triage via the small model.
   * 3. If triage says needs_deep, run deep analysis via the large model.
   * 4. Store both diagnoses in SQLite and emit events.
   *
   * @param event       The McpEvent to diagnose. Must have `id` set.
   * @param rawLogs     Optional raw log window for deep analysis context.
   * @param configContext Optional MCP server config for deep analysis context.
   * @returns The triage diagnosis and optionally the deep diagnosis, or null for routine events.
   */
  async diagnose(
    event: McpEvent,
    rawLogs?: string,
    configContext?: string,
  ): Promise<DiagnosisResult | null> {
    // 1. Skip routine events
    if (!ACTIONABLE_SEVERITIES.includes(event.severity)) {
      return null;
    }

    // Guard: event must have an id for the FK relationship
    if (event.id == null) {
      throw new Error('DiagnosisPipeline.diagnose: event.id is required');
    }

    // 2. Triage
    let triageDiagnosis: Diagnosis;
    try {
      triageDiagnosis = await this.runTriage(event);
    } catch (err) {
      this.emit('error', err);
      throw err;
    }

    const result: DiagnosisResult = { triage: triageDiagnosis };

    // 3. Deep analysis (if triage says so)
    if (triageDiagnosis.needs_deep && rawLogs) {
      try {
        const deepDiagnosis = await this.runDeepAnalysis(
          event,
          triageDiagnosis,
          rawLogs,
          configContext,
        );
        result.deep = deepDiagnosis;
      } catch (err) {
        this.emit('error', err);
        // Don't rethrow — triage already succeeded, deep failure is non-fatal
      }
    }

    return result;
  }

  // -------------------------------------------------------------------------
  // Internal: Triage
  // -------------------------------------------------------------------------

  private async runTriage(event: McpEvent): Promise<Diagnosis> {
    const userPrompt = buildTriageUserPrompt(event);

    const startMs = Date.now();
    const response: OllamaResponse = await this.client.triage(
      TRIAGE_SYSTEM_PROMPT,
      userPrompt,
    );
    const durationMs = Date.now() - startMs;

    const parsed = this.parseTriageResponse(response.response);

    const diagnosis: Omit<Diagnosis, 'id' | 'created_at'> = {
      event_id: event.id!,
      tier: 'triage',
      model: response.model,
      severity: parsed.severity,
      category: parsed.category,
      summary: parsed.summary,
      needs_deep: parsed.needs_deep,
      duration_ms: durationMs,
    };

    const id = this.storeDiagnosis(diagnosis);

    const fullDiagnosis: Diagnosis = { ...diagnosis, id };
    this.emit('triage', fullDiagnosis);
    return fullDiagnosis;
  }

  // -------------------------------------------------------------------------
  // Internal: Deep Analysis
  // -------------------------------------------------------------------------

  private async runDeepAnalysis(
    event: McpEvent,
    triageDiagnosis: Diagnosis,
    rawLogs: string,
    configContext?: string,
  ): Promise<Diagnosis> {
    const triageResult = {
      severity: triageDiagnosis.severity,
      category: triageDiagnosis.category,
      summary: triageDiagnosis.summary,
    };

    const userPrompt = buildDeepAnalysisUserPrompt(triageResult, rawLogs, configContext);

    const startMs = Date.now();
    const response: OllamaResponse = await this.client.deepAnalysis(
      DEEP_ANALYSIS_SYSTEM_PROMPT,
      userPrompt,
    );
    const durationMs = Date.now() - startMs;

    const parsed = this.parseDeepAnalysisResponse(response.response);

    const diagnosis: Omit<Diagnosis, 'id' | 'created_at'> = {
      event_id: event.id!,
      tier: 'deep',
      model: response.model,
      severity: triageDiagnosis.severity,
      category: triageDiagnosis.category,
      summary: triageDiagnosis.summary,
      root_cause: parsed.root_cause,
      evidence: parsed.evidence,
      recommendation: parsed.recommendation,
      needs_deep: false, // deep tier doesn't cascade further
      duration_ms: durationMs,
    };

    const id = this.storeDiagnosis(diagnosis);

    const fullDiagnosis: Diagnosis = { ...diagnosis, id };
    this.emit('deep-analysis', fullDiagnosis);
    return fullDiagnosis;
  }

  // -------------------------------------------------------------------------
  // JSON Parsing Helpers
  // -------------------------------------------------------------------------

  /**
   * Parse the triage model's JSON response.
   * Falls back to sensible defaults if the LLM returns malformed JSON.
   */
  private parseTriageResponse(responseText: string): TriageOutput {
    try {
      const cleaned = this.extractJson(responseText);
      const obj = JSON.parse(cleaned);
      return {
        severity: String(obj.severity ?? 'unknown'),
        category: String(obj.category ?? 'unknown'),
        summary: String(obj.summary ?? 'No summary provided'),
        needs_deep: Boolean(obj.needs_deep),
      };
    } catch {
      console.warn(
        'DiagnosisPipeline: Failed to parse triage JSON, using fallback values.',
        responseText.slice(0, 200),
      );
      return {
        severity: 'unknown',
        category: 'unknown',
        summary: 'LLM returned malformed triage response',
        needs_deep: false,
      };
    }
  }

  /**
   * Parse the deep analysis model's JSON response.
   * Falls back to sensible defaults if the LLM returns malformed JSON.
   */
  private parseDeepAnalysisResponse(responseText: string): DeepAnalysisOutput {
    try {
      const cleaned = this.extractJson(responseText);
      const obj = JSON.parse(cleaned);
      return {
        root_cause: String(obj.root_cause ?? 'Unable to determine root cause'),
        evidence: String(obj.evidence ?? 'No evidence extracted'),
        recommendation: String(obj.recommendation ?? 'No recommendation available'),
      };
    } catch {
      console.warn(
        'DiagnosisPipeline: Failed to parse deep analysis JSON, using fallback values.',
        responseText.slice(0, 200),
      );
      return {
        root_cause: 'LLM returned malformed deep analysis response',
        evidence: 'N/A',
        recommendation: 'Review raw logs manually',
      };
    }
  }

  /**
   * Attempt to extract a JSON object from LLM output that may contain
   * markdown fences or leading/trailing text.
   */
  private extractJson(text: string): string {
    // Strip markdown code fences if present
    const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
    if (fenceMatch) {
      return fenceMatch[1].trim();
    }
    // Find first { and last } to extract the JSON object
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return text.slice(firstBrace, lastBrace + 1);
    }
    // Return as-is and let JSON.parse handle (or fail)
    return text.trim();
  }
}
