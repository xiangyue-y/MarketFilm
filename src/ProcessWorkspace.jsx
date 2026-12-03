import { SynchronizedComparison } from './VideoWorkspace.jsx';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronRight, CircleAlert, Film, FileVideo2, LoaderCircle, RefreshCw, ScanEye } from 'lucide-react';
import { clockLabel, frameStyle, imageAsset, progressPercent, StatusDot } from './ui.jsx';
import { QualityDetails, QualityOverview } from './QualityReview.jsx';
import { hasClosingOverlay } from '../protocol/storyboard.mjs';
import { actionCutTimeScale, outputFormats, primaryFormat, primaryOutput, usesRetimedShots } from '../protocol/presentation.mjs';

const workflowSteps = [
  { key: 'prepare', label: '素材与工作流', model: 'STUDIO', description: '校验商品素材，提交视频生成工作流' },
  { key: 'wan', label: '主镜头生成', model: '视频生成', description: '按分镜生成商品动作镜头' },
  { key: 'review', label: '画面质检', description: '抽取关键帧并检查商品、动作与画质' },
  { key: 'revision', label: '提示词返工', description: '根据可定位问题改写镜头指令' },
  { key: 'narration', label: '配音与字幕', model: '语音合成', description: '按分镜生成中文旁白并同步字幕' },
  { key: 'compose', label: '合成与导出', model: 'FFMPEG', description: '拼接片头、主镜头、细节与 CTA' },
];

const eventLabels = {
  system: '准备素材',
  wan: '镜头生成',
  gpt_review: '画面质检',
  gpt_revision: '镜头返工',
  narration: '配音字幕',
  ffmpeg: '视频合成',
};

function getWorkflowStepState(job, key) {
  if (!job) return 'idle';
  const status = job.status;
  const attempts = job.attempts || [];
  const reviews = attempts.map((attempt) => attempt.review).filter(Boolean);
  const terminal = ['completed', 'failed'].includes(status);
  if (key === 'prepare') {
    if (['queued', 'preparing'].includes(status)) return 'current';
    return job.progress > 0 || terminal ? 'done' : 'idle';
  }
  if (key === 'wan') {
    if (status === 'generating') return 'current';
    if (attempts.some((attempt) => attempt.videoUrl) || ['reviewing', 'revising', 'composing', 'completed'].includes(status)) return 'done';
    return status === 'failed' ? 'error' : 'idle';
  }
  if (key === 'review') {
    if (job.mode === 'baseline') return 'skipped';
    if (status === 'reviewing') return 'current';
    if (reviews.length) {
      const selectedReviews = (job.selectedShots || []).map((selected) => attempts.find((attempt) => attempt.number === selected.attemptNumber)).filter((attempt) => !attempt?.reused).map((attempt) => attempt?.review);
      if (selectedReviews.length) return selectedReviews.every((review) => review?.status === 'completed' && review.approved) ? 'done' : 'warning';
      const latestReview = reviews.at(-1);
      return latestReview?.status === 'completed' && latestReview.approved ? 'done' : 'warning';
    }
    if (['composing', 'completed'].includes(status)) return 'skipped';
    return status === 'failed' ? 'error' : 'idle';
  }
  if (key === 'revision') {
    if (job.mode === 'baseline') return 'skipped';
    if (status === 'revising') return 'current';
    if (attempts.some((attempt) => attempt.shotAttempt > 1) || job.logs?.some((entry) => entry.message.includes('返工指令已更新'))) return 'done';
    if (reviews.at(-1)?.approved) return 'skipped';
    if (terminal || status === 'composing') return 'warning';
    return 'idle';
  }
  if (key === 'narration') {
    if (!job.narrationEnabled) return 'skipped';
    if (job.narration?.warnings?.length) return 'warning';
    if (job.logs?.some((entry) => entry.stage === 'narration' && entry.message === '中文旁白与字幕已就绪')) return 'done';
    if (status === 'composing' && job.stage === 'narration') return 'current';
    if (['completed', 'composing'].includes(status)) return job.narration?.warnings?.length ? 'warning' : 'done';
    return status === 'failed' ? 'error' : 'idle';
  }
  if (key === 'compose') {
    if (status === 'composing' && job.stage !== 'narration') return 'current';
    if (status === 'completed') return job.compositionWarning ? 'warning' : 'done';
    return status === 'failed' ? 'error' : 'idle';
  }
  return 'idle';
}

