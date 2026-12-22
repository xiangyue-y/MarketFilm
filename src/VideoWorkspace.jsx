import {cameraPreview} from '../protocol/reference-ad.mjs';
import {ReferencePlayback,RehearsalClip,useRehearsal} from './ReferenceAd.jsx';
import AdImpact from './AdImpact.jsx';
import { openingRequest, frameCriteria } from '../protocol/opening-frame.mjs';
import FilmReview from './FilmReview.jsx';
import FrameNotes from './FrameNotes.jsx';
import { createPortal } from 'react-dom';
import AssetPicker from './AssetPicker.jsx';
import { hasClosingOverlay } from '../protocol/storyboard.mjs';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Fullscreen, Captions, Minimize2, Volume2, VolumeX, ArrowLeft, ArrowRight, Check, Clapperboard, ImagePlus, LoaderCircle, Maximize2, Pause, PencilLine, Play, ScanEye } from 'lucide-react';
import { clockLabel, frameStyle } from './ui.jsx';
import { adTitleStyle, outputFormats } from '../protocol/presentation.mjs';
import { useLiquidGlass } from './useLiquidGlass.js';
import { GlassMediaFigure, GlassRail } from './GlassRail.jsx';
import GlassButton from './GlassButton.jsx';

function shotAt(shots, time) {
  return shots.find((shot) => time >= shot.start_seconds && time < shot.end_seconds) || shots.at(-1);
}

function exactTime(seconds) {
  const tenths = Math.floor(seconds * 10 + 0.0001);
  return clockLabel(tenths / 10) + '.' + tenths % 10;
}

function Transport({ time, duration, onSeek, playing, onToggle, disabled = false, children, label = '播放位置' }) {
  const value = Math.min(time, duration);
  return <GlassRail className="edit-transport">
    {onToggle && <button className="icon-button" type="button" disabled={!duration || disabled} aria-label={playing ? '暂停预览' : '播放预览'} onClick={onToggle}>
      {playing ? <Pause size={17} /> : <Play size={17} />}
    </button>}
    <input type="range" min="0" max={duration || 1} step="0.01" value={value} disabled={!duration}
      style={{ '--play-progress': `${duration ? value / duration * 100 : 0}%` }}
      aria-label={label} aria-valuetext={exactTime(value)} onChange={(event) => onSeek(Number(event.target.value))} />
    <span className="edit-time">{exactTime(value)} / {clockLabel(duration)}</span>
    {children}
  </GlassRail>;
}

function ShotTrack({ shots, time, onSeek, thumbnails, filmstrips, frameStates }) {
  const duration = shots.at(-1)?.end_seconds || 0;
  const selected = shotAt(shots, time);
  const track = useRef(null);
  if (!duration) return null;

  function dragPlayhead(event) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { left, width } = track.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - left) / width));
    onSeek(ratio * duration);
  }

  return <div className="shot-timeline">
    <div className="edit-ruler" aria-hidden="true">
      {[0, 1, 2, 3].map((division) => {
        const seconds = Math.round(duration * division / 3);
        return <span key={division} style={{ left: `${seconds / duration * 100}%` }}>{seconds} 秒</span>;
      })}
    </div>
    <div className="edit-track" ref={track} role="group" aria-label="镜头时间线">
      {shots.map((shot) => <button
        key={shot.id}
        type="button"
        className="edit-shot" title={shot.label}
        data-type={shot.kind}
        data-frame={frameStates?.[shot.id] || undefined}
        aria-label={`${shot.label} ${shot.start_seconds}–${shot.end_seconds} 秒`}
        aria-pressed={selected?.id === shot.id}
        style={{ '--shot-length': shot.end_seconds - shot.start_seconds }}
        onClick={() => onSeek(shot.start_seconds)}
      >
        {filmstrips?.[shot.id]?.length ? <span className="filmstrip" aria-hidden="true">{filmstrips[shot.id].map((frame, i) => <img key={i} src={frame.url} alt="" />)}</span> : thumbnails?.[shot.id] && <img src={thumbnails[shot.id]} alt="" />}
        {frameStates && !thumbnails[shot.id] && <b className="shot-index">{String(shot.order).padStart(2, '0')}</b>}
        <span><strong>{shot.id === 'cta' ? '片尾' : shot.label}</strong><small>{shot.start_seconds}–{shot.end_seconds}<span className="edit-shot-unit"> 秒</span></small>{frameStates?.[shot.id] && <em>{frameStates[shot.id]}</em>}</span>
      </button>)}
      <span className="edit-playhead" aria-hidden="true" style={{ left: 100 * Math.min(time / duration, 1) + '%' }}>
        <span className="edit-playhead-handle"
          onPointerDown={(event) => {
            if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={dragPlayhead}
          onPointerUp={dragPlayhead} />
      </span>
    </div>
  </div>;
}

export function DraftFrame({ camera, referenceUrl, scene, product, onCopyChange, showTitle = true, frameLabel = '分镜预演' }) {
  const [editing, setEditing] = useState(false);
  const picture = useRef(null);
  const badge = useRef(null);
  useLiquidGlass(picture, badge, Boolean(referenceUrl));
  const editButton = useRef(null);
  const finished = useRef(false);
  const originalCopy = useRef('');
  const titleStyle = adTitleStyle(scene.id, product.tone);
  const fitsTitle = Math.min(titleStyle.size, 83 / Math.ceil(Math.max(1, [...(scene.text || '')].length) / 3));
  function finishEditing() {
    finished.current = true;
    setEditing(false);
  }
  useEffect(() => {
    if (!editing && finished.current) editButton.current?.focus();
  }, [editing]);

  return <div ref={picture} className="draft-picture glass-media">
    <span className="glass-media-base" aria-hidden="true" />
    {referenceUrl
      ? <img className="preview-media preview-still" style={camera?{transform:camera.transform}:undefined} src={referenceUrl} alt={frameLabel === '分镜预演' ? '商品参考画面' : frameLabel} />
      : <div className="draft-scene-placeholder"><Clapperboard size={26} /><span>场景待生成</span></div>}
    <span ref={badge} className="glass-chrome glass-badge preview-watermark">{frameLabel}{camera && ' · '+camera.label+'示意'}</span>
    {showTitle && <div className="draft-title" data-align={titleStyle.align} style={{
      '--title-bottom': titleStyle.bottom + '%', '--title-size': fitsTitle + 'cqw', '--title-accent': titleStyle.accent,
    }}>
      <span className="draft-title-rule" aria-hidden="true" />
      {scene.id === 'cta' && <span className="draft-title-product">{product.name}</span>}
      {editing ? <div className="canvas-caption-editor">
        <textarea autoFocus aria-label="画面文案" rows={3} maxLength={90} value={scene.text ?? ''} onChange={(event) => onCopyChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
              event.preventDefault();
              if (event.key === 'Escape') onCopyChange(originalCopy.current);
              finishEditing();
            }
          }} />
        <button className="canvas-action" type="button" onClick={finishEditing}><Check size={15} />完成</button>
      </div> : onCopyChange ?
        <button ref={editButton} className="canvas-caption-button" type="button" aria-label="编辑画面文案" onClick={() => {
          originalCopy.current = scene.text ?? '';
          setEditing(true);
        }}>
          <strong>{scene.text || '添加画面文案'}</strong><PencilLine size={15} />
        </button> : <strong>{scene.text}</strong>}
    </div>}
  </div>;
}

