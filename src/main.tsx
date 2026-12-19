import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { FloatingCardToastApp } from './components/FloatingCardToastApp';
import { FloatingBuddyApp } from './components/FloatingBuddyApp';
import { installTauriBridgeIfPresent } from './lib/nativeBridge';
import './index.css';

installTauriBridgeIfPresent();

const windowParam =
  typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('window')
    : null;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {windowParam === 'toast' ? (
      <FloatingCardToastApp />
    ) : windowParam === 'buddy' ? (
      <FloatingBuddyApp />
    ) : (
      <App />
    )}
  </StrictMode>
);
