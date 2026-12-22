// Integer frame budgets keep concatenation, narration and the end card on one clock.
function distribute(units,total) {
  const frames=units.map(x=>x.min);
  let left=total-frames.reduce((a,b)=>a+b,0);
  if(left<0)return null;
  while(left--){
    let pick=-1,best=-Infinity;
    for(const [i,u] of units.entries()){
      if(frames[i]>=u.max)continue;
      const priority=u.weight/(frames[i]+.5);
      if(priority>best){best=priority;pick=i}
    }
    if(pick<0)return null;
    frames[pick]++;
  }
  return frames;
}

export function paceShots(shots,cues,{trace,proofId,moment}={}) {
  const moving=shots.slice(0,-1);
  if(moving.length<2 || moving.length>5)return null;
  const units=moving.map((s,i)=>{
    const start=s.start_seconds,end=s.end_seconds,length=end-start;
    const cue=cues.find(c=>c.shotId===s.id && c.spoken);
    const keep=cue?Math.min(end,cue.end+.12)-Math.max(start,cue.start-.09):0;
    // Leave room for breaths, and never stretch footage or accelerate speech.
    const floor=Math.ceil(24*(keep+.15*(length-keep))-1e-7);
    const bins=[];
    for(let t=start;t<end;t+=.5){
      const changes=trace?.slice(t*24+1,(t+.5)*24)||[];
      // Ignore hard cuts and single-frame flashes.
      const energy=changes.length ? changes.sort((a,b)=>a-b)[Math.floor(changes.length*.65)] : .6;
      const important=moment>=t && moment<t+.5;
      bins.push({start:t,end:t+.5,min:4,max:12,weight:important?2:.55+Math.min(1,Math.sqrt(energy/2))});
    }
    const mean=bins.reduce((sum,b)=>sum+b.weight,0)/bins.length;
    const opening=i===0 && moving.length>=3;
    return {bins,min:Math.max(floor,bins.length*4,24),max:Math.min(length*24,opening?96:144),
      weight:Math.sqrt(length)*(.65+mean*.35)*(opening ? .59 : 1)*(proofId===s.id?1.2:1)};
  });
  if(units.some(u=>u.min>u.max || !Number.isFinite(u.min)))return null;
  const frames=distribute(units,192);
  if(!frames)return null;
  return units.map(({bins},i)=>{
    const sizes=distribute(bins,frames[i]);
    return {duration:frames[i]/24,parts:bins.map(({start,end},j)=>({start,end,duration:sizes[j]/24}))};
  });
}

export function mapPictureTime(parts,time){
  let elapsed=0;
  for(const p of parts){
    if(time<p.end)return elapsed+(time-p.start)*p.duration/(p.end-p.start);
    elapsed+=p.duration;
  }
  return elapsed;
}
