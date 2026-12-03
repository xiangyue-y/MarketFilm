import { hasClosingOverlay } from '../protocol/storyboard.mjs';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Clapperboard, ImagePlus, LoaderCircle, Maximize2, Pause, PencilLine, Play, ScanEye } from 'lucide-react';
import { clockLabel, frameStyle } from './ui.jsx';
import { adTitleStyle } from '../protocol/presentation.mjs';

function shotAt(shots, time) {
  return shots.find((shot) => time >= shot.start_seconds && time < shot.end_seconds) || shots.at(-1);
}

function exactTime(seconds) {
  const tenths = Math.floor(seconds * 10 + 0.0001);
  return clockLabel(tenths / 10) + '.' + tenths % 10;
}

function Transport({ time, duration, onSeek, playing, onToggle, disabled = false, label = '播放位置' }) {
  const value = Math.min(time, duration);
  return <div className="edit-transport">
    {onToggle && <button className="icon-button" type="button" disabled={!duration || disabled} aria-label={playing ? '暂停预览' : '播放预览'} onClick={onToggle}>
      {playing ? <Pause size={17} /> : <Play size={17} />}
    </button>}
    <input type="range" min="0" max={duration || 1} step="0.01" value={value} disabled={!duration}
      aria-label={label} aria-valuetext={exactTime(value)} onChange={(event) => onSeek(Number(event.target.value))} />
    <span className="edit-time">{exactTime(value)} / {clockLabel(duration)}</span>
  </div>;
}

