import assert from 'node:assert/strict';
import {test} from 'node:test';
import {normalizeProposal, proposeCreatives} from '../server/creative-proposals.mjs';
import {assembleReview} from '../server/film-review.mjs';
import {openingRequest} from '../protocol/opening-frame.mjs';

const product = {name:'台灯', benefit:'触摸开关，折叠支架'};
function idea(approach,title,sellingPoint='触摸开关') {
  return {approach,title,sellingPoint,motivation:'夜间阅读',filmingRisk:'遮挡',
    opening:title+'前',action:title+'中',payoff:title+'后',proof:title,voiceover:''};
}
const set = {situation:idea('use','手指点亮'),result:idea('contrast','翻页开灯'),detail:idea('reveal','收起灯臂','折叠支架')};
test('silent review omits labels and copy and asks to replace just the repeated event',async()=>{
  let calls=0;
  const result=await proposeCreatives(async ({schema,prompt})=>{
    if(++calls===1)return set;
    if(calls===2){
      assert.ok(!prompt.includes('approach') && !prompt.includes('voiceover'));
      return {duplicates:['result']};
    }
    if(calls===4){
      assert.ok(prompt.includes('调整照明角度'));
      return {duplicates:[],recommendation:'result',why:'动作明确',reviews:{result:{hook:2,proof:2,payoff:1,risk:'注意遮挡'}}};
    }
    assert.deepEqual(schema.required,['result']);
    return {result:idea('process','调整照明角度','折叠支架')};
  },product,'ref',7);
  assert.equal(calls,4);
  assert.equal(result.proposals.at(-1).review.proof,2);
  assert.equal(result.proposals.at(-1).recommendation,'动作明确');
  assert.equal(result.proposals.length,3);
  assert.equal(result.proposals.at(-1).title,'调整照明角度');
});
test('unsupported benefit and invalid voiceover never pass through as facts',async()=>{
  const bad={...set,result:idea('contrast','开灯','护眼'),detail:{...set.detail,voiceover:'English'}};
  await assert.rejects(proposeCreatives(async()=>bad,product,'ref',8),/不足/);
});
test('legacy proposal and new opening context',()=>{
  const {title,opening,action,payoff}=set.detail;
  const old={id:'detail',title,opening,action,payoff};
  assert.deepEqual(normalizeProposal(old),old);
  const marketing=normalizeProposal({...old,...set.detail});
  const {context}=openingRequest({kind:'wan',visual_prompt:'motion'}, {visualPrompt:'motion',marketing},'1:1','img');
  assert.equal(context.proof,marketing.proof);
  assert.equal(context.filmingRisk,marketing.filmingRisk);
});
const review=(status,frame=2)=>assembleReview({
  samples:[{shotId:'hero',time:1},{shotId:'hero',time:3},{shotId:'cta',time:4}],
  observations:{hero:'台灯'},marketing:{...set.detail,shotId:'hero'},audio:[],
  result:{checks:{hero:{before:1,after:2,status:'seen',reason:'展示台灯'}},proofCheck:{status,frame,reason:'灯臂位置',repair:'调整机位'}},
});
test('valid evidence seeks the right moment, missing blocks, ambiguous or wrong frame never clears',()=>{
  assert.equal(review('seen').proofCheck.time,3);
  assert.equal(review('seen').verdict,'clear');
  assert.equal(review('missing').verdict,'blocked');
  assert.equal(review('missing').issues[0].category,'marketing');
  assert.equal(review('seen',3).verdict,'uncertain');
  assert.equal(review('missing',44).verdict,'uncertain');
  assert.equal(review('uncertain').verdict,'uncertain');
});
