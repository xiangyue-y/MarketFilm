import { useEffect, useRef, useState } from 'react';
import AssetPicker, { ComparisonWipe } from './AssetPicker.jsx';
import { Maximize2, X, ArrowRight, ImagePlus, Images, ScanLine, Sparkles } from 'lucide-react';
import { HaloDropzone, HaloSegmented } from './cult-ui.jsx';
import { useLiquidGlass } from './useLiquidGlass.js';
import { GlassMediaFigure } from './GlassRail.jsx';
import GlassButton from './GlassButton.jsx';

const sampleId = 'sample';
const pending = (job) => ['queued', 'running'].includes(job.status);
const formats = ['16:9', '9:16', '1:1'];
const imageModes = [
  { value: 'library', label: <><Images size={15} aria-hidden="true" />素材库</> },
  { value: 'generate', label: <><Sparkles size={15} aria-hidden="true" />描述生图</> },
  { value: 'edit', label: <><ImagePlus size={15} aria-hidden="true" />修改图片</> },
];

async function readJson(route, options) {
  const response = await fetch(route, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || '素材服务暂时不可用。');
  return body;
}

function rectangle(first, second) {
  return {
    x: Math.min(first.x, second.x), y: Math.min(first.y, second.y),
    width: Math.abs(first.x - second.x), height: Math.abs(first.y - second.y),
  };
}

