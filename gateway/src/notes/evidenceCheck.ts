import { ActionItem, Decision, Notes } from '@wrapup/shared';

export interface EvidenceSegment {
  startMs: number;
  endMs?: number;
  text: string;
}

export interface EvidenceCheckResult {
  notes: Notes;
  verifiedCount: number;
  totalCount: number;
  droppedCount: number;
}

const WINDOW_MS = 30_000;
const MIN_OVERLAP_RATIO = 0.8;

/**
 * Normalizes text into lowercase alphanumeric tokens for fuzzy quote matching.
 */
export function tokenizeForEvidence(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/**
 * Computes fraction of quote tokens present in the candidate segment text.
 */
export function computeTokenOverlap(quoteTokens: string[], segmentTokens: string[]): number {
  if (quoteTokens.length === 0) return 0;
  const segSet = new Set(segmentTokens);
  let matched = 0;
  for (const qt of quoteTokens) {
    if (segSet.has(qt)) matched++;
  }
  return matched / quoteTokens.length;
}

function findBestMatchInWindow(
  quote: string,
  atMs: number,
  segments: EvidenceSegment[]
): { startMs: number; overlap: number } | null {
  const quoteTokens = tokenizeForEvidence(quote);
  if (quoteTokens.length === 0) return null;

  const minMs = Math.max(0, atMs - WINDOW_MS);
  const maxMs = atMs + WINDOW_MS;
  const inWindow = segments.filter((s) => s.startMs >= minMs && s.startMs <= maxMs);

  let best: { startMs: number; overlap: number } | null = null;

  for (let i = 0; i < inWindow.length; i++) {
    const seg = inWindow[i];
    const singleOverlap = computeTokenOverlap(quoteTokens, tokenizeForEvidence(seg.text));
    if (!best || singleOverlap > best.overlap) {
      best = { startMs: seg.startMs, overlap: singleOverlap };
    }

    // Also check adjacent 2-segment concatenation in case a quote spans a pause boundary
    if (i + 1 < inWindow.length) {
      const combinedTokens = tokenizeForEvidence(`${seg.text} ${inWindow[i + 1].text}`);
      const pairOverlap = computeTokenOverlap(quoteTokens, combinedTokens);
      if (pairOverlap > best.overlap) {
        best = { startMs: seg.startMs, overlap: pairOverlap };
      }
    }
  }

  return best;
}

/**
 * Verifies every decision and action item's quote against segments within +-30s of atMs.
 * - >= 80% token overlap: keeps item and snaps atMs to matched segment startMs.
 * - < 80% or missing quote: drops item and logs `evidence_failed`.
 */
export function verifyEvidence(
  notes: Notes,
  segments: EvidenceSegment[],
  logger: (event: string, payload: Record<string, unknown>) => void = (event, payload) => {
    console.warn(`[EvidenceCheck] ${event}`, JSON.stringify(payload));
  }
): EvidenceCheckResult {
  const verifiedDecisions: Decision[] = [];
  const verifiedActionItems: ActionItem[] = [];

  for (const dec of notes.decisions) {
    const match = findBestMatchInWindow(dec.quote, dec.atMs, segments);
    if (match && match.overlap >= MIN_OVERLAP_RATIO) {
      verifiedDecisions.push({ ...dec, atMs: match.startMs });
    } else {
      logger('evidence_failed', {
        kind: 'decision',
        text: dec.text,
        quote: dec.quote,
        atMs: dec.atMs,
        bestOverlap: match?.overlap ?? 0
      });
    }
  }

  for (const item of notes.actionItems) {
    const match = findBestMatchInWindow(item.quote, item.atMs, segments);
    if (match && match.overlap >= MIN_OVERLAP_RATIO) {
      verifiedActionItems.push({ ...item, atMs: match.startMs });
    } else {
      logger('evidence_failed', {
        kind: 'action_item',
        text: item.task,
        quote: item.quote,
        atMs: item.atMs,
        bestOverlap: match?.overlap ?? 0
      });
    }
  }

  const totalCount = notes.decisions.length + notes.actionItems.length;
  const verifiedCount = verifiedDecisions.length + verifiedActionItems.length;
  const droppedCount = totalCount - verifiedCount;

  return {
    notes: {
      ...notes,
      decisions: verifiedDecisions,
      actionItems: verifiedActionItems,
      verifiedCount,
      totalCount
    },
    verifiedCount,
    totalCount,
    droppedCount
  };
}
