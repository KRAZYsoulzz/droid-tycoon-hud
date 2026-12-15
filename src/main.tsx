import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { FloatingCardToastApp } from './components/FloatingCardToastApp';
import { installTauriBridgeIfPresent } from './lib/nativeBridge';
import './index.css';

installTauriBridgeIfPresent();

const isToastWindow =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('window') === 'toast';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isToastWindow ? <FloatingCardToastApp /> : <App />}
  </StrictMode>
);
