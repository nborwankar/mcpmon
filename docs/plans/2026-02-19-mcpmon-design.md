# mcpmon Design Document

**Date**: 2026-02-19
**Status**: Approved
**Author**: Nitin Borwankar + Claude

## 1. Problem Statement

MCP (Model Context Protocol) enables inter-application communication between AI clients
(Claude Desktop, Claude Code) and tool servers. As the number of MCP servers grows and
ambient intelligence increases traffic volume, there is no visibility into:

- What messages are flowing between clients and servers
- Why servers crash, disconnect, or fail silently
- What the root cause is when things break
- How the protocol-level traffic relates to system-level events

File-based MCP logs are insufficient for crash analysis — they miss the final moments
before a crash (buffered writes lost), the reason the process died (signal, OOM), and
system-level context (memory pressure, sandbox violations).

## 2. Solution: mcpmon

A local macOS Electron app providing MCP traffic observability with LLM-assisted diagnosis.

### Core Value Proposition

```
┌─────────────────────────────────────────────────────────┐
│                    mcpmon = Wireshark for MCP            │
│                                                          │
│   Dual Log Sources → Structured Events → LLM Diagnosis  │
│   (file + system)    (parsed, indexed)   (triage + deep) │
└─────────────────────────────────────────────────────────┘
```

## 3. Architecture

### 3.1 High-Level

