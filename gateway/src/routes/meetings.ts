import crypto from 'node:crypto';
import { FastifyInstance } from 'fastify';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import {
  createMeeting,
  getMeetingById,
  getProjectByIdForOwner,
  updateMeetingStatus,
  createShareToken,
  addMoment,
  listMoments,
  listSegments,
  listSpeakersByMeeting,
  saveNotes,
  saveActionItems,
  renameSpeakerInSegments
} from '../db/repos/index.js';
import { db } from '../db/index.js';
import { meetings } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import {
  checkRegistryRateLimit,
  extractOwnerToken,
  hashOwnerToken,
  isValidOwnerTokenFormat,
  mintOwnerToken,
  requireOwnerToken,
  setOwnerCookie
} from './auth.js';
import { sessionManager } from '../ws/sessionManager.js';
import { generateFinalNotes } from '../notes/final.js';
import { indexMeetingChunks } from '../rag/askService.js';
import { runPostCallRediarization } from '../diarization/rediarize.js';
import { SpeakerId } from '@wrapup/shared';

interface CreateMeetingBody {
  title?: string;
  language?: string;
  userName?: string;
  roster?: string[];
  projectId?: string | null;
}

function signStreamToken(meetingId: string, userName?: string): string {
  return jwt.sign(
    {
      meetingId,
      role: 'stream',
      userName: userName || 'You'
    },
    config.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

export async function registerMeetingRoutes(fastify: FastifyInstance): Promise<void> {
  /**
   * POST /meetings
   * Creates a meeting in PostgreSQL, generates an owner token, and returns
   * meetingId + short-lived signed JWT stream token.
   */
  fastify.post<{ Body: CreateMeetingBody }>('/meetings', async (req, reply) => {
    const { title, language, userName, roster, projectId } = req.body || {};

    const cleanRoster = Array.isArray(roster)
      ? roster
          .filter((r): r is string => typeof r === 'string')
          .map((r) => r.replace(/[\u0000-\u001F\u007F]/g, '').trim())
          .filter((r) => r.length > 0 && r.length <= 40)
      : [];

    const incomingToken = extractOwnerToken(req);
    const ownerToken =
      incomingToken && isValidOwnerTokenFormat(incomingToken) ? incomingToken : mintOwnerToken();
    const ownerTokenHash = hashOwnerToken(ownerToken);

    let verifiedProjectId: string | null = null;
    if (typeof projectId === 'string' && projectId.trim()) {
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(projectId.trim())) {
        return reply.status(400).send({ code: 'INVALID_PROJECT_ID', message: 'Invalid projectId.' });
      }
      const proj = await getProjectByIdForOwner(projectId.trim(), ownerTokenHash);
      if (!proj || proj.archivedAt) {
        return reply.status(404).send({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
      verifiedProjectId = proj.id;
    }

    const meeting = await createMeeting({
      title: title || 'Untitled Meeting',
      ownerTokenHash,
      projectId: verifiedProjectId,
      language: language || 'en',
      roster: cleanRoster
    });

    // Sign a short-lived stream token (1 hour)
    const streamToken = signStreamToken(meeting.id, userName);
    setOwnerCookie(reply, ownerToken);

    return reply.status(201).send({
      meetingId: meeting.id,
      title: meeting.title,
      projectId: meeting.projectId ?? null,
      roster: meeting.roster,
      streamToken,
      ownerToken,
      streamUrl: `/stream?meetingId=${meeting.id}&token=${streamToken}`
    });
  });

  /**
   * POST /meetings/:id/claim
   * One-time claim for legacy pre-P1 meetings using their per-meeting owner token,
   * re-assigning ownership to the caller's current workspace owner token.
   */
  fastify.post<{
    Params: { id: string };
    Body: { legacyToken?: string };
  }>('/meetings/:id/claim', async (req, reply) => {
    if (!checkRegistryRateLimit(`claim:${req.ip || '127.0.0.1'}`, 30)) {
      return reply.status(429).send({ code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests.' });
    }

    const workspaceToken = extractOwnerToken(req);
    if (!workspaceToken || !isValidOwnerTokenFormat(workspaceToken)) {
      return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Valid workspace owner token required.' });
    }

    const legacyToken = typeof req.body?.legacyToken === 'string' ? req.body.legacyToken.trim() : '';
    if (!legacyToken) {
      return reply.status(400).send({ code: 'MISSING_LEGACY_TOKEN', message: 'legacyToken is required.' });
    }

    const meeting = await getMeetingById(req.params.id);
    if (!meeting) {
      return reply.status(404).send({ code: 'MEETING_NOT_FOUND', message: 'Meeting not found.' });
    }

    const providedHash = hashOwnerToken(legacyToken);
    const expectedBuf = Buffer.from(meeting.ownerTokenHash, 'hex');
    const providedBuf = Buffer.from(providedHash, 'hex');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return reply.status(401).send({ code: 'UNAUTHORIZED', message: 'Invalid legacy token.' });
    }

    const nextHash = hashOwnerToken(workspaceToken);
    await db
      .update(meetings)
      .set({ ownerTokenHash: nextHash })
      .where(eq(meetings.id, meeting.id));

    return reply.send({ claimed: true, meetingId: meeting.id });
  });

  /**
   * DELETE /meetings/:id
   * Permanently deletes an owner's meeting (cascades to segments, notes, chunks, action items).
   */
  fastify.delete<{ Params: { id: string } }>('/meetings/:id', async (req, reply) => {
    if (!(await requireOwnerToken(req, reply))) return;
    await sessionManager.teardownSession(req.params.id, 'meeting_deleted');
    await db.delete(meetings).where(eq(meetings.id, req.params.id));
    return reply.send({ deleted: true, meetingId: req.params.id });
  });

  /**
   * POST /meetings/:id/token
   * Issues a fresh short-lived stream JWT for an active meeting after verifying ownerToken.
   */
  fastify.post<{
    Params: { id: string };
    Body: { ownerToken?: string; userName?: string };
  }>('/meetings/:id/token', async (req, reply) => {
    const { id } = req.params;
    const { ownerToken, userName } = req.body || {};

    if (!ownerToken || typeof ownerToken !== 'string') {
      return reply.status(401).send({ error: 'ownerToken is required' });
    }

    const meeting = await getMeetingById(id);
    if (!meeting) {
      return reply.status(404).send({ error: 'Meeting not found' });
    }

    const providedHash = crypto.createHash('sha256').update(ownerToken).digest('hex');
    const expectedBuf = Buffer.from(meeting.ownerTokenHash, 'hex');
    const providedBuf = Buffer.from(providedHash, 'hex');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return reply.status(401).send({ error: 'Invalid ownerToken' });
    }

    if (meeting.status === 'completed') {
      return reply.status(409).send({ error: 'Meeting has already ended' });
    }

    const streamToken = signStreamToken(meeting.id, userName);
    return reply.send({ streamToken });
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

    // Teardown STT & flush pending segments while keeping WS open for notes progress/ready events
    await sessionManager.teardownSession(id, 'user_stopped', false);

    // Update meeting status in PostgreSQL
    const updated = await updateMeetingStatus(id, 'completed', new Date());

    // Generate notes using running_summary + tail segments & evidence verification
    let generatedNotes = null;
    let shareToken: string | null = meeting.shareToken ?? null;
    try {
      const [segs, speakersList, freshMeeting] = await Promise.all([
        listSegments(id),
        listSpeakersByMeeting(id),
        getMeetingById(id)
      ]);
      const result = await generateFinalNotes({
        title: meeting.title,
        segments: segs.map((s) => ({
          speakerId: (s.speakerId || (s.channel === 'mic' ? 'mic:0' : 'tab:0')) as SpeakerId,
          segmentSpeakerOverride: (s.segmentSpeakerOverride as SpeakerId | null) ?? null,
          startMs: s.startMs,
          endMs: s.endMs ?? undefined,
          text: s.text
        })),
        speakers: speakersList,
        runningSummary: freshMeeting?.runningSummary ?? meeting.runningSummary,
        meetingDate: meeting.startedAt,
        notesLanguage: meeting.language,
        onStatus: (message) => {
          sessionManager.broadcastToMeeting(id, {
            type: 'status',
            status: 'generating_notes',
            message
          });
        }
      });
      generatedNotes = result.notes;

      await Promise.all([
        saveNotes(id, generatedNotes),
        saveActionItems(
          id,
          generatedNotes.actionItems.map((item) => ({
            task: item.task,
            owner: item.owner,
            ownerSpeakerId: item.ownerSpeakerId ?? null,
            dueDate: item.due,
            atMs: item.atMs
          }))
        )
      ]);

      if (!shareToken) {
        shareToken = await createShareToken(id);
      }

      sessionManager.broadcastToMeeting(id, {
        type: 'notes_ready',
        notes: generatedNotes,
        shareUrl: `/n/${shareToken}`
      });
    } catch (err) {
      fastify.log.error(err, 'Failed to generate notes on stop');
    } finally {
      sessionManager.closeMeetingSockets(id, 'user_stopped');
    }

    // Background post-call re-diarization & RAG chunk indexing AFTER notes are saved (non-blocking)
    runPostCallRediarization(id).catch(() => {});
    indexMeetingChunks(id).catch((err) => fastify.log.warn(err, 'Background RAG chunk indexing failed'));

    return reply.send({
      success: true,
      meetingId: updated.id,
      status: updated.status,
      endedAt: updated.endedAt,
      notes: generatedNotes,
      shareToken,
      shareUrl: shareToken ? `/n/${shareToken}` : null
    });
  });

  /**
   * POST /meetings/:id/moments
   * Saves a highlighted moment for the meeting
   */
  fastify.post<{
    Params: { id: string };
    Body: { atMs: number; label: string };
  }>('/meetings/:id/moments', async (req, reply) => {
    const { id } = req.params;
    const { atMs, label } = req.body || {};

    const saved = await addMoment({
      meetingId: id,
      atMs: typeof atMs === 'number' ? atMs : 0,
      label: typeof label === 'string' && label.trim() ? label.trim() : 'Highlight'
    });

    return reply.status(201).send(saved);
  });

  /**
   * GET /meetings/:id/moments
   * Retrieves all moments for the meeting
   */
  fastify.get<{ Params: { id: string } }>('/meetings/:id/moments', async (req, reply) => {
    const { id } = req.params;
    const momentsList = await listMoments(id);
    return reply.send(momentsList);
  });

  /**
   * PATCH /meetings/:id/speakers
   * Updates speaker label across existing segments and live session.
   * Accepts { from, to } or { oldName, newName }.
   */
  fastify.patch<{
    Params: { id: string };
    Body: { from?: string; to?: string; oldName?: string; newName?: string };
  }>('/meetings/:id/speakers', async (req, reply) => {
    const { id } = req.params;
    const body = req.body || {};
    const from = body.from || body.oldName;
    const to = body.to || body.newName;

    if (!from || !to) {
      return reply.status(400).send({ error: 'from and to speaker names are required' });
    }

    sessionManager.renameSpeaker(id, from, to);
    try {
      await renameSpeakerInSegments(id, from, to);
    } catch (err) {
      fastify.log.warn({ err }, 'Database offline or rename segments failed');
    }

    return reply.send({ success: true, meetingId: id, from, to, oldName: from, newName: to });
  });

  /**
   * GET /meetings/:id/timeline.txt
   * Plain-text transcript debugging endpoint: [mm:ss] Speaker: text
   */
  fastify.get<{ Params: { id: string } }>('/meetings/:id/timeline.txt', async (req, reply) => {
    const { id } = req.params;

    // Check active session timeline first if recording live
    const activeSession = sessionManager.getSession(id);
    if (activeSession) {
      const text = activeSession.timeline.toPlainText();
      return reply.type('text/plain; charset=utf-8').send(text);
    }

    // Otherwise fetch persisted segments from database
    try {
      const dbSegments = await listSegments(id);
      const lines = dbSegments.map((seg) => {
        const totalSec = Math.floor(seg.startMs / 1000);
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        return `[${timeStr}] ${seg.speaker}: ${seg.text}`;
      });
      return reply.type('text/plain; charset=utf-8').send(lines.join('\n'));
    } catch (err) {
      fastify.log.warn({ err }, 'Failed to list segments from DB for timeline.txt');
      return reply.type('text/plain; charset=utf-8').send('');
    }
  });
}
