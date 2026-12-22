import { projectProgress,runState } from './project-delivery.mjs';
import { useEffect, useRef, useState } from 'react';
import { imageAsset } from './ui.jsx';
import { pacedShots, rhythms, validCuts } from '../protocol/pacing.mjs';

const prefix = 'xuzhen.project.1.';
export function readProjects() {
  try {
    return Object.keys(localStorage).filter(k => k.startsWith(prefix)).flatMap(key => {
      try {
        const data = JSON.parse(localStorage.getItem(key));
        if (!data?.draft?.product || data.id !== key.slice(prefix.length)) return [];
        return [{...data,runs:Array.isArray(data.runs)?data.runs:[],versions:Array.isArray(data.versions)?data.versions:[]}];
      } catch { return []; }
    }).sort((a,b) => b.updated - a.updated);
  } catch { return []; }
}

export function useProjects(draft, active) {
  const [projects,setProjects] = useState(readProjects);
  const [id,setId] = useState(null);
  const [error,setError] = useState('');
  const selected = projects.find(p => p.id === id);
  const stamp = useRef(0);
  function save(project) {
    try {
      const previous = JSON.parse(localStorage.getItem(prefix + project.id));
      if (previous && previous.updated !== project.updated) throw new Error('此项目已在其他窗口修改。请先另存副本。');
      const next = {...project,updated:Math.max(Date.now(),(project.updated || 0)+1)};
      localStorage.setItem(prefix + project.id,JSON.stringify(next));
      setProjects(list => [next,...list.filter(p => p.id !== next.id)]);
      setError('');
      return next;
    } catch (e) {
      setError(e.message.includes('窗口') ? e.message : '草稿保存失败，请检查浏览器存储空间。');
    }
  }
  function create(data, name = '', runs = [], release) {
    const next = save({id:crypto.randomUUID(),name,draft:data,versions:[],runs,release});
    if (next) { setId(next.id); stamp.current = Date.now(); }
    return next;
  }
  const content = JSON.stringify(draft);
  useEffect(() => {
    if (!active || error) return;
    if (!selected) { create(draft); return; }
    if (content === JSON.stringify(selected.draft)) return;
    const checkpoint = Date.now() - stamp.current > 45000 || selected.draft.planInfo?.planId !== draft.planInfo?.planId;
    const versions = checkpoint ? [{at:selected.updated,draft:selected.draft},...selected.versions].slice(0,8) : selected.versions;
    if (checkpoint) stamp.current = Date.now();
    save({...selected,draft,versions});
  },[content,active,id]);
  function choose(project) {
    stamp.current = Date.now();
    setId(project?.id || null);
    setError('');
  }
  function ownerOf(jobId) {
    if (selected?.runs.includes(jobId)) return selected;
    return projects.find(row=>row.runs.includes(jobId));
  }
  function record(jobId,sourceId) {
    const owner = sourceId ? ownerOf(sourceId) : selected;
    if (owner) save({...owner,runs:[jobId,...owner.runs.filter(r => r !== jobId)]});
  }
  return {projects,selected,choose,create,save,record,ownerOf,error};
}

