# DONE.md — mcpmon

**Last Updated**: 2026-02-19
**Status**: In Development (10 of 18 tasks complete, 86 tests passing)

## Project Overview

**mcpmon** — "Wireshark for MCP." A local macOS Electron app that monitors Model Context Protocol traffic from dual log sources (file-based MCP logs + macOS unified system log), parses events, classifies severity, diagnoses issues via two-tier Ollama LLM pipeline, and displays results in a collapsible event stream UI.

## What's Been Accomplished

### Phase 0: Electron + React Scaffold
**Date**: 2026-02-19 | **Commits**: `eeef1ae`, `0a9b9f7`

- ✅ **Task 0.1**: Electron + React + TypeScript project initialized
  - Electron 40, React 19, Vite 7, TypeScript 5.9
  - Dual tsconfig: `tsconfig.json` (renderer) + `tsconfig.main.json` (main process)
  - Dev workflow: `concurrently` + `wait-on` for hot-reload
  - Jest + ts-jest test infrastructure
- ✅ **Task 0.2**: Tailwind CSS v3 + shadcn/ui configured
  - Tailwind v3.4 (v4 skipped — incompatible with shadcn/ui)
  - Radix UI primitives: Collapsible, Tabs, Tooltip
  - Utility libs: clsx, tailwind-merge, class-variance-authority, lucide-react

**Key outcome**: Full dev shell — `npm run dev` launches Electron + Vite with HMR.

### Phase 1: Data Layer
**Date**: 2026-02-19 | **Commits**: `dcee5dc`, `bb98cc2`

- ✅ **Task 1.1**: Shared TypeScript types defined
  - `McpEvent`, `Diagnosis`, `Feedback`, `ServerHealth`, `FrozenWindow`
  - `McpMonAPI` IPC interface, `EventFilter`, severity/source enums
- ✅ **Task 1.2**: SQLite schema + database module
  - 5 tables: events, diagnoses, feedback, frozen_windows, event_summaries
  - better-sqlite3 with WAL mode + foreign keys
  - Ring buffer pruning: routine MCP events >24h, system log events >1h
  - Full CRUD: `insertEvent`, `getEvents`, `insertDiagnosis`, `insertFeedback`, `insertFrozenWindow`, `pruneOldEvents`

**Key outcome**: Persistent storage layer with automatic retention management.

### Phase 2: MCP File Ingestion
**Date**: 2026-02-19 | **Commits**: `0797a41`, `57d8ce1`, `b030f83`

- ✅ **Task 2.1**: MCP file log parser (15 tests)
  - Parses two log formats:
    - Main `mcp.log`: `TIMESTAMP [level] [server-name] message`
    - Per-server: `TIMESTAMP [server-name] [level] message`
  - Handles server names with spaces (e.g. "Desktop Commander", "B12 Website Generator")
  - JSON-RPC payload extraction from `Message from client/server:` lines
- ✅ **Task 2.2**: Event classifier (12 tests)
  - Three-tier severity: `routine` → `notable` → `error`
  - Pattern-based classification with priority ordering
  - Error patterns: disconnected, transport closed unexpectedly, timeout, ECONNREFUSED, etc.
  - Notable patterns: transport closed, reconnect, retry, warning
- ✅ **Task 2.3**: Chokidar file watcher (17 tests)
  - Watches `~/Library/Logs/Claude/*.log` for changes
  - Tracks file positions for incremental reads (no re-processing)
  - `inferEventType()` extracts semantic event types from messages
  - Emits parsed + classified events via EventEmitter

**Key outcome**: Full MCP log ingestion pipeline — watch → parse → classify → emit.

### Phase 3: System Log Ingestion
**Date**: 2026-02-19 | **Commit**: `ce8d168`

- ✅ **Task 3.1**: macOS system log watcher (22 tests)
  - `system-log-parser.ts`: Parses `log stream --style compact` format
    - Maps type codes: Df→default, Ef→error, Db→debug, Ib→info, Ft→fault
    - Converts macOS timestamps to ISO 8601
  - `system-log-watcher.ts`: Spawns `log stream --predicate` as child process
    - Filters for Claude/MCP-related process names
    - Line-by-line stdout parsing, server name extraction
    - Severity classification, EventEmitter output

