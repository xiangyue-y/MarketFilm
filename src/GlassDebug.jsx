import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { DEFAULTS } from './vendor/liquidglass.js';
import { GlassDebugContext, playgroundDefaults, studioGlassDefaults } from './useLiquidGlass.js';
import './glass-debug.css';

const groups = [
  {
    label: '折射与光线',
    sliders: [
      ['refraction', '折射', 0, 2, .01],
      ['blurAmount', '模糊', 0, 1, .01],
      ['chromAberration', '色散', 0, .3, .005],
      ['edgeHighlight', '边缘高光', 0, 1, .01],
      ['specular', '镜面反光', 0, 1, .01],
      ['fresnel', '菲涅耳反射', 0, 2, .01],
      ['distortion', '微畸变', 0, 1, .01],
      ['opacity', '不透明度', 0, 1, .01],
      ['brightness', '亮度', -.5, .5, .01],
      ['saturation', '饱和度', -1, 1, .01],
      ['tintStrength', '冷色染色', 0, 1, .01],
    ],
  },
  {
    label: '形状与阴影',
    sliders: [
      ['cornerRadius', '圆角', 0, 100, 1],
      ['zRadius', '边缘曲率深度', 1, 100, 1],
      ['shadowOpacity', '阴影不透明度', 0, 1, .01],
      ['shadowSpread', '阴影扩散', 0, 40, 1],
      ['shadowOffsetY', '阴影垂直偏移', -12, 12, 1],
    ],
  },
];

const officialDefaults = { ...DEFAULTS, ...playgroundDefaults };
const officialValues = Object.fromEntries(Object.keys(studioGlassDefaults).map((key) => [key, officialDefaults[key]]));

export default function GlassDebug({ children }) {
  const [values, setValues] = useState(studioGlassDefaults);
  const [open, setOpen] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [copyState, setCopyState] = useState('');
  const config = JSON.stringify(values);

  useEffect(() => {
    const root = document.getElementById('root');
    const check = () => setRendering(Boolean(root.querySelector('.glass-chrome[data-glass="active"]')));
    const observer = new MutationObserver(check);
    observer.observe(root, { attributes: true, attributeFilter: ['data-glass'], childList: true, subtree: true });
    check();
    return () => observer.disconnect();
  }, []);

  function change(key, value) {
    setValues((current) => ({ ...current, [key]: Number(value) }));
    setCopyState('');
  }

  function reset() {
    setValues(officialValues);
    setCopyState('');
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(values, null, 2));
      setCopyState('copied');
    } catch {
      setCopyState('manual');
    }
  }

  return <GlassDebugContext.Provider value={config}>
    {children}
    {createPortal(
      <aside className="glass-debug" aria-label="液态玻璃调试">
        <button className="glass-debug-toggle" type="button" onClick={() => setOpen((current) => !current)}
          aria-controls="glass-debug-panel" aria-expanded={open}>
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>玻璃调试</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <section id="glass-debug-panel" hidden={!open}>
          <p className="glass-debug-status">当前页面 · {rendering ? '实时预览' : '静态预览'}</p>
          <div className="glass-debug-controls">
            {groups.map(({ label, sliders }) => <fieldset key={label}>
              <legend>{label}</legend>
              {sliders.map(([key, name, min, max, step]) => <label key={key} className="glass-debug-slider">
                <span>{name}</span>
                <output>{values[key]}</output>
                <input aria-label={name} type="range" min={min} max={max} step={step} value={values[key]}
                  onChange={(event) => change(key, event.currentTarget.value)} />
              </label>)}
              {label === '形状与阴影' && <label className="glass-debug-bevel">
                <span>曲面模式</span>
                <select value={values.bevelMode} onChange={(event) => change('bevelMode', event.currentTarget.value)}>
                  <option value="0">双凸玻璃</option>
                  <option value="1">穹顶透镜</option>
                </select>
              </label>}
            </fieldset>)}
          </div>
          <div className="glass-debug-actions">
            <button className="button button-secondary" type="button" onClick={reset}>恢复官网默认</button>
            <button className="button button-primary" type="button" onClick={() => void copy()}>复制参数</button>
          </div>
          {copyState === 'copied' && <p className="glass-debug-copy" role="status">参数已复制</p>}
          {copyState === 'manual' && <textarea className="glass-debug-copy" aria-label="复制当前参数" readOnly
            value={JSON.stringify(values, null, 2)} onFocus={(event) => event.currentTarget.select()} />}
        </section>
      </aside>,
      document.body,
    )}
  </GlassDebugContext.Provider>;
}
