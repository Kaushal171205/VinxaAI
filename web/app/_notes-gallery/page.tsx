'use client';

import React, { useState } from 'react';
import { SharedNotesView } from '@/components/notes/SharedNotesView';
import { SharedNotesPayload } from '@/components/notes/types';

type FixtureKey =
  | 'all_verified'
  | 'partially_verified'
  | 'zero_items'
  | 'unassigned_no_date'
  | 'long_40_items'
  | 'short_meeting';

const BASE_SPEAKERS = [
  { id: 'mic:you', color: '#2cc6d2', displayName: 'Kaushal', aliasOf: null },
  { id: 'tab:s1', color: '#f6b94a', displayName: 'Priya', aliasOf: null },
  { id: 'tab:s2', color: '#b69cff', displayName: 'Rohan', aliasOf: null }
];

const BASE_SEGMENTS = [
  {
    seq: 1,
    channel: 'mic',
    speakerId: 'mic:you',
    speaker: 'Kaushal',
    color: '#2cc6d2',
    startMs: 5_000,
    endMs: 18_000,
    text: 'Let us ship the dark notes UI milestone by Friday.'
  },
  {
    seq: 2,
    channel: 'tab',
    speakerId: 'tab:s1',
    speaker: 'Priya',
    color: '#f6b94a',
    startMs: 22_000,
    endMs: 42_000,
    text: 'Agreed, I will run the accessibility contrast check and update Jira tickets.'
  },
  {
    seq: 3,
    channel: 'tab',
    speakerId: 'tab:s2',
    speaker: 'Rohan',
    color: '#b69cff',
    startMs: 45_000,
    endMs: 65_000,
    text: 'Sounds good. Keep the print stylesheet clean with white paper.'
  }
];

const FIXTURES: Record<FixtureKey, { label: string; payload: SharedNotesPayload }> = {
  all_verified: {
    label: 'All Verified',
    payload: {
      meeting: {
        title: 'Q4 Notes Redesign Sync',
        startedAt: '2026-12-04T09:00:00.000Z',
        endedAt: '2026-12-04T09:30:00.000Z',
        status: 'ended',
        language: 'en',
        allowPublicAsk: true
      },
      speakers: BASE_SPEAKERS,
      segments: BASE_SEGMENTS,
      moments: [
        { atMs: 5_000, label: 'Milestone deadline agreed' },
        { atMs: 22_000, label: 'Accessibility check assigned' }
      ],
      notes: {
        title: 'Q4 Notes Redesign Sync',
        summary: 'Aligned on shipping the dark notes UI milestone by Friday with accessibility verification.',
        keyPoints: [
          'Aligned on shipping the dark notes UI milestone by Friday.',
          'Accessibility contrast check and Jira sync assigned to Priya.'
        ],
        decisions: [
          {
            text: 'Ship the dark notes UI milestone by Friday',
            atMs: 5_000,
            quote: 'Let us ship the dark notes UI milestone by Friday.'
          }
        ],
        actionItems: [
          {
            owner: 'Priya',
            ownerSpeakerId: 'tab:s1',
            task: 'Run accessibility contrast check and update Jira tickets',
            due: 'Friday',
            atMs: 22_000,
            quote: 'I will run the accessibility contrast check and update Jira tickets.'
          }
        ],
        openQuestions: ['Should we archive old share links after 30 days?']
      }
    }
  },
  partially_verified: {
    label: 'Partially Verified',
    payload: {
      meeting: {
        title: 'Architecture & Rollout Review',
        startedAt: '2026-12-04T10:00:00.000Z',
        endedAt: '2026-12-04T10:25:00.000Z',
        status: 'ended',
        language: 'en',
        allowPublicAsk: true
      },
      speakers: BASE_SPEAKERS,
      segments: BASE_SEGMENTS,
      moments: [{ atMs: 5_000, label: 'Rollout plan discussed' }],
      notes: {
        title: 'Architecture & Rollout Review',
        summary: 'Reviewed rollout plan; two items lack verbatim transcript support.',
        keyPoints: ['Reviewed rollout plan; one decision lacks verbatim transcript support.'],
        decisions: [
          {
            text: 'Ship the dark notes UI milestone by Friday',
            atMs: 5_000,
            quote: 'Let us ship the dark notes UI milestone by Friday.'
          },
          {
            text: 'Migrate legacy database tables next month',
            atMs: 90_000,
            quote: 'We will migrate legacy tables next month.'
          }
        ],
        actionItems: [
          {
            owner: 'Priya',
            ownerSpeakerId: 'tab:s1',
            task: 'Run accessibility contrast check',
            due: 'Friday',
            atMs: 22_000,
            quote: 'I will run the accessibility contrast check and update Jira tickets.'
          },
          {
            owner: 'Rohan',
            ownerSpeakerId: 'tab:s2',
            task: 'Benchmark query latency',
            due: 'Monday',
            atMs: 120_000,
            quote: 'I will benchmark query latency on Monday.'
          }
        ],
        openQuestions: []
      }
    }
  },
  zero_items: {
    label: 'Zero Items',
    payload: {
      meeting: {
        title: 'Quick Coffee Catch-up',
        startedAt: '2026-12-04T11:00:00.000Z',
        endedAt: '2026-12-04T11:10:00.000Z',
        status: 'ended',
        language: 'en',
        allowPublicAsk: false
      },
      speakers: BASE_SPEAKERS.slice(0, 2),
      segments: BASE_SEGMENTS,
      moments: [],
      notes: {
        title: 'Quick Coffee Catch-up',
        summary: 'Casual check-in with no formal decisions or action items.',
        keyPoints: ['Casual check-in with no formal decisions or action items.'],
        decisions: [],
        actionItems: [],
        openQuestions: []
      }
    }
  },
  unassigned_no_date: {
    label: 'Unassigned + No Date',
    payload: {
      meeting: {
        title: 'Backlog Grooming',
        startedAt: '2026-12-04T12:00:00.000Z',
        endedAt: '2026-12-04T12:20:00.000Z',
        status: 'ended',
        language: 'en',
        allowPublicAsk: true
      },
      speakers: BASE_SPEAKERS,
      segments: BASE_SEGMENTS,
      moments: [],
      notes: {
        title: 'Backlog Grooming',
        summary: 'Discussed open backlog tasks without fixed owners or deadlines.',
        keyPoints: ['Discussed open backlog tasks without fixed owners or deadlines.'],
        decisions: [],
        actionItems: [
          {
            owner: null,
            ownerSpeakerId: null,
            task: 'Clean up stale feature flags in gateway',
            due: null,
            atMs: 22_000,
            quote: 'I will run the accessibility contrast check and update Jira tickets.'
          }
        ],
        openQuestions: ['Who owns the gateway cleanup?']
      }
    }
  },
  long_40_items: {
    label: 'Long 40 Items',
    payload: {
      meeting: {
        title: 'Full Quarterly Planning (40 Items)',
        startedAt: '2026-12-04T13:00:00.000Z',
        endedAt: '2026-12-04T14:30:00.000Z',
        status: 'ended',
        language: 'en',
        allowPublicAsk: true
      },
      speakers: BASE_SPEAKERS,
      segments: BASE_SEGMENTS,
      moments: Array.from({ length: 8 }, (_, idx) => ({
        atMs: (idx + 1) * 5_000,
        label: `Key milestone #${idx + 1}`
      })),
      notes: {
        title: 'Full Quarterly Planning (40 Items)',
        summary: 'Comprehensive quarterly planning across engineering, product, and design.',
        keyPoints: [
          '20 decisions logged across engineering modules',
          '20 action items tracked with owners'
        ],
        decisions: Array.from({ length: 20 }, (_, idx) => ({
          text: `Decision #${idx + 1}: Standardize rollout checklist for module ${idx + 1}`,
          atMs: 5_000,
          quote:
            idx % 4 === 0
              ? 'Unverified quote not in transcript'
              : 'Let us ship the dark notes UI milestone by Friday.'
        })),
        actionItems: Array.from({ length: 20 }, (_, idx) => ({
          owner: idx % 2 === 0 ? 'Priya' : 'Rohan',
          ownerSpeakerId: idx % 2 === 0 ? 'tab:s1' : 'tab:s2',
          task: `Action #${idx + 1}: Follow up on deliverable ${idx + 1}`,
          due: idx % 3 === 0 ? null : 'Next Wednesday',
          atMs: 22_000,
          quote: 'I will run the accessibility contrast check and update Jira tickets.'
        })),
        openQuestions: ['Do we need extra staging capacity for Q1?']
      }
    }
  },
  short_meeting: {
    label: 'Short Meeting',
    payload: {
      meeting: {
        title: 'Brief Mic Check',
        startedAt: '2026-12-04T15:00:00.000Z',
        endedAt: '2026-12-04T15:00:25.000Z',
        status: 'ended',
        language: 'en',
        allowPublicAsk: false
      },
      speakers: BASE_SPEAKERS.slice(0, 1),
      segments: [BASE_SEGMENTS[0]],
      moments: [],
      notes: {
        title: 'Brief Mic Check',
        summary: 'Quick audio check completed.',
        keyPoints: ['Quick audio check completed.'],
        decisions: [],
        actionItems: [],
        openQuestions: []
      }
    }
  }
};