function buildOutputSegments(job) {
  const shots = job?.storyboard?.shots || [];
  if (shots.length < 3) return [];
  const generatedDuration = (job.profile?.frames || 73) / (job.profile?.fps || 24);
  const segments = shots.flatMap((shot) => {
    const duration = shot.end_seconds - shot.start_seconds;
    if (shot.kind !== 'wan') return [{ shotId: shot.id, label: shot.label, kind: shot.id === 'cta' ? 'cta' : 'title', start: shot.start_seconds, duration }];
    const raw = usesRetimedShots(job) ? duration : Math.min(duration, generatedDuration);
    const remaining = duration - raw;
    return [
      { shotId: shot.id, label: shot.label, kind: 'ai-video', start: shot.start_seconds, duration: raw },
      ...(remaining > 0.02 ? [{ shotId: shot.id, label: `${shot.label} · 画面细节`, kind: 'detail', start: shot.start_seconds + raw, duration: remaining }] : []),
    ];
  });
  return segments.filter((segment) => segment.duration > 0);
}

function WorkflowStep({ step, state, active, onClick, duration }) {
  const indicator = state === 'done' ? <Check size={14} /> : state === 'current' ? <LoaderCircle size={14} className="spin" /> : state === 'warning' || state === 'error' ? <CircleAlert size={14} /> : <span>{state === 'skipped' ? '–' : step.index}</span>;
  return <button type="button" className={`workflow-step ${state} ${active ? 'active' : ''}`} aria-pressed={active} onClick={onClick}>
    <span className="workflow-indicator">{indicator}</span>
    <span className="workflow-copy"><span className="workflow-title"><strong>{step.label}</strong><small>{step.model}</small></span><span>{state === 'current' ? duration || step.description : state === 'done' ? '已完成 · 点击检查结果' : state === 'skipped' ? '本次未执行' : state === 'warning' ? '需要人工复核' : state === 'error' ? '执行失败' : step.description}</span></span>
    <ChevronRight size={16} className="workflow-chevron" />
  </button>;
}

function shotTiming(job, attempt) {
  const board = job?.storyboard;
  const shot = board?.shots.find((item) => item.id === attempt?.shotId);
  if (!shot) return { start: 0, scale: 1 };
  if (!usesRetimedShots(job) || !job.profile?.frames) return { start: shot.start_seconds, scale: 1 };
  const end = hasClosingOverlay(board) && shot.id === 'detail' ? board.shots.at(-1).end_seconds : shot.end_seconds;
  const scale = actionCutTimeScale(end - shot.start_seconds, job.profile);
  return { start: shot.start_seconds, scale };
}

function ContinuityPreview({ attempt }) {
  const { continuity } = attempt;
  const opening = attempt.review?.frames?.[0];
  const title = continuity.purpose === 'appearance' ? '换机位 · 外观参考'
    : continuity.usedForGeneration === false ? '质检对照画面' : '上一镜生成参考';
  return <details className="conditioning-preview">
    <summary>{title}</summary>
    <div className="conditioning-images">
      <figure>
        <img src={continuity.url} alt="上一镜参考画面" />
        <figcaption>上一镜 · {continuity.time.toFixed(2)} 秒</figcaption>
      </figure>
      {opening && <figure>
        <img src={opening.url} alt="本镜开场画面" />
        <figcaption>本镜开场 · {opening.time.toFixed(2)} 秒</figcaption>
      </figure>}
    </div>
  </details>;
}

function StartGuidePreview({ attempt }) {
  const opening = attempt.review?.frames?.find((frame) => frame.time === 0);
  return <details className="conditioning-preview">
    <summary>确认首帧与生成画面对照</summary>
    <div className="conditioning-images">
      <figure>
        <img src={attempt.startGuide.url} alt="用户确认的分镜首帧" />
        <figcaption>分镜首帧 · H3 输入</figcaption>
      </figure>
      {opening && <figure>
        <img src={opening.url} alt="视频实际首帧" />
        <figcaption>视频首帧 · 0 秒</figcaption>
      </figure>}
    </div>
  </details>;
}

