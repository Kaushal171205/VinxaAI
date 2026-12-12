import { Notes, SpeakerId } from '@wrapup/shared';

export interface PublicMeetingMeta {
  title: string;
  startedAt: string;
  endedAt: string | null;
  status: string;
  language: string;
  allowPublicAsk?: boolean;
  role?: 'owner' | 'member';
  project?: { id: string; name: string } | null;
}

export interface PublicSpeaker {
  id: string;
  color: string;
  displayName: string | null;
  aliasOf: string | null;
}

export interface PublicSegment {
  seq: number;
  channel: string;
  speakerId: string;
  speaker: string;
  color: string;
  startMs: number;
  endMs: number | null;
  text: string;
}

export interface PublicMoment {
  atMs: number;
  label: string;
}

export interface SharedNotesPayload {
  meeting: PublicMeetingMeta;
  speakers: PublicSpeaker[];
  notes: Notes | null;
  segments: PublicSegment[];
  moments: PublicMoment[];
}

export interface EvidenceItem {
  kind: 'decision' | 'action';
  index: number;
  title: string;
  atMs: number;
  quote: string;
  speakerName: string;
  speakerId?: string;
  speakerColor?: string;
  verified: boolean;
  unverifiedReason?: string;
}

export type ActionPushStatus = 'draft' | 'sending' | 'sent' | 'failed';

export function formatNotesMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function computeDurationMinutes(
  startedAt: string,
  endedAt: string | null,
  segments: PublicSegment[]
): number {
  if (endedAt) {
    const diff = new Date(endedAt).getTime() - new Date(startedAt).getTime();
    if (diff > 0) return Math.max(1, Math.round(diff / 60_000));
  }
  const lastMs = segments[segments.length - 1]?.endMs ?? segments[segments.length - 1]?.startMs ?? 0;
  if (lastMs > 0) return Math.max(1, Math.round(lastMs / 60_000));
  return 0;
}

export interface SpeakerTalkStat {
  id: string;
  name: string;
  color: string;
  durationMs: number;
  percent: number;
}

export function computeTalkTimeBySpeaker(segments: PublicSegment[]): SpeakerTalkStat[] {
  if (segments.length === 0) return [];
  const totals = new Map<string, { name: string; color: string; ms: number }>();
  let grandTotal = 0;

  for (const seg of segments) {
    const dur = Math.max(500, (seg.endMs ?? seg.startMs + 2000) - seg.startMs);
    grandTotal += dur;
    const prev = totals.get(seg.speakerId);
    if (prev) {
      prev.ms += dur;
    } else {
      totals.set(seg.speakerId, { name: seg.speaker, color: seg.color, ms: dur });
    }
  }

  if (grandTotal <= 0) return [];
  return Array.from(totals.entries())
    .map(([id, v]) => ({
      id,
      name: v.name,
      color: v.color,
      durationMs: v.ms,
      percent: Math.max(1, Math.round((v.ms / grandTotal) * 100))
    }))
    .sort((a, b) => b.durationMs - a.durationMs);
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Derives per-item verification status from notes.degraded and ±30s segment quote overlap (>= 80%).
 */
export function verifyItemAgainstSegments(
  quote: string,
  atMs: number,
  segments: PublicSegment[],
  isDegraded?: boolean
): { verified: boolean; reason?: string } {
  if (isDegraded) {
    return { verified: false, reason: 'Generated in degraded fallback mode without full verification.' };
  }
  const qTokens = tokenize(quote);
  if (qTokens.length === 0) {
    return { verified: false, reason: 'No verbatim transcript quote attached.' };
  }
  const inWindow = segments.filter((s) => s.startMs >= Math.max(0, atMs - 30_000) && s.startMs <= atMs + 30_000);
  if (inWindow.length === 0) {
    return { verified: false, reason: 'No transcript segments found within ±30s of timestamp.' };
  }

  for (let i = 0; i < inWindow.length; i++) {
    const combined = i + 1 < inWindow.length ? `${inWindow[i].text} ${inWindow[i + 1].text}` : inWindow[i].text;
    const segSet = new Set(tokenize(combined));
    let matched = 0;
    for (const t of qTokens) {
      if (segSet.has(t)) matched++;
    }
    if (matched / qTokens.length >= 0.8) {
      return { verified: true };
    }
  }
  return { verified: false, reason: 'Quote did not meet 80% overlap with nearby transcript.' };
}

export function findSpeakerAtTimestamp(
  atMs: number,
  segments: PublicSegment[],
  fallbackName = 'Speaker'
): { name: string; id?: SpeakerId; color?: string } {
  if (segments.length === 0) return { name: fallbackName };
  let best = segments[0];
  let bestDiff = Math.abs(best.startMs - atMs);
  for (const s of segments) {
    const d = Math.abs(s.startMs - atMs);
    if (d < bestDiff) {
      bestDiff = d;
      best = s;
    }
  }
  return { name: best.speaker, id: best.speakerId as SpeakerId, color: best.color };
}
