import {referenceBrief} from '../protocol/reference-ad.mjs';
import { devices } from '../protocol/direction.mjs';
import { strategyLabels, marketingLimits as proposalNotes } from '../protocol/marketing.mjs';
import { legacyOutputFormat, outputFormats } from '../protocol/presentation.mjs';
import { safeText } from './text.mjs';
import { actionCutSeconds, adPacing } from '../protocol/storyboard.mjs';
import { h3PromptSkill } from './h3-prompt-skills.mjs';

const fields = { title: 20, opening: 100, action: 100, payoff: 100 };

const comparableFields = ['opening', 'action', 'payoff'];

function compactText(value) {
  return value.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function similarSentence(a, b) {
  const left = compactText(a);
  const right = compactText(b);
  if (left === right) return true;
  const pairs = (value) => new Set(Array.from({ length: Math.max(0, value.length - 1) }, (_, i) => value.slice(i, i + 2)));
  const x = pairs(left), y = pairs(right);
  const shared = [...x].filter((pair) => y.has(pair)).length;
  return 2 * shared / (x.size + y.size) >= 0.65;
}

function duplicates(a, b) {
  return (a.approach && a.approach === b.approach)
    || (a.proof && b.proof && similarSentence(a.proof,b.proof) && similarSentence(a.action,b.action))
    || compactText(a.title) === compactText(b.title)
    || comparableFields.filter((field) => similarSentence(a[field], b[field])).length >= 2;
}
const voiceoverLimit = 12;
const ids = ['situation', 'result', 'detail'];
const properties = Object.fromEntries([...Object.keys(fields), ...Object.keys(proposalNotes), 'voiceover'].map((field) => [field, { type: 'string' }]));
properties.approach = {type:'string',enum:Object.keys(strategyLabels)};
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
  if (value.voiceover != null && (typeof value.voiceover !== 'string' || (voiceover && !/\p{Script=Han}/u.test(voiceover)) ||
      [...voiceover.replace(/[^\p{L}\p{N}]/gu, '')].length > voiceoverLimit || value.voiceover.length > 40)) {
    throw new Error('创意旁白需要是一句普通话短句，最多 12 字。');
  }
  return { id: value.id, ...(Object.hasOwn(strategyLabels,value.approach) && {approach:value.approach}), ...Object.fromEntries(Object.entries(fields).map(([key, limit]) => [key, safeText(value[key], limit)])), ...Object.fromEntries(Object.keys(proposalNotes).flatMap((key) => typeof value[key] === 'string' && value[key].trim() ? [[key, safeText(value[key], proposalNotes[key])]] : [])), ...(voiceover && { voiceover }) };
}

// Only veto an explicit reverse move. Partial descriptions are reviewed in context.
export function reversedMove(goal,proposal) {
  const move=/从([^，。；、\s]{2,18}?)(?:缓缓|慢慢|逐渐|快速|缓慢)?(?:移至|移到|推至|推到|滑向|转向|摇到|拉到|切到)([^，。；、\s]{2,18})/u.exec(goal||'');
  if(!move)return false;
  const [,from,to]=move;
  const matches=(segment,label)=>Array.from(label).slice(1).some((_,i)=>segment.includes(label.slice(i,i+2)) && !(label===from?to:from).includes(label.slice(i,i+2)));
  for(const sentence of [proposal.opening,proposal.action,proposal.payoff]){
    for(const [,start,end] of sentence.matchAll(/从([^，。；]{1,22}?)(?:移至|移到|推至|推到|滑向|转向|摇到|拉到|切到)([^，。；]{1,22})/gu)){
      if(matches(start,to)&&matches(end,from)&&!matches(start,from)&&!matches(end,to))return true;
    }
  }
  return false;
}

