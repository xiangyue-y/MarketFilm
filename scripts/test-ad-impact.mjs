import {test} from 'node:test';
import assert from 'node:assert/strict';
import {timedEvidence,assembleImpact,assessImpact,mountImpact} from '../server/impact.mjs';
import {reversedMove} from '../server/creative-proposals.mjs';
import {editScript} from '../server/direction.mjs';
import {selectWindow,onsetOffset} from '../server/cut-signals.mjs';
import {offlineCut} from '../server/director-cut.mjs';
import {checkCut} from '../protocol/director-cut.mjs';
import os from 'node:os';
import sharp from 'sharp';

const profile={frames:124,fps:24};
const shots=[{id:'hook',start_seconds:0,end_seconds:7,voiceover:'留一拍。'},
  {id:'detail',start_seconds:7,end_seconds:13,voiceover:'品牌名。'},{id:'cta',start_seconds:13,end_seconds:15}];
const job={id:'a',status:'completed',profile,product:{name:'测试商品',benefit:'铝壳'},storyboard:{shots,campaign:{direction:{}}}};
const output={videoUrl:'/media/test.mp4'};
const clear={frame:1,status:'clear',evidence:'看到画面1',action:'none',repair:''};
const opening={frame:1,status:'weak',evidence:'静止'};
const result={story:clear,proof:clear,brand:clear,openingFix:{action:'recut',repair:'提前动作'}};
test('opening never sees product facts, late frames or repair options',async()=>{
  let calls=0;
  const report=await assessImpact({job,output,storageRoot:os.tmpdir(),mediaRoot:'.',runFfmpeg:args=>sharp({create:{width:72,height:128,channels:3,background:'#222'}}).jpeg().toFile(args.at(-1)),askPlanner:async q=>{
    if(++calls===1){
      assert.ok(!q.prompt.includes(job.product.name));
      assert.ok(q.imagePaths.every(x=>Number(x.label.split(' ')[3])<=2));
      assert.ok(!q.schema.properties.repair);
      return opening;
    }
    assert.ok(q.prompt.includes(job.product.name));assert.equal(q.imagePaths.length,3);return result;
  }});
  assert.equal(calls,2);
  assert.equal(report.axes.hook.action,'recut');
  assert.equal(report.axes.story.evidence,'看到0.08秒处');
  assert.equal(timedEvidence('第1至2帧，第2帧有动作',[{time:0},{time:1.5}]),'0至1.5秒，1.5秒处有动作');
});
test('out of interval evidence fails closed, ambiguous evidence requires verification',()=>{
  const samples=[{time:0},{time:2.01}];
  for(const frame of [0,2,3])assert.throws(()=>assembleImpact({opening:{...opening,frame},result,samples,output}));
  assert.equal(assembleImpact({opening:{...opening,status:'unknown'},result,samples,output}).axes.hook.action,'verify');
});
test('reject stale output before sampling and reuse existing report',async()=>{
  let handle;
  const saved={version:1,output:output.videoUrl,axes:{}};
  mountImpact({post:(_,h)=>handle=h},{jobs:new Map([['a',{...job,impact:{'test.mp4':saved}}]]),reviewOutput:()=>output});
  const response={status(code){this.code=code;return this},json(data){return data}};
  await handle({params:{id:'a'},body:{videoUrl:'/other.mp4'}},response);
  assert.equal(response.code,409);
  assert.deepEqual(await handle({params:{id:'a'},body:output},response),{report:saved});
});
test('explicit camera order has priority over an inverted reveal',()=>{
  const goal='镜头从伞面缓缓移至弯钩伞柄，绿草背景';
  const check=action=>reversedMove(goal,{action,opening:'',payoff:''});
  assert.ok(check('从弯钩柄向上移至伞面'));
  assert.ok(!check('从伞面移至伞柄'));
  assert.ok(!check('从草地移至伞面'));
});
test('locked sentence stays once, silent brief stays silent even on planner timeout',async()=>{
  const draft={shots:[{seconds:7,voiceover:'早安。'},{seconds:8,voiceover:'早安。'}]};
  const fail=()=>{throw new DOMException('timeout','TimeoutError')};
  const fallback=await editScript(fail,draft,{...job.product,creativeGoal:'不要旁白'});
  assert.ok(fallback.scriptCheckSkipped && fallback.shots.every(s=>!s.voiceover));
  const res=await editScript(()=>({shots:[{line:'一步到位。'},{line:'一步到位，立刻行动。'}]}),draft,job.product,{voiceover:'一步到位。'});
  assert.equal(res.shots.filter(s=>s.voiceover.includes('一步到位')).length,1);
});
test('preserve critical frames and reserve the last two seconds under all trim policies',()=>{
  const trace=Array.from({length:124},(_,i)=>i<25?0:3);
  for(const seconds of [2,4,6,8])for(const trim of ['enter','leave','pickup','full','core','handoff']){
    const range=selectWindow(profile,{first:35,last:85,trim},seconds,trace,true);
    assert.ok(range.start<=43 && range.end>105 && range.end<=124);
  }
  const plan=offlineCut(job,['campaign'],{hook:trace});
  assert.deepEqual(plan.lengths,[7,8]);
  assert.equal(plan.hook.line,shots[0].voiceover);
  assert.throws(()=>checkCut({...plan,placement:'bad'},profile));
});
test('transient offset respects available audio and will not stretch short tracks',()=>{
  const raw=Buffer.alloc(20*16000);
  raw.writeInt16LE(30000,4*16000);
  assert.equal(onsetOffset(raw,3,15),1);
  assert.equal(onsetOffset(raw,1,15),0);
  assert.equal(onsetOffset(raw,3,20),0);
});

