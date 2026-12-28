import { describe, expect, it } from 'vitest';
import {
  getModalSafeRect,
  resolveRawInputToAction,
  type LiveInputContext,
  type ProbeDiagnostics,
} from '../frameDetector';
import { DiagnosticRingBuffer, formatDiagnosticSummaryText, type BugReportBundle } from '../diagnostics';

describe('frameDetector — modal safe rect, input resolution & diagnostics', () => {
  it('computes centered 16:9 modal safe rect on ultrawide, 16:10, 4:3, and standard 16:9 monitors', () => {
    expect(getModalSafeRect(2560, 1440)).toEqual({ x: 0, y: 0, w: 2560, h: 1440 });
    expect(getModalSafeRect(1920, 1080)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(getModalSafeRect(3440, 1440)).toEqual({ x: 440, y: 0, w: 2560, h: 1440 });
    expect(getModalSafeRect(5120, 1440)).toEqual({ x: 1280, y: 0, w: 2560, h: 1440 });
    expect(getModalSafeRect(1920, 1200)).toEqual({ x: 0, y: 60, w: 1920, h: 1080 });
    expect(getModalSafeRect(2560, 1600)).toEqual({ x: 0, y: 80, w: 2560, h: 1440 });
    expect(getModalSafeRect(1600, 1200)).toEqual({ x: 0, y: 150, w: 1600, h: 900 });
  });

  it('resolves hardware WH_MOUSE_LL / WH_KEYBOARD_LL events cleanly including paused 2.5s confirm clicks', () => {
    const monitorBounds = { x: 0, y: 0, w: 2560, h: 1440 };
    const cardRect = { x0: 0.14, y0: 0.10, x1: 0.86, y1: 0.92 };
    const sellBtnRect = { x0: 0.52, y0: 0.64, x1: 0.84, y1: 0.74 };
    const closeBtnRect = { x0: 0.54, y0: 0.76, x1: 0.82, y1: 0.86 };
    const sellConfirmRect = { x0: 0.44, y0: 0.56, x1: 0.76, y1: 0.82 };
    const sellCloseRect = { x0: 0.16, y0: 0.56, x1: 0.46, y1: 0.82 };

    const cardCtx: LiveInputContext = {
      screenKind: 'droid_card',
      prevScreenKind: 'hud',
      lastCardSeenAtMs: 10_000,
      lastClickSellAtMs: 0,
      cardRect,
      sellBtnRect,
      closeBtnRect,
      sellConfirmRect,
      sellCloseRect,
      monitorBounds,
    };

    // 1. Fast F key press while card is open -> click_sell
    const fAction = resolveRawInputToAction(
      { kind: 'key_f', x: 500, y: 500, ts: 10_050 },
      cardCtx
    );
    expect(fAction?.action).toBe('click_sell');
    expect(fAction?.source).toBe('hook_key_f');

    // 2. Direct mouse click in the exact center of the SELL button -> click_sell
    const sellCenterX = Math.round(((sellBtnRect.x0 + sellBtnRect.x1) / 2) * 2560);
    const sellCenterY = Math.round(((sellBtnRect.y0 + sellBtnRect.y1) / 2) * 1440);
    const clickSell = resolveRawInputToAction(
      { kind: 'lbutton_down', x: sellCenterX, y: sellCenterY, ts: 10_100 },
      cardCtx
    );
    expect(clickSell?.action).toBe('click_sell');
    expect(clickSell?.source).toBe('hook_mouse_sell');

    // 3. Even if sell_modal flickers to 'hud' AND the player pauses 2.5 seconds before clicking confirm SELL
    const pausedPostCardCtx: LiveInputContext = {
      ...cardCtx,
      screenKind: 'hud',
      prevScreenKind: 'droid_card',
      lastClickSellAtMs: 10_100,
    };
    const confirmX = Math.round(0.60 * 2560);
    const confirmY = Math.round(0.70 * 1440);
    const pausedConfirm = resolveRawInputToAction(
      { kind: 'lbutton_down', x: confirmX, y: confirmY, ts: 12_600 },
      pausedPostCardCtx
    );
    expect(pausedConfirm?.action).toBe('confirm_sell');
    expect(pausedConfirm?.source).toBe('hook_mouse_confirm');

    // 4. Clicking left CLOSE button on sell modal cancels the sell
    const cancelX = Math.round(0.30 * 2560);
    const cancelY = Math.round(0.70 * 1440);
    const cancelAction = resolveRawInputToAction(
      { kind: 'lbutton_down', x: cancelX, y: cancelY, ts: 12_600 },
      pausedPostCardCtx
    );
    expect(cancelAction?.action).toBe('cancel_sell');
    expect(cancelAction?.source).toBe('hook_mouse_cancel');

    // 5. Pressing ESC on sell modal cancels the sell
    const escCancel = resolveRawInputToAction(
      { kind: 'key_esc', x: 500, y: 500, ts: 11_000 },
      { ...pausedPostCardCtx, screenKind: 'sell_modal' }
    );
    expect(escCancel?.action).toBe('cancel_sell');
  });

  it('bounds DiagnosticRingBuffer to 400 entries and formats compact Discord-ready bug summaries', () => {
    const buf = new DiagnosticRingBuffer();
    for (let i = 1; i <= 450; i++) {
      buf.push('info', 'probe', `event-${i}`);
    }
    const all = buf.getAll();
    expect(all).toHaveLength(400);
    expect(all[0].message).toBe('event-51');
    expect(all[all.length - 1].message).toBe('event-450');

    const diagnostics: ProbeDiagnostics = {
      rawBars: 4,
      alignedButtons: 4,
      cardDark: 10,
      sellOrange: 0,
      sellMatchedRows: 0,
      tplCardScore: 0,
      tplSellScore: 0,
      rejectReason: 'low_card_dark(10<16)',
    };

    const bundle: BugReportBundle = {
      schemaVersion: 1,
      generatedAt: '2026-12-12T00:00:00.000Z',
      appInfo: {
        version: '1.0.2',
        platform: 'win32',
        isDesktop: true,
        displays: [{ id: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, scaleFactor: 1, primary: true }],
      },
      settings: {
        selectedMonitor: -1,
        streamFps: 30,
        autoScanEnabled: true,
        inputTriggersEnabled: true,
        autoApplyCardAdds: true,
        autoApplyUpgrades: true,
        autoRemoveSold: true,
        visitingMode: false,
        hideFromCapture: false,
        calibration: {},
      },
      streamMetrics: null,
      lastProbe: {
        ts: 1,
        screenKind: 'hud',
        confidence: 0,
        hudScale: 1,
        usedTemplate: false,
        visualVariant: 'UNKNOWN',
        width: 2560,
        height: 1440,
        diagnostics,
      },
      lastOcr: null,
      lastCardOcr: {
        ts: 2,
        screenKind: 'droid_card',
        elapsedMs: 42,
        mode: 'raw_gray8',
        stage: 'deep',
        rois: { droid_card_name: ['MOUSE'] },
        cardDiagnostic: 'no_owner_controls(actions="EMPTY")',
        parsedSummary: [],
      },
      lastHudOcr: null,
      recentFeed: [],
      diagnostics: buf.getRecent(5),
    };

    const summary = formatDiagnosticSummaryText(bundle);
    expect(summary).toContain('v1.0.2');
    expect(summary).toContain('Desktop: true');
    expect(summary).toContain('2560x1440@1x');
    expect(summary).toContain('reject=low_card_dark(10<16)');
    expect(summary).toContain('no_owner_controls');
    expect(summary).toContain('event-450');
  });
});
