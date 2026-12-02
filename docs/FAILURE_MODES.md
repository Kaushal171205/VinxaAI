# Audio & Streaming Failure Modes

| Failure Mode | What the User Sees | What the System Does |
| --- | --- | --- |
| **Microphone disconnected / device changed** | Inline banner: `"Mic disconnected, reconnect?"` with a **Reconnect Mic** button. | Listens to `micTrack` `ended` and `devicechange`; swaps new `getUserMedia` stream into the existing `AudioPipeline` (`replaceMicStream`) preserving `meetingId`, `tMs`, and speaker IDs; inserts `[audio interrupted mm:ss-mm:ss]` gap marker. |
| **Tab / Screen sharing stopped** | Inline banner: `"Tab sharing ended — audio from other participants is paused."` with **Share the tab again**. | Listens to `tabTrack` `ended`; swaps new `getDisplayMedia` stream into the existing `AudioPipeline` (`replaceTabStream`) preserving `tMs`; inserts gap marker and flags `afterGap: true` for >3s dropouts. |
| **Tab audio silent (> 8s)** | Gentle banner: `"No meeting audio detected — make sure 'Share tab audio' or 'Share system audio' is enabled."` | Monitors tab RMS; shows hint after 8s of `< 0.002` RMS and auto-clears as soon as audio returns. |
| **WebSocket drop (< 10s)** | Connection pill switches to `Reconnecting...` then back to `Live`. | `StreamClient` buffers up to ~10s of PCM frames in a ring buffer, reconnects with exponential backoff (500ms–5s), refreshes expired JWT if needed, and replays frames deduplicated by `(channel, tMs)`. |
| **WebSocket drop (> 10s)** | Muted `[audio interrupted mm:ss-mm:ss]` row in transcript. | Gateway holds session for 60s grace window (`SpeakerTracker` restored from DB if needed); client inserts gap marker so notes LLM receives `[audio interrupted]` and never fabricates content. |
| **Deepgram STT disconnect / error** | Live transcript pauses briefly; no crash. | `DeepgramSttSession` queues up to 50 PCM chunks (~5s) and reconnects with exponential backoff + `KeepAlive` messages. |
