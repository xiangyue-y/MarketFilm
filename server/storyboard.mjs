import { legacyOutputFormat, outputFormats } from '../protocol/presentation.mjs';
import fs from 'node:fs/promises';
import Ajv from 'ajv/dist/2020.js';
import { actionCutSeconds, adPacing, brandFilmPacing, creativeBeatEnds, creativePreviewShots, defaultProduct, isActionCut, isBrandFilm } from '../protocol/storyboard.mjs';
import { cleanEnglishPrompt, safeText } from './text.mjs';
import { h3PromptSkill } from './h3-prompt-skills.mjs';

const ajv = new Ajv({ allErrors: true, strict: false });
const storyboardSchema = JSON.parse(await fs.readFile(new URL('../protocol/storyboard.schema.json', import.meta.url), 'utf8'));
const validateStoryboard = ajv.compile(storyboardSchema);

export function normalizeProduct(input) {
  if (input && (typeof input !== 'object' || Array.isArray(input))) throw new Error('商品资料必须为 JSON 对象。');
  const limits = { name: 48, audience: 80, benefit: 90, callToAction: 90, tone: 40, hook: 90, prompt: 1000 };
  const product = Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, safeText(input?.[key] ?? defaultProduct[key], max)]));
  if (input?.creativeGoal != null && (typeof input.creativeGoal !== 'string' || input.creativeGoal.length > 120)) throw new Error('广告目标不超过 120 字。');
  const creativeGoal = safeText(input?.creativeGoal, 120);
  return creativeGoal ? { ...product, creativeGoal } : product;
}

function cleanSceneSound(value) {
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
      { id: 'hero', order: 2, start_seconds: hookEnd, end_seconds: heroEnd, label: '产品动作', kind: 'wan', copy: safeText(product.benefit, 90) || '突出产品外观与使用情境', voiceover: shortVoiceLine(`${product.name}，${product.benefit}`, duration === 15 ? 20 : 12, shortVoiceLine(product.benefit, 12, '一起看看产品细节。')), visual_prompt: safeText(product.prompt, 1000) || defaultProduct.prompt, purpose: '用完整动作展示商品与核心卖点' },
      { id: 'detail', order: 3, start_seconds: heroEnd, end_seconds: detailEnd, label: '细节动作', kind: 'wan', copy: safeText(product.benefit, 90) || '近距离展示商品细节', voiceover: '换个角度，看清细节。', visual_prompt: 'Create a distinct second shot of the same single product. Show a hand smoothly turning or repositioning it to reveal its visible surface and shape, with a deliberate camera move. Preserve only details visible in the reference; do not invent features, text, logos or claims.', purpose: '以不同构图和动作补充第二段商品实拍感画面' },
      { id: 'cta', order: 4, start_seconds: detailEnd, end_seconds: limit, label: '行动引导', kind: 'text', copy: safeText(product.callToAction, 90) || '立即了解', voiceover: shortVoiceLine(product.callToAction, duration === 15 ? 12 : 8, '了解更多。'), visual_prompt: `片尾清晰显示“${product.name || '产品'}”与用户提供的行动引导，不新增促销承诺。`, purpose: '呈现下一步动作' },
    ] : [
      { id: 'hook', order: 1, start_seconds: 0, end_seconds: hookEnd, label: '情境钩子', kind: 'text', copy: safeText(product.hook, 90) || '为日常打开一个好状态', voiceover: shortVoiceLine(product.hook, 8, '看看这件好物。'), visual_prompt: `用一个熟悉的${product.audience || '生活'}瞬间开场，不增加商品功能信息。`, purpose: '建立观看动机' },
      { id: 'hero', order: 2, start_seconds: hookEnd, end_seconds: heroEnd, label: '产品主视觉', kind: 'wan', copy: safeText(product.benefit, 90) || '突出产品外观与使用情境', voiceover: shortVoiceLine(`${product.name}，${product.benefit}`, duration === 15 ? 20 : 12, shortVoiceLine(product.benefit, 12, '一起看看产品细节。')), visual_prompt: safeText(product.prompt, 1000) || defaultProduct.prompt, purpose: '让参考图中的商品在实际生活情境中动起来' },
      { id: 'cta', order: 3, start_seconds: heroEnd, end_seconds: limit, label: '行动引导', kind: 'text', copy: safeText(product.callToAction, 90) || '立即了解', voiceover: shortVoiceLine(product.callToAction, duration === 15 ? 12 : 8, '了解更多。'), visual_prompt: `片尾清晰显示“${product.name || '产品'}”与用户提供的行动引导，不新增促销承诺。`, purpose: '呈现下一步动作' },
    ],
  };
}

