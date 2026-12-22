import fs from 'node:fs/promises';
import path from 'node:path';
import { safeText } from './text.mjs';
import { filmReviewStandard, filmReviewVersion } from '../protocol/film-review.mjs';
import { fineActionFamily } from '../protocol/fine-action.mjs';
import { caution } from '../protocol/director-decisions.mjs';
import { inspectFineAction, publishFineEvidence } from './fine-action.mjs';
export { filmReviewVersion };

const str = { type: 'string' };
const record = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const choice = (...values) => ({ type: 'string', enum: values });
const categories = ['opening', 'story', 'continuity', 'product', 'layout', 'physics', 'copy'];

export function filmReviewSamples(shots) {
  // Include both sides of every cut. Stay inside the segment at 24 fps.
  return shots.flatMap(({ id, start_seconds: start, end_seconds: end }) => {
    const count = Math.max(2, Math.ceil((end - start) * 2) + 1);
    const margin = Math.min(0.08, (end - start) / 4);
    return Array.from({ length: count }, (_, index) => ({
      shotId: id, time: Number((start + margin + (end - start - 2 * margin) * index / (count - 1)).toFixed(3)),
    }));
  });
}

function actionReviewSamples(shots, target, anchor) {
  const { start_seconds: start, end_seconds: end } = target;
  const margin = Math.min(0.08, (end - start) / 4);
  const first = start + margin;
  const last = end - margin;
  const round = time => Number(time.toFixed(3));
  const range = (from, to, count) => Array.from({ length: count }, (_, i) => round(from + (to - from) * i / (count - 1)));
  // Cover the complete shot, with extra frames around the initial evidence when it exists.
  const midpoint = Number.isFinite(anchor) ? Math.max(first, Math.min(last, anchor)) : (first + last) / 2;
  const times = Number.isFinite(anchor) && last - first > 3
    ? [...range(first, last, 7), ...range(Math.max(first, midpoint - 1.1), Math.min(last, midpoint + 1.1), 9)]
    : range(first, last, 16);
  const local = [...new Set(times)].sort((a, b) => a - b).map(time => ({ shotId: target.id, time }));
  const index = shots.indexOf(target);
  const before = shots[index - 1];
  const after = shots[index + 1];
  return [
    ...(before ? filmReviewSamples([before]).slice(-2) : []),
    ...local,
    ...(after ? filmReviewSamples([after]).slice(0, 2) : []),
  ];
}

function readActionEvidence(result, samples, target) {
  const before = Number.isInteger(result?.before) && samples[result.before - 1];
  const action = Number.isInteger(result?.action) && samples[result.action - 1];
  const after = Number.isInteger(result?.after) && samples[result.after - 1];
  if (action?.shotId !== target || !before || !after || !(before.time < action.time && action.time < after.time)) return null;
  return { before, action, after };
}

