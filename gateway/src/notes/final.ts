import {
  Notes,
  NotesSchema,
  RunningState,
  RunningStateSchema,
  SpeakerId,
  SpeakerRecord,
  resolveSpeaker
} from '@wrapup/shared';
import { LlmAdapter, createLlmAdapter } from '../llm/LlmAdapter.js';
import { attachSpeakerIdsToNotes, buildNotesSpeakerContext } from '../llm/NotesAdapter.js';
import { EvidenceCheckResult, verifyEvidence } from './evidenceCheck.js';

export interface FinalSegmentInput {
  speakerId: SpeakerId;
  segmentSpeakerOverride?: SpeakerId | null;
  startMs: number;
  endMs?: number;
  text: string;
}

export interface GenerateFinalNotesInput {
  title: string;
  segments: FinalSegmentInput[];
  speakers: SpeakerRecord[];
  runningSummary?: unknown;
  meetingDate?: Date | string | null;
  notesLanguage?: string | null;
  onStatus?: (message: string) => void;
  llm?: LlmAdapter;
}

export interface GenerateFinalNotesOutput extends EvidenceCheckResult {
  durationMs: number;
}

export const FINAL_NOTES_SYSTEM_PROMPT = `You are WrapUp, an executive meeting report generator. Use the actual transcript as the sole source of truth and follow EVERY rule strictly:
1. NEVER invent participants, owners, deadlines, decisions, or action items. Use null when owner or deadline is not stated.
2. "agenda": list the main topics planned or discussed (only from transcript; [] if none).
3. "minutesOfMeeting": list detailed MOM discussion points and important context from the transcript (concise factual bullets, <= 10 bullets).
4. "decisions" (Key Decisions & Results): requires explicit agreement, outcome, or sign-off, not just discussion.
5. "actionItems" (Action Points): requires a commitment ("I'll...", "can you...", or an assigned task).
6. EVERY decision and action item MUST include atMs (integer ms) and a verbatim quote of <= 25 words copied directly from the transcript.
7. "openQuestions" (Unresolved Issues): questions or topics requiring further discussion.
8. Write in the transcript's dominant language unless a different notesLanguage is explicitly requested.
9. Use the speaker names provided in the speaker map.
10. Keep summary to 3-5 sentences and keyPoints to <= 7 bullets.
11. If meetingDate (YYYY-MM-DD) is provided, normalize relative due dates (e.g. "by Friday", "tomorrow") to ISO YYYY-MM-DD; if meetingDate is null, keep the original phrase.

Return ONLY valid JSON matching:
{
  "title": "string",
  "summary": "3-5 sentence Meeting Summary",
  "agenda": ["Main topics planned or discussed"],
  "minutesOfMeeting": ["Detailed MOM discussion points"],
  "keyPoints": ["<= 7 concise bullets"],
  "decisions": [{ "text": "...", "atMs": 12000, "quote": "<= 25 word verbatim quote" }],
  "actionItems": [{ "task": "...", "owner": "Name or null", "due": "YYYY-MM-DD or phrase or null", "atMs": 15000, "quote": "<= 25 word verbatim quote" }],
  "openQuestions": ["Unresolved issues or open questions"]
}`;

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6
};

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Normalizes relative due dates ("today", "tomorrow", "by Friday", "next Monday")
 * to ISO YYYY-MM-DD ONLY when meetingDate is known. Otherwise returns the original phrase.
 */
export function normalizeRelativeDueDate(
  due: string | null | undefined,
  meetingDate?: Date | string | null
): string | null {
  if (!due || !due.trim()) return null;
  const trimmed = due.trim();
  if (!meetingDate) return trimmed;

  const base = meetingDate instanceof Date ? new Date(meetingDate.getTime()) : new Date(meetingDate);
  if (Number.isNaN(base.getTime())) return trimmed;

  // Already ISO YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  if (/\btoday\b|\beod\b|\bend of day\b/.test(lower)) {
    return toIsoDate(base);
  }
  if (/\btomorrow\b/.test(lower)) {
    const next = new Date(base);
    next.setUTCDate(next.getUTCDate() + 1);
    return toIsoDate(next);
  }

  const inDaysMatch = lower.match(/\bin\s+(\d+)\s+days?\b/);
  if (inDaysMatch) {
    const days = Number.parseInt(inDaysMatch[1], 10);
    if (Number.isFinite(days) && days >= 0 && days <= 365) {
      const next = new Date(base);
      next.setUTCDate(next.getUTCDate() + days);
      return toIsoDate(next);
    }
  }

  for (const [dayName, targetDow] of Object.entries(WEEKDAYS)) {
    const regex = new RegExp(`\\b(?:by|on|this|next)?\\s*${dayName}\\b`, 'i');
    if (regex.test(lower)) {
      const currentDow = base.getUTCDay();
      let delta = (targetDow - currentDow + 7) % 7;
      if (/\bnext\b/i.test(lower) && delta === 0) delta = 7;
      if (delta === 0 && !/\bthis\b/i.test(lower)) delta = 7;
      const target = new Date(base);
      target.setUTCDate(target.getUTCDate() + delta);
      return toIsoDate(target);
    }
  }

  return trimmed;
}