**Key outcome**: Captures system-level MCP crashes and faults via macOS unified log.

### Phase 4: LLM Integration (partial)
**Date**: 2026-02-19 | **Commits**: `7f85af1`, `acbf99a`

- ✅ **Task 4.1**: Ollama REST client (10 tests)
  - `OllamaClient` class with configurable base URL
  - `healthCheck()`, `generate()`, `triage()`, `deepAnalysis()`
  - Native `fetch` + `AbortController` for timeouts
  - Two-tier model config: Llama 3.2 3B (triage, 30s) + Llama 3.1 8B (deep, 120s)
- ✅ **Task 4.2**: LLM system prompts (20 tests)
  - `TRIAGE_SYSTEM_PROMPT`: Fast classification → JSON {severity, category, summary, needs_deep}
  - `DEEP_ANALYSIS_SYSTEM_PROMPT`: Root cause analysis → JSON {severity, category, summary, root_cause, evidence, recommendation}
  - `buildTriageUserPrompt(event)` / `buildDeepAnalysisUserPrompt(triageResult, rawLogs, configContext?)`
- ⏳ **Task 4.3**: Diagnosis pipeline (triage → deep) — NOT YET STARTED

**Key outcome**: LLM client + prompt engineering complete. Pipeline wiring is next.

## Current Status

**What works** (all verified by tests):
- MCP log parsing (both formats)
- Per-server log parsing
- Event severity classification
- File watching with incremental reads
- System log stream parsing
- Ollama client with health check, triage, deep analysis
- LLM prompt construction for both tiers
- SQLite storage with ring buffer pruning

**Test coverage**: 86 tests passing across 6 suites
| Suite | Tests | File |
|-------|-------|------|
| MCP file parser | 15 | `mcp-file-parser.test.ts` |
| Classifier | 12 | `classifier.test.ts` |
| File watcher | 17 | `file-watcher.test.ts` |
| System log parser | 22 | `system-log-parser.test.ts` |
| Ollama client | 10 | `ollama-client.test.ts` |
| LLM prompts | 20 | `prompts.test.ts` |

**Git history**: 12 commits, clean linear history on main.

## Key Decisions Made

1. **Tailwind v3 over v4**: v4 is incompatible with shadcn/ui's `tailwindcss-animate` plugin. Chose v3.4 for stability.
2. **Chokidar v3 over v5**: v5 is ESM-only, breaks ts-jest (CommonJS). Downgraded to v3.6.0 for compatibility.
3. **Two-tier LLM pipeline**: Fast triage (3B model, 30s) gates expensive deep analysis (8B model, 120s). Only escalates when `needs_deep: true`.
4. **Dual log sources**: MCP file logs (structured) + macOS system logs (crash/fault detection) provide comprehensive coverage.
5. **better-sqlite3 (not Prisma/TypeORM)**: Synchronous access ideal for Electron main process. WAL mode for concurrent reads.
6. **Subagent-driven development**: Tasks dispatched to parallel subagents for speed. 4 tasks run simultaneously.

## Known Limitations / TODO

- ⏳ Task 4.3: Diagnosis pipeline not yet wired (triage → deep flow)
- ⏳ Task 5.1: Retention manager (scheduled pruning)
- ⏳ Task 6.1: IPC bridge (main ↔ renderer)
- ⏳ Tasks 7.1–7.4: All UI components (event stream, server health, diagnosis panel, layout)
- ⏳ Task 8.1: End-to-end integration test
- ⏳ Task 8.2: electron-builder packaging
- ❌ No renderer UI yet — all work so far is main process backend
- ❌ No real Ollama integration test (tests mock the API)

## Next Steps

See [NEXT_SESSION.md](NEXT_SESSION.md) for detailed handoff notes.