function AttemptGallery({ job, selected, onSelect, onAdopt, voiceVersionId }) {
  const attempts = job.attempts || [];
  const [shot, setShot] = useState(selected?.shotId || attempts[0]?.shotId);
  const [compare, setCompare] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [error, setError] = useState('');
  const groups = [...new Map(attempts.map((attempt) => [attempt.shotId, attempt.shotLabel || `镜头 ${attempt.shotOrder || 1}`])).entries()];
  const currentShot = groups.some(([id]) => id === shot) ? shot : groups[0]?.[0];
  const takes = attempts.filter((attempt) => attempt.shotId === currentShot);
  const adopted = job.selectedShots?.find((item) => item.shotId === currentShot);
  const viewed = takes.find((take) => take.number === selected?.number);
  const comparable = adopted?.videoUrl && viewed?.videoUrl && adopted.attemptNumber !== viewed.number;

  async function adopt() {
    setAdopting(true);
    setError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/select-take`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shotId: viewed.shotId, attemptNumber: viewed.number, voiceVersionId }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '重新合成失败。');
      onAdopt(result.job);
    } catch (error) {
      setError(error.message);
    } finally {
      setAdopting(false);
    }
  }

  return <section className="attempt-gallery" aria-label="镜头版本">
    {groups.length > 1 && <div className="attempt-gallery-shots" role="group" aria-label="选择镜头">
      {groups.map(([id, label]) => <button type="button" className="button button-secondary" key={id} aria-pressed={id === currentShot} disabled={adopting}
        onClick={() => { setShot(id); setCompare(false); }}>{label}</button>)}
    </div>}
    <div className="attempt-gallery-takes" role="group" aria-label="选择镜头版本">
      {takes.map((take) => {
        const thumb = take.review?.frames?.[0]?.url;
        return <button type="button" className="attempt-gallery-take" key={take.number} disabled={!take.videoUrl || adopting}
          aria-pressed={take.number === viewed?.number} onClick={() => { onSelect(take); setCompare(false); }}>
          {thumb ? <img src={thumb} alt="" loading="lazy" /> : <span className="attempt-gallery-placeholder"><Film size={20} /></span>}
          <strong>{`第 ${take.shotAttempt || take.number} 轮`}</strong>
          <small>{take.number === adopted?.attemptNumber ? '成片使用' : take.error ? '生成失败'
            : take.videoUrl ? (take.review?.approved === false ? '需复核' : '候选') : '生成中'}</small>
        </button>;
      })}
    </div>
    {comparable && <div className="journey-actions">
      <button type="button" className="text-button" aria-expanded={compare}
        onClick={() => setCompare((value) => !value)}>{compare ? '收起局部对照' : '对照成片用镜头'}</button>
      {job.status === 'completed' && primaryOutput(job) && onAdopt && <button type="button" className="button button-secondary"
        onClick={adopt} disabled={adopting}>{adopting ? '正在重新合成…' : '采用此轮并合成新版'}</button>}
    </div>}
    {error && <p className="warning-copy" role="alert">{error}</p>}
    {comparable && compare && <SynchronizedComparison key={viewed.videoUrl}
      before={{ videoUrl: adopted.videoUrl, ...job.profile }} after={{ videoUrl: viewed.videoUrl, ...job.profile }}
      beforeLabel="成片用镜头" afterLabel={`第 ${viewed.shotAttempt || viewed.number} 轮`} />}
  </section>;
}

export default function ProcessWorkspace({ job, initialShotId, onRevise, onTakeAdopted, voiceVersionId }) {
  const player = useRef(null);
  const preview = useRef(null);
  const pendingSeek = useRef(null);
  const shotAttempts = job?.attempts?.filter((attempt) => attempt.shotId === initialShotId) || [];
  const adoptedNumber = job?.selectedShots?.find((item) => item.shotId === initialShotId)?.attemptNumber;
  const initialAttempt = shotAttempts.find((attempt) => attempt.number === adoptedNumber) || shotAttempts.at(-1);
  const initialFrame = firstIssueFrame(initialAttempt);
  const [stageOverride, setSelectedStage] = useState(initialShotId ? 'review' : null);
  const [mediaMode, setMediaMode] = useState(initialFrame ? 'evidence' : initialShotId ? 'raw' : 'final');
  const [attemptNumber, setAttemptNumber] = useState(initialAttempt?.number ?? null);
  const [evidenceFrame, setEvidenceFrame] = useState(initialFrame ?? null);
  const [currentTime, setCurrentTime] = useState(initialFrame?.time ?? 0);
  const output = primaryOutput(job);
  const activeFinalUrl = output?.videoUrl;
  const hasFinal = Boolean(activeFinalUrl);
  const showingFinal = hasFinal && mediaMode === 'final';
  const currentShot = job?.storyboard?.shots.find((shot) => currentTime >= shot.start_seconds && currentTime < shot.end_seconds);
  const finalShotId = hasClosingOverlay(job?.storyboard) && currentShot?.id === 'cta' ? 'detail' : currentShot?.id;
  const finalAttemptNumber = showingFinal && job.selectedShots?.find((item) => item.shotId === finalShotId)?.attemptNumber;
  const finalAttempt = job?.attempts?.find((attempt) => attempt.number === (finalAttemptNumber || job.selectedAttempt)) || job?.attempts?.at(-1);
  const selectedAttempt = showingFinal ? finalAttempt : job?.attempts?.find((attempt) => attempt.number === attemptNumber) || initialAttempt || finalAttempt;
  const showingEvidence = mediaMode === 'evidence' && Boolean(evidenceFrame);
  const mediaUrl = showingFinal ? activeFinalUrl : showingEvidence ? null : selectedAttempt?.videoUrl;
  const review = selectedAttempt?.review;
  const frames = review?.frames || [];
  const returnFrame = frames.find((frame) => frame.url === evidenceFrame?.url);
  const duration = Number(job?.duration || job?.storyboard?.shots?.at(-1)?.end_seconds || job?.profile?.frames / 24 || 0);
  const rawDuration = Number(job?.profile?.frames || 73) / (job?.profile?.fps || 24);
  const timelineDuration = showingFinal ? duration : rawDuration;
  const segments = buildOutputSegments(job);
  const showProgress = job && job.status !== 'completed';
  const progress = progressPercent(job?.progress);
  const selectedStage = stageOverride || workflowSteps.find((step) => getWorkflowStepState(job, step.key) === 'current')?.key
    || (job?.status === 'completed' ? 'compose' : 'prepare');
  const activeStep = workflowSteps.find((step) => step.key === selectedStage) || workflowSteps[0];
  const reviewModel = review?.model || job?.plannerModel || job?.attempts?.find((attempt) => attempt.review?.model)?.review.model || '质检模型';
  const revisionModel = job?.plannerModel || reviewModel;
  const stepModels = { review: reviewModel, revision: revisionModel, wan: job?.model, narration: job?.narration?.provider?.split(' · ')[0] };
  const stepModel = (step) => stepModels[step.key] || step.model;
  const activeModel = stepModel(activeStep);
  function filteredLogsForStage(stage) {
    return (job?.logs || []).filter((entry) => {
      if (stage === 'prepare') return entry.stage === 'system';
      if (stage === 'wan') return entry.stage === 'wan';
      if (stage === 'review') return entry.stage === 'gpt_review' || (entry.stage === 'qwen' && !entry.message.includes('返工'));
      if (stage === 'revision') return entry.stage === 'gpt_revision' || (entry.stage === 'qwen' && entry.message.includes('返工'));
      if (stage === 'narration') return entry.stage === 'narration';
      return entry.stage === 'ffmpeg';
    });
  }
  const filteredLogs = filteredLogsForStage(selectedStage);

  function applyPendingSeek() {
    if (pendingSeek.current == null || !player.current || player.current.readyState < 1) return;
    player.current.currentTime = Math.min(pendingSeek.current, player.current.duration || pendingSeek.current);
    pendingSeek.current = null;
  }

  useEffect(() => { applyPendingSeek(); }, [mediaUrl]);

  function seek(seconds, offset = 0) {
    const target = Math.max(0, seconds + offset);
    pendingSeek.current = target;
    applyPendingSeek();
    window.requestAnimationFrame(applyPendingSeek);
  }

  function selectReviewFrame(frame, attempt = selectedAttempt) {
    player.current?.pause();
    pendingSeek.current = null;
    setSelectedStage('review');
    setEvidenceFrame(frame);
    setAttemptNumber(attempt?.number);
    setMediaMode('evidence');
    setCurrentTime(frame.time);
    window.requestAnimationFrame(() => preview.current?.scrollIntoView({ block: 'nearest' }));
  }

  function changeMediaMode(nextMode, attempt = selectedAttempt, baseTime = currentTime) {
    const { start, scale } = shotTiming(job, attempt);
    let target = baseTime;
    if (nextMode === 'final' && !showingFinal) target = start + baseTime * scale;
    if (nextMode === 'raw' && showingFinal) target = Math.max(0, (baseTime - start) / scale);
    showMedia(nextMode, attempt, target);
  }

  function showMedia(nextMode, attempt, target) {
    const nextUrl = nextMode === 'final' ? activeFinalUrl : attempt?.videoUrl;
    pendingSeek.current = nextUrl ? target : null;
    setCurrentTime(nextUrl ? target : 0);
    setAttemptNumber(nextMode === 'final' ? null : attempt?.number);
    setMediaMode(nextMode);
    if (nextUrl === mediaUrl) {
      applyPendingSeek();
      window.requestAnimationFrame(applyPendingSeek);
    }
  }

  function inspectOriginal(seconds, attempt) {
    player.current?.pause();
    setSelectedStage('review');
    showMedia('raw', attempt, seconds);
    window.requestAnimationFrame(() => preview.current?.scrollIntoView({ block: 'nearest' }));
  }

  function openAttempt(attempt) {
    player.current?.pause();
    setSelectedStage('wan');
    changeMediaMode('raw', attempt, 0);
  }

  function previewEvidenceClip() {
    changeMediaMode('raw', selectedAttempt, evidenceFrame.time);
    window.requestAnimationFrame(() => player.current?.focus());
  }

  function openReview(attempt) {
    const frame = firstIssueFrame(attempt);
    if (frame) selectReviewFrame(frame, attempt);
    else {
      setSelectedStage('review');
      changeMediaMode('raw', attempt, 0);
    }
  }

  const stepDuration = (stage) => {
    const ms = filteredLogsForStage(stage).reduce((sum, entry) => sum + (entry.elapsedMs || 0), 0);
    return ms ? `${(ms / 1000).toFixed(1)} 秒` : '';
  };

  return <main className="process-workspace">
    <section className="process-player-panel">
      <div className="process-panel-heading"><div><span className="panel-kicker">生成产物</span><h2>{job ? job.product?.name || '广告视频' : '视频与质检帧'}</h2></div>
      </div>
      <div className="process-media-toolbar">
        <div className="media-selector" role="group" aria-label="选择视频版本">
          <button type="button" aria-pressed={showingFinal} disabled={!hasFinal} onClick={() => changeMediaMode('final')}>合成成片</button>
          <button type="button" aria-pressed={!showingFinal && Boolean(mediaUrl)} disabled={!selectedAttempt?.videoUrl} onClick={() => changeMediaMode('raw')}>镜头原片</button>
          {returnFrame && <button type="button" aria-pressed={showingEvidence} onClick={() => selectReviewFrame(returnFrame)}>质检抽帧</button>}
        </div>
        <span className={`process-media-state ${job?.status === 'completed' ? 'ready' : job ? 'running' : ''}`}><StatusDot state={job?.status === 'failed' ? 'error' : job?.status === 'completed' ? 'ready' : job ? 'starting' : 'pending'} />{!job ? '等待任务' : job.status === 'completed' ? (job.compositionWarning ? '合成失败 · 展示原片' : '成片已完成') : job.status === 'failed' ? '任务失败' : job.message}</span>
      </div>
      <div className="process-video-frame" ref={preview} style={frameStyle(primaryFormat(job), showingFinal ? output : job?.profile)}>
        {showingEvidence ? <figure className="process-evidence-preview">
          <img src={evidenceFrame.url} alt={`原片 ${evidenceFrame.time.toFixed(2)} 秒质检抽帧`} />
          <figcaption>
            <span>原片 {evidenceFrame.time.toFixed(2)} 秒 · 第 {selectedAttempt?.shotAttempt || selectedAttempt?.number || 1} 轮</span>
            {selectedAttempt?.videoUrl && <div className="process-evidence-actions">
              <button className="button button-primary" type="button" onClick={previewEvidenceClip}><Film size={14} />在此预览原片</button>
              <a className="text-button" href={`${selectedAttempt.videoUrl}#t=${evidenceFrame.time}`} target="_blank" rel="noreferrer">新标签页打开 <ArrowUpRight size={14} /></a>
            </div>}
          </figcaption>
        </figure> : mediaUrl ? <video key={mediaUrl} ref={player} src={mediaUrl} aria-label={showingFinal ? '合成成片' : '镜头原片'} controls playsInline preload="metadata" onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} onLoadedMetadata={applyPendingSeek}>{showingFinal && (output?.captionsUrl || job.captionsUrl) && <track kind="subtitles" src={output?.captionsUrl || job.captionsUrl} srcLang="zh" label="简体中文" default />}</video> : <div className="process-video-empty">{job && ['queued', 'preparing', 'generating', 'reviewing', 'revising', 'composing'].includes(job.status) ? <><LoaderCircle size={28} className="spin" /><strong>{job.message}</strong><span>原片生成后会显示在这里</span></> : <><FileVideo2 size={30} /><strong>{job ? selectedAttempt?.error || job.error || '尚未生成可预览的视频' : '还没有选中的生成任务'}</strong><span>{job ? '可返回成片页选择下一步' : '创建一次生成任务，或从历史记录选择一个任务'}</span></>}</div>}
      </div>
      {mediaUrl && <>
        <div className="output-timeline-head"><strong>{showingFinal ? '成片片段' : `镜头 ${selectedAttempt?.shotOrder || 1} · 第 ${selectedAttempt?.shotAttempt || selectedAttempt?.number || 1} 次原片`}</strong><span>{clockLabel(Math.min(currentTime, timelineDuration))} / {clockLabel(timelineDuration)}</span></div>
        <div className="output-timeline" role="group" aria-label="视频片段导航">
          {showingFinal && segments.length ? segments.map((segment) => <button key={`${segment.kind}-${segment.start}`} type="button" className={`output-segment ${segment.kind}`} style={{ '--segment-duration': segment.duration }} title={`${segment.label} · ${segment.duration.toFixed(1)} 秒`} onClick={() => seek(segment.start)}><strong>{segment.label}</strong><small>{clockLabel(segment.start)}</small></button>) : <button type="button" className="output-segment ai-video" style={{ '--segment-duration': timelineDuration }} onClick={() => seek(0)}><strong>原始生成视频</strong><small>00:00</small></button>}
          <span className="output-playhead" style={{ left: `${Math.min(100, Math.max(0, currentTime / Math.max(timelineDuration, 1) * 100))}%` }} />
        </div>
      </>}
      {!!job?.attempts?.length && <AttemptGallery job={job} selected={showingFinal ? null : selectedAttempt} onSelect={openAttempt} onAdopt={onTakeAdopted} voiceVersionId={voiceVersionId} />}
      {frames.length > 0 && <div className="qc-strip">
        <div className="qc-strip-heading"><strong><ScanEye size={15} /> 第 {selectedAttempt.shotAttempt || selectedAttempt.number} 轮质检抽帧</strong><span>{reviewModel}</span></div>
        <div className="qc-frame-list">{frames.map((frame) => {
          const issue = review?.issues?.find((item) => Math.abs(Number(item.time_seconds) - frame.time) <= 0.5);
          const { start, scale } = shotTiming(job, selectedAttempt);
          const time = showingFinal ? start + frame.time * scale : frame.time;
          return <button key={frame.url} type="button" style={frameStyle(primaryFormat(job), job.profile)} className={`qc-frame ${issue ? 'has-issue' : ''} ${Math.abs(currentTime - time) < 0.3 ? 'selected' : ''}`} onClick={() => selectReviewFrame(frame)}>
            <img src={frame.url} alt={`${frame.time.toFixed(2)} 秒质检画面`} loading="lazy" />
            <span>{frame.time.toFixed(2)}s{issue ? ' · 问题帧' : ''}</span>
          </button>;
        })}</div>
      </div>}
    </section>

    <section className="process-flow-panel">
      <div className="process-panel-heading">
        <h2>{selectedStage === 'review' ? '画面质检' : '生成过程'}</h2>
        {showProgress && <div className="process-total-progress" aria-hidden="true">
          <span className="panel-kicker">任务总进度</span>
          <strong className="process-percent">{progress}%</strong>
        </div>}
      </div>
      {showProgress && <progress className={`process-progress ${job.status}`} aria-label="任务总进度" max="100" value={progress} />}
      {job && <QualityOverview job={job} selectedAttempt={selectedAttempt} onSelect={openReview} />}
      {selectedAttempt && selectedStage === 'review' && <QualityDetails job={job} attempt={selectedAttempt} onFrame={selectReviewFrame} onSeek={inspectOriginal} onRevise={onRevise}
        currentTime={showingFinal ? undefined : currentTime} />}
      <div className="workflow-list">{workflowSteps.map((step, index) => {
        const state = getWorkflowStepState(job, step.key);
        return <div className="workflow-node" key={step.key}>
          <WorkflowStep step={{ ...step, model: stepModel(step), index: String(index + 1).padStart(2, '0') }} state={state} active={selectedStage === step.key} duration={stepDuration(step.key)} onClick={() => setSelectedStage(step.key)} />
          {index < workflowSteps.length - 1 && <span className={`workflow-link ${state === 'done' ? 'done' : ''}`} />}
        </div>;
      })}</div>
      {selectedStage === 'wan' && job?.attempts?.some((attempt) => attempt.shotAttempt > 1) && <div className="workflow-loop"><RefreshCw size={14} />{revisionModel} 已根据质检结果修改指令并触发返工</div>}
      <div className="step-inspector">
        <div className="step-inspector-heading"><span className={`model-label ${activeModel.toLowerCase().replaceAll('.', '').replaceAll(' ', '-')}`}>{activeModel}</span><strong>{activeStep.label}</strong>{job && <small>{stepDuration(selectedStage)}</small>}</div>
        {!job ? <p>选择一条运行记录后，可以查看实际模型输入、生成轮次、质检帧和合成结果。</p>
          : selectedStage === 'prepare' ? <div className="inspector-facts"><span>商品<strong>{job.product?.name || '未命名商品'}</strong></span><span>目标受众<strong>{job.product?.audience || '未指定'}</strong></span><span>画幅比例<strong>{outputFormats[primaryFormat(job)].label}</strong></span>{job.profile?.width && job.profile?.height && <span>生成分辨率<strong>{job.profile.width} × {job.profile.height}</strong></span>}<span>实验 Seed<strong>{job.seed}</strong></span>{job.conditioning && <details className="conditioning-preview"><summary>查看 Wan 实际参考帧</summary><div className="conditioning-images"><figure><img alt="原商品参考图" src={job.assetId ? `/api/assets/${job.assetId}/image` : imageAsset}/><figcaption>原图 · {job.conditioning.sourceWidth} × {job.conditioning.sourceHeight}</figcaption></figure><figure><img alt="Wan 实际收到的参考帧" src={job.conditioning.url}/><figcaption>{job.conditioning.padded ? '补边保全画面' : '同比例缩放'} · {job.conditioning.width} × {job.conditioning.height}</figcaption></figure></div></details>}</div>
            : selectedStage === 'wan' ? <div className="attempt-inspector">{selectedAttempt?.prompt && <details><summary>本轮画面指令</summary><p>{selectedAttempt.prompt}</p></details>}{selectedAttempt?.startGuide && <StartGuidePreview attempt={selectedAttempt} />}{selectedAttempt?.continuity && <ContinuityPreview attempt={selectedAttempt} />}</div>
              : selectedStage === 'review' ? review ? <div className="review-inspector">{review.reason && <p>{review.reason}</p>}{review.consistencyWarning && <p className="warning-copy">{review.consistencyWarning}</p>}</div> : <p>{job.mode === 'baseline' ? '本次未启用画面质检。' : '质检完成后可查看结果。'}</p>
              : selectedStage === 'revision' ? <div className="revision-inspector">
                {job.mode === 'baseline' ? <p>单向基线不执行质检返工。</p> : (job.storyboard?.shots || []).filter((shot) => shot.kind === 'wan').map((shot) => {
                  const attempts = (job.attempts || []).filter((attempt) => attempt.shotId === shot.id);
                  const adopted = job.selectedShots?.find((item) => item.shotId === shot.id);
                  return <article className="revision-shot" key={shot.id}>
                    <div className="revision-label"><strong>{shot.label}</strong>{adopted && <span>采用第 {attempts.find((attempt) => attempt.number === adopted.attemptNumber)?.shotAttempt || 1} 轮</span>}</div>
                    {adopted?.decision && <p>{adopted.decision}</p>}
                    <div className="revision-comparison">{attempts.map((attempt) => <div key={attempt.number}>
                      <div className="revision-label"><strong>第 {attempt.shotAttempt || 1} 轮</strong>{attempt.videoUrl && <button type="button" className="text-button" onClick={() => changeMediaMode('raw', attempt, 0)}><Film size={13} />原片</button>}</div>
                      <span>{attempt.error || (attempt.review?.status === 'completed' ? (attempt.review.approved ? '抽样质检通过' : '抽样质检需复核') : '等待有效质检')}</span>
                      {attempt.review?.issues?.length > 0 && <p>{attempt.review.issues[0].evidence}</p>}
                      <details><summary>画面指令</summary><p>{attempt.prompt}</p></details>
                    </div>)}</div>
                    {!attempts.length && <p>等待该镜头生成。</p>}
                  </article>;
                })}
                {job.retryFailure && <p className="warning-copy">{job.retryFailure}</p>}
              </div>
              : selectedStage === 'narration' ? <div className="composition-inspector"><span>{job.userRevision && job.narrationEnabled ? '沿用原版配音与字幕。' : job.narrationEnabled ? '配音可以在成片页单独编辑。' : '此任务未启用配音。'}</span>{job.narration?.warnings?.map((warning) => <p className="warning-copy" key={warning}>{warning}</p>)}</div>
              : <div className="composition-inspector">{job.fileName && <strong>{job.fileName}</strong>}<span>{job.duration ? `${job.duration} 秒 · ${outputFormats[primaryFormat(job)].label}` : '合成片头、镜头与行动引导'}</span>{job.compositionWarning && <p className="warning-copy">{job.compositionWarning}</p>}</div>}
        {filteredLogs.length > 0 && <div className="step-event-list">{filteredLogs.map((entry, index) => <div key={`${entry.time}-${index}`}><span /><p>{entry.message}</p><time>{entry.elapsedMs ? `${(entry.elapsedMs / 1000).toFixed(1)} 秒` : new Date(entry.time).toLocaleTimeString()}</time></div>)}</div>}
      </div>
      {job?.logs?.length > 0 && <details className="all-job-events">
        <summary>查看全部事件 · {job.logs.length}</summary>
        <ul>
          {job.logs.map((entry, index) => <li key={`${entry.time}-${index}`}>
            <strong title={entry.stage}>{eventLabels[entry.stage] || entry.stage}</strong>
            <span className="event-message">{entry.message}</span>
            <span className="event-time">{entry.elapsedMs != null ? `${(entry.elapsedMs / 1000).toFixed(1)} 秒` : new Date(entry.time).toLocaleTimeString()}</span>
          </li>)}
        </ul>
      </details>}
    </section>
  </main>;
}

function firstIssueFrame(attempt) {
  const issue = attempt?.review?.issues?.[0];
  const frames = attempt?.review?.frames;
  if (!issue || !frames?.length) return null;
  return frames.reduce((best, frame) =>
    Math.abs(frame.time - issue.time_seconds) < Math.abs(best.time - issue.time_seconds) ? frame : best);
}
