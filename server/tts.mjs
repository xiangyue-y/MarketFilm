import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.TTS_PYTHON || path.join(project, '.models/tts-venv/bin/python');
const engines = {
  ming: { label: 'Ming-3.0 · MLX', id: 'ming-3.0-tts-0.5b-bf16', model: process.env.TTS_MING_MODEL_PATH || path.join(project, '.models/ming-tts-evaluation'), files: ['tokenizer.json'] },
  vox: { label: 'VoxCPM2 · MLX', id: 'voxcpm2-8bit', model: process.env.TTS_VOX_MODEL_PATH || path.join(project, '.models/voxcpm2-evaluation'), files: ['tokenizer.json'] },
  qwen: { label: 'Qwen3-TTS 1.7B · MLX', id: 'qwen3-tts-1.7b-customvoice-8bit', model: process.env.TTS_MODEL_PATH || path.join(project, '.models/qwen3-tts'), files: ['speech_tokenizer/model.safetensors'] },
};
export const voicePresets = { campaign: '明亮女声 · 活力广告', cinema: '低沉男声 · 品牌短片', ming: '日常讲述 · Ming-3.0', vox: '轻声讲述 · VoxCPM2', serena: '温柔女声', vivian: '明亮女声', uncle_fu: '沉稳男声' };
const engineKey = (voice) => ['campaign', 'cinema', 'vox'].includes(voice) ? 'vox' : voice === 'ming' ? 'ming' : 'qwen';
export const narrationEngine = (voice) => engines[engineKey(voice)];
export function voiceInstalled(voice) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || !Object.hasOwn(voicePresets, voice) || !existsSync(python)) return false;
  const { model, files } = narrationEngine(voice);
  return ['model.safetensors', 'config.json', ...files].every((file) => existsSync(path.join(model, file)));
}
export function defaultNarrationVoice() {
  const requested = process.env.TTS_VOICE;
  if (requested && Object.hasOwn(voicePresets, requested)) return requested;
  return ['campaign', 'ming'].find(voiceInstalled) || 'serena';
}
const readingStyle = '用清晰自然的普通话念广告旁白。像在给朋友介绍好物，语气亲切，节奏利落，停顿简短，不要拖长句尾。';
const compactReading = '用普通话只念原文一遍。像广告收尾一样自然利落，短句一口气读完，句尾干净。';

// Keep recent takes in memory so a preview and its export share the exact recording.
const takes = new Map();
let worker;
let activeEngine;
let startup;
let running;
let waiting = 0;
let sequence = 0;
let queue = Promise.resolve();
let failure;

export function narrationStatus() {
  const voice = defaultNarrationVoice();
  const voices = Object.fromEntries(Object.entries(voicePresets).filter(([id]) => voiceInstalled(id)));
  const available = Object.hasOwn(voices, voice);
  return { provider: narrationEngine(voice).label, voice, voices, available, ready: Boolean(worker && !startup), status: failure ? 'error' : startup ? 'loading' : worker ? 'ready' : available ? 'standby' : 'missing' };
}

async function start(voice) {
  if (startup) return startup;
  if (!voiceInstalled(voice)) throw new Error('所选配音音色暂不可用。');
  const engine = engineKey(voice);
  if (worker && activeEngine !== engine) {
    const previous = worker;
    const stopped = once(previous, 'exit');
    worker = undefined;
    previous.kill('SIGKILL');
    await stopped;
  }
  if (worker) return Promise.resolve();
  failure = undefined;
  const { model, label } = narrationEngine(voice);
  const child = spawn(python, ['-u', fileURLToPath(new URL('./tts-worker.py', import.meta.url)), model, engine], {
    env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', TOKENIZERS_PARALLELISM: 'false' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  worker = child;
  activeEngine = engine;
  const lines = createInterface({ input: child.stdout });
  let stderr = '';
  child.stderr.on('data', (data) => { stderr = (stderr + data).slice(-1800); });
  startup = new Promise((resolve, reject) => {
    const failed = (message) => {
      if (worker !== child) return;
      clearTimeout(timer);
      worker = undefined;
      startup = undefined;
      failure = new Error(message);
      running?.finish(failure);
      reject(failure);
      if (stderr) console.error(label, stderr.trim());
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => failed('配音服务启动超时。'), 90_000);
    child.once('error', () => failed('无法启动配音服务。'));
    child.once('exit', () => failed('配音服务已中断，请重试。'));
    child.stdin.on('error', () => failed('配音服务无法接收请求。'));
    lines.on('line', (line) => {
      let result;
      try { result = JSON.parse(line); } catch { return; }
      if (result.ready) {
        clearTimeout(timer);
        startup = undefined;
        resolve();
      } else if (running && result.id === running.id) {
        if (result.error) console.error(label, result.error);
        running.finish(result.ok ? null : new Error('配音生成失败，请精简文案后重试。'));
      }
    });
  });
  return startup;
}

export function synthesizeSpeech(text, output, voice = defaultNarrationVoice(), { compact = false, delivery } = {}) {
  if (!Object.hasOwn(voicePresets, voice)) return Promise.reject(new Error('不支持这个配音音色。'));
  if (waiting >= 12) return Promise.reject(new Error('配音队列繁忙，请稍后重试。'));
  waiting++;
  const work = queue.then(async () => {
    const key = JSON.stringify([voice, text, delivery, compact]);
    if (takes.has(key)) return fs.writeFile(output, takes.get(key));
    await start(voice);
    await new Promise((resolve, reject) => {
      const id = ++sequence;
      const child = worker;
      if (!child || !child.stdin.writable) return reject(new Error('配音服务已中断，请重试。'));
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, 90_000);
      function finish(error) {
        clearTimeout(timer);
        if (running?.id === id) running = undefined;
        if (timedOut) reject(new Error('配音超时，请稍后重试。'));
        else if (error) reject(error);
        else resolve();
      }
      running = { id, finish };
      const spokenText = compact && !/[。！？.!?…]$/u.test(text) ? text + '。' : text;
      child.stdin.write(`${JSON.stringify({ id, text: spokenText, output, voice, style: compact ? compactReading : readingStyle, compact, delivery })}\n`);
    });
    const bytes = await fs.readFile(output);
    if (bytes.length <= 2_000_000) {
      if (takes.size >= 24) takes.delete(takes.keys().next().value);
      takes.set(key, bytes);
    }
  }).finally(() => { waiting--; });
  queue = work.catch(() => {});
  return work;
}

export function stopNarration() { worker?.kill('SIGTERM'); }
