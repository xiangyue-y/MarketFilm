import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { pairFor, comparison, rethink, mountResolution } from '../server/agents/resolution.mjs';
import { loadRepairs } from '../server/agents/memory.mjs';
import { projectProgress, releaseCheck } from '../src/project-delivery.mjs';

function fixture() {
  function film(id) {
    return {
      id,
      model: 'H3',
      assetId: 'prod',
      status: 'completed',
      product: { name: '雨伞' },
      referencePath: '/private/product.png',
      videoUrl: '/media/' + id + '.mp4',
      storyboard: { shots: [{ id: 'hook', label: '手柄', voiceover: '握住弯钩' }] },
      selectedShots: [{ shotId: 'hook', attemptNumber: 1 }],
      attempts: [{ number: 1, shotId: 'hook', review: { status: 'completed', approved: false, issues: [] } }],
      filmReviews: {
        [id + '.mp4']: {
          issues: [
            { shotId: 'detail', severity: 'major', evidence: 'wrong shot' },
            {
              shotId: 'hook',
              time: 2,
              category: 'motion',
              severity: 'major',
              evidence: '手掌遮住' + id,
              url: '/media/' + id + '-evidence-v3/frame-4.jpg',
            },
          ],
        },
      },
    };
  }
  const parent = film('root'),
    candidate = film('new');
  parent.studio = {
    candidateId: 'new',
    locked: [],
    firstReview: { shotId: 'hook' },
    secondReview: { kind: 'manual' },
    summary: '仍未拍清',
  };
  candidate.studioParent = 'root';
  candidate.userRevision = { shotId: 'hook', sourceJobId: 'root', adoption: 'candidate', feedback: '遮住手柄' };
  const jobs = new Map([
    [parent.id, parent],
    [candidate.id, candidate],
  ]);
  return { parent, candidate, jobs, pair: pairFor(candidate, jobs) };
}

const action = (name, args = {}) => ({ name, args: { reason: '核对', ...args } });
test('two versions retain evidence for the same shot and require a matching source', () => {
  const { pair, candidate, parent, jobs } = fixture();
  const review = comparison(pair);
  assert.equal(review.before.description, '手掌遮住root');
  assert.equal(review.after.description, '手掌遮住new');
  assert.equal(review.after.scope, '成片');
  assert.equal(review.canRethink, true);
  parent.studio.locked = ['hook'];
  assert.equal(pairFor(candidate, jobs), null);
  parent.studio.locked = [];
  candidate.userRevision.sourceJobId = 'other';
  assert.equal(pairFor(candidate, jobs), null);
});

test('director must see both versions, cannot render or apply, and returns an editable instruction', async () => {
  const { pair } = fixture();
  const calls = [];
  const steps = [
    action('render'),
    action('compare_evidence'),
    action('suggest', { change: '从侧面展示握柄。', end: '弯钩完整可见' }),
  ];
  const draft = await rethink(
    pair,
    async (spec) => {
      calls.push(spec);
      return steps.shift();
    },
    '/sandbox/media',
  );
  assert.equal(draft.kind, 'draft');
  assert.equal(draft.shotId, 'hook');
  assert.ok(draft.feedback.length <= 300);
  assert.ok(!draft.feedback.includes('。。'));
  assert.ok(!calls[0].tools.some((t) => t.name === 'suggest'));
  assert.deepEqual(calls.at(-1).images, [
    '/sandbox/media/root-evidence-v3/frame-4.jpg',
    '/sandbox/media/new-evidence-v3/frame-4.jpg',
  ]);
  assert.ok(calls.every((c) => c.tools.every((t) => !['retake', 'render', 'apply'].includes(t.name))));
  assert.equal(pair.candidate.userRevision.adoption, 'candidate');
});

test('missing evidence or unsafe path cannot authorize an evidence-based proposal', async () => {
  const { pair, candidate } = fixture();
  candidate.filmReviews['new.mp4'].issues[1].url = '/media/../other.jpg';
  const steps = [action('compare_evidence'), action('manual')];
  const result = await rethink(
    pair,
    async (spec) => {
      assert.equal(
        spec.tools.some((t) => t.name === 'suggest'),
        false,
      );
      return steps.shift();
    },
    '/sandbox/media',
  );
  assert.equal(result.kind, 'manual');
});