```
┌─────────────────────────────────────────────────────────────┐
│                     Electron Renderer                        │
│                     (React + Tailwind)                        │
│                                                              │
│  ┌──────────────┐  ┌───────────────┐  ┌──────────────────┐  │
│  │   Server      │  │  Event Stream │  │  Diagnosis       │  │
│  │   Health      │  │  (collapsible │  │  Panel           │  │
│  │   Dashboard   │  │   log viewer) │  │  (triage + deep) │  │
│  └──────────────┘  └───────────────┘  └──────────────────┘  │
└──────────────────────────┬──────────────────────────────────┘
                           │ Electron IPC
┌──────────────────────────┴──────────────────────────────────┐
│                     Electron Main Process                     │
│                                                              │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                    Ingestion Layer                       │ │
│  │                                                          │ │
│  │  ┌─────────────┐        ┌──────────────────┐           │ │
│  │  │  File Log    │        │  System Log       │           │ │
│  │  │  Watcher     │        │  Watcher          │           │ │
│  │  │  (chokidar)  │        │  (log stream)     │           │ │
│  │  │              │        │                    │           │ │
│  │  │ ~/Library/   │        │ log stream         │           │ │
│  │  │ Logs/Claude/ │        │ --predicate        │           │ │
│  │  │ mcp*.log     │        │ 'process CONTAINS  │           │ │
│  │  │              │        │  "node" OR ...'    │           │ │
│  │  └──────┬───────┘        └────────┬───────────┘           │ │
│  │         └──────────┬──────────────┘                      │ │
│  └────────────────────┼─────────────────────────────────────┘ │
│                       ▼                                      │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                    Event Parser                          │ │
│  │                                                          │ │
│  │  - Parse MCP log format: TS [level] [server] message    │ │
│  │  - Parse system log format: TS process[pid] message     │ │
│  │  - Extract structured events:                           │ │
│  │    (timestamp, source, server, event_type, severity,    │ │
│  │     raw_message, json_rpc_data)                         │ │
│  │  - Classify: routine / notable / error / crash          │ │
│  └─────────────────────┬───────────────────────────────────┘ │
│                        ▼                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │              Ring Buffer + Storage (SQLite)              │ │
│  │                                                          │ │
│  │  events table:     structured events (ring buffer)      │ │
│  │  frozen_windows:   raw logs around crashes (preserved)  │ │
│  │  diagnoses:        LLM triage + analysis results        │ │
│  │  server_status:    current health per server            │ │
│  └─────────────────────┬───────────────────────────────────┘ │
│                        ▼                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │                 Ollama LLM Pipeline                      │ │
│  │                                                          │ │
│  │  Tier 1: Llama 3.2 3B (triage)                          │ │
│  │  - Runs on every notable/error/crash event              │ │
│  │  - Fast (<1s): classifies severity, tags root cause     │ │
│  │  - Output: { severity, category, summary, needs_deep }  │ │
│  │                                                          │ │
│  │  Tier 2: Llama 3.1 8B (deep analysis)                   │ │
│  │  - Runs only when triage says needs_deep=true           │ │
│  │  - Gets full context window (frozen raw logs)           │ │
│  │  - Output: { root_cause, evidence, recommendation }     │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

### 3.2 Log Sources

#### MCP File Logs

| Property        | Value                                              |
|-----------------|----------------------------------------------------|
| Location        | `~/Library/Logs/Claude/`                           |
| Files           | `mcp.log`, `mcp-server-{name}.log` (per-server)   |
| Format          | `TIMESTAMP [level] [server-name] Message`          |
| Watch method    | chokidar file watcher                              |
| Volume          | Moderate (~5MB/8mo for mcp.log)                    |
| Crash utility   | Limited — misses final buffered writes             |

**MCP log format examples:**
```
2026-02-19T07:26:01.915Z [info] [github] Server started and connected successfully
2026-02-19T07:26:03.808Z [error] [gdrive] Server disconnected. For troubleshooting...
```

**Per-server log format (slightly different):**
```
2025-06-20T02:11:44.042Z [github] [info] Initializing server... { metadata: undefined }
```

#### macOS System Logs (Unified Log)

| Property        | Value                                              |
|-----------------|----------------------------------------------------|
| Source           | `log stream` via child_process.spawn              |
| Predicate        | `process CONTAINS "node" OR process CONTAINS "npx" OR process CONTAINS "claude"` |
| Format           | Structured (timestamp, process, pid, message)     |
| Volume           | High — 10-100x file logs                          |
| Crash utility    | Essential — captures exit codes, signals, OOM     |

**System log captures that file logs miss:**
- Process exit codes and signals (SIGKILL, SIGTERM, SIGSEGV)
- launchd / xpc service lifecycle events
- Memory pressure notifications
- Crash reporter entries
- Sandbox violation denials
- Network subsystem events

### 3.3 Log Retention Strategy

```
┌─────────────────────────────────────────────────────────────┐
│                    Ring Buffer Model                         │
│                                                              │
│  Normal operation:                                          │
│  ┌──────────────────────────────────────────┐               │
│  │  MCP file logs: 24h detail → 7d summary  │  ← rotating  │
│  │  System logs:   1h detail → 24h summary   │  ← rotating  │
│  │  LLM diagnoses: keep all                  │  ← permanent │
│  └──────────────────────────────────────────┘               │
│                                                              │
│  On crash/error detected:                                   │
│  ┌──────────────────────────────────────────┐               │
│  │  FREEZE surrounding window:               │               │
│  │  MCP file logs: full detail → 30 days     │  ← preserved │
│  │  System logs:   full detail → 7 days      │  ← preserved │
│  └──────────────────────────────────────────┘               │
│                                                              │
│  Storage target: <100MB under heavy use                     │
└─────────────────────────────────────────────────────────────┘
```

**Implementation:**
- SQLite `events` table with `created_at` index for age-based pruning
- `frozen_windows` table links crash event → time range of preserved raw logs
- Background pruning job runs every 15 minutes
- Summaries are aggregated counts: (server, event_type, count, time_bucket)

### 3.4 Event Classification

Events are classified into four tiers that drive UI presentation and LLM pipeline:

| Tier     | Examples                                    | UI behavior    | LLM action          |
|----------|---------------------------------------------|----------------|----------------------|
| routine  | init, tools/list, heartbeat, notifications  | Collapsed       | None                 |
| notable  | Slow response (>5s), retry, reconnect       | Collapsed+badge | Triage (3B)          |
| error    | Server disconnect, transport close, timeout | Auto-expanded   | Triage (3B)          |
| crash    | Process exit, signal, OOM, repeated errors  | Auto-expanded+alert | Triage + Deep (8B) |

### 3.5 UI Design

#### Event Stream (main view)

Inspired by Claude Code's collapsible output pattern:

```
┌─────────────────────────────────────────────────────────────┐
│ ▸ [github]  23 messages, 0 errors          07:26:01-07:26:03│
│ ▸ [gitlab]  18 messages, 0 errors          07:26:01-07:26:03│
│ ▾ [gdrive]  4 messages, 1 ERROR            07:26:01-07:26:03│
│   07:26:01.916 [info]  Server started and connected         │
│   07:26:02.132 [info]  initialize → server                  │
│   07:26:03.808 [info]  Server transport closed unexpectedly │
│   07:26:03.808 [error] Server disconnected ⚠ TRIAGE: npm   │
│                        spawn failure, auth token missing     │
│ ▸ [Desktop Commander] 31 messages, 0 errors                 │
│ ▸ [Context7] 8 messages, 0 errors                           │
└─────────────────────────────────────────────────────────────┘
```

- **Collapse routine** by default (click or Ctrl+O to expand)
- **Auto-expand errors** with LLM triage annotation inline
- **Color coding**: green (healthy), yellow (notable), red (error/crash)

#### Server Health Dashboard

```
┌─────────────────────────────────────────────────────────────┐
│  Server              Status    Uptime   Errors  Last Event  │
│  ──────              ──────    ──────   ──────  ──────────  │
│  github              ● UP      2h 14m   0       07:26:03   │
│  gitlab              ● UP      2h 14m   0       07:26:03   │
│  gdrive              ● DOWN    —        1       07:26:03   │
│  Desktop Commander   ● UP      2h 14m   0       07:26:02   │
│  Context7            ● UP      2h 14m   0       07:26:02   │
│  Filesystem          ● UP      2h 14m   0       07:26:02   │
│  B12 Website Gen     ● UP      2h 14m   0       07:26:02   │
│  Apple Notes         ● UP      2h 14m   0       07:26:02   │
│  iMessages           ● UP      2h 14m   0       07:26:02   │
│  Word                ● UP      2h 14m   0       07:26:02   │
└─────────────────────────────────────────────────────────────┘
```

#### Diagnosis Panel

Shows LLM analysis results for selected error/crash events:

```
┌─────────────────────────────────────────────────────────────┐
│  ⚡ TRIAGE (Llama 3.2 3B) — 0.4s                            │
│  Severity: ERROR                                            │
│  Category: transport_failure                                │
│  Summary: gdrive server disconnected immediately after      │
│           init — likely npm spawn failure or missing auth   │
│                                                              │
│  🔬 DEEP ANALYSIS (Llama 3.1 8B) — 3.2s                    │
│  Root Cause: gdrive MCP server requires OAuth credentials   │
│  that are not configured in claude_desktop_config.json.     │
│  The server starts, receives initialize, but fails when     │
│  attempting to authenticate with Google APIs.               │
│                                                              │
│  Evidence:                                                  │
│  - Server exits <2s after start (no auth token generated)  │
│  - Config shows no env vars for gdrive (unlike github/      │
│    gitlab which have tokens)                                │
│  - Pattern: start → init → immediate transport close        │
│                                                              │
│  Recommendation: Run `npx @modelcontextprotocol/server-     │
│  gdrive` manually to complete OAuth flow, or remove gdrive  │
│  from config if not needed.                                 │
│                                                              │
│  [👍 Helpful]  [👎 Not helpful]                              │
└─────────────────────────────────────────────────────────────┘
```

### 3.6 LLM Pipeline Detail

```
Event arrives
    │
    ├─ routine? → skip LLM, store event only
    │
    ├─ notable/error? → Tier 1: Ollama POST /api/generate
    │                    model: llama3.2:3b
    │                    prompt: system prompt + event context
    │                    → returns { severity, category, summary, needs_deep }
    │                    → store diagnosis in SQLite
    │                    → push to UI via IPC
    │
    └─ crash OR needs_deep? → Tier 2: Ollama POST /api/generate
                               model: llama3.1:8b
                               prompt: system prompt + frozen window + config context
                               → returns { root_cause, evidence, recommendation }
                               → store diagnosis in SQLite
                               → push to UI via IPC
