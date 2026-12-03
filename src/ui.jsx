import { outputFormats, primaryFormat, primaryOutput } from '../protocol/presentation.mjs';

export const imageAsset = '/product-tumbler.png';
export const progressPercent = (value) => Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 0;
export const clockLabel = (seconds) => {
  const whole = Math.max(0, Math.floor(seconds || 0));
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
};
export function StatusDot({ state }) {
  return <span className={`status-dot ${state === 'ready' ? 'is-ready' : state === 'error' ? 'is-error' : 'is-pending'}`} />;
}

export function originalOutputs(job) {
  const output = primaryOutput(job);
  return output ? { ...job.outputs, [primaryFormat(job)]: output } : job?.outputs || {};
}

export function frameStyle(format, dimensions) {
  const { width, height } = dimensions || outputFormats[format] || {};
  return width && height ? { '--frame-ratio': width / height } : undefined;
}
