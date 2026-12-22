import test from 'node:test';
import assert from 'node:assert/strict';
import {compactTimeline} from '../server/compact-cut.mjs';
import {mapPictureTime} from '../server/compact-pacing.mjs';
const shots=[[0,4],[4,9],[9,13],[13,15]].map(([start_seconds,end_seconds],i)=>({
  id:['hook','hero','detail','cta'][i],start_seconds,end_seconds
}));
const cues=[[1,2.12],[5,7.4],[9.08,11.56]].map(([start,end],i)=>({shotId:shots[i].id,spoken:true,start,end}));
test('long closing lines borrow time without shortening speech or the end card',()=>{
  const cut=compactTimeline(shots,cues);
  assert.ok(cut.video[0].duration<2);
  assert.ok(cut.video[2].duration>2.48);
  assert.equal(cut.video.at(-1).duration,2);
  assert.equal(cut.video.flatMap(v=>v.parts||v).reduce((sum,p)=>sum+Math.round(p.duration*24),0),240);
  for(const [i,c] of cut.captions.entries()){
    assert.ok(Math.abs(c.end-c.start-cues[i].end+cues[i].start)<.0001);
    assert.ok(c.end<=8 && (!i || c.start>=cut.captions[i-1].end));
  }
});
test('motion and music cues receive time within a shot without changing its boundaries',()=>{
  const trace=Array(360).fill(0);trace.fill(4,120,144);
  const cut=compactTimeline(shots,[],{trace,moment:7.1,proofId:'hero'});
  const parts=cut.video[1].parts;
  assert.ok(parts[2].duration>parts[0].duration);
  assert.ok(parts[6].duration>=parts[2].duration);
  assert.ok(Math.abs(mapPictureTime(parts,9)-cut.video[1].duration)<.0001);
  assert.equal(compactTimeline(shots,shots.slice(0,3).map(s=>({shotId:s.id,start:s.start_seconds,end:s.end_seconds,spoken:true}))),null);
});
test('unspoken captions track the variable picture clock',()=>{
  const trace=Array(360).fill(0);trace.fill(3,98,120);
  const cut=compactTimeline(shots,[{shotId:'hero',start:4,end:5,spoken:false}],{trace});
  assert.equal(cut.captions[0].end,cut.video[0].duration+mapPictureTime(cut.video[1].parts,5));
});
