import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import { trackSubject } from './shot-tracking.mjs';

const run = promisify(execFile);
const sampleFps = 8;
const sampleStep = 4;
const maxSeconds = 16;
const frameSide = 320;
const side = 224;
const mean = [0.485, 0.456, 0.406];
const deviation = [0.229, 0.224, 0.225];

export const diagnosticsVersion = 'dinov2-frame-difference-track-v4';
const modelSessions = new Map();

function encoder(modelPath) {
  if (!modelSessions.has(modelPath)) {
    const promise = import('onnxruntime-node').then(async ({ InferenceSession, Tensor }) => ({
      session: await InferenceSession.create(modelPath, { executionProviders: ['cpu'], intraOpNumThreads: 2 }),
      Tensor,
    }));
    modelSessions.set(modelPath, promise);
    promise.catch(() => modelSessions.delete(modelPath));
  }
  return modelSessions.get(modelPath);
}

async function productFeature({ session, Tensor }, file, box) {
  const { width, height } = await sharp(file).metadata();
  const left = Math.floor(box.x * width / 1000);
  const top = Math.floor(box.y * height / 1000);
  const right = Math.ceil((box.x + box.width) * width / 1000);
  const bottom = Math.ceil((box.y + box.height) * height / 1000);
  if (right - left < 12 || bottom - top < 12) return null;
  // Keep the product's aspect and retain all of the visible crop, including the lid and base.
  const pixels = await sharp(file).extract({ left, top, width: right - left, height: bottom - top })
    .flatten({ background: '#7c7468' }).resize(side, side, { fit: 'contain', background: '#7c7468' })
    .toColourspace('srgb').removeAlpha().raw().toBuffer();
  const area = side * side;
  const values = new Float32Array(area * 3);
  for (let channel = 0; channel < 3; channel++) {
    for (let index = 0; index < area; index++) {
      values[channel * area + index] = (pixels[index * 3 + channel] / 255 - mean[channel]) / deviation[channel];
    }
  }
  const { last_hidden_state: result } = await session.run({ pixel_values: new Tensor('float32', values, [1, 3, side, side]) });
  return result.data.slice(0, result.dims.at(-1));
}

function cosine(left, right) {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index++) {
    dot += left[index] * right[index];
    leftNorm += left[index] ** 2;
    rightNorm += right[index] ** 2;
  }
  const score = dot / Math.sqrt(leftNorm * rightNorm);
  return Number.isFinite(score) ? Math.round(score * 1000) / 1000 : null;
}

function checkedBox(box) {
  if (!box) return null;
  const { x, y, width, height } = box;
  return [x, y, width, height].every(Number.isInteger) && x >= 0 && y >= 0 && width > 0 && height > 0
    && x + width <= 1000 && y + height <= 1000 ? { x, y, width, height } : null;
}

export async function measureVideoSignals({ videoPath, referencePath, modelPath, directory, locateProduct, tracker, goal }) {
  const rawFile = path.join(directory, 'video.rgb');
  const args = [
    '-hide_banner', '-nostats', '-y', '-i', videoPath, '-t', String(maxSeconds),
    '-map', '0:v:0', '-vf', `fps=${sampleFps}:round=up,scale=${frameSide}:${frameSide}:force_original_aspect_ratio=decrease,pad=${frameSide}:${frameSide}:(ow-iw)/2:(oh-ih)/2`,
    '-an', '-pix_fmt', 'rgb24', '-f', 'rawvideo', rawFile,
  ];
  const { stderr } = await run(ffmpeg, args, { timeout: 30_000 });
  const bytes = await fs.readFile(rawFile);
  const rawSize = frameSide ** 2 * 3;
  const count = Math.floor(bytes.length / rawSize);
  if (count < 2) throw new Error('镜头过短或素材无法读取。');
  const durationParts = stderr.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const mediaDuration = durationParts && Number(durationParts[1]) * 3600 + Number(durationParts[2]) * 60 + Number(durationParts[3]);
  const duration = mediaDuration ? Math.min(mediaDuration, maxSeconds) : count / sampleFps;
  const frames = Array.from({ length: count }, (_, index) => bytes.subarray(index * rawSize, (index + 1) * rawSize));
  const differences = frames.slice(1).map((current, index) => {
    const previous = frames[index];
    let sum = 0;
    for (let pixel = 0; pixel < rawSize; pixel++) sum += Math.abs(current[pixel] - previous[pixel]);
    return sum / (255 * rawSize);
  });
  const indices = frames.map((_, index) => index).filter((index) => index % sampleStep === 0 || index === count - 1);
  const points = indices.map((index, sample) => {
    const first = indices[sample - 1] ?? 0;
    const range = differences.slice(first, index);
    const motion = range.length ? Math.round(10000 * range.reduce((sum, value) => sum + value, 0) / range.length) / 100 : null;
    return { time: Math.min(index / sampleFps, duration), motion, similarity: null, presence: 'uncertain' };
  });

  if (!referencePath || !modelPath) {
    return { version: diagnosticsVersion, duration, points, appearance: referencePath ? 'model_missing' : 'reference_missing' };
  }
  try {
    const normalizedReference = path.join(directory, 'reference.png');
    await sharp(referencePath).rotate().resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true }).png().toFile(normalizedReference);
    const session = await encoder(modelPath);
    const files = await Promise.all(indices.map(async (index) => {
      const file = path.join(directory, `sample-${index}.jpg`);
      await sharp(frames[index], { raw: { width: frameSide, height: frameSide, channels: 3 } }).jpeg({ quality: 90 }).toFile(file);
      return file;
    }));
    const { referenceBox, samples } = await locateProduct(normalizedReference, files);
    const box = checkedBox(referenceBox);
    const template = box && await productFeature(session, normalizedReference, box);
    if (!template || !Array.isArray(samples) || samples.length !== points.length) throw new Error('商品位置未能可靠定位。');
    let shotAnchor;
    for (const [index, point] of points.entries()) {
      const sample = samples[index];
      const productBox = checkedBox(sample?.box);
      if (sample?.presence === 'missing') point.presence = 'missing';
      else if (sample?.presence === 'visible' && productBox) {
        const vector = await productFeature(session, files[index], productBox);
        if (vector) {
          point.presence = 'visible';
          point.similarity = cosine(template, vector);
          shotAnchor ??= vector;
          point.shotSimilarity = cosine(shotAnchor, vector);
        }
      }
    }
    const appearance = points.some((point) => point.presence !== 'uncertain') ? 'ready' : 'unclear';
    const track = tracker?.python && await trackSubject({
      config: tracker, directory, raw: rawFile, side: frameSide, fps: sampleFps, indices,
      samples: points.map((_, index) => ({ ...samples[index], box: checkedBox(samples[index]?.box) })), points, goal,
    });
    return { version: diagnosticsVersion, duration, points, appearance, ...(track && { track }) };
  } catch (error) {
    console.warn('商品相似度暂不可用', String(error.message).slice(0, 240));
    return { version: diagnosticsVersion, duration, points, appearance: 'unavailable' };
  }
}
