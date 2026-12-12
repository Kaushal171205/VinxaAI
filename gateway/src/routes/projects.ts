import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  bulkMoveMeetings,
  createProject,
  deleteProject,
  getProjectAccessRole,
  getProjectByIdForOwner,
  joinProjectByCode,
  listProjectMeetings,
  listProjectsForOwner,
  ProjectConflictError,
  regenerateProjectAccessCode,
  updateProject,
  verifyWorkspaceKeyExists
} from '../db/repos/projects.js';
import {
  checkRegistryRateLimit,
  extractOwnerToken,
  hashOwnerToken,
  isValidOwnerTokenFormat,
  mintOwnerToken,
  requireWorkspaceOwner,
  setOwnerCookie
} from './auth.js';
import { answerProjectQuestion } from '../rag/projectAskService.js';

const UuidSchema = z.string().uuid();

const CreateProjectSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(300).nullable().optional(),
  colorIndex: z.number().int().min(0).max(7).optional()
});

const UpdateProjectSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(300).nullable().optional(),
  colorIndex: z.number().int().min(0).max(7).optional(),
  archived: z.boolean().optional()
});

const MoveMeetingsSchema = z.object({
  meetingIds: z.array(z.string().uuid()).min(1).max(50),
  projectId: z.string().uuid().nullable()
});

const RestoreWorkspaceSchema = z.object({
  key: z.string().trim()
});

const JoinProjectSchema = z.object({
  code: z.string().trim().min(4).max(32)
});

const ProjectAskBodySchema = z.object({
  question: z.string().trim().min(2).max(500),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(2000)
      })
    )
    .max(8)
    .optional()
});

