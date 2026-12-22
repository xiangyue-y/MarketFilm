export const measurableActions = ['none', 'up', 'down', 'left', 'right', 'expand'];
export const trackingLabels = {
  up: '商品整体上移', down: '商品整体下移', left: '商品整体左移', right: '商品整体右移', expand: '可见主体展开',
};

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
};

export function assessTrackedAction(track, goal) {
  if (!Object.hasOwn(trackingLabels, goal)) return null;
  const label = trackingLabels[goal];
  const unknown = reason => ({ goal, label, status: 'uncertain', reason });
  const points = track?.points || [];
  if (track?.status !== 'measured' || track.coverage < 75 || points.length < 8) {
    return unknown('有效追踪不足，需要清晰的商品和背景。');
  }
  if (goal === 'expand' && track.segmentation !== 'SAM 2') return unknown('展开需要可见轮廓，当前没有掩膜结果。');
  const field = goal === 'expand' ? 'area' : ['up', 'down'].includes(goal) ? 'dy' : 'dx';
  const sign = ['up', 'left'].includes(goal) ? -1 : 1;
  const window = Math.max(3, Math.floor(points.length * .18));
  const group = set => set.filter(point => Number.isFinite(point[field]));
  const start = group(points.slice(0, window));
  const end = group(points.slice(-window));
  if (start.length < 3 || end.length < 3) return unknown('前段和后段都需要可见且可匹配的商品。');
  const delta = sign * (median(end.map(point => point[field])) - median(start.map(point => point[field])));
  const threshold = goal === 'expand' ? .18 : .14;
  // A near-zero net displacement is ambiguous for a brief gesture or a return to its initial state.
  const status = delta >= threshold ? 'observed' : delta <= -threshold ? 'opposite' : 'uncertain';
  return {
    goal, label, status, threshold, delta: Math.round(delta * 1000) / 1000,
    start: start.at(-1).time, end: end[0].time,
    ...(status === 'uncertain' && { reason: '前后可测差值较小，需要结合动作细节。' }),
  };
}
