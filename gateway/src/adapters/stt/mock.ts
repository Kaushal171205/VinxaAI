import { STTAdapter, STTOptions, STTTranscriptEvent } from './types.js';

/**
 * Mock STT Adapter for dry-runs and automated verification.
 * Simulates streaming chunks and returning interim + final transcript events with realistic timestamps.
 */
export class MockSTTAdapter implements STTAdapter {
  private onTranscript: ((event: STTTranscriptEvent) => void) | null = null;
  private chunkIndex = 0;

  async connect(
    _options: STTOptions,
    onTranscript: (event: STTTranscriptEvent) => void,
    _onError: (err: Error) => void
  ): Promise<void> {
    this.onTranscript = onTranscript;
  }

  sendChunk(_chunk: Buffer, sendTimestampMs: number = Date.now()): void {
    this.chunkIndex++;
    if (!this.onTranscript) return;

    const receiveTime = Date.now();
    const simulatedLag = Math.floor(Math.random() * 80) + 120; // 120-200ms lag

    // Emit interim events periodically
    if (this.chunkIndex % 3 === 0) {
      this.onTranscript({
        text: 'Alright team let us lock in our Phase 0 architecture',
        isFinal: false,
        speaker: 'Speaker 0',
        startTime: 0.0,
        endTime: 0.3 * this.chunkIndex,
        latencyMs: simulatedLag
      });
    }

    // Emit final segment after 10 chunks
    if (this.chunkIndex === 10) {
      this.onTranscript({
        text: 'Alright team, let us lock in our Phase 0 architecture for WrapUp.',
        isFinal: true,
        speaker: 'Speaker 0',
        startTime: 0.0,
        endTime: 3.0,
        latencyMs: simulatedLag,
        confidence: 0.98
      });
    }
  }

  async close(): Promise<void> {
    this.onTranscript = null;
  }
}
