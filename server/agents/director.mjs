import { operation as op, words } from './runtime.mjs';
import { clips, manual, outline, shotField } from './shared.mjs';
import { primaryFormat } from '../../protocol/presentation.mjs';
import { redirectShot } from '../preproduction.mjs';
import { validateBoard } from '../storyboard.mjs';
export async function direct({ job, run, preference, recall, risks, photo, unlocked, askPlanner }, rework) {
  const evidence = words('可从画面独立核实的目标，中文');
  const alerts = job.studio.preflight || [];
  const priority = alerts.filter((a) => a.priority);
  let decision;
  let observed = false;
  const observe = (tool) => ({
    ...tool,
    run: async (a) => {
      const result = await tool.run(a);
      observed = true;
      return result;
    },
  });
  return run(
    'director',
    () => ({
      priorPreference: preference,
      brief: job.product,
      alerts,
      decision,
      rule: rework
        ? '根据本轮失败证据重新设计拍法，必须和之前失败的方案有实质区别。通过 handoff 提交明确的机位、动作与验收标准。'
        : '风险高时比较原拍法与替代表达，兼顾历史偏好、核心卖点和画面可见性。替代必须通过 restage 实际修改。不得增加功效或改写口播。',
      shots: outline(job),
      format: primaryFormat(job),
      rework,
      request: rework ? '给出新的拍法，保留原目标。' : '审核已确认的分镜；只在确有风险时重新调度。',
    }),
    () => ({
      ...recall,
      study_product: observe(photo),
      look_up_risks: observe(risks),
      ...(observed && priority.length && !decision && !rework
        ? {
            keep_plan: op(
              '比较后保留原拍法',
              '仅当替代会损害核心表达，或已有拍法已解决风险时使用。',
              { tradeoff: words('解释为何保留原方案比换拍法更合适') },
              ({ tradeoff }) => {
                decision = job.studio.strategy = { kind: 'keep', reason: tradeoff };
                return { summary: tradeoff };
              },
            ),
          }
        : {}),
      ...(!rework && observed && !decision && unlocked.length
        ? {
            restage: op(
              '重新设计拍法',
              '重写一镜的画面与摄影计划，保持商品事实、卖点、口播和时长。',
              {
                ...shotField(priority.length ? priority.map((a) => a.shotId) : unlocked),
                note: words('具体拍法，240字内'),
              },
              async ({ shotId, note }) => {
                const before = job.storyboard.shots.find((s) => s.id === shotId);
                const result = await redirectShot({
                  askPlanner,
                  product: job.product,
                  storyboard: job.storyboard,
                  shotId,
                  note,
                  reference: job.referencePath,
                  format: primaryFormat(job),
                  previous: job.directorPlan?.[shotId],
                });
                const next = validateBoard({
                  ...job.storyboard,
                  shots: job.storyboard.shots.map((s) => (s.id === shotId ? result.shot : s)),
                });
                if (result.shot.voiceover !== before.voiceover) throw Error('口播已锁定');
                job.storyboard = next;
                job.directorPlan = { ...job.directorPlan, [shotId]: result.direction };
                decision = job.studio.strategy = {
                  kind: 'change',
                  shotId,
                  reason: note,
                  action: result.direction.action,
                };
                return { summary: result.direction.action, data: result.direction };
              },
            ),
          }
        : {}),
      ...(observed && (rework || !priority.length || decision)
        ? {
            handoff: op(
              '提交导演方案',
              '将画面验收标准交给制作。',
              {
                ...shotField(rework ? [rework.shotId] : clips(job).map((s) => s.id)),
                evidence,
                method: words('可执行的拍摄建议，中文'),
              },
              (args) => ({ summary: args.evidence, end: { kind: 'plan', ...args } }),
            ),
          }
        : {}),
      manual,
    }),
    7,
  );
}
