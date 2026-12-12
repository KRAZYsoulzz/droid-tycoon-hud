import { GAME_DATA, getNextVariant, normalizeVariantToken } from '../data';
import type { CycleId, DroidTypeId, KyberColor, RarityId, VariantId } from '../types/game';

export interface OcrScanOutput {
  ok: boolean;
  screenKind?: string;
  width?: number;
  height?: number;
  elapsedMs?: number;
  error?: string;
  rois?: Record<string, string[]>;
  badges?: {
    rebirthNeed?: Array<'met' | 'missing' | 'unknown'>;
  };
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
  rarity: RarityId | null;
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
  droidId: string;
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

export interface ParsedFrameResult {
  modal:
    | ParsedUpgradeModal
    | ParsedDroidCard
    | ParsedSellModal
    | ParsedRebirthModal
    | ParsedSuperRebirthModal
    | null;
  hud: ParsedHudUpdate;
  sandcrawlerSpawns: ParsedSandcrawlerSpawn[];
  rawSummary: string[];
}

const ALL_DROID_IDS = Object.keys(GAME_DATA.droids).sort((a, b) => b.length - a.length);

function stripAlphaNum(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const DROID_STRIPPED_MAP = new Map<string, string>();
for (const id of ALL_DROID_IDS) {
  DROID_STRIPPED_MAP.set(stripAlphaNum(id), id);
}
// Common OCR aliases / shorthand
DROID_STRIPPED_MAP.set('C3P0', 'C-3PO');
DROID_STRIPPED_MAP.set('R2D2', 'R2-D2');
DROID_STRIPPED_MAP.set('BB8', 'BB-8');
DROID_STRIPPED_MAP.set('J094MN', 'J09-4MN');
DROID_STRIPPED_MAP.set('JO94MN', 'J09-4MN');
DROID_STRIPPED_MAP.set('094MN', 'J09-4MN');
DROID_STRIPPED_MAP.set('094M', 'J09-4MN');
DROID_STRIPPED_MAP.set('RIV3T', 'RIV-3T');
DROID_STRIPPED_MAP.set('SENTRI', 'SEN-TRI');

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
  'DROIDPERK', 'COMPANION', 'COMPANIONTRAIT', 'VISITSCANNER', 'CUSTOMIZE', 'LOUNGE', 'FUSION', 'WORK', 'SWAP', 'SELL',
]);

/**
 * Fuzzy-matches OCR lines or a token against the 111 known droids.
 */
