import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { encodeFrame, ServerMessage } from '@wrapup/shared';
import { config } from '../src/config.js';
import { listSegments, getMeetingById } from '../src/db/repos/index.js';

// Generate synthetic 16kHz mono PCM speech-like audio
function generateSyntheticAudio(durationSec = 6, freqHz = 400): Buffer {
  const sampleRate = 16000;
  const numSamples = sampleRate * durationSec;
  const buffer = Buffer.alloc(numSamples * 2);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Amplitude modulated tone resembling speech cadence
    const envelope = (Math.sin(2 * Math.PI * 2 * t) + 1) * 0.5;
    const sample = Math.sin(2 * Math.PI * freqHz * t) * envelope * 0.6 * 32767;
    buffer.writeInt16LE(Math.floor(sample), i * 2);
  }
  return buffer;
}

// Parse WAV PCM
function parseWavPCM(filePath: string): Buffer {
  const fileBuffer = fs.readFileSync(filePath);
  const riff = fileBuffer.toString('ascii', 0, 4);
  if (riff !== 'RIFF') {
    return fileBuffer;
  }
  let offset = 12;
  while (offset < fileBuffer.length - 8) {
    const chunkId = fileBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = fileBuffer.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      return fileBuffer.subarray(offset + 8, offset + 8 + chunkSize);
    }
    offset += 8 + chunkSize;
  }
  return fileBuffer.subarray(44);
}

interface MeetingResponse {
  meetingId: string;
  streamToken: string;
  ownerToken: string;
  streamUrl: string;
}

