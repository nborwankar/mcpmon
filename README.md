# mcpmon

**MCP Traffic Observability for macOS**

A local Electron app that monitors Model Context Protocol (MCP) traffic between Claude Desktop, Claude Code, and MCP servers. Provides real-time event streaming, server health monitoring, and two-tier LLM-powered diagnosis using Ollama.

## Why

As MCP servers multiply and ambient intelligence increases inter-application traffic, you need visibility into what's happening at the protocol layer. mcpmon is Wireshark for MCP — it watches the traffic, collapses the noise, and surfaces problems with LLM-assisted root cause analysis.

## Features

- **Dual log ingestion**: MCP file logs + macOS system logs (unified log)
- **Smart event stream**: routine traffic collapsed, anomalies auto-expanded
- **Server health dashboard**: real-time status of all MCP servers
- **Two-tier LLM diagnosis**:
  - Fast triage (Llama 3.2 3B) — flags anomalies in near-real-time
  - Deep analysis (Llama 3.1 8B) — root cause analysis on flagged events
- **Ring buffer + freeze-on-error**: bounded storage with crash window preservation
- **SQLite storage**: structured events, frozen crash windows, LLM diagnoses
- **Feedback loop**: thumbs up/down on diagnoses to track LLM accuracy

## Prerequisites

- macOS (uses unified log system)
- [Ollama](https://ollama.ai) installed and running
- Node.js 18+

## Quick Start

```bash
# Install Ollama models
ollama pull llama3.2:3b
ollama pull llama3.1:8b

# Install dependencies
npm install

# Run in development mode
npm run dev

# Run tests (147 tests)
npm test

# Build for production
npm run build

# Package as .dmg
npm run package
```

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                     Electron + React UI                      │
│  ┌──────────┐  ┌──────────────┐  ┌────────────────────────┐ │
│  │  Health   │  │  Event Stream│  │  Diagnosis Panel       │ │
│  │ Dashboard │  │  (collapse/  │  │  (triage + deep +      │ │
│  │  (polls)  │  │   expand)    │  │   feedback)            │ │
│  └──────────┘  └──────────────┘  └────────────────────────┘ │
└────────────────────────┬────────────────────────────────────┘
                         │ IPC (invoke + push)
┌────────────────────────┴────────────────────────────────────┐
│                   Electron Main Process                      │
│  ┌──────────┐  ┌──────────────┐  ┌────────────────────────┐ │
│  │ File Log │  │  System Log  │  │  Ollama Client         │ │
│  │ Watcher  │  │  Watcher     │  │  (3B triage + 8B deep) │ │
│  │(chokidar)│  │(log stream)  │  │                        │ │
│  └────┬─────┘  └──────┬───────┘  └────────────┬───────────┘ │
│       └───────┬────────┘                       │             │
│        ┌──────┴──────┐                         │             │
│        │ Parser +    │─────────────────────────┘             │
│        │ Classifier  │                                       │
│        └──────┬──────┘                                       │
│               │                                              │
│        ┌──────┴──────┐  ┌─────────────┐                     │
│        │   SQLite    │  │  Retention   │                     │
│        │  (events +  │←─│  Manager     │                     │
│        │   frozen)   │  │  (prune/     │                     │
│        └─────────────┘  │   freeze)    │                     │
│                         └─────────────┘                     │
└─────────────────────────────────────────────────────────────┘
```

## Tech Stack

- **Shell**: Electron 40 (Chromium + Node.js)
- **UI**: React 19, Tailwind CSS 3.4, Radix UI (Tabs, Collapsible, Tooltip)
- **Language**: TypeScript 5.9
- **File watching**: chokidar 3.6
- **System logs**: macOS `log stream` via child_process
- **LLM**: Ollama REST API (Llama 3.2 3B + Llama 3.1 8B)
- **Storage**: better-sqlite3 (WAL mode)
- **Bundling**: Vite 7 (renderer), tsc (main process)
- **Packaging**: electron-builder → .dmg / .zip
- **Testing**: Jest + ts-jest (147 tests)

## License

MIT
