import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { fineActionFamily, fineActionProfile } from '../protocol/fine-action.mjs';
import { applyFineActionReview, evidenceRegion, fineActionDecision, fineActionPoints, hasVisualChange, inspectFineAction, publishFineEvidence } from '../server/fine-action.mjs';
import { chooseReviewedAttempt } from '../server/shot-selection.mjs';

const profile = 'press';
const intent = '同一颗实体键按下后回弹。';
const samples = [0, 0.42, 0.84, 1.26].map(time => ({ time, shotId: 'detail' }));
const stage = (frame, reason) => ({ state: 'verified', frame, reason });
const response = {
  before: stage(1, '按键高于面板'), action: stage(2, '按键边缘降到面板内'),
  after: stage(3, '指尖离开后按键边缘重新高于面板'),
  contradiction: { state: 'none', kind: 'none', frame: 0, reason: '' }, uncertainty: '', repair: '',
};

test('action standards bind explicit actions, with release required only when requested', () => {
  assert.equal(fineActionFamily('右手食指按下一颗顶部实体键并抬起'), 'press');
  assert.equal(fineActionFamily('产品从左手递给顾客'), 'handoff');
  assert.equal(fineActionFamily('水流倒入杯中'), 'pour');
  assert.equal(fineActionFamily('抽出玻璃滴管，露出瓶口'), 'lift');
  assert.equal(fineActionFamily('摆在按键旁边'), null);
  assert.equal(fineActionFamily('按下按键后，把物品递给顾客'), null);
  assert.match(fineActionProfile('press', intent).stages[2], /回到/);
  assert.doesNotMatch(fineActionProfile('press', '按下实体键').stages[2], /回到/);
});

test('local action windows add fast changes and reject global brightness jumps', () => {
  const frame = 96 * 96, count = 61;
  const video = Buffer.alloc(count * frame);
  for (let n = 0; n < count; n++) {
    if (n >= 16) video.fill(50, n * frame, (n + 1) * frame);
    if (n === 37) for (let y = 32; y < 48; y++) video.fill(250, n * frame + y * 96 + 32, n * frame + y * 96 + 48);
  }
  assert.deepEqual(fineActionPoints(video, count, 44).peaks, [37]);
  const points = fineActionPoints(video, count, 44).points;
  for (const n of [0, 35, 37, 39, 42, 44, 60]) assert.ok(points.includes(n));
  assert.equal(evidenceRegion({ located: true, x: 0.1, y: 0, width: 0.005, height: 0.3 }), null);
  assert.equal(evidenceRegion({ located: true, x: 0.9, y: 0, width: 0.2, height: 0.3 }), null);
  assert.ok(evidenceRegion({ located: true, x: 0.3, y: 0.3, width: 0.2, height: 0.2 }).width > 0.2);
  assert.equal(hasVisualChange(Buffer.from([0, 3]), Buffer.from([0, 3])), false);
  assert.equal(hasVisualChange(Buffer.from([0, 3]), Buffer.from([0, 4])), true);
});

test('occlusion, repeated evidence, bad sequence and unresolved contradictions cannot pass', () => {
  const decision = (result) => fineActionDecision(result, samples, profile, intent);
  assert.equal(decision(response).status, 'seen');
  const duplicate = decision({ ...response, action: stage(1, '同一张图') });
  assert.equal(duplicate.status, 'uncertain');
  assert.equal(duplicate.stages[1].state, 'uncertain');
  assert.equal(decision({ ...response, after: stage(0, '无法定位') }).status, 'uncertain');
  assert.equal(decision({ ...response, after: stage(99, '无法定位') }).status, 'uncertain');
  assert.equal(decision({ ...response, action: { state: 'uncertain', frame: 2, reason: '指尖遮挡按键边缘' } }).status, 'uncertain');
  const doubt = { ...response, contradiction: { ...response.contradiction, state: 'uncertain' } };
  assert.equal(decision(doubt).status, 'uncertain');
  const regression = { ...response, contradiction: { state: 'visible', kind: 'regression', frame: 4, priorFrame: 3, reason: '已抬起的手再次落到同一按键' } };
  assert.deepEqual(decision(regression).failure, samples[3]);
  assert.equal(decision(regression).status, 'missing');
  assert.equal(decision({ ...regression, contradiction: { ...regression.contradiction, frame: 0 } }).status, 'uncertain');
  assert.equal(decision({ ...regression, contradiction: { ...regression.contradiction, priorFrame: 4 } }).status, 'uncertain');
});

