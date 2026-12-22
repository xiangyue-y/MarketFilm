import {nextRepair} from '../protocol/director-decisions.mjs';
import {useState} from 'react';
import {actionProofAxis,impactAxes,impactLabels,impactKey,impactVersion} from '../protocol/impact.mjs';
import {filmReviewVersion} from '../protocol/film-review.mjs';
import {hasClosingOverlay} from '../protocol/storyboard.mjs';

export default function AdImpact({onTrial,onFinish,job,output,onSeek,onRevise,onNarration,onCut}) {
  const [local,setLocal]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [selection,setSelection]=useState('');
  const report=local || job.impact?.[impactKey(output)];
  const film=job.filmReviews?.[impactKey(output)];
  const proof=film?.version===filmReviewVersion && film.output===output.videoUrl ? actionProofAxis(film.proofCheck) : null;
  const axes=report?.version===impactVersion && report.output===output.videoUrl
    ? { ...report.axes, ...(proof && {proof}) } : null;
  const repair=nextRepair(job,output,report,!!onCut);
  const routes={
    swap:['试换已通过的原片',()=>onTrial(repair)],
    reshoot:['带方案去重拍',()=>onRevise(repair.shotId,repair.time,repair.note)],
    finish:['调整成片包装',()=>onFinish(repair.shotId,repair.time)],
    recut:['预览剪辑建议',()=>onCut(repair.note)],
    voice:['编辑配音',()=>onNarration(repair.shotId,repair.time)],
    verify:['定位复核',()=>onSeek(repair.time)]
  };
  const pending=busy || (job.impactState==='pending' && !axes);
  const focus=selection || Object.keys(axes||{}).find(key=>axes[key].status==='weak') || Object.keys(axes||{}).find(key=>axes[key].status==='unknown') || 'hook';
  const item=axes?.[focus];
  const previous=job.recut?.sourceImpact?.axes?.[focus];
  const target=item?.shotId==='cta' && hasClosingOverlay(job.storyboard)?'detail':item?.shotId;
  const canShoot=job.selectedShots?.some(s=>s.shotId===target && s.videoUrl);
  async function inspect(){
    setBusy(true);setError('');
    try{
      const res=await fetch('/api/jobs/'+job.id+'/impact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({videoUrl:output.videoUrl})});
      const data=await res.json();
      if(!res.ok)throw Error(data.error);
      setLocal(data.report);
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  return <section className="impact-panel" aria-label="广告表现">
    {repair && <div className="take-verdict">
      <strong>优先处理 · <button type="button" className="text-button" onClick={()=>onSeek(repair.time)}>{repair.time.toFixed(2)} 秒 ↗</button></strong>
      <p>{repair.evidence}</p>
      <button type="button" className="text-button" onClick={routes[repair.kind][1]}>{routes[repair.kind][0]}</button>
    </div>}
    {!axes ? <div className="impact-start">
      <button className="text-button" disabled={pending} onClick={inspect}>{pending?'正在分开检查前两秒与全片…':'分析广告表现'}</button>
      {!pending && <small>开场、故事、卖点、品牌</small>}
    </div> : <>
      <div className="impact-options" role="group" aria-label="定位广告表现">
        {Object.entries(impactAxes).map(([key,label])=><button key={key} type="button" aria-pressed={key===focus} data-status={axes[key].status}
          onClick={()=>{setSelection(key);onSeek(axes[key].time)}}>
          <b>{label}</b><span>{impactLabels[axes[key].status]}</span>
        </button>)}
      </div>
      <p><button className="text-button" onClick={()=>onSeek(item.time)}>{item.time.toFixed(2)} 秒 ↗</button> {item.evidence}</p>
      {previous && <details><summary>剪辑前{impactLabels[previous.status]} → 本版{impactLabels[item.status]}</summary>
        <p>原版 {previous.time.toFixed(2)} 秒 · {previous.evidence}</p>
      </details>}
      {item.status!=='clear' && item.repair && <p>{item.repair}</p>}
      <div className="impact-start">
        <small>根据画面评估开场、故事和卖点展示</small>
        {(item.action==='verify'||(item.action==='reshoot'&&!canShoot)||(item.action==='recut'&&!onCut)) &&
          <button className="text-button" onClick={()=>onSeek(item.time)}>定位画面复核</button>}
        {item.action==='recut' && onCut && <button className="text-button" onClick={()=>onCut(item.repair)}>带建议去剪辑</button>}
        {item.action==='reshoot' && canShoot && <button className="text-button" onClick={()=>onRevise(target,item.time,item.repair)}>修改这一镜</button>}
        {item.action==='voice' && <button className="text-button" onClick={()=>onNarration(target,item.time)}>改旁白</button>}
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
