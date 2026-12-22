import { operation as op, pick, words } from './runtime.mjs';
import { clips, manual, outline, selected, finish, shotField } from './shared.mjs';
import { actionProofAxis } from '../../protocol/impact.mjs';
import { primaryOutput } from '../../protocol/presentation.mjs';
export async function review(
  { job, run, recall, state, unlocked, inspect, diagnose, impact, view },
  candidate,
) {
  let seen = false,
    observation,
    check;
  const ids = clips(candidate).map((s) => s.id);
  const sample = (title, mode) =>
    op(title, '抽取实际视频画面用于无剧本观察。', {}, async () => {
      const image = await view(candidate, mode);
      seen = true;
      return {
        images: [image],
        preview: '/media/' + candidate.id + '-blind-' + mode + '.jpg',
        summary: '已取得按时间排列的画面。',
      };
    });
  const assess = op(
    '对照目标检查成片',
    '记录实际观察后核验商品、动作、衔接与口播。',
    { observation: words('仅描述画面中实际发生的事件，中文') },
    async (args) => {
      observation = args.observation;
      check = await inspect(candidate, primaryOutput(candidate));
      if (!check?.verdict) {
        check = null;
        throw Error('无有效核验结果');
      }
      return {
        summary: check.summary,
        data: {
          verdict: check.verdict,
          summary: check.summary,
          proof: check.proofCheck,
          issues: check.issues,
          audio: check.audio,
          trackedActions: selected(candidate).flatMap(take => take.trackedAction ? [{
            shotId: take.shotId, evidence: take.trackedAction,
          }] : []),
        },
      };
    },
    2,
  );
  assess.failure = '成片核验没有返回有效结果，可以重试一次或交给用户确认。';
  const retries = state.rounds?.length || 0;
  const canRetry = unlocked.length > 0 && retries < (state.repairLimit ?? 1) && !state.stopRequested;
  return run(
    'reviewer',
    () =>
      check
        ? {
            observation,
            version: candidate === job ? '首版，尚未补拍' : '补拍版',
            plan: state.plan,
            shots: outline(candidate),
            canRetake: canRetry,
            retries,
            previousRequests: state.rounds?.map((r) => r.request.repair),
            instruction: '若上一轮修复无效，只有存在不同拍法才能继续，重复修改转人工。',
            prior: candidate !== job ? state.firstReview : undefined,
            retakePlan: candidate !== job ? state.revisedPlan : undefined,
          }
        : { task: '先自行抽帧观看，记录画面，不推测目标。' },
    () => {
      if (!check)
        return {
          overview: sample('盲看整片', 'overview'),
          cuts: sample('盲看切镜', 'cuts'),
          ...(seen ? { verify: assess } : {}),
          ...(observation ? { manual } : {}),
        };
      const broken = check.verdict === 'blocked' || candidate.needsReview;
      const targets = unlocked
        .filter((id) => !retries || id === state.firstReview.shotId)
        .filter(
          (id) =>
            check.issues?.some((i) => i.shotId === id && i.severity === 'major' && !['layout', 'copy'].includes(i.category)) ||
            (check.proofCheck?.shotId === id && check.proofCheck.status === 'missing'),
        );
      return {
        ...recall,
        measure: op('测量运动与外观', '测量一镜的帧差、主体相似度。', shotField(ids), async ({ shotId }) => {
          const result = await diagnose(
            candidate,
            selected(candidate).find((t) => t.shotId === shotId),
          );
          const samples = result.points.filter((p) => Number.isFinite(p.similarity));
          const detail = samples.length
            ? '其中 ' + samples.length + ' 个可对照商品外观。'
            : '商品外观证据不足。';
          return {
            summary:
              '已分析 ' + result.points.length + ' 个时间点，' + detail + '整体帧差不能证明局部动作完成。',
            data: {
              appearance: result.appearance,
              points: result.points,
              tracking: result.track && { coverage: result.track.coverage, status: result.track.status, action: result.track.action, tracker: result.track.tracker },
              limitation: '轨迹用于辅助判断可测位移，物理动作要用画面确认。',
            },
          };
        }),
        marketing: op('检查广告表现', '检查前两秒、故事、卖点与品牌。', {}, async () => {
          const x = await impact(candidate, primaryOutput(candidate));
          const proof = actionProofAxis(check.proofCheck);
          return { summary: x.axes.story.evidence, data: { ...x.axes, ...(proof && { proof }) } };
        }),
        ...(!broken && check.verdict === 'clear'
          ? { approve: finish('通过审片', '确认目标与画面相符。', 'pass') }
          : {}),
        ...(canRetry && broken && targets.length
          ? {
              send_back: op(
                '退回一镜',
                '仅当问题可以通过补拍解决时使用。每次只改一镜，提供实质不同的动作或拍法。',
                {
                  ...shotField(targets),
                  repair: words('具体问题和新的可见动作目标'),
                  owner: pick('改表达交导演，改执行交制作', ['director', 'producer']),
                },
                (args) => ({ summary: args.repair, end: { ...args, kind: 'repair' } }),
              ),
            }
          : {}),
        manual,
      };
    },
    7,
  );
}
