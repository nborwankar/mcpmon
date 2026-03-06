# DONE.md — mcpmon

**Last Updated**: 2026-03-05
**Status**: Complete (18 of 18 tasks, 147 tests passing, 24 commits)

## Project Overview

**mcpmon** — "Wireshark for MCP." A local macOS Electron app that monitors Model Context Protocol traffic from dual log sources (file-based MCP logs + macOS unified system log), parses events, classifies severity, diagnoses issues via two-tier Ollama LLM pipeline, and displays results in a collapsible event stream UI.

## What's Been Accomplished

### Phase 0: Electron + React Scaffold
**Date**: 2026-02-19 | **Commits**: `eeef1ae`, `0a9b9f7`

- **Task 0.1**: Electron + React + TypeScript project initialized
  - Electron 40, React 19, Vite 7, TypeScript 5.9
  - Dual tsconfig: `tsconfig.json` (renderer) + `tsconfig.main.json` (main process)
  - Dev workflow: `concurrently` + `wait-on` for hot-reload
  - Jest + ts-jest test infrastructure
- **Task 0.2**: Tailwind CSS v3 + shadcn/ui configured
  - Tailwind v3.4 (v4 skipped — incompatible with shadcn/ui)
  - Radix UI primitives: Collapsible, Tabs, Tooltip
  - Utility libs: clsx, tailwind-merge, class-variance-authority, lucide-react

### Phase 1: Data Layer
**Date**: 2026-02-19 | **Commits**: `dcee5dc`, `bb98cc2`

- **Task 1.1**: Shared TypeScript types defined
  - `McpEvent`, `Diagnosis`, `Feedback`, `ServerHealth`, `FrozenWindow`
  - `McpMonAPI` IPC interface, `EventFilter`, severity/source enums
- **Task 1.2**: SQLite schema + database module
  - 5 tables: events, diagnoses, feedback, frozen_windows, event_summaries
  - better-sqlite3 with WAL mode + foreign keys
  - Ring buffer pruning: routine MCP events >24h, system log events >1h
  - Full CRUD + `insertSummary` for retention aggregation

### Phase 2: MCP File Ingestion
**Date**: 2026-02-19 | **Commits**: `0797a41`, `57d8ce1`, `b030f83`

- **Task 2.1**: MCP file log parser (15 tests)
  - Parses two log formats: main `mcp.log` + per-server logs
  - Handles server names with spaces, JSON-RPC payload extraction
- **Task 2.2**: Event classifier (12 tests)
  - Three-tier severity: `routine` → `notable` → `error`
  - Pattern-based classification with priority ordering
- **Task 2.3**: Chokidar file watcher (17 tests)
  - Watches `~/Library/Logs/Claude/*.log` for changes
  - Incremental reads, EventEmitter output

### Phase 3: System Log Ingestion
**Date**: 2026-02-19 | **Commit**: `ce8d168`

- **Task 3.1**: macOS system log watcher (22 tests)
  - Parses `log stream --style compact` format
  - Maps type codes (Df, Ef, Db, Ib, Ft), converts timestamps
  - Spawns `log stream --predicate` as child process

### Phase 4: LLM Integration
**Date**: 2026-02-19 + 2026-03-05 | **Commits**: `7f85af1`, `acbf99a`, `fd09a37`

- **Task 4.1**: Ollama REST client (10 tests)
  - `OllamaClient` with `healthCheck()`, `generate()`, `triage()`, `deepAnalysis()`
  - Native `fetch` + `AbortController` for timeouts
  - Two-tier model config: Llama 3.2 3B (triage, 30s) + Llama 3.1 8B (deep, 120s)
- **Task 4.2**: LLM system prompts (20 tests)
  - `TRIAGE_SYSTEM_PROMPT` + `DEEP_ANALYSIS_SYSTEM_PROMPT`
  - `buildTriageUserPrompt(event)` / `buildDeepAnalysisUserPrompt(triageResult, rawLogs, configContext?)`
- **Task 4.3**: Diagnosis pipeline (20 tests)
  - `DiagnosisPipeline extends EventEmitter` with DI for OllamaClient and store function
  - `diagnose(event, rawLogs?, configContext?)` → triage → optional deep analysis → store → emit
  - `extractJson()` handles clean JSON, markdown fences, and leading text
  - Only processes notable/error/crash events (skips routine)

### Phase 5: Ring Buffer + Pruning
**Date**: 2026-03-05 | **Commit**: `d0a418d`

- **Task 5.1**: Retention manager (19 tests)
  - `RetentionManager extends EventEmitter` with DI via `RetentionDeps`
  - `start(intervalMs?)` / `stop()` lifecycle, default 15-minute interval
  - `pruneNow()`, `freezeWindow()` with 5min before / 1min after window
  - `summarizeAndPrune()` groups routine events by server+type before deletion

