import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Focus } from 'lucide-react';
import { canReplaceFilmRange, currentFilmFrame, filmFrameBounds, filmFrameRate, generatedRepairShot, repairCaution, validFilmRegion } from '../protocol/film-frame.mjs';
import './frame-notes.css';

const timeOf = frame => frame / filmFrameRate;
const label = frame => timeOf(frame).toFixed(2) + ' 秒';
const centerOf = frame => (frame + .5) / filmFrameRate;

function imageRect(player, stage) {
  const bounds = player.getBoundingClientRect();
  const container = stage.getBoundingClientRect();
  const scale = Math.min(bounds.width / player.videoWidth, bounds.height / player.videoHeight);
  if (!(scale > 0) || !player.videoWidth || !player.videoHeight) return null;
  const width = player.videoWidth * scale;
  const height = player.videoHeight * scale;
  return {
    left: (bounds.left - container.left + (bounds.width - width) / 2) / container.width * 100 + '%',
    top: (bounds.top - container.top + (bounds.height - height) / 2) / container.height * 100 + '%',
    width: width / container.width * 100 + '%',
    height: height / container.height * 100 + '%',
  };
}

const repairSignalName = {
  black_frames: '近黑帧', repeated_frames: '接近定格', jitter: '往复抖动', flicker: '闪烁',
};
const repairAssessmentLabel = {
  improved: '抽帧显示有所改善', unchanged: '抽帧未见改善',
  uncertain: '抽帧证据不足', regression: '候选出现新问题',
};

function repairSignals(report) {
  if (report?.status !== 'measured') return '无法读取局部指标';
  const signals = [...new Set(report.anomalies.map(issue => repairSignalName[issue.code]).filter(Boolean))];
  return signals.length ? signals.join('、') : '未发现上述异常';
}

const regionStyle = region => ({
  left: region.x * 100 + '%', top: region.y * 100 + '%',
  width: region.width * 100 + '%', height: region.height * 100 + '%',
});

