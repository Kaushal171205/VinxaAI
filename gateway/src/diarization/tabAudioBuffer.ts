import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export function buildWavHeader(pcmByteLength: number, sampleRate = 16000): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmByteLength, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // Linear PCM
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  header.writeUInt16LE(2, 32); // Block align
  header.writeUInt16LE(16, 34); // Bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcmByteLength, 40);
  return header;
}

export function getTabWavPath(meetingId: string): string {
  const safeId = meetingId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(config.REDIARIZE_DIR, `${safeId}.wav`);
}

export function cleanupExpiredTabAudio(
  dir = config.REDIARIZE_DIR,
  ttlHours = config.REDIARIZE_TTL_HOURS
): void {
  try {
    if (!fs.existsSync(dir)) return;
    const cutoff = Date.now() - ttlHours * 3600 * 1000;
    for (const file of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, file);
      const stat = fs.statSync(fullPath);
      if (stat.mtimeMs < cutoff) {
        fs.unlinkSync(fullPath);
      }
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Buffers raw 16kHz PCM16 TAB audio chunks to disk during a meeting,
 * capped by REDIARIZE_MAX_BYTES. Never exposed via any public endpoint.
 */
export class TabAudioBuffer {
  private readonly meetingId: string;
  private readonly pcmPath: string;
  private readonly wavPath: string;
  private readonly maxBytes: number;
  private bytesWritten = 0;
  private capExceeded = false;
  private stream: fs.WriteStream | null = null;

  constructor(meetingId: string, maxBytes = config.REDIARIZE_MAX_BYTES) {
    this.meetingId = meetingId;
    this.maxBytes = maxBytes;
    const safeId = meetingId.replace(/[^a-zA-Z0-9_-]/g, '');
    fs.mkdirSync(config.REDIARIZE_DIR, { recursive: true });
    this.pcmPath = path.join(config.REDIARIZE_DIR, `${safeId}.pcm`);
    this.wavPath = path.join(config.REDIARIZE_DIR, `${safeId}.wav`);
    this.stream = fs.createWriteStream(this.pcmPath);
    cleanupExpiredTabAudio();
  }

  append(pcm: Buffer): void {
    if (this.capExceeded || !this.stream) return;
    if (this.bytesWritten + pcm.byteLength > this.maxBytes) {
      this.capExceeded = true;
      console.warn(
        `[TabAudioBuffer] Cap (${this.maxBytes} bytes) exceeded for meeting ${this.meetingId}; skipping post-call re-diarization.`
      );
      this.discard();
      return;
    }
    this.bytesWritten += pcm.byteLength;
    this.stream.write(pcm);
  }

  async finalizeToWav(): Promise<string | null> {
    if (!this.stream || this.capExceeded || this.bytesWritten === 0) {
      this.discard();
      return null;
    }

    await new Promise<void>((resolve) => {
      this.stream!.end(() => resolve());
    });
    this.stream = null;

    const pcmData = fs.readFileSync(this.pcmPath);
    const header = buildWavHeader(pcmData.byteLength, 16000);
    fs.writeFileSync(this.wavPath, Buffer.concat([header, pcmData]));
    try {
      fs.unlinkSync(this.pcmPath);
    } catch {
      // Ignore
    }
    return this.wavPath;
  }

  discard(): void {
    if (this.stream) {
      this.stream.destroy();
      this.stream = null;
    }
    for (const p of [this.pcmPath, this.wavPath]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore
      }
    }
  }
}
