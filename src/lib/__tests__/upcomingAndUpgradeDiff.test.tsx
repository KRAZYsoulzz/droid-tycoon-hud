import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { UpcomingNeedRow } from '../../components/UpcomingNeedRow';
import { UpgradeDiffLine, needsHigherVariant } from '../../components/UpgradeDiffLine';
import type { OwnedDroid, SellVerdict, UpcomingNeed } from '../../types/game';

function makeVerdict(overrides: Partial<SellVerdict> = {}): SellVerdict {
  return {
    uid: 'droid-1',
    kind: 'KEEP_UPGRADE',
    headline: 'Keep · Upgrade',
    detail: 'Needed for upcoming rebirth',
    estimatedChips: 0,
    estimatedCredits: 0,
    ...overrides,
  };
}

function makeItem(overrides: Partial<OwnedDroid> = {}): Pick<OwnedDroid, 'variant' | 'kyberColor'> {
  return {
    variant: 'GOLD',
    ...overrides,
  };
}

describe('needsHigherVariant', () => {
  it('returns true when targetVariant has a higher rank than item.variant', () => {
    expect(
      needsHigherVariant(makeItem({ variant: 'BASE' }), makeVerdict({ targetVariant: 'GOLD' }))
    ).toBe(true);
    expect(
      needsHigherVariant(makeItem({ variant: 'STELLAR' }), makeVerdict({ targetVariant: 'KYBER' }))
    ).toBe(true);
  });

  it('returns false when targetVariant is equal or lower rank for non-Kyber variants', () => {
    expect(
      needsHigherVariant(makeItem({ variant: 'GOLD' }), makeVerdict({ targetVariant: 'GOLD' }))
    ).toBe(false);
    expect(
      needsHigherVariant(makeItem({ variant: 'BESKAR' }), makeVerdict({ targetVariant: 'DIAMOND' }))
    ).toBe(false);
  });

  it('returns false when verdict or targetVariant is missing', () => {
    expect(needsHigherVariant(makeItem({ variant: 'BASE' }), undefined)).toBe(false);
    expect(needsHigherVariant(makeItem({ variant: 'BASE' }), null)).toBe(false);
    expect(needsHigherVariant(makeItem({ variant: 'BASE' }), makeVerdict({ targetVariant: undefined }))).toBe(
      false
    );
  });

  it('handles unactivated Kyber targets based on variant rank only', () => {
    expect(
      needsHigherVariant(
        makeItem({ variant: 'KYBER' }),
        makeVerdict({ kind: 'KEEP_UPGRADE', targetVariant: 'KYBER', targetKyberColor: undefined })
      )
    ).toBe(false);
    expect(
      needsHigherVariant(
        makeItem({ variant: 'GALACTIC' }),
        makeVerdict({ kind: 'KEEP_UPGRADE', targetVariant: 'KYBER', targetKyberColor: undefined })
      )
    ).toBe(true);
  });

  it('returns true for KEEP_UPGRADE targeting a colored Kyber even when item is already KYBER', () => {
    expect(
      needsHigherVariant(
        makeItem({ variant: 'KYBER' }),
        makeVerdict({ kind: 'KEEP_UPGRADE', targetVariant: 'KYBER', targetKyberColor: 'PURPLE' })
      )
    ).toBe(true);
    expect(
      needsHigherVariant(
        makeItem({ variant: 'KYBER', kyberColor: 'GREEN' }),
        makeVerdict({ kind: 'KEEP_UPGRADE', targetVariant: 'KYBER', targetKyberColor: 'RED' })
      )
    ).toBe(true);
  });

  it('returns false for colored Kyber target when verdict kind is not KEEP_UPGRADE and rank is equal', () => {
    expect(
      needsHigherVariant(
        makeItem({ variant: 'KYBER', kyberColor: 'PURPLE' }),
        makeVerdict({ kind: 'KEEP_FUTURE_RB', targetVariant: 'KYBER', targetKyberColor: 'PURPLE' })
      )
    ).toBe(false);
  });
});

describe('UpgradeDiffLine static markup parity', () => {
  const item = makeItem({ variant: 'KYBER', kyberColor: 'GREEN' });
  const verdict = makeVerdict({
    kind: 'KEEP_UPGRADE',
    targetVariant: 'KYBER',
    targetKyberColor: 'PURPLE',
    upgradeChipsNeeded: 1500,
  });

  it('renders nothing when needsHigherVariant is false', () => {
    const html = renderToStaticMarkup(
      <UpgradeDiffLine
        item={makeItem({ variant: 'GOLD' })}
        verdict={makeVerdict({ targetVariant: 'GOLD' })}
        layout="compact"
      />
    );
    expect(html).toBe('');
  });

  it('matches compact layout classes (mt-0.5, text-slate-500 labels, text-sky-300 chip tint)', () => {
    const html = renderToStaticMarkup(
      <UpgradeDiffLine item={item} verdict={verdict} layout="compact" />
    );
    expect(html).toContain('mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]');
    expect(html).toContain('<span class="text-slate-500">Have</span>');
    expect(html).toContain('<span class="text-slate-500">Need</span>');
    expect(html).toContain('text-emerald-300');
    expect(html).toContain('Green Kyber');
    expect(html).toContain('text-purple-300');
    expect(html).toContain('Purple Kyber');
    expect(html).toContain('font-mono-tabular font-semibold text-sky-300');
    expect(html).toContain('1,500 upgrade chips needed');
  });

  it('matches table layout classes (mt-0.5, text-slate-400 labels, text-sky-300 chip tint)', () => {
    const html = renderToStaticMarkup(
      <UpgradeDiffLine item={item} verdict={verdict} layout="table" />
    );
    expect(html).toContain('mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]');
    expect(html).toContain('<span class="text-slate-400">Have</span>');
    expect(html).toContain('<span class="text-slate-400">Need</span>');
    expect(html).toContain('font-mono-tabular font-semibold text-sky-300');
  });

  it('matches card layout classes (no mt-0.5, text-slate-400 labels, text-sky-200 chip tint)', () => {
    const html = renderToStaticMarkup(
      <UpgradeDiffLine item={item} verdict={verdict} layout="card" />
    );
    expect(html).toContain('class="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px]"');
    expect(html).not.toContain('mt-0.5');
    expect(html).toContain('<span class="text-slate-400">Have</span>');
    expect(html).toContain('<span class="text-slate-400">Need</span>');
    expect(html).toContain('font-mono-tabular font-semibold text-sky-200');
  });

  it('omits chip cost when upgradeChipsNeeded is not provided', () => {
    const html = renderToStaticMarkup(
      <UpgradeDiffLine
        item={makeItem({ variant: 'BASE' })}
        verdict={makeVerdict({ targetVariant: 'GOLD', upgradeChipsNeeded: undefined })}
        layout="compact"
      />
    );
    expect(html).toContain('Default');
    expect(html).toContain('Gold');
    expect(html).not.toContain('upgrade chips needed');
  });
});

