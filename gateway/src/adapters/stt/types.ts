export interface STTOptions {
  sampleRate: number;
  channels: number;
  diarize?: boolean;
  interimResults?: boolean;
  language?: string;
}

export interface STTTranscriptEvent {
  text: string;
  isFinal: boolean;
  speaker?: string;
  startTime: number;
  endTime: number;
  latencyMs?: number;
  confidence?: number;
}

export interface STTAdapter {
  connect(
    options: STTOptions,
    onTranscript: (event: STTTranscriptEvent) => void,
    onError: (err: Error) => void
  ): Promise<void>;

  sendChunk(chunk: Buffer, sendTimestampMs?: number): void;

  close(): Promise<void>;
}
