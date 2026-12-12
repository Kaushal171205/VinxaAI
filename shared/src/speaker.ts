import { z } from 'zod';

/**
 * Stable internal speaker identifier: e.g. "mic:0", "tab:0", "tab:1"
 */
export const SpeakerIdSchema = z
  .string()
  .regex(/^(mic|tab):\d+$/, 'SpeakerId must match /^(mic|tab):\\d+$/');
export type SpeakerId = z.infer<typeof SpeakerIdSchema>;

/**
 * Speaker record stored per meeting.
 * `color` is a stable palette index (e.g. "0", "1", ...).
 */
export const SpeakerRecordSchema = z.object({
  id: SpeakerIdSchema,
  firstSeenMs: z.number().int().nonnegative(),
  color: z.string(),
  displayName: z.string().nullable().default(null),
  aliasOf: SpeakerIdSchema.nullable().default(null),
  tentative: z.boolean().optional()
});
export type SpeakerRecord = z.infer<typeof SpeakerRecordSchema>;

/**
 * Edit types for the append-only speaker edit log
 */
export const SpeakerEditTypeSchema = z.enum([
  'rename',
  'merge',
  'unmerge',
  'reassign_lines'
]);
export type SpeakerEditType = z.infer<typeof SpeakerEditTypeSchema>;

export const RenamePayloadSchema = z.object({
  speakerId: SpeakerIdSchema,
  displayName: z.string().nullable(),
  prevDisplayName: z.string().nullable().optional()
});

export const MergePayloadSchema = z.object({
  sourceId: SpeakerIdSchema,
  targetId: SpeakerIdSchema,
  prevAliasOf: SpeakerIdSchema.nullable().optional(),
  prevTargetDisplayName: z.string().nullable().optional(),
  carriedDisplayName: z.string().nullable().optional()
});

export const UnmergePayloadSchema = z.object({
  speakerId: SpeakerIdSchema,
  prevAliasOf: SpeakerIdSchema.nullable()
});

export const ReassignLinesPayloadSchema = z.object({
  segmentIds: z.array(z.string()).min(1),
  targetSpeakerId: SpeakerIdSchema,
  prevOverrides: z.record(SpeakerIdSchema.nullable()).optional()
});

export const SpeakerEditPayloadSchema = z.union([
  RenamePayloadSchema,
  MergePayloadSchema,
  UnmergePayloadSchema,
  ReassignLinesPayloadSchema
]);
export type SpeakerEditPayload = z.infer<typeof SpeakerEditPayloadSchema>;

/**
 * Append-only speaker edit log entry
 */
export const SpeakerEditSchema = z.object({
  id: z.string(),
  meetingId: z.string(),
  at: z.string().datetime({ offset: true }),
  type: SpeakerEditTypeSchema,
  payload: SpeakerEditPayloadSchema,
  undoneBy: z.string().optional()
});
export type SpeakerEdit = z.infer<typeof SpeakerEditSchema>;

/**
 * Pure state operated on by applyEdit / undoEdit
 */
export interface SpeakerState {
  speakers: Record<string, SpeakerRecord>;
  segmentOverrides: Record<string, SpeakerId | null>;
}

export interface ResolvableSegment {
  speakerId: SpeakerId;
  segmentSpeakerOverride?: SpeakerId | null;
}

export interface ResolvedSpeaker {
  canonicalId: SpeakerId;
  displayName: string;
}

const MAX_ALIAS_DEPTH = 5;

function toSpeakerMap(
  speakers: ReadonlyMap<string, SpeakerRecord> | readonly SpeakerRecord[] | Record<string, SpeakerRecord>
): Map<string, SpeakerRecord> {
  if (speakers instanceof Map) {
    return new Map(speakers);
  }
  if (Array.isArray(speakers)) {
    const map = new Map<string, SpeakerRecord>();
    for (const s of speakers) {
      map.set(s.id, s);
    }
    return map;
  }
  return new Map(Object.entries(speakers));
}

/**
 * Resolves the canonical speaker ID following `aliasOf` chains (max depth 5, cycle-safe).
 */
export function resolveCanonicalSpeakerId(
  rawId: SpeakerId,
  speakerMap: ReadonlyMap<string, SpeakerRecord>
): SpeakerId {
  let currentId: SpeakerId = rawId;
  const visited = new Set<string>([currentId]);

  for (let depth = 0; depth < MAX_ALIAS_DEPTH; depth++) {
    const rec = speakerMap.get(currentId);
    if (!rec || !rec.aliasOf) {
      break;
    }
    if (visited.has(rec.aliasOf)) {
      // Cycle detected: break safely without infinite loop
      break;
    }
    visited.add(rec.aliasOf);
    currentId = rec.aliasOf;
  }

  return currentId;
}

