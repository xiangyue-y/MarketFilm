import {lazy, Suspense} from 'react';
const RetakeDecision=lazy(()=>import('./RetakeDecision.jsx').then(m=>({default:m.RetakeDecision})));
import {StudioPanel} from './StudioPanel.jsx';
import {TakeCombinations,CombinationPreview} from './TakeCombinations.jsx';
import {CutEditor} from './DirectionPanel.jsx';
import {cutLengths} from '../protocol/direction.mjs';
import DirectorCut from './DirectorCut.jsx';
import { RhythmEditor } from './Projects.jsx';
import GenerationDesk from './GenerationDesk.jsx';
import { applyCaptionEdits, endCardPlacements, finishOutputKey, finishVersionKey, resolveSoundtrack, sceneSoundCutPoints, soundtrackOptions, transitionOptions } from '../protocol/ad-finish.mjs';
import { adoptedFilmRepairs } from '../protocol/film-frame.mjs';
import { useRef, useState } from 'react';
import { Activity, ArrowDownToLine, ArrowLeft, ArrowRight, AudioLines, Check, ChevronRight, CircleAlert, Clapperboard, GitCompareArrows, LoaderCircle, RefreshCw, ScanEye, X } from 'lucide-react';
import FinishTimeline from './FinishTimeline.jsx';
import GlassButton from './GlassButton.jsx';
import { GlassRail } from './GlassRail.jsx';
import NarrationStudio from './NarrationStudio.jsx';
import { frameStyle, originalOutputs } from './ui.jsx';
import { outputFormats, primaryFormat, primaryOutput, softMattePolicy } from '../protocol/presentation.mjs';
import { ResultMonitor, SynchronizedComparison } from './VideoWorkspace.jsx';
import { hasClosingOverlay, isBrandFilm } from '../protocol/storyboard.mjs';
import { shotReferenceFrames } from '../protocol/shot-revision.mjs';
import { originalShotTime, seekWithinVideo } from './shot-playback.mjs';

export function PageBack({ onClick, children = '返回成片' }) {
  return <div className="journey-back"><button className="text-button" type="button" onClick={onClick}><ArrowLeft size={16} />{children}</button></div>;
}

function Clip({ output, label, videoRef, onReady }) {
  return <video ref={videoRef} onLoadedMetadata={onReady} key={output.videoUrl} className="journey-video" style={frameStyle(output.format, output.width ? output : undefined)} src={output.videoUrl} aria-label={label} controls playsInline preload="auto">
    {output.captionsUrl && <track kind="subtitles" src={output.captionsUrl} srcLang="zh" label="简体中文" default />}
  </video>;
}

function TaskLink({ icon: Icon, title, text, tone, onClick }) {
  return <button type="button" className="journey-task-link" data-tone={tone} onClick={onClick}><span className="section-icon"><Icon size={17} /></span><span><strong>{title}</strong><small>{text}</small></span><ChevronRight size={17} /></button>;
}

