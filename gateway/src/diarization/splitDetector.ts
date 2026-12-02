import { z } from 'zod';
import { SpeakerId } from '@wrapup/shared';
import { config } from '../config.js';

export interface SplitWeights {
  gap: number;
  continuation: number;
  quality: number;
  roster: number;
  recency: number;
  afterGap: number;
}

export interface SplitScoreInput {
  candidateId: SpeakerId;
  candidateDisplayName?: string | null;
  candidateLastEndMs: number;
  candidateLastText: string;
  newSpeakerId: SpeakerId;
  newSpeakerFirstMs: number;
  newSpeakerFirstText: string;
  lastActiveTabSpeakerId: SpeakerId | null;
  recentAvgConfidence?: number;
  hadRecentSilence?: boolean;
  canonicalTabCount: number;
  rosterSize: number;
  afterGap?: boolean;
  threshold?: number;
}

export interface SplitSignals {
  gap: number;
  continuation: number;
  quality: number;
  roster: number;
  recency: number;
  afterGap: number;
}

export interface SplitScoreResult {
  score: number;
  signals: SplitSignals;
  firedSignals: string[];
  shouldSuggest: boolean;
  borderline: boolean;
  reason: string;
}

export const LlmSplitDecisionSchema = z.object({
  sameSpeaker: z.boolean(),
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1)
});
export type LlmSplitDecision = z.infer<typeof LlmSplitDecisionSchema>;

const CONTINUATION_STARTERS = /^(and|but|so|or|because|then|which|that|actually|also|plus)\b/i;

export function getDefaultSplitWeights(): SplitWeights {
  return {
    gap: config.SPLIT_WEIGHT_GAP,
    continuation: config.SPLIT_WEIGHT_CONTINUATION,
    quality: config.SPLIT_WEIGHT_QUALITY,
    roster: config.SPLIT_WEIGHT_ROSTER,
    recency: config.SPLIT_WEIGHT_RECENCY,
    afterGap: config.SPLIT_WEIGHT_AFTER_GAP
  };
}

/**
 * Pure heuristic scorer deciding whether new speaker B is probably earlier speaker A.
 * Never suggests merging a mic speaker with a tab speaker.
 */
export function scoreSplitCandidate(
  input: SplitScoreInput,
  weights: SplitWeights = getDefaultSplitWeights()
): SplitScoreResult {
  // Hard guard: never suggest merging mic and tab speakers
  if (
    input.candidateId.startsWith('mic:') ||
    input.newSpeakerId.startsWith('mic:') ||
    input.candidateId === input.newSpeakerId
  ) {
    return {
      score: 0,
      signals: { gap: 0, continuation: 0, quality: 0, roster: 0, recency: 0, afterGap: 0 },
      firedSignals: [],
      shouldSuggest: false,
      borderline: false,
      reason: ''
    };
  }

  const gapMs = input.newSpeakerFirstMs - input.candidateLastEndMs;
  const gap = gapMs >= 0 && gapMs <= 3000 ? 1 - gapMs / 3000 : 0;

  const prevTrimmed = input.candidateLastText.trim();
  const nextTrimmed = input.newSpeakerFirstText.trim();
  const lacksTerminalPunct = prevTrimmed.length > 0 && !/[.!?]$/.test(prevTrimmed);
  const startsMidSentence = /^[a-z]/.test(nextTrimmed) || CONTINUATION_STARTERS.test(nextTrimmed);
  const continuation = lacksTerminalPunct && startsMidSentence ? 1 : lacksTerminalPunct || startsMidSentence ? 0.6 : 0;

  const lowConfidence =
    typeof input.recentAvgConfidence === 'number' &&
    input.recentAvgConfidence < config.SPLIT_CONFIDENCE_THRESHOLD;
  const quality = input.hadRecentSilence || lowConfidence ? 1 : 0;

  const roster = input.rosterSize > 0 && input.canonicalTabCount > input.rosterSize ? 1 : 0;
  const recency = input.lastActiveTabSpeakerId === input.candidateId ? 1 : 0;
  const afterGap = input.afterGap ? 1 : 0;

  const signals: SplitSignals = { gap, continuation, quality, roster, recency, afterGap };

  const totalWeight =
    weights.gap +
    weights.continuation +
    weights.quality +
    weights.roster +
    weights.recency +
    weights.afterGap;

  const weightedSum =
    signals.gap * weights.gap +
    signals.continuation * weights.continuation +
    signals.quality * weights.quality +
    signals.roster * weights.roster +
    signals.recency * weights.recency +
    signals.afterGap * weights.afterGap;

  const score = totalWeight > 0 ? Math.min(1, weightedSum / totalWeight) : 0;

  const firedSignals: string[] = [];
  if (gap > 0) firedSignals.push(`short gap (${(gapMs / 1000).toFixed(1)}s)`);
  if (continuation > 0) firedSignals.push('continuing sentence');
  if (quality > 0) firedSignals.push('audio quality drop');
  if (roster > 0) firedSignals.push('roster limit exceeded');
  if (recency > 0) firedSignals.push('last active speaker');
  if (afterGap > 0) firedSignals.push('after audio dropout');

  const threshold = input.threshold ?? config.SPLIT_SCORE_THRESHOLD;
  const shouldSuggest = score >= threshold;
  const borderline =
    score >= config.SPLIT_BORDERLINE_MIN && score <= config.SPLIT_BORDERLINE_MAX;

  const candidateLabel = input.candidateDisplayName || input.candidateId;
  const reason =
    firedSignals.length > 0
      ? `May be ${candidateLabel} (${firedSignals.join(', ')})`
      : 'No strong split signals';

  return {
    score,
    signals,
    firedSignals,
    shouldSuggest,
    borderline,
    reason
  };
}

/**
 * Optional borderline LLM tie-breaker. Timeout-bounded and fails silently to null
 * so callers always fall back to heuristics.
 */
export async function checkSplitWithLlm(params: {
  contextBeforeSilence: Array<{ speaker: string; text: string }>;
  newSpeakerLines: Array<{ speaker: string; text: string }>;
  apiKey?: string;
}): Promise<LlmSplitDecision | null> {
  const apiKey = params.apiKey ?? config.LLM_API_KEY;
  if (config.LLM_PROVIDER !== 'openai' || !apiKey) {
    return null;
  }

  try {
    const beforeTxt = params.contextBeforeSilence
      .slice(-6)
      .map((l) => `${l.speaker}: ${l.text}`)
      .join('\n');
    const afterTxt = params.newSpeakerLines
      .slice(0, 3)
      .map((l) => `${l.speaker}: ${l.text}`)
      .join('\n');

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Decide if speaker B is the same person as speaker A after a brief pause/dropout. Return strict JSON: {"sameSpeaker": boolean, "confidence": 0..1, "reason": string}.'
          },
          {
            role: 'user',
            content: `Lines before pause:\n${beforeTxt}\n\nNew speaker lines:\n${afterTxt}`
          }
        ]
      })
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = LlmSplitDecisionSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
