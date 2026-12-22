import { useEffect, useRef, useState } from 'react';
import {CutEditor} from './DirectionPanel.jsx';
import {cutLengths,retimeSequence} from '../protocol/direction.mjs';
import { arcs, tracks, trims, rawWindow, musicMoment, editCuts, editLengths } from '../protocol/director-cut.mjs';
import { rhythms } from '../protocol/pacing.mjs';
import { soundtrackOptions } from '../protocol/ad-finish.mjs';

async function post(id, route, body) {
  const res = await fetch('/api/jobs/' + id + '/' + route, {
    method: 'POST', headers: {'Content-Type':'application/json'}, body:JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '处理失败，请重试。');
  return data;
}

export default function DirectorCut({request,job, voiceVersion, onOpen, installedVoices}) {
  const roles=job.storyboard.shots.slice(0,-1).map(s=>s.id);
  const [goal,setGoal] = useState('');
  const panel=useRef(null);
  useEffect(()=>{
    if(!request)return;
    panel.current.open=true;
    setGoal(request.text.slice(0,240));
    panel.current.querySelector('textarea').focus();
  },[request]);
  const [edit,setEdit] = useState(() => {
    if (!job.directorCut) return null;
    const plan = structuredClone(job.directorCut);
    if (voiceVersion) {
      if (['campaign','cinema','ming','vox'].includes(voiceVersion.voice)) plan.voice = voiceVersion.voice;
      for (const id of roles) {
        plan[id].line = voiceVersion.cues.find(c=>c.shotId===id)?.text || '';
        plan[id].offset = voiceVersion.offsets?.[id] ?? plan[id].offset;
      }
    }
    return plan;
  });
  const players = useRef({});
  const momentTime = musicMoment(edit, job.profile);
  const fps = job.profile.fps || 24;
  function seekMoment() {
    const video = players.current[edit.moment.shotId];
    if (!video) return;
    video.pause();
    video.currentTime = (edit.moment.frame + .5) / fps;
    video.scrollIntoView({block:'nearest'});
  }
  function markMoment(shotId) {
    const video = players.current[shotId];
    if (!video?.readyState) return setError('请先等待原片加载。');
    video.pause();
    const frame = Math.floor(video.currentTime * fps);
    const moment = {shotId,frame,reason:'手动选择的转折画面'};
    if (musicMoment({...edit,moment},job.profile) == null) {
      return setError('请选择剪辑范围内、片尾出现前的画面。');
    }
    setError('');
    set({moment});
  }
  const [voices,setVoices] = useState({});
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const set = patch => setEdit(prev=>({...prev,...patch}));
  function changeRhythm(rhythm,lengths) {
    const next = {...edit,rhythm,lengths};
    roles.forEach((id,i)=>{
      const n = editLengths(next)[i];
      const beat = edit[id];
      const trim = rawWindow(job.profile,beat.trim).length / n > .8 ? beat.trim : 'full';
      next[id] = {...beat,trim,offset:Math.min(beat.offset,n-(i===roles.length-1?2:0)-.5)};
    });
    setEdit(next);
  }
  const available = Object.fromEntries(Object.entries(installedVoices || {}).filter(([v])=>['campaign','cinema','ming','vox'].includes(v)));
  async function run(render) {
    setError('');
    setBusy(render ? '正在剪辑、配音和混音…' : `正在分析 ${roles.length} 段原片的 ${roles.length*7} 个画面…`);
    try {
      if (render) {
        const data = await post(job.id,'recut',{edit,voiceVersionId:voiceVersion?.id});
        onOpen(data.job);
      } else {
        const data = await post(job.id,'director-cut',{goal});
        setEdit(data.plan);
        setVoices(data.voices);
      }
    } catch(e) { setError(e.message); }
    finally { setBusy(''); }
  }
  function choice(label,key,options) {
    return <label>{label}<select value={edit[key]} onChange={e=>set({[key]:e.target.value})}>
      {Object.entries(options).map(([v,name])=><option value={v} key={v}>{name}</option>)}
    </select></label>;
  }
  return <details ref={panel} className="compact-preview cut-desk">
    <summary>导演剪辑 · 从原片重新编排</summary>
    <fieldset disabled={!!busy}>
      <label>希望观众感受到什么？<textarea value={goal} rows={2} maxLength={240}
        placeholder="例如，前半段匆忙，拿起商品时音乐停一下，最后放松下来。" onChange={e=>setGoal(e.target.value)}/></label>
      <button className="button button-secondary" onClick={()=>run(false)}>{edit?'重新分析并替换方案':'分析原片，生成剪辑方案'}</button>
      {edit && <>
        <p>{edit.idea}</p>
        {edit.lengths ? <CutEditor board={retimeSequence(job.storyboard,edit.lengths)} onChange={board=>changeRhythm(edit.rhythm,cutLengths(board))}/> :
        <label>镜头时长 · 最后 2 秒叠加片尾<select value={edit.rhythm} onChange={e=>changeRhythm(e.target.value)}>
          {Object.entries(rhythms).map(([key,r])=><option key={key} value={key}>{r.label} · {r.lengths.join(' / ')} 秒</option>)}
        </select></label>}
        <div className="cut-pair">
          {choice('配音','voice',Object.keys(available).length?available:voices)}
          {choice('配乐','music',Object.fromEntries(tracks.map(t=>[t,soundtrackOptions[t]])))}
        </div>
        <div className="cut-pair">
          {choice('音乐节奏','arc',arcs)}
          {choice('片尾留白','placement',{left:'左侧',right:'右侧',center:'居中'})}
        </div>
        <div className="cut-moment" aria-live="polite">
          <strong>{edit.arc === 'pause' ? '音乐停顿' : edit.arc === 'build' ? '渐强中心' : '音乐进入'} · {edit.moment
            ? momentTime == null ? '请重新选帧' : momentTime.toFixed(2)+' 秒'
            : editCuts(edit).first+' 秒（首次切镜）'}</strong>
          {edit.moment ? <>
            <p>{momentTime == null ? '调整后该帧已被剪掉或进入片尾。' : edit.moment.reason}</p>
            <div className="cut-pair">
              <button type="button" className="text-button" disabled={momentTime == null} onClick={seekMoment}>定位第 {roles.indexOf(edit.moment.shotId)+1} 镜</button>
              <button type="button" className="text-button" onClick={()=>{set({moment:null});setError('')}}>恢复切镜节奏</button>
            </div>
          </> : <p>在下方原片暂停到关键动作，即可让配乐跟随画面变化。</p>}
        </div>
        {roles.map((id,i)=>{
          const beat=edit[id];
          const lengths=editLengths(edit);
          const start=lengths.slice(0,i).reduce((a,b)=>a+b,0);
          const change=patch=>set({[id]:{...beat,...patch}});
          const take=job.selectedShots.find(t=>t.shotId===id);
          const src=job.attempts.find(a=>a.number===take.attemptNumber && a.shotId===id)?.videoUrl;
          const win=rawWindow(job.profile,beat.trim,beat.range);
          const region=win.start+'-'+win.end;
          function selectEdge(edge) {
            const v=players.current[id];
            if(!v?.readyState)return setError('请先等待原片加载。');
            v.pause();
            const frame=Math.min(job.profile.frames-1,Math.floor(v.currentTime*fps));
            const range={start:win.start,end:win.end,[edge]:frame+(edge==='end'?1:0)};
            if(range.end-range.start<fps)return setError('原片至少保留一秒。');
            setError('');
            change({range});
          }
          return <section key={id}>
            <strong>{start}–{start+lengths[i]} 秒 · {job.storyboard.shots[i].label}</strong>
            <p>{beat.reason}</p>
            <div className="cut-pair">
              <div className="cut-screen" style={{aspectRatio:job.profile.width+'/'+job.profile.height,maxWidth:210*job.profile.width/job.profile.height}}>
              <video style={{transform:'scale('+(beat.zoom||1)+')',transformOrigin:(beat.panX??50)+'% '+(beat.panY??50)+'%'}} ref={el=>{players.current[id]=el}} key={region} aria-label={'第'+(i+1)+'镜素材选段'} playsInline muted preload="metadata"
                src={src+'#t='+win.seconds+','+(win.seconds+win.length)}
                onPlay={e=>{const v=e.currentTarget;if(v.currentTime<win.seconds || v.currentTime>=win.seconds+win.length-.05)v.currentTime=win.seconds;}}
                onTimeUpdate={e=>{const v=e.currentTarget;const bar=v.closest("section").querySelector(".cut-transport input");if(bar)bar.value=Math.floor(v.currentTime*fps);if(v.currentTime>=win.seconds+win.length)v.pause();}}/>
              </div>
              <label>素材选段<select value={beat.range?'custom':beat.trim} onChange={e=>change({trim:e.target.value,range:undefined})}>
                {beat.range && <option value="custom" disabled>精确选段</option>}
                {Object.entries(trims).filter(([,t])=>job.profile.frames/(job.profile.fps||24)*(t.to-t.from)/lengths[i] > .8 || t===trims.full || t===trims.handoff || t===trims.pickup || t===trims[beat.trim]).map(([key,t])=><option key={key} value={key}>{t.label}</option>)}
              </select></label>
            </div>
            <div className="cut-transport">
              <button type="button" className="text-button" onClick={()=>{
                const v=players.current[id];
                if(v.paused)v.play().catch(()=>setError('原片播放失败'));else v.pause();
              }}>播放 / 暂停</button>
              <input aria-label={'第'+(i+1)+'镜原片位置'} type="range" key={region} min={win.start} max={win.end-1} defaultValue={win.start}
                onChange={e=>{const v=players.current[id];v.pause();v.currentTime=(Number(e.target.value)+.5)/fps}}/>
            </div>
            <div className="cut-pair">
              <button type="button" className="text-button" onClick={()=>selectEdge('start')}>设为入点 · {win.start+1} 帧</button>
              <button type="button" className="text-button" onClick={()=>selectEdge('end')}>设为出点 · {win.end} 帧</button>
            </div>
            {win.length/lengths[i]<.65 && <small>选段较短，将以 {(win.length/lengths[i]).toFixed(2)} 倍速播放。可在素材选段恢复全段。</small>}
            <details><summary>调整构图 · {Math.round(100*(beat.zoom||1))}%</summary>
              <label>放大倍率<input type="range" min="1" max="2" step=".01" value={beat.zoom||1} onChange={e=>change({zoom:Number(e.target.value)})}/></label>
              {beat.zoom>1 && ['panX','panY'].map((key,j)=><label key={key}>{j?'上下取景':'左右取景'}<input type="range" min="0" max="100" value={beat[key]??50} onChange={e=>change({[key]:Number(e.target.value)})}/></label>)}
            </details>
            <button type="button" className="text-button" onClick={()=>markMoment(id)}>用第 {i+1} 镜当前帧对齐配乐</button>
            <label>旁白<input maxLength={60} value={beat.line} placeholder="留白" onChange={e=>change({line:e.target.value})}/></label>
            {beat.line && <label>入声 · 全片第 {(start+beat.offset).toFixed(1)} 秒
              <input type="range" min="0" step="0.1" max={lengths[i]-(i===roles.length-1?2:0)-.5} value={beat.offset} onChange={e=>change({offset:Number(e.target.value)})}/>
            </label>}
          </section>;
        })}
        <button className="button button-primary" disabled={!!edit.moment && momentTime == null} onClick={()=>run(true)}>另存导演版 · 15 秒</button>
      </>}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </details>;
}
