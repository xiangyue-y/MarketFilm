import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRight, ChevronLeft, ChevronRight, Film, ImagePlus, Images, Play, Plus, Search, Sparkles, X } from 'lucide-react';
import { clockLabel, imageAsset } from './ui.jsx';
import { GlassRail } from './GlassRail.jsx';
import GlassButton from './GlassButton.jsx';
import './job-history.css';

const pageSize = 12;
const filters = [['all', '全部'], ['completed', '已完成'], ['active', '进行中'], ['failed', '失败']];
const matches = (job, filter) => filter === 'all'
  || (filter === 'active' ? !['completed', 'failed'].includes(job.status) : job.status === filter);
const pending = job => job.status === 'completed' && job.userRevision?.adoption === 'candidate' && !job.compositionWarning;
const cover = job => job.poster || (!job.videoUrl && job.assetId ? '/api/assets/' + job.assetId + '/image?size=thumb' : null);

function kindOf(job) {
  if (job.studioRun || job.studio) return '三 Agent 协作';
  if (job.studioParent) return '审片补拍';
  if (job.recut) return '节奏调整';
  if (job.userRevision) return '单镜修改';
  if (job.shotSelection) return '换用镜头';
  if (job.creativeComparison) return job.creativeComparison.arm === 'baseline' ? '固定双镜' : '选案版';
  return job.mode === 'baseline' ? '单向基线' : '质检闭环';
}

function statusOf(job) {
  if (job.status === 'failed') return '失败';
  if (job.status !== 'completed') return '进行中';
  if (job.compositionWarning) return '待合成';
  if (job.userRevision?.keptOriginalAt) return '已保留首版';
  if (pending(job)) return '待确认';
  if (job.userRevision?.adoption === 'applied') return '已采用';
  return '已完成';
}

function Poster({ job }) {
  const [broken, setBroken] = useState(false);
  const [hover, setHover] = useState(false);
  const clip = useRef(null);
  const position = useRef(0);
  function scrub() {
    const video = clip.current;
    if (video?.readyState && Number.isFinite(video.duration) && !video.seeking) {
      const target = position.current * video.duration;
      if (Math.abs(video.currentTime - target) > 0.05) video.currentTime = target;
    }
  }
  return <span className="reel-poster" data-vertical={job.outputFormat === '9:16' || undefined}
    onPointerMove={event => {
      if (!job.videoUrl || event.pointerType !== 'mouse') return;
      const rect = event.currentTarget.getBoundingClientRect();
      position.current = Math.max(0, Math.min(.99, (event.clientX - rect.left) / rect.width));
      event.currentTarget.style.setProperty('--scrub', position.current * 100 + '%');
      setHover(true);
      scrub();
    }}
    onPointerLeave={() => setHover(false)}>
    {cover(job) && !broken ? <img loading="lazy" alt="" src={cover(job)} onError={() => setBroken(true)} />
      : job.videoUrl ? <video src={job.videoUrl + '#t=0.3'} aria-hidden="true" muted playsInline preload="metadata" /> : <Film size={32} />}
    {hover && <video ref={clip} src={job.videoUrl} aria-hidden="true" muted playsInline preload="auto" onLoadedData={scrub} onSeeked={scrub} />}
    {job.videoUrl && <span className="reel-stamp"><Play size={11} fill="currentColor" />{clockLabel(job.duration)}</span>}
    {hover && <i />}
  </span>;
}

