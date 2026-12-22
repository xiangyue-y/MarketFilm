import {alignBeats} from '../protocol/reference-ad.mjs';
import { useRef, useState } from 'react';
import { ArrowRight, Focus, LoaderCircle, PencilLine, RefreshCw, Sunrise, WandSparkles, X } from 'lucide-react';
import { creativePreviewShots } from '../protocol/storyboard.mjs';
import { CreativePreview } from './VideoWorkspace.jsx';
import { GlassRail } from './GlassRail.jsx';
import { PlanningWait } from './PlanningWait.jsx';
import GlassButton from './GlassButton.jsx';

import { marketingFields, strategyLabels } from '../protocol/marketing.mjs';

const fields = { opening: '开场', action: '商品动作', payoff: '结果', voiceover: '旁白' };
const approaches = { situation: ['生活情境', Sunrise], result: ['效果展示', WandSparkles], detail: ['细节切入', Focus] };

function EditProposal({ proposal, onSave, disabled }) {
  const editor = useRef(null);
  const [error, setError] = useState('');
  function save(event) {
    event.preventDefault();
    const data = Object.fromEntries([...new FormData(event.currentTarget)].map(([key, value]) => [key, value.trim()]));
    if (Object.entries(data).some(([key, value]) => key !== 'voiceover' && !value)) return setError('请完整填写提案。');
    if (data.voiceover && (!/\p{Script=Han}/u.test(data.voiceover) || [...data.voiceover.replace(/[^\p{L}\p{N}]/gu, '')].length > 12)) {
      return setError('请填写一句包含中文的旁白，最多 12 字，不计标点。');
    }
    onSave({ ...proposal, ...data });
    editor.current.close();
  }
  return <>
    <button type="button" className="text-button" disabled={disabled} onClick={() => {
      editor.current.querySelector('form').reset();
      setError('');
      editor.current.showModal();
    }}><PencilLine size={15}/>修改提案</button>
    <dialog ref={editor} className="zoom-dialog concept-editor" aria-label="修改创意提案">
      <form onSubmit={save}>
        <div className="zoom-heading"><strong>修改创意提案</strong><button type="button" className="icon-button" aria-label="取消修改" onClick={() => editor.current.close()}><X size={17}/></button></div>
        <label className="field-label">提案标题<input required name="title" maxLength={20} defaultValue={proposal.title}/></label>
        {Object.entries(fields).map(([field,label]) => <label key={field} className="field-label">
          {field === 'voiceover' ? '旁白 · 最多 12 字，可留空' : label}
          <textarea name={field} required={field !== 'voiceover'} rows={2} maxLength={field === 'voiceover' ? 40 : 100} defaultValue={proposal[field]} />
        </label>)}
        {Object.entries(marketingFields).map(([key,[label,max]]) => proposal[key] && <label className="field-label" key={key}>{label}
          <textarea name={key} rows={2} required readOnly={key === 'sellingPoint'} maxLength={max} defaultValue={proposal[key]}/>
        </label>)}
        {error && <p role="alert" className="warning-copy">{error}</p>}
        <button className="button button-primary" type="submit">保存并更新预演</button>
      </form>
    </dialog>
  </>;
}

