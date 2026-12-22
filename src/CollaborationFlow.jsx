import { Activity, ArrowDown, Clapperboard, Film, Image, RotateCcw, ScanEye, Sparkles, Volume2 } from 'lucide-react';
import { primaryOutput } from '../protocol/presentation.mjs';

const sumTimes = (values) => {
  const times = values.filter(Number.isFinite);
  return times.length ? times.reduce((total, time) => total + time, 0) : null;
};
const formatTime = (time) => time == null ? '耗时未记录' : `${(time / 1000).toFixed(1)} 秒`;
const stateLabels = { done: '已完成', current: '进行中', waiting: '等待', warning: '需复核', skipped: '未执行', unknown: '无运行记录', error: '失败', reused: '沿用' };

function stagesFor(job) {
  const ongoing = !['failed', 'completed'].includes(job.status);
  const pictureJobs = job.frameProvenance || [];
  const guides = (job.storyboard?.shots || []).filter((shot) => shot.start_frame_asset_id);
  const owned = (job.attempts || []).filter((attempt) => !attempt.reused && !job.shotSelection);
  const completed = owned.filter((attempt) => attempt.videoUrl);
  const reviews = owned.filter((attempt) => attempt.review);
  const diagnostics = Object.values(job.visualDiagnostics || {});
  const visualReady = diagnostics.filter((result) => result.appearance === 'ready');
  const rework = owned.filter((attempt) => !attempt.variant && attempt.shotAttempt > 1);
  const logs = (...keys) => (job.logs || []).filter((entry) => keys.includes(entry.stage));
  const lastReview = reviews.at(-1)?.review;
  const plan = job.planProvenance;
  const planningLog = logs('system').find((entry) => /分镜已生成|分镜模板/.test(entry.message));
  const narration = job.narration?.provider?.split(' · ')[0];
  const packaging = Object.values(job.finishedOutputs || {});
  const hasVoice = job.narration?.cues?.some((cue) => cue.spoken)
    || Boolean(job.narration?.audioUrl);
  const finish = primaryOutput(job);
  const laterRenders = sumTimes(packaging.map((output) => output.renderMs));
  const nodes = [
    { id: 'prepare', label: '创意与分镜', icon: Sparkles,
      model: plan?.source === 'gpt' || job.planSource === 'gpt' || job.stage === 'planning' ? plan?.model || job.plannerModel : null,
      state: job.stage === 'planning' ? 'current' : plan || planningLog ? 'done' : 'unknown',
      detail: plan?.selectedProposal || planningLog?.message || '分镜策划来源未记录',
      time: plan?.elapsedMs ?? planningLog?.elapsedMs },
    { id: 'frames', label: '分镜首帧', icon: Image, model: pictureJobs[0]?.model,
      state: pictureJobs.length ? 'done' : guides.length ? 'unknown' : 'skipped',
      detail: pictureJobs.length ? `${pictureJobs.length} 张首帧交给视频模型` : guides.length ? '已有首帧，来源未记录' : '本次未选用分镜首帧',
      time: pictureJobs.length && pictureJobs.every((item) => Number.isFinite(item.elapsedMs))
        ? sumTimes(pictureJobs.map((item) => item.elapsedMs)) : null },
    { id: 'wan', label: '逐镜生成', icon: Film, model: job.model,
      state: job.status === 'generating' ? 'current' : completed.length ? 'done' : job.shotSelection ? 'reused' : owned.some((item) => item.error) ? 'error' : ongoing ? 'waiting' : 'skipped',
      detail: job.currentShotLabel && job.status === 'generating' ? job.currentShotLabel : completed.length ? `${completed.length} 段原片` : job.shotSelection ? '选用已有镜头' : '生成可独立预览的原片',
      time: sumTimes(owned.map((item) => item.generationMs)) },
    { id: 'review', label: '语义质检', icon: ScanEye, model: lastReview?.model || (job.status === 'reviewing' ? job.plannerModel : null),
      state: job.status === 'reviewing' ? 'current' : reviews.length ? (job.needsReview || lastReview?.status === 'error' ? 'warning' : 'done') : ongoing && job.mode !== 'baseline' ? 'waiting' : 'skipped',
      detail: reviews.length ? `${reviews.length} 轮检查 · 查看问题和判定` : job.mode === 'baseline' ? '直接生成方案' : '对照商品与分镜检查画面',
      time: sumTimes(reviews.map((item) => item.reviewMs)) },
    { id: 'narration', label: '旁白与字幕', icon: Volume2, model: narration,
      state: job.stage === 'narration' && ongoing ? 'current' : job.userRevision && hasVoice ? 'reused' : hasVoice ? 'done'
        : job.narration?.warnings?.length ? 'warning' : ongoing && job.narrationEnabled ? 'waiting' : 'skipped',
      detail: hasVoice ? '对白时长用于对齐字幕' : job.narrationEnabled ? '按镜头生成中文口播' : '本次未启用旁白',
      time: sumTimes(logs('narration').map((entry) => entry.elapsedMs)) },
    { id: 'compose', label: '合成与包装', icon: Clapperboard, model: 'FFmpeg',
      state: job.status === 'composing' && job.stage !== 'narration' ? 'current' : finish ? 'done' : job.compositionWarning ? 'warning' : ongoing ? 'waiting' : 'skipped',
      detail: packaging.length ? `已导出 ${packaging.length} 个包装版本${laterRenders == null ? '' : `，记录的包装耗时 ${formatTime(laterRenders)}`}` : '输出画面、音轨与字幕',
      time: sumTimes(logs('ffmpeg').filter((entry) => entry.message === '视频轨道合成完成' || job.shotSelection).map((entry) => entry.elapsedMs)) },
  ];
  const report=job.takeComparison;
  const branch = job.candidateCount>1 ? {id:'revision',icon:Film,label:'候选组合择优',model:report?.semantic?job.plannerModel:null,
    state:job.shotSelection?'reused':report?(report.semantic?'done':'warning'):ongoing?'waiting':'error',
    detail:report?report.total+' 种组合 · '+report.eligible+' 种参考兼容 · '+(report.semantic?'已比较接镜':'衔接待核对'):'每镜 '+job.candidateCount+' 条，完成后比较接镜',
    time:report?.elapsedMs} : { id: 'revision', icon: RotateCcw, label: '质检返工 ↺ 逐镜生成', model: logs('gpt_revision').length ? job.plannerModel : null,
    state: job.status === 'revising' ? 'current' : rework.length || job.userRevision ? 'done' : job.retryFailure ? 'warning' : 'skipped',
    detail: job.userRevision ? '按用户意见重拍指定镜头' : `自动重拍 ${rework.length} 次`,
    time: sumTimes(logs('gpt_revision').map((entry) => entry.elapsedMs)) };
  const diagnostic = { id: 'diagnostics', icon: Activity, label: '逐时段诊断', model: visualReady.length ? 'DINOv2 · GPT · 帧差' : diagnostics.length ? '帧差' : null,
    detail: diagnostics.length ? `已分析 ${diagnostics.length} 轮 · ${visualReady.length} 轮有商品定位` : '选择一轮原片后按需分析',
    state: diagnostics.length ? visualReady.length ? 'done' : 'warning' : 'skipped', time: sumTimes(diagnostics.map((item) => item.elapsedMs)) };
  return { nodes, branch, diagnostic };
}

