import {StudioSettings,RepairBudget} from './StudioPanel.jsx';
import {ReferenceAd} from './ReferenceAd.jsx';
import { lazy, Suspense } from 'react';
import {projectProgress} from './project-delivery.mjs';
import { DirectionPanel, DirectionOptions } from './DirectionPanel.jsx';
import ShotDirection from './ShotDirection.jsx';
import { ProjectShelf, RhythmEditor, useProjects } from './Projects.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import BatchWorkspace from './BatchWorkspace.jsx';
import JobHistory, { StudioHome } from './JobHistory.jsx';
import { BriefChoices, ToneChoices } from './BriefChoices.jsx';
import AssetPicker from './AssetPicker.jsx';
import ImageWorkspace from './ImageWorkspace.jsx';
const ProcessWorkspace = lazy(()=>import('./ProcessWorkspace.jsx'));
import { frameStyle, imageAsset, StatusDot } from './ui.jsx';
import { composedShotTime } from './shot-playback.mjs';
import { brandName, brandSubtitle } from '../protocol/brand.mjs';
import { defaultOutputFormat, primaryFormat } from '../protocol/presentation.mjs';
import { defaultAdDuration, defaultProduct, isActionCut, isBrandFilm, narrationDelivery, productReferencePrompt, productTones, storyboardToScenes } from '../protocol/storyboard.mjs';
import { VoicePreview } from './NarrationStudio.jsx';
import { PlanningWait, usePlanningRequest } from './PlanningWait.jsx';
import CreativePicker from './CreativePicker.jsx';
import { ExportPage, FinishPage, NarrationPage, PageBack, ResultPage, ShotComparisonPage, ShotEditPage } from './JourneyPages.jsx';
const experimentModule = ()=>import('./ExperimentWorkspace.jsx');
const ExperimentWorkspace = lazy(experimentModule);
const BlindReview = lazy(()=>experimentModule().then(m=>({default:m.BlindReview})));
import { DraftEditor, DraftFrame } from './VideoWorkspace.jsx';
import { HaloSegmented } from './cult-ui.jsx';
import { GlassRail } from './GlassRail.jsx';
import GlassButton from './GlassButton.jsx';
import { useLiquidGlass } from './useLiquidGlass.js';
import {
  ArrowRight,
  AudioLines,
  CircleAlert,
  ChevronDown,
  Clapperboard,
  Film,
  History,
  Image,
  ImagePlus,
  Images,
  LoaderCircle,
  NotebookPen,
  RefreshCw,
  ScanEye,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';

const emptyReferenceProduct = {
  name: '', audience: '', benefit: '', callToAction: '', tone: productTones[0],
  creativeGoal: '', hook: '', prompt: productReferencePrompt,
};

const DeliveryDesk = lazy(()=>import('./DeliveryDesk.jsx'));
const creationSteps = [
  { page: 'assets', label: '准备素材', icon: Images },
  { page: 'brief', label: '填写需求', icon: NotebookPen },
  { page: 'proposals', label: '选创意', icon: Sparkles },
  { page: 'storyboard', label: '确认分镜', icon: Clapperboard },
  { page: 'result', label: '成片', icon: Film },
];

const inspectorPanels = [
  { value: 'picture', label: <><Image size={15} aria-hidden="true" />改画面</> },
  { value: 'sound', label: <><AudioLines size={15} aria-hidden="true" />改旁白与字幕</> },
];

const backgroundPreferenceKey = 'xuzhen.background-motion';
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

function App() {
  const [product, setProduct] = useState(defaultProduct);
  const [storyboard, setStoryboard] = useState(null);
  const [creativeProposals, setCreativeProposals] = useState([]);
  const [proposalMs, setProposalMs] = useState(null);
  const [selectedProposal, setSelectedProposal] = useState(null);
  const [activeScene, setActiveScene] = useState('hero');
  const [shotNotes,setShotNotes] = useState({});
  const [shotPanel, setShotPanel] = useState('picture');
  const [framePanel, setFramePanel] = useState(null);
  const [referenceUrl, setReferenceUrl] = useState(imageAsset);
  const [referenceAsset, setReferenceAsset] = useState(null);
  const [referenceState, setReferenceState] = useState(null);
  const referenceRequest = useRef(null);
  const [uploadingDetail, setUploadingDetail] = useState(false);
  const [libraryAssets, setLibraryAssets] = useState([]);
  const [serverStatus, setServerStatus] = useState(null);
  const [job, setJob] = useState(null);
  const [historyJobs, setHistoryJobs] = useState([]);
  const { pending, requestPlan, stopWaiting } = usePlanningRequest();
  const [analyzingAd,setAnalyzingAd]=useState(false);
  const loading = Boolean(pending)||analyzingAd;
  const [submitting, setSubmitting] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState('home');
  const [assetMode, setAssetMode] = useState('library');
  const opening = useRef(null);
  const [plannedGoal, setPlannedGoal] = useState(null);
  const [voiceVersionId, setVoiceVersionId] = useState('');
  const [listBack, setListBack] = useState('brief');
  const [runFrom, setRunFrom] = useState(null);
  const [focusedShot, setFocusedShot] = useState(null);
  const [revisionFeedback, setRevisionFeedback] = useState('');
  const [detailCue, setDetailCue] = useState(null);
  const [revisionReturn, setRevisionReturn] = useState(null);
  const [releaseDraft,setReleaseDraft] = useState({});
  const [returnToDelivery,setReturnToDelivery] = useState(false);
  const [finishTarget, setFinishTarget] = useState(null);
  const [resultTime, setResultTime] = useState(0);
  const [animateBackground, setAnimateBackground] = useState(() => {
    try { return localStorage.getItem(backgroundPreferenceKey) !== 'off'; }
    catch { return true; }
  });
  const [reduceMotion, setReduceMotion] = useState(() => window.matchMedia(reducedMotionQuery).matches);
  useEffect(() => {
    const preference = window.matchMedia(reducedMotionQuery);
    const sync = () => setReduceMotion(preference.matches);
    sync();
    preference.addEventListener('change', sync);
    return () => preference.removeEventListener('change', sync);
  }, []);
  const backgroundMoving = animateBackground && !reduceMotion;
  const menu = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const briefImage = useRef(null);
  const briefImageGlass = useRef(null);
  useLiquidGlass(briefImage, briefImageGlass, workspaceTab === 'brief');
  const shell = useRef(null);
  const firstScreen = useRef(true);
  const [notice, setNotice] = useState('');
  const [historyState, setHistoryState] = useState('loading');
  const [historyView, setHistoryView] = useState({ filter: 'all', expanded: false });
  const [reconnecting, setReconnecting] = useState(false);
  const [strategy, setStrategy] = useState('daily');
  const [referenceVideo,setReferenceVideo]=useState('');
  useEffect(()=>()=>{if(referenceVideo)URL.revokeObjectURL(referenceVideo)},[referenceVideo]);
  const [direction,setDirection]=useState({device:'auto',count:0});
  const [duration, setDuration] = useState(`${defaultAdDuration} 秒`);
  const [outputFormat, setOutputFormat] = useState(defaultOutputFormat);
  const [repairLimit,setRepairLimit]=useState(1);
  const [delegate,setDelegate]=useState(false);
  const [locks,setLocks]=useState([]);
  const [candidateCount,setCandidateCount]=useState(1);
  const [narrationEnabled, setNarrationEnabled] = useState(true);
  const [planInfo, setPlanInfo] = useState({ source: 'template', reason: '' });
  const fileInput = useRef(null);
  const detailFileInput = useRef(null);
  const zoomDialog = useRef(null);
  const [zoomFrame, setZoomFrame] = useState(null);

  const scenes = useMemo(() => storyboard ? storyboardToScenes(storyboard) : [], [storyboard]);
  const activeSceneData = scenes.find((scene) => scene.id === activeScene) || scenes[1];
  const activeSceneTiming = storyboard?.shots.find((shot) => shot.id === activeScene);
  const plannedDirection = planInfo.directorPlan?.[activeScene];
  const shotDirection = plannedDirection && plannedDirection.visualPrompt === activeSceneTiming?.visual_prompt ? plannedDirection : null;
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
  const projects = useProjects({
    repairLimit, delegate, locks, candidateCount, product, storyboard: draftCurrent ? storyboard : null, creativeProposals, proposalMs, selectedProposal,
    activeScene, shotNotes: draftCurrent ? shotNotes : {}, direction, referenceAsset, presetGoal, plannedGoal, planInfo, strategy, duration, outputFormat, narrationEnabled,
    page: draftCurrent ? 'storyboard' : creativeProposals.length ? 'proposals' : 'brief',
  }, ['brief','proposals','storyboard'].includes(workspaceTab) && !preparingReference && !loading && !uploadingDetail);

  const openProjects = projects.projects.filter(row=>!row.archived);
  const library = useMemo(()=>new Map(historyJobs.map(j=>[j.id,j])),[historyJobs]);
  const recent = openProjects[0];
  const progress = recent && projectProgress(recent,library);
  const currentProject = job && projects.ownerOf(job.id);
  function deliver(output) {
    setReleaseDraft({url:output.videoUrl});
    navigate('delivery');
  }
  function saveRelease(release) {
    if (currentProject) return projects.save({...currentProject,release});
    return projects.create(filmDraft(job),job.product.name,[job.id],release);
  }
  function filmDraft(job) {
    const referenceAsset=job.assetId ? {id:job.assetId,label:job.product.name,url:'/api/assets/'+job.assetId+'/image'} : null;
    if (!job.storyboard?.shots?.length) return {
      product:job.product,page:'brief',outputFormat:primaryFormat(job),referenceAsset,
      delegate:!!job.studio,direction:job.studio?.brief,narrationEnabled:job.narrationEnabled,
      duration:(job.requestedDuration||defaultAdDuration)+' 秒',
    };
    const prior = job.planProvenance;
    const reuse = (prior?.marketing || job.storyboard.campaign.direction) && prior?.planId && prior.format === primaryFormat(job)
      && prior.assetId === (job.assetId || undefined) && prior.objective === job.storyboard.campaign.objective;
    const draft = {
      direction:job.storyboard.campaign.direction && {count:job.storyboard.shots.length-1, device:job.storyboard.campaign.direction.device,reference:prior?.reference},
      product:job.product, storyboard:job.storyboard, page:'storyboard',
      activeScene:job.storyboard.shots[0].id, plannedGoal:(job.product.creativeGoal || '').trim(),
      referenceAsset, locks:job.studio?.locked, candidateCount:job.studio?0:1,
      strategy:job.strategy || 'daily', duration:(job.duration||job.requestedDuration||job.storyboard.shots.at(-1).end_seconds)+' 秒', outputFormat:primaryFormat(job),
      narrationEnabled:job.narrationEnabled, creativeProposals:[], planInfo:{
        source:'template', reason:'从成片恢复分镜，重新策划可获得新的导演计划。',
        ...(reuse && {source:prior.source, reason:'', planId:prior.planId, model:prior.model,
          marketing:prior.marketing, directorPlan:job.directorPlan}),
        rhythm:job.planProvenance?.rhythm, rhythmReason:job.planProvenance?.rhythmReason,
      },
    };
    return draft;
  }
  function fromFilm() {
    const row=projects.create(filmDraft(job),job.product.name+(job.status==='failed'?' · 恢复草稿':' · 成片副本'),[job.id]);
    if(row) restoreDraft(row);
  }

  function restoreDraft(row, copy = false, mode = 'library') {
    const d = row?.draft;
    if (copy) {
      if (!projects.create(d, (row.name || d.product.name || '广告') + ' · 副本')) return;
    } else projects.choose(row);
    loadDraft(d);
    setJob(null);
    setAssetMode(mode);
    navigate(d?.page || 'assets');
  }

  function loadDraft(d) {
    referenceRequest.current?.controller.abort();
    referenceRequest.current = {controller:new AbortController(),edited:new Set()};
    setProduct(d?.product || defaultProduct);
    setStoryboard(d?.storyboard || null);
    setReferenceAsset(d?.referenceAsset || null);
    setReferenceUrl(d?.referenceAsset?.url || imageAsset);
    setReferenceState(d?.referenceAsset ? {phase:'ready',presetGoal:d.presetGoal,message:'已恢复项目素材和需求。'} : null);
    setCreativeProposals(d?.creativeProposals || []);
    setSelectedProposal(d?.selectedProposal || null);
    setProposalMs(d?.proposalMs ?? null);
    setPlanInfo(d?.planInfo || {source:'template'});
    setPlannedGoal(d?.plannedGoal ?? null);
    setStrategy(d?.strategy || 'daily');
    setReferenceVideo('');
    setDirection(d?.direction || {device:'auto',count:0});
    setDuration(d?.duration || `${defaultAdDuration} 秒`);
    setOutputFormat(d?.outputFormat || defaultOutputFormat);
    setCandidateCount([0,1,2,3].includes(d?.candidateCount)?d.candidateCount:1);
    setLocks((d?.locks||[]).filter(id=>d?.storyboard?.shots?.some(s=>s.id===id && s.kind==='wan')));
    setRepairLimit(d?.repairLimit??1);setDelegate(Boolean(d?.delegate));
    setNarrationEnabled(d?.narrationEnabled ?? true);
    setShotNotes(d?.shotNotes || {});
    setActiveScene(d?.activeScene || 'hero');
    setShotPanel('picture');
  }

  function selectStep(page) {
    if (page === 'result' && !job && projects.selected?.runs.length) {
      const row=projects.selected;
      void openCard({id:projectProgress(row,library).latest?.id||row.runs[0],summary:true,project:row});
      return;
    }
    if (workspaceTab === 'result' && page !== 'result' && !currentProject && job) {
      if (!projects.create(filmDraft(job),job.product.name,[job.id])) return;
    }
    navigate(page);
  }

  const canPlan = !loading && !submitting && !preparingReference && Boolean(product.name.trim() && product.benefit.trim());
  const inJourney = ['assets', 'brief', 'proposals', 'storyboard', 'result'].includes(workspaceTab);
  const inJobDetail = ['process', 'revise', 'compare-shot', 'narration', 'export', 'finish', 'delivery'].includes(workspaceTab);
  const inLibrary = ['projects','history', 'batch', 'experiments'].includes(workspaceTab);
  const activeNav = workspaceTab === 'home' ? 'home' : inJourney || inJobDetail ? 'creation' : workspaceTab === 'history' ? 'history' : 'more';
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
      const response = await fetch('/api/jobs?view=library');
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
    if (!['home', 'history', 'projects'].includes(workspaceTab)) return;
    getHistory();
    const timer = window.setInterval(getHistory, 12000);
    return () => window.clearInterval(timer);
  }, [getHistory, workspaceTab]);

  useEffect(() => {
    if (!job?.id || (!busy && job.filmCheck !== 'pending' && job.impactState!=='pending')) return undefined;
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
  }, [job?.id, busy, job?.filmCheck, job?.impactState]);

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
    setStoryboard((current) => ({ ...current, shots: current.shots.map((shot) => shot.id === shotId ? { ...shot, [field]: value, ...(field === 'reference_asset_id' && {start_frame_asset_id:undefined}) } : shot) }));
  }

  function applyDirection({shot,planId,directorPlan,model}) {
    setStoryboard(board=>({...board,shots:board.shots.map(s=>s.id===shot.id?shot:s)}));
    setPlanInfo(info=>({...info,planId,directorPlan,model,source:'gpt',reason:info.source==='gpt'?info.reason:'仅已调整的镜头使用 GPT 导演设计。',editorKey:info.editorKey || info.planId || info.elapsedMs || duration}));
    setShotNotes(notes=>({...notes,[shot.id]:''}));
    setNotice('已更新本镜的拍摄指令和质检条件。');
  }

  function updatePrompt(shotId, value) {
    setStoryboard(board=>({...board,shots:board.shots.map(shot=>shot.id===shotId ?
      {...shot,visual_prompt:value,start_frame_asset_id:undefined} : shot)}));
  }

  async function regeneratePlan(nextDuration = duration, nextStrategy = strategy, proposal = selectedProposal) {
    setNotice('');
    try {
      const seconds = Number.parseInt(nextDuration, 10);
      const result = await requestPlan('plan', { direction, product, strategy: nextStrategy, duration: seconds, outputFormat, assetId: referenceAsset?.id, proposal, goalIsPreset: goal === presetGoal });
      setDuration(nextDuration);
      setStrategy(nextStrategy);
      if (isActionCut(result.storyboard) && detailRef) {
        const detail = result.storyboard.shots.find((shot) => shot.id === 'detail');
        if (!detail.reference_mode) detail.reference_asset_id = detailRef;
      }
      setStoryboard(result.storyboard);
      setSelectedProposal(result.selectedProposal);
      setPlanInfo({ marketing:result.marketing, rhythm:result.rhythm, rhythmReason:result.rhythmReason, source: result.source, model: result.model, planId: result.planId, directorPlan: result.directorPlan, reason: result.reason || '', elapsedMs: result.elapsedMs });
      setShotNotes({});setLocks([]);
      setActiveScene(result.storyboard.shots[0].id);
      setShotPanel('picture');
      const acceptedGoal = goal ? result.storyboard.campaign.objective : '';
      setPlannedGoal(acceptedGoal);
      if (goal !== acceptedGoal) setProductField('creativeGoal', acceptedGoal);
      navigate('storyboard');
    } catch (error) {
      if (error.name !== 'AbortError') setNotice(error.message || '创意脚本生成失败，请重试');
    }
  }

  async function generateCreativeProposals() {
    if (!canPlan) return;
    setNotice('');
    try {
      const result = await requestPlan('creative-proposals', { direction, product, duration: Number.parseInt(duration, 10), outputFormat, assetId: referenceAsset?.id });
      setCreativeProposals(result.proposals);
      setProposalMs(result.elapsedMs);
      setSelectedProposal(null);
      setStoryboard(null);
      navigate('proposals');
    } catch (error) {
      if (error.name !== 'AbortError') setNotice(error.message || '创意提案生成失败，请重试');
    }
  }

  function chooseProposal(proposal) {
    void regeneratePlan(duration, strategy, proposal);
  }

  const canDelegate=usesProductReference&&parseInt(duration,10)===15;
  async function delegateFilm(){
    if(!canDelegate||!canPlan||!modelReady||!plannerReady||busy)return;
    setSubmitting(true);setNotice('');
    try{
      const response=await fetch('/api/studio',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({product,repairLimit,direction,outputFormat,assetId:referenceAsset?.id,narration:narrationEnabled})});
      const body=await response.json();
      if(!response.ok)throw Error(body.error||'暂时无法开始协作。');
      projects.record(body.id);
      openRun({id:body.id,product,assetId:referenceAsset?.id,outputFormat,status:'queued',attempts:[],progress:0,
        studio:{phase:'queued',events:[]},message:'等待导演策划…'},null);
      void getHistory();
    }catch(e){setNotice(e.message)}finally{setSubmitting(false)}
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
      if(mode==='audit' && usesProductReference && isBrandFilm(storyboard)){
        if(candidateCount===0){form.append('studio','true');form.append('repairLimit',String(repairLimit));form.append('locks',JSON.stringify(locks))}
        else form.append('candidateCount',String(candidateCount));
      }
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
      if (mode === 'audit') projects.record(body.job.id);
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
    stopWaiting();
    referenceRequest.current?.controller.abort();
    const request = { controller: new AbortController(), edited: new Set() };
    referenceRequest.current = request;
    const { signal } = request.controller;
    setNotice('');
    setCandidateCount(1);setLocks([]);setDelegate(false);setRepairLimit(1);
    setStoryboard(null);
    setPlannedGoal(null);
    setSelectedProposal(null);
    setCreativeProposals([]);
    setProposalMs(null);
    const sameProduct = asset && referenceAsset &&
      (asset.generation?.rootId || asset.id) === (referenceAsset.generation?.rootId || referenceAsset.id);
    if (!sameProduct && (file || (asset?.id || null)!==(referenceAsset?.id || null)) && projects.selected?.runs.length) {
      projects.choose(null);
      setJob(null);
      setNotice('商品图已更换，将新建项目。原项目和成片已保留。');
    }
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

  function navigate(page, shotId = null, time, feedback = '', scope = 'final', noteId) {
    if (page !== workspaceTab) stopWaiting();
    opening.current?.abort();
    if (page !== 'assets') setAssetMode('library');
    if (page === 'finish') setFinishTarget(null);
    menu.current?.removeAttribute('open');
    setNotice('');
    setFocusedShot(shotId);
    setRevisionFeedback(feedback);
    const cue = Number.isFinite(time) && time >= 0 ? { time, scope, ...(noteId && { noteId }) } : null;
    setDetailCue(cue);
    setRevisionReturn(page === 'revise' && workspaceTab === 'process' ? { shotId, cue } : null);
    if (cue) {
      const resumeTime = scope === 'raw' && job ? composedShotTime(job, shotId, cue) : time;
      if (resumeTime != null) setResultTime(resumeTime);
    }
    setReturnToDelivery(workspaceTab==='delivery' && (page==='process' || page==='export'));
    setWorkspaceTab(page);
  }

  useEffect(() => {
    if (firstScreen.current) { firstScreen.current = false; return; }
    const next = shell.current?.querySelector('main:not([hidden]) h1') || shell.current?.querySelector('main:not([hidden]) h2');
    if (next) { next.tabIndex = -1; next.focus({ preventScroll: true }); }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [workspaceTab]);

  function openLibrary(page) {
    if (!inLibrary) setListBack(inJobDetail ? 'result' : workspaceTab);
    navigate(page);
  }

  async function openCard(item, cover) {
    if (!item.summary) {
      const owner=projects.ownerOf(item.id);
      projects.choose(owner);
      loadDraft(owner?.draft || filmDraft(item));
      return openRun(item, workspaceTab);
    }
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    try {
      const response = await fetch('/api/jobs/' + item.id, { signal: controller.signal });
      if (!response.ok) throw new Error();
      const { job: run } = await response.json();
      if (controller.signal.aborted) return;
      const owner=item.project || projects.ownerOf(run.id);
      const bindProject=()=>{
        projects.choose(owner);
        loadDraft(owner?.draft || filmDraft(run));
      };
      if (item.release) {
        bindProject();
        setJob(run);
        setRunFrom(workspaceTab);
        setResultTime(0);
        setVoiceVersionId(item.release.voiceId || '');
        deliver(item.release);
        return;
      }
      if (!reduceMotion && document.startViewTransition && cover?.isConnected && run.videoUrl && !run.compositionWarning) {
        cover.style.viewTransitionName = 'open-reel';
        let player;
        const transition = document.startViewTransition(() => {
          cover.style.viewTransitionName = '';
          if (controller.signal.aborted) return;
          flushSync(() => { bindProject(); openRun(run, workspaceTab); });
          player = shell.current?.querySelector('.result-frame');
          if (player) player.style.viewTransitionName = 'open-reel';
        });
        transition.finished.finally(() => {
          if (player) player.style.viewTransitionName = '';
        });
      } else { bindProject(); openRun(run, workspaceTab); }
    } catch {
      if (!controller.signal.aborted) setNotice('无法打开此记录，请稍后重试。');
    }
  }

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('film');
    if (!/^[a-f0-9-]{36}$/i.test(id || '')) return;
    void openCard({ id, summary: true });
    return () => opening.current?.abort();
  }, []);

  function openRun(run, origin = inLibrary ? workspaceTab : null) {
    setJob(run);
    setResultTime(0);
    setVoiceVersionId('');
    setRunFrom(origin);
    navigate('result');
  }

  async function openSource() {
    const revision = job?.userRevision || job?.shotSelection || job?.recut;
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

  function toggleBackground() {
    const next = !animateBackground;
    setAnimateBackground(next);
    try { localStorage.setItem(backgroundPreferenceKey, next ? 'on' : 'off'); }
    catch { /* The current session can still toggle motion. */ }
  }

  const videoService = serverStatus?.service;
  const modelReady = videoService?.status === 'ready';
  const modelError = videoService?.status === 'error';
  const plannerReady = serverStatus?.planner?.status === 'ready';
  const directionValid = !storyboard?.campaign?.direction || ['subject','world','cast','look'].every(k=>storyboard.campaign.direction[k]?.trim());
  const canGenerate = directionValid && modelReady && plannerReady;
  const canCompareCreative = actionCut && usesProductReference && selectedProposal && plannerReady &&
    !storyboard.shots.some(shot => shot.start_frame_asset_id) &&
    storyboard.shots.every((shot) => !shot.reference_mode && !shot.reference_asset_id);
  const showingResult = workspaceTab === 'result' && job;
  const resultDuration = job?.duration ?? job?.storyboard?.shots.at(-1)?.end_seconds ?? job?.requestedDuration;

  return (
    <div className="app-shell" ref={shell} data-page={workspaceTab}>
      <div className="studio-background" data-motion={backgroundMoving ? 'on' : 'off'} aria-hidden="true" />
      <header className="topbar">
        <div className="topbar-inner">
          <button className="brand-lockup journey-brand" type="button" aria-label={`${brandName}首页`} onClick={() => navigate('home')}>
            <img className="brand-mark" src="/xuzhen-icon.png" alt="" width="40" height="40" />
            <span className="brand-copy"><strong className="brand-name">{brandName}</strong><span className="brand-subtitle">{brandSubtitle}</span></span>
          </button>
          <GlassRail as="nav" className="journey-nav" selected={activeNav} aria-label="主导航">
            <button className="text-button home-tab" type="button" data-glass-option="home" aria-current={activeNav === 'home' ? 'page' : undefined} onClick={() => navigate('home')}>首页</button>
            <button className="text-button" type="button" data-glass-option="creation" aria-current={activeNav === 'creation' ? 'page' : undefined} onClick={() => inJourney ? selectStep('assets') : restoreDraft(null)}>广告制作</button>
            <button className="text-button" type="button" data-glass-option="history" aria-current={activeNav === 'history' ? 'page' : undefined} onClick={() => openLibrary('history')}><History size={16} />运行记录</button>
            <details ref={menu} className="journey-menu" onToggle={(event) => setMenuOpen(event.currentTarget.open)}>
              <summary data-glass-option="more" data-current={activeNav === 'more' || undefined}>更多<ChevronDown size={15} /></summary>
              {menuOpen && <GlassRail className="journey-menu-popover">
                <button className="text-button" type="button" onClick={() => openLibrary('projects')}>我的项目</button>
                <button className="text-button" type="button" aria-current={workspaceTab === 'batch' ? 'page' : undefined} onClick={() => openLibrary('batch')}><Images size={16} />批量制作</button>
                <button className="text-button" type="button" aria-current={workspaceTab === 'experiments' ? 'page' : undefined} onClick={() => openLibrary('experiments')}><ScanEye size={16} />实验对照</button>
                <button className="text-button background-motion-toggle" type="button" aria-pressed={backgroundMoving}
                  disabled={reduceMotion} title={reduceMotion ? '系统已开启减少动态效果' : undefined} onClick={toggleBackground}>
                  <Waves size={16} aria-hidden="true" />动态背景<span aria-hidden="true" />
                </button>
              </GlassRail>}
            </details>
          </GlassRail>
        </div>
      </header>

      <div className="studio-layout" data-creation={inJourney || undefined}>
        {inJourney && <GlassRail as="aside" className="studio-sidebar" selected={workspaceTab}>
          <nav className="journey-steps" aria-label="广告制作步骤">
            {creationSteps.map(({ page, label, icon: Icon }) => <button key={page} type="button" data-glass-option={page} aria-current={workspaceTab === page ? 'step' : undefined} disabled={loading || submitting || (page === 'proposals' && !creativeProposals.length) || (page === 'storyboard' && !draftCurrent) || (page === 'result' && !job && !projects.selected?.runs.length)} onClick={() => selectStep(page)}>
              <Icon size={17} aria-hidden="true" /><span>{label}</span>
            </button>)}
          </nav>
          {workspaceTab !== 'assets' && <div className="studio-project">
            <img src={showingResult ? (job.assetId ? `/api/assets/${job.assetId}/image` : imageAsset) : referenceUrl} alt="" />
            <div>
              <strong>{showingResult ? job.product.name : product.name || '未命名商品'}</strong>
              <small>{showingResult ? [resultDuration && `${resultDuration} 秒`, primaryFormat(job)].filter(Boolean).join(' · ') : `${duration} · ${outputFormat}`}</small>
            </div>
          </div>}
        </GlassRail>}
        <div className="studio-content">
      {inJobDetail && <PageBack onClick={() => revisionReturn
        ? navigate('process', revisionReturn.shotId, revisionReturn.cue?.time, '', revisionReturn.cue?.scope)
        : navigate(returnToDelivery ? 'delivery' : 'result')}>
        {revisionReturn ? '返回画面质检' : returnToDelivery ? '返回交付' : busy ? '返回制作进度' : '返回成片'}
      </PageBack>}
      {inLibrary && <PageBack onClick={() => navigate(listBack)}>{listBack === 'home' ? '返回首页' : listBack === 'result' ? '返回成片' : listBack === 'storyboard' ? '返回分镜' : '返回广告制作'}</PageBack>}
      {workspaceTab === 'result' && runFrom && <PageBack onClick={() => navigate(runFrom)}>{runFrom === 'projects' ? '返回项目' : runFrom === 'home' ? '返回首页' : runFrom === 'batch' ? '返回批量制作' : runFrom === 'experiments' ? '返回实验对照' : '返回运行记录'}</PageBack>}
      {notice && workspaceTab !== 'process' && <div className="journey-alert" role="alert"><CircleAlert size={17} />{notice}</div>}

      {projects.error && <div className="journey-alert" role="alert">{projects.error}
        {draftCurrent && <button className="text-button" onClick={()=>projects.create({...projects.selected?.draft,product,storyboard,planInfo,activeScene,plannedGoal,referenceAsset,duration,outputFormat,page:'storyboard'},product.name+' · 副本')}>另存副本</button>}
      </div>}
      {workspaceTab === 'projects' && <ProjectShelf store={projects} library={library} historyState={historyState} onRestore={restoreDraft} onNew={()=>restoreDraft(null)} onRun={(project,id,release)=>openCard({project,id,release,summary:true})}/>}
      {['brief','storyboard','proposals'].includes(workspaceTab) && <div className="project-strip">
        <button className="text-button" onClick={()=>openLibrary('projects')}>我的项目</button>
        {projects.selected && !projects.error && <small>{projects.selected.name || product.name} · {preparingReference || uploadingDetail || loading ? '正在准备' : '草稿已保存'}</small>}
      </div>}
      {workspaceTab === 'home' && <StudioHome jobs={historyJobs} historyState={historyState} onOpen={openCard}
        projectActions={<>
          <button type="button" className="text-button" onClick={()=>openLibrary('projects')}>我的项目 · {openProjects.length}</button>
          {recent && <button type="button" className="text-button shelf-resume" onClick={()=>progress.resume
            ? openCard({id:progress.latest.id,project:recent,summary:true}) : restoreDraft(recent)}>
            {progress.resume ? progress.state : '继续'+progress.stage} · {recent.name || recent.draft.product.name}
          </button>}
        </>}
        onStart={mode=>restoreDraft(null,false,mode)}
        onHistory={(query) => { setHistoryView({ filter: 'all', query }); openLibrary('history'); }} />}

      {workspaceTab === 'assets' && <ImageWorkspace initialMode={assetMode} assets={libraryAssets} reference={referenceAsset} sampleUrl={imageAsset} outputFormat={outputFormat}
        onUpload={saveReference} onAssetsChanged={getAssets} onUse={(asset) => {
          if ((asset?.id || null) !== (referenceAsset?.id || null)) void changeReference(asset);
          navigate('brief');
        }} />}

      {workspaceTab === 'brief' && <main className="journey-page brief-page">
        <header className="journey-heading studio-page-heading">
          <div><h1 tabIndex={-1}>这条广告想拍什么？</h1><p>确认参考图和商品信息，再选择创意方向。</p></div>
        </header>
        <div className="journey-brief">
        <form className="journey-card journey-form" onSubmit={(event) => { event.preventDefault(); if(canDelegate&&delegate)void delegateFilm();else void generateCreativeProposals(); }}>
          <label className="field-label journey-goal"><span>广告目标 <small>{product.creativeGoal?.length || 0} / 120</small></span>
            <textarea name="creativeGoal" value={product.creativeGoal || ''} maxLength={120} rows={3} disabled={loading} onChange={(event) => updateBriefField('creativeGoal', event.target.value)} placeholder="希望打动谁？观众看完后，应该记住什么？" />
          </label>
          <fieldset className="journey-fields" disabled={loading}>

            <label className="field-label">商品名称
              <input value={product.name} maxLength={32} onChange={(event) => updateBriefField('name', event.target.value)} />
            </label>
            <label className="field-label">目标受众
              <input value={product.audience} maxLength={36} onChange={(event) => updateBriefField('audience', event.target.value)} />
            </label>
            <label className="field-label">核心卖点
              <textarea value={product.benefit} rows={2} maxLength={90} onChange={(event) => updateBriefField('benefit', event.target.value)} />
            </label>
            <label className="field-label">行动引导
              <input value={product.callToAction} maxLength={32} onChange={(event) => updateBriefField('callToAction', event.target.value)} />
            </label>
          </fieldset>
          <ToneChoices tone={product.tone} disabled={loading} onChange={value => updateBriefField('tone', value)} />
          {usesProductReference && parseInt(duration,10)===15 && <details className="editor-settings"><summary>叙事手法与镜头数 · {direction.device === 'auto' && !direction.count ? '自动' : '自定义'}</summary><DirectionOptions disabled={loading} value={direction} onChange={next=>{setDirection(next);invalidateDraft()}}/></details>}
          {usesProductReference && parseInt(duration,10)===15 && <ReferenceAd direction={direction} url={referenceVideo} disabled={loading} onBusy={setAnalyzingAd} onChange={(reference,url)=>{
            setReferenceVideo(url);setDirection(d=>({...d,reference}));invalidateDraft();
          }}/>}
          {!canPlan && !loading && !preparingReference && <p className="brief-hint" role="status">请填写商品名称和核心卖点。</p>}
          {serverStatus?.planner && !plannerReady && <p className="brief-hint" role="status">创意策划暂不可用。{goal && goal !== presetGoal ? '清空自定义目标后可使用模板分镜。' : '可直接生成模板分镜，手动编辑镜头。'}</p>}
          {canDelegate && <section className="studio-choice">
            <div role="group" aria-label="制作路径">
              <button type="button" aria-pressed={!delegate} onClick={()=>setDelegate(false)}>我来选创意</button>
              <button type="button" aria-pressed={delegate} onClick={()=>setDelegate(true)}>委托三 Agent 制作</button>
            </div>
            {delegate&&<><p>导演策划分镜，制作生成原片，审片独立验收。每镜先拍一条，最终版本由你确认。</p><RepairBudget value={repairLimit} onChange={setRepairLimit}/>
              <label><input type="checkbox" checked={narrationEnabled} onChange={e=>setNarrationEnabled(e.target.checked)}/> 配音与字幕</label>
              {!modelReady && <small> 视频服务未连接，可先手动策划。</small>}</>}
          </section>}
          <div className="journey-actions">
            {canDelegate&&delegate?<GlassButton disabled={!canPlan || !plannerReady || !modelReady || busy} type="submit">
              <Sparkles size={17}/>{submitting?'正在提交…':'开始制作 15 秒广告'}
            </GlassButton>:<>
            <GlassButton disabled={!canPlan || !plannerReady} type="submit">
              {pending === 'creative-proposals' ? <><LoaderCircle size={17} className="spin" />正在生成创意…</> : <><Sparkles size={17}/>生成并比较创意<ArrowRight size={16}/></>}
            </GlassButton>
            <GlassButton tone="secondary" disabled={!canPlan || Boolean(!plannerReady && goal && goal !== presetGoal)} onClick={() => void regeneratePlan(duration, strategy, null)}>
              {pending === 'plan' ? <><LoaderCircle size={17} className="spin"/>正在生成分镜…</> : plannerReady ? '直接生成分镜' : '使用模板分镜'}
            </GlassButton>
            </>}
            {pending && <PlanningWait onStop={stopWaiting}/>}
          </div>
        </form>
        <aside className="journey-card journey-asset">
          <div className="brief-heading"><h2>画幅预览</h2><span>{duration}　/　{outputFormat}</span></div>
          <div className="brief-monitor" style={frameStyle(outputFormat)}>
          <button ref={briefImage} className="reference-upload glass-media" type="button" disabled={loading || submitting} onClick={() => fileInput.current?.click()} aria-label="更换商品参考图">
            <span className="glass-media-base" aria-hidden="true" />
            <img src={referenceUrl} alt="商品参考图" />
            <span ref={briefImageGlass} className="glass-chrome glass-badge image-edit"><ImagePlus size={16} /> 更换图片</span>
          </button>
          </div>
          <BriefChoices duration={duration} format={outputFormat} disabled={loading}
            onFormat={value => { setOutputFormat(value); invalidateDraft(); }}
            onDuration={value => { setDuration(value); invalidateDraft(); }}/>
          <input ref={fileInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { handleImage(event.target.files?.[0]); event.target.value = ''; }} />
          <button className="text-button brief-edit" type="button" disabled={loading || submitting} onClick={() => navigate('assets')}><ImagePlus size={15}/>制作或修改参考图</button>
          <AssetPicker compact assets={libraryAssets} value={referenceAsset} disabled={loading || submitting || referenceState?.phase === 'uploading'} onChange={asset => void changeReference(asset)} />
          {referenceState && <div className="reference-feedback">
            <p className={referenceState.phase === 'error' ? 'warning-copy' : ''} role="status">{referenceState.message}</p>
            {referenceState.phase === 'error' && referenceAsset && <button className="text-button" type="button" disabled={loading} onClick={() => void readReferenceBrief(referenceAsset)}>重试识图</button>}
          </div>}

        </aside>
        </div>
      </main>}

      {workspaceTab === 'proposals' && <CreativePicker direction={parseInt(duration,10)===15?direction:undefined} video={referenceVideo} proposals={creativeProposals} selected={selectedProposal} pending={pending} onStop={stopWaiting}
        product={product} duration={duration} outputFormat={outputFormat} referenceUrl={referenceUrl} onChoose={chooseProposal} onRefresh={generateCreativeProposals}
        onEdit={next => {
          setCreativeProposals(current => current.map(item => item.id === next.id ? next : {...item,recommendation:undefined}));
          if (selectedProposal?.id === next.id) setPlannedGoal(null);
        }} />}

      {workspaceTab === 'storyboard' && activeSceneData && <>
        <div className="journey-page journey-heading editor-heading">
          <div><div className="board-title"><h1 tabIndex={-1}>确认分镜</h1><span>{duration}　/　{outputFormat}</span></div>{(storyboard.campaign.story_turn || selectedProposal || goal) && <p>{storyboard.campaign.story_turn || selectedProposal?.title || goal}</p>}</div>
          <div className="journey-actions">
            {usesProductReference && isBrandFilm(storyboard) && <label className="variant-count">拍摄方式
              <select disabled={busy||submitting} value={candidateCount} onChange={e=>setCandidateCount(Number(e.target.value))}>
                <option value={1}>常规 · 按需重拍</option>
                <option value={0}>三 Agent 协作 · 独立审片</option>
                {[2,3].map(n=><option key={n} value={n}>每镜 {n} 条 · 共 {(storyboard.shots.length-1)*n} 条原片</option>)}
              </select>
            </label>}
            <label className="narration-toggle editor-narration"><input type="checkbox" checked={narrationEnabled} onChange={(event) => setNarrationEnabled(event.target.checked)} />生成旁白与字幕</label>
            <GlassButton onClick={() => void submitGeneration()} disabled={busy || loading || submitting || uploadingDetail || !canGenerate || !draftCurrent}>{submitting ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}{busy ? '有任务正在生成' : submitting ? '正在提交…' : '生成广告视频'}</GlassButton>
          </div>
        </div>
        {usesProductReference && isBrandFilm(storyboard) && candidateCount===0 && <StudioSettings repairLimit={repairLimit} setRepairLimit={setRepairLimit} shots={storyboard.shots} plan={planInfo.directorPlan} locks={locks} setLocks={setLocks}/>}
        {usesProductReference && isBrandFilm(storyboard) && candidateCount>1 && <p className="take-context">同一分镜使用不同随机种子，最多比较 {candidateCount**(storyboard.shots.length-1)} 种组合。逐条生成与质检，制作时间更长。</p>}
        {!canGenerate && <div className="journey-alert"  role="status"><CircleAlert size={17} />{!directionValid ? '请在「全片节奏与场景」中补全商品、人物、布景和光色。' : modelReady && !plannerReady ? serverStatus?.planner?.message || '正在连接 GPT 质检服务…' : videoService?.message || '正在连接视频生成服务…'}{(modelError || (modelReady && !plannerReady)) && <button type="button" className="text-button" disabled={reconnecting} onClick={async () => { setReconnecting(true); try { await fetch('/api/reconnect', { method: 'POST' }); await getStatus(); } catch { setNotice('连接失败，请稍后重试。'); } finally { setReconnecting(false); } }}>{reconnecting ? '连接中…' : '重试连接'}</button>}</div>}
        <main className="journey-page journey-storyboard">
          <DraftEditor key={planInfo.editorKey || planInfo.planId || planInfo.elapsedMs || duration} shots={storyboard.shots} scene={activeSceneData} product={product} outputFormat={outputFormat} referenceUrl={sceneReferenceUrl}
            referenceDirection={parseInt(duration,10)===15?direction:undefined} video={referenceVideo} framePanel={framePanel} direction={storyboard.campaign.direction} directionMap={planInfo.directorPlan} assets={libraryAssets} onSelect={setActiveScene} onEditCopy={(value) => updateShot(activeSceneData.id, 'copy', value)} onExpand={openZoom}
            frameSourceId={referenceAsset?.id || 'sample'}
            onConfirmFrame={usesProductReference ? (id) => updateShot(activeScene, 'start_frame_asset_id', id || undefined) : undefined}
            showTitle={!storyboard.campaign.story_turn || activeSceneData.kind === 'text'} />
        <aside className="sidebar-panel storyboard-panel">
          <div className="panel-heading storyboard-heading">
            <b className="shot-index">{activeSceneData.order}</b><h2>{activeSceneData.label}</h2>
            <span className="inspector-time">{activeSceneData.time}</span>
          </div>

          {activeSceneData.kind === 'wan' && <HaloSegmented label="镜头编辑" items={inspectorPanels} value={shotPanel} onValueChange={setShotPanel} />}
          {activeSceneData.kind === 'wan' && shotPanel === 'picture' && <div className="active-scene-editor">
            {usesProductReference && <ShotDirection history={serverStatus?.actionHistory}
              key={activeScene+(planInfo.planId || '')} storyboard={storyboard} shot={activeSceneTiming}
              direction={shotDirection} product={product} assetId={referenceAsset?.id} outputFormat={outputFormat}
              note={shotNotes[activeScene] || ''} onNote={note=>setShotNotes(notes=>({...notes,[activeScene]:note}))}
              planId={planInfo.planId} onApply={applyDirection}/>}
            {!shotDirection && plannedDirection && <p className="plan-source">{activeSceneTiming?.start_frame_asset_id
              ? '画面指令已修改。请确认原首帧仍符合新的动作起点。' : '已采用你修改的画面指令。'}</p>}
          </div>}
          {(activeSceneData.kind !== 'wan' || shotPanel === 'sound') && <div className="active-scene-editor">
            {activeSceneData.kind === 'text' && <label className="field-label">画面文案
              <textarea rows={2} maxLength={90} value={activeSceneData.text || ''} onChange={event => updateShot(activeScene, 'copy', event.target.value)} />
            </label>}
            <label className="editor-header" htmlFor="voiceover-editor">第 {activeSceneData.order} 镜旁白 · 同步生成字幕</label>
            {!narrationEnabled && <button type="button" className="text-button" onClick={()=>setNarrationEnabled(true)}>生成时不含旁白与字幕，点击启用</button>}
            <textarea id="voiceover-editor" className="prompt-editor" rows={3} maxLength={120} value={activeSceneData?.voiceover || ''} onChange={(event) => updateShot(activeScene, 'voiceover', event.target.value)} placeholder="填写本镜头要朗读并显示的内容" />
            {activeSceneData.voiceover === '' && <p className="plan-source">此镜保留留白，已设置的现场声仍可使用。</p>}
            {activeSceneData && <VoicePreview key={activeScene} text={activeSceneData.voiceover ?? activeSceneData.text} duration={activeSceneTiming ? activeSceneTiming.end_seconds - activeSceneTiming.start_seconds : 0} voice={serverStatus?.narration?.voice} delivery={narrationDelivery(storyboard.shots.indexOf(activeSceneTiming), storyboard.shots.length)} disabled={!serverStatus?.narration?.available} />}
            {storyboard.campaign.story_turn && activeSceneData.kind === 'wan' && <details className="editor-settings"><summary>现场声设置</summary><label className="field-label">现场声（英文）
              <textarea className="prompt-editor" rows={2} maxLength={240} value={activeSceneTiming?.sound_prompt || ''} onChange={(event) => updateShot(activeScene, 'sound_prompt', event.target.value || undefined)} placeholder="例如脚步、拉链或风声，留空则不生成此镜现场声" />
            </label></details>}
          </div>}
          <div ref={setFramePanel} hidden={shotPanel !== 'picture' || activeSceneData.kind !== 'wan'} className="frame-panel-slot" />
          {activeSceneData.kind==='wan' && shotPanel==='picture' && <details key={activeScene} className="editor-settings shot-options" open={!usesProductReference}>
            <summary>镜头素材、机位与画面指令</summary>
            {storyboard.campaign.story_turn && ((storyboard.campaign.direction && activeSceneTiming.order>1) || activeScene === 'detail' || (isBrandFilm(storyboard) && activeScene === 'hero')) && <div className="camera-choice">
              <span>与上一镜的衔接</span>
              <HaloSegmented label="与上一镜的衔接" items={[{ value: 'match', label: '延续机位' }, { value: 'cut', label: '切换机位' }]}
                value={activeSceneTiming?.camera_transition || 'match'} onValueChange={value => updateShot(activeScene, 'camera_transition', value)} />
              <small>{activeSceneTiming?.start_frame_asset_id ? '以已确认的首帧起拍。' : activeSceneTiming?.camera_transition !== 'cut' ? '上一镜通过后，用尾帧接拍。' : isBrandFilm(storyboard) && shotDirection?.cut_reference === 'appearance' ? '参考上一镜的人物与服装。' : '在质检时对照上一镜。'}</small>
            </div>}
            {(actionCut || (usesProductReference && isBrandFilm(storyboard) && activeScene === 'hook')) && <label className="field-label">镜头素材
              <select value={sceneMode || 'reference'} disabled={uploadingDetail} onChange={(event) => {
                const reference_mode = event.target.value === 'scene' ? 'scene' : undefined;
                setStoryboard((current) => ({ ...current, shots: current.shots.map((shot) => shot.id === activeScene ? { ...shot, reference_mode, start_frame_asset_id: reference_mode ? undefined : shot.start_frame_asset_id, reference_asset_id: reference_mode ? undefined : shot.reference_asset_id }
                  : reference_mode && activeScene === 'hook' && shot.order===2 ? {...shot,camera_transition:'cut'} : shot) }));
              }}>
                <option value="reference">{usesProductReference ? '参考商品外观' : '用参考图起拍'}</option>
                {!requiresStartImage && <option disabled={(storyboard.campaign.direction?.proofId || planInfo.marketing?.shotId) === activeScene && activeScene === 'hook'} value="scene">从场景描述生成</option>}
              </select>
              {activeScene === 'hook' && <small>{sceneMode ? '仅生成开场情境，下一镜引入商品。' : '若开场暂不展示商品，可改用场景描述。'}</small>}
            </label>}
            {actionCut && activeScene === 'detail' && !sceneMode && <>
              <label className="field-label">特写参考图<select value={detailRef || ''} disabled={uploadingDetail} onChange={(event) => updateShot('detail', 'reference_asset_id', event.target.value || undefined)}>
                <option value="">沿用商品参考图</option>
                {libraryAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.label}</option>)}
              </select></label>
              <button className="button button-secondary" type="button" disabled={uploadingDetail} onClick={() => detailFileInput.current?.click()}><ImagePlus size={16} />{uploadingDetail ? '正在上传…' : '上传特写图'}</button>
              <input ref={detailFileInput} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void uploadDetailReference(event.target.files?.[0]); event.target.value = ''; }} />
            </>}
            <label className="editor-header" htmlFor="shot-editor">画面指令（英文）</label>
            <textarea id="shot-editor" className="prompt-editor" rows={4} value={activeSceneData.detail} onChange={(event) => updatePrompt(activeScene, event.target.value)} />

          </details>}
          {(storyboard.campaign.direction || isBrandFilm(storyboard) || planInfo.marketing) && <details className="editor-settings film-settings">
            <summary>全片节奏与场景</summary>
          {storyboard.campaign.direction ? <DirectionPanel board={storyboard} active={activeScene} plan={planInfo} onChange={setStoryboard}/> : isBrandFilm(storyboard) && <RhythmEditor board={storyboard} plan={planInfo} onChange={setStoryboard}/>}
          {planInfo.marketing && <button className="strategy-target" type="button" onClick={() => { setActiveScene(planInfo.marketing.shotId); setShotPanel('picture'); }}>
            <strong>第 {storyboard.shots.find(s => s.id === planInfo.marketing.shotId)?.order} 镜展示 · {planInfo.marketing.sellingPoint}</strong>
            <span>{planInfo.directorPlan?.[planInfo.marketing.shotId]?.evidence || planInfo.marketing.proof}</span>
            {activeScene === planInfo.marketing.shotId ? <small>拍摄风险 · {planInfo.marketing.filmingRisk}</small> : <small>查看对应分镜 →</small>}
          </button>}
          </details>}
          <details className="editor-settings">
            <summary>重新策划整片</summary>
            <small>重新策划会替换当前分镜和修改意见。</small>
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
            {pending && <PlanningWait onStop={stopWaiting}/>}
          </details>
        </aside>
        </main>
      </>}

      {workspaceTab === 'result' && job && <ResultPage onUpdate={updateActiveJob} onDeliver={deliver} key={job.id} installedVoices={serverStatus?.narration?.voices} onFromFilm={fromFilm} onRecut={next=>{projects.record(next.id,job.id);openRun(next,runFrom);void getHistory();}} job={job} voiceVersion={voiceVersion} busy={busy} resumeAt={resultTime}
        onNavigate={navigate} onSource={openSource} onVoiceChange={setVoiceVersionId} />}
      {workspaceTab === 'revise' && job && <ShotEditPage key={job.id} job={job} initialShotId={focusedShot} initialFeedback={revisionFeedback} cue={detailCue} voiceVersion={voiceVersion}
        servicesReady={serverStatus?.service?.status === 'ready' && plannerReady}
        onSubmit={(next) => { projects.record(next.id,job.id); openRun(next, runFrom); void getHistory(); }} />}
      {workspaceTab === 'compare-shot' && job?.userRevision && <ShotComparisonPage job={job} onSource={openSource} onInspect={(shotId) => navigate('process', shotId)}
        onEdit={(id, feedback, time, scope) => navigate('revise', id, time, feedback, scope)}
        onKeep={original=>{projects.record(original.id,job.id);openRun(original,runFrom);void getHistory();}}
        onApply={(next) => { updateActiveJob(next); navigate('result'); }} />}
      {workspaceTab === 'narration' && job && <NarrationPage job={job} voiceVersion={voiceVersion} initialShotId={focusedShot} cue={detailCue} status={serverStatus?.narration} onSaved={(next, version) => { updateActiveJob(next); setVoiceVersionId(version?.id || ''); navigate('result'); }} />}
      {workspaceTab === 'finish' && job && <FinishPage onDeliver={deliver} key={job.id} job={job} voiceVersion={voiceVersion} onUpdate={updateActiveJob} initialFormat={finishTarget?.format} initialPackage={finishTarget?.packageKey} initialShotId={focusedShot} cue={detailCue}
        onInspect={(shotId) => navigate('process', shotId)} onRevise={(shotId) => navigate('revise', shotId)} />}
      {workspaceTab === 'delivery' && job && <Suspense fallback={<p role="status">正在准备交付…</p>}><DeliveryDesk key={job.id} job={job} draft={releaseDraft} onDraft={setReleaseDraft} project={currentProject} onSave={saveRelease} onNavigate={navigate} onUpdate={updateActiveJob}/></Suspense>}
      {workspaceTab === 'export' && job && <ExportPage onDeliver={deliver} key={job.id} job={job} voiceVersion={voiceVersion} onVoiceChange={setVoiceVersionId}
        onUpdate={updateActiveJob} onFinish={(format, packageKey) => { navigate('finish'); setFinishTarget({ format, packageKey }); }} />}
      {workspaceTab === 'process' && job && <Suspense fallback={<p role="status">正在读取生成记录…</p>}><ProcessWorkspace key={job.id + (focusedShot || '')} job={job} initialShotId={focusedShot} cue={detailCue} voiceVersionId={voiceVersion?.id}
        onTakeAdopted={(next) => { projects.record(next.id,job.id); openRun(next, runFrom); void getHistory(); }}
        onRevise={(shotId, feedback, rawTime) => navigate('revise', shotId, rawTime, feedback, 'raw')} /></Suspense>}
      <BatchWorkspace active={workspaceTab === 'batch'} ready={serverStatus?.service?.status === 'ready'} plannerReady={plannerReady} onOpenRun={openCard} onAssetSaved={(asset) => setLibraryAssets((current) => [asset, ...current.filter((item) => item.id !== asset.id)])} />
      {workspaceTab === 'experiments' && <Suspense fallback={<p role="status">正在打开实验…</p>}><ExperimentWorkspace preferredKey={job?.experimentKey} onOpenRun={openCard}
        draft={draftCurrent ? { name: product.name, duration, outputFormat } : null} canCompareCreative={Boolean(canCompareCreative)}
        canComparePlanning={usesProductReference && planInfo.source === 'gpt' && storyboard?.shots.filter(shot => shot.kind === 'wan').every(shot =>
          planInfo.directorPlan?.[shot.id]?.visualPrompt === shot.visual_prompt && !shot.start_frame_asset_id && !shot.reference_asset_id && !shot.reference_mode)}
        submitting={submitting} generationReady={canGenerate && !busy && !loading && !uploadingDetail}
        onPrepareDraft={() => navigate('brief')} onGenerate={submitGeneration} /></Suspense>}

      {activeSceneData && <dialog ref={zoomDialog} className="zoom-dialog" aria-labelledby="zoom-title" onClose={() => setZoomFrame(null)} onClick={(event) => { if (event.target === event.currentTarget) zoomDialog.current?.close(); }}>
        <div className="zoom-content"><div className="zoom-heading"><strong id="zoom-title">{activeSceneData.label}</strong><button className="icon-button" type="button" aria-label="关闭放大预览" onClick={() => zoomDialog.current?.close()}><X size={20} /></button></div><div className="preview-stage zoom-stage ratio-frame" style={frameStyle(outputFormat)}><DraftFrame referenceUrl={zoomFrame?.url} frameLabel={zoomFrame?.label} scene={activeSceneData} product={product} showTitle={!storyboard.campaign.story_turn || activeSceneData.kind === 'text'} /></div></div>
      </dialog>}

      {workspaceTab === 'history' && <JobHistory historyJobs={historyJobs} historyState={historyState} activeJobId={job?.id} view={historyView} setView={setHistoryView} openRun={openCard} />}
        </div>
      </div>

      <footer className="bottom-bar"><span><StatusDot state={videoService?.status} />{modelError ? '视频生成服务离线 · 可浏览和编辑已有素材' : videoService?.message || (modelReady ? '视频生成服务正常' : '正在连接视频生成服务')}</span><span>{brandName}</span></footer>
    </div>
  );
}

export default function Root() {
  const blindToken = window.location.pathname.match(/^\/blind\/([a-f0-9]{48})\/?$/)?.[1];
  return blindToken ? <Suspense fallback={<p>正在打开盲评…</p>}><BlindReview token={blindToken} /></Suspense> : <App />;
}
