CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('mcp_file', 'system_log')),
    server_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL CHECK(severity IN ('routine', 'notable', 'error', 'crash')),
    level TEXT NOT NULL,
    raw_message TEXT NOT NULL,
    json_rpc_data TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp);
CREATE INDEX IF NOT EXISTS idx_events_severity ON events(severity);
CREATE INDEX IF NOT EXISTS idx_events_server ON events(server_name);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);

CREATE TABLE IF NOT EXISTS diagnoses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL REFERENCES events(id),
    tier TEXT NOT NULL CHECK(tier IN ('triage', 'deep')),
    model TEXT NOT NULL,
    severity TEXT NOT NULL,
    category TEXT NOT NULL,
    summary TEXT NOT NULL,
    root_cause TEXT,
    evidence TEXT,
    recommendation TEXT,
    needs_deep BOOLEAN NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_diagnoses_event ON diagnoses(event_id);

CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    diagnosis_id INTEGER NOT NULL REFERENCES diagnoses(id),
    helpful BOOLEAN NOT NULL,
    user_note TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS frozen_windows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trigger_event_id INTEGER NOT NULL REFERENCES events(id),
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    raw_logs TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('mcp_file', 'system_log')),
    created_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_frozen_expires ON frozen_windows(expires_at);

CREATE TABLE IF NOT EXISTS event_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    server_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    count INTEGER NOT NULL,
    time_bucket TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_summaries_bucket ON event_summaries(time_bucket);
