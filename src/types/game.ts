export type VariantId =
  | 'BASE'
  | 'GOLD'
  | 'DIAMOND'
  | 'RAINBOW'
  | 'BESKAR'
  | 'GALACTIC'
  | 'STELLAR'
  | 'KYBER'
  | 'SCOURGE';

export type KyberColor = 'GREEN' | 'BLUE' | 'PURPLE' | 'YELLOW' | 'RED';
export type RarityId = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY' | 'MYTHIC' | 'ICONIC';
export type DroidTypeId = 'WORKER' | 'ASTROMECH' | 'BATTLE' | 'PROTOCOL';
export type CycleId = 'RBC1' | 'RBC2' | 'RBC3' | 'RBC4' | 'RBC5' | 'RBC6';
export type DroidLocation = 'work' | 'lounge' | 'companion' | 'storage';

export interface VariantMeta {
  id: VariantId;
  label: string;
  short: string;
  rank: number;
}

export interface DroidData {
  id: string;
  name: string;
  rarity: RarityId;
  type: DroidTypeId;
  acquisition: string;
  fusionIngredients: string[] | null;
  income: Record<string, number | { pct: number }>;
  cost: Record<string, number>;
  perk: Record<string, string>;
  sellUpgradeChips: Record<string, number>;
  sellCredits: Record<string, number>;
  craftingSeconds: Record<string, number>;
  hasScourge: boolean;
}

export interface RebirthReq {
  droid: string;
  tier: VariantId;
  colour: string | null;
}

export interface RebirthStep {
  from: number;
  to: number;
  credits: string;
  unlocks: string | null;
  nova: number | null;
  reqs: RebirthReq[];
}

export interface RebirthCycle {
  id: CycleId;
  number: number;
  label: string;
  subtitle: string;
  steps: RebirthStep[];
}

export interface GameData {
  version: string;
  generatedAt: string;
  variants: VariantMeta[];
  kyberColors: KyberColor[];
  rarities: RarityId[];
  types: DroidTypeId[];
  fusionRecipes: Record<string, string[]>;
  fusionShortcuts: Record<string, string[]>;
  droids: Record<string, DroidData>;
  cycles: RebirthCycle[];
}

export interface OwnedDroid {
  uid: string;
  droidId: string;
  variant: VariantId;
  kyberColor?: KyberColor;
  location: DroidLocation;
  addedAt: number;
  updatedAt: number;
  source: 'manual' | 'ocr-card' | 'ocr-upgrade' | 'ocr-rebirth' | 'ocr-fusion' | 'ocr-trade' | 'demo';
}

export interface SuperRebirthGoal {
  superRebirthRank: number;
  requiredRebirthRank: number;
  requiredVariant: VariantId | null;
  requiredRarity: RarityId | null;
  novaReward: number | null;
}

export interface HudTelemetry {
  creditsText: string;
  upgradeChipsText: string;
  kyberCrystalsText: string;
  novaCrystalsText: string;
  rebirthLevel: number;
  workSlotsUsed?: number;
  workSlotsMax?: number;
  loungeSlotsUsed?: number;
  loungeSlotsMax?: number;
  companions: string[];
  lastUpdatedAt: number | null;
}

export interface SandcrawlerAlert {
  id: string;
  variant: VariantId;
  rarity: RarityId | null;
  rawText: string;
  timestamp: number;
  isNeeded: boolean;
}

export interface AdvisorOptions {
  protectIconics: boolean;
  protectCompanions: boolean;
  protectScourge: boolean;
  lookaheadScope: 'all' | 'target' | 'next5' | 'next10';
  targetRebirth: number;
}

export type SellVerdictKind =
  | 'KEEP_CURRENT_RB'
  | 'KEEP_UPGRADE'
  | 'KEEP_FUTURE_RB'
  | 'KEEP_FUSION'
  | 'KEEP_SUPER_REBIRTH'
  | 'PROTECTED'
  | 'SAFE_TO_SELL';

export interface SellVerdict {
  uid: string;
  kind: SellVerdictKind;
  headline: string;
  detail: string;
  targetRb?: number;
  targetVariant?: VariantId;
  targetKyberColor?: KyberColor;
  fusionTarget?: string;
  upgradeChipsNeeded?: number;
  estimatedChips: number;
  estimatedCredits: number;
}

