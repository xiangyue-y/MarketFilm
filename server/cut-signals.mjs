import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import ffmpeg from 'ffmpeg-static';
import {rawWindow} from '../protocol/director-cut.mjs';
const run = promisify(execFile);
async function decode(file,args) {
  const {stdout}=await run(ffmpeg,['-v','error','-i',file,...args,'pipe:1'],{encoding:'buffer',maxBuffer:8*1024*1024,timeout:20000});
  return stdout;
}

export async function motionTrace(file) {
  const bytes=await decode(file,['-an','-vf','scale=48:28,format=gray','-f','rawvideo']);
  const n=48*28,trace=[0];
  for(let i=n;i+n<=bytes.length;i+=n){
    let total=0;
    for(let k=i;k<i+n;k++) total+=Math.max(0,Math.abs(bytes[k]-bytes[k-n])-2);
    trace.push(total/n);
  }
  return trace;
}

// Keep the director's action intact. Optimize only the surrounding handles.
// Frame deltas measure change, not the subject's identity or the quality of a shot.
export function selectWindow(profile,beat,seconds,trace,opening=false) {
  const n=profile.frames, fps=profile.fps||24;
  const anchor=p=>Math.round((n-1)*p/100);
  const from=anchor(beat.first), to=anchor(beat.last);
  const base=rawWindow(profile,beat.trim);
  if(!Number.isInteger(from)||!Number.isInteger(to)||from>to||from<0||to>=n)return;
  const min=Math.min(n,Math.ceil(Math.max(1,seconds*(beat.trim==='full'?.66:.55))*fps));
  const startMax=Math.min(n-min,Math.max(0,from-2));
  const endMin=Math.min(n,to+3);
  const values=trace?.length===n ? trace : Array(n).fill(0);
  const limit=[...values].sort((a,b)=>a-b)[Math.floor(n*.85)] || .01;
  const sum=[0];
  for(const x of values)sum.push(sum.at(-1)+Math.min(1,x/limit));
  let best;
  for(let start=0;start<=startMax;start++){
    for(let end=Math.max(endMin,start+min);end<=n;end++){
      const length=end-start;
      const head=Math.max(1,Math.round(length*Math.min(.65,1/seconds)));
      const energy=(sum[end]-sum[start])/length;
      const startEnergy=(sum[start+head]-sum[start])/head;
      const speed=length/(seconds*fps);
      const excess=Math.max(0,from-start-.25*fps)+Math.max(0,end-to-.25*fps);
      const cost=.36*(Math.abs(start-base.start)+Math.abs(end-base.end))/n +
        1.15*excess/n + .58*Math.abs(Math.log(speed)) - .48*energy - (opening ? .6 : .08)*startEnergy;
      if(!best||cost<best.cost)best={start,end,cost};
    }
  }
  return best && {start:best.start,end:best.end};
}

// Pick a strong local onset for the chosen action, never stretch speech or music.
export async function soundtrackOffset(file,edit,duration) {
  if(!edit?.moment || edit.arc==='pause')return 0;
  const target=edit.moment.time+(edit.arc==='reveal' ? .32 : 0);
  const raw=await decode(file,['-vn','-ac','1','-ar','8000','-f','s16le']);
  return onsetOffset(raw,target,duration);
}
export function onsetOffset(raw,target,duration) {
  const span=Math.min(2,raw.length/16000-duration-.08);
  if(!(span>0) || !Number.isFinite(target))return 0;
  let loud=0,last=0,best=0,offset=0;
  for(let i=0;i+320<=raw.length;i+=320){
    const time=i/16000;
    if(time>target+span)break;
    let energy=0;
    for(let k=i;k<i+320;k+=2)energy+=Math.abs(raw.readInt16LE(k));
    const rise=energy-.5*(loud+last);
    if(time>=target && rise>best){best=rise;offset=time-target}
    loud=.7*loud+.3*energy;
    last=energy;
  }
  return Number(offset.toFixed(3));
}

// Match a repeated hand-off only when the viewpoint is genuinely similar.
// Use RMS luminance distance with a penalty for shortening either clip.
export async function matchSeam(files,profile,left,right,lengths,lock) {
  if(!left.range || !right.range || left.zoom>1 || right.zoom>1)return;
  const size=48*28;
  const [a,b]=await Promise.all(files.map(f=>decode(f,['-an','-vf','scale=48:28,format=gray','-f','rawvideo'])));
  if([a,b].some(x=>x.length!==profile.frames*size))return;
  const fps=profile.fps||24;
  const l=left.range.end-1,r=right.range.start;
  const low=Math.max(l-Math.round(fps*1.5),left.range.start+Math.ceil(lengths[0]*fps*.49)-1,lock.left??0);
  const high=Math.min(r+Math.round(fps*1.5),right.range.end-Math.ceil(lengths[1]*fps*.49),lock.right??profile.frames-1);
  function distance(x,y){
    let sum=0;
    for(let i=0;i<size;i++){
      const diff=a[x*size+i]-b[y*size+i];
      sum+=diff*diff;
    }
    return Math.sqrt(sum/size);
  }
  const original=distance(l,r);
  if(original<5 || original>58)return;
  let best={x:l,y:r,score:original};
  for(let x=l;x>=low;x--)for(let y=r;y<=high;y++){
    const score=distance(x,y)+2*(l-x+y-r)/fps;
    if(score<best.score)best={x,y,score};
  }
  if(best.score>original*.78 || best.score>23)return;
  left.range.end=best.x+1;
  right.range.start=best.y;
  return {before:original,after:distance(best.x,best.y)};
}
