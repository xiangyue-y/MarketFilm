import { operation as op, pick } from './runtime.mjs';
export const clips = (job) => job.storyboard.shots.filter((s) => s.kind === 'wan');
export const finish = (title, description, kind) =>
  op(title, description, {}, () => ({ summary: title, end: { kind } }));
export const manual = finish(
  '交给用户确认',
  '存在冲突、缺少证据或无法继续时停止，说明需要用户决定的具体事项。',
  'manual',
);
export const selected = (job) =>
  job.selectedShots.map((s) => job.attempts.find((t) => t.number === s.attemptNumber));
export function outline(job) {
  return clips(job).map((s) => ({
    id: s.id,
    label: s.label,
    action: s.purpose,
    visual: s.visual_prompt,
    transition: s.camera_transition,
    guide: !!s.start_frame_asset_id,
    scene: s.reference_mode === 'scene',
    locked: job.studio?.locked.includes(s.id),
    seconds: [s.start_seconds, s.end_seconds],
  }));
}
export const shotField = (ids) => ({ shotId: pick('镜头编号', ids) });
