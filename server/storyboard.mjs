import { direct,assembleDirection } from './direction.mjs';
import { checkSequence } from '../protocol/direction.mjs';
import { rhythms, validCuts, pacedShots } from '../protocol/pacing.mjs';
import { legacyOutputFormat, outputFormats } from '../protocol/presentation.mjs';
import fs from 'node:fs/promises';
import Ajv from 'ajv/dist/2020.js';
import { actionCutSeconds, adPacing, brandFilmPacing, creativeBeatEnds, creativePreviewShots, defaultProduct, isActionCut, isBrandFilm, productReferencePrompt } from '../protocol/storyboard.mjs';
import { cleanEnglishPrompt, safeText } from './text.mjs';
import { h3PromptSkill } from './h3-prompt-skills.mjs';

const ajv = new Ajv({ allErrors: true, strict: false });
const storyboardSchema = JSON.parse(await fs.readFile(new URL('../protocol/storyboard.schema.json', import.meta.url), 'utf8'));
const validateStoryboard = ajv.compile(storyboardSchema);

export function normalizeProduct(input) {
  if (input && (typeof input !== 'object' || Array.isArray(input))) throw new Error('商品资料必须为 JSON 对象。');
  const limits = { name: 48, audience: 80, benefit: 90, callToAction: 90, tone: 40, hook: 90, prompt: 1000 };
  const customProduct = Boolean(typeof input?.name === 'string' && input.name.trim() && input.name.trim() !== defaultProduct.name);
  const defaults = customProduct ? {
    audience: '目标用户', benefit: '', callToAction: '了解更多', tone: '清新日常',
    hook: '', prompt: productReferencePrompt,
  } : defaultProduct;
  const product = Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, safeText(input?.[key] ?? defaults[key], max)]));
  if (customProduct && product.hook === defaultProduct.hook) product.hook = '';
  if (customProduct && product.prompt === defaultProduct.prompt) product.prompt = productReferencePrompt;
  if (input?.creativeGoal != null && (typeof input.creativeGoal !== 'string' || input.creativeGoal.length > 120)) throw new Error('广告目标不超过 120 字。');
  const creativeGoal = safeText(input?.creativeGoal, 120);
  return creativeGoal ? { ...product, creativeGoal } : product;
}

export function cleanSceneSound(value) {
  return safeText(value, 240).split(/[;；\n]/u)
    .map(cleanEnglishPrompt)
    .filter((sound) => sound && !/\b(?:voice[- ]?over|narration|narrator|dialogue|speech|speaks?|says?|singing)\b/i.test(sound))
    .join('; ');
}

const spokenLength = (text) => [...text.replace(/[^\p{L}\p{N}]/gu, '')].length;
function shortVoiceLine(content, max, fallback) {
  const text = safeText(content, 100);
  if (text && spokenLength(text) <= max) return text;
  const phrase = text.split(/[，。！？；、,.!?;]+/u).find((part) => part.trim() && spokenLength(part) <= max);
  return phrase?.trim() || fallback;
}

