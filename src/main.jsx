import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { LazyMotion, domAnimation } from 'motion/react';
import App from './App.jsx';
import './style.css';
import './studio.css';
import './planning.css';
import './postproduction.css';

const GlassDebug = lazy(() => import('./GlassDebug.jsx'));
const debugGlass = new URLSearchParams(window.location.search).get('glass-debug') === '1';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <LazyMotion features={domAnimation} strict>
      {debugGlass ? <Suspense fallback={null}><GlassDebug><App /></GlassDebug></Suspense> : <App />}
    </LazyMotion>
  </React.StrictMode>,
);
