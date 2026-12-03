export const productTones = Object.freeze(['清新日常', '极简质感', '温暖治愈', '科技未来']);
export const productReferencePrompt = 'Show the product from the reference in a simple everyday setting. Use a clear, plausible interaction and a deliberate camera move to reveal a visible detail. Preserve the appearance shown in the reference.';

export const defaultProduct = Object.freeze({
  name: '北屿随行杯',
  audience: '城市通勤人群',
  benefit: '磨砂质感，轻松随行',
  callToAction: '开启轻松通勤',
  tone: '清新日常',
  creativeGoal: '拍给城市通勤人群，用一个看得见的小变化讲清随行杯如何融入通勤，传达忙碌中也能留一点自己的节奏。',
  hook: '把一杯温暖，带进忙碌的一天。',
  prompt: 'A commuter’s hand reaches in from the right and grips the matte green tumbler around its middle. The hand lifts the tumbler well above the countertop so a clear gap opens beneath the base, then holds it upright in frame, with the original black lid and matte green body clearly visible.',
});

export const actionCutSeconds = 8;
export const adDurations = Object.freeze([7, actionCutSeconds, 15]);
export const defaultAdDuration = adDurations.at(-1);
export const adPacing = Object.freeze({
  7: '2 秒商品图与开场标题，3 秒动态镜头，2 秒行动引导。动态镜头必须用一个清楚的动作同时交代使用和结果。',
  8: '4 秒动态主镜，2 秒动态结果镜，2 秒在结果镜上叠加行动引导。',
  15: '2 秒商品图与开场标题，5 秒动态主镜，5 秒动态结果镜，3 秒行动引导。',
});
export const brandFilmPacing = '三个各约 5 秒的动态镜头，依次呈现开场情境、商品参与的转折和可见结果。最后 2 秒在结果镜上叠加行动引导。';
export const isBrandFilm = (board) => board?.shots.at(-1)?.end_seconds === 15 && board.shots[0]?.kind === 'wan';
export const isActionCut = (board) => board?.shots.at(-1)?.end_seconds === actionCutSeconds;
export const hasClosingOverlay = (board) => isActionCut(board) || isBrandFilm(board);

export function creativeBeatEnds(duration, brandFilm) {
  if (duration === 7) return [2, 5, 7];
  if (duration === actionCutSeconds) return [4, 6, 8];
  return brandFilm ? [5, 10, 13, 15] : [2, 7, 12, 15];
}

export function creativePreviewShots(duration, brandFilm, proposal, product) {
  const ends = creativeBeatEnds(duration, brandFilm);
  const beats = duration === 7
    ? [['hook', '开场', proposal.opening], ['hero', '卖点与结果', `${proposal.action} ${proposal.payoff}`], ['cta', '片尾', product.callToAction]]
    : duration === actionCutSeconds
      ? [['hero', '开场与卖点', `${proposal.opening} ${proposal.action}`], ['detail', '结果', proposal.payoff], ['cta', '片尾', product.callToAction]]
      : [['hook', '开场', proposal.opening], ['hero', '卖点', proposal.action], ['detail', '结果', proposal.payoff], ['cta', '片尾', product.callToAction]];
  return beats.map(([id, label, description], index) => ({
    id, label, description,
    start_seconds: ends[index - 1] ?? 0,
    end_seconds: ends[index],
    voiceover: id === 'hero' ? proposal.voiceover || '' : '',
  }));
}

export function narrationDelivery(index, count) {
  if (count <= 1 || index < 0) return 'middle';
  if (index === 0) return 'opening';
  return index === count - 1 ? 'closing' : 'middle';
}

function secondsLabel(seconds) {
  const value = Math.max(0, Math.round(seconds));
  return `00:${String(value).padStart(2, '0')}`;
}

export function storyboardToScenes(storyboard) {
  return storyboard.shots.map((shot) => ({
    id: shot.id,
    order: String(shot.order).padStart(2, '0'),
    label: shot.label,
    time: `${secondsLabel(shot.start_seconds)}–${secondsLabel(shot.end_seconds)}`,
    kind: shot.kind,
    text: shot.copy,
    voiceover: shot.voiceover ?? shot.copy,
    detail: shot.visual_prompt,
    purpose: shot.purpose,
  }));
}
