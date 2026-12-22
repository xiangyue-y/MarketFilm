import { filmReviewVersion, reviewLabels } from '../protocol/film-review.mjs';
import { ChevronRight, CircleAlert } from 'lucide-react';
import { primaryOutput } from '../protocol/presentation.mjs';
import QualityTimeline from './QualityTimeline.jsx';
import ShotTechnical from './ShotTechnical.jsx';
import { technicalEligible } from '../protocol/take-ranking.mjs';
import { proofLabels } from '../protocol/marketing.mjs';

const checks = [
  ['productIdentityScore', 'product_identity', '商品外观', '商品与参考图是否一致', '请保持商品和参考图的颜色、外形及可见细节一致，让商品清楚入镜。'],
  ['promptMatchScore', 'prompt_match', '拍摄要求', '场景、构图和动作是否符合分镜', '请按分镜呈现缺失的场景、构图或动作。'],
  ['motionClarityScore', 'motion_clarity', '动作结果', '能否看清动作的过程和结果', '请让动作的过程和结果清楚可见，给观众时间看清。'],
  ['artifactScore', 'artifact', '画面瑕疵', '是否出现重影、变形或乱码', '请保持画面清晰连贯，避免证据帧中出现的画面瑕疵。'],
];

const categories = Object.fromEntries(checks.map(([, category, label]) => [category, label]));

const endingLabels = { scene:'情境开场，未要求商品入镜', intact: '商品清楚可辨', partial: '商品被大面积遮挡或裁切', absent: '商品出画', deformed: '商品明显变形', unclear: '无法确认商品状态' };

function shotResult(review, technical) {
  if (technical?.status === 'fail') return '文件验收失败';
  if (technical?.status === 'unknown') return '文件待检测';
  if (review?.status !== 'completed') return '未完成质检';
  if (!review.approved) return '需复核';
  return review.issues?.length ? '通过，有轻微问题' : '通过';
}

export function QualityOverview({ job, selectedAttempt, onSelect }) {
  const shots = job.storyboard?.shots?.filter((shot) => shot.kind === 'wan') || [];
  const entries = shots.map((shot) => {
    const selected = job.selectedShots?.find((item) => item.shotId === shot.id);
    const attempt = job.attempts?.find((item) => item.number === selected?.attemptNumber);
    const status = job.mode === 'baseline' ? '未启用质检'
      : attempt ? shotResult(attempt.review, attempt.technical)
        : ['failed', 'completed'].includes(job.status) ? '未选入成片' : '等待选片';
    return { shot, attempt, status };
  });
  if (!shots.length) return null;
  const film = job.filmReviews?.[(job.finishedOutputs?.[job.directorOutputKey] || primaryOutput(job))?.videoUrl?.split('/').at(-1)];
  const passed = entries.filter(({ attempt }) => attempt?.review?.status === 'completed' && attempt.review.approved && technicalEligible(attempt)).length;
  const adopted = entries.filter(({ attempt }) => attempt).length;
  const minor = entries.filter(({ status }) => status === '通过，有轻微问题').length;
  const motionMinimum = entries.find(({ attempt }) => attempt?.review?.motionClarityMinimum)?.attempt.review.motionClarityMinimum;
  const title = job.mode === 'baseline' ? '本次未启用画面质检'
    : adopted === shots.length && passed === adopted ? '各镜头抽帧检查已通过'
      : adopted > passed ? '有镜头待复核'
        : job.status === 'failed' ? '任务未完成，画面质检中断' : '正在等待镜头质检结果';

  return <section className="quality-overview" aria-label="画面质检总览">
    <h3>{title}</h3>
    {film?.version === filmReviewVersion && <p>主成片 · {reviewLabels[film.verdict]}。{film.summary}</p>}
    {job.filmCheck === 'pending' && <p>正在核对主成片的动作和衔接。</p>}
    {job.mode !== 'baseline' && adopted > 0 && <p>成片采用的动态镜头有 {adopted} 个，{passed} 个通过{minor ? `，其中 ${minor} 个有轻微问题` : ''}。</p>}
    <div className="quality-shot-list">
      {entries.map(({ shot, attempt, status }) => <button type="button" key={shot.id}
        disabled={!attempt?.videoUrl} aria-pressed={attempt?.number === selectedAttempt?.number && !!attempt}
        onClick={() => onSelect(attempt)}>
        <span>{shot.label}{attempt?.reused && <small>沿用原片</small>}</span>
        <strong data-result={status}>{status}</strong>
        {attempt?.videoUrl && <ChevronRight size={14} aria-hidden="true" />}
      </button>)}
    </div>
    {job.mode !== 'baseline' && <details className="quality-rules">
      <summary>怎样才算通过？</summary>
      <p>每个采用的动态镜头都要通过。系统抽取画面，对照参考图和分镜，确认商品外观一致、动作结果看得清、画面没有严重瑕疵，且结尾仍能认出商品。</p>
      <p>每项满分 5 分。外观低于 4 分或其他项低于 3 分时，需要有对应画面作证。{motionMinimum && `品牌故事的关键动作须清楚入镜，动作清晰度至少为 ${motionMinimum} 分。`}证据不足就交给你复核。片尾卡、配音和字幕可在成片中检查。</p>
      <p>系统发现有画面证据的严重问题、商品外观偏差{motionMinimum && '或关键动作不清楚'}时，每镜最多自动重拍一次，整片最多两次。成片后，你也可以按具体问题重拍。</p>
    </details>}
  </section>;
}

