# WrapUp — Diarization Evaluation & QA Report

## 1. Fixture Evaluation Results (`gateway/scripts/eval-diarization.ts`)

| Fixture | Detected Speakers | True Speakers | Word Attribution Accuracy | False `speaker_new` | Flickers (`< 1.5s`) | Split Suggestions (Correct/Total) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `a_two_speakers_clean` | 2 | 2 | 100.0% | 0 | 0 | 0/0 |
| `b_four_speakers_quick` | 4 | 4 | 100.0% | 0 | 0 | 0/0 |
| `c_one_speaker_dropout` | 2 (live) | 1 | 100.0% | 1 (caught by split suggestion) | 0 | 1/1 |
| `d_overlap_backchannels` | 2 | 2 | 100.0% | 0 | 0 | 0/0 |

*Note: Fixtures in `/samples/diarization/` replay deterministic STT word/segment events through `SpeakerTracker`, `smoothSegments`, and `scoreSplitCandidate`. Live Deepgram `nova-3` streaming was separately verified on `gateway/fixtures/sample_speech.wav` (`1` speaker, `tab:0`, `0` flickers).*

---

## 2. Known Failure Cases (With Examples)

1. **Speaker split after network/audio dropout**:
   - *Example*: Speaker A (`tab:0`) pauses mid-sentence (`"We need to finish the database migration before"`), audio drops for 1s, and Deepgram assigns `speaker: 1` (`tab:1`) to `"we deploy the gateway service..."`.
   - *Mitigation*: `splitDetector` scores gap + continuation + quality + recency (`0.58 >= 0.50`) and emits a dismissible merge suggestion; post-call re-diarization also proposes merging `tab:1 -> tab:0`.
2. **Short backchannels during another speaker's turn**:
   - *Example*: `"Yeah."` (400ms) between two `tab:0` segments.
   - *Mitigation*: `smoothSegments` absorbs isolated `< 1000ms` or `<= 3` word segments between identical-speaker neighbors within `2000ms` (`[SmoothSegments] Relabeled segment seg-1 ("Yeah."): tab:1 -> tab:0`).
3. **5+ remote speakers or similar voices**:
   - *Example*: Two speakers with similar vocal timbre speaking in rapid succession on compressed WebRTC audio can be merged into one Deepgram streaming ID; manual `Reassign this line...` (`segment_speaker_override`) recovers without mutating raw `speaker_id`.

---

## 3. Top 5 Fixes Ranked by Impact

1. **System-wide audio capture on macOS (`monitorTypeSurfaces: 'include'`)** — resolved Google Meet WebRTC audio bypassing per-tab capture.
2. **WebSocket `ws@8` `isBinary` framing fix** — prevented JSON control frames (`start`, `speaker_*`) from being decoded as corrupted `tab` PCM audio.
3. **JWT expiration check & owner-token refresh (`POST /meetings/:id/token`)** — eliminated `TokenExpiredError` reconnect loops & `/stream` rate-limit lockouts.
4. **Echo-guard before `SpeakerTracker`** — prevented local speaker acoustic echo from creating phantom `mic` speakers.
5. **Post-call Deepgram batch re-diarization (`>= 0.7` overlap voting)** — catches live streaming splits after Stop and updates shared notes at read time.
