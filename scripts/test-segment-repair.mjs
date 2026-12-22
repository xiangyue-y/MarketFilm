import { test } from 'node:test';
import assert from 'node:assert/strict';
import ffmpeg from 'ffmpeg-static';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import express from 'express';
import { mountFrameNotes } from '../server/frame-notes.mjs';
import { inspectShotFile } from '../server/shot-technical.mjs';
import { repairAssessment, repairMotionPeaks } from '../server/segment-review.mjs';
import { compareRepairSeams, repairEvidenceFrames, replaceRenderedShotArgs } from '../server/segment-repair.mjs';
import { adoptedFilmRepairs } from '../protocol/film-frame.mjs';

const ff = args => promisify(execFile)(ffmpeg, ['-nostdin', '-loglevel', 'error', ...args]);

test('repair review distinguishes larger seam changes and requires evidence inside the patch', () => {
  const frames = repairEvidenceFrames(31, 53);
  assert.deepEqual(frames, [30, 31, 35, 38, 42, 46, 49, 53, 54]);
  const report = { change: 'improved', anomaly: 'none', frame: 3, evidence: '新版本避免色块。' };
  assert.equal(repairAssessment(report, frames).frame, 35);
  assert.ok(repairEvidenceFrames(112, 164).includes(160));
  assert.equal(repairAssessment({ ...report, frame: 1 }, frames).status, 'uncertain');
  assert.equal(repairAssessment({ ...report, anomaly: 'regression' }, frames).status, 'regression');
  assert.equal(repairAssessment({ ...report, anomaly: 'uncertain' }, frames).status, 'uncertain');
  assert.deepEqual(compareRepairSeams({ entry: .6, exit: .7 }, { entry: 3.2, exit: .9 }), { status: 'review', jumps: ['entry'] });
});

test('samples candidate-only transient movement in a small part of the image', () => {
  const side = 96;
  const area = side ** 2;
  const original = Buffer.alloc(22 * area, 45);
  const candidate = Buffer.from(original);
  for (let y = 0; y < 12; y++) candidate.fill(235, 17 * area + y * side, 17 * area + y * side + 12);
  assert.ok(repairMotionPeaks(original, candidate, 10, 29).includes(26));
  assert.deepEqual(repairMotionPeaks(candidate, candidate, 10, 29), []);
});

test('an annotated whole-shot retake preserves surrounding edits and the source audio', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'retake-splice-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const input = path.join(root, 'source.mp4');
  const retake = path.join(root, 'retake.mp4');
  const output = path.join(root, 'result.mp4');
  const file = (color,name) => ff(['-f','lavfi','-i',`color=${color}:s=96x64:r=24:d=3`,
    '-f','lavfi','-i','sine=d=3','-c:v','libx264','-c:a','aac',name]);
  await Promise.all([file('blue',input),file('red',retake)]);
  await ff(replaceRenderedShotArgs({ input, retake, output, first: 24, end: 48, frameCount: 72 }));
  const report = await inspectShotFile(output, { expected: { frames: 72, fps: 24 }, motion: false });
  assert.equal(report.status,'pass');
  const frame = (name, index) => ff(['-i',name,'-vf',`select=eq(n\\,${index}),scale=1:1,format=rgb24`,
    '-pix_fmt','rgb24','-frames:v','1','-f','rawvideo','-']).then(({stdout})=>stdout);
  assert.equal(await frame(output,23), await frame(input,23));
  assert.equal(await frame(output,24), await frame(retake,24));
  assert.equal(await frame(output,48), await frame(input,48));
  const audio = name => ff(['-i',name,'-map','0:a','-c','copy','-f','hash','-']).then(r=>r.stdout);
  assert.equal(await audio(output),await audio(input));
});