function buildDegradedNotes(
  title: string,
  runningState: RunningState | null,
  segments: FinalSegmentInput[],
  speakers: SpeakerRecord[],
  speakerMap: Record<string, string>
): Notes {
  if (runningState && runningState.summarySoFar.trim()) {
    return {
      title,
      summary: runningState.summarySoFar.trim(),
      agenda: runningState.topics.slice(0, 7),
      minutesOfMeeting: [],
      keyPoints: runningState.topics.slice(0, 7),
      decisions: runningState.candidateDecisions.map((d) => ({
        text: d.text,
        atMs: d.atMs,
        quote: d.quote
      })),
      actionItems: runningState.candidateActionItems.map((a) => ({
        task: a.task,
        owner: a.owner ?? null,
        due: a.due ?? null,
        atMs: a.atMs,
        quote: a.quote
      })),
      openQuestions: runningState.openQuestions,
      speakerMap,
      degraded: true
    };
  }

  const firstLines = segments
    .slice(0, 3)
    .map((s) => {
      const label = resolveSpeaker(
        { speakerId: s.speakerId, segmentSpeakerOverride: s.segmentSpeakerOverride },
        speakers
      ).displayName;
      return `${label}: ${s.text.trim()}`;
    })
    .filter(Boolean)
    .join(' ');

  return {
    title,
    summary: firstLines
      ? `Notes generation was degraded. Opening remarks: ${firstLines.slice(0, 400)}`
      : 'Notes generation was degraded; please review the recorded transcript.',
    agenda: [],
    minutesOfMeeting: [],
    keyPoints: [],
    decisions: [],
    actionItems: [],
    openQuestions: [],
    speakerMap,
    degraded: true
  };
}

export async function generateFinalNotes(
  input: GenerateFinalNotesInput
): Promise<GenerateFinalNotesOutput> {
  const startedAtPerf = performance.now();
  const llm = input.llm ?? createLlmAdapter();

  const { speakerMap, nameToSpeakerId } = buildNotesSpeakerContext(
    input.segments,
    input.speakers
  );

  // Parse running_summary if present
  let runningState: RunningState | null = null;
  if (input.runningSummary) {
    const parsed = RunningStateSchema.safeParse(input.runningSummary);
    if (parsed.success && parsed.data.summarySoFar.trim()) {
      runningState = parsed.data;
    }
  }

  // Handle empty transcript cleanly without calling the LLM or inventing notes
  if (input.segments.length === 0 && !runningState) {
    return {
      notes: {
        title: input.title,
        summary: 'No speech was transcribed in this meeting.',
        agenda: [],
        minutesOfMeeting: [],
        keyPoints: [],
        decisions: [],
        actionItems: [],
        openQuestions: [],
        speakerMap,
        degraded: false,
        verifiedCount: 0,
        totalCount: 0
      },
      verifiedCount: 0,
      totalCount: 0,
      droppedCount: 0,
      durationMs: Math.round(performance.now() - startedAtPerf)
    };
  }

  // Send unsummarized tail segments when running_summary exists; if all segments were
  // already covered by running_summary, include recent transcript lines so verbatim quotes
  // remain available for decisions and action items.
  const unsummarized = runningState
    ? input.segments.filter((s) => s.startMs > runningState.lastProcessedAtMs)
    : input.segments;
  const segmentsForPrompt =
    unsummarized.length > 0 ? unsummarized : input.segments.slice(-120);

  const formattedTranscript = segmentsForPrompt
    .map((s) => {
      const label = resolveSpeaker(
        { speakerId: s.speakerId, segmentSpeakerOverride: s.segmentSpeakerOverride },
        input.speakers
      ).displayName;
      return `[${s.startMs}ms] ${label}: ${s.text}`;
    })
    .join('\n');

  const meetingDateIso = input.meetingDate
    ? (() => {
        const d = input.meetingDate instanceof Date ? input.meetingDate : new Date(input.meetingDate);
        return Number.isNaN(d.getTime()) ? null : toIsoDate(d);
      })()
    : null;

  input.onStatus?.('Writing summary...');

  const userPayload = JSON.stringify({
    title: input.title,
    meetingDate: meetingDateIso,
    notesLanguage: input.notesLanguage ?? null,
    speakers: Object.values(speakerMap),
    runningSummary: runningState,
    transcript: formattedTranscript || '(no transcript segments)'
  });

  let rawNotes: Notes;
  try {
    input.onStatus?.('Extracting action items...');
    const generated = await llm.generateJson({
      system: FINAL_NOTES_SYSTEM_PROMPT,
      user: userPayload,
      schema: NotesSchema,
      maxRetries: 1,
      timeoutMs: 12_000
    });

    rawNotes = {
      ...generated,
      title: generated.title || input.title,
      keyPoints: generated.keyPoints.slice(0, 7),
      actionItems: generated.actionItems.map((item) => ({
        ...item,
        due: normalizeRelativeDueDate(item.due, input.meetingDate)
      })),
      degraded: false
    };
  } catch (err) {
    console.warn('[FinalNotes] LLM failed twice; using running_summary degraded fallback:', (err as Error).message);
    rawNotes = buildDegradedNotes(input.title, runningState, input.segments, input.speakers, speakerMap);
    rawNotes = {
      ...rawNotes,
      actionItems: rawNotes.actionItems.map((item) => ({
        ...item,
        due: normalizeRelativeDueDate(item.due, input.meetingDate)
      }))
    };
  }

  const withSpeakers = attachSpeakerIdsToNotes(rawNotes, speakerMap, nameToSpeakerId);
  const evidenceResult = verifyEvidence(
    withSpeakers,
    input.segments.map((s) => ({ startMs: s.startMs, endMs: s.endMs, text: s.text }))
  );

  return {
    ...evidenceResult,
    durationMs: Math.round(performance.now() - startedAtPerf)
  };
}
