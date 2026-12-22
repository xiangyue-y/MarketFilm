import test from 'node:test';
import assert from 'node:assert/strict';
import { collaborate, initialStudio } from '../server/agents/studio.mjs';
import { loop, operation } from '../server/agents/runtime.mjs';
import { readDirection } from '../server/agents/brief.mjs';

const action = (name, args = {}) => ({ name, args: { reason: '测试决策', ...args } });
const first = () => [
  action('study_product'),
  action('handoff', { shotId: 'hook', evidence: '接触可见', method: '侧拍' }),
  action('capabilities'),
  action('render', { link: 'follow', method: '保持主体清晰' }),
  action('submit'),
];
const watch = () => [action('overview'), action('verify', { observation: '看到一个物体' })];
function fixture() {
  const job = {
    id: 'root',
    model: 'H3',
    referencePath: '/private/test',
    outputFormat: '16:9',
    product: { name: '秘密品牌' },
    storyboard: {
      campaign: {},
      shots: [
        {
          id: 'hook',
          kind: 'wan',
          label: '按键',
          visual_prompt: 'product on table',
          start_seconds: 0,
          end_seconds: 6,
        },
        {
          id: 'detail',
          kind: 'wan',
          label: '结果',
          visual_prompt: 'display',
          start_seconds: 6,
          end_seconds: 13,
          camera_transition: 'cut',
        },
        { id: 'cta', kind: 'text', start_seconds: 13, end_seconds: 15 },
      ],
    },
  };
  job.studio = initialStudio(job);
  return job;
}
function fake(job, steps) {
  const calls = [],
    renders = [],
    repairs = [];
  const deps = {
    choose: async (spec) => {
      calls.push(structuredClone(spec));
      const call = steps.shift();
      if (!call) throw Error('missing decision');
      return call;
    },
    history: () => ({}),
    save: async (j, patch) => Object.assign(j, patch),
    render: async (j) => {
      renders.push(j.id);
      j.videoUrl = '/media/' + j.id + '.mp4';
      j.attempts = ['hook', 'detail'].map((shotId, i) => ({
        shotId,
        number: i + 1,
        videoUrl: '/media/shot.mp4',
        review: { status: 'completed', approved: true },
      }));
      j.selectedShots = j.attempts.map((t) => ({ shotId: t.shotId, attemptNumber: t.number }));
    },
    repair: async (source, id, feedback, independent) => {
      repairs.push({ id, feedback, independent });
      return { ...structuredClone(source), id: 'new', videoUrl: '/media/new.mp4', needsReview: false };
    },
    inspect: async (j) =>
      j.fail
        ? { verdict: 'blocked', summary: '未拍清', issues: [{ shotId: 'hook', severity: 'major' }] }
        : { verdict: 'clear', summary: '通过', issues: [] },
    view: async (j, mode) => mode + '.jpg',
    diagnose: async () => ({ points: [{ motion: 0.2 }] }),
    impact: async () => ({ axes: { story: { evidence: '完整' } } }),
  };
  return { deps, calls, renders, repairs };
}
test('reject unauthorized actions and invalid parameters without tool side effects', async () => {
  const log = [];
  let calls = 0;
  const steps = [action('render'), action('read', { path: '/absolute' }), action('read')];
  await loop({
    role: 'director',
    context: () => ({}),
    choose: () => steps.shift(),
    emit: (e) => log.push(e),
    tools: () => ({
      read: operation('观察', '观察', {}, () => {
        calls++;
        return { end: { kind: 'finish' } };
      }),
    }),
  });
  assert.equal(calls, 1);
  assert.deepEqual(
    log.map((e) => e.state),
    ['error', 'error', 'running', 'done'],
  );
});
test('reviewer isolated before observation, structured observations flow back to model', async () => {
  const job = fixture();
  const { deps, calls, renders } = fake(job, [
    ...first(),
    ...watch(),
    action('measure', { shotId: 'hook' }),
    action('approve'),
  ]);
  await collaborate(job, deps);
  assert.deepEqual(renders, ['root']);
  assert.equal(job.studio.outcome, 'pass');
  assert.deepEqual(calls[1].images, ['/private/test']);
  assert.deepEqual(calls[6].images, ['overview.jpg']);
  assert.ok(!JSON.stringify(calls.slice(5, 7)).includes('秘密品牌'));
  assert.ok(!calls[5].tools.some((t) => t.name === 'approve' || t.name === 'verify'));
  assert.ok(JSON.stringify(calls.at(-1)).includes('0.2'));
  assert.ok(job.studio.events.every((e) => e.state === 'done'));
});
test('reviewer rejects, director replans and producer revises only the target, followed by a second independent review', async () => {
  const job = fixture();
  job.fail = true;
  const { deps, repairs, calls } = fake(job, [
    ...first(),
    ...watch(),
    action('send_back', { owner: 'director', shotId: 'hook', repair: '动作错误' }),
    action('look_up_risks'),
    action('handoff', { shotId: 'hook', method: '改为俯拍', evidence: '可核实' }),
    action('capabilities'),
    action('retake', { link: 'independent', method: '换机位' }),
    action('submit'),
    ...watch(),
    action('approve'),
  ]);
  const repair = deps.repair;
  deps.repair = async (...args) => ({ ...(await repair(...args)), fail: false });
  await collaborate(job, deps);
  assert.equal(repairs.length, 1);
  assert.match(repairs[0].feedback, /改为俯拍/);
  assert.equal(job.studio.outcome, 'candidate');
  assert.equal(job.studio.candidateId, 'new');
  assert.equal(job.videoUrl, '/media/root.mp4');
  assert.equal(job.needsReview, true);
  assert.ok(!calls.at(-1).tools.some((t) => t.name === 'send_back'));
});
test('locked shots cannot be redesigned or reshot even on a blocked film', async () => {
  const job = fixture();
  job.fail = true;
  job.studio = initialStudio(job, ['hook', 'detail']);
  assert.throws(() => initialStudio(job, ['cta']));
  const { deps, repairs, calls } = fake(job, [...first(), ...watch(), action('manual')]);
  await collaborate(job, deps);
  assert.equal(job.studio.outcome, 'manual');
  assert.equal(repairs.length, 0);
  assert.ok(
    calls.every((c) =>
      c.tools.every((t) => !['approve', 'send_back', 'restage', 'configure_cut'].includes(t.name)),
    ),
  );
});
test('when model fails after rendering do not retry GPU or drop the film', async () => {
  const job = fixture(),
    { deps, renders } = fake(job, first().slice(0, -1));
  await collaborate(job, deps);
  assert.equal(job.status, 'completed');
  assert.equal(job.studio.outcome, 'manual');
  assert.equal(renders.length, 1);
});
test('stop prevents any new tool and refuses invalid creative constraints', async () => {
  const job = fixture();
  job.studio.stopRequested = true;
  const { deps, calls } = fake(job, []);
  await collaborate(job, deps);
  assert.equal(job.status, 'failed');
  assert.equal(calls.length, 0);
  assert.throws(() => readDirection({ count: 7 }));
  assert.throws(() => readDirection({ device: 'invalid' }));
});
test('direct brief supports choosing an approach and creating a validated project before production', async () => {
  const job = fixture(),
    board = job.storyboard;
  delete job.storyboard;
  job.studio.brief = readDirection({ count: 2 });
  const { deps } = fake(job, [
    action('study_product'),
    action('storyboard', { device: 'journey', idea: 'direct' }),
    ...first(),
    ...watch(),
    action('approve'),
  ]);
  deps.planStoryboard = async (...args) => {
    assert.equal(args.at(-1).count, 2);
    return { storyboard: board, source: 'gpt', directorPlan: {} };
  };
  await collaborate(job, deps);
  assert.equal(job.studio.outcome, 'pass');
  assert.equal(job.studio.original.shots.length, 3);
});
test('only same-model and same-asset repair outcomes are shared, without source prompts', async () => {
  const { loadRepairs } = await import('../server/agents/memory.mjs');
  const job = { id: 'root', model: 'a', assetId: 'product' };
  const previous = {
    ...job,
    id: 'past',
    status: 'completed',
    userRevision: { shotId: 'a', adoption: 'applied', feedback: 'private' },
    selectedShots: [{ shotId: 'a', attemptNumber: 1 }],
    attempts: [{ number: 1, review: { status: 'completed', approved: true, issues: [] } }],
  };
  const list = loadRepairs([previous, { ...previous, model: 'b' }, { ...previous, assetId: 'other' }], job);
  assert.equal(list.length, 1);
  assert.equal(list[0].adopted, true);
  assert.ok(!JSON.stringify(list).includes('private'));
});
test('production decisions affect H3 only for unlocked targets', async () => {
  const { productionPrompt } = await import('../server/agents/producer.mjs');
  const job = fixture();
  job.studio.techniques = { hook: 'contact', detail: 'silhouette' };
  job.studio.locked = ['detail'];
  assert.match(productionPrompt(job, { id: 'hook' }, 'approved'), /contact/);
  assert.equal(productionPrompt(job, { id: 'detail' }, 'approved'), 'approved');
  assert.equal(productionPrompt({}, { id: 'hook' }, 'unchanged'), 'unchanged');
});

