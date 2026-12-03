import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';
import sharp from 'sharp';
import { measureVideoSignals } from '../server/visual-diagnostics.mjs';
import { appearanceCue, matchingSignal, motionCue } from '../protocol/visual-diagnostics.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const modelPath = path.resolve(root, process.env.DIAGNOSTICS_MODEL || '.models/dinov2-small/model.onnx');
const fixture = path.join(root, 'public', 'product-tumbler.png');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xuzhen-diagnostics-'));
const canvas = { create: { width: 320, height: 320, channels: 3, background: '#dededb' } };
const crop = { left: 122, top: 87, width: 91, height: 200 };
const referenceBox = { x: 381, y: 272, width: 284, height: 625 };

try {
  const referencePath = path.join(directory, 'fixture.png');
  await sharp(fixture).resize(320, 320).toFile(referencePath);
  const [cup, replacement] = await Promise.all([
    sharp(referencePath).extract(crop).png().toBuffer(),
    sharp(referencePath).extract({ ...crop, left: 0, top: 0 }).png().toBuffer(),
  ]);
  const locations = [];
  for (let index = 0; index < 44; index += 1) {
    const left = index < 16 ? 50 : index < 28 ? 50 + (index - 15) * 12 : 194;
    const top = 60;
    const visible = index < 36;
    const source = index < 28 ? cup : replacement;
    const frame = sharp(canvas);
    if (visible) frame.composite([{ input: source, left, top }]);
    await frame.png().toFile(path.join(directory, `fixture-${String(index).padStart(2, '0')}.png`));
    locations.push(visible ? {
      presence: 'visible',
      box: { x: Math.round(left / 320 * 1000), y: Math.round(top / 320 * 1000), width: 284, height: 625 },
    } : { presence: 'missing', box: null });
  }
  const videoPath = path.join(directory, 'controlled.mp4');
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-framerate', '8', '-i', path.join(directory, 'fixture-%02d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath,
  ]);
  // Known positions isolate the encoder and frame-difference behavior from GPT localization.
  const locateProduct = (_reference, samples) => ({
    referenceBox,
    samples: samples.map((sample) => locations[Number(path.basename(sample).match(/\d+/)[0])]),
  });
  const { points, appearance } = await measureVideoSignals({ videoPath, referencePath, modelPath, directory, locateProduct });
  const point = (time) => points.find((sample) => sample.time === time);
  const still = point(1);
  const moving = point(2.5);
  const different = point(4);
  const missing = point(5);
  assert.equal(appearance, 'ready');
  assert.ok(still.motion < 0.05);
  assert.ok(moving.motion > motionCue);
  assert.ok(still.similarity > 0.9 && moving.similarity > 0.9);
  assert.ok(different.similarity < appearanceCue);
  assert.equal(missing.similarity, null);
  assert.equal(missing.presence, 'missing');

  assert.equal(matchingSignal({ category: 'motion_clarity', time_seconds: 1 }, points), still);
  assert.equal(matchingSignal({ category: 'product_identity', time_seconds: 4 }, points), different);
  assert.equal(matchingSignal({ category: 'artifact', time_seconds: 4 }, points), null);
  assert.equal(matchingSignal({ category: 'product_identity', time_seconds: 5.5 }, points), null);
  const motionOnly = await measureVideoSignals({ videoPath, directory });
  assert.equal(motionOnly.appearance, 'reference_missing');
  assert.equal(motionOnly.points.find((sample) => sample.time === 2.5).motion, moving.motion);
  console.log(JSON.stringify({ still, moving, different, missing }, null, 2));
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
