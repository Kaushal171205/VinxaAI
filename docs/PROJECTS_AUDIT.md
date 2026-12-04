# WrapUp Projects — Codebase Audit & Architecture Plan (P0)

## 1. Current Codebase Audit

### 1.1 Owner Identity & Authentication
- **Mechanism**: Anonymous `own_<32-hex>` token generated via `crypto.randomBytes(16).toString('hex')` and stored as a SHA-256 hex digest in `meetings.owner_token_hash` (`gateway/src/routes/meetings.ts:59-60`).
- **Extraction**: `extractOwnerToken(req)` in `gateway/src/routes/auth.ts:19-44` checks, in order: `x-owner-token` header, `Authorization: Bearer <token>`, `req.body.ownerToken`, and the `wrapup_owner_token` cookie.
- **Verification**: `requireOwnerToken(req, reply)` (`gateway/src/routes/auth.ts:46-92`) enforces per-IP rate limiting (`checkRegistryRateLimit`), hashes the extracted token, and compares with `meeting.ownerTokenHash` via `crypto.timingSafeEqual`.
- **Critical Gap for Projects**:
  1. `POST /meetings` (`gateway/src/routes/meetings.ts:59`) **always generates a brand-new `ownerToken`** and ignores any existing `wrapup_owner_token` cookie or `x-owner-token` header. `web/app/record/page.tsx:332` then overwrites `document.cookie` (`wrapup_owner_token`) with the newest meeting's token. Consequently, Meeting 1 and Meeting 2 created in the same browser have *different* `owner_token_hash` values and cannot be grouped into one owner's project.
  2. **Cookie Loss**: Because WrapUp requires no login (`PROJECT_CONTEXT.md`), clearing cookies or switching browsers loses access to an owner's projects and meetings. There is no account recovery; an optional "Copy/Restore Workspace Token" affordance in project settings can mitigate accidental loss without adding login.

### 1.2 Database Schema (`gateway/src/db/schema.ts` & `gateway/drizzle/`)
- **Migrations**: Plain SQL forward + `.down.sql` files under `gateway/drizzle/` (`0000_loose_kang.sql` through `0004_ask_rag.sql`).
- **`meetings` table**: `id` (uuid pk), `title`, `owner_token_hash` (not null), `started_at`, `ended_at`, `status`, `share_token` (unique), `share_expires_at`, `running_summary` (jsonb), `language`, `roster` (jsonb), `rediarization_proposal` (jsonb), `allow_public_ask` (boolean). No `project_id` column yet.
- **`chunks` table**: `id` (uuid pk), `meeting_id` (uuid fk cascade), `start_ms`, `end_ms`, `text`, `speakers` (jsonb `string[]`), `embedding` (`vector(1536)`).
  - Indexes (`0004_ask_rag.sql`): `chunks_embedding_hnsw_idx` (HNSW `vector_cosine_ops`) and `chunks_text_fts_idx` (GIN `to_tsvector('english', text)`).
  - Missing `kind` column (`'transcript' | 'notes'`) and missing `(meeting_id, kind)` index.
  - `indexMeetingChunks` (`gateway/src/rag/askService.ts:66-83`) currently only indexes notes if `resolvedSegs.length === 0`, so normal meetings have zero `'notes'` chunks.
- **`notes` & `action_items` tables**:
  - `notes.json` (`jsonb`) stores `{ title, summary, keyPoints, decisions[], actionItems[], openQuestions[], speakerMap, degraded, verifiedCount, totalCount }`.
  - `decisions` do not have a separate SQL table; they live in `notes.json -> 'decisions'`.
  - `action_items` SQL table stores `(id, meeting_id, task, owner, due, at_ms, quote, pushed_to, external_id, created_at)` — note `ownerSpeakerId` is stored in `notes.json.actionItems` rather than the `action_items` table.

