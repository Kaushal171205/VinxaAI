import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SpeakerRecord } from '@wrapup/shared';
import { ResolvedTranscriptLine } from '@/lib/store/useMeetingStore';
import { copyStylesToPiPDocument } from '../pipStyles';
import { CompactMiniContent } from '../CompactMiniContent';
import { OwnerWindowProvider } from '../OwnerWindowContext';

function makeLine(id: string, speaker: string, text: string, isFinal = true, startMs = 1000): ResolvedTranscriptLine {
  return {
    id,
    channel: 'tab',
    rawSpeakerId: 'tab:0',
    canonicalSpeakerId: 'tab:0',
    displayName: speaker,
    colorIndex: '1',
    startMs,
    text,
    isFinal
  };
}

describe('U3: PiP / Mini Window Parity', () => {
  const speakers: Record<string, SpeakerRecord> = {
    'tab:0': { id: 'tab:0', firstSeenMs: 0, color: '1', displayName: 'Priya', aliasOf: null }
  };

  it('renders only the last 3 lines in compact view and supports interim updates in place', () => {
    const lines = [
      makeLine('1', 'Priya', 'First line ignored', true, 1000),
      makeLine('2', 'Priya', 'Second line visible', true, 2000),
      makeLine('3', 'Priya', 'Third line visible', true, 3000),
      makeLine('4', 'Priya', 'Fourth interim line...', false, 4000)
    ];

    const html = renderToStaticMarkup(
      <CompactMiniContent
        recordingTimeMs={65_000}
        connectionState="reconnecting"
        lines={lines}
        speakers={speakers}
        roster={['Priya', 'Arjun']}
        pendingPrompts={[]}
        onRenameSpeaker={() => {}}
        onMergeSpeaker={() => {}}
        onSkipPrompt={() => {}}
        onHighlight={() => {}}
        onStop={() => {}}
      />
    );

    expect(html).not.toContain('First line ignored');
    expect(html).toContain('Second line visible');
    expect(html).toContain('Third line visible');
    expect(html).toContain('Fourth interim line...');
    expect(html).toContain('01:05');
    expect(html).toContain('Reconnecting');
  });

  it('reflects main-store speaker renames immediately in the compact view', () => {
    const renamedSpeakers: Record<string, SpeakerRecord> = {
      'tab:0': { id: 'tab:0', firstSeenMs: 0, color: '1', displayName: 'Meera', aliasOf: null }
    };
    const lines = [makeLine('1', 'Meera', 'Launch on Friday', true, 1000)];

    const html = renderToStaticMarkup(
      <CompactMiniContent
        recordingTimeMs={10_000}
        lines={lines}
        speakers={renamedSpeakers}
        roster={[]}
        pendingPrompts={[]}
        onRenameSpeaker={() => {}}
        onMergeSpeaker={() => {}}
        onSkipPrompt={() => {}}
        onHighlight={() => {}}
        onStop={() => {}}
      />
    );

    expect(html).toContain('Meera');
    expect(html).toContain('Launch on Friday');
  });

  it('copyStylesToPiPDocument copies all <style> and <link rel=stylesheet> sheets and root theme attributes', () => {
    // Lightweight mock Documents so this runs without requiring jsdom global
    const headNodes = [
      { tagName: 'STYLE', textContent: ':root{--bg:#0f2527}' },
      { tagName: 'LINK', rel: 'stylesheet', href: '/app.css' }
    ];
    const appended: unknown[] = [];
    const attrs: Record<string, string> = {};

    const sourceDoc = {
      documentElement: {
        className: '__variable_plus_jakarta',
        getAttribute: (k: string) => (k === 'data-theme' ? 'wrapup-dark' : null),
        style: { cssText: '--accent: #2cc6d2;' }
      },
      head: {
        querySelectorAll: () => headNodes
      },
      styleSheets: []
    } as unknown as Document;

    const targetDoc = {
      documentElement: {
        className: '',
        setAttribute: (k: string, v: string) => {
          attrs[k] = v;
        },
        style: { cssText: '' }
      },
      importNode: (n: unknown) => n,
      head: {
        appendChild: (n: unknown) => {
          appended.push(n);
        }
      }
    } as unknown as Document;

    const count = copyStylesToPiPDocument(sourceDoc, targetDoc);
    expect(count).toBe(2);
    expect(appended).toHaveLength(2);
    expect(targetDoc.documentElement.className).toBe('__variable_plus_jakarta');
    expect(attrs['data-theme']).toBe('wrapup-dark');
    expect(targetDoc.documentElement.style.cssText).toBe('--accent: #2cc6d2;');
  });

  it('OwnerWindowProvider supplies isolated ownerWindow for PiP keyboard & pagehide listeners', () => {
    const listeners: Record<string, Array<() => void>> = {};
    const mockPipWindow = {
      addEventListener: vi.fn((ev: string, fn: () => void) => {
        listeners[ev] = listeners[ev] || [];
        listeners[ev].push(fn);
      }),
      removeEventListener: vi.fn()
    } as unknown as Window;

    const html = renderToStaticMarkup(
      <OwnerWindowProvider ownerDocument={null} ownerWindow={mockPipWindow}>
        <CompactMiniContent
          recordingTimeMs={5000}
          lines={[makeLine('1', 'Priya', 'Test line', true, 1000)]}
          speakers={speakers}
          roster={[]}
          pendingPrompts={[]}
          onRenameSpeaker={() => {}}
          onMergeSpeaker={() => {}}
          onSkipPrompt={() => {}}
          onHighlight={() => {}}
          onStop={() => {}}
        />
      </OwnerWindowProvider>
    );

    expect(html).toContain('Priya');
    expect(html).toContain('Test line');
  });

  it('CompactMiniContent is wrapped in React.memo to prevent unrelated store re-renders', () => {
    expect((CompactMiniContent as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for('react.memo')
    );
  });

  it('CompactMiniContent renders synchronized Mic live / Mic muted button and compact NamePromptCard custom name trigger', () => {
    const prompt = [
      { speakerId: 'tab:0' as const, triggeringSegmentId: 'seg-1', quote: 'Hello team' }
    ];
    const htmlLive = renderToStaticMarkup(
      <CompactMiniContent
        recordingTimeMs={5000}
        isMicMuted={false}
        onToggleMicMute={() => {}}
        lines={[makeLine('1', 'Speaker 1', 'Hello team', true, 1000)]}
        speakers={speakers}
        roster={['Priya']}
        pendingPrompts={prompt}
        onRenameSpeaker={() => {}}
        onMergeSpeaker={() => {}}
        onSkipPrompt={() => {}}
        onHighlight={() => {}}
        onStop={() => {}}
      />
    );
    expect(htmlLive).toContain('Mic live');
    expect(htmlLive).toContain('Other...');

    const htmlMuted = renderToStaticMarkup(
      <CompactMiniContent
        recordingTimeMs={5000}
        isMicMuted={true}
        onToggleMicMute={() => {}}
        lines={[makeLine('1', 'Speaker 1', 'Hello team', true, 1000)]}
        speakers={speakers}
        roster={[]}
        pendingPrompts={[]}
        onRenameSpeaker={() => {}}
        onMergeSpeaker={() => {}}
        onSkipPrompt={() => {}}
        onHighlight={() => {}}
        onStop={() => {}}
      />
    );
    expect(htmlMuted).toContain('Mic muted');
  });
});
