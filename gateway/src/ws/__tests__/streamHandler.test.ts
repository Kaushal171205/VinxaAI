import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import jwt from 'jsonwebtoken';
import { encodeFrame } from '@wrapup/shared';
import { registerStreamHandler } from '../streamHandler.js';
import { sessionManager } from '../sessionManager.js';
import { config } from '../../config.js';
import { Timeline } from '../../timeline/index.js';
import { SpeakerTracker } from '../../diarization/SpeakerTracker.js';
import { TabAudioBuffer } from '../../diarization/tabAudioBuffer.js';
import { SpeakerLatencyTracker } from '../../diarization/latencyTracker.js';

function createSinePcm16(freqHz: number, sampleRate = 16000, samples = 1600): Buffer {
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
    const int16 = Math.round(sample * 32767);
    buf.writeInt16LE(int16, i * 2);
  }
  return buf;
}

describe('StreamHandler WebSocket text/binary framing', () => {
  const meetingId = '00000000-0000-4000-8000-000000000099';

  afterEach(async () => {
    await sessionManager.teardownSession(meetingId, 'test_cleanup');
  });

  it('routes ws v8 Buffer text frames (isBinary=false) to control handlers and binary PCM frames (isBinary=true) to mic/tab STT sessions', async () => {
    const micChunks: Buffer[] = [];
    const tabChunks: Buffer[] = [];
    const sentMessages: string[] = [];

    const origCreate = sessionManager.createOrResumeSession.bind(sessionManager);
    sessionManager.createOrResumeSession = async (id, socket, userName = 'You', language = 'en') => {
      const mockSession = {
        meetingId: id,
        userName,
        language,
        meetingStartWallClock: Date.now(),
        micSession: {
          sendAudio: (pcm: Buffer) => micChunks.push(Buffer.from(pcm)),
          onResult: () => {},
          close: async () => {}
        },
        tabSession: {
          sendAudio: (pcm: Buffer) => tabChunks.push(Buffer.from(pcm)),
          onResult: () => {},
          close: async () => {}
        },
        sockets: new Set([socket as never]),
        disconnectTimer: null,
        maxDurationTimer: null,
        timeline: new Timeline({ meetingId: id, userName }),
        speakerTracker: new SpeakerTracker({
          meetingId: id,
          userName,
          deps: { persistSpeaker: async () => {}, loadSpeakers: async () => [] }
        }),
        speakerMap: new Map(),
        roster: [],
        lastTabSpeakerId: null,
        pendingAfterGap: false,
        lastFrameTMs: { mic: -1, tab: -1 },
        activeInterimId: { mic: null, tab: null },
        tabAudioBuffer: new TabAudioBuffer(id),
        checkedSplitSpeakers: new Set(),
        latencyTracker: new SpeakerLatencyTracker(),
        nameSuggestionTimer: null,
        pendingSegments: [],
        flushTimer: null,
        latencyHistory: [],
        latencyTimer: null,
        bufferedBytes: 0,
        maxBufferedBytes: 512 * 1024
      };
      (sessionManager as unknown as { sessions: Map<string, unknown> }).sessions.set(id, mockSession);
      socket.send(JSON.stringify({ type: 'ready', meetingId: id }));
      return mockSession as Awaited<ReturnType<typeof origCreate>>;
    };

    type RouteHandler = (socket: unknown, req: unknown) => Promise<void>;
    let routeHandler: RouteHandler | null = null;
    const mockFastify = {
      get: (_path: string, _opts: unknown, handler: RouteHandler) => {
        routeHandler = handler;
      },
      log: {
        info: () => {},
        warn: () => {},
        error: () => {},
        debug: () => {},
        trace: () => {}
      }
    };

    try {
      await registerStreamHandler(mockFastify as unknown as Parameters<typeof registerStreamHandler>[0]);
      const handler = routeHandler as RouteHandler | null;
      assert.ok(handler, 'route handler should be registered');

      const mockSocket = Object.assign(new EventEmitter(), {
        readyState: 1,
        send: (data: string) => sentMessages.push(data),
        close: () => {}
      });

      const token = jwt.sign({ meetingId, role: 'stream' }, config.JWT_SECRET, { expiresIn: '5m' });
      await handler(mockSocket, { ip: '127.0.0.1', query: { meetingId, token } });

      // Simulate ws@8.18.0: text frames are emitted as Buffer with isBinary=false
      const startJson = JSON.stringify({ type: 'start', meetingId, userName: 'Alice', language: 'en' });
      mockSocket.emit('message', Buffer.from(startJson, 'utf-8'), false);

      // Simulate ws@8.18.0: binary audio frames are emitted as Buffer with isBinary=true
      const tabPcm = createSinePcm16(440);
      const micPcm = createSinePcm16(880);
      mockSocket.emit('message', Buffer.from(encodeFrame('tab', 100, tabPcm)), true);
      mockSocket.emit('message', Buffer.from(encodeFrame('mic', 100, micPcm)), true);

      await new Promise((r) => setTimeout(r, 20));

      const active = sessionManager.getSession(meetingId);
      assert.equal(active?.userName, 'Alice');
      assert.equal(active?.timeline.userName, 'Alice');
      assert.equal(tabChunks.length, 1, 'tabSession should receive only the binary tab frame, not JSON text');
      assert.equal(micChunks.length, 1, 'micSession should receive the binary mic frame');
      assert.equal(Buffer.compare(tabChunks[0], tabPcm), 0, 'tab PCM bytes must match exactly');
      assert.equal(Buffer.compare(micChunks[0], micPcm), 0, 'mic PCM bytes must match exactly');
    } finally {
      sessionManager.createOrResumeSession = origCreate;
    }
  });
});
