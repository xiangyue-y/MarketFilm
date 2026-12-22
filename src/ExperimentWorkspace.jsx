import StudioComparison from './StudioComparison.jsx';
import { outputFormats } from '../protocol/presentation.mjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpRight, FileText, FileUp, ScanEye } from 'lucide-react';
import { reviewMetrics as metrics, maxReviewGroups, unpackReviewReceipts } from '../protocol/blind-review.mjs';
import { brandName } from '../protocol/brand.mjs';
import { experimentMarkdown } from './experiment-report.mjs';
import GlassButton from './GlassButton.jsx';
import { SynchronizedComparison } from './VideoWorkspace.jsx';

const displayed = (value) => value == null ? '—' : value.toFixed(1);
const runDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const clipDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const comparisonMethods = {
  independent: {
    label: '直接生成与自动质检',
    question: '加入自动质检后，成片和制作耗时有什么变化？',
    description: '同一份分镜各跑一次。左片直接生成，右片逐镜质检并按需重拍。',
    titles: ['直接生成', '自动质检后'],
  },
  'shared-first-round': {
    label: '首轮成片与质检选片',
    question: '采用重拍镜头后，成片有没有改善？',
    description: '两条视频来自同一次生成。左片用各镜头的首轮原片，右片用质检后选定的镜头。时间轴、配音和字幕相同。',
    titles: ['首轮成片', '质检选片版'],
  },
  creative: {
    label: '直接做分镜与先选创意',
    question: '先选创意能让开场更吸引人、卖点更好记吗？',
    description: '同一件商品做两条片。左片按固定的双镜结构直接策划，右片先选创意再编写分镜。',
    titles: ['直接做分镜', '先选创意'],
  },
  content: {
    label: '叙事与卖点盲评',
    question: '开场更想让人继续看吗？看完能说出什么卖点？',
    description: '随机安排首看版本。续看意愿和卖点回忆取首看回答，两条都看过后再记录整体偏好。',
    titles: ['左侧成片', '右侧成片'],
  },
  planning: {
    label: '单模型与多模型策划',
    question: 'GPT 分镜能让动作和故事更容易看懂吗？',
    description: '两组共用商品参考图、种子和生成参数，均为静音版，每镜一次生成。',
    titles: ['H3 模板分镜', 'GPT 分镜 + H3'],
  },
  manual: {
    label: '自选成片',
    question: '这两版成片哪一版更适合发布？',
    titles: ['左侧成片', '右侧成片'],
  },
};

function VisualComparison({ pair, titles, disabled, onUpdate }) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [latest, setLatest] = useState(null);
  const data = latest || pair.visuals;
  async function measure() {
    setRunning(true);
    setError('');
    try {
      const { visuals } = await jsonRequest(`/api/experiments/${pair.key}/visuals`, { method: 'POST' });
      setLatest(visuals);
      void onUpdate();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setRunning(false);
    }
  }
  return <section className="experiment-visuals" aria-label="原片视觉指标">
    <div className="diagnostic-title"><h4>原片视觉指标</h4>
      <button type="button" className="button button-secondary" disabled={running || disabled} onClick={measure}>
        {running ? '正在逐镜分析…' : data ? '重新汇总' : '分析两版原片'}
      </button>
    </div>
    {running && <p role="status">首次分析需要定位各镜头中的商品。已有的诊断结果直接复用。</p>}
    {error && <p role="alert">{error}</p>}
    {data && <div className="experiment-visual-columns">
      {['baseline', 'audit'].map((arm, index) => {
        const value = data[arm];
        return <article key={arm}>
          <h5>{titles[index]}</h5>
          <dl className="experiment-metrics">
            <div><dt>平均商品相似度</dt><dd>{value.mean == null ? '缺少定位' : value.mean.toFixed(3)}</dd></div>
            <div><dt>低运动采样占比</dt><dd>{value.lowMotion == null ? '缺少采样' : `${(value.lowMotion * 100).toFixed(1)}%`}</dd></div>
          </dl>
          <p>商品定位 {value.locatedSamples}/{value.samples} 点 · 低运动 {value.low}/{value.motionSamples} 点</p>
          <p>已分析 {value.diagnosedClips}/{value.totalClips} 个镜头</p>
        </article>;
      })}
    </div>}
    <p>统计两版采用的动态原片。相似度仅统计能定位商品的帧，低运动阈值为 1%。两项数值用于辅助复核，画面和叙事效果结合人工盲评判断。</p>
  </section>;
}

