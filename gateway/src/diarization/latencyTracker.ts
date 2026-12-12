export interface SpeakerLatencyTrace {
  speakerKey: string;
  firstWordAudioMs: number;
  firstInterimAtMs: number | null;
  firstFinalAtMs: number | null;
  speakerHintEmittedAtMs: number | null;
  speakerNewEmittedAtMs: number | null;
  uiRenderedAtMs: number | null;
}

export interface HopPercentile {
  hop: string;
  count: number;
  p50Ms: number;
  p95Ms: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

/**
 * Instruments per-speaker-event timing hops from first STT word.start audio time
 * through interim, final, speaker_hint / speaker_new emission, and UI render.
 */
export class SpeakerLatencyTracker {
  private readonly traces = new Map<string, SpeakerLatencyTrace>();
  private streamStartWallMs = Date.now();

  resetStart(wallMs = Date.now()): void {
    this.streamStartWallMs = wallMs;
  }

  private nowOffsetMs(): number {
    return Math.max(0, Date.now() - this.streamStartWallMs);
  }

  private getOrCreate(speakerKey: string, firstWordAudioMs: number): SpeakerLatencyTrace {
    let trace = this.traces.get(speakerKey);
    if (!trace) {
      trace = {
        speakerKey,
        firstWordAudioMs: Math.max(0, Math.round(firstWordAudioMs)),
        firstInterimAtMs: null,
        firstFinalAtMs: null,
        speakerHintEmittedAtMs: null,
        speakerNewEmittedAtMs: null,
        uiRenderedAtMs: null
      };
      this.traces.set(speakerKey, trace);
    } else if (firstWordAudioMs >= 0 && firstWordAudioMs < trace.firstWordAudioMs) {
      trace.firstWordAudioMs = Math.round(firstWordAudioMs);
    }
    return trace;
  }

  recordInterim(speakerKey: string, wordStartMs: number): SpeakerLatencyTrace {
    const trace = this.getOrCreate(speakerKey, wordStartMs);
    if (trace.firstInterimAtMs === null) {
      trace.firstInterimAtMs = this.nowOffsetMs();
    }
    return trace;
  }

  recordFinal(speakerKey: string, wordStartMs: number): SpeakerLatencyTrace {
    const trace = this.getOrCreate(speakerKey, wordStartMs);
    if (trace.firstFinalAtMs === null) {
      trace.firstFinalAtMs = this.nowOffsetMs();
    }
    return trace;
  }

  recordSpeakerHint(speakerKey: string): SpeakerLatencyTrace | null {
    const trace = this.traces.get(speakerKey);
    if (!trace) return null;
    if (trace.speakerHintEmittedAtMs === null) {
      trace.speakerHintEmittedAtMs = this.nowOffsetMs();
    }
    return trace;
  }

  recordSpeakerNew(speakerKey: string): SpeakerLatencyTrace | null {
    const trace = this.traces.get(speakerKey);
    if (!trace) return null;
    if (trace.speakerNewEmittedAtMs === null) {
      trace.speakerNewEmittedAtMs = this.nowOffsetMs();
    }
    return trace;
  }

  recordUiRendered(speakerKey: string, uiRenderedAtMs: number): void {
    const trace = this.traces.get(speakerKey);
    if (trace && trace.uiRenderedAtMs === null) {
      trace.uiRenderedAtMs = Math.round(uiRenderedAtMs);
    }
  }

  getTraces(): SpeakerLatencyTrace[] {
    return Array.from(this.traces.values());
  }

  getHopPercentiles(): { hops: HopPercentile[]; biggestContributor: string } {
    const audioToInterim: number[] = [];
    const interimToFinal: number[] = [];
    const finalToSpeakerNew: number[] = [];
    const audioToSpeakerHint: number[] = [];
    const audioToSpeakerNew: number[] = [];

    for (const t of this.traces.values()) {
      if (t.firstInterimAtMs !== null) {
        audioToInterim.push(Math.max(0, t.firstInterimAtMs - t.firstWordAudioMs));
      }
      if (t.firstInterimAtMs !== null && t.firstFinalAtMs !== null) {
        interimToFinal.push(Math.max(0, t.firstFinalAtMs - t.firstInterimAtMs));
      }
      if (t.firstFinalAtMs !== null && t.speakerNewEmittedAtMs !== null) {
        finalToSpeakerNew.push(Math.max(0, t.speakerNewEmittedAtMs - t.firstFinalAtMs));
      }
      if (t.speakerHintEmittedAtMs !== null) {
        audioToSpeakerHint.push(Math.max(0, t.speakerHintEmittedAtMs - t.firstWordAudioMs));
      }
      if (t.speakerNewEmittedAtMs !== null) {
        audioToSpeakerNew.push(Math.max(0, t.speakerNewEmittedAtMs - t.firstWordAudioMs));
      }
    }

    const hops: HopPercentile[] = [
      {
        hop: 'audio -> firstInterim',
        count: audioToInterim.length,
        p50Ms: percentile([...audioToInterim].sort((a, b) => a - b), 50),
        p95Ms: percentile([...audioToInterim].sort((a, b) => a - b), 95)
      },
      {
        hop: 'firstInterim -> firstFinal',
        count: interimToFinal.length,
        p50Ms: percentile([...interimToFinal].sort((a, b) => a - b), 50),
        p95Ms: percentile([...interimToFinal].sort((a, b) => a - b), 95)
      },
      {
        hop: 'firstFinal -> speaker_new',
        count: finalToSpeakerNew.length,
        p50Ms: percentile([...finalToSpeakerNew].sort((a, b) => a - b), 50),
        p95Ms: percentile([...finalToSpeakerNew].sort((a, b) => a - b), 95)
      },
      {
        hop: 'audio -> speaker_hint (tentative)',
        count: audioToSpeakerHint.length,
        p50Ms: percentile([...audioToSpeakerHint].sort((a, b) => a - b), 50),
        p95Ms: percentile([...audioToSpeakerHint].sort((a, b) => a - b), 95)
      },
      {
        hop: 'audio -> speaker_new (total)',
        count: audioToSpeakerNew.length,
        p50Ms: percentile([...audioToSpeakerNew].sort((a, b) => a - b), 50),
        p95Ms: percentile([...audioToSpeakerNew].sort((a, b) => a - b), 95)
      }
    ];

    const subHops = hops.slice(0, 3).filter((h) => h.count > 0);
    subHops.sort((a, b) => b.p50Ms - a.p50Ms);
    const biggestContributor = subHops[0]?.hop ?? 'none';

    return { hops, biggestContributor };
  }
}
