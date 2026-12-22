import {StudioPanel} from './StudioPanel.jsx';
import { SynchronizedComparison } from './VideoWorkspace.jsx';
import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Film, FileVideo2, LoaderCircle, ScanEye } from 'lucide-react';
import { clockLabel, frameStyle, imageAsset, progressPercent } from './ui.jsx';
import CollaborationFlow from './CollaborationFlow.jsx';
import { HaloProgress, HaloSegmented } from './cult-ui.jsx';
import { GlassRail } from './GlassRail.jsx';
import { technicalEligible } from '../protocol/take-ranking.mjs';
import GlassButton from './GlassButton.jsx';
import { QualityDetails, QualityOverview } from './QualityReview.jsx';
import { hasClosingOverlay } from '../protocol/storyboard.mjs';
import { outputFormats, primaryFormat, primaryOutput, usesRetimedShots } from '../protocol/presentation.mjs';
import { composedShotTime, originalShotTime, seekWithinVideo } from './shot-playback.mjs';

const inspectionTabs = [
  { value: 'review', label: '画面质检' },
  { value: 'versions', label: '镜头版本' },
  { value: 'workflow', label: '生成记录' },
];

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
    if (job.candidateCount>1) return job.takeComparison ? (job.takeComparison.semantic?'done':'warning'):'idle';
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

function ContinuityPreview({ attempt }) {
  const { continuity } = attempt;
  const opening = attempt.review?.frames?.[0];
  const title = continuity.purpose === 'start' ? '沿用上一镜画面起拍' : continuity.purpose === 'appearance' ? '换机位 · 外观参考'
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
  const [compare, setCompare] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [error, setError] = useState('');
  const groups = [...new Map(attempts.map((attempt) => [attempt.shotId, attempt.shotLabel || `镜头 ${attempt.shotOrder || 1}`])).entries()];
  const currentShot = selected?.shotId || groups[0]?.[0];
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
        onClick={() => {
          const adopted = job.selectedShots?.find((item) => item.shotId === id);
          const variants = attempts.filter((take) => take.shotId === id);
          onSelect(variants.find((take) => take.number === adopted?.attemptNumber)
            || variants.findLast((take) => take.videoUrl) || variants.at(-1));
          setCompare(false);
        }}>{label}</button>)}
    </div>}
    <div className="attempt-gallery-takes" role="group" aria-label="选择镜头版本">
      {takes.map((take) => {
        const thumb = take.review?.frames?.[0]?.url;
        return <button type="button" className="attempt-gallery-take" key={take.number} disabled={!take.videoUrl || adopting}
          aria-pressed={take.number === viewed?.number} onClick={() => { onSelect(take); setCompare(false); }}>
          {thumb ? <img src={thumb} alt="" loading="lazy" /> : <span className="attempt-gallery-placeholder"><Film size={20} /></span>}
          <strong>{take.variant?'候选 #'+take.number:`第 ${take.shotAttempt || take.number} 轮`}</strong>
          <small>{take.number === adopted?.attemptNumber ? '成片使用' : take.error ? '生成失败'
            : take.videoUrl ? (!technicalEligible(take) ? '文件待处理' : take.review?.approved === false ? '需复核' : '候选') : '生成中'}</small>
        </button>;
      })}
    </div>
    {comparable && <div className="journey-actions">
      <button type="button" className="text-button" aria-expanded={compare}
        onClick={() => setCompare((value) => !value)}>{compare ? '收起局部对照' : '对照成片用镜头'}</button>
      {job.status === 'completed' && primaryOutput(job) && technicalEligible(viewed) && onAdopt && <GlassButton onClick={adopt} disabled={adopting}>{adopting ? '正在重新合成…' : '采用此轮并合成新版'}</GlassButton>}
    </div>}
    {error && <p className="warning-copy" role="alert">{error}</p>}
    {comparable && compare && <SynchronizedComparison key={viewed.videoUrl}
      before={{ videoUrl: adopted.videoUrl, ...job.profile }} after={{ videoUrl: viewed.videoUrl, ...job.profile }}
      beforeLabel="成片用镜头" afterLabel={viewed.variant?'候选 #'+viewed.number:`第 ${viewed.shotAttempt || viewed.number} 轮`} />}
  </section>;
}

