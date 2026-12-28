import { afterEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn(async () => null);
const isTauriMock = vi.fn(() => true);
const listenMock = vi.fn(async () => () => {});

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
  isTauri: () => isTauriMock(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: listenMock,
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    startDragging: vi.fn(async () => {}),
  }),
}));

describe('overlayBridge', () => {
  afterEach(() => {
    invokeMock.mockClear();
    isTauriMock.mockReset();
    isTauriMock.mockReturnValue(true);
    listenMock.mockClear();
    delete (globalThis as { window?: unknown }).window;
  });

  it('installs toast and buddy IPC bindings without scanner methods when Tauri is present', async () => {
    const fakeWindow: Record<string, unknown> = {
      __TAURI_INTERNALS__: {},
    };
    (globalThis as { window?: unknown }).window = fakeWindow;

    const { installOverlayTauriBridgeIfPresent } = await import('../overlayBridge');
    installOverlayTauriBridgeIfPresent();

    const bridge = fakeWindow.droidHud as Record<string, unknown> | undefined;
    expect(bridge).toBeDefined();
    expect(bridge?.isDesktop).toBe(true);
    expect(typeof bridge?.markToastReady).toBe('function');
    expect(typeof bridge?.onCardToastData).toBe('function');
    expect(typeof bridge?.resizeCardToast).toBe('function');
    expect(typeof bridge?.markBuddyReady).toBe('function');
    expect(typeof bridge?.onBuddyData).toBe('function');
    expect(typeof bridge?.closeBuddyWindow).toBe('function');
    expect(typeof bridge?.resizeBuddyWindow).toBe('function');
    expect(bridge?.scanScreen).toBeUndefined();
    expect(bridge?.inspectVision).toBeUndefined();

    await (bridge?.markToastReady as () => Promise<unknown>)();
    await (bridge?.markBuddyReady as () => Promise<unknown>)();
    expect(invokeMock).toHaveBeenCalledWith('toast_ready');
    expect(invokeMock).toHaveBeenCalledWith('buddy_mark_ready');
  });
});
