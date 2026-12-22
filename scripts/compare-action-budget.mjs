import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createPlannerClient } from '../server/planner.mjs';
import { plannerConfig } from '../server/model-config.mjs';
import { h3, makeH3Workflow } from '../server/h3-workflow.mjs';
import { inspectShotFile } from '../server/shot-technical.mjs';

const tasks = {
  speaker: {
    family: 'press', product: '便携音箱', brief: '清楚展示同一颗实体按键被压下，然后回弹。',
    fixed: 'A locked close-up of the reference portable speaker on a clean tabletop. One finger begins above one visible physical button, visibly presses that same button down once, lifts away, and lets the button return to its original height. Keep the button and its edge visible in profile in one continuous shot.',
  },
  dropper: {
    family: 'lift', product: '精华滴管瓶', brief: '清楚展示盖子从瓶口提起，露出随盖一起移动的滴管，结尾盖子与瓶口保持分离。',
    fixed: 'A locked close-up of the upright reference serum bottle on a tabletop. A hand holds the cap while it is still seated on the neck, then lifts the cap slowly and straight up, visibly withdrawing the attached glass pipette. Hold the cap above the clearly visible open neck with an air gap at the end, all in one continuous shot.',
  },
};
const dimensions = { wide: [864, 480], tall: [480, 864] };
const seeds = [32701, 32785];
const steps = h3.profile.steps, frames = h3.profile.frames, fps = 24;
const input = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)));
const root = path.resolve(input.out || 'storage/reports/matched-action-budget');
const comfy = new URL(process.env.COMPARISON_COMFY_URL || 'http://127.0.0.1:18241/');
const cellIds = Object.keys(tasks).flatMap(task => Object.keys(dimensions).map(format => task + '-' + format));
const cells = input.cells ? input.cells.split(',') : cellIds;
const planner = plannerConfig();
const { modelId } = planner;
const { ask } = createPlannerClient(planner);
const promptSchema = {
  type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'], additionalProperties: false,
};
const report = (message) => console.log(new Date().toISOString(), message);
const read = (file) => fs.readFile(file, 'utf8').then(JSON.parse).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
async function save(file, value) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n');
  await fs.rename(temporary, file);
}
async function request(route, init) {
  const response = await fetch(new URL(route, comfy), { signal: AbortSignal.timeout(30_000), ...init });
  if (!response.ok) throw Error('ComfyUI HTTP ' + response.status + ' · ' + route.split('?')[0]);
  return response;
}
async function preparePrompt(directory, asset, task, format, prior) {
  const file = path.join(directory, prior ? 'revised-prompt.json' : 'planned-prompt.json');
  const saved = await read(file);
  if (saved) return saved;
  const start = Date.now();
  const assessment = prior && { status: prior.status, reason: prior.reason, stages: prior.stages.map(({ state, reason }) => ({ state, reason })) };
  const result = await ask({
    system: '你为 MiniMax H3 撰写单镜商品广告的视频提示词。输出简洁的英文画面提示词，按起点、关键动作、结束状态写可拍摄的画面。根据画幅安排动作区域，使用参考商品，保持单一机位和一个连续镜头。禁止旁白、字幕、结果保证和不存在的功能。复拍时依据具体视觉证据改变取景、手的位置或动作节奏；证据不足时改善可见性，不猜测发生过什么。',
    prompt: JSON.stringify({ product: task.product, action: task.brief, framing: format,
      ...(prior && { previousPrompt: prior.prompt, assessment }) }),
    imagePaths: [asset], schema: promptSchema, maxTokens: 500,
  });
  if (!result.prompt?.trim()) throw Error('GPT 提示词为空');
  const planned = { prompt: result.prompt, modelId, elapsedMs: Date.now() - start };
  await save(file, planned);
  return planned;
}
async function render({ directory, key, cell, profile, upload, assetHash, prompt, seed }) {
  const file = path.join(directory, key + '.mp4');
  const info = path.join(directory, key + '.json');
  const manifest = { prompt, seed, profile, assetHash, h3, backend: comfy.host };
  const saved = await read(info);
  if (saved && JSON.stringify(saved.manifest) !== JSON.stringify(manifest)) throw Error('实验配置改变，请使用不同输出目录');
  if (saved?.technical?.status === 'pass') {
    await fs.access(file);
    return saved;
  }
  let attempt = saved;
  if (!attempt) {
    const workflow = makeH3Workflow({ jobId: 'budget-' + cell + '-' + key + '-' + randomUUID().slice(0, 6),
      prompt, seed, uploadedImage: await upload(), ...profile });
    const started = Date.now();
    const response = await request('prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow }) });
    const { prompt_id: id } = await response.json();
    if (!id) throw Error('ComfyUI 未返回任务编号');
    attempt = { manifest, id, started };
    await save(info, attempt);
    report(cell + '/' + key + ' 已入队 ' + id);
  }
  for (let count = 0; count < 360; count++) {
    const history = await request('history/' + attempt.id).then(res => res.json());
    const item = history[attempt.id];
    if (item) {
      if (item.status?.status_str !== 'success') throw Error(cell + '/' + key + ' ComfyUI 渲染失败，保留任务编号排查');
      const files = Object.values(item.outputs?.['12'] || {}).flat();
      const video = files.find(part => part.filename?.endsWith('.mp4'));
      if (!video) throw Error('ComfyUI 未返回 MP4');
      const media = await request('view?' + new URLSearchParams({ filename: video.filename, subfolder: video.subfolder, type: video.type }));
      await fs.writeFile(file, Buffer.from(await media.arrayBuffer()));
      const execution = item.status.messages || [];
      const start = execution.find(([name]) => name === 'execution_start')?.[1]?.timestamp;
      const end = execution.find(([name]) => name === 'execution_success')?.[1]?.timestamp;
      const result = { ...attempt, elapsedMs: Date.now() - attempt.started, renderMs: end - start || null,
        technical: await inspectShotFile(file, { expected: profile, motion: false }) };
      await save(info, result);
      report(cell + '/' + key + ' ' + result.technical.status + ' ' + result.elapsedMs + 'ms');
      if (result.technical.status !== 'pass') throw Error(cell + '/' + key + ' 技术检查未通过');
      return result;
    }
    await delay(3000);
  }
  throw Error('等待 ComfyUI 超时，原任务编号已保留');
}

async function runCell(cell) {
  const [taskName, format] = cell.split('-');
  const task = tasks[taskName];
  const [width, height] = dimensions[format];
  const profile = { width, height, steps, frames, fps };
  const asset = input[taskName];
  if (!asset) throw Error('请通过 --' + taskName + '=/path/image.png 指定商品参考图');
  const image = await fs.readFile(asset);
  const assetHash = createHash('sha256').update(image).digest('hex');
  const directory = path.join(root, cell);
  await fs.mkdir(directory, { recursive: true });
  let uploaded;
  const upload = () => uploaded ??= (async () => {
    const form = new FormData();
    form.append('image', new Blob([image]), 'budget-' + assetHash.slice(0, 12) + path.extname(asset));
    form.append('overwrite', 'true');
    const { name } = await request('upload/image', { method: 'POST', body: form }).then(res => res.json());
    if (!name) throw Error('参考图上传失败');
    return { name };
  })();
  const take = (key, prompt, seed) => render({ directory, key, cell, profile, upload, assetHash, prompt, seed });
  const planned = preparePrompt(directory, asset, task, format).then(value => ({ value }), error => ({ error }));
  await take('fixed-1', task.fixed, seeds[0]);
  await take('fixed-2', task.fixed, seeds[1]);
  const plan = await planned;
  if (plan.error) throw plan.error;
  await take('plan-1', plan.value.prompt, seeds[0]);
  await take('plan-2', plan.value.prompt, seeds[1]);
  if (input.phase === 'initial') return;
  const { assessBudgetCell } = await import('./lib/action-budget-review.mjs');
  await assessBudgetCell({ directory, cell, task, format, profile, ask, modelId, take, seeds,
    revise: prior => preparePrompt(directory, asset, task, format, { ...prior, prompt: plan.value.prompt }) });
}

if (!cells.every(cell => cellIds.includes(cell)) || new Set(cells).size !== cells.length) throw Error('实验分组无效');
for (const cell of cells) await runCell(cell);