async function runFakeClient() {
  const doReconnectTest = process.argv.includes('--reconnect') || process.argv.includes('--all');
  const doFuzzTest = process.argv.includes('--fuzz') || process.argv.includes('--all');
  const wavPathArg = process.argv.find((a) => a.endsWith('.wav'));
  const defaultWavPath = path.resolve(process.cwd(), 'gateway/fixtures/sample_speech.wav');
  const fallbackWavPath = path.resolve(process.cwd(), 'fixtures/sample_speech.wav');
  const chosenWav = wavPathArg || (fs.existsSync(defaultWavPath) ? defaultWavPath : fs.existsSync(fallbackWavPath) ? fallbackWavPath : null);

  console.log('='.repeat(70));
  console.log(' WrapUp Fake Client: Dual-Channel Realtime Audio Streamer');
  console.log('='.repeat(70));
  console.log(`STT Provider:       ${config.STT_PROVIDER}`);
  console.log(`Test Reconnection:  ${doReconnectTest ? 'YES' : 'NO (use --reconnect or --all)'}`);
  console.log(`Test Fuzzing:       ${doFuzzTest ? 'YES' : 'NO (use --fuzz or --all)'}`);

  // 1. Prepare PCM audio
  let pcmData: Buffer;
  if (chosenWav && fs.existsSync(chosenWav)) {
    console.log(`Loading audio file: ${chosenWav}`);
    pcmData = parseWavPCM(chosenWav);
  } else {
    console.log('No WAV supplied. Generating 6s synthetic modulated audio at 16kHz mono.');
    pcmData = generateSyntheticAudio(6);
  }

  const totalChunks = Math.floor(pcmData.length / 3200);
  console.log(`Total 100ms Chunks to stream: ${totalChunks} (~${(totalChunks * 0.1).toFixed(1)}s audio per channel)`);

  // 2. Call REST POST /meetings
  const baseUrl = `http://localhost:${config.GATEWAY_PORT}`;
  console.log(`\nCalling POST ${baseUrl}/meetings...`);

  const createRes = await fetch(`${baseUrl}/meetings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Fake Client Test Meeting',
      userName: 'Lead Speaker (Alex)',
      language: 'en'
    })
  });

  if (!createRes.ok) {
    throw new Error(`Failed to create meeting: ${createRes.status} ${await createRes.text()}`);
  }

  const meetingData = (await createRes.json()) as MeetingResponse;
  console.log(`✓ Meeting created: ${meetingData.meetingId}`);
  console.log(`✓ Stream Token:    ${meetingData.streamToken.slice(0, 30)}...`);

  // 3. Connect to WebSocket /stream
  const wsUrl = `ws://localhost:${config.GATEWAY_PORT}/stream?meetingId=${meetingData.meetingId}&token=${meetingData.streamToken}`;

  let transcriptsReceived = 0;
  let finalSegmentsCount = 0;
  let reconnectResumed = false;
  let fuzzPassed = true;

  async function connectAndStream(
    startChunk: number,
    endChunk: number,
    isSecondSession = false
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      console.log(`\nConnecting WebSocket: ${wsUrl}`);
      let ws = new WebSocket(wsUrl);

      ws.on('open', () => {
        console.log(`✓ WebSocket connected! Streaming chunks ${startChunk} to ${endChunk}...`);

        let currentChunk = startChunk;

        const interval = setInterval(() => {
          if (currentChunk >= endChunk) {
            clearInterval(interval);
            console.log(`\nFinished streaming slice (${startChunk} -> ${endChunk}).`);

            if (doReconnectTest && !isSecondSession) {
              console.log('\n[RECONNECT TEST] Simulating abrupt socket disconnect at t=3.5s...');
              ws.terminate(); // Kill socket abruptly
              resolve();
              return;
            }

            // Normal completion: wait 3s for any remaining transcripts
            setTimeout(() => {
              ws.close(1000);
              resolve();
            }, 3000);
            return;
          }

          const offset = currentChunk * 3200;
          const chunk = pcmData.subarray(offset, offset + 3200);
          const tMs = currentChunk * 100;

          // Stream mic audio (channel 0)
          const micFrame = encodeFrame('mic', tMs, chunk);
          ws.send(Buffer.from(micFrame));

          // Stream tab audio (channel 1)
          const tabFrame = encodeFrame('tab', tMs, chunk);
          ws.send(Buffer.from(tabFrame));

          currentChunk++;
          process.stdout.write(`\rStreaming: chunk ${currentChunk}/${totalChunks} (tMs: ${tMs}ms)`);
        }, 100);
      });

      ws.on('message', (raw: Buffer) => {
        try {
          const msg = JSON.parse(raw.toString('utf-8')) as ServerMessage;

          if (msg.type === 'status') {
            console.log(`\n\x1b[35m[STATUS]\x1b[0m ${msg.status}:`, msg.details || '');
            if (msg.status === 'resumed') {
              reconnectResumed = true;
            }
          } else if (msg.type === 'ready') {
            console.log(`\n\x1b[32m[SERVER READY]\x1b[0m Meeting: ${msg.meetingId}`);
          } else if (msg.type === 'transcript') {
            transcriptsReceived++;
            if (msg.event.isFinal) finalSegmentsCount++;

            const tag = msg.event.isFinal ? '\x1b[32m[FINAL]\x1b[0m' : '\x1b[33m[INTERIM]\x1b[0m';
            const ch = `\x1b[34m[${msg.event.channel}]\x1b[0m`;
            const spk = `\x1b[36m[${msg.event.speaker}]\x1b[0m`;
            const time = `\x1b[90m[${msg.event.startMs}ms - ${msg.event.endMs || 0}ms]\x1b[0m`;

            console.log(`\n${tag} ${ch} ${spk} ${time} "${msg.event.text}"`);
          } else if (msg.type === 'latency') {
            console.log(`\n\x1b[90m[TELEMETRY] Server lag: ${msg.latencyMs}ms\x1b[0m`);
          } else if (msg.type === 'error') {
            console.error(`\n\x1b[31m[ERROR]\x1b[0m ${msg.message}`);
          }
        } catch {
          // Ignore
        }
      });

      ws.on('error', (err) => {
        console.error('\nWebSocket error:', err.message);
      });
    });
  }

  // 4. Run stream (or split into two sessions if testing reconnect)
  if (doReconnectTest) {
    const midpoint = Math.floor(totalChunks / 2);
    // Part 1: Chunks 0 -> midpoint
    await connectAndStream(0, midpoint, false);

    // Wait 2 seconds (well within 60s reconnection window)
    console.log('[RECONNECT TEST] Pausing 2 seconds before reconnecting...');
    await new Promise((r) => setTimeout(r, 2000));

    // Part 2: Chunks midpoint -> totalChunks (reconnect with same meetingId and token)
    console.log('[RECONNECT TEST] Reconnecting to same meeting session...');
    await connectAndStream(midpoint, totalChunks, true);
  } else {
    // Normal single-run stream
    await connectAndStream(0, totalChunks, false);
  }

  // 5. Run Fuzz Test if requested
  if (doFuzzTest) {
    console.log('\n' + '-'.repeat(70));
    console.log(' Running Fuzzing Test: Sending 30 malformed binary frames to gateway...');
    console.log('-'.repeat(70));

    await new Promise<void>((resolve) => {
      const fuzzWs = new WebSocket(wsUrl);

      fuzzWs.on('open', () => {
        for (let i = 0; i < 30; i++) {
          // Random byte lengths from 0 to 500
          const randomLen = Math.floor(Math.random() * 500);
          const garbage = Buffer.alloc(randomLen);
          for (let j = 0; j < randomLen; j++) {
            garbage[j] = Math.floor(Math.random() * 256);
          }
          fuzzWs.send(garbage);
        }
        console.log('✓ Dispatched 30 fuzzed packets.');

        setTimeout(() => {
          fuzzWs.close(1000);
          resolve();
        }, 1500);
      });

      fuzzWs.on('error', () => {
        // Expected
      });
    });

    // Check if server is still alive via /health
    const healthRes = await fetch(`${baseUrl}/health`);
    if (healthRes.ok) {
      console.log('✓ \x1b[32mGateway /health responded 200 OK after fuzzing! Server is stable.\x1b[0m');
      fuzzPassed = true;
    } else {
      console.error('✗ Gateway /health failed after fuzzing.');
      fuzzPassed = false;
    }
  }

  // 6. Stop meeting via REST POST /meetings/:id/stop
  console.log(`\nCalling POST ${baseUrl}/meetings/${meetingData.meetingId}/stop...`);
  const stopRes = await fetch(`${baseUrl}/meetings/${meetingData.meetingId}/stop`, {
    method: 'POST'
  });
  if (stopRes.ok) {
    console.log('✓ Meeting successfully ended and active session flushed.');
  }

  // 7. Inspect PostgreSQL Database
  console.log('\nChecking persisted database records in PostgreSQL...');
  const meetingInDb = await getMeetingById(meetingData.meetingId);
  const segmentsInDb = await listSegments(meetingData.meetingId);

  console.log('='.repeat(70));
  console.log(' Acceptance Report & Test Summary');
  console.log('='.repeat(70));
  console.log(`Meeting ID:              ${meetingData.meetingId}`);
  console.log(`DB Meeting Status:       ${meetingInDb?.status || 'unknown'}`);
  console.log(`Live Transcripts Seen:   ${transcriptsReceived}`);
  console.log(`DB Persisted Segments:   ${segmentsInDb.length}`);

  if (segmentsInDb.length > 0) {
    console.log('\nSample Persisted Segments from Database:');
    for (const seg of segmentsInDb.slice(0, 3)) {
      console.log(`  - [${seg.channel}] [${seg.speaker}] (${seg.startMs}ms - ${seg.endMs}ms): "${seg.text}"`);
    }
  }

  if (doReconnectTest) {
    console.log(`\nReconnection Test:       ${reconnectResumed ? '\x1b[32mPASSED (Session Resumed)\x1b[0m' : '\x1b[31mFAILED\x1b[0m'}`);
  }
  if (doFuzzTest) {
    console.log(`Fuzzing Robustness:      ${fuzzPassed ? '\x1b[32mPASSED (Server Healthy)\x1b[0m' : '\x1b[31mFAILED\x1b[0m'}`);
  }

  console.log('='.repeat(70));
  process.exit(0);
}

runFakeClient().catch((err) => {
  console.error('\nFake client execution failed:', err);
  process.exit(1);
});
