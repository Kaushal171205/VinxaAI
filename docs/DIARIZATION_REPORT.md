# WrapUp — Diarization Evaluation & QA Report

## Mapping change (why previous numbers were too optimistic)

The old evaluator mapped **each detected ID independently** to the true speaker with the most time overlap. Both halves of a split (`tab:0` and `tab:1` for the same person) counted as correct, so a split reported **100% word attribution**.

The evaluator now uses **one-to-one assignment** (Hungarian / maximum-weight bipartite matching). Each true speaker may be claimed by at most one detected ID. Unassigned IDs are errors, so a split **must** lower word match.

No tracker, smoothing, or split-detector thresholds were changed.

### Before vs after (same synthetic fixtures)

| Fixture | Data source | Before (best-overlap-per-ID) | After (one-to-one) |
| --- | --- | --- | --- |
| `a_two_speakers_clean` | SYNTHETIC | 100.0% word attr. · 2/2 speakers · 0 flickers | speaker-count error **0** · word match **100.0** · split IDs **0** · merged IDs **0** · flickers **0** |
| `b_four_speakers_quick` | SYNTHETIC | 100.0% word attr. · 4/4 speakers · 0 flickers | speaker-count error **0** · word match **100.0** · split IDs **0** · merged IDs **0** · flickers **0** |
| `c_one_speaker_dropout` | SYNTHETIC | **100.0%** word attr. despite 2 live IDs for 1 person | speaker-count error **1** · word match **66.7** · split IDs **1** · merged IDs **0** · flickers **0** |
| `d_overlap_backchannels` | SYNTHETIC | 100.0% word attr. · 2/2 speakers · 0 flickers | speaker-count error **0** · word match **100.0** · split IDs **0** · merged IDs **0** · flickers **0** |

The dropout fixture drop (100.0 → 66.7) is the intended result: 8 of 24 words sit on the unassigned extra ID.

---

## 1. Pipeline correctness checks (`gateway/scripts/eval-diarization.ts`)

These fixtures replay **synthetic** STT word/segment events through `SpeakerTracker` and `smoothSegments`. They verify that the pipeline maps, smooths, and scores as designed. **They are not measured diarization accuracy** on real audio.

| Fixture | Data source | Detected | True | Speaker-count error | Word match (pipeline check) | Split IDs | Merged IDs | Flickers (`< 1.5s`) |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `a_two_speakers_clean` | SYNTHETIC | 2 | 2 | 0 | 100.0 | 0 | 0 | 0 |
| `b_four_speakers_quick` | SYNTHETIC | 4 | 4 | 0 | 100.0 | 0 | 0 | 0 |
| `c_one_speaker_dropout` | SYNTHETIC | 2 | 1 | 1 | 66.7 | 1 | 0 | 0 |
| `d_overlap_backchannels` | SYNTHETIC | 2 | 2 | 0 | 100.0 | 0 | 0 | 0 |

Definitions:

- **Speaker-count error**: `|detected IDs − true speakers|`.
- **Word match**: share of words whose detected ID is assigned to the overlapping true speaker under one-to-one mapping.
- **Split IDs**: true speakers overlapped by more than one detected ID.
- **Merged IDs**: detected IDs that overlap more than one true speaker.
- **Flickers**: `A → B → A` where the middle segment is shorter than 1.5s.

There are **no REAL labeled recordings** in this repo. Live Deepgram scoring is optional via `gateway/scripts/eval-real.ts` (see README). Until a 3-minute labeled call is checked in, do not treat the table above as field accuracy.

---

## 2. Known Failure Cases (With Examples)

1. **Speaker split after network/audio dropout**:
   - *Example*: Speaker A (`tab:0`) pauses mid-sentence (`"We need to finish the database migration before"`), audio drops for 1s, and Deepgram assigns `speaker: 1` (`tab:1`) to `"we deploy the gateway service..."`.
   - *Eval*: one-to-one word match **66.7**, speaker-count error **1**, split IDs **1**.
   - *Mitigation*: `splitDetector` scores gap + continuation + quality + recency (`0.58 >= 0.50`) and emits a dismissible merge suggestion; post-call re-diarization also proposes merging `tab:1 -> tab:0`.
2. **Short backchannels during another speaker's turn**:
   - *Example*: `"Yeah."` (400ms) between two `tab:0` segments.
   - *Mitigation*: `smoothSegments` absorbs isolated `< 1000ms` or `<= 3` word segments between identical-speaker neighbors within `2000ms` (`[SmoothSegments] Relabeled segment seg-1 ("Yeah."): tab:1 -> tab:0`). After smoothing, the pipeline check still reports two speakers and 100.0 word match on this synthetic turn-taking file.
3. **5+ remote speakers or similar voices**:
   - *Example*: Two speakers with similar vocal timbre speaking in rapid succession on compressed WebRTC audio can be merged into one Deepgram streaming ID; manual `Reassign this line...` (`segment_speaker_override`) recovers without mutating raw `speaker_id`.

---

## 3. Top 5 Fixes Ranked by Impact

1. **System-wide audio capture on macOS (`monitorTypeSurfaces: 'include'`)** — resolved Google Meet WebRTC audio bypassing per-tab capture.
2. **WebSocket `ws@8` `isBinary` framing fix** — prevented JSON control frames (`start`, `speaker_*`) from being decoded as corrupted `tab` PCM audio.
3. **JWT expiration check & owner-token refresh (`POST /meetings/:id/token`)** — eliminated `TokenExpiredError` reconnect loops & `/stream` rate-limit lockouts.
4. **Echo-guard before `SpeakerTracker`** — prevented local speaker acoustic echo from creating phantom `mic` speakers.
5. **Post-call Deepgram batch re-diarization (`>= 0.7` overlap voting)** — catches live streaming splits after Stop and updates shared notes at read time.
