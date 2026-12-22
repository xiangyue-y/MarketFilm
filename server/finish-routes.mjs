import { technicalEligible } from '../protocol/take-ranking.mjs';
import {checkJoins} from '../protocol/take-ranking.mjs';
import {resolveSelection} from './take-combinations.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  applyCaptionEdits, endCardPlacements, finishOutputKey, finishVersionKey, minimumCaptionSeconds,
  resolveSoundtrack, sceneSoundCutPoints, soundtrackOptions, transitionOptions,
} from '../protocol/ad-finish.mjs';
import { continuityChecks } from '../protocol/shot-revision.mjs';
import { outputFormats, primaryFormat, primaryOutput } from '../protocol/presentation.mjs';
import { normalizeSpeech, validSpeech } from './narration.mjs';
import { narrationEngine } from './tts.mjs';
import { safeText } from './text.mjs';

function checkedCaptionEdits(edits, cues, shots) {
  if (!Array.isArray(edits) || edits.length > cues.length) throw new Error('字幕编辑内容无效。');
  const seen = new Set();
  const normalized = edits.map((entry) => {
    const { shotId, text, start, end } = entry || {};
    const shot = shots.find((item) => item.id === shotId);
    if (!shot || seen.has(shotId) || !cues.some((cue) => cue.shotId === shotId)
      || !validSpeech(text) || !normalizeSpeech(text)
      || !Number.isFinite(start) || !Number.isFinite(end)) throw new Error('请选择已有字幕并填写 1–120 字。');
    const from = Math.round(start * 1000);
    const to = Math.round(end * 1000);
    if (from < shot.start_seconds * 1000 || to > shot.end_seconds * 1000 || to - from < minimumCaptionSeconds * 1000) {
      throw new Error(`「${shot.label}」的字幕须在该镜头内，并至少显示 ${minimumCaptionSeconds} 秒。`);
    }
    seen.add(shotId);
    return { shotId, text: normalizeSpeech(text), start: from / 1000, end: to / 1000 };
  });
  return normalized.sort((left, right) => left.start - right.start);
}

