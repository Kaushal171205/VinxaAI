import crypto from 'node:crypto';
import { SttResult } from './SttAdapter.js';

/**
 * Stitch consecutive Deepgram `is_final` chunks into one utterance.
 * Handles both non-overlapping concatenation and overlapping revisions.
 * Docs: https://developers.deepgram.com/docs/understand-endpointing-interim-results
 */
export function stitchTranscript(prev: string, next: string): string {
  const p = prev.trim();
  const n = next.trim();
  if (!p) return n;
  if (!n) return p;

  const pLower = p.toLowerCase();
  const nLower = n.toLowerCase();
  if (nLower.startsWith(pLower)) return n;
  if (pLower.startsWith(nLower)) return p;
  if (pLower.includes(nLower) && n.length < p.length * 0.9) return p;

  const aTok = p.split(/\s+/);
  const bTok = n.split(/\s+/);
  const max = Math.min(aTok.length, bTok.length);
  for (let k = max; k > 0; k--) {
    if (aTok.slice(-k).join(' ').toLowerCase() === bTok.slice(0, k).join(' ').toLowerCase()) {
      return [...aTok, ...bTok.slice(k)].join(' ');
    }
  }
  return `${p} ${n}`;
}

interface OpenUtterance {
  id: string;
  parts: SttResult[];
}

/**
 * Buffers Deepgram streaming results until speech_final (or a flush).
 * `is_final` without `speech_final` is a partial chunk of the same utterance,
 * not a new transcript line.
 */
export class ChannelUtteranceMux {
  private open = new Map<number, OpenUtterance>();
  private channelInterimId = `utt-interim-${crypto.randomUUID()}`;

  ingest(params: {
    results: SttResult[];
    isFinal: boolean;
    speechFinal: boolean;
  }): SttResult[] {
    const { results, isFinal, speechFinal } = params;
    if (results.length === 0) return [];

    if (!isFinal) {
      const r = results[0];
      return [
        {
          ...r,
          isFinal: false,
          isUnstable: true,
          speechFinal: false,
          utteranceId: this.channelInterimId
        }
      ];
    }

    const emitted: SttResult[] = [];
    for (const part of results) {
      const key = part.speakerId ?? 0;
      // Flush any other speaker's open utterance immediately on speaker switch
      // so diarized transitions appear in <1.5s without waiting for silence.
      for (const [openKey, openUtt] of this.open.entries()) {
        if (openKey !== key && openUtt.parts.length > 0) {
          emitted.push(this.snapshot(openUtt, true));
          this.open.delete(openKey);
        }
      }
      let open = this.open.get(key);
      if (!open) {
        open = { id: `utt-${crypto.randomUUID()}`, parts: [] };
        this.open.set(key, open);
      }
      open.parts.push(part);
      if (!speechFinal) {
        emitted.push(this.snapshot(open, false));
      }
    }

    if (speechFinal) {
      const committed = emitted.filter((e) => e.isFinal);
      emitted.length = 0;
      emitted.push(...committed, ...this.flushAll());
    }

    return emitted;
  }

  flushAll(): SttResult[] {
    const out: SttResult[] = [];
    for (const open of this.open.values()) {
      if (open.parts.length > 0) out.push(this.snapshot(open, true));
    }
    this.open.clear();
    this.channelInterimId = `utt-interim-${crypto.randomUUID()}`;
    return out;
  }

  private snapshot(open: OpenUtterance, commit: boolean): SttResult {
    const first = open.parts[0];
    const last = open.parts[open.parts.length - 1];
    let text = '';
    for (const part of open.parts) {
      text = stitchTranscript(text, part.text);
    }
    const words = open.parts.flatMap((p) => p.words ?? []);
    const confs = open.parts
      .map((p) => p.confidence)
      .filter((c): c is number => typeof c === 'number');
    return {
      text,
      isFinal: commit,
      isUnstable: !commit,
      speechFinal: commit,
      utteranceId: open.id,
      startMs: first.startMs,
      endMs: last.endMs,
      speakerId: first.speakerId,
      confidence: confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : undefined,
      words: words.length > 0 ? words : undefined
    };
  }
}