export default function FrameNotes({ job, output, video, stage, seek, time, onUpdate, onRetake, Comparison, viewingRepair }) {
  const [draft, setDraft] = useState(null);
  const [drawing, setDrawing] = useState(false);
  const [region, setRegion] = useState(null);
  const [compare, setCompare] = useState(null);
  const [evidence, setEvidence] = useState(null);
  const [confirmedRepair, setConfirmedRepair] = useState('');
  const [shownNote, setShownNote] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [videoReady, setVideoReady] = useState(null);
  const [reviewReady, setReviewReady] = useState(false);
  const [anchors, setAnchors] = useState(null);
  const anchor = useRef(null);
  const noteOutput = output.videoUrl;
  const notePath = `/api/jobs/${job.id}/frame-notes`;
  const notes = (job.frameNotes || []).filter(note => note.videoUrl === noteOutput);
  const running = notes.find(note => note.repairTask?.status === 'running');
  const notify = useRef(onUpdate);
  notify.current = onUpdate;
  useEffect(() => {
    const controller = new AbortController();
    const read = async () => {
      try {
        const response = await fetch(notePath, { signal: controller.signal });
        const result = await response.json();
        if (controller.signal.aborted || !response.ok) return;
        setVideoReady(result.generationReady);
        setReviewReady(result.reviewReady === true);
        if (running) {
          notify.current(result.frameNotes);
          if (result.frameNotes.find(note => note.id === running.id)?.repair) setCompare(running.id);
        }
      } catch { /* A subsequent request can recover the job state. */ }
    };
    if (notes.length) void read();
    const timer = notes.length && setInterval(read, running ? 2000 : 6000);
    return () => { controller.abort(); if (timer) clearInterval(timer); };
  }, [notePath, notes.length, running?.id]);
  const frameCount = filmFrameBounds(job, noteOutput);
  const cursor = currentFilmFrame(time, frameCount);
  const active = notes.find(note => note.id === compare);
  const caution = repairCaution(active?.repair);
  const reviewKey = active?.repair && JSON.stringify([active.repair.output.videoUrl, active.repair.assessment, caution.jumps]);
  const confirmed = Boolean(reviewKey && confirmedRepair === reviewKey);
  const compareCue = useMemo(() => ({
    time: active ? centerOf(evidence?.id === active.id ? evidence.frame : active.first) : null,
  }), [active?.id, active?.first, evidence]);
  const displayed = !viewingRepair && notes.find(note => note.id === shownNote && cursor >= note.first && cursor <= note.last);
  const previewRegion = drawing ? region : draft && cursor === draft.first ? region : displayed?.region;
  const rect = (drawing || previewRegion) && video.current && stage.current && imageRect(video.current, stage.current);

  function move(frame) {
    video.current?.pause();
    seek(centerOf(Math.max(0, Math.min(frameCount - 1, frame))));
  }

  function open() {
    const player = video.current;
    if (!player?.videoWidth) return;
    const at = currentFilmFrame(player.currentTime, frameCount);
    move(at);
    setDraft({ first: at, last: at, feedback: '' });
    setRegion(null);
    setError('');
  }

  function point(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const clamp = value => Math.min(1, Math.max(0, value));
    return { x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) };
  }

  async function send(suffix, method, data, key) {
    setBusy(key);
    setError('');
    try {
      const response = await fetch(notePath + suffix, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || '操作无法完成，请重试。');
      onUpdate(result.frameNotes);
      return result;
    } catch (failure) {
      setError(failure.message);
      return null;
    } finally {
      setBusy('');
    }
  }

  async function save(event) {
    event.preventDefault();
    const saved = await send('', 'POST', { ...draft, videoUrl: noteOutput, region: validFilmRegion(region) ? region : undefined }, 'save');
    if (saved) {
      setShownNote(saved.note.id);
      setDraft(null);
      setDrawing(false);
      setRegion(null);
    }
  }

  async function repair(note, method = 'interpolate') {
    const result = await send('/' + note.id + '/repair', 'POST', { method }, note.id);
    if (result && method === 'interpolate') setCompare(note.id);
  }

  async function decide(note, status, confirmReview = false) {
    if (await send('/' + note.id, 'PATCH', { status, ...(confirmReview && { confirmReview }) }, note.id)) {
      setCompare(null);
      setConfirmedRepair('');
    }
  }

  return <section className="frame-notes" aria-label="成片画面标注">
    <div className="frame-note-actions">
      <button type="button" className="button button-secondary" disabled={!!draft || viewingRepair} onClick={open}><Focus size={16} /> 标注当前帧</button>
      <span>{notes.length > 0 && `${notes.length} 条标注`}</span>
    </div>
    {rect && createPortal(<div className="frame-note-overlay" data-drawing={drawing || undefined} style={rect} aria-label="拖动框选画面区域"
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId);
        anchor.current = point(event);
        setRegion(null);
      }}
      onPointerMove={event => {
        if (!anchor.current) return;
        const a = anchor.current;
        const b = point(event);
        setRegion({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
      }}
      onPointerUp={() => { anchor.current = null; setDrawing(false); }}
      onPointerCancel={() => { anchor.current = null; setDrawing(false); setRegion(null); }}>
      {previewRegion && <span style={regionStyle(previewRegion)} />}
    </div>, stage.current)}
    {draft && <form className="frame-note-form" onSubmit={save}>
      <div className="frame-note-actions">
        <button type="button" className="button button-secondary" aria-label="上一帧" disabled={cursor === 0} onClick={() => move(cursor - 1)}><ChevronLeft size={16} /></button>
        <span aria-live="polite">{label(cursor)}</span>
        <button type="button" className="button button-secondary" aria-label="下一帧" disabled={cursor === frameCount - 1} onClick={() => move(cursor + 1)}><ChevronRight size={16} /></button>
        <button type="button" className="text-button" onClick={() => setDraft({ ...draft, first: cursor, last: cursor })}>选为问题帧</button>
        <button type="button" className="text-button" disabled={cursor < draft.first} onClick={() => setDraft({ ...draft, last: cursor })}>设为结束帧</button>
      </div>
      <p>标注位置 {label(draft.first)}{draft.last !== draft.first && ' – ' + label(draft.last)}</p>
      <div className="frame-note-actions">
        <button type="button" className="text-button" aria-pressed={drawing} onClick={() => {move(draft.first);setDrawing(!drawing);}}>{drawing ? '在画面上拖动框选' : region && validFilmRegion(region) ? '重新框选' : '框选画面区域'}</button>
        {region && validFilmRegion(region) && <button type="button" className="text-button" onClick={() => setRegion(null)}>清除区域</button>}
      </div>
      <label>修改意见<textarea rows={2} maxLength={300} required value={draft.feedback} onChange={event => setDraft({ ...draft, feedback: event.target.value })} placeholder="例如，手指在这一帧变形" /></label>
      <div className="frame-note-actions">
        <button type="submit" className="button button-secondary" disabled={!!busy || !draft.feedback.trim()}>{busy === 'save' ? '正在保存…' : '保存标注'}</button>
        <button type="button" className="text-button" onClick={() => { setDraft(null); setDrawing(false); setRegion(null); }}>取消</button>
      </div>
    </form>}
    {error && <p className="warning-copy" role="alert">{error}</p>}
    {notes.map(note => {
      const canRepair = canReplaceFilmRange(note.first, note.last, frameCount, job.storyboard.shots);
      const canGenerate = generatedRepairShot(note.first, note.last, frameCount, job.storyboard.shots);
      const selected = job.storyboard.shots.find(shot => timeOf(note.first) >= shot.start_seconds && timeOf(note.first) < shot.end_seconds);
      const canRetake = selected?.kind === 'wan' && job.selectedShots?.some(item => item.shotId === selected.id);
      return <article className="frame-note-item" key={note.id}>
        <div className="frame-note-actions">
          <button type="button" className="text-button" onClick={() => { setShownNote(note.id); move(note.first); }}>{label(note.first)}{note.last !== note.first && ' – ' + label(note.last)} ↗</button>
          {note.region && <small>已标注区域</small>}
          {note.status !== 'open' && <small>{note.status === 'adopted' ? '已采用修复版' : '已保留原画面'}</small>}
        </div>
        <p>{note.feedback}</p>
        {note.repairTask?.status === 'running' && <small role="status">{note.repairTask.message}</small>}
        {note.repairTask?.status === 'failed' && <small role="alert">{note.repairTask.message}</small>}
        {canGenerate && <details className="quality-rules" onToggle={event => {
          const opened = event.currentTarget.open;
          if (opened) setAnchors(note.id);
          else setAnchors(current => current === note.id ? null : current);
        }}>
          <summary>查看前后引导帧</summary>
          <p>修复区间外的两帧会保留。若末帧还停在旧状态，请重新选择区间，或按意见重拍整镜。</p>
          {anchors === note.id && <div className="frame-repair-anchors">
            {['before', 'after'].map((side, i) => <figure key={side}>
              <img src={notePath + '/' + note.id + '/anchor/' + side} alt={i ? '修复后的首个原片画面' : '修复前的最后一个原片画面'} />
              <figcaption>{i ? '后引导帧 ' + label(note.last + 1) : '前引导帧 ' + label(note.first - 1)}</figcaption>
            </figure>)}
          </div>}
        </details>}
        <div className="frame-note-actions">
          {note.repair ? <button type="button" className="text-button" onClick={() => setCompare(active?.id === note.id ? null : note.id)}>{active?.id === note.id ? '关闭对比' : '对比修复前后'}</button>
            : canRepair && note.status === 'open' && <button type="button" className="text-button" disabled={!!busy || Boolean(running)} onClick={() => repair(note)}>{busy === note.id ? '正在修复…' : note.first === note.last ? '用相邻帧修复' : `插值修复这 ${note.last - note.first + 1} 帧`}</button>}
          {canGenerate && !note.repair && note.status === 'open' &&
            <button type="button" className="text-button" disabled={!!busy || Boolean(running) || videoReady !== true} onClick={() => repair(note, 'generate')}>
              {videoReady === false ? '片段重生成 · 服务未就绪' : '按意见重生成这段'}
            </button>}
          {canRetake && note.status === 'open' && <button type="button" className="text-button" onClick={() => onRetake(selected.id, timeOf(note.first), note.feedback, note.id)}>按意见重拍镜头</button>}
          {note.status !== 'kept' ? <button type="button" className="text-button" disabled={!!busy || running?.id === note.id} onClick={() => decide(note, 'kept')}>保留原画面</button>
            : <button type="button" className="text-button" disabled={!!busy} onClick={() => decide(note, 'open')}>恢复待处理</button>}
        </div>
      </article>;
    })}
    {active?.repair && <div className="frame-note-comparison">
      <Comparison before={output} after={active.repair.output} beforeLabel="原成片" afterLabel={active.repair.method === 'generate' ? '生成修复版' : '插值修复版'}
        cue={compareCue} markers={[
          { label: '回看入点', time: Math.max(0, timeOf(active.first) - .2) },
          { label: '回看出点', time: Math.max(0, timeOf(active.last + 1) - .2) },
        ]} />
      {active.repair.sourceVisual && <dl className="frame-note-checks">
        <dt>修复前附近画面</dt><dd>{repairSignals(active.repair.sourceVisual)}</dd>
        <dt>修复后附近画面</dt><dd>{repairSignals(active.repair.technical.visual)}</dd>
        {active.repair.seamJumps && <>
          <dt>入点帧差</dt><dd>{(active.repair.regionalSeamJumps || active.repair.seamJumps).before.entry}% → {(active.repair.regionalSeamJumps || active.repair.seamJumps).after.entry}%</dd>
          <dt>出点帧差</dt><dd>{(active.repair.regionalSeamJumps || active.repair.seamJumps).before.exit}% → {(active.repair.regionalSeamJumps || active.repair.seamJumps).after.exit}%</dd>
          {active.repair.regionalSeamJumps && <><dt>测量范围</dt><dd>框选区域</dd></>}
        </>}
      </dl>}
      {caution.jumps.length > 0 && <p className="warning-copy">
        {caution.jumps.map(item => item === 'entry' ? '入点' : '出点').join('和')}的相邻画面变化比原片明显。采用前请回放接缝。
      </p>}
      {active.repair.assessment && <p className="image-workspace-note">
        <strong>{repairAssessmentLabel[active.repair.assessment.status]}</strong>　{active.repair.assessment.evidence}
        {active.repair.assessment.samples && <small> · 对照 {active.repair.assessment.samples} 个时点</small>}
        {Number.isInteger(active.repair.assessment.frame) && <button type="button" className="text-button"
          onClick={() => setEvidence({ id: active.id, frame: active.repair.assessment.frame })}>定位 {label(active.repair.assessment.frame)}</button>}
      </p>}
      {caution.requiresConfirmation && active.status !== 'adopted' && <label className="frame-note-confirm">
        <input type="checkbox" checked={confirmed} onChange={event => setConfirmedRepair(event.target.checked ? reviewKey : '')} />
        我已回放并确认可以采用该修复版
      </label>}
      <div className="frame-note-actions">
        {reviewReady && <button type="button" className="button button-secondary" disabled={!!busy}
          onClick={() => send('/' + active.id + '/review', 'POST', {}, 'review')}>
          {busy === 'review' ? '正在对照抽帧…' : active.repair.assessment ? '重新复查画面' : '复查修复效果'}
        </button>}
        <button type="button" className="button button-secondary"
          disabled={!!busy || active.status === 'adopted' || (caution.requiresConfirmation && !confirmed)}
          onClick={() => decide(active, 'adopted', confirmed)}>采用修复版</button>
        <a className="text-button" href={active.repair.output.videoUrl} download={active.repair.output.fileName}>下载修复版</a>
      </div>
    </div>}
  </section>;
}
