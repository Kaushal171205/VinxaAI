import { describe, it, expect } from 'vitest';
import { convertFloat32ToInt16, calculateRMS } from '../pcmUtils';

describe('Float32 to Int16 PCM Conversion', () => {
  it('should convert silence (0.0) to zero Int16', () => {
    const input = new Float32Array([0.0, 0.0, 0.0, 0.0]);
    const pcmBuffer = convertFloat32ToInt16(input);

    expect(pcmBuffer.byteLength).toBe(8); // 4 samples * 2 bytes
    const int16 = new Int16Array(pcmBuffer);
    expect(Array.from(int16)).toEqual([0, 0, 0, 0]);
  });

  it('should scale max positive (1.0) to 32767 and max negative (-1.0) to -32768', () => {
    const input = new Float32Array([1.0, -1.0]);
    const pcmBuffer = convertFloat32ToInt16(input);
    const int16 = new Int16Array(pcmBuffer);

    expect(int16[0]).toBe(32767);
    expect(int16[1]).toBe(-32768);
  });

  it('should clamp out-of-bounds Float32 samples cleanly without overflow', () => {
    // Values exceeding [-1.0, 1.0]
    const input = new Float32Array([1.5, 2.0, -1.8, -10.0]);
    const pcmBuffer = convertFloat32ToInt16(input);
    const int16 = new Int16Array(pcmBuffer);

    expect(int16[0]).toBe(32767);
    expect(int16[1]).toBe(32767);
    expect(int16[2]).toBe(-32768);
    expect(int16[3]).toBe(-32768);
  });

  it('should produce little-endian byte ordering in binary memory', () => {
    // Sample value 0x0100 (256 decimal)
    // In little-endian, byte[0] is low byte (0x00), byte[1] is high byte (0x01)
    const normalized = 256 / 32767;
    const input = new Float32Array([normalized]);
    const pcmBuffer = convertFloat32ToInt16(input);
    const bytes = new Uint8Array(pcmBuffer);

    expect(bytes.length).toBe(2);
    const int16Value = new DataView(pcmBuffer).getInt16(0, true); // read little-endian
    expect(int16Value).toBe(256);
  });

  it('should accurately compute RMS volume for signal', () => {
    const silence = new Float32Array([0, 0, 0, 0]);
    expect(calculateRMS(silence)).toBe(0);

    const fullScale = new Float32Array([1.0, -1.0, 1.0, -1.0]);
    expect(calculateRMS(fullScale)).toBeCloseTo(1.0, 5);

    const halfScale = new Float32Array([0.5, 0.5, 0.5, 0.5]);
    expect(calculateRMS(halfScale)).toBeCloseTo(0.5, 5);
  });
});
