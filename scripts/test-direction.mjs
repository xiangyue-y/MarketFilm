import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assembleDirection, continuityPrompt, editScript} from '../server/direction.mjs';
import {validateBoard,templateExperimentBoard,createStoryboardPlanner,normalizeProduct} from '../server/storyboard.mjs';
import {cutLengths, moveCut, retimeSequence, shotIds} from '../protocol/direction.mjs';
import {checkCut,musicMoment} from '../protocol/director-cut.mjs';
import {compactTimeline} from '../server/compact-cut.mjs';
import {assembleReview,filmReviewSamples} from '../server/film-review.mjs';
import {applyEndingEvidence} from '../server/ending-review.mjs';
const product=normalizeProduct({name:'跑鞋',benefit:'白色鞋带'});
const base=(await createStoryboardPlanner({getPlannerState:()=>({status:'offline'})})(product,'daily',15,null,true)).storyboard;
const make=n=>({device:'journey',proofIndex:n,sceneOpening:true,idea:'终点的起点',turn:'系好鞋带',rationale:'从出发到到达',callback:'同一脚步',
  subject:'One pair of running shoes',cast:'A runner',world:'A track',look:'Evening light',
  shots:Array.from({length:n},(_,i)=>({seconds:4,label:'奔跑'+i,scale:'近景',emotion:'期待',camera:'俯拍',performance:'加速',action:'起跑',before:'站立',after:'迈步',
    evidence:'脚抬起',frame_prompt:'One foot on the ground',visual_prompt:'A runner starts to run.',sound:'Steps',voiceover:'出发',join:'match'}))});
for(const n of [2,3,4,5])test(n+' shots retain identity, pacing, proof, audio and comparison arms',()=>{
  const {storyboard:b,directorPlan}=assembleDirection(base,make(n));
  assert.equal(validateBoard(b).shots.length,n+1);
  assert.equal(b.shots[1].camera_transition,'cut');
  assert.equal(b.shots.at(-2).end_seconds,13);
  assert.equal(directorPlan.detail.scale,'近景');
  assert.doesNotMatch(continuityPrompt(b,b.shots[0],'Open'),/running shoes/);
  assert.match(continuityPrompt(b,b.shots[1],'Reveal'),/running shoes/);
  const lengths=cutLengths(b);
  assert.deepEqual(retimeSequence(b,lengths),b);
  assert.deepEqual(cutLengths(templateExperimentBoard(product,b)),lengths);
  assert.equal(compactTimeline(b.shots,[]).duration,10);
  const edit=checkCut({lengths,idea:'编辑',rhythm:'balanced',voice:'campaign',arc:'pause',music:'warm',
    moment:{shotId:'detail',frame:2,reason:'触地'},...Object.fromEntries(shotIds(n).map(id=>[id,{trim:'full',offset:0,line:'',reason:'全段'}]))});
  assert.ok(musicMoment(edit,{frames:124})>=b.shots.at(-2).start_seconds);
  assert.throws(()=>moveCut(b,0,13));
  assert.throws(()=>retimeSequence(b,[1,14]));
  const invalid=structuredClone(b);invalid.shots[1].id='hook';
  assert.throws(()=>validateBoard(invalid));
});
test('intentional scene is not failed for an absent product',()=>{
  const check=applyEndingEvidence({approved:true,frames:[],issues:[],productIdentityScore:5,motionClarityScore:5,promptMatchScore:5,artifactScore:5},{state:'scene'});
  assert.equal(check.approved,true);
});
test('a broken handoff blocks the film and has evidence on both sides',()=>{
  const {storyboard:b}=assembleDirection(base,make(4));
  const samples=filmReviewSamples(b.shots);
  const report=assembleReview({samples,audio:[],observations:Object.fromEntries(b.shots.map(s=>[s.id,'鞋子'])),result:{seams:{bridge:{status:'broken',reason:'重复起跑'}}}});
  assert.equal(report.verdict,'blocked');
  assert.equal(report.seams.length,3);
  assert.equal(report.seams[1].left.shotId,'hero');
  assert.equal(report.issues[0].shotId,'bridge');
  assert.equal(report.seams[0].status,'uncertain');
});
test('script editor retains selected line once and suppresses repeated CTA',async()=>{
  const result=await editScript(async()=>({shots:['立即购买','出发','出发'].map(line=>({line}))}),make(3),{...product,callToAction:'立即购买'},{voiceover:'准备好了'});
  assert.equal(result.shots.filter(s=>s.voiceover==='准备好了').length,1);
  assert.equal(result.shots.filter(s=>s.voiceover==='出发').length,1);
});
