import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BuddyWindowPayload,
  CardToastPayload,
  DroidHudBridge,
  ScannerPushEvent,
  UpdateStatusEvent,
} from '../../types/global';
import type { OcrTextBox } from '../textFirstParser';

type MockListenHandler = (ev: { payload: unknown }) => void;

interface MockListenEntry {
  eventName: string;
  handler: MockListenHandler;
  unsub: ReturnType<typeof vi.fn<() => void>>;
  resolveListen: () => void;
}

const mockInvoke = vi.fn<(cmd: string, args?: unknown) => Promise<unknown>>();
const mockIsTauri = vi.fn<() => boolean>(() => true);
const mockListenEntries: MockListenEntry[] = [];
let autoResolveListen = true;

const mockListen = vi.fn((eventName: string, handler: MockListenHandler) => {
  const unsub = vi.fn<() => void>();
  let resolvePromise!: (fn: () => void) => void;
  const promise = new Promise<() => void>((resolve) => {
    resolvePromise = resolve;
  });
  const entry: MockListenEntry = {
    eventName,
    handler,
    unsub,
    resolveListen: () => resolvePromise(unsub),
  };
  mockListenEntries.push(entry);
  if (autoResolveListen) {
    resolvePromise(unsub);
  }
  return promise;
});

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args?: unknown) => mockInvoke(cmd, args),
  isTauri: () => mockIsTauri(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (eventName: string, handler: MockListenHandler) => mockListen(eventName, handler),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    startDragging: vi.fn().mockResolvedValue(undefined),
  }),
}));

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

