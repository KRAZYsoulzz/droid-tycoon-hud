import {
  GAME_DATA,
  UPGRADE_CHIP_COSTS,
  getNextVariant,
  getPreviousVariant,
  normalizeVariantToken,
} from '../data';
import type { CycleId, DroidLocation, DroidTypeId, KyberColor, RarityId, VariantId } from '../types/game';

export interface OcrScanOutput {
  ok: boolean;
  screenKind?: string;
  unchanged?: boolean;
  frameHash?: string;
  monitorLabel?: string;
  cardImageBase64?: string;
  width?: number;
  height?: number;
  hudScale?: number;
  visualVariant?: string;
  elapsedMs?: number;
  error?: string;
  rois?: Record<string, string[]>;
  badges?: {
    rebirthNeed?: Array<'met' | 'missing' | 'unknown'>;
  };
  scourgedex?: Omit<ParsedScourgedexModal, 'kind'>;
  droidex?: Omit<ParsedDroidexModal, 'kind'>;
  selectDroid?: Omit<ParsedSelectDroidModal, 'kind'>;
  fusion?: Omit<ParsedFusionModal, 'kind'>;
  trade?: Omit<ParsedTradeModal, 'kind'>;
  forceNewCopy?: boolean;
}

export interface ParsedUpgradeModal {
  kind: 'upgrade_modal';
  droidId: string;
  fromVariant: VariantId | null;
  toVariant: VariantId | null;
  chipCost: number | null;
}

export interface ParsedDroidCard {
  kind: 'droid_card';
  droidId: string;
  variant: VariantId | null;
  kyberColor?: KyberColor;
  isInactiveKyber?: boolean;
  rarity: RarityId | null;
  isIconic?: boolean;
  unlistedIconic?: boolean;
  hasOwnerControls?: boolean;
  detectedLocation?: DroidLocation;
  workUsed?: number;
  workMax?: number;
  loungeUsed?: number;
  loungeMax?: number;
}

export interface ParsedSandcrawlerSpawn {
  variant: VariantId;
  rarity: RarityId | null;
  rawText: string;
}

export interface ParsedHudUpdate {
  creditsText?: string;
  upgradeChipsText?: string;
  novaCrystalsText?: string;
  kyberCrystalsText?: string;
  rebirthLevel?: number;
  companions: string[];
}

export interface ParsedSellModal {
  kind: 'sell_modal';
  droidId: string | null;
  variant: VariantId | null;
}

export interface ParsedRebirthModal {
  kind: 'rebirth_modal';
  targetRank: number | null;
  cycleId: CycleId | null;
  creditsMet: boolean | null;
  slotStates: Array<'met' | 'missing' | 'unknown'>;
}

export interface ParsedSuperRebirthModal {
  kind: 'super_rebirth_modal';
  superRebirthRank: number | null;
  requiredRebirthRank: number | null;
  requiredVariant: VariantId | null;
  requiredRarity: RarityId | null;
  novaReward: number | null;
}

export interface ParsedScourgedexEntry {
  droidId: string;
  submitted: boolean;
  purplePct: number;
}

export interface ParsedScourgedexModal {
  kind: 'scourgedex_modal';
  page: number | null;
  totalPages: number | null;
  submittedCount: number | null;
  totalCount: number | null;
  entries: ParsedScourgedexEntry[];
}

export interface ParsedDroidexEntry {
  droidId: string;
  owned: boolean;
  flawless?: boolean;
}

export interface ParsedDroidexModal {
  kind: 'droidex_modal';
  variant: VariantId | null;
  kyberFilter?: 'UNACTIVATED' | 'GREEN' | 'BLUE' | 'PURPLE' | 'YELLOW' | 'RED' | null;
  page: number | null;
  totalPages: number | null;
  collectedCount: number | null;
  totalCount: number | null;
  entries: ParsedDroidexEntry[];
}

