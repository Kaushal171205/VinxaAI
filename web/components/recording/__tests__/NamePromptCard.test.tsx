import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpeakerRecord } from '@wrapup/shared';
import { useMeetingStore, resolveSegmentsList } from '../../../lib/store/useMeetingStore';
import { NamePromptCard } from '../NamePromptCard';
import { PreStopReviewModal } from '../PreStopReviewModal';

describe('Gate M3: NamePromptCard, Roster-Full Variant, and PreStopReviewModal', () => {
  beforeEach(() => {
    useMeetingStore.getState().reset();
  });

  it('enforces mic exclusion, >=4 words rule, and once-per-speaker queuing', () => {
    const store = useMeetingStore.getState();

    // Mic channel never prompts
    store.enqueueSpeakerNew({
      speaker: { id: 'mic:0', firstSeenMs: 100, color: '0', displayName: null, aliasOf: null },
      triggeringSegmentId: 's1',
      quote: 'This is a long mic utterance with many words.'
    });
    expect(useMeetingStore.getState().pendingNamePrompts.length).toBe(0);

    // 1-word filler never prompts
    store.enqueueSpeakerNew({
      speaker: { id: 'tab:0', firstSeenMs: 200, color: '1', displayName: null, aliasOf: null },
      triggeringSegmentId: 's2',
      quote: 'Yeah.'
    });
    expect(useMeetingStore.getState().pendingNamePrompts.length).toBe(0);

    // >= 4 words on tab:0 queues once
    store.enqueueSpeakerNew({
      speaker: { id: 'tab:0', firstSeenMs: 200, color: '1', displayName: null, aliasOf: null },
      triggeringSegmentId: 's3',
      quote: 'Let us review the architecture today.'
    });
    store.enqueueSpeakerNew({
      speaker: { id: 'tab:0', firstSeenMs: 200, color: '1', displayName: null, aliasOf: null },
      triggeringSegmentId: 's4',
      quote: 'Second long utterance from same speaker.'
    });
    expect(useMeetingStore.getState().pendingNamePrompts.length).toBe(1);
  });

  it('renders NamePromptCard with honest copy, quote, roster chips, and Skip', () => {
    const speakers: Record<string, SpeakerRecord> = {
      'tab:0': { id: 'tab:0', firstSeenMs: 200, color: '1', displayName: null, aliasOf: null }
    };
    const html = renderToStaticMarkup(
      React.createElement(NamePromptCard, {
        pendingPrompts: [
          {
            speakerId: 'tab:0',
            triggeringSegmentId: 's3',
            quote: 'Let us review the architecture today.'
          }
        ],
        speakers,
        roster: ['Priya', 'Marcus'],
        onRename: () => {},
        onMerge: () => {},
        onSkip: () => {}
      })
    );
    expect(html).toContain('New voice detected');
    expect(html).toContain('Let us review the architecture today.');
    expect(html).toContain('Priya');
    expect(html).toContain('Marcus');
    expect(html).toContain('Skip');
    expect(html).not.toContain('AI recognized');
  });

  it('switches to roster-full variant when all roster names are used', () => {
    const speakers: Record<string, SpeakerRecord> = {
      'tab:0': { id: 'tab:0', firstSeenMs: 200, color: '1', displayName: 'Priya', aliasOf: null },
      'tab:1': { id: 'tab:1', firstSeenMs: 800, color: '2', displayName: null, aliasOf: null }
    };
    const html = renderToStaticMarkup(
      React.createElement(NamePromptCard, {
        pendingPrompts: [
          {
            speakerId: 'tab:1',
            triggeringSegmentId: 's5',
            quote: 'Can you share the staging link?'
          }
        ],
        speakers,
        roster: ['Priya'],
        onRename: () => {},
        onMerge: () => {},
        onSkip: () => {}
      })
    );
    expect(html).toContain('Is this someone you already named?');
    expect(html).toContain('Priya');
    expect(html).toContain('Someone new...');
  });

  it('renders PreStopReviewModal for remaining unnamed tab speakers', () => {
    const speakers: Record<string, SpeakerRecord> = {
      'mic:0': { id: 'mic:0', firstSeenMs: 100, color: '0', displayName: 'Alex', aliasOf: null },
      'tab:0': { id: 'tab:0', firstSeenMs: 300, color: '1', displayName: null, aliasOf: null }
    };
    const lines = resolveSegmentsList(
      [
        {
          id: 's1',
          channel: 'tab',
          speaker: 'Speaker 2',
          speakerId: 'tab:0',
          startMs: 300,
          text: 'We should deploy on Friday.',
          isFinal: true
        }
      ],
      speakers,
      {}
    );
    const html = renderToStaticMarkup(
      React.createElement(PreStopReviewModal, {
        isOpen: true,
        speakers,
        lines,
        roster: ['Priya'],
        onRename: () => {},
        onMerge: () => {},
        onContinueWithoutNaming: () => {}
      })
    );
    expect(html).toContain('Name Remaining Voices');
    expect(html).toContain('We should deploy on Friday.');
    expect(html).toContain('Enter name for Speaker 2...');
    expect(html).toContain('Continue without naming');
  });
});
