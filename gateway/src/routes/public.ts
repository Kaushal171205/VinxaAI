import { FastifyInstance } from 'fastify';
import {
  SpeakerId,
  resolveSpeaker,
  resolveNotesSpeakers
} from '@wrapup/shared';
import { createShareToken } from '../db/repos/meetings.js';
import { getNotesByShareToken } from '../db/repos/notes.js';
import { listSpeakersByMeeting } from '../db/repos/speakers.js';
import { listSegments } from '../db/repos/segments.js';
import { requireOwnerToken } from './auth.js';

export async function registerPublicRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * POST /meetings/:id/share
   * Generates (or returns) a public read-only share token.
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
      publicUrl: `/public/notes/${shareToken}`
    });
  });

  /**
   * GET /public/notes/:token
   * Public read-only share endpoint.
   * Resolves speaker names at READ time using current speaker state.
   * Never exposes ownerTokenHash, owner tokens, edit history, or internal paths.
   */
  fastify.get<{ Params: { token: string } }>(
    '/public/notes/:token',
    async (req, reply) => {
      const data = await getNotesByShareToken(req.params.token);
      if (!data) {
        return reply.status(404).send({
          code: 'SHARE_NOT_FOUND',
          message: 'Shared meeting notes not found or expired.'
        });
      }

      const [speakersList, segs] = await Promise.all([
        listSpeakersByMeeting(data.meeting.id),
        listSegments(data.meeting.id)
      ]);

      const resolvedNotes = data.notes
        ? resolveNotesSpeakers(data.notes, speakersList)
        : null;

      const resolvedTranscript = segs.map((seg) => {
        const rawId = (seg.speakerId || (seg.channel === 'mic' ? 'mic:0' : 'tab:0')) as SpeakerId;
        const overrideId = (seg.segmentSpeakerOverride as SpeakerId | null) ?? null;
        const resolved = resolveSpeaker(
          { speakerId: rawId, segmentSpeakerOverride: overrideId },
          speakersList
        );
        return {
          id: seg.id,
          channel: seg.channel,
          speakerId: resolved.canonicalId,
          speaker: resolved.displayName,
          startMs: seg.startMs,
          endMs: seg.endMs,
          text: seg.text
        };
      });

      return reply.send({
        meeting: {
          id: data.meeting.id,
          title: data.meeting.title,
          startedAt: data.meeting.startedAt,
          endedAt: data.meeting.endedAt,
          status: data.meeting.status,
          language: data.meeting.language
        },
        speakers: speakersList.map((s) => ({
          id: s.id,
          color: s.color,
          displayName: s.displayName,
          aliasOf: s.aliasOf
        })),
        notes: resolvedNotes,
        transcript: resolvedTranscript
      });
    }
  );
}
