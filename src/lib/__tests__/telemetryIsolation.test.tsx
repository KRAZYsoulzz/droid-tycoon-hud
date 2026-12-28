import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { CommandDeck } from '../../components/CommandDeck';
import { CompactHud } from '../../components/CompactHud';
import { MiniHud } from '../../components/MiniHud';
import { TopBarHud } from '../../components/TopBarHud';
import { DroidexView } from '../../components/deck/DroidexView';
import { RebirthRoadmapView } from '../../components/deck/RebirthRoadmapView';
import { telemetryStore } from '../../store/telemetryStore';
import { createDemoBaseInventory, createInitialState } from '../../store/useTrackerStore';
import type { ScannerPushEvent, StreamMetricsEvent } from '../../types/global';
import * as sellAdvisor from '../sellAdvisor';

/**
 * Lightweight in-memory DOM shim sufficient for React 19 createRoot + act in Vitest's node environment,
 * avoiding any extra runtime/test dependencies.
 */
class MiniNode {
  nodeType: number;
  nodeName: string;
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];
  ownerDocument: MiniDocument | null = null;
  protected _text = '';

  constructor(nodeType: number, nodeName: string, doc: MiniDocument | null) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = doc;
  }

  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): MiniNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? this.parentNode.childNodes[idx + 1] ?? null : null;
  }

  get previousSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] ?? null : null;
  }

  get textContent(): string {
    if (this.nodeType === 3 || this.nodeType === 8) return this._text;
    return this.childNodes.map((c) => c.textContent).join('');
  }

  set textContent(val: string) {
    const str = val == null ? '' : String(val);
    if (this.nodeType === 3 || this.nodeType === 8) {
      this._text = str;
      return;
    }
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (str.length > 0 && this.ownerDocument) {
      this.appendChild(this.ownerDocument.createTextNode(str));
    }
  }

  get nodeValue(): string | null {
    return this.nodeType === 3 || this.nodeType === 8 ? this._text : null;
  }

  set nodeValue(val: string | null) {
    this._text = val == null ? '' : String(val);
  }

  appendChild<T extends MiniNode>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends MiniNode>(newNode: T, refNode: MiniNode | null): T {
    if (!refNode) return this.appendChild(newNode);
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) return this.appendChild(newNode);
    newNode.parentNode = this;
    this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }

  removeChild<T extends MiniNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  addEventListener(): void {}
  removeEventListener(): void {}
  dispatchEvent(): boolean {
    return true;
  }
}

class MiniElement extends MiniNode {
  tagName: string;
  namespaceURI: string;
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  value = '';
  checked = false;
  defaultValue = '';
  defaultChecked = false;
  disabled = false;
  type = '';
  title = '';
  className = '';
  id = '';
  tabIndex = 0;
  selected = false;
  defaultSelected = false;

  get options(): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (n: MiniNode) => {
      for (const c of n.childNodes) {
        if (c instanceof MiniElement) {
          if (c.tagName === 'OPTION') out.push(c);
          else walk(c);
        }
      }
    };
    walk(this);
    return out;
  }

  constructor(tagName: string, doc: MiniDocument, ns = 'http://www.w3.org/1999/xhtml') {
    super(1, tagName.toUpperCase(), doc);
    this.tagName = tagName.toUpperCase();
    this.namespaceURI = ns;
  }

  setAttribute(name: string, value: string): void {
    const str = String(value);
    this.attributes.set(name, str);
    if (name === 'class') this.className = str;
    if (name === 'title') this.title = str;
    if (name === 'id') this.id = str;
  }

  setAttributeNS(_ns: string | null, name: string, value: string): void {
    this.setAttribute(name, value);
  }

  getAttribute(name: string): string | null {
    if (name === 'class') return this.className || this.attributes.get(name) || null;
    if (name === 'title') return this.title || this.attributes.get(name) || null;
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name === 'class') this.className = '';
    if (name === 'title') this.title = '';
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  focus(): void {}
  blur(): void {}
  getBoundingClientRect() {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  }
}

class MiniDocument extends MiniNode {
  documentElement: MiniElement;
  body: MiniElement;
  head: MiniElement;
  defaultView: unknown = null;
  activeElement: MiniElement | null = null;

