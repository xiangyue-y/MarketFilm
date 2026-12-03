import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BatchWorkspace from './BatchWorkspace.jsx';
import JobHistory from './JobHistory.jsx';
import ImageWorkspace from './ImageWorkspace.jsx';
import ProcessWorkspace from './ProcessWorkspace.jsx';
import { frameStyle, imageAsset, StatusDot } from './ui.jsx';
import { brandName, brandSubtitle } from '../protocol/brand.mjs';
import { defaultOutputFormat, outputFormats, primaryFormat } from '../protocol/presentation.mjs';
import { adDurations, defaultAdDuration, defaultProduct, isActionCut, isBrandFilm, narrationDelivery, productReferencePrompt, productTones, storyboardToScenes } from '../protocol/storyboard.mjs';
import { VoicePreview } from './NarrationStudio.jsx';
import { CreativePicker, ExportPage, FinishPage, NarrationPage, PageBack, ResultPage, ShotComparisonPage, ShotEditPage } from './JourneyPages.jsx';
import ExperimentWorkspace, { BlindReview } from './ExperimentWorkspace.jsx';
import { DraftEditor, DraftFrame } from './VideoWorkspace.jsx';
import {
  ArrowRight,
  CircleAlert,
  ChevronDown,
  History,
  ImagePlus,
  Images,
  LoaderCircle,
  RefreshCw,
  ScanEye,
  Sparkles,
  X,
} from 'lucide-react';

const emptyReferenceProduct = {
  name: '', audience: '', benefit: '', callToAction: '', tone: productTones[0],
  creativeGoal: '', hook: '', prompt: productReferencePrompt,
};

