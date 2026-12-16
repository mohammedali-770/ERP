import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { registerShell } from './offline.ts';
import '@fontsource/tajawal/400.css';
import '@fontsource/tajawal/500.css';
import '@fontsource/tajawal/700.css';
import './style.css';

const root = document.getElementById('root');
if (root === null) throw new Error('#root is missing from index.html');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Keeps the console's own page and files so a reload without a connection still opens
// (public/sw.js); a production build only.
void registerShell(import.meta.env.PROD, 'serviceWorker' in navigator ? navigator.serviceWorker : undefined);
