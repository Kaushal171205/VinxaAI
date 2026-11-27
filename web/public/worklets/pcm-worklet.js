/**
 * PCM AudioWorkletProcessor
 *
 * Runs on the audio rendering thread (Web Audio quantum = 128 samples).
 * 1. Mixes multi-channel input (e.g. stereo tab audio) down to mono.
 * 2. Resamples from the AudioContext sampleRate to 16,000 Hz via linear interpolation.
 * 3. Accumulates 1,600 samples (~100ms of 16kHz audio).
 * 4. Converts Float32 [-1.0, 1.0] to 16-bit signed PCM (Int16, little-endian).
 * 5. Posts { pcm: ArrayBuffer (3200 bytes), rms: number } to the main thread
 *    using transferable ArrayBuffers for zero-copy efficiency.
 */
class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.chunkSampleCount = 1600; // 100ms at 16kHz

    // Accumulator for 16kHz mono Float32 samples
    this.accumulator = new Float32Array(this.chunkSampleCount * 2);
    this.accumulatedCount = 0;

    // Resampling state for fractional stepping across 128-sample blocks
    this.resamplePhase = 0;
    this.lastInputSample = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0 || input[0].length === 0) {
      return true;
    }

    const channelCount = input.length;
    const inputLength = input[0].length; // typically 128

    // Step 1: Downmix channels to mono Float32
    const mono = new Float32Array(inputLength);
    if (channelCount === 1) {
      mono.set(input[0]);
    } else {
      const invChannels = 1 / channelCount;
      for (let i = 0; i < inputLength; i++) {
        let sum = 0;
        for (let ch = 0; ch < channelCount; ch++) {
          sum += input[ch][i];
        }
        mono[i] = sum * invChannels;
      }
    }

    // Step 2: Resample to 16kHz mono
    const currentSampleRate = sampleRate; // global inside AudioWorkletGlobalScope

    if (currentSampleRate === this.targetSampleRate) {
      // 1:1 pass-through
      for (let i = 0; i < inputLength; i++) {
        this.pushSample(mono[i]);
      }
    } else {
      // Linear interpolation resampling
      // ratio: how many source samples per 1 target sample
      const ratio = currentSampleRate / this.targetSampleRate;

      // We maintain resamplePhase across blocks
      while (this.resamplePhase < inputLength) {
        const index0 = Math.floor(this.resamplePhase);
        const frac = this.resamplePhase - index0;
        const index1 = index0 + 1;

        const s0 = index0 >= 0 ? mono[index0] : this.lastInputSample;
        const s1 = index1 < inputLength ? mono[index1] : mono[inputLength - 1];

        // Linear interpolation
        const interpolated = s0 + frac * (s1 - s0);
        this.pushSample(interpolated);

        this.resamplePhase += ratio;
      }

      this.resamplePhase -= inputLength;
      this.lastInputSample = mono[inputLength - 1];
    }

    return true;
  }

  pushSample(sample) {
    this.accumulator[this.accumulatedCount++] = sample;

    // Once we have accumulated 1,600 samples (~100ms at 16kHz), emit
    if (this.accumulatedCount >= this.chunkSampleCount) {
      this.flushChunk();
    }
  }

  flushChunk() {
    const count = this.chunkSampleCount;
    const pcmBuffer = new ArrayBuffer(count * 2); // 16-bit = 2 bytes per sample -> 3200 bytes
    const int16View = new Int16Array(pcmBuffer);

    let sumSquares = 0;

    for (let i = 0; i < count; i++) {
      const s = this.accumulator[i];
      sumSquares += s * s;

      // Clamp to [-1.0, 1.0]
      const clamped = Math.max(-1, Math.min(1, s));
      // Convert to Int16 signed integer
      int16View[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }

    const rms = Math.sqrt(sumSquares / count);

    // Shift remaining samples if any
    const remaining = this.accumulatedCount - count;
    if (remaining > 0) {
      this.accumulator.copyWithin(0, count, this.accumulatedCount);
    }
    this.accumulatedCount = remaining;

    // Send to main thread via transferable buffer
    this.port.postMessage(
      {
        pcm: pcmBuffer,
        rms: Number.isFinite(rms) ? rms : 0
      },
      [pcmBuffer]
    );
  }
}

registerProcessor('pcm-processor', PCMProcessor);
