import { inArray, sql } from 'drizzle-orm';
import { resolveSpeaker, SpeakerId, SpeakerRecord } from '@wrapup/shared';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { notes, segments, speakers } from '../db/schema.js';
import { tokenizeForEvidence } from '../notes/evidenceCheck.js';
import { embedText } from './embeddings.js';
import { indexMeetingChunks } from './askService.js';

export interface AuthorizedMeeting {
  id: string;
  title: string;
  startedAt: Date;
}

export interface ProjectCitation {
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  speaker: string;
  atMs: number;
  quote: string;
}

export interface ProjectChunk {
  id: string;
  meetingId: string;
  meetingTitle: string;
  meetingDate: string;
  startMs: number;
  endMs: number;
  kind: 'transcript' | 'notes';
  text: string;
  speakers: string[];
  rrfScore: number;
}

export async function getAuthorizedProjectMeetings(
  projectId: string,
  callerHash: string
): Promise<AuthorizedMeeting[]> {
  const rows = await db.execute(sql`
    SELECT m.id, m.title, m.started_at AS "startedAt"
    FROM meetings m
    WHERE m.project_id = ${projectId}::uuid
      AND (
        m.owner_token_hash = ${callerHash}
        OR EXISTS (
          SELECT 1 FROM project_members pm
          WHERE pm.project_id = m.project_id
            AND pm.member_token_hash = ${callerHash}
        )
      )
    ORDER BY m.started_at ASC
  `);
  return (rows as unknown as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    title: String(r.title ?? 'Untitled Meeting'),
    startedAt: new Date(String(r.startedAt))
  }));
}

export async function ensureProjectMeetingsIndexed(meetingIds: string[]): Promise<void> {
  if (meetingIds.length === 0) return;
  const unindexed = await db.execute(sql`
    SELECT m.id
    FROM meetings m
    WHERE m.id IN (${sql.join(meetingIds.map((id) => sql`${id}::uuid`), sql`, `)})
      AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.meeting_id = m.id)
    LIMIT 15
  `);
  const rows = unindexed as unknown as Array<{ id: string }>;
  if (rows.length > 0) {
    await Promise.all(rows.map((r) => indexMeetingChunks(String(r.id))));
  }
}

