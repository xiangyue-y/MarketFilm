import { budget, preflight, sameRequest } from './strategy.mjs';
import { recallTool } from './memory.mjs';
import { planFromBrief } from './brief.mjs';
import { loop, operation as op } from './runtime.mjs';
import { caution } from '../../protocol/director-decisions.mjs';
import { safeText } from '../text.mjs';
import { clips, manual } from './shared.mjs';
import { direct } from './director.mjs';
import { produce } from './producer.mjs';
import { review } from './reviewer.mjs';

export function initialStudio(job, locks = [], limit = 1) {
  const ids = clips(job).map((s) => s.id);
  if (!Array.isArray(locks) || locks.some((id) => !ids.includes(id))) throw Error('请检查锁定镜头。');
  const locked = clips(job)
    .filter((s) => locks.includes(s.id) || s.start_frame_asset_id || job.directorPlan?.[s.id]?.edited)
    .map((s) => s.id);
  return {
    version: 1,
    phase: 'queued',
    locked,
    events: [],
    repairLimit: budget(limit),
    original: structuredClone(job.storyboard),
  };
}
export async function collaborate(job, deps) {
  const state = job.studio;
  const { choose, save, history, render, inspect, diagnose, impact, repair, view } = deps;

  const reviewOnly = state.resumeReview === true;
  const priorMs = reviewOnly ? job.elapsedMs || 0 : 0;
  delete state.resumeReview;
  const started = Date.now();
  const update = async (patch) => save(job, { studio: state, ...patch });
  const stop = () => state.stopRequested;
  async function emit(event) {
    const last = state.events.at(-1);
    if (last?.state === 'running' && last.role === event.role && last.turn === event.turn) state.events.pop();
    state.events.push(event);
    await update({ message: event.state === 'running' ? event.title + '…' : event.summary });
  }
  async function run(role, context, tools, limit) {
    state.phase = role;
    await update({
      status: role === 'reviewer' ? 'reviewing' : role === 'director' ? 'preparing' : 'generating',
      stage: 'studio',
      message: { director: '导演正在检查分镜', producer: '制作正在选择拍法', reviewer: '审片正在核验成片' }[
        role
      ],
    });
    return loop({ role, choose, emit, context, tools, stop, limit });
  }
  let unlocked;
  const photo = op('查看商品原图', '取得商品原图，核对外观和可展示的结构。', {}, () => ({
    summary: '已读取当前商品参考图。',
    images: [job.referencePath],
  }));
  const risks = op('检索同类动作经验', '查同模型的历史质检与动作风险，统计不代表因果。', {}, () => {
    const stats = history();
    const data = clips(job).map((s) => ({ id: s.id, risk: caution(s, job.directorPlan?.[s.id], stats) }));
    return {
      summary:
        data
          .map((d) => d.risk?.label)
          .filter(Boolean)
          .join('、') || '未命中已知风险类型。',
      data,
    };
  });
  let outcome = 'manual',
    note = '';
  try {
    if (!job.storyboard) await planFromBrief(job, deps, run, photo, manual);
    unlocked = clips(job)
      .filter((s) => !state.locked.includes(s.id))
      .map((s) => s.id);
    const shared = { job, run, unlocked, preference: deps.preference, recall: recallTool(deps.records) };
    const direction = { ...shared, risks, photo, askPlanner: deps.askPlanner };
    const production = { ...shared, state, risks, photo, media: deps.media, render, repair };
    const evaluation = { ...shared, state, inspect, diagnose, impact, view };
    if (reviewOnly) {
      if (!job.videoUrl || !state.plan || state.candidateId) throw Error('缺少可复核的首版。');
      evaluation.unlocked = [];
    } else {
      state.originalDirection = structuredClone(job.directorPlan);
      state.usedPreference = Boolean(deps.preference);
      state.preflight = preflight(job, history(), deps.records);
      state.plan = await direct(direction);
      if (state.plan.kind === 'manual') throw Error(state.plan.reason);
      if (!job.planProvenance?.marketing && !job.storyboard.campaign.direction) {
        job.planProvenance = {
          ...job.planProvenance,
          marketing: {
            shotId: state.plan.shotId,
            sellingPoint: job.product.benefit || job.product.name,
            proof: state.plan.evidence,
          },
        };
      }
      job.prompt = clips(job)[0].visual_prompt;
      if (deps.experimentKey) job.experimentKey = await deps.experimentKey(job);
      const first = await produce(production);
      if (first.kind === 'manual') throw Error(first.reason);
    }
    const verdict = await review(evaluation, job);
    state.firstReview = verdict;
    outcome = verdict.kind;
    note = verdict.reason;
    let request = verdict;
    while (
      !reviewOnly &&
      request.kind === 'repair' &&
      (state.rounds?.length || 0) < budget(state.repairLimit)
    ) {
      outcome = 'manual';
      state.rounds ??= [];
      const previous = state.rounds.at(-1);
      if (
        previous &&
        (request.shotId !== verdict.shotId || sameRequest(previous.request.repair, request.repair))
      ) {
        note = '新的补拍方案没有明确改变拍法，已停止重复渲染。';
        break;
      }
      state.revisedPlan = undefined;
      if (request.owner === 'director' || previous) {
        state.revisedPlan = await direct(direction, { ...request, previous });
        if (state.revisedPlan.kind !== 'plan') throw Error(state.revisedPlan.reason);
      }
      if (previous?.plan?.method && sameRequest(previous.plan.method, state.revisedPlan?.method)) {
        note = '导演没有提出不同拍法，已停止重复渲染。';
        break;
      }
      const round = { request, plan: state.revisedPlan };
      state.rounds.push(round);
      const revised = await produce(production, { ...request, method: state.revisedPlan?.method, previous });
      if (revised.kind !== 'submit') {
        note = revised.reason;
        break;
      }
      round.id = revised.film.id;
      round.review = await review(evaluation, revised.film);
      state.secondReview = round.review;
      request = round.review;
      note = request.reason;
      if (request.kind === 'pass') outcome = 'candidate';
    }
  } catch (error) {
    note = stop() ? '已按要求停止后续操作。' : safeText(error.message, 140);
    if (job.videoUrl && state.phase === 'reviewer' && !stop()) {
      state.reviewInterrupted = !state.candidateId;
      note = '独立审片未能完成，请对照原片确认。' + note;
    }
    if (!job.videoUrl) {
      state.phase = 'stopped';
      state.summary = note;
      await update({ status: 'failed', stage: 'error', error: note, message: note });
      return;
    }
  }
  state.phase = 'done';
  state.outcome = outcome;
  state.summary = note;
  await update({
    status: 'completed',
    stage: 'ready',
    needsReview: outcome !== 'pass',
    progress: 100,
    message: note,
    completedAt: new Date().toISOString(),
    elapsedMs: priorMs + Date.now() - started,
  });
}
