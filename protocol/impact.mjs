export const impactAxes = {hook:'前两秒',story:'故事推进',proof:'卖点证据',brand:'品牌识别'};
export const impactLabels = {clear:'清楚',weak:'偏弱',unknown:'待核实'};
export const impactVersion = 1;
export const impactKey = output=>output?.videoUrl?.split('/').at(-1);

export function actionProofAxis(proof) {
  if (proof?.verification !== 'action' || !Number.isFinite(proof.time)) return null;
  const { shotId, time, status, reason } = proof;
  const known = { seen: 'clear', missing: 'weak', uncertain: 'unknown' };
  return {
    shotId, time, evidence: reason, status: known[status] ?? 'unknown',
    action: status === 'seen' ? 'none' : 'verify',
  };
}
