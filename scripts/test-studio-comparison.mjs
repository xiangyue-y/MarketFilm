import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePair, makeControl, mountComparisons } from '../server/agents/comparison.mjs';
import express from 'express';

function example() {
  const original = {
    shots: [
      { id: 'product', kind: 'wan', purpose: '演示使用', end_seconds: 13 },
      { id: 'cta', kind: 'text', end_seconds: 15 },
    ],
  };
  const a = {
    id: 'base',
    mode: 'baseline',
    status: 'completed',
    storyboard: original,
    product: { name: '灯具' },
    assetId: 'lamp',
    seed: 15,
    videoUrl: '/media/base.mp4',
    model: 'H3',
    profile: { fps: 24 },
    outputFormat: '16:9',
    narrationVoice: 'test',
    narrationEnabled: true,
    selectedShots: [{ attemptNumber: 1 }],
    attempts: [{ number: 1, seed: 45, videoUrl: '/media/base-1.mp4' }],
  };
  const b = structuredClone(a);
  b.id = 'agent';
  b.videoUrl = '/media/agent.mp4';
  b.mode = 'audit';
  b.studio = { original: structuredClone(original) };
  b.storyboard.shots[0].purpose = '露出开关';
  return [a, b];
}
test('a fixed control uses the original and preserves seed, product, narration and model', () => {
  const [a, b] = example();
  const control = makeControl(b, (opts) => ({ ...a, ...opts }));
  assert.equal(control.studioControlFor, b.id);
  assert.deepEqual(control.storyboard, a.storyboard);
  assert.notDeepEqual(control.storyboard, b.storyboard);
  validatePair([control, b]);
  assert.throws(() => makeControl(b, () => ({ ...a, model: 'other' })));
});
test('unmatched, re-used and cherry-picked clips cannot be reported as matched', () => {
  for (const change of [
    (b) => b.seed++,
    (b) => b.attempts[0].seed++,
    (b) => b.profile.fps++,
    (b) => (b.assetId = 'new'),
    (b) => (b.studio.original.shots[0].purpose = 'new'),
    (b) => b.attempts.push({ ...b.attempts[0] }),
    (b) => (b.attempts[0].reused = true),
    (b) => (b.userRevision = {}),
    (b) => (b.narrationVoice = 'new'),
  ]) {
    const [a, b] = example();
    change(b);
    assert.throws(() => validatePair([a, b]));
  }
});
test('a duplicate request launches one control only', async (t) => {
  const [a, b] = example(),
    jobs = new Map([[b.id, b]]);
  const app = express();
  const queued = [];
  mountComparisons(app, jobs, {
    storageRoot: 'storage',
    ready: () => true,
    createJob: (opts) => ({ ...a, ...opts }),
    queueJobs: async ([job]) => {
      queued.push(job);
      jobs.set(job.id, job);
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const root = 'http://127.0.0.1:' + server.address().port + '/api/studio/';
  const run = () => fetch(root + 'control/agent', { method: 'POST' });
  assert.equal((await run()).status, 202);
  assert.equal((await run()).status, 409);
  assert.equal(queued.length, 1);
  assert.equal((await (await fetch(root + 'comparisons')).json()).available.length, 1);
});
