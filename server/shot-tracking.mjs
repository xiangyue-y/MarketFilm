import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { assessTrackedAction } from '../protocol/shot-tracking.mjs';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./shot-tracker.py', import.meta.url));

export function configureTracker(env = process.env, neural = false) {
  const platformPython = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  const bundled = fileURLToPath(new URL('../.models/shot-tracker-venv/' + platformPython, import.meta.url));
  const localWeight = name => {
    if (!neural) return undefined;
    const file = fileURLToPath(new URL('../.models/shot-tracker/' + name, import.meta.url));
    return existsSync(file) ? file : undefined;
  };
  return {
    python: env.SHOT_TRACKER_PYTHON || (existsSync(bundled) ? bundled : undefined),
    sam: env.SHOT_TRACKER_SAM_CHECKPOINT || localWeight('sam2.1_hiera_tiny.pt'),
    cotracker: env.SHOT_TRACKER_COTRACKER_CHECKPOINT || localWeight('scaled_offline.pth'),
    device: env.SHOT_TRACKER_DEVICE || 'cpu',
    samConfig: env.SHOT_TRACKER_SAM_CONFIG,
  };
}

export async function trackSubject({ config, directory, raw, side, fps, indices, samples, points, goal }) {
  const anchor = samples.findIndex(sample => sample.presence === 'visible' && sample.box);
  if (anchor < 0) return { status: 'uncertain', reason: '没有可作为起始条件的可见商品区域。' };
  const referenceSimilarity = points[anchor].similarity;
  const referenceConfirmed = Number.isFinite(referenceSimilarity) && referenceSimilarity >= .55;
  const request = path.join(directory, 'track-input.json');
  const output = path.join(directory, 'track-output.json');
  await fs.writeFile(request, JSON.stringify({ raw, side, fps, anchor: indices[anchor], box: samples[anchor].box }));
  try {
    await run(config.python, [script, request, output], {
      timeout: 240_000, maxBuffer: 1024 * 1024,
      env: { ...process.env, OMP_NUM_THREADS: '2', MKL_NUM_THREADS: '2', SHOT_TRACKER_DEVICE: config.device || 'cpu',
        SHOT_TRACKER_SAM_CHECKPOINT: config.sam || '', SHOT_TRACKER_COTRACKER_CHECKPOINT: config.cotracker || '',
        SHOT_TRACKER_SAM_CONFIG: config.samConfig || '' },
    });
    const trajectory = JSON.parse(await fs.readFile(output, 'utf8'));
    if (!trajectory.points) return trajectory;
    // Compare the actual shot with its own anchor. A close-up and a catalog photo can differ throughout.
    for (const [i, sample] of points.entries()) {
      if (sample.presence !== 'missing' && !(Number.isFinite(sample.shotSimilarity) && sample.shotSimilarity < .45)) continue;
      for (const index of [indices[i] - 1, indices[i], indices[i] + 1]) {
        const point = trajectory.points[index];
        if (point) Object.assign(point, { dx: null, dy: null, shape: null, area: null, reason: 'appearance' });
      }
    }
    const visible = trajectory.points.filter(point => point.dx != null).length;
    const coverage = Math.round(100 * visible / trajectory.points.length);
    const failures = {};
    for (const point of trajectory.points) {
      if (point.reason) failures[point.reason] = (failures[point.reason] || 0) + 1;
    }
    const geometry = [];
    let streak = [];
    for (const point of [...trajectory.points, { shape: null }]) {
      if (point.shape != null && point.shape > .045) streak.push(point);
      else {
        if (streak.length >= 3) geometry.push({ start: streak[0].time, end: streak.at(-1).time });
        streak = [];
      }
    }
    const measured = {
      ...trajectory, coverage, geometry, failures, referenceSimilarity, status: visible >= 3 ? 'measured' : 'uncertain',
      ...(coverage < 75 && { reason: '持续可匹配的主体或背景信息不足，只能确认部分时间的轨迹。' }),
    };
    const action = assessTrackedAction(measured, goal);
    return { ...measured, action: action && { ...action, referenceConfirmed } };
  } catch (failure) {
    console.warn('主体追踪未完成', failure.killed ? '运行超时' : String(failure.stderr || failure.message).split('\n').filter(Boolean).at(-1)?.slice(0, 180));
    return { status: 'unavailable', reason: '追踪器执行失败，检查 Python 环境、模型权重和运行设备。' };
  }
}
