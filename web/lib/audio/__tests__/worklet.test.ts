import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

describe('pcm-worklet.js real audio resampling & Int16 conversion', () => {
  it('downmixes stereo 48kHz 440Hz sine wave to 16kHz mono 3200-byte Int16 PCM chunks with accurate RMS', () => {
    const workletPath = path.resolve(__dirname, '../../../public/worklets/pcm-worklet.js');
    const code = fs.readFileSync(workletPath, 'utf-8');

    const posted: Array<{ pcm: ArrayBuffer; rms: number }> = [];
    let RegisteredClass: (new () => {
      port: { postMessage: (msg: { pcm: ArrayBuffer; rms: number }) => void };
      process: (inputs: Float32Array[][]) => boolean;
    }) | null = null;

    class AudioWorkletProcessor {
      port = {
        postMessage: (msg: { pcm: ArrayBuffer; rms: number }) => {
          posted.push(msg);
        }
      };
    }

    const context = vm.createContext({
      AudioWorkletProcessor,
      sampleRate: 48000,
      Float32Array,
      Int16Array,
      ArrayBuffer,
      Math,
      Number,
      registerProcessor: (_name: string, cls: typeof RegisteredClass) => {
        RegisteredClass = cls;
      }
    });

    vm.runInContext(code, context);
    expect(RegisteredClass).not.toBeNull();

    const processor = new RegisteredClass!();

    // Feed 4864 samples (38 * 128 quanta, >100ms at 48kHz) of a 440Hz stereo sine wave
    const totalInputSamples = 4864;
    const freqHz = 440;
    const left = new Float32Array(totalInputSamples);
    const right = new Float32Array(totalInputSamples);
    for (let i = 0; i < totalInputSamples; i++) {
      const val = 0.5 * Math.sin((2 * Math.PI * freqHz * i) / 48000);
      left[i] = val;
      right[i] = val;
    }

    for (let offset = 0; offset + 128 <= totalInputSamples; offset += 128) {
      const lBlock = left.subarray(offset, offset + 128);
      const rBlock = right.subarray(offset, offset + 128);
      const keepAlive = processor.process([[lBlock, rBlock]]);
      expect(keepAlive).toBe(true);
    }

    // 4800 samples at 48kHz -> 1600 samples at 16kHz -> 1 chunk of 3200 bytes
    expect(posted.length).toBeGreaterThanOrEqual(1);
    const first = posted[0];
    expect(first.pcm.byteLength).toBe(3200);
    // RMS of amplitude-0.5 sine wave is 0.5 / sqrt(2) ≈ 0.3535
    expect(first.rms).toBeCloseTo(0.5 / Math.SQRT2, 2);

    const int16 = new Int16Array(first.pcm);
    const maxAbs = Math.max(...Array.from(int16).map((v) => Math.abs(v)));
    expect(maxAbs).toBeGreaterThan(15000);
    expect(maxAbs).toBeLessThanOrEqual(17000);
  });
});
