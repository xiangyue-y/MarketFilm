import { useLayoutEffect, useRef, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { useLiquidGlass } from './useLiquidGlass.js';

const selectionSpring = { type: 'spring', bounce: .08, damping: 34, stiffness: 430 };
const emptyBounds = { x: 0, y: 0, width: 0, height: 0 };

export function GlassRail({ as: Tag = 'div', className = '', selected, children, ...props }) {
  const root = useRef(null);
  const glass = useRef(null);
  const lens = useRef(null);
  const selectable = selected !== undefined;
  const refreshLens = useLiquidGlass(root, glass, true, selectable ? lens : null);
  const reducedMotion = useReducedMotion();
  const [bounds, setBounds] = useState(null);

  useLayoutEffect(() => {
    const rail = root.current;
    const target = selected && rail?.querySelector(`[data-glass-option="${CSS.escape(selected)}"]`);
    if (!target) {
      setBounds(null);
      return;
    }

    function measure() {
      const container = rail.getBoundingClientRect();
      const item = target.getBoundingClientRect();
      const next = { x: item.left - container.left, y: item.top - container.top, width: item.width, height: item.height };
      setBounds((current) => current && Object.keys(next).every((key) => current[key] === next[key]) ? current : next);
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    observer.observe(target);
    return () => observer.disconnect();
  }, [selected]);

  return <Tag {...props} ref={root} className={'glass-rail ' + className}>
    <span className="glass-base" aria-hidden="true" />
    <span ref={glass} className="glass-chrome glass-plane" aria-hidden="true" />
    {selectable && <m.span ref={lens} className="glass-chrome glass-selection" hidden={!bounds} aria-hidden="true"
      initial={false} animate={bounds ?? emptyBounds} onUpdate={refreshLens}
      transition={reducedMotion ? { duration: 0 } : selectionSpring} />}
    {children}
  </Tag>;
}

export function GlassMediaFigure({ className = '', label, children, style }) {
  const root = useRef(null);
  const badge = useRef(null);
  useLiquidGlass(root, badge);

  return <figure ref={root} className={'glass-media ' + className} style={style}>
    <span className="glass-media-base" aria-hidden="true" />
    {children}
    <figcaption ref={badge} className="glass-chrome glass-badge media-comparison-label">{label}</figcaption>
  </figure>;
}