export default function ProcessWorkspace({ job, initialShotId, cue, onRevise, onTakeAdopted, voiceVersionId }) {
  const player = useRef(null);
  const preview = useRef(null);
  const shotAttempts = job?.attempts?.filter((attempt) => attempt.shotId === initialShotId) || [];
  const adoptedNumber = job?.selectedShots?.find((item) => item.shotId === initialShotId)?.attemptNumber;
  const initialAttempt = shotAttempts.find((attempt) => attempt.number === adoptedNumber) || shotAttempts.at(-1);
  const initialRawTime = initialAttempt?.videoUrl ? originalShotTime(job, initialShotId, cue) : null;
  const pendingSeek = useRef(initialRawTime);
  const initialFrame = initialRawTime == null ? firstIssueFrame(initialAttempt) : null;
  const [observations, setObservations] = useState({});
  const [tab, setTab] = useState(initialShotId ? 'review' : 'workflow');
  const [stageOverride, setSelectedStage] = useState(null);
  const [mediaMode, setMediaMode] = useState(initialFrame ? 'evidence' : initialShotId ? 'raw' : 'final');
  const [attemptNumber, setAttemptNumber] = useState(initialAttempt?.number ?? null);
  const [evidenceFrame, setEvidenceFrame] = useState(initialFrame ?? null);
  const [currentTime, setCurrentTime] = useState(initialRawTime ?? initialFrame?.time ?? 0);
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
  const selectedMedia = showingFinal ? 'final' : showingEvidence ? 'evidence' : mediaUrl ? 'raw' : null;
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
  const inspectorStage = selectedStage === 'diagnostics' ? 'review' : selectedStage === 'frames' ? 'wan' : selectedStage;
  const activeStep = workflowSteps.find((step) => step.key === inspectorStage) || workflowSteps[0];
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
  const filteredLogs = filteredLogsForStage(inspectorStage);

  function applyPendingSeek() {
    if (pendingSeek.current == null || !player.current || player.current.readyState < 1) return;
    seekWithinVideo(player.current, pendingSeek.current);
    pendingSeek.current = null;
  }

  useEffect(() => { applyPendingSeek(); }, [mediaUrl]);

  function seek(seconds, offset = 0) {
    const target = Math.max(0, seconds + offset);
    pendingSeek.current = target;
    applyPendingSeek();
    window.requestAnimationFrame(applyPendingSeek);
  }

  function selectReviewFrame(frame, attempt = selectedAttempt, scroll = true) {
    player.current?.pause();
    pendingSeek.current = null;
    setTab('review');
    setEvidenceFrame(frame);
    setAttemptNumber(attempt?.number);
    setMediaMode('evidence');
    setCurrentTime(frame.time);
    if (scroll) window.requestAnimationFrame(() => preview.current?.scrollIntoView({ block: 'nearest' }));
  }

  function changeMediaMode(nextMode, attempt = selectedAttempt, baseTime = currentTime) {
    let target = baseTime;
    if (nextMode === 'final' && !showingFinal) {
      const start = job.storyboard?.shots.find((shot) => shot.id === attempt?.shotId)?.start_seconds;
      target = composedShotTime(job, attempt?.shotId, { scope: 'raw', time: baseTime }) ?? start ?? 0;
    }
    if (nextMode === 'raw' && showingFinal) {
      target = originalShotTime(job, attempt?.shotId, { scope: 'final', time: baseTime }) ?? 0;
    }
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
    setTab('review');
    showMedia('raw', attempt, seconds);
    window.requestAnimationFrame(() => preview.current?.scrollIntoView({ block: 'nearest' }));
  }

  function openAttempt(attempt) {
    if (!attempt) return;
    player.current?.pause();
    showMedia('raw', attempt, 0);
  }

  function previewEvidenceClip() {
    changeMediaMode('raw', selectedAttempt, evidenceFrame.time);
    window.requestAnimationFrame(() => player.current?.focus());
  }

  function openReview(attempt) {
    const frame = firstIssueFrame(attempt);
    if (frame) selectReviewFrame(frame, attempt, false);
    else {
      setTab('review');
      showMedia('raw', attempt, 0);
    }
  }

  const stepDuration = (stage) => {
    const ms = filteredLogsForStage(stage).reduce((sum, entry) => sum + (entry.elapsedMs || 0), 0);
    return ms ? `${(ms / 1000).toFixed(1)} 秒` : '';
  };

  return <main className="process-workspace" data-inspection={tab}>
    <header className="journey-heading studio-page-heading inspection-heading">
      <div><h1 tabIndex={-1}>{inspectionTabs.find(({ value }) => value === tab).label}</h1>
        <p>{job?.product?.name} · {primaryFormat(job)}{duration > 0 && ` · ${duration} 秒`}</p></div>
      <HaloSegmented label="检查工作台" items={inspectionTabs} value={tab} onValueChange={setTab} />
    </header>
    <section className="process-player-panel">

      <div className="process-media-toolbar">
        <GlassRail className="media-selector" selected={selectedMedia} role="group" aria-label="选择视频版本">
          <button type="button" data-glass-option="final" aria-pressed={showingFinal} disabled={!hasFinal} onClick={() => changeMediaMode('final')}>合成成片</button>
          <button type="button" data-glass-option="raw" aria-pressed={selectedMedia === 'raw'} disabled={!selectedAttempt?.videoUrl} onClick={() => changeMediaMode('raw')}>镜头原片</button>
          {returnFrame && <button type="button" data-glass-option="evidence" aria-pressed={showingEvidence} onClick={() => selectReviewFrame(returnFrame)}>质检抽帧</button>}
        </GlassRail>
        <span className="review-take-label">{showingFinal ? '完整成片' : selectedAttempt ? `${selectedAttempt.shotLabel || '镜头'} · 第 ${selectedAttempt.shotAttempt || selectedAttempt.number} 轮` : null}</span>
      </div>
      <div className="process-video-frame" ref={preview} style={frameStyle(primaryFormat(job), showingFinal ? output : job?.profile)}>
        {showingEvidence ? <figure className="process-evidence-preview">
          <img src={evidenceFrame.url} alt={`原片 ${evidenceFrame.time.toFixed(2)} 秒质检抽帧`} />
          <figcaption>
            <span>原片 {evidenceFrame.time.toFixed(2)} 秒 · 第 {selectedAttempt?.shotAttempt || selectedAttempt?.number || 1} 轮</span>
            {selectedAttempt?.videoUrl && <div className="process-evidence-actions">
              <GlassButton onClick={previewEvidenceClip}><Film size={14} />在此预览原片</GlassButton>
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
      {tab === 'review' && frames.length > 0 && <div className="qc-strip">
        <div className="qc-strip-heading"><strong><ScanEye size={15} /> 第 {selectedAttempt.shotAttempt || selectedAttempt.number} 轮质检抽帧</strong><span>{reviewModel}</span></div>
        <div className="qc-frame-list">{frames.map((frame) => {
          const issue = review?.issues?.find((item) => Math.abs(Number(item.time_seconds) - frame.time) <= 0.5);
          const time = showingFinal ? composedShotTime(job, selectedAttempt.shotId, { scope: 'raw', time: frame.time }) : frame.time;
          const active = time != null && Math.abs(currentTime - time) < 0.3;
          return <button key={frame.url} type="button" style={frameStyle(primaryFormat(job), job.profile)} aria-pressed={active} className={`qc-frame ${issue ? 'has-issue' : ''} ${active ? 'selected' : ''}`} onClick={() => selectReviewFrame(frame)}>
            <img src={frame.url} alt={`${frame.time.toFixed(2)} 秒质检画面`} loading="lazy" />
            <span>{frame.time.toFixed(2)}s{issue ? ' · 问题帧' : ''}</span>
          </button>;
        })}</div>
      </div>}
    </section>

    <section className="process-flow-panel" aria-label={inspectionTabs.find(({value}) => value === tab).label}>
      {tab === 'review' && <>
        {job && <QualityOverview job={job} selectedAttempt={selectedAttempt} onSelect={openReview} />}
      {selectedAttempt && <QualityDetails job={job} attempt={selectedAttempt} onFrame={selectReviewFrame} onSeek={inspectOriginal} onRevise={onRevise}
        diagnostic={observations[selectedAttempt.number]} onAnalysis={(number, result) => setObservations((current) => ({ ...current, [number]: result }))}
        currentTime={showingFinal ? undefined : currentTime} />}
      </>}
      {tab === 'versions' && (job?.attempts?.length ? <AttemptGallery key={selectedAttempt?.shotId || 'initial'} job={job} selected={selectedAttempt} onSelect={openAttempt} onAdopt={onTakeAdopted} voiceVersionId={voiceVersionId} />
        : <p className="journey-note">生成原片后可以在这里切换版本。</p>)}
      {tab === 'workflow' && <>
      {showProgress && <>
        <div className="process-total-progress" aria-hidden="true">
          <span className="panel-kicker">任务总进度</span>
          <strong className="process-percent">{progress}%</strong>
        </div>
        <HaloProgress label="任务总进度" value={progress} />
      </>}
      {job?.studio&&<StudioPanel job={job}/>}
      {job && <CollaborationFlow job={{ ...job, visualDiagnostics: { ...job.visualDiagnostics, ...observations } }}
        active={selectedStage} onSelect={setSelectedStage} />}
      {selectedStage === 'frames' && <div className="collab-frame-evidence">
        {(job?.storyboard?.shots || []).filter((shot) => shot.start_frame_asset_id).map((shot) => <figure key={shot.id}>
          <img src={`/api/assets/${shot.start_frame_asset_id}/image`} alt={`${shot.label}的确认首帧`} loading="lazy" />
          <figcaption>{shot.label}</figcaption>
        </figure>)}
      </div>}
      <div className="step-inspector">
        <div className="step-inspector-heading">{activeModel && <span className="model-label">{activeModel}</span>}<strong>{job.candidateCount>1 && activeStep.key==='revision'?'候选组合择优':activeStep.label}</strong>{job && <small>{stepDuration(inspectorStage)}</small>}</div>
        {!job ? <p>选择一条运行记录后，可以查看实际模型输入、生成轮次、质检帧和合成结果。</p>
          : selectedStage === 'prepare' ? <div className="inspector-facts"><span>商品<strong>{job.product?.name || '未命名商品'}</strong></span><span>目标受众<strong>{job.product?.audience || '未指定'}</strong></span><span>画幅比例<strong>{outputFormats[primaryFormat(job)].label}</strong></span>{job.profile?.width && job.profile?.height && <span>生成分辨率<strong>{job.profile.width} × {job.profile.height}</strong></span>}<span>实验 Seed<strong>{job.seed}</strong></span>{job.conditioning && <details className="conditioning-preview"><summary>查看 Wan 实际参考帧</summary><div className="conditioning-images"><figure><img alt="原商品参考图" src={job.assetId ? `/api/assets/${job.assetId}/image` : imageAsset}/><figcaption>原图 · {job.conditioning.sourceWidth} × {job.conditioning.sourceHeight}</figcaption></figure><figure><img alt="Wan 实际收到的参考帧" src={job.conditioning.url}/><figcaption>{job.conditioning.padded ? '补边保全画面' : '同比例缩放'} · {job.conditioning.width} × {job.conditioning.height}</figcaption></figure></div></details>}</div>
            : inspectorStage === 'wan' ? <div className="attempt-inspector">{selectedAttempt?.prompt && <details><summary>本轮生成输入</summary>
                <p>{selectedAttempt.prompt}</p>
                {selectedAttempt.generationInput && <dl className="quality-checks">
                  <div><dt>参考方式</dt><dd>{selectedAttempt.generationInput.source === 'product-reference' ? '商品参考图' : '场景描述'}</dd></div>
                  {selectedAttempt.generationInput.renderPrompt && <div><dt>实际画面指令</dt><dd>{selectedAttempt.generationInput.renderPrompt}</dd></div>}
                  {selectedAttempt.generationInput.firstFrame && <div><dt>起始构图</dt><dd>{selectedAttempt.generationInput.firstFrame.automatic ? '上一镜尾帧' : '使用确认的首帧'}</dd></div>}
                  {selectedAttempt.generationInput.lastFrame && <div><dt>动作终点</dt><dd>使用确认的尾帧</dd></div>}
                  {selectedAttempt.generationInput.soundPrompt && <div><dt>现场声</dt><dd>{selectedAttempt.generationInput.soundPrompt}</dd></div>}
                </dl>}
              </details>}{selectedAttempt?.startGuide && <StartGuidePreview attempt={selectedAttempt} />}{selectedAttempt?.continuity && <ContinuityPreview attempt={selectedAttempt} />}</div>
              : inspectorStage === 'review' ? review ? <div className="review-inspector">{review.reason && <p>{review.reason}</p>}{review.consistencyWarning && <p className="warning-copy">{review.consistencyWarning}</p>}</div> : <p>{job.mode === 'baseline' ? '本次未启用画面质检。' : '质检完成后可查看结果。'}</p>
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
      </>}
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
