import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommandDeck } from '../../components/CommandDeck';
import { CompactHud } from '../../components/CompactHud';
import { LiveCardToast } from '../../components/LiveCardToast';
import { MiniHud } from '../../components/MiniHud';
import { TopBarHud } from '../../components/TopBarHud';
import { createDemoBaseInventory, createInitialState } from '../../store/useTrackerStore';
import { evaluateInventory, evaluateScannedCardVerdict, getDroidNeedTimeline } from '../sellAdvisor';

describe('UI Modes & LiveCardToast Render Smoke Suite', () => {
  const baseState = {
    ...createInitialState(true),
    cycleId: 'RBC5' as const,
    currentRebirth: 34,
    inventory: createDemoBaseInventory(),
  };
  const verdicts = evaluateInventory(
    baseState.inventory,
    baseState.cycleId,
    baseState.currentRebirth,
    baseState.advisorOptions
  );
  const noop = () => {};

  it('renders LiveCardToast cleanly for Iconic (B2EMO), Protected, Keep, and Safe-to-Sell states', () => {
    const timeline = getDroidNeedTimeline(
      'B2EMO',
      baseState.cycleId,
      baseState.currentRebirth,
      baseState.advisorOptions
    );
    const iconicVerdict = evaluateScannedCardVerdict({
      inventory: baseState.inventory,
      verdicts,
      cycleId: baseState.cycleId,
      currentRebirth: baseState.currentRebirth,
      options: baseState.advisorOptions,
      droidId: 'B2EMO',
      variant: 'BASE',
      isIconic: true,
    });
    const html = renderToStaticMarkup(
      <LiveCardToast
        droidId="B2EMO"
        variant="BASE"
        verdict={iconicVerdict}
        timeline={timeline}
        isIconic
      />
    );
    expect(html).toContain('B2EMO');
    expect(html).toContain('ICONIC · NOT IN REBIRTHS');
    expect(html).not.toContain('SAFE TO SELL');
    expect(html).not.toContain('KEEP · REBIRTH');
  });

  it('renders CompactHud, MiniHud, TopBarHud, and CommandDeck (Overview & Watcher Studio) with zero runtime errors', () => {
    const compactHtml = renderToStaticMarkup(
      <CompactHud
        state={baseState}
        verdicts={verdicts}
        isClickThrough={false}
        isScanning={false}
        lastScanInfo={null}
        streamMetrics={null}
        undoNotice={null}
        activeCardToast={{ droidId: 'B2EMO', variant: 'BASE', isIconic: true }}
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
    );
    expect(compactHtml).toContain('ICONIC · NOT IN REBIRTHS');

    const miniHtml = renderToStaticMarkup(
      <MiniHud
        state={baseState}
        isClickThrough={false}
        onToggleMode={noop}
        onToggleClickThrough={noop}
        onFulfillRebirthReq={noop}
        onMinimize={noop}
        onClose={noop}
      />
    );
    expect(miniHtml).toContain('RB 34');
    expect(miniHtml).toContain('RB 50');

    const barHtml = renderToStaticMarkup(
      <TopBarHud
        state={baseState}
        isClickThrough={false}
        onToggleMode={noop}
        onToggleClickThrough={noop}
        onChangeRebirth={noop}
        onFulfillRebirthReq={noop}
        onMinimize={noop}
        onClose={noop}
      />
    );
    expect(barHtml).toContain('RB 34');

    const deckWatcherHtml = renderToStaticMarkup(
      <CommandDeck
        state={baseState}
        verdicts={verdicts}
        activeTab="scanner"
        isScanning={false}
        monitors={[{ index: 0, label: 'Display 1 (1920x1080) · Primary' }]}
        hasGeminiKey={false}
        lastScanInfo={null}
        streamMetrics={{
          push: true,
          event: 'stream_metrics',
          fps: 0,
          captureMs: 0,
          width: 1920,
          height: 1080,
          hudScale: 1,
          screenKind: 'paused_covered',
          monitorLabel: 'Display 1',
          engine: 'Rust Native',
        }}
        calibrationSummary={{}}
        calibratingAnchor={null}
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
        onCalibrateAnchor={noop}
        onResetCalibration={noop}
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
    );
    expect(deckWatcherHtml).toContain('Auto-Paused · Covered on Display');
    expect(deckWatcherHtml).toContain('15 FPS Balanced (Recommended)');
    expect(deckWatcherHtml).toContain('Vision Inspector');
    expect(deckWatcherHtml).toContain('Feedback');
    expect(deckWatcherHtml).not.toContain('Legacy WinRT Fallback Tools');
    expect(deckWatcherHtml).not.toContain('WGC GPU Capture');
  });
});
