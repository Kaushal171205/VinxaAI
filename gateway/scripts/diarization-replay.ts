
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SpeakerId } from '@wrapup/shared';
import { config } from '../src/config.js';
import { createSttProvider } from '../src/stt/index.js';
import { SpeakerTracker } from '../src/diarization/SpeakerTracker.js';
import { smoothSegments } from '../src/diarization/smoothing.js';
import { SpeakerLatencyTracker } from '../src/diarization/latencyTracker.js';

interface ReplayLine {
  id: string;
  startMs: number;
  endMs: number;
  speakerId: SpeakerId;
  text: string;
  isFinal: boolean;
}

/**
 * Strips a standard 44-byte WAV header (or scans for the 'data' chunk)
 * and returns raw 16kHz mono PCM16 bytes.
 */
function readWavPcm16(wavPath: string): { pcm: Buffer; sampleRate: number } {
  const buf = fs.readFileSync(wavPath);
  if (buf.toString('ascii', 0, 4) !== 'RIFF') {
    // Treat as raw 16kHz PCM16 if not RIFF
    return { pcm: buf, sampleRate: 16000 };
  }

  const sampleRate = buf.readUInt32LE(24);
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      return {
        pcm: buf.subarray(offset + 8, offset + 8 + chunkSize),
        sampleRate
      };
    }
    offset += 8 + chunkSize;
  }

  return { pcm: buf.subarray(44), sampleRate };
}

async function main() {
  const wavArg = process.argv[2];
  if (!wavArg) {
    console.error('Usage: tsx scripts/diarization-replay.ts <path-to-wav>');
    process.exit(1);
  }

  const wavPath = path.resolve(process.cwd(), wavArg);
  if (!fs.existsSync(wavPath)) {
    console.error(`File not found: ${wavPath}`);
    process.exit(1);
  }

  const { pcm, sampleRate } = readWavPcm16(wavPath);
  const chunkArg = process.argv.find((a) => a.startsWith('--chunk-ms='));
  const chunkMs = chunkArg ? Math.max(20, Math.min(200, Number.parseInt(chunkArg.split('=')[1], 10) || 100)) : 100;
  const bytesPerChunk = Math.round((sampleRate * 2 * chunkMs) / 1000);

  const provider = createSttProvider(config.STT_PROVIDER, config.DEEPGRAM_API_KEY);
  const session = provider.createSession({
    channel: 'tab',
    diarize: true,
    sampleRate
  });

  const tracker = new SpeakerTracker({
    meetingId: `replay-${Date.now()}`,
    deps: {
      persistSpeaker: async () => {},
      loadSpeakers: async () => []
    }
  });

  const finalLines: ReplayLine[] = [];
  const speakerNewEvents: string[] = [];
  const latencyTracker = new SpeakerLatencyTracker();

  session.onResult((r) => {
    const segId = crypto.randomUUID();
    const firstWordMs = r.words?.[0]?.startMs ?? r.startMs;
    const rawKey = `tab:${r.speakerId ?? 0}`;
    if (!r.isFinal) {
      latencyTracker.recordInterim(rawKey, firstWordMs);
    } else {
      latencyTracker.recordFinal(rawKey, firstWordMs);
    }

    const observed = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: r.speakerId,
      startMs: r.startMs,
      endMs: r.endMs,
      text: r.text,
      segmentId: segId,
      isFinal: r.isFinal
    });

    if (observed.speakerHintEvent) {
      latencyTracker.recordSpeakerHint(rawKey);
    }

    if (observed.speakerNewEvent) {
      latencyTracker.recordSpeakerNew(rawKey);
      speakerNewEvents.push(
        `${observed.speakerNewEvent.speaker.id} ("${observed.speakerNewEvent.quote}")`
      );
    }

    if (r.isFinal) {
      finalLines.push({
        id: segId,
        startMs: r.startMs,
        endMs: r.endMs,
        speakerId: observed.speakerId,
        text: r.text,
        isFinal: true
      });
    }
  });

  session.onError?.((err) => {
    console.error('[Replay STT Error]:', err.message);
  });

  console.log(`Streaming ${wavPath} (${pcm.byteLength} bytes @ ${sampleRate}Hz, chunk=${chunkMs}ms) as TAB channel...`);
  latencyTracker.resetStart(Date.now());

  for (let offset = 0; offset < pcm.byteLength; offset += bytesPerChunk) {
    const chunk = pcm.subarray(offset, Math.min(offset + bytesPerChunk, pcm.byteLength));
    session.sendAudio(chunk);
    await new Promise((r) => setTimeout(r, chunkMs));
  }

  // Wait briefly for trailing Deepgram finalization
  await new Promise((r) => setTimeout(r, 2000));
  await session.close();

  const { segments: smoothed, changes } = smoothSegments(finalLines);

  console.log('\n--- Diarization Replay Transcript ---');
  console.table(
    smoothed.map((l) => ({
      startMs: l.startMs,
      speakerId: l.speakerId,
      text: l.text
    }))
  );

  const distinctSpeakers = new Set(smoothed.map((l) => l.speakerId));
  let speakerChanges = 0;
  for (let i = 1; i < smoothed.length; i++) {
    if (smoothed[i].speakerId !== smoothed[i - 1].speakerId) {
      speakerChanges++;
    }
  }

  console.log(`Distinct speakers: ${distinctSpeakers.size}`);
  console.log(`Speaker changes: ${speakerChanges}`);
  console.log(`speaker_new events (${speakerNewEvents.length}): ${speakerNewEvents.join('; ')}`);
  console.log(`Smoothed segments: ${changes.length}`);

  console.log('\n--- Per-Speaker Latency Traces ---');
  console.table(latencyTracker.getTraces());
  const { hops, biggestContributor } = latencyTracker.getHopPercentiles();
  console.log('\n--- Hop Percentiles (p50 / p95) ---');
  console.table(hops);
  console.log(`Biggest contributor: ${biggestContributor}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
