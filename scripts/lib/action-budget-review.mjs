import fs from 'node:fs/promises';
import path from 'node:path';
import { inspectFineAction } from '../../server/fine-action.mjs';


async function memo(file, run) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const result = await run();
  const temporary = file + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(result, null, 2) + '\n');
  await fs.rename(temporary, file);
  return result;
}

function briefAssessment(result) {
  const point = (value) => value && { time: value.time };
  return {
    status: result.status, reason: result.reason, failure: point(result.failure),
    frames: result.scannedFrames, samples: result.sampledFrames, region: result.region, motionPeaks: result.motionPeaks,
    stages: result.stages.map(({ key, label, state, reason, sample }) => ({ key, label, state, reason, sample: point(sample) })),
  };
}

export async function assessBudgetCell({ directory, cell, task, profile, ask, modelId, take, seeds, revise }) {
  const judge = (key, purpose) => memo(path.join(directory, purpose + '-' + key + '.json'), async () => {
    const scratch = await fs.mkdtemp(path.join(directory, '.review-'));
    try {
      const review = await inspectFineAction({
        video: path.join(directory, key + '.mp4'), shot: { id: 'action', start_seconds: 0, end_seconds: profile.frames / profile.fps },
        family: task.family, proof: task.brief, directory: scratch, ask,
      });
      const summary = briefAssessment(review);
      console.log(new Date().toISOString(), cell + '/' + key + '/' + purpose + ' ' + summary.status);
      return summary;
    } finally {
      await fs.rm(scratch, { recursive: true, force: true });
    }
  });

  // Hold the first planned render constant between the two GPT arms. Review only that render for feedback.
  const feedback = judge('plan-1', 'feedback').then(async result => {
    const revised = await revise(result);
    return take('retake-2', revised.prompt, seeds[1]);
  });
  // The final judging call receives only the task and the frames, with no prompts, identities or prior scores.
  const original = (async () => {
    const rows = {};
    for (const key of ['fixed-1', 'fixed-2', 'plan-1', 'plan-2']) rows[key] = await judge(key, 'judged');
    return rows;
  })();
  const [revision, judged] = await Promise.allSettled([feedback, original]);
  for (const result of [revision, judged]) if (result.status === 'rejected') throw result.reason;
  const rows = { ...judged.value, 'retake-2': await judge('retake-2', 'judged') };
  const rank = { seen: 2, uncertain: 1, missing: 0 };
  const comparison = Object.fromEntries(Object.entries({
    fixed: ['fixed-1', 'fixed-2'],
    planned: ['plan-1', 'plan-2'],
    reviewed: ['plan-1', 'retake-2'],
  }).map(([arm, keys]) => {
    const selected = rank[rows[keys[1]].status] > rank[rows[keys[0]].status] ? keys[1] : keys[0];
    return [arm, { candidates: keys, selected, status: rows[selected].status }];
  }));
  const output = { cell, modelId, profile, seeds, comparison, rows };
  await memo(path.join(directory, 'result.json'), async () => output);
  console.log(new Date().toISOString(), cell + ' 已完成 ' + JSON.stringify(comparison));
}
