import { useRef, useState } from 'react';
import { Captions, Film, Mic, Music2 } from 'lucide-react';
import { minimumCaptionSeconds } from '../protocol/ad-finish.mjs';

function TimingInput({ label, time, onCommit, disabled }) {
  return <label className="field-label">{label}
    <input key={time} type="number" min="0" step="0.01" defaultValue={time} disabled={disabled}
      onBlur={(event) => {
        const input = event.currentTarget;
        if (!Number.isFinite(input.valueAsNumber) || !onCommit(input.valueAsNumber)) input.value = time;
      }}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
  </label>;
}

export default function FinishTimeline({
  duration, time, onSeek, ready, shots, voice, captions, music, selected, onSelectCaption, onCaptionChange, onResetCaption, pending, thumbs, onSelectShot, onMusic,
}) {
  const [dragCue, setDragCue] = useState(null);
  const drag = useRef(null);
  const moved = useRef(false);
  const caption = captions.find((cue) => cue.shotId === selected);
  const ticks = [0, ...shots.slice(1).map((shot) => shot.start_seconds), duration];

  function moveCaption(event, cue) {
    const motion = drag.current;
    if (!motion || motion.cue.shotId !== cue.shotId) return;
    const delta = (event.clientX - motion.x) * duration / motion.width;
    const shot = shots.find(({ id }) => id === cue.shotId);
    const length = cue.end - cue.start;
    const start = Math.max(shot.start_seconds, Math.min(shot.end_seconds - length, cue.start + delta));
    const updated = { ...cue, start: Math.round(start * 1000) / 1000, end: Math.round((start + length) * 1000) / 1000 };
    if (event.type === 'pointerup') {
      drag.current = null;
      setDragCue(null);
      if (Math.abs(event.clientX - motion.x) >= 3) {
        moved.current = true;
        onSelectCaption(updated.shotId);
        onCaptionChange(updated);
        onSeek(updated.start);
      }
    } else if (Math.abs(event.clientX - motion.x) >= 3) setDragCue(updated);
  }

  const lanes = [
    { label: '镜头', icon: Film, kind: 'picture', clips: shots.map((shot) => ({
      id: shot.id, text: shot.label, start: shot.start_seconds, end: shot.end_seconds, thumb: thumbs[shot.id],
    })) },
    { label: '旁白', icon: Mic, kind: 'voice', clips: voice.filter((cue) => cue.spoken) },
    { label: '配乐', icon: Music2, kind: 'music', clips: music ? [{ id: 'score', text: music, start: 0, end: duration }] : [] },
    { label: '字幕', icon: Captions, kind: 'caption', clips: captions },
  ];

  return <div className="finish-timeline" aria-label="成片多轨时间轴" role="group">
    <div className="finish-ticks" aria-hidden="true">
      {ticks.map((tick) => <span key={tick} style={{ left: 100 * tick / duration + '%' }}>{tick} 秒</span>)}
    </div>
    {lanes.map(({ label, icon: Icon, kind, clips }) => <div className="finish-lane" key={kind}>
      <span className="finish-lane-label"><Icon size={14} aria-hidden="true" />{label}</span>
      <div className="finish-lane-track" role="group" aria-label={label + '轨'}>
        {clips.length ? clips.map((clip) => {
          const shown = kind === 'caption' && dragCue?.shotId === clip.shotId ? dragCue : clip;
          const editable = kind === 'caption' && !pending;
          return <button type="button" key={clip.id || clip.shotId} className="finish-lane-clip" data-kind={kind}
            style={{ left: 100 * shown.start / duration + '%', width: 100 * (shown.end - shown.start) / duration + '%' }}
            aria-pressed={kind === 'caption' ? selected === clip.shotId : time >= clip.start && time < clip.end}
            aria-label={`${label} · ${clip.text} · ${clip.start} 至 ${clip.end} 秒`}
            disabled={!ready} title={clip.text}
            onPointerDown={editable ? (event) => {
              if (event.button !== 0) return;
              const width = event.currentTarget.parentElement.getBoundingClientRect().width;
              moved.current = false;
              drag.current = { cue: clip, x: event.clientX, width };
              event.currentTarget.setPointerCapture(event.pointerId);
            } : undefined}
            onPointerMove={editable ? (event) => moveCaption(event, clip) : undefined}
            onPointerUp={editable ? (event) => moveCaption(event, clip) : undefined}
            onPointerCancel={() => { drag.current = null; setDragCue(null); }}
            onClick={(event) => {
              if (kind === 'caption') {
                if (event.detail && moved.current) { moved.current = false; return; }
                onSelectCaption(clip.shotId);
              }
              if (kind === 'picture') onSelectShot?.(clip.id);
              if (kind === 'music') onMusic?.();
              onSeek(clip.start);
            }}>
            {clip.thumb && <img src={clip.thumb} alt="" />}
            <span>{kind === 'picture' && clip.id === 'cta' ? '片尾' : clip.text}</span>
          </button>;
        }) : <span className="finish-lane-empty">{kind === 'voice' ? '无旁白' : kind === 'caption' ? '无字幕' : '无配乐'}</span>}
        <span className="finish-lane-playhead" style={{ left: 100 * time / duration + '%' }} aria-hidden="true" />
      </div>
    </div>)}
    {caption && <div className="finish-caption-editor">
      <label className="field-label">字幕文字<input value={caption.text} maxLength={120} disabled={pending}
        onChange={(event) => onCaptionChange({ ...caption, text: event.target.value })} /></label>
      <TimingInput label="开始（秒）" time={caption.start} disabled={pending} onCommit={(start) => {
        const shot = shots.find(({ id }) => id === caption.shotId);
        if (start < shot.start_seconds || Math.round((caption.end - start) * 1000) < minimumCaptionSeconds * 1000) return false;
        onCaptionChange({ ...caption, start: Math.round(start * 1000) / 1000 });
        return true;
      }} />
      <TimingInput label="结束（秒）" time={caption.end} disabled={pending} onCommit={(end) => {
        const shot = shots.find(({ id }) => id === caption.shotId);
        if (end > shot.end_seconds || Math.round((end - caption.start) * 1000) < minimumCaptionSeconds * 1000) return false;
        onCaptionChange({ ...caption, end: Math.round(end * 1000) / 1000 });
        return true;
      }} />
      <button className="text-button" type="button" disabled={pending} onClick={() => onResetCaption(caption.shotId)}>还原本句</button>
    </div>}
  </div>;
}
