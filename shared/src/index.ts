import { z } from 'zod';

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
  channel: AudioChannelSchema,
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative().optional(),
  text: z.string(),
  isFinal: z.boolean()
});

export type TranscriptEvent = z.infer<typeof TranscriptEventSchema>;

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
  keyPoints: z.array(z.string()).default([]),
  decisions: z.array(DecisionSchema).default([]),
  actionItems: z.array(ActionItemSchema).default([]),
  openQuestions: z.array(z.string()).default([])
});

export type Notes = z.infer<typeof NotesSchema>;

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

export const ClientStopMessageSchema = z.object({
  type: z.literal('stop')
});

export const ClientMessageSchema = z.discriminatedUnion('type', [
  ClientStartMessageSchema,
  ClientAudioControlMessageSchema,
  ClientMomentMessageSchema,
  ClientSpeakerRenameMessageSchema,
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
  details: z.record(z.unknown()).optional()
});

export const ServerLatencyMessageSchema = z.object({
  type: z.literal('latency'),
  latencyMs: z.number().nonnegative(),
  channel: AudioChannelSchema.optional()
});

export const ServerNotesReadyMessageSchema = z.object({
  type: z.literal('notes_ready'),
  notes: NotesSchema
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

export const ServerMessageSchema = z.discriminatedUnion('type', [
  ServerReadyMessageSchema,
  ServerTranscriptMessageSchema,
  ServerStatusMessageSchema,
  ServerLatencyMessageSchema,
  ServerNotesReadyMessageSchema,
  ServerMomentMessageSchema,
  ServerErrorMessageSchema
]);

export type ServerMessage = z.infer<typeof ServerMessageSchema>;

export interface SpikeChecklistItem {
  name: string;
  testedOn: string;
  status: 'passed' | 'failed' | 'untested';
  notes?: string;
}

export * from './frame.js';

