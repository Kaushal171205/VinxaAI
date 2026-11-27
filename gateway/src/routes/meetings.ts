import crypto from 'node:crypto';
import { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { createMeeting, getMeetingById, updateMeetingStatus } from '../db/repos/index.js';
import { sessionManager } from '../ws/sessionManager.js';

interface CreateMeetingBody {
  title?: string;
  language?: string;
  userName?: string;
}

export async function registerMeetingRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * POST /meetings
   * Creates a meeting in PostgreSQL, generates an owner token, and returns
   * meetingId + short-lived signed JWT stream token.
   */
  fastify.post<{ Body: CreateMeetingBody }>('/meetings', async (req, reply) => {
    const { title, language, userName } = req.body || {};

    const ownerToken = 'own_' + crypto.randomBytes(16).toString('hex');
    const ownerTokenHash = crypto.createHash('sha256').update(ownerToken).digest('hex');

    const meeting = await createMeeting({
      title: title || 'Untitled Meeting',
      ownerTokenHash,
      language: language || 'en'
    });

    // Sign a short-lived stream token (1 hour)
    const streamToken = jwt.sign(
      {
        meetingId: meeting.id,
        role: 'stream',
        userName: userName || 'You'
      },
      config.JWT_SECRET,
      { expiresIn: '1h' }
    );

    return reply.status(201).send({
      meetingId: meeting.id,
      title: meeting.title,
      streamToken,
      ownerToken,
      streamUrl: `/stream?meetingId=${meeting.id}&token=${streamToken}`
    });
  });

  /**
   * POST /meetings/:id/stop
   * Marks meeting as completed in PostgreSQL, flushes segments, and tears down STT sessions.
   */
  fastify.post<{ Params: { id: string } }>('/meetings/:id/stop', async (req, reply) => {
    const { id } = req.params;

    const meeting = await getMeetingById(id);
    if (!meeting) {
      return reply.status(404).send({ error: 'Meeting not found' });
    }

    // Teardown live active session (flushes pending segments to DB)
    await sessionManager.teardownSession(id, 'user_stopped');

    // Update meeting status in PostgreSQL
    const updated = await updateMeetingStatus(id, 'completed', new Date());

    return reply.send({
      success: true,
      meetingId: updated.id,
      status: updated.status,
      endedAt: updated.endedAt
    });
  });
}
