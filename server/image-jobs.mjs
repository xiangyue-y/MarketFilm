import { normalizeFrameContext } from '../protocol/opening-frame.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { backgroundModel, editSize, imageLoaders, imageModel, imageSizes, makeImageWorkflow } from './image-workflow.mjs';

const validId = (id) => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
const inflight = (job) => ['queued', 'running'].includes(job.status);
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function checkedRegion(region) {
  if (region == null) return null;
  const { x, y, width, height } = region;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width < 0.04 || height < 0.04 || x + width > 1.000001 || y + height > 1.000001) {
    throw new Error('局部改图需要在画布内选择一个有效区域。');
  }
  return { x, y, width, height };
}

export async function preserveOutsideRegion(source, result, region, protect = false) {
  const { width, height } = await sharp(source).metadata();
  const left = Math.min(width - 1, Math.round(region.x * width));
  const top = Math.min(height - 1, Math.round(region.y * height));
  const right = Math.max(left + 1, Math.min(width, Math.round((region.x + region.width) * width)));
  const bottom = Math.max(top + 1, Math.min(height, Math.round((region.y + region.height) * height)));
  const original = await sharp(source).toColourspace('srgb').ensureAlpha().raw().toBuffer();
  const generated = await sharp(result).resize(width, height, { fit: 'fill' }).toColourspace('srgb').ensureAlpha().raw().toBuffer();
  const feather = Math.min(16, Math.max(1, Math.round(Math.min(right - left, bottom - top) / 12)));
  const startX = protect ? 0 : left;
  const startY = protect ? 0 : top;
  const endX = protect ? width : right;
  const endY = protect ? height : bottom;
  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      const distance = Math.min(x - left, y - top, right - 1 - x, bottom - 1 - y);
      const opacity = Math.min(1, (protect ? -distance : distance) / feather);
      if (opacity <= 0) continue;
      const index = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel++) {
        const offset = index + channel;
        original[offset] = Math.round(original[offset] * (1 - opacity) + generated[offset] * opacity);
      }
    }
  }
  return sharp(original, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

export async function restoreProduct(source, result, mask) {
  const { width, height } = await sharp(source).metadata();
  const size = { width, height, fit: 'fill' };
  const [original, generated, visibility] = await Promise.all([
    sharp(source).toColourspace('srgb').ensureAlpha().raw().toBuffer(),
    sharp(result).resize(size).toColourspace('srgb').ensureAlpha().raw().toBuffer(),
    sharp(mask).resize(size).greyscale().raw().toBuffer(),
  ]);
  let covered = 0;
  for (let pixel = 0; pixel < visibility.length; pixel++) {
    const index = pixel * 4;
    const confidence = visibility[pixel] / 255;
    if (confidence > 0.5) covered++;
    const opacity = Math.max(0, Math.min(1, (confidence - 0.1) / 0.8)) * original[index + 3] / 255;
    for (let channel = 0; channel < 3; channel++) {
      generated[index + channel] = Math.round(original[index + channel] * opacity + generated[index + channel] * (1 - opacity));
    }
  }
  const fraction = covered / (width * height);
  if (fraction < 0.01 || fraction > 0.93) throw new Error('未能分离出合适的商品轮廓，可尝试选区保护或更换原图。');
  return sharp(generated, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

export async function mountImageJobs(app, { directory, assets, sampleImage, comfyUrl, connect, translate, planOpeningFrame, reviewOpeningFrame }) {
  await fs.mkdir(directory, { recursive: true });
  const jobs = new Map();
  const queue = [];
  const pendingReviews = new Map();
  let active = false;
  const address = process.env.IMAGE_COMFY_URL?.trim();
  const endpoint = address ? URL.parse(address.replace(/\/?$/, '/')) : null;
  if (address && (!endpoint || !['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash)) {
    throw new Error('IMAGE_COMFY_URL 必须是 HTTP(S) 服务地址，且不包含凭据、查询参数或片段。');
  }
  const url = (route) => endpoint ? new URL(route, endpoint) : comfyUrl(route);

  async function call(route, options, timeout = 10_000) {
    const response = await fetch(url(route), { ...options, signal: AbortSignal.timeout(timeout) });
    if (!response.ok) {
      const details = route === 'prompt' ? await response.json().catch(() => null) : null;
      const reason = details?.error?.message || Object.values(details?.node_errors || {})[0]?.errors?.[0]?.message;
      throw new Error(reason
        ? `图像工作流未通过服务校验。${String(reason).slice(0, 180)}`
        : `图像服务请求失败（${route.split(/[/?]/)[0]}，HTTP ${response.status}）。`);
    }
    return response;
  }

  async function save(job) {
    const file = path.join(directory, `${job.id}.json`);
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify(job));
      await fs.rename(tmp, file);
    } finally {
      await fs.rm(tmp, { force: true });
    }
  }

  for (const file of await fs.readdir(directory)) {
    if (!file.endsWith('.json') || !validId(file.slice(0, -5))) continue;
    try {
      const job = JSON.parse(await fs.readFile(path.join(directory, file), 'utf8'));
      if (`${job.id}.json` !== file) continue;
      if (inflight(job)) {
        Object.assign(job, { status: 'failed', message: '制作中断，可使用原指令重试。' });
        await save(job);
      }
      jobs.set(job.id, job);
    } catch (error) {
      console.error('无法读取图像任务', file, error.message);
    }
  }

  async function verifyModel(withBackground) {
    if (!endpoint) await connect();
    const missing = await Promise.all(Object.entries(imageLoaders).map(async ([node, [field, filename]]) => {
      const info = await (await call(`object_info/${node}`)).json();
      return info[node]?.input?.required?.[field]?.[0]?.includes(filename) ? null : filename;
    }));
    if (missing.some(Boolean)) throw new Error(`图像模型文件缺失：${missing.filter(Boolean).join('、')}。`);
    if (withBackground) {
      const info = await (await call('object_info/LoadBackgroundRemovalModel')).json();
      const values = info.LoadBackgroundRemovalModel?.input?.required?.bg_removal_name;
      if (!(values?.[1]?.options || values?.[0])?.includes?.(backgroundModel)) {
        throw new Error('自动保护商品需要安装 BiRefNet。也可以使用手动选区。');
      }
    }
  }

  async function run(job) {
    job.status = 'running';
    job.message = '正在检查图像模型…';
    await save(job);
    await verifyModel(job.background);
    const source = job.sourceId ? assets.imagePath(job.sourceId) : null;
    const [width, height] = job.format === 'source' ? editSize(job.sourceWidth, job.sourceHeight) : imageSizes[job.format];
    async function uploadInput(file, size, role) {
      const bytes = await sharp(file).resize(...size, { fit: 'fill' }).flatten({ background: '#ffffff' }).png().toBuffer();
      const form = new FormData();
      form.append('image', new Blob([bytes], { type: 'image/png' }), `${job.id}-${role}.png`);
      const uploaded = await (await call('upload/image', { method: 'POST', body: form }, 30_000)).json();
      if (!uploaded.name) throw new Error('图像服务未接收参考图。');
      return uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name;
    }
    const input = source ? await uploadInput(source, editSize(job.sourceWidth, job.sourceHeight), 'source') : null;
    const continuityPath = job.continuityId ? assets.imagePath(job.continuityId) : null;
    let continuityInput;

    let prompt = job.prompt;
    if (job.mode === 'storyboard') {
      job.message = '正在把镜头动作转成首帧构图…';
      const opening = await planOpeningFrame(job, source, continuityPath);
      prompt = opening.prompt;
      if (continuityPath && opening.crop) {
        const previous = sharp(continuityPath);
        const { width: previousWidth, height: previousHeight } = await previous.metadata();
        const { x, y, width: cropWidth, height: cropHeight } = opening.crop;
        const left = Math.floor(x * previousWidth / 1000);
        const top = Math.floor(y * previousHeight / 1000);
        const width = Math.min(previousWidth - left, Math.round(cropWidth * previousWidth / 1000));
        const height = Math.min(previousHeight - top, Math.round(cropHeight * previousHeight / 1000));
        if (width >= 48 && height >= 48) {
          const person = await previous.extract({ left, top, width, height }).png().toBuffer();
          continuityInput = await uploadInput(person, editSize(width, height), 'wardrobe');
          job.continuityCrop = opening.crop;
          prompt = `Use the first reference for the product design and the cropped second reference for the person's face, hair and clothes. Render the shot described here: ${prompt}`;
        }
      }
      if (!continuityInput) prompt = `Match the reference subject exactly. Follow the new viewpoint, staging and framing below. ${prompt}`;
    } else if (/\p{Script=Han}/u.test(prompt)) {
      job.message = '正在整理中文图像指令…';
      try { prompt = await translate(prompt, job.mode); }
      catch { job.translationSkipped = true; }
    }
    if (job.region) {
      prompt += job.protect
        ? ' Keep the foreground product and its position unchanged. Make the requested changes around it.'
        : ' Make the requested local change and retain the original camera and object positions.';
    }
    if (job.background) {
      prompt = `Replace the background of this product photograph. ${prompt} Keep the original product, camera, placement, scale and silhouette. The new surface begins at the original contact point and has a natural shadow. Add no other products, writing or logos.`;
    }
    job.effectivePrompt = prompt;
    job.message = '已提交图像模型，正在等待出图…';
    const workflow = makeImageWorkflow({ prompt, width, height, seed: job.seed, count: job.count, input, continuityInput, prefix: `ad-studio/${job.id}`, background: job.background });
    const pending = await (await call('prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow }) }, 20_000)).json();
    if (!pending.prompt_id) throw new Error('图像服务没有返回任务编号。');
    job.comfyPromptId = pending.prompt_id;
    await save(job);

    const deadline = Date.now() + 15 * 60 * 1000;
    while (Date.now() < deadline) {
      let history;
      try { history = await (await call(`history/${pending.prompt_id}`)).json(); }
      catch (error) {
        if (!error.cause && error.name !== 'TimeoutError') throw error;
        job.message = '连接暂时中断，正在等待图像服务恢复…';
        await wait(3600);
        continue;
      }
      const item = history[pending.prompt_id];
      if (!item) { await wait(1600); continue; }
      if (item.status?.status_str !== 'success') {
        const error = item.status?.messages?.find(([type]) => type === 'execution_error')?.[1];
        throw new Error(`图像工作流失败。${String(error?.exception_message || '').trim().slice(0, 180)}`);
      }
      const images = item.outputs?.['13']?.images || [];
      if (images.length !== job.count) throw new Error('图像服务返回的候选数量不完整。');
      job.message = '正在保存候选图…';
      const readImage = async (image) => {
        const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder || '', type: image.type || 'output' });
        return Buffer.from(await (await call(`view?${query}`, {}, 30_000)).arrayBuffer());
      };
      const maskFile = item.outputs?.['21']?.images?.[0];
      if (job.background && !maskFile) throw new Error('图像服务未返回商品轮廓。');
      const mask = maskFile ? await readImage(maskFile) : null;
      const candidates = [];
      for (const image of images) {
        const result = await readImage(image);
        const pixels = mask ? await restoreProduct(source, result, mask)
          : job.region ? await preserveOutsideRegion(source, result, job.region, job.protect) : result;
        const label = job.mode === 'storyboard' ? `分镜首帧 · ${job.shotLabel}`
          : `${job.mode === 'edit' ? '改图' : '生成图'} · ${job.prompt.slice(0, 20)}`;
        const { asset } = await assets.save(pixels, label, { mode: job.mode, sourceId: job.sourceId, rootId: job.rootId, jobId: job.id });
        candidates.push(asset);
      }
      Object.assign(job, { status: 'completed', message: '候选图已保存。', candidates });
      return;
    }
    throw new Error('等待图像生成超时，请在图像服务空闲后重试。');
  }

  async function drain() {
    if (active || !queue.length) return;
    active = true;
    try {
      while (queue.length) {
        const job = queue.shift();
        const started = Date.now();
        try { await run(job); }
        catch (error) {
          Object.assign(job, { status: 'failed', message: error.cause ? '暂时无法连接图像服务，请检查服务后重试。' : error.message });
        }
        job.elapsedMs = Date.now() - started;
        job.finishedAt = new Date().toISOString();
        await save(job).catch((error) => console.error('无法保存图像任务', job.id, error.message));
      }
    } finally {
      active = false;
    }
  }

  app.get('/api/image-jobs', (_request, response) => {
    response.json({ jobs: [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
  });

  app.get('/api/image-jobs/:id', (request, response) => {
    const job = jobs.get(request.params.id);
    if (!job) return response.status(404).json({ error: '图像任务不存在。' });
    return response.set('Cache-Control', 'no-store').json({ job });
  });

  app.post('/api/image-jobs/:id/review', async (request, response) => {
    const job = jobs.get(request.params.id);
    const candidate = job?.candidates?.find((asset) => asset.id === request.body?.assetId);
    if (job?.mode !== 'storyboard' || job.status !== 'completed' || !candidate) {
      return response.status(404).json({ error: '没有可检查的分镜首帧。' });
    }
    if (job.frameReviews?.[candidate.id]) return response.json({ review: job.frameReviews[candidate.id] });
    const key = job.id + ':' + candidate.id;
    let work = pendingReviews.get(key);
    if (!work) {
      work = reviewOpeningFrame({ source: assets.imagePath(job.sourceId), frame: assets.imagePath(candidate.id), prompt: job.prompt, feedback: job.feedback, context:job.context, format:job.format })
        .then(async (review) => {
          job.frameReviews = { ...job.frameReviews, [candidate.id]: review };
          await save(job);
          return review;
        }).finally(() => pendingReviews.delete(key));
      pendingReviews.set(key, work);
    }
    try { return response.json({ review: await work }); }
    catch { return response.status(502).json({ error: '暂时无法核对首帧，请直接检查商品和动作起点，或稍后重试。' }); }
  });

  app.post('/api/image-jobs', async (request, response) => {
    try {
      const { mode, sourceId, region: inputRegion, count, format, protect, background, shotLabel, feedback, continuityId } = request.body || {};
      const prompt = typeof request.body?.prompt === 'string' ? request.body.prompt.trim() : '';
      if (!['generate', 'edit', 'storyboard'].includes(mode) || !prompt || prompt.length > 1500 || ![1, 2].includes(count)) {
        throw new Error('请选择制作方式，填写 1–1500 字的指令，并选择生成 1 或 2 张图。');
      }
      const storyboard = mode === 'storyboard';
      if (storyboard && (!Object.hasOwn(imageSizes, format) || count !== 1 || inputRegion != null || protect || background
        || typeof shotLabel !== 'string' || !shotLabel.trim() || shotLabel.length > 24
        || (feedback != null && (typeof feedback !== 'string' || feedback.length > 160)))) {
        throw new Error('首帧需要有效的分镜名称、画幅和修改要求。');
      }
      const isEdit = mode === 'edit' || storyboard;
      const region = checkedRegion(inputRegion);
      if (typeof format !== 'string' || (isEdit ? (format !== 'source' && !Object.hasOwn(imageSizes, format)) : (sourceId || !Object.hasOwn(imageSizes, format)))) {
        throw new Error('图像画幅或原图选择无效。');
      }
      if (background === true && (!isEdit || format !== 'source' || region)) throw new Error('自动保护商品需要沿用原图画幅。');
      if ((protect === true && !region) || (region && (!isEdit || format !== 'source'))) throw new Error('局部改图沿用原图画幅。');
      if (queue.length >= 8) return response.status(429).json({ error: '图像制作队列已满，请稍后提交。' });
      const source = isEdit && (sourceId === 'sample'
        ? (await assets.save(await fs.readFile(sampleImage), '示例图 · 北屿随行杯')).asset
        : await assets.load(sourceId));
      if (isEdit && !source) throw new Error('请先选择要修改的原图。');
      const continuity = storyboard && continuityId ? await assets.load(continuityId) : null;
      if (storyboard && continuityId && !continuity) throw new Error('上一镜确认图不存在，请重新选择。');
      const job = {
        id: crypto.randomUUID(), mode, prompt, format, count, region, protect: Boolean(region && protect === true), background: background === true, model: imageModel.name,
        ...(storyboard && { context:normalizeFrameContext(request.body.context), shotLabel: shotLabel.trim(), feedback: feedback?.trim(), continuityId: continuity?.id }),
        sourceId: source?.id, sourceWidth: source?.width, sourceHeight: source?.height,
        rootId: source ? source.generation?.rootId || source.id : undefined,
        seed: crypto.randomInt(1, 2_147_483_646), status: 'queued', message: '等待图像制作…', createdAt: new Date().toISOString(),
      };
      await save(job);
      jobs.set(job.id, job);
      queue.push(job);
      void drain();
      return response.status(202).json({ job });
    } catch (error) {
      return response.status(400).json({ error: error.message });
    }
  });
  return { byCandidate: (assetId) => [...jobs.values()].find((job) =>
    job.mode === 'storyboard' && job.candidates?.some((item) => item.id === assetId)) };
}
