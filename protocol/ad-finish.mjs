import { outputFormats } from './presentation.mjs';

export const soundtrackOptions = {
  auto: '按广告风格匹配',
  piano: '柔和钢琴',
  upbeat: '轻快爵士',
  none: '无背景音乐',
};

export function resolveSoundtrack(choice, tone) {
  if (choice !== 'auto') return choice;
  return tone === '极简质感' ? 'piano' : 'upbeat';
}

export const endCardPlacements = { center: '居中', left: '左侧', right: '右侧' };

export function finishVersionKey(voiceVersionId, soundtrack, placement, { transition, soundBridge, captionMotion } = {}) {
  return [voiceVersionId || 'original', soundtrack, placement !== 'center' && placement,
    transition === 'dissolve' && 'dissolve', soundBridge && 'sound-bridge', captionMotion && 'caption-motion'].filter(Boolean).join('-');
}

export function finishOutputKey(configurationKey, format, sourceFormat) {
  return format === sourceFormat ? configurationKey : `${configurationKey}-${outputFormats[format].key}`;
}

export const transitionOptions = { cut: '直接切换', dissolve: '轻叠化' };
export const soundBridgeSeconds = 0.15;

export function sceneSoundCutPoints(board, cues) {
  return (board?.shots || []).slice(1).filter((shot, index) => {
    if (shot.kind !== 'wan' || board.shots[index].kind !== 'wan') return false;
    const cut = shot.start_seconds;
    return !cues.some(({ spoken, start, end }) => spoken && start < cut + soundBridgeSeconds && end > cut - soundBridgeSeconds);
  }).map((shot) => shot.start_seconds);
}

export const minimumCaptionSeconds = 0.1;

export function applyCaptionEdits(cues, edits) {
  return cues.map((cue) => ({ ...cue, ...edits.find((edit) => edit.shotId === cue.shotId) }));
}
