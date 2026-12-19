# Cortex 4.0 — Architecture & Release Notes (`4.0.0-foundation`)

**Organization:** AIRCIMPco  
**Project:** Cortex Agent Harness  
**Core Philosophy:** *AI reasons. Cortex orchestrates. Engineering tools execute. Verification establishes whether the result works. Humans retain control over consequential operations.*

---

## 1. Existing Infrastructure Audit Summary

Preserved 100% of working infrastructure and refactored modularly without breaking Vercel Hobby's **2-serverless-function limit** (`/api/mcp.ts` and `/api/router.ts`):

| Area | Status | Notes |
| --- | --- | --- |
| Vercel Serverless Topology | Working (Preserved) | Exactly 2 functions: `/api/mcp.ts` and `/api/router.ts` |
| OAuth 2.1 + PKCE S256 | Working (Hardened) | Deterministic serverless key, 30d access / 90d `refresh_token`, live GitHub validation |
| GitHub Integration | Partial | Repo listing, status, and push wired via `githubApiFetch`; full PR/branch/issue UI queued for `4.2.0` |
| Vercel Deployment Integration | Partial | Token auth, project linking, preview/prod deploy, `repoId` lookup live; log streaming & rollback queued for `4.2.0` |
| Browser RFAU 2.0 (Playwright + Chromium) | Implemented | 25 inspection tools + 2 legacy aliases in `server/browserWorker.ts`, plus new `Browser Lab` UI |
| Firebase Auth & Firestore | Working (Preserved) | Owner-scoped sync for connections, tokens, secrets, activity |
| PostgreSQL / Supabase | Adapter Ready | Schema/migration tool metadata registered; live SQL execution awaits configured DB credentials |
| Project Intelligence | Implemented (`4.0.0`) | Real static filesystem scan (`server/cortex4Intel.ts`) — languages, frameworks, routes, modules, deps |
| Security Intelligence | Implemented (`4.0.0`) | Secret-free pattern scan, env readiness keys-only audit, SSRF guard blocking loopback/private IPs |
| Observability & Recovery | Implemented (`4.0.0`) | OpenTelemetry-compatible execution spans, latency stats, error classifier (`server/cortex4Core.ts` + `cortex4Brain.ts`) |
| Agent Orchestration | Partial (`4.0.0`) | 7 role definitions + task queue + human approval checkpoints (no fabricated LLM calls) |

---

## 2. New Cortex 4.0 Modules Added

- `server/cortex4Core.ts` — Versioned tool registry, searchable discovery across 13 domains, 7 approval boundary policies, SSRF-safe public URL validator, approval queue, and OpenTelemetry-compatible execution span aggregator.
- `server/cortex4Brain.ts` — Secret-redacting Project Memory, Architecture Decisions (ADRs), Engineering Journal, 7 specialized Agent Roles, task queue, and Recovery Intelligence error classifier.
- `server/cortex4Intel.ts` — Real path-confined filesystem scanner (`safeWalk`) and secret-free Security Report generator.
- `server/cortex4Routes.ts` — Shared `/api/v4/*` route handler mounted in both `api/router.ts` (Vercel prod) and `server.ts` (local dev parity).
- `src/components/OverviewDashboard.tsx` — Live Engineering Command Center dashboard (zero mock metrics).
- `src/components/ProjectIntelView.tsx` — Live repository scan + Engineering Brain controls.
- `src/components/AgentStudioView.tsx` — 7-role Agent Studio, task delegation, and human approval queue.
- `src/components/BrowserLabView.tsx` — Playwright Chromium control panel with responsive viewport presets.
- `src/components/SecurityCenterView.tsx` — Secret-free security report, verified safeguards, env keys, and policy table.
- `src/components/ObservabilityView.tsx` — Execution metrics, OpenTelemetry-style spans, and recovery classifier.

---

## 3. New MCP 4.0 Tools Exposed on `/api/mcp`

Registered inside `server/registry.ts` (`GATEWAY_TOOL_DEFINITIONS`, total gateway tools: **21**, platform tools: **200**, total registered tools: **221**):

- `cortex4.get_architecture_overview` — Live workspace static scan.
- `cortex4.discover_tools` — Searchable, domain-filtered tool discovery (avoids bloating AI context).
- `cortex4.get_security_report` — Secret-free pattern audit + env key readiness + approval boundaries.
- `cortex4.get_observability_snapshot` — Live execution counts, success/error rates, avg/p95 latency, spans.

---

## 4. Security Safeguards

- **Secret redaction**: Secret scanner only reports `{ file, line, pattern, severity }`, never matched values; Engineering Brain redacts credential patterns before saving.
- **SSRF blocking**: `validatePublicHttpUrl()` blocks `localhost`, `.local`, `.internal`, IPv6 loopback/private, and RFC 1918 IPv4 addresses before outbound fetches.
- **Path confinement**: Filesystem scanner resolves and enforces `full.startsWith(base + path.sep)` while skipping `.env*` secret files.
- **Auth gates**: All `/api/v4/*` state-changing mutations (`POST`, `DELETE`) verify a Firebase Auth Bearer ID token.
- **Approval boundaries**: 7 explicit boundaries defined (source modification, command execution, database modification, repository changes, production deployment, environment changes, destructive operations).

---

## 5. Known Limitations & Remaining Phases

- **4.0.0 runtime state**: Approval queue, Engineering Brain memories/ADRs, Agent tasks, and execution spans currently persist in runtime memory (resets on serverless cold start). Persisting them to Firestore is planned next so they survive across instances.
- **4.1.0 (Engineering Intelligence)**: Full AST semantic indexing, multi-file diff preview UI, and automated Vitest suite integration.
- **4.2.0 (Autonomous Operations)**: Deep GitHub PR/branch/issue UI workflows, live Vercel build log streaming, and rollback execution UI.
- **4.3.0 (Reliability)**: Persistent OpenTelemetry exporter sink and Firestore-backed immutable audit trail.
- **No fabricated AI execution**: Agent Studio manages role policies and task queues; LLM reasoning executes via your connected MCP client or configured provider.
