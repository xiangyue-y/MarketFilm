import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assessTrackedAction } from '../protocol/shot-tracking.mjs';
import { configureTracker, trackSubject } from '../server/shot-tracking.mjs';

test('a tracked action needs observable endpoints and a supported geometric goal', () => {
  const track = { status:'measured', coverage:100, segmentation:'none', points: Array.from({length:20}, (_, i) => ({
    time:i/8,dx:i/40,dy:0,area:null,shape:0,
  })) };
  assert.equal(assessTrackedAction(track,'right').status,'observed');
  assert.equal(assessTrackedAction(track,'left').status,'opposite');
  assert.equal(assessTrackedAction(track,'expand').status,'uncertain');
  assert.equal(assessTrackedAction({...track,coverage:50},'right').status,'uncertain');
  assert.equal(assessTrackedAction({...track,points:track.points.map((point,i) => i<4?{...point,dx:null}:point)},'right').status,'uncertain');
  assert.equal(assessTrackedAction(track,'press'),null);
});

const config = configureTracker();
test('KLT removes a smooth camera pan and distinguishes measured product translation', { skip:!config.python }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'xuzhen-track-test-'));
  t.after(() => fs.rm(directory,{recursive:true,force:true}));
  const side = 192;
  const fps = 8;
  const indices = [0,4,8,12,15];
  const box = { x:round(60),y:round(62),width:round(48),height:round(48) };
  const raw = path.join(directory,'rgb');
  function round(px) {return Math.round(px / side * 1000)}
  function texture(x,y,salt) {
    const hash = Math.imul((x+341)*107 + (y+265)*2371, 104729 + salt);
    return ((hash ^ (hash >>> 12)) & 159) + 40;
  }
  function writeClip(productStep) {
    const clip = Buffer.alloc(16*side*side*3);
    for (let f=0;f<16;f++) {
      const x0=60 + f+productStep*f;
      for (let y=0;y<side;y++) for (let x=0;x<side;x++) {
        const value = x>=x0 && x<x0+48 && y>=62 && y<110 ? texture(x-x0,y-62,671) : texture(x-f,y,0);
        const position = (f*side*side+y*side+x)*3;
        clip.fill(value,position,position+3);
      }
    }
    return fs.writeFile(raw,clip);
  }
  const args = {config:{...config,sam:undefined,cotracker:undefined,device:'cpu'},directory, raw, side,fps,indices,
    samples:indices.map(()=>({presence:'visible',box})), points:indices.map(()=>({presence:'visible',similarity:.95})),goal:'right'};
  await writeClip(0);
  const pan = await trackSubject(args);
  assert.ok(pan.coverage >= 75,JSON.stringify(pan));
  assert.equal(pan.action.status,'uncertain');
  assert.ok(Math.abs(pan.action.delta) < .06);
  await writeClip(1);
  const subject = await trackSubject(args);
  assert.equal(subject.action.status,'observed',JSON.stringify(subject));
  assert.ok(subject.action.delta > .18);
});
