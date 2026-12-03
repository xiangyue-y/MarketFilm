import CollaborationFlow from './CollaborationFlow.jsx';
import { applyCaptionEdits, endCardPlacements, finishOutputKey, finishVersionKey, resolveSoundtrack, sceneSoundCutPoints, soundtrackOptions, transitionOptions } from '../protocol/ad-finish.mjs';
import { useState } from 'react';
import { Activity, ArrowDownToLine, ArrowLeft, ArrowRight, AudioLines, Check, ChevronRight, CircleAlert, Clapperboard, GitCompareArrows, LoaderCircle, RefreshCw, ScanEye, X } from 'lucide-react';
import FinishTimeline from './FinishTimeline.jsx';
import NarrationStudio from './NarrationStudio.jsx';
import { frameStyle, originalOutputs, progressPercent } from './ui.jsx';
import { outputFormats, primaryFormat, primaryOutput, softMattePolicy } from '../protocol/presentation.mjs';
import { CreativePreview, ResultMonitor, SynchronizedComparison } from './VideoWorkspace.jsx';
import { hasClosingOverlay } from '../protocol/storyboard.mjs';
import { shotReferenceFrames } from '../protocol/shot-revision.mjs';

export function PageBack({ onClick, children = '返回成片' }) {
  return <div className="journey-back"><button className="text-button" type="button" onClick={onClick}><ArrowLeft size={16} />{children}</button></div>;
}

function Clip({ output, label }) {
  return <video key={output.videoUrl} className="journey-video" style={frameStyle(output.format, output.width ? output : undefined)} src={output.videoUrl} aria-label={label} controls playsInline preload="auto">
    {output.captionsUrl && <track kind="subtitles" src={output.captionsUrl} srcLang="zh" label="简体中文" default />}
  </video>;
}

function TaskLink({ icon: Icon, title, text, onClick }) {
  return <button type="button" className="journey-task-link" onClick={onClick}><span className="section-icon"><Icon size={17} /></span><span><strong>{title}</strong><small>{text}</small></span><ChevronRight size={17} /></button>;
}

export function CreativePicker({ proposals, selected, loading, product, duration, outputFormat, referenceUrl, onChoose, onRefresh }) {
  const [selection, setSelection] = useState(selected);
  const proposal = proposals.includes(selection) ? selection : proposals[0];
  const approaches = { situation: '生活情境', result: '使用演示', detail: '材质特写' };
  return <main className="journey-page creative-picker">
    <section className="journey-heading">
      <div><h1 tabIndex={-1}>选择广告创意</h1><p>{product.name} · {duration} · {outputFormats[outputFormat].label}</p></div>
      <button className="button button-secondary" type="button" onClick={onRefresh} disabled={loading}><RefreshCw size={16} />重新生成提案</button>
    </section>
    <form onSubmit={(event) => { event.preventDefault(); if (proposal) onChoose(proposal); }}>
      <fieldset className="creative-options" disabled={loading} aria-label="选择广告主线">
        {proposals.map((option) => <label className="creative-option" key={option.id}>
          <span className="creative-option-title">
            <input type="radio" name="creative-option" checked={proposal === option} onChange={() => setSelection(option)} />
            <span><small>{approaches[option.id]}</small><strong>{option.title}</strong></span>
          </span>
        </label>)}
      </fieldset>
      {proposal?.beats?.length > 0 && <CreativePreview key={JSON.stringify(proposal)} proposal={proposal} product={product}
        duration={Number.parseInt(duration, 10)} outputFormat={outputFormat} referenceUrl={referenceUrl} />}
      <div className="creative-confirm">
        <button className="button button-primary" type="submit" disabled={loading || !proposal}>
          {loading ? <><LoaderCircle size={16} className="spin" />策划中…</> : <>采用并生成分镜<ArrowRight size={17} /></>}
        </button>
      </div>
    </form>
  </main>;
}