function clipDetails(clip) {
  return `${clip.version} · ${clip.format || '原画幅'} · ${clip.duration ?? '—'} 秒 · ${clipDate.format(new Date(clip.createdAt))}`;
}

function clipLabel(clip) {
  return `${clip.name} · ${clipDetails(clip)}`;
}

function RecallGrading({ pair, onSave, busy }) {
  return <details className="review-bundle">
    <summary>判读卖点复述（{pair.audit.recallGraded}/{pair.votes} 份）</summary>
    <p>确认卖点为「{pair.facts.join('、')}」。准确复述须覆盖核心信息，意思相同即可。含明显错误、只记得商品名或想不起来的判为不准确。</p>
    {pair.recallResponses.map(({ id, answers, stories, grading }) => <form className="recall-grading" key={id} onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      onSave(id, ['A', 'B'].map((slot) => data.get(slot)));
    }}>
      {answers.map((answer, index) => {
        const slot = ['A', 'B'][index];
        return <label className="field-label" key={slot}>视频 {slot}<span>{answer}</span>{stories?.[index] && <small>故事复述 · {stories[index]}</small>}
          <select required name={slot} defaultValue={grading?.[index] || ''} aria-label={`视频 ${slot} 复述是否准确`}><option value="" disabled>判定复述</option><option value="correct">准确</option><option value="incorrect">不准确</option></select>
        </label>;
      })}
      <button className="button button-secondary" type="submit" disabled={busy}>保存判读</button>
    </form>)}
  </details>;
}

async function jsonRequest(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败。');
  return data;
}

