import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { inspectShotFile } from '../server/shot-technical.mjs';
import { scanMotion, motionFrameSide } from '../server/shot-motion.mjs';
import { repairFrameArgs } from '../server/frame-notes.mjs';
import { canReplaceFilmRange, validFilmRegion } from '../protocol/film-frame.mjs';

const run = args => promisify(execFile)(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], { maxBuffer: 5 * 1024 * 1024 });

test('frame analysis counts missing frames, finds black frames, and verifies local frame repair', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'shot-cpu-'));
  const expected = { width: 192, height: 108, fps: 24, frames: 48 };
  const region = { x: .25, y: .25, width: .5, height: .5 };
  try {
    const source = path.join(root, 'source.mp4');
    const damaged = path.join(root, 'black.mp4');
    const incomplete = path.join(root, 'missing.mp4');
    const fixed = path.join(root, 'fixed.mp4');
    const partial = path.join(root, 'partial.mp4');
    await run(['-f', 'lavfi', '-i', 'testsrc2=s=192x108:r=24:d=2', '-f', 'lavfi', '-i', 'sine=d=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', source]);
    await run(['-i', source, '-vf', "drawbox=c=black:t=fill:enable='eq(n,22)'", '-c:a', 'copy', damaged]);
    await run(['-i', source, '-vf', "select='not(eq(n,22))'", '-fps_mode', 'passthrough', incomplete]);
    const failed = await inspectShotFile(incomplete, { expected, motion: false });
    assert.equal(failed.status, 'fail');
    assert.ok(failed.defects.some(issue => issue.code === 'frame_count'));
    assert.ok(failed.defects.some(issue => issue.code === 'frame_timing'));
    const report = await inspectShotFile(damaged, { expected });
    assert.equal(report.status, 'pass');
    assert.ok(report.visual.anomalies.some(issue => issue.code === 'black_frames' && Math.abs(issue.start - 22 / 24) < .001));
    await run(repairFrameArgs({ input: damaged, output: fixed, first: 22, width: 192, height: 108 }));
    await run(repairFrameArgs({ input: damaged, output: partial, first: 22, region, width: 192, height: 108 }));
    const repaired = await inspectShotFile(fixed, { expected });
    assert.equal(repaired.status, 'pass');
    assert.ok(!repaired.visual.anomalies.some(issue => issue.code === 'black_frames'));
    assert.equal((await inspectShotFile(partial, { expected, motion: false })).status, 'pass');
    const audio = file => run(['-i', file, '-map', '0:a', '-c:a', 'copy', '-f', 'hash', '-']).then(result => result.stdout);
    assert.equal(await audio(fixed), await audio(damaged));
    assert.equal(canReplaceFilmRange(23, 24, 48, [{ start_seconds: 0, end_seconds: 1 }, { start_seconds: 1, end_seconds: 2 }]), false);
    assert.equal(validFilmRegion({ ...region, x: .6 }), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('four-frame repair keeps the timing, interpolates monotonically, and can be checked in a local window', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'shot-range-'));
  try {
    const source = path.join(root, 'source.mp4');
    const fixed = path.join(root, 'fixed.mp4');
    const partial = path.join(root, 'partial.mp4');
    const expected = { width: 96, height: 64, fps: 24, frames: 24 };
    await run(['-f', 'lavfi', '-i', "color=0x222222:s=96x64:r=24:d=1,drawbox=c=black:t=fill:enable='between(n,8,11)',drawbox=c=0xDDDDDD:t=fill:enable='gte(n,12)'",
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source]);
    const first = 8;
    const last = 11;
    assert.equal(canReplaceFilmRange(first, last, 24, [{ start_seconds: 0, end_seconds: 1 }]), true);
    assert.equal(canReplaceFilmRange(first, last + 1, 24, [{ start_seconds: 0, end_seconds: 1 }]), false);
    await run(repairFrameArgs({ input: source, output: fixed, first, last, width: 96, height: 64 }));
    await run(repairFrameArgs({ input: source, output: partial, first, last, width: 96, height: 64,
      region: { x: .25, y: .25, width: .5, height: .5 } }));
    assert.equal((await inspectShotFile(partial, { expected, motion: false })).status, 'pass');
    const [before, after] = await Promise.all([source, fixed].map(file =>
      inspectShotFile(file, { expected, visualWindow: { first: 6, last: 15 } })));
    assert.equal(after.status, 'pass', JSON.stringify({before,after}));
    assert.ok(before.visual.anomalies.some(issue => issue.code === 'black_frames'));
    assert.ok(!after.visual.anomalies.some(issue => issue.code === 'black_frames'));
    const decode = args => promisify(execFile)(ffmpeg, ['-v', 'error', ...args], { encoding: 'buffer' });
    const pixels = await decode(['-i', fixed, '-vf', 'scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-']);
    const values = [...pixels.stdout.subarray(first - 1, last + 2)];
    assert.equal(values.length, 6);
    assert.ok(values.every((value, index) => !index || value - values[index - 1] > 20), values.join(', '));
    const partialPixels = await decode(['-i', partial, '-vf', 'crop=2:2:0:0,scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-']);
    assert.ok([...partialPixels.stdout.subarray(first, last + 1)].every(value => value < 10));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('synthetic smooth motion, jitter, flicker and low-texture scenes produce distinct evidence', () => {
  const side = motionFrameSide;
  const value = (x, y) => 48 + ((x * 29 + y * 37 + x * y * 13 + (x * x * y) % 163) % 145);
  const data = (offset, brightness = 0, flat = false) => Buffer.from(Array.from({ length: side ** 2 }, (_, index) =>
    (flat ? 110 : value(index % side + offset, Math.floor(index / side))) + brightness));
  const times = Array.from({ length: 10 }, (_, index) => index / 24);
  const scan = callback => scanMotion(times.map((_, index) => callback(index)), times);
  assert.ok(!scan(index => data(index)).anomalies.some(issue => issue.code === 'jitter'));
  assert.ok(scan(index => data(index % 2 ? 2 : 0)).anomalies.some(issue => issue.code === 'jitter'));
  assert.ok(scan(index => data(0, index % 2 ? 24 : 0)).anomalies.some(issue => issue.code === 'flicker'));
  assert.equal(scan(() => data(0, 0, true)).motionCoverage, 0);
  assert.ok(scan(index => data(0, index % 2 ? 24 : 0, true)).anomalies.some(issue => issue.code === 'flicker'));
});
