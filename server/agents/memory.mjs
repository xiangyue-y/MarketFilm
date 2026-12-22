import { caution } from '../../protocol/director-decisions.mjs';
import { operation } from './runtime.mjs';

// Share only the observed outcomes for this asset. Never include other projects'
// prompts, client names, model credentials or file paths in a decision.
export function loadRepairs(jobs, job) {
  const results = [];
  for (const other of jobs) {
    if (other.model !== job.model || other.id === job.id || other.status !== 'completed' || !other.userRevision)
      continue;
    if (!job.assetId && (!job.referencePath || other.assetId || job.product?.name !== other.product?.name))
      continue;
    if (job.assetId ? job.assetId !== other.assetId : job.referencePath !== other.referencePath) continue;
    const change = other.userRevision;
    const shot = other.selectedShots?.find((s) => s.shotId === change.shotId);
    const take = other.attempts?.find((a) => a.number === shot?.attemptNumber);
    if (take?.review?.status !== 'completed') continue;
    const shotPlan = other.storyboard?.shots?.find((s) => s.id === change.shotId);
    const action = shotPlan && caution(shotPlan, other.directorPlan?.[change.shotId])?.id;
    results.push({
      action,
      date: other.completedAt,
      independent: !!change.independentScene,
      adopted: change.adoption === 'applied',
      preference: change.adoption === 'applied' ? 'retake' : change.keptOriginalAt ? 'original' : 'unknown',
      approved: take.review.approved === true,
      issues: [...new Set((take.review.issues || []).map((i) => i.category))],
    });
  }
  return results.sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 64);
}
export function recallTool(records) {
  if (!records?.length) return {};
  return {
    past_repairs: operation(
      '查询同素材修改记录',
      '查看同模型、同素材最近补拍的验收结果和用户采用情况。未采用不代表拒绝。',
      {},
      () => ({
        summary:
          '同素材最近 ' +
          records.length +
          ' 次补拍中，' +
          records.filter((t) => t.adopted).length +
          ' 次采用补拍，' +
          records.filter((t) => t.preference === 'original').length +
          ' 次明确保留首版。',
        data: records,
      }),
    ),
  };
}
