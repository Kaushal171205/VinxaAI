import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SpeakerId } from '@wrapup/shared';
import { config } from '../src/config.js';
import { DeepgramSttProvider } from '../src/stt/deepgram.js';
import { SpeakerTracker } from '../src/diarization/SpeakerTracker.js';
import { smoothSegments } from '../src/diarization/smoothing.js';
import { scoreDiarization } from '../src/diarization/evalMetrics.js';

interface GroundTruthFile {
  roster?: string[];
  groundTruth: Array<{ startMs: number; endMs: number; speaker: string }>;
}

function usage(): never {
  console.error(
    'Usage: tsx scripts/eval-real.ts <audio.wav|audio.mp3> <ground-truth.json>\n' +
      'Requires DEEPGRAM_API_KEY. ffmpeg is required for MP3 and non-16kHz WAV.'
  );
  process.exit(1);
}

function runFfmpegPcm(filePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-f', 's16le', '-acodec', 'pcm_s16le', '-ac', '1', '-ar', '16000', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    proc.stdout.on('data', (c: Buffer) => chunks.push(c));
    proc.stderr.on('data', (c: Buffer) => errChunks.push(c));
    proc.on('error', (err) => {
      reject(new Error(`ffmpeg failed to start (${err.message}). Install ffmpeg to decode MP3 / resample WAV.`));
    });
    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(errChunks).toString()}`));
        return;
      }
      resolve(Buffer.concat(chunks));
    });
  });
}

function tryParseWavPcm16Mono16k(filePath: string): Buffer | null {
  const buf = fs.readFileSync(filePath);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  const audioFormat = buf.readUInt16LE(20);
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const bitsPerSample = buf.readUInt16LE(34);
  if (audioFormat !== 1 || channels !== 1 || sampleRate !== 16000 || bitsPerSample !== 16) {
    return null;
  }
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      return buf.subarray(offset + 8, offset + 8 + chunkSize);
    }
    offset += 8 + chunkSize;
  }
  return null;
}

async function loadPcm16kMono(filePath: string): Promise<Buffer> {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.wav') {
    const direct = tryParseWavPcm16Mono16k(filePath);
    if (direct) return direct;
  }
  return runFfmpegPcm(filePath);
}

async function main() {
  const audioArg = process.argv[2];
  const gtArg = process.argv[3];
  if (!audioArg || !gtArg) usage();

  const audioPath = path.resolve(process.cwd(), audioArg);
  const gtPath = path.resolve(process.cwd(), gtArg);
  if (!fs.existsSync(audioPath)) {
    console.error(`Audio not found: ${audioPath}`);
    process.exit(1);
  }
  if (!fs.existsSync(gtPath)) {
    console.error(`Ground truth not found: ${gtPath}`);
    process.exit(1);
  }

  if (!config.DEEPGRAM_API_KEY) {
    console.error('DEEPGRAM_API_KEY is required (set it in gateway/.env or the environment).');
    process.exit(1);
  }

  const gt = JSON.parse(fs.readFileSync(gtPath, 'utf-8')) as GroundTruthFile;
  if (!Array.isArray(gt.groundTruth) || gt.groundTruth.length === 0) {
    console.error('ground-truth JSON must include a non-empty "groundTruth" array of { startMs, endMs, speaker }.');
    process.exit(1);
  }

  console.log(`Decoding ${audioPath} to 16 kHz mono PCM16...`);
  const pcm = await loadPcm16kMono(audioPath);
  const sampleRate = 16000;
  const bytesPer100ms = Math.round((sampleRate * 2) / 10);

  const provider = new DeepgramSttProvider(config.DEEPGRAM_API_KEY);
  const session = provider.createSession({ channel: 'tab', diarize: true, sampleRate });

  const tracker = new SpeakerTracker({
    meetingId: `eval-real-${Date.now()}`,
    deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
  });

  const rawLines: Array<{
    id: string;
    speakerId: SpeakerId;
    startMs: number;
    endMs: number;
    text: string;
    isFinal: boolean;
  }> = [];
  let segN = 0;

  session.onResult((r) => {
    const obs = tracker.observeResult({
      channel: 'tab',
      rawSpeakerIndex: r.speakerId,
      startMs: r.startMs,
      text: r.text,
      segmentId: `seg-${segN}`,
      isFinal: r.isFinal
    });
    if (!r.isFinal) return;
    rawLines.push({
      id: `seg-${segN++}`,
      speakerId: obs.speakerId,
      startMs: r.startMs,
      endMs: r.endMs,
      text: r.text,
      isFinal: true
    });
  });

  session.onError?.((err) => {
    console.error('[Deepgram]', err.message);
  });

  console.log(`Streaming ${(pcm.byteLength / (sampleRate * 2)).toFixed(1)}s through Deepgram (nova-3, diarize=true)...`);
  for (let offset = 0; offset < pcm.byteLength; offset += bytesPer100ms) {
    session.sendAudio(pcm.subarray(offset, Math.min(offset + bytesPer100ms, pcm.byteLength)));
    await new Promise((r) => setTimeout(r, 100));
  }
  await new Promise((r) => setTimeout(r, 3000));
  await session.close();

  const { segments: smoothed } = smoothSegments(rawLines);
  const metrics = scoreDiarization(smoothed, gt.groundTruth);

  console.log('\nReal-audio diarization metrics (one-to-one Hungarian mapping)');
  console.table([
    {
      source: 'REAL',
      audio: path.basename(audioPath),
      detected: metrics.detectedCount,
      truth: metrics.trueCount,
      speakerCountError: metrics.speakerCountError,
      wordAccuracyPct: metrics.wordMatchPct.toFixed(1),
      splitIds: metrics.splitIds,
      mergedIds: metrics.mergedIds,
      flickers: metrics.flickers
    }
  ]);
  console.log('Mapping (detected → true):', metrics.mapping);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
