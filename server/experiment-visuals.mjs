import { appearanceCue, motionCue } from '../protocol/visual-diagnostics.mjs';

export function summarizeVisualSignals(results, total) {
  const points = results.flatMap((result) => result.points);
  const appearance = points.map((point) => point.similarity).filter(Number.isFinite);
  const motion = points.map((point) => point.motion).filter(Number.isFinite);
  const mean = appearance.length ? appearance.reduce((sum, value) => sum + value, 0) / appearance.length : null;
  const low = motion.filter((value) => value < motionCue).length;
  return { mean, lowMotion: motion.length ? low / motion.length : null, low, motionSamples: motion.length,
    locatedSamples: appearance.length, samples: points.length, diagnosedClips: results.length, totalClips: total,
    appearanceCue, motionCue };
}
