import {caution} from '../protocol/director-decisions.mjs';
import { useState } from 'react';

function Notes({direction}) {
  if (!direction) return null;
  return <dl className="shot-notes">
    {Object.entries({storyBeat:'叙事',memory:'记忆点',emotion:'情绪',performance:'表演',camera:'机位'}).map(([key,title])=>
      direction[key] && <div key={key}><dt>{title}</dt><dd>{direction[key]}</dd></div>)}
  </dl>;
}

export default function ShotDirection({history,storyboard, shot, direction, product, outputFormat, assetId, planId, note, onNote, onApply}) {
  const risk=caution(shot,direction,history);
  const suggestion=risk && [note,risk.advice].filter(Boolean).join(' ');
  const [candidate,setCandidate] = useState(null);
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const context = JSON.stringify({storyboard,product,outputFormat,assetId,planId,shotId:shot.id,note});
  const current = candidate?.context === context ? candidate.data : null;
  const proposal = current?.directorPlan[shot.id];
  async function revise() {
    setPending(true);
    setCandidate(null);
    setError('');
    try {
      const response = await fetch('/api/plan/redirect',{method:'POST',headers:{'Content-Type':'application/json'},body:context});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setCandidate({context,data});
    } catch(e) { setError(e.message); }
    finally { setPending(false); }
  }
  return <section className="shot-direction">
    <p className="shot-action">{direction?.action || shot.purpose}</p>
    {direction?.note && <small>已采用 · {direction.note}</small>}
    {risk && !current && <details className="shot-basis">
      <summary>拍摄提醒 · {risk.label}</summary>
      {risk.total>0 && <p>同模型涉及此类动作的 {risk.total} 条历史原片中，{risk.flagged} 条未过单镜质检。统计包含其他缺陷。</p>}
      <p>{risk.advice}</p>
      {!note.includes(risk.advice) && <button type="button" className="text-button" disabled={pending || suggestion.length>240} onClick={()=>onNote(suggestion)}>加入修改要求</button>}
    </details>}
    <label className="field-label">第 {shot.order} 镜想怎么改？
      <textarea rows={3} maxLength={240} value={note} disabled={pending} placeholder="例如，先拍手部动作，再拉远露出商品。保留原来的光线。" onChange={e=>onNote(e.target.value)}/>
    </label>
    {!current && <button type="button" disabled={!note.trim() || pending} className="button button-secondary" onClick={revise}>{pending?'正在设计本镜…':'预览修改方案'}</button>}
    {error && <p role="alert">{error}</p>}
    {candidate && !current && <small>分镜或要求已变化，请重新生成方案。</small>}
    {current && <div className="shot-candidate">
      <strong>修改后 · 确认后生效</strong>
      <p>{proposal.action}</p>

      <details><summary>查看拍法与检查标准</summary>
        <Notes direction={proposal}/>
        <p>{proposal.before} → {proposal.after}</p>
        <p>首帧 · {proposal.frame_prompt}</p><p>视频 · {current.shot.visual_prompt}</p>
        <p>现场声 · {current.shot.sound_prompt || '留白'}</p>
        {current.shot.camera_transition && <p>衔接 · {current.shot.camera_transition==='match'?'延续机位':'切换机位'}</p>}
        <p>验收 · {proposal.evidence}</p>
      </details>
      <small>保留口播和时长。{shot.start_frame_asset_id && '采用后将取消本镜旧首帧，原图保留在素材库。'}</small>
      <div><button type="button" className="button button-primary" onClick={()=>onApply(current)}>采用新方案</button>
      <button type="button" className="text-button" onClick={()=>setCandidate(null)}>保留原方案</button></div>
    </div>}
    {direction && !current && <details className="shot-basis">
      <summary>查看本镜拍法与检查标准</summary>
      <Notes direction={direction}/>
      <p>{direction.before} → {direction.after}</p>
      <p>检查画面 · {direction.evidence}</p>
      {direction.continuity && <p>跨镜衔接 · {direction.continuity}</p>}
    </details>}
  </section>;
}
