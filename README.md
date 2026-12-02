# WrapUp

Zero-install browser meeting transcription and structured notes for desktop Chrome and Edge. Captures your microphone and shared meeting/system audio as two independent channels, streams live diarized transcription, and generates shareable notes on Stop.

## Running Locally

1. Apply database migrations:
   ```bash
   cd gateway && ./node_modules/.bin/tsx src/db/migrate.ts
   ```
2. Start gateway and web in separate terminals:
   ```bash
   cd gateway && ./node_modules/.bin/tsx watch src/index.ts
   cd web && ./node_modules/.bin/next dev -p 3000
   ```
3. Open `http://localhost:3000/record` in desktop Chrome or Edge.

## Known limitations

- **Speaker splits**: Streaming diarization can split one remote participant into two speaker IDs after a network jitter, audio dropout, or microphone/headset change (use one-tap Merge or the post-call re-diarization proposal to combine them).
- **Mixed similar voices**: Two remote participants with similar voices speaking over compressed meeting audio may occasionally be grouped under one speaker ID (use per-line **Reassign this line...** to fix individual lines without mutating raw speaker IDs).
- **Short replies**: Very short backchannels (`"yeah"`, `"ok"`, `"right"`) are the most error-prone for streaming diarization and may be absorbed into the surrounding speaker by smoothing.
- **5+ remote speakers**: Streaming diarization accuracy degrades as the number of remote participants grows beyond 4–5 speakers on a single mixed tab audio channel.
- **Browser & OS support**: Desktop Chrome and Edge only. For Google Meet calls on macOS, choose **Entire Screen** + **"Also share system audio"** so WebRTC remote participants are captured.