function CompactPreview({ job, voiceVersion }) {
  const saved=job.compactCuts?.[voiceVersion?.id || 'original'];
  const [output, setOutput] = useState(saved?.shotFrames ? saved : null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const player = useRef(null);
  async function render() {
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/jobs/' + job.id + '/compact', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voiceVersionId: voiceVersion?.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setOutput(result.output);
    } catch (failure) {
      setError(failure.message || '快剪失败，请重试。');
    } finally { setPending(false); }
  }
  return <details className="compact-preview" onToggle={event => {
    if (!event.currentTarget.open) player.current?.pause();
    else document.querySelector('.result-frame video')?.pause();
  }}>
    <summary>10 秒快剪 · {output ? '预览与下载' : '试试更快的节奏'}</summary>
    <p>{output ? '各镜时长 '+output.shotFrames.slice(0,-1).map(n=>(n/24).toFixed(2)+' 秒').join(' · ')+'，另留 2 秒片尾。' : '按动作和口播分配时长，缩短停顿。保留原速口播和 2 秒片尾，另存短版。'}</p>
    {output ? <>
      <Clip output={output} videoRef={player} label="10 秒快剪" />
      <a className="text-button" href={output.videoUrl} download={job.product.name + '-10秒快剪.mp4'}>下载快剪版</a>
    </> : <button type="button" className="button button-secondary" disabled={pending} onClick={render}>
      {pending ? '正在试剪…' : '生成快剪版'}
    </button>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

function Recut({job,voiceVersion,onOpen}) {
  const [board,setBoard] = useState(job.storyboard);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [first,second] = board.shots.map(s=>s.end_seconds);
  async function submit() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/jobs/'+job.id+'/recut', {
        method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({first,second,lengths:cutLengths(board),voiceVersionId:voiceVersion?.id}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      onOpen(result.job);
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <details className="compact-preview">
    <summary>调整镜头节奏 · 保留原片</summary>
    <p>调整各镜头的播放速度，重新合成现场声、旁白和字幕。另存 15 秒主成片，包装需重新选择。</p>
    <fieldset disabled={busy} style={{padding:0,border:0,minWidth:0}}>
      {board.campaign.direction?<CutEditor board={board} onChange={setBoard}/>:<RhythmEditor board={board} onChange={setBoard} plan={{}} />}
      <button type="button" className="text-button" onClick={submit}
        disabled={busy || board.shots.every((s,i)=>s.end_seconds===job.storyboard.shots[i].end_seconds)}>
        {busy?'正在合成…':'另存节奏调整版'}
      </button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </details>;
}

function RetakeReview({job}) {
  const check = job.studioReview;
  if (!check) return null;
  return <p className="journey-note" role="status">
    <strong>{check.pending ? '复核中' : check.approved ? '补拍版通过审片' : '补拍版仍需人工确认'}</strong>
    <br/>{check.summary}
  </p>;
}

export function ResultPage({ onUpdate, onDeliver, installedVoices, onFromFilm, onRecut, job, voiceVersion, busy, resumeAt, onNavigate, onSource, onVoiceChange }) {
  const [position, setPosition] = useState(resumeAt);
  const shots = job.storyboard?.shots || [];
  const selectedShot = shots.find(shot => shot.start_seconds <= position && position < shot.end_seconds) || shots.at(-1);
  const selectedId = selectedShot?.id === 'cta' && hasClosingOverlay(job.storyboard) ? 'detail' : selectedShot?.id;
  const take = job.selectedShots?.find(shot => shot.shotId === selectedId);
  const selectedAttempt = job.attempts?.find(attempt => attempt.number === take?.attemptNumber);
  const [cutRequest,setCutRequest]=useState(null);
  const [trial,setTrial]=useState(null);
  const before=job.recut?.sourceOutput||job.shotSelection?.sourceOutput;
  const [compare,setCompare]=useState(false);
  const canDirect=isBrandFilm(job.storyboard) && job.selectedShots?.length === job.storyboard.shots.length-1;
  const [dry,setDry] = useState(false);
  const directed = !voiceVersion && job.finishedOutputs?.[job.directorOutputKey];
  const baseOutput = (!dry && directed) || voiceVersion?.outputs?.[primaryFormat(job)] || primaryOutput(job);
  const [repairVersion, setRepairVersion] = useState('');
  const chain = adoptedFilmRepairs(job.frameNotes, baseOutput);
  const versions = [baseOutput, ...chain.map(note => note.repair.output)].filter(Boolean);
  const output = versions.find(version => version.videoUrl === repairVersion) || versions.at(-1);
  const noteOutput = output;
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
  const filmLabel = job.needsReview || job.filmCheck === 'pending' ? '待复核预览' : '成片已完成';
  const creativeLabel = job.creativeComparison && (job.creativeComparison.arm === 'baseline' ? '固定双镜' : `选案版 · ${job.creativeComparison.proposal.title}`);
  if (busy) return <GenerationDesk key={job.id} job={job}
    title={revision ? `正在修改「${revision.shotLabel}」` : creativeLabel || '正在制作广告'}
    onInspect={shotId => onNavigate('process', shotId)} />;
  if (!output) return <main className="journey-page journey-card journey-progress">
    <span className="section-icon"><CircleAlert size={22} /></span><h1 tabIndex={-1}>{job.status === 'failed' ? '生成未完成' : '成片尚未合成'}</h1>
    <StudioPanel job={job}/>
    {!job.studio && <p role="alert">{job.error || job.compositionWarning || job.message}</p>}
    {job.studio && job.status==='failed' && <GlassButton onClick={onFromFilm}>{job.storyboard?'恢复分镜并编辑':'恢复商品需求'}</GlassButton>}
    <div className="journey-actions"><GlassButton onClick={() => onNavigate('process')}>查看生成详情</GlassButton>{revision && <button className="button button-secondary" type="button" onClick={onSource}>打开未修改的版本</button>}{job.compositionWarning && job.videoUrl && <a className="button button-secondary" href={job.videoUrl} download={job.fileName}>下载已生成的原片</a>}{job.compositionWarning && <button className="button button-secondary" type="button" onClick={() => onNavigate('export')}>重新合成</button>}</div>
  </main>;
  return <main className="journey-page journey-result">
    <div className="screening-room">
    {chain.length > 0 && <div className="frame-note-actions">
      <label>当前画面版本 <select value={versions.slice(0, -1).some(version => version.videoUrl === repairVersion) ? repairVersion : ''}
        onChange={event => setRepairVersion(event.target.value)}>
        <option value="">最新采用版</option>
        {versions.slice(0, -1).map((version, index) => <option key={version.videoUrl} value={version.videoUrl}>
          {index ? '修复版 ' + index : '修复前成片'}
        </option>)}
      </select></label>
      <a className="text-button" href={output.videoUrl} download={output.fileName}>下载当前版本</a>
    </div>}
    {!trial && before?.videoUrl && <button className="text-button" onClick={()=>setCompare(!compare)}>{compare?'返回单片预览':selection?'同步对比换镜前后':'同步对比剪辑前后'}</button>}
    {trial ? <CombinationPreview key={trial.numbers.join()+'-'+trial.start+'-'+trial.serial} job={job} trial={trial} onClose={()=>setTrial(null)}/> :
    compare ? <SynchronizedComparison before={before} after={output} beforeLabel={selection?"换镜前":"剪辑前"} afterLabel="当前版本"
      markers={[{label:'看开场',time:0},{label:'看转折',time:Math.max(0,(job.directorCut?.moment?.time ?? job.recut?.first ?? shots[1]?.start_seconds ?? 1)-.5)},{label:'看片尾',time:12.5}]}/> :
    <ResultMonitor onTrial={next=>setTrial({...next,serial:Date.now()})} onFinish={(shotId, time)=>onNavigate('finish', typeof shotId === 'string' ? shotId : null, time)} onReviewed={review=>onUpdate({...job,filmReviews:{...job.filmReviews,[output.videoUrl.split('/').at(-1)]:review}})} onCut={canDirect ? text=>setCutRequest({text}) : undefined} key={output.videoUrl} job={job} output={output} voiceVersionId={voiceVersion?.id} initialTime={position} onPosition={setPosition}
      noteOutput={noteOutput} onFrameNotes={frameNotes => {
        const next = adoptedFilmRepairs(frameNotes, baseOutput);
        if (next.at(-1)?.id !== chain.at(-1)?.id) setRepairVersion('');
        onUpdate({...job, frameNotes});
      }}
      onAnnotatedRetake={(shotId, time, feedback, note) => onNavigate('revise', shotId, time, feedback, 'final', note)}
      narration={narration} onNarration={(shotId, time) => onNavigate('narration', shotId, time)}
      onInspect={(shotId, time) => onNavigate('process', shotId, time)}
      onRevise={(shotId, time, feedback) => onNavigate('revise', shotId, time, feedback)} />}
    </div>
    <section className="journey-card journey-result-info" data-trial={trial?"active":undefined}>
      <div>
        <span className="panel-kicker">{trial?'试播中 · 尚未另存':revision?.keptOriginalAt ? '已保留首版' : pendingAdoption ? '重拍候选' : revision ? '镜头修改版' : selection ? '换用镜头版' : voiceVersion ? '新版配音' : creativeLabel || filmLabel}</span>
        <h1 tabIndex={-1}>{job.product.name}</h1>
        <p>{job.duration} 秒 · {outputFormats[primaryFormat(job)].label}{output.width && output.height && ` · ${output.width} × ${output.height}`}</p>
      </div>
      <StudioPanel job={job} onOpen={onRecut} onUpdate={onUpdate}/>
      <RetakeReview job={job}/>
      {revision && !job.studioReview?.pending && <p className="journey-note">{revision.keptOriginalAt ? '当前查看补拍版。你可以重新选择版本。' : pendingAdoption ? `「${revision.shotLabel}」已重拍，等待确认。` : `已采用「${revision.shotLabel}」的新镜头。`}</p>}
      {selection && <p className="journey-note">{selection.numbers?'已采用组合 #'+selection.numbers.join(' / #')+'。':'「'+selection.shotLabel+'」采用第 '+selection.shotAttempt+' 轮。'} <button type="button" className="text-button" onClick={onSource}>查看来源成片</button></p>}
      {!!job.continuityChecks?.length && <div className="journey-note" role="status">
        <strong>换镜后请检查衔接</strong>
        {job.continuityChecks.map(({ shotId }) => <button key={shotId} type="button" className="text-button"
          onClick={() => onNavigate('process', shotId)}>
          查看「{shots.find(shot => shot.id === shotId)?.label}」使用的上一镜参考
        </button>)}
      </div>}
      {missingShot && <div className="journey-note" role="status">
        <strong>{missingLabels?.join('、')}只有字幕</strong>
        {restoredVoice ? <button className="text-button" type="button" onClick={() => onVoiceChange(restoredVoice.id)}>切换到完整配音版</button>
          : <button className="text-button" type="button" onClick={() => onNavigate('narration', missingShot)}>打开配音编辑</button>}
      </div>}
      {pendingAdoption
        ? <GlassButton onClick={() => onNavigate('compare-shot', null, position)}><GitCompareArrows size={17} />对比并确认</GlassButton>
        : <div className="release-actions">
          <GlassButton onClick={()=>onDeliver(output)}><ArrowDownToLine size={17} />交付广告</GlassButton>
          <a className="text-button" href={output.videoUrl} download={output.fileName || '广告成片.mp4'}>仅下载视频</a>
        </div>}
      {job.studioReview && !pendingAdoption && <button type="button" className="text-button" onClick={()=>onNavigate('compare-shot')}>重新对比两版</button>}
      {canDirect && !revision && !job.directorCut && <TakeCombinations output={output}
        onRevise={issue=>onNavigate('revise',issue.shotId,issue.time,issue.repair)} onUpdate={onUpdate} key={job.id} job={job} voiceVersion={voiceVersion} trial={trial}
        onTrial={next=>{setCompare(false);setTrial(next&&{...next,serial:Date.now()})}} onOpen={onRecut}/>}
      {!trial && !compare && selectedShot && <div className="shot-inspector" key={selectedShot.id}>
        <header><strong>{selectedShot.label}</strong><small>{selectedShot.start_seconds}–{selectedShot.end_seconds} 秒</small></header>
        {take?.videoUrl && !pendingAdoption && <button type="button" className="text-button" onClick={()=>onNavigate('revise', selectedId, position)}>提修改意见，重拍这一镜</button>}
        {take && <button type="button" onClick={() => onNavigate('process', selectedId, position)}>
          {selectedAttempt?.review?.frames?.[0]?.url && <img src={selectedAttempt.review.frames[0].url} alt=""/>}
          <span>{selectedAttempt?.variant?'已选候选 #'+selectedAttempt.number:selectedAttempt?.shotAttempt ? '已选第 ' + selectedAttempt.shotAttempt + ' 轮' : '当前原片'}
            <small>{selectedAttempt?.review?.approved === false ? '待复核 · 查看问题' : '查看原片与版本'}</small></span>
          <ChevronRight size={15}/>
        </button>}
      </div>}
      <div className="journey-task-list">
        {job.mode !== 'baseline' && clipToReview && <TaskLink icon={ScanEye} tone="sage"
          title={job.needsReview ? '检查需要复核的画面' : '查看画面质检'} text="对照原片、诊断曲线和重拍建议"
          onClick={() => onNavigate('process', clipToReview.shotId, position)} />}
        {revision && <TaskLink icon={GitCompareArrows} title="对比修改前后" text="查看这一镜的原片和新版" onClick={() => onNavigate('compare-shot', null, position)} />}
        {!!job.selectedShots?.length && <TaskLink icon={Clapperboard} title="字幕、配乐与片尾" text="调整字幕时间、转场和片尾排版" onClick={() => onNavigate('finish', null, position)} />}
        <TaskLink icon={AudioLines} tone="rose" title="编辑配音" text="修改口播或换音色，保留画面" onClick={() => onNavigate('narration', selectedShot?.id, position)} />
        <TaskLink icon={ArrowDownToLine} title="导出其他画幅与版本" text="切换版本，按所需画幅比例导出" onClick={() => onNavigate('export', null, position)} />
      </div>
      {canDirect && <DirectorCut request={cutRequest} installedVoices={installedVoices} key={'direct'+(voiceVersion?.id||job.id)} job={job} voiceVersion={voiceVersion} onOpen={onRecut}/>}
      {job.storyboard && isBrandFilm(job.storyboard) && <CompactPreview key={output.videoUrl} job={job} voiceVersion={voiceVersion} />}
      <details className="editor-settings result-more">
        <summary>更多剪辑与生成详情</summary>
      {job.storyboard && <button className="text-button" onClick={onFromFilm}>从原分镜新建项目</button>}
      {directed && <div>
        <p>{job.directorCut.idea}</p>
        <button className="text-button" onClick={()=>setDry(!dry)}>{dry?'听导演混音':'听未配乐版'}</button>
        {!dry && <a className="button button-secondary" href={directed.videoUrl} download={directed.fileName}>下载导演版</a>}
      </div>}
      {job.recut && <button className="text-button" onClick={onSource}>查看调整节奏前的成片</button>}
      {job.storyboard && isBrandFilm(job.storyboard) && <Recut key={'cut'+output.videoUrl} job={job} voiceVersion={voiceVersion} onOpen={onRecut}/>}
        <TaskLink icon={Activity} title="查看生成详情" text="回看模型流转、耗时和逐镜返工" onClick={() => onNavigate('process', null, position)} />
      </details>

    </section>
  </main>;
}

export function ShotEditPage({ job, initialShotId, initialFeedback, cue, voiceVersion, servicesReady, onSubmit }) {
  const shots = job.storyboard.shots.filter((shot) => job.selectedShots?.some((entry) => entry.shotId === shot.id && entry.videoUrl));
  const [shotId, setShotId] = useState(shots.find((shot) => shot.id === initialShotId)?.id || shots[0]?.id || '');
  const [feedbackByShot, setFeedbackByShot] = useState({[shotId]:initialFeedback || ''});
  const feedback = feedbackByShot[shotId] || '';
  const [independentScene, setIndependentScene] = useState(false);
  const [actionEnd, setActionEnd] = useState('');
  const [frameSlot, setFrameSlot] = useState('first');
  const [frameIds, setFrameIds] = useState({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const player = useRef(null);
  const clip = job.selectedShots?.find((shot) => shot.shotId === shotId)?.videoUrl;
  const sourceTime = shotId === initialShotId ? originalShotTime(job, shotId, cue) : null;
  const frames = job.model === 'MiniMax H3 Ref2VA' ? shotReferenceFrames(job, shotId) : [];
  async function submit(event) {
    event.preventDefault();
    setPending(true); setError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/shot-revisions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shotId, independentScene, feedback: feedback.trim(), voiceVersionId: voiceVersion?.id, actionEnd: actionEnd.trim(), firstFrameId: frameIds.first, lastFrameId: frameIds.last, frameNoteId: shotId === initialShotId ? cue?.noteId : undefined }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '修改未提交，请重试。');
      onSubmit(result.job);
    } catch (failure) { setError(failure.message); }
    finally { setPending(false); }
  }
  return <main className="journey-page revision-desk">
    <header className="journey-heading studio-page-heading"><div><h1 tabIndex={-1}>修改某个镜头</h1><p>{job.product.name}</p></div></header>
    <div className="journey-split">
    <form className="journey-card journey-form revision-controls" onSubmit={submit}>
      <label className="field-label">想改哪一镜？<select value={shotId} onChange={(event) => {
        setShotId(event.target.value);
        setActionEnd('');
        setIndependentScene(false);
        setFrameIds({});
        setFrameSlot('first');
      }} disabled={pending}>{shots.map((shot) => <option key={shot.id} value={shot.id}>第 {shot.order} 镜 · {shot.label}（{shot.start_seconds}–{shot.end_seconds} 秒）</option>)}</select></label>
      <label className="field-label"><span className="field-counter">修改要求 <small>{feedback.length} / 300</small></span><textarea value={feedback} onChange={(event) => setFeedbackByShot({...feedbackByShot,[shotId]:event.target.value})} disabled={pending} rows={5} maxLength={300} required placeholder="例如：用固定机位拍，手从右侧把商品抬起，前后都保持商品完整入镜。" /></label>
      <details className="editor-settings">
        <summary>指定结束画面{job.model === 'MiniMax H3 Ref2VA' && '或更换场景'}{(actionEnd || independentScene) && ' · 已设置'}</summary>
      <label className="field-label">动作终点（可选）<textarea rows={2} maxLength={200} disabled={pending} value={actionEnd} onChange={(event) => setActionEnd(event.target.value)} placeholder="例如：手停在门把旁，杯身和杯盖完整入镜。" /></label>
      {job.model === 'MiniMax H3 Ref2VA' && <label className="journey-note"><input type="checkbox" checked={independentScene} onChange={event => setIndependentScene(event.target.checked)} disabled={pending} /> 独立换景 · 不沿用上一镜画面和原分镜首帧。手选的参考帧仍生效。</label>}
      </details>
      {!servicesReady && <p className="journey-note" role="status">生成服务离线。可以先查看原片并填写修改要求。</p>}
      {error && <p className="warning-copy" role="alert">{error}</p>}
      <div className="journey-actions"><GlassButton type="submit" disabled={pending || !shotId || !feedback.trim() || !servicesReady}>{pending ? <LoaderCircle className="spin" size={17} /> : <Clapperboard size={17} />}{pending ? '提交中…' : '只重做这一镜'}</GlassButton></div>
    </form>
    {clip && <section className="journey-card journey-viewer shot-revision-viewer">
      <h2>当前镜头</h2>
      <div className="journey-frame"><Clip output={{ videoUrl: clip, ...job.profile }} label="当前镜头原片"
        videoRef={player} onReady={(event) => seekWithinVideo(event.currentTarget, sourceTime)} /></div>
      {sourceTime != null && <div className="revision-cue">
        <span>{cue.scope === 'final' && `成片 ${cue.time.toFixed(2)} 秒 · `}原片 {sourceTime.toFixed(2)} 秒</span>
        <button type="button" className="text-button" onClick={() => {
          player.current?.pause();
          seekWithinVideo(player.current, sourceTime);
        }}>回到标记位置</button>
      </div>}
      {!!frames.length && <details className="editor-settings">
        <summary>从原片选取首尾帧{Object.values(frameIds).some(Boolean) && ' · 已选择'}</summary>
        <fieldset className="shot-frame-picker" disabled={pending}>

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
      </fieldset></details>}
    </section>}
    </div>
  </main>;
}

export function ShotComparisonPage({ job, onSource, onInspect, onApply, onEdit, onKeep }) {
  const revision = job.userRevision;
  const selected = job.selectedShots?.find((item) => item.shotId === revision.shotId);
  const clip = selected?.videoUrl;
  const review = job.attempts?.find((item) => item.number === selected?.attemptNumber)?.review;
  const reviewLabel = review?.status !== 'completed' ? '新镜头尚无完整质检结果' : !review.approved ? '新镜头仍需复核'
    : review.issues?.length ? '新镜头通过，仍有轻微问题' : '新镜头通过画面质检';
  const [view, setView] = useState('shot');
  const [cue,setCue]=useState(null);
  const viewer=useRef(null);
  function inspectEvidence(evidence){
    setView(evidence.scope==='成片'?'final':'shot');
    setCue({time:evidence.time});
    viewer.current?.scrollIntoView({block:'center'});
  }
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState('');
  const output = primaryOutput(job);
  const canCompareFinal = revision.sourceOutput?.videoUrl && output?.videoUrl;
  const showingFinal = view === 'final' && canCompareFinal;
  const guides = [['起始帧', revision.frameGuides?.first], ['目标尾帧', revision.frameGuides?.last]].filter(([, frame]) => frame);
  async function apply(keep = false) {
    setApplying(true);
    setApplyError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/${keep?'keep-original':'apply-shot-revision'}`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '采用失败，请重试。');
      if(keep) onKeep(result.job); else onApply(result.job);
    } catch (error) { setApplyError(error.message); }
    finally { setApplying(false); }
  }
  return <main className="journey-page revision-desk">
    <header className="journey-heading studio-page-heading">
      <div><h1 tabIndex={-1}>对比修改前后</h1><p>{job.product.name} · {revision.shotLabel}</p></div>
      {canCompareFinal && <GlassRail selected={showingFinal ? 'final' : 'shot'} className="media-selector" role="group" aria-label="对照范围">
        <button type="button" data-glass-option="shot" aria-pressed={!showingFinal} onClick={() => {setCue(null);setView('shot')}}>镜头原片</button>
        <button type="button" data-glass-option="final" aria-pressed={showingFinal} onClick={() => {setCue(null);setView('final')}}>完整成片</button>
      </GlassRail>}
    </header>
    <div className="finish-layout">
      <section className="journey-card finish-preview" aria-label="前后版本预览" ref={viewer}>
        {clip && revision.originalClipUrl ? <SynchronizedComparison key={view} cue={cue} before={showingFinal ? revision.sourceOutput : { videoUrl: revision.originalClipUrl, ...job.profile }}
          after={showingFinal ? output : { videoUrl: clip, ...job.profile }} beforeLabel="修改前" afterLabel="修改后" /> : <p role="status">新版镜头尚未生成。</p>}
      </section>
      <section className="journey-card finish-controls">
        <h2>重拍结果</h2>
        <RetakeReview job={job}/>
        {clip && <div className="retake-verdict"><strong data-ready={review?.approved === true}>{reviewLabel}</strong>
          <button type="button" className="text-button" onClick={() => onInspect(revision.shotId)}>查看新镜头的质检</button></div>}
        {applyError && <p className="warning-copy" role="alert">{applyError}</p>}
        {revision.adoption === 'candidate' && canCompareFinal && <GlassButton disabled={applying||job.studioReview?.pending} onClick={()=>apply()}>
          {applying ? <LoaderCircle size={17} className="spin" /> : <Check size={17} />}{applying ? '正在采用…' : '采用新镜头'}
        </GlassButton>}
        {job.studioReview && !revision.keptOriginalAt && <button type="button" className="button button-secondary" disabled={applying||job.studioReview.pending} onClick={()=>apply(true)}>保留首版</button>}
        {job.studioReview && <Suspense fallback={<p>读取两版证据…</p>}><RetakeDecision job={job} onEdit={onEdit} onInspect={inspectEvidence}/></Suspense>}
        <details open={!job.studioReview}><summary>本次重拍要求</summary>
        <dl className="retake-request">
          <dt>修改意见</dt><dd>{revision.feedback}</dd>
          {revision.actionEnd && <><dt>动作终点</dt><dd>{revision.actionEnd}</dd></>}
        </dl>
        </details>
        {!!guides.length && <details className="journey-instructions"><summary>查看参考帧</summary>
          <div className="shot-reference-preview">{guides.map(([label, frame]) => <figure key={label}>
            <img src={frame.url} alt={label} /><figcaption>{label} · 第 {frame.order} 镜 {frame.time.toFixed(2)} 秒</figcaption>
          </figure>)}</div>
        </details>}
        {revision.revisedPrompt && <details className="journey-instructions"><summary>查看改写前后的画面指令</summary>
          <dl><dt>修改前</dt><dd>{revision.originalPrompt}</dd><dt>修改后</dt><dd>{revision.revisedPrompt}</dd></dl>
        </details>}
        <button className="text-button" type="button" onClick={onSource} disabled={applying}>打开原版成片</button>
      </section>
    </div>
  </main>;
}

export function NarrationPage({ job, voiceVersion, status, onSaved, initialShotId, cue }) {
  const video = useRef(null);
  const shots = job.storyboard?.shots || [];
  const [shotId, setShotId] = useState(shots.find(shot => shot.id === initialShotId)?.id || shots[0]?.id);
  const draftChanged = useRef(false);
  const [listenId, setListenId] = useState(voiceVersion?.id || '');
  const versions = job.narrationVersions || [];
  const listenVersion = versions.find(v => v.id === listenId);
  const output = listenVersion?.outputs?.[primaryFormat(job)] || primaryOutput(job);
  const resume = useRef(cue?.scope === 'final' ? { time: cue.time, play: false } : null);
  function switchTake(id) {
    const player = video.current;
    if (player?.readyState) resume.current = { time: player.ended ? 0 : player.currentTime, play: !player.paused };
    setListenId(id);
  }
  function selectShot(id, offset = 0) {
    setShotId(id);
    const time = (shots.find(shot => shot.id === id)?.start_seconds || 0) + offset;
    if (!video.current?.readyState) {
      resume.current = { time, play: false };
      return;
    }
    video.current.pause();
    video.current.currentTime = time;
  }
  return <main className="journey-page narration-desk">
    <header className="journey-heading studio-page-heading"><div><h1 tabIndex={-1}>编辑配音</h1><p>{job.product.name} · {job.duration} 秒</p></div></header>
    <div className="finish-layout">
      <section className="journey-card delivery-monitor">
        <header className="delivery-monitor-heading"><strong>成片试听</strong>{versions.length > 0 && <select aria-label="对比已生成配音" value={listenId} onChange={e => switchTake(e.target.value)}>
          <option value="">初始配音</option>
          {versions.map((v,i) => <option key={v.id} value={v.id}>第 {i+1} 版 · {status?.voices?.[v.voice] || v.voice}</option>)}
        </select>}</header>
        {output && <div className="journey-frame"><Clip output={output} label="当前配音成片" videoRef={video} onReady={e => {
          if (!resume.current) return;
          const {time, play} = resume.current;
          resume.current = null;
          seekWithinVideo(e.currentTarget, time);
          if (play) void e.currentTarget.play().catch(() => {});
        }}/></div>}
        {listenId !== (voiceVersion?.id || '') && <p className="voice-reassurance">对比试听中，切换版本不会改动草稿。<button className="text-button" onClick={() => switchTake(voiceVersion?.id || '')}>返回当前版本</button>
          <button className="button button-secondary" type="button" onClick={() => {
            if (!draftChanged.current || window.confirm('采用试听版将退出编辑，未生成的配音草稿会丢失。继续吗？')) onSaved(job, listenVersion);
          }}>采用试听版</button></p>}
        <div className="narration-beats" role="group" aria-label="选择口播镜头">
          {shots.map(shot => <button type="button" className="button button-secondary" aria-pressed={shot.id === shotId} key={shot.id}
            onClick={() => selectShot(shot.id)}><strong>{shot.label}</strong><small>{shot.start_seconds}–{shot.end_seconds} 秒</small></button>)}
        </div>
      </section>
      <section className="journey-card finish-controls">
        <NarrationStudio onEdit={() => { draftChanged.current = true; }} key={voiceVersion?.id || 'original'} job={job} version={voiceVersion} status={status} onSaved={onSaved} shotId={shotId} selectShot={selectShot}/>
      </section>
    </div>
  </main>;
}

function packagingVersions(job, voiceVersion) {
  const key = voiceVersion?.id || 'original';
  return [...new Map(Object.entries(job.finishedOutputs || {})
    .filter(([id, output]) => (output.voiceVersionId || 'original') === key && id.startsWith(key + '-'))
    .map(([id, output]) => [output.configurationKey || id, output])).entries()];
}

function packageLabel(version) {
  return [
    soundtrackOptions[version.soundtrack] || '自定义配乐',
    endCardPlacements[version.placement || 'center'],
    version.transition === 'dissolve' && '轻叠化',
    version.captionMotion && '动态字幕',
    version.captionEdits?.length && '字幕已修整',
  ].filter(Boolean).join(' · ');
}

function DeliveryRatios({ format, onChange, disabled, primaryOnly }) {
  return <GlassRail selected={format} className="delivery-ratios" role="group" aria-label="导出画幅">
    {Object.keys(outputFormats).map((id) =>
      <button type="button" data-glass-option={id} aria-pressed={id === format} key={id}
        disabled={disabled || Boolean(primaryOnly && primaryOnly !== id)} onClick={() => onChange(id)}>{id}</button>)}
  </GlassRail>;
}

export function FinishPage({ onDeliver, job, voiceVersion, onUpdate, initialFormat, initialPackage, initialShotId, cue, onInspect, onRevise }) {
  const sourceFormat = primaryFormat(job);
  const original = voiceVersion?.outputs?.[sourceFormat] || primaryOutput(job);
  const [format, setFormat] = useState(initialFormat || sourceFormat);
  const versions = packagingVersions(job, voiceVersion);
  const initial = versions.find(([key]) => key === initialPackage)?.[1] || versions.at(-1)?.[1];
  const [music, setMusic] = useState(initial?.soundtrack || 'auto');
  const [placement, setPlacement] = useState(initial?.placement || 'center');
  const [transition, setTransition] = useState(initial?.transition || 'cut');
  const [soundBridge, setSoundBridge] = useState(Boolean(initial?.audioCuts?.length));
  const [captionMotion, setCaptionMotion] = useState(Boolean(initial?.captionMotion));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [captionEdits, setCaptionEdits] = useState(() => Object.fromEntries((initial?.captionEdits || []).map((edit) => [edit.shotId, edit])));
  const [activeCaption, setActiveCaption] = useState(initialShotId);
  const [activeShot, setActiveShot] = useState(initialShotId);
  const musicControl = useRef(null);
  const selectedShot = job.storyboard.shots.find((shot) => shot.id === activeShot);
  const hasShotTake = job.selectedShots?.some((take) => take.shotId === activeShot);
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
    if (!version) {
      setMusic('auto');
      setPlacement('center');
      setTransition('cut');
      setSoundBridge(false);
      setCaptionMotion(false);
      return;
    }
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
    <header className="journey-heading studio-page-heading"><div><h1 tabIndex={-1}>成片包装</h1><p>{job.product.name} · {job.duration} 秒</p></div>
      <DeliveryRatios format={format} onChange={value => { setFormat(value); setError(''); }} disabled={pending}/>
    </header>
    <div className="finish-layout">
      <section className="journey-card finish-preview" aria-label="成片预览">
        <header className="delivery-monitor-heading"><strong>{output ? '同步对照' : '原版预览'}</strong>
          <span>{output ? `包装版 · ${output.width} × ${output.height}` : `${sourceFormat} · 待合成 ${format} 包装版`}</span></header>
        <SynchronizedComparison key={output?.videoUrl || original.videoUrl} before={original} after={output}
          beforeLabel="原版" afterLabel="包装版" markers={previewMarkers} cue={cue?.scope === 'final' ? cue : null}
          renderTimeline={(playback) => <FinishTimeline {...playback}
            duration={job.duration} shots={job.storyboard.shots} thumbs={thumbs}
            voice={cues} captions={captions} music={track !== 'none' ? soundtrackOptions[track] : ''}
            pending={pending} onSelectShot={setActiveShot} onMusic={() => musicControl.current?.focus()} selected={activeCaption} onSelectCaption={setActiveCaption}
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
        {selectedShot && <div className="finish-shot-actions">
          <strong>{selectedShot.label}</strong><span>{selectedShot.start_seconds}–{selectedShot.end_seconds} 秒</span>
          {hasShotTake && <><button type="button" className="text-button" disabled={pending} onClick={() => onInspect(activeShot)}>检查原片</button>
            <button type="button" className="text-button" disabled={pending} onClick={() => onRevise(activeShot)}>重拍此镜</button></>}
        </div>}
      </section>
      <section className="journey-card finish-controls">
        <h2>包装设置</h2>
        {!!versions.length && <label className="field-label">包装方案
          <select value={savedVersion?.[0] || ''} onChange={(event) => loadVersion(event.target.value)} disabled={pending}>
            <option value="">当前设置</option>
            {versions.map(([key, version], index) => <option key={key} value={key}>
              方案 {index + 1} · {packageLabel(version)}
            </option>)}
          </select>
        </label>}
        <label className="field-label">背景音乐<select ref={musicControl} value={music} disabled={pending} onChange={(event) => { setMusic(event.target.value); setError(''); }}>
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
        {invalidCaption && <p role="status">请填写字幕文字。</p>}
        {error && <p role="alert" className="warning-copy">{error}</p>}
        {output ? <GlassButton as="a" href={output.videoUrl} download={output.fileName}><ArrowDownToLine size={17} />下载包装版</GlassButton>
          : <GlassButton onClick={render} disabled={pending || invalidCaption}>
            {pending ? <LoaderCircle size={16} className="spin" /> : <Clapperboard size={16} />}{pending ? '正在合成包装版…' : `生成 ${format} 包装版`}
          </GlassButton>}
        {output && job.userRevision?.adoption !== 'candidate' && <button type="button" className="text-button" onClick={()=>onDeliver(output)}>用此版本制作发布包</button>}
        {output?.subtitleFileUrl && <a className="text-button" href={output.subtitleFileUrl} download>下载字幕文件</a>}
      </section>
    </div>
  </main>;
}

export function ExportPage({ onDeliver, job, voiceVersion, onVoiceChange, onUpdate, onFinish }) {
  const sourceFormat = primaryFormat(job);
  const [format, setFormat] = useState(sourceFormat);
  const [style, setStyle] = useState('original');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const originals = originalOutputs(job);
  const outputs = style === 'soft-matte' ? job.softenedOutputs?.[voiceVersion?.id || 'original'] : voiceVersion?.outputs || originals;
  const versions = packagingVersions(job, voiceVersion);
  const [requestedPackage, setPackage] = useState('');
  const packaging = versions.find(([id]) => id === requestedPackage);
  const output = packaging ? job.finishedOutputs[finishOutputKey(packaging[0], format, sourceFormat)] : outputs?.[format];
  const preview = output || outputs?.[sourceFormat] || primaryOutput(job);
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
  return <main className="journey-page delivery-page">
    <header className="journey-heading studio-page-heading">
      <div><h1 tabIndex={-1}>其他画幅与版本</h1><p>{job.product.name} · {job.duration} 秒</p></div>
      <DeliveryRatios format={format} onChange={(value) => { setFormat(value); setError(''); }}
        disabled={pending} primaryOnly={!originals[sourceFormat] ? sourceFormat : undefined}/>
    </header>
    <div className="finish-layout">
      <section className="journey-card delivery-monitor">
        <header className="delivery-monitor-heading"><strong>{output ? '导出预览' : preview ? '原画幅预览' : '预览'}</strong>
          {output?.width && output.height && <span>{output.width} × {output.height}</span>}</header>
        {preview ? <div className="journey-frame"><Clip output={{ format: output ? format : sourceFormat, ...preview }} label={output ? '导出预览视频' : '原画幅视频'}/></div>
          : <p>合成后可在这里查看视频。</p>}
      </section>
      <section className="journey-card finish-controls">
        <h2>交付设置</h2>
        {!!job.narrationVersions?.length && <label className="field-label">配音版本
          <select disabled={pending} value={voiceVersion?.id || ''} onChange={(event) => {
            setPackage(''); onVoiceChange(event.target.value); setError('');
          }}>
            <option value="">最初配音</option>
            {job.narrationVersions.map((item, index) => <option key={item.id} value={item.id}>配音版 {index + 1} · {item.voice}</option>)}
          </select>
        </label>}
        {!!versions.length && <label className="field-label">包装方案
          <select value={requestedPackage} onChange={(event) => { setPackage(event.target.value); setError(''); }} disabled={pending}>
            <option value="">原版</option>
            {versions.map(([key, version], index) => <option key={key} value={key}>方案 {index + 1} · {packageLabel(version)}</option>)}
          </select>
        </label>}
        {!packaging && canSoften && <label className="field-label">成片背景
          <select value={style} disabled={pending} onChange={(event) => { setStyle(event.target.value); setError(''); }}>
            <option value="original">保持原版</option><option value="soft-matte">柔化补边</option>
          </select>
        </label>}
        {error && <p className="warning-copy" role="alert">{error}</p>}
        {output ? <GlassButton as="a" href={output.videoUrl} download={output.fileName}><ArrowDownToLine size={17} />下载 {format}</GlassButton>
          : packaging ? <GlassButton onClick={() => onFinish(format, requestedPackage)}><Clapperboard size={17}/>沿用方案生成 {format}</GlassButton>
          : <GlassButton onClick={render} disabled={pending}>
            {pending ? <LoaderCircle className="spin" size={17} /> : <RefreshCw size={17} />}
            {pending ? '正在合成…' : `合成 ${format}`}
          </GlassButton>}
        {output && job.userRevision?.adoption !== 'candidate' && <button type="button" className="text-button" onClick={()=>onDeliver(output)}>用此版本制作发布包</button>}
        {output?.subtitleFileUrl && <a className="text-button" href={output.subtitleFileUrl} download>下载字幕文件</a>}
        {originals[sourceFormat] && (!packaging || output) && <button className="text-button" type="button" disabled={pending} onClick={() => onFinish(format, requestedPackage)}>
          <Clapperboard size={17} />{packaging ? '编辑此包装方案' : '用包装方案导出'}
        </button>}
      </section>
    </div>
  </main>;
}
