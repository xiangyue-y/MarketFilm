import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { canReplaceFilmRange, filmFrameBounds, filmFrameRate, generatedRepairShot, maxGeneratedFrames, maxInterpolatedFrames, repairCaution, validFilmRegion } from '../protocol/film-frame.mjs';
import { primaryOutput } from '../protocol/presentation.mjs';
import { inspectShotFile } from './shot-technical.mjs';
import { compareRepairSeams, extractSegmentAnchors, measureSeamJumps, normalizeFrameClock, regionOverlay, spliceGeneratedArgs, spliceOutputArgs } from './segment-repair.mjs';
import { reviewSegment } from './segment-review.mjs';

export function existingOutput(job, videoUrl) {
  return [
    primaryOutput(job), ...Object.values(job.finishedOutputs || {}),
    ...(job.narrationVersions || []).flatMap(item => Object.values(item.outputs || {})),
    ...(job.frameNotes || []).flatMap(note => note.repair?.technical?.status === 'pass' ? [note.repair.output] : []),
  ].find(item => item?.videoUrl === videoUrl);
}

export function repairFrameArgs({ input, output, first, last = first, region, width, height }) {
  const count = last - first + 1;
  const hold = (frame, label, out) =>
    `[${label}]trim=start_frame=${frame}:end_frame=${frame + 1},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop=${count - 1},settb=1/24000,setpts=N*1000[${out}]`;
  const filters = [
    '[0:v:0]split=5[pre][before][bad][after][post]',
    `[pre]trim=end_frame=${first},setpts=PTS-STARTPTS[head]`,
    hold(first - 1, 'before', 'previous'),
    hold(last + 1, 'after', 'next'),
    `[bad]trim=start_frame=${first}:end_frame=${last + 1},setpts=PTS-STARTPTS[original]`,
    `[previous][next]blend=all_expr='A+(B-A)*N/${count + 1}':shortest=1[average]`,
  ];
  filters.push(
    ...regionOverlay(region, width, height, 'average'),
    `[post]trim=start_frame=${last + 1},setpts=PTS-STARTPTS[tail]`,
    `[head][fixed][tail]concat=n=3:v=1:a=0,${normalizeFrameClock}[video]`,
  );
  return spliceOutputArgs(['-i', input], filters, output);
}

