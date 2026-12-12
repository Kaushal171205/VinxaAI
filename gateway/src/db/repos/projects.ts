import crypto from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { resolveSpeaker, SpeakerId, SpeakerRecord } from '@wrapup/shared';
import { db } from '../index.js';
import { actionItems, meetings, notes, projectMembers, projects, Project, speakers } from '../schema.js';

export class ProjectConflictError extends Error {
  readonly code = 'PROJECT_NAME_TAKEN';
  constructor(message = 'A project with this name already exists.') {
    super(message);
  }
}

export interface ProjectListItem {
  id: string;
  name: string;
  description: string | null;
  colorIndex: number;
  role: 'owner' | 'member';
  accessCode: string | null;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  meetingCount: number;
  lastMeetingAt: Date | null;
  openActionItemCount: number;
}

export interface ProjectMeetingListItem {
  id: string;
  title: string;
  startedAt: Date;
  endedAt: Date | null;
  durationMinutes: number;
  status: string;
  source: 'browser' | 'bot';
  speakers: string[];
  trustSummary: { verifiedCount: number; totalCount: number };
  shareStatus: 'active' | 'expired' | 'revoked' | 'none';
  shareToken: string | null;
  decisionsCount: number;
  actionsCount: number;
}

function generateAccessCode(): string {
  const hex = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `WRP-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code
    ?? (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === '23505';
}

export async function listProjectsForOwner(
  ownerTokenHash: string,
  includeArchived = false
): Promise<{
  projects: ProjectListItem[];
  unassigned: { meetingCount: number; lastMeetingAt: Date | null; openActionItemCount: number };
}> {
  const archivedClause = includeArchived ? sql`TRUE` : sql`p.archived_at IS NULL`;

  const projRows = await db.execute(sql`
    SELECT
      p.id,
      p.name,
      p.description,
      p.color_index AS "colorIndex",
      p.access_code AS "accessCode",
      CASE WHEN p.owner_token_hash = ${ownerTokenHash} THEN 'owner' ELSE 'member' END AS "role",
      p.created_at AS "createdAt",
      p.updated_at AS "updatedAt",
      p.archived_at AS "archivedAt",
      COUNT(DISTINCT m.id)::int AS "meetingCount",
      MAX(m.started_at) AS "lastMeetingAt",
      COUNT(DISTINCT ai.id)::int AS "openActionItemCount"
    FROM projects p
    LEFT JOIN meetings m
      ON m.project_id = p.id
    LEFT JOIN action_items ai
      ON ai.meeting_id = m.id
    WHERE (
      p.owner_token_hash = ${ownerTokenHash}
      OR EXISTS (
        SELECT 1 FROM project_members pm
        WHERE pm.project_id = p.id AND pm.member_token_hash = ${ownerTokenHash}
      )
    )
      AND ${archivedClause}
    GROUP BY p.id
    ORDER BY p.updated_at DESC, p.created_at DESC
  `);

  const unassignedRows = await db.execute(sql`
    SELECT
      COUNT(DISTINCT m.id)::int AS "meetingCount",
      MAX(m.started_at) AS "lastMeetingAt",
      COUNT(DISTINCT ai.id)::int AS "openActionItemCount"
    FROM meetings m
    LEFT JOIN action_items ai
      ON ai.meeting_id = m.id
    WHERE m.owner_token_hash = ${ownerTokenHash}
      AND m.project_id IS NULL
  `);

  const uRow = (unassignedRows as unknown as Array<Record<string, unknown>>)[0] ?? {};

  return {
    projects: (projRows as unknown as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      name: String(r.name),
      description: r.description != null ? String(r.description) : null,
      colorIndex: Number(r.colorIndex ?? 0),
      role: r.role === 'owner' ? 'owner' : 'member',
      accessCode: r.role === 'owner' && r.accessCode ? String(r.accessCode) : null,
      createdAt: new Date(String(r.createdAt)),
      updatedAt: new Date(String(r.updatedAt)),
      archivedAt: r.archivedAt ? new Date(String(r.archivedAt)) : null,
      meetingCount: Number(r.meetingCount ?? 0),
      lastMeetingAt: r.lastMeetingAt ? new Date(String(r.lastMeetingAt)) : null,
      openActionItemCount: Number(r.openActionItemCount ?? 0)
    })),
    unassigned: {
      meetingCount: Number(uRow.meetingCount ?? 0),
      lastMeetingAt: uRow.lastMeetingAt ? new Date(String(uRow.lastMeetingAt)) : null,
      openActionItemCount: Number(uRow.openActionItemCount ?? 0)
    }
  };
}

export async function getProjectByIdForOwner(
  projectId: string,
  ownerTokenHash: string
): Promise<Project | null> {
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.ownerTokenHash, ownerTokenHash)))
    .limit(1);
  return row ?? null;
}

export async function getProjectAccessRole(
  projectId: string,
  callerHash: string
): Promise<{ project: Project; role: 'owner' | 'member' } | null> {
  const [proj] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!proj) return null;

  if (proj.ownerTokenHash === callerHash) {
    return { project: proj, role: 'owner' };
  }

  const [mem] = await db
    .select()
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.memberTokenHash, callerHash)
      )
    )
    .limit(1);

  return mem ? { project: proj, role: 'member' } : null;
}

export async function joinProjectByCode(
  rawCode: string,
  memberTokenHash: string
): Promise<{ project: Project; role: 'owner' | 'member' } | null> {
  const normalized = rawCode.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!normalized) return null;

  const rows = await db.execute(sql`
    SELECT * FROM projects
    WHERE replace(upper(access_code), '-', '') = ${normalized}
      AND archived_at IS NULL
    LIMIT 1
  `);
  const proj = (rows as unknown as Array<Record<string, unknown>>)[0];
  if (!proj) return null;

  const projectId = String(proj.id);
  const fullProj = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const p = fullProj[0];
  if (!p) return null;

  if (p.ownerTokenHash === memberTokenHash) {
    return { project: p, role: 'owner' };
  }

  await db
    .insert(projectMembers)
    .values({
      projectId: p.id,
      memberTokenHash,
      role: 'member'
    })
    .onConflictDoNothing();

  return { project: p, role: 'member' };
}

export async function regenerateProjectAccessCode(
  projectId: string,
  ownerTokenHash: string
): Promise<string | null> {
  const nextCode = generateAccessCode();
  const [updated] = await db
    .update(projects)
    .set({ accessCode: nextCode, updatedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.ownerTokenHash, ownerTokenHash)))
    .returning();
  return updated?.accessCode ?? null;
}

export async function createProject(params: {
  ownerTokenHash: string;
  name: string;
  description?: string | null;
  colorIndex?: number;
}): Promise<Project> {
  try {
    const [created] = await db
      .insert(projects)
      .values({
        ownerTokenHash: params.ownerTokenHash,
        name: params.name.trim(),
        description: params.description?.trim() || null,
        colorIndex: params.colorIndex ?? 0,
        accessCode: generateAccessCode()
      })
      .returning();
    return created;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ProjectConflictError();
    }
    throw err;
  }
}

export async function updateProject(
  projectId: string,
  ownerTokenHash: string,
  patch: {
    name?: string;
    description?: string | null;
    colorIndex?: number;
    archived?: boolean;
  }
): Promise<Project | null> {
  const updates: Partial<typeof projects.$inferInsert> = {
    updatedAt: new Date()
  };
  if (patch.name !== undefined) updates.name = patch.name.trim();
  if (patch.description !== undefined) updates.description = patch.description?.trim() || null;
  if (patch.colorIndex !== undefined) updates.colorIndex = patch.colorIndex;
  if (patch.archived !== undefined) updates.archivedAt = patch.archived ? new Date() : null;

  try {
    const [updated] = await db
      .update(projects)
      .set(updates)
      .where(and(eq(projects.id, projectId), eq(projects.ownerTokenHash, ownerTokenHash)))
      .returning();
    return updated ?? null;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ProjectConflictError();
    }
    throw err;
  }
}

export async function deleteProject(
  projectId: string,
  ownerTokenHash: string,
  mode: 'unassign' | 'deleteMeetings'
): Promise<boolean> {
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerTokenHash, ownerTokenHash)))
      .limit(1);

    if (!existing) return false;

    if (mode === 'deleteMeetings') {
      await tx
        .delete(meetings)
        .where(and(eq(meetings.projectId, projectId), eq(meetings.ownerTokenHash, ownerTokenHash)));
    } else {
      await tx
        .update(meetings)
        .set({ projectId: null })
        .where(and(eq(meetings.projectId, projectId), eq(meetings.ownerTokenHash, ownerTokenHash)));
    }

    await tx
      .delete(projects)
      .where(and(eq(projects.id, projectId), eq(projects.ownerTokenHash, ownerTokenHash)));

    return true;
  });
}

export async function bulkMoveMeetings(params: {
  ownerTokenHash: string;
  meetingIds: string[];
  projectId: string | null;
}): Promise<
  | { ok: true; movedCount: number; previousProjectIds: Record<string, string | null> }
  | { ok: false; reason: 'PROJECT_NOT_FOUND' | 'MEETING_NOT_FOUND' }
> {
  const uniqueIds = Array.from(new Set(params.meetingIds));
  if (uniqueIds.length === 0) {
    return { ok: true, movedCount: 0, previousProjectIds: {} };
  }

  return await db.transaction(async (tx) => {
    if (params.projectId !== null) {
      const [target] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, params.projectId),
            eq(projects.ownerTokenHash, params.ownerTokenHash),
            isNull(projects.archivedAt)
          )
        )
        .limit(1);

      if (!target) {
        return { ok: false, reason: 'PROJECT_NOT_FOUND' };
      }
    }

    const ownedRows = await tx
      .select({ id: meetings.id, projectId: meetings.projectId })
      .from(meetings)
      .where(and(inArray(meetings.id, uniqueIds), eq(meetings.ownerTokenHash, params.ownerTokenHash)));

    if (ownedRows.length !== uniqueIds.length) {
      return { ok: false, reason: 'MEETING_NOT_FOUND' };
    }

    const previousProjectIds: Record<string, string | null> = {};
    const touchedProjects = new Set<string>();
    for (const r of ownedRows) {
      previousProjectIds[r.id] = r.projectId ?? null;
      if (r.projectId) touchedProjects.add(r.projectId);
    }
    if (params.projectId) touchedProjects.add(params.projectId);

    await tx
      .update(meetings)
      .set({ projectId: params.projectId })
      .where(and(inArray(meetings.id, uniqueIds), eq(meetings.ownerTokenHash, params.ownerTokenHash)));

    if (touchedProjects.size > 0) {
      await tx
        .update(projects)
        .set({ summaryStale: true, updatedAt: new Date() })
        .where(
          and(
            inArray(projects.id, Array.from(touchedProjects)),
            eq(projects.ownerTokenHash, params.ownerTokenHash)
          )
        );
    }

    return { ok: true, movedCount: ownedRows.length, previousProjectIds };
  });
}

export async function listProjectMeetings(params: {
  ownerTokenHash: string;
  projectId: string | 'unassigned';
  sort?: 'recent' | 'oldest' | 'title';
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: ProjectMeetingListItem[]; total: number }> {
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 100);
  const offset = Math.max(params.offset ?? 0, 0);

  const whereProject =
    params.projectId === 'unassigned'
      ? sql`m.owner_token_hash = ${params.ownerTokenHash} AND m.project_id IS NULL`
      : sql`m.project_id = ${params.projectId}::uuid`;

  const searchClause = params.q?.trim()
    ? sql`AND m.title ILIKE ${`%${params.q.trim()}%`}`
    : sql``;

  const orderClause =
    params.sort === 'oldest'
      ? sql`m.started_at ASC`
      : params.sort === 'title'
        ? sql`lower(m.title) ASC, m.started_at DESC`
        : sql`m.started_at DESC`;

  const countRows = await db.execute(sql`
    SELECT COUNT(*)::int AS total
    FROM meetings m
    WHERE ${whereProject}
      ${searchClause}
  `);
  const total = Number((countRows as unknown as Array<Record<string, unknown>>)[0]?.total ?? 0);

  const meetingRows = await db.execute(sql`
    SELECT
      m.id,
      m.title,
      m.started_at AS "startedAt",
      m.ended_at AS "endedAt",
      m.status,
      m.source,
      m.share_token AS "shareToken",
      m.share_expires_at AS "shareExpiresAt",
      n.json AS "notesJson"
    FROM meetings m
    LEFT JOIN notes n ON n.meeting_id = m.id
    WHERE ${whereProject}
      ${searchClause}
    ORDER BY ${orderClause}
    LIMIT ${limit}
    OFFSET ${offset}
  `);

  const rows = meetingRows as unknown as Array<Record<string, unknown>>;
  const meetingIds = rows.map((r) => String(r.id));

  const speakerRows =
    meetingIds.length > 0
      ? await db.select().from(speakers).where(inArray(speakers.meetingId, meetingIds))
      : [];

  const speakersByMeeting = new Map<string, SpeakerRecord[]>();
  for (const s of speakerRows) {
    const list = speakersByMeeting.get(s.meetingId) ?? [];
    list.push({
      id: s.id as SpeakerId,
      firstSeenMs: s.firstSeenMs,
      color: String(s.colorIndex),
      displayName: s.displayName,
      aliasOf: (s.aliasOf as SpeakerId | null) ?? null
    });
    speakersByMeeting.set(s.meetingId, list);
  }

  const now = Date.now();
  const items: ProjectMeetingListItem[] = rows.map((r) => {
    const id = String(r.id);
    const startedAt = new Date(String(r.startedAt));
    const endedAt = r.endedAt ? new Date(String(r.endedAt)) : null;
    const durationMinutes =
      endedAt && endedAt.getTime() > startedAt.getTime()
        ? Math.max(1, Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000))
        : 0;

    const spkList = speakersByMeeting.get(id) ?? [];
    const canonicalNames = spkList
      .filter((s) => !s.aliasOf)
      .map((s) => resolveSpeaker({ speakerId: s.id }, spkList).displayName);

    const nJson = r.notesJson as
      | {
          decisions?: unknown[];
          actionItems?: unknown[];
          verifiedCount?: number;
          totalCount?: number;
        }
      | null
      | undefined;

    const decisionsCount = Array.isArray(nJson?.decisions) ? nJson.decisions.length : 0;
    const actionsCount = Array.isArray(nJson?.actionItems) ? nJson.actionItems.length : 0;
    const totalCount = nJson?.totalCount ?? decisionsCount + actionsCount;
    const verifiedCount = nJson?.verifiedCount ?? totalCount;

    const shareToken = r.shareToken ? String(r.shareToken) : null;
    const expiresAt = r.shareExpiresAt ? new Date(String(r.shareExpiresAt)) : null;
    let shareStatus: 'active' | 'expired' | 'revoked' | 'none' = 'none';
    if (shareToken) {
      shareStatus = expiresAt && expiresAt.getTime() <= now ? 'expired' : 'active';
    } else if (r.status === 'completed') {
      shareStatus = 'revoked';
    }

    return {
      id,
      title: String(r.title ?? 'Untitled Meeting'),
      startedAt,
      endedAt,
      durationMinutes,
      status: String(r.status ?? 'recording'),
      source: r.source === 'bot' ? 'bot' : 'browser',
      speakers: canonicalNames,
      trustSummary: { verifiedCount, totalCount },
      shareStatus,
      shareToken,
      decisionsCount,
      actionsCount
    };
  });

  return { items, total };
}

export async function verifyWorkspaceKeyExists(candidateHash: string): Promise<boolean> {
  const rows = await db.execute(sql`
    SELECT owner_token_hash AS hash FROM meetings WHERE owner_token_hash = ${candidateHash}
    UNION
    SELECT owner_token_hash AS hash FROM projects WHERE owner_token_hash = ${candidateHash}
    LIMIT 1
  `);
  const row = (rows as unknown as Array<{ hash?: string }>)[0];
  if (!row?.hash) return false;

  const expectedBuf = Buffer.from(row.hash, 'hex');
  const providedBuf = Buffer.from(candidateHash, 'hex');
  return (
    expectedBuf.length === providedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, providedBuf)
  );
}