export function mountFinishRoutes(app, { startFilmCheck, jobs, mediaRoot, runningExports, composeAd, updateJob, publicJob }) {
  app.post('/api/jobs/:id/finish', async (request, response) => {
    const job = jobs.get(request.params.id);
    if (!job) return response.status(404).json({ error: '未找到成片。' });
    const { music, voiceVersionId, placement = 'center', transition = 'cut', soundBridge = false, captionMotion = false, captionEdits: requestedEdits = [] } = request.body || {};
    if (typeof transition !== 'string' || !Object.hasOwn(transitionOptions, transition)
      || typeof soundBridge !== 'boolean' || typeof captionMotion !== 'boolean') {
      return response.status(400).json({ error: '请选择有效的转场、现场声和字幕设置。' });
    }
    if (typeof music !== 'string' || !Object.hasOwn(soundtrackOptions, music)) return response.status(400).json({ error: '请选择可用的配乐。' });
    const voiceVersion = job.narrationVersions?.find((entry) => entry.id === voiceVersionId);
    if (voiceVersionId != null && !voiceVersion) return response.status(404).json({ error: '未找到配音版本。' });
    const sourceFormat = primaryFormat(job);
    const formatName = request.body?.format ?? sourceFormat;
    if (typeof formatName !== 'string' || !Object.hasOwn(outputFormats, formatName)) return response.status(400).json({ error: '请选择 16:9、9:16 或 1:1。' });
    const source = voiceVersion ? voiceVersion.outputs[sourceFormat] : primaryOutput(job);
    if (job.status !== 'completed' || !source || !job.selectedShots?.length || !job.referencePath || runningExports.has(job.id)) {
      return response.status(409).json({ error: '成片还在准备中，请稍后重试。' });
    }
    const shots = job.selectedShots.map((shot) => job.attempts.find((attempt) => attempt.number === shot.attemptNumber));
    if (shots.some((attempt) => !attempt?.videoUrl)) return response.status(409).json({ error: '分镜原片缺失，无法合成包装版。' });
    if (typeof placement !== 'string' || !Object.hasOwn(endCardPlacements, placement)) {
      return response.status(400).json({ error: '请选择适用当前画幅的片尾位置。' });
    }
    const soundtrack = resolveSoundtrack(music, job.product.tone);
    const cues = (voiceVersion || job.narration)?.cues || [];
    const audioCuts = soundBridge && job.ambienceUrl ? sceneSoundCutPoints(job.storyboard, cues) : [];
    if (soundBridge && !audioCuts.length) return response.status(400).json({ error: '当前成片没有可交叠的现场声切点。' });
    if (captionMotion && !cues.length) return response.status(400).json({ error: '当前成片没有已对齐的字幕。' });
    let captionEdits;
    try {
      captionEdits = checkedCaptionEdits(requestedEdits, cues, job.storyboard.shots);
    } catch (error) {
      return response.status(400).json({ error: error.message });
    }
    const baseKey = finishVersionKey(voiceVersion?.id, soundtrack, placement, { transition, soundBridge, captionMotion });
    const configurationKey = captionEdits.length
      ? `${baseKey}-captions-${crypto.createHash('sha256').update(JSON.stringify(captionEdits)).digest('hex').slice(0, 20)}`
      : baseKey;
    const key = finishOutputKey(configurationKey, formatName, sourceFormat);
    const format = outputFormats[formatName];
    runningExports.add(job.id);
    try {
      const previous = job.finishedOutputs?.[key];
      if (previous && (!captionMotion || previous.subtitleFileUrl)
          && await fs.access(path.join(mediaRoot, path.basename(previous.videoUrl))).then(() => true, () => false)) {
        return response.json({ job: publicJob(job), output: previous });
      }
      const output = await renderPackage({ job, shots, format, formatName, source, voiceVersion, soundtrack, placement, transition, audioCuts, captionMotion, captionEdits, cues, baseKey, configurationKey, key, mediaRoot, composeAd });
      await updateJob(job, { finishedOutputs: { ...job.finishedOutputs, [key]: output } });
      return response.json({ job: publicJob(job), output });
    } catch (error) {
      console.error('成片包装失败：', error.message);
      return response.status(500).json({ error: '成片包装失败，请重试。' });
    } finally {
      runningExports.delete(job.id);
    }
  });

  app.post('/api/jobs/:id/select-take', async (request, response) => {
    const source = jobs.get(request.params.id);
    if (!source) return response.status(404).json({ error: '未找到成片。' });
    const { voiceVersionId = null, numbers } = request.body || {};
    let selectedShots;
    const group=numbers!==undefined;
    if(group){
      if(source.directorCut||source.userRevision)return response.status(409).json({error:'请从原始成片换用组合。'});
      try{selectedShots=resolveSelection(source,numbers)}
      catch(e){return response.status(400).json({error:e.message})}
    }
    const {shotId,attemptNumber}=group ? selectedShots.find((s,i)=>s.attemptNumber!==source.selectedShots[i].attemptNumber) : request.body||{};
    const formatName = primaryFormat(source);
    const voiceVersion = source.narrationVersions?.find((entry) => entry.id === voiceVersionId);
    const donor = voiceVersion ? voiceVersion.outputs[formatName] : primaryOutput(source);
    const previousTake = source.selectedShots?.find((entry) => entry.shotId === shotId);
    const candidate = source.attempts?.find((attempt) => attempt.number === attemptNumber && attempt.shotId === shotId);
    if (source.status !== 'completed' || !donor || !source.referencePath || runningExports.has(source.id)) {
      return response.status(409).json({ error: '当前成片暂时无法重新合成。' });
    }
    if ((voiceVersionId !== null && !voiceVersion) || !previousTake || !candidate?.videoUrl || candidate.error || !technicalEligible(candidate)
      || previousTake.attemptNumber === candidate.number) {
      return response.status(400).json({ error: '请选择这个镜头下另一条可用的原片和现有配音版本。' });
    }

    const existing = [...jobs.values()].find((job) => {
      const selection = job.shotSelection;
      return selection?.sourceJobId === source.id && JSON.stringify(selection.numbers)===JSON.stringify(numbers) && selection.shotId === shotId
        && selection.attemptNumber === attemptNumber && selection.voiceVersionId === voiceVersionId;
    });
    selectedShots ??= source.selectedShots.map((entry) => entry.shotId === shotId
      ? { shotId, attemptNumber, videoUrl: candidate.videoUrl, decision: '采用用户选择的已有镜头。' } : entry);
    const attempts = selectedShots.map((entry) => source.attempts.find((attempt) => attempt.number === entry.attemptNumber));
    if (attempts.some((attempt) => !attempt?.videoUrl)) return response.status(409).json({ error: '有镜头原片缺失。' });

    const format = outputFormats[formatName];
    const now = new Date().toISOString();
    const id = existing?.id || crypto.randomUUID();
    const filename = `${id}.mp4`;
    const target = path.join(mediaRoot, filename);
    runningExports.add(source.id);
    try {
      if (existing && await fs.access(target).then(() => true, () => false)) {
        return response.json({ job: publicJob(existing), reused: true });
      }
      const tracks = await composeAd(source, attempts, source.referencePath, target, format, donor);
      const output = {
        format: formatName, width: format.width, height: format.height, videoUrl: `/media/${filename}`,
        fileName: `${safeText(source.product.name, 18)}-换用镜头版.mp4`, captionsUrl: tracks.captionsUrl, framing: tracks.framing,
      };
      const storyboard = structuredClone(source.storyboard);
      const shotLabel = storyboard.shots.find((shot) => shot.id === shotId)?.label || candidate.shotLabel;
      if (voiceVersion) {
        for (const shot of storyboard.shots) shot.voiceover = voiceVersion.cues.find((cue) => cue.shotId === shot.id)?.text || '';
      }
      const seams = continuityChecks(selectedShots, source.attempts);
      const job = {
        id, status: 'completed', stage: 'ready', progress: 100, createdAt: existing?.createdAt || now, completedAt: now,
        product: source.product, storyboard, directorPlan: source.directorPlan, planProvenance: source.planProvenance, referencePath: source.referencePath, assetId: source.assetId,
        mode: source.mode, model: source.model, plannerModel: source.plannerModel, profile: source.profile, seed: source.seed,
        duration: source.duration ?? source.storyboard.shots.at(-1).end_seconds, outputFormat: formatName,
        titlePolicy: source.titlePolicy, motionPolicy: source.motionPolicy, renderPolicy: source.renderPolicy,
        referencePolicy: source.referencePolicy, revisionPolicy: source.revisionPolicy,
        conditioning: source.conditioning, detailConditioning: source.detailConditioning,
        narration: voiceVersion || source.narration, narrationEnabled: Boolean(voiceVersion || source.narrationEnabled),
        narrationVoice: voiceVersion?.voice || source.narrationVoice,
        narrationEngine: voiceVersion ? narrationEngine(voiceVersion.voice).id : source.narrationEngine,
        voiceBed: voiceVersion?.bed ?? source.voiceBed, voiceOffsets: voiceVersion ? voiceVersion.offsets : source.voiceOffsets,
        ambienceUrl: source.ambienceUrl, attempts: source.attempts, selectedShots, selectedAttempt: attemptNumber,
        ...output, outputs: { [formatName]: output }, elapsedMs: tracks.renderMs,
        needsReview: source.mode !== 'baseline' && (checkJoins(source.takeComparison,attempts) || seams.length > 0 || attempts.some((attempt) => attempt.review?.approved !== true)),
        continuityChecks: seams,
        logs: [{ stage: 'ffmpeg', message: '已使用选定原片重新合成', time: now, elapsedMs: tracks.renderMs }],
        message: '已合成换用镜头版',
        candidateCount:source.candidateCount, takeComparison:source.takeComparison,
        shotSelection: {
          ...(group && {numbers}),
          sourceJobId: source.id, shotId, shotLabel, attemptNumber,
          shotAttempt: candidate.shotAttempt || candidate.number, voiceVersionId, sourceOutput: donor,
        },
      };
      await updateJob(job, {});
      jobs.set(id, job);
      startFilmCheck?.(job);
      return response.status(201).json({ job: publicJob(job), reused: false });
    } catch (error) {
      console.error('换用镜头合成失败', error.message);
      return response.status(500).json({ error: '换用镜头后未能完成合成，请检查镜头文件后重试。' });
    } finally {
      runningExports.delete(source.id);
    }
  });
}

