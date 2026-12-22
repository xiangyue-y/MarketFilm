import {useEffect,useRef,useState} from 'react';
import {Film} from 'lucide-react';
import {referenceTiming} from '../protocol/reference-ad.mjs';
import './reference-ad.css';

export function ReferenceAd({direction,url,onChange,disabled,onBusy}){
  const file=useRef(null),player=useRef(null),pending=useRef(null);
  const [error,setError]=useState('');
  const [active,setActive]=useState(0);
  const [busy,setBusy]=useState(false);
  const ref=direction.reference;
  const lengths=referenceTiming(ref,direction.count);
  function stop(){
    pending.current?.abort();
    pending.current=null;
    onBusy(false);
    setBusy(false);
  }
  useEffect(()=>()=>{pending.current?.abort();onBusy(false)},[onBusy]);
  async function read(video){
    if(!video)return;
    setError('');
    if(video.size>48*1024*1024)return setError('参考片不能超过 48 MB。');
    const data=new FormData();
    data.append('video',video);
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);onBusy(true);
    try{
      const response=await fetch('/api/reference-ad',{method:'POST',body:data,signal:controller.signal});
      const result=await response.json();
      if(!response.ok)throw Error(result.error);
      if(controller.signal.aborted)return;
      onChange(result.template,URL.createObjectURL(video));
      setActive(0);
    }catch(e){if(!controller.signal.aborted)setError(e.message)}
    finally{if(pending.current===controller)stop()}
  }
  return <details className="editor-settings ref-ad" open={ref?true:undefined}>
    <summary><Film size={15}/> 参考广告 · {ref?ref.segments.length+' 段':'可选'}</summary>
    <input type="file" ref={file} hidden accept="video/mp4,video/webm,video/quicktime" onChange={e=>{read(e.target.files[0]);e.target.value=''}}/>
    {ref && <>
      {url && <video key={url} ref={player} muted playsInline controls preload="metadata" src={url} onTimeUpdate={e=>setActive(Math.max(0,ref.segments.findLastIndex(s=>s.start<=e.target.currentTime)))} />}
      <div className="ref-strip">{ref.segments.map((s,i)=><button type="button" key={i} aria-pressed={active===i} style={{flexGrow:s.end-s.start}} onClick={()=>{
        setActive(i);
        if(player.current){player.current.pause();player.current.currentTime=s.start+.04}
      }}>{s.start}s</button>)}</div>
      {ref.subtitles?.length>0 && <div className="ref-subs" aria-label="参考片字幕区间">
        {ref.subtitles.map(({start,end},i)=><button type="button" key={i} aria-label={'字幕 '+start+' 至 '+end+' 秒'}
          onClick={()=>{if(player.current){player.current.pause();player.current.currentTime=start}}}
          style={{left:start/ref.segments.at(-1).end*100+'%',width:(end-start)/ref.segments.at(-1).end*100+'%'}}/>)}
      </div>}
      <p>{ref.segments[active]?.scale} · {ref.segments[active]?.role || '仅提取切点'}　{ref.segments[active]?.action}</p>
      <p>{lengths?'已套用 '+lengths.join(' / ')+' 秒，末镜含 2 秒片尾。':ref.segments.length===1?'未识别到明显切换，镜数由分镜设置决定。':'按指定镜数重新编排，保留参考片的叙事顺序。'}</p>
      {!ref.semantic&&<small>未获得 GPT 画面解读，仅使用检测到的时间结构。</small>}
      {!url&&<small>节奏已保存。重新选择视频可恢复原片对照。</small>}
    </>}
    {!busy && <p>5–20 秒，最多 48 MB。上传后抽帧交给 GPT 分析，项目只保存拆解结果。</p>}
    <div>{busy?<button type="button" className="text-button" onClick={stop}>正在拆解 · 取消</button>:<>
      <button type="button" disabled={disabled} className="text-button" onClick={()=>file.current.click()}>{ref?'更换参考片':'选择视频并拆解'}</button>
      {ref&&<button type="button" className="text-button" disabled={disabled} onClick={()=>{setError('');onChange(null,'')}}>移除参考</button>}
    </>}</div>
    {error&&<p role="alert">{error}</p>}
  </details>;
}

