# NEXT_SESSION.md — Resume Work Here

**Last Updated**: 2026-02-19
**Current Status**: 10 of 18 tasks complete, 86 tests passing, all backend ingestion done
**Current Branch**: main
**Last Commit**: `b030f83` — feat: chokidar file watcher for MCP log directory

---

## What Was Accomplished This Session

✅ **Full MCP file ingestion pipeline** (Tasks 2.1, 2.2, 2.3)
- Log parser for both mcp.log and per-server log formats
- Event classifier (routine/notable/error) with pattern priority
- Chokidar file watcher with incremental reads and event emission

✅ **System log ingestion** (Task 3.1)
- macOS `log stream --style compact` parser with type code mapping
- System log watcher spawning child process with predicate filtering

✅ **LLM integration (partial)** (Tasks 4.1, 4.2)
- Ollama REST client with health check, triage, deep analysis
- System prompts for two-tier pipeline (3B triage → 8B deep)
- Prompt builders for both tiers

**Key decisions made**:
- Chokidar v3 (not v5) — v5 is ESM-only, breaks ts-jest/CJS
- Tailwind v3 (not v4) — v4 incompatible with shadcn/ui animate plugin

---

## Where You Are Now

```
src/
├── shared/
│   └── types.ts                          # ✅ Done
├── main/
│   ├── index.ts                          # ✅ Scaffold only
│   ├── preload.ts                        # ✅ Scaffold only
│   ├── db.ts                             # ✅ Done
│   ├── parsers/
│   │   ├── mcp-file-parser.ts            # ✅ Done (15 tests)
│   │   ├── classifier.ts                 # ✅ Done (12 tests)
│   │   └── system-log-parser.ts          # ✅ Done (22 tests)
│   ├── watchers/
│   │   ├── file-watcher.ts               # ✅ Done (17 tests)
│   │   └── system-log-watcher.ts         # ✅ Done (tested via system-log-parser)
│   └── llm/
│       ├── ollama-client.ts              # ✅ Done (10 tests)
│       └── prompts.ts                    # ✅ Done (20 tests)
│
│   # ⏳ NOT YET CREATED:
│   ├── llm/diagnosis-pipeline.ts         # Task 4.3
│   ├── retention.ts                      # Task 5.1
│   └── ipc.ts                            # Task 6.1
│
└── renderer/
    ├── main.tsx                          # ✅ Scaffold only
    ├── App.tsx                           # ✅ Scaffold only
    │
    │   # ⏳ NOT YET CREATED:
    ├── components/EventStream.tsx        # Task 7.1
    ├── components/ServerHealth.tsx        # Task 7.2
    ├── components/DiagnosisPanel.tsx      # Task 7.3
    └── components/Layout.tsx             # Task 7.4
```

---

## What to Do Next

### Immediate: Task 4.3 — Diagnosis Pipeline

Wire the triage → deep analysis flow. This is the last backend task before IPC/UI.

**Create**: `src/main/llm/diagnosis-pipeline.ts`

The pipeline should:
1. Accept an `McpEvent` (from file watcher or system log watcher)
2. Run triage via `OllamaClient.triage()` using `buildTriageUserPrompt(event)`
3. Parse triage JSON response → insert diagnosis into DB
4. If `needs_deep: true`, run deep analysis via `OllamaClient.deepAnalysis()` using `buildDeepAnalysisUserPrompt(triageResult, rawLogs, configContext?)`
5. Parse deep JSON response → insert second diagnosis into DB
6. Emit events for renderer via EventEmitter

Dependencies already done: `ollama-client.ts`, `prompts.ts`, `db.ts` (insertDiagnosis)

### Then: Task 5.1 — Retention Manager

Scheduled wrapper around `pruneOldEvents()` in `db.ts`. Run on interval (e.g. every 5 minutes).

### Then: Task 6.1 — IPC Bridge

Wire `contextBridge` in preload.ts to expose `McpMonAPI` to renderer. Register ipcMain handlers in main process that call db/watcher/pipeline functions.

### Then: Tasks 7.1–7.4 — UI Components

Build React components: EventStream (collapsible event cards), ServerHealth (status dashboard), DiagnosisPanel (LLM results), Layout (tab navigation wrapping everything).

### Finally: Tasks 8.1–8.2 — Integration & Packaging

End-to-end test with real log files, then electron-builder packaging.

---

## Quick Commands Reference

```bash
# Navigate to project
cd /Users/nitin/Projects/github/mcpmon

# Run all tests (86 passing)
npx jest

# Run specific test suite
npx jest --testPathPattern=file-watcher
npx jest --testPathPattern=ollama-client

# Dev mode (Electron + Vite HMR)
npm run dev

# Build
npm run build

# Package (.dmg)
npm run package

# Git log
git log --oneline -12
```

---

## Important Context to Remember

### Chokidar v3 Constraint
Chokidar v5 is ESM-only and breaks ts-jest (CommonJS). We pinned v3.6.0. Import as `import * as chokidar from 'chokidar'` and use `chokidar.watch()` / `chokidar.FSWatcher`.

### Module System: CommonJS
`package.json` has `"type": "commonjs"`. The main process uses CJS (`tsconfig.main.json` → `"module": "CommonJS"`). The renderer uses Vite/ESM but that's handled by Vite bundling.

### Implementation Plan
Full 18-task plan with code snippets: `docs/plans/2026-02-19-mcpmon-implementation.md`

### Subagent Strategy
Previous session used parallel subagents (4 at once) for independent tasks. Continue this pattern — Tasks 4.3, 5.1 are independent and can run in parallel. Tasks 6.1 depends on 4.3 + 5.1. Tasks 7.1–7.4 can all run in parallel once 6.1 is done.

---

## Session Handoff to Claude Code

**For next session**, say:

> "Resume mcpmon project. Read NEXT_SESSION.md, DONE.md, and the plan at docs/plans/2026-02-19-mcpmon-implementation.md. We're at 10/18 tasks complete with 86 tests passing. Next up: Task 4.3 (diagnosis pipeline), then 5.1 (retention manager), then 6.1 (IPC bridge), then 7.1–7.4 (UI). Use subagent-driven development to parallelize independent tasks."

---

**Ready to continue!** Backend ingestion layer is solid — all parsing, watching, classification, and LLM client code is done and tested. The remaining work is wiring (pipeline + IPC) and UI.