  constructor() {
    super(9, '#document', null);
    this.ownerDocument = this;
    this.documentElement = new MiniElement('html', this);
    this.head = new MiniElement('head', this);
    this.body = new MiniElement('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
  }

  createElement(tag: string): MiniElement {
    return new MiniElement(tag, this);
  }

  createElementNS(ns: string, tag: string): MiniElement {
    return new MiniElement(tag, this, ns);
  }

  createTextNode(text: string): MiniNode {
    const node = new MiniNode(3, '#text', this);
    node.textContent = text;
    return node;
  }

  createComment(text: string): MiniNode {
    const node = new MiniNode(8, '#comment', this);
    node.textContent = text;
    return node;
  }
}

function installDomEnv() {
  const doc = new MiniDocument();
  const storage = new Map<string, string>();
  const win = {
    document: doc,
    location: { search: '', href: 'http://localhost:3000/' },
    navigator: { userAgent: 'vitest' },
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, String(v));
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
      clear: () => storage.clear(),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    requestAnimationFrame: (cb: FrameRequestCallback) => globalThis.setTimeout(() => cb(Date.now()), 0),
    cancelAnimationFrame: (id: number) => globalThis.clearTimeout(id),
    HTMLElement: MiniElement,
    HTMLIFrameElement: class HTMLIFrameElement {},
    Node: MiniNode,
    Element: MiniElement,
    Document: MiniDocument,
    droidHud: undefined as unknown,
  };
  doc.defaultView = win;

  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as Record<string, unknown>).window = win;
  (globalThis as Record<string, unknown>).document = doc;
  (globalThis as Record<string, unknown>).localStorage = win.localStorage;
  (globalThis as Record<string, unknown>).HTMLElement = MiniElement;
  (globalThis as Record<string, unknown>).Element = MiniElement;
  (globalThis as Record<string, unknown>).Node = MiniNode;

  return { doc, win };
}

function makeMetrics(tick: number): StreamMetricsEvent {
  return {
    push: true,
    event: 'stream_metrics',
    fps: 10 + tick,
    captureMs: 2.5 + tick * 0.1,
    width: 1920,
    height: 1080,
    hudScale: 1,
    screenKind: 'game_hud',
    monitorLabel: 'Display 1',
    engine: 'Rust Native',
  };
}

