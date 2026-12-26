import React from 'react';
import ReactDOM from 'react-dom/client';
import { configureViewer } from '@pascal-app/viewer';
import { useGLTF } from '@react-three/drei';
import App from './App';
import './index.css';
import { addCollection } from '@iconify/react';
import editorIcons from './scene/offline-icons.json';

for (const collection of editorIcons) {
  // JSON arrays infer optional keys for icons present only in other collections.
  const icons: Parameters<typeof addCollection>[0]['icons'] = {};
  for (const [name, icon] of Object.entries(collection.icons)) {
    if (icon) icons[name] = icon;
  }
  const { prefix, width, height, aliases } = collection;
  addCollection({ prefix, width, height, icons, aliases });
}

useGLTF.setDecoderPath('/pascal-studio/decoders/draco/');

// Configure viewer assets strictly offline/local so zero external CDN fetches occur
configureViewer({
  assetsBaseUrl: '',
  sfxBaseUrl: '/pascal-studio/assets/sfx',
  iconsBaseUrl: '/pascal-studio/icons',
  decoders: {
    dracoPath: '/pascal-studio/decoders/draco/',
    basisPath: '/pascal-studio/decoders/basis/',
  },
});

// Global error handlers to display any uncaught runtime exceptions visibly
window.onerror = (message, source, lineno, colno, error) => {
  console.error('Global window.onerror caught:', message, source, lineno, colno, error);
  const container = document.getElementById('studio-global-error-banner');
  if (!container) {
    const banner = document.createElement('div');
    banner.id = 'studio-global-error-banner';
    banner.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:999999;background:#991b1b;color:#ffffff;padding:12px 16px;font-family:monospace;font-size:12px;white-space:pre-wrap;box-shadow:0 4px 6px rgba(0,0,0,0.3);';
    banner.innerText = `[Pascal Studio Runtime Error]\n${String(message)}\nat ${source}:${lineno}:${colno}`;
    document.body.appendChild(banner);
  }
};

window.onunhandledrejection = (event) => {
  console.error('Global onunhandledrejection caught:', event.reason);
  const container = document.getElementById('studio-global-error-banner');
  if (!container) {
    const banner = document.createElement('div');
    banner.id = 'studio-global-error-banner';
    banner.style.cssText =
      'position:fixed;top:0;left:0;right:0;z-index:999999;background:#991b1b;color:#ffffff;padding:12px 16px;font-family:monospace;font-size:12px;white-space:pre-wrap;box-shadow:0 4px 6px rgba(0,0,0,0.3);';
    banner.innerText = `[Pascal Studio Unhandled Rejection]\n${event.reason?.stack || event.reason?.message || String(event.reason)}`;
    document.body.appendChild(banner);
  }
};

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
