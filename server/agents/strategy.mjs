import { caution } from '../../protocol/director-decisions.mjs';
import { clips } from './shared.mjs';
export function budget(input = 1) {
  if (![0, 1, 2, '0', '1', '2'].includes(input)) throw Error('补拍次数仅支持 0、1 或 2 次。');
  return Number(input);
}

// History is reconstructed from durable jobs, not generated prose or an agent transcript.
export function preflight(job, history, records = []) {
  return clips(job).flatMap((s) => {
    const plan = job.directorPlan?.[s.id];
    const risk = caution(s, plan, history) || caution({ visual_prompt: s.purpose || '' }, null, history);
    if (!risk) return [];
    const relevant = records.filter((r) => r.action === risk.id);
    const original = relevant.filter((r) => r.preference === 'original').length;
    const retake = relevant.filter((r) => r.preference === 'retake').length;
    const frequent = risk.total >= 3 && risk.flagged * 2 >= risk.total;
    const repeated = relevant.filter((r) => !r.approved).length;
    const locked = job.studio.locked.includes(s.id);
    const priority = !locked && (frequent || repeated > 0 || original > retake || risk.id === 'precision');
    const alternative = {
      precision:
        '先展示可辨的部件轮廓，再交代人物使用前后的变化。若必须验证微小行程，改用独立侧面微距，不能虚构反馈。',
      lift: '让握持或支撑从第一帧就在画内，用一次清楚的位置变化结束，避免悬空与反复拿放。',
      liquid: '用真实可见的液面前后差异来展示变化，避免同时要求复杂手势、运镜与连续倒液。',
      transfer: '让商品在稳定的支撑面短暂停留，用两次分开的接触表达交接。',
      shape: '用结构局部到完整轮廓的揭示呈现特征。若卖点是变形过程，保留完整动作。',
    }[risk.id];
    return [{ shotId: s.id, label: s.label, locked, priority, risk, alternative, original, retake, repeated }];
  });
}
export function priorRounds(studio) {
  return studio.rounds?.length
    ? studio.rounds
    : studio.candidateId
      ? [{ id: studio.candidateId, review: studio.secondReview, request: studio.firstReview }]
      : [];
}
export function sameRequest(a, b) {
  const normalize = (s) =>
    String(s || '')
      .replace(/[\p{P}\p{Z}\s]/gu, '')
      .toLowerCase();
  const x = normalize(a),
    y = normalize(b);
  if (x === y) return true;
  if (Math.min(x.length, y.length) < 8) return false;
  const grams = (text) => new Set(Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)));
  const g = grams(x),
    h = grams(y);
  const overlap = [...g].filter((t) => h.has(t)).length;
  return (2 * overlap) / (g.size + h.size) >= 0.9;
}
