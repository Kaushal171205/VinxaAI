import { AudioChannel } from '@wrapup/shared';

export interface SttResult {
  text: string;
  isFinal: boolean;
  startMs: number;
  endMs: number;
  speakerId?: number;
  confidence?: number;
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