export default function NotesGalleryPage() {
  const [selected, setSelected] = useState<FixtureKey>('partially_verified');
  const [isOwner, setIsOwner] = useState(true);

  if (process.env.NODE_ENV === 'production') {
    return (
      <main className="min-h-screen bg-stage text-ink p-8">
        <p className="text-sm text-muted">Notes gallery is only available in development.</p>
      </main>
    );
  }

  const current = FIXTURES[selected];

  return (
    <div className="min-h-screen bg-stage text-ink">
      <div className="no-print border-b border-line bg-surface px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-eyebrow text-accent mr-2">
            Notes Gallery (Dev)
          </span>
          {(Object.keys(FIXTURES) as FixtureKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setSelected(key)}
              className={`rounded-pill px-3 py-1 text-xs font-semibold border ${
                selected === key
                  ? 'bg-accent text-accent-ink border-accent'
                  : 'bg-surface-2 text-ink border-line-soft'
              }`}
            >
              {FIXTURES[key].label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setIsOwner((v) => !v)}
          className="rounded-pill border border-line-soft bg-surface-2 px-3 py-1 text-xs font-semibold text-ink"
        >
          Mode: {isOwner ? 'Owner' : 'Public'}
        </button>
      </div>

      <SharedNotesView
        data={current.payload}
        isOwner={isOwner}
        meetingId="gallery-meeting"
        publicToken="gallery-token"
        shareUrl={isOwner ? 'https://wrapup.local/n/gallery-token' : null}
        shareExpiresAt={null}
        onCopyLink={() => {}}
        onCopyMarkdown={() => {}}
        onSetExpiry={async () => {}}
        onRevoke={async () => {}}
        onTogglePublicAsk={async () => {}}
        onRenameSpeaker={async () => {}}
        onMergeSpeaker={async () => {}}
        onRetryNotes={async () => {}}
      />
    </div>
  );
}
