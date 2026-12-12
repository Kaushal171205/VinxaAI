import { AudioChannel } from '@wrapup/shared';

export interface SttWord {
  word: string;
  punctuated_word?: string;
  startMs: number;
  endMs: number;
  speaker?: number;
  confidence?: number;
}

export interface SttResult {
  text: string;
  isFinal: boolean;
  startMs: number;
  endMs: number;
  speakerId?: number;
  confidence?: number;
  isUnstable?: boolean;
  words?: SttWord[];
  /** Stable id so growing interims replace in place instead of stacking lines. */
  utteranceId?: string;
  /** Deepgram speech_final / utterance end — commit the buffered utterance. */
  speechFinal?: boolean;
}

export interface SttSession {
  sendAudio(pcm: Buffer): void;
  onResult(cb: (r: SttResult) => void): void;
  onError?(cb: (err: Error) => void): void;
  close(): Promise<void>;
}

export interface SttSessionOptions {
  channel: AudioChannel;
  language?: string;
  diarize: boolean;
  sampleRate?: number; // default 16000
}

export interface SttProvider {
  createSession(opts: SttSessionOptions): SttSession;
}
