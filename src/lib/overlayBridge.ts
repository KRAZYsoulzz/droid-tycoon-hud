import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { BuddyWindowPayload, CardToastPayload, DroidHudBridge } from '../types/global';

export function subscribeTauriEvent<T = unknown>(
  eventName: string,
  handler: (payload: T) => void
): () => void {
  let unsub: (() => void) | null = null;
  let disposed = false;
  void listen<T>(eventName, (ev) => {
    if (!disposed) handler(ev.payload);
  }).then((u) => {
    if (disposed) u();
    else unsub = u;
  });
  return () => {
    if (disposed) return;
    disposed = true;
    const fn = unsub;
    unsub = null;
    fn?.();
  };
}

let dragRegionListenerInstalled = false;

/**
 * Enables native frameless window dragging on `.app-drag` regions in WebView2
 * (Electron handles `-webkit-app-region: drag`, while Tauri uses `startDragging()`).
 */
export function installDragRegionListener(): void {
  if (dragRegionListenerInstalled || typeof document === 'undefined') return;
  dragRegionListenerInstalled = true;
  document.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.app-no-drag, button, input, select, textarea, a')) return;
    if (target.closest('.app-drag')) {
      void getCurrentWindow().startDragging();
    }
  });
}

export type OverlayBridgeMethods = Pick<
  DroidHudBridge,
  | 'showCardToast'
  | 'markToastReady'
  | 'resizeCardToast'
  | 'hideCardToast'
  | 'onCardToastData'
  | 'openBuddyWindow'
  | 'updateBuddyData'
  | 'closeBuddyWindow'
  | 'resizeBuddyWindow'
  | 'markBuddyReady'
  | 'onBuddyData'
  | 'onBuddyWindowClosed'
>;

/**
 * Creates only the lightweight toast and buddy IPC bindings backed by Tauri v2,
 * without importing scanner, OCR, or frame-detector modules.
 */
export function createOverlayBridgeMethods(): OverlayBridgeMethods {
  return {
    showCardToast: (payload, monitorIndex = -1) =>
      invoke('toast_show', { payload, monitorIndex }),
    markToastReady: () => invoke<CardToastPayload | null>('toast_ready'),
    resizeCardToast: (height, monitorIndex = -1) =>
      invoke('toast_resize', { height, monitorIndex }),
    hideCardToast: () => invoke('toast_hide'),
    onCardToastData: (cb) => subscribeTauriEvent<CardToastPayload>('toast:data', cb),
    openBuddyWindow: (payload) => invoke('buddy_open', { payload }),
    updateBuddyData: (payload) => invoke('buddy_update', { payload }),
    closeBuddyWindow: () => invoke('buddy_close'),
    resizeBuddyWindow: (width, height, finalize = false, x, y) =>
      invoke('buddy_resize', { width, height, finalize, x, y }),
    markBuddyReady: () => invoke<BuddyWindowPayload | null>('buddy_mark_ready'),
    onBuddyData: (cb) => subscribeTauriEvent<BuddyWindowPayload>('buddy:data', cb),
    onBuddyWindowClosed: (cb) =>
      subscribeTauriEvent('hud:buddy-window-closed', () => cb()),
  };
}

/**
 * Installs a lightweight `window.droidHud` bridge for secondary overlay windows
 * (`?window=toast`, `?window=buddy`) so they never parse OCR or scanner modules.
 */
export function installOverlayTauriBridgeIfPresent(): void {
  if (typeof window === 'undefined') return;
  if (window.droidHud?.isDesktop) return;
  if (!isTauri()) return;

  installDragRegionListener();

  const overlayBridge = {
    isDesktop: true,
    ...createOverlayBridgeMethods(),
  } as unknown as DroidHudBridge;

  window.droidHud = overlayBridge;
}
