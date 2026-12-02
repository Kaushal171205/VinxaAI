import { WebSocket } from 'ws';
import { SttProvider, SttSession, SttSessionOptions, SttResult, SttWord } from './SttAdapter.js';

export interface DeepgramWord {
  word: string;
  start: number;
  end: number;
  confidence?: number;
  speaker?: number;
  punctuated_word?: string;
}

export interface SpeakerSubSegment {
  text: string;
  startMs: number;
  endMs: number;
  speakerId: number;
  confidence?: number;
  words: SttWord[];
}

/**
 * Groups consecutive Deepgram words by speaker into cohesive sub-segments,
 * preserving word timings, punctuated_word, and per-word confidence.
 * A single Deepgram result may yield multiple sub-segments.
 */
export function splitBySpeaker(words: DeepgramWord[]): SpeakerSubSegment[] {
  if (words.length === 0) return [];

  const groups: Array<{ speakerId: number; words: DeepgramWord[] }> = [];
  let currentSpeaker = words[0].speaker ?? 0;
  let currentWords: DeepgramWord[] = [];

  for (const word of words) {
    const spk = word.speaker ?? 0;
    if (spk === currentSpeaker) {
      currentWords.push(word);
    } else {
      groups.push({ speakerId: currentSpeaker, words: currentWords });
      currentSpeaker = spk;
      currentWords = [word];
    }
  }
  if (currentWords.length > 0) {
    groups.push({ speakerId: currentSpeaker, words: currentWords });
  }

  const results: SpeakerSubSegment[] = [];
  for (const group of groups) {
    const text = group.words.map((w) => w.punctuated_word || w.word).join(' ').trim();
    if (!text) continue;

    const startMs = Math.round(group.words[0].start * 1000);
    const endMs = Math.round(group.words[group.words.length - 1].end * 1000);

    const confidences = group.words
      .map((w) => w.confidence)
      .filter((c): c is number => typeof c === 'number');
    const confidence =
      confidences.length > 0
        ? confidences.reduce((sum, c) => sum + c, 0) / confidences.length
        : undefined;

    const mappedWords: SttWord[] = group.words.map((w) => ({
      word: w.word,
      punctuated_word: w.punctuated_word,
      startMs: Math.round(w.start * 1000),
      endMs: Math.round(w.end * 1000),
      speaker: w.speaker,
      confidence: w.confidence
    }));

    results.push({
      text,
      startMs,
      endMs,
      speakerId: group.speakerId,
      confidence,
      words: mappedWords
    });
  }

  return results;
}

/**
 * Returns the dominant (mode) speaker index across words in an interim result.
 */
export function dominantSpeaker(words: DeepgramWord[]): number | undefined {
  if (words.length === 0) return undefined;
  const counts = new Map<number, number>();
  let bestSpeaker: number | undefined;
  let bestCount = 0;

  for (const w of words) {
    if (typeof w.speaker !== 'number') continue;
    const next = (counts.get(w.speaker) ?? 0) + 1;
    counts.set(w.speaker, next);
    if (next > bestCount) {
      bestCount = next;
      bestSpeaker = w.speaker;
    }
  }
  return bestSpeaker;
}

export class DeepgramSttSession implements SttSession {
  private apiKey: string;
  private opts: SttSessionOptions;
  private ws: WebSocket | null = null;
  private isClosed = false;

  private onResultCallback: ((r: SttResult) => void) | null = null;
  private onErrorCallback: ((err: Error) => void) | null = null;

  private keepAliveTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;

  private audioQueue: Buffer[] = [];
  private sessionStartWallClock = 0;

  constructor(apiKey: string, opts: SttSessionOptions) {
    this.apiKey = apiKey;
    this.opts = opts;
    this.connect();
  }