function Reel({ job, active, onOpen, onVersions, count }) {
  const name = job.product?.name || '商品视频';
  const status = statusOf(job);
  const kind = kindOf(job);
  const time = new Date(job.createdAt).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const review = job.status === 'completed' && (pending(job) || job.needsReview || job.compositionWarning);
  const displayStatus = status === '已完成' && review ? '待复核' : status;
  return <article className="reel" data-active={active || undefined}>
    <button type="button" className="reel-open" onClick={event => onOpen(job, event.currentTarget.querySelector('.reel-poster'))} aria-label={`查看${name}，${kind}，${status}${displayStatus !== status ? '，' + displayStatus : ''}`}>
      <Poster job={job} />
      <span className="reel-caption"><strong>{name}</strong>
        <small>{time} · {job.outputFormat}{!onVersions && " · " + kind}</small>
      </span>
      <span className="reel-state" data-state={review ? 'review' : job.status}>
        {displayStatus}
      </span>
    </button>
    {onVersions ? <button className="reel-more" type="button" onClick={() => onVersions(name)} aria-label={`查看${name}的全部记录`}>{count} 条<ChevronRight size={14} /></button>
      : job.videoUrl && !pending(job) && !job.compositionWarning && <a className="reel-more" href={job.videoUrl} download={job.fileName || 'ad-video.mp4'} aria-label={`下载${name}`} title="下载视频"><ArrowDownToLine size={17} /></a>}
  </article>;
}

const shortcuts = [
  ['library', Images, '选择商品图', '上传图片或从素材库挑选'],
  ['generate', Sparkles, '文生图', '描述商品与场景，生成参考图'],
  ['edit', ImagePlus, '图生图', '更换背景或局部修改商品图'],
];

export function StudioHome({ jobs, historyState, onStart, onOpen, onHistory, projectActions }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [previewError, setPreviewError] = useState(null);
  const featuredVideo = useRef(null);
  const byProduct = new Map();
  for (const item of jobs) {
    if (!item.product?.name) continue;
    if (!byProduct.has(item.product.name)) byProduct.set(item.product.name, []);
    byProduct.get(item.product.name).push(item);
  }
  const projects = Array.from(byProduct.values(), group => group.find(item => item.videoUrl && !item.compositionWarning) || group[0]);
  const finished = projects.filter(item => item.videoUrl && !item.compositionWarning);
  const active = jobs.find(item => matches(item, 'active'));
  const current = index % (finished.length || 1);
  const job = finished[current];
  function change(delta) {
    setPlaying(false);
    setIndex((current + delta + finished.length) % finished.length);
  }
  return <main className="studio-home">
    <div className="home-lead">
      <section className="spotlight" aria-label="最近成片" data-playing={playing || undefined} data-portrait={job?.outputFormat === '9:16' || undefined}>
        {job ? <video key={job.id} ref={featuredVideo} playsInline controls={playing} preload={cover(job) ? 'metadata' : 'auto'} poster={cover(job)} src={job.videoUrl}
          aria-label="首页成片预览" onEnded={() => setPlaying(false)} onError={() => { setPlaying(false); setPreviewError(job.id); }} onPlay={() => setPlaying(true)} />
          : <img src={imageAsset} alt="示例图 · 北屿随行杯" />}
        {playing ? <button type="button" className="spot-close" aria-label="结束预览" onClick={() => { featuredVideo.current.pause(); setPlaying(false); }}><X size={18}/></button> :
          <div className="spot-details" key={'caption-' + job?.id}>
            <small><i />{job ? '最近成片' : '品牌短片制作工作台'}</small>
            <h1 tabIndex={-1}>{job?.product.name || '开始制作广告'}</h1>
            <p>{job ? [job.outputFormat, job.duration && job.duration + ' 秒', pending(job) ? '重拍候选' : kindOf(job)].filter(Boolean).join('　/　') : '从一张商品图或一句描述开始'}</p>
            <div className="spot-choices">
              <GlassButton onClick={() => job ? onOpen(job, featuredVideo.current) : onStart('library')}>{job ? '继续创作' : '新建广告'}<ArrowRight size={17}/></GlassButton>
              {job && (previewError === job.id ? <small role="status">预览不可用</small> : <button className="spot-play" type="button" onClick={() => { setPlaying(true); featuredVideo.current.play().catch(() => setPlaying(false)); }}><Play size={15} fill="currentColor" />预览</button>)}
            </div>
          </div>}
        {!playing && finished.length > 1 && <div className="spot-switch">
          <button type="button" aria-label="上一支成片" onClick={() => change(-1)}><ChevronLeft size={17}/></button>
          <span>{current + 1} / {finished.length}</span>
          <button type="button" aria-label="下一支成片" onClick={() => change(1)}><ChevronRight size={17}/></button>
        </div>}
      </section>
      <section className="launch-pad">
        <h2><Plus size={20}/>新建广告</h2>
        {shortcuts.map(([mode, Icon, label, description]) => <button key={mode} type="button" onClick={() => onStart(mode)}>
          <span><Icon size={21}/></span><strong>{label}<small>{description}</small></strong><ArrowRight size={17}/>
        </button>)}
      </section>
    </div>
    {active && <button type="button" className="text-button home-active" onClick={() => onOpen(active)}>正在制作 · {active.product.name}<ArrowRight size={16}/>查看进度</button>}
    <header className="shelf-heading"><h2>最近项目</h2>
      <div>{projectActions}<button type="button" className="text-button" onClick={() => onHistory('')}>全部记录<ArrowRight size={16}/></button></div>
    </header>
    {projects.length ? <div className="reel-grid">{projects.slice(0, 10).map(item =>
      <Reel key={item.id} job={item} onOpen={onOpen} onVersions={onHistory} count={byProduct.get(item.product.name).length} />)}</div>
      : <p className="history-empty">{emptyCopy(historyState)}</p>}
  </main>;
}

