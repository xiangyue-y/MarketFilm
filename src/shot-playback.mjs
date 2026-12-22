import { rawWindow, trims } from '../protocol/director-cut.mjs';
import { actionCutTimeScale, usesRetimedShots } from '../protocol/presentation.mjs';
import { hasClosingOverlay } from '../protocol/storyboard.mjs';

// Use the same source window and timing as the FFmpeg composition.
function playbackRange(job, shotId) {
  const shots = job.storyboard?.shots || [];
  const shot = shots.find((entry) => entry.id === shotId && entry.kind === 'wan');
  if (!shot) return null;
  const { profile } = job;
  const start = shot.start_seconds;
  const end = shotId === 'detail' && hasClosingOverlay(job.storyboard) ? shots.at(-1).end_seconds : shot.end_seconds;
  const duration = end - start;
  if (!Number.isFinite(duration) || duration <= 0) return null;
  if (!Number.isSafeInteger(profile?.frames) || profile.frames < 2) {
    return usesRetimedShots(job) ? null : { start, end, first: 0, last: duration, scale: 1 };
  }
  const fps = profile.fps || 24;
  if (!usesRetimedShots(job)) {
    const visibleDuration = Math.min(duration, profile.frames / 24);
    return { start, end: start + visibleDuration,
      first: 0, last: Math.min(visibleDuration, (profile.frames - 1) / fps), scale: 1 };
  }
  const edit = job.directorCut?.[shotId];
  let window = { start: 0, end: profile.frames };
  if (edit) {
    if (!Object.hasOwn(trims, edit.trim)) return null;
    try { window = rawWindow(profile, edit.trim, edit.range); }
    catch { return null; }
  }
  const scale = actionCutTimeScale(duration, { ...profile, frames: window.end - window.start });
  if (scale <= 0) return null;
  return { start, end, first: window.start / fps, last: (window.end - 1) / fps, scale };
}

export function originalShotTime(job, shotId, cue) {
  if (!Number.isFinite(cue?.time) || cue.time < 0) return null;
  if (cue.scope === 'raw') return cue.time;
  const range = playbackRange(job, shotId);
  if (!range || cue.time < range.start || cue.time > range.end) return null;
  return Math.min(range.last, range.first + (cue.time - range.start) / range.scale);
}

export function composedShotTime(job, shotId, cue) {
  if (!Number.isFinite(cue?.time) || cue.time < 0) return null;
  if (cue.scope !== 'raw') return cue.time;
  const range = playbackRange(job, shotId);
  if (!range || cue.time < range.first || cue.time > range.last + .001) return null;
  return Math.min(range.end, range.start + (cue.time - range.first) * range.scale);
}

export function seekWithinVideo(video, seconds) {
  if (!video || video.readyState < 1 || !Number.isFinite(seconds)) return;
  const upper = Number.isFinite(video.duration) ? Math.max(0, video.duration - .001) : seconds;
  video.currentTime = Math.max(0, Math.min(upper, seconds));
}