test('resolution endpoints refuse early adoption, cache a draft and remember a deliberate original selection', async (t) => {
  const { jobs, candidate, parent } = fixture();
  const app = express();
  const steps = [action('compare_evidence'), action('suggest', { change: '侧拍', end: '弯钩可见' })];
  let calls = 0;
  mountResolution(app, {
    jobs,
    mediaRoot: '/media',
    publicJob: (j) => j,
    save: async (j, p) => Object.assign(j, p),
    choose: async () => {
      calls++;
      return steps.shift();
    },
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const post = (name) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/jobs/new/' + name, { method: 'POST' });
  parent.status = 'reviewing';
  assert.equal((await post('keep-original')).status, 409);
  assert.equal((await post('rethink')).status, 409);
  parent.status = 'completed';
  const draft = await (await post('rethink')).json();
  assert.equal(draft.advice.kind, 'draft');
  assert.deepEqual(await (await post('rethink')).json(), draft);
  assert.equal(calls, 2);
  candidate.userRevision.adoption = 'applied';
  assert.equal((await post('keep-original')).status, 200);
  assert.ok(candidate.userRevision.keptOriginalAt);
  assert.equal(candidate.userRevision.adoption, 'candidate');
  assert.equal(releaseCheck(candidate, { videoUrl: candidate.videoUrl }).pending, true);
  const progress = projectProgress({ runs: ['new', 'root'], draft: {} }, jobs);
  assert.equal(progress.latest.id, 'root');
  assert.equal(progress.playable.id, 'root');
  const history = loadRepairs(jobs.values(), { ...parent, id: 'future' });
  assert.equal(history[0].preference, 'original');
  assert.ok(!JSON.stringify(history).includes('遮住手柄'));
});

test('restart keeps reviewable films, marks interrupted operations and never grants approval', async () => {
  const { recoverStudio } = await import('../server/agents/recovery.mjs');
  const restart = { status: 'reviewing', studio: { events: [{ state: 'done' }, { state: 'running' }] } };
  const missing = structuredClone(restart);
  recoverStudio(restart, true);
  assert.equal(restart.status, 'completed');
  assert.equal(restart.studio.outcome, 'manual');
  assert.equal(restart.needsReview, true);
  assert.deepEqual(
    restart.studio.events.map((e) => e.state),
    ['done', 'error'],
  );
  recoverStudio(missing, false);
  assert.equal(missing.status, 'failed');
  assert.equal(missing.studio.phase, 'stopped');
  const approved = { status: 'completed', studio: { outcome: 'pass' } };
  recoverStudio(approved, true);
  assert.equal(approved.studio.outcome, 'pass');
});

test('preferences survive restart, never cross assets or models, can be forgotten', async (t) => {
  const fs = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { preferenceStore } = await import('../server/agents/preferences.mjs');
  const dir = await fs.mkdtemp(tmpdir() + '/xuzhen-preference-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { parent, candidate } = fixture();
  await preferenceStore(dir).save(parent, '保留清晰的商品轮廓');
  const store = preferenceStore(dir);
  assert.equal((await store.read(candidate)).note, '保留清晰的商品轮廓');
  assert.equal(await store.read({ ...parent, assetId: 'other' }), null);
  assert.equal(await store.read({ ...parent, model: 'different' }), null);
  await assert.rejects(store.save(parent, 'x'.repeat(241)));
  await store.save(parent, '');
  assert.equal(await store.read(candidate), null);
});
test('selecting among two retakes retains each review and has only one adopted version', async () => {
  const { parent, candidate, jobs } = fixture();
  const second = { ...structuredClone(candidate), id: 'third' };
  jobs.set(second.id, second);
  parent.studio.rounds = [
    { id: candidate.id, review: { kind: 'repair', reason: '遮挡' } },
    { id: second.id, review: { kind: 'pass', reason: '清楚' } },
  ];
  parent.studio.candidateId = second.id;
  const { selectVersion } = await import('../server/agents/resolution.mjs');
  const save = async (j, p) => Object.assign(j, p);
  assert.equal(comparison(pairFor(candidate, jobs)).summary, '遮挡');
  assert.equal(comparison(pairFor(second, jobs)).approved, true);
  for (const id of ['new', 'third', null]) {
    await selectVersion(parent, id, jobs, save);
    assert.deepEqual(
      [candidate, second].filter((j) => j.userRevision.adoption === 'applied').map((j) => j.id),
      id ? [id] : [],
    );
  }
  await assert.rejects(selectVersion(parent, 'foreign', jobs, save));
});