export async function retrieveProjectChunksHybrid(params: {
  query: string;
  meetings: AuthorizedMeeting[];
  meetingTitleHint?: string | null;
  forceAnn?: boolean;
  queryEmbedding?: number[];
}): Promise<{ chunks: ProjectChunk[]; usedExact: boolean; chunkCount: number }> {
  const meetingIds = params.meetings.map((m) => m.id);
  if (meetingIds.length === 0) return { chunks: [], usedExact: true, chunkCount: 0 };

  const countRows = await db.execute(sql`
    SELECT COUNT(*)::int AS cnt
    FROM chunks c
    WHERE c.meeting_id IN (${sql.join(meetingIds.map((id) => sql`${id}::uuid`), sql`, `)})
  `);
  const chunkCount = Number((countRows as unknown as Array<{ cnt?: number }>)[0]?.cnt ?? 0);
  if (chunkCount === 0) return { chunks: [], usedExact: true, chunkCount: 0 };

  const queryVec = params.queryEmbedding ?? (await embedText(params.query));
  const vecLiteral = `[${queryVec.join(',')}]`;
  const useExact = !params.forceAnn && chunkCount <= config.VECTOR_EXACT_THRESHOLD;

  const runSearch = async (txDb: typeof db) => {
    const idListSql = sql.join(meetingIds.map((id) => sql`${id}::uuid`), sql`, `);
    const vecRows = await txDb.execute(sql`
      SELECT c.id, c.meeting_id AS "meetingId", m.title AS "meetingTitle", m.started_at AS "startedAt",
             c.start_ms AS "startMs", c.end_ms AS "endMs", c.kind, c.text, c.speakers,
             (1 - (c.embedding <=> ${vecLiteral}::vector)) AS sim
      FROM chunks c
      JOIN meetings m ON m.id = c.meeting_id
      WHERE c.meeting_id IN (${idListSql}) AND c.embedding IS NOT NULL
      ORDER BY c.embedding <=> ${vecLiteral}::vector ASC
      LIMIT 12
    `);
    const ftsRows = await txDb.execute(sql`
      SELECT c.id, c.meeting_id AS "meetingId", m.title AS "meetingTitle", m.started_at AS "startedAt",
             c.start_ms AS "startMs", c.end_ms AS "endMs", c.kind, c.text, c.speakers,
             ts_rank(to_tsvector('english', c.text), plainto_tsquery('english', ${params.query})) AS rank
      FROM chunks c
      JOIN meetings m ON m.id = c.meeting_id
      WHERE c.meeting_id IN (${idListSql})
        AND to_tsvector('english', c.text) @@ plainto_tsquery('english', ${params.query})
      ORDER BY rank DESC
      LIMIT 12
    `);
    return {
      vec: vecRows as unknown as Array<Record<string, unknown>>,
      fts: ftsRows as unknown as Array<Record<string, unknown>>
    };
  };

  const { vec, fts } = useExact
    ? await db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL enable_indexscan = off`);
        return runSearch(tx as unknown as typeof db);
      })
    : await runSearch(db);

  // RRF fusion (k = 60)
  const map = new Map<string, ProjectChunk>();
  const addRank = (rows: Array<Record<string, unknown>>) => {
    rows.forEach((r, idx) => {
      const id = String(r.id);
      const rrf = 1 / (60 + idx + 1);
      const existing = map.get(id);
      if (existing) {
        existing.rrfScore += rrf;
      } else {
        map.set(id, {
          id,
          meetingId: String(r.meetingId),
          meetingTitle: String(r.meetingTitle ?? 'Untitled Meeting'),
          meetingDate: new Date(String(r.startedAt)).toISOString().slice(0, 10),
          startMs: Number(r.startMs ?? 0),
          endMs: Number(r.endMs ?? 0),
          kind: r.kind === 'notes' ? 'notes' : 'transcript',
          text: String(r.text ?? ''),
          speakers: Array.isArray(r.speakers) ? (r.speakers as string[]) : [],
          rrfScore: rrf
        });
      }
    });
  };
  addRank(vec);
  addRank(fts);

  // Sort by RRF score descending, then diversify (max 4 chunks/meeting unless named)
  const sorted = Array.from(map.values()).sort((a, b) => b.rrfScore - a.rrfScore);
  const hintLower = params.meetingTitleHint?.trim().toLowerCase() || '';
  const perMeeting = new Map<string, number>();
  const diversified: ProjectChunk[] = [];

  for (const chunk of sorted) {
    const isNamed = hintLower && chunk.meetingTitle.toLowerCase().includes(hintLower);
    const count = perMeeting.get(chunk.meetingId) ?? 0;
    if (!isNamed && count >= 4) continue;
    perMeeting.set(chunk.meetingId, count + 1);
    diversified.push(chunk);
    if (diversified.length >= 12) break;
  }

  return { chunks: diversified, usedExact: useExact, chunkCount };
}

export async function queryStructuredProjectItems(params: {
  kind: 'list_action_items' | 'list_decisions';
  meetings: AuthorizedMeeting[];
  personFilter?: string | null;
}): Promise<{ answer: string; citations: ProjectCitation[] }> {
  const meetingIds = params.meetings.map((m) => m.id);
  if (meetingIds.length === 0) return { answer: 'No meetings in this project yet.', citations: [] };

  const [noteRows, speakerRows] = await Promise.all([
    db.select().from(notes).where(inArray(notes.meetingId, meetingIds)),
    db.select().from(speakers).where(inArray(speakers.meetingId, meetingIds))
  ]);

  const meetingMap = new Map(params.meetings.map((m) => [m.id, m]));
  const spkMap = new Map<string, SpeakerRecord[]>();
  for (const s of speakerRows) {
    const list = spkMap.get(s.meetingId) ?? [];
    list.push({
      id: s.id as SpeakerId,
      firstSeenMs: s.firstSeenMs,
      color: String(s.colorIndex),
      displayName: s.displayName,
      aliasOf: (s.aliasOf as SpeakerId | null) ?? null
    });
    spkMap.set(s.meetingId, list);
  }

  const personLower = params.personFilter?.trim().toLowerCase() || '';
  const rows: string[] = [];
  const citations: ProjectCitation[] = [];

  for (const nr of noteRows) {
    const m = meetingMap.get(nr.meetingId);
    if (!m) continue;
    const dateStr = m.startedAt.toISOString().slice(0, 10);
    const mSpeakers = spkMap.get(m.id) ?? [];

    if (params.kind === 'list_action_items') {
      for (const a of nr.json.actionItems ?? []) {
        const resolvedOwner = a.ownerSpeakerId
          ? resolveSpeaker({ speakerId: a.ownerSpeakerId as SpeakerId }, mSpeakers).displayName
          : a.owner || 'Unassigned';
        if (personLower && !resolvedOwner.toLowerCase().includes(personLower)) continue;
        const mm = String(Math.floor((a.atMs ?? 0) / 60000)).padStart(2, '0');
        const ss = String(Math.floor(((a.atMs ?? 0) % 60000) / 1000)).padStart(2, '0');
        rows.push(`| ${m.title} | ${dateStr} | ${mm}:${ss} | ${resolvedOwner} | ${a.task} | ${a.due || 'No date stated'} |`);
        citations.push({
          meetingId: m.id,
          meetingTitle: m.title,
          meetingDate: dateStr,
          speaker: resolvedOwner,
          atMs: a.atMs ?? 0,
          quote: a.quote || a.task
        });
      }
    } else {
      for (const d of nr.json.decisions ?? []) {
        const mm = String(Math.floor((d.atMs ?? 0) / 60000)).padStart(2, '0');
        const ss = String(Math.floor(((d.atMs ?? 0) % 60000) / 1000)).padStart(2, '0');
        rows.push(`| ${m.title} | ${dateStr} | ${mm}:${ss} | ${d.text} |`);
        citations.push({
          meetingId: m.id,
          meetingTitle: m.title,
          meetingDate: dateStr,
          speaker: 'Decision',
          atMs: d.atMs ?? 0,
          quote: d.quote || d.text
        });
      }
    }
  }

  if (rows.length === 0) {
    return {
      answer: personLower
        ? `No ${params.kind === 'list_action_items' ? 'action items' : 'decisions'} found for ${params.personFilter} in this project.`
        : `No ${params.kind === 'list_action_items' ? 'action items' : 'decisions'} recorded in this project.`,
      citations: []
    };
  }

  const header =
    params.kind === 'list_action_items'
      ? '| Meeting | Date | Time | Owner | Action Item | Due |\n|---|---|---|---|---|---|'
      : '| Meeting | Date | Time | Decision |\n|---|---|---|---|';

  return { answer: `${header}\n${rows.join('\n')}`, citations };
}

export async function verifyProjectCitations(
  citations: ProjectCitation[],
  authorizedMeetings: AuthorizedMeeting[]
): Promise<ProjectCitation[]> {
  if (citations.length === 0) return [];
  const authSet = new Map(authorizedMeetings.map((m) => [m.id, m]));
  const citedMeetingIds = Array.from(
    new Set(citations.map((c) => c.meetingId).filter((id) => authSet.has(id)))
  );
  if (citedMeetingIds.length === 0) return [];

  const [segRows, noteRows] = await Promise.all([
    db.select().from(segments).where(inArray(segments.meetingId, citedMeetingIds)),
    db.select().from(notes).where(inArray(notes.meetingId, citedMeetingIds))
  ]);

  const textByMeeting = new Map<string, string[]>();
  for (const s of segRows) {
    const arr = textByMeeting.get(s.meetingId) ?? [];
    arr.push(s.text);
    textByMeeting.set(s.meetingId, arr);
  }
  for (const n of noteRows) {
    const arr = textByMeeting.get(n.meetingId) ?? [];
    arr.push(n.json.summary);
    for (const d of n.json.decisions ?? []) arr.push(`${d.text} ${d.quote}`);
    for (const a of n.json.actionItems ?? []) arr.push(`${a.task} ${a.quote}`);
    textByMeeting.set(n.meetingId, arr);
  }

  const verified: ProjectCitation[] = [];
  for (const cit of citations) {
    const m = authSet.get(cit.meetingId);
    if (!m) continue;
    const qTokens = tokenizeForEvidence(cit.quote);
    if (qTokens.length === 0) continue;

    const corpus = textByMeeting.get(cit.meetingId) ?? [];
    let matched = false;
    for (const line of corpus) {
      const lSet = new Set(tokenizeForEvidence(line));
      let hits = 0;
      for (const t of qTokens) if (lSet.has(t)) hits++;
      if (hits / qTokens.length >= 0.8) {
        matched = true;
        break;
      }
    }
    if (matched) {
      verified.push({
        ...cit,
        meetingTitle: m.title,
        meetingDate: m.startedAt.toISOString().slice(0, 10)
      });
    }
  }

  return verified;
}
