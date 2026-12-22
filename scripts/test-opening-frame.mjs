import test from 'node:test';
import assert from 'node:assert/strict';
import {openingRequest,frameVerdict,normalizeFrameContext} from '../protocol/opening-frame.mjs';
import {createStoryboardPlanner,normalizeProduct} from '../server/storyboard.mjs';
import {redirectShot} from '../server/preproduction.mjs';
import {makeH3Workflow} from '../server/h3-workflow.mjs';

const shot={label:'慢移',kind:'wan',visual_prompt:'Arc left around a stationary speaker.'};
const d={camera:'侧面',visualPrompt:shot.visual_prompt,frame_prompt:'A single speaker in a dark recording room.'};
test('a static product does not inherit a person, a camera preset or the example product',()=>{
  const request=openingRequest(shot,d,'1:1','asset');
  assert.equal(request.prompt,d.frame_prompt);
  assert.deepEqual(request.context,{camera:'侧面',motion:shot.visual_prompt});
  assert.equal(request.sourceId,'asset');
  assert.equal(request.format,'1:1');
  assert.equal(openingRequest({...shot,kind:'text'},d),null);
  assert.equal(openingRequest({...shot,reference_mode:'scene'},d),null);
});
test('manual edits supersede stale framing, scene continuity is optional',()=>{
  const edited={...shot,visual_prompt:'Rain runs down the transparent canopy.'};
  const request=openingRequest(edited,d,'9:16','other','earlier');
  assert.equal(request.prompt,edited.visual_prompt);
  assert.deepEqual(request.context,{motion:edited.visual_prompt});
  assert.equal(request.continuityId,'earlier');
  assert.throws(()=>normalizeFrameContext({camera:[]}));
});
test('a missed starting state or uncertain framing prevents an automatic pass',()=>{
 const ok={identity:'pass',readiness:'pass',space:'pass',composition:'pass'};
 assert.ok(frameVerdict(ok).approved);
 for(const key of Object.keys(ok))for(const value of ['fail',undefined,'uncertain'])
   assert.ok(!frameVerdict({...ok,[key]:value}).approved);
});
for (const duration of [7,8,15]) test(duration+'s supports directed shots and first-frame conditioning',async()=>{
  const product=normalizeProduct({name:'旅行背包',benefit:'双侧口袋'});
  const planner=createStoryboardPlanner({getPlannerState:()=>({status:'offline'})});
  const {storyboard}=await planner(product,'daily',duration,null,true);
  const source=storyboard.shots.find(s=>s.kind==='wan');
  const {shot,direction}=await redirectShot({product,storyboard,shotId:source.id,note:'对焦拉链',askPlanner:async()=>({
    emotion:'期待',performance:'拉链滑动',camera:'微距',before:'闭合',action:'拉开',after:'打开',
    continuity:'同一个拉链',evidence:'可见开口',frame_prompt:'A close view of a closed zipper.',
    visual_prompt:'A zipper opens slowly in a macro shot.',sound_prompt:'zip',transition:'cut',cut_reference:'review-only',
  })});
  const req=openingRequest(shot,direction,'16:9','asset');
  assert.equal(req.context.before,'闭合');
  assert.equal(req.prompt,direction.frame_prompt);
  const graph=makeH3Workflow({prompt:shot.visual_prompt,uploadedImage:{name:'original.png'},firstFrame:{name:'opening.png'}});
  assert.equal(graph['19'].inputs.frame_idx,0);
  assert.equal(graph['18'].inputs.image,'opening.png');
  assert.equal(graph['5'].inputs.image,'original.png');
  assert.deepEqual(graph['10'].inputs.conditioning,['19',0]);
});

test('a three-shot opening can withhold the product without removing later references',async()=>{
  const {validateBoard}=await import('../server/storyboard.mjs');
  const planner=createStoryboardPlanner({getPlannerState:()=>({status:'offline'})});
  const {storyboard}=await planner(normalizeProduct({name:'运动鞋'}),'daily',15,null,true);
  const [hook,hero]=storyboard.shots;
  hook.reference_mode='scene';
  assert.equal(validateBoard(storyboard).shots[1].reference_mode,undefined);
  assert.equal(openingRequest(hook,null,'9:16','img'),null);
  const graph=makeH3Workflow({prompt:'A runner turns the corner.'});
  assert.equal(graph['6'].inputs['ref_images.ref_image_0'],undefined);
  assert.doesNotMatch(graph['6'].inputs.prompt,/Picture 1/);
  hero.reference_mode='scene';
  assert.throws(()=>validateBoard(storyboard),/情境镜头/);
  delete hero.reference_mode;
  hook.start_frame_asset_id='d'.repeat(64);
  assert.throws(()=>validateBoard(storyboard),/情境镜头/);
});
