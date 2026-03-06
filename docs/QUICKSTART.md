# mcpmon Quickstart Guide

## What mcpmon Does

mcpmon monitors the traffic between Claude Desktop/Claude Code and their MCP (Model Context Protocol) servers on your Mac. It works like a network sniffer for MCP — watching two independent data streams, classifying what it sees, and using local LLMs to diagnose problems.

```
Your Mac
  ┌─────────────────────────────────────────────────────┐
  │  Claude Desktop / Claude Code                       │
  │       ↕ MCP protocol (JSON-RPC over stdio)          │
  │  MCP Servers (github, filesystem, slack, etc.)      │
  └──────────────┬───────────────────────┬──────────────┘
                 │                       │
          File Logs                System Logs
     ~/Library/Logs/Claude/     macOS unified log
          mcp.log                  (log stream)
       mcp-server-*.log
                 │                       │
                 └───────────┬───────────┘
                             │
                 ┌───────────┴───────────┐
                 │       mcpmon          │
                 │                       │
                 │  Parse → Classify →   │
                 │  Store → Diagnose →   │
                 │  Display              │
                 └───────────────────────┘
```

## Prerequisites

1. **macOS** (required — uses macOS unified log system)
2. **Node.js 18+**
3. **Ollama** installed and running

```bash
# Install Ollama if you don't have it
brew install ollama

# Pull the two models mcpmon uses
ollama pull llama3.2:3b     # Triage model (fast, ~2GB)
ollama pull llama3.1:8b     # Deep analysis model (slower, ~4.7GB)

# Make sure Ollama is running
ollama serve                # or it may already be running as a service
```

## Install & Run

```bash
cd /Users/nitin/Projects/github/mcpmon
npm install
npm run dev
```

This starts two processes:
- **Vite dev server** on port 5173 (serves the React UI with hot-reload)
- **Electron app** that loads from Vite and opens DevTools

## What You See

The app has three tabs:

### Events Tab
Real-time stream of MCP traffic, grouped by server name. Each event shows:
- Timestamp, severity badge (routine/notable/error/crash)
- Event type (init, connected, disconnect, client_message, etc.)
- Source icon (file log vs system log)
- Truncated message with tooltip for full text

Groups auto-expand when errors occur. Click or Ctrl+O to toggle.

### Health Tab
Dashboard showing all detected MCP servers with:
- Status dot (green=up, red=down, gray=unknown)
- Uptime duration
- Error count in the last hour
- Total message count
- Last event timestamp

Polls every 5 seconds.

### Diagnoses Tab
LLM-generated analysis cards for non-routine events:
- **Triage** (Llama 3.2 3B): fast classification with severity, category, and summary
- **Deep Analysis** (Llama 3.1 8B): root cause, evidence, and recommendation

Each card has thumbs up/down buttons to track diagnosis quality.

## How the Pipeline Works

### Step 1: Log Ingestion (two watchers running simultaneously)

**File Watcher** (`src/main/watchers/file-watcher.ts`):
- Uses chokidar to watch `~/Library/Logs/Claude/*.log`
- Tracks byte positions per file for incremental reads (no replaying old content)
- Handles file rotation (detects when a file shrinks)
- Parses two log formats:
  - `mcp.log`: `TIMESTAMP [level] [server-name] message`
  - `mcp-server-{name}.log`: `TIMESTAMP [server-name] [level] message`
- Extracts JSON-RPC payloads from `Message from client/server:` lines

**System Log Watcher** (`src/main/watchers/system-log-watcher.ts`):
- Spawns `log stream --predicate '...' --style compact` as a child process
- Filters for processes named node, npx, claude, electron
- Catches crash reports, memory pressure, sandbox violations — things file logs miss because the server is already dead

### Step 2: Classification (`src/main/parsers/classifier.ts`)

Each parsed log line gets a severity:
- **routine**: normal traffic (init, tools/list, connect, standard JSON-RPC)
- **notable**: transport closed, reconnect, retry, warnings
- **error**: disconnect, transport closed unexpectedly, timeout, ECONNREFUSED
- **crash**: (assigned by system log watcher for fault/crash messages)

### Step 3: Storage (`src/main/db.ts`)

