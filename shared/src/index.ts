import { z } from 'zod';
import {
  SpeakerIdSchema,
  SpeakerRecordSchema
} from './speaker.js';

/**
 * Audio channels captured by WrapUp
 */
export const AudioChannelSchema = z.enum(['mic', 'tab']);
export type AudioChannel = z.infer<typeof AudioChannelSchema>;

/**
 * Transcript Event schema + type
 */
export const TranscriptEventSchema = z.object({
  id: z.string(),
  speaker: z.string().default('Speaker'),
  speakerId: SpeakerIdSchema.optional(),
  segmentSpeakerOverride: SpeakerIdSchema.nullable().optional(),
  speakerConfidence: z.number().min(0).max(1).optional(),
  channel: AudioChannelSchema,
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative().optional(),
  text: z.string(),
  isFinal: z.boolean()
});

export type TranscriptEvent = z.infer<typeof TranscriptEventSchema>;

/**
 * Canonical Segment schema + type (Task D1 speaker data model)
 */
export const SegmentSchema = z.object({
  id: z.string(),
  speakerId: SpeakerIdSchema,
  segmentSpeakerOverride: SpeakerIdSchema.nullable().optional(),
  speakerConfidence: z.number().min(0).max(1).optional(),
  channel: AudioChannelSchema,
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative().optional(),
  text: z.string(),
  isFinal: z.boolean()
});

export type Segment = z.infer<typeof SegmentSchema>;

/**
 * Legacy alias for Phase 0 compatibility
 */
export const TranscriptSegmentSchema = z.object({
  id: z.string(),
  channel: AudioChannelSchema,
  speaker: z.string().default('Speaker'),
  text: z.string(),
  isFinal: z.boolean(),
  startTime: z.number(),
  endTime: z.number(),
  confidence: z.number().optional()
});

export type TranscriptSegment = z.infer<typeof TranscriptSegmentSchema>;

/**
 * Live Highlight / Bookmarked Moment
 */
export const MomentSchema = z.object({
  id: z.string(),
  atMs: z.number().int().nonnegative(),
  label: z.string().min(1, 'Label cannot be empty')
});

export type Moment = z.infer<typeof MomentSchema>;

/**
 * Audio interruption gap marker (excluded from speaker tracking & LLM fabrication)
 */
export const GapSegmentSchema = z.object({
  id: z.string(),
  type: z.literal('gap'),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  reason: z.string()
});

export type GapSegment = z.infer<typeof GapSegmentSchema>;

/**
 * Extracted Decision
 */
export const DecisionSchema = z.object({
  text: z.string().min(1, 'Decision text cannot be empty'),
  atMs: z.number().int().nonnegative(),
  quote: z.string().default('')
});

export type Decision = z.infer<typeof DecisionSchema>;

/**
 * Extracted Action Item
 */
export const ActionItemSchema = z.object({
  task: z.string().min(1, 'Task description cannot be empty'),
  owner: z.string().nullable().default(null),
  ownerSpeakerId: SpeakerIdSchema.nullable().optional(),
  due: z.string().nullable().default(null),
  atMs: z.number().int().nonnegative(),
  quote: z.string().default('')
});

export type ActionItem = z.infer<typeof ActionItemSchema>;

/**
 * Full Meeting Notes generated on Stop
 */
export const NotesSchema = z.object({
  title: z.string().default('Meeting Notes'),
  summary: z.string().min(1, 'Summary cannot be empty'),
  agenda: z.array(z.string()).optional(),
  minutesOfMeeting: z.array(z.string()).optional(),
  keyPoints: z.array(z.string()).default([]),
  decisions: z.array(DecisionSchema).default([]),
  actionItems: z.array(ActionItemSchema).default([]),
  openQuestions: z.array(z.string()).default([]),
  /** Maps SpeakerId -> name string used when notes were generated, enabling read-time resolution */
  speakerMap: z.record(z.string()).optional(),
  /** True when final LLM call failed and notes were built from running_summary fallback */
  degraded: z.boolean().optional(),
  /** Number of decisions + action items that passed evidence verification */
  verifiedCount: z.number().int().nonnegative().optional(),
  /** Total decisions + action items before evidence verification */
  totalCount: z.number().int().nonnegative().optional()
});

