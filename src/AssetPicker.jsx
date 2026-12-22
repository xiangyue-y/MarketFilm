import "./asset-picker.css";
import { useRef, useState } from 'react';
import { Check, ChevronRight, Columns2, Search, X } from 'lucide-react';
import { imageAsset } from './ui.jsx';

const categories = [['all', '全部'], ['upload', '上传'], ['generate', '生成'], ['edit', '修改'], ['storyboard', '分镜']];
const sample = { id: 'sample', url: imageAsset, label: '示例图 · 北屿随行杯' };
const nameOf = item => item.brief?.name || item.label;

export default function AssetPicker({ assets, value, onChange, disabled, compact, framesOnly = false }) {
  const modal = useRef(null);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const items = framesOnly ? assets : [sample, ...assets];
  const filtered = items.filter(item => {
    const mode = item.generation?.mode || (item.id !== sample.id && 'upload');
    return (filter === 'all' || filter === mode) &&
      [nameOf(item), item.label].join(' ').toLowerCase().includes(query.trim().toLowerCase());
  });
  // Show products before individual storyboard stills. Never move a visible selection on click.
  const recent = [sample, ...assets.filter(a => a.generation?.mode !== 'storyboard'), ...assets.filter(a => a.generation?.mode === 'storyboard')].slice(0,compact ? 4 : 8);
  const selected = value || (framesOnly ? {} : sample);
  if (!recent.some(a => a.id === selected.id)) recent[recent.length - 1] = selected;
  function tile(item, full = false) {
    const active = item.id === selected.id;
    return <button type="button" key={item.id} disabled={disabled} title={nameOf(item)}
      className="asset-tile" aria-pressed={active} aria-label={nameOf(item)} onClick={() => {
        if (full) modal.current.close();
        if (!active) onChange(item.id === sample.id ? null : item);
      }}>
      <img src={item.id === sample.id ? item.url : item.url + '?size=thumb'} loading="lazy" alt="" />
      {active && <i><Check size={13} strokeWidth={3}/></i>}
      {full && <span>{nameOf(item)}</span>}
    </button>;
  }
  return <div className="asset-picker">
    <div className="asset-picker-bar">{!framesOnly && <strong>选择参考图</strong>}
      <button type="button" className="text-button" disabled={disabled} onClick={() => {
        setFilter('all'); setQuery(''); setOpen(true); modal.current.showModal();
      }}>{framesOnly ? '从素材库选首帧' : '全部素材'} · {items.length}<ChevronRight size={14}/></button>
    </div>
    {!framesOnly && <div className="asset-tiles">{recent.map(item => tile(item))}</div>}
    <dialog className="zoom-dialog asset-modal" ref={modal} aria-label="全部素材" onClose={() => setOpen(false)}>
      <div className="zoom-heading"><strong>{framesOnly ? '选择同画幅首帧' : '选择参考图'}</strong><button type="button" className="icon-button" onClick={() => modal.current.close()} aria-label="关闭素材库"><X size={19}/></button></div>
      <div className="asset-filter">
        <label className="catalog-search"><Search size={16}/><input type="search" aria-label="搜索素材" placeholder="搜索商品或图片名称" value={query} onChange={event => setQuery(event.target.value)}/></label>
        <div>{categories.map(([key, label]) => <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}</div>
      </div>
      {open && <div className="asset-tiles" key={filter + query}>{filtered.map(item => tile(item, true))}
        {!filtered.length && <p role="status">没有匹配的图片</p>}</div>}
    </dialog>
  </div>;
}

export function ComparisonWipe({ original, candidate }) {
  const [position, setPosition] = useState(50);
  return <div className="asset-wipe" style={{ '--wipe': position + '%', aspectRatio: candidate.width / candidate.height }}>
    <img src={candidate.url} alt="修改后" />
    <img src={original.url} alt="修改前" />
    <span>修改前</span><span>修改后</span>
    <i><Columns2 size={17}/></i>
    <input type="range" min="0" max="100" value={position} aria-label="原图显示比例" aria-valuetext={position + '%'} onChange={e => setPosition(e.target.value)} />
  </div>;
}