const imageJobPending = (job) => ['queued', 'running'].includes(job?.status);

export function DraftEditor({ referenceDirection, video, directionMap, direction,
  shots, scene, referenceUrl, product, outputFormat, onSelect, onEditCopy, onExpand, showTitle = true,
  onConfirmFrame, frameSourceId, framePanel, assets,
}) {
  const [imageJobs, setImageJobs] = useState({});
  const [imageErrors, setImageErrors] = useState({});
  const [directions, setDirections] = useState({});
  const feedback = directions[scene.id] || '';
  const targetFormat = outputFormats[outputFormat];
  const matching = assets.filter(asset => asset.width * targetFormat.height === asset.height * targetFormat.width);
  const [previewing, setPreviewing] = useState(null);
  const requestFor = shot => openingRequest(shot,directionMap?.[shot.id],outputFormat,
    shot.reference_asset_id || frameSourceId, shots[shots.indexOf(shot)-1]?.start_frame_asset_id,undefined,direction);
  // A newly accepted neighbouring frame must not discard pending batch results.
  const keyFor = request => JSON.stringify(request, (key,value)=>key==='continuityId' ? undefined : value);
  const matchShot = shot => {
    const job = imageJobs[shot.id];
    return job && job.requestKey === keyFor(requestFor(shot)) ? job : undefined;
  };
  const selected = shots.find(s=>s.id===scene.id);
  const imageJob = matchShot(selected);
  const missing = shots.filter(s=>requestFor(s) && !s.start_frame_asset_id && (!matchShot(s) || matchShot(s).status==='failed'));
  const pendingFrame = imageJobPending(imageJob) || imageJob?.status === 'submitting';
  const candidate = imageJob?.candidates?.[0];
  const frameReview = imageJob?.frameReviews?.[candidate?.id];
  const canPlanFrame = Boolean(onConfirmFrame && scene.kind === 'wan' && !shots.find(shot => shot.id === scene.id)?.reference_mode);
  const confirmedAsset = shots.find((shot) => shot.id === scene.id)?.start_frame_asset_id;
  const viewingCandidate = canPlanFrame && candidate?.id && candidate.id === previewing && confirmedAsset !== candidate.id;
  const [playing, setPlaying] = useState(false);
  const playbackCandidate=playing && !confirmedAsset && candidate && canPlanFrame;
  const lastFrame=shots.at(-2)?.start_frame_asset_id;
  const frameUrl = viewingCandidate || playbackCandidate ? candidate.url : confirmedAsset ? `/api/assets/${confirmedAsset}/image` :
    scene.id==='cta' && lastFrame ? '/api/assets/'+lastFrame+'/image' :
    selected.reference_mode ? null : selected.reference_asset_id ? '/api/assets/'+selected.reference_asset_id+'/image' : referenceUrl;
  const frameLabel = viewingCandidate || playbackCandidate ? '首帧候选' : confirmedAsset ? '已确认首帧' : scene.id==='cta' && lastFrame ? '片尾示意' : selected.reference_asset_id ? '本镜参考图' : frameUrl ? '商品参考图' : '场景描述';
  const thumbnails = Object.fromEntries(shots.map(shot => [shot.id, shot.reference_mode ? null : shot.start_frame_asset_id
    ? '/api/assets/' + shot.start_frame_asset_id + '/image?size=thumb' : matchShot(shot)?.candidates?.[0]?.url]));
  const frameStates = Object.fromEntries(shots.map(shot => {
    const job = matchShot(shot);
    const assessment = job?.frameReviews?.[job.candidates?.[0]?.id];
    const status = shot.reference_mode ? '场景描述' : imageJobPending(job) || job?.status === 'submitting' ? '制作中'
      : job?.status === 'failed' ? '首帧失败' : shot.start_frame_asset_id ? '已确认'
        : assessment ? (assessment.approved?'符合 · 待选':'待核实') : job?.candidates?.length ? '待选择' : null;
    return [shot.id, status];
  }));
  const duration = shots.at(-1).end_seconds;
  const [time, setTime] = useState(() => shots.find((shot) => shot.id === scene.id)?.start_seconds || 0);
  const position = useRef(time);
  const current = shotAt(shots, time);
  const currentIndex = shots.indexOf(current);
  const [simulate,setSimulate]=useState(true);
  const activePlan=directionMap?.[current.id];
  const camera=simulate && activePlan && current.id===scene.id && activePlan.visualPrompt===current.visual_prompt ?
    cameraPreview(activePlan.camera,(time-current.start_seconds)/(current.end_seconds-current.start_seconds)) : null;
  const rehearsal=useRehearsal(duration===15?frameSourceId:null,product.name,outputFormat,shots.length-1);
  const clip=rehearsal.clips?.[currentIndex];
  const previousFrameId = shots[currentIndex - 1]?.start_frame_asset_id;
  const shotId = current.id;
  // Follow sidebar jumps as well as playback before the next paint.
  const previousScene = useRef(scene.id);
  useLayoutEffect(() => {
    const external = previousScene.current !== scene.id;
    previousScene.current = scene.id;
    if (scene.id === shotId) return;
    if (external) jump(selected.start_seconds);
    else onSelect(shotId);
  }, [scene.id, shotId, onSelect]);
  useEffect(() => {
    const pending = Object.entries(imageJobs).filter(([, job]) => imageJobPending(job));
    if (!pending.length) return undefined;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const updates = await Promise.allSettled(pending.map(async ([id, job]) => {
        const response = await fetch(`/api/image-jobs/${job.id}`);
        if (!response.ok) throw new Error('无法读取首帧进度，正在重试。');
        return [id, (await response.json()).job];
      }));
      if (cancelled) return;
      setImageJobs((previous) => {
        const next = { ...previous };
        updates.forEach((result, index) => {
          const [id, job] = pending[index];
          if (next[id]?.id !== job.id) return;
          next[id] = result.status === 'fulfilled' ? { ...result.value[1], requestKey:job.requestKey } : { ...job, message: result.reason.message };
        });
        return next;
      });
    }, 1400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [imageJobs]);

  const [checkingFrame, setCheckingFrame] = useState(null);
  const checked = useRef(new Set());
  useEffect(() => {
    if (!candidate || !canPlanFrame || frameReview || checkingFrame || pendingFrame || checked.current.has(imageJob.id)) return;
    checked.current.add(imageJob.id);
    void checkFrame();
  },[candidate?.id, imageJob?.id, canPlanFrame, frameReview, checkingFrame, pendingFrame]);

  async function checkFrame() {
    const shotId = scene.id;
    const jobId = imageJob.id;
    const assetId = candidate.id;
    setCheckingFrame(jobId);
    setImageErrors((previous) => ({ ...previous, [shotId]: '' }));
    try {
      const response = await fetch(`/api/image-jobs/${jobId}/review`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ assetId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setImageJobs((previous) => previous[shotId]?.id === jobId ? { ...previous, [shotId]: {
        ...previous[shotId], frameReviews: { ...previous[shotId].frameReviews, [assetId]: data.review },
      } } : previous);
    } catch (error) {
      setImageErrors((previous) => ({ ...previous, [shotId]: error.message }));
    } finally {
      setCheckingFrame(null);
    }
  }

  async function generateFrame(shot, revision) {
    const id = shot.id;
    const request = requestFor(shot);
    if (!request) return;
    const requestKey = keyFor(request);
    setPlaying(false);
    setPreviewing(null);
    setImageErrors(previous => ({...previous,[id]:''}));
    setImageJobs(previous => ({...previous,[id]:{requestKey,status:'submitting'}}));
    try {
      const response = await fetch('/api/image-jobs', {
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...request,feedback:revision ?? directions[id]}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setImageJobs(previous => previous[id]?.requestKey===requestKey ?
        {...previous,[id]:{...result.job,requestKey}} : previous);
    } catch (error) {
      setImageJobs(previous => previous[id]?.requestKey===requestKey ? {...previous,[id]:imageJobs[id]} : previous);
      setImageErrors(previous => ({...previous,[id]:error.message || '首帧任务未提交，请重试。'}));
    }
  }

  function seek(target) {
    const value = Math.max(0, Math.min(target, duration));
    position.current = value;
    setTime(value);
  }

  useEffect(() => {
    if (!playing) return undefined;
    const startTime = performance.now() - position.current * 1000;
    let frame;
    function tick(now) {
      const next = Math.min((now - startTime) / 1000, duration);
      position.current = next;
      setTime(next);
      if (next < duration) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);

  function jump(target) {
    setPlaying(false);
    setPreviewing(null);
    seek(target);
  }

  return <section className="visual-editor storyboard-editor" aria-label="分镜预览">
    <div className="editor-stage draft-stage">
      <div className="stage-bar">
        <div><strong>{scene.label}</strong><span>{scene.time}</span></div>
        <GlassRail className="stage-controls">
          <button className="icon-button" type="button" aria-label="上一镜" disabled={currentIndex === 0} onClick={() => jump(shots[currentIndex - 1].start_seconds)}><ArrowLeft size={17} /></button>
          <button className="icon-button" type="button" aria-label="下一镜" disabled={currentIndex === shots.length - 1} onClick={() => jump(shots[currentIndex + 1].start_seconds)}><ArrowRight size={17} /></button>
          <button className="icon-button" type="button" aria-label="放大预览" disabled={!frameUrl || Boolean(clip)} onClick={() => { setPlaying(false); onExpand(frameUrl, frameLabel); }}><Maximize2 size={17} /></button>
        </GlassRail>
      </div>
      <div className="preview-stage editor-frame ratio-frame" data-wide={outputFormat === '16:9' ? '' : undefined} style={frameStyle(outputFormat)}>
        <div className="draft-frame" onFocus={(event) => { if (event.target.closest('textarea, button')) setPlaying(false); }}>
          {clip ? <RehearsalClip key={clip.url} clip={clip} time={time-current.start_seconds} duration={current.end_seconds-current.start_seconds} playing={playing}/> :
          <DraftFrame camera={camera} key={scene.id} referenceUrl={frameUrl} frameLabel={frameLabel} scene={scene} product={product} onCopyChange={onEditCopy} showTitle={showTitle} />}
        </div>
      </div>
    </div>
    <div className="editor-timeline">
      {rehearsal.sets.length>0 && <label className="rehearsal-picker">预演画面
        <select value={rehearsal.selected} onChange={e=>{jump(0);rehearsal.setSelected(e.target.value)}}>
          <option value="">当前分镜图</option>
          {rehearsal.sets.map((set,i)=><option key={set.id} value={set.id}>历史原片 {i+1} · {set.shots.map(s=>s.label).join(' / ')}</option>)}
        </select>
        {rehearsal.clips && <small>按新切点试播，生成时不使用旧片。</small>}
      </label>}
      <ReferencePlayback url={video} direction={referenceDirection} shots={shots} time={time} playing={playing}/>
      <Transport time={time} duration={duration} onSeek={jump} playing={playing} onToggle={() => {
        if (!playing && position.current >= duration) seek(0);
        setPlaying((value) => !value);
      }} />
      {rehearsal.clips ? null : Object.values(directionMap||{}).some(d=>cameraPreview(d.camera,0)) ?
        <label className="track-tip"><input type="checkbox" checked={simulate} onChange={e=>setSimulate(e.target.checked)}/> 模拟推拉与平移 · 仅预演</label>
        : <p className="track-tip">点选镜头，修改画面或旁白</p>}
      <ShotTrack shots={shots} time={time} onSeek={jump} thumbnails={thumbnails} frameStates={frameStates} />
      {shots[0].id==='hook' && shots[0].kind==='wan' && directionMap && Object.values(directionMap).some(item=>item.emotion) &&
        <details className="shot-basis"><summary>查看全片情绪与节奏</summary><div className="emotion-rail" style={{'--count':shots.length-1}} role="group" aria-label="整片情绪与节奏">
          {shots.filter(s=>s.kind==='wan').map((s,i)=>{
            const plan = directionMap[s.id];
            const currentPlan = plan?.visualPrompt===s.visual_prompt;
            return <button type="button" key={s.id} aria-pressed={s.id===scene.id} onClick={()=>jump(s.start_seconds)}>
              <span>{plan?.scale || (i===0?'开场':i===shots.length-2?'落点':'推进')} · {s.start_seconds} s</span>
              {currentPlan && plan.emotion || s.purpose}
            </button>;
          })}
        </div></details>}

    </div>
    {canPlanFrame && framePanel && createPortal(<section className="storyboard-frame-controls" aria-label="分镜首帧">
      <div className="storyboard-frame-heading">
        <h2>分镜首帧</h2>
        {matching.length > 0 && <AssetPicker framesOnly assets={matching} value={matching.find(item => item.id === confirmedAsset)}
          disabled={pendingFrame} onChange={asset => { setPlaying(false); setPreviewing(null); onConfirmFrame(asset.id); }}/>}
        {confirmedAsset && <span><Check size={14} /> 已确认</span>}
      </div>
      {candidate && candidate.id!==confirmedAsset && imageJob.continuityId!==previousFrameId && <p>上一镜的确认图已变化。当前候选仍可使用，重做可参考新图。</p>}
      {selected.start_frame_asset_id && <p>此图将引导视频第 1 帧。更改画面指令或参考图会解除绑定。</p>}
      {!candidate && !confirmedAsset && <p>{previousFrameId ? '将上一镜确认图作为连续性参考。' : '可先生成一张图检查构图，也可直接生成视频。'}</p>}
      {candidate && candidate.id !== confirmedAsset && <div className="storyboard-frame-candidate">
        <button type="button" className="storyboard-frame-thumb" aria-label="预览首帧候选" aria-pressed={Boolean(viewingCandidate)}
          onClick={() => { setPlaying(false); setPreviewing(viewingCandidate ? null : candidate.id); }}>
          <img src={candidate.url} alt="" />
        </button>
        <GlassButton onClick={() => { onConfirmFrame(candidate.id); setPreviewing(null); }}>
          <Check size={16} /> {frameReview && !frameReview.approved ? "仍采用此帧" : "采用为首帧"}
        </GlassButton>
        {!frameReview && <button type="button" className="text-button" onClick={checkFrame} disabled={Boolean(checkingFrame) || pendingFrame}>
          {checkingFrame === imageJob?.id ? '正在核对首帧…' : '检查起始画面'}
        </button>}
      </div>}
      {candidate && frameReview && <div className="quality-issue">
        {frameReview.checks && <div className="frame-criteria">{Object.entries(frameCriteria).map(([key,label])=>
          <span key={key} data-result={frameReview.checks[key]}>{label} · {{pass:'符合',fail:'偏离',uncertain:'待核实'}[frameReview.checks[key]]}</span>)}</div>}
        <p>{frameReview.approved ? '首帧检查通过' : '首帧待确认'} · {frameReview.observation}</p>
        {!frameReview.approved && frameReview.suggestion && <button type="button" className="text-button"
          disabled={pendingFrame} onClick={() => {
            setDirections(current => ({...current,[scene.id]:frameReview.suggestion}));
            void generateFrame(selected,frameReview.suggestion);
          }}>按建议重做本镜首帧</button>}
      </div>}
      {(candidate || confirmedAsset || imageJob?.status === 'failed') && <label className="field-label">
        <span>重做要求 · 选填</span>
        <input value={feedback} onChange={(event) => setDirections({ ...directions, [scene.id]: event.target.value })} maxLength={160} disabled={pendingFrame} placeholder="例如，拉开景别，给主体右侧留出运动空间" />
      </label>}
      <div className="storyboard-frame-actions">
        <GlassButton tone="secondary" onClick={()=>generateFrame(selected)} disabled={pendingFrame || !scene.detail?.trim()}>
          {pendingFrame ? <LoaderCircle size={16} className="spin" /> : <ImagePlus size={16} />}
          {pendingFrame ? '正在制作…' : candidate || confirmedAsset ? '重做首帧' : '生成首帧'}
        </GlassButton>
        {missing.length>1 && <button type="button" className="text-button" onClick={()=>missing.forEach(s=>void generateFrame(s))}>生成所有缺失首帧（{missing.length} 镜）</button>}
        {confirmedAsset && <button type="button" className="text-button" onClick={() => { onConfirmFrame(null); setPreviewing(null); }}>取消采用</button>}
      </div>
      {shots.filter(s=>matchShot(s)).length>1 && <p role="status">本轮首帧 · {shots.filter(s=>matchShot(s)?.status==='completed').length} 张完成，{shots.filter(s=>imageJobPending(matchShot(s)) || matchShot(s)?.status==='submitting').length} 张制作中，{shots.filter(s=>matchShot(s)?.status==='failed').length} 张失败</p>}
      {pendingFrame && <p role="status">{imageJob.message || '正在提交首帧任务…'}</p>}
      {(imageErrors[scene.id] || imageJob?.status === 'failed') && <p role="alert">{imageErrors[scene.id] || imageJob.message}</p>}
    </section>, framePanel)}
  </section>;
}

export function CreativePreview({ video, direction, proposal, product, duration, outputFormat, referenceUrl, initialTime = 0 }) {
  const picture = useRef(null);
  const badge = useRef(null);
  useLiquidGlass(picture, badge, Boolean(referenceUrl));
  const { beats } = proposal;
  const [time, setTime] = useState(initialTime);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState('');
  const position = useRef(initialTime);
  const audio = useRef(null);
  const request = useRef(null);
  const current = shotAt(beats, time);
  const closing = current.id === 'cta';
  const closingStyle = adTitleStyle('cta', product.tone);

  useEffect(() => () => {
    request.current?.abort();
    if (audio.current) {
      audio.current.pause();
      URL.revokeObjectURL(audio.current.src);
      audio.current = null;
    }
  }, []);

  useEffect(() => {
    if (!playing) return undefined;
    const started = performance.now() - position.current * 1000;
    let frame;
    function tick(now) {
      const track = audio.current;
      const next = Math.min(duration, track?.ended ? duration : track?.currentTime ?? (now - started) / 1000);
      position.current = next;
      setTime(next);
      if (next < duration) frame = requestAnimationFrame(tick);
      else {
        track?.pause();
        setPlaying(false);
      }
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);

  function seek(target) {
    audio.current?.pause();
    setPlaying(false);
    position.current = target;
    setTime(target);
    if (audio.current) audio.current.currentTime = target;
  }

  async function toggle() {
    if (playing) {
      seek(position.current);
      return;
    }
    if (preparing) return;
    if (position.current >= duration) seek(0);
    if (!audio.current && proposal.voiceover) {
      const controller = new AbortController();
      request.current = controller;
      setPreparing(true);
      setNotice('');
      try {
        const response = await fetch('/api/creative-preview/narration', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ duration, direction, voiceover: proposal.voiceover }),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('预演旁白暂不可用');
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        audio.current = new Audio(URL.createObjectURL(blob));
      } catch {
        if (controller.signal.aborted) return;
        setNotice('旁白暂不可用，正在播放静音预演。');
      } finally {
        if (!controller.signal.aborted) setPreparing(false);
        if (request.current === controller) request.current = null;
      }
    }
    const track = audio.current;
    try {
      if (track) {
        track.currentTime = position.current;
        await track.play();
        if (audio.current !== track) return;
        setNotice('');
      }
      setPlaying(true);
    } catch (error) {
      if (audio.current !== track) return;
      if (error.name === 'NotAllowedError') {
        setNotice('旁白已就绪，再点一次播放。');
        return;
      }
      URL.revokeObjectURL(track.src);
      audio.current = null;
      setNotice('旁白播放失败，正在播放静音预演。');
      setPlaying(true);
    }
  }

  return <section className="visual-editor creative-preview" aria-label="广告节拍预演">
    <div className="creative-preview-stage" data-closing={closing || undefined}>
      <div ref={picture} className="creative-preview-reference glass-media" style={frameStyle(outputFormat)}>
        <span className="glass-media-base" aria-hidden="true" />
        <img src={referenceUrl} alt="商品参考图" />
        <span ref={badge} className="glass-chrome glass-badge creative-preview-reference-label">商品参考图</span>
        {closing && <div className="creative-preview-title" style={{
          '--title-accent': closingStyle.accent, '--title-bottom': closingStyle.bottom + '%',
        }}>
          <span aria-hidden="true" />
          <strong>{product.name}</strong>
          <small>{current.description}</small>
        </div>}
      </div>
      <div className="creative-preview-beat" key={current.id}>
        <span>节拍预演 · {current.start_seconds}–{current.end_seconds} 秒</span>
        <h2>{current.label}</h2>
        {!closing && <p>{current.description}</p>}
        {current.voiceover && <small>旁白 · {current.voiceover}</small>}
      </div>
    </div>
    <div className="editor-timeline">
      <ReferencePlayback url={video} direction={direction} time={time} playing={playing}/>
      <Transport time={time} duration={duration} onSeek={seek} playing={playing} onToggle={toggle} disabled={preparing} label="预演播放位置" />
      <ShotTrack shots={beats} time={time} onSeek={seek} />
      {preparing && <p className="creative-preview-status" role="status">正在准备临时旁白…</p>}
      {notice && <p className="creative-preview-status" role="status">{notice}</p>}
    </div>
  </section>;
}

export function ResultMonitor({ onTrial, onFinish, onReviewed, job, output, onCut, voiceVersionId, initialTime = 0, onInspect, onRevise, onPosition, narration, onNarration, noteOutput, onFrameNotes, onAnnotatedRetake }) {
  const video = useRef(null);
  const frame = useRef(null);
  const tools = useRef(null);
  const pendingTime = useRef(initialTime);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cinema, setCinema] = useState(false);
  const [captions, setCaptions] = useState(true);
  const theater = useRef(null);
  useEffect(() => {
    const player = video.current;
    function nativeControls() { player.controls = document.fullscreenElement === player; }
    document.addEventListener('fullscreenchange', nativeControls);
    return () => document.removeEventListener('fullscreenchange', nativeControls);
  }, []);
  async function fullscreen() {
    try {
      if (video.current.requestFullscreen) await video.current.requestFullscreen();
      else if (video.current.webkitEnterFullscreen) video.current.webkitEnterFullscreen();
      else setCinema(true);
    } catch { setCinema(true); }
  }
  useEffect(() => {
    if (!cinema) return;
    const previous = document.body.style.overflow;
    const previousFocus = document.activeElement;
    video.current.focus({preventScroll:true});
    const outside = [];
    for (let node = theater.current; node && node !== document.body; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true;
          outside.push(sibling);
        }
      }
    }
    document.body.style.overflow = 'hidden';
    const close = event => { if (event.key === 'Escape') setCinema(false); };
    window.addEventListener('keydown', close);
    return () => {
      document.body.style.overflow = previous;
      outside.forEach(node => { node.inert = false; });
      previousFocus?.focus({preventScroll:true});
      window.removeEventListener('keydown', close);
    };
  }, [cinema]);
  useEffect(() => {
    for (const track of video.current.textTracks) track.mode = captions ? 'showing' : 'disabled';
  }, [captions]);
  const [time, setTime] = useState(initialTime);
  const [error, setError] = useState(false);
  const shots = job.storyboard?.shots || [];
  const duration = shots.at(-1)?.end_seconds || job.duration || 0;
  const shot = shotAt(shots, time);
  const thumbnails = Object.fromEntries((job.selectedShots || []).map((selected) => [
    selected.shotId, job.attempts?.find((attempt) => attempt.number === selected.attemptNumber)?.review?.frames?.[0]?.url,
  ]));
  const footageId = shot?.id === 'cta' && hasClosingOverlay(job.storyboard) ? 'detail' : shot?.id;
  const canRevise = job.selectedShots?.some((selected) => selected.shotId === footageId && selected.videoUrl);
  const hasProof = job.attempts?.some((attempt) => attempt.shotId === footageId && attempt.review?.frames?.length);
  const filmstrips = Object.fromEntries((job.selectedShots || []).map(selected => {
    const frames = job.attempts?.find(attempt => attempt.number === selected.attemptNumber)?.review?.frames || [];
    return [selected.shotId, frames.filter((_, i) => i % Math.ceil(frames.length / 4) === 0)];
  }));
  if (hasClosingOverlay(job.storyboard) && filmstrips.detail?.length) {
    filmstrips.cta = filmstrips.detail.slice(-1);
    filmstrips.detail = filmstrips.detail.slice(0, -1);
  }
  const showTools = Boolean(hasProof || canRevise);
  const cues = narration?.cues?.filter(cue => cue.end > cue.start && cue.start < duration) || [];
  useEffect(() => { onPosition(time); }, [time, onPosition]);
  function toggle() {
    if (!video.current.paused) video.current.pause();
    else video.current.play().catch(e => { if (e.name !== 'AbortError') setError(true); });
  }
  useLiquidGlass(frame, tools, showTools);
  function seek(target) {
    setTime(target);
    if (video.current?.readyState) video.current.currentTime = target;
    else pendingTime.current = target;
  }

  return <section ref={theater} className="visual-editor result-monitor" data-cinema={cinema || undefined}
    aria-label="成片预览" onKeyDown={event => {
      if (event.target.closest('input,button,textarea,video,a,summary') && event.target !== video.current) return;
      if (event.code === 'Space') { event.preventDefault(); toggle(); }
      if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault();
        seek(Math.max(0, Math.min(duration, time + (event.key === 'ArrowLeft' ? -.25 : .25))));
      }
    }}>
    <div className="editor-stage result-stage">
      <div className="stage-bar"><div><strong>{shot?.label || '广告成片'}</strong>{shot && <span>{shot.start_seconds}–{shot.end_seconds} 秒</span>}</div></div>
      <div ref={frame} className="editor-frame result-frame ratio-frame glass-media" data-wide={output.format === '16:9' ? '' : undefined} style={frameStyle(output.format, output.width ? output : undefined)}>
        <span className="glass-media-base" aria-hidden="true" />
        {thumbnails[shots[0]?.id] && <img className="glass-video-poster" src={thumbnails[shots[0].id]} alt="" aria-hidden="true" />}
        <video ref={video} src={output.videoUrl} poster={thumbnails[shots[0]?.id]} aria-label="广告成片" playsInline preload="auto" muted={muted} tabIndex={0}
          onClick={event => { if (!event.currentTarget.controls) toggle(); }} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          onLoadedMetadata={() => {
            if (pendingTime.current != null) seek(pendingTime.current);
            pendingTime.current = null;
          }} onError={() => setError(true)}>
          {output.captionsUrl && <track kind="subtitles" src={output.captionsUrl} srcLang="zh" label="简体中文" default />}
        </video>
        {showTools && <div ref={tools} className="glass-chrome result-overlays">
          {hasProof && <button className="canvas-action" type="button" onClick={() => onInspect(footageId, time)}><ScanEye size={15} />质检</button>}
          {canRevise && <button className="canvas-action" type="button" onClick={() => onRevise(footageId, time)}><PencilLine size={15} />重拍此镜</button>}
        </div>}
      </div>
      {error && <p className="editor-error" role="alert">成片暂时无法播放。</p>}
    </div>
    <div className="editor-timeline">
      <Transport time={time} duration={duration} onSeek={seek} label="成片播放位置" onToggle={toggle} playing={playing}>
        {output.captionsUrl && <button type="button" aria-label="字幕" aria-pressed={captions} onClick={() => setCaptions(!captions)}><Captions size={17}/></button>}
        <button type="button" aria-label={muted ? '取消静音' : '静音'} onClick={() => setMuted(!muted)}>{muted ? <VolumeX size={17}/> : <Volume2 size={17}/>}</button>
        <button type="button" title="全屏播放" aria-label="全屏播放" onClick={fullscreen}><Fullscreen size={17}/></button>
        <button type="button" title={cinema ? '退出专注模式 (Esc)' : '专注模式'} aria-label={cinema ? '退出专注模式' : '专注模式'} onClick={() => setCinema(!cinema)}>{cinema ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}</button>
      </Transport>
      <ShotTrack shots={shots} time={time} onSeek={seek} thumbnails={thumbnails} filmstrips={filmstrips} />
      {onFrameNotes && shots.length > 0 && <FrameNotes job={job} output={noteOutput || output} video={video} stage={frame}
        seek={seek} time={time} onUpdate={onFrameNotes} onRetake={onAnnotatedRetake} Comparison={SynchronizedComparison}
        viewingRepair={Boolean(noteOutput && noteOutput.videoUrl !== output.videoUrl)} />}
      {shots.length>0 && !voiceVersionId && output.videoUrl===(job.finishedOutputs?.[job.directorOutputKey] || job).videoUrl &&
        <AdImpact onTrial={onTrial} onFinish={onFinish} job={job} output={output} onRevise={onRevise} onNarration={onNarration} onCut={onCut} onSeek={target=>{
          video.current?.pause();seek(target);
          video.current?.scrollIntoView({block:'nearest'});
        }}/>}
      {shots.length > 0 && (!noteOutput || noteOutput.videoUrl === output.videoUrl) && <FilmReview onReviewed={onReviewed} job={job} output={output} voiceVersionId={voiceVersionId}
        onSeek={target => { video.current?.pause(); seek(target); }}
        onInspect={onInspect} onRevise={onRevise} onNarration={onNarration} onFinish={onFinish} />}
      {duration > 0 && cues.length > 0 && <div className="voice-lane" aria-label="旁白与字幕" role="group">
        {cues.map((cue,index) => <button key={index} type="button" title={'编辑 · ' + cue.text}
          style={{left: cue.start / duration * 100 + '%', width: (Math.min(duration,cue.end) - cue.start) / duration * 100 + '%'}}
          aria-label={'编辑口播 ' + cue.text} onClick={() => onNarration(cue.shotId, cue.start)}>{cue.text}</button>)}
      </div>}
    </div>
  </section>;
}

export function SynchronizedComparison({ before, after, beforeLabel, afterLabel, markers = [], renderTimeline, cue }) {
  const left = useRef(null);
  const right = useRef(null);
  const [durations, setDurations] = useState([0, 0]);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [listen, setListen] = useState('after');
  const [error, setError] = useState('');
  const duration = after ? (durations.every(Boolean) ? Math.max(...durations) : 0) : durations[0];
  const displayed = [{ output: before, ref: left, label: beforeLabel, key: 'before' }];
  if (after) displayed.push({ output: after, ref: right, label: afterLabel, key: 'after' });
  const longerSide = durations[1] > durations[0] ? 1 : 0;

  useEffect(() => {
    if(cue && Number.isFinite(cue.time) && duration){
      pause();
      seek(Math.max(0, Math.min(duration, cue.time)));
    }
  },[cue,duration]);
  function seek(value) {
    for (const video of [left.current, right.current]) {
      if (video?.readyState) video.currentTime = Math.min(value, video.duration);
    }
    setTime(value);
  }
  function pause() {
    left.current?.pause();
    right.current?.pause();
    setPlaying(false);
  }
  async function toggle() {
    if (playing) { pause(); return; }
    seek(time >= duration ? 0 : time);
    setError('');
    setPlaying(true);
    try {
      await Promise.all([left.current, right.current].filter((video) => video && video.currentTime < video.duration).map((video) => video.play()));
    }
    catch (failure) {
      if (!left.current || (after && !right.current) || failure.name === 'AbortError') return;
      pause();
      setError('无法同步播放，请重试。');
    }
  }
  function sync(event) {
    const value = event.currentTarget.currentTime;
    setTime(value);
    const other = longerSide === 0 ? right.current : left.current;
    if (!playing || !other?.readyState) return;
    if (value >= duration - 0.02) { pause(); seek(duration); return; }
    const target = Math.min(value, other.duration);
    if (Math.abs(target - other.currentTime) > 0.15) other.currentTime = target;
  }

  return <section className="sync-comparison" aria-label="同步成片对照">
    <div className="sync-views" data-single={!after || undefined}>
      {displayed.map(({ output, ref, label, key }, index) =>
        <GlassMediaFigure key={key} className="sync-view" label={label} style={frameStyle(output.format, output.width ? output : undefined)}>
          <video ref={ref} src={output.videoUrl} aria-label={label} muted={Boolean(after) && listen !== key} playsInline preload="metadata"
            onLoadedMetadata={(event) => {
              const value = event.currentTarget.duration;
              setDurations((current) => current.map((previous, i) => index === i && Number.isFinite(value) ? value : previous));
            }}
            onTimeUpdate={index === longerSide ? sync : undefined}
            onEnded={index === longerSide ? () => { pause(); seek(duration); } : undefined}
            onError={() => { pause(); setError('无法加载对照视频。'); }}>
            {output.captionsUrl && <track kind="subtitles" src={output.captionsUrl} srcLang="zh" label="简体中文" default />}
          </video>
        </GlassMediaFigure>
      )}
    </div>
    <Transport time={time} duration={duration} onSeek={seek} playing={playing} onToggle={toggle} label="同步播放位置" />
    {markers.length > 0 && <div className="sync-markers" role="group" aria-label="快速定位">
      {markers.map(({ label, time }) => <button className="button button-secondary" type="button" key={label} disabled={!duration}
        onClick={() => { pause(); seek(time); }}>{label}</button>)}
    </div>}
    {renderTimeline?.({ time, onSeek: (target) => { pause(); seek(target); }, ready: Boolean(duration) })}
    {after && <label className="sync-audio">播放声音
      <select value={listen} onChange={(event) => setListen(event.target.value)}>
        <option value="after">{afterLabel}</option><option value="before">{beforeLabel}</option><option value="silent">静音</option>
      </select>
    </label>}
    {error && <p role="alert" className="editor-error">{error}</p>}
  </section>;
}