/**
 * Pure speaker resolution at read/render time:
 * 1. segmentSpeakerOverride > raw speakerId
 * 2. Follow aliasOf chain (max depth 5, cycle-safe)
 * 3. User-confirmed displayName > "Speaker N" fallback ordered by firstSeenMs
 *    among canonical speakers (those with aliasOf === null).
 */
export function resolveSpeaker(
  segment: ResolvableSegment,
  speakers: ReadonlyMap<string, SpeakerRecord> | readonly SpeakerRecord[] | Record<string, SpeakerRecord>
): ResolvedSpeaker {
  const speakerMap = toSpeakerMap(speakers);
  const effectiveId = segment.segmentSpeakerOverride ?? segment.speakerId;
  const canonicalId = resolveCanonicalSpeakerId(effectiveId, speakerMap);

  const canonicalRecord = speakerMap.get(canonicalId);
  const confirmedName = canonicalRecord?.displayName?.trim();
  if (confirmedName) {
    return { canonicalId, displayName: confirmedName };
  }

  // Fallback "Speaker N" ordered by firstSeenMs among canonical speakers
  const canonicalSpeakers = Array.from(speakerMap.values())
    .filter((s) => s.aliasOf === null)
    .sort((a, b) => a.firstSeenMs - b.firstSeenMs || a.id.localeCompare(b.id));

  const index = canonicalSpeakers.findIndex((s) => s.id === canonicalId);
  const speakerNumber = index >= 0 ? index + 1 : 1;

  return {
    canonicalId,
    displayName: `Speaker ${speakerNumber}`
  };
}

/**
 * Checks whether setting `sourceId.aliasOf = targetId` would create a cycle
 * or exceed the maximum alias chain depth.
 */
export function wouldCreateAliasCycle(
  sourceId: SpeakerId,
  targetId: SpeakerId,
  speakers: Record<string, SpeakerRecord>
): boolean {
  if (sourceId === targetId) return true;

  let currentId: SpeakerId | null = targetId;
  const visited = new Set<string>([sourceId]);

  for (let depth = 0; depth < MAX_ALIAS_DEPTH + 1 && currentId; depth++) {
    if (visited.has(currentId)) {
      return true;
    }
    visited.add(currentId);
    const rec: SpeakerRecord | undefined = speakers[currentId];
    currentId = rec?.aliasOf ?? null;
  }

  return false;
}

/**
 * Pure reducer applying a SpeakerEdit to SpeakerState.
 * Rejects alias cycles and self-merges by throwing an Error.
 */
export function applyEdit(state: SpeakerState, edit: SpeakerEdit): SpeakerState {
  const nextSpeakers: Record<string, SpeakerRecord> = { ...state.speakers };
  const nextOverrides: Record<string, SpeakerId | null> = { ...state.segmentOverrides };

  switch (edit.type) {
    case 'rename': {
      const p = edit.payload as z.infer<typeof RenamePayloadSchema>;
      const existing = nextSpeakers[p.speakerId];
      if (existing) {
        nextSpeakers[p.speakerId] = {
          ...existing,
          displayName: p.displayName
        };
      }
      break;
    }

    case 'merge': {
      const p = edit.payload as z.infer<typeof MergePayloadSchema>;
      if (wouldCreateAliasCycle(p.sourceId, p.targetId, nextSpeakers)) {
        throw new Error(`Cannot merge ${p.sourceId} into ${p.targetId}: alias cycle detected`);
      }
      const source = nextSpeakers[p.sourceId];
      if (source) {
        nextSpeakers[p.sourceId] = {
          ...source,
          aliasOf: p.targetId
        };
      }
      if (p.carriedDisplayName !== undefined) {
        const target = nextSpeakers[p.targetId];
        if (target && !target.displayName?.trim()) {
          nextSpeakers[p.targetId] = {
            ...target,
            displayName: p.carriedDisplayName
          };
        }
      }
      break;
    }

    case 'unmerge': {
      const p = edit.payload as z.infer<typeof UnmergePayloadSchema>;
      const existing = nextSpeakers[p.speakerId];
      if (existing) {
        nextSpeakers[p.speakerId] = {
          ...existing,
          aliasOf: null
        };
      }
      break;
    }

    case 'reassign_lines': {
      const p = edit.payload as z.infer<typeof ReassignLinesPayloadSchema>;
      for (const segId of p.segmentIds) {
        nextOverrides[segId] = p.targetSpeakerId;
      }
      break;
    }
  }

  return {
    speakers: nextSpeakers,
    segmentOverrides: nextOverrides
  };
}

/**
 * Pure reducer undoing a SpeakerEdit on SpeakerState using the prior values
 * captured in the edit payload.
 */