function GenerationShots({ job, onInspect }) {
  const shots = job.storyboard?.shots.filter((shot) => shot.kind === 'wan') || [];
  if (!shots.length) return null;
  return <div className="generation-shots" role="group" aria-label="逐镜生成进度">
    {shots.map((shot) => {
      const attempt = job.attempts?.findLast((item) => item.shotId === shot.id);
      const active = job.currentShotId === shot.id && ['generating', 'reviewing', 'revising'].includes(job.status);
      const state = active ? ({ generating: '生成中', reviewing: 'GPT 质检中', revising: 'GPT 正在调整指令' })[job.status]
        : !attempt ? '等待中' : attempt.reused ? '沿用原片' : attempt.error ? '生成出错'
          : attempt.review?.approved === false ? '质检提示需复核' : attempt.review?.status === 'error' ? '质检待复核'
            : attempt.videoUrl ? '可预览' : '正在提交';
      const frame = attempt?.review?.frames?.[0]?.url;
      return <button type="button" key={shot.id} className="generation-shot" data-active={active} disabled={!attempt} onClick={() => onInspect(shot.id)}>
        {frame ? <img src={frame} alt="" /> : <Clapperboard size={19} />}
        <span><strong>{shot.label}</strong><small>{state}{attempt?.shotAttempt > 1 ? ` · 第 ${attempt.shotAttempt} 轮` : ''}</small></span>
        {attempt && <ChevronRight size={16} />}
      </button>;
    })}
  </div>;
}

