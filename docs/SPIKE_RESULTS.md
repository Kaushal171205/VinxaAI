# WrapUp Phase 0: Spike Verification & De-risking Results

This document tracks the results of our Phase 0 de-risking spikes across browser capture, streaming STT latency, diarization, and LLM JSON generation.

---

## 📋 Manual Verification Checklist

Fill in the checkboxes and measurements after running each test:

- [ ] **Tab audio capture on Chrome** (Desktop Chrome)
  - Result: `[ PASS / FAIL ]`
  - Notes:
- [ ] **Tab audio capture on Edge** (Desktop Edge)
  - Result: `[ PASS / FAIL ]`
  - Notes:
- [ ] **Document Picture-in-Picture on Chrome**
  - Result: `[ PASS / FAIL ]`
  - Notes:
- [ ] **Document Picture-in-Picture on Edge**
  - Result: `[ PASS / FAIL ]`
  - Notes:
- [ ] **STT lag measured**: `______ ms`
  - Target: `< 2000 ms` (<2 seconds)
  - Provider tested: `Deepgram`
- [ ] **Diarization supported**: `[ YES / NO ]`
  - Notes:
- [ ] **LLM JSON schema valid**: `[ YES / NO ]`
  - Provider tested: `[ OpenAI / Groq / Anthropic / Gemini ]`
  - Validated by Zod `MeetingSummarySchema`: `[ YES / NO ]`

---

## 🚀 How to Run the Spikes

### 1. Browser Capture & Document PiP Spike
1. Start the web app:
   ```bash
   pnpm --filter web dev
   ```
2. Open **Chrome** and navigate to:
   ```
   http://localhost:3000/spike
   ```
3. Test **"Test mic"**:
   - Grant microphone permissions.
   - Speak into the microphone; confirm the green live meter moves with speech volume.
   - Click "Stop Mic" to cleanly release media tracks.
4. Test **"Test tab audio"**:
   - In the browser media picker, select a tab playing audio (e.g., YouTube or Google Meet).
   - **Important**: Make sure the **"Also share tab audio"** / **"Share tab audio"** toggle is enabled!
   - Confirm video stream is stopped automatically and audio level meter reflects tab audio.
   - **Negative test**: Run "Test tab audio" again and deliberately *uncheck* the audio toggle. Confirm that an immediate red warning banner appears (`Audio Track Missing`).
5. Test **"Test PiP"**:
   - Click "Test PiP". Confirm a small native Picture-in-Picture window pops up displaying "Hello from WrapUp".
6. Repeat steps 2-5 on **Microsoft Edge**.

---

### 2. Speech-to-Text (STT) Streaming & Latency Spike
1. Set your Deepgram API key in `.env`:
   ```bash
   DEEPGRAM_API_KEY="your_key_here"
   STT_PROVIDER="deepgram"
   ```
2. Run the STT spike:
   ```bash
   # Run with a real voice WAV file:
   pnpm --filter gateway run spike:stt path/to/sample.wav

   # Or run with the built-in synthetic test PCM:
   pnpm --filter gateway run spike:stt
   ```
3. Observe:
   - 100ms audio chunks streamed over WebSocket.
   - Real-time `[INTERIM]` and `[FINAL]` transcripts with `[Speaker X]` diarization labels.
   - Average, minimum, and maximum round-trip latency measured and evaluated against the `<2000ms` hackathon target.

---

### 3. LLM JSON Extraction & Zod Schema Validation Spike
1. Set your LLM API key in `.env`:
   ```bash
   LLM_API_KEY="your_api_key_here"
   LLM_PROVIDER="openai" # options: openai | groq | anthropic | gemini
   ```
2. Run the LLM spike:
   ```bash
   pnpm --filter gateway run spike:llm
   ```
3. Observe:
   - Transcript sent to the configured LLM adapter.
   - Structured JSON response extracted.
   - Strict validation via `@wrapup/shared` `MeetingSummarySchema` (`summary`, `decisions[]`, `actionItems[]`).
   - Confirms automatic single retry if invalid JSON is received.