### 1.3 Existing Ask Pipeline (`gateway/src/routes/ask.ts` & `gateway/src/rag/askService.ts`)
- **Endpoints**: `POST /ask` (`scope: 'meeting' | 'all'`, rate-limited 60/min/IP, supports JSON and `text/event-stream` SSE via `?stream=1` or `Accept: text/event-stream`), and `POST /public/notes/:token/ask` (single-meeting only, gated on `meeting.allowPublicAsk`).
- **Embeddings**: `gateway/src/rag/embeddings.ts` uses `text-embedding-3-small` (OpenAI), `gemini-embedding-001` (Gemini), or deterministic 1536-dim `computeLocalEmbedding` fallback.
- **Retrieval**: Single SQL query combining `0.75 * cosine_similarity + 0.25 * ts_rank` with `LIMIT 8`.
- **Gaps vs. Project Ask Spec**:
  1. `askService.ts` does not run query understanding/routing, RRF fusion, per-meeting diversity cap, or server-side citation verification (`verifyEvidence`-style quote check).
  2. `ASK_SYSTEM_PROMPT` does not include explicit prompt-injection defense (treating chunk text strictly as untrusted data).
  3. `scope: 'all'` relies on `m.owner_token_hash`, which suffers from the per-meeting token rotation noted in 1.1.

### 1.4 Notes Pages & Share Flow
- **Owner Notes Page**: `web/app/meetings/[id]/done/page.tsx` renders `<SharedNotesView isOwner={true} ... />`, fetching `GET /meetings/:id/done` (`gateway/src/routes/public.ts:87-151`).
- **Public Share Page**: `web/app/n/[token]/page.tsx` is an SSR Server Component fetching `GET /public/notes/:token` (`gateway/src/routes/public.ts:159-241`), rendering `<SharedNotesView isOwner={false} ... />` with `noindex` metadata and zero owner tokens/internal IDs.
- **Speaker Resolution**: Read-time resolution happens via `resolveSpeaker()` and `resolveNotesSpeakers()` (`@wrapup/shared`).

### 1.5 Setup & Recording Flow
- `web/app/page.tsx` renders `<SetupCard />` and writes `wrapup_setup_prefill` to `sessionStorage` before navigating to `/record`.
- `web/app/record/page.tsx` calls `POST /meetings` and `MiniWindow.tsx` handles Document Picture-in-Picture. Live recording and PiP must remain completely untouched.

---

## 2. Gaps & Decisions Requiring Approval Before P1

1. **Owner Identity Continuity (Approved)**:
   - In `POST /meetings`, reuse a valid incoming `x-owner-token` / `wrapup_owner_token` (`^own_[0-9a-f]{32}$`); mint a new `own_<32-hex>` token server-side ONLY if none is present or it fails format validation (never accept a client-invented token). Set `wrapup_owner_token` as an `httpOnly` cookie.
   - **Legacy Meetings (pre-P1)**: Meetings created before P1 had per-meeting owner tokens. They remain untouched (no silent bulk migration). When the user opens a legacy meeting with its valid legacy token alongside a workspace owner token, `POST /meetings/:id/claim` performs a one-time constant-time verification and re-assigns `meetings.owner_token_hash` to the current workspace owner's hash.
2. **Workspace Key (Approved, minimal)**:
   - `GET /workspace/key`: owner-authenticated endpoint returning the workspace key for reveal/copy in `/projects` Settings (keeping the cookie `httpOnly` and never storing it in JS storage).
   - `POST /workspace/restore { key }`: per-IP rate-limited, validates `^own_[0-9a-f]{32}$` (>= 128 bits entropy), verifies via constant-time hash comparison against existing `owner_token_hash` records in DB, returns a generic identical 401 error on any failure, and sets the `httpOnly` `wrapup_owner_token` cookie on success.
3. **Public Share Isolation (R3)**:
   - `GET /public/notes/:token` and `POST /public/notes/:token/ask` will NEVER return `project` metadata or query sibling meetings. `GET /meetings/:id/done` (owner-only) will include minimal `project: { id, name } | null`.
4. **Structured Decisions / Action Items Source**:
   - Decisions live in `notes.json.decisions` (and action items in `notes.json.actionItems` + `action_items` table), with speaker names resolved at read time via `speakers` table. We can query `notes.json` + `speakers` + `action_items` in SQL/TS without duplicating tables.
