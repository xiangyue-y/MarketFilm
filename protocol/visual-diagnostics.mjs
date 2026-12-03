export const appearanceCue = 0.45;
export const motionCue = 1;

export function matchingSignal(issue, points) {
  if (!Number.isFinite(issue?.time_seconds)) return null;
  const candidates = points.filter((point) => Math.abs(point.time - issue.time_seconds) <= 0.5);
  const matching = candidates.filter((point) => {
    if (issue.category === 'product_identity') return Number.isFinite(point.similarity) && point.similarity < appearanceCue;
    if (issue.category === 'motion_clarity') return Number.isFinite(point.motion) && point.motion < motionCue;
    return false;
  });
  return matching.reduce((best, point) => !best || Math.abs(point.time - issue.time_seconds) < Math.abs(best.time - issue.time_seconds) ? point : best, null);
}
