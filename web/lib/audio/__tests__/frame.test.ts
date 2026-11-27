import { describe, it, expect } from 'vitest';
import { encodeFrame, decodeFrame, FRAME_HEADER_SIZE } from '../frame';

describe('Binary Frame Encoding and Decoding', () => {
  it('should encode a mic frame with correct 5-byte header and payload length', () => {
    const mockPcm = new Uint8Array([10, 20, 30, 40]).buffer;
    const tMs = 1250;

    const frame = encodeFrame('mic', tMs, mockPcm);

    expect(frame.byteLength).toBe(FRAME_HEADER_SIZE + mockPcm.byteLength);

    const view = new DataView(frame);
    // Channel byte (0 = mic)
    expect(view.getUint8(0)).toBe(0);
    // uint32 LE timestamp
    expect(view.getUint32(1, true)).toBe(1250);

    // Payload verification
    const payload = new Uint8Array(frame, FRAME_HEADER_SIZE);
    expect(payload).toEqual(new Uint8Array([10, 20, 30, 40]));
  });

  it('should encode a tab frame with channel byte 1', () => {
    const mockPcm = new Uint8Array([1, 2, 3, 4, 5, 6]).buffer;
    const tMs = 50000;

    const frame = encodeFrame('tab', tMs, mockPcm);
    const view = new DataView(frame);

    expect(view.getUint8(0)).toBe(1);
    expect(view.getUint32(1, true)).toBe(50000);
  });

  it('should roundtrip encodeFrame and decodeFrame accurately for mic', () => {
    // 1600 samples * 2 bytes = 3200 bytes standard 100ms chunk
    const originalPcm = new Uint8Array(3200);
    for (let i = 0; i < originalPcm.length; i++) {
      originalPcm[i] = i % 256;
    }

    const tMs = 987654;
    const encoded = encodeFrame('mic', tMs, originalPcm.buffer);

    expect(encoded.byteLength).toBe(3205);

    const decoded = decodeFrame(encoded);
    expect(decoded.channel).toBe('mic');
    expect(decoded.tMs).toBe(987654);
    expect(decoded.pcm.byteLength).toBe(3200);
    expect(new Uint8Array(decoded.pcm)).toEqual(originalPcm);
  });

  it('should roundtrip encodeFrame and decodeFrame accurately for tab', () => {
    const originalPcm = new Uint8Array([255, 128, 64, 32]);
    const tMs = 0;

    const encoded = encodeFrame('tab', tMs, originalPcm.buffer);
    const decoded = decodeFrame(encoded);

    expect(decoded.channel).toBe('tab');
    expect(decoded.tMs).toBe(0);
    expect(new Uint8Array(decoded.pcm)).toEqual(originalPcm);
  });

  it('should correctly handle boundary timestamps (0 and max uint32)', () => {
    const pcm = new ArrayBuffer(2);
    const maxUint32 = 4294967295;

    const frameZero = encodeFrame('mic', 0, pcm);
    expect(decodeFrame(frameZero).tMs).toBe(0);

    const frameMax = encodeFrame('tab', maxUint32, pcm);
    expect(decodeFrame(frameMax).tMs).toBe(maxUint32);
  });

  it('should throw an error when decoding frames shorter than 5 bytes', () => {
    const shortBuffer = new ArrayBuffer(4);
    expect(() => decodeFrame(shortBuffer)).toThrowError(/too short/);
  });
});
