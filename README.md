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
```

## Architecture

```
┌─────────────────────────┐
│    Electron + React UI   │
│  Health | Events | Diag  │
└────────────┬─────────────┘
             │ IPC
┌────────────┴─────────────┐
│    Electron Main Process  │
│                           │
│  chokidar ──┐             │
│  log stream ─┤→ Parser ──→ Ollama (3B triage)
│              │     │           │
│              │     ▼           ▼
│              │  SQLite    Ollama (8B deep)
│              │  (ring buf + freeze)
└──────────────────────────┘
```

## License

MIT