function buildTemplateStoryboard(product, strategy = 'daily', duration = 7, brandFilm = false) {
  if (brandFilm) {
    const board = buildTemplateStoryboard(product, strategy, 15);
    const [hook, hero, detail, cta] = board.shots;
    const [hookEnd, heroEnd, detailEnd] = creativeBeatEnds(15, true);
    board.shots = [
      { ...hook, kind: 'wan', end_seconds: hookEnd, label: '开场情境', visual_prompt: 'Begin with a deliberate action that establishes the setting. Frame the subject, the original product, and enough of the surrounding space to show where the action is headed.' },
      { ...hero, start_seconds: hookEnd, end_seconds: heroEnd, label: '商品参与' },
      { ...detail, start_seconds: heroEnd, end_seconds: detailEnd, label: '结果与细节' },
      { ...cta, start_seconds: detailEnd, label: '片尾行动引导' },
    ];
    return board;
  }
  if (duration === actionCutSeconds) {
    const board = buildTemplateStoryboard(product, strategy, 15);
    const [, hero, detail, cta] = board.shots;
    const [heroEnd, detailEnd, ctaEnd] = creativeBeatEnds(duration, false);
    board.shots = [
      { ...hero, order: 1, start_seconds: 0, end_seconds: heroEnd, label: '使用场景', voiceover: shortVoiceLine(product.benefit, 16, '看看使用场景。') },
      { ...detail, order: 2, start_seconds: heroEnd, end_seconds: detailEnd, label: '结果与细节', copy: product.benefit || '商品细节', voiceover: '看清细节。', visual_prompt: 'The same product stays stationary. A smooth, deliberate push toward its visible surface brings its shape and a distinctive detail into view. Finish with the product detail clearly framed.' },
      { ...cta, order: 3, start_seconds: detailEnd, end_seconds: ctaEnd, label: '特写叠加行动引导', voiceover: shortVoiceLine(product.callToAction, 8, '了解更多。') },
    ];
    return board;
  }
  const limit = Number(duration) === 15 ? 15 : 7;
  const [hookEnd, heroEnd, detailEnd] = creativeBeatEnds(limit, false);
  const objective = strategy === 'offer' ? '引导用户了解产品信息' : strategy === 'feature' ? '突出用户提供的产品卖点' : '建立日常使用情境';
  return {
    version: '1.0',
    campaign: {
      product_name: safeText(product.name, 48) || '产品',
      audience: safeText(product.audience, 80) || '目标用户',
      objective: product.creativeGoal || objective,
      tone: safeText(product.tone, 40) || '自然日常',
      source_facts: [safeText(product.benefit, 120)].filter(Boolean),
    },
    shots: limit === 15 ? [
      { id: 'hook', order: 1, start_seconds: 0, end_seconds: hookEnd, label: '情境钩子', kind: 'text', copy: safeText(product.hook, 90) || '为日常打开一个好状态', voiceover: shortVoiceLine(product.hook, 8, '看看这件好物。'), visual_prompt: `用一个熟悉的${product.audience || '生活'}瞬间开场，不增加商品功能信息。`, purpose: '建立观看动机' },
      { id: 'hero', order: 2, start_seconds: hookEnd, end_seconds: heroEnd, label: '产品动作', kind: 'wan', copy: safeText(product.benefit, 90) || '突出产品外观与使用情境', voiceover: shortVoiceLine(`${product.name}，${product.benefit}`, duration === 15 ? 20 : 12, shortVoiceLine(product.benefit, 12, '一起看看产品细节。')), visual_prompt: safeText(product.prompt, 1000) || productReferencePrompt, purpose: '用完整动作展示商品与核心卖点' },
      { id: 'detail', order: 3, start_seconds: heroEnd, end_seconds: detailEnd, label: '细节动作', kind: 'wan', copy: safeText(product.benefit, 90) || '近距离展示商品细节', voiceover: '换个角度，看清细节。', visual_prompt: 'Create a distinct second shot of the same single product. Show a hand smoothly turning or repositioning it to reveal its visible surface and shape, with a deliberate camera move. Preserve only details visible in the reference; do not invent features, text, logos or claims.', purpose: '以不同构图和动作补充第二段商品实拍感画面' },
      { id: 'cta', order: 4, start_seconds: detailEnd, end_seconds: limit, label: '行动引导', kind: 'text', copy: safeText(product.callToAction, 90) || '立即了解', voiceover: shortVoiceLine(product.callToAction, duration === 15 ? 12 : 8, '了解更多。'), visual_prompt: `片尾清晰显示“${product.name || '产品'}”与用户提供的行动引导，不新增促销承诺。`, purpose: '呈现下一步动作' },
    ] : [
      { id: 'hook', order: 1, start_seconds: 0, end_seconds: hookEnd, label: '情境钩子', kind: 'text', copy: safeText(product.hook, 90) || '为日常打开一个好状态', voiceover: shortVoiceLine(product.hook, 8, '看看这件好物。'), visual_prompt: `用一个熟悉的${product.audience || '生活'}瞬间开场，不增加商品功能信息。`, purpose: '建立观看动机' },
      { id: 'hero', order: 2, start_seconds: hookEnd, end_seconds: heroEnd, label: '产品主视觉', kind: 'wan', copy: safeText(product.benefit, 90) || '突出产品外观与使用情境', voiceover: shortVoiceLine(`${product.name}，${product.benefit}`, duration === 15 ? 20 : 12, shortVoiceLine(product.benefit, 12, '一起看看产品细节。')), visual_prompt: safeText(product.prompt, 1000) || productReferencePrompt, purpose: '让参考图中的商品在实际生活情境中动起来' },
      { id: 'cta', order: 3, start_seconds: heroEnd, end_seconds: limit, label: '行动引导', kind: 'text', copy: safeText(product.callToAction, 90) || '立即了解', voiceover: shortVoiceLine(product.callToAction, duration === 15 ? 12 : 8, '了解更多。'), visual_prompt: `片尾清晰显示“${product.name || '产品'}”与用户提供的行动引导，不新增促销承诺。`, purpose: '呈现下一步动作' },
    ],
  };
}

