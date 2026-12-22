import { useEffect, useRef, useState } from 'react';
import { Package, Bookmark, Camera } from 'lucide-react';
import { frameStyle } from './ui.jsx';
import GlassButton from './GlassButton.jsx';
import {releaseVersions, releaseCheck, releaseCopy, releaseMedia, releaseArchive} from './project-delivery.mjs';

export default function DeliveryDesk({job, draft, onDraft, project, onSave, onNavigate, onUpdate}) {
  const versions = releaseVersions(job);
  const [url, setUrl] = useState(draft.url);
  const output = versions.get(url);
  const pinned = project?.release?.jobId === job.id ? project.release : null;
  const [busy,setBusy] = useState(false);
  const [times,setTimes] = useState(draft.times || {});
  const [copy,setCopy] = useState(draft.copy ?? pinned?.copy ?? releaseCopy(job.product));
  function leave(page,shotId) {
    onDraft({url,times,copy});
    onNavigate(page,shotId);
  }
  return <main className="journey-page delivery-page">
    <header className="journey-heading studio-page-heading">
      <div><h1>交付广告</h1><p>{job.product.name}</p></div>
      <button className="text-button" disabled={busy} onClick={()=>leave('export')}>制作其他画幅与版本</button>
    </header>
    <label className="field-label release-version">交付版本
      <select disabled={busy} value={output ? url : ''} onChange={e=>setUrl(e.target.value)}>
        {!output && <option value="" disabled>原文件不可用，请重新选择</option>}
        {Array.from(versions.values()).map(v=><option key={v.videoUrl} value={v.videoUrl}>{v.label}{v.videoUrl===pinned?.videoUrl?' · 已选定':''}</option>)}
      </select>
    </label>
    {output ? <ReleaseEditor key={url} onNavigate={leave} {...{job,output,project,onSave,onUpdate,copy,setCopy,busy,setBusy}}
      onCover={time=>setTimes(prev=>({...prev,[url]:time}))} position={times[url]}
      saved={pinned?.videoUrl===url ? pinned : null}/> : <p role="alert">未找到指定版本，请检查成片记录。</p>}
  </main>;
}