async function verifyAction({ shots, samples, overview, marketing, extract, askPlanner, video, directory, runFfmpeg }) {
  if (!marketing?.proof) return;
  const family = fineActionFamily(marketing.proof);
  if (!family && overview?.evidenceMode !== 'state_change' && !caution({}, { evidence: marketing.proof })) return;
  const target = shots.find(shot => shot.id === marketing.shotId);
  if (!target) return { status: 'uncertain', reason: '卖点没有对应的镜头，无法验证动作。' };
  const anchor = Number.isInteger(overview?.frame) && samples[overview.frame - 1];
  const points = actionReviewSamples(shots, target, anchor?.shotId === target.id ? anchor.time : undefined);
  try {
    if (family) return await inspectFineAction({ video, shot: target, family, proof: marketing.proof, directory,
      ask: askPlanner, runFfmpeg, anchorTime: anchor?.shotId === target.id ? anchor.time : undefined });
    const images = [];
    for (const [index, point] of points.entries()) {
      const file = await extract(point, 'action-' + Math.round(point.time * 1000), 720);
      const segment = point.shotId === target.id ? '卖点镜头' : '相邻镜头';
      images.push({ path: file, maxEdge: 720, label: '复查帧 ' + (index + 1) + ' · ' + point.time + ' 秒 · ' + segment });
    }
    const frame = { type: 'integer', minimum: 1, maximum: points.length };
    const result = await askPlanner({
      system: '你在复查广告卖点所要求的动作。只按这些成片画面判断。文字、手靠近、相机移动、相似度与脚本都不能证明动作成立，严禁推断未展示的商品反馈或真实功效。',
      prompt: '要核对的画面证据是 ' + JSON.stringify(marketing.proof) +
        '。追踪同一商品、同一次动作，不能从不同次演示拼齐前后。先填写 visibility。只有卖点要求的具体状态在画面中能直接辨认才填 visible。若卖点要求部件下沉、合拢、变形或液位变化，必须看见部件本体或液面的变化。手接触按钮后抬起只能证明接触，按钮边缘被挡住且无法分辨高低变化时填 obscured。画面太小、太快或镜头运动导致无法分辨则填 indeterminate。能指出操作前、卖点镜头内的关键变化和操作后结果，才判 seen。邻镜可以建立前后状态，但换景别、文字、机位运动或另一件商品不能作证。只有清楚看见与要求相反的结果或直接穿帮才判 missing。其余判 uncertain。seen 和 missing 均须选严格递增的 before、action、after，action 来自卖点镜头，优先选接近同一次动作的画面。reason 写具体可见差别或被遮挡的部分，不引用编号。repair 仅在 missing 时填。',
      imagePaths: images,
      schema: record({ status: choice('seen', 'missing', 'uncertain'), visibility: choice('visible', 'obscured', 'indeterminate'), before: frame, action: frame, after: frame, reason: str, repair: str }),
      maxTokens: 950,
    });
    const evidence = readActionEvidence(result, points, target.id);
    const reason = safeText(result?.reason, 220);
    if (result?.visibility === 'visible' && evidence && reason && ['seen', 'missing'].includes(result.status)) {
      return { status: result.status, evidence, reason, repair: safeText(result.repair, 200) };
    }
    const uncertain = result?.status === 'uncertain' && reason;
    const obscured = result?.visibility === 'obscured';
    return { status: 'uncertain', evidence, reason: uncertain || (obscured
      ? '关键部件在动作发生时被挡住，无法确认预期的状态变化。'
      : '加密抽帧后仍缺少可核对的动作前、中、后画面。') };
  } catch (error) {
    console.warn('关键动作复查未完成', error.message);
    return { status: 'uncertain', retryable: true, reason: '关键动作复查暂未完成，可重新检查。' };
  }
}

function audioGaps(job, narration) {
  const cues = narration?.cues || [];
  const gaps = cues.filter(cue => !cue.spoken).map(({ shotId, start, text }) => ({ shotId, time: start, text }));
  if (job.narrationEnabled && !narration?.hasAudio && !cues.length) {
    for (const shot of job.storyboard.shots) {
      const text = safeText(shot.voiceover ?? shot.copy, 120);
      if (text) gaps.push({ shotId: shot.id, time: shot.start_seconds, text });
    }
  }
  return gaps;
}