export async function registerProjectRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * GET /workspace/key
   * Owner-authenticated endpoint returning the workspace key for reveal/copy.
   */
  fastify.get('/workspace/key', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    reply.header('Cache-Control', 'no-store');
    return reply.send({ key: auth.ownerToken });
  });

  /**
   * POST /workspace/restore
   * Validates workspace key (constant-time hash comparison), rate-limited per IP,
   * returns generic identical error on any failure, and sets httpOnly cookie on success.
   */
  fastify.post('/workspace/restore', async (req, reply) => {
    if (!checkRegistryRateLimit(`restore:${req.ip || '127.0.0.1'}`, 10)) {
      return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
    }

    const parsed = RestoreWorkspaceSchema.safeParse(req.body ?? {});
    const candidate = parsed.success ? parsed.data.key : '';
    if (!isValidOwnerTokenFormat(candidate)) {
      return reply.status(401).send({
        code: 'INVALID_WORKSPACE_KEY',
        message: 'Invalid workspace key.'
      });
    }

    const candidateHash = hashOwnerToken(candidate);
    const exists = await verifyWorkspaceKeyExists(candidateHash);
    if (!exists) {
      return reply.status(401).send({
        code: 'INVALID_WORKSPACE_KEY',
        message: 'Invalid workspace key.'
      });
    }

    setOwnerCookie(reply, candidate);
    reply.header('Cache-Control', 'no-store');
    return reply.send({ restored: true });
  });

  /**
   * GET /projects
   */
  fastify.get('/projects', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    const q = req.query as { includeArchived?: string } | undefined;
    const includeArchived = q?.includeArchived === 'true' || q?.includeArchived === '1';

    const data = await listProjectsForOwner(auth.ownerTokenHash, includeArchived);
    return reply.send(data);
  });

  /**
   * POST /projects
   */
  fastify.post('/projects', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    const parsed = CreateProjectSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid project payload.' });
    }

    try {
      const created = await createProject({
        ownerTokenHash: auth.ownerTokenHash,
        name: parsed.data.name,
        description: parsed.data.description,
        colorIndex: parsed.data.colorIndex
      });
      return reply.status(201).send(created);
    } catch (err) {
      if (err instanceof ProjectConflictError) {
        return reply.status(409).send({ code: 'PROJECT_NAME_TAKEN', message: err.message });
      }
      throw err;
    }
  });

  /**
   * POST /projects/move
   * Bulk move (max 50), atomic, rejects foreign meeting/project IDs with 404.
   */
  fastify.post('/projects/move', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    const parsed = MoveMeetingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid move payload.' });
    }

    const result = await bulkMoveMeetings({
      ownerTokenHash: auth.ownerTokenHash,
      meetingIds: parsed.data.meetingIds,
      projectId: parsed.data.projectId
    });

    if (!result.ok) {
      return reply.status(404).send({ code: 'NOT_FOUND', message: 'Resource not found.' });
    }

    return reply.send({
      movedCount: result.movedCount,
      previousProjectIds: result.previousProjectIds
    });
  });

  /**
   * POST /projects/join
   * Join a project using its access code. Mints a workspace token cookie if caller has none.
   */
  fastify.post('/projects/join', async (req, reply) => {
    if (!checkRegistryRateLimit(`join:${req.ip || '127.0.0.1'}`, 20)) {
      return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
    }

    const parsed = JoinProjectSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Valid access code is required.' });
    }

    const incoming = extractOwnerToken(req);
    const callerToken =
      incoming && isValidOwnerTokenFormat(incoming) ? incoming : mintOwnerToken();
    const callerHash = hashOwnerToken(callerToken);

    const joined = await joinProjectByCode(parsed.data.code, callerHash);
    if (!joined) {
      return reply.status(404).send({
        code: 'INVALID_ACCESS_CODE',
        message: 'Invalid or expired project access code.'
      });
    }

    setOwnerCookie(reply, callerToken);
    return reply.send({
      joined: true,
      role: joined.role,
      project: {
        id: joined.project.id,
        name: joined.project.name,
        description: joined.project.description,
        colorIndex: joined.project.colorIndex
      }
    });
  });

  /**
   * POST /projects/:id/access-code/regenerate
   * Owner-only: rotates the project access code.
   */
  fastify.post<{ Params: { id: string } }>('/projects/:id/access-code/regenerate', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!UuidSchema.safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    const accessCode = await regenerateProjectAccessCode(req.params.id, auth.ownerTokenHash);
    if (!accessCode) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    return reply.send({ accessCode });
  });

  /**
   * GET /projects/:id
   */
  fastify.get<{ Params: { id: string } }>('/projects/:id', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!UuidSchema.safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    const access = await getProjectAccessRole(req.params.id, auth.ownerTokenHash);
    if (!access) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    const all = await listProjectsForOwner(auth.ownerTokenHash, true);
    const stats = all.projects.find((p) => p.id === access.project.id);

    return reply.send({
      ...access.project,
      accessCode: access.role === 'owner' ? access.project.accessCode : null,
      role: access.role,
      meetingCount: stats?.meetingCount ?? 0,
      lastMeetingAt: stats?.lastMeetingAt ?? null,
      openActionItemCount: stats?.openActionItemCount ?? 0
    });
  });

  /**
   * PATCH /projects/:id
   */
  fastify.patch<{ Params: { id: string } }>('/projects/:id', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!UuidSchema.safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    const parsed = UpdateProjectSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid update payload.' });
    }

    try {
      const updated = await updateProject(req.params.id, auth.ownerTokenHash, parsed.data);
      if (!updated) {
        return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      return reply.send(updated);
    } catch (err) {
      if (err instanceof ProjectConflictError) {
        return reply.status(409).send({ code: 'PROJECT_NAME_TAKEN', message: err.message });
      }
      throw err;
    }
  });

  /**
   * DELETE /projects/:id?mode=unassign|deleteMeetings
   */
  fastify.delete<{ Params: { id: string } }>('/projects/:id', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!UuidSchema.safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    const q = req.query as { mode?: string } | undefined;
    const mode = q?.mode === 'deleteMeetings' ? 'deleteMeetings' : 'unassign';

    const deleted = await deleteProject(req.params.id, auth.ownerTokenHash, mode);
    if (!deleted) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    return reply.send({ deleted: true, mode });
  });

  /**
   * GET /projects/:id/meetings?sort=&q=&limit=&offset=
   * Supports :id = uuid OR 'unassigned'
   */
  fastify.get<{ Params: { id: string } }>('/projects/:id/meetings', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    const rawId = req.params.id;
    let targetId: string | 'unassigned' = 'unassigned';
    if (rawId !== 'unassigned') {
      if (!UuidSchema.safeParse(rawId).success) {
        return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      const access = await getProjectAccessRole(rawId, auth.ownerTokenHash);
      if (!access) {
        return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      targetId = access.project.id;
    }

    const q = req.query as { sort?: string; q?: string; limit?: string; offset?: string } | undefined;
    const sort = q?.sort === 'oldest' || q?.sort === 'title' ? q.sort : 'recent';
    const limit = q?.limit ? Number.parseInt(q.limit, 10) : 50;
    const offset = q?.offset ? Number.parseInt(q.offset, 10) : 0;

    const data = await listProjectMeetings({
      ownerTokenHash: auth.ownerTokenHash,
      projectId: targetId,
      sort,
      q: q?.q,
      limit: Number.isFinite(limit) ? limit : 50,
      offset: Number.isFinite(offset) ? offset : 0
    });
    return reply.send(data);
  });

  /**
   * POST /projects/:id/ask
   * Owner/Member-authenticated project-wide RAG Q&A (SSE streaming or JSON).
   */
  fastify.post<{ Params: { id: string } }>('/projects/:id/ask', async (req, reply) => {
    const auth = await requireWorkspaceOwner(req, reply);
    if (!auth) return;

    if (!checkRegistryRateLimit(`project-ask:${auth.ownerTokenHash}`, 40)) {
      return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
    }

    if (!UuidSchema.safeParse(req.params.id).success) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    const access = await getProjectAccessRole(req.params.id, auth.ownerTokenHash);
    if (!access) {
      return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }
    const project = access.project;

    const parsed = ProjectAskBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid question payload.' });
    }

    const accept = req.headers.accept ?? '';
    const query = req.query as Record<string, string | undefined> | undefined;
    const isStream = query?.stream === '1' || query?.stream === 'true' || accept.includes('text/event-stream');

    if (!isStream) {
      const result = await answerProjectQuestion({
        projectId: project.id,
        ownerTokenHash: auth.ownerTokenHash,
        question: parsed.data.question,
        history: parsed.data.history
      });
      return reply.send(result);
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Allow-Credentials': 'true'
    });

    const sendEvent = (payload: unknown) => {
      reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const result = await answerProjectQuestion({
        projectId: project.id,
        ownerTokenHash: auth.ownerTokenHash,
        question: parsed.data.question,
        history: parsed.data.history,
        onStatus: (message) => sendEvent({ type: 'status', message }),
        onDelta: (delta) => sendEvent({ type: 'delta', delta })
      });
      sendEvent({ type: 'done', result });
    } catch (err) {
      sendEvent({ type: 'error', message: (err as Error).message });
    } finally {
      reply.raw.end();
    }
    return reply;
  });
}
