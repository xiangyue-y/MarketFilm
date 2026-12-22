import { primaryFormat } from '../protocol/presentation.mjs';
import { useState } from 'react';
import { AudioLines, LoaderCircle, Volume2 } from 'lucide-react';
import { narrationDelivery } from '../protocol/storyboard.mjs';

export function VoicePreview({ text = '', duration, voice, delivery, disabled = false }) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState(null);
  const key = JSON.stringify([text, duration, voice, delivery]);
  const current = result?.key === key ? result : null;
  async function listen() {
    setPending(true);
    setResult(null);
    try {
      const response = await fetch('/api/narration/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, duration, voice, delivery }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '试听生成失败。');
      setResult({ ...data, key });
    } catch (error) { setResult({ error: error.message, key }); }
    finally { setPending(false); }
  }
  return <div className="voice-preview">
    <button className="button button-secondary" type="button" disabled={disabled || pending || !text.trim() || !duration} onClick={listen}>{pending ? <LoaderCircle className="spin" size={15} /> : <Volume2 size={15} />}{pending ? '正在生成试听…' : '试听本镜口播'}</button>
    {current?.audio && <audio src={current.audio} controls aria-label="本镜口播试听" preload="metadata" />}
    {current?.fits && <small>{current.naturalSeconds.toFixed(2)} 秒 · {current.tempo > 1 ? `适配语速 ×${current.tempo.toFixed(2)}` : '自然语速'}</small>}
    {current && !current.fits && <p role="status" className="warning-copy">{current.error || `这句约 ${current.naturalSeconds.toFixed(1)} 秒，超过本镜可用时长。缩短文案后再生成。`}</p>}
  </div>;
}

export default function NarrationStudio({ job, version, status, onSaved, disabled, shotId, selectShot, onEdit }) {
  const shots = job.storyboard?.shots || [];
  const [selectedVoice, setVoice] = useState(version?.voice || job.narration?.voice);
  const [offsets, setOffsets] = useState((version ? version.offsets : job.voiceOffsets) || {});
  const [bed, setBed] = useState(version?.bed || job.voiceBed || 'subtle');
  const [edits, setEdits] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const shot = shots.find((item) => item.id === shotId);
  const originalVoiceover = (item) => version ? version.cues.find((cue) => cue.shotId === item.id)?.text || '' : item.voiceover ?? item.copy ?? '';
  const line = (item) => edits[item.id] ?? originalVoiceover(item);
  const spoken = shots.filter(s => line(s).trim());
  const duration = shot ? shot.end_seconds - shot.start_seconds : 0;
  const offset = offsets[shotId];
  const available = duration - Math.max(0, (offset ?? 0) - 0.08);
  const voices = status?.voices || {};
  const voice = Object.hasOwn(voices, selectedVoice) ? selectedVoice : status?.voice;
  const isAvailable = Boolean(status?.available && Object.hasOwn(voices, voice));
  const captionsUrl = version?.outputs?.[primaryFormat(job)]?.captionsUrl || job.captionsUrl;
  const warnings = version?.warnings || job.narration?.warnings || [];
  async function save() {
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/jobs/${job.id}/narration`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice, bed, offsets, lines: Object.fromEntries(shots.map((item) => [item.id, line(item)])) }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '重配音未完成。');
      onSaved(data.job, data.version);
    } catch (failure) { setError(failure.message); }
    finally { setSaving(false); }
  }
  return <div className="voice-studio" onChangeCapture={onEdit}>
    <div className="voice-studio-heading"><AudioLines size={18} /><strong>整片口播</strong><small>留空的镜头不配音</small></div>
    {!isAvailable && <p className="warning-copy">配音服务尚未就绪。</p>}
    {shot && <>
      <div className="dub-settings">
        <label className="field-label">配音音色<select value={voice || ''} onChange={e => setVoice(e.target.value)} disabled={saving || !Object.keys(voices).length}>{Object.entries(voices).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {job.ambienceUrl && <label className="field-label">现场声<select value={bed} onChange={e => setBed(e.target.value)} disabled={saving}><option value="subtle">人声优先</option><option value="present">保留氛围</option><option value="mute">仅旁白</option></select></label>}
      </div>
      <div className="dub-lines">{shots.map(item => <label key={item.id} data-current={item.id === shotId}>
        <span>{item.start_seconds}–{item.end_seconds} s</span>
        <input aria-label={item.label + '口播'} placeholder="留白" value={line(item)} maxLength={120} disabled={saving}
          onFocus={() => selectShot(item.id)} onChange={e => setEdits({...edits, [item.id]:e.target.value})}/>
      </label>)}</div>
      {line(shot).trim() && <>
        <label className="dub-offset">{shot.label} · 入声
          <input type="range" aria-label="镜内入声时间" min="0.1" max={duration - 0.5} step="0.1" disabled={saving} value={offset ?? 0.1}
            onChange={e => {const value = Number(e.target.value); setOffsets({...offsets,[shotId]:value}); selectShot(shotId,value);}} />
          <output>{offset == null ? '自动' : (shot.start_seconds + offset).toFixed(1) + ' s'}</output>
          {offset != null && <button type="button" className="text-button" disabled={saving} onClick={() => {onEdit?.(); const next={...offsets}; delete next[shotId]; setOffsets(next);}}>恢复自动</button>}
        </label>
        <VoicePreview text={line(shot)} duration={available} voice={voice} delivery={narrationDelivery(spoken.indexOf(shot), spoken.length)} disabled={!isAvailable || saving} />
      </>}
      <div className="voice-studio-actions"><button className="button button-primary" type="button" disabled={disabled || !isAvailable || saving || !shots.some((item) => line(item).trim())} onClick={save}>{saving && <LoaderCircle className="spin" size={15} />}{saving ? '正在重新配音…' : '生成配音版'}</button>{captionsUrl && <a className="button button-secondary" href={captionsUrl} download>下载字幕</a>}</div>
      <p className="voice-reassurance" role="status">{saving ? '正在逐镜合成旁白和字幕，完成后会切换到新版。' : '保留原画面和原成片，可切换画幅导出新版。'}</p>
    </>}
    {[...(error ? [error] : []), ...warnings].map((warning) => <p key={warning} className="warning-copy" role="status">{warning}</p>)}
  </div>;
}
