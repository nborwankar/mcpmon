// src/shared/types.ts

export type EventSeverity = 'routine' | 'notable' | 'error' | 'crash';
export type LogSource = 'mcp_file' | 'system_log';
export type ServerStatus = 'up' | 'down' | 'unknown';

export interface McpEvent {
  id?: number;
  timestamp: string;          // ISO 8601
  source: LogSource;
  server_name: string;
  event_type: string;         // e.g. 'init', 'disconnect', 'transport_close', 'message'
  severity: EventSeverity;
  level: string;              // raw log level: info, error, warn, debug
  raw_message: string;
  json_rpc_data?: string;     // parsed JSON-RPC payload if present
  created_at?: string;
}

export interface Diagnosis {
  id?: number;
  event_id: number;
  tier: 'triage' | 'deep';
  model: string;
  severity: string;
  category: string;
  summary: string;
  root_cause?: string;
  evidence?: string;
  recommendation?: string;
  needs_deep: boolean;
  duration_ms: number;
  created_at?: string;
}

export interface Feedback {
  id?: number;
  diagnosis_id: number;
  helpful: boolean;
  user_note?: string;
  created_at?: string;
}

export interface ServerHealth {
  server_name: string;
  status: ServerStatus;
  last_event_at: string;
  uptime_seconds: number;
  error_count: number;
  total_messages: number;
}

export interface FrozenWindow {
  id?: number;
  trigger_event_id: number;
  start_time: string;
  end_time: string;
  raw_logs: string;           // full raw log text for the window
  source: LogSource;
  created_at?: string;
  expires_at?: string;
}

// IPC channel types
export interface McpMonAPI {
  onEvent: (callback: (event: McpEvent) => void) => void;
  onDiagnosis: (callback: (diagnosis: Diagnosis) => void) => void;
  onServerStatus: (callback: (status: ServerHealth[]) => void) => void;
  getEvents: (filter?: EventFilter) => Promise<McpEvent[]>;
  getServerStatus: () => Promise<ServerHealth[]>;
  submitFeedback: (diagnosisId: number, helpful: boolean, note?: string) => Promise<void>;
}

export interface EventFilter {
  severity?: EventSeverity[];
  server_name?: string;
  since?: string;
  limit?: number;
}
