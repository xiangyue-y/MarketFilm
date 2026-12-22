import { operation as op, pick, words } from './runtime.mjs';
import { clips, manual, outline, selected, finish, shotField } from './shared.mjs';
import { primaryOutput, primaryFormat } from '../../protocol/presentation.mjs';
const techniques = {
  contact:
    'Keep the point of contact unobstructed. Show the approach, contact and release in a single readable gesture.',
  outcome:
    'Show the change once. Keep its final state visible through the end of the shot without reversing the action.',
  silhouette:
    'Maintain clean separation between the product outline and background. Keep its full silhouette in frame.',
};
export function productionPrompt(job, shot, prompt) {
  const studio = job.studio;
  const method = studio?.techniques?.[shot.id];
  if (!Object.hasOwn(techniques, method) || studio.locked.includes(shot.id)) return prompt;
  return prompt + ' ' + techniques[method];
}
export async function produce(
  { job, run, preference, recall, state, risks, photo, unlocked, media, render, repair },
  fix,
) {
  let film = job;
  let ready = false,
    rendered = false;
  const options = clips(job).filter(
    (s) => unlocked.includes(s.id) && s.camera_transition === 'cut' && !s.reference_mode,
  );
  const resource = op('核对制作条件', '读取模型、首帧与可用的衔接条件。', {}, () => {
    ready = true;
    return {
      summary: job.model + ' · ' + clips(job).length + ' 镜 · ' + primaryFormat(job),
      data: { model: job.model, shots: outline(job), profile: job.profile },
    };
  });
  const report = () =>
    selected(film).map((t) => ({
      id: t.shotId,
      approved: t.review?.approved,
      issues: t.review?.issues?.slice(0, 2),
      review: t.review?.status,
    }));
  const shoot = async (args) => {
    if (fix) {
      film = await repair(
        job,
        fix.shotId,
        [fix.repair.slice(0, 110), fix.method?.slice(0, 88), args.method.slice(0, 100)]
          .filter(Boolean)
          .join(' '),
        args.link === 'independent',
      );
      state.candidateId = film.id;
    } else {
      state.recipe = args;
      await render(job);
    }
    if (!primaryOutput(film) || film.compositionWarning) throw Error('未生成可供审片的完整成片');
    rendered = true;
    return {
      summary:
        '已合成，' + report().filter((t) => t.approved).length + '/' + clips(film).length + ' 镜通过单镜检查。',
      data: report(),
    };
  };
  const result = await run(
    'producer',
    () => ({
      priorPreference: preference,
      risks: state.preflight,
      selectedStrategy: state.strategy,
      plan: state.plan,
      repair: fix,
      rendered,
      task: '全片15秒，含叠在尾镜的2秒落版。按需检查条件与调整参考，再完成一版，待核对的问题仍需送审。',
    }),
    () =>
      rendered
        ? {
            inspect_takes: op(
              '检查原片抽帧',
              '查看指定镜头的实际首中尾画面。',
              shotField(clips(film).map((s) => s.id)),
              ({ shotId }) => {
                const frames = selected(film).find((t) => t.shotId === shotId).review?.frames || [];
                if (!frames.length) throw Error('无抽帧');
                return {
                  summary: '已读取该镜开头、中间和结尾。',
                  images: [0, Math.floor(frames.length / 2), frames.length - 1].map((i) =>
                    media(frames[i].url),
                  ),
                };
              },
            ),
            submit: finish('送交独立审片', '把当前成片交给独立审片，即使单镜质检有疑点也可送审。', 'submit'),
          }
        : {
            ...recall,
            capabilities: resource,
            look_up_risks: risks,
            study_product: photo,
            ...(ready && !fix && unlocked.length
              ? {
                  stage_detail: op(
                    '调整动作呈现',
                    '为未锁定镜头选择额外拍摄要求，会直接进入视频模型。只在原方案不足时使用。',
                    {
                      ...shotField(unlocked),
                      technique: pick(
                        'contact 接触过程，outcome 动作结果，silhouette 完整轮廓',
                        Object.keys(techniques),
                      ),
                    },
                    ({ shotId, technique }) => {
                      state.techniques = { ...state.techniques, [shotId]: technique };
                      return {
                        summary: {
                          contact: '保持接触位置可见',
                          outcome: '保持动作完成状态',
                          silhouette: '保留完整商品轮廓',
                        }[technique],
                        data: state.techniques,
                      };
                    },
                    2,
                  ),
                }
              : {}),
            ...(ready && !fix && options.length
              ? {
                  configure_cut: op(
                    '指定切镜参考',
                    '针对单独镜头覆盖默认参考策略。仅影响切换机位的镜头，若前镜未通过则不传递其外观。',
                    {
                      ...shotField(options.map((s) => s.id)),
                      strategy: pick('是否沿用前镜人物与布景', ['appearance', 'independent']),
                    },
                    ({ shotId, strategy }) => {
                      state.references = { ...state.references, [shotId]: strategy };
                      return {
                        summary: shotId + (strategy === 'appearance' ? ' · 参考前镜外观' : ' · 独立拍摄'),
                        data: state.references,
                      };
                    },
                    2,
                  ),
                }
              : {}),
            ...(ready
              ? {
                  [fix ? 'retake' : 'render']: {
                    ...op(
                      fix ? '局部重拍并沿用原声' : '生成镜头并合成',
                      fix
                        ? '只重拍退回的一镜，其他镜头全部保留。'
                        : '按分镜制作。follow 保留原切镜，appearance 在换机位时参考上镜外观，independent 取消额外外观参考。已有首帧、锁定镜头和连续机位优先。',
                      {
                        link: pick(
                          '外观参考策略',
                          fix ? ['follow', 'independent'] : ['follow', 'appearance', 'independent'],
                        ),
                        method: words(
                          fix
                            ? '给视频提示词改写工具的具体动作与拍摄指令'
                            : '中文概括实际选择的参考和拍摄策略，仅供用户查看，不会作为提示词。',
                        ),
                      },
                      shoot,
                    ),
                    fatal: true,
                  },
                }
              : {}),
            manual,
          },
    8,
  );
  return { ...result, film };
}