export type Notes = z.infer<typeof NotesSchema>;

/**
 * Ask the Meeting (RAG) Citation & Response Schemas
 */
export const AskCitationSchema = z.object({
  meetingId: z.string(),
  meetingTitle: z.string(),
  atMs: z.number().int().nonnegative(),
  speaker: z.string(),
  quote: z.string()
});

export type AskCitation = z.infer<typeof AskCitationSchema>;

export const AskResponseSchema = z.object({
  answer: z.string().min(1),
  citations: z.array(AskCitationSchema).default([]),
  confidence: z.enum(['high', 'low', 'not_found'])
});

export type AskResponse = z.infer<typeof AskResponseSchema>;

/**
 * Rolling Summarizer State persisted to meetings.running_summary
 */
export const RunningCandidateDecisionSchema = z.object({
  text: z.string().min(1),
  atMs: z.number().int().nonnegative(),
  quote: z.string().default('')
});

export const RunningCandidateActionItemSchema = z.object({
  task: z.string().min(1),
  owner: z.string().nullable().default(null),
  due: z.string().nullable().default(null),
  atMs: z.number().int().nonnegative(),
  quote: z.string().default('')
});

export const RunningStateSchema = z.object({
  summarySoFar: z.string().default(''),
  candidateDecisions: z.array(RunningCandidateDecisionSchema).default([]),
  candidateActionItems: z.array(RunningCandidateActionItemSchema).default([]),
  openQuestions: z.array(z.string()).default([]),
  topics: z.array(z.string()).default([]),
  lastProcessedAtMs: z.number().int().nonnegative().default(0),
  processedLineCount: z.number().int().nonnegative().default(0)
});

export type RunningState = z.infer<typeof RunningStateSchema>;

/**
 * Meeting Summary Schema (for simple summary models & backward compatibility)
 */
export const MeetingSummarySchema = z.object({
  summary: z.string().min(1, 'Summary cannot be empty'),
  decisions: z.union([z.array(z.string()), z.array(DecisionSchema)]).default([]),
  actionItems: z.union([z.array(z.string()), z.array(ActionItemSchema)]).default([])
});

export type MeetingSummary = z.infer<typeof MeetingSummarySchema>;

// ==========================================
// WebSocket Message Protocol
// ==========================================

/**
 * Client -> Server Messages
 * ('start', 'audio' frame handled as binary, 'moment', 'stop')
 */

export const ClientStartMessageSchema = z.object({
  type: z.literal('start'),
  meetingId: z.string().uuid().optional(),
  title: z.string().optional(),
  language: z.string().default('en'),
  ownerTokenHash: z.string().optional()
});

export const ClientAudioControlMessageSchema = z.object({
  type: z.literal('audio'),
  channel: AudioChannelSchema,
  sampleRate: z.number().default(16000)
});

export const ClientMomentMessageSchema = z.object({
  type: z.literal('moment'),
  atMs: z.number().int().nonnegative(),
  label: z.string().min(1)
});

export const ClientSpeakerRenameMessageSchema = z.object({
  type: z.literal('rename_speaker'),
  oldName: z.string().min(1),
  newName: z.string().min(1)
});

export const ClientD1SpeakerRenameMessageSchema = z.object({
  type: z.literal('speaker_rename'),
  speakerId: SpeakerIdSchema,
  displayName: z.string().nullable()
});

export const ClientSpeakerMergeMessageSchema = z.object({
  type: z.literal('speaker_merge'),
  sourceId: SpeakerIdSchema,
  targetId: SpeakerIdSchema
});

export const ClientSpeakerUnmergeMessageSchema = z.object({
  type: z.literal('speaker_unmerge'),
  speakerId: SpeakerIdSchema
});

