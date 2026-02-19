# CLAUDE.md — mcpmon

**Last Updated**: 2026-02-19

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

# Build
npm run build        # Production build
npm run package      # Create .dmg

# Prerequisites
ollama pull llama3.2:3b
ollama pull llama3.1:8b
```

## Project Conventions

- All source in `src/`
- All docs in `docs/`
- All SQL schemas in `sql/`
- State files (CLAUDE.md, DONE.md, README.md) in root