test('uncertain action cannot pass or trigger a motion-only retry, but confirmed defects can', () => {
  const original = { status: 'completed', issues: [{ category: 'motion_clarity', severity: 'major' }],
    approved: true, retrySupported: true, productIdentityScore: 4, promptMatchScore: 4,
    motionClarityScore: 4, artifactScore: 4, endingCheck: { state: 'intact' } };
  const confirmed = applyFineActionReview(original, { family: profile, status: 'seen' });
  const uncertain = applyFineActionReview(original, { family: profile, status: 'uncertain' });
  assert.equal(uncertain.approved, false);
  assert.equal(uncertain.retrySupported, false);
  const defect = applyFineActionReview(original, { family: profile, status: 'missing', failure: samples[1], reason: '部件无回弹' });
  assert.equal(defect.retrySupported, true);
  assert.equal(defect.issues.at(-1).time_seconds, samples[1].time);
  const first = { videoUrl: 'original', review: confirmed }, worse = { videoUrl: 'retake', review: uncertain };
  assert.equal(chooseReviewedAttempt(first, worse).attempt, first);
  assert.equal(chooseReviewedAttempt(worse, first).attempt, first);
  const visiblyBetter = { ...first, review: { ...confirmed, motionClarityScore: 2 } };
  assert.equal(chooseReviewedAttempt(worse, visiblyBetter).attempt, visiblyBetter);
});

test('actual MP4 is decoded and sampled within the requested time window', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'fine-action-test-'));
  try {
    const video = path.join(directory, 'video.mp4');
    await promisify(execFile)(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=144x256:r=24:d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
    let calls = 0;
    const result = await inspectFineAction({
      video, shot: { id: 'detail', start_seconds: 0.5, end_seconds: 1.5 }, directory, family: profile, proof: intent,
      ask: async ({ imagePaths }) => {
        assert.ok(imagePaths.length >= 5);
        for (const item of imagePaths) assert.ok((await fs.stat(item.path)).size > 0);
        if (!calls++) return { located: true, x: 0.37, y: 0.55, width: 0.30, height: 0.3 };
        return { ...response, action: { state: 'uncertain', frame: 5, reason: '目标部件不可辨认' } };
      },
    });
    assert.equal(calls, 2);
    assert.equal(result.status, 'uncertain');
    assert.equal(result.scannedFrames, 24);
    assert.ok(result.sampledFrames > 12);
    assert.ok(result.region);
    assert.ok(result.stages[0].sample.time >= 0.5 && result.stages[2].sample.time < 1.5);
    await publishFineEvidence(result, directory, 'proof');
    for (const { sample } of result.stages) {
      assert.ok(sample.url && sample.cropUrl);
      assert.equal(sample.file, undefined);
      assert.ok((await fs.stat(path.join(directory, 'proof', path.basename(sample.cropUrl)))).size > 0);
    }
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('static video cannot pass a claimed movement and an unchecked contradiction cannot fail it', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fine-action-grounding-'));
  try {
    const video = path.join(root, 'static.mp4');
    await promisify(execFile)(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=gray:s=160x96:r=24:d=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
    for (const variant of ['motion', 'unsupported']) {
      const directory = path.join(root, variant);
      await fs.mkdir(directory);
      let calls = 0;
      const result = await inspectFineAction({
        video, shot: { id: 'action', start_seconds: 0, end_seconds: 1 }, family: profile, proof: intent, directory,
        ask: async ({ prompt }) => {
          calls++;
          if (calls === 1) return { located: true, x: 0.2, y: 0.2, width: 0.35, height: 0.35 };
          if (calls === 2) return variant === 'motion' ? response : {
            ...response, contradiction: { state: 'visible', kind: 'regression', priorFrame: 3, frame: 5, reason: '报告中的回弹后再按' },
          };
          assert.match(prompt, /报告中的回弹后再按/);
          return { status: 'uncertain', reason: '同一部件状态仍无法核对' };
        },
      });
      assert.equal(calls, variant === 'motion' ? 2 : 3);
      assert.equal(result.status, 'uncertain');
      if (variant === 'motion') assert.match(result.reason, /像素相同/);
      if (variant === 'unsupported') assert.equal(result.repair, undefined);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
