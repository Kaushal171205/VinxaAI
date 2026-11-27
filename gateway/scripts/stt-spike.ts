import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { createSTTAdapter } from '../src/adapters/stt/index.js';

/**
 * STT Spike Script:
 * 1. Takes a WAV file from CLI arg or generates a test 16kHz mono PCM16 buffer.
 * 2. Connects to the streaming STT provider (Deepgram with diarization).
 * 3. Simulates live audio streaming by sending 100ms audio chunks (3200 bytes).
 * 4. Prints interim and final transcripts with elapsed latency between audio send and transcript receive.
 */

// Helper to create a synthetic 16kHz 16-bit mono sine wave PCM buffer (for testing when no WAV is provided)
function generateSyntheticPCM(durationSeconds = 5, frequencyHz = 440): Buffer {
  const sampleRate = 16000;
  const numSamples = sampleRate * durationSeconds;
  const buffer = Buffer.alloc(numSamples * 2); // 16-bit = 2 bytes per sample

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const sample = Math.sin(2 * Math.PI * frequencyHz * t) * 0.5 * 32767;
    buffer.writeInt16LE(Math.floor(sample), i * 2);
  }
  return buffer;
}

// Parse simple RIFF WAV to extract raw PCM data
function parseWavPCM(filePath: string): Buffer {
  const fileBuffer = fs.readFileSync(filePath);
  // Check RIFF header
  const riff = fileBuffer.toString('ascii', 0, 4);
  if (riff !== 'RIFF') {
    console.warn(`[WARN] File ${filePath} does not have standard RIFF header; reading as raw PCM buffer.`);
    return fileBuffer;
  }

  // Find data chunk
  let offset = 12;
  while (offset < fileBuffer.length - 8) {
    const chunkId = fileBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = fileBuffer.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      return fileBuffer.subarray(offset + 8, offset + 8 + chunkSize);
    }
    offset += 8 + chunkSize;
  }
  return fileBuffer.subarray(44); // Standard fallback
}

async function runSTTSpike() {
  const isMock = process.argv.includes('--mock') || config.STT_PROVIDER === 'mock';
  const effectiveProvider = isMock ? 'mock' : config.STT_PROVIDER;

  console.log('='.repeat(70));
  console.log(' WrapUp STT Streaming & Latency De-risking Spike');
  console.log('='.repeat(70));
  console.log(`STT Provider:   ${effectiveProvider}`);
  console.log(`API Key set:    ${config.DEEPGRAM_API_KEY ? 'Yes (configured)' : isMock ? 'N/A (Mock Mode)' : 'NO (missing DEEPGRAM_API_KEY)'}`);

  const samplePath = process.argv.find((arg) => !arg.startsWith('--') && arg !== process.argv[0] && arg !== process.argv[1]);
  let pcmBuffer: Buffer;

  if (samplePath && fs.existsSync(samplePath)) {
    console.log(`Loading audio from: ${path.resolve(samplePath)}`);
    pcmBuffer = parseWavPCM(samplePath);
  } else {
    if (samplePath) {
      console.warn(`Provided path "${samplePath}" was not found.`);
    }
    console.log('No valid WAV path supplied. Generating 5-second 16kHz mono synthetic test audio.');
    console.log('Tip: Pass a speech WAV path: `pnpm --filter gateway run spike:stt path/to/sample.wav`');
    pcmBuffer = generateSyntheticPCM(5);
  }

  console.log(`Total PCM Audio Size: ${pcmBuffer.length} bytes (~${(pcmBuffer.length / 32000).toFixed(2)} seconds at 16kHz mono 16-bit)`);

  if (!isMock && !config.DEEPGRAM_API_KEY && config.STT_PROVIDER === 'deepgram') {
    console.error('\n[ERROR] DEEPGRAM_API_KEY is required to connect to Deepgram streaming API.');
    console.error('Please set DEEPGRAM_API_KEY in gateway/.env or root .env (or run with --mock for dry-run)\n');
    process.exit(1);
  }

  const adapter = createSTTAdapter(effectiveProvider, config.DEEPGRAM_API_KEY);

  let interimCount = 0;
  let finalCount = 0;
  const latencies: number[] = [];

  console.log('\nConnecting to STT streaming WebSocket (diarization enabled)...');

  await adapter.connect(
    {
      sampleRate: 16000,
      channels: 1,
      diarize: true,
      interimResults: true
    },
    (event) => {
      if (event.isFinal) {
        finalCount++;
      } else {
        interimCount++;
      }
      if (event.latencyMs !== undefined) {
        latencies.push(event.latencyMs);
      }

      const tag = event.isFinal ? '\x1b[32m[FINAL]\x1b[0m' : '\x1b[33m[INTERIM]\x1b[0m';
      const speaker = `\x1b[36m[${event.speaker || 'Speaker'}]\x1b[0m`;
      const latency = event.latencyMs !== undefined ? `\x1b[90m(${event.latencyMs}ms lag)\x1b[0m` : '';
      const times = `\x1b[90m[${event.startTime.toFixed(1)}s - ${event.endTime.toFixed(1)}s]\x1b[0m`;

      console.log(`${tag} ${speaker} ${times} ${event.text} ${latency}`);
    },
    (err) => {
      console.error('[STT WebSocket Error]:', err.message);
    }
  );

  console.log('Connected! Streaming 100ms chunks (3200 bytes per chunk)...\n');

  // 100ms chunk at 16000Hz * 16bit (2 bytes) * 1 channel = 3200 bytes
  const CHUNK_SIZE = 3200;
  let offset = 0;
  let chunkIndex = 0;

  const streamPromise = new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      if (offset >= pcmBuffer.length) {
        clearInterval(timer);
        console.log('\nAll audio chunks sent. Waiting 3 seconds for remaining transcripts...');
        setTimeout(async () => {
          await adapter.close();
          resolve();
        }, 3000);
        return;
      }

      const chunk = pcmBuffer.subarray(offset, Math.min(offset + CHUNK_SIZE, pcmBuffer.length));
      offset += CHUNK_SIZE;
      chunkIndex++;

      adapter.sendChunk(chunk, Date.now());
      process.stdout.write(`\rStreaming: chunk ${chunkIndex} sent (${((offset / pcmBuffer.length) * 100).toFixed(0)}%)`);
    }, 100);
  });

  await streamPromise;

  console.log('\n\n' + '='.repeat(70));
  console.log(' STT Spike Execution Summary');
  console.log('='.repeat(70));
  console.log(`Total 100ms Chunks Sent: ${chunkIndex}`);
  console.log(`Interim Events:          ${interimCount}`);
  console.log(`Final Segments:          ${finalCount}`);

  if (latencies.length > 0) {
    const avgLatency = (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(0);
    const minLatency = Math.min(...latencies);
    const maxLatency = Math.max(...latencies);
    console.log(`Elapsed Latency:         Avg: ${avgLatency}ms | Min: ${minLatency}ms | Max: ${maxLatency}ms`);
    console.log(`Target (<2000ms):        ${Number(avgLatency) < 2000 ? '\x1b[32mPASSED (<2s)\x1b[0m' : '\x1b[31mEXCEEDED\x1b[0m'}`);
  } else {
    console.log('Elapsed Latency:         No transcript events received (synthetic audio may contain no discernible speech words).');
  }
  console.log('='.repeat(70));
}

runSTTSpike().catch((err) => {
  console.error('\nFatal STT spike error:', err);
  process.exit(1);
});