export function ResultPage({ job, voiceVersion, busy, resumeAt, onNavigate, onSource, onVoiceChange }) {
  const [flowNode, setFlowNode] = useState(null);
  const output = voiceVersion?.outputs?.[primaryFormat(job)] || primaryOutput(job);
  const revision = job.userRevision;
  const selection = job.shotSelection;
  const pendingAdoption = revision?.adoption === 'candidate';
  const narration = voiceVersion || job.narration;
  const silentShots = narration?.cues?.filter((cue) => cue.spoken === false) || [];
  const missingShot = silentShots[0]?.shotId;
  const missingLabels = job.storyboard?.shots.filter((shot) => silentShots.some((cue) => cue.shotId === shot.id)).map((shot) => shot.label);
  const restoredVoice = !voiceVersion && missingShot && job.narrationVersions?.findLast((version) =>
    job.narration.cues.every((cue) => version.cues.some((updated) => updated.shotId === cue.shotId && updated.spoken)));
  const reviewedClips = (job.selectedShots || []).map(({ shotId, attemptNumber }) =>
    ({ shotId, review: job.attempts?.find((attempt) => attempt.number === attemptNumber)?.review }));
  const clipToReview = reviewedClips.find(({ review }) => review?.approved !== true)
    || reviewedClips.find(({ review }) => review?.issues?.length) || reviewedClips[0];
  const creativeLabel = job.creativeComparison && (job.creativeComparison.arm === 'baseline' ? '固定双镜' : `选案版 · ${job.creativeComparison.proposal.title}`);
  const progress = progressPercent(job.progress);
  if (busy) return <main className="journey-page journey-card journey-progress generation-view">
    <h1 tabIndex={-1}>{revision ? `正在修改「${revision.shotLabel}」` : creativeLabel || '正在制作广告'}</h1>
    <p role="status">{job.message}</p>
    <div className="journey-progress-bar"><progress aria-label="任务总进度" value={progress} max="100" /><strong aria-hidden="true">{progress}%</strong></div>
    <CollaborationFlow job={job} active={flowNode} onSelect={setFlowNode} compact />
    <GenerationShots job={job} onInspect={(shotId) => onNavigate('process', shotId)} />
    <button className="button button-secondary" type="button" onClick={() => onNavigate('process')}><Activity size={16} />查看生成详情</button>
  </main>;
  if (!output) return <main className="journey-page journey-card journey-progress">
    <span className="section-icon"><CircleAlert size={22} /></span><h1 tabIndex={-1}>{job.status === 'failed' ? '生成未完成' : '成片尚未合成'}</h1>
    <p role="alert">{job.error || job.compositionWarning || job.message}</p>
    <div className="journey-actions"><button className="button button-primary" type="button" onClick={() => onNavigate('process')}>查看生成详情</button>{revision && <button className="button button-secondary" type="button" onClick={onSource}>打开未修改的版本</button>}{job.compositionWarning && job.videoUrl && <a className="button button-secondary" href={job.videoUrl} download={job.fileName}>下载已生成的原片</a>}{job.compositionWarning && <button className="button button-secondary" type="button" onClick={() => onNavigate('export')}>重新合成</button>}</div>
  </main>;
  return <main className="journey-page journey-result">
    <ResultMonitor key={output.videoUrl} job={job} output={output} initialTime={resumeAt}
      onInspect={(shotId, time) => onNavigate('process', shotId, time)}
      onRevise={(shotId, time) => onNavigate('revise', shotId, time)} />
    <section className="journey-card journey-result-info">
      <div>
        <span className="panel-kicker">{pendingAdoption ? '重拍候选' : revision ? '镜头修改版' : selection ? '换用镜头版' : voiceVersion ? '新版配音' : creativeLabel || '成片已完成'}</span>
        <h1 tabIndex={-1}>{job.product.name}</h1>
        <p>{job.duration} 秒 · {outputFormats[primaryFormat(job)].label}{output.width && output.height && ` · ${output.width} × ${output.height}`}</p>
      </div>
      {revision && <p className="journey-note">{pendingAdoption ? `「${revision.shotLabel}」已重拍，等待确认。` : `已采用「${revision.shotLabel}」的新镜头。`}</p>}
      {selection && <p className="journey-note">「{selection.shotLabel}」采用第 {selection.shotAttempt} 轮。 <button type="button" className="text-button" onClick={onSource}>查看来源成片</button></p>}
      {missingShot && <div className="journey-note" role="status">
        <strong>{missingLabels?.join('、')}只有字幕</strong>
        {restoredVoice ? <button className="text-button" type="button" onClick={() => onVoiceChange(restoredVoice.id)}>切换到完整配音版</button>
          : <button className="text-button" type="button" onClick={() => onNavigate('narration', missingShot)}>打开配音编辑</button>}
      </div>}
      {pendingAdoption
        ? <button className="button button-primary" type="button" onClick={() => onNavigate('compare-shot')}><GitCompareArrows size={17} />对比并确认</button>
        : <a className="button button-primary" href={output.videoUrl} download={output.fileName || '广告成片.mp4'}><ArrowDownToLine size={17} />下载当前成片</a>}
      <div className="journey-task-list">
        {job.mode !== 'baseline' && clipToReview && <TaskLink icon={ScanEye}
          title={job.needsReview ? '检查需要复核的画面' : '查看画面质检'} text="对照原片、诊断曲线和重拍建议"
          onClick={() => onNavigate('process', clipToReview.shotId)} />}
        {revision && <TaskLink icon={GitCompareArrows} title="对比修改前后" text="查看这一镜的原片和新版" onClick={() => onNavigate('compare-shot')} />}
        {!!job.selectedShots?.length && <TaskLink icon={Clapperboard} title="成片包装" text="配乐、品牌片尾与原版对照" onClick={() => onNavigate('finish')} />}
        <TaskLink icon={AudioLines} title="编辑配音" text="修改口播或换音色，保留画面" onClick={() => onNavigate('narration')} />
        <TaskLink icon={ArrowDownToLine} title="其他画幅与版本" text="切换版本，按所需画幅比例导出" onClick={() => onNavigate('export')} />
        <TaskLink icon={Activity} title="查看生成详情" text="回看模型流转、耗时和逐镜返工" onClick={() => onNavigate('process')} />
      </div>
    </section>
  </main>;
}

