import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TrustChip } from '../NotesHeaderAndNav';
import { ActionItemRow, DecisionCard } from '../NotesSections';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { ShareCard } from '../RightRailCards';
import { SharedNotesView } from '../SharedNotesView';
import { SharedNotesPayload } from '../types';
import PublicNotesNotFound from '@/app/n/[token]/not-found';

function makePayload(overrides?: Partial<SharedNotesPayload>): SharedNotesPayload {
  return {
    meeting: {
      title: 'Weekly Sync',
      startedAt: '2026-12-04T09:00:00.000Z',
      endedAt: '2026-12-04T09:20:00.000Z',
      status: 'ended',
      language: 'en',
      allowPublicAsk: true
    },
    speakers: [
      { id: 'mic:you', color: '#2cc6d2', displayName: 'Kaushal', aliasOf: null },
      { id: 'tab:s1', color: '#f6b94a', displayName: 'Priya', aliasOf: null }
    ],
    segments: [
      {
        seq: 1,
        channel: 'mic',
        speakerId: 'mic:you',
        speaker: 'Kaushal',
        color: '#2cc6d2',
        startMs: 5_000,
        endMs: 12_000,
        text: 'Line one before target.'
      },
      {
        seq: 2,
        channel: 'tab',
        speakerId: 'tab:s1',
        speaker: 'Priya',
        color: '#f6b94a',
        startMs: 14_000,
        endMs: 20_000,
        text: 'Line two before target.'
      },
      {
        seq: 3,
        channel: 'mic',
        speakerId: 'mic:you',
        speaker: 'Kaushal',
        color: '#2cc6d2',
        startMs: 22_000,
        endMs: 30_000,
        text: 'Line three before target.'
      },
      {
        seq: 4,
        channel: 'tab',
        speakerId: 'tab:s1',
        speaker: 'Priya',
        color: '#f6b94a',
        startMs: 32_000,
        endMs: 42_000,
        text: 'We agreed to ship the dark notes UI on Friday.'
      },
      {
        seq: 5,
        channel: 'mic',
        speakerId: 'mic:you',
        speaker: 'Kaushal',
        color: '#2cc6d2',
        startMs: 44_000,
        endMs: 50_000,
        text: 'Line one after target.'
      }
    ],
    moments: [{ atMs: 32_000, label: 'Ship decision' }],
    notes: {
      title: 'Weekly Sync',
      summary: 'Shipped dark notes UI plan.',
      keyPoints: ['Shipped dark notes UI plan.'],
      decisions: [
        {
          text: 'Ship dark notes UI on Friday',
          atMs: 32_000,
          quote: 'We agreed to ship the dark notes UI on Friday.'
        }
      ],
      actionItems: [
        {
          owner: 'Priya',
          ownerSpeakerId: 'tab:s1',
          task: 'Verify contrast ratios',
          due: 'Friday',
          atMs: 32_000,
          quote: 'We agreed to ship the dark notes UI on Friday.'
        }
      ],
      openQuestions: []
    },
    ...overrides
  };
}