export function mountFrameNotes(app, { jobs, updateJob, mediaRoot, runFfmpeg, generateSegment, segmentReady, repairReviewer }) {
  const pending = new Set();
  const reviewing = new Set();
  const route = '/api/jobs/:id/frame-notes';
  function locate(request) {
    const job = jobs.get(request.params.id);
    const note = job?.frameNotes?.find(item => item.id === request.params.note);
    return { job, note };
  }
  async function updateNote(job, id, patch) {
    const source = job.frameNotes.find(note => note.id === id).videoUrl;
    const frameNotes = job.frameNotes.map(item => {
      if (item.id === id) return { ...item, ...patch };
      if (patch.status === 'adopted' && item.status === 'adopted' && item.videoUrl === source) return { ...item, status: 'open' };
      return item;
    });
    await updateJob(job, { frameNotes });
    return frameNotes;
  }
  app.post(route, async (request, response) => {
    const job = jobs.get(request.params.id);
    const { videoUrl, first, last = first, region, feedback } = request.body || {};
    if (job?.status !== 'completed' || typeof videoUrl !== 'string' || !existingOutput(job, videoUrl)) {
      return response.status(404).json({ error: '当前成片版本不可用。' });
    }
    const frameCount = filmFrameBounds(job, videoUrl);
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first || last >= frameCount ||
      typeof feedback !== 'string' || !feedback.trim() || feedback.trim().length > 300 || (region != null && !validFilmRegion(region))) {
      return response.status(400).json({ error: '请检查所选帧范围、标注区域和修改意见。' });
    }
    const note = {
      id: randomUUID(), videoUrl, first, last, ...(region && { region }),
      feedback: feedback.trim(), status: 'open', createdAt: new Date().toISOString(),
    };
    const frameNotes = [...(job.frameNotes || []), note];
    await updateJob(job, { frameNotes });
    return response.status(201).json({ note, frameNotes });
  });

  app.patch(route + '/:note', async (request, response) => {
    const { job, note } = locate(request);
    const status = request.body?.status;
    if (!note) return response.status(404).json({ error: '标注已不可用。' });
    if (!['open', 'kept', 'adopted'].includes(status) || (status === 'adopted' && note.repair?.technical?.status !== 'pass')) {
      return response.status(400).json({ error: '请选择可用的处理方式。' });
    }
    if (pending.has(note.id)) return response.status(409).json({ error: '当前帧正在修复。' });
    if (status === 'adopted') {
      if (reviewing.has(note.id)) return response.status(409).json({ error: '画面正在复查。' });
      const available = await fs.access(path.join(mediaRoot, path.basename(note.repair.output.videoUrl))).then(() => true, () => false);
      if (!available) return response.status(404).json({ error: '修复版文件已不可用。' });
      const current = job.frameNotes.find(item => item.id === note.id);
      if (reviewing.has(note.id) || current?.repair?.output?.videoUrl !== note.repair.output.videoUrl) {
        return response.status(409).json({ error: '修复候选有更新，请重新查看。' });
      }
      if (repairCaution(current.repair).requiresConfirmation && request.body?.confirmReview !== true) {
        return response.status(409).json({ error: '候选有待核对的问题，请回放并确认后采用。' });
      }
    }
    return response.json({ frameNotes: await updateNote(job, note.id, { status }) });
  });

  app.get(route, async (request, response) => {
    const job = jobs.get(request.params.id);
    if (!job) return response.status(404).json({ error: '成片记录已不可用。' });
    // A remote job may outlive a local server restart. Its result cannot be adopted until a new candidate is validated.
    const frameNotes = (job.frameNotes || []).map(note =>
      note.repairTask?.status === 'running' && !pending.has(note.id)
        ? { ...note, repairTask: { status: 'failed', message: '服务已重启，可重新生成这段。' } }
        : note);
    return response.json({ frameNotes, generationReady: Boolean(segmentReady?.()), reviewReady: Boolean(repairReviewer?.()) });
  });

  app.get(route + '/:note/anchor/:side', async (request, response) => {
    const { job, note } = locate(request);
    const { side } = request.params;
    if (!note || !existingOutput(job, note.videoUrl) || !['before', 'after'].includes(side)) {
      return response.status(404).json({ error: '引导画面已不可用。' });
    }
    const frameCount = filmFrameBounds(job, note.videoUrl);
    if (!generatedRepairShot(note.first, note.last, frameCount, job.storyboard?.shots || [])) {
      return response.status(422).json({ error: '请选择同一动态镜头内的区间。' });
    }
    let directory;
    try {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xuzhen-preview-anchor-'));
      const file = path.join(directory, 'preview.jpg');
      const input = path.join(mediaRoot, path.basename(note.videoUrl));
      const index = side === 'before' ? note.first - 1 : note.last + 1;
      await runFfmpeg(['-y', '-i', input, '-vf',
        `select=eq(n\\,${index}),scale=640:640:force_original_aspect_ratio=decrease`, '-frames:v', '1', file]);
      const image = await fs.readFile(file);
      return response.type('jpg').set('Cache-Control', 'private, max-age=300').send(image);
    } catch {
      return response.status(404).json({ error: '无法读取这张引导画面。' });
    } finally {
      if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  });

  async function renderRepair({ job, note, source, frames, shot, method }) {
    const name = `${job.id}-frame-${randomUUID()}.mp4`;
    const input = path.join(mediaRoot, path.basename(note.videoUrl));
    const output = path.join(mediaRoot, name);
    let directory;
    try {
      const context = filmFrameRate / 2;
      const visualWindow = { first: note.first - context, last: note.last + context };
      const original = await inspectShotFile(input, { expected: { fps: filmFrameRate, frames }, visualWindow });
      if (original.status !== 'pass') throw Error('源视频的帧数或时间轴无法对齐。');
      const target = { input, output, first: note.first, last: note.last, region: note.region, width: original.width, height: original.height };
      let generation;
      let seamJumps;
      let regionalSeamJumps;
      if (method === 'generate') {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xuzhen-segment-'));
        const [before, after] = await extractSegmentAnchors(input, note.first, note.last, directory, runFfmpeg);
        const generated = path.join(directory, 'segment.mp4');
        generation = await generateSegment({
          job, note, shot, before, after, generated, width: original.width, height: original.height,
          onProgress: message => updateNote(job, note.id, { repairTask: { status: 'running', message } }),
        });
        const segment = await inspectShotFile(generated, { expected: { fps: filmFrameRate, frames: generation.frames }, motion: false });
        if (segment.status !== 'pass') throw Error('生成的片段未通过帧数或时间戳检查。');
        await runFfmpeg(spliceGeneratedArgs({ ...target, generated, generatedFrames: segment.frameCount }));
        seamJumps = {
          before: await measureSeamJumps(input, note.first, note.last, directory, runFfmpeg, 'source'),
          after: await measureSeamJumps(output, note.first, note.last, directory, runFfmpeg, 'candidate'),
        };
        if (note.region) {
          regionalSeamJumps = {
            before: await measureSeamJumps(input, note.first, note.last, directory, runFfmpeg, 'source-region', target),
            after: await measureSeamJumps(output, note.first, note.last, directory, runFfmpeg, 'candidate-region', target),
          };
        }
      } else {
        await runFfmpeg(repairFrameArgs(target));
      }
      const technical = await inspectShotFile(output, {
        expected: { fps: filmFrameRate, frames, width: original.width, height: original.height }, visualWindow,
      });
      if (technical.status !== 'pass') throw Error('修复版未通过逐帧检查。');
      const repair = {
        method, technical, generation, seamJumps, regionalSeamJumps,
        ...(seamJumps && { seamCheck: compareRepairSeams((regionalSeamJumps || seamJumps).before, (regionalSeamJumps || seamJumps).after) }),
        sourceVisual: original.visual,
        output: { ...source, videoUrl: '/media/' + name, fileName: `${(source.fileName || '广告短片').replace(/\.mp4$/i, '')}-修复版.mp4` },
        frameCount: note.last - note.first + 1, createdAt: new Date().toISOString(),
      };
      return await updateNote(job, note.id, { repair, status: 'open', repairTask: undefined });
    } catch (error) {
      await fs.rm(output, { force: true }).catch(() => {});
      throw error;
    } finally {
      if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
      pending.delete(note.id);
    }
  }

  app.post(route + '/:note/review', async (request, response) => {
    const { job, note } = locate(request);
    if (!note?.repair?.output?.videoUrl) return response.status(404).json({ error: '请先生成一个修复候选。' });
    if (pending.has(note.id)) return response.status(409).json({ error: '候选正在生成，请稍后复查。' });
    const ask = repairReviewer?.();
    if (!ask) return response.status(503).json({ error: '画面复查服务暂未就绪，仍可对照播放两个版本。' });
    if (reviewing.size) return response.status(409).json({ error: '正在复查另一段画面，请稍后再试。' });
    reviewing.add(note.id);
    let directory;
    try {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xuzhen-repair-review-'));
      const input = path.join(mediaRoot, path.basename(note.videoUrl));
      const output = path.join(mediaRoot, path.basename(note.repair.output.videoUrl));
      const assessment = await reviewSegment({ input, output, note, directory, runFfmpeg, ask });
      return response.json({ frameNotes: await updateNote(job, note.id, { repair: { ...note.repair, assessment } }) });
    } catch (error) {
      console.warn('片段对照复查暂不可用', error.message.slice(0, 160));
      return response.status(502).json({ error: '未能完成画面复查，原版和候选仍可播放。' });
    } finally {
      reviewing.delete(note.id);
      if (directory) await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  });

  app.post(route + '/:note/repair', async (request, response) => {
    const { job, note } = locate(request);
    const source = note && existingOutput(job, note.videoUrl);
    if (!source) return response.status(404).json({ error: '标注对应的成片已不可用。' });
    if (reviewing.has(note.id)) return response.status(409).json({ error: '画面正在复查。' });
    const method = request.body?.method ?? 'interpolate';
    if (!['interpolate', 'generate'].includes(method)) return response.status(400).json({ error: '请选择可用的修复方式。' });
    if (note.repair) {
      const file = path.join(mediaRoot, path.basename(note.repair.output.videoUrl));
      if (await fs.access(file).then(() => true, () => false)) {
        if ((note.repair.method || 'interpolate') !== method) {
          return response.status(409).json({ error: '此标注已有修复版。可另外添加标注尝试另一种修复方式。' });
        }
        return response.json({ frameNotes: job.frameNotes });
      }
    }
    const frames = filmFrameBounds(job, note.videoUrl);
    const shots = job.storyboard?.shots || [];
    const shot = generatedRepairShot(note.first, note.last, frames, shots);
    if (method === 'generate') {
      if (!shot) return response.status(422).json({ error: `请选中同一动态镜头内的 1–${maxGeneratedFrames} 帧，保留相邻的两帧作为引导。` });
      if (!segmentReady?.() || !generateSegment) return response.status(503).json({ error: 'H3 服务尚未就绪。标注已保存，可稍后生成。' });
    } else if (!canReplaceFilmRange(note.first, note.last, frames, shots)) {
      return response.status(422).json({ error: `请选择同一镜头内 1–${maxInterpolatedFrames} 个连续坏帧，并保留前后参考帧。` });
    }
    if (pending.size) return response.status(409).json({ error: '正在修复另一处画面，请稍后重试。' });
    pending.add(note.id);
    const options = { job, note, source, frames, shot, method };
    if (method === 'generate') {
      const frameNotes = await updateNote(job, note.id, { repairTask: { status: 'running', message: '正在提取前后引导帧' } });
      void renderRepair(options).catch(async error => {
        console.error('片段修复失败', error.message);
        await updateNote(job, note.id, { repairTask: { status: 'failed', message: error.message.slice(0, 180) } });
      });
      return response.status(202).json({ frameNotes });
    }
    try {
      return response.json({ frameNotes: await renderRepair(options) });
    } catch (error) {
      console.error('画面修复失败', error.message);
      return response.status(500).json({ error: '修复未完成，原成片可继续使用。' });
    }
  });
}
