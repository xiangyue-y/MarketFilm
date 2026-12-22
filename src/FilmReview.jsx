import { useState } from 'react';
import { filmReviewStandard, filmReviewVersion, reviewLabels } from '../protocol/film-review.mjs';
import { hasClosingOverlay } from '../protocol/storyboard.mjs';

import { proofLabels } from '../protocol/marketing.mjs';

const names = { marketing:'卖点展示', opening: '开场', story: '故事', continuity: '衔接', product: '商品', layout: '排版', copy: '口播与画面', physics: '动作穿帮' };
const statusLabel = { seen: '画面可见', contradicted: '与目标矛盾', uncertain: '证据不足' };
const stageLabel = { verified: '可见', contradicted: '与目标矛盾', uncertain: '证据不足' };

export default function FilmReview({ onReviewed, job, output, voiceVersionId, onSeek, onRevise, onInspect, onNarration, onFinish }) {
  const saved = job.filmReviews?.[output.videoUrl.split('/').at(-1)];
  const [manual, setReview] = useState(null);
  const review = manual || (saved?.version === filmReviewVersion ? saved : null);
  const [running, setPending] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const shots = job.storyboard.shots;
  const dry = Boolean(job.directorOutputKey && output.videoUrl === job.videoUrl);
  const pending = running || (!dry && !voiceVersionId && job.filmCheck === 'pending' && !review);
  async function run() {
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/jobs/' + job.id + '/film-review', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voiceVersionId, dry }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setReview(result.review);
      onReviewed?.(result.review);
    } catch (failure) {
      setError(failure.message || '检查失败，请重试。');
    } finally { setPending(false); }
  }
  function timed(text) {
    return text?.replace(/画面\s*(\d+)(?:[—–至到-](\d+))?/gu, (original, first, last) => {
      const begin = review.samples[first - 1]?.time;
      const end = review.samples[last - 1]?.time;
      if (begin == null || (last && end == null)) return original;
      return begin.toFixed(2) + (last ? '–' + end.toFixed(2) : '') + ' 秒';
    });
  }
  const checks = review?.checks || [];
  const proof = review?.proofCheck;
  const actionFrames = proof?.actionEvidence;
  const actionLabel = { seen: '关键变化', missing: '问题画面', uncertain: '复查画面' };
  const canRecheck = review && (review.standard !== filmReviewStandard || proof?.retryable);
  const focus = selected || review?.issues.find(issue => issue.severity === 'major')?.shotId
    || checks.find(check => check.status !== 'seen' || check.conflict)?.shotId || checks[0]?.shotId;
  const current = checks.find(check => check.shotId === focus);
  const target = focus === 'cta' && hasClosingOverlay(job.storyboard) ? 'detail' : focus;
  const canRevise = job.selectedShots?.some(shot => shot.shotId === target && shot.videoUrl);
  const take = job.selectedShots?.find(shot => shot.shotId === target);
  const rawIssues = job.attempts?.find(attempt => attempt.number === take?.attemptNumber)?.review?.issues || [];
  const issues = review?.issues.filter(issue => issue.shotId === focus) || [];
  const frames = current ? [current.before, ...issues, ...(proof?.shotId === focus ? [proof] : []), current.after]
    .filter((item, index, all) => all.findIndex(sample => sample.time === item.time) === index)
    .sort((a, b) => a.time - b.time) : [];
  return <details className="film-review" data-verdict={review?.verdict}>
    <summary>成片检查 · {review ? reviewLabels[review.verdict] : pending ? '正在核对动作和衔接…' : job.filmCheck === 'error' && !voiceVersionId ? '自动检查未完成，可重试' : saved ? '旧报告可重新检查' : '检查故事与动作'}</summary>
    <div className="film-report">
      {!review && !pending && <button type="button" className="button button-secondary" onClick={run}>检查整条广告</button>}
      {canRecheck && !pending && <button type="button" className="button button-secondary" onClick={run}>重新检查成片</button>}
      {pending && <p role="status">正在核对分镜、卖点和口播。需要时会加密抽帧复查关键动作。</p>}
      {error && <p role="alert">{error}</p>}
      {review && current && <>
        <p>{timed(review.summary)}</p>
        {proof && <button type="button" className="strategy-target" disabled={proof.time == null}
          onClick={() => { setSelected(proof.shotId); onSeek(proof.time); }}>
          <strong>卖点 · {proof.sellingPoint}　{proof.fineAction && proof.status === 'missing' ? '动作与目标相违' : proofLabels[proof.status]}</strong>
          <span>预期画面 · {proof.proof}</span>
          <span>{timed(proof.reason)}</span>
          {proof.verification === 'action' && !proof.retryable && <small>{proof.fineAction?.label ?? '关键动作'} · 逐状态复查</small>}
          {proof.time != null && <small>查看 {proof.time.toFixed(2)} 秒画面 →</small>}
        </button>}
        {proof?.fineAction && <details className="cut-evidence">
          <summary>动作证据 · {proof.fineAction.stages.filter(stage => stage.state === 'verified').length} / 3 个状态可见</summary>
          {proof.fineAction.stages.map(({ key, label, state, reason, sample }) => <article key={key}>
            <strong>{label} · {stageLabel[state]}</strong>
            <p>{timed(reason)}</p>
            {sample?.url && <div className="film-frames"><button type="button" onClick={() => { setSelected(sample.shotId); onSeek(sample.time); }}>
              <img src={sample.cropUrl || sample.url} alt="" /><span>{sample.time.toFixed(2)} 秒</span>
            </button></div>}
          </article>)}
          <small>扫描 {proof.fineAction.scannedFrames} 帧，从中复核 {proof.fineAction.sampledFrames} 帧{proof.fineAction.cropped ? '，包含目标区域放大' : ''}。</small>
        </details>}
        {actionFrames && !proof.fineAction && <div className="film-frames" role="group" aria-label="卖点动作的时间证据">
          {Object.entries({ before: '前一状态', action: actionLabel[proof.status], after: '后一状态' })
            .map(([key, label]) => {
              const frame = actionFrames[key];
              return <button key={key} type="button" onClick={() => { setSelected(frame.shotId); onSeek(frame.time); }}>
                <img src={frame.url} alt="" />
                <span>{label} · {frame.time.toFixed(2)} 秒</span>
              </button>;
            })}
        </div>}
        {review.seams?.length>0 && <details className="cut-evidence">
          <summary>跨镜连续性 · {review.seams.filter(s=>s.status==='aligned').length} / {review.seams.length} 处衔接一致</summary>
          {review.seams.map(({left,right,status,reason},index)=><article key={right.shotId}>
            <strong>第 {index+1} → {index+2} 镜 · {{aligned:'衔接一致',broken:'出现断裂',uncertain:'待核对'}[status]}</strong>
            <div className="film-frames">{[left,right].map(f=><button key={f.time} type="button" onClick={()=>{setSelected(f.shotId);onSeek(f.time)}}>
              <img src={f.url} alt={f===left?'前镜结尾':'后镜开头'}/><span>{f.time.toFixed(2)} 秒</span>
            </button>)}</div>
            <p>{timed(reason)}</p>
            {status!=='aligned' && <button className="text-button" type="button" onClick={()=>{setSelected(right.shotId);onSeek(right.time)}}>核对第 {index+2} 镜与重拍建议</button>}
          </article>)}
        </details>}
        <div className="film-parts" role="group" aria-label="逐段检查">
          {checks.map(check => {
            const warnings = review.issues.filter(issue => issue.shotId === check.shotId);
            const label = warnings.some(issue => issue.severity === 'major') ? '明显问题'
              : check.conflict ? '需复核原片' : warnings.length ? '有细节问题' : statusLabel[check.status];
            return <button type="button" key={check.shotId} aria-pressed={check.shotId === focus}
              onClick={() => { setSelected(check.shotId); onSeek(warnings[0]?.time ?? check.before.time); }}>
              {shots.find(shot => shot.id === check.shotId)?.label}
              <small data-warning={label !== statusLabel.seen}>{label}</small>
            </button>;
          })}
        </div>
        <div className="film-frames">{frames.map(frame => <button key={frame.time} type="button" onClick={() => onSeek(frame.time)}>
          <img src={frame.url} alt="" />
          <span>{issues.some(issue => issue.time === frame.time) ? '疑点 · ' : ''}{frame.time.toFixed(2)} 秒</span>
        </button>)}</div>
        <p><b>只看画面</b>　{timed(current.observation)}</p>
        <p><b>对照分镜</b>　{timed(current.reason)}</p>
        {current.conflict && <p className="warning-copy">原片质检报过严重问题，成片复查尚未确认。</p>}
        {issues.map((issue, index) => <article key={index} className="quality-issue">
          <h5>{names[issue.category]} · {issue.severity === 'major' ? '严重' : '轻微'}
            <button type="button" className="text-button" onClick={() => onSeek(issue.time)}>定位 {issue.time.toFixed(2)} 秒</button>
          </h5>
          <p>{timed(issue.evidence)}</p>
          {issue.repair && <p>建议　{issue.repair}</p>}
          {issue.category === 'layout' ? <button type="button" className="text-button" onClick={() => onFinish(focus, issue.time)}>调整字幕与片尾排版</button>
            : issue.category === 'copy' ? <button type="button" className="text-button" onClick={() => onNarration(focus, issue.time)}>修改口播</button>
            : canRevise && <button type="button" className="text-button" onClick={() => onRevise(target, issue.time, issue.repair || issue.expected)}>带着建议去重拍</button>}
        </article>)}
        {rawIssues.length > 0 && focus === target && <details>
          <summary>原片另有 {rawIssues.length} 条记录 · 时间相对本镜头</summary>
          {rawIssues.map((item, index) => <p key={index}>{item.evidence}</p>)}
        </details>}
        {canRevise && <button type="button" className="text-button" onClick={() => onInspect(target, issues[0]?.time ?? current.before.time)}>核对这一镜原片</button>}
        {review.audio.map(({ shotId, time, text }) => <button key={shotId} type="button" className="text-button" onClick={() => onNarration(shotId, time)}>补配音 · {text}</button>)}
        <small>整片基础检查使用 {review.samples.length} 张抽帧与配音记录。</small>
      </>}
    </div>
  </details>;
}