test('a second blocked review cannot launch another retake or accept the candidate', async () => {
  const job = fixture();
  job.fail = true;
  const { deps, repairs, calls } = fake(job, [
    ...first(),
    ...watch(),
    action('send_back', { owner: 'producer', shotId: 'hook', repair: '改为近景' }),
    action('capabilities'),
    action('retake', { link: 'follow', method: '保持动作可见' }),
    action('submit'),
    ...watch(),
    action('manual'),
  ]);
  await collaborate(job, deps);
  assert.equal(repairs.length, 1);
  assert.ok(!calls.at(-1).tools.some((t) => ['approve', 'send_back'].includes(t.name)));
  assert.equal(job.studio.outcome, 'manual');
  assert.equal(job.videoUrl, '/media/root.mp4');
  assert.deepEqual(
    job.studio.events.filter((e) => e.preview).map((e) => e.preview),
    ['/media/root-blind-overview.jpg', '/media/new-blind-overview.jpg'],
  );
});

test('tool failure can be recovered by the director without retrying the failed tool', async () => {
  const job = fixture();
  job.studio.brief = readDirection();
  const storyboard = job.storyboard;
  delete job.storyboard;
  const { deps, renders, calls } = fake(job, [
    action('study_product'),
    action('explore'),
    action('storyboard', { device: 'journey', idea: 'direct' }),
    ...first(),
    ...watch(),
    action('approve'),
  ]);
  deps.askPlanner = async () => {
    throw Error('failed');
  };
  deps.planStoryboard = async () => ({ source: 'gpt', storyboard, directorPlan: {} });
  await collaborate(job, deps);
  assert.equal(job.studio.events[1].state, 'error');
  assert.ok(!calls[2].tools.some((t) => t.name === 'explore'));
  assert.equal(renders.length, 1);
});