function FlowNode({ node, active, onSelect }) {
  const Icon = node.icon;
  return <button type="button" className="collab-node" data-state={node.state} aria-pressed={active} onClick={() => onSelect(node.id)}>
    <span className="collab-icon"><Icon size={17} aria-hidden="true" /></span>
    <span className="collab-copy"><strong>{node.label}</strong>{node.model && <small>{node.model}</small>}</span>
    <span className="collab-state">{stateLabels[node.state]}{node.time != null && <small>{formatTime(node.time)}</small>}</span>
  </button>;
}

export default function CollaborationFlow({ job, active, onSelect, compact = false }) {
  const { nodes, branch, diagnostic } = stagesFor(job);
  const selected = [...nodes, branch, diagnostic].find((item) => item.id === active);
  return <section className={`collaboration-flow${compact ? ' compact' : ''}`} aria-label="多模型协作流程">
    <h3>多模型协作</h3>
    <ol className="collab-chain">
      {nodes.map((node) => <li key={node.id}>
        <FlowNode node={node} active={active === node.id} onSelect={onSelect} />
        {node.id !== 'compose' && <ArrowDown size={13} aria-hidden="true" className="collab-arrow" />}
        {node.id === 'review' && <div className="collab-branches">
          <FlowNode node={branch} active={active === branch.id} onSelect={onSelect} />
          <FlowNode node={diagnostic} active={active === diagnostic.id} onSelect={onSelect} />
        </div>}
      </li>)}
    </ol>
    {selected && <p className="collab-selection">{selected.detail}{selected.state === 'unknown' && ' · 可回看保存的输入与输出'}</p>}
  </section>;
}