export function undoEdit(state: SpeakerState, edit: SpeakerEdit): SpeakerState {
  const nextSpeakers: Record<string, SpeakerRecord> = { ...state.speakers };
  const nextOverrides: Record<string, SpeakerId | null> = { ...state.segmentOverrides };

  switch (edit.type) {
    case 'rename': {
      const p = edit.payload as z.infer<typeof RenamePayloadSchema>;
      const existing = nextSpeakers[p.speakerId];
      if (existing) {
        nextSpeakers[p.speakerId] = {
          ...existing,
          displayName: p.prevDisplayName ?? null
        };
      }
      break;
    }

    case 'merge': {
      const p = edit.payload as z.infer<typeof MergePayloadSchema>;
      const source = nextSpeakers[p.sourceId];
      if (source) {
        nextSpeakers[p.sourceId] = {
          ...source,
          aliasOf: p.prevAliasOf ?? null
        };
      }
      if (p.prevTargetDisplayName !== undefined) {
        const target = nextSpeakers[p.targetId];
        if (target) {
          nextSpeakers[p.targetId] = {
            ...target,
            displayName: p.prevTargetDisplayName
          };
        }
      }
      break;
    }

    case 'unmerge': {
      const p = edit.payload as z.infer<typeof UnmergePayloadSchema>;
      const existing = nextSpeakers[p.speakerId];
      if (existing) {
        nextSpeakers[p.speakerId] = {
          ...existing,
          aliasOf: p.prevAliasOf
        };
      }
      break;
    }

    case 'reassign_lines': {
      const p = edit.payload as z.infer<typeof ReassignLinesPayloadSchema>;
      for (const segId of p.segmentIds) {
        const prev = p.prevOverrides?.[segId];
        if (prev === undefined || prev === null) {
          delete nextOverrides[segId];
        } else {
          nextOverrides[segId] = prev;
        }
      }
      break;
    }
  }

  return {
    speakers: nextSpeakers,
    segmentOverrides: nextOverrides
  };
}

export interface NotesLike {
  title: string;
  summary: string;
  keyPoints: string[];
  decisions: Array<{ text: string; atMs: number; quote: string }>;
  actionItems: Array<{
    task: string;
    owner: string | null;
    ownerSpeakerId?: SpeakerId | null;
    due: string | null;
    atMs: number;
    quote: string;
  }>;
  openQuestions: string[];
  speakerMap?: Record<string, string>;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceSpeakerNamesInText(
  text: string,
  replacements: Array<{ from: string; to: string }>
): string {
  let out = text;
  for (const { from, to } of replacements) {
    if (!from || from === to) continue;
    const regex = new RegExp(`(?<!\\w)${escapeRegExp(from)}(?!\\w)`, 'g');
    out = out.replace(regex, to);
  }
  return out;
}

/**
 * Resolves speaker names inside stored Notes at READ time using the current speaker state,
 * without re-calling the LLM.
 */
export function resolveNotesSpeakers<T extends NotesLike>(
  notes: T,
  speakers: ReadonlyMap<string, SpeakerRecord> | readonly SpeakerRecord[] | Record<string, SpeakerRecord>
): T {
  const speakerMap = notes.speakerMap ?? {};
  const replacements: Array<{ from: string; to: string }> = [];

  for (const [spkId, oldName] of Object.entries(speakerMap)) {
    if (SpeakerIdSchema.safeParse(spkId).success && oldName) {
      const currentName = resolveSpeaker({ speakerId: spkId as SpeakerId }, speakers).displayName;
      if (currentName !== oldName) {
        replacements.push({ from: oldName, to: currentName });
      }
    }
  }

  // Sort longest-first so "Speaker 10" is replaced before "Speaker 1"
  replacements.sort((a, b) => b.from.length - a.from.length);

  return {
    ...notes,
    summary: replaceSpeakerNamesInText(notes.summary, replacements),
    keyPoints: notes.keyPoints.map((kp) => replaceSpeakerNamesInText(kp, replacements)),
    decisions: notes.decisions.map((d) => ({
      ...d,
      text: replaceSpeakerNamesInText(d.text, replacements),
      quote: replaceSpeakerNamesInText(d.quote, replacements)
    })),
    actionItems: notes.actionItems.map((item) => {
      const resolvedOwner = item.ownerSpeakerId
        ? resolveSpeaker({ speakerId: item.ownerSpeakerId }, speakers).displayName
        : item.owner
          ? replaceSpeakerNamesInText(item.owner, replacements)
          : null;
      return {
        ...item,
        owner: resolvedOwner,
        task: replaceSpeakerNamesInText(item.task, replacements),
        quote: replaceSpeakerNamesInText(item.quote, replacements)
      };
    }),
    openQuestions: notes.openQuestions.map((q) => replaceSpeakerNamesInText(q, replacements))
  };
}