function ShotTrack({ shots, time, onSeek, thumbnails }) {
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

  return <div className="edit-track" ref={track} role="group" aria-label="镜头时间线">
    {shots.map((shot) => <button
      key={shot.id}
      type="button"
      className="edit-shot"
      aria-pressed={selected?.id === shot.id}
      style={{ '--shot-length': shot.end_seconds - shot.start_seconds }}
      onClick={() => onSeek(shot.start_seconds)}
    >
      {thumbnails?.[shot.id] && <img src={thumbnails[shot.id]} alt="" />}
      <span><strong>{shot.label}</strong><small>{shot.start_seconds}–{shot.end_seconds} 秒</small></span>
    </button>)}
    <span className="edit-playhead" aria-hidden="true" style={{ left: 100 * Math.min(time / duration, 1) + '%' }}>
      <span className="edit-playhead-handle"
        onPointerDown={(event) => {
          if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={dragPlayhead}
        onPointerUp={dragPlayhead} />
    </span>
  </div>;
}

export function DraftFrame({ referenceUrl, scene, product, onCopyChange, showTitle = true, frameLabel = '分镜预演' }) {
  const [editing, setEditing] = useState(false);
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

  return <>
    {referenceUrl
      ? <img className="preview-media preview-still" src={referenceUrl} alt={frameLabel === '分镜预演' ? '商品参考画面' : frameLabel} />
      : <div className="draft-scene-placeholder"><Clapperboard size={26} /><span>场景待生成</span></div>}
    <span className="preview-watermark">{frameLabel}</span>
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
  </>;
}

const imageJobPending = (job) => ['queued', 'running'].includes(job?.status);

export function DraftEditor({
  shots, scene, referenceUrl, product, outputFormat, onSelect, onEditCopy, onExpand, showTitle = true,
  onConfirmFrame, frameSourceId,
}) {
  const [imageJobs, setImageJobs] = useState({});
  const [imageErrors, setImageErrors] = useState({});
  const [feedback, setFeedback] = useState('');
  const [previewing, setPreviewing] = useState(null);
  const imageJob = imageJobs[scene.id];
  const pendingFrame = imageJobPending(imageJob) || imageJob?.status === 'submitting';
  const candidate = imageJob?.candidates?.[0];
  const canPlanFrame = Boolean(onConfirmFrame && scene.kind === 'wan');
  const confirmedAsset = shots.find((shot) => shot.id === scene.id)?.start_frame_asset_id;
  const viewingCandidate = candidate?.id && candidate.id === previewing && confirmedAsset !== candidate.id;
  const frameUrl = viewingCandidate ? candidate.url : confirmedAsset ? `/api/assets/${confirmedAsset}/image` : referenceUrl;
  const frameLabel = viewingCandidate ? '首帧候选' : confirmedAsset ? '已确认首帧' : undefined;
  const thumbnails = Object.fromEntries(shots.filter((shot) => shot.start_frame_asset_id).map((shot) =>
    [shot.id, `/api/assets/${shot.start_frame_asset_id}/image`]));
  const duration = shots.at(-1).end_seconds;
  const [time, setTime] = useState(() => shots.find((shot) => shot.id === scene.id)?.start_seconds || 0);
  const [playing, setPlaying] = useState(false);
  const position = useRef(time);
  const current = shotAt(shots, time);
  const currentIndex = shots.indexOf(current);
  const previousFrameId = shots[currentIndex - 1]?.start_frame_asset_id;
  const shotId = current.id;
  useEffect(() => { onSelect(shotId); }, [shotId, onSelect]);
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
          next[id] = result.status === 'fulfilled' ? result.value[1] : { ...job, message: result.reason.message };
        });
        return next;
      });
    }, 1400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [imageJobs]);

  async function generateFrame() {
    const id = scene.id;
    setPlaying(false);
    setPreviewing(null);
    setImageErrors((previous) => ({ ...previous, [id]: '' }));
    setImageJobs((previous) => ({ ...previous, [id]: { ...previous[id], status: 'submitting' } }));
    try {
      const response = await fetch('/api/image-jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'storyboard', shotLabel: scene.label, prompt: scene.detail,
          format: outputFormat, count: 1, sourceId: frameSourceId, feedback, continuityId: previousFrameId,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setImageJobs((previous) => ({ ...previous, [id]: result.job }));
    } catch (error) {
      setImageJobs((previous) => ({ ...previous, [id]: imageJob }));
      setImageErrors((previous) => ({ ...previous, [id]: error.message || '首帧任务未提交，请重试。' }));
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
    setFeedback('');
    seek(target);
  }

  return <section className="visual-editor storyboard-editor" aria-label="分镜预览">
    <div className="editor-stage draft-stage">
      <div className="stage-bar">
        <div><strong>{scene.label}</strong><span>{scene.time}</span></div>
        <div className="stage-controls">
          <button className="icon-button" type="button" aria-label="上一镜" disabled={currentIndex === 0} onClick={() => jump(shots[currentIndex - 1].start_seconds)}><ArrowLeft size={17} /></button>
          <button className="icon-button" type="button" aria-label="下一镜" disabled={currentIndex === shots.length - 1} onClick={() => jump(shots[currentIndex + 1].start_seconds)}><ArrowRight size={17} /></button>
          <button className="icon-button" type="button" aria-label="放大预览" onClick={() => { setPlaying(false); onExpand(frameUrl, frameLabel); }}><Maximize2 size={17} /></button>
        </div>
      </div>
      <div className="preview-stage editor-frame ratio-frame" data-wide={outputFormat === '16:9' ? '' : undefined} style={frameStyle(outputFormat)}>
        <div className="draft-frame" onFocus={(event) => { if (event.target.closest('textarea, button')) setPlaying(false); }}>
          <DraftFrame key={scene.id} referenceUrl={frameUrl} frameLabel={frameLabel} scene={scene} product={product} onCopyChange={onEditCopy} showTitle={showTitle} />
        </div>
      </div>
    </div>
    <div className="editor-timeline">
      <Transport time={time} duration={duration} onSeek={jump} playing={playing} onToggle={() => {
        if (!playing && position.current >= duration) seek(0);
        setPlaying((value) => !value);
      }} />
      <ShotTrack shots={shots} time={time} onSeek={jump} thumbnails={thumbnails} />
    </div>
    {canPlanFrame && <section className="storyboard-frame-controls" aria-label="分镜首帧">
      <div className="storyboard-frame-heading">
        <h2>分镜首帧</h2>
        {confirmedAsset && <span><Check size={14} /> 已确认</span>}
      </div>
      {!candidate && !confirmedAsset && <p>{previousFrameId ? '沿用上一镜确认图中的人物与服装。' : '先确认本镜的起始构图，再生成动作。'}</p>}
      {candidate && candidate.id !== confirmedAsset && <div className="storyboard-frame-candidate">
        <button type="button" className="storyboard-frame-thumb" aria-label="预览首帧候选" aria-pressed={Boolean(viewingCandidate)}
          onClick={() => { setPlaying(false); setPreviewing(viewingCandidate ? null : candidate.id); }}>
          <img src={candidate.url} alt="" />
        </button>
        <button type="button" className="button button-primary" onClick={() => { onConfirmFrame(candidate.id); setPreviewing(null); }}>
          <Check size={16} /> 采用为首帧
        </button>
      </div>}
      {(candidate || confirmedAsset || imageJob?.status === 'failed') && <label className="field-label">
        重做要求 <small>选填</small>
        <input value={feedback} onChange={(event) => setFeedback(event.target.value)} maxLength={160} disabled={pendingFrame} placeholder="例如：用中景，让杯子和手都入镜" />
      </label>}
      <div className="storyboard-frame-actions">
        <button type="button" className="button button-secondary" onClick={generateFrame} disabled={pendingFrame || !scene.detail?.trim()}>
          {pendingFrame ? <LoaderCircle size={16} className="spin" /> : <ImagePlus size={16} />}
          {pendingFrame ? '正在制作…' : candidate || confirmedAsset ? '重做首帧' : '生成首帧'}
        </button>
        {confirmedAsset && <button type="button" className="text-button" onClick={() => { onConfirmFrame(null); setPreviewing(null); }}>取消采用</button>}
      </div>
      {pendingFrame && <p role="status">{imageJob.message || '正在提交首帧任务…'}</p>}
      {(imageErrors[scene.id] || imageJob?.status === 'failed') && <p role="alert">{imageErrors[scene.id] || imageJob.message}</p>}
    </section>}
  </section>;
}

export function CreativePreview({ proposal, product, duration, outputFormat, referenceUrl }) {
  const { beats } = proposal;
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState('');
  const position = useRef(0);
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
          body: JSON.stringify({ duration, voiceover: proposal.voiceover }),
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
      <div className="creative-preview-reference" style={frameStyle(outputFormat)}>
        <img src={referenceUrl} alt="商品参考图" />
        <span className="creative-preview-reference-label">商品参考图</span>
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
      <Transport time={time} duration={duration} onSeek={seek} playing={playing} onToggle={toggle} disabled={preparing} label="预演播放位置" />
      <ShotTrack shots={beats} time={time} onSeek={seek} />
      {preparing && <p className="creative-preview-status" role="status">正在准备临时旁白…</p>}
      {notice && <p className="creative-preview-status" role="status">{notice}</p>}
    </div>
  </section>;
}

export function ResultMonitor({ job, output, initialTime = 0, onInspect, onRevise }) {
  const video = useRef(null);
  const pendingTime = useRef(initialTime);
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
  function seek(target) {
    setTime(target);
    if (video.current?.readyState) video.current.currentTime = target;
    else pendingTime.current = target;
  }

  return <section className="visual-editor" aria-label="成片预览">
    <div className="editor-stage result-stage">
      <div className="stage-bar"><div><strong>{shot?.label || '广告成片'}</strong>{shot && <span>{shot.start_seconds}–{shot.end_seconds} 秒</span>}</div></div>
      <div className="editor-frame result-frame ratio-frame" data-wide={output.format === '16:9' ? '' : undefined} style={frameStyle(output.format, output.width ? output : undefined)}>
        <video ref={video} src={output.videoUrl} aria-label="广告成片" controls playsInline preload="metadata"
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          onLoadedMetadata={() => {
            if (pendingTime.current != null) seek(pendingTime.current);
            pendingTime.current = null;
          }} onError={() => setError(true)}>
          {output.captionsUrl && <track kind="subtitles" src={output.captionsUrl} srcLang="zh" label="简体中文" default />}
        </video>
        <div className="result-overlays">
          {hasProof && <button className="canvas-action" type="button" onClick={() => onInspect(footageId, time)}><ScanEye size={15} />质检</button>}
          {canRevise && <button className="canvas-action" type="button" onClick={() => onRevise(footageId, time)}><PencilLine size={15} />重拍此镜</button>}
        </div>
      </div>
      {error && <p className="editor-error" role="alert">成片暂时无法播放。</p>}
    </div>
    <div className="editor-timeline">
      <Transport time={time} duration={duration} onSeek={seek} label="成片播放位置" />
      <ShotTrack shots={shots} time={time} onSeek={seek} thumbnails={thumbnails} />
    </div>
  </section>;
}

export function SynchronizedComparison({ before, after, beforeLabel, afterLabel, markers = [], renderTimeline }) {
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
        <figure key={key} className="sync-view">
          <figcaption>{label}</figcaption>
          <video ref={ref} src={output.videoUrl} style={frameStyle(output.format, output.width ? output : undefined)} aria-label={label} muted={Boolean(after) && listen !== key} playsInline preload="metadata"
            onLoadedMetadata={(event) => {
              const value = event.currentTarget.duration;
              setDurations((current) => current.map((previous, i) => index === i && Number.isFinite(value) ? value : previous));
            }}
            onTimeUpdate={index === longerSide ? sync : undefined}
            onEnded={index === longerSide ? () => { pause(); seek(duration); } : undefined}
            onError={() => { pause(); setError('无法加载对照视频。'); }}>
            {output.captionsUrl && <track kind="subtitles" src={output.captionsUrl} srcLang="zh" label="简体中文" default />}
          </video>
        </figure>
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
