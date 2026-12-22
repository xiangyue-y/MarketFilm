import {filmReviewVersion} from './film-review.mjs';
import {actionProofAxis,impactKey,impactVersion} from './impact.mjs';
import {takeScore,linked,edgeId} from './take-ranking.mjs';

// Match intended actions, never product names or failure descriptions.
const risks=[
  ['precision','微小部件操作',/按下|按压|回弹|拨动|旋钮|扣紧|\b(?:press(?:es|ing|ed)?|depress(?:es|ing)?|push(?:es|ing)?)\b.{0,44}\b(?:button|key|switch|control)s?\b|\b(?:dial|switch) (?:turns|clicks)/i,
    '用侧前方近景露出接触边缘，固定主体，只做一次操作。保留操作前后状态，不用遮挡或虚构反馈代替结果。'],
  ['transfer','手部交接',/递给|接过|换手|转交|\b(?:hands? (?:it |\w+ )?over|passes .{1,40} to|other hand takes|hand[- ]off)\b/i,
    '以稳定支撑面作为交接点，先放稳再接取，保持物体朝向和数量，避免双手同时遮挡。'],
  ['liquid','液体流动',/倒入|倾倒|注入|液面|泼洒|\b(?:pour(?:s|ing|ed)?|splashes|liquid level)\b/i,
    '固定容器与出口的位置，侧拍流动起点和液面变化，同一镜只保留一次倾倒。'],
  ['shape','展开或折叠',/撑开|折叠起来|展开|收拢|\b(?:unfolds?|folds up|opens? (?:the |an? )?(?:umbrella|lid)|collapses)\b/i,
    '完整露出结构和运动空间，固定转轴，只展示一次状态变化，避免同时转场或环绕。'],
  ['lift','抓取与放置',/拿起|提起|放回|放下|抓起|\b(?:lifts?|picks? up|sets? down|puts? down|places? .{1,32} on)\b/i,
    '侧面露出握点和支撑面，让接触先于移动，落稳后再松手。保持同一只手与同一件商品。'],
];
function tags(shot,plan){
  const intent=[plan?.action,plan?.evidence,shot.visual_prompt].filter(Boolean).join('。')
    .replace(/(?:禁止|不许|不得|不要|避免|不再|不能|\b(?:never|without|avoid|no|do not|does not|did not)\b)[^。；，,;.]+/gi,'');
  const matched=risks.filter(([, ,pattern])=>pattern.test(intent));
  return matched.some(([id])=>id==='precision') ? matched.filter(([id])=>id!=='lift'):matched;
}
export function historyByAction(jobs,model){
  const seen=new Set(),stats={};
  for(const j of jobs){
    if(j.model!==model || j.status!=='completed'||j.shotSelection||j.recut||j.directorCut)continue;
    for(const t of j.attempts||[]){
      if(!t.videoUrl||seen.has(t.videoUrl)||t.error||t.reused||t.review?.status!=='completed'||typeof t.review.approved!=='boolean')continue;
      seen.add(t.videoUrl);
      for(const [id] of tags({visual_prompt:t.prompt||t.generationInput?.renderPrompt},null)){
        const group=stats[id]??={total:0,flagged:0};
        group.total++;
        if(!t.review.approved)group.flagged++;
      }
    }
  }
  return stats;
}
export function caution(shot,plan,stats={}){
  return tags(shot,plan).map(([id,label,,advice])=>({id,label,advice,...stats[id]}))
    .at(0);
}
export function planningHints(stats={}){
  const hints=risks.filter(([id])=>stats[id]?.total>=3 && stats[id].flagged*2>=stats[id].total)
    .map(([id,label,,advice])=>label+'（同模型历史原片 '+stats[id].flagged+'/'+stats[id].total+' 未过单镜质检）'+advice);
  return hints.length?'仅在创意需要相应动作时参考以下拍摄经验。未通过可能另有原因，不要为了规避风险删掉核心卖点或加入无关动作。'+hints.join(' '):'';
}

function alternative(job,id){
  const selected=job.selectedShots||[];
  const index=selected.findIndex(s=>s.shotId===id);
  if(index<0 || job.storyboard.shots.at(-1)?.end_seconds!==15 || job.userRevision || job.directorCut || selected.length!==job.storyboard.shots.length-1)return;
  const takes=selected.map(s=>job.attempts.find(t=>t.number===s.attemptNumber));
  if(takes.some(t=>!t)||takes[index].review?.approved===true)return;
  const edges=job.takeComparison?.edges;
  const safe=(a,b)=>!a||!b|| (linked(a,b)&&(!edges||edges[edgeId(a,b)]?.score>=3));
  const candidate=job.attempts.filter(t=>t.shotId===id && t.videoUrl && !t.error && takeScore(t).tier===2 &&
    safe(takes[index-1],t)&&safe(t,takes[index+1])).sort((a,b)=>takeScore(b).score-takeScore(a).score)[0];
  if(candidate)return takes.map((t,i)=>i===index?candidate.number:t.number);
}

export function nextRepair(job,output,impact,canCut){
  const saved=job.filmReviews?.[impactKey(output)];
  const review=saved?.version===filmReviewVersion && saved.output===output.videoUrl?saved:null;
  const axes=impact?.version===impactVersion && impact.output===output.videoUrl?impact.axes:{};
  const problems=review?.issues||[];
  const gap=review?.audio?.[0];
  const proof=review?.proofCheck;
  const verifiedProof=actionProofAxis(proof);
  const major=problems.find(x=>x.severity==='major');
  const issue=major || (proof?.status==='missing'?{...proof,evidence:proof.reason,repair:proof.proof,category:'marketing'}:null)
    || (gap && {...gap,category:'copy',evidence:'这一段旁白没有声音。'})
    || problems[0]
    || (verifiedProof?.status==='unknown' && verifiedProof)
    || [verifiedProof ? null : axes.proof, axes.story, axes.hook, axes.brand].find(x=>x?.status==='weak');
  if(!issue)return null;
  const {shotId,time=0,evidence,category,action}=issue;
  const target={shotId,time,evidence};
  if(category==='copy'||action==='voice')return {...target,kind:'voice'};
  if(category==='layout')return {...target,kind:'finish'};
  if(action==='verify'||!issue.repair)return {...target,kind:'verify'};
  if(action==='recut')return {...target,kind:canCut?'recut':'verify',note:issue.repair};
  const shot=job.storyboard.shots.find(s=>s.id===shotId && s.kind==='wan');
  if(!shot||!job.selectedShots?.some(s=>s.shotId===shotId))return {...target,kind:'verify'};
  const numbers=alternative(job,shotId);
  if(numbers)return {...target,kind:'swap',numbers,start:Math.max(0,shot.start_seconds-1)};
  const risk=caution(shot,job.directorPlan?.[shotId]);
  const advice=risk && ['marketing','physics'].includes(category)?risk.advice:'';
  return {...target,kind:'reshoot',note:[issue.repair,advice].filter(Boolean).join(' ').slice(0,300)};
}