export function BlindReview({ token }) {
  const [session, setSession] = useState(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    jsonRequest(`/api/blind/${encodeURIComponent(token)}`).then(setSession).catch((error) => setMessage(error.message));
  }, [token]);
  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const ratings = Object.fromEntries(['A', 'B'].map((slot) => [slot, Object.fromEntries(metrics.map(([key]) => [key, Number(data.get(`${slot}_${key}`))]))]));
    setSaving(true);
    setMessage('');
    try {
      await jsonRequest(`/api/blind/${token}/vote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ratings, preference: data.get('preference'), note: data.get('note') || '' }) });
      setSession((current) => ({ ...current, voted: true }));
      window.scrollTo({ top: 0 });
    } catch (error) { setMessage(error.message); }
    finally { setSaving(false); }
  }
  return <main className="experiment-workspace blind-workspace">
    <div className="experiment-heading"><div><span className="panel-kicker">{brandName}测评</span><h1>{session?.voted ? '评审已记录' : '广告短片盲评'}</h1><p>{session?.voted ? '可以关闭这个页面。' : session?.manual ? '看完 A 和 B，选择你认为更适合发布的一条。' : '播放 A 和 B，参考商品图与卖点给出评分。1 分表示问题明显，3 分表示基本可用，5 分表示表现出色。'}</p></div>{session?.product && !session.voted && <div className="blind-reference"><img src={session.referenceUrl} alt="商品参考图"/><div><strong>{session.product.name}</strong><p>{session.product.facts.join('；')}</p></div></div>}</div>
    {message && <p className="warning-copy" role="status">{message}</p>}
    {!session && !message && <p className="batch-notice" role="status">正在读取盲评视频…</p>}
    {session && !session.voted && <form className="blind-form" onSubmit={submit}>
      <div className="comparison-grid">{session.clips.map(({ slot, url }) => <article className="comparison-run" key={slot}>
        <h2>视频 {slot}</h2><video className="comparison-video" src={url} controls playsInline preload="metadata" aria-label={`视频 ${slot}`} />
        {!session.manual && <div className="blind-ratings">{metrics.map(([key, label]) => <label className="field-label" key={key}>{label}<select name={`${slot}_${key}`} defaultValue="" required aria-label={`视频 ${slot} ${label}`}><option value="" disabled>请选择</option>{[1, 2, 3, 4, 5].map((value) => <option key={value}>{value}</option>)}</select></label>)}</div>}
      </article>)}</div>
      {!session.manual && <details className="review-rubric"><summary>评分参考：1 分最低，5 分最高</summary>{metrics.map(([key, label, detail]) => <p key={key}><strong>{label}：</strong>{detail}</p>)}</details>}
      <div className="comparison-run blind-submit"><label className="field-label">整体偏好<select name="preference" required defaultValue=""><option value="" disabled>请选择</option><option value="A">视频 A</option><option value="B">视频 B</option><option value="tie">没有明显差别</option></select></label><label className="field-label">备注 <small>可选</small><input maxLength={1000} name="note" placeholder="例如：第二个镜头的动作更清楚" /></label><button className="button button-primary" type="submit" disabled={saving}>{saving ? '保存中…' : '提交盲评'}</button></div>
    </form>}
  </main>;
}

export default function ExperimentWorkspace({ preferredKey, onOpenRun, draft, canCompareCreative, canComparePlanning, generationReady, submitting, onPrepareDraft, onGenerate }) {
  const [pairs, setPairs] = useState([]);
  const [videos, setVideos] = useState([]);
  const [leftId, setLeftId] = useState('');
  const [rightId, setRightId] = useState('');
  const [contentStudy, setContentStudy] = useState(false);
  const [selectionError, setSelectionError] = useState('');
  const resultHeading = useRef(null);
  const focusResult = useRef(false);
  const [selectedKey, setSelectedKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [report, setReport] = useState(null);
  const receiptInput = useRef(null);
  const [link, setLink] = useState('');
  const [hourlyRate, setHourlyRate] = useState('');
  const [bundleExtras, setBundleExtras] = useState([]);
  const [seed, setSeed] = useState('');
  const load = useCallback(async () => {
    try {
      const [results, library] = await Promise.all([jsonRequest('/api/experiments'), jsonRequest('/api/experiments/videos')]);
      setPairs(results.pairs);
      setVideos(library.videos);
      setError('');
      return true;
    }
    catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); const timer = window.setInterval(load, 4000); return () => window.clearInterval(timer); }, [load]);
  const pair = pairs.find((item) => item.key === selectedKey) || (preferredKey && pairs.find((item) => item.inputKey === preferredKey)) || pairs[0];
  const videosByProduct = new Map();
  for (const clip of videos) {
    if (!videosByProduct.has(clip.name)) videosByProduct.set(clip.name, []);
    videosByProduct.get(clip.name).push(clip);
  }
  const shared = pair?.method === 'shared-first-round';
  const content = pair?.method === 'content';
  const creative = ['creative', 'content'].includes(pair?.method);
  const manual = pair?.method === 'manual';
  const comparison = comparisonMethods[pair?.method];
  const [beforeTitle, afterTitle] = comparison?.titles || [];
  useEffect(() => {
    if (focusResult.current && pair?.key === selectedKey) {
      focusResult.current = false;
      resultHeading.current?.focus();
    }
  }, [pair?.key, selectedKey]);
  const bundleChoices = pairs.filter((item) => pair && item.method === pair.method && item.key !== pair.key);
  const included = bundleChoices.filter((item) => bundleExtras.includes(item.key));
  const rate = Number(hourlyRate);
  const cost = (seconds) => hourlyRate && Number.isFinite(rate) && rate >= 0 ? `¥${(rate * seconds / 3600).toFixed(3)}` : '—';
  function selectPair(key) {
    setSelectedKey(key);
    setBundleExtras([]);
    setLink('');
    setReport(null);
  }

  async function compareVideos(event) {
    event.preventDefault();
    setBusy('manual');
    setSelectionError('');
    try {
      const { key } = await jsonRequest('/api/experiments/manual', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [leftId, rightId], study: contentStudy }) });
      if (!(await load())) throw new Error('已保存对照组。成片暂时无法读取，请重试。');
      selectPair(key);
      if (key === pair?.key) resultHeading.current?.focus();
      else focusResult.current = true;
    } catch (failure) { setSelectionError(failure.message); }
    finally { setBusy(''); }
  }

  function downloadFile(payload, filename) {
    const url = URL.createObjectURL(payload);
    const file = document.createElement('a');
    file.href = url;
    file.download = filename;
    document.body.appendChild(file);
    file.click();
    file.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  async function exportReport() {
    setBusy('report');
    setReport(null);
    try {
      const { pairs: fresh } = await jsonRequest('/api/experiments', { cache: 'no-store' });
      const now = new Date();
      const data = experimentMarkdown(fresh, { now, hourlyRate });
      downloadFile(new Blob([data], { type: 'text/markdown;charset=utf-8' }), `${brandName}-实验报告-${now.toISOString().slice(0, 10)}.md`);
      setReport({ text: '已导出当前对照组、耗时与人工评分快照。' });
    } catch (error) { setReport({ text: error.message, failed: true }); }
    finally { setBusy(''); }
  }
  async function saveRecall(id, grading) {
    setBusy(id);
    try {
      await jsonRequest(`/api/experiments/recall/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grading }) });
      await load();
      setReport({ text: '复述判读已保存。' });
    } catch (failure) { setReport({ text: failure.message, failed: true }); }
    finally { setBusy(''); }
  }
  async function downloadOffline(endpoint, body) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || '离线包生成失败。');
    if (!response.headers.get('content-type')?.startsWith('text/html')) throw new Error('暂时无法生成离线盲评包。');
    const header = response.headers.get('content-disposition');
    const encodedName = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    downloadFile(await response.blob(), encodedName ? decodeURIComponent(encodedName) : `${brandName}-盲评.html`);
    setReport({ text: '离线盲评已下载。请为每位评审单独生成一份。评审用浏览器打开 HTML，完成后把评分文件发给你导入。' });
  }
  async function makeLink(format) {
    setBusy(format);
    setReport(null);
    try {
      if (format === 'bundle') await downloadOffline('/api/experiments/offline-bundle', { keys: [pair.key, ...included.map((item) => item.key)] });
      else if (format === 'offline') await downloadOffline(`/api/experiments/${pair.key}/blind`, { format });
      else {
        const session = await jsonRequest(`/api/experiments/${pair.key}/blind`, { method: 'POST' });
        setLink(`/blind/${session.id}`);
      }
    } catch (failure) { setReport({ text: failure.message, failed: true }); }
    finally { setBusy(''); }
  }
  async function openFirstRound() {
    setBusy('first-round');
    setReport(null);
    try {
      const { key } = await jsonRequest(`/api/experiments/${pair.key}/first-round`, { method: 'POST' });
      await load();
      selectPair(key);
    } catch (failure) { setReport({ text: failure.message, failed: true }); }
    finally { setBusy(''); }
  }
  async function importReceipts(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) return;
    setBusy('import');
    setReport(null);
    const imported = await Promise.all(files.map(async (file) => {
      try {
        if (file.size > 32 * 1024) throw new Error('评分文件过大。');
        let payload;
        try { payload = JSON.parse(await file.text()); }
        catch { throw new Error('文件不是有效的评分 JSON。'); }
        const receipts = unpackReviewReceipts(payload);
        const results = await Promise.allSettled(receipts.map((receipt) => jsonRequest('/api/experiments/votes/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(receipt) })));
        return { accepted: results.filter((result) => result.status === 'fulfilled').length, details: results.flatMap((result, i) => result.status === 'rejected' ? [`${file.name}${receipts.length > 1 ? `（第 ${i + 1} 组）` : ''}：${result.reason.message}`] : []) };
      } catch (error) { return { accepted: 0, details: [`${file.name}：${error.message}`] }; }
    }));
    const accepted = imported.reduce((total, file) => total + file.accepted, 0);
    const details = imported.flatMap((file) => file.details);
    setReport({ text: `已记录 ${accepted} 份评分。${details.length ? `有 ${details.length} 项未导入。` : ''}`, details, failed: !!details.length });
    await load();
    setBusy('');
  }
  async function openGeneration(jobId) {
    try { onOpenRun((await jsonRequest(`/api/jobs/${jobId}`)).job); }
    catch (failure) { setReport({ text: failure.message, failed: true }); }
  }

  return <main className="experiment-workspace">
    <header className="journey-heading studio-page-heading">
      <div><h1 tabIndex={-1}>实验对照</h1><p>比较两条成片，或邀请评审在隐藏版本信息的情况下打分。</p></div>
    </header>
    <StudioComparison/>
    {loading && <p className="batch-notice" role="status">正在读取对照成片…</p>}
    {error && <p className="warning-copy" role="alert">{error}</p>}
    {!loading && !error && <section className="experiment-select-videos" aria-labelledby="manual-compare-heading">
      <h3 id="manual-compare-heading">自选成片</h3>
      {videos.length < 2 ? <p>至少有两条完整成片才能对照。</p> : <form onSubmit={compareVideos}>
        {[['左侧成片', leftId, rightId, setLeftId], ['右侧成片', rightId, leftId, setRightId]].map(([label, value, otherId, setValue]) =>
          <label className="field-label" key={label}>{label}
            <select value={value} required disabled={Boolean(busy)} onChange={(event) => { setValue(event.target.value); setSelectionError(''); }}>
              <option value="" disabled>从已完成的成片中选择</option>
              {[...videosByProduct].map(([name, options]) => <optgroup key={name} label={name}>
                {options.map((clip) => <option key={clip.id} value={clip.id} disabled={clip.id === otherId}>{name} · {clipDetails(clip)}</option>)}
              </optgroup>)}
            </select>
          </label>
        )}
        <label className="narration-toggle"><input type="checkbox" checked={contentStudy} onChange={(event) => setContentStudy(event.target.checked)} />先测开场续看，再测卖点回忆</label>
        <GlassButton type="submit" disabled={Boolean(busy) || !leftId || !rightId}>{busy === 'manual' ? '正在载入…' : '对照播放'}</GlassButton>
      </form>}
      {selectionError && <p className="warning-copy" role="alert">{selectionError}</p>}
    </section>}
    {!loading && !error && !pair && <section className="experiment-empty">
      <h2>还没有保存的对照组</h2><p>可以选已有成片，或用下方的「创建对照实验」按同一分镜生成两条广告。</p>
    </section>}
    {pair && <>
      <div className="experiment-layout">
        <fieldset className="experiment-picker" disabled={Boolean(busy)}>
          <legend>选择成片对照组 <span>{pairs.length} 组</span></legend>
          <div className="experiment-picker-list">
            {pairs.map((item) => (
              <label className="experiment-choice" key={item.key}>
                <input type="radio" name="experiment-pair" value={item.key} checked={pair.key === item.key} onChange={() => selectPair(item.key)} />
                <span>
                  <strong>{item.name}</strong>
                  <span>{comparisonMethods[item.method].label}</span>
                  <small>{item.duration ? `${item.duration} 秒 · ` : ''}{runDate.format(new Date(item.createdAt))}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <section className="experiment-sample" aria-label="所选成片对照">
          <div className="experiment-question">
            <div className="experiment-sample-title">
              <h3 tabIndex={-1} ref={resultHeading}>{comparison.question}</h3>
              {pair.votes > 0 && <span>{pair.votes} 份盲评</span>}
            </div>
            {comparison.description && <p>{comparison.description}</p>}
            {pair.proposal && <p>选用创意 · {pair.proposal.title}</p>}
          </div>
          <SynchronizedComparison key={'videos-' + pair.key} before={pair.baseline.output} after={pair.audit.output}
            beforeLabel={pair.clips ? clipLabel(pair.clips[0]) : beforeTitle} afterLabel={pair.clips ? clipLabel(pair.clips[1]) : afterTitle} />
          <VisualComparison key={'metrics-' + pair.key} pair={pair} disabled={Boolean(busy)} onUpdate={load}
            titles={pair.clips ? pair.clips.map(clipLabel) : [beforeTitle, afterTitle]} />
          <div className="review-actions">
            <button className="button button-primary" disabled={Boolean(busy)} type="button" onClick={() => makeLink('offline')}><ArrowDownToLine size={16} />{busy === 'offline' ? '正在打包…' : '下载离线盲评包'}</button>
            <button className="button button-secondary" disabled={Boolean(busy)} type="button" onClick={() => makeLink('online')}><ScanEye size={16} />{busy === 'online' ? '准备中…' : '创建盲评链接'}</button>
            <button className="button button-secondary" disabled={Boolean(busy)} type="button" onClick={() => receiptInput.current?.click()}><FileUp size={16} />导入评分文件</button>
            <input ref={receiptInput} type="file" hidden multiple accept=".json,application/json" aria-label="选择离线盲评评分文件" onChange={importReceipts} />
          </div>
          <p className="experiment-help">每位评审需单独生成一份。能访问工作台时使用链接，否则发送离线包并导入对方的评分文件。</p>
          {link && <div className="experiment-link" role="status"><label className="field-label">单次盲评链接<input readOnly onFocus={(event) => event.target.select()} value={`${window.location.origin}${link}`} /></label><a className="button button-secondary" href={link} target="_blank" rel="noreferrer"><ArrowUpRight size={16} />打开盲评</a></div>}
          {report && <div role="status" className={`review-report${report.failed ? ' warning-copy' : ''}`}><p>{report.text}</p>{report.details?.length > 0 && <ul>{report.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>}</div>}
          {pair.firstRound && <div className="experiment-related">
            {['available', 'ready'].includes(pair.firstRound) && <>
              <p>想看重拍本身的效果？用这次质检任务的首轮原片和最终选片做对照。</p>
              <button className="button button-secondary" disabled={Boolean(busy)} type="button" onClick={openFirstRound}>{busy === 'first-round' ? '正在合成首轮版…' : pair.firstRound === 'ready' ? '打开首轮与质检选片对照' : '用已有素材合成首轮对照'}</button>
            </>}
            {pair.firstRound === 'unchanged' && <p>这次质检保留了全部首轮镜头，因此没有采用重拍镜头后的画面对照。</p>}
            {pair.firstRound === 'unavailable' && <p>这组缺少完整的首轮镜头，已有的两条成片仍可对比和送评。</p>}
          </div>}
        </section>
      </div>
      {manual ? <details className="review-bundle experiment-results" key={pair.key} open>
        <summary>评审结果（{pair.votes} 份）</summary>
        <p>{pair.votes ? `左侧成片 ${pair.winners.baseline} 票 · 右侧成片 ${pair.winners.audit} 票 · 无明显差别 ${pair.winners.tie} 票` : '收到评审后，这里会显示各版本的票数和备注。'}</p>
        {pair.notes.length > 0 && <ul>{pair.notes.map(({ preference, text }, index) => <li key={index}><strong>{({ baseline: beforeTitle, audit: afterTitle, tie: '无明显差别' })[preference]}</strong> · {text}</li>)}</ul>}
      </details> : <details className="review-bundle experiment-results" key={pair.key}>
        <summary>评分与实验数据{pair.votes ? `（${pair.votes} 份评分）` : ''}</summary>
        <p>{pair.votes ? `偏好票 · ${beforeTitle} ${pair.winners.baseline} · ${afterTitle} ${pair.winners.audit} · 无明显差别 ${pair.winners.tie}` : '收到盲评后，这里会显示评分和偏好票。'}</p>
        {!shared && <label className="field-label experiment-rate">GPU 折算单价（元/小时）<input type="number" min="0" step="0.1" placeholder="选填，用于估算生成成本" value={hourlyRate} onChange={(event) => setHourlyRate(event.target.value)} /></label>}
        <div className="comparison-grid">
          {[['baseline', beforeTitle], ['audit', afterTitle]].map(([mode, title]) => {
            const result = pair[mode];
            return <article key={mode} className="comparison-run">
              <div className="review-heading"><strong>{title}</strong>{result.needsReview && <span>含待复核镜头</span>}</div>
              <dl className="experiment-metrics">
                {creative ? <>
                  <div><dt>前 {pair.openingSeconds || 2} 秒愿意续看</dt><dd>{result.firstViews ? `${result.continueCount}/${result.firstViews}` : '待盲评'}</dd></div>
                  <div><dt>准确复述卖点</dt><dd>{result.recallGraded ? `${result.recallCorrect}/${result.recallGraded}` : '待判读'}</dd></div>
                  {!content && <div><dt>提案生成</dt><dd>{result.proposalSeconds == null ? '—' : `${displayed(result.proposalSeconds)} 秒`}</dd></div>}
                  <div><dt>分镜策划</dt><dd>{displayed(result.storyboardSeconds)} 秒</dd></div>
                  <div><dt>生成及交付</dt><dd>{displayed(result.afterPlanSeconds)} 秒</dd></div>
                  <div><dt>视频生成含返工</dt><dd>{displayed(result.wanSeconds)} 秒</dd></div>
                  <div><dt>返工重拍</dt><dd>{result.retries} 次 · {displayed(result.retrySeconds)} 秒</dd></div>
                  <div><dt>返工指令</dt><dd>{displayed(result.rewriteSeconds)} 秒</dd></div>
                  <div><dt>GPU 折算</dt><dd>{cost(result.wanSeconds)}</dd></div>
                </> : <>
                  {metrics.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{displayed(result.means[key])}</dd></div>)}
                  {!shared && <>
                    {pair.method === 'planning' && <div><dt>分镜策划</dt><dd>{displayed(result.planningSeconds)} 秒</dd></div>}
                    <div><dt>单任务耗时</dt><dd>{result.wallSeconds == null ? '未完整记录' : `${displayed(result.wallSeconds)} 秒`}</dd></div>
                    <div><dt>视频生成次数</dt><dd>{result.wanCalls} 次</dd></div>
                    <div><dt>视频生成耗时</dt><dd>{displayed(result.wanSeconds)} 秒</dd></div>
                    <div><dt>质检与返工指令</dt><dd>{result.plannerSeconds ? `${displayed(result.plannerSeconds)} 秒` : '—'}</dd></div>
                    <div><dt>配音与合成</dt><dd>{result.deliverySeconds == null ? '—' : `${displayed(result.deliverySeconds)} 秒`}</dd></div>
                    <div><dt>GPU 折算</dt><dd>{cost(result.wanSeconds)}</dd></div>
                    <div><dt>返工</dt><dd>{result.retries} 次</dd></div>
                  </>}
                </>}
              </dl>
            </article>;
          })}
        </div>
        {creative && pair.votes > 0 && <RecallGrading pair={pair} onSave={saveRecall} busy={Boolean(busy)} />}
        <div className="review-actions">
          <button className="button button-secondary" type="button" disabled={Boolean(busy)} onClick={exportReport}><FileText size={16} />{busy === 'report' ? '正在导出…' : '导出全部实验报告'}</button>
          {[[pair.baseline.jobId, beforeTitle], [pair.audit.jobId, afterTitle]].map(([id, title]) => id && <button key={id} className="text-button" type="button" onClick={() => openGeneration(id)}>查看「{title}」的生成过程</button>)}
        </div>
        {!shared && <p>GPU 折算按视频生成调用耗时和填写的单价估计，含等待及传输。</p>}
      </details>}
    </>}
    <details className="review-bundle experiment-create" open={!pair && !loading ? true : undefined}>
      <summary>创建对照实验</summary>
      {draft ? <form className="journey-form" onSubmit={(event) => {
        event.preventDefault();
        const mode = event.nativeEvent.submitter?.value || 'compare';
        if (mode === 'compare' || (mode === 'creative-compare' && canCompareCreative) || (mode === 'planning-compare' && canComparePlanning)) void onGenerate(mode, seed);
      }}>
        <p>使用当前分镜生成两条成片 · {draft.name} · {draft.duration} 秒 · {outputFormats[draft.outputFormat].label}</p>
        <label className="field-label">随机种子（选填）<input type="number" min="1" max="2147483646" step="1" placeholder="留空则自动生成，两条成片共用" value={seed} onChange={(event) => setSeed(event.target.value)} /></label>
        <div className="journey-actions">
          <button className="button button-primary" type="submit" value="compare" disabled={submitting || !generationReady}>{submitting ? '正在提交…' : '对比直接生成与自动质检'}</button>
          <button className="button button-secondary" type="submit" value="planning-compare" disabled={!canComparePlanning || submitting || !generationReady}>对比 H3 模板分镜与 GPT 策划</button>
          <button className="button button-secondary" type="submit" value="creative-compare" disabled={!canCompareCreative || submitting || !generationReady}>对比直接做分镜与先选创意</button>
        </div>
        {!canCompareCreative && <small>创意对照需要先选定创意，并使用 8 秒 H3 分镜。所有动态镜头须使用同一张商品参考图。</small>}
        {!generationReady && <small role="status">生成服务未就绪或已有任务正在制作。</small>}
      </form> : <button className="button button-secondary" type="button" onClick={onPrepareDraft}>先准备一份分镜</button>}
    </details>
    {bundleChoices.length > 0 && <details className="review-bundle"><summary>合并多组离线盲评</summary>
      <p>{pair.name} · {comparison.label}。可再选 {maxReviewGroups - 1} 组。</p>
      <fieldset disabled={Boolean(busy)} aria-label="添加对照组">{bundleChoices.map((item) => {
        const checked = bundleExtras.includes(item.key);
        return <label key={item.key}><input type="checkbox" checked={checked} disabled={!checked && included.length >= maxReviewGroups - 1} onChange={() => setBundleExtras((keys) => checked ? keys.filter((key) => key !== item.key) : [...keys, item.key])} /><span>{item.name} · {item.duration || '—'} 秒 · {runDate.format(new Date(item.createdAt))} · Seed {item.seed}</span></label>;
      })}</fieldset>
      <button type="button" className="button button-secondary" disabled={Boolean(busy) || !included.length} onClick={() => makeLink('bundle')}><ArrowDownToLine size={16} />{busy === 'bundle' ? '正在打包…' : `下载合并盲评包${included.length ? `（${included.length + 1} 组）` : ''}`}</button>
    </details>}
  </main>;
}
