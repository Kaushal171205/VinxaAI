import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SpeakerRecord, SpeakerId } from '@wrapup/shared';
import { scoreSplitCandidate } from '../splitDetector.js';
import {
  detectRuleBasedNameSuggestions,
  validateNameSuggestions
} from '../nameSuggester.js';

describe('Gate B-M1: Split & Name Suggestions', () => {
  it('genuine new speaker after long gap produces no merge suggestion', () => {
    const res = scoreSplitCandidate({
      candidateId: 'tab:0',
      candidateDisplayName: 'Marcus',
      candidateLastEndMs: 3000,
      candidateLastText: 'Let us pause here for questions.',
      newSpeakerId: 'tab:1',
      newSpeakerFirstMs: 9500,
      newSpeakerFirstText: 'I have one question about the rollout.',
      lastActiveTabSpeakerId: 'tab:0',
      recentAvgConfidence: 0.95,
      hadRecentSilence: false,
      canonicalTabCount: 2,
      rosterSize: 3,
      afterGap: false
    });
    assert.equal(res.shouldSuggest, false);
  });

  it('same speaker after 1s dropout with continuing sentence produces merge suggestion', () => {
    const res = scoreSplitCandidate({
      candidateId: 'tab:0',
      candidateDisplayName: 'Priya',
      candidateLastEndMs: 3200,
      candidateLastText: 'We need to finish the migration before',
      newSpeakerId: 'tab:1',
      newSpeakerFirstMs: 4200,
      newSpeakerFirstText: 'we deploy the gateway to production',
      lastActiveTabSpeakerId: 'tab:0',
      recentAvgConfidence: 0.64,
      hadRecentSilence: true,
      canonicalTabCount: 3,
      rosterSize: 2,
      afterGap: false
    });
    assert.equal(res.shouldSuggest, true);
    assert.match(res.reason, /Priya/);
    assert.match(res.reason, /continuing sentence/);
  });

  it('never suggests merging a mic speaker with a tab speaker', () => {
    const res = scoreSplitCandidate({
      candidateId: 'mic:0',
      candidateDisplayName: 'Alex',
      candidateLastEndMs: 3000,
      candidateLastText: 'Before we',
      newSpeakerId: 'tab:0',
      newSpeakerFirstMs: 3500,
      newSpeakerFirstText: 'deploy to staging',
      lastActiveTabSpeakerId: null,
      recentAvgConfidence: 0.5,
      hadRecentSilence: true,
      canonicalTabCount: 2,
      rosterSize: 1,
      afterGap: true
    });
    assert.equal(res.shouldSuggest, false);
    assert.equal(res.score, 0);
  });

  it('drops hallucinated evidence quotes in server-side validation', () => {
    const speakers: SpeakerRecord[] = [
      { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: null, aliasOf: null }
    ];
    const segments = [
      { id: 's1', speakerId: 'tab:0' as SpeakerId, startMs: 100, text: 'Let us review the Q3 budget today.', isFinal: true }
    ];
    const validated = validateNameSuggestions(
      [
        {
          speakerId: 'tab:0',
          name: 'Priya',
          confidence: 0.9,
          evidenceQuote: 'Hi I am Priya from finance', // hallucinated!
          evidenceSegmentId: 's1'
        }
      ],
      segments,
      speakers
    );
    assert.equal(validated.length, 0);
  });

  it('suggests Priya at medium confidence on "Thanks, Priya" followed by reply', () => {
    const speakers: SpeakerRecord[] = [
      { id: 'tab:0', firstSeenMs: 100, color: '0', displayName: 'Marcus', aliasOf: null },
      { id: 'tab:1', firstSeenMs: 4000, color: '1', displayName: null, aliasOf: null }
    ];
    const segments = [
      { id: 's1', speakerId: 'tab:0' as SpeakerId, startMs: 100, text: 'That covers the backend. Thanks, Priya.', isFinal: true },
      { id: 's2', speakerId: 'tab:1' as SpeakerId, startMs: 4000, text: 'Happy to help, I will take the frontend.', isFinal: true }
    ];
    const suggestions = detectRuleBasedNameSuggestions({
      segments,
      speakers,
      roster: ['Priya', 'Marcus']
    });
    assert.equal(suggestions.length, 1);
    assert.equal(suggestions[0].speakerId, 'tab:1');
    assert.equal(suggestions[0].name, 'Priya');
    assert.ok(suggestions[0].confidence >= 0.65 && suggestions[0].confidence <= 0.85);
  });

  it('evaluates /samples/speaker-truth.json and prints each suggestion with truth match', () => {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const truthPath = path.resolve(__dirname, '../../../../samples/speaker-truth.json');
    const samples = JSON.parse(fs.readFileSync(truthPath, 'utf-8')) as Array<{
      id: string;
      roster: string[];
      speakers: SpeakerRecord[];
      segments: Array<{ id: string; speakerId: SpeakerId; startMs: number; endMs: number; text: string; isFinal: boolean }>;
      afterGap: boolean;
      hadRecentSilence: boolean;
      recentAvgConfidence: number;
      truth: {
        expectedMerge: { from: SpeakerId; into: SpeakerId } | null;
        expectedName: { speakerId: SpeakerId; name: string } | null;
      };
    }>;

    for (const sample of samples) {
      const s0 = sample.segments[0];
      const s1 = sample.segments[1];
      const splitRes = scoreSplitCandidate({
        candidateId: s0.speakerId,
        candidateDisplayName: sample.speakers.find((s) => s.id === s0.speakerId)?.displayName,
        candidateLastEndMs: s0.endMs,
        candidateLastText: s0.text,
        newSpeakerId: s1.speakerId,
        newSpeakerFirstMs: s1.startMs,
        newSpeakerFirstText: s1.text,
        lastActiveTabSpeakerId: s0.speakerId,
        recentAvgConfidence: sample.recentAvgConfidence,
        hadRecentSilence: sample.hadRecentSilence,
        canonicalTabCount: sample.speakers.length,
        rosterSize: sample.roster.length,
        afterGap: sample.afterGap
      });

      const nameRes = detectRuleBasedNameSuggestions({
        segments: sample.segments,
        speakers: sample.speakers,
        roster: sample.roster
      });

      const mergeMatch =
        Boolean(sample.truth.expectedMerge) === splitRes.shouldSuggest;
      const nameMatch = sample.truth.expectedName
        ? nameRes.some(
            (n) =>
              n.speakerId === sample.truth.expectedName!.speakerId &&
              n.name === sample.truth.expectedName!.name
          )
        : nameRes.length === 0;

      console.log(
        `[speaker-truth] ${sample.id}: merge=${splitRes.shouldSuggest} (score=${splitRes.score.toFixed(2)}, reason="${splitRes.reason}", match=${mergeMatch}) | name=${nameRes.map((n) => `${n.speakerId}->${n.name}`).join(',') || 'none'} (match=${nameMatch})`
      );

      assert.equal(mergeMatch, true, `Merge truth mismatch on ${sample.id}`);
      assert.equal(nameMatch, true, `Name truth mismatch on ${sample.id}`);
    }
  });
});