export async function proposeCreatives(askPlanner, product, referencePath, duration, outputFormat = legacyOutputFormat, useH3 = false, options = {}) {
  const started = Date.now();
  const brandFilm = useH3 && duration === 15;
  const brief = duration === actionCutSeconds ? '两段动态镜头，后一镜叠加片尾。'
    : brandFilm ? `按${devices[options.device]||'适合受众的叙事手法'}设计${[2,3,4,5].includes(options.count)?options.count:'2–5'}镜。用开场、行动与结果表达创意，不把每个事件限定为一镜。先制造具体的期待，再让商品改变局面，最后回应开场。`
    : '商品图开场，一个动态主镜必须独立展示关键证据，片尾由系统制作。';
  const inspiration=brandFilm?referenceBrief(options.reference,options.count):'';
  const input = {
    system: `你是商品广告创意策划。尊重用户创作目标，依据商品资料和参考图写具体可见的广告提案。只使用确认卖点和可见外观。不要编造规格、性能、材质、品牌、价格或销量。${useH3 ? `\nH3 创意规则：${h3PromptSkill(product.tone).creative} 极简风格下可以由商品的动作或视角变化推进，不强行加入人物。风格规则服从用户创作目标。` : ''}`,
    prompt: `${brief} ${inspiration}
从受众日常选择出发。用三条不同的创意路径争取注意力，例如未完成的动作、先看到意外结果再揭因、可反复辨认的形状或声音。不得强套套路。前两秒就要看出问题、反差或好奇点，结尾揭示答案，留下一处只有此商品才成立的记忆。卖点证据只写已确认事实在画面中的可见形态，环境道具或演员动作不算卖点证据。商品外观型卖点可以用光影、色块或轮廓做视觉呼应。
situation、result、detail 仅是三个方案编号。根据目标、受众、参考图，分别选不同的 approach：${JSON.stringify(strategyLabels)}。用户指定的限制优先，如限定无人静物就用构图、物体状态和光线表达，绝不能强加人物。三案至少在开场事件、商品如何参与、可见结果中的两项不同。即使静音也能分辨。禁止只换地点、运镜或形容词。用户限定单一动作时，让动作发生的原因和动作后的可见结果都不同，例如由物体遮挡到露出、手中有物时完成操作、从多个物品中辨认使用。不要暗示未经确认的功能。motivation 是目标人群在意的具体问题或愿望，写成策划假设。sellingPoint 必须从 benefit 中连续逐字摘录一项，benefit 为空时只填商品名称并展示外观，不得扩展承诺。proof 用一句话描述静音时能从画面直接核对的动作、结构或前后变化；不可视的性能只能展示相关使用场景，不能把场景当作实测结论。filmingRisk 指明最可能导致证据无法看清的遮挡、构图或动作问题。动作与结果须落实这条证据。每案只讲一项，省略画幅、时间标注和字幕。
每案用中文给出 title（20 字内）、opening、action、payoff（每段 100 字以内），以及 voiceover（一句普通话旁白，最多 12 字，可含标点；静物广告用现场声或刻意留白时可以返回空串）、sellingPoint（只写一项已确认卖点）和 filmingRisk（说明最可能看不清的具体动作或画面）。旁白是一句可以重读、有节奏的商业广告词，抓住这件商品独有的使用瞬间或品牌记忆点。避免闲聊、泛泛叮嘱、复述画面动作和念出 CTA。交代前两秒能看到或听到什么，提案文字不标注具体镜头秒数。画幅比例为 ${outputFormats[outputFormat].label}。成片结构：${brandFilm ? '15秒，最后2秒叠加片尾' : adPacing[duration]} 商品资料：${JSON.stringify(creativeBrief(product))}`,
    imagePaths: [{ path: referencePath, label: '实际商品参考图' }],
    maxTokens: 2200,
    schema,
  };
  const result = await askPlanner(input);
  const readProposal = (id, value) => normalizeProposal({
    id, approach:value?.approach,
    ...Object.fromEntries(Object.entries({ ...fields, ...proposalNotes }).map(([field, length]) => [field, safeText(value?.[field], length)])),
    voiceover: value?.voiceover,
  });
  function usable(candidate) {
    return candidate?.approach && !reversedMove(product.creativeGoal,candidate) && Object.keys(proposalNotes).every(k=>candidate[k]) &&
      (product.benefit || product.name).includes(candidate.sellingPoint);
  }
  const parse = (id, data) => {
    try { return readProposal(id, data?.[id]); }
    catch { return null; }
  };
  const proposals = [];
  const repeated = [];
  for (const id of ids) {
    const candidate = parse(id, result);
    if (!usable(candidate) || proposals.some((prior) => duplicates(prior, candidate))) repeated.push(id);
    else proposals.push(candidate);
  }
  // Compare silent events without exposing strategy labels or copy to the reviewer.
  async function compete() {
    const events = proposals.map(({id, opening, action, payoff}) => ({id, opening, action, payoff}));
    const grade={type:'integer',minimum:0,maximum:2};
    const report={type:'object',properties:{hook:grade,proof:grade,payoff:grade,risk:{type:'string'}},required:['hook','proof','payoff','risk'],additionalProperties:false};
    const reviews={type:'object',properties:Object.fromEntries(events.map(e=>[e.id,report])),required:events.map(e=>e.id),additionalProperties:false};
    const audit = await Promise.resolve().then(()=>askPlanner({
      system: '你是广告剪辑师。先逐案核对 creativeGoal，违反指定方向、主体、人物限制或动作顺序的编号放入 conflicts，第一案也必须检查。只从符合要求的方案中推荐。再忽略文案与拍摄风格比较无声事件。若后案只改了措辞、景别或布景，开场事件、商品参与和结束状态中不足两项发生实质变化，将后案编号放入重复列表。只返回与保留案重复的编号。另选一条最适合受众、两秒内有悬念或感官吸引、商品实际参与转折、拍摄动作可靠的非重复方案。recommendation 写编号，why 用一句中文具体说出开头与卖点的因果关系，不预测转化率。reviews 逐案判断 hook 开头能否形成具体期待、proof 能否看见已确认卖点、payoff 结尾是否回应开头，各项 0 缺失、1 间接、2 直接。risk 用中文25字内写出此案最需改善的一处具体问题。',
      prompt: JSON.stringify({events,brief:creativeBrief(product)}), maxTokens: 1250,
      schema: {type:'object', properties:{reviews,conflicts:{type:'array',items:{type:'string',enum:events.map(e=>e.id)}},recommendation:{type:'string',enum:events.map(e=>e.id)},why:{type:'string'},duplicates:{type:'array',items:{type:'string',enum:events.slice(1).map(e=>e.id)}}},
        required:['duplicates','recommendation','why','conflicts','reviews'],additionalProperties:false},
    })).catch(error=>{
      if(!['TimeoutError','AbortError'].includes(error.name) && !/HTTP 50[234]/.test(error.message))throw error;
      return {};
    });
    const excluded=new Set([...(audit.duplicates||[]),...(audit.conflicts||[])]);
    for(const proposal of proposals){
      delete proposal.recommendation;
      delete proposal.review;
      const r=audit.reviews?.[proposal.id];
      if(r && [r.hook,r.proof,r.payoff].every(n=>[0,1,2].includes(n)))proposal.review={hook:r.hook,proof:r.proof,payoff:r.payoff,risk:safeText(r.risk,70)};
    }
    const best = proposals.find(p=>p.id===audit.recommendation && !excluded.has(p.id));
    if (best && audit.why?.trim()) best.recommendation=safeText(audit.why,100);
    for (let i = proposals.length - 1; i >= 0; i--) {
      if (excluded.has(proposals[i].id)) repeated.push(proposals.splice(i, 1)[0].id);
    }
  }
  if(proposals.length>1)await compete();
  if (repeated.length) {
    const kept=proposals.length;
    try {
      const repaired = await askPlanner({
        ...input,
        prompt: `${input.prompt}\n逐项遵守用户指定的运镜起点、终点、动作顺序和人物限制。修正重复路线、遗漏字段或卖点未逐字摘录的问题。只重写这些提案：${repeated.join('、')}。与保留方案至少有两项实质差异（开场事件、商品作用、结束状态）。既有方案：${JSON.stringify(proposals)}`,
        schema: { ...schema, properties: Object.fromEntries(repeated.map((id) => [id, schema.properties[id]])), required: repeated },
      });
      for (const id of repeated) {
        const candidate = parse(id, repaired);
        if (usable(candidate) && !proposals.some((prior) => duplicates(prior, candidate))) proposals.push(candidate);
      }
    } catch { /* Keep already validated proposals. */ }
    if(proposals.length>kept && proposals.length>1)await compete();
  }
  if (proposals.length < 2) throw new Error('不同的创意不足两条，请补充广告目标后重试。');
  return { proposals, elapsedMs: Date.now() - started };
}