test('generate a repair candidate through the API and preserve timeline, source and audio', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'segment-e2e-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source.mp4');
  await ff(['-f','lavfi','-i','testsrc2=s=160x96:r=24:d=3','-f','lavfi','-i','sine=d=3','-c:v','libx264','-c:a','aac',source]);
  const storyboard = { shots: [{ id: 'hook', kind: 'wan', start_seconds: 0, end_seconds: 2 }, { id: 'cta', kind: 'text', start_seconds: 2, end_seconds: 3 }] };
  const job = { id: 'mockjob', status: 'completed', outputFormat:'16:9', storyboard, outputs:{'16:9':{ videoUrl:'/media/source.mp4' }} };
  let serviceReady = false;
  let calls = 0;
  const app = express();
  app.use(express.json());
  mountFrameNotes(app, {
    jobs:new Map([[job.id,job]]), updateJob: async (job,patch) => Object.assign(job,patch), mediaRoot:root, runFfmpeg:ff,
    segmentReady: () => serviceReady,
    repairReviewer: () => async ({imagePaths}) => {
      assert.ok(imagePaths.length >= 18 && imagePaths.length <= 30);
      await Promise.all(imagePaths.map(entry => fs.access(entry.path)));
      return { change: 'unchanged', anomaly: 'regression', frame: 3, evidence: '候选区间出现新的白色色块。' };
    },
    generateSegment: async ({before,after,generated,note,width,height}) => {
      calls++;
      await Promise.all([before,after].map(file => fs.access(file)));
      assert.equal(note.feedback, '按键出现穿帮');
      assert.deepEqual([width,height], [160,96]);
      await ff(['-f','lavfi','-i','color=white:s=192x128:r=24','-frames:v','124','-c:v','libx264',generated]);
      return {frames:124,model:'test renderer'};
    },
  });
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/jobs/mockjob/frame-notes`;
  const send = async (suffix,method,data) => {
    const r = await fetch(endpoint+suffix,{ method, headers:{'content-type':'application/json'}, body:JSON.stringify(data) });
    return { status:r.status, ...(await r.json()) };
  };
  const initial = await fs.readFile(source);
  const note = await send('', 'POST', { videoUrl:'/media/source.mp4', first:14, last:30, feedback:'按键出现穿帮',
    region:{ x:.25,y:.25,width:.5,height:.5 } });
  assert.equal(note.status,201);
  const suffix = '/' + note.note.id;
  assert.equal((await send(suffix+'/repair','POST',{method:'generate'})).status,503);
  assert.equal(calls,0);
  serviceReady = true;
  assert.equal((await send(suffix+'/repair','POST',{method:'generate'})).status,202);
  const anchor = await fetch(endpoint+suffix+'/anchor/before');
  assert.equal(anchor.status,200);
  assert.equal(anchor.headers.get('content-type'),'image/jpeg');
  let state;
  for (let i=0;i<80;i++) {
    state = (await send('','GET')).frameNotes[0];
    if (state.repairTask?.status !== 'running') break;
    await new Promise(resolve => setTimeout(resolve,40));
  }
  assert.equal(state.repair?.method,'generate',JSON.stringify(state.repairTask));
  assert.equal(state.repair.frameCount,17);
  assert.equal(state.repair.technical.frameCount,72);
  assert.equal(state.repair.technical.status,'pass');
  assert.ok(Number.isFinite(state.repair.seamJumps.after.exit));
  assert.equal(calls,1);
  const result = path.join(root,path.basename(state.repair.output.videoUrl));
  const audio = input => ff(['-i',input,'-map','0:a','-c:a','copy','-f','hash','-']).then(r=>r.stdout);
  assert.equal(await audio(result),await audio(source));
  assert.deepEqual(await fs.readFile(source),initial);
  assert.equal((await inspectShotFile(result,{expected:{frames:72,fps:24},motion:false})).status,'pass');
  const assessment = await send(suffix+'/review','POST',{});
  assert.equal(assessment.frameNotes[0].repair.assessment.status,'regression');
  assert.equal((await send(suffix,'PATCH',{status:'adopted'})).status,409);
  const adopt = await send(suffix,'PATCH',{status:'adopted',confirmReview:true});
  assert.equal(adopt.frameNotes[0].status,'adopted');
  const second = await send('', 'POST', { videoUrl:state.repair.output.videoUrl, first:7, last:7, feedback:'处理另一帧' });
  assert.equal(second.status,201);
  const secondSuffix = '/' + second.note.id;
  assert.equal((await send(secondSuffix+'/repair','POST',{method:'interpolate'})).status,200);
  const latest = await send(secondSuffix,'PATCH',{status:'adopted'});
  assert.equal(adoptedFilmRepairs(latest.frameNotes,job.outputs['16:9']).length,2);
  const restored = await send(suffix,'PATCH',{status:'kept'});
  assert.equal(adoptedFilmRepairs(restored.frameNotes,job.outputs['16:9']).length,0);
});
