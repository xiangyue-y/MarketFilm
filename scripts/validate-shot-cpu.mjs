import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { inspectShotFile } from '../server/shot-technical.mjs';

const root = path.resolve(process.argv[2] || 'storage');
const samples = new Map();
for (const file of (await readdir(path.join(root, 'jobs'))).sort()) {
  if (!file.endsWith('.json')) continue;
  const job = JSON.parse(await readFile(path.join(root, 'jobs', file), 'utf8'));
  if (!job.profile?.frames || !job.product?.name || samples.has(job.product.name)) continue;
  for (const attempt of job.attempts || []) {
    if (!attempt.videoUrl || attempt.reused || attempt.error) continue;
    const source = path.join(root, 'media', path.basename(attempt.videoUrl));
    if (!await access(source).then(() => true, () => false)) continue;
    const { width, height, fps = 24, frames } = job.profile;
    samples.set(job.product.name, { source, expected: { width, height, fps, frames } });
    break;
  }
}
if (!samples.size) throw Error('没有可用于验证的镜头原片。');

const run = args => promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args]);
const folder = await mkdtemp(path.join(os.tmpdir(), 'shot-cpu-validation-'));
const counts = {};
try {
  for (const [name, { source, expected }] of [...samples].slice(0, 12)) {
    const center = Math.floor(expected.frames / 3);
    const freezeFrames = Math.ceil(expected.fps);
    const cases = {
      black: [`drawbox=c=black:t=fill:enable='eq(n,${center})'`, 'black_frames'],
      freeze: [`loop=loop=${freezeFrames}:size=1:start=${center},trim=end_frame=${expected.frames},setpts=N/(${expected.fps}*TB)`, 'repeated_frames'],
      missing: [`select='not(eq(n,${center}))'`, 'frame_count'],
      flicker: [`eq=brightness='0.12*mod(n,2)':eval=frame`, 'flicker'],
      jitter: [`crop=iw-48:ih-48:'16+16*mod(n,2)':24,scale=${expected.width}:${expected.height}`, 'jitter'],
    };
    const control = await inspectShotFile(source, { expected });
    counts.control ??= { tested: 0, specFail: 0, warnings: {} };
    counts.control.tested++;
    if (control.status !== 'pass') counts.control.specFail++;
    for (const code of new Set(control.visual?.anomalies.map(issue => issue.code))) {
      counts.control.warnings[code] = (counts.control.warnings[code] || 0) + 1;
    }
    for (const [defect, [filter, code]] of Object.entries(cases)) {
      const file = path.join(folder, defect + '.mp4');
      await run(['-y', '-threads', '2', '-filter_threads', '2', '-i', source, '-map', '0:v:0', '-vf', filter,
        '-fps_mode', 'passthrough', '-c:v', 'libx264', '-crf', '15', file]);
      const report = await inspectShotFile(file, { expected });
      const measured = [...report.defects, ...(report.visual?.anomalies || [])].filter(issue => issue.code === code);
      const targetTime = center / expected.fps;
      const knownTime = ['black', 'freeze'].includes(defect);
      const detected = measured.some(issue => !knownTime || (issue.start <= targetTime + .06 && issue.end >= targetTime - .06));
      const stat = counts[defect] ??= { tested: 0, detected: 0, missed: [] };
      stat.tested++;
      if (detected) stat.detected++;
      else stat.missed.push({ product: name, motionCoverage: report.visual?.motionCoverage ?? null });
    }
  }
  console.log(JSON.stringify(counts, null, 2));
} finally {
  await rm(folder, { recursive: true, force: true });
}
