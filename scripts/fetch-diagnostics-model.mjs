import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const source = 'https://huggingface.co/onnx-community/dinov2-small-ONNX/resolve/08c606e3123472a388efa59181b677d428f69bbd/onnx/model_quantized.onnx';
const sha256 = '7cfc69bd1874d20b9dbecdab057f21aeac7b90c2f560bd0fb66af86c78024f62';
const root = fileURLToPath(new URL('..', import.meta.url));
const target = path.resolve(root, process.argv[2] || process.env.DIAGNOSTICS_MODEL || '.models/dinov2-small/model.onnx');

async function hash(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

async function install() {
  const current = await hash(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (current === sha256) {
    console.log(`DINOv2 权重已通过 SHA-256 校验 · ${target}`);
    return;
  }
  if (current && !process.argv[2]) throw new Error('现有权重校验不匹配。请提供新的目标路径，或先移走旧文件。');
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    const response = await fetch(source, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok || !response.body) throw new Error(`权重下载失败（HTTP ${response.status}）。`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary, { flags: 'wx' }));
    if (await hash(temporary) !== sha256) throw new Error('下载的权重 SHA-256 校验未通过。');
    await fs.rename(temporary, target);
    console.log(`DINOv2 权重已安装并通过校验 · ${target}`);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

try { await install(); }
catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
