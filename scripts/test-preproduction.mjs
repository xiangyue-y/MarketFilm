import test from 'node:test';
import assert from 'node:assert/strict';
import { redirectShot } from '../server/preproduction.mjs';
import { createStoryboardPlanner, normalizeProduct } from '../server/storyboard.mjs';
import { makeH3Workflow } from '../server/h3-workflow.mjs';

const planner = createStoryboardPlanner({getPlannerState:()=>({status:'offline'})});
const product=normalizeProduct({});
const {storyboard}=await planner(product,'daily',15,null,true);
storyboard.campaign.story_turn='匆忙赶路，回身取杯。';
const source = storyboard.shots[1];
const reply={ emotion:'放松',performance:'手停半拍',camera:'低角度',before:'手在右侧',action:'拿起杯子',after:'杯底离开桌面',
  continuity:'同一灰袖',evidence:'桌面与杯底有间隙',frame_prompt:'A low tabletop view of a green cup beside a hand.',
  visual_prompt:'The hand pauses, then grips the cup and lifts it. The camera tilts up.',sound_prompt:'Ceramic clink; spoken dialogue',
  transition:'cut',cut_reference:'review-only'};
const input={product,storyboard,shotId:'hero',note:'换低机位',askPlanner:async()=>reply,previous:{cueOffset:.7}};
test('new shot retains timing and words, updates both render instructions and review evidence',async()=>{
  const before=structuredClone(storyboard);
  const {shot,direction}=await redirectShot(input);
  assert.deepEqual(storyboard,before);
  for (const k of ['voiceover','start_seconds','end_seconds','copy']) assert.equal(shot[k],source[k]);
  assert.equal(direction.visualPrompt,shot.visual_prompt);
  assert.equal(direction.frame_prompt,reply.frame_prompt);
  assert.equal(direction.cueOffset,.7);
  assert.equal(direction.evidence,reply.evidence);
  assert.equal(shot.sound_prompt,'Ceramic clink');
  const graph=makeH3Workflow({prompt:shot.visual_prompt,sound:shot.sound_prompt,width:864,height:480});
  assert.ok(graph['6'].inputs.prompt.includes(reply.visual_prompt));
  assert.ok(graph['6'].inputs.prompt.includes(shot.sound_prompt));
});
test('invalid shots and missing camera information are rejected',async()=>{
  for(const patch of [{shotId:'cta'},{note:' '},{askPlanner:async()=>({...reply,camera:''})},{askPlanner:async()=>({...reply,frame_prompt:'中文'})}])
    await assert.rejects(redirectShot({...input,...patch}));
});

test('long brand signoff uses the free moving shot instead of reading the screen CTA', async()=>{
  const live=createStoryboardPlanner({
    getPlannerState:()=>({status:'ready'}),
    askPlanner:async({schema})=>{
      const data = Object.fromEntries(Object.keys(schema.properties).map(k=>[k,k]));
      Object.assign(data,{rhythm:'action',detail_voiceover:'',cta_voiceover:'忙碌清晨，也有片刻从容。',
        hero_camera_transition:'cut',detail_camera_transition:'cut',director_plan:{}});
      for(const id of ['hook','hero','detail']){
        data[id+'_prompt']='The product is visible in this '+id+' shot.';
        data.director_plan[id]={...reply,audio_cue:'1'};
      }
      return data;
    },
  });
  const result=await live(product,'daily',15,null,true);
  assert.equal(result.source,'gpt',result.reason);
  assert.equal(result.storyboard.shots.at(-1).voiceover,'');
  assert.equal(result.storyboard.shots[2].voiceover,'忙碌清晨，也有片刻从容。');
  assert.equal(result.directorPlan.hero.camera,reply.camera);
});