export function validateBoard(board) {
  if (!validateStoryboard(board)) {
    const detail = (validateStoryboard.errors || []).map((error) => `${error.instancePath || '/'} ${error.message}`).join('; ');
    throw new Error(`分镜协议校验失败：${detail}`);
  }
  const end = board.shots.at(-1)?.end_seconds;
  const actionCut = isActionCut(board);
  const brandFilm = isBrandFilm(board);
  const expectedKinds = brandFilm ? ['wan', 'wan', 'wan', 'text'] : null;
  const expectedEnds = brandFilm || actionCut ? creativeBeatEnds(end, brandFilm) : null;
  const expectedIds = actionCut ? ['hero', 'detail', 'cta'] : end === 15 ? ['hook', 'hero', 'detail', 'cta'] : end === 7 ? ['hook', 'hero', 'cta'] : [];
  if (!expectedIds.length || board.shots.length !== expectedIds.length || board.shots.some((shot, index) => shot.id !== expectedIds[index] || shot.order !== index + 1 || shot.kind !== (expectedKinds?.[index] || (['hero', 'detail'].includes(shot.id) ? 'wan' : 'text')) || shot.start_seconds !== (index === 0 ? 0 : board.shots[index - 1].end_seconds) || shot.end_seconds - shot.start_seconds < 0.5 || !Number.isInteger(shot.start_seconds) || !Number.isInteger(shot.end_seconds) || (expectedEnds && shot.end_seconds !== expectedEnds[index]) || (shot.reference_asset_id && (!actionCut || shot.id !== 'detail')))) throw new Error('分镜顺序或时长无效，请重新生成分镜。');
  if (board.shots.some((shot) => shot.reference_mode && (!actionCut || shot.kind !== 'wan' || shot.reference_asset_id))) throw new Error('情境镜头仅适用于 8 秒版的动态镜头，不能同时指定参考图。');
  if (board.shots.some((shot) => shot.start_frame_asset_id && shot.kind !== 'wan')) throw new Error('只有动态镜头可以指定首帧。');
  if (board.shots.some((shot) => shot.camera_transition && (!board.campaign.story_turn || !(shot.id === 'detail' || (brandFilm && shot.id === 'hero'))))) throw new Error('机位衔接设置只适用于需要承接上一镜的品牌故事镜头。');
  return board;
}

