import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import ffmpeg from 'ffmpeg-static';
import { motionFrameSide, scanMotion } from './shot-motion.mjs';

export const technicalVersion = 1;
const maxFrames = 900;
const frameSize = motionFrameSide ** 2;
const frameLine = /\bn:\s*\d+\s+pts:\s*(-?\d+)\s+pts_time:\s*\S+(?:\s+duration:\s*\S+\s+duration_time:\s*\S+)?.*?\bs:(\d+)x(\d+)\b.*?plane_checksum:\[([^\]]+)\]/;
const streamLine = /config in time_base: (\d+)\/(\d+), frame_rate: (\d+)\/(\d+)/;

function decode(file, withPixels) {
  return new Promise((resolve, reject) => {
    const scale = `scale=${motionFrameSide}:${motionFrameSide}:flags=area,format=gray`;
    const process = spawn(ffmpeg, [
      '-nostdin', '-hide_banner', '-nostats', '-xerror', '-err_detect', 'explode',
      '-threads', '2', '-filter_threads', '2', '-i', file, '-map', '0:v:0',
      '-vf', withPixels ? 'showinfo,' + scale : 'showinfo', '-fps_mode', 'passthrough',
      ...(withPixels ? ['-f', 'rawvideo', 'pipe:1'] : ['-f', 'null', '-']),
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    const frames = [];
    const chunks = [];
    let stream;
    let text = '';
    let byteCount = 0;
    let tooLong = false;
    const timer = setTimeout(() => { process.kill('SIGKILL'); }, 45_000);
    process.stdout.on('data', chunk => {
      byteCount += chunk.length;
      if (byteCount > maxFrames * frameSize) {
        tooLong = true;
        process.kill('SIGKILL');
      } else {
        chunks.push(chunk);
      }
    });
    process.stderr.setEncoding('utf8');
    process.stderr.on('data', chunk => {
      const lines = (text + chunk).split('\n');
      text = lines.pop();
      for (const line of lines) {
        if (!line.includes('Parsed_showinfo')) continue;
        const fields = line.match(frameLine);
        if (fields) frames.push(fields.slice(1));
        const config = line.match(streamLine);
        if (config) stream = config.slice(1).map(Number);
      }
    });
    process.on('error', reject);
    process.on('close', (code, signal) => {
      clearTimeout(timer);
      if (tooLong || signal) return reject(new Error('无法在检测限额内完成全片解码。'));
      resolve({ decoded: code === 0, frames, pixels: Buffer.concat(chunks), stream });
    });
  });
}

function technicalResult({ decoded, frames, stream }, expected) {
  if (!decoded) return { status: 'fail', defects: [{ code: 'decode_error' }] };
  if (!stream || !frames.length) return { status: 'unknown', defects: [{ code: 'frame_metadata_missing' }] };
  const [timeNumerator, timeDenominator, rateNumerator, rateDenominator] = stream;
  const fps = rateNumerator / rateDenominator;
  if (!Number.isFinite(fps) || fps <= 0 || !timeDenominator) {
    return { status: 'unknown', defects: [{ code: 'frame_metadata_missing' }] };
  }
  const timestamps = frames.map(([pts]) => Number(pts) * timeNumerator / timeDenominator);
  const wantedFps = expected.fps || fps;
  const defects = [];
  const [width, height] = frames[0].slice(1, 3).map(Number);
  if ((expected.width && expected.width !== width) || (expected.height && expected.height !== height) ||
    frames.some(([, w, h]) => Number(w) !== width || Number(h) !== height)) {
    defects.push({ code: 'size_mismatch' });
  }
  if (expected.frames != null && expected.frames !== frames.length) defects.push({ code: 'frame_count' });
  if (Math.abs(wantedFps - fps) > .001) defects.push({ code: 'frame_rate' });
  const tolerance = Math.min(.51 * timeNumerator / timeDenominator, .25 / wantedFps) + 1e-7;
  const badTime = timestamps.findIndex((time, index) =>
    Math.abs(time - timestamps[0] - index / wantedFps) > tolerance ||
    (index > 0 && time <= timestamps[index - 1]));
  if (badTime >= 0) defects.push({ code: 'frame_timing', time: timestamps[badTime] });
  return { status: defects.length ? 'fail' : 'pass', width, height, fps, frameCount: frames.length, timestamps, defects };
}

function visualSignals(frames, pixels, timestamps, fps, expectsAction) {
  if (pixels.length !== frames.length * frameSize) return { status: 'unknown', anomalies: [] };
  const images = frames.map((_, index) => pixels.subarray(index * frameSize, (index + 1) * frameSize));
  const anomalies = [];
  let frozenAt = 0;
  let blackAt = null;
  function finishBlack(end) {
    if (blackAt == null) return;
    anomalies.push({ code: 'black_frames', start: timestamps[blackAt], end: timestamps[end] });
    blackAt = null;
  }
  for (const [index, image] of images.entries()) {
    const black = image.every(value => value <= 2);
    if (black) blackAt ??= index;
    else finishBlack(index - 1);
    if (index && frames[index][3] !== frames[index - 1][3]) {
      const before = images[index - 1];
      let difference = 0;
      for (let pixel = 0; pixel < image.length; pixel++) difference += Math.abs(image[pixel] - before[pixel]);
      if (difference / image.length > .15) {
        if (index - frozenAt >= Math.ceil(fps * .5)) {
          anomalies.push({ code: 'repeated_frames', start: timestamps[frozenAt], end: timestamps[index - 1] });
        }
        frozenAt = index;
      }
    }
  }
  finishBlack(frames.length - 1);
  if (frames.length - frozenAt >= Math.ceil(fps * .5)) {
    anomalies.push({ code: 'repeated_frames', start: timestamps[frozenAt], end: timestamps.at(-1) });
  }
  const motion = scanMotion(images, timestamps, { expectsAction });
  return { status: 'measured', ...motion, anomalies: [...anomalies, ...motion.anomalies].sort((a, b) => a.start - b.start) };
}

export async function inspectShotFile(file, { expected = {}, motion = true, expectsAction = false, visualWindow } = {}) {
  const started = Date.now();
  try {
    await fs.access(file);
    const decoded = await decode(file, motion);
    const { timestamps, ...technical } = technicalResult(decoded, expected);
    let visual = null;
    if (motion && timestamps) {
      const first = Math.max(0, visualWindow && Number.isInteger(visualWindow.first) ? visualWindow.first : 0);
      const end = Math.min(timestamps.length, visualWindow && Number.isInteger(visualWindow.last) ? visualWindow.last + 1 : timestamps.length);
      if (end > first) {
        visual = visualSignals(decoded.frames.slice(first, end), decoded.pixels.subarray(first * frameSize, end * frameSize),
          timestamps.slice(first, end), technical.fps, expectsAction);
      }
    }
    return { version: technicalVersion, ...technical, expected, visual, elapsedMs: Date.now() - started };
  } catch {
    return { version: technicalVersion, status: 'unknown', defects: [{ code: 'inspection_unavailable' }], expected, elapsedMs: Date.now() - started };
  }
}

export function inspectGeneratedTake(mediaRoot, job, attempt) {
  const { width, height, frames, fps = 24 } = job.profile || {};
  const shot = job.storyboard?.shots?.find(item => item.id === attempt.shotId);
  const director = job.directorPlan?.[shot?.id];
  return inspectShotFile(path.join(mediaRoot, path.basename(attempt.videoUrl)), {
    expected: { width, height, frames, fps },
    expectsAction: Boolean(director?.action && director?.evidence && !director.edited),
  });
}

export function mountShotTechnical(app, { jobs, mediaRoot, updateJob }) {
  const active = new Map();
  app.post('/api/jobs/:id/attempts/:number/technical', async (request, response) => {
    const job = jobs.get(request.params.id);
    const attempt = job?.attempts?.find(item => item.number === Number(request.params.number));
    if (!attempt?.videoUrl) return response.status(404).json({ error: '这轮镜头没有可检测的原片。' });
    const cached = attempt.technical;
    if (cached?.version === technicalVersion && cached.status !== 'unknown') return response.json({ report: cached });
    const key = job.id + ':' + attempt.number;
    if (!active.has(key)) {
      if (active.size >= 2) return response.status(429).json({ error: '正在检测其他镜头，请稍后重试。' });
      const result = inspectGeneratedTake(mediaRoot, job, attempt).then(async report => {
        attempt.technical = report;
        const used = job.selectedShots?.some(selected => selected.attemptNumber === attempt.number && selected.videoUrl === attempt.videoUrl);
        await updateJob(job, { attempts: job.attempts, ...(used && report.status !== 'pass' && { needsReview: true }) });
        return report;
      });
      active.set(key, result.finally(() => active.delete(key)));
    }
    return response.json({ report: await active.get(key) });
  });
}
