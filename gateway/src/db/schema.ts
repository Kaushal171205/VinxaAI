
import { pgTable, uuid, text, timestamp, integer, jsonb, vector, primaryKey, boolean } from 'drizzle-orm/pg-core';
import type { Notes, SpeakerEditPayload } from '@wrapup/shared';

/**
 * projects table
 * id uuid pk, owner_token_hash, name, description, color_index, summary_cache, created_at, updated_at, archived_at
 */
export const projects = pgTable('projects', {
  id: uuid('id').defaultRandom().primaryKey(),
  ownerTokenHash: text('owner_token_hash').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  colorIndex: integer('color_index').default(0).notNull(),
  accessCode: text('access_code'),
  summaryCache: jsonb('summary_cache').$type<{
    summary: string;
    citations: Array<{ meetingId: string; meetingTitle: string }>;
    meetingIds: string[];
  }>(),
  summaryGeneratedAt: timestamp('summary_generated_at', { withTimezone: true }),
  summaryStale: boolean('summary_stale').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  archivedAt: timestamp('archived_at', { withTimezone: true })
});

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    memberTokenHash: text('member_token_hash').notNull(),
    role: text('role').default('member').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull()
  },
  (table) => [primaryKey({ columns: [table.projectId, table.memberTokenHash] })]
);

export type ProjectMember = typeof projectMembers.$inferSelect;

/**
 * meetings table
 * id uuid, title, owner_token_hash, project_id nullable fk, started_at, ended_at, status, share_token unique nullable, share_expires_at nullable, running_summary jsonb, language
 */
export const meetings = pgTable('meetings', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull().default('Untitled Meeting'),
  ownerTokenHash: text('owner_token_hash').notNull(),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  status: text('status').notNull().default('recording'), // 'recording' | 'processing' | 'completed'
  shareToken: text('share_token').unique(),
  shareExpiresAt: timestamp('share_expires_at', { withTimezone: true }),
  runningSummary: jsonb('running_summary'),
  language: text('language').notNull().default('en'),
  roster: jsonb('roster').$type<string[]>().default([]).notNull(),
  rediarizationProposal: jsonb('rediarization_proposal'),
  allowPublicAsk: boolean('allow_public_ask').default(false).notNull(),
  source: text('source').default('browser').notNull(),
  meetUrl: text('meet_url')
});

export type Meeting = typeof meetings.$inferSelect;
export type NewMeeting = typeof meetings.$inferInsert;

/**
 * segments table
 * id, meeting_id fk, speaker, channel, start_ms, end_ms, text, created_at
 */
export const segments = pgTable('segments', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  speaker: text('speaker').notNull().default('Speaker'),
  speakerId: text('speaker_id'),
  segmentSpeakerOverride: text('segment_speaker_override'),
  channel: text('channel').notNull(), // 'mic' | 'tab'
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms'),
  text: text('text').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export type Segment = typeof segments.$inferSelect;
export type NewSegment = typeof segments.$inferInsert;

/**
 * speakers table
 * meeting_id, id, first_seen_ms, color_index, display_name nullable, alias_of nullable
 * PK (meeting_id, id)
 */
export const speakers = pgTable(
  'speakers',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    id: text('id').notNull(), // e.g. 'mic:0', 'tab:0', 'tab:1'
    firstSeenMs: integer('first_seen_ms').notNull(),
    colorIndex: integer('color_index').notNull().default(0),
    displayName: text('display_name'),
    aliasOf: text('alias_of')
  },
  (table) => [primaryKey({ columns: [table.meetingId, table.id] })]
);

export type SpeakerRow = typeof speakers.$inferSelect;
export type NewSpeakerRow = typeof speakers.$inferInsert;

/**
 * speaker_edits table (append-only log)
 * id, meeting_id, at, type, payload jsonb, undone_by nullable
 */
export const speakerEdits = pgTable('speaker_edits', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
  type: text('type').notNull(), // 'rename' | 'merge' | 'unmerge' | 'reassign_lines'
  payload: jsonb('payload').$type<SpeakerEditPayload>().notNull(),
  undoneBy: uuid('undone_by')
});

export type SpeakerEditRow = typeof speakerEdits.$inferSelect;
export type NewSpeakerEditRow = typeof speakerEdits.$inferInsert;

/**
 * notes table
 * meeting_id pk fk, json jsonb, generated_at
 */
export const notes = pgTable('notes', {
  meetingId: uuid('meeting_id')
    .primaryKey()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  json: jsonb('json').$type<Notes>().notNull(),
  generatedAt: timestamp('generated_at', { withTimezone: true }).defaultNow().notNull()
});

export type NoteRecord = typeof notes.$inferSelect;
export type NewNoteRecord = typeof notes.$inferInsert;

/**
 * moments table
 * id, meeting_id fk, at_ms, label
 */
export const moments = pgTable('moments', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  atMs: integer('at_ms').notNull(),
  label: text('label').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export type MomentRecord = typeof moments.$inferSelect;
export type NewMomentRecord = typeof moments.$inferInsert;

/**
 * action_items table
 * id, meeting_id fk, task, owner, due, at_ms, quote, pushed_to, external_id
 */
export const actionItems = pgTable('action_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  task: text('task').notNull(),
  owner: text('owner'),
  due: text('due'),
  atMs: integer('at_ms').notNull(),
  quote: text('quote'),
  pushedTo: text('pushed_to'),
  externalId: text('external_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export type ActionItemRecord = typeof actionItems.$inferSelect;
export type NewActionItemRecord = typeof actionItems.$inferInsert;

/**
 * chunks table
 * id, meeting_id fk, start_ms, end_ms, text, embedding vector(1536)
 */
export const chunks = pgTable('chunks', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  startMs: integer('start_ms').notNull(),
  endMs: integer('end_ms').notNull(),
  text: text('text').notNull(),
  kind: text('kind').notNull().default('transcript'),
  speakers: jsonb('speakers').$type<string[]>().default([]).notNull(),
  embedding: vector('embedding', { dimensions: 1536 })
});

export type ChunkRecord = typeof chunks.$inferSelect;
export type NewChunkRecord = typeof chunks.$inferInsert;

export interface BotParticipantMeta {
  name: string;
  role?: string;
}

export const botSessions = pgTable('bot_sessions', {
  id: uuid('id').defaultRandom().primaryKey(),
  meetingId: uuid('meeting_id')
    .notNull()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  ownerTokenHash: text('owner_token_hash').notNull(),
  meetUrl: text('meet_url').notNull(),
  botName: text('bot_name').default('Vinxa AI Notetaker').notNull(),
  status: text('status').default('joining').notNull(),
  audioConfirmed: boolean('audio_confirmed').default(false).notNull(),
  profileKey: text('profile_key'),
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  participantsMeta: jsonb('participants_meta').$type<BotParticipantMeta[]>().default([]).notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export type BotSessionRecord = typeof botSessions.$inferSelect;
export type NewBotSessionRecord = typeof botSessions.$inferInsert;