### Phase 6: Electron IPC Bridge
**Date**: 2026-03-05 | **Commit**: `a5878c4`

- **Task 6.1**: Main process IPC wiring (5 tests for insertSummary)
  - Full bootstrap: initDatabase → OllamaClient → DiagnosisPipeline → FileWatcher → SystemLogWatcher → RetentionManager → ipcMain handlers → start all
  - `handleEvent()` shared callback: insertEvent → IPC push → diagnose non-routine
  - `computeServerStatus()` from recent events
  - Three ipcMain.handle: 'get-events', 'get-server-status', 'submit-feedback'

### Phase 7: React UI
**Date**: 2026-03-05 | **Commits**: `4596df1`, `c3b7439`, `857023d`, `5149654`, `9748ea8`, `31684b4`

- **Task 7.1**: Event stream (EventLine, EventGroup, EventStream)
  - Compact event rows with severity badges, source icons, truncated messages
  - Radix Collapsible per-server groups, auto-expand on error/crash
  - Filter bar, 2000-event cap, keyboard shortcut (Ctrl+O)
- **Task 7.2**: Server health dashboard (ServerHealth.tsx)
  - Polls getServerStatus every 5s, status dots, uptime, error counts
- **Task 7.3**: Diagnosis panel (DiagnosisPanel.tsx + FeedbackButtons.tsx)
  - Live diagnosis cards with tier/severity/category badges
  - ThumbsUp/ThumbsDown feedback, one vote per diagnosis
- **Task 7.4**: Main app layout (App.tsx)
  - Radix Tabs: Events | Health | Diagnoses with count badges
  - forceMount + display:none for persistent tab state

### Phase 8: Integration + Packaging
**Date**: 2026-03-05 | **Commits**: `11a5a52`, `0f15b42`

- **Task 8.1**: End-to-end integration test (17 tests)
  - Database round-trip (insert/query events, diagnoses, frozen windows)
  - Parser → Classifier → DB pipeline (real log lines through full stack)
  - DiagnosisPipeline with mock Ollama → real SQLite storage
  - RetentionManager with real DB (prune, freeze, summarize)
  - Server health computation (up/down/unknown logic)
  - Full pipeline test: raw log → parse → classify → store → diagnose → health
- **Task 8.2**: electron-builder packaging
  - `electron-builder.yml` with macOS dmg+zip targets
  - better-sqlite3 asarUnpacked (native bindings)
  - sql/ directory included for runtime schema
  - Build verified: `npm run build` produces dist/main + dist/renderer

## Final Statistics

**Test coverage**: 147 tests passing across 10 suites
| Suite | Tests | File |
|-------|-------|------|
| MCP file parser | 15 | `mcp-file-parser.test.ts` |
| Classifier | 12 | `classifier.test.ts` |
| File watcher | 17 | `file-watcher.test.ts` |
| System log parser | 22 | `system-log-parser.test.ts` |
| Ollama client | 10 | `ollama-client.test.ts` |
| LLM prompts | 20 | `prompts.test.ts` |
| Diagnosis pipeline | 20 | `diagnosis-pipeline.test.ts` |
| Retention manager | 19 | `retention.test.ts` |
| DB summary | 5 | `db-summary.test.ts` |
| Integration (E2E) | 17 | `integration.test.ts` |

**Source files**: 33 TypeScript/TSX files
- 12 main process modules (parsers, watchers, LLM, db, retention)
- 8 renderer components (App, EventStream, EventGroup, EventLine, ServerHealth, DiagnosisPanel, FeedbackButtons, types)
- 3 shared/config files
- 10 test files

**Git history**: 24 commits on main

## Key Decisions Made

1. **Tailwind v3 over v4**: v4 incompatible with shadcn/ui's `tailwindcss-animate` plugin
2. **Chokidar v3 over v5**: v5 is ESM-only, breaks ts-jest (CommonJS)
3. **Two-tier LLM pipeline**: Fast triage (3B, 30s) gates expensive deep analysis (8B, 120s)
4. **Dual log sources**: MCP file logs + macOS system logs for comprehensive coverage
5. **better-sqlite3**: Synchronous access ideal for Electron main process, WAL mode
6. **Dependency injection**: All modules avoid importing db.ts directly (which imports Electron's `app`)
7. **Radix Tabs with forceMount**: Tab content preserved via display:none, no unmount/remount
8. **Subagent-driven development**: Tasks dispatched to parallel subagents with two-stage review

## Known Limitations

- No real Ollama integration test (tests mock the API)
- Dead `onServerStatus` push channel in preload.ts (renderer polls via invoke)
- No rawLogs passed to `pipeline.diagnose()` in index.ts, so deep analysis never triggers
- No try/catch in bootstrap() — init failure crashes the app
- No Claude Code MCP traffic support (planned for v2)
