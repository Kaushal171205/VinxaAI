import crypto from 'node:crypto';
import { FastifyReply, FastifyRequest } from 'fastify';
import { getMeetingById } from '../db/repos/meetings.js';

const ipMutationMap = new Map<string, number[]>();

export function checkRegistryRateLimit(ip: string, maxPerMin = 120): boolean {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const recent = (ipMutationMap.get(ip) || []).filter((t) => t > now - windowMs);
  if (recent.length >= maxPerMin) {
    return false;
  }
  recent.push(now);
  ipMutationMap.set(ip, recent);
  return true;
}

export function extractOwnerToken(req: FastifyRequest): string | null {
  const headerToken = req.headers['x-owner-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body.ownerToken === 'string' && body.ownerToken.trim()) {
    return body.ownerToken.trim();
  }
  return null;
}

export async function requireOwnerToken(
  req: FastifyRequest<{ Params: { id: string } }>,
  reply: FastifyReply
): Promise<boolean> {
  if (!checkRegistryRateLimit(req.ip || '127.0.0.1')) {
    reply.status(429).send({
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests. Please slow down.'
    });
    return false;
  }

  const meetingId = req.params.id;
  const ownerToken = extractOwnerToken(req);
  if (!ownerToken) {
    reply.status(401).send({
      code: 'UNAUTHORIZED',
      message: 'Owner token is required.'
    });
    return false;
  }

  const meeting = await getMeetingById(meetingId);
  if (!meeting) {
    reply.status(404).send({
      code: 'MEETING_NOT_FOUND',
      message: 'Meeting not found.'
    });
    return false;
  }

  const providedHash = crypto.createHash('sha256').update(ownerToken).digest('hex');
  const expectedBuf = Buffer.from(meeting.ownerTokenHash, 'hex');
  const providedBuf = Buffer.from(providedHash, 'hex');
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    reply.status(401).send({
      code: 'UNAUTHORIZED',
      message: 'Invalid owner token.'
    });
    return false;
  }

  return true;
}
