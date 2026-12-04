# WrapUp Post-Meeting Notes UI Audit

Generated before Milestone N0 redesign. Covers current Notes UI files, data consumed, shared vs owner-only split, extracted theme tokens, contrast failures, and data gaps.

## 1. Current Notes UI Files
| File | Role | Scope |
| --- | --- | --- |
| `web/app/meetings/[id]/done/page.tsx` | Owner post-meeting screen (controls, share bar, skeleton, `SharedNotesView`, `AskPanel`) | Owner only |
| `web/app/meetings/[id]/done/layout.tsx` | Metadata (`robots: noindex`) | Owner only |
| `web/app/n/[token]/page.tsx` | SSR public share route (`cache: 'no-store'`, OG + `noindex`, `notFound()` on 404) | Public only |
| `web/components/notes/SharedNotesView.tsx` | Shared header, sticky nav, summary, decisions, action items, key points, open questions, moments, transcript | Shared |
| `web/components/notes/AskPanel.tsx` | Streaming SSE Q&A + citation chips | Shared (`allowPublicAsk`) |
| `web/components/recording/RediarizationBanner.tsx` | Post-call re-diarization proposal banner + diff view | Owner only |

## 2. Data Consumed (Existing API Contracts)
- `GET /meetings/:id/done`: `{ meeting: { id, title, startedAt, endedAt, status, language, shareToken, shareExpiresAt, allowPublicAsk }, speakers, notes, segments, moments }`.
- `GET /public/notes/:token`: `{ meeting: { title, startedAt, endedAt, status, language, allowPublicAsk }, speakers, notes, segments, moments }` (never includes `ownerToken`, `ownerTokenHash`, or internal IDs).
- `POST /meetings/:id/share/expiry` (`{ days: 1 | 7 | null }`), `POST /meetings/:id/share/revoke`, `POST /meetings/:id/share/public-ask` (`{ allowPublicAsk }`).
- `POST /meetings/:id/speakers/:sid/rename`, `POST /meetings/:id/speakers/merge`, `POST /meetings/:id/rediarization/apply`, `POST /meetings/:id/rediarization/discard`.
- `POST /ask` & `POST /public/notes/:token/ask` (SSE stream).

## 3. Extracted Theme Tokens (`web/app/globals.css` & `web/tailwind.config.ts`)
- Page stage: `--bg: #0f2527` (`bg-stage`)
- Card surface: `--surface: #152e30` (`bg-surface`), `--surface-2: #10383b` (`bg-surface-2`)
- Borders: `--line: #24484b` (`border-line`), `--line-soft: #2f5a5d` (`border-line-soft`)
- Text: `--text: #e8f4f2` (`text-ink`), `--muted: #9dbdba` (`text-muted`), `--muted-2: #7fa3a1` (`text-muted-2`)
- Accents: `--accent: #2cc6d2`, `--accent-ink: #06201f`, `--accent-deep: #0b6b73`
- Status: `--danger: #ff5a5f`, `--warn: #f6b94a`
- Derived semantic additions in N0: `--success: #34d399`, `--success-bg: rgba(52, 211, 153, 0.14)`, `--warn-bg: rgba(246, 185, 74, 0.14)`, `--danger-bg: rgba(255, 90, 95, 0.14)`, `--info: #38bdf8`, `--info-bg: rgba(56, 189, 248, 0.12)`.

## 4. Contrast Failures & Layout Problems Found
- `text-slate-500` (`#64748b`) on `#0f2527`/`#0f172a` (~3.7:1, fails 4.5:1) on empty states and transcript timestamps -> replace with `text-muted` (`#9dbdba`, ~8.4:1).
- `placeholder-slate-500` in `AskPanel.tsx` (~3.7:1) -> replace with `placeholder:text-muted`.
- `"0 of 0 items verified"` rendered in green success styling -> replace with neutral `TrustChip`.
- Owner controls cluttered in an 8-button top band; big share bar dominates above `<h1>`; Ask card disconnected from rail.

## 5. Data Gaps (Preserved Under Rule R1)
- Per-item `verified` / `unverifiedReason` is derived client/render-side from `notes.degraded` + matching `quote` against `segments` (`±30s`, `>= 80%` token overlap).
- Jira push (`Review and send to Jira`) uses UI-only selection + preview/stub state (no backend Jira integration in repo).
- `Hinglish | Original` toggle renders on `TranscriptReadOnly` falling back to `segment.text`.