  private connect(): void {
    if (this.isClosed) return;

    const sampleRate = this.opts.sampleRate || 16000;
    // Deepgram Live Streaming API parameters verified against official docs:
    // - https://developers.deepgram.com/docs/live-streaming-audio (encoding, sample_rate, channels, model=nova-3)
    // - https://developers.deepgram.com/docs/diarization (diarize=true returns word-level speaker integers on streaming)
    // - https://developers.deepgram.com/docs/interim-results (interim_results=true)
    // - https://developers.deepgram.com/docs/smart-format (smart_format=true, punctuate=true)
    // - https://developers.deepgram.com/docs/endpointing (endpointing=300, utterance_end_ms=1500)
    const params = new URLSearchParams({
      model: 'nova-3',
      encoding: 'linear16',
      sample_rate: sampleRate.toString(),
      channels: '1',
      interim_results: 'true',
      smart_format: 'true',
      punctuate: 'true',
      diarize: this.opts.diarize ? 'true' : 'false',
      endpointing: '300',
      utterance_end_ms: '1500'
    });

    if (this.opts.diarize) {
      params.set('words', 'true');
    }

    if (this.opts.language) {
      params.set('language', this.opts.language);
    }

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;

    try {
      this.ws = new WebSocket(url, {
        headers: {
          Authorization: `Token ${this.apiKey}`
        }
      });
    } catch (err) {
      this.handleSocketError(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    this.ws.on('open', () => {
      this.reconnectAttempts = 0;
      this.startKeepAlive();

      if (!this.sessionStartWallClock) {
        this.sessionStartWallClock = Date.now();
      }

      while (this.audioQueue.length > 0 && this.ws?.readyState === WebSocket.OPEN) {
        const chunk = this.audioQueue.shift();
        if (chunk) this.ws.send(chunk);
      }
    });

    this.ws.on('message', (raw: Buffer) => {
      this.handleMessage(raw);
    });

    this.ws.on('error', (err) => {
      this.handleSocketError(err);
    });

    this.ws.on('close', (code) => {
      this.stopKeepAlive();
      if (!this.isClosed && code !== 1000 && code !== 1005) {
        this.scheduleReconnect();
      }
    });
  }

  private handleMessage(raw: Buffer): void {
    try {
      const data = JSON.parse(raw.toString('utf-8'));
      if (data.type === 'Results' && data.channel?.alternatives?.[0]) {
        const alt = data.channel.alternatives[0];
        const isFinal = Boolean(data.is_final);
        const transcript = alt.transcript?.trim();

        if (!transcript) return;

        const words: DeepgramWord[] = alt.words || [];

        // Interim results: carry the speaker of their dominant word and flag unstable.
        // Client must not show a speaker change or trigger naming prompts on interim text.
        if (!isFinal) {
          const startMs = Math.round((data.start ?? 0) * 1000);
          const durationMs = Math.round((data.duration ?? 0) * 1000);
          this.onResultCallback?.({
            text: transcript,
            isFinal: false,
            isUnstable: true,
            startMs,
            endMs: startMs + durationMs,
            speakerId: this.opts.diarize ? dominantSpeaker(words) : undefined,
            confidence: alt.confidence
          });
          return;
        }

        // Final diarized results: group consecutive words by speaker into sub-segments
        if (this.opts.diarize && words.length > 0) {
          const subSegments = splitBySpeaker(words);
          for (const sub of subSegments) {
            this.onResultCallback?.({
              text: sub.text,
              isFinal: true,
              isUnstable: false,
              startMs: sub.startMs,
              endMs: sub.endMs,
              speakerId: sub.speakerId,
              confidence: sub.confidence ?? alt.confidence,
              words: sub.words
            });
          }
        } else {
          // Non-diarized final result (e.g. mic when SHARED_MIC_MODE=false)
          const startMs = Math.round((data.start ?? 0) * 1000);
          const durationMs = Math.round((data.duration ?? 0) * 1000);
          this.onResultCallback?.({
            text: transcript,
            isFinal: true,
            isUnstable: false,
            startMs,
            endMs: startMs + durationMs,
            confidence: alt.confidence
          });
        }
      }
    } catch {
      // Ignore keepalive or non-JSON payloads
    }
  }

  private startKeepAlive(): void {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
      }
    }, 8000);
  }

  private stopKeepAlive(): void {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.onErrorCallback?.(
        new Error(`Deepgram WebSocket reconnect failed after ${this.maxReconnectAttempts} attempts.`)
      );
      return;
    }

    this.reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 8000);

    setTimeout(() => {
      if (!this.isClosed) {
        this.connect();
      }
    }, delay);
  }

  private handleSocketError(err: Error): void {
    this.onErrorCallback?.(err);
  }

  sendAudio(pcm: Buffer): void {
    if (this.isClosed) return;

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(pcm);
    } else if (this.audioQueue.length < 50) {
      this.audioQueue.push(pcm);
    }
  }

  onResult(cb: (r: SttResult) => void): void {
    this.onResultCallback = cb;
  }

  onError(cb: (err: Error) => void): void {
    this.onErrorCallback = cb;
  }

  async close(): Promise<void> {
    this.isClosed = true;
    this.stopKeepAlive();

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'CloseStream' }));
        this.ws.close(1000, 'Session closed');
      } catch {
        // Ignore close race
      }
    }
    this.ws = null;
    this.audioQueue = [];
  }
}

export class DeepgramSttProvider implements SttProvider {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  createSession(opts: SttSessionOptions): SttSession {
    if (!this.apiKey) {
      throw new Error('DEEPGRAM_API_KEY is not configured in environment.');
    }
    return new DeepgramSttSession(this.apiKey, opts);
  }
}
