import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detectShots} from '../server/reference-ad.mjs';
import {cameraPreview,referenceTiming,referenceTemplate,alignBeats} from '../protocol/reference-ad.mjs';
import {creativePreviewShots} from '../protocol/storyboard.mjs';
import {direct} from '../server/direction.mjs';

const size=64*36;
const source=Buffer.concat([Buffer.alloc(36*size,25),Buffer.alloc(72*size,190),Buffer.alloc(72*size,50)]);
const reference={segments:detectShots(source)};
test('hard cuts use source seconds; reject a single flash, short clips and oversize duration',()=>{
  assert.deepEqual(reference.segments.map(s=>s.end),[3,9,15]);
  const flash=Buffer.alloc(size*120,40);flash.fill(240,size*18,size*19);
  assert.equal(detectShots(flash).length,1);
  for(const n of [0,59,241])assert.throws(()=>detectShots(Buffer.alloc(n*size)));
});
test('time scaling honors explicit count and never exceeds the delivery duration',()=>{
  assert.deepEqual(referenceTiming(reference),[3,6,6]);
  assert.equal(referenceTiming(reference,4),null);
  assert.deepEqual(alignBeats(creativePreviewShots(15,true,{},{}),reference).map(b=>b.end_seconds),[3,9,13,15]);
  assert.throws(()=>referenceTemplate({segments:[{start:0,end:3},{start:5,end:12}]}));
  for(const n of [2,3,4,5]){
    const lengths=referenceTiming({segments:Array.from({length:n},(_,i)=>({start:i*2.5,end:(i+1)*2.5}))});
    assert.equal(lengths.reduce((x,y)=>x+y),15);
    assert.ok(lengths.at(-1)>=3);
  }
});
test('director gets reference timing before continuity and narration review',async()=>{
  let calls=0;
  const r=await direct({reference,product:{name:'耳机'},ask:async({schema,prompt})=>{
    if(!calls++){
      assert.equal(schema.properties.shots.minItems,3);
      assert.match(prompt,/3,6,6/);
      return {shots:Array.from({length:3},()=>({seconds:5,voiceover:''}))};
    }
    assert.ok(prompt.includes('"voiceBudget":9'));
    return {shots:[{line:'戴上。'},{line:''},{line:'耳机。'}]};
  }});
  assert.deepEqual(r.shots.map(s=>s.seconds),[3,6,6]);
});
test('preview camera follows explicit motion, supports scrubbing and leaves locked shots alone',()=>{
  assert.equal(cameraPreview('固定机位，手向右移',.4),null);
  assert.equal(cameraPreview('推进',0).transform,'scale(1)');
  assert.equal(cameraPreview('推进',1).transform,'scale(1.18)');
  assert.equal(cameraPreview('向左移',1).transform,'translateX(7%) scale(1.16)');
});
test('subtitle rhythm contains timing only, clipped at the video end',async()=>{
  const {subtitleIntervals}=await import('../server/reference-ad.mjs');
  const subtitles=subtitleIntervals('1\n00:00:01,100 --> 00:00:02,800\n第一句\n\n2\n00:00:14,200 --> 00:00:17,200\n第二句',15);
  assert.deepEqual(subtitles,[{start:1.1,end:2.8},{start:14.2,end:15}]);
  assert.deepEqual(referenceTemplate({...reference,subtitles:[...subtitles,{start:-2,end:15}]}).subtitles,subtitles);
});

test('video import accepts a silent single take, ignores subtitle words and cleans up invalid files',async()=>{
  const {mountReferenceAd}=await import('../server/reference-ad.mjs');
  const {default:express}=await import('express');
  const {default:ffmpeg}=await import('ffmpeg-static');
  const {execFileSync}=await import('node:child_process');
  const fs=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {once}=await import('node:events');
  const root=await fs.mkdtemp(tmpdir()+'/ref-import-');
  const app=express();
  mountReferenceAd(app,{storageRoot:root,ready:()=>false});
  const srv=app.listen(0,'127.0.0.1');
  try{
    await once(srv,'listening');
    const upload=async bytes=>{
      const data=new FormData();data.append('video',new Blob([bytes]),'example.mp4');
      return fetch('http://127.0.0.1:'+srv.address().port+'/api/reference-ad',{method:'POST',body:data});
    };
    assert.equal((await upload('not video')).status,422);
    await fs.writeFile(root+'/test.srt','1\n00:00:01,100 --> 00:00:02,800\nPrivate slogan\n\n');
    execFileSync(ffmpeg,['-v','error','-f','lavfi','-i','color=blue:s=160x90:r=24:d=6','-i',root+'/test.srt','-c:v','libx264','-c:s','mov_text',root+'/test.mp4']);
    const result=await upload(await fs.readFile(root+'/test.mp4'));
    const body=await result.json();
    assert.equal(result.status,200);
    assert.equal(body.template.segments.length,1);
    assert.equal(body.template.semantic,false);
    assert.deepEqual(body.template.subtitles,[{start:1.1,end:2.8}]);
    assert.ok(!JSON.stringify(body).includes('Private'));
    for(let i=0;i<20 && (await fs.readdir(root)).length>2;i++)await new Promise(r=>setTimeout(r,10));
    assert.deepEqual((await fs.readdir(root)).sort(),['test.mp4','test.srt']);
  }finally{srv.close();await fs.rm(root,{recursive:true,force:true})}
});
test('rehearsals stay within product and format and deduplicate repeated recuts',async()=>{
  const {rehearsalSets}=await import('../server/reference-ad.mjs');
  const shots=[{id:'hook',label:'开场'},{id:'detail',label:'结果'}];
  const job={id:'a',product:{name:'音箱'},duration:15,assetId:'x',outputFormat:'16:9',status:'completed',
    storyboard:{shots:[...shots,{id:'cta'}]},selectedShots:shots.map(s=>({shotId:s.id,videoUrl:'/media/'+s.id+'.mp4'}))};
  const opts={assetId:'x',name:'音箱',format:'16:9',count:2};
  assert.equal(rehearsalSets([job,{...job,id:'b'}],opts).length,1);
  for(const override of [{assetId:'other'},{product:{name:'耳机'}},{outputFormat:'9:16'},{selectedShots:[]}]){
    assert.equal(rehearsalSets([{...job,...override}],opts).length,0);
  }
});
