import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { BuddyWindowPayload, CardToastPayload, DroidHudBridge } from '../types/global';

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
    onCardToastData: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen<CardToastPayload>('toast:data', (ev) => {
        if (!disposed) cb(ev.payload);
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    openBuddyWindow: (payload) => invoke('buddy_open', { payload }),
    updateBuddyData: (payload) => invoke('buddy_update', { payload }),
    closeBuddyWindow: () => invoke('buddy_close'),
    resizeBuddyWindow: (width, height, finalize = false, x, y) =>
      invoke('buddy_resize', { width, height, finalize, x, y }),
    markBuddyReady: () => invoke<BuddyWindowPayload | null>('buddy_mark_ready'),
    onBuddyData: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen<BuddyWindowPayload>('buddy:data', (ev) => {
        if (!disposed) cb(ev.payload);
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
    onBuddyWindowClosed: (cb) => {
      let unsub: (() => void) | null = null;
      let disposed = false;
      void listen('hud:buddy-window-closed', () => {
        if (!disposed) cb();
      }).then((u) => {
        if (disposed) u();
        else unsub = u;
      });
      return () => {
        disposed = true;
        unsub?.();
      };
    },
  };
}

/**
 * Installs a lightweight `window.droidHud` bridge for secondary overlay windows
 * (`?window=toast`, `?window=buddy`) so they never parse OCR or scanner modules.
 */
export function installOverlayTauriBridgeIfPresent(): void {
  if (typeof window === 'undefined') return;
  if (window.droidHud?.isElectron) return;
  const isTauri = Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
  if (!isTauri) return;

  installDragRegionListener();

  const overlayBridge = {
    isElectron: true,
    ...createOverlayBridgeMethods(),
  } as unknown as DroidHudBridge;

  window.droidHud = overlayBridge;
}
