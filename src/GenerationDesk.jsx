import {StudioPanel} from './StudioPanel.jsx';
import { useState } from 'react';
import { Activity, ArrowUpRight, Clapperboard, LoaderCircle, Radio } from 'lucide-react';
import { primaryFormat } from '../protocol/presentation.mjs';
import { imageAsset, progressPercent } from './ui.jsx';
import CollaborationFlow from './CollaborationFlow.jsx';
import { HaloProgress } from './cult-ui.jsx';

const currentStates = { generating: '正在生成', reviewing: '正在质检', revising: '正在调整指令' };
function inspectShot(job, shot) {
  const selected = job.selectedShots?.find(item => item.shotId === shot.id);
  const latest = job.attempts?.findLast(item => item.shotId === shot.id);
  const active = Boolean(!(job.studio && job.videoUrl) && job.currentShotId === shot.id && currentStates[job.status]);
  const take = (!active && selected && job.attempts?.find(item => item.number === selected.attemptNumber)) || latest;
  const video = take?.videoUrl || (!active && selected?.videoUrl);
  const first = shot.start_frame_asset_id;
  const poster = take?.review?.frames?.[0]?.url || (first && '/api/assets/' + first + '/image');
  const source = shot.reference_asset_id || job.assetId;
  const reference = shot.reference_mode === 'scene' ? null : source ? '/api/assets/' + source + '/image' : imageAsset;
  const status = active ? currentStates[job.status] : !take ? '等待制作' : take.reused ? '沿用原片'
    : take.error ? '生成出错' : take.review?.approved === false || take.review?.status === 'error' ? '待复核'
      : video ? '可预览' : '正在提交';
  return { shot, take, video, poster, reference, status, active };
}

export default function GenerationDesk({ job, title, onInspect }) {
  const [pinned, setPinned] = useState(null);
  const [node, setNode] = useState(null);
  const clips = (job.storyboard?.shots || []).filter(shot => shot.kind === 'wan').map(shot => inspectShot(job, shot));
  const firstCut = job.studio && job.videoUrl && !pinned;
  const shown = firstCut ? null : clips.find(item => item.shot.id === pinned) || clips.find(item => item.active)
    || clips.findLast(item => item.video) || clips[0];
  const reference = shown ? shown.reference : job.assetId ? '/api/assets/' + job.assetId + '/image' : imageAsset;
  const progress = progressPercent(job.progress);
  let stage=job.message;
  if(job.studio && job.videoUrl){
    stage=job.studio.firstReview ? '首版已保留，正在处理退修' : '正在检查首版';
    if(job.studio.phase==='reviewer')stage=job.studio.candidateId ? '复核补拍版' : '正在审看首版';
  }
  return <main className="journey-page generation-desk">
    <header className="journey-heading studio-page-heading">
      <div><h1 tabIndex={-1}>{title}</h1><p>{job.product.name} · {primaryFormat(job)}</p></div>
      <button className="text-button" type="button" onClick={() => onInspect()}><Activity size={16}/>查看生成详情</button>
    </header>
    <StudioPanel job={job}/>
    <div className="generation-grid">
      <section className="journey-card live-screen">
        <header>
          <strong>{firstCut ? '首版成片' : shown?.shot.label || '商品参考图'}</strong>
          <span>{firstCut ? '选择镜头可看原片' : shown?.video && shown.take?.variant ? '候选 #'+shown.take.number : shown?.video ? '原片 · 第 ' + (shown.take?.shotAttempt || 1) + ' 轮' : shown?.poster ? '分镜首帧' : reference ? '商品参考图' : '场景描述'}</span>
          {pinned && <button className="text-button" type="button" onClick={() => setPinned(null)}><Radio size={15}/>跟随进度</button>}
        </header>
        <div className="live-picture">
          {firstCut ? <video controls key={job.videoUrl} src={job.videoUrl} preload="metadata" playsInline aria-label="首版成片"/>
            : shown?.video ? <video controls key={shown.video} src={shown.video} poster={shown.poster} preload="auto" playsInline aria-label="当前镜头原片"/>
            : !shown?.poster && !reference ? <div className="live-placeholder"><Clapperboard size={28}/>场景待生成</div>
            : <img key={shown?.shot.id} src={shown?.poster || reference} alt={shown?.poster ? '分镜首帧' : '商品参考图'}/>}
        </div>
        <div className="live-message" role="status"><LoaderCircle size={16} className="spin"/>{job.studio ? stage : <>{job.message}<span>{progress}%</span></>}</div>
        {!job.studio && <HaloProgress label="任务总进度" value={progress}/>}
      </section>
      <aside className="journey-card live-shots">
        <header><h2>镜头预览</h2><small>已有原片 {clips.filter(item => item.video).length} / {clips.length}</small></header>
        {!clips.length && <p>正在准备分镜。</p>}
        {clips.map(({shot,take,video,poster,status,active},index) => <button type="button" key={shot.id}
          data-current={active || undefined} aria-pressed={shot.id === shown?.shot.id} onClick={() => setPinned(shot.id)}>
          <span className="live-thumb">{poster ? <img src={poster} alt=""/> : video ? <video src={video + '#t=0.2'} muted playsInline preload="metadata"/> : <Clapperboard size={19}/>}</span>
          <span><strong>{String(shot.order ?? index + 1).padStart(2, '0')}　{shot.label}</strong><small>{status}{take?.variant?' · 候选 '+take.variant+'/'+job.candidateCount:take?.shotAttempt > 1 ? ' · 第 ' + take.shotAttempt + ' 轮' : ''}</small></span>
        </button>)}
        {shown?.shot.purpose && <p key={shown.shot.id}>{shown.shot.purpose}</p>}
        {shown?.take && <button className="text-button" type="button" onClick={() => onInspect(shown.shot.id)}>查看本镜记录<ArrowUpRight size={15}/></button>}
      </aside>
    </div>
    {!job.studio && <CollaborationFlow job={job} active={node} onSelect={setNode} compact/>}
  </main>;
}