export function ProjectShelf({store,library,historyState,onRestore,onRun,onNew}) {
  const [query,setQuery] = useState('');
  const [archived,setArchived] = useState(false);
  const rows = store.projects.filter(row => Boolean(row.archived) === archived).filter(row => (row.name + row.draft.product.name).includes(query.trim()));
  return <main className="journey-page">
    <header className="journey-heading studio-page-heading"><div><h1>我的项目</h1><p>草稿与交付选择保存在此浏览器。</p></div>
      <button className="button button-primary" onClick={onNew}>新建广告</button></header>
    <input className="project-search" aria-label="搜索项目" placeholder="搜索项目或商品" value={query} onChange={e=>setQuery(e.target.value)} />
    {!rows.length && <p>{query ? '没有匹配的项目' : '选择素材并进入广告需求后，草稿会出现在这里。'}</p>}
    <button className="text-button" onClick={()=>setArchived(!archived)}>{archived?'返回活动项目':'查看归档'}</button>
    <div className="project-grid">{rows.map(row => {
      const d = row.draft;
      const title = row.name || d.product.name || '未命名项目';
      const {latest,playable,state,stage,resume} = projectProgress(row,library);
      const open = ()=>resume ? onRun(row,latest.id) : onRestore(row);
      const action = {'制作中':'查看进度','待选镜':'对比镜头','待复核':'检查成片','已有成片':'查看成片'}[state] || '继续'+stage;
      return <article className="journey-card project-row" key={row.id}>
        <button className="project-cover" onClick={open}>
          <img src={latest?.poster || d.referenceAsset?.url || imageAsset} alt=""/>
          <strong>{title}</strong>
          <small>{row.runs.length && historyState!=='ready' ? (historyState==='error'?'记录加载失败':'记录加载中') : state} · {d.duration} · {d.outputFormat} · {new Date(row.updated).toLocaleDateString('zh-CN')}</small>
        </button>
        <ol className="project-phases" aria-label="制作进度">
          {['需求','分镜','成片','交付'].map((label,i)=>{
            const step=row.release ? 3 : playable || latest ? 2 : d.storyboard ? 1 : 0;
            return <li key={label} data-reached={i<=step} aria-current={i===step?'step':undefined}>{label}</li>;
          })}
        </ol>
        <div className="journey-actions">
          <button className="button button-secondary" onClick={open}>{action}</button>
          {latest && state==='制作异常' && <button className="text-button" onClick={()=>onRun(row,latest.id)}>查看失败原因</button>}
          {resume && <button className="text-button" onClick={()=>onRestore(row)}>编辑{stage}</button>}
          {playable && playable.id!==latest?.id && <button className="text-button" onClick={()=>onRun(row,playable.id)}>上次成片</button>}
        </div>
        {row.release && <button className="pinned-release" onClick={()=>onRun(row,row.release.jobId,row.release)}>
          <strong>打开交付版</strong><small>{row.release.label}</small>
        </button>}
        <details><summary>项目管理与历史版本</summary>
          <button className="text-button" onClick={()=>onRestore(row,true)}>复制项目</button>
          <button className="text-button" onClick={()=>store.save({...row,archived:!archived})}>{archived?'移回项目':'归档'}</button>
          <form onSubmit={e=>{e.preventDefault();store.save({...row,name:e.target.elements.title.value.trim()});}}>
            <input aria-label="项目名称" name="title" defaultValue={title} maxLength={48}/><button className="text-button">保存名称</button>
          </form>
          {row.runs.map((run,i)=><button key={run} className="text-button" onClick={()=>onRun(row,run)}>第 {row.runs.length-i} 版 · {runState(library.get(run))}</button>)}
          {row.versions.map(v=><button className="text-button" key={v.at} onClick={()=>onRestore({...row,draft:v.draft},true)}>恢复副本 · {new Date(v.at).toLocaleString('zh-CN')}</button>)}
        </details>
      </article>;
    })}</div>
  </main>;
}

export function RhythmEditor({board,plan,onChange}) {
  const [first,second] = board.shots.map(s=>s.end_seconds);
  const match = Object.entries(rhythms).find(([,r])=>r.lengths[0]===first && r.lengths[1]===second-first)?.[0];
  const long = board.shots.filter(s=>s.voiceover?.replace(/[\s，。！？、]/g,'').length > (s.end_seconds-s.start_seconds)*4);
  function apply(a,b) { onChange({...board,shots:pacedShots(board.shots,a,b)}); }
  return <section className="rhythm-box" aria-label="导演节奏">
    <div className="rhythm-header"><strong>导演节奏</strong>
      <select aria-label="节奏方案" value={match || ''} onChange={e=>{
        const [a,b]=rhythms[e.target.value].lengths; apply(a,a+b);
      }}>
        {!match && <option value="" disabled>自定义</option>}
        {Object.entries(rhythms).map(([key,r])=><option key={key} value={key}>{r.label} · {r.lengths.join(' / ')} 秒{plan.rhythm===key?' · 推荐':''}</option>)}
      </select>
    </div>
    <div className="rhythm-cuts">{[first,second].map((value,i)=><label key={i}>{i?'转入结果':'转入动作'}
      <select aria-label={i?'第二切点':'第一切点'} value={value} onChange={e=>i?apply(first,+e.target.value):apply(+e.target.value,second)}>
        {[3,4,5,6,9,10,11].filter(t=>i?validCuts(first,t):validCuts(t,second)).map(t=><option key={t} value={t}>{t} 秒</option>)}
      </select></label>)}</div>
    <small>{match && plan.rhythm === match && plan.rhythmReason} 第三镜包含 2 秒片尾。</small>
    {!!long.length && <p className="warning-copy">{long.map(s=>s.label).join('、')}口播偏长，建议缩短。</p>}
  </section>;
}
