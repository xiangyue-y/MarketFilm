export const revisionPolicy = 'director-evidence-v3';
const dimensions = [['productIdentityScore', '商品一致性'], ['promptMatchScore', '指令匹配'], ['motionClarityScore', '动作清晰度'], ['artifactScore', '伪影控制']];
const complete = (review) => review?.status === 'completed' && dimensions.every(([key]) => Number.isInteger(review[key]) && review[key] >= 1 && review[key] <= 5);
const endingGrade = { absent: 0, partial: 1, deformed: 1, intact: 2 };

export function chooseReviewedAttempt(first, retry) {
  if (!retry?.videoUrl || !complete(retry.review) || !complete(first?.review)) return { attempt: first, reason: '两轮缺少可比质检结果，保留首轮。' };
  const initialAction = first.review.fineAction;
  const newAction = retry.review.fineAction;
  const sameAction = initialAction && newAction?.family === initialAction.family;
  if (sameAction && initialAction.status === 'seen' && newAction.status !== 'seen')
    return { attempt: first, reason: '首轮有完整动作证据，重拍未确认同一动作，保留首轮。' };
  if (sameAction && initialAction.status !== 'missing' && newAction.status === 'missing')
    return { attempt: first, reason: '重拍出现可定位的动作问题，保留首轮。' };
  const evidenceMode = Boolean(first.review.endingCheck || retry.review.endingCheck);
  if (evidenceMode) {
    const before = endingGrade[first.review.endingCheck?.state];
    const after = endingGrade[retry.review.endingCheck?.state];
    if (before == null || after == null) return { attempt: first, reason: '两轮结尾证据不可比，保留首轮。' };
    if (after < before) return { attempt: first, reason: '返工后商品在结尾的状态变差，保留首轮。' };
  }
  const incomparable = new Set(evidenceMode ? [...(first.review.unsupportedScoreFields || []), ...(retry.review.unsupportedScoreFields || [])] : []);
  if (sameAction) incomparable.add('motionClarityScore');
  const supported = dimensions.filter(([key]) => !incomparable.has(key));
  const regression = supported.filter(([key]) => retry.review[key] < first.review[key]).map(([, label]) => label);
  if (regression.length) return { attempt: first, reason: `${regression.join('、')}评分下降，保留首轮。` };
  const endingImproved = evidenceMode && endingGrade[retry.review.endingCheck.state] > endingGrade[first.review.endingCheck.state];
  const start = first.trackedAction;
  const end = retry.trackedAction;
  const motionImproved = start?.referenceConfirmed && end?.referenceConfirmed && start.goal === end.goal &&
    start.status === 'opposite' && end.status === 'observed';
  const actionImproved = sameAction && initialAction.status !== 'seen' && newAction.status === 'seen';
  const improved = endingImproved || motionImproved || actionImproved || supported.some(([key]) => retry.review[key] > first.review[key]);
  if ((first.review.approved && !retry.review.approved) || (!improved && first.review.approved === retry.review.approved)) return { attempt: first, reason: '质检未显示返工更好，保留首轮。' };
  if (motionImproved && !endingImproved) return { attempt: retry, reason: '补拍的商品轨迹与指定方向一致，各项可比检查未下降。' };
  if (actionImproved && !endingImproved) return { attempt: retry, reason: '重拍补齐了关键动作证据，各项可比检查未下降。' };
  return { attempt: retry, reason: endingImproved ? `返工后商品在结尾更易辨认。${retry.review.approved ? '' : '仍需人工复核。'}` : retry.review.approved ? '返工通过质检，且各项可比分数未下降。' : '返工有证据支持改善，且其他项未下降；仍需人工复核。' };
}
