import test from 'node:test';
import assert from 'node:assert/strict';
import {caution,historyByAction,nextRepair,planningHints} from '../protocol/director-decisions.mjs';
import {filmReviewVersion} from '../protocol/film-review.mjs';
import {impactVersion} from '../protocol/impact.mjs';
const shot={id:'a',kind:'wan',visual_prompt:'A finger presses one top button and lifts.',start_seconds:0};
const take=(number,approved=false)=>({number,shotId:'a',videoUrl:'v'+number,prompt:shot.visual_prompt,review:{approved,status:'completed',motionClarityScore:4}});
const main={status:'completed',model:'H3',storyboard:{shots:[shot,{id:'b',kind:'wan'},{id:'cta',end_seconds:15}]},
 selectedShots:[{shotId:'a',attemptNumber:1},{shotId:'b',attemptNumber:3}],
 attempts:[take(1),take(2,true),{...take(3,true),shotId:'b',prompt:'A static display.'}]};
const issue={shotId:'a',time:1.1,evidence:'动作不可辨',repair:'展示手指按下之后的结果。',severity:'major',category:'marketing'};
const output={videoUrl:'/media/ad.mp4'};
const review={output:output.videoUrl,version:filmReviewVersion,issues:[issue]};
const impact={output:output.videoUrl,version:impactVersion,axes:{hook:{...issue,action:'recut',status:'weak'}}};
const run=(j=main,r=review)=>nextRepair({...j,filmReviews:{'ad.mp4':r}},output,impact,true);
test('risk families cover different categories without matching negative instructions',()=>{
 assert.equal(caution(shot).id,'precision');
 assert.equal(caution({visual_prompt:'Do not press the button.'}),undefined);
 assert.equal(caution({visual_prompt:'A hand unfolds the umbrella.'}).id,'shape');
 assert.equal(caution({visual_prompt:'She pours tea.'}).id,'liquid');
 assert.equal(caution({visual_prompt:'从左手递给右手'}).id,'transfer');
});
test('historical counts exclude repeats, unreviewed takes and different models',()=>{
 const stats=historyByAction([main,main,{...main,model:'other',attempts:[take(6)]},{...main,attempts:[{...take(4),reused:true},{...take(5),review:{status:'error'}}]}],'H3');
 assert.deepEqual(stats,{precision:{total:2,flagged:1}});
 assert.equal(planningHints(stats),'');
 assert.match(planningHints({precision:{total:3,flagged:2}}),/微小部件/);
});
test('proof failure outranks pacing, compatible approved alternate comes first',()=>{
 assert.deepEqual(run().numbers,[2,3]);
 const anchored=structuredClone(main);
 anchored.attempts[2].continuity={usedForGeneration:true,sourceVideoUrl:'v1'};
 assert.equal(run(anchored).kind,'reshoot');assert.match(run(anchored).note,/侧前方/);
 assert.equal(run({...main,takeComparison:{edges:{p2_3:{score:1}}}}).kind,'reshoot');
});
test('only route evidence for this exact output, no changes on missing evidence',()=>{
 assert.equal(run(main,{...review,output:'/old'}).kind,'recut');
 assert.equal(run(main,{...review,issues:[],audio:[{shotId:'b',time:3}]}).kind,'voice');
 assert.equal(run(main,{...review,issues:[{...issue,category:'layout'}]}).kind,'finish');
 assert.equal(nextRepair(main,output,null,true),null);
 assert.equal(nextRepair(main,output,impact,false).kind,'verify');
});

test('a coarse sell-point assessment cannot recommend a retake over focused verification', () => {
 const coarse = {...impact,axes:{proof:{...issue,action:'reshoot',status:'weak'}}};
 const result = status => nextRepair({...main,filmReviews:{'ad.mp4':{...review,issues:[],proofCheck:{
   ...issue, verification:'action', status, reason:'按键被遮挡，复查证据不足',
 }}}},output,coarse,true);
 assert.equal(result('uncertain').kind,'verify');
 assert.equal(result('seen'),null);
});
