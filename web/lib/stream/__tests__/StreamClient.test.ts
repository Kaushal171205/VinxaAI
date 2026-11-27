import { describe, it, expect, vi, beforeEach } from 'vitest';
import { StreamClient } from '../StreamClient';

describe('StreamClient Ring Buffer & State Management', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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
});
