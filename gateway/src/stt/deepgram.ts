import { WebSocket } from 'ws';
import { config } from '../config.js';
import { SttProvider, SttSession, SttSessionOptions, SttResult, SttWord } from './SttAdapter.js';
import { ChannelUtteranceMux } from './utterance.js';
import { normalizeHinglishTranscript } from './hinglishNormalizer.js';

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

/**
 * Builds the Deepgram Live Streaming WebSocket URL.
 * Configured for Nova-3 Multilingual code-switching (English + Hindi / Hinglish) by default:
 * - https://developers.deepgram.com/docs/multilingual-code-switching (model=nova-3, language=multi)
 * - https://developers.deepgram.com/docs/language-hint (repeatable language_hint=en&language_hint=hi)
 */
export function buildDeepgramStreamUrl(opts: SttSessionOptions): string {
  const sampleRate = opts.sampleRate || 16000;
  // Deepgram Live Streaming API parameters verified against official docs:
  // - https://developers.deepgram.com/docs/live-streaming-audio (encoding, sample_rate, channels, model=nova-3)
  // - https://developers.deepgram.com/docs/diarization (diarize=true returns word-level speaker integers on streaming)
  // - https://developers.deepgram.com/docs/interim-results (interim_results=true)
  // - https://developers.deepgram.com/docs/smart-format (smart_format=true, punctuate=true)
  // - https://developers.deepgram.com/docs/endpointing (endpointing=300, utterance_end_ms=1000)
  const params = new URLSearchParams({
    model: 'nova-3',
    encoding: 'linear16',
    sample_rate: sampleRate.toString(),
    channels: '1',
    interim_results: 'true',
    smart_format: 'true',
    punctuate: 'true',
    diarize: opts.diarize ? 'true' : 'false',
    endpointing: '300',
    utterance_end_ms: '1000'
  });

  if (opts.diarize) {
    params.set('words', 'true');
  }

  const lang = opts.language?.trim().toLowerCase();
  if (!lang || lang === 'en' || lang === 'multi' || lang === 'hinglish') {
    params.set('language', 'multi');
    params.append('language_hint', 'en');
    params.append('language_hint', 'hi');
  } else {
    params.set('language', lang);
  }

  return `wss://api.deepgram.com/v1/listen?${params.toString()}`;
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
  private utteranceMux = new ChannelUtteranceMux();
  private utteranceFlushTimer: NodeJS.Timeout | null = null;

  constructor(apiKey: string, opts: SttSessionOptions) {
    this.apiKey = apiKey;
    this.opts = opts;
    this.connect();
  }

  private connect(): void {
    if (this.isClosed) return;

    const url = buildDeepgramStreamUrl(this.opts);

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
      // Disable Nagle's algorithm on Deepgram WebSocket TCP socket for low-latency audio/result frames
      const rawSock = (this.ws as unknown as { _socket?: { setNoDelay?: (noDelay: boolean) => void } })._socket;
      rawSock?.setNoDelay?.(true);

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

  private emitAssembled(results: SttResult[]): void {
    for (const r of results) {
      this.onResultCallback?.(r);
    }
  }

  private scheduleUtteranceFlush(): void {
    if (this.utteranceFlushTimer) clearTimeout(this.utteranceFlushTimer);
    this.utteranceFlushTimer = setTimeout(() => {
      this.emitAssembled(this.utteranceMux.flushAll());
    }, 900);
  }

  private handleMessage(raw: Buffer): void {
    try {
      const data = JSON.parse(raw.toString('utf-8'));

      // UtteranceEnd is independent of speech_final; ignore last_word_end=-1 (already finalized).
      // https://developers.deepgram.com/docs/utterance-end
      if (data.type === 'UtteranceEnd') {
        if (data.last_word_end === -1) return;
        if (this.utteranceFlushTimer) clearTimeout(this.utteranceFlushTimer);
        this.emitAssembled(this.utteranceMux.flushAll());
        return;
      }

      if (data.type === 'Results' && data.channel?.alternatives?.[0]) {
        const alt = data.channel.alternatives[0];
        const isFinal = Boolean(data.is_final);
        // speech_final means endpointing detected a pause — commit the utterance then.
        // https://developers.deepgram.com/docs/understand-endpointing-interim-results
        const speechFinal = Boolean(data.speech_final);
        const rawTranscript = alt.transcript?.trim();

        if (!rawTranscript) return;

        const transcript = normalizeHinglishTranscript(rawTranscript, {
          enabled: config.HINGLISH_ROMANIZE
        });
        if (!transcript) return;

        const words: DeepgramWord[] = alt.words || [];
        const startMs = Math.round((data.start ?? 0) * 1000);
        const durationMs = Math.round((data.duration ?? 0) * 1000);

        let chunks: SttResult[];
        if (!isFinal) {
          chunks = [
            {
              text: transcript,
              isFinal: false,
              isUnstable: true,
              startMs,
              endMs: startMs + durationMs,
              speakerId: this.opts.diarize ? dominantSpeaker(words) : undefined,
              confidence: alt.confidence
            }
          ];
        } else if (this.opts.diarize && words.length > 0) {
          chunks = splitBySpeaker(words)
            .map((sub) => ({
              text: normalizeHinglishTranscript(sub.text, { enabled: config.HINGLISH_ROMANIZE }),
              isFinal: true,
              isUnstable: false,
              startMs: sub.startMs,
              endMs: sub.endMs,
              speakerId: sub.speakerId,
              confidence: sub.confidence ?? alt.confidence,
              words: sub.words
            }))
            .filter((c) => c.text.length > 0);
          if (chunks.length === 0) return;
        } else {
          chunks = [
            {
              text: transcript,
              isFinal: true,
              isUnstable: false,
              startMs,
              endMs: startMs + durationMs,
              confidence: alt.confidence
            }
          ];
        }

        const assembled = this.utteranceMux.ingest({ results: chunks, isFinal, speechFinal });
        this.emitAssembled(assembled);
        if (isFinal && !speechFinal) this.scheduleUtteranceFlush();
        if (speechFinal && this.utteranceFlushTimer) {
          clearTimeout(this.utteranceFlushTimer);
          this.utteranceFlushTimer = null;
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
    if (this.utteranceFlushTimer) {
      clearTimeout(this.utteranceFlushTimer);
      this.utteranceFlushTimer = null;
    }
    this.emitAssembled(this.utteranceMux.flushAll());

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
