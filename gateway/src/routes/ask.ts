import crypto from 'node:crypto';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { meetings } from '../db/schema.js';
import { getMeetingById, getMeetingByShareToken } from '../db/repos/meetings.js';
import { answerQuestion } from '../rag/askService.js';
import { embedText } from '../rag/embeddings.js';
import { checkRegistryRateLimit, extractOwnerToken, requireOwnerToken } from './auth.js';

const AskBodySchema = z.object({
  question: z.string().trim().min(2).max(500),
  scope: z.enum(['meeting', 'all']).default('meeting'),
  meetingId: z.string().uuid().optional()
});

const PublicAskBodySchema = z.object({
  question: z.string().trim().min(2).max(500)
});

const TogglePublicAskSchema = z.object({
  allowPublicAsk: z.boolean()
});

function wantsStream(req: FastifyRequest): boolean {
  const accept = req.headers.accept ?? '';
  const query = req.query as Record<string, string | undefined> | undefined;
  return query?.stream === '1' || query?.stream === 'true' || accept.includes('text/event-stream');
}

async function handleAskStreamOrJson(
  req: FastifyRequest,
  reply: FastifyReply,
  params: {
    question: string;
    scope: 'meeting' | 'all';
    meetingId?: string;
    ownerTokenHash?: string;
    queryEmbedding?: number[];
  }
) {
  if (!wantsStream(req)) {
    const result = await answerQuestion(params);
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
    const result = await answerQuestion({
      ...params,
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
}

export async function registerAskRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * POST /ask
   * Owner-authenticated RAG Q&A across a single meeting or all owner meetings.
   */
  fastify.post('/ask', async (req, reply) => {
    if (!checkRegistryRateLimit(`ask:${req.ip || '127.0.0.1'}`, 60)) {
      return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
    }

    const ownerToken = extractOwnerToken(req);
    if (!ownerToken) {
      return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Owner token is required.' });
    }

    const parsed = AskBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid question payload.' });
    }

    const { question, scope, meetingId } = parsed.data;
    const ownerTokenHash = crypto.createHash('sha256').update(ownerToken).digest('hex');

    // Start embedding in parallel with ownership check to keep latency < 3s
    const embeddingPromise = embedText(question);

    if (scope === 'meeting') {
      if (!meetingId) {
        return reply.status(400).send({ code: 'MISSING_MEETING_ID', message: 'meetingId is required for meeting scope.' });
      }
      const meeting = await getMeetingById(meetingId);
      if (!meeting) {
        return reply.status(404).send({ code: 'MEETING_NOT_FOUND', message: 'Meeting not found.' });
      }
      if (meeting.ownerTokenHash !== ownerTokenHash) {
        return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Invalid owner token.' });
      }
    }

    const queryEmbedding = await embeddingPromise;

    return handleAskStreamOrJson(req, reply, {
      question,
      scope,
      meetingId,
      ownerTokenHash,
      queryEmbedding
    });
  });

  /**
   * POST /meetings/:id/share/public-ask
   * Owner toggle enabling/disabling read-only Ask on /n/[token] (default off).
   */
  fastify.post<{
    Params: { id: string };
    Body: { allowPublicAsk?: boolean };
  }>('/meetings/:id/share/public-ask', async (req, reply) => {
    if (!(await requireOwnerToken(req, reply))) return;
    const parsed = TogglePublicAskSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ code: 'INVALID_BODY', message: 'Expected { allowPublicAsk: boolean }' });
    }
    await db
      .update(meetings)
      .set({ allowPublicAsk: parsed.data.allowPublicAsk })
      .where(eq(meetings.id, req.params.id));

    return reply.send({ allowPublicAsk: parsed.data.allowPublicAsk });
  });

  /**
   * POST /public/notes/:token/ask
   * Read-only public Ask endpoint; enabled ONLY if owner turned on allowPublicAsk.
   */
  fastify.post<{ Params: { token: string } }>(
    '/public/notes/:token/ask',
    async (req, reply) => {
      if (!checkRegistryRateLimit(`pubask:${req.ip || '127.0.0.1'}`, 30)) {
        return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
      }

      const meeting = await getMeetingByShareToken(req.params.token);
      if (!meeting) {
        return reply.status(404).send({ code: 'SHARE_NOT_FOUND', message: 'Shared meeting not found.' });
      }
      if (!meeting.allowPublicAsk) {
        return reply.status(403).send({ code: 'PUBLIC_ASK_DISABLED', message: 'Viewer Q&A is disabled for this meeting.' });
      }

      const parsed = PublicAskBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send({ code: 'INVALID_BODY', message: 'Invalid question payload.' });
      }

      return handleAskStreamOrJson(req, reply, {
        question: parsed.data.question,
        scope: 'meeting',
        meetingId: meeting.id
      });
    }
  );
}