export function assembleReview({ samples, observations, result, marketing, actionReview, audio, output, flaggedShots = [] }) {
  const issues = [];
  const checks = [];
  let incomplete = false;
  for (const [shotId, observation] of Object.entries(observations)) {
    const item = result.checks?.[shotId];
    const within = samples.filter(sample => sample.shotId === shotId);
    const field = index => Number.isInteger(index) && samples[index - 1];
    const before = field(item?.before);
    const after = field(item?.after);
    const valid = before && after && before.shotId === shotId && after.shotId === shotId && after.time > before.time;
    const status = valid && ['seen', 'contradicted'].includes(item.status) ? item.status : 'uncertain';
    const conflict = status === 'seen' && flaggedShots.includes(shotId);
    if (conflict) incomplete = true;
    checks.push({ shotId, conflict, observation: safeText(observation, 240), status, reason: safeText(item?.reason, 150),
      before: valid ? before : within[0], after: valid ? after : within.at(-1) });
    if (status === 'uncertain' || !safeText(observation) || !safeText(item?.reason)) incomplete = true;
  }
  for (const issue of result.issues || []) {
    const sample = Number.isInteger(issue.frame) && samples[issue.frame - 1];
    const evidence = safeText(issue.evidence, 220);
    if (!sample || !evidence || !categories.includes(issue.category) || !['major', 'minor'].includes(issue.severity)) {
      incomplete = true;
      continue;
    }
    issues.push({ ...sample, category: issue.category, severity: issue.severity, evidence,
      expected: safeText(issue.expected, 160), repair: safeText(issue.repair, 200) });
  }
  const seams=[];
  if (result.seams) {
    const ids=Object.keys(observations).filter(id=>id!=='cta');
    for (const [i,id] of ids.entries()) {
      if (!i)continue;
      const item=result.seams[id];
      const left=samples.findLast(s=>s.shotId===ids[i-1]);
      const right=samples.find(s=>s.shotId===id);
      const reason=safeText(item?.reason,200);
      const status=left && right && reason && ['aligned','broken'].includes(item?.status)?item.status:'uncertain';
      if(status==='uncertain')incomplete=true;
      if(!left || !right)continue;
      seams.push({left,right,status,reason});
      if(status==='broken'&&!issues.some(issue=>issue.shotId===id&&issue.severity==='major'&&issue.category==='continuity')){
        issues.push({...right,category:'continuity',severity:'major',evidence:reason,expected:'延续上一镜已建立的主体与动作状态',repair:safeText(item.repair,180)||'调整本镜起点以承接上一镜的结果。'});
      }
    }
  }
  let proofCheck;
  if (marketing?.proof) {
    const item = result.proofCheck;
    const sample = Number.isInteger(item?.frame) && samples[item.frame - 1];
    const target = samples.find(s => s.shotId === marketing.shotId);
    const reason = safeText(item?.reason, 200);
    const valid = sample && sample.shotId === marketing.shotId && reason;
    const status = actionReview?.status ?? (valid && ['seen','missing'].includes(item.status) ? item.status : 'uncertain');
    const point = actionReview?.failure ?? actionReview?.evidence?.action ?? (valid ? sample : target);
    proofCheck = { ...point, status, sellingPoint: marketing.sellingPoint, proof: marketing.proof,
      reason: actionReview?.reason ?? (valid ? reason : '未取得对应镜头的有效画面依据。'),
      ...(actionReview && { verification: 'action', actionEvidence: actionReview.evidence, retryable: actionReview.retryable }),
      ...(actionReview?.family && { fineAction: {
        label: actionReview.label, stages: actionReview.stages, scannedFrames: actionReview.scannedFrames,
        sampledFrames: actionReview.sampledFrames, cropped: Boolean(actionReview.region),
      } }),
    };
    if (status === 'uncertain') incomplete = true;
    if (status === 'missing') issues.push({ ...point, category: 'marketing', severity: 'major', expected: marketing.proof,
      evidence: proofCheck.reason, repair: (actionReview ? actionReview.repair : safeText(item.repair, 200)) || marketing.proof });
  }
  // A comparison label alone must not turn a documented minor deviation into a blocker.
  const blocked = audio.length || issues.some(issue => issue.severity === 'major');
  const unresolved = incomplete || !checks.length || checks.some(check => check.status === 'contradicted');
  const verdict = blocked ? 'blocked' : unresolved ? 'uncertain' : issues.length ? 'minor' : 'clear';
  return { version: filmReviewVersion, standard: filmReviewStandard, output, verdict, proofCheck, seams, summary: safeText(result.summary, 300), issues, checks, audio, samples,
    createdAt: new Date().toISOString() };
}