SQLite database (better-sqlite3, WAL mode) with 5 tables:
- `events` — every parsed log line with timestamp, server, severity, raw message
- `diagnoses` — LLM outputs (linked to events via FK)
- `feedback` — user thumbs up/down (linked to diagnoses)
- `frozen_windows` — preserved raw log snapshots around crash events
- `event_summaries` — aggregated counts before routine events are pruned

### Step 4: Diagnosis (`src/main/llm/diagnosis-pipeline.ts`)

Only runs on **notable**, **error**, and **crash** events (skips routine):

```
                   Event (severity != routine)
                            │
                            ▼
                  ┌─────────────────┐
                  │   Triage (3B)   │  ← 30 second timeout
                  │  Llama 3.2 3B  │
                  └────────┬────────┘
                           │
                  Returns JSON:
                  { severity, category, summary, needs_deep }
                           │
                    needs_deep?
                    /         \
                  no           yes (+ rawLogs available)
                  │             │
                  ▼             ▼
              Store &   ┌──────────────┐
              emit      │ Deep Analysis│  ← 120 second timeout
                        │ Llama 3.1 8B │
                        └──────┬───────┘
                               │
                      Returns JSON:
                      { root_cause, evidence, recommendation }
                               │
                               ▼
                          Store & emit
```

Categories the LLM assigns: transport_failure, auth_failure, spawn_failure, timeout, protocol_error, resource_exhaustion, unknown.

### Step 5: Retention (`src/main/retention.ts`)

Runs every 15 minutes to keep the database bounded:
- **Summarize** routine events: group by (server, event_type), insert aggregate counts into `event_summaries`
- **Prune** routine events: MCP file events >24h old, system log events >1h old
- **Freeze on error**: when a crash/error happens, preserve a time window of raw logs (5 min before, 1 min after) as a frozen window
- **Freeze expiry**: MCP file frozen windows: 30 days. System log: 7 days.

Storage target: <100MB under heavy use.

### Step 6: IPC to Renderer (`src/main/index.ts`)

The main process pushes events to the React UI via Electron IPC:
- `mcp-event` — every new parsed event
- `mcp-diagnosis` — every new LLM diagnosis
- `get-events` — renderer queries historical events
- `get-server-status` — renderer polls server health
- `submit-feedback` — renderer sends thumbs up/down

## Build & Package

```bash
# Production build (compiles TypeScript + bundles React)
npm run build

# Package as macOS .dmg
npm run package
# Output: release/ directory with .dmg and .zip
```

The packaged app includes:
- Compiled main process (dist/main/)
- Bundled React UI (dist/renderer/)
- SQLite schema (sql/schema.sql)
- Native better-sqlite3 bindings (asarUnpacked)

## Running Tests

```bash
# All 147 tests
npm test

# Specific suite
npx jest --testPathPattern=integration
npx jest --testPathPattern=file-watcher
npx jest --testPathPattern=diagnosis-pipeline

# Verbose output
npx jest --verbose
```

Test suites:
| Suite | Tests | What it covers |
|-------|-------|---------------|
| mcp-file-parser | 15 | Both log format variants, JSON-RPC extraction |
| classifier | 12 | Severity assignment for all event patterns |
| file-watcher | 17 | Incremental reads, rotation, event emission |
| system-log-parser | 22 | macOS log stream format, type codes, timestamps |
| ollama-client | 10 | HTTP calls, timeouts, health check |
| prompts | 20 | Prompt construction, template validation |
| diagnosis-pipeline | 20 | Triage, deep analysis, JSON parsing, error handling |
| retention | 19 | Prune, freeze, summarize lifecycle |
| db-summary | 5 | insertSummary DB function |
| integration | 17 | Full pipeline end-to-end (parse→store→diagnose→health) |

## Key Design Decisions

1. **Chokidar v3** (not v5): v5 is ESM-only and breaks ts-jest which runs in CommonJS
2. **Tailwind v3** (not v4): v4 is incompatible with shadcn/ui's tailwindcss-animate plugin
3. **Dependency injection everywhere**: All modules take callbacks instead of importing db.ts directly, because db.ts imports Electron's `app` module which breaks in tests
4. **Two-tier LLM**: The small 3B model runs in <30s on your M2 and filters most events. Only events flagged `needs_deep: true` trigger the slower 8B model
5. **better-sqlite3**: Synchronous access is ideal in Electron's main process (no async DB contention). WAL mode allows concurrent reads
6. **Radix Tabs with forceMount**: Tab content is hidden via CSS (not unmounted) so state is preserved when switching tabs
