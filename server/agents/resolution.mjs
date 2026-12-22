import { priorRounds } from './strategy.mjs';
import path from 'node:path';
import { primaryOutput } from '../../protocol/presentation.mjs';
import { safeText } from '../text.mjs';
import { loop, operation, words } from './runtime.mjs';
import { manual } from './shared.mjs';

function evidence(job, shotId) {
  const output = primaryOutput(job);
  const report = job.filmReviews?.[path.basename(output?.videoUrl || '')];
  const issue =
    report?.issues?.find((i) => i.shotId === shotId && i.severity === 'major') ||
    report?.issues?.find((i) => i.shotId === shotId);
  const selected = job.selectedShots?.find((s) => s.shotId === shotId);
  const take = job.attempts?.find((t) => t.number === selected?.attemptNumber && t.shotId === shotId);
  const frames = take?.review?.frames || [];
  const sample = issue || frames[Math.floor(frames.length / 2)];
  return {
    description: issue?.evidence || report?.summary || take?.review?.summary,
    url: sample?.url,
    time: sample?.time,
    scope: issue ? '成片' : '原片',
    repair: issue?.repair,
  };
}

export function pairFor(candidate, jobs) {
  const parent = jobs.get(candidate?.studioParent);
  const id = candidate?.userRevision?.shotId;
  if (
    !id ||
    !parent ||
    !parent.studio ||
    !priorRounds(parent.studio).some((r) => r.id === candidate.id) ||
    parent.studio.firstReview?.shotId !== id ||
    candidate.userRevision.sourceJobId !== parent.id ||
    parent.studio.locked?.includes(id)
  )
    return null;
  return { parent, candidate, id, round: priorRounds(parent.studio).find((r) => r.id === candidate.id) };
}

export function comparison(pair) {
  const { parent, candidate, id } = pair;
  const pending = !['completed', 'failed'].includes(parent.status);
  const studio = parent.studio;
  return {
    pending,
    approved: pair.round.review?.kind === 'pass',
    canRethink: !pending && pair.round.review?.kind === 'manual' && parent.status === 'completed',
    summary: pending
      ? '补拍版仍在复核，请稍后再打开。'
      : pair.round.review?.reason ||
        (studio.candidateId === candidate.id && studio.summary) ||
        '未完成复核，请人工确认。',
    before: evidence(parent, id),
    after: evidence(candidate, id),
  };
}

// An optional editorial consultation. No render, mutation of the timeline or adoption tools.
export async function rethink(pair, choose, mediaRoot) {
  const { parent, candidate, id } = pair;
  const { before, after } = comparison(pair);
  const shot = parent.storyboard.shots.find((s) => s.id === id);
  const examples = [before, after].map((item) => {
    const url = item.url;
    if (!/^\/media\/[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)?\.jpe?g$/.test(url || '')) return null;
    return path.join(mediaRoot, url.slice(7));
  });
  let seen = false;
  const events = [];
  const result = await loop({
    role: 'director',
    choose,
    limit: 5,
    context: () => ({
      task: '两次拍摄未解决同一问题。比对实际证据，换一种大幅可读的动作、景别或展示方式。保留商品事实与口播，不重复已失败的办法，不承诺新功效。无法兼顾时请转人工。只提交供人编辑的拍法。',
      product: parent.product,
      shot: shot.label,
      narration: shot.voiceover,
      previous: candidate.userRevision.feedback,
      target: parent.studio.plan?.evidence,
    }),
    emit: async (event) => {
      if (event.state !== 'running') events.push(event);
    },
    tools: () => ({
      compare_evidence: operation('对照两版证据', '按首版、补拍版顺序读取问题帧与核验记录。', {}, () => {
        if (!before.description || !after.description || examples.includes(null)) throw Error('证据缺失');
        seen = true;
        return {
          summary: '已读取首版和补拍版证据。',
          images: examples,
          data: [before.description, after.description],
        };
      }),
      study_product: operation('核对商品', '查看商品原图。', {}, () => ({
        summary: '已核对商品图。',
        images: [parent.referencePath],
      })),
      ...(seen
        ? {
            suggest: operation(
              '提出替代拍法',
              '给出可直接交给制作的单镜新拍法，不生成视频。',
              {
                change: words('中文具体拍法，最多180字'),
                end: words('可直接看到的动作结果，最多80字'),
              },
              ({ change, end }) => {
                const instruction = safeText(change, 180).replace(/[。！.]+$/, '');
                const ending = safeText(end, 80);
                if (!instruction || !ending || candidate.userRevision.feedback.includes(instruction))
                  throw Error('无新拍法');
                return {
                  summary: instruction,
                  end: { kind: 'draft', shotId: id, feedback: instruction + '。画面结束时，' + ending },
                };
              },
            ),
          }
        : {}),
      manual,
    }),
  });
  return { ...result, events };
}

export async function selectVersion(parent, id, jobs, save) {
  const options = priorRounds(parent.studio);
  if (id && !options.some((r) => r.id === id)) throw Error('该版本不属于这条广告');
  const now = new Date().toISOString();
  const writes = [];
  for (const option of options) {
    const other = jobs.get(option.id);
    if (!other?.userRevision || other.status !== 'completed' || other.studioParent !== parent.id) continue;
    const use = option.id === id;
    writes.push(
      save(other, {
        userRevision: {
          ...other.userRevision,
          adoption: use ? 'applied' : 'candidate',
          appliedAt: use ? now : undefined,
          keptOriginalAt: id ? undefined : now,
        },
        message: use ? '已采用重拍镜头' : id ? '已选用其他版本' : '已保留首版',
      }),
    );
  }
  await Promise.all(writes);
}
export function mountResolution(app, { jobs, choose, mediaRoot, save, publicJob }) {
  const inFlight = new Map();
  app.post('/api/jobs/:id/rethink', async (req, res) => {
    const pair = pairFor(jobs.get(req.params.id), jobs);
    if (
      !pair ||
      pair.parent.status !== 'completed' ||
      pair.candidate.status !== 'completed' ||
      pair.round.review?.kind !== 'manual'
    ) {
      return res.status(409).json({ error: '仅支持已复核且仍有问题的补拍版。' });
    }
    const job = pair.candidate;
    try {
      if (!job.directorAdvice) {
        if (!inFlight.has(job.id))
          inFlight.set(
            job.id,
            rethink(pair, choose, mediaRoot)
              .then(async (advice) => {
                if (advice.kind === 'draft') await save(job, { directorAdvice: advice });
                return advice;
              })
              .finally(() => inFlight.delete(job.id)),
          );
        const advice = await inFlight.get(job.id);
        return res.json({ advice });
      }
      res.json({ advice: job.directorAdvice });
    } catch {
      res.status(502).json({ error: '暂时无法取得新拍法，仍可手动修改。' });
    }
  });
  app.post('/api/jobs/:id/keep-original', async (req, res) => {
    const pair = pairFor(jobs.get(req.params.id), jobs);
    if (
      !pair ||
      pair.parent.status !== 'completed' ||
      pair.candidate.status !== 'completed' ||
      !primaryOutput(pair.parent)?.videoUrl ||
      !primaryOutput(pair.candidate)?.videoUrl
    )
      return res.status(409).json({ error: '请等待两版完成。' });
    const { candidate, parent } = pair;
    await selectVersion(parent, null, jobs, save);
    res.json({ job: publicJob(parent) });
  });
}
