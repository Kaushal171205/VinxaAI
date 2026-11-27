import { STTAdapter, STTOptions, STTTranscriptEvent } from './types.js';

/**
 * Azure Speech STT Adapter stub demonstrating provider swappability.
 */
export class AzureSTTAdapter implements STTAdapter {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async connect(
    options: STTOptions,
    _onTranscript: (event: STTTranscriptEvent) => void,
    _onError: (err: Error) => void
  ): Promise<void> {
    if (!this.apiKey) {
      throw new Error('Azure Speech API key is not configured.');
    }
    // Stub ready for Microsoft Cognitive Services Speech SDK integration
  }

  sendChunk(_chunk: Buffer, _sendTimestampMs?: number): void {
    // Send audio buffer to Azure recognizer stream
  }

  async close(): Promise<void> {
    // Teardown Azure recognizer
  }
}
