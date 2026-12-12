import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProjectCard } from '../ProjectCard';
import { ProjectMeetingsTab } from '../ProjectMeetingsTab';
import { MoveMeetingsDialog } from '../MoveMeetingsDialog';
import { ProjectSettingsTab } from '../ProjectSettingsTab';
import { ProjectAskTab } from '../ProjectAskTab';
import { SendBotModal } from '../SendBotModal';
import { BotSessionBanner, getBotStatusDisplay } from '../BotSessionBanner';
import { NotesAppBar } from '@/components/notes/NotesHeaderAndNav';
import { BotSessionView, ProjectMeetingItem, ProjectSummary } from '@/lib/projects/api';

const SAMPLE_PROJECT: ProjectSummary = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Project Alpha',
  description: 'Q4 product launch folder.',
  colorIndex: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
  archivedAt: null,
  meetingCount: 3,
  lastMeetingAt: '2026-12-04T09:00:00.000Z',
  openActionItemCount: 2
};

const SAMPLE_MEETING: ProjectMeetingItem = {
  id: '22222222-2222-2222-2222-222222222222',
  title: 'Pricing Sync',
  startedAt: '2026-12-04T09:00:00.000Z',
  endedAt: '2026-12-04T09:25:00.000Z',
  durationMinutes: 25,
  status: 'completed',
  speakers: ['Kaushal', 'Priya'],
  trustSummary: { verifiedCount: 2, totalCount: 2 },
  shareStatus: 'active',
  shareToken: 'tok_abc123',
  decisionsCount: 1,
  actionsCount: 1
};