describe('UpcomingNeedRow static markup parity', () => {
  const noop = () => {};

  const upgradeNeed: UpcomingNeed = {
    droidId: 'R2-D2',
    nextRequiredVariant: 'KYBER',
    nextRequiredColour: 'PURPLE',
    maxRequiredVariant: 'KYBER',
    maxRequiredColour: 'PURPLE',
    firstNeededRb: 42,
    rebirthsNeededIn: [42],
    forFusionOf: ['BB-8'],
    bestOwnedVariant: 'GOLD',
    bestOwnedDroidId: 'GONK',
    status: 'NEEDS_UPGRADE',
    upgradeChipsNeeded: 2500,
    upgradeOptions: [
      {
        droidId: 'GONK',
        ownedUid: 'u1',
        currentVariant: 'GOLD',
        targetVariant: 'KYBER',
        targetKyberColor: 'PURPLE',
        upgradeChipsNeeded: 2500,
        isFusion: true,
      },
      {
        droidId: 'R2-D2',
        ownedUid: 'u2',
        currentVariant: 'DIAMOND',
        targetVariant: 'KYBER',
        targetKyberColor: 'PURPLE',
        upgradeChipsNeeded: 3200,
        isFusion: false,
      },
    ],
  };

  const missingNeed: UpcomingNeed = {
    droidId: 'GONK',
    nextRequiredVariant: 'DIAMOND',
    maxRequiredVariant: 'DIAMOND',
    firstNeededRb: 36,
    rebirthsNeededIn: [36],
    forFusionOf: ['R2-D2'],
    bestOwnedVariant: null,
    status: 'MISSING',
  };

  it('renders compact density with inline colored text, text-[12px] title, Fuse to copy, and ml-2.5 secondary list', () => {
    const html = renderToStaticMarkup(
      <UpcomingNeedRow need={upgradeNeed} density="compact" onFulfillRebirthReq={noop} />
    );
    expect(html).toContain('py-1.5 transition-colors hover:bg-white/[0.03] rounded-lg px-1');
    expect(html).toContain('text-[12px]');
    expect(html).toContain('text-[10.5px]');
    expect(html).toContain('RB 42');
    expect(html).toContain('Via GONK');
    expect(html).toContain('text-amber-300');
    expect(html).toContain('text-purple-300');
    expect(html).not.toContain('>Have<');
    expect(html).not.toContain('>Need<');
    expect(html).toContain('Fuse to BB-8');
    expect(html).toContain('ml-2.5 border-l-2');
    expect(html).toContain('Upgrade GONK: Gold → Purple Kyber (2,500 chips)');
    expect(html).toContain('Upgrade R2-D2: Diamond → Purple Kyber');
  });

  it('renders deck density with Have/Need labels, VariantBadge, text-[13px] title, Fuse copy, and ml-3 secondary list', () => {
    const html = renderToStaticMarkup(
      <UpcomingNeedRow need={upgradeNeed} density="deck" onFulfillRebirthReq={noop} />
    );
    expect(html).toContain('px-4 py-2.5 transition-colors hover:bg-white/[0.035]');
    expect(html).toContain('text-[13px]');
    expect(html).toContain('text-[11px]');
    expect(html).toContain('RB 42');
    expect(html).toContain('Via GONK');
    expect(html).toContain('<span class="text-slate-400">Have</span>');
    expect(html).toContain('<span class="text-slate-400">Need</span>');
    expect(html).toContain('Fuse BB-8');
    expect(html).not.toContain('Fuse to BB-8');
    expect(html).toContain('ml-3 border-l-2');
    expect(html).toContain('Upgrade GONK: Gold → Purple Kyber (2,500 chips)');
  });

  it('renders missing needs with Mark owned button and density-specific fusion copy', () => {
    const compactHtml = renderToStaticMarkup(
      <UpcomingNeedRow need={missingNeed} density="compact" onFulfillRebirthReq={noop} />
    );
    expect(compactHtml).toContain('Mark owned');
    expect(compactHtml).toContain('Fuse to R2-D2');
    expect(compactHtml).toContain('Diamond');

    const deckHtml = renderToStaticMarkup(
      <UpcomingNeedRow need={missingNeed} density="deck" onFulfillRebirthReq={noop} />
    );
    expect(deckHtml).toContain('Mark owned');
    expect(deckHtml).toContain('Fuse R2-D2');
    expect(deckHtml).not.toContain('Fuse to R2-D2');
  });
});
