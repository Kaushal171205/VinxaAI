import { sql } from 'drizzle-orm';
import { AskResponse, AskResponseSchema, SpeakerId, resolveSpeaker } from '@wrapup/shared';
import { db } from '../db/index.js';
import { getMeetingById } from '../db/repos/meetings.js';
import { getNotes } from '../db/repos/notes.js';
import { listSegments } from '../db/repos/segments.js';
import { listSpeakersByMeeting } from '../db/repos/speakers.js';
import { replaceMeetingChunks } from '../db/repos/chunks.js';
import { LlmAdapter, createLlmAdapter } from '../llm/LlmAdapter.js';
import { chunkTranscriptSegments } from './chunker.js';
import { embedBatch, embedText } from './embeddings.js';

export interface RetrievedChunk {
  id: string;
  meetingId: string;
  meetingTitle: string;
  startMs: number;
  endMs: number;
  text: string;
  speakers: string[];
  score: number;
}

const ASK_SYSTEM_PROMPT = `You are WrapUp's meeting Q&A assistant. Answer the user's question ONLY using the provided meeting transcript chunks.
Rules:
1. NEVER guess or use outside knowledge. If the provided chunks do not clearly support an answer, return:
   { "answer": "This was not discussed in the meeting.", "citations": [], "confidence": "not_found" }
2. Every citation MUST copy the exact meetingId, meetingTitle, speaker, an integer atMs from the chunk's [mm:ss | <ms>ms] prefix, and a short verbatim quote from that chunk.
3. Keep the answer concise, direct, and accurate.
4. Return ONLY valid JSON matching:
{
  "answer": "string",
  "citations": [{ "meetingId": "string", "meetingTitle": "string", "atMs": 12000, "speaker": "string", "quote": "string" }],
  "confidence": "high" | "low" | "not_found"
}`;

/**
 * Background job: chunks a meeting's resolved segments (~250-350 tokens, 15% overlap),
 * embeds them, and persists into the pgvector chunks table.
 */
