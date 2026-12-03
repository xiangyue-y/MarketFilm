import { legacyOutputFormat, outputFormats } from '../protocol/presentation.mjs';
import { safeText } from './text.mjs';
import { actionCutSeconds, adPacing, brandFilmPacing } from '../protocol/storyboard.mjs';
import { h3PromptSkill } from './h3-prompt-skills.mjs';

const fields = { title: 20, opening: 100, action: 100, payoff: 100 };
const voiceoverLimit = 12;
const ids = ['situation', 'result', 'detail'];
const properties = Object.fromEntries([...Object.keys(fields), 'voiceover'].map((field) => [field, { type: 'string' }]));
const schema = {
  type: 'object',
  properties: Object.fromEntries(ids.map((id) => [id, { type: 'object', properties, required: Object.keys(properties), additionalProperties: false }])),
  required: ids, additionalProperties: false,
};

export function creativeBrief(product) {
  const { name, audience, benefit, callToAction, tone, creativeGoal } = product;
  return { name, audience, benefit, callToAction, tone, creativeGoal };
}

export function normalizeProposal(value) {
  if (!ids.includes(value?.id) || Object.entries(fields).some(([key, limit]) =>
    typeof value[key] !== 'string' || !value[key].trim() || value[key].length > limit)) {
    throw new Error('请选择一条完整的创意提案。');
  }
  const voiceover = value.voiceover == null ? undefined : safeText(value.voiceover, 40);
  if (voiceover !== undefined && (typeof value.voiceover !== 'string' || !/\p{Script=Han}/u.test(voiceover) ||
      [...voiceover.replace(/[^\p{L}\p{N}]/gu, '')].length > voiceoverLimit || value.voiceover.length > 40)) {
    throw new Error('创意旁白需要是一句普通话短句，最多 12 字。');
  }
  return { id: value.id, ...Object.fromEntries(Object.entries(fields).map(([key, limit]) => [key, safeText(value[key], limit)])), ...(voiceover && { voiceover }) };
}

export async function proposeCreatives(askPlanner, product, referencePath, duration, outputFormat = legacyOutputFormat, useH3 = false) {
  const started = Date.now();
  const brandFilm = useH3 && duration === 15;
  const brief = duration === actionCutSeconds
    ? '做三条可在 8 秒内看懂的品牌小故事。situation 从人物眼前的压力或愿望出发，result 用前后反差让人看到变化，detail 用一个有意义的物件或动作连接两拍。opening 写观众可从画面或声音察觉的处境，action 写商品如何参与一个有动机的动作，payoff 写一个能看见或听见的情绪转折和品牌记忆点。三案的处境或情绪变化应有实质差异。两段动态画面各承担一个明确叙事动作，片尾字叠在后一镜。'
    : brandFilm ? '为同一商品设计三条 15 秒品牌小故事。opening 写开场的可见行动和空间，action 写商品怎样参与一个可在五秒内拍完的明确动作，并交代动作完成时能看到的状态变化。payoff 写动作完成后才能出现的结果或反应。三段各发生一件不同的事，开头为主镜的动作提供理由。走路、换景或光线变化可以辅助表现节奏，主镜必须另有可观察的转折。结合画幅安排主体、动作路线和场景。'
    : '给同一商品写三种广告提案。situation 从使用时刻切入，result 以可见结果为线索，detail 从细节引出使用方式。opening 是头两秒可见内容，action 是人物和商品的互动，payoff 是镜头呈现的结果或卖点。商品图开场时，用参考图和短标题构成钩子。';
  const result = await askPlanner({
    system: `你是商品广告创意策划。尊重用户创作目标，依据商品资料和参考图写具体可见的广告提案。只使用确认卖点和可见外观。不要编造规格、性能、材质、品牌、价格或销量。${useH3 ? `\nH3 创意规则：${h3PromptSkill(product.tone).creative} 极简风格下可以由商品的动作或视角变化推进，不强行加入人物。风格规则服从用户创作目标。` : ''}`,
    prompt: `${brief}
三案使用三个不同的主要动作和可见结果。situation 从人物当下的选择开场，用商品参与的行动推动故事。result 一开头就表现真人实际使用商品的某一步，接着用可见结果证明一个已确认的卖点。detail 用材质、轮廓或声音开场，以物件和镜头的关系推进，优先让商品主导画面。若用户未指定具体动作，三案中最多一案用拿起商品并带走作为主动作。三案的差别要能在静音时看出来。每案只讲一个信息，保留用户明确指定的动作与真实商品信息。opening、action、payoff 只写观众会看到或听到的内容，省去时长、画幅、片尾叠字和 CTA，片尾由系统统一安排。
每案用中文给出 title（20 字内）、opening、action、payoff（每段 100 字以内），以及 voiceover（一句普通话旁白，最多 12 字，可含标点）。旁白表达品牌记忆点或使用感受，避免复述画面动作和念出 CTA。交代前两秒能看到或听到什么，提案文字不标注具体镜头秒数。画幅比例为 ${outputFormats[outputFormat].label}。成片结构：${brandFilm ? brandFilmPacing : adPacing[duration]} 商品资料：${JSON.stringify(creativeBrief(product))}`,
    imagePaths: [{ path: referencePath, label: '实际商品参考图' }],
    maxTokens: 1100,
    schema,
  });
  const proposals = ids.map((id) => normalizeProposal({
    id,
    ...Object.fromEntries(Object.entries(fields).map(([field, length]) => [field, safeText(result[id]?.[field], length)])),
    voiceover: result[id]?.voiceover ?? '',
  }));
  if (new Set(proposals.map(({ title }) => title)).size !== 3 ||
      new Set(proposals.map(({ opening }) => opening)).size !== 3 ||
      new Set(proposals.map(({ opening, action, payoff }) => [opening, action, payoff].join('\n'))).size !== 3) {
    throw new Error('GPT 没有返回三个完整、不同的创意，请重试。');
  }
  return { proposals, elapsedMs: Date.now() - started };
}
