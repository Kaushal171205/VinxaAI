import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SetupCard } from '../SetupCard';
import { PreflightModal } from '../PreflightModal';

describe('U2: SetupCard & PreflightModal', () => {
  it('renders SetupCard with language options, roster chips, consent checkbox, and Start recording', () => {
    const html = renderToStaticMarkup(
      <SetupCard
        title="Pricing sync"
        userName="Ravi"
        language="multi"
        roster={['Priya', 'Arjun']}
        onChangeTitle={() => {}}
        onChangeUserName={() => {}}
        onChangeLanguage={() => {}}
        onChangeRoster={() => {}}
        onStartRecording={() => {}}
        onOpenPreflight={() => {}}
      />
    );
    expect(html).toContain('Pricing sync');
    expect(html).toContain('Auto-detect');
    expect(html).toContain('Hindi-Hinglish');
    expect(html).toContain('Priya');
    expect(html).toContain('Start recording');
    expect(html).toContain('tell everyone in the meeting');
  });

  it('renders PreflightModal with 3 steps and Test my setup button', () => {
    const html = renderToStaticMarkup(
      <PreflightModal isOpen={true} onProceed={() => {}} onClose={() => {}} />
    );
    expect(html).toContain('Pre-flight Check');
    expect(html).toContain('Test my setup');
    expect(html).toContain('Microphone status');
    expect(html).toContain('Meeting tab audio');
  });
});
