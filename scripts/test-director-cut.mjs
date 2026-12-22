import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCut, cutPoints, rawWindow } from '../protocol/director-cut.mjs';
import { musicEnvelope } from '../server/narration.mjs';

const beat = {trim:'leave',reason:'保留动作开始',line:'赶时间',offset:0.2};
const plan = {idea:'转折',rhythm:'reveal',voice:'cinema',music:'warm',arc:'pause',hook:beat,hero:beat,detail:beat};
test('one cut clock for edit and music pause',()=>{
  assert.deepEqual(cutPoints(checkCut(plan).rhythm),{first:4,second:9});
  assert.match(musicEnvelope(plan),/abs\(t-4\)/);
  assert.match(musicEnvelope({...plan,arc:'build'}),/t-9/);
  assert.match(musicEnvelope({...plan,arc:'reveal'}),/t-4/);
  assert.equal(musicEnvelope(), '1');
});
test('video frame boundaries match scene sound',()=>{
  const win=rawWindow({frames:124,fps:24},'enter');
  assert.equal(win.start,19);
  assert.equal(win.seconds,19/24);
  assert.equal(win.length,105/24);
});
test('reject invalid and unsafe edits, reserve end card',()=>{
  for(const patch of [{music:'../x'},{voice:'none'},{rhythm:'toString'},{hook:null},
    {detail:{...beat,offset:3.8}},{hero:{...beat,trim:'unknown'}},{hook:{...beat,line:'...'}}])
    assert.throws(()=>checkCut({...plan,...patch}));
  assert.equal(checkCut({...plan,hook:{...beat,line:''}}).hook.line,'');
});

import { musicMoment } from '../protocol/director-cut.mjs';
test('music follows the same source frame through trim and speed changes',()=>{
  const profile={frames:124,fps:24};
  const moment={shotId:'hero',frame:62,reason:'动作反转',time:99};
  const edit=checkCut({...plan,moment});
  assert.equal(edit.moment.time,undefined);
  const time=musicMoment(edit,profile);
  assert.equal(time*24,96+Math.round(62*119/104));
  assert.ok(musicMoment({...edit,hero:{...beat,trim:'enter'}},profile)<time);
  assert.ok(musicMoment({...edit,rhythm:'balanced'},profile)>time);
  edit.moment.time=time;
  for(const arc of ['build','reveal','pause'])assert.ok(musicEnvelope({...edit,arc}).includes('t-'+time));
});
test('reject invalid anchors and require reselection after trimming or end card overlap',()=>{
  const profile={frames:124};
  for(const moment of [{shotId:'hero',frame:110},{shotId:'detail',frame:102}]){
    assert.equal(musicMoment({...plan,moment},profile),null);
  }
  for(const frame of [-1,1.5,'0']) assert.throws(()=>checkCut({...plan,moment:{shotId:'hook',frame,reason:''}}));
});

test('rendered background music pauses at the mapped frame, not at the edit',async()=>{
  const {mixSoundtrack}=await import('../server/narration.mjs');
  const {default:ffmpeg}=await import('ffmpeg-static');
  const {execFileSync}=await import('node:child_process');
  const fs=await import('node:fs/promises');
  const os=await import('node:os');
  const path=await import('node:path');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'director-audio-'));
  try {
    const silence=path.join(dir,'silence.wav'), tone=path.join(dir,'tone.wav');
    for(const [out,src] of [[silence,'anullsrc'],[tone,'sine=frequency=440']]){
      execFileSync(ffmpeg,['-loglevel','error','-f','lavfi','-i',src,'-t','8',out]);
    }
    const file=await mixSoundtrack(silence,tone,[],8,dir,[],{...plan,moment:{time:5.75}});
    const energy=t=>{
      const samples=execFileSync(ffmpeg,['-loglevel','error','-ss',String(t-.08),'-i',file,'-t','0.16','-ac','1','-f','s16le','-']);
      let sum=0;
      for(let i=0;i<samples.length;i+=2) sum+=Math.abs(samples.readInt16LE(i));
      return sum/samples.length;
    };
    assert.ok(energy(4)>100 && energy(5.75)<1 && energy(6.6)>100);
  } finally {await fs.rm(dir,{recursive:true,force:true})}
});
test('manual source frames use one clock for picture, music and ambience',()=>{
  const profile={frames:124,fps:24};
  const make=range=>checkCut({...plan,hero:{...beat,range},moment:{shotId:'hero',frame:36,reason:'按下'}},profile);
  const edit=make({start:12,end:61});
  assert.equal(rawWindow(profile,'leave',edit.hero.range).seconds,.5);
  assert.equal(musicMoment(edit,profile),Math.round(4*24+119/2)/24);
  assert.equal(musicMoment(make({start:37,end:90}),profile),null);
  for(const r of [{start:-1,end:100},{start:0,end:125},{start:10,end:11}])assert.throws(()=>make(r));
});