```

**System prompts** are the most critical component. They need:
- MCP protocol knowledge (JSON-RPC 2.0, transport types, lifecycle)
- Common failure patterns (transport close, spawn failures, auth issues)
- macOS-specific context (sandbox, launchd, memory pressure)
- Structured output format (JSON for parsing)

### 3.7 Feedback Loop

Each LLM diagnosis gets a thumbs up/down from the user. Stored in SQLite:

```sql
CREATE TABLE feedback (
    diagnosis_id INTEGER REFERENCES diagnoses(id),
    helpful BOOLEAN,
    user_note TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

Used to:
1. Track diagnosis accuracy over time
2. Build few-shot examples for system prompts
3. Identify failure patterns the model misses

## 4. Tech Stack Summary

| Component         | Technology                  | Rationale                          |
|-------------------|-----------------------------|------------------------------------|
| App shell         | Electron                    | Full browser UI, minimal UI code   |
| UI framework      | React + Tailwind + shadcn/ui| Fast iteration, component library  |
| Language          | TypeScript                  | Type safety, single language       |
| File watching     | chokidar                    | Mature, cross-platform             |
| System logs       | `log stream` child_process  | Native macOS unified log access    |
| LLM runtime       | Ollama                      | Single dependency, REST API, Mac-native |
| Triage model      | Llama 3.2 3B               | Fast (<1s), good enough for classification |
| Analysis model    | Llama 3.1 8B               | Deeper reasoning for root cause    |
| Storage           | better-sqlite3              | Synchronous, embedded, fast        |
| Build/package     | electron-builder            | .dmg output for macOS              |

## 5. Future Extensions (v2+)

- Claude Code MCP traffic ingestion (stdio/session files)
- Sequence diagram view (JSON-RPC request/response flow)
- Export crash reports as shareable bundles
- Custom log source plugins (other MCP clients)
- Fine-tuned diagnosis model on accumulated feedback data
