import { hasClosingOverlay } from './storyboard.mjs';

export const defaultOutputFormat = '16:9';
export const legacyOutputFormat = '9:16';

export const outputFormats = {
  '16:9': { key: '16x9', width: 1024, height: 576, label: '16:9（横屏）' },
  '9:16': { key: '9x16', width: 576, height: 1024, label: '9:16（竖屏）' },
  '1:1': { key: '1x1', width: 768, height: 768, label: '1:1（方形）' },
};

export function primaryFormat(job) {
  return Object.hasOwn(outputFormats, job?.outputFormat) ? job.outputFormat : legacyOutputFormat;
}

export function primaryOutput(job) {
  const format = primaryFormat(job);
  const { width, height } = outputFormats[format];
  return job?.outputs?.[format] || (job?.videoUrl && !job.compositionWarning ? {
    format, width, height, videoUrl: job.videoUrl, fileName: job.fileName, captionsUrl: job.captionsUrl,
  } : null);
}

export const fullMotionPolicy = 'retime';
export const usesRetimedShots = (job) => hasClosingOverlay(job?.storyboard) || job?.motionPolicy === fullMotionPolicy;

export const softMattePolicy = 'soft-matte-v1';
export const titlePolicy = 'shot-titles-v1';

export function actionCutTimeScale(duration, profile) {
  const fps = profile.fps || 24;
  return (duration - 1 / 24) * fps / (profile.frames - 1);
}

const titleStyles = {
  hook: { bottom: 15, size: 9, align: 'start' },
  hero: { bottom: 12, size: 7, align: 'start' },
  detail: { bottom: 12, size: 6, align: 'end' },
  cta: { bottom: 15, size: 8, align: 'center' },
};

export function adTitleStyle(shotId, tone) {
  return {
    ...titleStyles[shotId],
    accent: tone === '极简质感' ? '#f4d9a2' : '#d8f5af',
  };
}