// Map every reference shot to its corresponding edited interval, including the end card.
export function ReferencePlayback({url,direction,time,playing,shots}){
  const player=useRef(null),[failed,setFailed]=useState(false);
  const ref=direction?.reference;
  const lengths=referenceTiming(ref,direction?.count);
  const starts=shots?shots.slice(0,-1).map(s=>s.start_seconds):lengths?.map((_,i)=>lengths.slice(0,i).reduce((a,b)=>a+b,0));
  const matched=starts && starts.length===ref?.segments.length;
  const index=matched?Math.max(0,starts.findLastIndex(t=>time>=t)):0;
  const segment=matched?ref.segments[index]:{start:0,end:ref?.segments.at(-1)?.end||15};
  const start=matched?starts[index]:0;
  const rate=(segment.end-segment.start)/((matched?starts[index+1]||15:15)-start);
  const target=segment.start+(time-start)*rate;
  useFollowTime(player,url,target,rate,playing,setFailed);
  if(!ref)return null;
  const active=matched?index:Math.max(0,ref.segments.findLastIndex(s=>s.start<=target));
  const cue=ref.segments[active];
  if(!url||failed)return <p className="track-tip">参考节奏 · 第 {active+1} 段　{cue.role} {cue.action}</p>;
  return <figure className="ref-play"><video ref={player} muted playsInline preload="auto" src={url} onError={()=>setFailed(true)} /><figcaption>参考片 · 第 {active+1} 段<br/>{cue.role} {cue.scale}</figcaption></figure>;
}

function useFollowTime(player,url,target,rate,playing,setFailed){
  useEffect(()=>{
    const v=player.current;
    if(!v)return;
    function sync(){
      if(!v.readyState)return;
      if(!playing || Math.abs(v.currentTime-target)>.14)v.currentTime=Math.min(target,Math.max(0,v.duration-.04));
      if(!playing){v.pause();return}
      v.playbackRate=Math.max(.25,Math.min(4,rate));
      if(v.paused&&!v.ended)v.play().catch(e=>{if(e.name!=='AbortError')setFailed(true)});
    }
    sync();
    v.addEventListener('loadedmetadata',sync);
    return ()=>v.removeEventListener('loadedmetadata',sync);
  },[player,playing,target,rate,url,setFailed]);
}

export function useRehearsal(assetId,name,format,count){
  const [sets,setSets]=useState([]);
  const [selected,setSelected]=useState('');
  useEffect(()=>{
    setSets([]);setSelected('');
    if(!assetId || count<2)return;
    const task=new AbortController();
    fetch('/api/rehearsals?'+new URLSearchParams({assetId,name,format,count}),{signal:task.signal})
      .then(r=>r.json()).then(r=>{if(!task.signal.aborted)setSets(r.sets||[])}).catch(()=>{});
    return ()=>task.abort();
  },[assetId,name,format,count]);
  return {sets,selected,setSelected,clips:sets.find(s=>s.id===selected)?.shots};
}

export function RehearsalClip({clip,time,duration,playing,title='历史原片试排'}){
  const player=useRef(null);
  const [seconds,setSeconds]=useState(0);
  const [failed,setFailed]=useState(false);
  const rate=seconds/duration;
  useFollowTime(player,clip.url,time*rate,rate,playing&&seconds>0,setFailed);
  return <div className="rehearsal-clip">
    {!failed && <video ref={player} src={clip.url} muted playsInline preload="auto" onLoadedMetadata={e=>setSeconds(e.currentTarget.duration)} onError={()=>setFailed(true)}/>}
    <span>{failed?'原片暂不可用，请返回后重试':title+' · '+clip.label}</span>
  </div>;
}