export async function indexMeetingChunks(meetingId: string): Promise<number> {
  const [meeting, segs, speakersList, notesRec] = await Promise.all([
    getMeetingById(meetingId),
    listSegments(meetingId),
    listSpeakersByMeeting(meetingId),
    getNotes(meetingId)
  ]);

  if (!meeting) return 0;

  let resolvedSegs = segs.map((s) => {
    const rawId = (s.speakerId || (s.channel === 'mic' ? 'mic:0' : 'tab:0')) as SpeakerId;
    const overrideId = (s.segmentSpeakerOverride as SpeakerId | null) ?? null;
    const resolved = resolveSpeaker(
      { speakerId: rawId, segmentSpeakerOverride: overrideId },
      speakersList
    );
    return {
      startMs: s.startMs,
      endMs: s.endMs,
      speaker: resolved.displayName,
      text: s.text
    };
  });

  if (resolvedSegs.length === 0 && notesRec) {
    const parts = [
      notesRec.summary,
      ...notesRec.keyPoints,
      ...notesRec.decisions.map((d) => `Decision: ${d.text}`),
      ...notesRec.actionItems.map((a) => `Action item (${a.owner ?? 'Unassigned'}): ${a.task}`)
    ].filter(Boolean);
    if (parts.length > 0) {
      resolvedSegs = [
        {
          startMs: 0,
          endMs: 0,
          speaker: 'Notes',
          text: parts.join(' ')
        }
      ];
    }
  }

  const windowed = resolvedSegs.length > 0 ? chunkTranscriptSegments(resolvedSegs) : [];

  const noteChunkInputs: Array<{
    startMs: number;
    endMs: number;
    text: string;
    speakers: string[];
    kind: 'notes';
  }> = [];

  if (notesRec) {
    if (notesRec.summary?.trim()) {
      noteChunkInputs.push({
        startMs: 0,
        endMs: 0,
        text: `Meeting Summary (${meeting.title}): ${notesRec.summary.trim()}`,
        speakers: ['Notes'],
        kind: 'notes'
      });
    }
    if ((notesRec.agenda ?? []).length > 0) {
      noteChunkInputs.push({
        startMs: 0,
        endMs: 0,
        text: `Agenda (${meeting.title}): ${(notesRec.agenda ?? []).join('; ')}`,
        speakers: ['Notes'],
        kind: 'notes'
      });
    }
    if ((notesRec.minutesOfMeeting ?? []).length > 0) {
      noteChunkInputs.push({
        startMs: 0,
        endMs: 0,
        text: `Minutes of Meeting (${meeting.title}): ${(notesRec.minutesOfMeeting ?? []).join(' | ')}`,
        speakers: ['Notes'],
        kind: 'notes'
      });
    }
    for (const d of notesRec.decisions ?? []) {
      noteChunkInputs.push({
        startMs: d.atMs ?? 0,
        endMs: d.atMs ?? 0,
        text: `Decision (${meeting.title}): ${d.text}${d.quote ? ` — "${d.quote}"` : ''}`,
        speakers: ['Notes'],
        kind: 'notes'
      });
    }
    for (const a of notesRec.actionItems ?? []) {
      const ownerLabel = a.owner || 'Unassigned';
      const dueLabel = a.due ? `, due ${a.due}` : '';
      noteChunkInputs.push({
        startMs: a.atMs ?? 0,
        endMs: a.atMs ?? 0,
        text: `Action item for ${ownerLabel}${dueLabel} (${meeting.title}): ${a.task}${a.quote ? ` — "${a.quote}"` : ''}`,
        speakers: [ownerLabel],
        kind: 'notes'
      });
    }
  }

  const allItems: Array<{
    meetingId: string;
    startMs: number;
    endMs: number;
    text: string;
    kind: 'transcript' | 'notes';
    speakers: string[];
  }> = [
    ...windowed.map((c) => ({
      meetingId,
      startMs: c.startMs,
      endMs: c.endMs,
      text: c.text,
      kind: 'transcript' as const,
      speakers: c.speakers
    })),
    ...noteChunkInputs.map((n) => ({
      meetingId,
      startMs: n.startMs,
      endMs: n.endMs,
      text: n.text,
      kind: n.kind,
      speakers: n.speakers
    }))
  ];

  if (allItems.length === 0) return 0;

  const embeddings = await embedBatch(allItems.map((c) => c.text));
  await replaceMeetingChunks(
    meetingId,
    allItems.map((c, idx) => ({
      meetingId,
      startMs: c.startMs,
      endMs: c.endMs,
      text: c.text,
      kind: c.kind,
      speakers: c.speakers,
      embedding: embeddings[idx]
    }))
  );

  return allItems.length;
}

/**
 * Retrieves top 8 chunks via pgvector cosine similarity fused with Postgres ts_rank keyword match.
 */
export async function retrieveRelevantChunks(params: {
  question: string;
  scope: 'meeting' | 'all';
  meetingId?: string;
  ownerTokenHash?: string;
  limit?: number;
  queryEmbedding?: number[];
}): Promise<RetrievedChunk[]> {
  const limit = params.limit ?? 8;
  const queryVec = params.queryEmbedding ?? (await embedText(params.question));
  const vecLiteral = `[${queryVec.join(',')}]`;

  const scopeFilter =
    params.scope === 'meeting' && params.meetingId
      ? sql`c.meeting_id = ${params.meetingId}::uuid`
      : params.ownerTokenHash
        ? sql`m.owner_token_hash = ${params.ownerTokenHash}`
        : sql`FALSE`;

  const rows = await db.execute(sql`
    SELECT
      c.id,
      c.meeting_id AS "meetingId",
      m.title AS "meetingTitle",
      c.start_ms AS "startMs",
      c.end_ms AS "endMs",
      c.text,
      c.speakers,
      (
        0.75 * COALESCE(1 - (c.embedding <=> ${vecLiteral}::vector), 0) +
        0.25 * LEAST(1.0, COALESCE(ts_rank(to_tsvector('english', c.text), plainto_tsquery('english', ${params.question})), 0))
      ) AS score
    FROM chunks c
    JOIN meetings m ON m.id = c.meeting_id
    WHERE ${scopeFilter}
    ORDER BY score DESC
    LIMIT ${limit}
  `);

  return (rows as unknown as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    meetingId: String(r.meetingId),
    meetingTitle: String(r.meetingTitle ?? 'Untitled Meeting'),
    startMs: Number(r.startMs ?? 0),
    endMs: Number(r.endMs ?? 0),
    text: String(r.text ?? ''),
    speakers: Array.isArray(r.speakers) ? (r.speakers as string[]) : [],
    score: Number(r.score ?? 0)
  }));
}

