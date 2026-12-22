import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assembleReview, filmReviewSamples, reviewFilm } from '../server/film-review.mjs';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { previousFrameUse, continuityChecks } from '../protocol/shot-revision.mjs';

const shots = [[0,5],[5,10],[10,13],[13,15]].map(([start_seconds,end_seconds], i) => ({
  id: ['hook','hero','detail','cta'][i], start_seconds, end_seconds,
}));
const samples = filmReviewSamples(shots);
const observations = Object.fromEntries(shots.map(({ id }) => [id, '商品在画面中']));
const checks = Object.fromEntries(shots.map(({ id }) => [id, {
  before: samples.findIndex(sample => sample.shotId === id) + 1,
  after: samples.findLastIndex(sample => sample.shotId === id) + 1, status: 'seen', reason: '看到目标动作',
}]));
const make = (result, extra) => assembleReview({ samples, observations, audio: [], result: { checks, issues: [], ...result }, ...extra });
test('every cut has evidence immediately before and after', () => {
  assert.equal(samples.length, 34);
  for (const shot of shots) {
    const part = samples.filter(s => s.shotId === shot.id);
    assert.ok(part[0].time - shot.start_seconds < .1 && part.at(-1).time < shot.end_seconds);
    assert.ok(shot.end_seconds - part.at(-1).time < .1);
  }
  assert.equal(make().verdict, 'clear');
});
test('bad indexes, reversed evidence and single-shot conflicts cannot silently pass', () => {
  for (const after of [1, 12, 180, undefined]) {
    assert.equal(make({ checks: { ...checks, hook: { ...checks.hook, after } } }).verdict, 'uncertain');
  }
  assert.equal(make({ issues: [{ frame: 100 }] }).verdict, 'uncertain');
  assert.equal(make({}, { flaggedShots: ['hero'] }).verdict, 'uncertain');
  assert.equal(make({ checks: {} }).verdict, 'uncertain');
});
test('a visible contradiction, bad handoff or missing narration overrides a clean summary', () => {
  const issue = { frame: 26, category: 'physics', severity: 'major', evidence: '物体悬空' };
  const report = make({ issues: [issue] });
  assert.equal(report.issues[0].time, 11.5);
  assert.equal(report.verdict, 'blocked');
  assert.equal(make({ issues: [{...issue, severity:'minor'}] }).verdict, 'minor');
  const mismatch = { checks: { ...checks, hero: { ...checks.hero, status: 'contradicted' } } };
  assert.equal(make(mismatch).verdict, 'uncertain');
  assert.equal(make({ ...mismatch, issues: [{ ...issue, severity: 'minor' }] }).verdict, 'uncertain');
  assert.equal(make({}, { audio: [{ shotId: 'hero' }] }).verdict, 'blocked');
});
test('match only uses approved end frames, cut isolates scenes, manual guides win', () => {
  const match = { matchCamera: true, audited: true, review: { approved: true, endingCheck: { state: 'intact' }, frames: [{}] } };
  assert.equal(previousFrameUse(match), 'start');
  for (const override of [{ explicitStart: true }, { independentScene: true }, { review: null },
    { review: { ...match.review, approved: false } }, { matchCamera: false }]) {
    assert.equal(previousFrameUse({ ...match, ...override }), 'review-only');
  }
  assert.equal(previousFrameUse({ ...match, matchCamera: false, appearance: true }), 'appearance');
  assert.equal(previousFrameUse({ ...match, audited: false }), 'reference');
  const selection = [{shotId:'hook', videoUrl:'new'}, {shotId:'hero', attemptNumber:2}];
  const continuity = {shotId:'hook', sourceVideoUrl:'old', usedForGeneration:true, purpose:'start'};
  assert.equal(continuityChecks(selection, [{number:2, continuity}]).length, 1);
});

import { compactTimeline } from '../server/compact-cut.mjs';
test('compact cut preserves all spoken intervals and reserves two seconds for the end card', () => {
  const cues = shots.map(shot => ({shotId:shot.id,start:shot.start_seconds+.1,end:shot.start_seconds+1.3,spoken:true}));
  const cut = compactTimeline(shots, cues);
  assert.equal(cut.duration, 10);
  assert.equal(cut.video.at(-1).duration, 2);
  assert.ok(Math.abs(cut.audio.reduce((sum, item) => sum + item.duration, 0) - 10) < .001);
  for (const [index, cue] of cues.entries()) {
    const mapped = cut.captions[index];
    assert.ok(Math.abs(mapped.end - mapped.start - (cue.end - cue.start)) < .001);
  }
  assert.equal(compactTimeline(shots, [{...cues[0],end:4.8}]), null);
  assert.equal(compactTimeline(shots.slice(1), []), null);
  assert.equal(compactTimeline(shots, []).captions.length, 0);
});

