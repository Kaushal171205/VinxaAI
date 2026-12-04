# WrapUp UI Audit

Generated before Milestone U0 restyle. Every UI file in `/web`, PiP-shared components, and global `document`/`window` references are listed below.

## 1. Pages (`web/app/`)
| File | Role | Notes |
| --- | --- | --- |
| `web/app/layout.tsx` | Root HTML/body layout | Restyled in U0 with `Plus Jakarta Sans` (`next/font/google`). |
| `web/app/globals.css` | Global CSS & print styles | Restyled in U0 with WrapUp CSS variables + `@media print`. |
| `web/app/page.tsx` | Home landing page | Restyled in U2 to S1 (nav, two-column hero, setup card, 3 step cards). |
| `web/app/record/page.tsx` | Setup + Live recording + PiP host | Restyled in U1/U2; preserves store, StreamClient, AudioPipeline, hotkeys. |
| `web/app/mini/page.tsx` | Popup fallback for PiP | Syncs via `BroadcastChannel('wrapup-mini-sync')`; shares compact view in U3. |
| `web/app/meetings/[id]/done/page.tsx` | Owner post-meeting view | Restyled in U4 to S3 (Paper notes, Mint share card, Review speakers, Ask). |
| `web/app/meetings/[id]/done/layout.tsx` | Metadata (`robots: noindex`) | Kept intact. |
| `web/app/n/[token]/page.tsx` | SSR public shared notes | Restyled in U4 to S4 (390px mobile-first, JS-free SSR, OG + `noindex`). |
| `web/app/ask/page.tsx` | Global cross-meeting Ask | Restyled in U4 to match stage/paper tokens. |
| `web/app/record-test/page.tsx` | Hardware testbed | Kept intact. |
| `web/app/spike/page.tsx` | Phase 0 spike page | Kept intact. |

## 2. Components (`web/components/`) & PiP Sharing
| Component | Shared with PiP? | Role |
| --- | --- | --- |
| `MiniWindow.tsx` | **Yes (Host)** | Opens Document PiP (`requestWindow`) or `/mini` fallback, copies stylesheets, portals content. |
| `MiniNamePrompt.tsx` | **Yes** | Compact roster-chip naming prompt inside PiP/mini. |
| `TranscriptView.tsx` | Replaced/wrapped by `TranscriptPanel` | Full transcript scroll container + auto-scroll + `Jump to latest`. |
| `TranscriptLine.tsx` | **Yes (via `TranscriptPanel`)** | `React.memo` per-line row; prevents unrelated line re-renders on speaker rename. |
| `NamePromptCard.tsx` | **Yes (variant)** | Full naming bar (and compact variant in U3) with `1-9` / `Esc` keyboard shortcuts. |
| `TopBar.tsx` | No | Recording header (REC dot, title, timer, live/latency tags, Hinglish toggle, Pop out, Highlight, Stop). |
| `MomentsTimeline.tsx` | No | Activity timeline strip + legend + highlights jump. |
| `PreflightModal.tsx` | No | 3-step onboarding & `Test my setup` modal. |
| `PreStopReviewModal.tsx` | No | Unnamed speakers check before final stop. |
| `RediarizationBanner.tsx` | No | Post-call re-diarization proposal banner + diff. |
| `SilentTabWarning.tsx` | No | Tab audio silence warning banner. |
| `SpeakerLatencyDebugPanel.tsx` | No | Toggleable speaker latency hop table. |
| `Toast.tsx` | No | Transient feedback toast. |
| `LevelMeter.tsx` | No | Mic / Meeting audio level meter. |
| `SharedNotesView.tsx` | No | Shared notes + evidence linking + collapsible transcript. |
| `AskPanel.tsx` | No | Streaming Q&A panel with timestamp citation chips. |

## 3. Global `document` / `window` Usages (for U3 PiP Safety)
- `MiniWindow.tsx`: `document.styleSheets`, `pip.document.createElement`, `window.open('/mini')`, `createPortal(..., pipWindow.document.body)`.
- `NamePromptCard.tsx`: `document.activeElement`, `window.addEventListener('focusin' | 'focusout' | 'keydown')`. *(Must use `ownerDocument` / `ownerWindow` context in U3 so shortcuts & focus checks work inside PiP.)*
- `record/page.tsx`: `document.activeElement`, `document.cookie`, `window.addEventListener('keydown')`.
- `app/mini/page.tsx`: `window.close()`.
- `PreflightModal.tsx`: `window.AudioContext`.
