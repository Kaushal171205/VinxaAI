import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  SpeakerId,
  resolveSpeaker,
  resolveNotesSpeakers
} from '@wrapup/shared';
import {
  createShareToken,
  getMeetingById,
  revokeShareToken,
  setShareExpiry
} from '../db/repos/meetings.js';
import { getNotes, getNotesByShareToken } from '../db/repos/notes.js';
import { listSpeakersByMeeting } from '../db/repos/speakers.js';
import { listSegments } from '../db/repos/segments.js';
import { listMoments } from '../db/repos/moments.js';
import { getProjectAccessRole, getProjectByIdForOwner } from '../db/repos/projects.js';
import { checkRegistryRateLimit, extractOwnerToken, hashOwnerToken, requireOwnerToken } from './auth.js';

const ShareExpirySchema = z.object({
  days: z.number().int().min(1).max(365).nullable()
});

export async function registerPublicRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * POST /meetings/:id/share
   * Generates (or returns) a 24-char nanoid public read-only share token.
   */
  fastify.post<{
    Params: { id: string };
    Body: { expiresInDays?: number };
  }>('/meetings/:id/share', async (req, reply) => {
    if (!(await requireOwnerToken(req, reply))) return;

    const expiresInDays =
      typeof req.body?.expiresInDays === 'number' ? req.body.expiresInDays : undefined;
    const shareToken = await createShareToken(req.params.id, expiresInDays);

    return reply.send({
      shareToken,
      publicUrl: `/n/${shareToken}`
    });
  });

  /**
   * POST /meetings/:id/share/revoke
   * Revokes the meeting's share token so future public fetches return 404.
   */
  fastify.post<{ Params: { id: string } }>(
    '/meetings/:id/share/revoke',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      await revokeShareToken(req.params.id);
      return reply.send({ revoked: true });
    }
  );

  /**
   * POST /meetings/:id/share/expiry
   * Sets share link expiration in days (e.g. 1, 7, or null for never).
   */
  fastify.post<{
    Params: { id: string };
    Body: { days?: number | null };
  }>('/meetings/:id/share/expiry', async (req, reply) => {
    if (!(await requireOwnerToken(req, reply))) return;
    const parsed = ShareExpirySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        code: 'INVALID_BODY',
        message: 'Expected { days: number | null }'
      });
    }
    const result = await setShareExpiry(req.params.id, parsed.data.days);
    return reply.send({
      shareToken: result.shareToken,
      shareUrl: `/n/${result.shareToken}`,
      shareExpiresAt: result.shareExpiresAt
    });
  });

  /**
   * GET /meetings/:id/done
   * Owner-authenticated payload for the post-meeting /meetings/[id]/done screen.
   */
  fastify.get<{ Params: { id: string } }>(
    '/meetings/:id/done',
    async (req, reply) => {
      if (!checkRegistryRateLimit(req.ip || '127.0.0.1')) {
        return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
      }
      const callerToken = extractOwnerToken(req);
      if (!callerToken) {
        return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Owner token is required.' });
      }
      const callerHash = hashOwnerToken(callerToken);

      const meeting = await getMeetingById(req.params.id);
      if (!meeting) {
        return reply.status(404).send({ code: 'MEETING_NOT_FOUND', message: 'Meeting not found.' });
      }

      const isOwner = meeting.ownerTokenHash === callerHash;
      let memberAccess: { project: { id: string; name: string }; role: 'owner' | 'member' } | null = null;
      if (!isOwner && meeting.projectId) {
        memberAccess = await getProjectAccessRole(meeting.projectId, callerHash);
      }
      if (!isOwner && !memberAccess) {
        return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Invalid owner token.' });
      }

      const [notesData, speakersList, segs, momentsList, projectRec] = await Promise.all([
        getNotes(meeting.id),
        listSpeakersByMeeting(meeting.id),
        listSegments(meeting.id),
        listMoments(meeting.id),
        meeting.projectId
          ? getProjectByIdForOwner(meeting.projectId, meeting.ownerTokenHash)
          : Promise.resolve(null)
      ]);

      const resolvedNotes = notesData ? resolveNotesSpeakers(notesData, speakersList) : null;
      const colorMap = new Map(speakersList.map((s) => [s.id, s.color]));

      const resolvedSegments = segs.map((seg, idx) => {
        const rawId = (seg.speakerId || (seg.channel === 'mic' ? 'mic:0' : 'tab:0')) as SpeakerId;
        const overrideId = (seg.segmentSpeakerOverride as SpeakerId | null) ?? null;
        const resolved = resolveSpeaker(
          { speakerId: rawId, segmentSpeakerOverride: overrideId },
          speakersList
        );
        return {
          seq: idx,
          channel: seg.channel,
          speakerId: resolved.canonicalId,
          speaker: resolved.displayName,
          color: colorMap.get(resolved.canonicalId) ?? '#94a3b8',
          startMs: seg.startMs,
          endMs: seg.endMs,
          text: seg.text
        };
      });

      return reply.send({
        meeting: {
          id: meeting.id,
          title: meeting.title,
          startedAt: meeting.startedAt,
          endedAt: meeting.endedAt,
          status: meeting.status,
          language: meeting.language,
          shareToken: isOwner ? meeting.shareToken : null,
          shareExpiresAt: isOwner ? meeting.shareExpiresAt : null,
          allowPublicAsk: meeting.allowPublicAsk,
          role: isOwner ? 'owner' : 'member',
          project: projectRec ? { id: projectRec.id, name: projectRec.name } : null
        },
        speakers: speakersList.map((s) => ({
          id: s.id,
          color: s.color,
          displayName: s.displayName,
          aliasOf: s.aliasOf
        })),
        notes: resolvedNotes,
        segments: resolvedSegments,
        moments: momentsList.map((m) => ({
          atMs: m.atMs,
          label: m.label
        }))
      });
    }
  );

  /**
   * GET /public/notes/:token
   * Rate-limited public read-only share endpoint.
   * Returns 404 for invalid/expired/revoked tokens.
   * NEVER exposes owner token, ownerTokenHash, edit history, or internal IDs.
   */
  fastify.get<{ Params: { token: string } }>(
    '/public/notes/:token',
    async (req, reply) => {
      if (!checkRegistryRateLimit(`pub:${req.ip || '127.0.0.1'}`, 60)) {
        return reply.status(429).send({
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests. Please try again shortly.'
        });
      }

      const token = req.params.token;
      if (!token || token.length < 8 || token.length > 64) {
        return reply.status(404).send({
          code: 'SHARE_NOT_FOUND',
          message: 'Shared meeting notes not found or expired.'
        });
      }

      const data = await getNotesByShareToken(token);
      if (!data) {
        return reply.status(404).send({
          code: 'SHARE_NOT_FOUND',
          message: 'Shared meeting notes not found or expired.'
        });
      }

      const [speakersList, segs, momentsList] = await Promise.all([
        listSpeakersByMeeting(data.meeting.id),
        listSegments(data.meeting.id),
        listMoments(data.meeting.id)
      ]);

      const resolvedNotes = data.notes
        ? resolveNotesSpeakers(data.notes, speakersList)
        : null;

      const colorMap = new Map(speakersList.map((s) => [s.id, s.color]));

      const resolvedSegments = segs.map((seg, idx) => {
        const rawId = (seg.speakerId || (seg.channel === 'mic' ? 'mic:0' : 'tab:0')) as SpeakerId;
        const overrideId = (seg.segmentSpeakerOverride as SpeakerId | null) ?? null;
        const resolved = resolveSpeaker(
          { speakerId: rawId, segmentSpeakerOverride: overrideId },
          speakersList
        );
        return {
          seq: idx,
          channel: seg.channel,
          speakerId: resolved.canonicalId,
          speaker: resolved.displayName,
          color: colorMap.get(resolved.canonicalId) ?? '#94a3b8',
          startMs: seg.startMs,
          endMs: seg.endMs,
          text: seg.text
        };
      });

      return reply.send({
        meeting: {
          title: data.meeting.title,
          startedAt: data.meeting.startedAt,
          endedAt: data.meeting.endedAt,
          status: data.meeting.status,
          language: data.meeting.language,
          allowPublicAsk: data.meeting.allowPublicAsk
        },
        speakers: speakersList.map((s) => ({
          id: s.id,
          color: s.color,
          displayName: s.displayName,
          aliasOf: s.aliasOf
        })),
        notes: resolvedNotes,
        segments: resolvedSegments,
        transcript: resolvedSegments,
        moments: momentsList.map((m) => ({
          atMs: m.atMs,
          label: m.label
        }))
      });
    }
  );
}