function emptyCopy(state) {
  return state === 'loading' ? '正在读取项目…' : state === 'error' ? '暂时无法读取记录，正在自动重试。' : '制作过的广告会出现在这里。';
}

export default function JobHistory({ historyJobs, historyState, activeJobId, view, setView, openRun }) {
  const { filter, query = '', limit = pageSize } = view;
  const update = patch => setView({ ...view, limit: pageSize, ...patch });
  const results = historyJobs.filter(item => [item.product?.name, item.seed, item.outputFormat, kindOf(item)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const visible = results.filter(item => matches(item, filter));
  const library = useRef(null);
  useEffect(() => {
    const active = library.current?.querySelector('[data-active]');
    const frame = requestAnimationFrame(() => active?.scrollIntoView({block:'nearest', behavior:'instant'}));
    return () => cancelAnimationFrame(frame);
  }, [activeJobId]);
  return <main ref={library} className="experiment-history" aria-label="生成任务记录">
    <div className="history-header">
      <div className="history-title"><h2 tabIndex={-1}>运行记录</h2><span className="history-total">{visible.length} 条记录</span></div>
      <label className="catalog-search"><Search size={17}/><input type="search" value={query} onChange={e => update({query:e.target.value})}
        aria-label="搜索运行记录" placeholder="商品名称、画幅、类型或 Seed" /></label>
      <GlassRail className="history-filters" selected={filter} role="group" aria-label="筛选运行记录">
        {filters.map(([key, label]) => <button key={key} type="button" data-glass-option={key} aria-pressed={filter === key} onClick={() => update({filter:key})}>{label}<small>{results.filter(job => matches(job, key)).length}</small></button>)}
      </GlassRail>
    </div>
    {visible.length ? <div className="reel-grid">{visible.slice(0,limit).map(job =>
      <Reel key={job.id} job={job} active={activeJobId === job.id} onOpen={openRun} />)}</div>
      : <div className="history-empty" role="status">{historyJobs.length ? <>没有匹配的记录。<button type="button" className="text-button" onClick={() => update({query:'',filter:'all'})}>清空筛选</button></> : emptyCopy(historyState)}</div>}
    {visible.length > limit && <button type="button" className="history-more" onClick={() => update({limit:limit + pageSize})}>显示更多 · 剩余 {visible.length - limit} 条</button>}
  </main>;
}
