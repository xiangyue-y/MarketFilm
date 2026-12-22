export const filmFrameRate = 24;

export function filmFrameBounds(job, videoUrl) {
  const primary = job.outputs?.[job.outputFormat];
  const version = job.narrationVersions?.find(item => Object.values(item.outputs || {}).some(output => output.videoUrl === videoUrl));
  const duration = version?.duration || primary?.duration || job.storyboard?.shots?.at(-1)?.end_seconds || job.duration;
  return Math.max(0, Math.round((duration || 0) * filmFrameRate));
}

export function currentFilmFrame(time, frameCount) {
  return Math.max(0, Math.min(frameCount - 1, Math.floor(time * filmFrameRate + 1e-5)));
}

export const maxInterpolatedFrames = 4;

export function canReplaceFilmRange(first, last, frameCount, shots) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 ||
    last >= frameCount - 1 || last < first || last - first + 1 > maxInterpolatedFrames) return false;
  const start = (first - .5) / filmFrameRate;
  const end = (last + 1.5) / filmFrameRate;
  return shots.some(shot => shot.start_seconds <= start && end < shot.end_seconds);
}

export function validFilmRegion(region) {
  if (region === null || typeof region !== 'object') return false;
  const { x, y, width, height } = region;
  return [x, y, width, height].every(Number.isFinite) &&
    x >= 0 && y >= 0 && width >= .02 && height >= .02 && x + width <= 1.000001 && y + height <= 1.000001;
}

export const maxGeneratedFrames = 72;

export function compareRepairSeams(before, after) {
  const jumps = ['entry', 'exit'].filter(key => Number.isFinite(before?.[key]) && Number.isFinite(after?.[key])
    && after[key] >= 1.75 && after[key] >= before[key] + 1.5 && after[key] >= before[key] * 2.5);
  return { status: jumps.length ? 'review' : 'comparable', jumps };
}

export function repairCaution(repair) {
  const signals = repair?.regionalSeamJumps || repair?.seamJumps;
  const seamCheck = repair?.seamCheck || compareRepairSeams(signals?.before, signals?.after);
  const finding = ['regression', 'unchanged'].includes(repair?.assessment?.status) ? repair.assessment.status : null;
  return { jumps: seamCheck.jumps, finding, requiresConfirmation: Boolean(seamCheck.jumps.length || finding) };
}

export function adoptedFilmRepairs(frameNotes, source) {
  const chain = [];
  const seen = new Set([source?.videoUrl]);
  let current = source;
  while (current?.videoUrl) {
    const note = (frameNotes || []).findLast(item => item.videoUrl === current.videoUrl &&
      item.status === 'adopted' && item.repair?.technical?.status === 'pass');
    const repaired = note?.repair.output;
    if (!repaired?.videoUrl || seen.has(repaired.videoUrl)) break;
    chain.push(note);
    seen.add(repaired.videoUrl);
    current = repaired;
  }
  return chain;
}

export function generatedRepairShot(first, last, frameCount, shots) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 ||
    last < first || last >= frameCount - 1 || last - first + 1 > maxGeneratedFrames) return null;
  const before = (first - .5) / filmFrameRate;
  const after = (last + 1.5) / filmFrameRate;
  return shots.find(shot => shot.kind === 'wan' && shot.start_seconds <= before && after < shot.end_seconds) || null;
}
