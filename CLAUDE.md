# CLAUDE.md — mcpmon

**Last Updated**: 2026-03-05
**Status**: v1.0 Complete — 18/18 tasks, 147 tests, 24 commits

## Project Overview

**mcpmon** is a local MCP (Model Context Protocol) traffic observability tool for macOS.
Think Wireshark for MCP — monitors inter-application traffic between Claude Desktop,
Claude Code, and their MCP servers, with a two-tier LLM diagnosis pipeline.

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     Electron + React UI                      │
│  ┌──────────┐  ┌──────────────┐  ┌────────────────────────┐ │
│  │  Health   │  │  Event Stream│  │  Diagnosis Panel       │ │
│  │ Dashboard │  │  (collapse/  │  │  (triage + deep)       │ │
│  │           │  │   expand)    │  │                        │ │
│  └──────────┘  └──────────────┘  └────────────────────────┘ │
└────────────────────────┬────────────────────────────────────┘
                         │ IPC
┌────────────────────────┴────────────────────────────────────┐
│                   Electron Main Process                      │
│  ┌──────────┐  ┌──────────────┐  ┌────────────────────────┐ │
│  │ File Log │  │  System Log  │  │  Ollama Client         │ │
│  │ Watcher  │  │  Watcher     │  │  (3B triage + 8B deep) │ │
│  │(chokidar)│  │(log stream)  │  │                        │ │
│  └────┬─────┘  └──────┬───────┘  └────────────┬───────────┘ │
│       └───────┬────────┘                       │             │
│        ┌──────┴──────┐                         │             │
│        │ Event Parser│─────────────────────────┘             │
│        │ + Ring Buf  │                                       │
│        └──────┬──────┘                                       │
│               │                                              │
│        ┌──────┴──────┐                                       │
│        │   SQLite    │                                       │
│        │  (events +  │                                       │
│        │   frozen)   │                                       │
│        └─────────────┘                                       │
└─────────────────────────────────────────────────────────────┘
```

## Tech Stack

- **Shell**: Electron (Chromium + Node.js)
- **UI**: React + Tailwind CSS + shadcn/ui
- **Language**: TypeScript throughout
- **File watching**: chokidar (MCP file logs)
- **System logs**: macOS `log stream` via child_process
- **LLM**: Ollama REST API — two models:
  - Triage: Llama 3.2 3B (fast, flags anomalies)
  - Analysis: Llama 3.1 8B (deep root-cause on flagged events)
- **Storage**: SQLite (structured events + frozen crash windows)
- **Packaging**: electron-builder → .dmg

## Log Sources

### MCP File Logs
- **Location**: `~/Library/Logs/Claude/`
- **Files**: `mcp.log` (main), `mcp-server-{name}.log` (per-server)
- **Format**: `TIMESTAMP [level] [server-name] Message/JSON-RPC`

### macOS System Logs
- **Source**: `log stream --predicate` filtering for MCP-related processes
- **Captures**: process lifecycle, crash reports, memory pressure, sandbox events
- **Critical for**: crash analysis (file logs miss final moments before crash)

### Claude Code MCP Traffic (future)
- **Source**: `~/.claude/` session files, stdio intercept
- **Status**: Planned for v2

## Log Retention Strategy

| Log type         | Normal (no crash)        | After crash/error         |
|------------------|--------------------------|---------------------------|
| MCP file logs    | Rolling 24h detail, 7d summaries | Freeze full detail 30d |
| System logs      | Rolling 1h detail, 24h summaries | Freeze full detail 7d  |
| LLM diagnoses    | Keep all (tiny, high value)      | Keep all               |

Storage target: <100MB under heavy use. Ring buffer with freeze-on-error.

## UI Pattern

- **Collapse by default**: routine traffic compressed to summary lines
- **Auto-expand on anomaly**: errors, disconnects, timeouts pop open
- **Manual expand**: click or keyboard shortcut to drill into any group
- **LLM annotations inline**: triage model tags notable events with markers

## Key Commands

```bash
# Development
npm install
npm run dev          # Start Electron in dev mode
npm test             # Run 147 tests

# Build
npm run build        # Production build (dist/main + dist/renderer)
npm run package      # Create .dmg via electron-builder

# Prerequisites
ollama pull llama3.2:3b
ollama pull llama3.1:8b
```

## Source Layout

```
src/
├── main/                    # Electron main process
│   ├── index.ts             # Bootstrap, IPC handlers, event wiring
│   ├── preload.ts           # contextBridge API for renderer
│   ├── db.ts                # SQLite CRUD (better-sqlite3, WAL mode)
│   ├── retention.ts         # RetentionManager (prune, freeze, summarize)
│   ├── parsers/
│   │   ├── mcp-file-parser.ts   # Parse mcp.log + per-server logs
│   │   ├── classifier.ts        # Severity classification (routine→error)
│   │   └── system-log-parser.ts # Parse macOS log stream output
│   ├── watchers/
│   │   ├── file-watcher.ts      # Chokidar watcher for MCP logs
│   │   └── system-log-watcher.ts # macOS `log stream` child process
│   ├── llm/
│   │   ├── ollama-client.ts     # Ollama REST API client
│   │   ├── prompts.ts           # Triage + deep analysis prompts
│   │   └── diagnosis-pipeline.ts # Two-tier diagnosis orchestration
│   └── __tests__/               # 3 test files (db-summary, retention, integration)
├── renderer/                # React UI
│   ├── App.tsx              # Radix Tabs layout (Events | Health | Diagnoses)
│   ├── main.tsx             # React entry point
│   ├── types.ts             # Window.mcpmon type declaration
│   ├── lib/utils.ts         # cn() tailwind utility
│   └── components/
│       ├── EventStream.tsx  # Event container with filters
│       ├── EventGroup.tsx   # Collapsible per-server group
│       ├── EventLine.tsx    # Single event row
│       ├── ServerHealth.tsx # Health dashboard with polling
│       ├── DiagnosisPanel.tsx # LLM diagnosis cards
│       └── FeedbackButtons.tsx # Thumbs up/down voting
└── shared/
    └── types.ts             # Shared TypeScript interfaces
```

## Project Conventions

- All source in `src/`
- All docs in `docs/`
- All SQL schemas in `sql/`
- State files (CLAUDE.md, DONE.md, README.md) in root
- Dependency injection pattern: modules avoid importing db.ts directly
- Tests: Jest + ts-jest, mock Electron's `app` module

## Known Limitations (v1)

- No real Ollama integration test (all tests mock the API)
- Deep analysis never triggers in production (no rawLogs passed to pipeline)
- No try/catch in bootstrap() — init failure crashes app silently
- Dead `onServerStatus` push channel in preload.ts (renderer polls instead)
- No Claude Code MCP traffic support (planned for v2)