export interface ParsedSelectDroidCard {
  index: number;
  droidId: string;
  variant: VariantId | null;
  kyberColor?: KyberColor;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ParsedSelectDroidModal {
  kind: 'select_droid_modal';
  cards: ParsedSelectDroidCard[];
}

export interface ParsedHandInModal {
  kind: 'hand_in_modal';
}

export interface ParsedDroidSlot {
  droidId: string;
  variant: VariantId;
  kyberColor?: KyberColor;
}

export interface ParsedFusionModal {
  kind: 'fusion_modal';
  targetDroidId: string | null;
  targetVariant: VariantId | null;
  targetKyberColor?: KyberColor;
  ingredients: ParsedDroidSlot[];
  recipeVerified: boolean;
  completed: boolean;
}

export interface ParsedTradeModal {
  kind: 'trade_modal';
  offered: ParsedDroidSlot[];
  received: ParsedDroidSlot[];
  partnerName?: string | null;
  completed: boolean;
  cancelled?: boolean;
}

export interface ParsedFrameResult {
  modal:
    | ParsedUpgradeModal
    | ParsedDroidCard
    | ParsedSellModal
    | ParsedRebirthModal
    | ParsedSuperRebirthModal
    | ParsedScourgedexModal
    | ParsedDroidexModal
    | ParsedSelectDroidModal
    | ParsedHandInModal
    | ParsedFusionModal
    | ParsedTradeModal
    | null;
  hud: ParsedHudUpdate;
  sandcrawlerSpawns: ParsedSandcrawlerSpawn[];
  rawSummary: string[];
  cardDiagnostic?: string | null;
}

const ALL_DROID_IDS = Object.keys(GAME_DATA.droids).sort((a, b) => b.length - a.length);

function stripAlphaNum(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function toOcrSkeleton(s: string): string {
  return stripAlphaNum(s)
    .replace(/0/g, 'O')
    .replace(/[1IL]/g, 'I')
    .replace(/5/g, 'S')
    .replace(/8/g, 'B')
    .replace(/2/g, 'Z');
}

const DROID_STRIPPED_MAP = new Map<string, string>();
const DROID_SKELETON_COUNTS = new Map<string, number>();
const DROID_SKELETON_MAP = new Map<string, string>();

for (const id of ALL_DROID_IDS) {
  const stripped = stripAlphaNum(id);
  // Keep D-0 out of stripped map so noisy "D0" / "D 0" (from "DEACTIVATED 0" / "DROID 0")
  // never falsely resolves to Iconic D-0; D-0 requires an explicit dash ("D-0" / "D-O").
  if (id !== 'D-0') {
    DROID_STRIPPED_MAP.set(stripped, id);
  }
  if (stripped.length >= 4) {
    const sk = toOcrSkeleton(id);
    DROID_SKELETON_COUNTS.set(sk, (DROID_SKELETON_COUNTS.get(sk) ?? 0) + 1);
    DROID_SKELETON_MAP.set(sk, id);
  }
}
// Remove ambiguous skeletons so we never misidentify colliding droid IDs
for (const [sk, count] of DROID_SKELETON_COUNTS.entries()) {
  if (count > 1) DROID_SKELETON_MAP.delete(sk);
}

// Common OCR aliases / shorthand (always mapped to canonical GAME_DATA.droids keys!)
DROID_STRIPPED_MAP.set('C3PO', 'C-3P0');
DROID_STRIPPED_MAP.set('C3P0', 'C-3P0');
DROID_STRIPPED_MAP.set('R2D2', 'R2-D2');
DROID_STRIPPED_MAP.set('RZD2', 'R2-D2');
DROID_STRIPPED_MAP.set('BB8', 'BB-8');
DROID_STRIPPED_MAP.set('B88', 'BB-8');
DROID_STRIPPED_MAP.set('8B8', 'BB-8');
DROID_STRIPPED_MAP.set('BB9E', 'BB9');
DROID_STRIPPED_MAP.set('J094MN', 'J09-4MN');
DROID_STRIPPED_MAP.set('JO94MN', 'J09-4MN');
DROID_STRIPPED_MAP.set('094MN', 'J09-4MN');
DROID_STRIPPED_MAP.set('094M', 'J09-4MN');
DROID_STRIPPED_MAP.set('RIV3T', 'RIV-3T');
DROID_STRIPPED_MAP.set('RIVET', 'RIV-3T');
DROID_STRIPPED_MAP.set('SENTRI', 'SEN-TRI');
DROID_STRIPPED_MAP.set('CVCLENS', 'CYCLENS');
DROID_STRIPPED_MAP.set('1G11MARSHAL', 'IG-11 MARSHAL');
DROID_STRIPPED_MAP.set('IG11', 'IG-11 MARSHAL');
DROID_STRIPPED_MAP.set('DJREX', 'DJ-R3X');
DROID_STRIPPED_MAP.set('81BATTLE', 'B1 BATTLE');
DROID_STRIPPED_MAP.set('B18ATTLE', 'B1 BATTLE');
DROID_STRIPPED_MAP.set('82SUPER', 'B2 SUPER');
DROID_STRIPPED_MAP.set('82HEAVY', 'B2 HEAVY');
DROID_STRIPPED_MAP.set('81HEAVY', 'B1 HEAVY');
DROID_STRIPPED_MAP.set('81SECURITY', 'B1 SECURITY');
DROID_STRIPPED_MAP.set('1D10', 'ID10');
DROID_STRIPPED_MAP.set('IDIO', 'ID10');
DROID_STRIPPED_MAP.set('1G', 'IG');

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

const NON_DROID_TOKENS = new Set([
  'COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC', 'ICONIC',
  'WORKER', 'ASTROMECH', 'BATTLE', 'PROTOCOL',
  'DEFAULT', 'BASE', 'GOLD', 'DIAMOND', 'RAINBOW', 'BESKAR', 'GALACTIC', 'STELLAR', 'KYBER', 'SCOURGE',
  'DROIDPERK', 'COMPANION', 'COMPANIONTRAIT', 'COMPANIONS', 'VISITSCANNER', 'CUSTOMIZE', 'LOUNGE', 'FUSION', 'WORK', 'SWAP', 'SELL', 'CLOSE', 'RETURN',
  'SLOT1', 'SLOT2', 'UPGRADE', 'REBIRTH', 'CRAFTING', 'DROIDCOMPLETE', 'DAILYQUESTS',
]);

/**
 * Fuzzy-matches OCR lines or a token against all 111 known droids.
 */
const MATCH_DROID_CACHE = new Map<string, string | null>();
const MAX_MATCH_DROID_CACHE = 512;

function cacheDroidMatch(key: string, result: string | null): string | null {
  if (MATCH_DROID_CACHE.size >= MAX_MATCH_DROID_CACHE) {
    const oldest = MATCH_DROID_CACHE.keys().next().value;
    if (oldest !== undefined) MATCH_DROID_CACHE.delete(oldest);
  }
  MATCH_DROID_CACHE.set(key, result);
  return result;
}

function matchDroidNameUncached(lines: string[], joined: string): string | null {
  // 1. Direct stripped exact match on individual lines or OCR skeleton match
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const upperTrim = trimmed.toUpperCase();
    // Handle explicit D-O / D-0 with dash so we never match the English word "DO"
    if (/^D[-–—][O0]$/.test(upperTrim)) return 'D-0';

    const clean = stripAlphaNum(trimmed);
    if (!clean || NON_DROID_TOKENS.has(clean)) continue;
    const exact = DROID_STRIPPED_MAP.get(clean);
    if (exact) return exact;

    if (!/[%+]/.test(upperTrim) && !/\/\s*[S5]\b/.test(upperTrim)) {
      const missionInner = upperTrim
        .replace(/^MISSION\s+/, '')
        .replace(/\s+(?:IN\s+PROGRESS|SWAP|COMPANION|COMPLETE).*$/, '')
        .trim();
      if (missionInner && missionInner !== upperTrim) {
        const mClean = stripAlphaNum(missionInner);
        if (mClean && !NON_DROID_TOKENS.has(mClean) && DROID_STRIPPED_MAP.has(mClean)) {
          return DROID_STRIPPED_MAP.get(mClean)!;
        }
      }
      const badgeTitleMatch = upperTrim.match(
        /^([A-Z0-9-]{2})(?:\s+(?:AA|A|[A-Z]?[S5]W[A4]P(?:\s*\d+\/\d+)?|C[O0]MPAN[I1O0]?N[S]?(?:\s*\d+\/\d+)?|TRADE|C[O0]ST|W[O0]R[K5S](?:\s*\d+\/\d+)?|L[O0]UNG?E?(?:\s*\d+\/\d+)?|FUS[I1][O0]N(?:\s*\d+\/\d+)?|(?:DE)?ACTIVAT(?:E|ED)|NOT\s+ACTIVATED|INACTIVE|SLEEPING|DEFAULT|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE|GREEN|BLUE|PURPLE|YELLOW|RED|COMMON|RARE|EPIC|LEGENDARY|MYTHIC|RT|LT|L[12]|R[12]|\d+\/\d+))+$/
      );
      if (badgeTitleMatch) {
        const bClean = stripAlphaNum(badgeTitleMatch[1]);
        if (bClean && !NON_DROID_TOKENS.has(bClean) && DROID_STRIPPED_MAP.has(bClean)) {
          return DROID_STRIPPED_MAP.get(bClean)!;
        }
      }
    }

    if (clean.length >= 4) {
      const skMatch = DROID_SKELETON_MAP.get(toOcrSkeleton(trimmed));
      if (skMatch) return skMatch;
    }

    // Also try fixing leading quote/apostrophe turned from J (e.g. '09-4MN -> J09-4MN)
    if (trimmed.startsWith("'") || trimmed.startsWith('`')) {
      const withJ = stripAlphaNum('J' + trimmed.slice(1));
      if (DROID_STRIPPED_MAP.has(withJ)) return DROID_STRIPPED_MAP.get(withJ)!;
    }
  }

  // 2. Substring match for longer droid names (>= 3 chars, both exact and hyphen/space-insensitive).
  //    Strip known world/overlay noise phrases first (e.g. "STELLAR SURGE 01:27 ARG * Kyber",
  //    "Safe to Sell", "spawned at the Sandcrawler") and require word boundaries for short IDs
  //    (<= 4 chars) and hyphen-expanded IDs so unrelated HUD/world text never hijacks a card
  //    (like deactivated Kyber IG -> D-0 from "DEACTIVATED 0" or MPH -> ARG).
  const cleanedLines = lines.filter((l) => {
    const u = l.toUpperCase();
    if (/STELL[A4]R\s*S[U1I]RG|S[E3]F[E3]\s*T[O0]\s*S[E3]LL|SAFE\s*T[O0]\s*S[E3]LL|SPAWN[E3]D\s*AT|FISH\s*F[O0]R\s*SCRAP|PROTOCOL\s*CRATE/.test(u)) {
      return false;
    }
    return true;
  });
  const upperJoined = (cleanedLines.length > 0 ? cleanedLines.join(' ') : joined).toUpperCase();
  const spaceNormJoined = upperJoined.replace(/[-_–—]+/g, ' ').replace(/\s+/g, ' ');
  for (const id of ALL_DROID_IDS) {
    if (id.length >= 3) {
      if (id === 'D-0') {
        if (/(?:^|[^A-Z0-9])D[-–—][O0](?:[^A-Z0-9]|$)/.test(upperJoined)) return 'D-0';
        continue;
      }
      const escId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (id.length <= 4) {
        const re = new RegExp(`(?:^|[^A-Z0-9])${escId}(?:[^A-Z0-9]|$)`);
        if (re.test(upperJoined)) return id;
      } else {
        if (upperJoined.includes(id)) return id;
      }
      // Never expand short hyphenated IDs (<= 4 chars like D-0, A-LT, N-UL, SA-5, AX-L) to spaces
      // and require word boundaries on longer hyphen-expanded IDs.
      const spaceNormId = id.replace(/[-_]+/g, ' ');
      if (id.length >= 5 && spaceNormId !== id) {
        const escSpace = spaceNormId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(?:^|[^A-Z0-9])${escSpace}(?:[^A-Z0-9]|$)`).test(spaceNormJoined)) {
          return id;
        }
      }
    }
  }

  // 3. Fuzzy edit-distance match per line (tight threshold to prevent false positives)
  let bestId: string | null = null;
  let bestDist = Infinity;

  for (const line of lines) {
    const clean = stripAlphaNum(line);
    if (clean.length < 3 || clean.length > 18 || NON_DROID_TOKENS.has(clean)) continue;
    for (const [strippedKey, canonicalId] of DROID_STRIPPED_MAP.entries()) {
      if (strippedKey.length < 3) continue;
      if (Math.abs(strippedKey.length - clean.length) > 2) continue;
      const dist = levenshtein(clean, strippedKey);
      const maxAllowed = strippedKey.length <= 3 ? 0 : strippedKey.length <= 5 ? 1 : 2;
      if (dist <= maxAllowed && dist < bestDist) {
        bestDist = dist;
        bestId = canonicalId;
      }
    }
  }

  return bestId;
}

export function matchDroidName(input: string | string[]): string | null {
  const lines = Array.isArray(input) ? input : [input];
  const joined = lines.join(' ').trim();
  if (!joined) return null;

  if (lines.length === 1) {
    const cached = MATCH_DROID_CACHE.get(joined);
    if (cached !== undefined) return cached;
    return cacheDroidMatch(joined, matchDroidNameUncached(lines, joined));
  }

  return matchDroidNameUncached(lines, joined);
}

/**
 * Matches a Scourgedex 7x3 grid cell label (including 2-line wrapped names whose
 * tilted italic bounding boxes can invert word order, e.g. "EXPLORER BDX" -> "BDX EXPLORER").
 */
export function matchScourgedexDroidName(label: string): string | null {
  const trimmed = label.trim();
  if (!trimmed) return null;
  const direct = matchDroidName(trimmed);
  if (direct) return direct;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 2) {
    const reversed = `${words[1]} ${words[0]}`;
    const revMatch = matchDroidName(reversed);
    if (revMatch) return revMatch;
  }
  return null;
}

const VARIANT_KEYWORDS: Array<[string, VariantId]> = [
  ['SCOURGE', 'SCOURGE'],
  ['KYBER', 'KYBER'],
  ['STELLAR', 'STELLAR'],
  ['GALACTIC', 'GALACTIC'],
  ['BESKAR', 'BESKAR'],
  ['RAINBOW', 'RAINBOW'],
  ['DIAMOND', 'DIAMOND'],
  ['GOLD', 'GOLD'],
  ['DEFAULT', 'BASE'],
  ['BASE', 'BASE'],
];

const VARIANT_OCR_ALIASES: Record<string, VariantId> = {
  KVBER: 'KYBER',
  KYBR: 'KYBER',
  KVBR: 'KYBER',
  KIBER: 'KYBER',
  KYBFR: 'KYBER',
  KY8ER: 'KYBER',
  KV8ER: 'KYBER',
  KVBFR: 'KYBER',
  KYBEP: 'KYBER',
  KVBEP: 'KYBER',
  KIBEP: 'KYBER',
  KYB3R: 'KYBER',
  KVB3R: 'KYBER',
  KY83R: 'KYBER',
  KYB8R: 'KYBER',
  RYBER: 'KYBER',
  XYBER: 'KYBER',
  RAIN8OW: 'RAINBOW',
  RA1NBOW: 'RAINBOW',
  D1AMOND: 'DIAMOND',
  DIAM0ND: 'DIAMOND',
  BE5KAR: 'BESKAR',
  B3SKAR: 'BESKAR',
  GALACT1C: 'GALACTIC',
  G4LACTIC: 'GALACTIC',
  ST3LLAR: 'STELLAR',
  DEFAUIT: 'BASE',
  DEFAUT: 'BASE',
  DEFAYLT: 'BASE',
  OEFAULT: 'BASE',
  G0LD: 'GOLD',
  SGOUPOE: 'SCOURGE',
  SCOURGI: 'SCOURGE',
  SCOLAGE: 'SCOURGE',
  SC0URGE: 'SCOURGE',
  SGOURGE: 'SCOURGE',
  SCDURGE: 'SCOURGE',
  SQOURGE: 'SCOURGE',
  '5COURGE': 'SCOURGE',
  SCOURCE: 'SCOURGE',
  SCOUR6E: 'SCOURGE',
  SCOURG: 'SCOURGE',
  COURGE: 'SCOURGE',
  QUAGE: 'SCOURGE',
};

function normalizeVariantOcrToken(word: string): string {
  return word
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/0/g, 'O')
    .replace(/8/g, 'B')
    .replace(/5/g, 'S')
    .replace(/1/g, 'I')
    .replace(/3/g, 'E')
    .replace(/4/g, 'A');
}

export function extractKyberColorFromLines(lines: string[]): KyberColor | undefined {
  const upper = lines.join(' ').toUpperCase();
  if (/(?:\bGREEN\b|\bGR[E3]{2}N\b|\bGREEM\b|GREENKYBER)/i.test(upper)) return 'GREEN';
  if (/(?:\bBLUE\b|\bBLVE\b|\bB[1L]UE\b|BLUEKYBER)/i.test(upper)) return 'BLUE';
  if (/(?:\bPURPLE\b|\bPURP[1L]E\b|\bPURPIE\b|\bPYRPLE\b|PURPLEKYBER)/i.test(upper)) return 'PURPLE';
  if (/(?:\bYELLOW\b|\bYELL[O0]W\b|\bYE[1L]{2}[O0]W\b|YELLOWKYBER)/i.test(upper)) return 'YELLOW';
  if (/(?:\bRED\b|REDKYBER)/i.test(upper)) return 'RED';
  return undefined;
}

export function extractVariantFromLines(lines: string[], allowBareBase = true): VariantId | null {
  // Pass 0: Explicit card badge pair ("<VARIANT> <RARITY>", e.g. "DIAMOND MYTHIC", "KYBER RARE")
  // always beats stray world signs ("DROIDS CRAFTED KYBER") or chat lines ("a Kyber Droid spawned").
  const pairRe = new RegExp(
    `\\b(SCOURGE|KYBER|KVBER|STELLAR|GALACTIC|BESKAR|RAINBOW|DIAMOND|GOLD|${
      allowBareBase ? 'DEFAULT|DEFAYLT|BASE' : 'DEFAULT|DEFAYLT'
    })[,\\s]+(COMMON|UNCOMMON|RARE|EPIC|EPN|EPIO|LEGENDARY|LEGEMDARY|MYTHIC|MVTHIC|ICONIC|ICONNC|ICONIG)\\b`
  );
  for (const line of lines) {
    const up = line.toUpperCase();
    if (/DRO[I1L]D|C[RA]{2}FT|SPAWN|ROL(?:L|A)E?D|TRAIL|\(/.test(up)) continue;
    const pm = up.match(pairRe);
    if (pm) {
      const v = pm[1];
      if (v === 'DEFAULT' || v === 'DEFAYLT' || v === 'BASE') return 'BASE';
      if (v === 'KVBER') return 'KYBER';
      return v as VariantId;
    }
  }

  const upper = lines.join(' ').toUpperCase();
  const checks: Array<[RegExp, VariantId]> = [
    [/\bSCOURGE\b/, 'SCOURGE'],
    [/\bKYBER\b/, 'KYBER'],
    [/\bSTELLAR\b/, 'STELLAR'],
    [/\bGALACTIC\b/, 'GALACTIC'],
    [/\bBESKAR\b/, 'BESKAR'],
    [/\bRAINBOW\b/, 'RAINBOW'],
    [/\bDIAMOND\b/, 'DIAMOND'],
    [/\bGOLD\b/, 'GOLD'],
    [allowBareBase ? /\b(DEFAULT|BASE)\b/ : /\bDEFAULT\b/, 'BASE'],
  ];
  for (const [re, variant] of checks) {
    if (re.test(upper)) return variant;
  }

  // Token-level normalization + alias + fuzzy Levenshtein match
  const rawTokens = upper.split(/[\s|/\\,.;:]+/).filter(Boolean);
  for (const raw of rawTokens) {
    const cleanRaw = raw.replace(/[^A-Z0-9]/g, '');
    if (!allowBareBase && cleanRaw === 'BASE') continue;
    if (VARIANT_OCR_ALIASES[cleanRaw]) return VARIANT_OCR_ALIASES[cleanRaw];

    const compoundM = cleanRaw.match(
      /^(?:PURPLE|GREEN|BLUE|YELLOW|RED)?(SCOURGE|KYBER|KVBER|STELLAR|GALACTIC|BESKAR|RAINBOW|DIAMOND|GOLD|DEFAULT|DEFAYLT)(?:COMMON|UNCOMMON|RARE|EPIC|EPN|EPIO|LEGEN|LEGENDARY|LEGEMDARY|MYTH|MYTHIC|MVTHIC|ICON|ICONIC|ICONNC|ICONIG|ACOMG|NCONC)/
    );
    if (compoundM) {
      return compoundM[1] === 'DEFAULT' || compoundM[1] === 'DEFAYLT'
        ? 'BASE'
        : compoundM[1] === 'KVBER'
        ? 'KYBER'
        : (compoundM[1] as VariantId);
    }

    const norm = normalizeVariantToken(cleanRaw);
    if (norm && (allowBareBase || cleanRaw !== 'BASE')) return norm;

    const ocrNorm = normalizeVariantOcrToken(raw);
    if (!ocrNorm || ocrNorm.length < 4) continue;
    if (!allowBareBase && ocrNorm === 'BASE') continue;
    if (VARIANT_OCR_ALIASES[ocrNorm]) return VARIANT_OCR_ALIASES[ocrNorm];

    const compoundOcr = ocrNorm.match(
      /^(SCOURGE|KYBER|STELLAR|GALACTIC|BESKAR|RAINBOW|DIAMOND|GOLD|DEFAULT)(?:COMMON|UNCOMMON|RARE|EPIC|LEGEN|MYTH|ICON)/
    );
    if (compoundOcr) {
      return compoundOcr[1] === 'DEFAULT' ? 'BASE' : (compoundOcr[1] as VariantId);
    }

    const normFromOcr = normalizeVariantToken(ocrNorm);
    if (normFromOcr && (allowBareBase || ocrNorm !== 'BASE')) return normFromOcr;

    for (const [kw, variant] of VARIANT_KEYWORDS) {
      if (kw.length < 5) continue;
      if (Math.abs(ocrNorm.length - kw.length) > 2) continue;
      const dist = levenshtein(ocrNorm, kw);
      const maxDist = kw.length >= 7 ? 2 : 1;
      if (dist <= maxDist) return variant;
    }
  }
  return null;
}

export function extractFormattedMetric(lines: string[]): string | undefined {
  const joined = lines.join(' ');
  const m = joined.match(
    /(?<![A-Za-z0-9])(\d{1,3}(?:[.,]\d{1,2}|-\d{2})?)\s*(Qi|Qa|T|B|M|K)(?![A-Za-z0-9])/i
  );
  if (!m) return undefined;
  const numPart = m[1].replace(/[-,]/g, '.');
  const suffixRaw = m[2].toLowerCase();
  const suffix =
    suffixRaw === 'qi'
      ? 'Qi'
      : suffixRaw === 'qa'
      ? 'Qa'
      : suffixRaw.toUpperCase();
  return `${numPart}${suffix}`;
}

export function extractHudCountOrMetric(lines: string[]): string | undefined {
  const formatted = extractFormattedMetric(lines);
  if (formatted) return formatted;
  const stripped = lines
    .join(' ')
    .replace(/\b\d{1,2}\s*:\s*\d{2}\b/g, ' ')
    .replace(/\b\d+\s*\/\s*\d+\b/g, ' ')
    .replace(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*[0O]a\b/gi, '$1Qa')
    .replace(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*[0O]i\b/gi, '$1Qi')
    .replace(/\b(?:VAL|RANK)\b/gi, ' ')
    .trim();
  const intMatch = stripped.match(/(?<![A-Za-z0-9.])(\d{1,4})(?![A-Za-z0-9.%])/);
  return intMatch ? intMatch[1] : undefined;
}

export function extractHudRowTokens(lines: string[]): string[] {
  const joined = lines
    .join(' ')
    .replace(/\b\d{1,2}\s*:\s*\d{2}\b/g, ' ')
    .replace(/\b\d+\s*\/\s*\d+\b/g, ' ')
    .replace(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*[0O]a\b/gi, '$1Qa')
    .replace(/\b(\d{1,3}(?:[.,]\d{1,2})?)\s*[0O]i\b/gi, '$1Qi')
    .replace(
      /\b([0-9Il]{1,3})\s*([.,-])\s*([0-9OQ]{1,2})\s*(Qi|Qa|T|B|M|K)\b/gi,
      (_, a: string, _dot: string, b: string, u: string) =>
        `${a.replace(/[Il]/g, '1')}.${b.replace(/[OQ]/gi, '0')}${u}`
    )
    .replace(
      /\b([0-9]{1,3})([OQ]{1,2})\s*(Qi|Qa|T|B|M|K)\b/gi,
      (_, a: string, b: string, u: string) => `${a}${b.replace(/[OQ]/gi, '0')}${u}`
    );
  const tokens: string[] = [];
  const rx = /(?<![A-Za-z0-9.])(\d{1,3}(?:[.,]\d{1,2}|-\d{2})?)\s*(Qi|Qa|T|B|M|K)?(?![A-Za-z0-9%xX])/gi;
  for (const m of joined.matchAll(rx)) {
    const numPart = m[1].replace(/[-,]/g, '.');
    if (m[2]) {
      const sRaw = m[2].toLowerCase();
      const suffix = sRaw === 'qi' ? 'Qi' : sRaw === 'qa' ? 'Qa' : sRaw.toUpperCase();
      tokens.push(`${numPart}${suffix}`);
    } else if (!numPart.includes('.')) {
      tokens.push(numPart);
    }
  }
  return tokens;
}

const TIER_RARITY_GLUE_PREFIX =
  '(?:DEFAULT|DEFAYLT|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE)';

export function extractRarityFromLines(lines: string[]): RarityId | null {
  const upper = lines.join(' ').toUpperCase();
  for (const r of GAME_DATA.rarities) {
    if (new RegExp(`(?:\\b|${TIER_RARITY_GLUE_PREFIX}\\s*)${r}\\b`).test(upper)) return r;
  }
  if (
    new RegExp(
      `(?:\\b|${TIER_RARITY_GLUE_PREFIX}\\s*)(?:ICONNC|1CONIC|IC0NIC|ICONIG)\\b`
    ).test(upper)
  ) {
    return 'ICONIC';
  }
  if (
    new RegExp(`(?:\\b|${TIER_RARITY_GLUE_PREFIX}\\s*)(?:MVTHIC|MYTH1C|MYTNIC|NVTHIC)\\b`).test(
      upper
    )
  ) {
    return 'MYTHIC';
  }
  if (
    new RegExp(
      `(?:\\b|${TIER_RARITY_GLUE_PREFIX}\\s*)(?:LEGEMDARY|LEGENOARY|LEGEND4RY|LEGFNDARY)\\b`
    ).test(upper)
  ) {
    return 'LEGENDARY';
  }
  if (new RegExp(`\\bEP[I1]C\\b|${TIER_RARITY_GLUE_PREFIX}\\s*EP[I1N0O]C?\\b`).test(upper)) {
    return 'EPIC';
  }
  if (new RegExp(`(?:\\b|${TIER_RARITY_GLUE_PREFIX}\\s*)(?:R4RE|RAR[E3])\\b`).test(upper)) {
    return 'RARE';
  }
  if (new RegExp(`(?:\\b|${TIER_RARITY_GLUE_PREFIX}\\s*)(?:C0MMON|COMM0N)\\b`).test(upper)) {
    return 'COMMON';
  }
  return null;
}

export function extractDroidTypeFromLines(lines: string[]): DroidTypeId | null {
  const upper = lines.join(' ').toUpperCase();
  for (const t of GAME_DATA.types) {
    if (new RegExp(`\\b${t}\\b`).test(upper)) return t;
  }
  if (/\bB[A4SG]{1,2}\s*TTL[E3]?\b|\bBGTTL[E3]?\b|\bBATTL[E3]?\b/.test(upper)) return 'BATTLE';
  if (/\bASTR[O0E][MN][E3O][C0S]H?\b/.test(upper)) return 'ASTROMECH';
  if (/\bW[O0]RK[E3O]R\b|\bWOR\s*K[O0E]R\b/.test(upper)) return 'WORKER';
  if (/\bPR[O0]T[O0]C[O0]L\b/.test(upper)) return 'PROTOCOL';
  return null;
}

const KNOWN_UNLISTED_ICONICS: Array<{ id: string; re: RegExp }> = [
  { id: 'B2EMO', re: /\bB2[-–—\s]?EMO\b/i },
  { id: 'BD-1', re: /\bBD[-–—\s]?1\b/i },
  { id: 'K-2SO', re: /\bK[-–—\s]?2S[O0]\b/i },
  { id: 'L3-37', re: /\bL3[-–—\s]?37\b/i },
  { id: 'IG-12', re: /\bIG[-–—\s]?12\b/i },
  { id: 'SM-33', re: /\bSM[-–—\s]?33\b/i },
  { id: 'HUYANG', re: /\bHUYANG\b/i },
  { id: 'AP-5', re: /\bAP[-–—\s]?5\b/i },
  { id: 'AZI-3', re: /\bAZI[-–—\s]?3\b/i },
];

function extractUnlistedIconicName(lines: string[]): string {
  const joined = lines.join(' ');
  for (const entry of KNOWN_UNLISTED_ICONICS) {
    if (entry.re.test(joined)) return entry.id;
  }
  for (const raw of lines) {
    const cleaned = raw
      .toUpperCase()
      .replace(/\b(?:DEFAULT|DEFAYLT|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE|ICONIC|ICONNC|COMPANION|COMPANIDN|COMPANIDW|COMPAMION|WORKER|ASTROMECH|BATTLE|PROTOCOL|CUSTOMIZE|CUSTOMNZE|SWAP|WORK|WAORK|LOUNGE|RETURN|CLOSE|AA)\b/g, ' ')
      .replace(/[^A-Z0-9-\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (
      cleaned.length >= 3 &&
      cleaned.length <= 16 &&
      !/\d+\s*\/\s*[S50-9]|CRED|ORTICAT|RITICAT|CRITICAL|AMOUNT|CHANCE|SCANNER|PERK/.test(cleaned)
    ) {
      return cleaned;
    }
  }
  return 'ICONIC DROID';
}

const SUFFIX_MULT: Record<string, number> = {
  K: 1e3,
  M: 1e6,
  B: 1e9,
  T: 1e12,
  QA: 1e15,
  QI: 1e18,
};

export function extractIncomeCandidates(
  lines: string[],
  dedicatedIncomeLines: string[] = []
): number[] {
  const candidates = new Set<number>();
  const addScaled = (rawStr: string, sufRaw?: string) => {
    const rawNum = Number(rawStr);
    if (!Number.isFinite(rawNum) || rawNum <= 0) return;
    const suf = (sufRaw ?? '').toUpperCase();
    const mult = suf ? SUFFIX_MULT[suf] ?? 1 : 1;
    candidates.add(rawNum * mult);
    // Recover dropped decimal point in WinRT OCR (e.g. "255.20K/s" -> "25520K/s", "1.29K/s" -> "129K/s")
    if (suf && !rawStr.includes('.') && rawNum >= 100) {
      candidates.add((rawNum / 100) * mult);
    }
  };

  const joined = lines.join(' ');
  const reSlash = /(\d+(?:\.\d+)?)\s*(Qi|Qa|T|B|M|K)?\s*(?:\/|\\)\s*[s5](?![A-Za-z0-9])/gi;
  for (const m of joined.matchAll(reSlash)) {
    addScaled(m[1], m[2]);
  }
  const reCompact = /(\d+(?:\.\d+)?)\s*(Qi|Qa|T|B|M|K)\s*[s5](?![A-Za-z0-9])/gi;
  for (const m of joined.matchAll(reCompact)) {
    addScaled(m[1], m[2]);
  }

  if (dedicatedIncomeLines.length > 0) {
    const dedJoined = dedicatedIncomeLines.join(' ');
    const reBare = /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(Qi|Qa|T|B|M|K)(?![A-Za-z0-9])/gi;
    for (const m of dedJoined.matchAll(reBare)) {
      addScaled(m[1], m[2]);
    }
    const rePlain = /(?<![A-Za-z0-9./])(\d{1,5})(?![A-Za-z0-9./%])/g;
    for (const m of dedJoined.matchAll(rePlain)) {
      addScaled(m[1]);
    }
  }
  return [...candidates];
}

export function extractSellCreditCandidates(actionLines: string[], sellBtnLines: string[] = []): number[] {
  const joined = [...actionLines, ...sellBtnLines].join(' ').replace(/,/g, '');
  const upper = joined.toUpperCase();
  if (!upper.includes('SELL') && sellBtnLines.length === 0) return [];
  const candidates = new Set<number>();
  const re = /(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(Qi|Qa|T|B|M|K)(?![A-Za-z/])/gi;
  for (const m of joined.matchAll(re)) {
    const rawNum = Number(m[1]);
    const suf = m[2].toUpperCase();
    const mult = SUFFIX_MULT[suf] ?? 1;
    if (Number.isFinite(rawNum) && rawNum > 0) {
      candidates.add(rawNum * mult);
      if (!m[1].includes('.') && rawNum >= 100) {
        candidates.add((rawNum / 100) * mult);
      }
    }
  }
  // Also extract unsuffixed low-tier sell credit figures (e.g. MOUSE DEFAULT "SELL 665")
  const sellFocused = [
    ...sellBtnLines,
    ...actionLines.filter((l) => /\bSELL\b/i.test(l)),
  ]
    .join(' ')
    .replace(/,/g, '')
    .replace(/\b\d{1,2}\s*:\s*\d{2}\b/g, ' ')
    .replace(/\d+\s*[/\\]\s*\d+/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:Qi|Qa|T|B|M|K)/gi, ' ');
  for (const m of sellFocused.matchAll(/(?<![A-Za-z0-9.])(\d{2,5})(?![A-Za-z0-9.%])/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val >= 10) {
      candidates.add(val);
    }
  }
  return [...candidates];
}

export function extractSellChipCandidates(actionLines: string[], sellBtnLines: string[] = []): number[] {
  const joined = [...actionLines, ...sellBtnLines].join(' ').replace(/,/g, '').toUpperCase();
  if (!joined.includes('SELL') && sellBtnLines.length === 0) return [];
  // Strip clock timers like 15:31, slot fractions like 30/33, and suffixed currency numbers like 1.07B or glued 26.81T210
  const cleaned = joined
    .replace(/\b\d{1,2}\s*:\s*\d{2}\b/g, ' ')
    .replace(/\d+\s*[/\\]\s*\d+/g, ' ')
    .replace(/\d+(?:\.\d+)?\s*(?:QI|QA|T|B|M|K)/gi, ' ');
  const nums = new Set<number>();
  for (const m of cleaned.matchAll(/(?<![A-Za-z0-9.])(\d{1,5})(?![A-Za-z0-9.%])/g)) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n > 0) nums.add(n);
  }
  return [...nums];
}

export function inferVariantFromSellChips(
  droidId: string,
  actionLines: string[],
  sellBtnLines: string[] = []
): VariantId | null {
  const droid = GAME_DATA.droids[droidId];
  if (!droid) return null;

  const chipVals = extractSellChipCandidates(actionLines, sellBtnLines);
  const creditVals = extractSellCreditCandidates(actionLines, sellBtnLines);

  const chipHits = new Set<VariantId>();
  if (droid.sellUpgradeChips && chipVals.length > 0) {
    const chipEntries = Object.entries(droid.sellUpgradeChips).filter(
      ([, chips]) => typeof chips === 'number' && chips > 0
    );
    for (const val of chipVals) {
      for (const [v, chips] of chipEntries) {
        if (chips === val) chipHits.add(v as VariantId);
      }
    }
  }

  const creditHits = new Set<VariantId>();
  if (droid.sellCredits && creditVals.length > 0) {
    const creditEntries = Object.entries(droid.sellCredits).filter(
      ([, cr]) => typeof cr === 'number' && cr > 0
    );
    for (const val of creditVals) {
      for (const [v, cr] of creditEntries) {
        if (closeNumberMatch(val, cr, 0.025)) creditHits.add(v as VariantId);
      }
    }
  }

  // Intersection of both sell chips and sell credits is highest confidence
  if (chipHits.size > 0 && creditHits.size > 0) {
    const both = [...chipHits].filter((v) => creditHits.has(v));
    if (both.length === 1) return both[0];
  }
  if (creditHits.size === 1) return [...creditHits][0];
  if (chipHits.size === 1) return [...chipHits][0];
  return null;
}

function normalizeIncomeVariantKey(key: string): { variant: VariantId; kyberColor?: KyberColor } | null {
  if (key === 'KYBER_GREEN') return { variant: 'KYBER', kyberColor: 'GREEN' };
  if (key === 'KYBER_BLUE') return { variant: 'KYBER', kyberColor: 'BLUE' };
  if (key === 'KYBER_PURPLE') return { variant: 'KYBER', kyberColor: 'PURPLE' };
  if (key === 'KYBER_YELLOW') return { variant: 'KYBER', kyberColor: 'YELLOW' };
  if (key === 'KYBER_RED') return { variant: 'KYBER', kyberColor: 'RED' };
  const valid: VariantId[] = ['BASE', 'GOLD', 'DIAMOND', 'RAINBOW', 'BESKAR', 'GALACTIC', 'STELLAR', 'KYBER', 'SCOURGE'];
  if (valid.includes(key as VariantId)) return { variant: key as VariantId };
  return null;
}

function closeNumberMatch(a: number, b: number, tolerance = 0.02): boolean {
  if (a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) <= tolerance;
}

export function inferDroidAndVariantByStats(
  matchedName: string | null,
  ocrVariant: VariantId | null,
  ocrRarity: RarityId | null,
  ocrType: DroidTypeId | null,
  incomeCandidates: number[],
  metaTextUpper: string,
  sellCreditCandidates: number[] = [],
  sellChipCandidates: number[] = []
): { droidId: string; variant: VariantId | null; kyberColor?: KyberColor } | null {
  if (matchedName) {
    // When SCOURGE is explicitly read on the card, skip income checks completely
    // (Scourge Hive Mind bonuses make /s income unpredictable and could collide with another tier).
    if (ocrVariant === 'SCOURGE') {
      return { droidId: matchedName, variant: 'SCOURGE' };
    }
    const droid = GAME_DATA.droids[matchedName];
    if (droid && incomeCandidates.length > 0) {
      for (const [key, val] of Object.entries(droid.income)) {
        if (typeof val !== 'number' || val <= 0) continue;
        const norm = normalizeIncomeVariantKey(key);
        // Never infer SCOURGE from income (Hive Mind / Scourge stacks make income unpredictable)
        if (!norm || norm.variant === 'SCOURGE') continue;
        if (incomeCandidates.some((c) => closeNumberMatch(c, val))) {
          return { droidId: matchedName, variant: norm.variant, kyberColor: norm.kyberColor };
        }
      }
    }
    return { droidId: matchedName, variant: ocrVariant };
  }

  if (incomeCandidates.length === 0 && sellCreditCandidates.length === 0) return null;

  interface ScoredCandidate {
    droidId: string;
    variant: VariantId;
    kyberColor?: KyberColor;
    score: number;
  }

  const normMetaUpper = metaTextUpper
    .replace(/HEALTT|HEALTN/g, 'HEALTH')
    .replace(/ORAFTING/g, 'CRAFTING')
    .replace(/ORTICAT|RITICAT/g, 'CRITICAL');

  // Extract explicit perk category printed on the card so income collisions (like colored Kyber IG
  // ~990K/s with "+380 Max Health" vs MO-TRAK 990K/s with "+12 Pickaxe Level") never misidentify!
  const detectPerkCategory = (text: string): string | null => {
    if (/\bMAX\s+HEALTH\b/.test(text)) return 'HEALTH';
    if (/\bPICKAXE\b/.test(text)) return 'PICKAXE';
    if (/\bDROID\s+CRAFTING\b/.test(text)) return 'CRAFTING';
    if (/\bCRIT(?:ICAL)?\s+CHANCE\b/.test(text)) return 'CRIT_CHANCE';
    if (/\bCRIT(?:ICAL)?\s+AMOUNT\b/.test(text)) return 'CRIT_AMOUNT';
    if (/\bMOVEMENT\s+SPEED\b/.test(text)) return 'SPEED';
    return null;
  };
  const cardPerkCategory = detectPerkCategory(normMetaUpper);

  const scored: ScoredCandidate[] = [];
  for (const droid of Object.values(GAME_DATA.droids)) {
    if (ocrRarity && droid.rarity !== ocrRarity) continue;
    if (ocrType && droid.type !== ocrType) continue;
    // Iconic droids never have Kyber variants
    if (ocrVariant === 'KYBER' && droid.rarity === 'ICONIC') continue;

    for (const [key, val] of Object.entries(droid.income)) {
      const norm = normalizeIncomeVariantKey(key);
      if (!norm || norm.variant === 'SCOURGE') continue;

      const incomeHit =
        typeof val === 'number' && val > 0 && incomeCandidates.some((c) => closeNumberMatch(c, val));
      const rawCost = droid.cost?.[norm.variant];
      const sellCr =
        droid.sellCredits?.[norm.variant] ??
        (typeof rawCost === 'number' && rawCost > 0 ? rawCost * 0.7 : undefined);
      const sellCrHit =
        typeof sellCr === 'number' &&
        sellCr > 0 &&
        sellCreditCandidates.some((c) => closeNumberMatch(c, sellCr, 0.025));
      const sellCh = droid.sellUpgradeChips?.[norm.variant];
      const sellChHit =
        typeof sellCh === 'number' && sellCh > 0 && sellChipCandidates.includes(sellCh);

      if (!incomeHit && !sellCrHit) continue;

      const perkStr = (droid.perk?.[key] ?? droid.perk?.[norm.variant] ?? '').toUpperCase();
      const candPerkCategory = perkStr ? detectPerkCategory(perkStr) : null;
      if (cardPerkCategory && candPerkCategory && cardPerkCategory !== candPerkCategory) {
        continue;
      }

      let score = 0;
      if (incomeHit) score += 2;
      if (sellCrHit) score += 3;
      if (sellChHit) score += 2;
      if (ocrVariant && norm.variant === ocrVariant) score += 4;
      let perkWordHit = false;
      if (perkStr) {
        const perkNums = [...perkStr.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
        const perkWords = perkStr.split(/\s+/).filter((w) => w.length >= 4);
        const numHit = perkNums.some((n) => {
          const escaped = n.replace('.', '\\.');
          return new RegExp(`(?:^|[^0-9.])${escaped}(?:[^0-9.]|$)`).test(normMetaUpper);
        });
        perkWordHit = perkWords.some((w) => normMetaUpper.includes(w));
        if (numHit && perkWordHit) score += 3;
        else if (perkWordHit) score += 1;
      }

      // Colored Kyber crystals (Blue/Purple/Yellow) apply an extra income multiplier on top of base Kyber
      // income recorded in gameData.json, so a nameless colored-Kyber frame's /s income can collide with a
      // stronger droid's base Kyber /s income (e.g. IG [Purple Kyber] ~990K/s vs KX / MO-TRAK 990K/s).
      // Never guess a nameless colored-Kyber droid from plain KYBER income without exact sell-value proof!
      const isColoredKyberCard =
        ocrVariant === 'KYBER' && /\b(?:GREEN|BLUE|PURPLE|YELLOW|RED)\b/.test(normMetaUpper);
      if (isColoredKyberCard && key === 'KYBER' && !sellCrHit && !sellChHit) {
        continue;
      }
      if (
        ocrVariant === 'KYBER' &&
        !ocrType &&
        !perkWordHit &&
        !sellCrHit &&
        !sellChHit
      ) {
        continue;
      }

      scored.push({
        droidId: droid.id,
        variant: norm.variant,
        kyberColor: norm.kyberColor,
        score,
      });
    }
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 1 || scored[0].score > scored[1].score) {
    return { droidId: scored[0].droidId, variant: scored[0].variant, kyberColor: scored[0].kyberColor };
  }
  return null;
}

function normalizeSlotDigits(token: string): number | null {
  const cleaned = token
    .toUpperCase()
    .replace(/[IL|]/g, '1')
    .replace(/[OQ]/g, '0')
    .replace(/S/g, '5');
  if (!/^\d{1,2}$/.test(cleaned)) return null;
  return Number(cleaned);
}

function parseSlotFraction(lines: string[], kind: 'WORK' | 'LOUNGE'): [number, number] | null {
  const joined = lines.join(' ').toUpperCase();
  const kwPattern =
    kind === 'WORK'
      ? '(?:W[O0QA]{1,2}R[KR])'
      : '(?:L[O0](?:U|LI)NG[E3])';
  const re = new RegExp(`${kwPattern}\\s*([0-9IL|OQS]{1,2})\\s*[/\\\\]\\s*([0-9IL|OQS]{1,2})`, 'g');
  for (const m of joined.matchAll(re)) {
    const used = normalizeSlotDigits(m[1]);
    const max = normalizeSlotDigits(m[2]);
    // Both Work and Lounge slot capacities in Droid Tycoon are >= 4 and <= 60, and used <= max.
    // This rejects SWAP 2/2 and right-clipped OCR like "LOUNGE 8/1" (from "8/11")!
    if (
      used !== null &&
      max !== null &&
      max >= 4 &&
      max <= 60 &&
      used >= 0 &&
      used <= max
    ) {
      return [used, max];
    }
  }
  return null;
}

function parseUpgradeHeaderHit(lines: string[]): boolean {
  const upper = lines.join(' ').toUpperCase();
  return (
    upper.includes('UPGRADE') ||
    /UP.{0,4}RAD.{0,4}DR[O0]1?D/.test(upper)
  );
}

/**
 * Verifies the right-hand panel actually contains player-owned Droid Card controls
 * (WORK, LOUNGE, SWAP, CUSTOMIZE, RETURN, or SELL paired with CLOSE/FUSION/slots).
 * Rejects crafting stations, buddies' bases, holograms, and floating world text.
 */
function hasOwnedCardControls(actionsUpper: string, fullCardUpper: string): boolean {
  const withoutPerkCrafting = fullCardUpper
    .replace(/(?:\/|\s)?\s*SEC\s+DROID\s+CRAFTING/g, '')
    .replace(/DROID\s+PERK[^A-Z]*\+?[0-9.]+\s*\/?\s*SEC\s+DROID\s+CRAFTING/g, '')
    .replace(/\+?[0-9.]+\s*\/?\s*S(?:EC)?\s+DROID\s+CRAFTING/g, '');
  const hasCraftingOrWorldNoise =
    withoutPerkCrafting.includes('CRAFTING') ||
    withoutPerkCrafting.includes('CRAFT DROID') ||
    withoutPerkCrafting.includes('DROID COMPLETE') ||
    withoutPerkCrafting.includes('DAILY QUESTS') ||
    withoutPerkCrafting.includes('NEXT BLUEPRINT');

  const hasExplicitOwnerBtn =
    /\bW[O0QA]{1,2}R[KR](?=\b|\d)/.test(actionsUpper) ||
    /\bL[O0](?:U|LI)NG[E3](?=\b|\d|S|I)/.test(actionsUpper) ||
    /\bSW[A4]P(?=\b|\d)/.test(actionsUpper) ||
    /\bCUST[O0]M[I1N]+Z[E3]\b/.test(actionsUpper) ||
    /\bR[E3]TURN\b/.test(actionsUpper);

  const hasSellWithCardContext =
    /\b[S5][E3]LL\b/.test(actionsUpper) &&
    (/\bCL[O0]S[E3](?=\b|I)/.test(actionsUpper) ||
      /\bFUS(?:I|H|1)[O0]N(?=\b|\d)/.test(actionsUpper) ||
      /\d{1,2}\s*[/\\]\s*\d{1,2}/.test(actionsUpper));

  if (hasCraftingOrWorldNoise && !hasExplicitOwnerBtn) return false;
  return hasExplicitOwnerBtn || hasSellWithCardContext;
}

function isLikelySameMetricToken(a: string, b: string): boolean {
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (!na || !nb) return false;
  if (na === nb || na.endsWith(nb) || nb.endsWith(na)) return true;
  const ma = na.match(/^(\d+(?:\.\d+)?)(qi|qa|t|b|m|k)$/);
  const mb = nb.match(/^(\d+(?:\.\d+)?)(qi|qa|t|b|m|k)$/);
  if (ma && mb && ma[2] === mb[2]) {
    const va = Number(ma[1]);
    const vb = Number(mb[1]);
    if (va > 0 && vb > 0 && Math.abs(va - vb) / Math.max(va, vb) <= 0.12) {
      return true;
    }
  }
  return false;
}

export function parseScannerFrame(scan: OcrScanOutput): ParsedFrameResult {
  const rois = scan.rois ?? {};
  const rawSummary: string[] = [];
  let cardDiagnostic: string | null = null;

  const upgradeHeader = rois.upgrade_header ?? [];
  const upgradeLeft = rois.upgrade_left ?? [];
  const upgradeRight = rois.upgrade_right ?? [];
  const upgradeLeftMeta = rois.upgrade_left_meta ?? [];
  const upgradeRightMeta = rois.upgrade_right_meta ?? [];
  const upgradeCost = [...(rois.upgrade_cost ?? []), ...(rois.upgrade_cost_raw ?? [])];

  const sellHeader = rois.sell_header ?? [];
  const sellButtons = rois.sell_buttons ?? [];

  const cardName = rois.droid_card_name ?? [];
  const cardNameRaw = rois.droid_card_name_raw ?? [];
  const cardNameAdaptive = rois.droid_card_name_adaptive ?? [];
  const cardNamePrefixed = (rois.droid_card_name_prefixed ?? [])
    .map((l) => l.replace(/\bDROID\b/gi, '').trim())
    .filter(Boolean);
  const cardTierRaw = rois.droid_card_tier_raw ?? [];
  const cardTierAdaptive = rois.droid_card_tier_adaptive ?? [];
  const cardIncome = rois.droid_card_income ?? [];
  const cardMeta = rois.droid_card_meta ?? [];
  const cardActions = rois.droid_card_actions ?? [];
  const cardSellBtn = rois.droid_card_sell_btn ?? [];

  const hudLines = [...(rois.hud_numbers ?? []), ...(rois.hud_bottom_left ?? [])];
  const hudRebirthLines = [...(rois.hud_rebirth ?? []), ...(rois.hud_rebirth_raw ?? [])];
  const feedLines = [...(rois.sandcrawler_feed ?? []), ...(rois.sandcrawler_raw ?? [])];

  const rebirthHeader = rois.rebirth_header ?? [];
  const rebirthPath = rois.rebirth_path ?? [];
  const rebirthRankLines = rois.rebirth_rank ?? [];
  const superWorkshop = rois.super_workshop ?? [];
  const superReqsInv = rois.super_reqs_inv ?? [];
  const superGain = rois.super_gain ?? [];

  let modal: ParsedFrameResult['modal'] = null;

  // 0. Structured grid modals produced directly by the Text-First / native Rust grid scanner
  if (scan.scourgedex) {
    modal = {
      kind: 'scourgedex_modal',
      ...scan.scourgedex,
    };
    const subCount = scan.scourgedex.entries.filter((e) => e.submitted).length;
    rawSummary.push(
      `Scourgedex${scan.scourgedex.page && scan.scourgedex.totalPages ? ` ${scan.scourgedex.page}/${scan.scourgedex.totalPages}` : ''}: ${subCount}/${scan.scourgedex.entries.length} submitted`
    );
  } else if (scan.droidex) {
    modal = {
      kind: 'droidex_modal',
      ...scan.droidex,
    };
    const ownedCount = scan.droidex.entries.filter((e) => e.owned).length;
    rawSummary.push(
      `Droidex${scan.droidex.variant ? ` ${scan.droidex.variant}` : ''}${scan.droidex.kyberFilter ? ` (${scan.droidex.kyberFilter})` : ''}${scan.droidex.page && scan.droidex.totalPages ? ` ${scan.droidex.page}/${scan.droidex.totalPages}` : ''}: ${ownedCount}/${scan.droidex.entries.length} owned`
    );
  } else if (scan.selectDroid) {
    modal = {
      kind: 'select_droid_modal',
      ...scan.selectDroid,
    };
    rawSummary.push(`Select Droid: ${scan.selectDroid.cards.length} cards`);
  } else if (scan.screenKind === 'hand_in_modal') {
    modal = { kind: 'hand_in_modal' };
    rawSummary.push('Hand In Droid confirmation');
  } else if (scan.fusion) {
    modal = {
      kind: 'fusion_modal',
      ...scan.fusion,
    };
    const ingList = scan.fusion.ingredients.map((i) => i.droidId).join(', ');
    rawSummary.push(
      `Fusion${scan.fusion.completed ? ' Complete' : ' Modal'}: ${scan.fusion.targetDroidId ?? '?'}${
        scan.fusion.targetVariant ? ` [${scan.fusion.targetVariant}]` : ''
      }${ingList ? ` (${ingList})` : ''}`
    );
  } else if (scan.trade) {
    modal = {
      kind: 'trade_modal',
      ...scan.trade,
    };
    rawSummary.push(
      `Trade${scan.trade.completed ? ' Complete' : scan.trade.cancelled ? ' Cancelled' : ' Modal'}: ${scan.trade.offered.length} out -> ${scan.trade.received.length} in`
    );
  } else if (scan.screenKind === 'fusion_modal') {
    const fHeader = rois.fusion_header ?? [];
    const fTarget = rois.fusion_target ?? [];
    const fIngs = rois.fusion_ingredients ?? [];
    const allFusionUpper = [...fHeader, ...fTarget, ...fIngs].join(' ').toUpperCase();
    const completed = /\b(?:FUS[I1][O0]N\s*C[O0]MPLET[E3]D?|FUS[I1][O0]N\s*SUCCE(?:SS|ED)[A-Z]*|DR[O0][I1]D\s*FUS[E3]D|CRAFT[E3]D\s*FUS[I1][O0]N)\b/.test(
      allFusionUpper
    );
    const targetDroidId = matchDroidName(fTarget);
    const targetKyberColor = extractKyberColorFromLines(fTarget);
    const targetVariant =
      extractVariantFromLines(fTarget, true) ?? (targetKyberColor ? 'KYBER' : null);
    const ingredients: ParsedDroidSlot[] = [];
    for (const line of fIngs) {
      const id = matchDroidName(line);
      if (!id) continue;
      const kc = extractKyberColorFromLines([line]);
      const v = extractVariantFromLines([line], true) ?? (kc ? 'KYBER' : 'BASE');
      const qtyMatch = line.match(/(?:\b(\d)\s*[x×]\b|\b[x×]\s*(\d)\b)/i);
      const qty = qtyMatch ? Math.min(4, Math.max(1, Number(qtyMatch[1] ?? qtyMatch[2]))) : 1;
      for (let q = 0; q < qty; q++) {
        ingredients.push({ droidId: id, variant: v, ...(kc ? { kyberColor: kc } : {}) });
      }
    }
    const recipe = targetDroidId ? GAME_DATA.fusionRecipes[targetDroidId] : undefined;
    const recipeVerified = Boolean(
      recipe &&
        (ingredients.length === 0 ||
          (ingredients.length === recipe.length &&
            [...ingredients.map((i) => i.droidId)].sort().join('|') === [...recipe].sort().join('|')))
    );
    modal = {
      kind: 'fusion_modal',
      targetDroidId,
      targetVariant,
      ...(targetKyberColor ? { targetKyberColor } : {}),
      ingredients,
      recipeVerified,
      completed,
    };
    rawSummary.push(
      `Fusion${completed ? ' Complete' : ' Modal'}: ${targetDroidId ?? '?'} (${ingredients.length} ingredients)`
    );
  } else if (scan.screenKind === 'trade_modal') {
    const tHeader = rois.trade_header ?? [];
    const tOffered = rois.trade_offered ?? [];
    const tReceived = rois.trade_received ?? [];
    const allTradeUpper = [...tHeader, ...tOffered, ...tReceived].join(' ').toUpperCase();
    const cancelled = /\b(?:TRAD[E3]\s*CANC[E3]LL?[E3]D|TRAD[E3]\s*DECL[I1]N[E3]D|TRAD[E3]\s*FA[I1]L[E3]D|TRAD[E3]\s*AB[O0]RT[E3]D)\b/.test(
      allTradeUpper
    );
    const completed =
      !cancelled &&
      /\b(?:TRAD[E3]\s*C[O0]MPLET[E3]D?|TRAD[E3]\s*SUCCE(?:SS|ED)[A-Z]*|TRAD[E3]\s*ACCE?PT[E3]D|TRAD[E3]\s*FIN[I1]SH[E3]D)\b/.test(
        allTradeUpper
      );
    const parseSlotLines = (slotLines: string[]): ParsedDroidSlot[] => {
      const out: ParsedDroidSlot[] = [];
      for (const line of slotLines) {
        const id = matchDroidName(line);
        if (!id) continue;
        const kc = extractKyberColorFromLines([line]);
        const v = extractVariantFromLines([line], true) ?? (kc ? 'KYBER' : 'BASE');
        const qtyMatch = line.match(/(?:\b(\d)\s*[x×]\b|\b[x×]\s*(\d)\b)/i);
        const qty = qtyMatch ? Math.min(8, Math.max(1, Number(qtyMatch[1] ?? qtyMatch[2]))) : 1;
        for (let q = 0; q < qty; q++) {
          out.push({ droidId: id, variant: v, ...(kc ? { kyberColor: kc } : {}) });
        }
      }
      return out;
    };
    const offered = parseSlotLines(tOffered);
    const received = parseSlotLines(tReceived);
    modal = {
      kind: 'trade_modal',
      offered,
      received,
      completed,
      ...(cancelled ? { cancelled: true } : {}),
    };
    rawSummary.push(
      `Trade${completed ? ' Complete' : cancelled ? ' Cancelled' : ' Modal'}: ${offered.length} out -> ${received.length} in`
    );
  }

  // 0a. Check Super Rebirth Modal
  const upgHeaderUpper = upgradeHeader.join(' ').toUpperCase();
  const cardMetaUpper = cardMeta.join(' ').toUpperCase();
  const cardActionsUpper = cardActions.join(' ').toUpperCase();
  const upgradeCostUpper = upgradeCost.join(' ').toUpperCase();
  const superAllUpper = [upgHeaderUpper, cardMetaUpper, cardActionsUpper, upgradeCostUpper].join(' ');
  const hasSuperModalContext =
    /REQUIREMENT|NOVA\s*CRYSTAL|\bGAIN\b|\bRESET\b|\b50\s*\/\s*50\b/.test(superAllUpper) ||
    (superReqsInv.length > 0 && superGain.length > 0);
  const isSuperRebirthScreen =
    !modal &&
    hasSuperModalContext &&
    ((upgHeaderUpper.includes('SUPER') &&
      (upgHeaderUpper.includes('REBIRTH') ||
        upgradeCostUpper.includes('SUPER REBIRTH') ||
        cardActionsUpper.includes('SUPER REBIRTH'))) ||
      (cardMetaUpper.includes('REQUIREMENTS') &&
        (cardActionsUpper.includes('SUPER REBIRTH') || cardActionsUpper.includes('NOVA'))));

  if (isSuperRebirthScreen) {
    const workshopJoined = superWorkshop.join(' ').toUpperCase();
    const workshopMatch =
      workshopJoined.match(/SUPER\s+REBIRTH\s*#?\s*([1-9]\d?)\b/) ??
      workshopJoined.match(/RANK[:\s]*([1-9]\d?)\b/) ??
      workshopJoined.match(/\b([1-9]\d?)\b/);
    const parsedSr = workshopMatch ? Number(workshopMatch[1]) : null;
    const superRebirthRank =
      parsedSr !== null && parsedSr >= 1 && parsedSr <= 99 ? parsedSr : null;

    const reqLines = [...cardMeta, ...superReqsInv];
    const reqJoined = reqLines.join(' ').toUpperCase();
    const reqRankMatch = reqJoined.match(/RANK\s*(\d{1,2})/);
    const requiredRebirthRank = reqRankMatch ? Number(reqRankMatch[1]) : null;
    const requiredVariant = extractVariantFromLines(reqLines);
    const requiredRarity = extractRarityFromLines(reqLines);

    const gainJoined = [...superGain, ...cardActions].join(' ').toUpperCase();
    const novaMatch = gainJoined.match(/[X×]\s*(\d{1,3})/);
    const novaReward = novaMatch ? Number(novaMatch[1]) : null;

    modal = {
      kind: 'super_rebirth_modal',
      superRebirthRank,
      requiredRebirthRank,
      requiredVariant,
      requiredRarity,
      novaReward,
    };
    rawSummary.push(
      `Super Rebirth: Rank ${superRebirthRank ?? '?'} (Req RB ${requiredRebirthRank ?? '?'}, ${requiredVariant ?? '?'} ${requiredRarity ?? '?'})`
    );
  }

  // 0b. Check Rebirth Modal
  if (!modal) {
    const rbHeaderUpper = rebirthHeader.join(' ').toUpperCase();
    const rbPathUpper = rebirthPath
      .join(' ')
      .toUpperCase()
      .replace(/\bP[A4]TH\s+([ILT1-6])\b/g, (_, p: string) => `PATH ${p.replace(/[ILT]/g, '1')}`);
    if (rbHeaderUpper.includes('REBIRTH') || /\bPATH\s*[1-6]\b/.test(rbPathUpper)) {
      const pathMatch = rbPathUpper.match(/PATH\s*([1-6])/);
      const cycleId = pathMatch ? (`RBC${pathMatch[1]}` as CycleId) : null;

      const rankJoined = [...rebirthRankLines, ...rebirthHeader]
        .join(' ')
        .toUpperCase()
        .replace(/\bRANK\s+([A-Z0-9]{1,2})/g, (_, d: string) =>
          `RANK ${d.replace(/[ILT]/g, '1').replace(/[OQ]/g, '0')}`
        );
      const rankMatch = rankJoined.match(/RANK\s*(\d{1,2})/);
      const targetRank = rankMatch ? Number(rankMatch[1]) : null;

      if (cycleId !== null || targetRank !== null) {
        const badges = scan.badges?.rebirthNeed ?? [];
        const creditsMet =
          badges[0] === 'met' ? true : badges[0] === 'missing' ? false : null;
        const slotStates = badges.slice(1, 4);

        modal = {
          kind: 'rebirth_modal',
          targetRank,
          cycleId,
          creditsMet,
          slotStates,
        };
        rawSummary.push(
          `Rebirth Screen: ${cycleId ?? '?'} RB ${targetRank ?? '?'}${slotStates.length ? ` [${slotStates.join('/')}]` : ''}`
        );
      }
    }
  }

  // 1. Check Sell Confirmation Modal FIRST (in-game "SELL DROID?" dialog shows NO droid name text!)
  if (!modal) {
    const sellTextUpper = [
      ...sellHeader,
      ...sellButtons,
      ...upgradeHeader,
      ...cardActions,
      ...upgradeCost,
    ]
      .join(' ')
      .toUpperCase();
    const hasOwnerCardMenu =
      /\bWORK\b/.test(cardActionsUpper) ||
      /\bLOUNGE\b/.test(cardActionsUpper) ||
      /\bCUSTOMIZE\b/.test(cardActionsUpper);

    const isSellConfirm =
      !hasOwnerCardMenu &&
      (sellTextUpper.includes('SELL DROID') ||
        sellTextUpper.includes('WANT TO SELL THIS DROID') ||
        sellTextUpper.includes('SURE YOU WANT TO SELL') ||
        (sellTextUpper.includes('SELL') && sellTextUpper.includes('CONFIRM')) ||
        scan.screenKind === 'sell_modal');

    if (isSellConfirm) {
      const soldDroid = matchDroidName([
        ...sellHeader,
        ...cardName,
        ...upgradeLeft,
        ...upgradeRight,
        ...cardActions,
      ]);
      const soldVariant = extractVariantFromLines([...sellHeader, ...cardMeta, ...upgradeLeftMeta]);
      modal = {
        kind: 'sell_modal',
        droidId: soldDroid,
        variant: soldVariant,
      };
      rawSummary.push(`Sell Confirmation: ${soldDroid ?? 'Active Droid'}`);
    }
  }

  // 2. Check Upgrade Modal
  const leftDroid = matchDroidName([...upgradeLeft, ...upgradeLeftMeta]);
  const rightDroid = matchDroidName([...upgradeRight, ...upgradeRightMeta]);
  const isUpgradeHeader = parseUpgradeHeaderHit([...upgradeHeader, ...cardActions]);
  const hasUpgradeButton = upgradeCost.join(' ').toUpperCase().includes('UPGRADE');

  if (!modal && (isUpgradeHeader || hasUpgradeButton) && (leftDroid || rightDroid)) {
    const droidId = leftDroid || rightDroid!;
    const rarity = GAME_DATA.droids[droidId]?.rarity as RarityId | undefined;
    const costTable = rarity ? UPGRADE_CHIP_COSTS[rarity] : undefined;
    const costToVariant = new Map<number, VariantId>();
    if (costTable) {
      for (const [v, c] of Object.entries(costTable)) {
        if (typeof c === 'number' && c > 0) costToVariant.set(c, v as VariantId);
      }
    }

    let chipCost: number | null = null;
    let fallbackCost: number | null = null;
    for (const line of upgradeCost) {
      const upperLine = line.toUpperCase();
      if (/\b(?:UPGRADE|CLOSE|RETURN|RB|RANK|PATH|SLOT)\b/.test(upperLine)) continue;
      if (/\d+\s*\/\s*\d+|\d+:\d+/.test(upperLine)) continue;
      const cleaned = upperLine.replace(/,/g, '').replace(/[OQ](?=\d)|(?<=\d)[OQ]/g, '0');
      const matches = cleaned.matchAll(/\b(\d+(?:\.\d+)?)\s*([KM])?\b/gi);
      for (const m of matches) {
        const base = Number(m[1]);
        if (!Number.isFinite(base) || base <= 0) continue;
        const suf = (m[2] ?? '').toUpperCase();
        const val = Math.round(base * (suf === 'M' ? 1_000_000 : suf === 'K' ? 1_000 : 1));
        if (costToVariant.has(val)) {
          chipCost = val;
          break;
        }
        if (fallbackCost === null && val >= 10 && val <= 1_000_000) {
          fallbackCost = val;
        }
      }
      if (chipCost !== null) break;
    }
    if (chipCost === null) chipCost = fallbackCost;

    let fromVariant = extractVariantFromLines([...upgradeLeft, ...upgradeLeftMeta], false);
    let toVariant = extractVariantFromLines([...upgradeRight, ...upgradeRightMeta], false);
    const stepTargetByCost = chipCost !== null ? costToVariant.get(chipCost) ?? null : null;
    const stepFromByCost = stepTargetByCost ? getPreviousVariant(stepTargetByCost) : null;

    if (stepTargetByCost && stepFromByCost) {
      // Exact chip cost in UPGRADE_CHIP_COSTS uniquely identifies the upgrade step even when glowing
      // tier badges fail OCR during rapid upgrades.
      if (!fromVariant || !toVariant || toVariant !== stepTargetByCost) {
        fromVariant = stepFromByCost;
        toVariant = stepTargetByCost;
      }
    } else if (!toVariant && fromVariant) {
      toVariant = getNextVariant(fromVariant);
    } else if (!fromVariant && toVariant) {
      fromVariant = getPreviousVariant(toVariant);
    }
    modal = {
      kind: 'upgrade_modal',
      droidId,
      fromVariant,
      toVariant,
      chipCost,
    };
    rawSummary.push(
      `Upgrade Modal: ${droidId} (${fromVariant ?? '?'} -> ${toVariant ?? '?'}${chipCost ? `, ${chipCost} chips` : ''})`
    );
  }

  // 3. Check Owned Droid Card Modal (strictly requires verifiable owner action controls!)
  if (!modal) {
    const cardAllMeta = [
      ...cardNameRaw,
      ...cardTierRaw,
      ...cardTierAdaptive,
      ...cardIncome,
      ...cardMeta,
    ];
    const cardAllActions = [...cardActions, ...cardSellBtn];
    const cardTextUpper = [...cardAllMeta, ...cardAllActions].join(' ').toUpperCase();
    const actionsUpper = cardAllActions.join(' ').toUpperCase();

    const ownerControlsPresent = hasOwnedCardControls(actionsUpper, cardTextUpper);
    const isMisclassifiedRebirthPanel =
      /YOUR\s+CREDITS\s+WILL\s+RESET|CREDITS\s+[MA]ULTIPLIER.*(?:OFFLINE|BATTLE|NEXT\s+REBIRTH|\bNEED\b)|\bBATTLE\s+NEED\b/.test(
        cardTextUpper
      );

    if (isMisclassifiedRebirthPanel) {
      rawSummary.push('Ignored Rebirth/Status modal inside card pass');
    } else if (ownerControlsPresent) {
      const isNoiseCardLine = (l: string) =>
        /spawned|spawne?d\s+a[t)]|sandcrawler|live\s*panel|ltve\s*pangl|safe\s*to\b|sefe\s*to\s*sel|stellar\s*s[u1i]rg|crafting\s*b[o0]{2}st|fish\s*f[o0]r\s*scrap|protocol\s*crate|droid\s*\(|keep\s*[·.]|logged\s+to\s+base|next\s+needed|max\s+needed|kept\s+copy\s+covers|\+(?:green|blue|purple|yellow|red|unact[a-z]*)?\s*kyber|upgrade\s*for|covers\s+|c[ra]{2}fted|(?:d|t|r)?[o0][i1h]ds?\s*c[ra]{2}ft|\b(?:kyber|kvber|hyber)\s+dro[i1l]d\b|\brol(?:l|a)e?d?\s+a\b|\brai?n[sz][ud]w\s+tr/i.test(
          l
        );
      const cleanCardName = cardName.filter((l) => !isNoiseCardLine(l));
      const cleanCardNamePrefixed = cardNamePrefixed.filter((l) => !isNoiseCardLine(l));
      const cleanCardNameRaw = cardNameRaw.filter((l) => !isNoiseCardLine(l));
      const cleanCardNameAdaptive = cardNameAdaptive.filter((l) => !isNoiseCardLine(l));
      const cleanMetaNameLines = cardMeta.filter((l) => !/[/%+]/.test(l) && !isNoiseCardLine(l));
      const metaMatch = matchDroidName(cleanMetaNameLines);
      // Never accept 2-char IDs (IG, R3, R5, PZ, etc.) from noisy cardMeta fallback lines
      // (cowboy-hat CUSTOMIZE icon is routinely read as standalone "IG" in droid_card_meta).
      const safeMetaMatch = metaMatch && metaMatch.length >= 3 ? metaMatch : null;
      const rawMatchedName =
        matchDroidName(cleanCardName) ||
        matchDroidName(cleanCardNamePrefixed) ||
        matchDroidName(cleanCardNameRaw) ||
        matchDroidName(cleanCardNameAdaptive) ||
        safeMetaMatch;
      const cleanCardActions = cardActions.filter((l) => !isNoiseCardLine(l));
      const cleanCardIncome = cardIncome.filter((l) => !isNoiseCardLine(l));
      const cleanCardMeta = cardMeta.filter((l) => !isNoiseCardLine(l));
      const cardHeaderLines = [
        ...cleanCardName,
        ...cleanCardNameRaw,
        ...cardTierRaw.filter((l) => !isNoiseCardLine(l)),
        ...cardTierAdaptive.filter((l) => !isNoiseCardLine(l)),
        ...cleanCardMeta.slice(0, 3),
      ];
      // Colored Kyber cards print e.g. "PURPLE KYBER LEGENDARY"; if "KYBER" itself is clipped/glitched,
      // an explicit Kyber crystal color word in the card header still identifies KYBER cleanly.
      // Check ALL filtered meta lines for an explicit "<VARIANT> <RARITY>" badge FIRST so noise lines above
      // the badge (like player name / world sign pushing "DIAMOND MYTHIC" past index 3) never lose to stray words.
      const badgeVariant = extractVariantFromLines(
        [...cardHeaderLines, ...cleanCardMeta].filter((l) =>
          /\b(?:COMMON|UNCOMMON|RARE|EPIC|EPN|EPIO|LEGENDARY|LEGEMDARY|MYTHIC|MVTHIC|ICONIC|ICONNC|ICONIG)\b/i.test(l)
        ),
        false
      );
      const headerKyberColor =
        badgeVariant && badgeVariant !== 'KYBER'
          ? undefined
          : extractKyberColorFromLines(cardHeaderLines);
      const ocrHeaderVariant =
        badgeVariant ??
        extractVariantFromLines(cardHeaderLines, false) ??
        extractVariantFromLines(cleanCardActions, false) ??
        (headerKyberColor ? 'KYBER' : null);
      const ocrMetaVariant = extractVariantFromLines([...cleanCardIncome, ...cleanCardMeta], false);
      const ocrVariant = ocrHeaderVariant ?? ocrMetaVariant;
      const isKyberCard = ocrVariant === 'KYBER' || Boolean(headerKyberColor);

      // Only extract explicit rarity from clean top header lines — never scan noisy cardAllMeta or cleanCardActions
      // where non-activated card text or background Workshop labels can hallucinate ICONIC.
      const rawHeaderRarity = extractRarityFromLines(cardHeaderLines);
      const explicitCardRarity =
        isKyberCard && rawHeaderRarity === 'ICONIC' ? null : rawHeaderRarity;
      const hasUnlistedIconicName =
        !isKyberCard &&
        KNOWN_UNLISTED_ICONICS.some((e) =>
          e.re.test([...cleanCardName, ...cleanCardMeta.slice(0, 3)].join(' '))
        );

      // Rarity cross-check: if the card explicitly prints an unlisted Iconic name (like B2EMO), reject background
      // fuzzy matches (e.g. "PITA" -> "PIT"). Iconic droids never have Kyber variants, so reject any Iconic match
      // (like stray "D-0") on a Kyber / colored-Kyber card. Never let a stray ICONIC token override an exact
      // matched non-ICONIC droid or any Kyber card.
      let matchedName = rawMatchedName;
      if (
        matchedName &&
        isKyberCard &&
        GAME_DATA.droids[matchedName]?.rarity === 'ICONIC'
      ) {
        matchedName = null;
      } else if (
        matchedName &&
        hasUnlistedIconicName &&
        GAME_DATA.droids[matchedName]?.rarity !== 'ICONIC'
      ) {
        matchedName = null;
      } else if (
        matchedName &&
        explicitCardRarity &&
        !isKyberCard &&
        GAME_DATA.droids[matchedName] &&
        GAME_DATA.droids[matchedName].rarity !== explicitCardRarity
      ) {
        // Reject low-confidence fuzzy matches (like "PITA" -> "PIT") that contradict the explicit header rarity,
        // while keeping word-bounded exact matches on known droids intact.
        const exactUpper = [...cleanCardName, ...cleanCardNameRaw].join(' ').toUpperCase();
        const normExact = exactUpper.replace(/[-_]+/g, ' ');
        const normId = matchedName.replace(/[-_]+/g, ' ');
        const escExact = matchedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const escNorm = normId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const isExactWordMatch =
          new RegExp(`\\b${escExact}\\b`).test(exactUpper) ||
          new RegExp(`\\b${escNorm}\\b`).test(normExact);
        if (!isExactWordMatch) {
          matchedName = null;
        }
      }

      const ocrRarity =
        (matchedName ? GAME_DATA.droids[matchedName]?.rarity : null) ??
        explicitCardRarity ??
        null;
      const ocrType =
        extractDroidTypeFromLines(cardAllMeta) ??
        (matchedName ? GAME_DATA.droids[matchedName]?.type ?? null : null);
      const incomeCandidates = extractIncomeCandidates(cardAllMeta, cardIncome);
      const sellCreditCandidates = extractSellCreditCandidates(cardActions, cardSellBtn);
      const sellChipCandidates = extractSellChipCandidates(cardActions, cardSellBtn);

      const workFrac = parseSlotFraction([...cardActions, ...cardMeta], 'WORK');
      const loungeFrac = parseSlotFraction([...cardActions, ...cardMeta], 'LOUNGE');
      const detectedLocation: DroidLocation =
        /\bUNEQU[I1]P\b/.test(actionsUpper) &&
        !/\b(?:WORK|WAORK|WOAK|W0RK|WORS|WORSC|FUSION|FUSHON|FUS1ON|LOUNGE|LOLINGE|LOUNOE)\b/.test(
          cardTextUpper
        )
          ? 'companion'
          : 'work';

      // Fast path for unlisted Iconic / Companion-class cards (e.g. B2EMO, BD-1, K-2SO):
      // Recognize them cleanly as ICONIC (not in Rebirths) without polluting inventory or error logs!
      if (!matchedName && (explicitCardRarity === 'ICONIC' || hasUnlistedIconicName)) {
        const unlistedName = extractUnlistedIconicName([...cleanCardName, ...cardMeta]);
        const iconicVariant = ocrVariant ?? 'BASE';
        modal = {
          kind: 'droid_card',
          droidId: unlistedName,
          variant: iconicVariant,
          rarity: 'ICONIC',
          isIconic: true,
          unlistedIconic: true,
          hasOwnerControls: true,
          detectedLocation,
          workUsed: workFrac?.[0],
          workMax: workFrac?.[1],
          loungeUsed: loungeFrac?.[0],
          loungeMax: loungeFrac?.[1],
        };
        rawSummary.push(`Iconic Card: ${unlistedName} [${iconicVariant}] (Not in Rebirths)`);
      } else {
        const resolved = inferDroidAndVariantByStats(
          matchedName,
          ocrVariant,
          ocrRarity,
          ocrType,
          incomeCandidates,
          cardTextUpper,
          sellCreditCandidates,
          sellChipCandidates
        );

        if (resolved) {
          const sellVariant = inferVariantFromSellChips(resolved.droidId, cardActions, cardSellBtn);
          const visualHint = scan.visualVariant ? normalizeVariantToken(scan.visualVariant) : null;
          const canonicalRarity = GAME_DATA.droids[resolved.droidId]?.rarity;
          const isIconicDroid = canonicalRarity
            ? canonicalRarity === 'ICONIC'
            : explicitCardRarity === 'ICONIC' && !isKyberCard;
          // Priority: explicit header tier text -> exact sell-button value -> stat-verified income match -> meta fallback -> visual color hint -> Iconic BASE default.
          const variant =
            ocrHeaderVariant ??
            (ocrMetaVariant === 'SCOURGE' ? 'SCOURGE' : null) ??
            sellVariant ??
            resolved.variant ??
            ocrMetaVariant ??
            visualHint ??
            (isIconicDroid ? 'BASE' : null);
          const isInactiveKyberCard =
            variant === 'KYBER' &&
            /\b(?:INACT[I1]V[E3]|VISIT\s+HUYANG|HUYANG\s+TO\s+ACTIVAT)\b/i.test(cardTextUpper);
          const kyberColor = isInactiveKyberCard
            ? undefined
            : resolved.kyberColor ??
              (variant === 'KYBER'
                ? headerKyberColor ?? extractKyberColorFromLines(cardAllMeta)
                : undefined);
          const rarity = canonicalRarity ?? explicitCardRarity ?? null;

          modal = {
            kind: 'droid_card',
            droidId: resolved.droidId,
            variant,
            ...(kyberColor ? { kyberColor } : {}),
            ...(isInactiveKyberCard ? { isInactiveKyber: true } : {}),
            rarity,
            ...(isIconicDroid ? { isIconic: true } : {}),
            hasOwnerControls: true,
            detectedLocation,
            workUsed: workFrac?.[0],
            workMax: workFrac?.[1],
            loungeUsed: loungeFrac?.[0],
            loungeMax: loungeFrac?.[1],
          };
          if (variant === null) {
            cardDiagnostic = `variant_unclear(droid=${resolved.droidId}, tier=[${cardTierRaw.join(' ')}], sell=[${cardSellBtn.join(' ')}], visual=${scan.visualVariant || 'none'})`;
          }
          rawSummary.push(
            `Droid Card: ${resolved.droidId} [${variant ?? 'TIER_UNCLEAR'}]${isIconicDroid ? ' (ICONIC)' : ''}`
          );
        } else if (scan.screenKind === 'droid_card') {
          cardDiagnostic = `no_droid_name_match(name=[${cardName.join(' ')}], meta=[${cardAllMeta.slice(0, 4).join(' ')}], sell=[${cardSellBtn.join(' ')}])`;
        }
      }
    } else if (scan.screenKind === 'droid_card') {
      cardDiagnostic = `no_owner_controls(actions=[${cardActions.join(' ')}], sell=[${cardSellBtn.join(' ')}], name=[${cardName.join(' ')}])`;
    }
  }

  // 4. Parse HUD bottom-left telemetry
  const hud: ParsedHudUpdate = { companions: [] };
  const hasDedicatedHudRois = Boolean(
    rois.hud_credits ||
      rois.hud_chips ||
      rois.hud_nova ||
      rois.hud_kyber ||
      rois.hud_row_top ||
      rois.hud_row_top_inv ||
      rois.hud_row_bot ||
      rois.hud_row_bot_inv ||
      rois.hud_s100_credits ||
      rois.hud_s100_row_top ||
      rois.hud_s100_row_bot
  );

  if (hasDedicatedHudRois) {
    const pickBestHudRowTokens = (rawLines: string[], invLines: string[] = []): string[] => {
      const a = extractHudRowTokens(rawLines);
      if (invLines.length === 0) return a;
      const b = extractHudRowTokens(invLines);
      if (b.length > a.length) return b;
      return a.length > 0 ? a : b;
    };

    const resolveBandPair = (
      credLines: string[],
      topLines: string[],
      botLines: string[],
      topInvLines: string[] = [],
      botInvLines: string[] = []
    ) => {
      let c = extractFormattedMetric(credLines);
      let ch: string | undefined;
      let nv: string | undefined;
      let ky: string | undefined;
      let rb: number | undefined;

      const rowTopTokens = pickBestHudRowTokens(topLines, topInvLines);
      if (rowTopTokens.length >= 3) {
        const tail = rowTopTokens.slice(-3);
        if (!c) c = tail[0];
        ch = tail[1];
        nv = tail[2];
      } else if (rowTopTokens.length === 2) {
        const firstIsCredits = Boolean(c && isLikelySameMetricToken(rowTopTokens[0], c));
        if (firstIsCredits) {
          if (/[A-Za-z]$/.test(rowTopTokens[1])) {
            ch = rowTopTokens[1];
          } else {
            nv = rowTopTokens[1];
          }
        } else {
          ch = rowTopTokens[0];
          nv = rowTopTokens[1];
        }
      } else if (rowTopTokens.length === 1) {
        const only = rowTopTokens[0];
        const isCreditMatch = Boolean(c && isLikelySameMetricToken(only, c));
        if (!isCreditMatch) {
          if (/[A-Za-z]$/.test(only)) {
            ch = only;
          } else if (/^\d{1,4}$/.test(only)) {
            nv = only;
          }
        }
      }

      const rawBotInts = extractHudRowTokens(botLines).filter((t) => /^\d{1,4}$/.test(t));
      const invBotInts = extractHudRowTokens(botInvLines).filter((t) => /^\d{1,4}$/.test(t));
      const rowBotTokens = invBotInts.length > rawBotInts.length ? invBotInts : rawBotInts;
      if (rowBotTokens.length >= 2) {
        const firstRb = Number(rowBotTokens[0]);
        if (firstRb >= 1 && firstRb <= 55) rb = firstRb;
        ky = rowBotTokens[rowBotTokens.length - 1];
      } else if (rowBotTokens.length === 1) {
        // A lone bottom-row token is Kyber (RB icon is hidden at RB 0 or missed OCR) — never set rb from it
        ky = rowBotTokens[0];
      }
      return { c, ch, nv, ky, rb };
    };

    const primary = resolveBandPair(
      rois.hud_credits ?? [],
      rois.hud_row_top ?? [],
      rois.hud_row_bot ?? [],
      rois.hud_row_top_inv ?? [],
      rois.hud_row_bot_inv ?? []
    );
    const hasPrimaryTop = Boolean(primary.c || primary.ch || primary.nv);
    const fallback = hasPrimaryTop
      ? { c: undefined, ch: undefined, nv: undefined, ky: undefined, rb: undefined }
      : resolveBandPair(
          rois.hud_s100_credits ?? [],
          rois.hud_s100_row_top ?? [],
          rois.hud_s100_row_bot ?? []
        );

    const credits = primary.c ?? fallback.c;
    const chips = extractHudCountOrMetric(rois.hud_chips ?? []) ?? primary.ch ?? fallback.ch;
    const nova = extractHudCountOrMetric(rois.hud_nova ?? []) ?? primary.nv ?? fallback.nv;
    const kyber = extractHudCountOrMetric(rois.hud_kyber ?? []) ?? primary.ky ?? fallback.ky;
    const rbLevel = primary.rb ?? fallback.rb;
    if (typeof rbLevel === 'number') {
      hud.rebirthLevel = rbLevel;
      rawSummary.push(`HUD RB ${rbLevel}`);
    }

    if (credits) hud.creditsText = credits;
    if (chips) hud.upgradeChipsText = chips;
    if (nova) hud.novaCrystalsText = nova;
    if (kyber) hud.kyberCrystalsText = kyber;
    const found = [credits, chips, nova, kyber].filter(Boolean);
    if (found.length > 0) {
      rawSummary.push(`HUD: ${found.join(' | ')}`);
    }
  } else if (rois.hud_numbers && rois.hud_numbers.length > 0) {
    const matches = rois.hud_numbers
      .map((line) => extractFormattedMetric([line]))
      .filter((v): v is string => Boolean(v));
    if (matches.length > 0) {
      hud.creditsText = matches[0];
      if (matches[1]) hud.upgradeChipsText = matches[1];
      if (matches[2]) hud.kyberCrystalsText = matches[2];
      rawSummary.push(`HUD: ${matches.join(' | ')}`);
    }
  }

  if (hudRebirthLines.length > 0) {
    const rbJoined = hudRebirthLines
      .join(' ')
      .toUpperCase()
      .replace(/\bRANK\s+([A-Z0-9]{1,2})/g, (_, d: string) => {
        const fixed = d
          .replace(/[ILT]/g, '1')
          .replace(/(?<=[1-5])[OQ]/g, '0')
          .replace(/S/g, '5')
          .replace(/B/g, '8');
        return `RANK ${fixed}`;
      });
    const rbMatch = rbJoined.match(/RANK\s*(\d{1,2})\b/) ?? rbJoined.match(/\b(\d{1,2})\b/);
    if (rbMatch) {
      const n = Number(rbMatch[1]);
      if (n >= 1 && n <= 55) {
        hud.rebirthLevel = n;
        rawSummary.push(`HUD RB ${n}`);
      }
    }
  }

  for (const line of hudLines) {
    const comp = matchDroidName(line);
    if (comp && !hud.companions.includes(comp)) {
      hud.companions.push(comp);
    }
  }

  // 5. Parse Sandcrawler spawn feed (require an explicit variant or rarity match — never default random text to BASE)
  const sandcrawlerSpawns: ParsedSandcrawlerSpawn[] = [];
  for (const line of feedLines) {
    const upper = line.toUpperCase();
    if (upper.includes('SPAWNED') || upper.includes('SANDCRAWLER') || upper.includes('DROID (')) {
      const variant = extractVariantFromLines([line]);
      const rarity = extractRarityFromLines([line]);
      if (!variant && !rarity) continue;
      sandcrawlerSpawns.push({ variant: variant ?? 'BASE', rarity, rawText: line });
      rawSummary.push(`Sandcrawler: ${line}`);
    }
  }

  return { modal, hud, sandcrawlerSpawns, rawSummary, ...(cardDiagnostic ? { cardDiagnostic } : {}) };
}
