import crypto from 'node:crypto';
import { FastifyReply, FastifyRequest } from 'fastify';
import { getMeetingById } from '../db/repos/meetings.js';

const ipMutationMap = new Map<string, number[]>();

export const OWNER_TOKEN_REGEX = /^own_[0-9a-f]{32}$/;

export function isValidOwnerTokenFormat(token: string): boolean {
  return OWNER_TOKEN_REGEX.test(token);
}

export function mintOwnerToken(): string {
  return `own_${crypto.randomBytes(16).toString('hex')}`;
}

export function hashOwnerToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function setOwnerCookie(reply: FastifyReply, token: string): void {
  const isProd = process.env.NODE_ENV === 'production';
  const sameSite = isProd ? 'None' : 'Lax';
  const secure = isProd ? '; Secure' : '';
  reply.header(
    'Set-Cookie',
    `wrapup_owner_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=31536000${secure}`
  );
}

export async function requireWorkspaceOwner(
  req: FastifyRequest,
  reply: FastifyReply
): Promise<{ ownerToken: string; ownerTokenHash: string } | null> {
  if (!checkRegistryRateLimit(req.ip || '127.0.0.1')) {
    reply.status(429).send({
      code: 'RATE_LIMIT_EXCEEDED',
      message: 'Too many requests. Please slow down.'
    });
    return null;
  }

  const ownerToken = extractOwnerToken(req);
  if (!ownerToken) {
    reply.status(401).send({
      code: 'UNAUTHORIZED',
      message: 'Owner token is required.'
    });
    return null;
  }

  return {
    ownerToken,
    ownerTokenHash: hashOwnerToken(ownerToken)
  };
}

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
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader === 'string') {
    for (const part of cookieHeader.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'wrapup_owner_token' && rest.length > 0) {
        const val = decodeURIComponent(rest.join('=')).trim();
        if (val) return val;
      }
    }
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