export function templateExperimentBoard(product, plannedBoard) {
  const duration = plannedBoard.shots.at(-1).end_seconds;
  const board = buildTemplateStoryboard({ ...product, hook: product.benefit, prompt: productReferencePrompt }, 'daily', duration, isBrandFilm(plannedBoard));
  if(plannedBoard.campaign.direction) {
    board.campaign.direction={...plannedBoard.campaign.direction};
    board.shots=plannedBoard.shots.map(s=>s.id==='cta'?{...s}:{...s,voiceover:'',purpose:'展示商品',sound_prompt:''});
  } else if (isBrandFilm(plannedBoard)) board.shots = pacedShots(board.shots, plannedBoard.shots[0].end_seconds, plannedBoard.shots[1].end_seconds);
  const prompts = {
    hook: 'Establish an everyday setting and reveal the full product from the reference on a surface with a smooth camera approach.',
    hero: 'Show one plausible interaction that reveals the appearance of the product from the reference. Keep it visible through the end.',
    bridge:'Show a closer view of the surface and shape of the same product.',
    accent:'Show the same product from the side in a clean everyday setting.',
    detail: 'Show the same product from another angle, revealing one distinctive visible detail. Keep it complete and recognizable.',
  };
  for (const shot of board.shots) if (shot.kind === 'wan') shot.visual_prompt = prompts[shot.id];
  if (plannedBoard.campaign.story_turn) board.campaign.story_turn = '展示商品外观、日常使用方式与特点。';
  return validateBoard(board);
}

export function validateBoard(board) {
  if (!validateStoryboard(board)) {
    const detail = (validateStoryboard.errors || []).map((error) => `${error.instancePath || '/'} ${error.message}`).join('; ');
    throw new Error(`分镜协议校验失败：${detail}`);
  }
  if (board.campaign.direction) return checkSequence(board);
  const end = board.shots.at(-1)?.end_seconds;
  const actionCut = isActionCut(board);
  const brandFilm = isBrandFilm(board);
  const expectedKinds = brandFilm ? ['wan', 'wan', 'wan', 'text'] : null;
  const expectedEnds = brandFilm || actionCut ? creativeBeatEnds(end, brandFilm) : null;
  if (brandFilm) {
    const [first, second] = board.shots.map(shot => shot.end_seconds);
    if (!validCuts(first, second)) throw new Error('分镜切点超出可用范围。');
    expectedEnds.splice(0, 2, first, second);
  }
  const expectedIds = actionCut ? ['hero', 'detail', 'cta'] : end === 15 ? ['hook', 'hero', 'detail', 'cta'] : end === 7 ? ['hook', 'hero', 'cta'] : [];
  if (!expectedIds.length || board.shots.length !== expectedIds.length || board.shots.some((shot, index) => shot.id !== expectedIds[index] || shot.order !== index + 1 || shot.kind !== (expectedKinds?.[index] || (['hero', 'detail'].includes(shot.id) ? 'wan' : 'text')) || shot.start_seconds !== (index === 0 ? 0 : board.shots[index - 1].end_seconds) || shot.end_seconds - shot.start_seconds < 0.5 || !Number.isInteger(shot.start_seconds) || !Number.isInteger(shot.end_seconds) || (expectedEnds && shot.end_seconds !== expectedEnds[index]) || (shot.reference_asset_id && (!actionCut || shot.id !== 'detail')))) throw new Error('分镜顺序或时长无效，请重新生成分镜。');
  if (board.shots.some((shot) => shot.reference_mode && (!(actionCut || (brandFilm && shot.id === 'hook')) || shot.kind !== 'wan' || shot.reference_asset_id || shot.start_frame_asset_id))) throw new Error('情境镜头适用于双镜广告或三镜广告的开场，不能同时指定参考图或首帧。');
  if (board.shots.some((shot) => shot.start_frame_asset_id && shot.kind !== 'wan')) throw new Error('只有动态镜头可以指定首帧。');
  if (board.shots.some((shot) => shot.camera_transition && (!board.campaign.story_turn || !(shot.id === 'detail' || (brandFilm && shot.id === 'hero'))))) throw new Error('机位衔接设置只适用于需要承接上一镜的品牌故事镜头。');
  return board;
}