5. **Vector Search Recall Under `project_id` Filter (Approved & Measured)**:
   - Use exact cosine search over the project's filtered chunk set when chunk count `<= VECTOR_EXACT_THRESHOLD` (default `5000`); use the HNSW ANN index above it.
   - **P3 Measurement (10-meeting seeded project)**: `ANN vs Exact recall@12 = 1.000`; `Exact latency p50=2660ms, p95=2712ms` (includes embedding + Neon roundtrip); `ANN latency p50=1918ms, p95=2171ms`. Threshold `5000` retained for guaranteed exact recall on typical projects.
6. **Project-Level Sharing (P6)**:
   - Out of scope for P1–P5; will not start P6 without explicit approval after P5.

---

## 3. Milestone Plan & Files to Touch

- **P1 — Data + API**:
  - `gateway/drizzle/0005_projects.sql` & `0005_projects.down.sql` (`projects` table, `meetings.project_id`, `chunks.kind`, indexes).
  - `gateway/src/db/schema.ts`, `gateway/src/db/repos/projects.ts`, `gateway/src/db/repos/meetings.ts`, `gateway/src/db/repos/chunks.ts`.
  - `gateway/src/routes/auth.ts` (owner token extraction for `/projects*`), `gateway/src/routes/meetings.ts` (reuse existing ownerToken if provided, accept optional `projectId`), `gateway/src/routes/projects.ts` (CRUD, `/meetings`, `/move`, `/overview`, `/ask` stub/wiring), `gateway/src/routes/public.ts` (owner-only `project` field on `/done`; untouched public endpoints).
  - `gateway/src/scripts/seed-projects.ts` (2 projects x multiple meetings with planted facts + secret project-B fact).
  - `gateway/src/routes/__tests__/projects.test.ts` (CRUD, unique name 409, bulk move + foreign 404, delete modes, owner isolation, R3 public leak check).
- **P2 — UI**:
  - `web/app/projects/page.tsx`, `web/app/projects/[id]/page.tsx`, `web/app/projects/[id]/not-found.tsx`.
  - `web/components/projects/` (`ProjectCard`, `ProjectMeetingsTab`, `ProjectSettingsTab`, `MoveMeetingsDialog`, `ProjectAskTab` shell, `ProjectOverviewTab` shell).
  - `web/components/recording/SetupCard.tsx` + `web/app/page.tsx` + `web/app/record/page.tsx` (ONLY optional `projectId` select on setup prefill — live screen & PiP untouched).
  - `web/components/notes/NotesHeaderAndNav.tsx` + `web/components/notes/SharedNotesView.tsx` + `web/app/meetings/[id]/done/page.tsx` (owner-only breadcrumb + Move to project in More menu).
- **P3 — Project Ask**:
  - `gateway/src/scripts/backfill-notes-chunks.ts` + `gateway/src/rag/askService.ts` (`indexMeetingChunks` emits both `'transcript'` and `'notes'` chunks).
  - `gateway/src/rag/projectAskService.ts` (authz, query understanding, structured routing for decisions/actions, RRF hybrid retrieval + per-meeting diversity cap, prompt-injection-hardened answering, server-side >=0.8 quote verification, read-time speaker resolution, SSE streaming).
  - `web/components/projects/ProjectAskTab.tsx` (suggested chips, `aria-live` streamed answer, citation chips opening Evidence/Notes, scope line `"Searching N meetings in <Project>"`, not-found state).
  - `gateway/scripts/eval-project-ask.ts` (>=15 questions eval covering single-meeting, synthesis, timeline change, structured list, named meeting, unanswerable, cross-project isolation, prompt injection, citation validity, p50/p95 latency).
- **P4 — Project Overview**:
  - `gateway/src/db/repos/projects.ts` / `gateway/src/routes/projects.ts` (`GET /projects/:id/overview`, `POST /projects/:id/summary`).
  - `web/components/projects/ProjectOverviewTab.tsx` (counters, open actions grouped by owner, chronological decisions timeline, participants + talk time, on-demand AI summary with staleness indicator).
- **P5 — Polish + QA**:
  - Contrast/keyboard/mobile (390px) audit, 50-meeting pagination/performance, undo flows, Lighthouse accessibility >= 95, update `docs/UI_STATES.md` and `README.md`.
