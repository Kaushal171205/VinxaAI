import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDeepgramStreamUrl } from '../deepgram.js';
import {
  normalizeHinglishTranscript,
  romanizeDevanagariToHinglish
} from '../hinglishNormalizer.js';

describe('Deepgram Nova-3 Multilingual (Hinglish) & Optional Normalizer', () => {
  it('buildDeepgramStreamUrl configures model=nova-3, language=multi, and language_hint=en&hi', () => {
    const url = new URL(buildDeepgramStreamUrl({ channel: 'tab', diarize: true, sampleRate: 16000 }));
    assert.equal(url.origin + url.pathname, 'wss://api.deepgram.com/v1/listen');
    assert.equal(url.searchParams.get('model'), 'nova-3');
    assert.equal(url.searchParams.get('language'), 'multi');
    assert.deepEqual(url.searchParams.getAll('language_hint'), ['en', 'hi']);
    assert.equal(url.searchParams.get('diarize'), 'true');
  });

  it('normalizeHinglishTranscript preserves Devanagari untouched when disabled (default)', () => {
    const input = 'कल हम meeting में project architecture discuss करेंगे.';
    assert.equal(normalizeHinglishTranscript(input, { enabled: false }), input);
    assert.equal(normalizeHinglishTranscript(input), input);
  });

  it('romanizeDevanagariToHinglish converts Devanagari tokens to Roman Hinglish while keeping English words intact', () => {
    const input = 'कल हम meeting में project architecture discuss करेंगे.';
    const output = romanizeDevanagariToHinglish(input);
    assert.equal(output, 'kal hum meeting mein project architecture discuss karenge.');
  });

  it('romanizeDevanagariToHinglish leaves pure Roman Hinglish / English completely unchanged', () => {
    const input = 'Kal hum meeting mein project architecture discuss karenge.';
    assert.equal(romanizeDevanagariToHinglish(input), input);
  });

  it('romanizeDevanagariToHinglish cleanly normalizes corporate loanwords in Devanagari', () => {
    const input = 'कल सुबह क्लाइंट मीटिंग में प्रोजेक्ट बजट और डेडलाइन फाइनल करेंगे और रिपोर्ट शेयर करेंगे.';
    const output = romanizeDevanagariToHinglish(input);
    assert.match(output, /kal subah client meeting mein project budget/i);
    assert.match(output, /deadline/i);
    assert.match(output, /report share karenge/i);
  });

  it('normalizeHinglishTranscript strips Urdu, Tamil, Kannada, and other non-Hinglish scripts while keeping Hinglish', () => {
    assert.equal(normalizeHinglishTranscript('اردو ٹیسٹ', { enabled: true }), '');
    assert.equal(normalizeHinglishTranscript('தமிழ் பேச்சு', { enabled: true }), '');
    assert.equal(normalizeHinglishTranscript('ಕನ್ನಡ ಮಾತು', { enabled: true }), '');

    const mixed = 'आज ہم meeting में தமிழ் budget discuss करेंगे ಕನ್ನಡ.';
    assert.equal(
      normalizeHinglishTranscript(mixed, { enabled: true }),
      'aaj meeting mein budget discuss karenge.'
    );
  });
});