export function ShotEditPage({ job, initialShotId, initialFeedback, voiceVersion, servicesReady, onSubmit }) {
  const shots = job.storyboard.shots.filter((shot) => job.selectedShots?.some((entry) => entry.shotId === shot.id && entry.videoUrl));
  const [shotId, setShotId] = useState(shots.find((shot) => shot.id === initialShotId)?.id || shots[0]?.id || '');
  const [feedback, setFeedback] = useState(initialFeedback || '');
  const [actionEnd, setActionEnd] = useState('');
  const [frameSlot, setFrameSlot] = useState('first');
  const [frameIds, setFrameIds] = useState({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const clip = job.selectedShots.find((shot) => shot.shotId === shotId)?.videoUrl;
  const frames = job.model === 'MiniMax H3 Ref2VA' ? shotReferenceFrames(job, shotId) : [];
  async function submit(event) {
    event.preventDefault();
    setPending(true); setError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/shot-revisions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shotId, feedback: feedback.trim(), voiceVersionId: voiceVersion?.id, actionEnd: actionEnd.trim(), firstFrameId: frameIds.first, lastFrameId: frameIds.last }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '修改未提交，请重试。');
      onSubmit(result.job);
    } catch (failure) { setError(failure.message); }
    finally { setPending(false); }
  }
  return <main className="journey-page journey-split">
    <form className="journey-card journey-form" onSubmit={submit}>
      <div><span className="panel-kicker">{job.product.name}</span><h1 tabIndex={-1}>修改某个镜头</h1><p>只重新生成这一镜。其他镜头、配音、字幕和原版都会保留。</p></div>
      <label className="field-label">想改哪一镜？<select value={shotId} onChange={(event) => {
        setShotId(event.target.value);
        setActionEnd('');
        setFrameIds({});
        setFrameSlot('first');
        if (initialFeedback && feedback === initialFeedback) setFeedback('');
      }} disabled={pending}>{shots.map((shot) => <option key={shot.id} value={shot.id}>第 {shot.order} 镜 · {shot.label}（{shot.start_seconds}–{shot.end_seconds} 秒）</option>)}</select></label>
      <label className="field-label">希望怎么改？<textarea value={feedback} onChange={(event) => setFeedback(event.target.value)} disabled={pending} rows={5} maxLength={300} required placeholder="例如：用固定机位拍，手从右侧把商品抬起，前后都保持商品完整入镜。" /></label>
      <label className="field-label">动作终点（可选）<textarea rows={2} maxLength={200} disabled={pending} value={actionEnd} onChange={(event) => setActionEnd(event.target.value)} placeholder="例如：手停在门把旁，杯身和杯盖完整入镜。" /></label>
      {!servicesReady && <p className="journey-note" role="status">生成服务尚未就绪，请稍等。</p>}
      {error && <p className="warning-copy" role="alert">{error}</p>}
      <div className="journey-actions"><button className="button button-primary" type="submit" disabled={pending || !shotId || !feedback.trim() || !servicesReady}>{pending ? <LoaderCircle className="spin" size={17} /> : <Clapperboard size={17} />}{pending ? '提交中…' : '只重做这一镜'}</button></div>
    </form>
    {clip && <section className="journey-card journey-viewer shot-revision-viewer">
      <h2>当前镜头</h2><div className="journey-frame"><Clip output={{ videoUrl: clip, ...job.profile }} label="当前镜头原片" /></div>
      {!!frames.length && <fieldset className="shot-frame-picker" disabled={pending}>
        <legend>参考帧（可选）</legend>
        <div className="comparison-view-switch" role="group" aria-label="参考帧位置">
          {[['first', '起始帧'], ['last', '目标尾帧']].map(([slot, label]) => {
            const frame = frames.find((entry) => entry.id === frameIds[slot]);
            return <div key={slot} className="shot-frame-slot">
              <button className="button button-secondary" type="button" aria-pressed={frameSlot === slot} onClick={() => setFrameSlot(slot)}>
                {label}{frame ? ` · 第 ${frame.order} 镜 ${frame.time.toFixed(2)} 秒` : ''}
              </button>
              {frame && <button className="text-button" type="button" aria-label={`清除${label}`} title={`清除${label}`} onClick={() => setFrameIds((current) => ({ ...current, [slot]: undefined }))}><X size={15} /></button>}
            </div>;
          })}
        </div>
        <div className="shot-frame-options" aria-label={frameSlot === 'first' ? '选择起始帧' : '选择目标尾帧'}>
          {frames.map((frame) => <button key={frame.id} className="shot-frame-option" type="button" aria-pressed={frameIds[frameSlot] === frame.id} onClick={() => setFrameIds((current) => ({ ...current, [frameSlot]: frame.id }))}>
            <img src={frame.url} alt="" loading="lazy" /><span>第 {frame.order} 镜 · {frame.time.toFixed(2)} 秒</span>
          </button>)}
        </div>
      </fieldset>}
    </section>}
  </main>;
}