describe('P2 Projects UI components', () => {
  it('ProjectCard renders name, meeting count, open badge, and actions button', () => {
    const html = renderToStaticMarkup(
      <ProjectCard
        project={SAMPLE_PROJECT}
        onRename={() => {}}
        onToggleArchive={() => {}}
        onDeleteClick={() => {}}
      />
    );
    expect(html).toContain('Project Alpha');
    expect(html).toContain('3');
    expect(html).toContain('2 open');
    expect(html).toContain('Actions for Project Alpha');
  });

  it('ProjectMeetingsTab renders saved meetings with Shift to…, Remove, and Delete options', () => {
    const html = renderToStaticMarkup(
      <ProjectMeetingsTab
        projectId={SAMPLE_PROJECT.id}
        meetings={[SAMPLE_MEETING]}
        total={1}
        loading={false}
        sort="recent"
        searchQuery=""
        projects={[SAMPLE_PROJECT]}
        onSortChange={() => {}}
        onSearchChange={() => {}}
        onMoveMeetings={async () => {}}
        onDeleteMeeting={async () => {}}
        onCopyShareLink={() => {}}
      />
    );
    expect(html).toContain('Pricing Sync');
    expect(html).toContain('Open notes');
    expect(html).toContain('Copy share link');
    expect(html).toContain('Shift to…');
    expect(html).toContain('Remove from project');
    expect(html).toContain('Delete');
  });

  it('ProjectMeetingsTab renders empty states cleanly', () => {
    const emptyHtml = renderToStaticMarkup(
      <ProjectMeetingsTab
        projectId={SAMPLE_PROJECT.id}
        meetings={[]}
        total={0}
        loading={false}
        sort="recent"
        searchQuery=""
        projects={[SAMPLE_PROJECT]}
        onSortChange={() => {}}
        onSearchChange={() => {}}
        onMoveMeetings={async () => {}}
        onDeleteMeeting={async () => {}}
        onCopyShareLink={() => {}}
      />
    );
    expect(emptyHtml).toContain('No meetings yet.');
  });

  it('MoveMeetingsDialog lists destination projects and Unassigned', () => {
    const otherProj: ProjectSummary = {
      ...SAMPLE_PROJECT,
      id: '33333333-3333-3333-3333-333333333333',
      name: 'Project Beta'
    };
    const html = renderToStaticMarkup(
      <MoveMeetingsDialog
        open={true}
        meetingCount={2}
        currentProjectId={SAMPLE_PROJECT.id}
        projects={[SAMPLE_PROJECT, otherProj]}
        onClose={() => {}}
        onConfirm={async () => {}}
      />
    );
    expect(html).toContain('Shift 2 meetings to…');
    expect(html).toContain('Unassigned (no project)');
    expect(html).toContain('Project Beta');
    expect(html).not.toContain('Project Alpha');
  });

  it('ProjectSettingsTab shows Workspace Key warning and both delete modes', () => {
    const html = renderToStaticMarkup(
      <ProjectSettingsTab
        project={SAMPLE_PROJECT}
        onUpdate={async () => {}}
        onDelete={async () => {}}
      />
    );
    expect(html).toContain('Anyone with this key can open all your projects and meetings. Keep it private.');
    expect(html).toContain('Delete project (keep meetings in Unassigned)');
    expect(html).toContain('Delete project &amp; all meetings');
  });

  it('NotesAppBar shows Projects breadcrumb only for owner, never for public viewers', () => {
    const ownerHtml = renderToStaticMarkup(
      <NotesAppBar
        title="Pricing Sync"
        isOwner={true}
        onPrint={() => {}}
        project={{ id: SAMPLE_PROJECT.id, name: 'Project Alpha' }}
      />
    );
    expect(ownerHtml).toContain('Projects');
    expect(ownerHtml).toContain('Project Alpha');

    const publicHtml = renderToStaticMarkup(
      <NotesAppBar
        title="Pricing Sync"
        isOwner={false}
        onPrint={() => {}}
        project={{ id: SAMPLE_PROJECT.id, name: 'Project Alpha' }}
      />
    );
    expect(publicHtml).not.toContain('Project Alpha');
    expect(publicHtml).not.toContain('/projects');
  });

  it('ProjectAskTab renders project scope line, suggested chips, and never "Searching all meetings"', () => {
    const html = renderToStaticMarkup(
      <ProjectAskTab
        projectId={SAMPLE_PROJECT.id}
        projectName="Project Alpha"
        meetingCount={3}
        topSpeaker="Priya"
        onViewMeetings={() => {}}
      />
    );
    expect(html).toContain('Searching ');
    expect(html).toContain('Project Alpha');
    expect(html).toContain('Open action items for Priya');
    expect(html).not.toContain('Searching all meetings');
  });

  it('ProjectMeetingsTab hides Shift, Remove, and Delete controls for read-only joined members', () => {
    const html = renderToStaticMarkup(
      <ProjectMeetingsTab
        projectId={SAMPLE_PROJECT.id}
        isOwner={false}
        meetings={[SAMPLE_MEETING]}
        total={1}
        loading={false}
        sort="recent"
        searchQuery=""
        projects={[SAMPLE_PROJECT]}
        onSortChange={() => {}}
        onSearchChange={() => {}}
        onMoveMeetings={async () => {}}
        onDeleteMeeting={async () => {}}
        onCopyShareLink={() => {}}
      />
    );
    expect(html).toContain('Open notes');
    expect(html).not.toContain('Shift to…');
    expect(html).not.toContain('Remove from project');
  });

  it('SendBotModal and BotSessionBanner enforce honest audioConfirmed status and show Vinxa Bot badge', () => {
    const modalHtml = renderToStaticMarkup(
      <SendBotModal
        open={true}
        projects={[SAMPLE_PROJECT]}
        defaultProjectId={SAMPLE_PROJECT.id}
        onClose={() => {}}
        onStarted={() => {}}
      />
    );
    expect(modalHtml).toContain('Send Vinxa Bot to Meet');
    expect(modalHtml).toContain('Vinxa AI Notetaker');
    expect(modalHtml).toContain('Project Alpha');

    const baseBot: BotSessionView = {
      id: 'b1',
      meetingId: SAMPLE_MEETING.id,
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      botName: 'Vinxa AI Notetaker',
      status: 'joined',
      audioConfirmed: false,
      errorCode: null,
      errorMessage: null,
      participantsMeta: [{ name: 'Priya' }],
      joinedAt: '2026-12-04T10:00:00.000Z',
      endedAt: null,
      createdAt: '2026-12-04T09:59:00.000Z'
    };

    expect(getBotStatusDisplay(baseBot).label).toBe('Joined (Connecting audio…)');
    expect(getBotStatusDisplay({ ...baseBot, audioConfirmed: true }).label).toBe('Joined (Recording)');
    expect(getBotStatusDisplay({ ...baseBot, status: 'waiting_admission' }).label).toBe('Waiting for Admission');
    expect(getBotStatusDisplay({ ...baseBot, status: 'reconnecting' }).label).toBe('Reconnecting…');

    const bannerHtml = renderToStaticMarkup(
      <BotSessionBanner
        bots={[
          { ...baseBot, audioConfirmed: true },
          { ...baseBot, id: 'b2', status: 'ended' },
          { ...baseBot, id: 'b3', status: 'failed', errorMessage: 'Admission timed out' }
        ]}
        onBotUpdated={() => {}}
        onRetry={() => {}}
      />
    );
    expect(bannerHtml).toContain('Joined (Recording)');
    expect(bannerHtml).toContain('Stop &amp; Leave');
    expect(bannerHtml).toContain('Open structured report →');
    expect(bannerHtml).toContain('Admission timed out');
    expect(bannerHtml).toContain('Retry');

    const botMeetingHtml = renderToStaticMarkup(
      <ProjectMeetingsTab
        projectId={SAMPLE_PROJECT.id}
        meetings={[{ ...SAMPLE_MEETING, source: 'bot' }]}
        total={1}
        loading={false}
        sort="recent"
        searchQuery=""
        projects={[SAMPLE_PROJECT]}
        onSortChange={() => {}}
        onSearchChange={() => {}}
        onMoveMeetings={async () => {}}
        onDeleteMeeting={async () => {}}
        onCopyShareLink={() => {}}
      />
    );
    expect(botMeetingHtml).toContain('Vinxa Bot');
  });
});