export function createStoryboardPlanner({ askPlanner, getPlannerState }) {
  async function planStoryboard(product, strategy, duration, referencePath, useProductReference = false, proposal, useBrandStory = true, outputFormat = legacyOutputFormat) {
    const plannerState = getPlannerState();
    const brandFilm = duration === 15 && useProductReference;
    const fallback = validateBoard(buildTemplateStoryboard(product, strategy, duration, brandFilm));
    if (plannerState.status !== 'ready') return { storyboard: fallback, source: 'editable_template', reason: plannerState.message };
    const skill = useProductReference ? h3PromptSkill(product.tone) : null;
    const shotRules = skill ? `\nH3 镜头编写规则：${skill.shot} 按分镜时段描述相应节拍，保持用户选定创意、商品事实和现有字段约定。人物仅在创意需要时出现。各镜的英文画面指令只写实景、主体、动作和运镜，省去标题、字幕、CTA 或叠字安排。创意要求为文字预留空间时，只描述实际可见的干净背景及其位置。` : '';
    const system = `你是电商短视频策划。只使用输入已确认的信息。不要新增品牌、功能、价格、优惠、效果或销量。创作目标仅用于指导广告的画面、动作、节奏与表达，不能当作商品事实。${shotRules}`;
    const goal = product.creativeGoal ? `用户的整片创作目标：${JSON.stringify(product.creativeGoal)}。把相关动作和镜头限制具体写进英文画面指令，片头和口播也要服务这个目标。若与默认风格冲突，以创作目标为准；已确认商品事实优先。` : '';
    const hookShot = brandFilm ? fallback.shots[0] : null;
    const heroShot = fallback.shots.find((shot) => shot.id === 'hero');
    const detailShot = fallback.shots.find((shot) => shot.id === 'detail');
    const actionCut = isActionCut(fallback);
    const brandStory = Boolean(detailShot && useProductReference && useBrandStory);
    const visualProposal = proposal && { title: proposal.title, opening: proposal.opening, action: proposal.action, payoff: proposal.payoff };
    const selected = visualProposal ? `用户已选定创意 ${JSON.stringify(visualProposal)}。成片结构：${brandFilm ? brandFilmPacing : adPacing[duration]} 用 opening 确定开场，hero_prompt 延续 action。${detailShot ? 'detail_prompt 拍摄 payoff 中的结果。' : '把 payoff 写进 hero_prompt 的结束画面。'} 不另起一案。creative_concept 用一句话概括选定方案。` : '';
    const beatFields = brandFilm ? ['hook_action', 'hero_action', 'detail_action'] : [];
    const required = [
      'hook', ...beatFields, ...(brandFilm ? ['hook_prompt', 'hook_sound'] : []), 'hero_prompt', ...(detailShot ? ['detail_prompt'] : []),
      ...(actionCut || proposal || brandStory ? ['creative_concept'] : []),
      ...(proposal && !actionCut && !brandFilm ? ['hero_copy'] : []),
      ...(actionCut || (proposal && detailShot && !brandFilm) ? ['detail_copy'] : []),
      ...(brandStory ? ['story_turn', 'hero_sound', 'detail_sound'] : []),
    ];
    const direction = brandFilm
      ? '先用三个中文动作句写清镜头节拍，每句最多 40 字。hook_action 写观众看到的处境或期待。hero_action 写一个由商品参与、可在五秒内拍清的具体动作以及可见的状态变化。detail_action 写该动作之后观众能看见的后果、人物反应或商品状态。三句写不同的事件。走路换景、镜头移动、光线变化和抽象情绪不能单独充当主镜转折。保留用户选定主线，缺少转折时补一个与商品有关且符合素材事实的小动作。英文画面指令逐镜拍出这三个节拍。hook_prompt 直接从具体动作起拍，并建立空间和情境。hero_prompt 从开场的结束状态开始，拍商品参与的下一步动作，避免再次拍开场已发生的动作。detail_prompt 拍新的可见结果或状态变化，结束时商品仍完整入镜，离画面边缘留出余量。横屏片尾让商品位于画面中部偏右，画面下方中央使用简洁的真实布景。画面指令只写场景、动作和构图，不提片尾标题、广告文案、字幕或叠字，这些由合成添加。三镜重复关键商品外观。如有人物，在各镜分别写明相同的服装颜色、款式和关键道具，避免只写 same outfit。用同一处布景线索或连续的动作接切，说明动作起点与结束状态。每镜最多 65 个英文单词。hook_sound、hero_sound、detail_sound 各写最多两种简短英文现场声，用分号分隔，可留空。声音字段仅包含现场环境声和动作声，省去对白、旁白、歌词和音乐。story_turn 和 creative_concept 用中文概括动作结果、情绪转折或品牌印象。'
      : brandStory ? 'creative_concept 用中文概括品牌想留下的印象。story_turn 用一句中文写商品如何参与情境变化或如何通过动作呈现细节。用两镜拍出来，每镜一个主要动作，每段画面指令不超过 65 个英文单词。第一镜开头就出现有动机的动作，用一个看得见的细节交代处境。根据成片画幅选择景别，确保观众能看到表达情绪所需的表情或姿态。第二镜用明显的动作、使用结果或视角变化推进叙事，商品要参与转折。两镜明确共用的商品、关键道具和色调。如有人物，延续衣着，第二镜可变换机位或地点。第一镜结尾要有清晰的主体，供下一镜参考。让第二镜在结束前完成主要动作。hero_sound、detail_sound 用简短英文写现场声及其强弱变化，每镜最多两项，不写对白、唱词或音乐。允许留白。画面和声音已经讲清楚时，动态镜头的 voiceover 可留空。用一句品牌表达收尾。'
      : actionCut ? 'creative_concept 用一句中文写谁在做什么，以及商品如何参与。第一镜交代商品的使用情境和动作，第二镜呈现结果或卖点细节。两镜共享一个动作、空间、道具或视觉线索。detail_copy 可以留空。' : '';
    const referenceDirection = (actionCut || useProductReference) && referencePath ? '所附照片是实际商品。参照图中的外观、已有场景和可用空间来决定可拍动作。原图缺少使用情境时，可以规划独立场景，并写明商品可见外观。' : '';
    const shotSource = useProductReference
      ? '动态镜头用照片作为商品外观参考，可自主设计机位、使用情境和动作。'
      : 'hero_source：用 reference 表示沿用原图开始。若主镜需要原图之外的完整环境、人物或构图，则用 scene 并在英文指令中独立交代场景。第二镜使用参考图呈现商品。';
    const previewBeats = proposal?.voiceover ? creativePreviewShots(duration, brandFilm, proposal, product) : null;
    const voiceFields = previewBeats ? [] : fallback.shots.map((shot) => `${shot.id}_voiceover`);
    const voiceDirection = previewBeats
      ? '商品主镜的旁白由系统统一合成。画面和声音字段只描述镜头和现场声，片尾留出品牌展示时间。'
      : `口播字段用连贯中文：${fallback.shots.map((shot) => `${shot.id}_voiceover 对应 ${shot.end_seconds - shot.start_seconds} 秒，不超过 ${4 * (shot.end_seconds - shot.start_seconds)} 个汉字`).join('；')}。`;
    const useReference = referencePath && (useProductReference || actionCut || proposal || product.creativeGoal);
    const titleDirection = proposal && !brandStory ? '各动态镜头的 copy 是独立显示的短标题，建议 4–10 字，围绕该镜头的动作或结果。' : '';
    const fields = Object.fromEntries([...required, ...voiceFields].map((name) => [name, { type: 'string' }]));
    if (brandFilm) fields.hero_camera_transition = { type: 'string', enum: ['match', 'cut'] };
    if (brandStory) fields.detail_camera_transition = { type: 'string', enum: ['match', 'cut'] };
    if (actionCut && !useProductReference) fields.hero_source = { type: 'string', enum: ['reference', 'scene'] };
    try {
      const started = Date.now();
      const modelResult = await askPlanner({
        system,
        prompt: `策划 ${duration} 秒商品广告，成片画幅比例为 ${outputFormats[outputFormat].label}。${outputFormat === '16:9' && useProductReference
          ? '用完整横向布景，从画面左右可见的空间、动作路线和前后景设计构图。场景延展到画面边缘，参考照片只提供商品外观，禁止片内边框、黑边、模糊补边或把参考图摆在画面中央。'
          : '按该画幅设计镜头构图。'}${goal}${selected}${referenceDirection}商品资料：${JSON.stringify({ name: product.name, audience: product.audience, benefit: product.benefit, callToAction: product.callToAction, tone: product.tone })}。输出 JSON，键为 ${Object.keys(fields).join('、')}。hook 是中文广告短标题。${titleDirection}${brandFilm ? 'hook_prompt、' : ''}hero_prompt${detailShot ? '、detail_prompt 分别' : ''}用两句英文写商品可见的开始、动作和结果${detailShot ? '，每镜承担不同的叙事作用' : ''}。${direction}${brandStory ? 'camera_transition 字段表示相对上一镜的机位。要换景别、机位或地点才能看见关键动作时选 cut，并在两段指令中写出同一人物造型和关键道具。仅在同一构图能完整呈现转折时选 match。' : ''}${actionCut || useProductReference ? shotSource : useReference ? '动态镜头从附图起拍，动作和构图应能从参考图里的主体和场景接续。' : ''}保留参考图中同一个商品，不添加文字、Logo 或未知功能。${voiceDirection}只用输入已确认的信息；不重复同一句，不杜撰功能、材质、价格、效果或销量。`,
        ...(useReference ? { imagePaths: [{ path: referencePath, label: '商品参考图' }] } : {}),
        maxTokens: brandFilm ? 1750 : brandStory ? 1250 : detailShot ? 850 : 600,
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
        const actions = beatFields.map((key) => safeText(modelResult[key], 60));
        const normalizedActions = actions.map((action) => action.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase());
        if (normalizedActions.some((action) => !action) || new Set(normalizedActions).size !== actions.length) {
          throw new Error('开场、转折和结果需要三个不同的可见动作。');
        }
        [hookShot.purpose, heroShot.purpose, detailShot.purpose] = actions;
        hookShot.sound_prompt = cleanSceneSound(modelResult.hook_sound);
        heroShot.camera_transition = modelResult.hero_camera_transition;
      }
      if (brandStory) {
        fallback.campaign.story_turn = safeText(modelResult.story_turn, 100);
        heroShot.sound_prompt = cleanSceneSound(modelResult.hero_sound);
        detailShot.sound_prompt = cleanSceneSound(modelResult.detail_sound);
        detailShot.camera_transition = modelResult.detail_camera_transition;
      }
      if (actionCut && !useProductReference && modelResult.hero_source === 'scene') heroShot.reference_mode = 'scene';
      const voiceoverFallbackShots = [];
      for (const [index, shot] of fallback.shots.entries()) {
        if (previewBeats) {
          shot.voiceover = previewBeats[index].voiceover;
          continue;
        }
        const raw = modelResult[`${shot.id}_voiceover`];
        const candidate = typeof raw === 'string' && safeText(raw, 120);
        if (brandStory && candidate === '') shot.voiceover = '';
        else if (candidate && /\p{Script=Han}/u.test(candidate) && spokenLength(candidate) <= 4 * (shot.end_seconds - shot.start_seconds)) shot.voiceover = candidate;
        else voiceoverFallbackShots.push(shot.id);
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
      return { storyboard, source: 'gpt', model: plannerState.model, elapsedMs: Date.now() - started, voiceoverFallbackShots, visualFallbackShots, ...((voiceoverFallbackShots.length || visualFallbackShots.length) ? { reason: `部分字段采用模板：${[...new Set([...visualFallbackShots, ...voiceoverFallbackShots])].join('、')}。` } : {}) };
    } catch (error) {
      return { storyboard: validateBoard(buildTemplateStoryboard(product, strategy, duration, brandFilm)), source: 'editable_template', reason: `模型规划失败，使用模板草案：${error.message}` };
    }
  }
  return planStoryboard;
}