describe('Notes UI components', () => {
  it('TrustChip renders state-aware badges for 0/0, partial, and all-verified', () => {
    const zeroHtml = renderToStaticMarkup(<TrustChip verifiedCount={0} totalCount={0} />);
    expect(zeroHtml).toContain('No items to verify');
    expect(zeroHtml).toContain('bg-surface-2');
    expect(zeroHtml).not.toContain('bg-success-bg');

    const partialHtml = renderToStaticMarkup(<TrustChip verifiedCount={1} totalCount={2} />);
    expect(partialHtml).toContain('1 of 2 verified');
    expect(partialHtml).toContain('bg-warn-bg');

    const allHtml = renderToStaticMarkup(<TrustChip verifiedCount={2} totalCount={2} />);
    expect(allHtml).toContain('All 2 items verified');
    expect(allHtml).toContain('bg-success-bg');
  });

  it('DecisionCard and ActionItemRow distinguish Verified vs Not verified with reason', () => {
    const unverifiedDecisionHtml = renderToStaticMarkup(
      <DecisionCard
        index={0}
        decision={{
          text: 'Unbacked decision',
          atMs: 90_000,
          quote: 'Not in transcript'
        }}
        speakerName="Priya"
        verified={false}
        unverifiedReason="Quote not found verbatim in the transcript"
        onOpenEvidence={() => {}}
      />
    );
    expect(unverifiedDecisionHtml).toContain('Not verified');
    expect(unverifiedDecisionHtml).toContain('Quote not found verbatim in the transcript');
    expect(unverifiedDecisionHtml).toContain('data-unverified="true"');
    expect(unverifiedDecisionHtml).toContain('bg-warn-bg');

    const verifiedActionHtml = renderToStaticMarkup(
      <ActionItemRow
        index={0}
        item={{
          owner: null,
          ownerSpeakerId: null,
          task: 'Audit routes',
          due: null,
          atMs: 32_000,
          quote: 'We agreed to ship the dark notes UI on Friday.'
        }}
        isOwner={true}
        checked={false}
        onToggleCheck={() => {}}
        verified={true}
        onOpenEvidence={() => {}}
      />
    );
    expect(verifiedActionHtml).toContain('Verified');
    expect(verifiedActionHtml).toContain('Unassigned');
    expect(verifiedActionHtml).toContain('No date stated');
  });

  it('DecisionCard and ActionItemRow are memoized with React.memo', () => {
    expect((DecisionCard as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for('react.memo')
    );
    expect((ActionItemRow as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for('react.memo')
    );
  });

  it('SharedNotesView reflects renamed speaker across pills and transcript', () => {
    const payload = makePayload({
      speakers: [
        { id: 'mic:you', color: '#2cc6d2', displayName: 'Kaushal', aliasOf: null },
        { id: 'tab:s1', color: '#f6b94a', displayName: 'Priya Sharma', aliasOf: null }
      ],
      segments: makePayload().segments.map((seg) =>
        seg.speakerId === 'tab:s1' ? { ...seg, speaker: 'Priya Sharma' } : seg
      )
    });

    const html = renderToStaticMarkup(<SharedNotesView data={payload} isOwner={true} />);
    expect(html).toContain('Priya Sharma');
    expect(html).not.toContain('This was a short meeting'); // normal 5-segment 20m meeting
  });

  it('SharedNotesView renders short meeting banner when duration < 1 min or segments < 3', () => {
    const shortPayload = makePayload({
      meeting: {
        title: 'Quick Ping',
        startedAt: '2026-12-04T09:00:00.000Z',
        endedAt: '2026-12-04T09:00:25.000Z',
        status: 'ended',
        language: 'en',
        allowPublicAsk: false
      },
      segments: makePayload().segments.slice(0, 1)
    });
    const html = renderToStaticMarkup(<SharedNotesView data={shortPayload} isOwner={false} />);
    expect(html).toContain('This was a short meeting');
    expect(html).toContain('View transcript');
  });

  it('ShareCard renders active link controls and revoked state without modal', () => {
    const activeHtml = renderToStaticMarkup(
      <ShareCard
        shareUrl="https://wrapup.local/n/abc"
        shareExpiresAt={null}
        allowPublicAsk={true}
        onCopyLink={() => {}}
        onSetExpiry={async () => {}}
        onRevoke={async () => {}}
        onTogglePublicAsk={async () => {}}
      />
    );
    expect(activeHtml).toContain('https://wrapup.local/n/abc');
    expect(activeHtml).toContain('Revoke');
    expect(activeHtml).toContain('role="switch"');

    const revokedHtml = renderToStaticMarkup(
      <ShareCard
        shareUrl={null}
        shareExpiresAt={null}
        allowPublicAsk={false}
        onCopyLink={() => {}}
        onSetExpiry={async () => {}}
        onRevoke={async () => {}}
        onTogglePublicAsk={async () => {}}
      />
    );
    expect(revokedHtml).toContain('Link revoked');
    expect(revokedHtml).toContain('Create share link');
  });

  it('EvidenceDrawer renders accessible dialog with surrounding transcript lines', () => {
    const payload = makePayload();
    const html = renderToStaticMarkup(
      <EvidenceDrawer
        items={[
          {
            kind: 'decision',
            index: 0,
            title: 'Ship dark notes UI on Friday',
            atMs: 32_000,
            quote: 'We agreed to ship the dark notes UI on Friday.',
            speakerName: 'Priya',
            speakerId: 'tab:s1',
            speakerColor: '#f6b94a',
            verified: true
          }
        ]}
        activeIndex={0}
        segments={payload.segments}
        onClose={() => {}}
        onChangeIndex={() => {}}
        onOpenInTranscript={() => {}}
      />
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Line one before target.');
    expect(html).toContain('Line two before target.');
    expect(html).toContain('Line three before target.');
    expect(html).toContain('Line one after target.');
    expect(html).toContain('Open in full transcript');
  });

  it('Public SSR view renders complete notes without owner controls or internal tokens', () => {
    const payload = makePayload();
    const html = renderToStaticMarkup(
      <SharedNotesView data={payload} isOwner={false} publicToken="public-tok-xyz" />
    );

    expect(html).toContain('Weekly Sync');
    expect(html).toContain('Shipped dark notes UI plan.');
    expect(html).toContain('Ship dark notes UI on Friday');
    expect(html).toContain('Verify contrast ratios');
    expect(html).toContain('We agreed to ship the dark notes UI on Friday.');

    // Owner controls & internal tokens must never appear in public SSR HTML
    expect(html).not.toContain('Share Notes');
    expect(html).not.toContain('Link revoked');
    expect(html).not.toContain('wrapup_owner_token');
    expect(html).not.toContain('Send selected to Jira');
  });

  it('Public not-found view renders plain unavailable message with no data', () => {
    const html = renderToStaticMarkup(<PublicNotesNotFound />);
    expect(html).toContain('This link is no longer available.');
  });
});
