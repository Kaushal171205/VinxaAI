import { WebSocket } from 'ws';
import { STTAdapter, STTOptions, STTTranscriptEvent } from './types.js';

/**
 * Deepgram streaming STT Adapter over WebSocket.
 * Streams 16kHz linear PCM audio chunks and yields interim & final transcripts.
 */
export class DeepgramSTTAdapter implements STTAdapter {
  private ws: WebSocket | null = null;
  private apiKey: string;
  private chunkTimestamps: number[] = [];

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async connect(
    options: STTOptions,
    onTranscript: (event: STTTranscriptEvent) => void,
    onError: (err: Error) => void
  ): Promise<void> {
    if (!this.apiKey) {
      throw new Error('DEEPGRAM_API_KEY is not configured.');
    }

    const params = new URLSearchParams({
      encoding: 'linear16',
      sample_rate: options.sampleRate.toString(),
      channels: options.channels.toString(),
      interim_results: (options.interimResults ?? true) ? 'true' : 'false',
      diarize: (options.diarize ?? true) ? 'true' : 'false',
      punctuate: 'true',
      endpointing: '300'
    });

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;

    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url, {
        headers: {
          Authorization: `Token ${this.apiKey}`
        }
      });

      this.ws.on('open', () => {
        resolve();
      });

      this.ws.on('error', (err) => {
        onError(err);
        reject(err);
      });

      this.ws.on('message', (raw: Buffer) => {
        try {
          const receiveTime = Date.now();
          const data = JSON.parse(raw.toString('utf-8'));

          if (data.type === 'Results' && data.channel?.alternatives?.[0]) {
            const alt = data.channel.alternatives[0];
            const transcript = alt.transcript?.trim();
            if (!transcript) return;

            const isFinal = Boolean(data.is_final);
            const speaker = alt.words?.[0]?.speaker !== undefined
              ? `Speaker ${alt.words[0].speaker}`
              : 'Speaker';

            const startTime = data.start ?? 0;
            const duration = data.duration ?? 0;
            const endTime = startTime + duration;

            // Calculate approximate elapsed latency from last sent audio chunk
            const lastSentTime = this.chunkTimestamps.length > 0
              ? this.chunkTimestamps[this.chunkTimestamps.length - 1]
              : receiveTime;
            const latencyMs = Math.max(0, receiveTime - lastSentTime);

            onTranscript({
              text: transcript,
              isFinal,
              speaker,
              startTime,
              endTime,
              confidence: alt.confidence,
              latencyMs
            });
          }
        } catch (parseErr) {
          // Ignore keepalives or non-JSON payloads
        }
      });

      this.ws.on('close', (code, reason) => {
        if (code !== 1000 && code !== 1005) {
          onError(new Error(`Deepgram WebSocket closed unexpectedly: ${code} - ${reason.toString()}`));
        }
      });
    });
  }

  sendChunk(chunk: Buffer, sendTimestampMs: number = Date.now()): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Deepgram WebSocket is not connected.');
    }
    this.chunkTimestamps.push(sendTimestampMs);
    // Keep window bounded
    if (this.chunkTimestamps.length > 500) {
      this.chunkTimestamps.splice(0, 100);
    }
    this.ws.send(chunk);
  }

  async close(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      // Send Deepgram close stream frame
      this.ws.send(JSON.stringify({ type: 'CloseStream' }));
      this.ws.close(1000, 'Session stopped');
    }
    this.ws = null;
  }
}
