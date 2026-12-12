import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelUtteranceMux, stitchTranscript } from '../utterance.js';
import { SttResult } from '../SttAdapter.js';

function part(overrides: Partial<SttResult> & Pick<SttResult, 'text' | 'startMs' | 'endMs'>): SttResult {
  return {
    isFinal: true,
    ...overrides
  };
}

describe('utterance assembly', () => {
  it('stitches overlapping Deepgram is_final chunks without repeating words', () => {
    assert.equal(
      stitchTranscript('yeah so my credit card number is two two', 'two two three three'),
      'yeah so my credit card number is two two three three'
    );
    assert.equal(stitchTranscript('hello team', 'hello team we should ship'), 'hello team we should ship');
  });

  it('emits one committed line for multiple is_final chunks until speech_final', () => {
    const mux = new ChannelUtteranceMux();
    const growing = mux.ingest({
      isFinal: true,
      speechFinal: false,
      results: [part({ text: 'yeah so my credit card number is two two', startMs: 0, endMs: 3260, speakerId: 0 })]
    });
    assert.equal(growing.length, 1);
    assert.equal(growing[0].isFinal, false);
    const id = growing[0].utteranceId;

    const more = mux.ingest({
      isFinal: true,
      speechFinal: true,
      results: [part({ text: 'two two three three three three', startMs: 3260, endMs: 5500, speakerId: 0 })]
    });
    assert.equal(more.length, 1);
    assert.equal(more[0].isFinal, true);
    assert.equal(more[0].utteranceId, id);
    assert.equal(
      more[0].text,
      'yeah so my credit card number is two two three three three three'
    );
  });

  it('replaces interims in place with a stable utterance id', () => {
    const mux = new ChannelUtteranceMux();
    const a = mux.ingest({
      isFinal: false,
      speechFinal: false,
      results: [part({ text: 'hello', startMs: 0, endMs: 400, isFinal: false })]
    });
    const b = mux.ingest({
      isFinal: false,
      speechFinal: false,
      results: [part({ text: 'hello team', startMs: 0, endMs: 900, isFinal: false })]
    });
    assert.equal(a[0].utteranceId, b[0].utteranceId);
    assert.equal(b[0].isFinal, false);
  });

  it('immediately commits previous speaker utterance when a new speaker starts', () => {
    const mux = new ChannelUtteranceMux();
    const first = mux.ingest({
      isFinal: true,
      speechFinal: false,
      results: [part({ text: 'Hello from speaker zero', startMs: 0, endMs: 900, speakerId: 0 })]
    });
    assert.equal(first.length, 1);
    assert.equal(first[0].isFinal, false);

    const switched = mux.ingest({
      isFinal: true,
      speechFinal: false,
      results: [part({ text: 'Hi from speaker one', startMs: 950, endMs: 1400, speakerId: 1 })]
    });
    assert.equal(switched.length, 2);
    assert.equal(switched[0].speakerId, 0);
    assert.equal(switched[0].isFinal, true);
    assert.equal(switched[1].speakerId, 1);
    assert.equal(switched[1].isFinal, false);
  });
});
