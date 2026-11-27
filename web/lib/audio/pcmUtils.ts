/**
 * Pure utilities for Float32 <-> Int16 PCM conversion and RMS level calculation.
 * Matches the exact audio conversion performed in pcm-worklet.js.
 */

/**
 * Converts a Float32Array of audio samples [-1.0, 1.0] to a 16-bit signed PCM ArrayBuffer (Little-Endian).
 * Clamps out-of-range samples to prevent integer overflow distortion.
 */
export function convertFloat32ToInt16(floatSamples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(floatSamples.length * 2);
  const int16View = new Int16Array(buffer);

  for (let i = 0; i < floatSamples.length; i++) {
    const s = floatSamples[i];
    // Clamp to [-1.0, 1.0]
    const clamped = Math.max(-1, Math.min(1, s));
    int16View[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }

  return buffer;
}

/**
 * Calculates the Root Mean Square (RMS) volume of Float32 audio samples.
 */
export function calculateRMS(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSquares += samples[i] * samples[i];
  }
  return Math.sqrt(sumSquares / samples.length);
}