export interface UpgradeOption {
  droidId: string;
  ownedUid: string;
  currentVariant: VariantId;
  currentKyberColor?: KyberColor;
  targetVariant: VariantId;
  targetKyberColor?: KyberColor | null;
  upgradeChipsNeeded?: number;
  isFusion: boolean;
}

export interface RebirthSlotStatus {
  droid: string;
  requiredTier: VariantId;
  requiredColour: string | null;
  status: 'MET' | 'UPGRADE_OWNED' | 'MISSING';
  matchedOwned?: OwnedDroid;
  fulfilledViaShortcut?: string;
  upgradeChipsNeeded?: number;
  upgradeOptions?: UpgradeOption[];
}

export interface UpcomingNeed {
  droidId: string;
  /** Exact variant required at `firstNeededRb` (the next unmet rebirth step). */
  nextRequiredVariant: VariantId;
  nextRequiredColour?: KyberColor | null;
  maxRequiredVariant: VariantId;
  maxRequiredColour?: KyberColor | null;
  firstNeededRb: number;
  rebirthsNeededIn: number[];
  forFusionOf: string[];
  bestOwnedVariant: VariantId | null;
  bestOwnedKyberColor?: KyberColor;
  bestOwnedDroidId?: string | null;
  status: 'READY' | 'NEEDS_UPGRADE' | 'MISSING';
  upgradeChipsNeeded?: number;
  upgradeOptions?: UpgradeOption[];
}

export interface DetectionEvent {
  id: string;
  type:
    | 'droid_card'
    | 'upgrade_modal'
    | 'hud'
    | 'sandcrawler'
    | 'sell_modal'
    | 'rebirth_modal'
    | 'super_rebirth_modal'
    | 'fusion_modal'
    | 'trade_modal'
    | 'error';
  summary: string;
  rawLines?: string[];
  timestamp: number;
}

export interface UndoableNotice {
  id: string;
  kind: 'added' | 'removed' | 'removed_bulk' | 'upgraded' | 'rebirth' | 'fusion' | 'trade';
  message: string;
  titleLabel?: string;
  source?: 'scan' | 'manual';
  droidId?: string;
  variant?: VariantId;
  removedItem?: OwnedDroid;
  removedItems?: OwnedDroid[];
  addedItems?: OwnedDroid[];
  prevVariant?: VariantId;
  prevRebirth?: number;
  timestamp: number;
}

export interface FriendLink {
  code: string;
  nickname?: string;
  addedAt: number;
}

export interface FriendSyncConfig {
  enabled: boolean;
  shareCode: string;
  writeSecret: string;
  displayName: string;
  friends: FriendLink[];
}

export interface FriendNextSlotSnapshot {
  droid: string;
  requiredTier: VariantId;
  status: 'MET' | 'UPGRADE_OWNED' | 'MISSING';
  matchedVariant?: VariantId;
  fulfilledViaShortcut?: string;
  upgradeChipsNeeded?: number;
}

export interface FriendNextRebirthSnapshot {
  to: number | null;
  credits: string;
  metCount: number;
  slots: FriendNextSlotSnapshot[];
}

export interface FriendUpcomingNeedSnapshot {
  droidId: string;
  nextRequiredVariant: VariantId;
  maxRequiredVariant: VariantId;
  firstNeededRb: number;
  forFusionOf: string[];
  bestOwnedVariant: VariantId | null;
  bestOwnedDroidId?: string | null;
  status: 'READY' | 'NEEDS_UPGRADE' | 'MISSING';
  upgradeChipsNeeded?: number;
}

export interface FriendProfileSnapshot {
  shareCode: string;
  displayName: string;
  cycleId: CycleId;
  currentRebirth: number;
  lookaheadScope: AdvisorOptions['lookaheadScope'];
  targetRebirth: number;
  nextRebirth: FriendNextRebirthSnapshot;
  upcomingNeeds: FriendUpcomingNeedSnapshot[];
  inventoryCount: number;
  updatedAt: string;
}

export interface FriendDroidMatch {
  shareCode: string;
  name: string;
  firstNeededRb: number;
  requiredTier: VariantId;
  viaShortcutFor?: string;
}


