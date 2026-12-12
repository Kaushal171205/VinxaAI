import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hungarianMaximize, scoreDiarization } from '../evalMetrics.js';

describe('one-to-one diarization scoring', () => {
  it('Hungarian assigns each column at most once', () => {
    // Row 0 strongly overlaps both speakers; greedy-per-ID would map both rows to speaker 0.
    const weights = [
      [100, 90],
      [80, 10]
    ];
    const assignment = hungarianMaximize(weights);
    const cols = assignment.filter((c) => c >= 0);
    assert.equal(new Set(cols).size, cols.length);
    // Max total is 90+80 (row0->col1, row1->col0), not 100+10
    const total = assignment.reduce((sum, col, row) => sum + (col >= 0 ? weights[row][col] : 0), 0);
    assert.equal(total, 170);
  });

  it('a split of one true speaker across two detected IDs lowers word match', () => {
    const groundTruth = [{ startMs: 0, endMs: 10000, speaker: 'Priya' }];

    const intact = scoreDiarization(
      [
        {
          speakerId: 'tab:0',
          startMs: 0,
          endMs: 10000,
          text: 'one two three four five six seven eight'
        }
      ],
      groundTruth
    );

    const split = scoreDiarization(
      [
        { speakerId: 'tab:0', startMs: 0, endMs: 4000, text: 'one two three four' },
        { speakerId: 'tab:1', startMs: 4000, endMs: 10000, text: 'five six seven eight' }
      ],
      groundTruth
    );

    assert.equal(intact.wordMatchPct, 100);
    assert.equal(intact.splitIds, 0);
    assert.equal(intact.speakerCountError, 0);

    assert.equal(split.splitIds, 1);
    assert.equal(split.speakerCountError, 1);
    assert.equal(split.detectedCount, 2);
    assert.ok(
      split.wordMatchPct < intact.wordMatchPct,
      `expected split word match (${split.wordMatchPct}) < intact (${intact.wordMatchPct})`
    );
    assert.equal(split.correctWords, 4);
    assert.equal(split.totalWords, 8);
  });
});
