import { SttProvider, SttSession, SttSessionOptions, SttResult } from './SttAdapter.js';

/**
 * Mock STT session for testing without requiring live Deepgram credits.
 */
export class MockSttSession implements SttSession {
  private opts: SttSessionOptions;
  private onResultCallback: ((r: SttResult) => void) | null = null;
  private chunkCount = 0;
  private isClosed = false;

  constructor(opts: SttSessionOptions) {
    this.opts = opts;
  }

  sendAudio(_pcm: Buffer): void {
    if (this.isClosed) return;
    this.chunkCount++;

    // Emit interim result every 3 chunks
    if (this.chunkCount % 3 === 0) {
      const channelLabel = this.opts.channel === 'mic' ? 'mic audio' : 'tab presentation';
      this.onResultCallback?.({
        text: `Discussing ${channelLabel} architecture`,
        isFinal: false,
        startMs: Math.max(0, (this.chunkCount - 3) * 100),
        endMs: this.chunkCount * 100,
        speakerId: this.opts.diarize ? 0 : undefined,
        utteranceId: `mock-${this.opts.channel}-interim`
      });
    }

    // Emit final segment every 10 chunks (~1s)
    if (this.chunkCount % 10 === 0) {
      const channelLabel = this.opts.channel === 'mic' ? 'mic stream' : 'tab stream';
      this.onResultCallback?.({
        text: `We have verified that the ${channelLabel} is functioning with low latency.`,
        isFinal: true,
        startMs: (this.chunkCount - 10) * 100,
        endMs: this.chunkCount * 100,
        speakerId: this.opts.diarize ? (this.chunkCount > 20 ? 1 : 0) : undefined,
        confidence: 0.98,
        speechFinal: true,
        utteranceId: `mock-${this.opts.channel}-final-${this.chunkCount}`
      });
    }
  }

  onResult(cb: (r: SttResult) => void): void {
    this.onResultCallback = cb;
  }

  onError?(_cb: (err: Error) => void): void {}

  async close(): Promise<void> {
    this.isClosed = true;
  }
}

export class MockSttProvider implements SttProvider {
  createSession(opts: SttSessionOptions): SttSession {
    return new MockSttSession(opts);
  }
}