export function ShotComparisonPage({ job, onSource, onInspect, onApply }) {
  const revision = job.userRevision;
  const selected = job.selectedShots?.find((item) => item.shotId === revision.shotId);
  const clip = selected?.videoUrl;
  const review = job.attempts?.find((item) => item.number === selected?.attemptNumber)?.review;
  const reviewLabel = review?.status !== 'completed' ? '新镜头尚无完整质检结果' : !review.approved ? '新镜头仍需复核'
    : review.issues?.length ? '新镜头通过，仍有轻微问题' : '新镜头通过画面质检';
  const [view, setView] = useState('shot');
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState('');
  const output = primaryOutput(job);
  const canCompareFinal = revision.sourceOutput?.videoUrl && output?.videoUrl;
  const showingFinal = view === 'final' && canCompareFinal;
  const guides = [['起始帧', revision.frameGuides?.first], ['目标尾帧', revision.frameGuides?.last]].filter(([, frame]) => frame);
  async function apply() {
    setApplying(true);
    setApplyError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/apply-shot-revision`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '采用失败，请重试。');
      onApply(result.job);
    } catch (error) { setApplyError(error.message); }
    finally { setApplying(false); }
  }
  return <main className="journey-page journey-card journey-form">
    <div><h1 tabIndex={-1}>对比修改前后</h1><p>{revision.shotLabel}</p></div>
    <div className="journey-note"><strong>你的修改意见</strong><p>{revision.feedback}</p></div>
    {revision.actionEnd && <div className="journey-note"><strong>动作终点</strong><p>{revision.actionEnd}</p></div>}
    {canCompareFinal && <div className="comparison-view-switch" role="group" aria-label="对照范围">
      <button className="button button-secondary" type="button" aria-pressed={!showingFinal} onClick={() => setView('shot')}>镜头原片</button>
      <button className="button button-secondary" type="button" aria-pressed={showingFinal} onClick={() => setView('final')}>完整成片</button>
    </div>}
    {clip && revision.originalClipUrl ? <SynchronizedComparison key={view} before={showingFinal ? revision.sourceOutput : { videoUrl: revision.originalClipUrl, ...job.profile }}
      after={showingFinal ? output : { videoUrl: clip, ...job.profile }} beforeLabel="修改前" afterLabel="修改后" /> : <p role="status">新版镜头尚未生成。</p>}
    {clip && <div className="journey-note"><strong>{reviewLabel}</strong><button type="button" className="text-button" onClick={() => onInspect(revision.shotId)}>查看新镜头的质检</button></div>}
    {!!guides.length && <details className="journey-instructions"><summary>查看参考帧</summary>
      <div className="shot-reference-preview">{guides.map(([label, frame]) => <figure key={label}>
        <img src={frame.url} alt={label} /><figcaption>{label} · 第 {frame.order} 镜 {frame.time.toFixed(2)} 秒</figcaption>
      </figure>)}</div>
    </details>}
    {revision.revisedPrompt && <details className="journey-instructions"><summary>查看改写前后的画面指令</summary><dl><dt>修改前</dt><dd>{revision.originalPrompt}</dd><dt>修改后</dt><dd>{revision.revisedPrompt}</dd></dl></details>}
    {applyError && <p className="warning-copy" role="alert">{applyError}</p>}
    <div className="journey-actions">
      {revision.adoption === 'candidate' && canCompareFinal && <button className="button button-primary" type="button" disabled={applying} onClick={apply}>{applying ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}采用新镜头</button>}
      <button className="button button-secondary" type="button" onClick={onSource}>打开原版成片</button>
    </div>
  </main>;
}

export function NarrationPage({ job, voiceVersion, status, onSaved, initialShotId }) {
  return <main className="journey-page journey-card journey-form">
    <div><span className="panel-kicker">{job.product.name}</span><h1 tabIndex={-1}>编辑配音</h1><p>选镜头、改口播或换音色，试听后生成配音版。</p></div>
    <NarrationStudio key={voiceVersion?.id || 'original'} job={job} version={voiceVersion} status={status} onSaved={onSaved} initialShotId={initialShotId} />
  </main>;
}

export function FinishPage({ job, voiceVersion, onUpdate, initialFormat }) {
  const sourceFormat = primaryFormat(job);
  const original = voiceVersion?.outputs?.[sourceFormat] || primaryOutput(job);
  const [format, setFormat] = useState(initialFormat || sourceFormat);
  const [music, setMusic] = useState('auto');
  const [placement, setPlacement] = useState('center');
  const [transition, setTransition] = useState('cut');
  const [soundBridge, setSoundBridge] = useState(false);
  const [captionMotion, setCaptionMotion] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [captionEdits, setCaptionEdits] = useState({});
  const [activeCaption, setActiveCaption] = useState(null);
  const track = resolveSoundtrack(music, job.product.tone);
  const cues = (voiceVersion || job.narration)?.cues || [];
  const audioCuts = job.ambienceUrl ? sceneSoundCutPoints(job.storyboard, cues) : [];
  const effects = { transition, soundBridge, captionMotion };
  const baseKey = finishVersionKey(voiceVersion?.id, track, placement, effects);
  const captions = applyCaptionEdits(cues, Object.values(captionEdits));
  const edits = captions.flatMap(({ shotId, start, end, text }, index) => {
    const original = cues[index];
    return original.start === start && original.end === end && original.text === text.trim()
      ? [] : [{ shotId, start, end, text: text.trim().replace(/\s+/gu, ' ') }];
  }).sort((left, right) => left.start - right.start);
  const savedOutputs = job.finishedOutputs || {};
  const voiceKey = voiceVersion?.id || 'original';
  const versions = [...new Map(Object.entries(savedOutputs)
    .filter(([key]) => key.startsWith(voiceKey + '-'))
    .map(([key, output]) => [output.configurationKey || key, output])).entries()];
  const savedVersion = edits.length ? versions.find(([, version]) =>
    version.settingsKey === baseKey && version.captionEdits?.length === edits.length &&
    version.captionEdits.every((saved, index) => {
      const { shotId, text, start, end } = edits[index];
      return saved.shotId === shotId && saved.text === text && saved.start === start && saved.end === end;
    })) : versions.find(([key]) => key === baseKey);
  const configurationKey = edits.length ? savedVersion?.[0] : baseKey;
  const output = configurationKey && savedOutputs[finishOutputKey(configurationKey, format, sourceFormat)];
  const invalidCaption = edits.some(({ text }) => !/[\p{L}\p{N}]/u.test(text));
  const thumbs = Object.fromEntries((job.selectedShots || []).map((shot) => [shot.shotId,
    job.attempts?.find((attempt) => attempt.number === shot.attemptNumber)?.review?.frames?.[0]?.url]));
  const previewMarkers = output ? [
    ...(transition === 'dissolve' ? job.storyboard.shots.slice(1, hasClosingOverlay(job.storyboard) ? -1 : undefined).map((shot) =>
      ({ label: `${shot.start_seconds} 秒转场`, time: shot.start_seconds })) : []),
    ...((captionMotion || edits.length) && captions.length ? [{ label: '字幕', time: Math.min(captions[0].start + 0.23, (captions[0].start + captions[0].end) / 2) }] : []),
    { label: '片尾', time: job.storyboard.shots.at(-1).start_seconds + 0.35 },
  ] : [];

  function loadVersion(key) {
    const version = versions.find(([id]) => id === key)?.[1];
    setError('');
    setCaptionEdits(Object.fromEntries((version?.captionEdits || []).map((edit) => [edit.shotId, edit])));
    if (!version) return;
    setMusic(version.soundtrack);
    setPlacement(version.placement || 'center');
    setTransition(version.transition || 'cut');
    setSoundBridge(Boolean(version.audioCuts?.length));
    setCaptionMotion(Boolean(version.captionMotion));
  }

  async function render() {
    setPending(true);
    setError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ music, placement, format, ...effects, captionEdits: edits, voiceVersionId: voiceVersion?.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '成片包装失败。');
      onUpdate(result.job);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  return <main className="journey-page finish-page">
    <section className="journey-heading"><div><h1 tabIndex={-1}>成片包装</h1><p>{job.product.name} · {job.duration} 秒 · {outputFormats[format].label}</p></div></section>
    <div className="finish-layout">
      <section className="journey-card finish-preview" aria-label="成片预览">
        <SynchronizedComparison key={output?.videoUrl || original.videoUrl} before={original} after={output}
          beforeLabel="原版" afterLabel="包装版" markers={previewMarkers}
          renderTimeline={(playback) => <FinishTimeline {...playback}
            duration={job.duration} shots={job.storyboard.shots} thumbs={thumbs}
            voice={cues} captions={captions} music={track !== 'none' ? soundtrackOptions[track] : ''}
            pending={pending} selected={activeCaption} onSelectCaption={setActiveCaption}
            onCaptionChange={({ shotId, text, start, end }) => {
              setCaptionEdits((current) => ({ ...current, [shotId]: { shotId, text, start, end } }));
              setError('');
            }}
            onResetCaption={(shotId) => {
              setCaptionEdits((current) => {
                const next = { ...current };
                delete next[shotId];
                return next;
              });
              setError('');
            }} />} />
      </section>
      <section className="journey-card finish-controls">
        <label className="field-label">导出画幅<select value={format} disabled={pending}
          onChange={(event) => { setFormat(event.target.value); setError(''); }}>
          {Object.entries(outputFormats).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        {!!versions.length && <label className="field-label">包装方案
          <select value={savedVersion?.[0] || ''} onChange={(event) => loadVersion(event.target.value)} disabled={pending}>
            <option value="">当前设置</option>
            {versions.map(([key, version], index) => <option key={key} value={key}>
              {index + 1}. {version.captionEdits?.[0]?.text || soundtrackOptions[version.soundtrack]} · {endCardPlacements[version.placement || 'center']}
            </option>)}
          </select>
        </label>}
        <label className="field-label">背景音乐<select value={music} disabled={pending} onChange={(event) => { setMusic(event.target.value); setError(''); }}>
          {Object.entries(soundtrackOptions).map(([id, label]) => <option value={id} key={id}>{id === 'auto' ? `自动匹配 · ${soundtrackOptions[resolveSoundtrack(id, job.product.tone)]}` : label}</option>)}
        </select></label>
        {track !== 'none' && <audio key={track} src={`/soundtracks/${track}.mp3`} aria-label="试听背景音乐" controls preload="none" />}
        <label className="field-label">片尾文字位置<select value={placement} disabled={pending}
          onChange={(event) => { setPlacement(event.target.value); setError(''); }}>
          {Object.entries(endCardPlacements).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <div className="finish-effects">
          <label className="field-label">镜头转场<select value={transition} disabled={pending}
            onChange={(event) => { setTransition(event.target.value); setError(''); }}>
            {Object.entries(transitionOptions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label className="finish-toggle">
            <input type="checkbox" checked={soundBridge} disabled={pending || !audioCuts.length}
              onChange={(event) => { setSoundBridge(event.target.checked); setError(''); }} />
            <span>现场声跨切<small>{audioCuts.length ? `可用切点 ${audioCuts.join('、')} 秒` : '需要有现场声且切点避开旁白'}</small></span>
          </label>
          <label className="finish-toggle">
            <input type="checkbox" checked={captionMotion} disabled={pending || !cues.length}
              onChange={(event) => { setCaptionMotion(event.target.checked); setError(''); }} />
            <span>动态字幕<small>{cues.length ? '跟随旁白时间淡入淡出' : '需要已对齐的字幕'}</small></span>
          </label>
        </div>
        {edits.length > 0 && !output && <p role="status">{invalidCaption ? '请填写字幕文字。' : '字幕已修整。生成包装版后可预览和下载。'}</p>}
        {error && <p role="alert" className="warning-copy">{error}</p>}
        {output ? <a className="button button-primary" href={output.videoUrl} download={output.fileName}><ArrowDownToLine size={17} />下载包装版</a>
          : <button className="button button-primary" type="button" onClick={render} disabled={pending || invalidCaption}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Clapperboard size={16} />}{pending ? '正在合成包装版…' : `生成 ${format} 包装版`}
          </button>}
        {output?.subtitleFileUrl && <a className="text-button" href={output.subtitleFileUrl} download>下载字幕文件</a>}
      </section>
    </div>
  </main>;
}

export function ExportPage({ job, voiceVersion, onVoiceChange, onUpdate, onFinish }) {
  const sourceFormat = primaryFormat(job);
  const [format, setFormat] = useState(sourceFormat);
  const [style, setStyle] = useState('original');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const originals = originalOutputs(job);
  const outputs = style === 'soft-matte' ? job.softenedOutputs?.[voiceVersion?.id || 'original'] : voiceVersion?.outputs || originals;
  const output = outputs?.[format];
  const canSoften = originals[sourceFormat] && job.conditioning?.padded && job.renderPolicy !== softMattePolicy;
  async function render() {
    setPending(true); setError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/recompose`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format, style, voiceVersionId: voiceVersion?.id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '视频合成未完成。');
      onUpdate(result.job);
    } catch (failure) { setError(failure.message); }
    finally { setPending(false); }
  }
  return <main className="journey-page journey-card journey-form">
    <div><span className="panel-kicker">{job.product.name}</span><h1 tabIndex={-1}>其他画幅与版本</h1><p>用当前镜头和配音重新排版，不调用视频生成模型。</p></div>
    {!!job.narrationVersions?.length && <label className="field-label">配音版本<select disabled={pending} value={voiceVersion?.id || ''} onChange={(event) => { onVoiceChange(event.target.value); setError(''); }}><option value="">最初配音</option>{job.narrationVersions.map((item, index) => <option key={item.id} value={item.id}>配音版 {index + 1} · {item.voice}</option>)}</select></label>}
    <label className="field-label">画幅比例<select value={format} disabled={pending} onChange={(event) => { setFormat(event.target.value); setError(''); }}>{Object.entries(outputFormats).map(([ratio, { label }]) => <option key={ratio} value={ratio} disabled={!originals[sourceFormat] && ratio !== sourceFormat}>{label}</option>)}</select></label>
    {canSoften && <label className="field-label">成片背景<select value={style} disabled={pending} onChange={(event) => { setStyle(event.target.value); setError(''); }}><option value="original">保持原版</option><option value="soft-matte">柔化补边</option></select></label>}
    {error && <p className="warning-copy" role="alert">{error}</p>}
    <div className="journey-actions">{output ? <a className="button button-primary" href={output.videoUrl} download={output.fileName}><ArrowDownToLine size={17} />下载 {format}</a> : <button className="button button-primary" type="button" onClick={render} disabled={pending}>{pending ? <LoaderCircle className="spin" size={17} /> : <RefreshCw size={17} />}{pending ? '正在合成…' : `合成 ${format}`}</button>}{originals[sourceFormat] && <button className="button button-secondary" type="button" disabled={pending} onClick={() => onFinish(format)}>
      <Clapperboard size={17} />用包装方案导出
    </button>}</div>
  </main>;
}
