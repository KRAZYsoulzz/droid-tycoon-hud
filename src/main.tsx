import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { installOverlayTauriBridgeIfPresent } from './lib/overlayBridge';
import './index.css';

const windowParam =
  typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('window')
    : null;

if (windowParam === 'toast' || windowParam === 'buddy') {
  installOverlayTauriBridgeIfPresent();
}

const LazyFloatingCardToastApp = lazy(() =>
  import('./components/FloatingCardToastApp').then((m) => ({
    default: m.FloatingCardToastApp,
  }))
);

const LazyFloatingBuddyApp = lazy(() =>
  import('./components/FloatingBuddyApp').then((m) => ({
    default: m.FloatingBuddyApp,
  }))
);

const LazyApp = lazy(async () => {
  const [{ installTauriBridgeIfPresent }, appMod] = await Promise.all([
    import('./lib/nativeBridge'),
    import('./App'),
  ]);
  installTauriBridgeIfPresent();
  return { default: appMod.default };
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      {windowParam === 'toast' ? (
        <LazyFloatingCardToastApp />
      ) : windowParam === 'buddy' ? (
        <LazyFloatingBuddyApp />
      ) : (
        <LazyApp />
      )}
    </Suspense>
  </StrictMode>
);