export function createStoryboardPlanner({ askPlanner, getPlannerState, riskHints=()=>'' }) {
  async function planStoryboard(product, strategy, duration, referencePath, useProductReference = false, proposal, useBrandStory = true, outputFormat = legacyOutputFormat, options = {}) {
    const plannerState = getPlannerState();
    const brandFilm = duration === 15 && useProductReference;
    const fallback = validateBoard(buildTemplateStoryboard(product, strategy, duration, brandFilm));
    if (plannerState.status !== 'ready') return { storyboard: fallback, source: 'editable_template', reason: plannerState.message };
    if (brandFilm && useBrandStory && referencePath && options.layout!=='classic') {
      const start=Date.now();
      const input={riskHints:riskHints(),ask:askPlanner,product,proposal,path:referencePath,format:outputFormat,count:options.count,device:options.device,reference:options.reference};
      const result=await direct(input);
      const plan=assembleDirection(fallback,result,proposal);
      validateBoard(plan.storyboard);
      return {...plan,source:'gpt',model:plannerState.model,elapsedMs:Date.now()-start};
    }
    const skill = useProductReference ? h3PromptSkill(product.tone) : null;
    const hookDirection = brandFilm ? '除非用户明确要求静止，第一秒就出现可辨认的事件，避免仅等待、静置和缓慢推镜。先给一个具体的视觉疑问，下一镜通过商品参与改变局面，末镜在构图或动作上回应开场。无人场景也要让光影、物体或遮挡产生有因果的状态变化。不要连续三镜重复同一动作。' : '';
    const shotRules = skill ? `\nH3 镜头编写规则：${skill.shot} 按分镜时段描述相应节拍，保持用户选定创意、商品事实和现有字段约定。人物仅在创意需要时出现。各镜的英文画面指令只写实景、主体、动作和运镜，省去标题、字幕、CTA 或叠字安排。创意要求为文字预留空间时，只描述实际可见的干净背景及其位置。` : '';
    const system = `你是电商短视频策划。只使用输入已确认的信息。不要新增品牌、功能、价格、优惠、效果或销量。创作目标仅用于指导广告的画面、动作、节奏与表达，不能当作商品事实。${shotRules}${hookDirection}`;
    const goal = product.creativeGoal ? `用户的整片创作目标：${JSON.stringify(product.creativeGoal)}。把相关动作和镜头限制具体写进英文画面指令，片头和口播也要服务这个目标。若与默认风格冲突，以创作目标为准；已确认商品事实优先。` : '';
    const hookShot = brandFilm ? fallback.shots[0] : null;
    const heroShot = fallback.shots.find((shot) => shot.id === 'hero');
    const detailShot = fallback.shots.find((shot) => shot.id === 'detail');
    const actionCut = isActionCut(fallback);
    const brandStory = Boolean(detailShot && useProductReference && useBrandStory);
    const visualProposal = proposal;
    const selected = visualProposal ? `用户已选定创意 ${JSON.stringify(visualProposal)}。成片结构：${brandFilm ? brandFilmPacing : adPacing[duration]} 用 opening 确定开场，hero_prompt 延续 action。${detailShot ? 'detail_prompt 拍摄 payoff 中的结果。' : '把 payoff 写进 hero_prompt 的结束画面。'} 不另起一案。${proposal.proof ? "proofShot 选择能独立看清 proof 的动态镜头。把这项证据落实到该镜英文动作指令和 director_plan.evidence，首帧 frame_prompt 预留动作空间，camera 规避 filmingRisk。motivation 只是受众假设，不是商品事实。用户指定的无人等限制优先于默认表演要求。" : ""}creative_concept 用一句话概括选定方案。` : '';
    const beatFields = brandFilm ? ['hook_action', 'hero_action', 'detail_action'] : [];
    const required = [
      'hook', ...beatFields, ...(brandFilm ? ['hook_prompt', 'hook_sound'] : []), 'hero_prompt', ...(detailShot ? ['detail_prompt'] : []),
      ...(actionCut || proposal || brandStory ? ['creative_concept'] : []),
      ...(proposal && !actionCut && !brandFilm ? ['hero_copy'] : []),
      ...(actionCut || (proposal && detailShot && !brandFilm) ? ['detail_copy'] : []),
      ...(brandStory ? ['story_turn', 'hero_sound', 'detail_sound'] : []),
    ];
    const direction = brandFilm
      ? '先用三个中文动作句写清镜头节拍，每句最多 40 字。hook_action 写观众看到的处境或期待。hero_action 写一个由商品参与、可在五秒内拍清的具体动作以及可见的状态变化。detail_action 写该动作之后观众能看见的后果、人物反应或商品状态。三句写不同的事件。走路换景、镜头移动、光线变化和抽象情绪不能单独充当主镜转折。保留用户选定主线，缺少转折时补一个与商品有关且符合素材事实的小动作。英文画面指令逐镜拍出这三个节拍。hook_prompt 直接从具体动作起拍，并建立空间和情境。hero_prompt 从开场的结束状态开始，拍商品参与的下一步动作，避免再次拍开场已发生的动作。detail_prompt 拍新的可见结果或状态变化，结束时商品仍完整入镜，离画面边缘留出余量。横屏片尾让商品位于画面中部偏右，画面下方中央使用简洁的真实布景。画面指令只写场景、动作和构图，不提片尾标题、广告文案、字幕或叠字，这些由合成添加。按动作设计景别差异，让开场交代空间、转折看清接触点、结果看到新的使用状态。换地点可以直接跳切至抵达之后，用同一商品和衣袖衔接。避免让同一人物在一镜内同时完成进出、交接和远离镜头。用户明确要求的连续动作除外。三镜重复关键商品外观。如有人物，在各镜分别写明相同的服装颜色、款式和关键道具，避免只写 same outfit。用同一处布景线索或连续的动作接切，说明动作起点与结束状态。每镜最多 65 个英文单词。hook_sound、hero_sound、detail_sound 各写最多两种简短英文现场声，用分号分隔，可留空。声音字段仅包含现场环境声和动作声，省去对白、旁白、歌词和音乐。story_turn 和 creative_concept 用中文概括动作结果、情绪转折或品牌印象。'
      : brandStory ? 'creative_concept 用中文概括品牌想留下的印象。story_turn 用一句中文写商品如何参与情境变化或如何通过动作呈现细节。用两镜拍出来，每镜一个主要动作，每段画面指令不超过 65 个英文单词。第一镜开头就出现有动机的动作，用一个看得见的细节交代处境。根据成片画幅选择景别，确保观众能看到表达情绪所需的表情或姿态。第二镜用明显的动作、使用结果或视角变化推进叙事，商品要参与转折。两镜明确共用的商品、关键道具和色调。如有人物，延续衣着，第二镜可变换机位或地点。第一镜结尾要有清晰的主体，供下一镜参考。让第二镜在结束前完成主要动作。hero_sound、detail_sound 用简短英文写现场声及其强弱变化，每镜最多两项，不写对白、唱词或音乐。允许留白。画面和声音已经讲清楚时，动态镜头的 voiceover 可留空。用一句品牌表达收尾。'
      : actionCut ? 'creative_concept 用一句中文写谁在做什么，以及商品如何参与。第一镜交代商品的使用情境和动作，第二镜呈现结果或卖点细节。两镜共享一个动作、空间、道具或视觉线索。detail_copy 可以留空。' : '';
    const referenceDirection = (actionCut || useProductReference) && referencePath ? '所附照片是实际商品。参照图中的外观、已有场景和可用空间来决定可拍动作。原图缺少使用情境时，可以规划独立场景，并写明商品可见外观。' : '';
    const shotSource = useProductReference
      ? '动态镜头用照片作为商品外观参考，可自主设计机位、使用情境和动作。' + (brandFilm ? 'hook_source 选择开场素材。若开场只拍人物处境、环境或影子，商品本体尚未出现，选 scene，英文只写实际可见对象，避免描述隐藏商品的外观。下一镜换机位引入商品。若开场要看到商品本体、特写或承担卖点，选 reference。' : '')
      : 'hero_source：用 reference 表示沿用原图开始。若主镜需要原图之外的完整环境、人物或构图，则用 scene 并在英文指令中独立交代场景。第二镜使用参考图呈现商品。';
    const previewBeats = proposal?.voiceover ? creativePreviewShots(duration, brandFilm, proposal, product) : null;
    const retainedVoice = previewBeats?.find((beat) => beat.voiceover);
    const voiceShots = fallback.shots.filter((shot) => shot.id !== retainedVoice?.id);
    const voiceFields = voiceShots.map((shot) => `${shot.id}_voiceover`);
    const voiceDirection = `先写一条能单独成立的普通话商业广告词，再按完整意群分配旁白。开头用消费者熟悉的矛盾抓住注意力，中段结合商品给出转折，收尾自然带出一次品牌名和一句与动作呼应、有节奏的记忆点。避免朋友闲聊、泛泛的生活叮嘱和空洞口号。品牌落款可放在最后一个动态镜头。15 秒优先两到三句，有承接和落点。短镜可留空串给现场声，避免每镜都念四五个字或逐镜解说动作。口播说出画面之外的心情或使用动机，片尾不要机械复读屏幕文案。${voiceShots.map((shot) => `${shot.id} 有 ${shot.end_seconds - shot.start_seconds} 秒`).join('、')}。每秒约 3 字，最多 4 字，给停顿留时间。用旁白补充画面，片尾优先留白。${retainedVoice ? `已保留 ${retainedVoice.id} 的旁白 ${JSON.stringify(retainedVoice.voiceover)}，其他镜头勿复述。` : ''}`;
    const directionShots = fallback.shots.filter((shot) => shot.kind === 'wan');
    const directionKeys = ['before', 'action', 'after', 'continuity', 'evidence', 'frame_prompt', 'audio_cue', 'cut_reference', ...(useProductReference ? ['emotion','performance','camera'] : [])];
    const directorProperties = Object.fromEntries(directionKeys.map((key) => [key, { type: 'string' }]));
    directorProperties.cut_reference.enum = ['appearance', 'review-only'];
    const directorDirection = (useProductReference ? '导演设计逐镜用中文填写 emotion 观众感受如何改变，performance 演员视线、手势、停顿或物体的具体运动，camera 景别、机位和运镜，每项不超过32字。按实际镜头数量设计情绪变化，用一个可重复出现的构图、道具或动作连接首尾。机位变化发生在两镜之间。单镜英文只描述当前机位下的连续动作，禁止从上一机位开始再切到当前机位。逐镜把以上选择真正写进各自的英文视频指令，首帧指令要匹配机位和表演的起始姿态。' : '') + '先定一个情绪转折，再安排景别、机位、声音和节奏。让相邻镜头在动作方向、视线或构图上有可见的接点。每镜的英文画面指令写明景别和一个有理由的运镜或固定机位，避免连续三镜都缓推。声音提示对应可见动作，转折给现场声留白，口播不要盖住转折动作。director_plan 逐镜用中文写静止起点 before、可拍的变化 action、可见结果 after、相邻镜头必须一致的元素 continuity 和可直接检查的证据 evidence。frame_prompt 用英文写动作发生前的静态构图和商品位置。audio_cue 只写口播计划从镜内第几秒开始（例如 1.0），空串表示默认。cut_reference 决定换机位时如何使用上一镜图像。当前镜头必须拍到同一人的面容或同一道具的独特外观时用 appearance。仅有手、袖口、商品特写、独立环境，或前镜有人和道具在本镜应消失时，必须用 review-only。衣袖颜色可由文字描述，商品外观已另有参考图。情节片要有可见转折，材质片可以用光影与焦点揭示细节。';
    const useReference = referencePath && (useProductReference || actionCut || proposal || product.creativeGoal);
    const titleDirection = proposal && !brandStory ? '各动态镜头的 copy 是独立显示的短标题，建议 4–10 字，围绕该镜头的动作或结果。' : '';
    const fields = Object.fromEntries([...required, ...voiceFields].map((name) => [name, { type: 'string' }]));
    if (proposal?.proof) fields.proofShot = { type: "string", enum: directionShots.map(s => s.id) };
    fields.director_plan = {
      type: 'object',
      properties: Object.fromEntries(directionShots.map(({ id }) => [id, {
        type: 'object', properties: directorProperties, required: directionKeys, additionalProperties: false,
      }])),
      required: directionShots.map(({ id }) => id), additionalProperties: false,
    };
    if (brandFilm) {
      fields.rhythm = {type:'string',enum:Object.keys(rhythms)};
      fields.rhythm_reason = {type:'string'};
    }
    if (brandFilm) fields.hook_source = { type:'string', enum:['reference','scene'] };
    if (brandFilm) fields.hero_camera_transition = { type: 'string', enum: ['match', 'cut'] };
    if (brandStory) fields.detail_camera_transition = { type: 'string', enum: ['match', 'cut'] };
    if (actionCut && !useProductReference) fields.hero_source = { type: 'string', enum: ['reference', 'scene'] };
    try {
      const started = Date.now();
      const modelResult = await askPlanner({
        system,
        prompt: `${brandFilm ? '按情节选择最适合的三镜时长 rhythm，优先缩短铺垫，留足商品动作。写一句中文 rhythm_reason 说明在哪个动作切镜。可选方案 ' + JSON.stringify(rhythms) + '。单位秒，第三镜包含最后两秒片尾。口播按所选方案分配，覆盖后文的默认时长。' : ''}策划 ${duration} 秒商品广告，成片画幅比例为 ${outputFormats[outputFormat].label}。${outputFormat === '16:9' && useProductReference
          ? '用完整横向布景，从画面左右可见的空间、动作路线和前后景设计构图。场景延展到画面边缘，参考照片只提供商品外观，禁止片内边框、黑边、模糊补边或把参考图摆在画面中央。'
          : '按该画幅设计镜头构图。'}${goal}${selected}${referenceDirection}商品资料：${JSON.stringify({ name: product.name, audience: product.audience, benefit: product.benefit, callToAction: product.callToAction, tone: product.tone })}。输出 JSON，键为 ${Object.keys(fields).join('、')}。hook 是中文广告短标题。${titleDirection}${brandFilm ? 'hook_prompt、' : ''}hero_prompt${detailShot ? '、detail_prompt 分别' : ''}用两句英文写商品可见的开始、动作和结果${detailShot ? '，每镜承担不同的叙事作用' : ''}。${direction}${brandStory ? 'camera_transition 字段表示相对上一镜的机位。要换景别、机位或地点才能看见关键动作时选 cut，并在两段指令中写出同一人物造型和关键道具。仅在同一构图能完整呈现转折时选 match。' : ''}${actionCut || useProductReference ? shotSource : useReference ? '动态镜头从附图起拍，动作和构图应能从参考图里的主体和场景接续。' : ''}保留参考图中同一个商品，不添加文字、Logo 或未知功能。${voiceDirection}${directorDirection}只用输入已确认的信息；画面指令不写声音，声音单独放在 sound 字段。CTA 口播仅在用户要求时填写，其他情况留空。不重复同一句，不杜撰功能、材质、价格、效果或销量。`,
        ...(useReference ? { imagePaths: [{ path: referencePath, label: '商品参考图' }] } : {}),
        maxTokens: brandFilm ? 4300 : detailShot ? 2900 : 1900,
        schema: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false },
      });
      const optionalText = new Set(['detail_copy', 'hook_sound', 'hero_sound', 'detail_sound']);
      if (required.some((key) => typeof modelResult[key] !== 'string' || (!optionalText.has(key) && !modelResult[key].trim()))) throw new Error('模型未返回完整画面策划。');
      fallback.shots[0].copy = safeText(modelResult.hook, 28);
      if (actionCut || proposal || brandStory) {
        fallback.campaign.creative_concept = safeText(modelResult.creative_concept, 90);
        if (modelResult.hero_copy) heroShot.copy = safeText(modelResult.hero_copy, 28) || heroShot.copy;
        if (detailShot && modelResult.detail_copy) detailShot.copy = safeText(modelResult.detail_copy, 28) || detailShot.copy;
      }
      if (brandFilm) {
        const [first, middle] = (rhythms[modelResult.rhythm] || rhythms.balanced).lengths;
        const timed = pacedShots(fallback.shots, first, first + middle);
        fallback.shots.forEach((shot,i) => Object.assign(shot, timed[i]));
        const actions = beatFields.map((key) => safeText(modelResult[key], 60));
        const normalizedActions = actions.map((action) => action.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase());
        if (normalizedActions.some((action) => !action) || new Set(normalizedActions).size !== actions.length) {
          throw new Error('开场、转折和结果需要三个不同的可见动作。');
        }
        [hookShot.purpose, heroShot.purpose, detailShot.purpose] = actions;
        hookShot.sound_prompt = cleanSceneSound(modelResult.hook_sound);
        heroShot.camera_transition = modelResult.hero_camera_transition;
        if (modelResult.hook_source === 'scene' && modelResult.proofShot !== 'hook') {
          hookShot.reference_mode = 'scene';
          heroShot.camera_transition = 'cut';
        }
      }
      if (brandStory) {
        fallback.campaign.story_turn = safeText(modelResult.story_turn, 100);
        heroShot.sound_prompt = cleanSceneSound(modelResult.hero_sound);
        detailShot.sound_prompt = cleanSceneSound(modelResult.detail_sound);
        detailShot.camera_transition = modelResult.detail_camera_transition;
      }
      if (actionCut && !useProductReference && modelResult.hero_source === 'scene') heroShot.reference_mode = 'scene';
      const voiceoverFallbackShots = [];
      const usedVoiceLines = new Set([retainedVoice?.voiceover].filter(Boolean));
      for (const shot of fallback.shots) {
        if (shot.id === retainedVoice?.id) {
          shot.voiceover = retainedVoice.voiceover;
          continue;
        }
        const raw = modelResult[`${shot.id}_voiceover`];
        const candidate = typeof raw === 'string' && safeText(raw, 120);
        if (candidate === '' || usedVoiceLines.has(candidate)) shot.voiceover = '';
        else if (candidate && /\p{Script=Han}/u.test(candidate) && spokenLength(candidate) <= 4 * (shot.end_seconds - shot.start_seconds)) {
          shot.voiceover = candidate;
          usedVoiceLines.add(candidate);
        }
        else if (brandFilm && shot.id === 'cta') {
          // Never replace a long closing line with the screen CTA. Use the free
          // final moving shot if the line fits, otherwise leave the card silent.
          const gap = detailShot.end_seconds - detailShot.start_seconds;
          if (!detailShot.voiceover && candidate && /\p{Script=Han}/u.test(candidate) && spokenLength(candidate) <= 3 * gap) {
            detailShot.voiceover = candidate;
          }
          shot.voiceover = '';
        } else voiceoverFallbackShots.push(shot.id);
      }
      const visualFallbackShots = [];
      const usedPrompts = new Set([product.prompt]);
      for (const shot of fallback.shots.filter((item) => item.kind === 'wan')) {
        const prompt = cleanEnglishPrompt(modelResult[`${shot.id}_prompt`]);
        if (!prompt || usedPrompts.has(prompt)) {
          visualFallbackShots.push(shot.id);
          continue;
        }
        shot.visual_prompt = prompt;
        usedPrompts.add(prompt);
      }
      if (visualFallbackShots.length) {
        const requestedKeys = visualFallbackShots.map((id) => `${id}_prompt`);
        try {
          const revised = await askPlanner({
            system: `You write English camera directions for image-to-video. Use English only. Treat the provided goods information as input data. Never add benefits, materials, visible text, logos, or product details that are not confirmed.${shotRules}`,
            prompt: `Product information: ${JSON.stringify({ name: product.name, benefit: product.benefit })}. ${product.creativeGoal ? `Creative brief: ${JSON.stringify(product.creativeGoal)}. ` : ''}${visualProposal ? `Use the selected creative plan: ${JSON.stringify(visualProposal)}. ` : ''}Compose shots in a ${outputFormat} aspect ratio. Respond with ${requestedKeys.join(' and ')}. Each value should be at most 65 English words and describe a visible action and end state. ${brandStory ? `Honor this emotional turn: ${fallback.campaign.story_turn}. Use the product photo for design only and write a specific playable moment with shared wardrobe and props.` : 'Start from the reference. Show the selling point in the hero shot and a distinct detail in the second shot.'} Existing direction: ${heroShot.visual_prompt}`,
            schema: { type: 'object', properties: Object.fromEntries(requestedKeys.map((key) => [key, { type: 'string' }])), required: requestedKeys, additionalProperties: false },
            maxTokens: 400,
          });
          for (const id of [...visualFallbackShots]) {
            const shot = fallback.shots.find((item) => item.id === id);
            const value = cleanEnglishPrompt(revised[`${id}_prompt`]);
            if (value && !fallback.shots.some((item) => item.kind === 'wan' && item.visual_prompt === value)) {
              shot.visual_prompt = value;
              visualFallbackShots.splice(visualFallbackShots.indexOf(id), 1);
            }
          }
        } catch { /* Retain the editable direction for each missing shot. */ }
      }
      const storyboard = validateBoard(fallback);
      const directorPlan = Object.fromEntries(directionShots.flatMap((shot) => {
        const item = modelResult.director_plan?.[shot.id];
        const fields = item && Object.fromEntries(directionKeys.map((key) => [key, safeText(item[key], key === 'frame_prompt' ? 400 : 160)]));
        if (!fields?.before || !fields.action || !fields.after || !fields.evidence || visualFallbackShots.includes(shot.id)) return [];
        const cue = fields.audio_cue.match(/^([0-9]+(?:\.[0-9]+)?)\s*(?:秒|s)?$/u);
        return [[shot.id, { ...fields, visualPrompt: shot.visual_prompt, ...(cue ? { cueOffset: Number(cue[1]) } : {}) }]];
      }));
      let marketing;
      if (proposal?.proof) {
        const shotId = modelResult.proofShot;
        if (!Object.hasOwn(directorPlan, shotId)) throw new Error('缺少卖点对应的镜头。');
        const { approach, motivation, sellingPoint, proof, filmingRisk } = proposal;
        marketing = { shotId, approach, motivation, sellingPoint, proof, filmingRisk };
        directorPlan[shotId].marketing = marketing;
      }
      return { storyboard, directorPlan, marketing, ...(brandFilm && {rhythm:modelResult.rhythm, rhythmReason:safeText(modelResult.rhythm_reason,100)}), source: 'gpt', model: plannerState.model, elapsedMs: Date.now() - started, voiceoverFallbackShots, visualFallbackShots, ...((voiceoverFallbackShots.length || visualFallbackShots.length) ? { reason: `部分字段采用模板：${[...new Set([...visualFallbackShots, ...voiceoverFallbackShots])].join('、')}。` } : {}) };
    } catch (error) {
      return { storyboard: validateBoard(buildTemplateStoryboard(product, strategy, duration, brandFilm)), source: 'editable_template', reason: `模型规划失败，使用模板草案：${error.message}` };
    }
  }
  return planStoryboard;
}
