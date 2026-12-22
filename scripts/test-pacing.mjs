import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validCuts, pacedShots, rhythms} from '../protocol/pacing.mjs';
import {defaultProduct} from '../protocol/storyboard.mjs';
import {templateExperimentBoard, validateBoard} from '../server/storyboard.mjs';
import {compactTimeline} from '../server/compact-cut.mjs';
import {filmReviewSamples} from '../server/film-review.mjs';

const source = templateExperimentBoard(defaultProduct, {campaign:{}, shots:[5,10,13,15].map(end_seconds=>({kind:'wan',end_seconds}))});
test('every supported pair of cut points survives planning, comparison, inspection and compact export',()=>{
  for (let a=3;a<=6;a++) for (let b=9;b<=11;b++) {
    if (!validCuts(a,b)) continue;
    const board=validateBoard({...source,shots:pacedShots(source.shots,a,b)});
    const baseline=templateExperimentBoard(defaultProduct,board);
    assert.deepEqual(baseline.shots.map(s=>s.end_seconds),[a,b,13,15]);
    assert.equal(filmReviewSamples(board.shots).length,34);
    const compact=compactTimeline(board.shots,[]);
    assert.equal(compact.duration,10);
    assert.deepEqual(compact.video.map(s=>s.start),[0,a,b,13]);
  }
  assert.deepEqual(source.shots.map(s=>s.end_seconds),[5,10,13,15]);
});
test('invalid timing cannot enter rendering',()=>{
  for (const [first,second] of [[1,9],[3,10],[5.1,10],[6,8],[6,12],['5',10]]) {
    assert.throws(()=>pacedShots(source.shots,first,second));
  }
  for(const {lengths:[a,b,c]} of Object.values(rhythms)) {
    assert.equal(a+b+c,15);
    assert.ok(validCuts(a,a+b));
  }
});