export async function answerFromChunks(params: {
  question: string;
  chunks: RetrievedChunk[];
  llm?: LlmAdapter;
  onDelta?: (delta: string) => void;
}): Promise<AskResponse> {
  if (params.chunks.length === 0) {
    const emptyRes: AskResponse = {
      answer: 'This was not discussed in the meeting.',
      citations: [],
      confidence: 'not_found'
    };
    params.onDelta?.(emptyRes.answer);
    return emptyRes;
  }

  const llm = params.llm ?? createLlmAdapter();
  const userPrompt = JSON.stringify({
    question: params.question,
    chunks: params.chunks.map((c) => ({
      meetingId: c.meetingId,
      meetingTitle: c.meetingTitle,
      startMs: c.startMs,
      endMs: c.endMs,
      speakers: c.speakers,
      text: c.text
    }))
  });

  const result = await llm.generateJson({
    system: ASK_SYSTEM_PROMPT,
    user: userPrompt,
    schema: AskResponseSchema,
    maxRetries: 1,
    timeoutMs: 10_000
  });

  if (params.onDelta) {
    const words = result.answer.split(/(\s+)/);
    for (const token of words) {
      params.onDelta(token);
    }
  }

  return result;
}

export async function answerQuestion(params: {
  question: string;
  scope: 'meeting' | 'all';
  meetingId?: string;
  ownerTokenHash?: string;
  queryEmbedding?: number[];
  llm?: LlmAdapter;
  onStatus?: (message: string) => void;
  onDelta?: (delta: string) => void;
}): Promise<AskResponse> {
  params.onStatus?.('Searching meeting transcript...');
  let retrieved = await retrieveRelevantChunks({
    question: params.question,
    scope: params.scope,
    meetingId: params.meetingId,
    ownerTokenHash: params.ownerTokenHash,
    queryEmbedding: params.queryEmbedding,
    limit: 8
  });

  // Lazily index if meeting(s) have segments/notes but weren't indexed yet
  if (retrieved.length === 0) {
    if (params.scope === 'meeting' && params.meetingId) {
      const count = await indexMeetingChunks(params.meetingId);
      if (count > 0) {
        retrieved = await retrieveRelevantChunks({
          question: params.question,
          scope: 'meeting',
          meetingId: params.meetingId,
          ownerTokenHash: params.ownerTokenHash,
          queryEmbedding: params.queryEmbedding,
          limit: 8
        });
      }
    } else if (params.scope === 'all' && params.ownerTokenHash) {
      const unindexed = await db.execute(sql`
        SELECT m.id
        FROM meetings m
        WHERE m.owner_token_hash = ${params.ownerTokenHash}
          AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.meeting_id = m.id)
        ORDER BY m.started_at DESC
        LIMIT 10
      `);
      const rows = unindexed as unknown as Array<{ id: string }>;
      if (rows.length > 0) {
        await Promise.all(rows.map((r) => indexMeetingChunks(String(r.id))));
        retrieved = await retrieveRelevantChunks({
          question: params.question,
          scope: 'all',
          ownerTokenHash: params.ownerTokenHash,
          queryEmbedding: params.queryEmbedding,
          limit: 8
        });
      }
    }
  }

  params.onStatus?.('Synthesizing answer with citations...');
  return answerFromChunks({
    question: params.question,
    chunks: retrieved,
    llm: params.llm,
    onDelta: params.onDelta
  });
}
