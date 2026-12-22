import {filmReviewVersion,reviewLabels} from '../protocol/film-review.mjs';
import {useEffect,useRef,useState} from 'react';
import {candidateGroups,linked,scoreSelection} from '../protocol/take-ranking.mjs';
import {RehearsalClip} from './ReferenceAd.jsx';
import {frameStyle} from './ui.jsx';
import {primaryFormat} from '../protocol/presentation.mjs';
import './take-combinations.css';

const same=(a,b)=>a?.length===b.length && a.every((n,i)=>n===b[i]);

export function CombinationPreview({job,trial,onClose}){
  const box=useRef(null);
  const [time,setTime]=useState(trial.start);
  const cursor=useRef(trial.start);
  const [playing,setPlaying]=useState(true);
  const shots=job.storyboard.shots.filter(s=>s.kind==='wan');
  const end=job.storyboard.shots.at(-1).end_seconds;
  const index=Math.max(0,shots.findLastIndex(s=>s.start_seconds<=time));
  const shot=shots[index];
  const take=job.attempts.find(t=>t.number===trial.numbers[index]);
  useEffect(()=>{
    if(box.current.getBoundingClientRect().bottom>innerHeight || box.current.getBoundingClientRect().top<0)
      box.current.scrollIntoView({block:'center'});
  },[]);
  useEffect(()=>{
    if(!playing)return;
    let frame;
    const start=performance.now()-cursor.current*1000;
    const tick=now=>{
      const next=Math.min(end,(now-start)/1000);
      cursor.current=next;setTime(next);
      if(next>=end)setPlaying(false);
      else frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  },[playing,end]);
  return <div ref={box} className="take-player">
    <div style={frameStyle(primaryFormat(job))} className="take-screen">
      <RehearsalClip key={take.number} title="候选试播" clip={{url:take.videoUrl,label:shot.label+' · #'+take.number}}
        time={time-shot.start_seconds} duration={(shots[index+1]?.start_seconds??end)-shot.start_seconds} playing={playing}/>
    </div>
    <div><button className="text-button" onClick={()=>{if(time>=end){cursor.current=0;setTime(0)}setPlaying(!playing)}}>{playing?'暂停':'播放'}</button>
    <input aria-label="候选试播进度" type="range" min="0" max={end} step=".05" value={time} onChange={e=>{setPlaying(false);cursor.current=+e.target.value;setTime(cursor.current)}}/>
    <small>{time.toFixed(1)}s</small><button className="text-button" onClick={onClose}>返回成片</button></div>
    <small>静音原片试播 · 合成后保留配音与片尾，裁切以成片为准</small>
  </div>;
}

export function TakeCombinations({job,voiceVersion,onOpen,onUpdate,onRevise,output,trial,onTrial}){
  const panel=useRef(null);
  useEffect(()=>{if(trial && panel.current)panel.current.open=true},[trial]);
  const [working,setWorking]=useState('');
  const [error,setError]=useState('');
  const report=job.takeComparison;
  const shots=job.storyboard.shots.filter(s=>s.kind==='wan');
  const groups=candidateGroups(job);
  if(shots.length<2||shots.length!==job.selectedShots.length||groups.some(g=>!g.length||g.length>3)||groups.every(g=>g.length===1))return null;
  const saved=job.filmReviews?.[output.videoUrl.split('/').at(-1)];
  const film=saved?.version===filmReviewVersion?saved:null;
  const current=job.selectedShots.map(s=>s.attemptNumber);
  const numbers=trial?.numbers||current;
  const changed=!same(current,numbers);
  const chosen=numbers.map((n,i)=>groups[i].find(t=>t.number===n));
  const conflict=chosen.some((t,i)=>i && !linked(chosen[i-1],t));
  const options=report ? [report.best,report.individual,...report.alternatives].filter((p,i,list)=>p && list.findIndex(q=>q&&same(q.numbers,p.numbers))===i):[];
  const match=options.find(p=>same(p.numbers,numbers))||scoreSelection(chosen,report?.edges);
  async function submit(save,retry){
    setWorking(save?'合成中…':retry?'正在补评 #'+retry+' 并更新推荐…':'分析衔接中…');setError('');
    try{
      const response=await fetch('/api/jobs/'+job.id+(save?'/select-take':'/compare-takes'),{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(save?{numbers,voiceVersionId:voiceVersion?.id}:{retry})});
      const data=await response.json();
      if(!response.ok)throw Error(data.error);
      if(save)onOpen(data.job);
      else onUpdate(data.job);
    }catch(e){setError(e.message)}finally{setWorking('')}
  }
  return <details ref={panel} className="compact-preview take-panel" onToggle={e=>{if(!e.currentTarget.open)onTrial(null)}}>
    <summary>试选镜头组合 · {groups.flat().length} 条原片</summary>
    <p>点选画面从该镜试播，可自由组合。另存新版会保留原成片。</p>
    {film && !changed && <div className="take-verdict">
      <strong>当前成片 · {reviewLabels[film.verdict]}</strong>
      {film.verdict!=='clear' && <p>{film.summary}</p>}
      {shots.map(shot=>{
        const issue=film.issues?.find(x=>x.shotId===shot.id && x.repair && !['layout','copy'].includes(x.category));
        return issue && <button key={shot.id} disabled={!!working} className="text-button"
          onClick={()=>onRevise(issue)}>带建议修改「{shot.label}」</button>
      })}
    </div>}
    {changed && <p>试播组合尚未做整片检查。另存后再核对卖点和叙事。</p>}
    {report && <>
      {report.best.approved<shots.length && <p role="alert">兼容组合最多有 {report.best.approved}/{shots.length} 镜通过质检，建议核对未通过的镜头。</p>}
      <p>{report.total} 种组合中 {report.eligible} 种参考兼容。{report.semantic ?
        (same(report.local,report.best.numbers)?'整片推荐与逐镜优先一致。':'整片推荐已考虑相邻镜头的衔接。'):
        '仅按单镜质检与参考兼容性排序，未评估衔接。'}</p>
      <div className="take-options take-options-presets">{options.map((p,i)=><button disabled={!!working} key={p.numbers.join()} aria-pressed={match===p}
        onClick={()=>onTrial({numbers:p.numbers,start:0})}>{!i?(report.semantic?'整片推荐':report.best.known?'单镜推荐':'参考兼容'):p===report.individual?'逐镜优先':'备选 '+i}</button>)}</div>
      {!report.individual && <p>逐镜最高分组合与生成时的前镜参考冲突，已排除。</p>}
    </>}
    {!report?.semantic && report?.eligible!==1 && <button className="text-button" disabled={!!working} onClick={()=>submit(false)}>{report?'重试衔接分析':'分析并推荐组合'}</button>}
    {groups.flat().filter(t=>t.variant && t.review?.status==='error').map(t=><p key={t.number}>
      #{t.number} 质检未完成　<button className="text-button" disabled={!!working} onClick={()=>submit(false,t.number)}>重试单镜质检</button></p>)}
    {groups.map((group,i)=><div key={shots[i].id}>
      <p>{i+1} · {shots[i].label}</p>
      <div className="take-options">{group.map(t=><button key={t.number} disabled={!!working} aria-pressed={numbers[i]===t.number}
        onClick={()=>onTrial({numbers:numbers.map((n,k)=>i===k?t.number:n),start:shots[i].start_seconds})}>
        {t.review?.frames?.[0]?.url?<TakeThumbnail frames={t.review.frames}/>:<video muted playsInline preload="metadata" src={t.videoUrl+'#t=0.1'}/>}
        #{t.number} {t.number===current[i]?'原选 · ':''}{t.review?.status!=='completed'?'未评':t.review.approved?'通过':'待查'}
      </button>)}</div>
      {match?.reasons[i] && <p><button className="text-button" onClick={()=>onTrial({numbers,start:Math.max(0,shots[i+1].start_seconds-1)})}>{match.joinScores?.[i]<=2?'复核接镜':'看接镜'}{match.joinScores?.[i]?' · '+match.joinScores[i]+'/5':''}</button>　{match.reasons[i]}</p>}
    </div>)}
    {match && <p>{match.known?'单镜均分 '+match.single.toFixed(2)+'（已评 '+match.known+'/'+shots.length+'）':'单镜质检暂无有效分数'}{match.joins!==null && ' · 衔接 '+match.joins.toFixed(2)+(match.known?' · 综合 '+match.score.toFixed(2):'')}</p>}
    {report?.semantic && <small>优先质检通过数、已评数，再按单镜 65% 和衔接 35% 排序。单镜全部缺评时仅参考衔接。</small>}
    {conflict && <p role="alert">前镜与生成时使用的参考不同，请确认动作和外观衔接。</p>}
    {working && <p role="status">{working}</p>}{error && <p role="alert">{error}</p>}
    {trial && <div className="take-options">
      <button disabled={!!working} onClick={()=>onTrial({numbers,start:0})}>从头试播</button>
      <button disabled={!!working||!changed} onClick={()=>submit(true)}>另存为新成片</button>
    </div>}
  </details>;
}

function TakeThumbnail({frames}){
  const middle=Math.floor(frames.length/2);
  const [index,setIndex]=useState(middle);
  return <img alt="" src={frames[index]?.url||frames[0].url} draggable={false}
    onPointerLeave={()=>setIndex(middle)} onPointerMove={event=>{
      if(event.pointerType!=='mouse')return;
      const box=event.currentTarget.getBoundingClientRect();
      setIndex(Math.max(0,Math.min(frames.length-1,Math.floor(frames.length*(event.clientX-box.left)/box.width))));
    }}/>;
}