export const ClientSpeakerReassignMessageSchema = z.object({
  type: z.literal('speaker_reassign'),
  segmentIds: z.array(z.string()).min(1),
  targetSpeakerId: SpeakerIdSchema
});

export const ClientSpeakerUndoMessageSchema = z.object({
  type: z.literal('speaker_undo'),
  editId: z.string().optional()
});

export const ClientStopMessageSchema = z.object({
  type: z.literal('stop')
});

export const ClientMessageSchema = z.discriminatedUnion('type', [
  ClientStartMessageSchema,
  ClientAudioControlMessageSchema,
  ClientMomentMessageSchema,
  ClientSpeakerRenameMessageSchema,
  ClientD1SpeakerRenameMessageSchema,
  ClientSpeakerMergeMessageSchema,
  ClientSpeakerUnmergeMessageSchema,
  ClientSpeakerReassignMessageSchema,
  ClientSpeakerUndoMessageSchema,
  ClientStopMessageSchema
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;

/**
 * Server -> Client Messages
 * ('ready', 'transcript', 'status', 'latency', 'notes_ready', 'error')
 */

export const ServerReadyMessageSchema = z.object({
  type: z.literal('ready'),
  meetingId: z.string()
});

export const ServerTranscriptMessageSchema = z.object({
  type: z.literal('transcript'),
  event: TranscriptEventSchema
});

export const ServerStatusMessageSchema = z.object({
  type: z.literal('status'),
  status: z.string(),
  message: z.string().optional(),
  details: z.record(z.unknown()).optional()
});

export const ServerLatencyMessageSchema = z.object({
  type: z.literal('latency'),
  latencyMs: z.number().nonnegative(),
  channel: AudioChannelSchema.optional()
});

export const ServerNotesReadyMessageSchema = z.object({
  type: z.literal('notes_ready'),
  notes: NotesSchema,
  shareUrl: z.string().optional()
});

export const ServerMomentMessageSchema = z.object({
  type: z.literal('moment'),
  moment: MomentSchema
});

export const ServerErrorMessageSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
  code: z.string().optional()
});

export const ServerSpeakerNewMessageSchema = z.object({
  type: z.literal('speaker_new'),
  speaker: SpeakerRecordSchema,
  triggeringSegmentId: z.string(),
  quote: z.string()
});

export const ServerSpeakerHintMessageSchema = z.object({
  type: z.literal('speaker_hint'),
  speaker: SpeakerRecordSchema,
  segmentId: z.string(),
  quote: z.string().default('')
});

export const ServerSpeakerRetractedMessageSchema = z.object({
  type: z.literal('speaker_retracted'),
  speakerId: SpeakerIdSchema,
  mergedIntoId: SpeakerIdSchema.optional()
});

export const ServerSpeakerUpdatedMessageSchema = z.object({
  type: z.literal('speaker_updated'),
  speakers: z.array(SpeakerRecordSchema)
});

export const ServerSpeakerSuggestionMessageSchema = z.object({
  type: z.literal('speaker_suggestion'),
  kind: z.enum(['merge', 'name']),
  speakerId: SpeakerIdSchema,
  targetSpeakerId: SpeakerIdSchema.optional(),
  name: z.string().optional(),
  reason: z.string(),
  evidenceSegmentId: z.string()
});

export const ServerMessageSchema = z.discriminatedUnion('type', [
  ServerReadyMessageSchema,
  ServerTranscriptMessageSchema,
  ServerStatusMessageSchema,
  ServerLatencyMessageSchema,
  ServerNotesReadyMessageSchema,
  ServerMomentMessageSchema,
  ServerErrorMessageSchema,
  ServerSpeakerHintMessageSchema,
  ServerSpeakerRetractedMessageSchema,
  ServerSpeakerNewMessageSchema,
  ServerSpeakerUpdatedMessageSchema,
  ServerSpeakerSuggestionMessageSchema
]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;

export interface SpikeChecklistItem {
  name: string;
  testedOn: string;
  status: 'passed' | 'failed' | 'untested';
  notes?: string;
}

export * from './frame.js';
export * from './speaker.js';