function reviewOutcome(review) {
  if (review.issues?.some((issue) => issue.severity === 'major')) return '抽样画面发现严重问题。';
  if (review.fineAction?.status === 'uncertain') return '关键动作还缺少清楚的画面证据。';
  if (review.endingCheck?.state === 'unclear') return '结尾的商品状态无法确认。';
  if (review.unsupportedScoreFields?.length) return '有低分项目缺少对应画面，请播放原片确认。';
  if (review.approved) return review.issues?.length ? '达到通过条件，仍有可检查的轻微问题。' : '抽样画面达到通过条件。';
  return '模型未确认这轮达到通过条件，请结合画面检查。';
}

export function QualityDetails({ job, attempt, onFrame, onSeek, onRevise, onAnalysis, currentTime, diagnostic }) {
  const review = attempt.review;
  const shot = job.storyboard?.shots?.find((item) => item.id === attempt.shotId);
  const selected = job.selectedShots?.find((item) => item.shotId === attempt.shotId);
  const adopted = selected?.attemptNumber === attempt.number;
  const canRevise = adopted && selected.videoUrl && job.status === 'completed' && primaryOutput(job) && shot;
  const frames = review?.frames || [];
  const ending = review?.endingCheck;
  const issues = review?.issues || [];
  const result = job.mode === 'baseline' ? '未启用质检' : shotResult(review, attempt.technical);

  function reviseIssue(issue) {
    const check = checks.find(([, category]) => category === issue.category);
    const seconds = issue.time_seconds == null ? NaN : Number(issue.time_seconds);
    onRevise(shot.id, (issue.repair || `${check?.[4] || '请解决以下画面问题。'} ${issue.evidence}`).slice(0, 300),
      Number.isFinite(seconds) ? seconds : undefined);
  }

  function openEvidence(seconds) {
    const closest = frames.reduce((best, frame) => Math.abs(frame.time - seconds) < Math.abs(best.time - seconds) ? frame : best);
    onFrame(closest, attempt);
  }

  return <section className="process-review-summary" aria-label="当前镜头的质检">
    <div className="quality-heading">
      <h3>{shot?.label || '镜头'} · 第 {attempt.shotAttempt || attempt.number} 轮</h3>
      <strong data-result={result}>{result}</strong>
    </div>
    {review?.status !== 'completed' ? <p>{job.mode === 'baseline' ? '可播放镜头原片检查画面。' : '这轮没有完整的质检结果，可播放原片检查。'}</p> : <>
      <p>{reviewOutcome(review)} {adopted ? '已用于成片。' : selected ? '成片采用了同镜头的另一轮。' : ''}</p>
      {review.fineAction && <details className="quality-rules">
        <summary>{review.fineAction.label} · {review.fineAction.status === 'missing' ? '动作与目标相违' : proofLabels[review.fineAction.status]}</summary>
        <p>{review.fineAction.reason}</p>
        {review.fineAction.stages.map(({ key, label, state, reason, sample }) => <div key={key}>
          <strong>{label} · {{verified:'可见', contradicted:'与目标矛盾', uncertain:'证据不足'}[state]}</strong>
          <p>{reason}</p>
          {sample?.url && <div className="film-frames"><button type="button" onClick={() => onFrame(sample, attempt)}>
            <img src={sample.cropUrl || sample.url} alt="" /><span>定位 {sample.time.toFixed(2)} 秒</span>
          </button></div>}
        </div>)}
      </details>}
      {selected?.decision && <details className="quality-rules"><summary>查看成片选镜依据</summary><p>{selected.decision}</p></details>}
      {issues.length > 0 && <div className="quality-issues">
        <h4>发现的问题</h4>
        {!adopted && selected && <p>这一轮供对照。要修改成片，请选质检总览里的同一镜。</p>}
        {issues.map((issue, index) => {
          const check = checks.find(([, category]) => category === issue.category);
          const seconds = issue.time_seconds == null ? NaN : Number(issue.time_seconds);
          const time = Number.isFinite(seconds) ? `原片 ${seconds.toFixed(2)} 秒` : '时间待确认';
          return <article key={index} className="quality-issue">
            <h5><CircleAlert size={15} />{check?.[2] || '画面问题'} · {issue.severity === 'major' ? '严重' : '轻微'}<small>{time}</small></h5>
            <p>{issue.evidence}</p>
            <div className="journey-actions">
              <button type="button" className="text-button" disabled={!frames.length || !Number.isFinite(seconds)} onClick={() => {
                if (issue.source === 'fine-action' && review.fineAction?.failure?.url) onFrame(review.fineAction.failure, attempt);
                else openEvidence(seconds);
              }}>定位画面<ChevronRight size={15} /></button>
              {canRevise && <button type="button" className="button button-secondary" onClick={() => reviseIssue(issue)}>按此问题重拍</button>}
            </div>
          </article>;
        })}
      </div>}
      {ending && !issues.some((issue) => issue.source === 'ending-check') && <button type="button" className="text-button quality-ending"
        disabled={!frames.length} onClick={() => openEvidence(ending.time)}>看结尾画面 · {endingLabels[ending.state]}</button>}
      <details className="quality-rules">
        <summary>查看各项评分</summary>
        <dl className="quality-checks">
          {checks.map(([field, , label, description]) => <div key={field}>
            <dt>{label}</dt>
            <dd>{review.unsupportedScoreFields?.includes(field) ? '缺少证据' : Number.isFinite(review[field]) ? `${review[field]}/5` : '无评分'}</dd>
            <dd>{description}</dd>
          </div>)}
        </dl>
      </details>
    </>}
    {attempt.videoUrl && <ShotTechnical key={attempt.number} jobId={job.id} attempt={attempt} onSeek={seconds => onSeek(seconds, attempt)} />}
    {attempt.videoUrl && <QualityTimeline key={`${job.id}-${attempt.number}`} jobId={job.id} attemptNumber={attempt.number} cached={diagnostic}
      issues={issues} categories={categories} onAnalysis={(result) => onAnalysis?.(attempt.number, result)} currentTime={currentTime} onSeek={(seconds) => onSeek(seconds, attempt)}
      onRevise={canRevise ? reviseIssue : undefined} />}
    {canRevise && !issues.length && !review?.approved && <button type="button" className="button button-secondary" onClick={() => onRevise(shot.id, '', currentTime)}>重拍此镜</button>}
  </section>;
}
