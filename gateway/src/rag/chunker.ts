export interface ChunkableSegment {
  startMs: number;
  endMs?: number | null;
  speaker: string;
  text: string;
}

export interface TranscriptChunk {
  startMs: number;
  endMs: number;
  text: string;
  speakers: string[];
  tokenEstimate: number;
}

export interface ChunkOptions {
  targetTokens?: number;
  maxTokens?: number;
  overlapRatio?: number;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/).length;
  return Math.max(words, Math.ceil(trimmed.length / 4));
}

function formatClock(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Chunks resolved transcript segments into ~250-350 token windows with ~15% overlap,
 * preserving startMs/endMs and unique speakers inside each chunk.
 */
export function chunkTranscriptSegments(
  segments: readonly ChunkableSegment[],
  options: ChunkOptions = {}
): TranscriptChunk[] {
  const targetTokens = options.targetTokens ?? 280;
  const maxTokens = options.maxTokens ?? 350;
  const overlapRatio = options.overlapRatio ?? 0.15;
  const overlapTokensTarget = Math.max(15, Math.round(targetTokens * overlapRatio));

  const lines = segments
    .filter((s) => s.text.trim().length > 0)
    .map((s) => {
      const formatted = `[${formatClock(s.startMs)} | ${s.startMs}ms] ${s.speaker}: ${s.text.trim()}`;
      return {
        startMs: s.startMs,
        endMs: s.endMs ?? s.startMs,
        speaker: s.speaker,
        formatted,
        tokens: estimateTokens(formatted)
      };
    });

  if (lines.length === 0) return [];

  const chunks: TranscriptChunk[] = [];
  let idx = 0;

  while (idx < lines.length) {
    let windowTokens = 0;
    const windowLines: typeof lines = [];
    let j = idx;

    while (j < lines.length) {
      const next = lines[j];
      if (windowLines.length > 0 && windowTokens + next.tokens > maxTokens) {
        break;
      }
      windowLines.push(next);
      windowTokens += next.tokens;
      j++;
      if (windowTokens >= targetTokens) {
        break;
      }
    }

    const speakers = Array.from(new Set(windowLines.map((l) => l.speaker)));
    chunks.push({
      startMs: windowLines[0].startMs,
      endMs: windowLines[windowLines.length - 1].endMs,
      text: windowLines.map((l) => l.formatted).join('\n'),
      speakers,
      tokenEstimate: windowTokens
    });

    if (j >= lines.length) break;

    // Step back from j to preserve ~15% overlap without getting stuck
    let overlapTokens = 0;
    let nextIdx = j;
    while (nextIdx > idx + 1 && overlapTokens < overlapTokensTarget) {
      nextIdx--;
      overlapTokens += lines[nextIdx].tokens;
    }
    idx = nextIdx > idx ? nextIdx : j;
  }

  return chunks;
}