test('action evidence controls proof without clearing independent film issues', () => {
  const marketing = { shotId: 'hero', sellingPoint: '单手操作', proof: '按下实体开关' };
  const coarse = { proofCheck: { status: 'seen', frame: checks.hero.before, reason: '手出现在开关附近' } };
  const evidence = { before: samples[11], action: samples[14], after: samples[16] };
  const uncertain = make(coarse, { marketing, actionReview: { status: 'uncertain', reason: '手挡住了按键' } });
  assert.equal(uncertain.verdict, 'uncertain');
  assert.equal(uncertain.proofCheck.status, 'uncertain');
  assert.deepEqual(uncertain.issues, []);

  const verified = { status: 'seen', evidence, reason: '开关下移后回弹' };
  const report = make(coarse, { marketing, actionReview: verified, audio: [{ shotId: 'cta' }] });
  assert.equal(report.verdict, 'blocked');
  assert.equal(report.proofCheck.status, 'seen');

  const rejected = make(coarse, { marketing, actionReview: { ...verified, status: 'missing', reason: '手离开后开关与原来位置一致，全程悬空' } });
  assert.equal(rejected.verdict, 'blocked');
  assert.equal(rejected.issues[0].time, evidence.action.time);
  assert.equal(rejected.issues[0].shotId, 'hero');
});

test('automatic review extracts timestamped evidence and rejects invalid action citations', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ad-film-check-'));
  const runFfmpeg = args => promisify(execFile)(ffmpeg, ['-loglevel', 'error', ...args]);
  try {
    await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=128x72:r=24:d=2', '-pix_fmt', 'yuv420p', path.join(root, 'ad.mp4')]);
    const filmShots = [
      { id: 'hero', start_seconds: 0, end_seconds: 1 },
      { id: 'detail', start_seconds: 1, end_seconds: 2 },
    ];
    const output = { videoUrl: '/media/ad.mp4' };
    const job = {
      storyboard: { shots: filmShots, campaign: {} },
      product: { name: '台灯' },
      planProvenance: { marketing: { shotId: 'hero', sellingPoint: '可调角度', proof: '灯头改变角度' } },
    };
    const overview = {
      summary: '展示灯头',
      checks: {
        hero: { before: 1, after: 3, status: 'seen', reason: '镜头展示灯具' },
        detail: { before: 4, after: 6, status: 'seen', reason: '清楚展示灯具细节' },
      },
      proofCheck: { status: 'missing', frame: 2, reason: '约半秒一帧的初查中看不清灯头变化', evidenceMode: 'state_change' },
      issues: [],
    };
    for (const [action, visibility] of [[8, 'visible'], [1, 'visible'], [99, 'visible'], [8, 'obscured']]) {
      const passed = action === 8 && visibility === 'visible';
      let calls = 0;
      const review = await reviewFilm({
        job, output, mediaRoot: root, storageRoot: root, runFfmpeg,
        askPlanner: async ({ imagePaths }) => {
          calls++;
          if (calls === 1) return { part1: '商品近景', part2: '细节展示' };
          if (calls === 2) return overview;
          assert.equal(imagePaths.length, 18);
          assert.match(imagePaths[0].label, /卖点镜头/);
          assert.match(imagePaths.at(-1).label, /相邻镜头/);
          assert.equal((await readFile(imagePaths[7].path)).readUInt16BE(), 0xffd8);
          return { status: 'seen', visibility, reason: '灯头由朝右变为朝下', before: 2, action, after: 17 };
        },
      });
      assert.equal(calls, 3);
      assert.deepEqual(review.issues, []);
      assert.equal(review.verdict, passed ? 'clear' : 'uncertain');
      if (passed) {
        assert.ok(review.proofCheck.actionEvidence.after.time > 1);
        assert.ok(review.proofCheck.time > 0 && review.proofCheck.time < 1);
        assert.equal((await readFile(path.join(root, review.proofCheck.url.replace('/media/', '')))).readUInt16BE(), 0xffd8);
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
