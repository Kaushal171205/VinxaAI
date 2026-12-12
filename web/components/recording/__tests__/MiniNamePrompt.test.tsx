import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpeakerRecord } from '@wrapup/shared';
import { MiniNamePrompt } from '../MiniNamePrompt';

describe('MiniNamePrompt', () => {
  it('asks for a typed name when a new voice appears, even with no roster', () => {
    const speakers: Record<string, SpeakerRecord> = {
      'tab:0': { id: 'tab:0', firstSeenMs: 200, color: '1', displayName: null, aliasOf: null }
    };
    const html = renderToStaticMarkup(
      React.createElement(MiniNamePrompt, {
        prompt: {
          speakerId: 'tab:0',
          triggeringSegmentId: 's1',
          quote: 'Let us review the architecture today.'
        },
        speakers,
        roster: [],
        onRename: () => {},
        onMerge: () => {},
        onSkip: () => {}
      })
    );
    expect(html).toContain('New voice — who is this?');
    expect(html).toContain('Type a name');
    expect(html).toContain('Save');
    expect(html).toContain('Let us review the architecture today.');
  });
});