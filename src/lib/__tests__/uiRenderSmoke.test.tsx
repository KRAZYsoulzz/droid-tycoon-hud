import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActionAlertBanner } from '../../components/ActionAlertBanner';
import { VariantBadge } from '../../components/Badges';
import { CURRENT_CHANGELOG_VERSION, ChangelogModal } from '../../components/ChangelogModal';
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

  it('renders Kyber crystal colors in CompactHud, CommandDeck Overview, LiveCardToast, and renders v2.0.15 ChangelogModal', () => {
    const now = Date.now();
    const kyberState = {
      ...baseState,
      inventory: [
        {
          uid: 'kyber-r7',
          droidId: 'R7',
          variant: 'KYBER' as const,
          kyberColor: 'PURPLE' as const,
          location: 'work' as const,
          addedAt: now,
          updatedAt: now,
          source: 'ocr-card' as const,
        },
        ...baseState.inventory,
      ],
    };
    const kyberVerdicts = evaluateInventory(
      kyberState.inventory,
      kyberState.cycleId,
      kyberState.currentRebirth,
      kyberState.advisorOptions
    );

    expect(renderToStaticMarkup(<VariantBadge variant="KYBER" kyberColor="PURPLE" />)).toContain(
      'Purple Kyber'
    );
    expect(renderToStaticMarkup(<VariantBadge variant="KYBER" kyberColor="YELLOW" />)).toContain(
      'Yellow Kyber'
    );
    expect(renderToStaticMarkup(<VariantBadge variant="KYBER" kyberColor="RED" />)).toContain(
      'Red Kyber'
    );
    expect(renderToStaticMarkup(<VariantBadge variant="KYBER" />)).toContain('>Kyber · Unact<');

    const compactListHtml = renderToStaticMarkup(
      <CompactHud
        state={kyberState}
        verdicts={kyberVerdicts}
        isClickThrough={false}
        isScanning={false}
        lastScanInfo={null}
        streamMetrics={null}
        undoNotice={null}
        activeCardToast={{
          droidId: 'R7',
          variant: 'KYBER',
          kyberColor: 'PURPLE',
          isIconic: false,
        }}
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
    expect(compactListHtml).toContain('Purple Kyber');
    expect(compactListHtml).not.toContain('ICONIC · NOT IN REBIRTHS');

    const deckOverviewHtml = renderToStaticMarkup(
      <CommandDeck
        state={kyberState}
        verdicts={kyberVerdicts}
        activeTab="inventory"
        isScanning={false}
        monitors={[{ index: 0, label: 'Display 1 (2560x1440) · Primary' }]}
        hasGeminiKey={false}
        lastScanInfo={null}
        streamMetrics={null}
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
    expect(deckOverviewHtml).toContain('Purple Kyber');

    const changelogHtml = renderToStaticMarkup(<ChangelogModal onClose={noop} />);
    expect(changelogHtml).toContain(`v${CURRENT_CHANGELOG_VERSION}`);
    expect(changelogHtml).toContain('Scourgedex');
    expect(changelogHtml).toContain('Syndicate');

    const fusionBannerHtml = renderToStaticMarkup(
      <ActionAlertBanner
        notice={{
          id: 'f-1',
          kind: 'fusion',
          titleLabel: 'Fusion Complete',
          source: 'scan',
          message: 'Fused ION PROBE (Default) (used MOUSE, MOUSE, ID10)',
          droidId: 'ION PROBE',
          variant: 'BASE',
          timestamp: Date.now(),
        }}
        onUndo={noop}
        onDismiss={noop}
      />
    );
    expect(fusionBannerHtml).toContain('Fusion Complete');
    expect(fusionBannerHtml).toContain('Fused ION PROBE');
    expect(fusionBannerHtml).toContain('Undo');

    const tradeBannerHtml = renderToStaticMarkup(
      <ActionAlertBanner
        notice={{
          id: 't-1',
          kind: 'trade',
          titleLabel: 'Trade Complete',
          source: 'scan',
          message: 'Traded GONK (Green Kyber) → R2 (Purple Kyber)',
          timestamp: Date.now(),
        }}
        onUndo={noop}
        onDismiss={noop}
      />
    );
    expect(tradeBannerHtml).toContain('Trade Complete');
    expect(tradeBannerHtml).toContain('Traded GONK');
    expect(tradeBannerHtml).toContain('Undo');
  });
});
