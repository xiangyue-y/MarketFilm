import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { sheet } from './media.mjs';
import { primaryOutput } from '../../protocol/presentation.mjs';

const selected = (j) => j.selectedShots.map((s) => j.attempts.find((t) => t.number === s.attemptNumber));
export function validatePair(jobs) {
  const [a, b] = jobs;
  assert(!a.studio && b.studio && !a.userRevision && !b.userRevision);
  assert.deepEqual(a.storyboard, b.studio.original);
  for (const k of [
    'seed',
    'assetId',
    'product',
    'outputFormat',
    'profile',
    'model',
    'narrationEnabled',
    'narrationEngine',
    'narrationVoice',
  ])
    assert.deepEqual(a[k], b[k], k);
  assert(a.assetId);
  assert.equal(a.mode, 'baseline');
  assert.equal(a.storyboard.shots.at(-1).end_seconds, 15);
  assert(!a.shotSelection && !a.recut && !b.shotSelection && !b.recut);

  for (const job of jobs) {
    assert(
      job.status === 'completed' ||
        (job.studio?.events.some((e) => e.name === 'render' && e.state === 'done') && job.videoUrl),
    );
    assert.equal(job.videoUrl, primaryOutput(job)?.videoUrl);
    assert.equal(job.attempts.length, selected(job).length);
    assert(job.attempts.length > 0 && selected(job).every((t) => Number.isInteger(t.seed)));
    assert(job.attempts.every((t) => !t.reused && t.videoUrl));
  }
  assert.deepEqual(
    selected(a).map((t) => t.seed),
    selected(b).map((t) => t.seed),
  );
}
async function writeJson(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2));
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
export async function compareStudio(jobs, { storageRoot, mediaRoot, ask, diagnose, ffmpeg, modelId }) {
  validatePair(jobs);
  const ids = jobs.map((j) => j.id);
  const [a] = jobs;
  const root = path.join(storageRoot, 'studio-comparisons');
  await fs.mkdir(root, { recursive: true });
  const prompt = JSON.stringify({
    benefit: a.product.benefit,
    goal: a.product.creativeGoal,
    targets: a.storyboard.shots.filter((s) => s.kind === 'wan').map((s) => s.purpose),
  });
  const results = [];
  for (const job of jobs) {
    const file = root + '/' + job.id + '.json';
    const frames = await sheet(job, 'overview', mediaRoot, ffmpeg);
    let assessment;
    try {
      const saved = JSON.parse(await fs.readFile(file));
      if (saved.prompt === prompt && saved.modelId === modelId) assessment = saved.assessment;
    } catch {}
    if (!assessment) {
      const score = { type: 'integer', minimum: 1, maximum: 5 };
      assessment = await ask({
        system:
          '你是独立评审。根据按时间排序的12张画面，核验原始目标。1为明显相违，3为证据不足，5为画面可明确证明。忽略字幕及口播。不可推测抽帧间发生的动作。',
        prompt,
        imagePaths: [{ path: frames, maxEdge: 1024 }],
        schema: {
          type: 'object',
          properties: { goal: score, continuity: score, evidence: { type: 'string' } },
          required: ['goal', 'continuity', 'evidence'],
          additionalProperties: false,
        },
      });
      await writeJson(file, { prompt, assessment, modelId });
    }
    const points = [];
    for (const t of selected(job)) {
      points.push(...(await diagnose(job, t)).points);
    }
    const sims = points.map((p) => p.similarity).filter(Number.isFinite),
      motions = points.map((p) => p.motion).filter(Number.isFinite);
    const row = {
      variant: job.studio?.preflight ? '风险预判版' : job.studio ? '初版协作' : '固定流程',
      id: job.id,
      videoUrl: primaryOutput(job).videoUrl,
      model: job.model,
      format: job.outputFormat,
      seed: job.seed,
      product: job.product.name,
      shots: job.attempts.length,
      coverage: sims.length + '/' + points.length,
      similarity: sims.length ? +(sims.reduce((a, b) => a + b) / sims.length).toFixed(3) : null,
      low: motions.filter((v) => v < 1).length + '/' + motions.length,
      assessment,
    };
    row.evaluator = modelId;
    results.push(row);
  }
  await writeJson(path.join(root, ids.join('_') + '.pair.json'), results);
  return results;
}
export function mountComparisons(app, jobs, deps) {
  const active = new Set(),
    starting = new Set();
  const dir = path.join(deps.storageRoot, 'studio-comparisons');
  const key = (items) => items.map((j) => j.id).join('_');
  function matched() {
    const all = [...jobs.values()].filter((j) => j.status === 'completed' && j.videoUrl);
    const groups = [];
    for (const b of all.filter((j) => j.studio)) {
      for (const a of all.filter(
        (j) => j.mode === 'baseline' && j.seed === b.seed && j.assetId === b.assetId,
      )) {
        try {
          validatePair([a, b]);
          groups.push([a, b]);
        } catch {}
      }
    }
    return groups;
  }
  app.get('/api/studio/comparisons', async (_req, res) => {
    const pairs = [],
      available = [];
    for (const items of matched()) {
      const id = key(items);
      try {
        const rows = JSON.parse(await fs.readFile(path.join(dir, id + '.pair.json'), 'utf8'));
        assert(
          rows.length === 2 && rows.every((r, i) => r.id === items[i].id && r.videoUrl === items[i].videoUrl),
        );
        pairs.push(rows);
      } catch {
        available.push({ id, name: items[0].product.name, seed: items[0].seed, running: active.has(id) });
      }
    }
    const controls = [...jobs.values()].filter((j) => j.studioControlFor && j.status !== 'failed');
    const sources = [...jobs.values()]
      .filter(
        (j) =>
          j.studio?.original &&
          j.assetId &&
          j.status === 'completed' &&
          j.videoUrl &&
          !pairs.some((pair) => pair[1].id === j.id) &&
          !available.some((a) => a.id.endsWith('_' + j.id)),
      )
      .map((j) => ({
        id: j.id,
        name: j.product.name,
        seed: j.seed,
        shots: j.selectedShots?.length,
        pending: controls.find((c) => c.studioControlFor === j.id)?.id,
      }));
    res.json({ pairs, available, sources });
  });
  app.post('/api/studio/control/:id', async (req, res) => {
    const source = jobs.get(req.params.id);
    if (!source?.studio || !deps.ready?.())
      return res.status(409).json({ error: '请先连接视频服务并选择协作成片。' });
    if (
      starting.has(source.id) ||
      [...jobs.values()].some((j) => j.studioControlFor === source.id && j.status !== 'failed') ||
      matched().some(([, b]) => b.id === source.id)
    )
      return res.status(409).json({ error: '已有匹配的原流程任务，请刷新查看。' });
    starting.add(source.id);
    try {
      const job = makeControl(source, deps.createJob);
      await deps.queueJobs([job]);
      res.status(202).json({ id: job.id });
    } catch {
      res.status(409).json({ error: '模型或分镜条件不匹配，无法生成同条件对照。' });
    } finally {
      starting.delete(source.id);
    }
  });
  app.post('/api/studio/comparisons/:key', async (req, res) => {
    const items = matched().find((items) => key(items) === req.params.key);
    if (!items) return res.status(409).json({ error: '两版的输入条件或生成数量不同。' });
    const id = key(items);
    if (active.size) return res.status(409).json({ error: '已有一组对照正在评估。' });
    active.add(id);
    try {
      res.json({ pair: await compareStudio(items, deps) });
    } catch {
      res.status(502).json({ error: '评估未完成，请稍后重试。' });
    } finally {
      active.delete(id);
    }
  });
}

// Rebuild the fixed workflow from the saved, pre-director storyboard. No new product text.
export function makeControl(source, createJob) {
  if (
    !source?.studio?.original ||
    !source.assetId ||
    source.status !== 'completed' ||
    !source.videoUrl ||
    source.studio.original.shots.at(-1)?.end_seconds !== 15
  )
    throw Error('请选择有完整起始分镜的协作成片。');
  const job = createJob({
    product: structuredClone(source.product),
    storyboard: structuredClone(source.studio.original),
    mode: 'baseline',
    asset: { id: source.assetId },
    seed: source.seed,
    outputFormat: source.outputFormat,
    narrationEnabled: source.narrationEnabled,
  });
  assert.equal(source.model, job.model);
  assert.deepEqual(source.profile, job.profile);
  job.narrationEngine = source.narrationEngine;
  job.narrationVoice = source.narrationVoice;
  job.studioControlFor = source.id;
  job.directorPlan = structuredClone(source.studio.originalDirection);
  return job;
}
