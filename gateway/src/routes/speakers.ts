import { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { SpeakerId, SpeakerIdSchema, resolveSpeaker } from '@wrapup/shared';
import { eq, and, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import { meetings, segments as segmentsTable } from '../db/schema.js';
import { getMeetingById } from '../db/repos/meetings.js';
import { listSegments } from '../db/repos/segments.js';
import { appendSpeakerEdit } from '../db/repos/speakerEdits.js';
import {
  RediarizationProposal,
  runPostCallRediarization
} from '../diarization/rediarize.js';
import { sessionManager } from '../ws/sessionManager.js';
import {
  getMeetingSpeakers,
  renameMeetingSpeaker,
  mergeMeetingSpeakers,
  unmergeMeetingSpeaker,
  reassignMeetingSegments,
  undoLastSpeakerEdit,
  getMeetingSpeakerEdits,
  SpeakerServiceError
} from '../diarization/speakerService.js';
import { requireOwnerToken } from './auth.js';

const RenameBodySchema = z.object({
  name: z.string()
});

const MergeBodySchema = z.object({
  from: SpeakerIdSchema,
  into: SpeakerIdSchema
});

const UnmergeBodySchema = z.object({
  from: SpeakerIdSchema
});

const ReassignBodySchema = z.union([
  z.object({
    segmentIds: z.array(z.string().min(1)).min(1),
    toSpeakerId: SpeakerIdSchema
  }),
  z.object({
    fromMs: z.number().int().nonnegative(),
    toMs: z.number().int().nonnegative(),
    sourceSpeakerId: SpeakerIdSchema,
    toSpeakerId: SpeakerIdSchema
  })
]);

function handleServiceError(reply: FastifyReply, err: unknown) {
  if (err instanceof SpeakerServiceError) {
    return reply.status(err.statusCode).send({
      code: err.code,
      message: err.message
    });
  }
  if (err instanceof z.ZodError) {
    return reply.status(400).send({
      code: 'VALIDATION_ERROR',
      message: err.issues.map((i) => i.message).join('; ')
    });
  }
  throw err;
}

export async function registerSpeakerRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get<{ Params: { id: string } }>(
    '/meetings/:id/speakers',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      try {
        const speakers = await getMeetingSpeakers(req.params.id);
        return reply.send({ speakers });
      } catch (err) {
        return handleServiceError(reply, err);
      }
    }
  );

  fastify.post<{
    Params: { id: string; sid: string };
    Querystring: { force?: string };
    Body: unknown;
  }>('/meetings/:id/speakers/:sid/rename', async (req, reply) => {
    if (!(await requireOwnerToken(req, reply))) return;
    try {
      const sid = SpeakerIdSchema.parse(req.params.sid);
      const body = RenameBodySchema.parse(req.body);
      const force = req.query.force === 'true';
      const result = await renameMeetingSpeaker({
        meetingId: req.params.id,
        speakerId: sid,
        name: body.name,
        force
      });
      return reply.status(200).send(result);
    } catch (err) {
      return handleServiceError(reply, err);
    }
  });

  fastify.post<{
    Params: { id: string };
    Querystring: { force?: string };
    Body: unknown;
  }>('/meetings/:id/speakers/merge', async (req, reply) => {
    if (!(await requireOwnerToken(req, reply))) return;
    try {
      const body = MergeBodySchema.parse(req.body);
      const force = req.query.force === 'true';
      const result = await mergeMeetingSpeakers({
        meetingId: req.params.id,
        from: body.from,
        into: body.into,
        force
      });
      return reply.status(200).send(result);
    } catch (err) {
      return handleServiceError(reply, err);
    }
  });

  fastify.post<{ Params: { id: string }; Body: unknown }>(
    '/meetings/:id/speakers/unmerge',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      try {
        const body = UnmergeBodySchema.parse(req.body);
        const result = await unmergeMeetingSpeaker({
          meetingId: req.params.id,
          from: body.from
        });
        return reply.status(200).send(result);
      } catch (err) {
        return handleServiceError(reply, err);
      }
    }
  );

  fastify.post<{ Params: { id: string }; Body: unknown }>(
    '/meetings/:id/segments/reassign',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      try {
        const body = ReassignBodySchema.parse(req.body);
        const result = await reassignMeetingSegments({
          meetingId: req.params.id,
          ...body
        });
        return reply.status(200).send(result);
      } catch (err) {
        return handleServiceError(reply, err);
      }
    }
  );

  fastify.post<{ Params: { id: string } }>(
    '/meetings/:id/speakers/undo',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      try {
        const result = await undoLastSpeakerEdit(req.params.id);
        return reply.status(200).send(result);
      } catch (err) {
        return handleServiceError(reply, err);
      }
    }
  );

  fastify.get<{ Params: { id: string } }>(
    '/meetings/:id/speakers/edits',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      try {
        const edits = await getMeetingSpeakerEdits(req.params.id);
        return reply.send({ edits });
      } catch (err) {
        return handleServiceError(reply, err);
      }
    }
  );

  fastify.get<{ Params: { id: string } }>(
    '/meetings/:id/transcript',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      try {
        const [speakersList, segs] = await Promise.all([
          getMeetingSpeakers(req.params.id),
          listSegments(req.params.id)
        ]);
        const segments = segs.map((seg) => {
          const rawId = (seg.speakerId || (seg.channel === 'mic' ? 'mic:0' : 'tab:0')) as SpeakerId;
          const overrideId = (seg.segmentSpeakerOverride as SpeakerId | null) ?? null;
          const resolved = resolveSpeaker(
            { speakerId: rawId, segmentSpeakerOverride: overrideId },
            speakersList
          );
          return {
            id: seg.id,
            channel: seg.channel,
            speakerId: rawId,
            canonicalSpeakerId: resolved.canonicalId,
            segmentSpeakerOverride: overrideId,
            speaker: resolved.displayName,
            startMs: seg.startMs,
            endMs: seg.endMs,
            text: seg.text,
            isFinal: true
          };
        });
        return reply.send({ speakers: speakersList, segments });
      } catch (err) {
        return handleServiceError(reply, err);
      }
    }
  );

  fastify.get<{ Params: { id: string } }>(
    '/meetings/:id/rediarization',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      const meeting = await getMeetingById(req.params.id);
      return reply.send({
        proposal: (meeting?.rediarizationProposal as RediarizationProposal | null) ?? null
      });
    }
  );

  fastify.post<{ Params: { id: string } }>(
    '/meetings/:id/rediarization/run',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      try {
        const proposal = await runPostCallRediarization(req.params.id, { surfaceError: true });
        return reply.send({ proposal });
      } catch (err) {
        return reply.status(502).send({
          code: 'REDIARIZATION_FAILED',
          message: err instanceof Error ? err.message : 'Failed to analyze audio.'
        });
      }
    }
  );

  fastify.post<{ Params: { id: string } }>(
    '/meetings/:id/rediarization/apply',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      const meetingId = req.params.id;
      const meeting = await getMeetingById(meetingId);
      const proposal = meeting?.rediarizationProposal as RediarizationProposal | null;

      if (!proposal || proposal.status !== 'ready' || proposal.changes.length === 0) {
        return reply.status(400).send({
          code: 'NO_PROPOSAL_READY',
          message: 'No pending re-diarization proposal to apply.'
        });
      }

      const speakers = await db.transaction(async (tx) => {
        const segIds = proposal.changes.map((c) => c.segmentId);
        const existingRows = await tx
          .select({ id: segmentsTable.id, segmentSpeakerOverride: segmentsTable.segmentSpeakerOverride })
          .from(segmentsTable)
          .where(and(eq(segmentsTable.meetingId, meetingId), inArray(segmentsTable.id, segIds)));

        const prevOverrides: Record<string, SpeakerId | null> = {};
        for (const r of existingRows) {
          prevOverrides[r.id] = (r.segmentSpeakerOverride as SpeakerId | null) ?? null;
        }

        // Apply each segment's proposed targetSpeakerId via segment_speaker_override ONLY
        for (const ch of proposal.changes) {
          await tx
            .update(segmentsTable)
            .set({ segmentSpeakerOverride: ch.toSpeakerId })
            .where(and(eq(segmentsTable.meetingId, meetingId), eq(segmentsTable.id, ch.segmentId)));
        }

        // Record ONE undoable reassign_lines batch (using first change's target or grouped)
        await appendSpeakerEdit(tx, {
          meetingId,
          type: 'reassign_lines',
          payload: {
            segmentIds: segIds,
            targetSpeakerId: proposal.changes[0].toSpeakerId,
            prevOverrides
          }
        });

        await tx
          .update(meetings)
          .set({ rediarizationProposal: { ...proposal, status: 'applied' } })
          .where(eq(meetings.id, meetingId));

        return await getMeetingSpeakers(meetingId);
      });

      sessionManager.syncSpeakers(meetingId, speakers);
      return reply.send({ applied: true, speakers });
    }
  );

  fastify.post<{ Params: { id: string } }>(
    '/meetings/:id/rediarization/discard',
    async (req, reply) => {
      if (!(await requireOwnerToken(req, reply))) return;
      const meeting = await getMeetingById(req.params.id);
      const proposal = meeting?.rediarizationProposal as RediarizationProposal | null;
      if (proposal) {
        await db
          .update(meetings)
          .set({ rediarizationProposal: { ...proposal, status: 'discarded' } })
          .where(eq(meetings.id, req.params.id));
      }
      return reply.send({ discarded: true });
    }
  );
}