export function matchDroidName(input: string | string[]): string | null {
  const lines = Array.isArray(input) ? input : [input];
  const joined = lines.join(' ').trim();
  if (!joined) return null;

  // 1. Direct stripped exact match on individual lines or tokens
  for (const line of lines) {
    const clean = stripAlphaNum(line);
    if (!clean || NON_DROID_TOKENS.has(clean)) continue;
    const exact = DROID_STRIPPED_MAP.get(clean);
    if (exact) return exact;

    // Also try fixing leading quote/apostrophe turned from J (e.g. '09-4MN -> J09-4MN)
    if (line.trim().startsWith("'")) {
      const withJ = stripAlphaNum('J' + line.trim().slice(1));
      if (DROID_STRIPPED_MAP.has(withJ)) return DROID_STRIPPED_MAP.get(withJ)!;
    }
  }

  // 2. Substring match for longer droid names (>= 3 chars) and standalone token match for 2-char IDs
  const upperJoined = joined.toUpperCase();
  for (const id of ALL_DROID_IDS) {
    if (id.length >= 3 && upperJoined.includes(id)) {
      return id;
    }
    if (id.length === 2 && new RegExp(`(^|[^A-Z0-9])${id}([^A-Z0-9]|$)`).test(upperJoined)) {
      return id;
    }
  }

  // 3. Fuzzy edit-distance match per line (tight threshold to prevent false positives)
  let bestId: string | null = null;
  let bestDist = Infinity;

  for (const line of lines) {
    const clean = stripAlphaNum(line);
    if (clean.length < 2 || clean.length > 18 || NON_DROID_TOKENS.has(clean)) continue;
    for (const [strippedKey, canonicalId] of DROID_STRIPPED_MAP.entries()) {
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
  KIBER: 'KYBER',
  KYBFR: 'KYBER',
  KY8ER: 'KYBER',
  KVBFR: 'KYBER',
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
  OEFAULT: 'BASE',
  G0LD: 'GOLD',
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
  if (/\bGREEN\b/.test(upper)) return 'GREEN';
  if (/\bBLUE\b/.test(upper)) return 'BLUE';
  if (/\bPURPLE\b/.test(upper)) return 'PURPLE';
  if (/\bYELLOW\b/.test(upper)) return 'YELLOW';
  return undefined;
}

export function extractVariantFromLines(lines: string[]): VariantId | null {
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
    [/\b(DEFAULT|BASE)\b/, 'BASE'],
  ];
  for (const [re, variant] of checks) {
    if (re.test(upper)) return variant;
  }

  // Token-level normalization + alias + fuzzy Levenshtein match
  const rawTokens = upper.split(/[\s|/\\,.;:]+/).filter(Boolean);
  for (const raw of rawTokens) {
    const cleanRaw = raw.replace(/[^A-Z0-9]/g, '');
    if (VARIANT_OCR_ALIASES[cleanRaw]) return VARIANT_OCR_ALIASES[cleanRaw];

    const norm = normalizeVariantToken(cleanRaw);
    if (norm) return norm;

    const ocrNorm = normalizeVariantOcrToken(raw);
    if (!ocrNorm || ocrNorm.length < 4) continue;
    if (VARIANT_OCR_ALIASES[ocrNorm]) return VARIANT_OCR_ALIASES[ocrNorm];

    const normFromOcr = normalizeVariantToken(ocrNorm);
    if (normFromOcr) return normFromOcr;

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
    /(?<![A-Za-z0-9])(\d{1,3}(?:\.\d{1,2})?)\s*(Qi|Qa|T|B|M|K)(?![A-Za-z0-9])/i
  );
  if (!m) return undefined;
  const suffixRaw = m[2].toLowerCase();
  const suffix =
    suffixRaw === 'qi'
      ? 'Qi'
      : suffixRaw === 'qa'
      ? 'Qa'
      : suffixRaw.toUpperCase();
  return `${m[1]}${suffix}`;
}

export function extractHudCountOrMetric(lines: string[]): string | undefined {
  const formatted = extractFormattedMetric(lines);
  if (formatted) return formatted;
  const stripped = lines
    .join(' ')
    .replace(/\b(?:VAL|RANK)\b/gi, ' ')
    .trim();
  const intMatch = stripped.match(/(?<![A-Za-z0-9.])(\d{1,4})(?![A-Za-z0-9.%])/);
  return intMatch ? intMatch[1] : undefined;
}

export function extractRarityFromLines(lines: string[]): RarityId | null {
  const upper = lines.join(' ').toUpperCase();
  for (const r of GAME_DATA.rarities) {
    if (upper.includes(r)) return r;
  }
  return null;
}

export function extractDroidTypeFromLines(lines: string[]): DroidTypeId | null {
  const upper = lines.join(' ').toUpperCase();
  for (const t of GAME_DATA.types) {
    if (new RegExp(`\\b${t}\\b`).test(upper)) return t;
  }
  return null;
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

export function inferVariantFromSellChips(
  droidId: string,
  actionLines: string[]
): VariantId | null {
  const droid = GAME_DATA.droids[droidId];
  if (!droid?.sellUpgradeChips) return null;
  const joined = actionLines.join(' ').toUpperCase();
  if (!joined.includes('SELL')) return null;

  // Strip fractions like 30/33, 5/11, 1/3, 2/2 before extracting standalone chip integers
  const withoutFractions = joined.replace(/\d+\s*[/\\]\s*\d+/g, ' ');
  const intMatches = [...withoutFractions.matchAll(/(?<![A-Za-z0-9.])(\d{1,4})(?![A-Za-z0-9.%])/g)].map(
    (m) => Number(m[1])
  );
  if (intMatches.length === 0) return null;

  const chipEntries = Object.entries(droid.sellUpgradeChips).filter(
    ([, chips]) => typeof chips === 'number' && chips > 0
  );
  const hits = new Set<VariantId>();
  for (const val of intMatches) {
    for (const [v, chips] of chipEntries) {
      if (chips === val) hits.add(v as VariantId);
    }
  }
  return hits.size === 1 ? [...hits][0] : null;
}

function normalizeIncomeVariantKey(key: string): { variant: VariantId; kyberColor?: KyberColor } | null {
  if (key === 'KYBER_GREEN') return { variant: 'KYBER', kyberColor: 'GREEN' };
  if (key === 'KYBER_BLUE') return { variant: 'KYBER', kyberColor: 'BLUE' };
  if (key === 'KYBER_PURPLE') return { variant: 'KYBER', kyberColor: 'PURPLE' };
  if (key === 'KYBER_YELLOW') return { variant: 'KYBER', kyberColor: 'YELLOW' };
  const valid: VariantId[] = ['BASE', 'GOLD', 'DIAMOND', 'RAINBOW', 'BESKAR', 'GALACTIC', 'STELLAR', 'KYBER', 'SCOURGE'];
  if (valid.includes(key as VariantId)) return { variant: key as VariantId };
  return null;
}

function closeNumberMatch(a: number, b: number): boolean {
  if (a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) <= 0.015;
}

export function inferDroidAndVariantByStats(
  matchedName: string | null,
  ocrVariant: VariantId | null,
  ocrRarity: RarityId | null,
  ocrType: DroidTypeId | null,
  incomeCandidates: number[],
  metaTextUpper: string
): { droidId: string; variant: VariantId | null; kyberColor?: KyberColor } | null {
  if (matchedName) {
    const droid = GAME_DATA.droids[matchedName];
    if (droid && incomeCandidates.length > 0) {
      for (const [key, val] of Object.entries(droid.income)) {
        if (typeof val !== 'number' || val <= 0) continue;
        if (incomeCandidates.some((c) => closeNumberMatch(c, val))) {
          const norm = normalizeIncomeVariantKey(key);
          if (norm) {
            return { droidId: matchedName, variant: norm.variant, kyberColor: norm.kyberColor };
          }
        }
      }
    }
    return { droidId: matchedName, variant: ocrVariant };
  }

  if (incomeCandidates.length === 0) return null;

  interface ScoredCandidate {
    droidId: string;
    variant: VariantId;
    kyberColor?: KyberColor;
    score: number;
  }

  const scored: ScoredCandidate[] = [];
  for (const droid of Object.values(GAME_DATA.droids)) {
    if (ocrRarity && droid.rarity !== ocrRarity) continue;
    if (ocrType && droid.type !== ocrType) continue;

    for (const [key, val] of Object.entries(droid.income)) {
      if (typeof val !== 'number' || val <= 0) continue;
      if (!incomeCandidates.some((c) => closeNumberMatch(c, val))) continue;
      const norm = normalizeIncomeVariantKey(key);
      if (!norm) continue;

      let score = 1;
      if (ocrVariant && norm.variant === ocrVariant) score += 4;
      const perkStr = (droid.perk?.[key] ?? droid.perk?.[norm.variant] ?? '').toUpperCase();
      if (perkStr) {
        const perkNums = [...perkStr.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);
        const perkWords = perkStr.split(/\s+/).filter((w) => w.length >= 4);
        const numHit = perkNums.some((n) => {
          const escaped = n.replace('.', '\\.');
          return new RegExp(`(?:^|[^0-9.])${escaped}(?:[^0-9.]|$)`).test(metaTextUpper);
        });
        const wordHit = perkWords.some((w) => metaTextUpper.includes(w));
        if (numHit && wordHit) score += 3;
        else if (wordHit) score += 1;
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

function parseSlotFraction(lines: string[], keyword: string): [number, number] | null {
  const joined = lines.join(' ').toUpperCase();
  const re = new RegExp(`${keyword}\\s*(\\d{1,2})\\s*[/\\\\]\\s*(\\d{1,2})`);
  const m = joined.match(re);
  if (m) return [Number(m[1]), Number(m[2])];
  return null;
}

function parseUpgradeHeaderHit(lines: string[]): boolean {
  const upper = lines.join(' ').toUpperCase();
  return (
    upper.includes('UPGRADE') ||
    upper.includes('DROID?') ||
    /UP.{0,4}RAD.{0,4}DR[O0]1?D/.test(upper)
  );
}

export function parseScannerFrame(scan: OcrScanOutput): ParsedFrameResult {
  const rois = scan.rois ?? {};
  const rawSummary: string[] = [];

  const upgradeHeader = rois.upgrade_header ?? [];
  const upgradeLeft = rois.upgrade_left ?? [];
  const upgradeRight = rois.upgrade_right ?? [];
  const upgradeLeftMeta = rois.upgrade_left_meta ?? [];
  const upgradeRightMeta = rois.upgrade_right_meta ?? [];
  const upgradeCost = [...(rois.upgrade_cost ?? []), ...(rois.upgrade_cost_raw ?? [])];

  const cardName = rois.droid_card_name ?? [];
  const cardNameRaw = rois.droid_card_name_raw ?? [];
  const cardTierRaw = rois.droid_card_tier_raw ?? [];
  const cardTierAdaptive = rois.droid_card_tier_adaptive ?? [];
  const cardIncome = rois.droid_card_income ?? [];
  const cardMeta = rois.droid_card_meta ?? [];
  const cardActions = rois.droid_card_actions ?? [];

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

  // 0a. Check Super Rebirth Modal
  const upgHeaderUpper = upgradeHeader.join(' ').toUpperCase();
  const cardMetaUpper = cardMeta.join(' ').toUpperCase();
  const cardActionsUpper = cardActions.join(' ').toUpperCase();
  const upgradeCostUpper = upgradeCost.join(' ').toUpperCase();
  const isSuperRebirthScreen =
    (upgHeaderUpper.includes('SUPER') &&
      (upgHeaderUpper.includes('REBIRTH') ||
        upgradeCostUpper.includes('SUPER REBIRTH') ||
        cardActionsUpper.includes('SUPER REBIRTH'))) ||
    (cardMetaUpper.includes('REQUIREMENTS') &&
      (cardActionsUpper.includes('SUPER REBIRTH') || cardActionsUpper.includes('NOVA')));

  if (isSuperRebirthScreen) {
    const workshopJoined = superWorkshop.join(' ').toUpperCase();
    const workshopMatch =
      workshopJoined.match(/RANK[:\s]*(\d{1,3})/) ?? workshopJoined.match(/\b(\d{1,3})\b/);
    const superRebirthRank = workshopMatch ? Number(workshopMatch[1]) : null;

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
    const rbPathUpper = rebirthPath.join(' ').toUpperCase();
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

  // 1. Check Upgrade Modal
  const leftDroid = matchDroidName([...upgradeLeft, ...upgradeLeftMeta]);
  const rightDroid = matchDroidName([...upgradeRight, ...upgradeRightMeta]);
  const isUpgradeHeader = parseUpgradeHeaderHit([...upgradeHeader, ...cardActions]);
  const hasUpgradeButton = upgradeCost.join(' ').toUpperCase().includes('UPGRADE');

  if (!modal && (isUpgradeHeader || hasUpgradeButton) && (leftDroid || rightDroid)) {
    const droidId = leftDroid || rightDroid!;
    const fromVariant = extractVariantFromLines([...upgradeLeft, ...upgradeLeftMeta]);
    let toVariant = extractVariantFromLines([...upgradeRight, ...upgradeRightMeta]);
    if (!toVariant && fromVariant) {
      toVariant = getNextVariant(fromVariant);
    }
    let chipCost: number | null = null;
    for (const line of upgradeCost) {
      const numM = line.replace(/,/g, '').match(/\b(\d{1,7})\b/);
      if (numM) {
        chipCost = Number(numM[1]);
        break;
      }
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

  // 2. Check Sell Modal (if not Upgrade Modal)
  if (!modal) {
    const centerUpper = [...upgradeHeader, ...cardActions, ...upgradeCost].join(' ').toUpperCase();
    if (centerUpper.includes('SELL DROID') || (centerUpper.includes('SELL') && centerUpper.includes('CONFIRM'))) {
      const soldDroid = matchDroidName([...cardName, ...upgradeLeft, ...upgradeRight, ...cardActions]);
      if (soldDroid) {
        modal = {
          kind: 'sell_modal',
          droidId: soldDroid,
          variant: extractVariantFromLines([...cardMeta, ...upgradeLeftMeta]),
        };
        rawSummary.push(`Sell Modal: ${soldDroid}`);
      }
    }
  }

  // 3. Check Droid Card Modal
  if (!modal) {
    const cardAllMeta = [...cardTierRaw, ...cardTierAdaptive, ...cardIncome, ...cardMeta];
    const cardTextUpper = [...cardAllMeta, ...cardActions].join(' ').toUpperCase();
    const looksLikeCard =
      scan.screenKind === 'droid_card' ||
      cardTextUpper.includes('LOUNGE') ||
      cardTextUpper.includes('WORK') ||
      cardTextUpper.includes('SWAP') ||
      cardTextUpper.includes('CUSTOMIZE') ||
      cardTextUpper.includes('UPGRADE CHIPS') ||
      cardTextUpper.includes('SELL') ||
      cardTextUpper.includes('UPGRADE') ||
      cardTextUpper.includes('RETURN') ||
      cardTextUpper.includes('CLOSE') ||
      cardTextUpper.includes('DROID PERK') ||
      cardTextUpper.includes('CREDITS') ||
      cardTextUpper.includes('COMPANION') ||
      cardTextUpper.includes('PERK') ||
      cardTextUpper.includes('ASTROMECH') ||
      cardTextUpper.includes('WORKER') ||
      cardTextUpper.includes('PROTOCOL') ||
      cardTextUpper.includes('BATTLE');

    if (looksLikeCard) {
      const cleanMetaNameLines = cardMeta.filter((l) => !/[/%+]/.test(l));
      const matchedName =
        matchDroidName(cardName) ||
        matchDroidName(cardNameRaw) ||
        matchDroidName(cleanMetaNameLines);
      const ocrVariant = extractVariantFromLines(cardAllMeta);
      const ocrRarity =
        extractRarityFromLines(cardAllMeta) ??
        (matchedName ? GAME_DATA.droids[matchedName]?.rarity ?? null : null);
      const ocrType =
        extractDroidTypeFromLines(cardAllMeta) ??
        (matchedName ? GAME_DATA.droids[matchedName]?.type ?? null : null);
      const incomeCandidates = extractIncomeCandidates(cardAllMeta, cardIncome);

      const resolved = inferDroidAndVariantByStats(
        matchedName,
        ocrVariant,
        ocrRarity,
        ocrType,
        incomeCandidates,
        cardTextUpper
      );

      if (resolved) {
        const sellVariant = inferVariantFromSellChips(resolved.droidId, cardActions);
        const variant = resolved.variant ?? ocrVariant ?? sellVariant;
        const kyberColor =
          resolved.kyberColor ??
          (variant === 'KYBER' ? extractKyberColorFromLines(cardAllMeta) : undefined);
        const rarity =
          extractRarityFromLines(cardAllMeta) ?? GAME_DATA.droids[resolved.droidId]?.rarity ?? null;
        const workFrac =
          parseSlotFraction(cardActions, 'WORK') ||
          parseSlotFraction([...cardActions, ...upgradeHeader], '');
        const loungeFrac = parseSlotFraction(cardActions, 'LOUNGE');

        modal = {
          kind: 'droid_card',
          droidId: resolved.droidId,
          variant,
          ...(kyberColor ? { kyberColor } : {}),
          rarity,
          workUsed: workFrac?.[0],
          workMax: workFrac?.[1],
          loungeUsed: loungeFrac?.[0],
          loungeMax: loungeFrac?.[1],
        };
        rawSummary.push(`Droid Card: ${resolved.droidId} [${variant ?? 'TIER_UNCLEAR'}]`);
      }
    }
  }

  // 4. Parse HUD bottom-left telemetry
  const hud: ParsedHudUpdate = { companions: [] };
  const hasDedicatedHudRois = Boolean(
    rois.hud_credits || rois.hud_chips || rois.hud_nova || rois.hud_kyber
  );

  if (hasDedicatedHudRois) {
    const credits =
      extractFormattedMetric(rois.hud_credits ?? []) ??
      extractHudCountOrMetric(rois.hud_credits ?? []);
    const chips = extractHudCountOrMetric(rois.hud_chips ?? []);
    const nova = extractHudCountOrMetric(rois.hud_nova ?? []);
    const kyber = extractHudCountOrMetric(rois.hud_kyber ?? []);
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
      if (n >= 1 && n <= 50) {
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

  // 5. Parse Sandcrawler spawn feed
  const sandcrawlerSpawns: ParsedSandcrawlerSpawn[] = [];
  for (const line of feedLines) {
    const upper = line.toUpperCase();
    if (upper.includes('SPAWNED') || upper.includes('SANDCRAWLER') || upper.includes('DROID (')) {
      const variant = extractVariantFromLines([line]) ?? 'BASE';
      const rarity = extractRarityFromLines([line]);
      sandcrawlerSpawns.push({ variant, rarity, rawText: line });
      rawSummary.push(`Sandcrawler: ${line}`);
    }
  }

  return { modal, hud, sandcrawlerSpawns, rawSummary };
}
