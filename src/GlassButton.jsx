import { useRef } from 'react';
import { useLiquidGlass } from './useLiquidGlass.js';

export default function GlassButton({ as: Tag = 'button', tone = 'primary', type = 'button', disabled, children, ...props }) {
  const root = useRef(null);
  const button = useRef(null);
  useLiquidGlass(root, button, !disabled, null, true);

  return <span ref={root} className="glass-action-wrap" data-tone={tone}>
    <span className="glass-action-light" aria-hidden="true" />
    <Tag {...props} {...(Tag === 'button' ? { type, disabled } : {})} ref={button}
      className={`button button-${tone} glass-chrome glass-action`}>
      {children}
    </Tag>
  </span>;
}