function ReferenceImage({ asset, selecting, protect, region, onRegion }) {
  const start = useRef(null);
  const frame = useRef(null);
  const label = useRef(null);
  useLiquidGlass(frame, label, !selecting);
  function point(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const clamp = (value) => Math.max(0, Math.min(1, value));
    return { x: clamp((event.clientX - bounds.left) / bounds.width), y: clamp((event.clientY - bounds.top) / bounds.height) };
  }
  return <div ref={frame} className="image-source-frame" data-selecting={selecting}
    onPointerDown={(event) => {
      if (!selecting || event.button !== 0) return;
      start.current = point(event);
      event.currentTarget.setPointerCapture(event.pointerId);
      onRegion(rectangle(start.current, start.current));
    }}
    onPointerMove={(event) => {
      if (start.current) onRegion(rectangle(start.current, point(event)));
    }}
    onPointerUp={(event) => {
      if (!start.current) return;
      const next = rectangle(start.current, point(event));
      start.current = null;
      onRegion(next.width >= 0.04 && next.height >= 0.04 ? next : null);
    }}
    onPointerCancel={() => { start.current = null; onRegion(null); }}>
    <img src={asset.url} alt={asset.label} draggable={false} />
    {!selecting && <span ref={label} className="glass-chrome glass-badge image-glass-label">
      {asset.width && asset.height ? `${asset.width} × ${asset.height}` : '商品参考图'}
    </span>}
    {selecting && region && <span className="image-selection" data-protect={protect} aria-hidden="true" style={{
      left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%`,
    }} />}
  </div>;
}

export default function ImageWorkspace({ initialMode = 'library', assets, reference, sampleUrl, outputFormat, onUpload, onUse, onAssetsChanged }) {
  const sample = { id: sampleId, url: sampleUrl, label: '示例图 · 北屿随行杯' };
  const [mode, setMode] = useState(initialMode);
  const enlarge = useRef(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [split, setSplit] = useState(true);
  const [source, setSource] = useState(reference || sample);
  const [jobs, setJobs] = useState([]);
  const [jobId, setJobId] = useState('');
  const [candidateId, setCandidateId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [format, setFormat] = useState(initialMode === 'edit' ? 'source' : outputFormat);
  const [count, setCount] = useState(2);
  const [scope, setScope] = useState('whole');
  const selecting = ['region', 'protect'].includes(scope);
  const [region, setRegion] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const currentJob = jobs.find((job) => job.id === jobId) || jobs[0];
  const candidates = currentJob?.candidates || [];
  const currentCandidate = candidates.find((item) => item.id === candidateId) || candidates[0];
  const original = assets.find((item) => item.id === currentJob?.sourceId);
  const active = currentJob && pending(currentJob);

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const result = await readJson('/api/image-jobs');
        if (mounted) {
          setJobs(result.jobs.filter((job) => job.mode !== 'storyboard'));
          setHistoryError('');
        }
      } catch (failure) {
        if (mounted) setHistoryError(failure.message);
      }
    }
    void load();
    const timer = window.setInterval(load, 1800);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (currentJob?.status === 'completed') void onAssetsChanged();
  }, [currentJob?.id, currentJob?.status, onAssetsChanged]);

  function changeMode(value) {
    setMode(value);
    setPrompt('');
    setFormat(value === 'edit' ? 'source' : outputFormat);
    setScope('whole');
    setRegion(null);
    setError('');
  }

  function selectSource(asset) {
    setSource(asset);
    setRegion(null);
  }

  function edit(asset) {
    selectSource(asset);
    changeMode('edit');
  }

  async function upload(files) {
    if (busy) return;
    if (files.length !== 1) {
      setError('请选择一张商品参考图。');
      return;
    }
    setBusy('upload');
    setError('');
    try {
      const asset = await onUpload(files[0]);
      selectSource(asset);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(''); }
  }

  async function submit(event) {
    event.preventDefault();
    if (selecting && !region) return;
    setBusy('generate');
    setError('');
    try {
      const { job } = await readJson('/api/image-jobs', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode, prompt, format, count, sourceId: mode === 'edit' ? source.id : undefined, region: selecting ? region : null, protect: scope === 'protect', background: scope === 'background' }),
      });
      setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)]);
      setJobId(job.id);
      setCandidateId('');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(''); }
  }

  function loadRecipe(job) {
    const original = assets.find((item) => item.id === job.sourceId);
    if (job.mode === 'edit' && !original) {
      setError('原图暂时不可用，请重新选择素材。');
      return;
    }
    if (original) selectSource(original);
    setMode(job.mode);
    setPrompt(job.prompt);
    setFormat(job.format);
    setCount(job.count);
    setScope(job.background ? 'background' : job.region ? (job.protect ? 'protect' : 'region') : 'whole');
    setRegion(job.region);
    setError('');
  }

  function useAsset(asset) {
    onUse(asset.id === sampleId ? null : asset);
  }

  return <main className="journey-page image-workspace" data-mode={mode}>
    <header className="journey-heading studio-page-heading">
      <div><h1 tabIndex={-1}>准备广告素材</h1><p>选取商品图，或用文字生成新的画面。</p></div>
      {mode === 'library' && <button type="button" className="button button-secondary" aria-expanded={historyOpen}
        onClick={() => { setHistoryOpen(!historyOpen); if (!historyOpen) requestAnimationFrame(() => document.querySelector('.image-results')?.scrollIntoView({block:'start'})); }}>
        <Images size={16}/>候选与修改记录</button>}
    </header>
    <div className="image-workspace-grid">
      <section className="journey-card image-controls" aria-label="图片制作方式">
        <h2>{mode==='library' ? '选择商品图' : mode==='edit' ? '修改参考图' : '生成参考图'}</h2>
        <HaloSegmented label="图片制作方式" items={imageModes} value={mode} onValueChange={changeMode} />
        {mode !== 'generate' && <>
          <AssetPicker assets={assets} value={source} compact={mode === 'edit'} disabled={Boolean(busy)} onChange={item => selectSource(item || sample)} />
          <HaloDropzone accept="image/png,image/jpeg,image/webp" formatHint="PNG、JPG、WebP · 单张 ≤ 18 MB"
            busy={busy === 'upload'} disabled={busy === 'generate'} onFiles={upload} />
        </>}
        {mode === 'library' ? <div className="journey-actions image-source-actions">
          <GlassButton disabled={Boolean(busy)} onClick={() => useAsset(source)}>使用这张图<ArrowRight size={16} /></GlassButton>
          <GlassButton tone="secondary" disabled={Boolean(busy)} onClick={() => edit(source)}><ImagePlus size={16} />修改这张图</GlassButton>
        </div> : <form className="image-controls" onSubmit={submit}>
          <label className="field-label">{mode === 'edit' ? '想修改什么？' : '想生成什么图片？'}
            <textarea rows={4} required maxLength={1500} value={prompt} onChange={(event) => setPrompt(event.target.value)}
              placeholder={mode === 'edit' ? '例如：换成晨光下的窗边桌面，保留商品的颜色和位置。' : '例如：深蓝色随行杯摆在浅色木桌上，侧面晨光，画面右侧留出空间。'} />
          </label>
          {mode === 'edit' && <div>
            <label className="field-label">修改范围
              <select value={scope} onChange={(event) => {
                const value = event.target.value;
                setScope(value);
                if (value === 'whole' || value === 'background') setRegion(null);
                else {
                  setRegion(region || { x: 0.2, y: 0.2, width: 0.6, height: 0.6 });
                }
                if (value !== 'whole') setFormat('source');
              }}>
                <option value="whole">全图编辑</option><option value="background">换背景，保留商品</option><option value="region">只改框内</option><option value="protect">保护框内，修改周围</option>
              </select>
            </label>
            {scope === 'background' && <p className="image-workspace-note">自动识别并保留商品轮廓。用文字描述新的场景和光线。</p>}
            {selecting && <p className="image-workspace-note">{scope === 'protect' ? '框住商品，保存时沿用框内原像素。' : '框住要改的地方，保存时沿用框外原像素。'}可拖动选区或使用下方数字。</p>}
            {selecting && <details className="image-region-fields">
              <summary>调整选区（百分比）</summary>
              <div className="field-row">
                {[['x', '左侧', 0, 96], ['y', '上方', 0, 96], ['width', '宽度', 4, 100], ['height', '高度', 4, 100]].map(([key, label, minimum, maximum]) =>
                  <label className="field-label" key={key}>{label}
                    <input type="number" min={minimum} max={maximum} value={region ? Math.round(region[key] * 100) : ''} onChange={(event) => {
                      const next = { ...(region || { x: 0.2, y: 0.2, width: 0.6, height: 0.6 }), [key]: Math.max(minimum, Math.min(maximum, Number(event.target.value))) / 100 };
                      next.width = Math.min(next.width, 1 - next.x);
                      next.height = Math.min(next.height, 1 - next.y);
                      setRegion(next);
                    }} />
                  </label>)}
              </div>
            </details>}
          </div>}
          <div className="field-row">
            <label className="field-label">画幅比例
              <select disabled={selecting || scope === 'background'} value={format} onChange={(event) => setFormat(event.target.value)}>
                {mode === 'edit' && <option value="source">原图比例</option>}
                {formats.map((ratio) => <option key={ratio}>{ratio}</option>)}
              </select>
            </label>
            <label className="field-label">候选张数<select value={count} onChange={(event) => setCount(Number(event.target.value))}><option value="2">2 张</option><option value="1">1 张</option></select></label>
          </div>
          <GlassButton type="submit" disabled={Boolean(busy || active || !prompt.trim() || (selecting && !region))}>
            <Sparkles size={16} />{busy === 'generate' || active ? '正在制作图片…' : mode === 'edit' ? '生成修改候选' : '生成参考图'}
          </GlassButton>
        </form>}
        {active && <p className="image-workspace-note" role="status">{currentJob.message}</p>}
        {error && <p className="warning-copy" role="alert">{error}</p>}
      </section>
      <div className="image-output">
        {mode !== 'generate' && <section className="journey-card image-preview" aria-label="原图预览">
          <header className="image-preview-heading">
            <h2>{mode === 'edit' ? '待修改原图' : '参考图预览'}</h2>
            <span title={source.label}>{source.brief?.name || source.label}</span>
            <button type="button" className="icon-button" aria-label="放大参考图" onClick={() => enlarge.current.showModal()}><Maximize2 size={17}/></button>
            <dialog className="zoom-dialog asset-zoom" ref={enlarge} aria-label="参考图大图">
              <div className="zoom-heading"><strong>{source.brief?.name || source.label}</strong><button type="button" className="icon-button" aria-label="关闭大图" onClick={() => enlarge.current.close()}><X size={18}/></button></div>
              <img src={source.url} alt={source.label} />
            </dialog>
          </header>
          <div className="image-preview-stage">
            <ReferenceImage key={source.id} asset={source} selecting={selecting} protect={scope === 'protect'} region={region} onRegion={setRegion} />
          </div>
        </section>}
        {(mode !== 'library' || historyOpen) && <section className="journey-card image-results" aria-label="候选图片和修改记录">
          <div className="image-results-heading">
            <h2>候选与修改记录</h2>
            {jobs.length > 0 && <label className="field-label">制作记录
              <select value={currentJob?.id || ''} onChange={(event) => { setJobId(event.target.value); setCandidateId(''); }}>
                {jobs.map((job) => <option key={job.id} value={job.id}>{job.mode === 'edit' ? '改图' : '生图'} · {job.prompt.slice(0, 27)} · {new Date(job.createdAt).toLocaleString('zh-CN')}</option>)}
              </select>
            </label>}
          </div>
          {historyError && <p className="warning-copy" role="status">{historyError}</p>}
          {currentJob && !active && <p className={currentJob.status === 'failed' ? 'warning-copy' : 'image-workspace-note'} role="status">{currentJob.message}</p>}
          {!currentJob && <div className="image-preview-placeholder">
            <ScanLine size={26} aria-hidden="true" /><p>生成或修改图片后，可在这里挑选候选图。</p>
          </div>}
          {currentCandidate && <>
            <div className="image-candidates" role="group" aria-label="切换候选">
              {candidates.map((item, index) => <button className="image-candidate" key={`${item.id}-${index}`} type="button" aria-pressed={item.id === currentCandidate.id} onClick={() => { setCandidateId(item.id); }}>
                <img src={item.url} alt="" />候选 {index + 1}
              </button>)}
            </div>
            {original && <button className="text-button" type="button" onClick={() => setSplit(!split)}>{split ? '并排对比' : '滑动对比'}</button>}
            {original && split ? <ComparisonWipe original={original} candidate={currentCandidate}/> : <div className={original ? 'image-comparison' : 'image-comparison single'}>
              {original && <GlassMediaFigure label="修改前"><img src={original.url} alt="修改前原图" /></GlassMediaFigure>}
              <GlassMediaFigure label={`${original ? '修改候选' : '生成候选'} · ${currentCandidate.width} × ${currentCandidate.height}`}>
                <img src={currentCandidate.url} alt="当前候选图" />
              </GlassMediaFigure>
            </div>}
            <div className="journey-actions">
              <GlassButton onClick={() => useAsset(currentCandidate)}>用这张图做广告<ArrowRight size={16} /></GlassButton>
              <GlassButton tone="secondary" onClick={() => { edit(currentCandidate); window.scrollTo({ top: 0 }); }}>继续修改这张图</GlassButton>
              {original && <button type="button" className="text-button" onClick={() => useAsset(original)}>使用修改前的原图</button>}
            </div>
          </>}
          {currentJob && !active && <button type="button" className="text-button" onClick={() => { loadRecipe(currentJob); window.scrollTo({ top: 0 }); }}>载入本次指令</button>}
        </section>}
      </div>
    </div>
  </main>;
}
