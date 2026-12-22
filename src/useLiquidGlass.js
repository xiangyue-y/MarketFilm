import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react';

// The official playground changes these two optical defaults from the library.
export const playgroundDefaults = { blurAmount: 0.25, cornerRadius: 40 };
export const studioGlassDefaults = {
  refraction: 0.69,
  blurAmount: 0.25,
  chromAberration: 0.05,
  edgeHighlight: 0.05,
  specular: 0,
  fresnel: 1,
  distortion: 0,
  opacity: 1,
  brightness: -0.04,
  saturation: 0.4,
  tintStrength: 0,
  cornerRadius: 40,
  zRadius: 50,
  shadowOpacity: 0.3,
  shadowSpread: 10,
  shadowOffsetY: 1,
  bevelMode: 0,
};
export const GlassDebugContext = createContext(null);

const buttonDefaults = { ...studioGlassDefaults, button: true };
let webGLAvailable;
const mediaPaintEvents = ['load', 'loadeddata', 'seeked', 'pause', 'ended', 'emptied'];

function supportsWebGL() {
  if (webGLAvailable === undefined) {
    const gl = document.createElement('canvas').getContext('webgl');
    webGLAvailable = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return webGLAvailable;
}

export function useLiquidGlass(rootRef, surfaceRef, enabled = true, overlayRef = null, button = false) {
  const instance = useRef(null);
  const config = useContext(GlassDebugContext);
  const debugConfig = useRef(config);
  const refresh = useCallback(() => instance.current?.markChanged(overlayRef?.current ?? surfaceRef.current), [surfaceRef, overlayRef]);

  useLayoutEffect(() => {
    debugConfig.current = config;
    for (const layer of [surfaceRef.current, overlayRef?.current]) {
      if (layer?.dataset.glass === 'active' && config !== null) layer.dataset.config = config;
    }
  }, [config, surfaceRef, overlayRef]);

  useEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    if (!enabled || !root || surface?.parentElement !== root) return;
    const overlay = overlayRef?.current;
    const layers = overlay?.parentElement === root ? [surface, overlay] : [surface];

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let starting = false;
    let paintCheck;
    let glass;

    function detach() {
      cancelAnimationFrame(paintCheck);
      for (const layer of layers) {
        delete layer.dataset.glass;
        delete layer.dataset.config;
      }
      if (instance.current === glass) instance.current = null;
      glass?.destroy();
      glass = undefined;
    }

    function showWhenPainted(frames = 12) {
      const canvas = surface.querySelector(':scope > canvas');
      if (!canvas) return;
      // Keep the fallback visible until the shader has actually written to the canvas.
      try {
        const ctx = canvas.getContext('2d');
        if (ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data[3] > 0) {
          for (const layer of layers) {
            layer.dataset.glass = 'active';
            if (debugConfig.current !== null) layer.dataset.config = debugConfig.current;
          }
        } else if (frames > 0) {
          paintCheck = requestAnimationFrame(() => showWhenPainted(frames - 1));
        } else {
          detach();
        }
      } catch {
        detach();
      }
    }

    async function sync() {
      if (motion.matches) {
        detach();
        return;
      }
      if (disposed || starting || glass) return;
      starting = true;
      try {
        if (!supportsWebGL()) return;
        const { LiquidGlass } = await import('./vendor/liquidglass.js');
        if (disposed || motion.matches) return;
        glass = await LiquidGlass.init({
          root,
          glassElements: layers,
          defaults: button ? buttonDefaults : studioGlassDefaults,
        });
        if (disposed || motion.matches) detach();
        else {
          instance.current = glass;
          paintCheck = requestAnimationFrame(() => showWhenPainted());
        }
      } catch {
        detach();
      } finally {
        starting = false;
      }
    }

    const refreshMedia = () => glass?.markChanged();
    for (const event of mediaPaintEvents) root.addEventListener(event, refreshMedia, true);
    motion.addEventListener('change', sync);
    void sync();
    return () => {
      disposed = true;
      detach();
      for (const event of mediaPaintEvents) root.removeEventListener(event, refreshMedia, true);
      motion.removeEventListener('change', sync);
    };
  }, [rootRef, surfaceRef, enabled, overlayRef, button]);

  return refresh;
}
