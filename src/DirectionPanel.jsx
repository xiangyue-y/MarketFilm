import {devices, moveCut} from '../protocol/direction.mjs';

export function DirectionOptions({value,onChange,disabled}) {
  return <fieldset className="film-options" disabled={disabled}>
    <label>叙事手法<select value={value.device} onChange={e=>onChange({...value,device:e.target.value})}>
      <option value="auto">导演选择</option>
      {Object.entries(devices).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select></label>
    <label>镜头数量<select value={value.count} onChange={e=>onChange({...value,count:Number(e.target.value)})}>
      <option value="0">自动 · 2–5 镜</option>
      {[2,3,4,5].map(n=><option key={n} value={n}>{n} 镜</option>)}
    </select></label>
  </fieldset>;
}

export function CutEditor({board,onChange}) {
  const shots=board.shots.slice(0,-1);
  return <div className="rhythm-cuts">{shots.slice(0,-1).map((shot,i)=>{
    const values=[];
    for(let t=2;t<=12;t++) {
      try {moveCut(board,i,t);values.push(t)} catch { /* adjacent clips need room */ }
    }
    return <label key={shot.id}>{i+1} → {i+2}
      <select aria-label={'第'+(i+1)+'切点'} value={shot.end_seconds} onChange={e=>onChange(moveCut(board,i,Number(e.target.value)))}>
        {values.map(t=><option key={t} value={t}>{t} 秒</option>)}
      </select>
    </label>;
  })}</div>;
}

export function DirectionPanel({board,plan,onChange,active}) {
  const d=board.campaign.direction;
  const shots=board.shots.slice(0,-1);
  const current=plan.directorPlan?.[active];
  const long=shots.filter(s=>s.voiceover?.replace(/[^\p{L}\p{N}]/gu,'').length>3*(s.end_seconds-s.start_seconds));
  return <section className="rhythm-box direction-panel">
    <div className="rhythm-header"><strong>{devices[d.device]} · {shots.length} 镜</strong>
      <small>第 {shots.find(s=>s.id===d.proofId)?.order} 镜展示卖点</small></div>
    <p>{board.campaign.creative_concept}</p>
    <CutEditor board={board} onChange={onChange}/>
    {current && <p><b>{current.scale} · </b>{current.visualPrompt===shots.find(s=>s.id===active)?.visual_prompt ? current.continuity : '已改画面，请重新核对前后衔接。'}</p>}
    <details><summary>导演构思与全片设定</summary>
      <p>{d.rationale}</p><p>首尾呼应 · {d.callback}</p>
      {current?.fix && <p>本镜修订 · {current.fix}</p>}
      <small>按镜头选用以下设定。人物只写外观，动作写在对应分镜里。修改后请核对首帧。</small>
      {Object.entries({subject:'商品',cast:'人物',world:'布景',look:'光色'}).map(([k,label])=>
        <label key={k}>{label}<textarea rows={2} maxLength={220} value={d[k]} onChange={e=>{
          const direction={...d,[k]:e.target.value};
          onChange({...board,campaign:{...board.campaign,direction}});
        }}/></label>)}
    </details>
    {long.length>0 && <small className="warning-copy">{long.map(s=>s.label).join('、')}的口播偏长，建议缩短或延长镜头。</small>}
  </section>;
}
