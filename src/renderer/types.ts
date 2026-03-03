// src/renderer/types.ts
// Global type declarations for the renderer process

import type { McpEvent, Diagnosis, ServerHealth, EventFilter } from '../shared/types';

/**
 * McpMon IPC API exposed via preload.ts on window.mcpmon.
 * Mirrors the McpMonAPI interface from shared/types.ts but declared
 * as a global Window augmentation for renderer-side usage.
 */
export interface McpMonAPI {
  onEvent: (callback: (event: McpEvent) => void) => void;
  onDiagnosis: (callback: (diagnosis: Diagnosis) => void) => void;
  onServerStatus: (callback: (status: ServerHealth[]) => void) => void;
  getEvents: (filter?: EventFilter) => Promise<McpEvent[]>;
  getServerStatus: () => Promise<ServerHealth[]>;
  submitFeedback: (diagnosisId: number, helpful: boolean, note?: string) => Promise<void>;
}

declare global {
  interface Window {
    mcpmon: McpMonAPI;
  }
}
