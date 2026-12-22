export function takeScore(take){
  const r=take.review;
  if(r?.status!=='completed')return {tier:0,score:0};
  const keys=['productIdentityScore','promptMatchScore','motionClarityScore','artifactScore']
    .filter(k=>!r.unsupportedScoreFields?.includes(k) && Number.isInteger(r[k]) && r[k]>=1 && r[k]<=5);
  if(!keys.length)return {tier:0,score:0};
  const score = keys.reduce((sum,k)=>sum+r[k],0)/keys.length;
  // Keep measured motion as a small preference among otherwise comparable semantic reviews.
  const action = take.trackedAction?.referenceConfirmed && take.trackedAction;
  const motionPreference = action?.status === 'observed' ? .05 : action?.status === 'opposite' ? -.05 : 0;
  return {tier:r.approved===true?2:1,score:Math.min(5,Math.max(1,score+motionPreference))};
}
export function technicalEligible(take) {
  return !take.technical || take.technical.status === 'pass';
}

export function candidateGroups(job){
  return job.storyboard.shots.filter(s=>s.kind==='wan').map(s=>
    job.attempts.filter(t=>t.shotId===s.id && t.videoUrl && !t.error && technicalEligible(t)));
}
export const edgeId=(a,b)=>'p'+a.number+'_'+b.number;
export function linked(a,b){
  const anchor=b.continuity;
  return !anchor?.usedForGeneration || (anchor.sourceVideoUrl ? anchor.sourceVideoUrl===a.videoUrl :
    anchor.shotId===a.shotId && anchor.attemptNumber===a.number);
}

// Exhaustive search is bounded to 3^5. Exclude incompatible generation anchors,
// then minimize failed/unreviewed takes before comparing visual merit and joins.
export function rankCombinations(groups,edges={}){
  if(groups.length<2||groups.length>5||groups.some(g=>!g.length||g.length>3))throw Error('需要 2–5 镜，每镜 1–3 个可用候选。');
  const candidates=groups.map(g=>g.map(t=>({...takeScore(t),take:t})).sort((a,b)=>b.tier-a.tier||b.score-a.score));
  const local=candidates.map(g=>g[0].take.number);
  const total=groups.reduce((n,g)=>n*g.length,1);
  let paths=[{takes:[],joins:[],approved:0,known:0,quality:0}];
  for(const group of candidates){
    paths=paths.flatMap(p=>group.flatMap(({take,score,tier})=>{
      const last=p.takes.at(-1);
      if(last&&!linked(last,take))return [];
      const edge=last&&edges[edgeId(last,take)];
      return [{takes:[...p.takes,take],joins:last?[...p.joins,edge||null]:[],
        approved:p.approved+Number(tier===2),known:p.known+Number(tier>0),quality:p.quality+score}];
    }));
  }
  if(!paths.length)throw Error('没有能沿用前镜参考的完整组合。');
  const semantic=paths.every(p=>p.joins.every(e=>Number.isInteger(e?.score)&&e.score>=1&&e.score<=5));
  const ranked=paths.map(p=>{
    return scorePath(p,semantic);
  }).sort((a,b)=>b.approved-a.approved||b.known-a.known||b.score-a.score);
  const same=p=>p.numbers.every((n,i)=>n===local[i]);
  return {total,eligible:ranked.length,semantic,local,individual:ranked.find(same)||null,best:ranked[0],alternatives:ranked.slice(1,4)};
}

function scorePath(p,semantic){
  const single=p.known?p.quality/p.known:null;
  const joins=semantic?p.joins.reduce((s,e)=>s+e.score,0)/p.joins.length:null;
  return {numbers:p.takes.map(t=>t.number),approved:p.approved,known:p.known,single,joins,
    joinScores:semantic?p.joins.map(e=>e.score):[],reasons:semantic?p.joins.map(e=>e.reason):[],score:semantic ? (p.known ? .65*single+.35*joins:joins):single};
}

export function scoreSelection(takes,edges){
  if(!edges || takes.some((t,i)=>i && !linked(takes[i-1],t)))return null;
  const joins=takes.slice(1).map((t,i)=>edges[edgeId(takes[i],t)]);
  if(joins.some(e=>!e))return null;
  const scores=takes.map(takeScore);
  return scorePath({takes,joins,approved:scores.filter(s=>s.tier===2).length,
    known:scores.filter(s=>s.tier>0).length,quality:scores.reduce((sum,s)=>sum+s.score,0)},true);
}

// Selected takes may differ from the recommendation after manual editing.
export function checkJoins(report,takes){
  if(!report)return false;
  if(!report.semantic)return true;
  const selection=scoreSelection(takes,report.edges)||
    [report.best,report.individual,...report.alternatives].find(p=>p?.numbers.every((n,i)=>n===takes[i]?.number));
  return !selection || (selection.joinScores?.some(n=>n<=2) ?? selection.joins<=2);
}