test('brief HTTP route queues only validated inputs, preserving framing and narration preferences', async (t) => {
  const { default: express } = await import('express');
  const { mountStudioBrief } = await import('../server/agents/brief.mjs');
  const app = express();
  app.use(express.json());
  const queued = [];
  let available = false;
  mountStudioBrief(app, {
    ready: () => available,
    seed: () => 44,
    readOutputFormat: (x) => x,
    normalizeProduct: (x) => x,
    assetStore: { load: async (id) => (id === 'ok' ? { id } : null) },
    createJob: (params) => ({ ...params, id: 'new' }),
    queueJobs: (items) => queued.push(...items),
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const post = async (body) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/studio', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const product = { name: '灯具', benefit: '可调节亮度' };
  assert.equal((await post({ product })).status, 503);
  available = true;
  for (const body of [{}, { product, assetId: 'missing' }, { product, direction: { device: 'bogus' } }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal(queued.length, 0);
  const response = await post({
    product,
    assetId: 'ok',
    outputFormat: '9:16',
    narration: false,
    direction: { count: 2 },
  });
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { id: 'new' });
  assert.equal(queued.length, 1);
  const [job] = queued;
  assert.equal(job.studio.brief.count, 2);
  assert.equal(job.outputFormat, '9:16');
  assert.equal(job.narrationEnabled, false);
  assert.equal(job.asset.id, 'ok');
});

test('reviewer can stop after a failed inspection without treating uncertainty as approval', async () => {
  const job = fixture();
  const { deps, calls } = fake(job, [...first(), ...watch(), action('manual')]);
  deps.inspect = async () => {
    throw Error('timeout');
  };
  await collaborate(job, deps);
  assert.ok(calls.at(-1).tools.some((t) => t.name === 'manual'));
  assert.ok(!calls.at(-1).tools.some((t) => t.name === 'approve'));
  assert.equal(job.studio.outcome, 'manual');
  assert.equal(job.needsReview, true);
});

test('recover a rendered first cut without any access to rendering, retakes or prior direction', async () => {
  const job = fixture();
  const { deps, calls, renders, repairs } = fake(job, [...watch(), action('manual')]);
  await deps.render(job);
  renders.length = 0;
  job.fail = true;
  job.studio.plan = { kind: 'plan', shotId: 'hook', evidence: '商品应始终清晰' };
  job.studio.resumeReview = true;
  await collaborate(job, deps);
  assert.deepEqual(renders, []);
  assert.deepEqual(repairs, []);
  assert.ok(
    calls.every((c) => c.tools.every((t) => !['render', 'retake', 'send_back', 'restage'].includes(t.name))),
  );
  assert.ok(!JSON.stringify(calls[0]).includes('商品应始终清晰'));
  assert.equal(job.studio.outcome, 'manual');
  assert.equal(job.studio.resumeReview, undefined);
});

test('preflight blocks handoff until a risky action is addressed and records the alternative', async () => {
  const job = fixture();
  job.storyboard.shots[0].visual_prompt = 'press the button';
  const { deps, calls } = fake(job, [
    action('study_product'),
    action('keep_plan', { tradeoff: '侧面取景已经露出按键' }),
    ...first().slice(1),
    ...watch(),
    action('approve'),
  ]);
  deps.records = [{ action: 'precision', approved: false, preference: 'original' }];
  await collaborate(job, deps);
  assert.equal(job.studio.preflight[0].original, 1);
  assert.ok(!calls[1].tools.some((t) => t.name === 'handoff'));
  assert.equal(job.studio.strategy.kind, 'keep');
  assert.ok(job.studio.preflight[0].alternative);
  assert.equal(job.studio.outcome, 'pass');
});
test('two rounds use new approaches on the same shot and independently verify each', async () => {
  const job = fixture();
  job.fail = true;
  job.studio = initialStudio(job, [], 2);
  const back = (repair) => action('send_back', { shotId: 'hook', repair, owner: 'producer' });
  const retake = [
    action('capabilities'),
    action('retake', { link: 'follow', method: '近拍' }),
    action('submit'),
  ];
  const { deps, repairs, calls } = fake(job, [
    ...first(),
    ...watch(),
    back('侧面拍摄'),
    ...retake,
    ...watch(),
    back('改成俯拍'),
    action('study_product'),
    action('handoff', { shotId: 'hook', method: '从上方拍', evidence: '看到手柄' }),
    ...retake,
    ...watch(),
    action('manual'),
  ]);
  const repair = deps.repair;
  deps.repair = async (...args) => ({ ...(await repair(...args)), id: 'retry' + repairs.length });
  await collaborate(job, deps);
  assert.equal(repairs.length, 2);
  assert.deepEqual(
    job.studio.rounds.map((r) => r.id),
    ['retry1', 'retry2'],
  );
  assert.deepEqual(
    job.studio.rounds.map((r) => r.review.kind),
    ['repair', 'manual'],
  );
  assert.ok(!calls.at(-1).tools.some((t) => t.name === 'send_back'));
  assert.equal(job.studio.outcome, 'manual');
  assert.equal(job.videoUrl, '/media/root.mp4');
});
test('repeat proposal is refused and a zero budget removes retake authorization', async () => {
  for (const limit of [0, 2]) {
    const job = fixture();
    job.fail = true;
    job.studio = initialStudio(job, [], limit);
    const back = (repair) => action('send_back', { shotId: 'hook', repair, owner: 'producer' });
    const { deps, repairs, calls } = fake(job, [
      ...first(),
      ...watch(),
      ...(limit
        ? [
            back('侧面拍摄'),
            action('capabilities'),
            action('retake', { link: 'follow', method: '固定' }),
            action('submit'),
            ...watch(),
            back('侧面拍摄。'),
          ]
        : [action('manual')]),
    ]);
    await collaborate(job, deps);
    assert.equal(repairs.length, Number(limit > 0));
    if (!limit) assert.ok(!calls.at(-1).tools.some((t) => t.name === 'send_back'));
  }
  for (const invalid of [-1, 3, true, '1.5']) assert.throws(() => initialStudio(fixture(), [], invalid));
});

test('camera notes reach production and direction but do not leak into the reviewer', async () => {
  const job = fixture();
  const { deps, calls } = fake(job, [...first(), ...watch(), action('approve')]);
  deps.preference = 'prefer bright daylight';
  await collaborate(job, deps);
  assert.equal(calls[0].context.task.priorPreference, deps.preference);
  assert.equal(calls[2].context.task.priorPreference, deps.preference);
  assert.ok(!JSON.stringify(calls.slice(5)).includes(deps.preference));
});

test('an unclear action with an unrelated packaging defect cannot trigger a retake', async () => {
  const job = fixture();
  const { deps, repairs, calls } = fake(job, [...first(), ...watch(), action('manual')]);
  deps.inspect = async candidate => {
    candidate.attempts[0].review.approved = false;
    return {
      verdict: 'blocked',
      summary: '片尾排版有问题',
      proofCheck: { verification: 'action', shotId: 'hook', status: 'uncertain', time: 2 },
      issues: [{ shotId: 'cta', category: 'layout', severity: 'major' }],
    };
  };
  await collaborate(job, deps);
  assert.equal(repairs.length, 0);
  assert.ok(!calls.at(-1).tools.some(tool => ['approve', 'send_back'].includes(tool.name)));
});