function makeBox(text: string, x0: number, y0: number, x1: number, y1: number): OcrTextBox {
  return {
    text,
    mean: 0.98,
    box: [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
  };
}

describe('nativeBridge', () => {
  let bridge: DroidHudBridge;
  let originalWindow: typeof globalThis.window | undefined;
  let originalDocument: typeof globalThis.document | undefined;

  beforeEach(async () => {
    mockInvoke.mockReset();
    mockIsTauri.mockReset();
    mockIsTauri.mockReturnValue(true);
    mockListen.mockClear();
    mockListenEntries.length = 0;
    autoResolveListen = true;

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'scanner_monitors') return [];
      return { ok: true };
    });

    originalWindow = globalThis.window;
    originalDocument = globalThis.document;

    const fakeWindow = {
      __TAURI_INTERNALS__: {},
      screen: { width: 1920, height: 1080 },
    } as unknown as Window & typeof globalThis;

    const fakeDocument = {
      addEventListener: vi.fn(),
    } as unknown as Document;

    Object.defineProperty(globalThis, 'window', {
      value: fakeWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: fakeDocument,
      configurable: true,
      writable: true,
    });

    const { installTauriBridgeIfPresent } = await import('../nativeBridge');
    installTauriBridgeIfPresent();
    if (!window.droidHud) {
      throw new Error('Expected installTauriBridgeIfPresent to install window.droidHud');
    }
    expect(window.droidHud.isDesktop).toBe(true);
    bridge = window.droidHud;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
    if (originalDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, 'document', {
        value: originalDocument,
        configurable: true,
        writable: true,
      });
    }
  });

  describe('single-event subscriptions and disposal lifecycle', () => {
    it('forwards events before normal disposal, invokes unsub on cleanup, and suppresses late callbacks', async () => {
      const cb = vi.fn();
      const dispose = bridge.onUpdaterStatus!(cb);
      await flushMicrotasks();

      expect(mockListenEntries).toHaveLength(1);
      const entry = mockListenEntries[0];
      expect(entry.eventName).toBe('updater:status');

      const status: UpdateStatusEvent = { state: 'available', version: '2.1.0' };
      entry.handler({ payload: status });
      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith(status);

      dispose();
      expect(entry.unsub).toHaveBeenCalledTimes(1);

      // Calling dispose again is idempotent
      dispose();
      expect(entry.unsub).toHaveBeenCalledTimes(1);

      // Late callbacks after disposal are suppressed
      entry.handler({ payload: { state: 'downloaded', version: '2.1.0' } });
      expect(cb).toHaveBeenCalledTimes(1);
    });

    it('immediately unsubscribes on resolution and suppresses callbacks when disposed before listen() resolves', async () => {
      autoResolveListen = false;
      const cb = vi.fn();
      const dispose = bridge.onCardToastData!(cb);

      expect(mockListenEntries).toHaveLength(1);
      const entry = mockListenEntries[0];
      expect(entry.eventName).toBe('toast:data');

      // Dispose before listen() resolves
      dispose();
      expect(entry.unsub).not.toHaveBeenCalled();

      // Event arriving before resolution must be suppressed
      const payload: CardToastPayload = { monitorIndex: 0, card: null };
      entry.handler({ payload });
      expect(cb).not.toHaveBeenCalled();

      // Resolving listen() must immediately invoke unsub
      entry.resolveListen();
      await flushMicrotasks();
      expect(entry.unsub).toHaveBeenCalledTimes(1);

      // Event arriving after resolution must also be suppressed
      entry.handler({ payload });
      expect(cb).not.toHaveBeenCalled();
    });

    it('wires all 7 single-event listeners with exact event names and payload handling', async () => {
      const clickThroughCb = vi.fn();
      const triggerScanCb = vi.fn();
      const toggleModeCb = vi.fn();
      const updaterCb = vi.fn();
      const toastCb = vi.fn();
      const buddyDataCb = vi.fn();
      const buddyClosedCb = vi.fn();

      const disposers = [
        bridge.onClickThroughChanged(clickThroughCb),
        bridge.onTriggerScan(triggerScanCb),
        bridge.onToggleMode(toggleModeCb),
        bridge.onUpdaterStatus!(updaterCb),
        bridge.onCardToastData!(toastCb),
        bridge.onBuddyData!(buddyDataCb),
        bridge.onBuddyWindowClosed!(buddyClosedCb),
      ];
      await flushMicrotasks();

      expect(mockListenEntries.map((e) => e.eventName)).toEqual([
        'hud:click-through-changed',
        'hud:trigger-scan',
        'hud:toggle-mode',
        'updater:status',
        'toast:data',
        'buddy:data',
        'hud:buddy-window-closed',
      ]);

      // onClickThroughChanged coerces payload with Boolean(...)
      mockListenEntries[0].handler({ payload: 1 });
      mockListenEntries[0].handler({ payload: 0 });
      expect(clickThroughCb).toHaveBeenNthCalledWith(1, true);
      expect(clickThroughCb).toHaveBeenNthCalledWith(2, false);

      // Zero-arg listeners do not leak Tauri event payloads
      mockListenEntries[1].handler({ payload: { ignored: true } });
      expect(triggerScanCb).toHaveBeenCalledTimes(1);
      expect(triggerScanCb.mock.calls[0]).toEqual([]);

      mockListenEntries[2].handler({ payload: { ignored: true } });
      expect(toggleModeCb).toHaveBeenCalledTimes(1);
      expect(toggleModeCb.mock.calls[0]).toEqual([]);

      const updateEvent: UpdateStatusEvent = { state: 'up-to-date' };
      mockListenEntries[3].handler({ payload: updateEvent });
      expect(updaterCb).toHaveBeenCalledWith(updateEvent);

      const toastPayload: CardToastPayload = { monitorIndex: 1, card: null };
      mockListenEntries[4].handler({ payload: toastPayload });
      expect(toastCb).toHaveBeenCalledWith(toastPayload);

      const buddyPayload: BuddyWindowPayload = {
        friends: [],
        friendProfiles: {},
        shareCode: 'DT-TEST01',
        syncStatus: 'idle',
        syncError: null,
      };
      mockListenEntries[5].handler({ payload: buddyPayload });
      expect(buddyDataCb).toHaveBeenCalledWith(buddyPayload);

      mockListenEntries[6].handler({ payload: { ignored: true } });
      expect(buddyClosedCb).toHaveBeenCalledTimes(1);
      expect(buddyClosedCb.mock.calls[0]).toEqual([]);

      for (const dispose of disposers) dispose();
      for (const entry of mockListenEntries) {
        expect(entry.unsub).toHaveBeenCalledTimes(1);
      }
    });
  });

  describe('onScannerEvent dual-listener teardown', () => {
    it('registers both scanner:event and tauri:paddle-boxes and tears down both on normal disposal', async () => {
      const cb = vi.fn<(ev: ScannerPushEvent) => void>();
      const dispose = bridge.onScannerEvent!(cb);
      await flushMicrotasks();

      expect(mockListenEntries.map((e) => e.eventName)).toEqual([
        'scanner:event',
        'tauri:paddle-boxes',
      ]);

      const [scannerEntry, boxesEntry] = mockListenEntries;

      scannerEntry.handler({
        payload: { push: true, event: 'worker_error', error: 'test error' },
      });
      expect(cb).toHaveBeenCalledTimes(1);
      expect(cb).toHaveBeenCalledWith({ push: true, event: 'worker_error', error: 'test error' });

      boxesEntry.handler({
        payload: {
          kind: 'hud',
          texts: [makeBox('CREDITS 125K', 20, 20, 220, 52)],
          imgW: 840,
          imgH: 218,
          elapsedMs: 12,
          frameHash: 'h1',
          monitorLabel: 'Monitor 1',
          isManual: false,
          stage: 'hud',
        },
      });
      expect(cb).toHaveBeenCalledTimes(2);

      dispose();
      expect(scannerEntry.unsub).toHaveBeenCalledTimes(1);
      expect(boxesEntry.unsub).toHaveBeenCalledTimes(1);

      // Subsequent events on both channels are suppressed
      scannerEntry.handler({
        payload: { push: true, event: 'worker_error', error: 'after dispose' },
      });
      boxesEntry.handler({
        payload: {
          kind: 'hud',
          texts: [makeBox('CREDITS 999K', 20, 20, 220, 52)],
          imgW: 840,
          imgH: 218,
          elapsedMs: 12,
          frameHash: 'h2',
          monitorLabel: 'Monitor 1',
          isManual: false,
          stage: 'hud',
        },
      });
      expect(cb).toHaveBeenCalledTimes(2);
    });

    it('tears down both listeners when disposed before their listen() promises resolve', async () => {
      autoResolveListen = false;
      const cb = vi.fn<(ev: ScannerPushEvent) => void>();
      const dispose = bridge.onScannerEvent!(cb);

      expect(mockListenEntries.map((e) => e.eventName)).toEqual([
        'scanner:event',
        'tauri:paddle-boxes',
      ]);

      const [scannerEntry, boxesEntry] = mockListenEntries;

      // Resolve only the first listener before disposal; leave the second pending
      scannerEntry.resolveListen();
      await flushMicrotasks();

      dispose();
      expect(scannerEntry.unsub).toHaveBeenCalledTimes(1);
      expect(boxesEntry.unsub).not.toHaveBeenCalled();

      // Resolving the second listener after disposal immediately unsubscribes it
      boxesEntry.resolveListen();
      await flushMicrotasks();
      expect(boxesEntry.unsub).toHaveBeenCalledTimes(1);

      scannerEntry.handler({
        payload: { push: true, event: 'worker_error', error: 'late' },
      });
      boxesEntry.handler({
        payload: {
          kind: 'hud',
          texts: [makeBox('CREDITS 500K', 20, 20, 220, 52)],
          imgW: 840,
          imgH: 218,
          elapsedMs: 10,
          frameHash: 'h3',
          monitorLabel: 'Monitor 1',
          isManual: false,
          stage: 'hud',
        },
      });
      expect(cb).not.toHaveBeenCalled();
    });
  });

  describe('parseVisionInspectPayload parity between scanScreen and inspectVision', () => {
    it('uses identical fallback dimensions, parseTextFirstFrame options, and HUD pass combining in scanScreen and inspectVision', async () => {
      const textFirstParser = await import('../textFirstParser');
      const parseCenterSpy = vi.spyOn(textFirstParser, 'parseTextFirstFrame');
      const parseHudSpy = vi.spyOn(textFirstParser, 'parseHudCropFromTextBoxes');

      const centerTexts: OcrTextBox[] = [makeBox('REBIRTH', 300, 120, 460, 160)];
      const hudTexts: OcrTextBox[] = [makeBox('CREDITS 1.5M', 20, 20, 220, 55)];
      const hudGlareTexts: OcrTextBox[] = [
        makeBox('CREDITS 1.5M', 20, 20, 220, 55),
        makeBox('REBIRTH 12', 20, 140, 200, 175),
      ];
      const scourgedexCells = [{ row: 0, col: 0, filled: true, redRatio: 0.7, darkRatio: 0.1 }];
      const droidexCells = [
        { row: 0, col: 0, filled: true, dominantTier: 'BASE', tierConfidence: 0.9 },
      ];
      const selectDroidSlots = [
        {
          row: 0,
          col: 0,
          cx: 0.5,
          cy: 0.5,
          x0: 0.4,
          y0: 0.4,
          x1: 0.6,
          y1: 0.6,
          variant: 'BASE',
          confidence: 0.9,
          text: 'GNK',
        },
      ];

      // Omit centerW/centerH/hudW/hudH so fallback dimensions (768x432, 840x218) must be used
      const visionPayload = {
        ok: true,
        ocrMs: 42,
        monitorLabel: 'Monitor 2',
        centerTexts,
        scourgedexCells,
        droidexCells,
        droidexActiveTab: 'ALL',
        droidexKyberFilter: 'BLUE',
        selectDroidSlots,
        hudTexts,
        hudGlareTexts,
        hudGlareW: 840,
        hudGlareH: 218,
      };

      mockInvoke.mockImplementation(async (cmd: string) => {
        if (cmd === 'scanner_inspect_vision') return visionPayload;
        return { ok: true };
      });

      const scanResult = await bridge.scanScreen(1);
      const inspectResult = await bridge.inspectVision!(1);

      expect(parseCenterSpy).toHaveBeenCalledTimes(2);
      expect(parseCenterSpy.mock.calls[0]).toEqual(parseCenterSpy.mock.calls[1]);
      expect(parseCenterSpy.mock.calls[0]).toEqual([
        centerTexts,
        768,
        432,
        {
          elapsedMs: 42,
          monitorLabel: 'Monitor 2',
          scourgedexCells,
          droidexCells,
          droidexActiveTab: 'ALL',
          droidexKyberFilter: 'BLUE',
          selectDroidSlots,
        },
      ]);

      // 2 HUD passes per call (primary + glare) => 4 total, first pair identical to second pair
      expect(parseHudSpy).toHaveBeenCalledTimes(4);
      expect(parseHudSpy.mock.calls[0]).toEqual([hudTexts, 840, 218]);
      expect(parseHudSpy.mock.calls[1]).toEqual([hudGlareTexts, 840, 218]);
      expect(parseHudSpy.mock.calls[2]).toEqual(parseHudSpy.mock.calls[0]);
      expect(parseHudSpy.mock.calls[3]).toEqual(parseHudSpy.mock.calls[1]);

      expect(scanResult.ok).toBe(true);
      expect(inspectResult.ok).toBe(true);
      expect(scanResult.screenKind).toBe(inspectResult.screenKind);
      expect(scanResult.elapsedMs).toBe(42);
      expect(inspectResult.elapsedMs).toBe(42);
      expect(inspectResult.width).toBe(768);
      expect(inspectResult.height).toBe(432);
      expect(inspectResult.fullBoxCount).toBe(centerTexts.length);
      expect(inspectResult.hudBoxCount).toBe(hudGlareTexts.length);
    });

    it('preserves exact fallback error strings when scanner_inspect_vision returns ok: false', async () => {
      mockInvoke.mockImplementation(async (cmd: string) => {
        if (cmd === 'scanner_inspect_vision') return { ok: false };
        return { ok: true };
      });

      const scanRes = await bridge.scanScreen();
      const inspectRes = await bridge.inspectVision!();

      expect(scanRes).toEqual({
        ok: false,
        error: 'Native monitor capture failed',
        screenKind: 'hud',
        rois: {},
      });
      expect(inspectRes.ok).toBe(false);
      expect(inspectRes.error).toBe('Native monitor capture failed.');
      expect(inspectRes.screenKind).toBe('hud');
    });
  });
});
