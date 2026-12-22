import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {candidateGroups,candidateSeed,takeScore,rankCombinations,compareTakes,resolveSelection,mountTakeComparison} from '../server/take-combinations.mjs';
import {mountFinishRoutes} from '../server/finish-routes.mjs';

const take=(number,score=4,approved=true)=>({
  number,shotId:number<3?'a':'b',videoUrl:'/media/'+number+'.mp4',
  review:{status:'completed',approved,productIdentityScore:score,frames:[0,1,2].map(()=>({url:'/media/frame.jpg'}))}
});
const groups=()=>[[take(1,5),take(2)],[take(3,5),take(4)]];
const job=()=>({id:'source',status:'completed',referencePath:'test',product:{name:'sample'},outputFormat:'16:9',
  storyboard:{shots:[{id:'a',kind:'wan'},{id:'b',kind:'wan',end_seconds:15}]},outputs:{'16:9':{videoUrl:'/media/film.mp4'}},
  selectedShots:[{shotId:'a',attemptNumber:1},{shotId:'b',attemptNumber:3}],attempts:groups().flat()});
const edges={p1_3:{score:1,reason:'动作复位'},p1_4:{score:2},p2_3:{score:5,reason:'动作延续'},p2_4:{score:3}};
test('stable seeds and bounded combination search',()=>{
  const seeds=Array.from({length:15},(_,i)=>candidateSeed(2147483645,1+Math.floor(i/3),i%3+1));
  assert.equal(new Set(seeds).size,15);
  assert.equal(candidateSeed(2147483645,1,1),seeds[0]);
  const g=Array.from({length:5},(_,i)=>[1,2,3].map(n=>take(3*i+n)));
  assert.equal(rankCombinations(g).eligible,243);
  assert.throws(()=>rankCombinations([...g,g[0]]));
  assert.throws(()=>rankCombinations([[],g[0]]));
});
test('joint score can change a cut, never at the cost of a passed review',()=>{
  const g=groups(),r=rankCombinations(g,edges);
  assert.deepEqual(r.individual.numbers,[1,3]);
  assert.deepEqual(r.best.numbers,[2,3]);
  assert.equal(r.best.score,4.5*.65+5*.35);
  assert.deepEqual(r.best.reasons,['动作延续']);
  g[0][1].review.approved=false;
  assert.deepEqual(rankCombinations(g,edges).best.numbers,[1,4]);
});
test('dependent start or appearance excludes mismatched source takes',()=>{
  const g=groups();
  for(const t of g[1])t.continuity={usedForGeneration:true,sourceVideoUrl:g[0][1].videoUrl};
  const r=rankCombinations(g,edges);
  assert.equal(r.eligible,2);assert.equal(r.individual,null);
  assert.equal(r.best.numbers[0],2);
  g[1][0].continuity.usedForGeneration=false;
  assert.equal(rankCombinations(g,edges).eligible,3);
});
test('missing edge disables joins and missing reviews do not invent scores',()=>{
  const g=groups();
  const r=rankCombinations(g,{...edges,p1_4:null});
  assert.equal(r.semantic,false);assert.equal(r.best.joins,null);
  assert.deepEqual(r.best.numbers,r.local);
  for(const t of g.flat())t.review.unsupportedScoreFields=['productIdentityScore'];
  assert.equal(takeScore(g[0][0]).tier,0);
  assert.equal(rankCombinations(g).best.single,null);
});
test('atomic switch validates all shot ids and preserves source',()=>{
  const j=job();
  for(const numbers of [[1,3],[1],[3,2],[1,'4'],null,[1,1]])assert.throws(()=>resolveSelection(j,numbers));
  assert.deepEqual(resolveSelection(j,[2,4]).map(s=>s.attemptNumber),[2,4]);
  assert.equal(j.selectedShots[0].attemptNumber,1);
  for (const status of ['fail', 'unknown']) {
    j.attempts[1].technical = { status };
    assert.deepEqual(candidateGroups(j)[0].map(take => take.number), [1]);
    assert.throws(() => resolveSelection(j, [2,3]));
  }
  j.attempts[1].technical = { status: 'pass' };
  assert.equal(resolveSelection(j, [2,3])[0].attemptNumber, 2);
  j.attempts[1].error='failed';
  assert.throws(()=>resolveSelection(j,[2,3]));
});
test('one joint model request, concurrency, cache and cleanup on failure',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'combination-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await sharp({create:{width:50,height:50,channels:3,background:'red'}}).jpeg().toFile(path.join(root,'frame.jpg'));
  const j=job();let calls=0,handler;
  const deps={mediaRoot:root,storageRoot:root,askPlanner:async({imagePaths,schema})=>{
    calls++;
    assert.equal(imagePaths.length,2);
    assert.deepEqual(schema.required.sort(),Object.keys(edges).sort());
    return edges;
  }};
  mountTakeComparison({post:(_,fn)=>handler=fn},{...deps,jobs:new Map([[j.id,j]]),updateJob:async(j,patch)=>Object.assign(j,patch)});
  const req=()=>handler({params:{id:j.id}},{json:({report})=>assert.equal(report.semantic,true)});
  await Promise.all([req(),req()]);await req();assert.equal(calls,1);
  assert.equal((await compareTakes(j,{...deps,askPlanner:async()=>{throw Error('timeout')}})).semantic,false);
  assert.deepEqual(await fs.readdir(root),['frame.jpg']);
});
test('reuse only identical combinations and voice, compose once per change',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'select-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  let handler;const j=job(),jobs=new Map([[j.id,j]]),renders=[];
  mountFinishRoutes({post:(route,fn)=>{if(route.endsWith('select-take'))handler=fn}},
    {jobs,mediaRoot:root,runningExports:new Set(),publicJob:j=>j,updateJob:async()=>{},
      composeAd:async(_,takes,ref,file,format,donor)=>{renders.push(takes.map(t=>t.number));assert.equal(donor.videoUrl,'/media/film.mp4');await fs.writeFile(file,'ok');return {}}});
  const request=numbers=>handler({params:{id:j.id},body:{numbers}},{status(){return this},json:data=>data});
  assert.equal((await request([2,3])).reused,false);
  assert.equal((await request([2,3])).reused,true);
  assert.equal((await request([2,4])).reused,false);
  assert.deepEqual(renders,[[2,3],[2,4]]);
  assert.ok((await request([3,2])).error);
});
test('retry only a failed variant, keep existing edges and never overwrite the exported selection',async()=>{
  const j=job();
  j.attempts[0].variant=1;j.attempts[0].review={status:'error'};
  j.takeComparison={...rankCombinations([j.attempts.slice(0,2),j.attempts.slice(2)],edges),edges};
  let handler,calls=0;
  mountTakeComparison({post:(_,fn)=>handler=fn},{jobs:new Map([[j.id,j]]),updateJob:async(j,p)=>Object.assign(j,p),
    recheck:async()=>{calls++;return take(1,5).review}});
  const retry=n=>handler({params:{id:j.id},body:{retry:n}},{status(){return this},json:data=>data});
  assert.ok((await retry(3)).error);
  const data=await retry(1);
  assert.equal(data.report.semantic,true);
  assert.deepEqual(data.report.best.numbers,[2,3]);
  assert.deepEqual(j.selectedShots.map(s=>s.attemptNumber),[1,3]);
  assert.ok((await retry(1)).error);
  assert.equal(calls,1);
});
test('manual choices outside the displayed shortlist use exactly the same score',async()=>{
  const {scoreSelection}=await import('../protocol/take-ranking.mjs');
  const g=groups(),r=rankCombinations(g,edges);
  assert.deepEqual(scoreSelection([g[0][1],g[1][0]],edges),r.best);
  assert.equal(scoreSelection([g[0][1],g[1][0]],{}),null);
  assert.deepEqual(r.individual.joinScores,[1]);
});
test('flag weak joins on the chosen path even after a different recommendation',async()=>{
  const {checkJoins}=await import('../protocol/take-ranking.mjs');
  const g=groups(),r={...rankCombinations(g,edges),edges};
  assert.equal(checkJoins(r,[g[0][1],g[1][0]]),false);
  assert.equal(checkJoins(r,[g[0][0],g[1][0]]),true);
  assert.equal(checkJoins({semantic:false},[]),true);
  assert.equal(checkJoins(undefined,[]),false);
});