export async function renderPackage({ job, shots, format, formatName, source, voiceVersion, soundtrack, placement, transition, audioCuts, captionMotion, captionEdits, cues, baseKey, configurationKey, key, mediaRoot, composeAd }) {
  const filename = `${job.id}-finished-${key}.mp4`;
  const settings = {
    soundtrack, cues, placement, transition, audioCuts, captionMotion,
    captions: applyCaptionEdits(cues, captionEdits), captionEdited: captionEdits.length > 0,
  };
  const tracks = await composeAd(job, shots, job.referencePath, path.join(mediaRoot, filename), format, source, undefined, settings);
  const edition = [soundtrackOptions[soundtrack], endCardPlacements[placement],
    transition === 'dissolve' && transitionOptions[transition], audioCuts.length > 0 && '声音跨切', captionMotion && '动态字幕', captionEdits.length && '字幕修整'].filter(Boolean).join('-');
  const output = {
    format: formatName, width: format.width, height: format.height, framing: tracks.framing,
    renderMs: tracks.renderMs, soundtrack, placement, transition, audioCuts, captionMotion, settingsKey: baseKey, configurationKey,
    voiceVersionId: voiceVersion?.id || null, ...(captionEdits.length && { captionEdits }),
    captionsUrl: tracks.captionsUrl, ...(tracks.subtitleFileUrl && { subtitleFileUrl: tracks.subtitleFileUrl }),
    videoUrl: `/media/${filename}`,
    fileName: `${safeText(job.product.name, 18)}-包装版-${edition}-${format.key}.mp4`,
  };
  return output;
}
