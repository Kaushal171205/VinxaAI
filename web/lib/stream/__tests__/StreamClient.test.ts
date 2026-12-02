import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StreamClient, isTokenExpiringSoon } from '../StreamClient';

function makeJwt(expSeconds: number): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = btoa(JSON.stringify({ meetingId: 'm1', role: 'stream', exp: expSeconds }));
  return `${header}.${payload}.sig`;
}

describe('StreamClient Ring Buffer & State Management', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should initialize in closed state', () => {
    const client = new StreamClient({});
    expect(client.getConnectionState()).toBe('closed');
  });

  it('should maintain a ring buffer and cap at 200 frames', () => {
    const client = new StreamClient({});

    // Send 250 frames
    const dummyPcm = new ArrayBuffer(3200);
    for (let i = 0; i < 250; i++) {
      client.sendFrame('mic', i * 100, dummyPcm);
    }

    // Access private ringBuffer to verify length is capped at 200
    const ringBuffer = (client as unknown as { ringBuffer: unknown[] }).ringBuffer;
    expect(ringBuffer.length).toBe(200);
  });

  it('detects expired, expiring-soon, and valid JWT tokens', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    expect(isTokenExpiringSoon(null)).toBe(true);
    expect(isTokenExpiringSoon('not-a-jwt')).toBe(true);
    expect(isTokenExpiringSoon(makeJwt(nowSec - 10))).toBe(true);
    expect(isTokenExpiringSoon(makeJwt(nowSec + 30), 60_000)).toBe(true);
    expect(isTokenExpiringSoon(makeJwt(nowSec + 30), 0)).toBe(false);
    expect(isTokenExpiringSoon(makeJwt(nowSec + 3600))).toBe(false);
  });

  it('refreshes an expired token before opening the WebSocket', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredToken = makeJwt(nowSec - 60);
    const freshToken = makeJwt(nowSec + 3600);
    const openedUrls: string[] = [];

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      binaryType = 'blob';
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number }) => void) | null = null;

      constructor(url: string) {
        openedUrls.push(url);
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: 'ready', meetingId: 'm1' }) });
        });
      }

      send() {}
      close() {}
    }

    vi.stubGlobal('WebSocket', MockWebSocket);

    const onRefreshToken = vi.fn(async () => freshToken);
    const client = new StreamClient({ onRefreshToken });

    await client.connect('m1', expiredToken);

    expect(onRefreshToken).toHaveBeenCalledTimes(1);
    expect(openedUrls).toHaveLength(1);
    expect(openedUrls[0]).toContain(`token=${encodeURIComponent(freshToken)}`);
    expect(client.getConnectionState()).toBe('live');
  });

  it('does not enter an infinite reconnect loop when token is expired and cannot refresh', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredToken = makeJwt(nowSec - 60);
    const onError = vi.fn();
    const wsConstructor = vi.fn();

    vi.stubGlobal('WebSocket', wsConstructor);

    const client = new StreamClient({
      onError,
      onRefreshToken: async () => null
    });

    await client.connect('m1', expiredToken);

    expect(wsConstructor).not.toHaveBeenCalled();
    expect(client.getConnectionState()).toBe('closed');
    expect(onError).toHaveBeenCalled();
  });

  it('deduplicates replayed ring-buffer frames by (channel, tMs)', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const validToken = makeJwt(nowSec + 3600);
    const sentFrames: ArrayBuffer[] = [];

    class MockWebSocket {
      static OPEN = 1;
      readyState = 1;
      binaryType = 'blob';
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((ev: { code: number }) => void) | null = null;

      constructor() {
        queueMicrotask(() => {
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: 'ready', meetingId: 'm1' }) });
        });
      }

      send(data: unknown) {
        if (data instanceof ArrayBuffer) {
          sentFrames.push(data);
        }
      }
      close() {}
    }

    vi.stubGlobal('WebSocket', MockWebSocket);

    const client = new StreamClient({});
    await client.connect('m1', validToken);

    const pcm = new ArrayBuffer(3200);
    client.sendFrame('tab', 100, pcm);
    client.sendFrame('tab', 100, pcm); // duplicate tMs must be dropped
    client.sendFrame('tab', 200, pcm);

    expect(sentFrames.length).toBe(2);
  });
});