function ReleaseEditor({job,output,project,onSave,onNavigate,saved,copy,setCopy,busy,setBusy,onCover,position}) {
  const player = useRef(null);
  const [source,setSource] = useState(null);
  const [cover,setCover] = useState(null);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [retry,setRetry] = useState(0);
  const check = releaseCheck(job,output);
  const subtitles = output.subtitleFileUrl || output.captionsUrl;
  const unchanged = saved && saved.copy===copy && saved.coverTime===cover?.time;
  const ready = cover && source && copy.trim() && !busy && !check.pending;
  useEffect(()=>{
    let active=true, url;
    const controller = new AbortController();
    setSource(null);setCover(null);setError('');
    releaseMedia(output.videoUrl,'video/mp4',path=>fetch(path,{signal:controller.signal})).then(blob=>{
      if (!active) return;
      url=URL.createObjectURL(blob);
      setSource({url,blob});
    }).catch(()=>{if(active)setError('此版视频无法加载，请重试或切换版本。')});
    return ()=>{active=false;controller.abort();if(url)URL.revokeObjectURL(url)};
  },[output.videoUrl,retry]);

  function capture() {
    const video=player.current;
    if (!video || video.seeking || video.readyState<2) return;
    video.pause();
    const canvas=document.createElement('canvas');
    canvas.width=video.videoWidth;canvas.height=video.videoHeight;
    canvas.getContext('2d').drawImage(video,0,0);
    onCover(video.currentTime);
    setCover({image:canvas.toDataURL('image/jpeg',.94),time:video.currentTime});
    setMessage('');
  }
  async function reviewVersion() {
    setBusy(true);setMessage('正在核对这一版的画面与分镜…');setError('');
    try {
      const res=await fetch('/api/jobs/'+job.id+'/film-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(check.request)});
      const data=await res.json();
      if(!res.ok || !data.review) throw new Error(data.error || '检查未完成，请稍后重试。');
      const response=await fetch('/api/jobs/'+job.id);
      if(!response.ok)throw new Error('质检结果未能刷新，请重新打开交付页。');
      const updated=(await response.json()).job;
      if(player.current) onUpdate(updated);
    } catch(e){setError(e.message)}
    finally {setBusy(false);setMessage('')}
  }
  function save() {
    if(onSave({jobId:job.id,voiceId:output.voiceId,videoUrl:output.videoUrl,label:output.label,copy,coverTime:cover.time})) setMessage('已保存到「我的项目」，可从项目直接打开此版。');
  }
  async function download() {
    setBusy(true);setError('');setMessage('正在打包…');
    try {
      const photo=await (await fetch(cover.image)).blob();
      const archive=await releaseArchive({job,output,copy,cover:photo,video:source.blob});
      if(!player.current)return;
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([archive.data],{type:'application/zip'}));
      link.download=archive.name;link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      setMessage('已开始下载发布包。');
    } catch(e){setError(e.message);setMessage('')}
    finally {setBusy(false)}
  }
  return <div className="finish-layout">
    <section className="journey-card delivery-monitor">
      <header className="delivery-monitor-heading"><strong>成片预览</strong><span>{output.width && output.height ? output.width+' × '+output.height : output.format}</span></header>
      <div className="journey-frame">
        {source ? <video className="journey-video" style={frameStyle(output.format,output.width?output:undefined)} aria-label="交付成片" controls playsInline preload="auto"
          ref={player} src={source.url} onError={()=>{setCover(null);setError('无法播放，请检查视频文件。')}}
          onLoadedMetadata={e=>{
            const v=e.currentTarget;
            const t=position ?? saved?.coverTime ?? Math.min(1,v.duration/3);
            v.currentTime=Math.max(0,Math.min(t,v.duration-.01));
          }}
          onLoadedData={()=>{if(!cover)capture()}} onSeeked={()=>{if(!cover)capture()}}>
            {output.captionsUrl && <track kind="subtitles" src={output.captionsUrl} srcLang="zh" label="简体中文" default />}
          </video> : !error && <p role="status">正在读取成片…</p>}
      </div>
      {cover && <div className="release-cover">
        <img src={cover.image} alt="发布封面"/>
        <div><strong>封面 · {cover.time.toFixed(2)} 秒</strong>
          <button type="button" disabled={busy} className="text-button" onClick={capture}><Camera size={15}/>用当前画面替换</button>
        </div>
      </div>}
    </section>
    <section className="journey-card finish-controls">
      <div className="release-review" data-warn={check.caution}>
        <strong>{check.label}</strong>
        {check.request && <button type="button" className="text-button" disabled={busy || !cover} onClick={reviewVersion}>检查这一版</button>}
        {!check.request && !check.summary && !check.pending && <p>请播放这一版，核对商品、字幕和构图。</p>}
        {check.issue?.evidence && <p>{check.issue.evidence}</p>}
        {Number.isFinite(check.issue?.time) && <button className="text-button" disabled={!cover || busy} onClick={()=>{
          const video=player.current;
          video.pause();video.currentTime=check.issue.time;
          video.scrollIntoView({block:'nearest'});
        }}>查看 {check.issue.time.toFixed(2)} 秒的问题画面</button>}
        {check.summary && <details><summary>查看整片检查意见</summary><p>{check.summary}</p></details>}
        {check.repairPending ? <button className="text-button" onClick={()=>onNavigate('result')}>回成片页对比修复版</button>
          : check.pending ? <button className="text-button" onClick={()=>onNavigate('compare-shot')}>对比并确认镜头</button>
          : job.needsReview && <button className="text-button" disabled={busy} onClick={()=>onNavigate('process',check.issue?.shotId)}>查看原片质检</button>}
      </div>
      <label className="field-label">发布文案
        <textarea rows={5} maxLength={1200} value={copy} disabled={busy} onChange={e=>{setCopy(e.target.value);setMessage('')}}/>
      </label>
      <p>视频 MP4 · 封面 JPG · 文案 TXT{subtitles?' · 字幕 VTT / SRT':' · 此版无独立字幕'}</p>
      {error && <div role="alert" className="warning-copy">{error} {!cover && <button className="text-button" onClick={()=>setRetry(r=>r+1)}>重新加载</button>}</div>}
      {!check.pending && <>
        <GlassButton disabled={!ready} onClick={download}><Package size={17}/>下载发布包</GlassButton>
        <GlassButton tone="secondary" disabled={!ready || unchanged} onClick={save}><Bookmark size={16}/>{unchanged?'已设为项目交付版':!project?'新建项目并保存交付版':project.release?'更新项目交付版':'设为项目交付版'}</GlassButton>
        {project?.release && !unchanged && <p>更新后仍保留原视频，将替换已选的封面和文案。</p>}
        {message && <p role="status">{message}</p>}
      </>}
    </section>
  </div>;
}
