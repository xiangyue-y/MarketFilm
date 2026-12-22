// Durations include the two-second end card over the last moving shot.
export const rhythms = {
  balanced: { label: '均衡叙事', lengths: [5,5,5] },
  action: { label: '突出动作', lengths: [3,6,6] },
  reveal: { label: '快速揭晓', lengths: [4,5,6] },
  detail: { label: '细节特写', lengths: [5,6,4] },
  setup: { label: '情境铺垫', lengths: [6,4,5] },
};

export function validCuts(first, second) {
  return Number.isInteger(first) && Number.isInteger(second) && first >= 3 && first <= 6 &&
    second - first >= 3 && second - first <= 6 && second >= 9 && second <= 11;
}

export function pacedShots(shots, first, second) {
  if (!validCuts(first, second) || shots.map(s => s.id).join() !== 'hook,hero,detail,cta') throw new Error('镜头时长超出范围');
  const ends = [first, second, 13, 15];
  return shots.map((s,i) => ({ ...s, start_seconds: ends[i-1] ?? 0, end_seconds: ends[i] }));
}