function App() {
  const [product, setProduct] = useState(defaultProduct);
  const [storyboard, setStoryboard] = useState(null);
  const [creativeProposals, setCreativeProposals] = useState([]);
  const [proposalMs, setProposalMs] = useState(null);
  const [selectedProposal, setSelectedProposal] = useState(null);
  const [activeScene, setActiveScene] = useState('hero');
  const [referenceUrl, setReferenceUrl] = useState(imageAsset);
  const [referenceAsset, setReferenceAsset] = useState(null);
  const [referenceState, setReferenceState] = useState(null);
  const referenceRequest = useRef(null);
  const [uploadingDetail, setUploadingDetail] = useState(false);
  const [libraryAssets, setLibraryAssets] = useState([]);
  const [serverStatus, setServerStatus] = useState(null);
  const [job, setJob] = useState(null);
  const [historyJobs, setHistoryJobs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState('assets');
  const [plannedGoal, setPlannedGoal] = useState(null);
  const [voiceVersionId, setVoiceVersionId] = useState('');
  const [listBack, setListBack] = useState('brief');
  const [runFrom, setRunFrom] = useState(null);
  const [focusedShot, setFocusedShot] = useState(null);
  const [revisionFeedback, setRevisionFeedback] = useState('');
  const [finishFormat, setFinishFormat] = useState(null);
  const [resultTime, setResultTime] = useState(0);
  const menu = useRef(null);
  const shell = useRef(null);
  const firstScreen = useRef(true);
  const [notice, setNotice] = useState('');
  const [historyState, setHistoryState] = useState('loading');
  const [historyView, setHistoryView] = useState({ filter: 'all', expanded: false });
  const [reconnecting, setReconnecting] = useState(false);
  const [strategy, setStrategy] = useState('daily');
  const [duration, setDuration] = useState(`${defaultAdDuration} 秒`);
  const [outputFormat, setOutputFormat] = useState(defaultOutputFormat);
  const [narrationEnabled, setNarrationEnabled] = useState(true);
  const [planInfo, setPlanInfo] = useState({ source: 'template', reason: '' });
  const fileInput = useRef(null);
  const detailFileInput = useRef(null);
  const zoomDialog = useRef(null);
  const [zoomFrame, setZoomFrame] = useState(null);

  const scenes = useMemo(() => storyboard ? storyboardToScenes(storyboard) : [], [storyboard]);
  const activeSceneData = scenes.find((scene) => scene.id === activeScene) || scenes[1];
  const activeSceneTiming = storyboard?.shots.find((shot) => shot.id === activeScene);
  const actionCut = isActionCut(storyboard);
  const videoModel = serverStatus?.videoModel;
  const usesProductReference = videoModel === 'MiniMax H3 Ref2VA';
  const requiresStartImage = videoModel === 'Wan 2.2 I2V A14B FP8';
  const detailRef = storyboard?.shots.find((shot) => shot.id === 'detail')?.reference_asset_id;
  const detailMode = storyboard?.shots.find((shot) => shot.id === 'detail')?.reference_mode;
  const sceneMode = activeScene === 'cta' ? detailMode : activeSceneTiming?.reference_mode;
  const sceneReferenceUrl = sceneMode === 'scene' ? null : actionCut && detailRef && activeScene !== 'hero' ? `/api/assets/${detailRef}/image` : referenceUrl;
  const busy = ['queued', 'preparing', 'generating', 'reviewing', 'revising', 'composing'].includes(job?.status);
  const voiceVersion = job?.narrationVersions?.find((item) => item.id === voiceVersionId);
  const goal = (product.creativeGoal || '').trim();
  const presetGoal = referenceAsset ? referenceState?.presetGoal : defaultProduct.creativeGoal;
  const draftCurrent = Boolean(storyboard) && goal === plannedGoal;
  const preparingReference = ['uploading', 'reading'].includes(referenceState?.phase);
  const canPlan = !loading && !submitting && !preparingReference && Boolean(product.name.trim() && product.benefit.trim());
  const inJourney = ['assets', 'brief', 'proposals', 'storyboard', 'result'].includes(workspaceTab);
  const inJobDetail = ['process', 'revise', 'compare-shot', 'narration', 'export', 'finish'].includes(workspaceTab);
  const inLibrary = ['history', 'batch', 'experiments'].includes(workspaceTab);
  const getStatus = useCallback(async () => {
    try {
      const response = await fetch('/api/status');
      if (!response.ok) throw new Error('服务状态不可用');
      setServerStatus(await response.json());
    } catch {
      setServerStatus({ service: { status: 'error', message: '无法连接工作台服务，请刷新后重试。' } });
    }
  }, []);

  useEffect(() => {
    getStatus();
    const timer = window.setInterval(getStatus, 4000);
    return () => window.clearInterval(timer);
  }, [getStatus]);

  const getHistory = useCallback(async () => {
    try {
      const response = await fetch('/api/jobs');
      if (!response.ok) throw new Error('无法获取运行记录');
      setHistoryJobs((await response.json()).jobs || []);
      setHistoryState('ready');
    } catch { setHistoryState('error'); }
  }, []);

  const getAssets = useCallback(async () => {
    try {
      const result = await fetch('/api/assets');
      if (result.ok) setLibraryAssets((await result.json()).assets || []);
    } catch { /* A library error does not block uploading a reference file. */ }
  }, []);
  useEffect(() => { if (['assets', 'brief'].includes(workspaceTab)) void getAssets(); }, [workspaceTab, getAssets]);

  useEffect(() => {
    getHistory();
    const timer = window.setInterval(getHistory, 4000);
    return () => window.clearInterval(timer);
  }, [getHistory]);

  useEffect(() => {
    if (!job?.id || !busy) return undefined;
    if (window.EventSource) {
      const stream = new EventSource(`/api/jobs/${job.id}/events`);
      const updateJobFromEvent = (event) => {
        try {
          const nextJob = JSON.parse(event.data);
          if (nextJob.id !== job.id) return;
          setJob(nextJob);
          setHistoryJobs((current) => current.map((item) => item.id === nextJob.id ? nextJob : item));
        } catch {
          setNotice('生成进度数据读取失败');
        }
      };
      stream.addEventListener('snapshot', updateJobFromEvent);
      stream.addEventListener('update', updateJobFromEvent);
      stream.onopen = () => setNotice('');
      return () => stream.close();
    }

    let stopped = false;
    const poll = async () => {
      try {
        const response = await fetch(`/api/jobs/${job.id}`);
        if (!response.ok) return;
        const body = await response.json();
        if (!stopped) setJob(body.job);
      } catch {
        // The next poll retries a brief connection failure.
      }
    };
    void poll();
    const timer = window.setInterval(poll, 1800);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [job?.id, busy]);

  useEffect(() => {
    if (job?.status === 'completed') void getStatus();
  }, [job?.id, job?.status, getStatus]);

  useEffect(() => () => {
    if (referenceUrl.startsWith('blob:')) URL.revokeObjectURL(referenceUrl);
  }, [referenceUrl]);
  useEffect(() => () => referenceRequest.current?.controller.abort(), []);

  function setProductField(field, value) {
    setProduct((current) => ({ ...current, [field]: value }));
  }

  function updateShot(shotId, field, value) {
    setStoryboard((current) => ({ ...current, shots: current.shots.map((shot) => shot.id === shotId ? { ...shot, [field]: value } : shot) }));
  }

  function updatePrompt(shotId, value) {
    if (shotId === 'hero') setProductField('prompt', value);
    updateShot(shotId, 'visual_prompt', value);
  }

  async function regeneratePlan(nextDuration = duration, nextStrategy = strategy, proposal = selectedProposal) {
    setLoading(true);
    setNotice('');
    try {
      const seconds = Number.parseInt(nextDuration, 10);
      const response = await fetch('/api/plan', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product, strategy: nextStrategy, duration: seconds, outputFormat, assetId: referenceAsset?.id, proposal, goalIsPreset: goal === presetGoal }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '策划失败');
      setDuration(nextDuration);
      setStrategy(nextStrategy);
      if (isActionCut(result.storyboard) && detailRef) {
        const detail = result.storyboard.shots.find((shot) => shot.id === 'detail');
        if (!detail.reference_mode) detail.reference_asset_id = detailRef;
      }
      setStoryboard(result.storyboard);
      setSelectedProposal(result.selectedProposal);
      const primaryPrompt = result.storyboard.shots.find((shot) => shot.kind === 'wan')?.visual_prompt || product.prompt;
      setProduct((current) => ({ ...current, prompt: primaryPrompt, hook: result.storyboard.shots[0].copy }));
      setPlanInfo({ source: result.source, model: result.model, planId: result.planId, reason: result.reason || '', elapsedMs: result.elapsedMs });
      setActiveScene(result.storyboard.shots[0].id);
      const acceptedGoal = goal ? result.storyboard.campaign.objective : '';
      setPlannedGoal(acceptedGoal);
      if (goal !== acceptedGoal) setProductField('creativeGoal', acceptedGoal);
      navigate('storyboard');
    } catch (error) {
      setNotice(error.message || '创意脚本生成失败，请重试');
    } finally {
      setLoading(false);
    }
  }

  async function generateCreativeProposals() {
    if (!canPlan) return;
    setLoading(true);
    setNotice('');
    try {
      const response = await fetch('/api/creative-proposals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ product, duration: Number.parseInt(duration, 10), outputFormat, assetId: referenceAsset?.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '创意提案生成失败');
      setCreativeProposals(result.proposals);
      setProposalMs(result.elapsedMs);
      setSelectedProposal(null);
      setStoryboard(null);
      navigate('proposals');
    } catch (error) {
      setNotice(error.message || '创意提案生成失败，请重试');
    } finally {
      setLoading(false);
    }
  }

  function chooseProposal(proposal) {
    void regeneratePlan(duration, strategy, proposal);
  }

  async function submitGeneration(mode = 'audit', seed) {
    if (busy || loading || submitting || uploadingDetail || !draftCurrent || !canGenerate) return;
    setSubmitting(true);
    setNotice('');
    try {
      const form = new FormData();
      form.append('product', JSON.stringify(product));
      form.append('storyboard', JSON.stringify({ ...storyboard, shots: storyboard.shots.map((shot) => ({ ...shot, voiceover: shot.voiceover?.trim() })) }));
      form.append('mode', mode);
      form.append('outputFormat', outputFormat);
      if (planInfo.planId) form.append('planId', planInfo.planId);
      if (mode === 'creative-compare') {
        form.append('proposal', JSON.stringify(selectedProposal));
        form.append('strategy', strategy);
        form.append('proposalMs', String(proposalMs));
        form.append('storyboardMs', String(planInfo.elapsedMs));
      }
      if (seed) form.append('seed', String(seed));
      form.append('narration', String(narrationEnabled));
      if (referenceAsset) form.append('assetId', referenceAsset.id);
      const response = await fetch('/api/generate', { method: 'POST', body: form });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '无法创建生成任务');
      openRun(body.job, mode === 'audit' ? null : 'experiments');
      void getHistory();
    } catch (error) {
      setNotice(error.message || '提交失败');
      await getStatus();
    } finally {
      setSubmitting(false);
    }
  }

  function handleImage(file) {
    if (!file) return;
    if (file.type && !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setNotice('请上传 JPG、PNG 或 WebP 图片');
      return;
    }
    if (file.size > 18 * 1024 * 1024) {
      setNotice('图片需要小于 18 MB');
      return;
    }
    void changeReference(null, file);
  }

  async function changeReference(asset, file) {
    referenceRequest.current?.controller.abort();
    const request = { controller: new AbortController(), edited: new Set() };
    referenceRequest.current = request;
    const { signal } = request.controller;
    setNotice('');
    setStoryboard(null);
    setPlannedGoal(null);
    setSelectedProposal(null);
    setCreativeProposals([]);
    setProposalMs(null);
    const sameProduct = asset && referenceAsset &&
      (asset.generation?.rootId || asset.id) === (referenceAsset.generation?.rootId || referenceAsset.id);
    if (!sameProduct) setProduct(asset || file ? emptyReferenceProduct : defaultProduct);
    setReferenceAsset(asset);
    setReferenceUrl(file ? URL.createObjectURL(file) : asset?.url || imageAsset);
    setReferenceState(null);
    if (file) {
      setReferenceState({ phase: 'uploading', message: '正在保存参考图…' });
      try {
        asset = await saveReference(file, signal);
      } catch (error) {
        if (signal.aborted) return;
        setReferenceUrl(imageAsset);
        setProduct(defaultProduct);
        setReferenceState({ phase: 'error', message: error.message || '图片上传失败，请重新选择。' });
        return;
      }
      if (signal.aborted) return;
      setReferenceAsset(asset);
      setReferenceUrl(asset.url);
    }
    if (asset && (!sameProduct || !product.name.trim() || !product.benefit.trim())) await readReferenceBrief(asset, request);
  }

  async function readReferenceBrief(asset, request = referenceRequest.current) {
    const { signal } = request.controller;
    setReferenceState({ phase: 'reading', message: '正在为这张图准备广告预设…' });
    try {
      const response = await fetch(`/api/assets/${asset.id}/brief`, { method: 'POST', signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || '暂时无法获取广告预设。');
      if (signal.aborted) return;
      setProduct((current) => {
        if (signal.aborted) return current;
        const suggested = Object.entries(result.product).filter(([field]) => !request.edited.has(field));
        return { ...current, ...Object.fromEntries(suggested) };
      });
      setReferenceState({
        phase: 'ready',
        presetGoal: result.product.creativeGoal,
        message: result.source === 'history' ? '已带入这张图上次使用的商品资料。' : '已按图片填写广告预设，可直接使用或修改。',
      });
    } catch (error) {
      if (!signal.aborted) setReferenceState({ phase: 'error', message: error.message || '暂时无法获取广告预设。' });
    }
  }

  async function saveReference(file, signal) {
    const form = new FormData();
    form.append('reference', file);
    const response = await fetch('/api/assets', { method: 'POST', body: form, signal });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '无法保存参考图。');
    setLibraryAssets((current) => [result.asset, ...current.filter((asset) => asset.id !== result.asset.id)]);
    return result.asset;
  }

  async function uploadDetailReference(file) {
    if (!file || uploadingDetail) return;
    setUploadingDetail(true);
    setNotice('');
    try {
      const asset = await saveReference(file);
      updateShot('detail', 'reference_asset_id', asset.id);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setUploadingDetail(false);
    }
  }

  function openZoom(url, label) {
    setZoomFrame({ url, label });
    zoomDialog.current?.showModal();
  }

  function navigate(page, shotId = null, time, feedback = '') {
    if (page === 'finish') setFinishFormat(null);
    menu.current?.removeAttribute('open');
    setNotice('');
    setFocusedShot(shotId);
    setRevisionFeedback(feedback);
    if (time != null) setResultTime(time);
    setWorkspaceTab(page);
  }

  useEffect(() => {
    if (firstScreen.current) { firstScreen.current = false; return; }
    const next = shell.current?.querySelector('.journey-heading h1, main:not([hidden]) h1, main:not([hidden]) h2');
    if (next) { next.tabIndex = -1; next.focus({ preventScroll: true }); }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [workspaceTab]);

  function openLibrary(page) {
    if (!inLibrary) setListBack(inJobDetail ? 'result' : workspaceTab);
    navigate(page);
  }

  function openRun(run, origin = inLibrary ? workspaceTab : null) {
    setJob(run);
    setResultTime(0);
    setVoiceVersionId('');
    setRunFrom(origin);
    navigate('result');
  }

  async function openSource() {
    const revision = job?.userRevision || job?.shotSelection;
    const id = revision?.sourceJobId;
    try {
      const response = await fetch(`/api/jobs/${id}`);
      if (!response.ok) throw new Error('原版成片暂时无法打开。');
      const { job: source } = await response.json();
      openRun(source, runFrom);
      const voice = source.narrationVersions?.find((item) => item.outputs?.[primaryFormat(source)]?.videoUrl === revision.sourceOutput?.videoUrl);
      setVoiceVersionId(voice?.id || '');
    } catch (error) { setNotice(error.message); }
  }

  function invalidateDraft() {
    setPlannedGoal(null);
    setSelectedProposal(null);
    setCreativeProposals([]);
  }

  function updateBriefField(field, value) {
    referenceRequest.current?.edited.add(field);
    invalidateDraft();
    setProductField(field, value);
  }

  function updateActiveJob(next) {
    setJob((current) => current?.id === next.id ? next : current);
    void getHistory();
  }

  const videoService = serverStatus?.service;
  const modelReady = videoService?.status === 'ready';
  const modelError = videoService?.status === 'error';
  const plannerReady = serverStatus?.planner?.status === 'ready';
  const canGenerate = modelReady && plannerReady;
  const canCompareCreative = actionCut && usesProductReference && selectedProposal && plannerReady &&
    storyboard.shots.every((shot) => !shot.reference_mode && !shot.reference_asset_id);

  return (
    <div className="app-shell" ref={shell}>
      <header className="topbar">
        <div className="topbar-inner">
          <button className="brand-lockup journey-brand" type="button" aria-label={`${brandName}首页`} onClick={() => navigate('brief')}>
            <img className="brand-mark" src="/xuzhen-icon.png" alt="" width="40" height="40" />
            <span className="brand-copy"><strong className="brand-name">{brandName}</strong><span className="brand-subtitle">{brandSubtitle}</span></span>
          </button>
          <nav className="journey-nav" aria-label="主导航">
            <button className="text-button" type="button" aria-current={inJourney || inJobDetail ? 'page' : undefined} onClick={() => navigate('assets')}>广告制作</button>
            <button className="text-button" type="button" aria-current={workspaceTab === 'history' ? 'page' : undefined} onClick={() => openLibrary('history')}><History size={16} />运行记录</button>
            <details ref={menu} className="journey-menu"><summary>更多<ChevronDown size={15} /></summary><div><button className="text-button" type="button" onClick={() => openLibrary('batch')}><Images size={16} />批量制作</button><button className="text-button" type="button" onClick={() => openLibrary('experiments')}><ScanEye size={16} />实验对照</button></div></details>
          </nav>
        </div>
      </header>

      {inJourney && <nav className="journey-steps" aria-label="广告制作步骤">
        {[['assets', '准备素材'], ['brief', '填写需求'], ['proposals', '选创意'], ['storyboard', '确认分镜'], ['result', '成片']].map(([page, label], index) => <button key={page} type="button" aria-current={workspaceTab === page ? 'step' : undefined} disabled={loading || submitting || (page === 'proposals' && !creativeProposals.length) || (page === 'storyboard' && !draftCurrent) || (page === 'result' && !job)} onClick={() => navigate(page)}><span>{index + 1}</span>{label}</button>)}
      </nav>}
      {inJobDetail && <PageBack onClick={() => navigate('result')}>{busy ? '返回制作进度' : '返回成片'}</PageBack>}
      {inLibrary && <PageBack onClick={() => navigate(listBack)}>{listBack === 'result' ? '返回成片' : listBack === 'storyboard' ? '返回分镜' : '返回广告制作'}</PageBack>}
      {workspaceTab === 'result' && runFrom && <PageBack onClick={() => navigate(runFrom)}>{runFrom === 'batch' ? '返回批量制作' : runFrom === 'experiments' ? '返回实验对照' : '返回运行记录'}</PageBack>}
      {notice && workspaceTab !== 'process' && <div className="journey-alert" role="alert"><CircleAlert size={17} />{notice}</div>}

      {workspaceTab === 'assets' && <ImageWorkspace assets={libraryAssets} reference={referenceAsset} sampleUrl={imageAsset} outputFormat={outputFormat}
        onUpload={saveReference} onAssetsChanged={getAssets} onUse={(asset) => {
          if ((asset?.id || null) !== (referenceAsset?.id || null)) void changeReference(asset);
          navigate('brief');
        }} />}

      {workspaceTab === 'brief' && <main className="journey-page journey-brief">
        <form className="journey-card journey-form" onSubmit={(event) => { event.preventDefault(); void generateCreativeProposals(); }}>
          <div><h1 tabIndex={-1}>这条广告想拍什么？</h1><p>选一张商品图自动填写预设，再挑一个创意做成分镜。</p></div>
          <label className="field-label journey-goal">广告目标 <small>可以用中文描述 · 选填</small>
            <textarea name="creativeGoal" value={product.creativeGoal || ''} maxLength={120} rows={3} disabled={loading} onChange={(event) => updateBriefField('creativeGoal', event.target.value)} placeholder="例如：拍给上班族。固定机位拍一只手把随行杯从桌上提起，杯子始终完整入镜。" />
          </label>
          <fieldset className="journey-fields" disabled={loading}>
            <legend>商品资料</legend>
            <label className="field-label">商品名称
              <input value={product.name} maxLength={32} onChange={(event) => updateBriefField('name', event.target.value)} />
            </label>
            <label className="field-label">目标受众
              <input value={product.audience} maxLength={36} onChange={(event) => updateBriefField('audience', event.target.value)} />
            </label>
            <label className="field-label">核心卖点
              <textarea value={product.benefit} rows={2} maxLength={90} onChange={(event) => updateBriefField('benefit', event.target.value)} />
            </label>
            <div className="field-row">
              <label className="field-label">视频时长
                <select value={duration} onChange={(event) => { setDuration(event.target.value); invalidateDraft(); }} disabled={loading}>
                  {adDurations.map((seconds) => <option key={seconds}>{seconds} 秒</option>)}
                </select>
              </label>
              <label className="field-label">画幅比例
                <select value={outputFormat} onChange={(event) => { setOutputFormat(event.target.value); invalidateDraft(); }} disabled={loading}>
                  {Object.entries(outputFormats).map(([ratio, { label }]) => <option key={ratio} value={ratio}>{label}</option>)}
                </select>
              </label>
            </div>
            <label className="field-label">画面风格
              <select value={product.tone} onChange={(event) => updateBriefField('tone', event.target.value)}>
                {productTones.map((tone) => <option key={tone}>{tone}</option>)}
              </select>
            </label>
            <label className="field-label">行动引导
              <input value={product.callToAction} maxLength={32} onChange={(event) => updateBriefField('callToAction', event.target.value)} />
            </label>
          </fieldset>
          <div className="journey-actions">
            <button className="button button-primary" disabled={!canPlan} type="submit">{loading ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}{loading ? '正在策划…' : '生成 3 个创意'}{!loading && <ArrowRight size={16} />}</button>
            <button className="button button-secondary" type="button" disabled={!canPlan} onClick={() => void regeneratePlan(duration, strategy, null)}>直接生成分镜</button>
          </div>
        </form>
        <aside className="journey-card journey-asset">
          <div><h2>商品参考图</h2><p>选一张能看清商品外观的照片，也可以先用示例图试做。</p></div>
          <button className="reference-upload" type="button" disabled={loading || submitting} onClick={() => fileInput.current?.click()} aria-label="更换商品参考图">
            <img src={referenceUrl} alt="商品参考图" />
            <span className="image-edit"><ImagePlus size={16} /> 更换图片</span>
          </button>
          <input ref={fileInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { handleImage(event.target.files?.[0]); event.target.value = ''; }} />
          <div className="upload-hint"><span>商品参考图</span><span>PNG / JPG / WebP</span></div>
          <button className="button button-secondary" type="button" disabled={loading || submitting} onClick={() => navigate('assets')}>制作或修改参考图</button>
          <label className="field-label reference-library">已保存的参考图
            <select disabled={loading || submitting} value={referenceAsset?.id || (referenceState?.phase === 'uploading' ? 'upload' : '')} onChange={(event) => {
              const asset = libraryAssets.find((item) => item.id === event.target.value);
              void changeReference(asset || null);
            }}>
              <option value="">示例图 · 北屿随行杯</option>
              {referenceState?.phase === 'uploading' && <option disabled value="upload">正在上传新图…</option>}
              {libraryAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.label}</option>)}
            </select>
          </label>
          {referenceState && <div className="reference-feedback">
            <p className={referenceState.phase === 'error' ? 'warning-copy' : ''} role="status">{referenceState.message}</p>
            {referenceState.phase === 'error' && referenceAsset && <button className="text-button" type="button" disabled={loading} onClick={() => void readReferenceBrief(referenceAsset)}>重试识图</button>}
          </div>}

        </aside>
      </main>}

      {workspaceTab === 'proposals' && <CreativePicker proposals={creativeProposals} selected={selectedProposal} loading={loading}
        product={product} duration={duration} outputFormat={outputFormat} referenceUrl={referenceUrl} onChoose={chooseProposal} onRefresh={generateCreativeProposals} />}

      {workspaceTab === 'storyboard' && activeSceneData && <>
        <div className="journey-page journey-heading editor-heading">
          <div><h1 tabIndex={-1}>确认分镜</h1><p>{duration} · {outputFormats[outputFormat].label}</p>{(storyboard.campaign.story_turn || selectedProposal || goal) && <p>{storyboard.campaign.story_turn || selectedProposal?.title || goal}</p>}</div>
          <div className="journey-actions">
            <label className="narration-toggle editor-narration"><input type="checkbox" checked={narrationEnabled} onChange={(event) => setNarrationEnabled(event.target.checked)} />生成旁白与字幕</label>
            <button className="button button-primary" type="button" onClick={() => void submitGeneration()} disabled={busy || loading || submitting || uploadingDetail || !canGenerate || !draftCurrent}>{submitting ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}{busy ? '有任务正在生成' : submitting ? '正在提交…' : '生成广告视频'}</button>
          </div>
        </div>
        {!canGenerate && <div className="journey-alert" role="status"><CircleAlert size={17} />{modelReady && !plannerReady ? serverStatus?.planner?.message || '正在连接 GPT 质检服务…' : videoService?.message || '正在连接视频生成服务…'}{(modelError || (modelReady && !plannerReady)) && <button type="button" className="text-button" disabled={reconnecting} onClick={async () => { setReconnecting(true); try { await fetch('/api/reconnect', { method: 'POST' }); await getStatus(); } catch { setNotice('连接失败，请稍后重试。'); } finally { setReconnecting(false); } }}>{reconnecting ? '连接中…' : '重试连接'}</button>}</div>}
        <main className="journey-page journey-storyboard">
          <DraftEditor key={planInfo.elapsedMs ?? duration} shots={storyboard.shots} scene={activeSceneData} product={product} outputFormat={outputFormat} referenceUrl={sceneReferenceUrl}
            onSelect={setActiveScene} onEditCopy={(value) => updateShot(activeSceneData.id, 'copy', value)} onExpand={openZoom}
            frameSourceId={(activeScene === 'detail' && detailRef) || referenceAsset?.id || 'sample'}
            onConfirmFrame={usesProductReference ? (id) => updateShot(activeScene, 'start_frame_asset_id', id || undefined) : undefined}
            showTitle={!storyboard.campaign.story_turn || activeSceneData.kind === 'text'} />
        <aside className="sidebar-panel storyboard-panel">
          <div className="panel-heading storyboard-heading">
            <h2>{activeSceneData.label}</h2>
            <span className="inspector-time">{activeSceneData.time}</span>
          </div>

          <div className="active-scene-editor">
            {isBrandFilm(storyboard) && activeSceneData.kind === 'wan' && <div className="story-beat-summary">
              <strong>策划节拍</strong>
              <p>{activeSceneData.purpose}</p>
            </div>}
            {storyboard.campaign.story_turn && (activeScene === 'detail' || (isBrandFilm(storyboard) && activeScene === 'hero')) && <label className="field-label">与上一镜的衔接
              <select value={activeSceneTiming?.camera_transition || 'match'} onChange={(event) => updateShot(activeScene, 'camera_transition', event.target.value)}>
                <option value="cut">{isBrandFilm(storyboard) && !activeSceneTiming?.start_frame_asset_id ? '切换机位 · 参考上一镜外观' : '切换机位'}</option>
                <option value="match">延续机位</option>
              </select>
            </label>}
            {actionCut && activeSceneData.kind === 'wan' && <label className="field-label">镜头素材
              <select value={sceneMode || 'reference'} disabled={uploadingDetail} onChange={(event) => {
                const reference_mode = event.target.value === 'scene' ? 'scene' : undefined;
                setStoryboard((current) => ({ ...current, shots: current.shots.map((shot) => shot.id === activeScene ? { ...shot, reference_mode, reference_asset_id: reference_mode ? undefined : shot.reference_asset_id } : shot) }));
              }}>
                <option value="reference">{usesProductReference ? '参考商品外观' : '用参考图起拍'}</option>
                {!requiresStartImage && <option value="scene">从场景描述生成</option>}
              </select>
            </label>}
            {actionCut && activeScene === 'detail' && !sceneMode && <>
              <label className="field-label">特写参考图<select value={detailRef || ''} disabled={uploadingDetail} onChange={(event) => updateShot('detail', 'reference_asset_id', event.target.value || undefined)}>
                <option value="">沿用商品参考图</option>
                {libraryAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.label}</option>)}
              </select></label>
              <button className="button button-secondary" type="button" disabled={uploadingDetail} onClick={() => detailFileInput.current?.click()}><ImagePlus size={16} />{uploadingDetail ? '正在上传…' : '上传特写图'}</button>
              <input ref={detailFileInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void uploadDetailReference(event.target.files?.[0]); event.target.value = ''; }} />
            </>}
            {activeSceneData.kind === 'wan' ? (
              <><label className="editor-header" htmlFor="shot-editor">画面指令（英文）</label><textarea id="shot-editor" className="prompt-editor" rows={4} value={activeSceneData.detail} onChange={(event) => updatePrompt(activeScene, event.target.value)} /></>
            ) : null}
            {storyboard.campaign.story_turn && activeSceneData.kind === 'wan' && <label className="field-label">现场声（英文）
              <textarea className="prompt-editor" rows={2} maxLength={240} value={activeSceneTiming?.sound_prompt || ''} onChange={(event) => updateShot(activeScene, 'sound_prompt', event.target.value || undefined)} placeholder="例如脚步、拉链或风声，留空则不生成此镜现场声" />
            </label>}
            <label className="editor-header" htmlFor="voiceover-editor">旁白与字幕</label>
            <textarea id="voiceover-editor" className="prompt-editor" rows={3} maxLength={120} value={activeSceneData?.voiceover || ''} onChange={(event) => updateShot(activeScene, 'voiceover', event.target.value)} placeholder="填写本镜头要朗读并显示的内容" />
            {activeSceneData && <VoicePreview key={activeScene} text={activeSceneData.voiceover ?? activeSceneData.text} duration={activeSceneTiming ? activeSceneTiming.end_seconds - activeSceneTiming.start_seconds : 0} voice={serverStatus?.narration?.voice} delivery={narrationDelivery(storyboard.shots.indexOf(activeSceneTiming), storyboard.shots.length)} disabled={!serverStatus?.narration?.available} />}
          </div>
          <details className="editor-settings">
            <summary>策划设置</summary>
            <div className="segmented-control" role="group" aria-label="创意类型">
              {[['daily', '日常种草'], ['feature', '卖点展示'], ['offer', '活动转化']].map(([value, label]) => <button key={value} type="button" aria-pressed={strategy === value} disabled={loading} onClick={() => { if (strategy !== value) void regeneratePlan(duration, value); }}>{label}</button>)}
            </div>
            {actionCut && <label className="field-label">创意主线
              <textarea className="prompt-editor" rows={2} maxLength={90} value={storyboard.campaign.creative_concept || ''} onChange={(event) => { const value = event.target.value; setStoryboard((current) => ({ ...current, campaign: { ...current.campaign, creative_concept: value || undefined } })); }} />
            </label>}
            <div className="plan-source"><Sparkles size={13} /><span>{planInfo.source === 'gpt' ? `${planInfo.model || 'GPT'} 策划` : '模板分镜'}</span>{planInfo.reason && <button className="text-button" type="button" title={planInfo.reason} aria-label="查看策划回退原因" onClick={() => setNotice(planInfo.reason)}><CircleAlert size={15} /></button>}</div>
            <button className="button button-secondary" type="button" onClick={() => regeneratePlan()} disabled={loading || uploadingDetail}>
              {loading ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}{loading ? '策划中' : '重新策划'}
            </button>
          </details>
        </aside>
        </main>
      </>}

      {workspaceTab === 'result' && job && <ResultPage job={job} voiceVersion={voiceVersion} busy={busy} resumeAt={resultTime}
        onNavigate={navigate} onSource={openSource} onVoiceChange={setVoiceVersionId} />}
      {workspaceTab === 'revise' && job && <ShotEditPage key={job.id} job={job} initialShotId={focusedShot} initialFeedback={revisionFeedback} voiceVersion={voiceVersion}
        servicesReady={serverStatus?.service?.status === 'ready' && plannerReady}
        onSubmit={(next) => { openRun(next, runFrom); void getHistory(); }} />}
      {workspaceTab === 'compare-shot' && job?.userRevision && <ShotComparisonPage job={job} onSource={openSource} onInspect={(shotId) => navigate('process', shotId)}
        onApply={(next) => { updateActiveJob(next); navigate('result'); }} />}
      {workspaceTab === 'narration' && job && <NarrationPage job={job} voiceVersion={voiceVersion} initialShotId={focusedShot} status={serverStatus?.narration} onSaved={(next, version) => { updateActiveJob(next); setVoiceVersionId(version.id); navigate('result'); }} />}
      {workspaceTab === 'finish' && job && <FinishPage key={job.id} job={job} voiceVersion={voiceVersion} onUpdate={updateActiveJob} initialFormat={finishFormat} />}
      {workspaceTab === 'export' && job && <ExportPage key={job.id} job={job} voiceVersion={voiceVersion} onVoiceChange={setVoiceVersionId}
        onUpdate={updateActiveJob} onFinish={(format) => { navigate('finish'); setFinishFormat(format); }} />}
      {workspaceTab === 'process' && job && <ProcessWorkspace key={job.id} job={job} initialShotId={focusedShot} voiceVersionId={voiceVersion?.id}
        onTakeAdopted={(next) => { openRun(next, runFrom); void getHistory(); }}
        onRevise={(shotId, feedback) => navigate('revise', shotId, undefined, feedback)} />}
      <BatchWorkspace active={workspaceTab === 'batch'} ready={serverStatus?.service?.status === 'ready'} plannerReady={plannerReady} onOpenRun={openRun} onAssetSaved={(asset) => setLibraryAssets((current) => [asset, ...current.filter((item) => item.id !== asset.id)])} />
      {workspaceTab === 'experiments' && <ExperimentWorkspace preferredKey={job?.experimentKey} onOpenRun={openRun}
        draft={draftCurrent ? { name: product.name, duration, outputFormat } : null} canCompareCreative={Boolean(canCompareCreative)}
        submitting={submitting} generationReady={canGenerate && !busy && !loading && !uploadingDetail}
        onPrepareDraft={() => navigate('brief')} onGenerate={submitGeneration} />}

      {activeSceneData && <dialog ref={zoomDialog} className="zoom-dialog" aria-labelledby="zoom-title" onClick={(event) => { if (event.target === event.currentTarget) zoomDialog.current?.close(); }}>
        <div className="zoom-content"><div className="zoom-heading"><strong id="zoom-title">{activeSceneData.label}</strong><button className="icon-button" type="button" aria-label="关闭放大预览" onClick={() => zoomDialog.current?.close()}><X size={20} /></button></div><div className="preview-stage zoom-stage ratio-frame" style={frameStyle(outputFormat)}><DraftFrame referenceUrl={zoomFrame?.url} frameLabel={zoomFrame?.label} scene={activeSceneData} product={product} showTitle={!storyboard.campaign.story_turn || activeSceneData.kind === 'text'} /></div></div>
      </dialog>}

      {workspaceTab === 'history' && <JobHistory historyJobs={historyJobs} historyState={historyState} activeJobId={job?.id} view={historyView} setView={setHistoryView} openRun={openRun} />}

      <footer className="bottom-bar"><span><StatusDot state={videoService?.status} />{videoService?.message || (modelReady ? '视频生成服务正常' : '正在连接视频生成服务')}</span><span>{brandName}</span></footer>
    </div>
  );
}

export default function Root() {
  const blindToken = window.location.pathname.match(/^\/blind\/([a-f0-9]{48})\/?$/)?.[1];
  return blindToken ? <BlindReview token={blindToken} /> : <App />;
}