export default function CreativePicker({ direction, video, proposals, selected, pending, onStop, product, duration, outputFormat, referenceUrl, onChoose, onRefresh, onEdit }) {
  const loading = Boolean(pending);
  const [selection, setSelection] = useState(selected?.id);
  const [field, setField] = useState('opening');
  const proposal = proposals.find(item => item.id === selection) || proposals.find(item=>item.recommendation) || proposals[0];
  const seconds = Number.parseInt(duration, 10);
  const comparisons = {...fields,...(proposals.every(item=>item.proof)&&{proof:'卖点画面'}),
    ...(proposals.some(item=>item.review)&&{risk:'拍摄风险'})};
  const beat = { proof:'hero', opening: 'hook', action: 'hero', payoff: 'detail', voiceover: 'hero' }[field];
  const start = proposal.beats.find(item => item.id === beat)?.start_seconds ?? (field === 'payoff' ? proposal.beats[1].start_seconds : 0);
  function update(item) {
    const film = seconds === 15 && item.beats.at(-1).start_seconds === 13;
    onEdit({ ...item, review:undefined,recommendation:undefined, beats: alignBeats(creativePreviewShots(seconds, film, item, product),direction?.reference,direction?.count) });
  }
  return <main className="journey-page creative-picker">
    <header className="journey-heading studio-page-heading">
      <div><h1 tabIndex={-1}>选择广告创意</h1><p>{product.name} · {duration} · {outputFormat}</p></div>
      <button className="text-button" type="button" onClick={onRefresh} disabled={loading}><RefreshCw size={16} className={pending === 'creative-proposals' ? 'spin' : undefined}/>{pending === 'creative-proposals' ? '正在生成创意…' : '重新生成提案'}</button>
    </header>
    <div className="compare-concepts">
      <GlassRail selected={field} className="concept-switch" role="group" aria-label="对比提案">
        {Object.entries(comparisons).map(([id,label]) => <button type="button" key={id} data-glass-option={id} aria-pressed={field === id} onClick={() => setField(id)}>{label}</button>)}
      </GlassRail>
      <span>选择一项，对比各个提案</span>
    </div>
    <fieldset className="creative-options" data-count={proposals.length} disabled={loading} aria-label="创意提案">
      {proposals.map((option,index) => {
        const [name,Icon] = approaches[option.id];
        return <label className="creative-option" data-approach={option.id} key={option.id}>
          <span className="concept-meta"><Icon size={17}/> {strategyLabels[option.approach] || name}{option.recommendation && " · 推荐"} <input type="radio" name="creative-option" checked={proposal === option} onChange={() => setSelection(option.id)}/></span>
          <strong>{option.title}</strong>
          <span key={field} className="concept-line">{field==='risk' ? option.review?.risk || '已修改，需重新判断' : option[field] || (field === 'voiceover' ? '此提案未指定旁白' : '')}</span>
          <span className="concept-index" aria-hidden="true">0{index + 1}</span>
        </label>;
      })}
    </fieldset>
    <div className="concept-actions">
      <h2>{proposal.title}</h2>

      <EditProposal key={JSON.stringify(proposal)} proposal={proposal} onSave={update} disabled={loading}/>
      {loading && <PlanningWait onStop={onStop}/>}
      <GlassButton disabled={loading} onClick={() => onChoose(proposal)}>
        {pending === 'plan' ? <><LoaderCircle size={16} className="spin" />正在生成分镜…</> : <>采用并生成分镜<ArrowRight size={17} /></>}
      </GlassButton>
    </div>
    {proposal.recommendation && <p className="concept-reason">{proposal.recommendation}</p>}
    {proposal.review && <div className="concept-review" aria-label="创意判断">
      {Object.entries({hook:'开场',proof:'卖点',payoff:'呼应'}).map(([k,label])=><b key={k}>{label} · {['缺失','间接','明确'][proposal.review[k]]}</b>)}
      <span>拍摄前留意 · {proposal.review.risk}</span>
    </div>}
    {proposal.sellingPoint && <details className="editor-settings creative-basis">
      <summary>卖点与拍摄建议 · {proposal.sellingPoint}</summary>
      <dl className="strategy-summary" aria-live="polite">
      {Object.entries(marketingFields).map(([key,[label]]) => proposal[key] && <div key={key}><dt>{label}</dt><dd>{proposal[key]}</dd></div>)}
    </dl></details>}
    <CreativePreview direction={direction} video={video} key={JSON.stringify(proposal) + field} proposal={proposal} product={product} initialTime={start}
      duration={seconds} outputFormat={outputFormat} referenceUrl={referenceUrl} />
  </main>;
}
