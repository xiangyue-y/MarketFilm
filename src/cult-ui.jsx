// Adapted from Cult UI's Halo Segmented, Halo Dropzone and Halo Progress.
// Source: https://github.com/nolly-studio/cult-ui/tree/d71b1428b811c2779d46ea41b7ef8c9f9c9991c2/apps/www/registry/default/ui
// MIT license: /licenses/cult-ui.txt
import { useLayoutEffect, useRef, useState } from 'react';
import { Progress } from '@base-ui/react/progress';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { m, useReducedMotion } from 'motion/react';
import { LoaderCircle, Upload } from 'lucide-react';
import { useLiquidGlass } from './useLiquidGlass.js';

const layoutSpring = { type: 'spring', bounce: 0.12, damping: 34, stiffness: 420 };

export function HaloSegmented({ label, items, value, onValueChange }) {
  const reduceMotion = useReducedMotion();
  const track = useRef(null);
  const indicator = useRef(null);
  const buttons = useRef(new Map());
  const [thumb, setThumb] = useState({ x: 0, width: 0 });
  const refreshGlass = useLiquidGlass(track, indicator);

  useLayoutEffect(() => {
    const rail = track.current;
    const active = buttons.current.get(value);
    if (!rail || !active) return;

    function measure() {
      const left = rail.getBoundingClientRect().left;
      const rect = active.getBoundingClientRect();
      const x = rect.left - left;
      const width = rect.width;
      setThumb((current) => current.x === x && current.width === width ? current : { x, width });
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    observer.observe(active);
    return () => observer.disconnect();
  }, [value]);

  return <div className="halo-segmented" ref={track}>
    <span className="glass-base" aria-hidden="true" />
    <m.span ref={indicator} className="glass-chrome halo-segmented-thumb" aria-hidden="true" initial={false}
      animate={thumb} onUpdate={refreshGlass} transition={reduceMotion ? { duration: 0 } : layoutSpring} />
    <ToggleGroup className="halo-segmented-items" aria-label={label} value={[value]} multiple={false}
      onValueChange={([next]) => { if (next && next !== value) onValueChange(next); }}>
      {items.map((item) => <Toggle key={item.value} value={item.value} className="halo-segmented-option"
        ref={(element) => {
          if (element) buttons.current.set(item.value, element);
          else buttons.current.delete(item.value);
        }}>
        {item.label}
      </Toggle>)}
    </ToggleGroup>
  </div>;
}

export function HaloDropzone({ accept, formatHint, busy, disabled, onFiles }) {
  const input = useRef(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const available = !disabled && !busy;
  const title = busy ? '正在保存图片…' : dragging && available ? '松开即可上传' : '拖放图片，或点击上传';
  const Icon = busy ? LoaderCircle : Upload;

  function emitFiles(list) {
    if (available && list?.length) onFiles(Array.from(list));
  }

  return <div className="halo-dropzone" data-dragging={dragging && available || undefined}
    onDragEnter={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      if (!available) return;
      dragDepth.current += 1;
      setDragging(true);
    }}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = available ? 'copy' : 'none';
    }}
    onDragLeave={() => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragging(false);
    }}
    onDrop={(event) => {
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      emitFiles(event.dataTransfer.files);
    }}>
    <input ref={input} type="file" accept={accept} disabled={!available} hidden onChange={(event) => {
      emitFiles(event.currentTarget.files);
      event.currentTarget.value = '';
    }} />
    <button className="halo-dropzone-button" type="button" disabled={!available} aria-busy={busy || undefined}
      onClick={() => input.current?.click()}>
      <span className="halo-dropzone-icon"><Icon size={18} aria-hidden="true" className={busy ? 'spin' : undefined} /></span>
      <span className="halo-dropzone-text"><strong>{title}</strong><small>{formatHint}</small></span>
    </button>
  </div>;
}

export function HaloProgress({ value, label }) {
  const reduceMotion = useReducedMotion();
  const ratio = Math.min(1, Math.max(0, value / 100));
  return <Progress.Root className="halo-progress" value={value} aria-label={label}>
    <Progress.Track className="halo-progress-track">
      <m.div className="halo-progress-fill" aria-hidden="true" initial={false}
        animate={{ scaleX: ratio }} transition={reduceMotion ? { duration: 0 } : layoutSpring} />
    </Progress.Track>
  </Progress.Root>;
}