test('cast descriptions cannot trigger an action or an entrance in a product-only shot',async()=>{
  const {continuityPrompt}=await import('../server/direction.mjs');
  const direction={cast:'One adult; a hand enters frame.',subject:'One black speaker.',world:'Wood table; a hand later.',look:'Morning light.'};
  const board={campaign:{direction}};
  const first=continuityPrompt(board,{},'No people. Slow light change.');
  assert.doesNotMatch(first,/hand|adult|enters/);
  assert.match(first,/Wood table/);
  assert.doesNotMatch(continuityPrompt(board,{},'Hand already resting.'),/enters/);
  direction.cast='A grey sleeve.';
  assert.match(continuityPrompt(board,{},'A hand lifts it.'),/grey sleeve/);
  assert.doesNotMatch(continuityPrompt(board,{},'A still life without hands.'),/grey sleeve/);
});
test('keep the brand without repeating a closing button and respect silent edits',async()=>{
  const {spokenLine}=await import('../server/director-cut.mjs');
  const product={callToAction:'了解更多'};
  assert.equal(spokenLine('了解更多，岩声便携音箱。',product),'岩声便携音箱。');
  assert.equal(spokenLine('岩声便携音箱，了解更多。',product),'岩声便携音箱。');
  assert.equal(spokenLine('了解更多。',product,'念出按钮'),'了解更多。');
  assert.equal(spokenLine('新款。',product,'全程静音'),'');
});
test('same-view seam match removes a reset, respects locked action frames and skips crops',async()=>{
  const {matchSeam}=await import('../server/cut-signals.mjs');
  const {default:ff}=await import('ffmpeg-static');
  const {execFileSync}=await import('node:child_process');
  const fs=await import('node:fs/promises');
  const dir=await fs.mkdtemp(os.tmpdir()+'/seam-test-');
  try{
    const files=[dir+'/left.mkv',dir+'/right.mkv'];
    for(const [k,file] of files.entries()){
      const pixels=Buffer.alloc(48*28*124,80);
      if(k===0)pixels.fill(115,48*28*104);
      execFileSync(ff,['-v','error','-f','rawvideo','-pix_fmt','gray','-s','48x28','-r','24','-i','pipe:0','-c:v','ffv1',file],{input:pixels});
    }
    const left={range:{start:0,end:124}},right=structuredClone(left);
    assert.equal(await matchSeam(files,profile,left,right,[5,5],{left:115}),undefined);
    assert.equal(await matchSeam(files,profile,{...left,zoom:1.5},right,[5,5],{}),undefined);
    const seam=await matchSeam(files,profile,left,right,[5,5],{});
    assert.ok(seam.after<seam.before);
    assert.equal(left.range.end,104);
  }finally{await fs.rm(dir,{recursive:true,force:true})}
});
