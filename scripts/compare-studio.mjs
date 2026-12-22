import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createPlannerClient } from '../server/planner.mjs';
import { plannerConfig } from '../server/model-config.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { compareStudio } from '../server/agents/comparison.mjs';

const ids = process.argv.slice(2);
assert.equal(ids.length, 2, 'provide baseline and studio job ids');
assert(ids.every((id) => /^[a-f0-9-]{36}$/.test(id)));
const storageRoot = path.resolve(process.env.AD_STUDIO_STORAGE || 'storage');
const jobs = await Promise.all(
  ids.map(async (id) => JSON.parse(await fs.readFile(path.join(storageRoot, 'jobs', id + '.json')))),
);
const config = plannerConfig();
const rows = await compareStudio(jobs, {
  storageRoot,
  mediaRoot: path.join(storageRoot, 'media'),
  modelId: config.modelId,
  ask: createPlannerClient(config).ask,
  ffmpeg: (args) => promisify(execFile)(ffmpeg, args),
  diagnose: async (job, t) => {
    const res = await fetch(
      'http://127.0.0.1:' +
        (process.env.API_PORT || 4188) +
        '/api/jobs/' +
        job.id +
        '/attempts/' +
        t.number +
        '/diagnostics',
      { method: 'POST', signal: AbortSignal.timeout(360000) },
    );
    if (!res.ok) throw Error('diagnosis failed ' + res.status);
    return res.json();
  },
});
console.log(JSON.stringify(rows, null, 2));
