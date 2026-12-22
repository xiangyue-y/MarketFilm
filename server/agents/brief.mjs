import { budget } from './strategy.mjs';
import { devices, shotIds } from '../../protocol/direction.mjs';
import { referenceTemplate } from '../../protocol/reference-ad.mjs';
import { primaryFormat } from '../../protocol/presentation.mjs';
import { operation as op, pick } from './runtime.mjs';
import { proposeCreatives } from '../creative-proposals.mjs';

export function readDirection(value = {}) {
  const { device = 'auto', count = 0, reference } = value;
  if (device !== 'auto' && !Object.hasOwn(devices, device)) throw Error('未知叙事手法');
  if (count !== 0) shotIds(count);
  return { device, count, reference: referenceTemplate(reference) };
}

export function mountStudioBrief(
  app,
  { normalizeProduct, readOutputFormat, assetStore, ready, createJob, queueJobs, seed },
) {
  app.post('/api/studio', async (req, res) => {
    try {
      if (!ready()) return res.status(503).json({ error: '请先连接 H3 与 GPT 服务。' });
      const { product: raw, outputFormat, assetId, direction, narration } = req.body || {};
      const product = normalizeProduct(raw);
      if (!raw?.name?.trim() || !raw?.benefit?.trim()) throw Error('请先填写商品名与卖点。');
      const asset = assetId ? await assetStore.load(assetId) : null;
      if (assetId && !asset) throw Error('商品参考图不可用。');
      const job = createJob({
        product,
        asset,
        mode: 'audit',
        requestedDuration: 15,
        narrationEnabled: narration !== false,
        seed: seed(null),
        outputFormat: readOutputFormat(outputFormat),
      });
      job.studio = {
        version: 1,
        phase: 'queued',
        locked: [],
        events: [],
        repairLimit: budget(req.body?.repairLimit),
        brief: readDirection(direction),
      };
      await queueJobs([job]);
      res.status(202).json({ id: job.id });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });
}

export async function planFromBrief(job, deps, run, photo, manual) {
  const { studio, product, referencePath } = job;
  const options = studio.brief;
  const format = primaryFormat(job);
  let seen = false;
  const end = await run(
    'director',
    () => ({
      product,
      format,
      options,
      priorPreference: deps.preference,
      task: '从商品目标制定15秒完整广告。可以先比较多种创意，也可以直接确定叙事路径。保留用户要求。',
    }),
    () => ({
      study_product: {
        ...photo,
        run: async () => {
          const result = await photo.run();
          seen = true;
          return result;
        },
      },
      explore: op('比较创意路线', '对比至少两种不同开场、商品作用和结尾，返回可选提案。', {}, async () => {
        const result = await proposeCreatives(
          deps.askPlanner,
          product,
          referencePath,
          15,
          format,
          true,
          options,
        );
        studio.proposals = result.proposals;
        return { summary: studio.proposals.map((p) => p.title).join(' / '), data: studio.proposals };
      }),
      ...(seen || studio.proposals
        ? {
            storyboard: op(
              '制定分镜',
              '确定创意与节奏，生成结构化分镜和验收证据。',
              {
                device: pick('叙事路径', options.device === 'auto' ? Object.keys(devices) : [options.device]),
                idea: pick('选定提案，direct 表示按用户目标直接制作', [
                  'direct',
                  ...(studio.proposals || []).map((p) => p.id),
                ]),
              },
              async ({ device, idea }) => {
                const proposal = studio.proposals?.find((p) => p.id === idea);
                const result = await deps.planStoryboard(
                  product,
                  'daily',
                  15,
                  referencePath,
                  true,
                  proposal,
                  true,
                  format,
                  { ...options, device },
                );
                if (!result.directorPlan || result.source !== 'gpt') throw Error('未生成有效导演方案。');
                job.storyboard = result.storyboard;
                job.directorPlan = result.directorPlan;
                job.planProvenance = {
                  source: 'gpt',
                  model: result.model,
                  marketing: result.marketing,
                  reference: options.reference,
                  selectedProposal: proposal?.title,
                };
                studio.original = structuredClone(job.storyboard);
                return { summary: job.storyboard.campaign.story_turn, end: { kind: 'planned' } };
              },
              2,
            ),
          }
        : {}),
      manual,
    }),
    5,
  );
  if (end.kind !== 'planned') throw Error(end.reason);
}