describe('Telemetry Store Isolation & Roadmap Memoization', () => {
  let doc: MiniDocument;
  let win: ReturnType<typeof installDomEnv>['win'];
  const roots: Root[] = [];

  beforeEach(() => {
    const env = installDomEnv();
    doc = env.doc;
    win = env.win;
    telemetryStore.reset();
  });

  afterEach(() => {
    while (roots.length > 0) {
      const root = roots.pop();
      act(() => {
        root?.unmount();
      });
    }
    telemetryStore.reset();
    vi.restoreAllMocks();
  });

  async function mount(element: React.ReactElement) {
    const container = doc.createElement('div');
    doc.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    roots.push(root);
    await act(async () => {
      root.render(element);
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return { container, root };
  }

  it('produces 0 re-renders in App when stream_metrics push events arrive 20 times', async () => {
    let scannerCb: ((ev: ScannerPushEvent) => void) | null = null;
    win.localStorage.setItem('droid_hud_tutorial_seen_v1', '1');
    win.droidHud = {
      isDesktop: true,
      getMonitors: async () => [{ index: 0, label: 'Display 1' }],
      getAppVersion: async () => '2.0.30',
      getPaddleStatus: async () => ({ ready: true, initMs: 12 }),
      setWindowMode: () => {},
      setClickThrough: () => {},
      setCaptureProtection: async () => ({ ok: true }),
      startStream: async () => ({ ok: true }),
      stopStream: async () => ({ ok: true }),
      stopInputHooks: async () => ({ ok: true }),
      onClickThroughChanged: () => () => {},
      onTriggerScan: () => () => {},
      onToggleMode: () => () => {},
      onScannerEvent: (cb: (ev: ScannerPushEvent) => void) => {
        scannerCb = cb;
        return () => {
          scannerCb = null;
        };
      },
      onUpdaterStatus: () => () => {},
      minimize: () => {},
      close: () => {},
    };

    let appRenders = 0;
    const TrackedApp: React.FC = () => {
      appRenders += 1;
      return App();
    };
    const { container } = await mount(<TrackedApp />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(scannerCb).not.toBeNull();
    const baselineRenders = appRenders;

    act(() => {
      for (let i = 1; i <= 20; i++) {
        scannerCb?.(makeMetrics(i));
      }
    });

    expect(appRenders).toBe(baselineRenders);
    expect(telemetryStore.getStreamMetrics()?.fps).toBe(30);
    expect(container.textContent).toContain('Live · 30');
  });

  it('produces 0 re-renders in CommandDeck, CompactHud, MiniHud, TopBarHud, RebirthRoadmapView, and DroidexView across 20 stream_metrics ticks while updating leaf nodes', async () => {
    // Pre-warm lazy CommandDeck tab chunk so Suspense resolves deterministically inside mount's act()
    await import('../../components/deck/WatcherStudioView');
    const baseState = {
      ...createInitialState(true),
      cycleId: 'RBC1' as const,
      currentRebirth: 0,
      autoScanEnabled: true,
      inventory: createDemoBaseInventory(),
    };
    const verdicts = sellAdvisor.evaluateInventory(
      baseState.inventory,
      baseState.cycleId,
      baseState.currentRebirth,
      baseState.advisorOptions
    );
    const remainingNeeds = sellAdvisor.getUpcomingNeeds(
      baseState.inventory,
      baseState.cycleId,
      baseState.currentRebirth,
      'all'
    );
    const noop = () => {};

    const counts: Record<string, number> = {
      CommandDeck: 0,
      CompactHud: 0,
      MiniHud: 0,
      TopBarHud: 0,
      RebirthRoadmapView: 0,
      DroidexView: 0,
    };

    const TrackedCommandDeck: typeof CommandDeck = (props) => {
      counts.CommandDeck += 1;
      return CommandDeck(props);
    };
    const TrackedCompactHud: typeof CompactHud = (props) => {
      counts.CompactHud += 1;
      return CompactHud(props);
    };
    const TrackedMiniHud: typeof MiniHud = (props) => {
      counts.MiniHud += 1;
      return MiniHud(props);
    };
    const TrackedTopBarHud: typeof TopBarHud = (props) => {
      counts.TopBarHud += 1;
      return TopBarHud(props);
    };
    const TrackedRebirthRoadmapView: typeof RebirthRoadmapView = (props) => {
      counts.RebirthRoadmapView += 1;
      return RebirthRoadmapView(props);
    };
    const TrackedDroidexView: typeof DroidexView = (props) => {
      counts.DroidexView += 1;
      return DroidexView(props);
    };

    const { container } = await mount(
      <div>
        <TrackedCommandDeck
          state={baseState}
          verdicts={verdicts}
          activeTab="scanner"
          isScanning={false}
          monitors={[{ index: 0, label: 'Display 1' }]}
          lastScanInfo={null}
          undoNotice={null}
          onUndoNotice={noop}
          onDismissUndo={noop}
          onTabChange={noop}
          onToggleMode={noop}
          onMinimize={noop}
          onClose={noop}
          onChangeCycle={noop}
          onChangeRebirth={noop}
          onCompleteRebirth={noop}
          onUpdateSuperRebirth={noop}
          onPerformSuperRebirth={noop}
          onAddDroid={noop}
          onFulfillRebirthReq={noop}
          onUpdateVariant={noop}
          onUpdateLocation={noop}
          onUpgradeDroid={noop}
          onRemoveDroid={noop}
          onSellAllSafe={noop}
          onToggleDroidex={noop}
          onUpdateAdvisorOptions={noop}
          onScanNow={noop}
          onTestScreenshot={noop}
          onToggleAutoScan={noop}
          onToggleVisitingMode={noop}
          onSetScannerConfig={noop}
          onLoadDemo={noop}
          onClearInventory={noop}
          onOpenTutorial={noop}
          onOpenTip={noop}
          onOpenFeedback={noop}
          friendProfiles={{}}
          friendSyncStatus="idle"
          friendSyncError={null}
          onUpdateFriendSync={noop}
          onAddFriend={() => true}
          onRemoveFriend={noop}
          onRefreshFriends={noop}
        />
        <TrackedCompactHud
          state={baseState}
          verdicts={verdicts}
          isClickThrough={false}
          isScanning={false}
          lastScanInfo={null}
          undoNotice={null}
          onUndoNotice={noop}
          onDismissUndo={noop}
          onToggleMode={noop}
          onToggleClickThrough={noop}
          onScanNow={noop}
          onToggleAutoScan={noop}
          onToggleVisitingMode={noop}
          onChangeCycle={noop}
          onChangeRebirth={noop}
          onCompleteRebirth={noop}
          onUpdateAdvisorOptions={noop}
          onAddDroid={noop}
          onFulfillRebirthReq={noop}
          onUpgradeDroid={noop}
          onRemoveDroid={noop}
          onSellAllSafe={noop}
          onMinimize={noop}
          onClose={noop}
          onOpenTutorial={noop}
          onOpenTip={noop}
          onOpenFeedback={noop}
          friendProfiles={{}}
          onAddFriend={() => true}
          onRemoveFriend={noop}
        />
        <TrackedMiniHud
          state={baseState}
          isClickThrough={false}
          onToggleMode={noop}
          onToggleClickThrough={noop}
          onFulfillRebirthReq={noop}
          onMinimize={noop}
          onClose={noop}
        />
        <TrackedTopBarHud
          state={baseState}
          isClickThrough={false}
          onToggleMode={noop}
          onToggleClickThrough={noop}
          onChangeRebirth={noop}
          onFulfillRebirthReq={noop}
          onMinimize={noop}
          onClose={noop}
        />
        <TrackedRebirthRoadmapView
          state={baseState}
          remainingNeeds={remainingNeeds}
          onChangeCycle={noop}
          onChangeRebirth={noop}
          onFulfillRebirthReq={noop}
          onUpdateSuperRebirth={noop}
          onPerformSuperRebirth={noop}
          onOpenCycleFinder={noop}
        />
        <TrackedDroidexView state={baseState} onToggleDroidex={noop} />
      </div>
    );

    const baseline = { ...counts };

    act(() => {
      for (let i = 1; i <= 20; i++) {
        telemetryStore.setStreamMetrics(makeMetrics(i));
      }
    });

    // Zero re-renders on all 6 parent/table views
    expect(counts.CommandDeck).toBe(baseline.CommandDeck);
    expect(counts.CompactHud).toBe(baseline.CompactHud);
    expect(counts.MiniHud).toBe(baseline.MiniHud);
    expect(counts.TopBarHud).toBe(baseline.TopBarHud);
    expect(counts.RebirthRoadmapView).toBe(baseline.RebirthRoadmapView);
    expect(counts.DroidexView).toBe(baseline.DroidexView);

    // Leaf nodes reflect the latest tick (tick 20 -> 30 FPS)
    expect(container.textContent).toContain('Live · 30 fps');
    expect(container.textContent).toContain('Live · 30');
    expect(container.textContent).toContain('30 fps');
    expect(container.textContent).toContain('30 FPS');
  });

  it('benchmark: RebirthRoadmapView calls findBestMatchForReq at most 150 times on inventory change and 0 times across 10 stream_metrics ticks', async () => {
    const spy = vi.spyOn(sellAdvisor, 'findBestMatchForReq');
    const baseState = {
      ...createInitialState(true),
      cycleId: 'RBC1' as const,
      currentRebirth: 5, // 50 remaining steps (RB 6..55) x 3 reqs = 150 requirements
      inventory: createDemoBaseInventory(),
    };
    const remainingNeeds = sellAdvisor.getUpcomingNeeds(
      baseState.inventory,
      baseState.cycleId,
      baseState.currentRebirth,
      'all'
    );
    const noop = () => {};

    const { root } = await mount(
      <RebirthRoadmapView
        state={baseState}
        remainingNeeds={remainingNeeds}
        onChangeCycle={noop}
        onChangeRebirth={noop}
        onFulfillRebirthReq={noop}
        onUpdateSuperRebirth={noop}
        onPerformSuperRebirth={noop}
        onOpenCycleFinder={noop}
      />
    );

    // 50 steps * 3 requirements = 150 calls max (down from 300+ per render)
    expect(spy.mock.calls.length).toBeGreaterThan(0);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(150);

    // 10 consecutive stream_metrics updates -> 0 calls
    spy.mockClear();
    act(() => {
      for (let i = 1; i <= 10; i++) {
        telemetryStore.setStreamMetrics(makeMetrics(i));
      }
    });
    expect(spy).toHaveBeenCalledTimes(0);

    // Inventory change -> at most 150 calls
    spy.mockClear();
    const updatedState = {
      ...baseState,
      inventory: [...baseState.inventory],
    };
    act(() => {
      root.render(
        <RebirthRoadmapView
          state={updatedState}
          remainingNeeds={remainingNeeds}
          onChangeCycle={noop}
          onChangeRebirth={noop}
          onFulfillRebirthReq={noop}
          onUpdateSuperRebirth={noop}
          onPerformSuperRebirth={noop}
          onOpenCycleFinder={noop}
        />
      );
    });
    expect(spy.mock.calls.length).toBeGreaterThan(0);
    expect(spy.mock.calls.length).toBeLessThanOrEqual(150);
  });
});