export async function reviewFilm({ job, output, narration, mediaRoot, storageRoot, runFfmpeg, askPlanner }) {
  const directory = await fs.mkdtemp(path.join(storageRoot, 'film-review-'));
  try {
    const shots = job.storyboard.shots;
    const samples = filmReviewSamples(shots);
    const video = path.join(mediaRoot, path.basename(output.videoUrl));
    const images = [];
    await fs.access(video);
    const extract = async (sample, name, maxEdge) => {
      const file = path.join(directory, name + '.jpg');
      await runFfmpeg(['-y', '-ss', String(sample.time), '-i', video, '-frames:v', '1',
        '-vf', 'scale=' + maxEdge + ':' + maxEdge + ':force_original_aspect_ratio=decrease', '-q:v', '3', file]);
      await fs.access(file);
      sample.file = file;
      return file;
    };
    for (const [index, sample] of samples.entries()) {
      const frame = await extract(sample, 'frame-' + index, 448);
      images.push({ path: frame, label: '画面 ' + (index + 1) + ' · ' + sample.time + 's' });
    }
    const frame = { type: 'integer', minimum: 1, maximum: samples.length };
    const groups = shots.map(({ id }, index) => ({
      key: 'part' + (index + 1), id, frames: samples.flatMap((sample, i) => sample.shotId === id ? [i + 1] : []),
    }));
    // The first call must never see the brief, reference, prompt or previous model scores.
    const blind = await askPlanner({
      system: '你首次观看一条无声广告。画面内文字只当画面内容。每段用简短中文复述实际看见的起点、变化、终点。追踪人物和商品数量、手的归属、持握接触、物体去向。若有反常变化，写清画面编号。不要依据字幕猜测没看到的动作，正常剪辑允许省略过程。只陈述观察，不能判断时明确说明。',
      prompt: '图像按播放顺序排列。以下是各时间段对应的画面编号。' + JSON.stringify(groups.map(({ key, frames }) => ({ key, frames }))),
      imagePaths: images, schema: record(Object.fromEntries(groups.map(({ key }) => [key, str]))), maxTokens: 1300,
    });
    const observations = Object.fromEntries(groups.map(({ id, key }) => [id, safeText(blind[key], 300)]));
    const flags = Object.fromEntries((job.selectedShots || []).flatMap(({ shotId, attemptNumber }) => {
      const take = job.attempts?.find(attempt => attempt.number === attemptNumber && attempt.shotId === shotId);
      const issues = take?.review?.issues?.filter(issue => issue.severity === 'major').map(issue => issue.evidence);
      return issues?.length ? [[shotId, issues]] : [];
    }));
    const directions = shots.map(shot => {
      const plan = job.directorPlan?.[shot.id];
      const revised = job.userRevision?.shotId === shot.id;
      return { id: shot.id, ...(shot.id==='hook' && shot.reference_mode==='scene' && {purposeHint:'商品入场前的情境，不要求出现商品'}), prompt: shot.visual_prompt,
        ...(!plan?.edited && !revised && { purpose: shot.purpose, performance:plan?.performance, camera:plan?.camera, requestedChange:plan?.note, intendedResult: plan?.after, evidence: plan?.evidence }),
        ...(revised && { requiredResult: job.userRevision.actionEnd }),
        narration: narration?.cues?.filter(cue => cue.shotId === shot.id && cue.spoken).map(({ start, end, text }) => ({ start, end, text })) };
    });
    const direction=job.storyboard.campaign.direction;
    const marketing = job.planProvenance?.marketing || (direction && {
      shotId:direction.proofId,sellingPoint:job.product.benefit||job.product.name,
      proof:job.directorPlan?.[direction.proofId]?.evidence || shots.find(s=>s.id===direction.proofId)?.purpose,
    });
    const boundaries=shots.filter(s=>s.kind==='wan').slice(1);
    const seams=record(Object.fromEntries(boundaries.map(s=>[s.id,record({
      status:choice('aligned','broken','uncertain'),reason:str,repair:str,
    })])));
    const check = record({ before: frame, after: frame, status: choice('seen', 'contradicted', 'uncertain'), reason: str });
    const result = await askPlanner({
      system: '逐段核对广告成片，以实际画面为准。先验证无脚本观察是否属实。画面文字、参考图和脚本都不能证明动作发生。正常换景、景别变化和合理的时间省略允许通过。人物分身、商品凭空复制、悬浮、拿起后又无故复位、结局与口播事实矛盾等影响理解的错误标 major。不要把镜外的手自动视为第二个人，要有同时出现的可见证据。不能评估音质和真实观众兴趣。',
      prompt: JSON.stringify({ direction,marketing, groups, observations, directions, flags, product: job.product.name, callToAction: job.product.callToAction, facts: job.storyboard.campaign?.source_facts }) +
        ' camera 和 performance 是导演要求，核对景别、机位和可见动作细节，无法判断精确停顿时不要猜测。明确可见但不影响理解的表演偏差记 minor。flags 是单镜原片的可疑点，时间相对原片。请在成片中逐条重新核实，别照搬旧结论。若一人独自完成的动作中，该人又在别处同时出现，必须检查执行者是否矛盾。每段 checks 必须引用本段两个先后不同的画面编号 before 和 after。seen 表示能观察到预期事件或静态展示，contradicted 只用于严重影响理解或违背必要目标且能在 issues 提供 major 画面证据的情况。镜头仍讲清了预期内容、仅机位或表演细节不同，checks 可判 seen，另列 minor。uncertain 表示缺少证据。reason 简短写出依据。片尾只检查实际片尾展示及与前镜的关系。issues 按影响排序，每个问题用 frame 定位最明确的那一帧，写预期 expected、实际 evidence 和一条可操作的中文修改要求 repair。同一问题只报一次。physics 表示接触、运动或形变错误，copy 表示画面和实际口播文案冲突。summary 一句话讲清观众能看到的故事和主要问题。' +
        (direction ? 'seams 每项对应这一镜与前镜的切点。对照前镜末帧和本镜首帧及附近样本，逐一检查商品数量与设计、手部持有、服装人物、动作状态及光色布景。reason 简短写两侧实际可见差别。对合理省略、机位变化或有意视觉隐喻判 aligned，明确冲突如新增同款商品或无故放回原位判 broken，证据不足判 uncertain，repair 给出修正后镜的操作。不要在 issues 重复。' : '') +
        (marketing ? '另在 proofCheck 结合整片检查 marketing.proof。前后变化允许跨镜成立，指定 shotId 负责呈现关键证据，不要求该镜重演全过程。seen 必须画面能独立说明，字幕、口播和商品资料均不能作证。明确看不到所需内容才用 missing，抽帧不足用 uncertain。不得推断真实功效。frame 引用该镜最具代表性的画面编号，reason 写实际所见，repair 写具体改拍建议或留空。evidenceMode 区分能从一张图确认的 single_state 与必须看到动作或状态变化才能确认的 state_change。只根据卖点本身选择。不要在 issues 或 checks 的 contradicted 重复缺少卖点证据，单独由 proofCheck 判定。' : ''),
      imagePaths: [{ path: job.referencePath, label: '商品原图，未编号' }, ...images],
      schema: record({ summary: str, ...(direction && {seams}), ...(marketing && {proofCheck:record({status:choice("seen","missing","uncertain"), evidenceMode:choice("single_state","state_change"), frame, reason:str, repair:str})}), checks: record(Object.fromEntries(shots.map(({ id }) => [id, check]))),
        issues: { type: 'array', maxItems: 8, items: record({ frame, category: choice(...categories), severity: choice('major','minor'), expected: str, evidence: str, repair: str }) } }),
      maxTokens: direction ? 3800 : 2400,
    });
    const actionReview = await verifyAction({ shots, samples, overview: result.proofCheck, marketing, extract,
      askPlanner, video, directory, runFfmpeg });
    const folder = path.basename(output.videoUrl, '.mp4') + '-evidence-v' + filmReviewVersion;
    await fs.mkdir(path.join(mediaRoot, folder), { recursive: true });
    if (actionReview?.family) await publishFineEvidence(actionReview, mediaRoot, folder);
    const proofPoints = actionReview?.family ? [] : Object.values(actionReview?.evidence ?? {});
    for (const sample of [...samples, ...proofPoints]) {
      const name = path.basename(sample.file);
      await fs.copyFile(sample.file, path.join(mediaRoot, folder, name));
      sample.url = '/media/' + folder + '/' + name;
      delete sample.file;
    }
    return assembleReview({ samples, observations, result, marketing, actionReview, flaggedShots: Object.keys(flags), audio: audioGaps(job, narration), output: output.videoUrl });
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
