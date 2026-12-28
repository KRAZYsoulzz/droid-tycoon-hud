import { GAME_DATA } from '../data';
import {
  extractHudCountOrMetric,
  extractHudRowTokens,
  extractKyberColorFromLines,
  extractVariantFromLines,
  matchDroidName,
  matchScourgedexDroidName,
  parseScannerFrame,
  type OcrScanOutput,
  type ParsedDroidSlot,
  type ParsedFrameResult,
  type ParsedFusionModal,
  type ParsedHudUpdate,
  type ParsedScourgedexEntry,
  type ParsedSelectDroidCard,
  type ParsedTradeModal,
} from './ocrParser';

export interface ScourgedexCellScan {
  index: number;
  label: string;
  submitted: boolean;
  purplePct: number;
}

export interface DroidexCellScan {
  index: number;
  owned: boolean;
  lumaMax: number;
  brightPct: number;
  flawless?: boolean;
  selected?: boolean;
}

/**
 * Verified 1:1 Droidex 5x4 page-and-slot map (115 total: 101 normal + 14 Iconic/Event on Page 6).
 * Matches in-game screenshots pixel-for-pixel across pages 1/6-6/6.
 */
export const DROIDEX_PAGE_SLOTS: Record<number, string[]> = {
  1: [
    'MOUSE', 'PIT', 'GONK', 'ION PROBE', 'CB',
    'R3', 'R5', 'R8', 'QUAD SENTRY', 'IMPERIAL PROBE',
    'B1 BATTLE', 'DRK-1 PROBE', 'ID10', 'LFT-3R', 'BDX EXPLORER',
    'ARG', 'SENATE HOVERCAM', 'B-U4D', 'BAL-CORE', 'ROLL-R',
  ],
  2: [
    'WHL-EX', 'EG-58', '2BB', 'A-LT', 'R4',
    'R9', 'ZRO-TEC', 'B1 SECURITY', 'NAV-EX', 'VECT-ARM',
    'HOV-R', 'BTL-R', 'SA-5', 'GROUNDMECH', 'LO',
    'AMP WALKER', 'SEN-TRI', 'OPTI-POD', 'GUNRUNNER', 'N-UL',
  ],
  3: [
    'EGL', 'KT', 'STRD-3', 'BB', 'R2',
    'R6', 'TRAK-R', 'ORB-WALKER', 'UTIL-TEC', 'SCRP-R',
    'MPH', 'BI-BIT', 'B1 HEAVY', 'B2 SUPER', 'B2 HEAVY',
    'STRIKE-ORB', 'HAUL-R', 'LNG-SHOT', 'ARM-CORE', 'OPT-AR',
  ],
  4: [
    'LOM', 'PROTO-ROLLER', 'MECHA-DROID', 'MONO-WLKR', 'RO-TOR',
    'FUS-3', 'J09-4MN', 'PLNK', 'BB9', 'R7',
    'QIK-BIT', 'HV-EE', 'B2-RP', 'CYCLO-GRAV', 'OPTI-STRK',
    'ORB-XL', 'TOR-Q', 'PZ', 'SNOW MOUSE', 'RIC',
  ],
  5: [
    'LOADLIFTER', 'LEP', 'RIC-1200', 'RIV-3T', 'LUG-G',
    'LOW-MO', 'DRFT-R', 'CYCLENS', 'MO-TRAK', 'TRI-TEK',
    'AXI-POD', 'ECG', 'MO-TRO', 'SKM-MR', 'IG',
    'KX', 'SRV-O', 'X-ONK', 'AX-L', 'TDA',
  ],
  6: [
    'KL-NK', 'B2EMO', 'DJ-R3X', 'D-0', 'BB-8',
    'CB-23', 'R2-D2', 'CHOPPER', 'BOSS B9', 'MISTER BONES',
    'IG-11 MARSHAL', 'WG-22', 'B1 MERCENARY', 'C-3P0', 'SCOURGE PRIME',
  ],
};

export interface SelectDroidSlotScan {
  index: number;
  lines: string[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrTextBox {
  text: string;
  mean?: number;
  /** 4-point polygon [[x0,y0],[x1,y1],[x2,y2],[x3,y3]] in pixel coordinates */
  box: number[][];
}

export interface SpatialLine {
  text: string;
  cleanText: string;
  confidence: number;
  nx0: number;
  ny0: number;
  nx1: number;
  ny1: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

export interface TextFirstBuildResult {
  screenKind:
    | 'droid_card'
    | 'sell_modal'
    | 'droid_sold'
    | 'upgrade_modal'
    | 'rebirth_modal'
    | 'super_rebirth_modal'
    | 'scourgedex_modal'
    | 'droidex_modal'
    | 'select_droid_modal'
    | 'hand_in_modal'
    | 'trade_modal'
    | 'fusion_modal'
    | 'hud';
  scan: OcrScanOutput;
  parsed: ParsedFrameResult;
  matchedControls: string[];
}

const OWNER_CONTROL_PATTERNS: Array<{ key: string; re: RegExp }> = [
  { key: 'WORK', re: /\bW[O0QA]{1,2}R[KR](?=\b|\d)/i },
  { key: 'SWAP', re: /\bSW[A4]P(?=\b|\d)/i },
  { key: 'FUSION', re: /\bFUS(?:I|H|1)[O0]N(?=\b|\d)/i },
  { key: 'LOUNGE', re: /\bL[O0](?:U|LI)NG[E3](?=\b|\d|S|I)/i },
  { key: 'CUSTOMIZE', re: /\bCUST[O0]M[I1N]+Z[E3]\b/i },
  { key: 'SELL', re: /\b[S5][E3]LL\b/i },
  { key: 'RETURN', re: /\bR[E3]TURN\b/i },
  { key: 'CLOSE', re: /\bCL[O0]S[E3](?=\b|I)/i },
];

function normalizeBox(item: OcrTextBox, imgW: number, imgH: number): SpatialLine | null {
  const raw = String(item?.text ?? '').trim();
  if (!raw || !Array.isArray(item.box) || item.box.length < 2) return null;
  const w = Math.max(1, imgW);
  const h = Math.max(1, imgH);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of item.box) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const x = Number(pt[0]);
    const y = Number(pt[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  const nx0 = Math.max(0, Math.min(1, minX / w));
  const ny0 = Math.max(0, Math.min(1, minY / h));
  const nx1 = Math.max(nx0, Math.min(1, maxX / w));
  const ny1 = Math.max(ny0, Math.min(1, maxY / h));
  // Strip CJK/symbol noise that multilingual PP-OCRv4 can hallucinate on game icons (e.g. "六", "点", "天鱼")
  const cleanText = raw
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanText) return null;
  return {
    text: raw,
    cleanText,
    confidence: typeof item.mean === 'number' ? item.mean : 0.9,
    nx0,
    ny0,
    nx1,
    ny1,
    cx: (nx0 + nx1) / 2,
    cy: (ny0 + ny1) / 2,
    w: nx1 - nx0,
    h: ny1 - ny0,
  };
}

/**
 * Strips right-column action button labels when PaddleOCR horizontally merges
 * a left-side Droid Name with a right-side button on the same row (e.g. "MOUSE SWAP 2/2" -> "MOUSE").
 */
export function stripRightButtonTokens(line: string): string {
  return line
    .replace(
      /(?<![A-Z0-9-])(?:(?:[CVXFEOBAY0Q]{1,2}|L[12BT]|R[12BT]|ESC)\s+)?(?:[ACVXFEOBYQ]?(?:W[O0QA]{1,2}R[KR]|[S5]W[A4]P)|C[O0]MPANI[O0]N|FUS(?:I|H|1)[O0]N|L[O0](?:U|LI)NG[E3]S?I?|CUST[O0]M[I1N]+Z[E3]|[S5][E3]LL|R[E3]TURN|CL[O0]S[E3]|(?:DE)?ACTIVAT(?:E|ED)|NOT\s+ACTIVATED|INACTIVE|SLEEPING)(?:\s*[0-9A-Za-z]{1,3}\s*\/\s*[0-9A-Za-z]{1,3})?(?=\b|\s|$)/gi,
      ' '
    )
    .replace(
      /\b(?:DROID\s+PERK|VISIT\s+SCAN+ER|VIALT\s+SCN+ER|COMPANIONS|[89SB]LOT\s*\d+|PICKAXE|KAXE|AXE|AKE)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function findMatchedControls(lines: SpatialLine[]): { keys: string[]; controlLines: SpatialLine[] } {
  const keys = new Set<string>();
  const controlLines: SpatialLine[] = [];
  for (const line of lines) {
    let hit = false;
    for (const pat of OWNER_CONTROL_PATTERNS) {
      if (pat.re.test(line.cleanText)) {
        keys.add(pat.key);
        hit = true;
      }
    }
    if (hit) controlLines.push(line);
  }
  return { keys: Array.from(keys), controlLines };
}

const MODAL_CHROME_LINE_RE =
  /^(?:TRADE|TRADING|TRADE\s+OFFER|TRADE\s+COMPLETE[D]?|TRADE\s+SUCCESS(?:FUL)?|TRADE\s+ACCEPTED|TRADE\s+CANCEL+ED|TRADE\s+DECLINED|YOUR\s+OFFER|THEIR\s+OFFER|MY\s+OFFER|YOU\s+GIVE|YOU\s+RECEIVE|OFFERING|RECEIVING|ACCEPT|ACCEPTED|DECLINE|CANCEL|CONFIRM|CONFIRM\s+TRADE|READY|LOCK\s*IN|LOCKED|WAITING(?:\s+FOR\s+\w+)?|CLOSE|RETURN|FUSION|FUSION\s+STATION|FUSION\s+CHAMBER|FUSION\s+MACHINE|FUSION\s+RECIPE|FUSION\s+COMPLETE[D]?|FUSION\s+SUCCESS(?:FUL)?|DROID\s+FUSED|FUSE|FUSE\s+DROID|CRAFT|CRAFT\s+FUSION|INGREDIENTS?|REQUIRED|RESULT|TARGET|OUTPUT|SLOTS?|\d+\s*\/\s*\d+)$/i;

const VARIANT_ONLY_RE =
  /^(?:DEFAULT|BASE|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE|GREEN|BLUE|PURPLE|YELLOW|RED|COMMON|RARE|EPIC|LEGENDARY|MYTHIC|ICONIC|INACTIVE|ACTIVE|\s)+$/i;

interface PositionedDroidSlot extends ParsedDroidSlot {
  lineIdx: number;
  cx: number;
  cy: number;
  explicitVariant: boolean;
}

function extractPositionedSlotsFromLines(regionLines: SpatialLine[]): PositionedDroidSlot[] {
  const consumedBadgeIndices = new Set<number>();
  const slots: PositionedDroidSlot[] = [];

  for (let i = 0; i < regionLines.length; i++) {
    if (consumedBadgeIndices.has(i)) continue;
    const line = regionLines[i];
    const trimmed = line.cleanText.trim();
    if (!trimmed || MODAL_CHROME_LINE_RE.test(trimmed) || VARIANT_ONLY_RE.test(trimmed)) {
      continue;
    }

    const qtyMatch = trimmed.match(/(?:^|\s)(?:(\d)\s*[x×]|[x×]\s*(\d))(?=\s|$)/i);
    const qty = qtyMatch ? Math.min(6, Math.max(1, Number(qtyMatch[1] ?? qtyMatch[2]))) : 1;
    const withoutQty = trimmed
      .replace(/(?:^|\s)(?:\d\s*[x×]|[x×]\s*\d)(?=\s|$)/gi, ' ')
      .replace(/\(\s*\d+\s*\/\s*\d+\s*\)/g, ' ')
      .replace(/\b(?:YOUR\s+OFFER|THEIR\s+OFFER|RESULT|OUTPUT|TARGET|INGREDIENT\s*\d*|SLOT\s*\d*)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!withoutQty || MODAL_CHROME_LINE_RE.test(withoutQty) || VARIANT_ONLY_RE.test(withoutQty)) {
      continue;
    }

    // Strip variant/color tokens when matching the droid name so "GREEN KYBER GONK" or "GOLD MOUSE" resolves cleanly
    const nameOnly = withoutQty
      .replace(
        /\b(?:DEFAULT|BASE|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE|GREEN|BLUE|PURPLE|YELLOW|RED|COMMON|RARE|EPIC|LEGENDARY|MYTHIC|ICONIC)\b/gi,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();

    const droidId = (nameOnly ? matchDroidName(nameOnly) : null) ?? matchDroidName(withoutQty);
    if (!droidId) continue;

    let kyberColor = extractKyberColorFromLines([trimmed]);
    let variant = extractVariantFromLines([trimmed], true) ?? (kyberColor ? 'KYBER' : null);

    // Check immediately adjacent sibling badge line (e.g. variant/color printed directly below or above the droid name)
    if (!variant || (variant === 'KYBER' && !kyberColor)) {
      for (let j = 0; j < regionLines.length; j++) {
        if (j === i || consumedBadgeIndices.has(j)) continue;
        const sib = regionLines[j];
        const dy = Math.abs(sib.cy - line.cy);
        const dx = Math.abs(sib.cx - line.cx);
        if (dy > 0.085 || dx > 0.24) continue;
        if (!VARIANT_ONLY_RE.test(sib.cleanText.trim())) continue;
        const sibKc = extractKyberColorFromLines([sib.cleanText]);
        const sibVar = extractVariantFromLines([sib.cleanText], true) ?? (sibKc ? 'KYBER' : null);
        if (sibVar || sibKc) {
          if (!kyberColor && sibKc) kyberColor = sibKc;
          if (!variant && sibVar) variant = sibVar;
          consumedBadgeIndices.add(j);
          break;
        }
      }
    }

    const resolvedVariant = variant ?? (kyberColor ? 'KYBER' : 'BASE');
    const explicitVariant = variant !== null || kyberColor !== undefined;

    for (let q = 0; q < qty; q++) {
      slots.push({
        droidId,
        variant: resolvedVariant,
        ...(kyberColor ? { kyberColor } : {}),
        lineIdx: i,
        cx: line.cx,
        cy: line.cy,
        explicitVariant,
      });
    }
  }

  return slots;
}

function multisetKey(ids: string[]): string {
  return [...ids].sort().join('|');
}

function parseFusionModalFromLines(
  lines: SpatialLine[],
  fullUpper: string
): Omit<ParsedFusionModal, 'kind'> {
  const completed =
    /\b(?:FUS[I1][O0]N\s*C[O0]MPLET[E3]D?|FUS[I1][O0]N\s*SUCCE(?:SS|ED)[A-Z]*|DR[O0][I1]D\s*FUS[E3]D|CRAFT[E3]D\s*FUS[I1][O0]N)\b/.test(
      fullUpper
    );

  const modalLines = lines.filter((l) => l.cy >= 0.10 && l.cy <= 0.90);
  const allSlots = extractPositionedSlotsFromLines(modalLines);

  // Find candidate fusion targets present in GAME_DATA.fusionRecipes
  let bestTargetSlot: PositionedDroidSlot | null = null;
  let bestScore = -1;

  for (const slot of allSlots) {
    const recipe = GAME_DATA.fusionRecipes[slot.droidId];
    if (!recipe) continue;
    const remainingRecipe = [...recipe];
    let matchedCount = 0;
    for (const other of allSlots) {
      if (other.lineIdx === slot.lineIdx) continue;
      const idx = remainingRecipe.indexOf(other.droidId);
      if (idx !== -1) {
        remainingRecipe.splice(idx, 1);
        matchedCount++;
      }
    }
    // Prefer candidates whose recipe matches the most other slots on screen (tie-break: higher/rightmost)
    const score = matchedCount * 10 + (slot.cx >= 0.5 ? 2 : 0) + (1 - slot.cy);
    if (score > bestScore) {
      bestScore = score;
      bestTargetSlot = slot;
    }
  }

  let targetDroidId: string | null = bestTargetSlot?.droidId ?? null;
  let targetVariant: ParsedDroidSlot['variant'] | null =
    bestTargetSlot && bestTargetSlot.explicitVariant ? bestTargetSlot.variant : null;
  let targetKyberColor = bestTargetSlot?.kyberColor;
  let ingredients: ParsedDroidSlot[] = [];
  let recipeVerified = false;

  if (bestTargetSlot && targetDroidId) {
    const recipe = GAME_DATA.fusionRecipes[targetDroidId];
    const otherSlots = allSlots.filter((s) => s.lineIdx !== bestTargetSlot!.lineIdx);
    if (recipe) {
      // Cross-check parsed ingredient slots against GAME_DATA.fusionRecipes[targetDroidId]
      const remaining = [...recipe];
      const matchedIngredients: ParsedDroidSlot[] = [];
      for (const s of otherSlots) {
        const idx = remaining.indexOf(s.droidId);
        if (idx !== -1) {
          remaining.splice(idx, 1);
          matchedIngredients.push({
            droidId: s.droidId,
            variant: s.variant,
            ...(s.kyberColor ? { kyberColor: s.kyberColor } : {}),
          });
        }
      }
      ingredients = matchedIngredients;
      recipeVerified = remaining.length === 0 || (completed && otherSlots.length === 0);
    } else {
      ingredients = otherSlots.map((s) => ({
        droidId: s.droidId,
        variant: s.variant,
        ...(s.kyberColor ? { kyberColor: s.kyberColor } : {}),
      }));
    }
  } else if (allSlots.length >= 2) {
    // Target title may have been occluded/missed; infer target from GAME_DATA.fusionRecipes by ingredient multiset
    const slotKey = multisetKey(allSlots.map((s) => s.droidId));
    const recipeMatches = Object.entries(GAME_DATA.fusionRecipes).filter(
      ([, ingIds]) => multisetKey(ingIds) === slotKey
    );
    if (recipeMatches.length === 1) {
      targetDroidId = recipeMatches[0][0];
      recipeVerified = true;
      ingredients = allSlots.map((s) => ({
        droidId: s.droidId,
        variant: s.variant,
        ...(s.kyberColor ? { kyberColor: s.kyberColor } : {}),
      }));
    }
  }

  if (!targetVariant && targetDroidId) {
    if (ingredients.length > 0 && ingredients.every((i) => i.variant === ingredients[0].variant)) {
      targetVariant = ingredients[0].variant;
    } else {
      targetVariant = 'BASE';
    }
  }

  return {
    targetDroidId,
    targetVariant,
    ...(targetKyberColor ? { targetKyberColor } : {}),
    ingredients,
    recipeVerified,
    completed,
  };
}

function parseTradeModalFromLines(
  lines: SpatialLine[],
  fullUpper: string
): Omit<ParsedTradeModal, 'kind'> {
  const cancelled =
    /\b(?:TRAD[E3]\s*CANC[E3]LL?[E3]D|TRAD[E3]\s*DECL[I1]N[E3]D|TRAD[E3]\s*FA[I1]L[E3]D|TRAD[E3]\s*AB[O0]RT[E3]D)\b/.test(
      fullUpper
    );
  const completed =
    !cancelled &&
    /\b(?:TRAD[E3]\s*C[O0]MPLET[E3]D?|TRAD[E3]\s*SUCCE(?:SS|ED)[A-Z]*|TRAD[E3]\s*ACCE?PT[E3]D|TRAD[E3]\s*FIN[I1]SH[E3]D)\b/.test(
      fullUpper
    );

  const yourHeader = lines.find((l) =>
    /\b(?:YOUR\s*OFFER|YOU\s*(?:GIVE|OFFER)|MY\s*OFFER|OFFERING)\b/i.test(l.cleanText)
  );
  const theirHeader = lines.find((l) =>
    /\b(?:THEIR\s*OFFER|YOU\s*(?:RECEIVE|GET)|PARTNER(?:'S)?\s*OFFER|RECEIVING)\b/i.test(
      l.cleanText
    )
  );

  const bodyLines = lines.filter((l) => l.cy >= 0.14 && l.cy <= 0.88);
  let offeredLines: SpatialLine[] = [];
  let receivedLines: SpatialLine[] = [];

  if (
    yourHeader &&
    theirHeader &&
    Math.abs(yourHeader.cx - theirHeader.cx) < 0.25 &&
    Math.abs(yourHeader.cy - theirHeader.cy) >= 0.15
  ) {
    // Vertically stacked trade layout
    const splitY = (yourHeader.cy + theirHeader.cy) / 2;
    const yourOnTop = yourHeader.cy < theirHeader.cy;
    offeredLines = bodyLines.filter((l) => (yourOnTop ? l.cy < splitY : l.cy >= splitY));
    receivedLines = bodyLines.filter((l) => (yourOnTop ? l.cy >= splitY : l.cy < splitY));
  } else {
    // Standard side-by-side 2-column trade layout
    const splitX = yourHeader && theirHeader ? (yourHeader.cx + theirHeader.cx) / 2 : 0.5;
    const yourOnLeft = !yourHeader || !theirHeader || yourHeader.cx <= theirHeader.cx;
    offeredLines = bodyLines.filter((l) => (yourOnLeft ? l.cx < splitX : l.cx >= splitX));
    receivedLines = bodyLines.filter((l) => (yourOnLeft ? l.cx >= splitX : l.cx < splitX));
  }

  const offered = extractPositionedSlotsFromLines(offeredLines).map(
    ({ droidId, variant, kyberColor }) => ({
      droidId,
      variant,
      ...(kyberColor ? { kyberColor } : {}),
    })
  );
  const received = extractPositionedSlotsFromLines(receivedLines).map(
    ({ droidId, variant, kyberColor }) => ({
      droidId,
      variant,
      ...(kyberColor ? { kyberColor } : {}),
    })
  );

  return {
    offered,
    received,
    completed,
    ...(cancelled ? { cancelled: true } : {}),
  };
}

/**
 * Converts full-frame or center-crop OCR text boxes (from PaddleOCR ONNX or WinRT word boxes)
 * into a structured OcrScanOutput + ParsedFrameResult WITHOUT relying on any RGB color gatekeeper!
 */
export function parseTextFirstFrame(
  boxes: OcrTextBox[],
  imgW: number,
  imgH: number,
  meta: {
    elapsedMs?: number;
    frameHash?: string;
    monitorLabel?: string;
    visualVariant?: string;
    scourgedexCells?: ScourgedexCellScan[];
    droidexCells?: DroidexCellScan[];
    droidexActiveTab?: string;
    droidexKyberFilter?: string;
    selectDroidSlots?: SelectDroidSlotScan[];
  } = {}
): TextFirstBuildResult {
  const lines = boxes
    .map((b) => normalizeBox(b, imgW, imgH))
    .filter((x): x is SpatialLine => x !== null)
    .sort((a, b) => a.ny0 - b.ny0 || a.nx0 - b.nx0);

  const allClean = lines.map((l) => l.cleanText);
  const fullUpper = allClean.join(' ').toUpperCase();

  // 1. SUPER REBIRTH MODAL
  // Require genuine Super Rebirth modal structure (at least 2 modal tokens alongside SUPER REBIRTH)
  // so walking past the 3D world SUPER REBIRTH pedestal/sign in the base never false-triggers!
  const superModalSignalCount = [
    /\bREQUIREMENTS?\b/,
    /\bNOVA\s*CRYSTAL/,
    /\bGAIN\b/,
    /\bCL[O0]S[E3]\b/,
    /\bRESET\b/,
    /\bRANK\s*(?:[1-4]\d|50)\b/,
    /\b50\s*\/\s*50\b/,
    /\bCONFIRM\b/,
  ].filter((re) => re.test(fullUpper)).length;

  if (/\bSUPER\s+REBIRTH\b/.test(fullUpper) && superModalSignalCount >= 2) {
    const rois: Record<string, string[]> = {
      upgrade_header: allClean.filter((s) => /SUPER|REBIRTH/i.test(s)),
      droid_card_meta: allClean,
      super_reqs_inv: allClean.filter((s) => /RANK\s*\d+/i.test(s)),
      super_gain: allClean.filter((s) => /GAIN|NOVA|CRYSTAL|x\d+/i.test(s)),
      super_workshop: lines
        .filter(
          (l) =>
            (l.cy < 0.45 && l.cx > 0.22 && l.cx < 0.78 && /^\d{1,2}$/.test(l.cleanText.trim())) ||
            /SUPER\s+REBIRTH\s*#?\s*\d{1,2}\b|\bRANK[:\s]+\d{1,2}\b/i.test(l.cleanText)
        )
        .map((l) => l.cleanText),
    };
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'super_rebirth_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois,
    };
    return {
      screenKind: 'super_rebirth_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: [],
    };
  }

  // 2. DROID SOLD CONFIRMATION TOAST ("DROID SOLD!" — works on KB+M & PS5/Xbox controller!)
  if (/\bDR[O0][I1]D\s*[S5][O0]LD\b/.test(fullUpper)) {
    const rois: Record<string, string[]> = {
      sell_header: allClean,
    };
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'droid_sold',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois,
    };
    return {
      screenKind: 'droid_sold',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['DROID_SOLD'],
    };
  }

  // 2b. SELL CONFIRMATION MODAL ("SELL DROID?" / "SELLDROID?" / "Are you sure you want to sell")
  if (
    /\b[S5][E3]LL\s*DR[O0][I1]D\b/.test(fullUpper) ||
    /SURE\s+YOU\s+WANT\s+TO\s+SELL/.test(fullUpper) ||
    /WANT\s+TO\s+SELL\s+THIS/.test(fullUpper)
  ) {
    const rois: Record<string, string[]> = {
      sell_header: allClean,
      sell_buttons: allClean.filter((s) => /\b(SELL|CLOSE|CANCEL|CONFIRM)\b/i.test(s)),
    };
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'sell_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois,
    };
    return {
      screenKind: 'sell_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['SELL_CONFIRM'],
    };
  }

  // 3. UPGRADE MODAL ("UPGRADE DROID?")
  if (/\bUPGRADE\s+DR[O0][I1]D\b/.test(fullUpper) || /\bUPGRADE[A-Z0-9]{0,2}R[O0][I1]D\b/.test(fullUpper)) {
    const leftLines = lines.filter((l) => l.nx0 < 0.48 && l.cy > 0.2 && l.cy < 0.78).map((l) => l.cleanText);
    const rightLines = lines.filter((l) => l.nx1 > 0.50 && l.cy > 0.2 && l.cy < 0.78).map((l) => l.cleanText);
    const centeredCostLines = lines
      .filter((l) => {
        const cx = (l.nx0 + l.nx1) * 0.5;
        return cx >= 0.30 && cx <= 0.70 && l.cy >= 0.58 && l.cy <= 0.86;
      })
      .map((l) => l.cleanText);
    const bottomLines =
      centeredCostLines.length > 0
        ? centeredCostLines
        : lines.filter((l) => l.cy >= 0.60).map((l) => l.cleanText);
    const rois: Record<string, string[]> = {
      upgrade_header: allClean.filter((s) => /UPGRADE/i.test(s)),
      upgrade_left: leftLines,
      upgrade_left_meta: leftLines,
      upgrade_right: rightLines,
      upgrade_right_meta: rightLines,
      upgrade_cost: bottomLines,
      upgrade_cost_raw: bottomLines,
    };
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'upgrade_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois,
    };
    return {
      screenKind: 'upgrade_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['UPGRADE'],
    };
  }

  // 3a. SCOURGEDEX SCREEN (pure black background, "SCOURGEDEX", "36/101 DROIDS SUBMITTED", "1/5", 7x3 grid)
  const isScourgedexScreen =
    /SCOURGE[DBC]EX|ADD\s+TO\s+SCOURGE|DROIDS?\s+SUBMITTED|SCOURGE\s+BASE\s+PAINT/.test(fullUpper);
  if (isScourgedexScreen) {
    let submittedCount: number | null = null;
    let totalCount: number | null = null;
    let page: number | null = null;
    let totalPages: number | null = null;

    for (const line of lines) {
      if (line.cy < 0.35 && submittedCount === null) {
        const m = line.cleanText.match(/\b(\d{1,3})\s*\/\s*(\d{2,3})\b/);
        if (m) {
          const sub = Number(m[1]);
          const tot = Number(m[2]);
          if (tot >= 50 && tot <= 300 && sub >= 0 && sub <= tot) {
            submittedCount = sub;
            totalCount = tot;
          }
        }
      }
      if (line.cy > 0.65 && page === null) {
        const m = line.cleanText.match(/\b([1-9])\s*\/\s*([1-9])\b/);
        if (m) {
          const p = Number(m[1]);
          const tp = Number(m[2]);
          if (tp >= 2 && tp <= 9 && p >= 1 && p <= tp) {
            page = p;
            totalPages = tp;
          }
        }
      }
    }

    const entries: ParsedScourgedexEntry[] = [];
    const seenIds = new Set<string>();
    for (const cell of meta.scourgedexCells ?? []) {
      const droidId = matchScourgedexDroidName(cell.label);
      if (!droidId || seenIds.has(droidId)) continue;
      seenIds.add(droidId);
      entries.push({
        droidId,
        submitted: Boolean(cell.submitted),
        purplePct: typeof cell.purplePct === 'number' ? cell.purplePct : 0,
      });
    }

    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'scourgedex_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
      scourgedex: {
        page,
        totalPages,
        submittedCount,
        totalCount,
        entries,
      },
    };
    return {
      screenKind: 'scourgedex_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['SCOURGEDEX'],
    };
  }

  // 3a2. DROIDEX SCREEN ("DROIDEX", "VARIANT", "DEFAULT 82/115", "1/6"-"6/6", 5x4 grid)
  const isDroidexScreen =
    /DR[O0][I1]DEX/.test(fullUpper) &&
    (/VAR[I1]ANT|C[O0]LLECT|\/\s*115|\/\s*923|\b[1-6]\s*\/\s*6\b/.test(fullUpper) ||
      (meta.droidexCells?.length ?? 0) > 0);
  if (isDroidexScreen) {
    let page: number | null = null;
    let totalPages: number | null = null;
    let collectedCount: number | null = null;
    let totalCount: number | null = null;
    type DroidexVariant =
      | 'BASE' | 'GOLD' | 'DIAMOND' | 'RAINBOW' | 'BESKAR'
      | 'GALACTIC' | 'STELLAR' | 'KYBER' | 'SCOURGE';
    let variant: DroidexVariant | null = null;

    const variantMap: Array<[RegExp, DroidexVariant]> = [
      [/\bSCOURGE\b/, 'SCOURGE'],
      [/\bKYBER\b/, 'KYBER'],
      [/\bSTELLAR\b/, 'STELLAR'],
      [/\bGALACTIC\b/, 'GALACTIC'],
      [/\bBESKAR\b/, 'BESKAR'],
      [/\bRAINBOW\b/, 'RAINBOW'],
      [/\bDIAMOND\b/, 'DIAMOND'],
      [/\bGOLD\b/, 'GOLD'],
      [/\bDEFAULT\b/, 'BASE'],
    ];

    for (const line of lines) {
      const up = line.cleanText.toUpperCase();
      if (line.cy >= 0.14 && line.cy <= 0.25 && line.cx >= 0.15 && line.cx <= 0.45) {
        for (const [re, v] of variantMap) {
          if (re.test(up)) {
            variant = v;
            break;
          }
        }
        const mCnt = up.match(/\b(\d{1,3})\s*\/\s*(\d{2,3})\b/);
        if (mCnt) {
          const c = Number(mCnt[1]);
          const t = Number(mCnt[2]);
          if (t >= 95 && t <= 130 && c >= 0 && c <= t) {
            collectedCount = c;
            totalCount = t;
          }
        }
      }
      if (line.cy >= 0.72 && line.cy <= 0.90 && page === null) {
        const mPg = up.match(/\b([1-6])\s*\/\s*(6)\b/);
        if (mPg) {
          page = Number(mPg[1]);
          totalPages = Number(mPg[2]);
        }
      }
    }

    if (!variant && meta.droidexActiveTab) {
      const tab = meta.droidexActiveTab.toUpperCase();
      if (
        tab === 'BASE' || tab === 'GOLD' || tab === 'DIAMOND' || tab === 'RAINBOW' ||
        tab === 'BESKAR' || tab === 'GALACTIC' || tab === 'STELLAR' || tab === 'KYBER' ||
        tab === 'SCOURGE'
      ) {
        variant = tab;
      }
    }

    const rightPanelSaysFusionLocked =
      /FUS[I1][O0]N\s+DR[O0][I1]D/.test(fullUpper) && /\?\?\?/.test(fullUpper);
    const slots = page ? DROIDEX_PAGE_SLOTS[page] : undefined;
    const entries: Array<{ droidId: string; owned: boolean; flawless?: boolean }> = [];
    if (slots && variant && meta.droidexCells) {
      // Non-DEFAULT tabs only have 101 normal droids (Page 6 has only slot 0: KL-NK, no 14 Iconics).
      const maxSlotCount = variant !== 'BASE' && page === 6 ? 1 : slots.length;
      for (const cell of meta.droidexCells) {
        if (cell.index >= maxSlotCount) continue;
        const droidId = slots[cell.index];
        if (!droidId) continue;
        // Double safety net: if the right side displays "FUSION DROID / ???", force the highlighted tile to locked!
        const owned = rightPanelSaysFusionLocked && cell.selected ? false : Boolean(cell.owned);
        entries.push({
          droidId,
          owned,
          ...(cell.flawless ? { flawless: true } : {}),
        });
      }
    }

    const rawKf = meta.droidexKyberFilter?.toUpperCase();
    const kyberFilter: 'UNACTIVATED' | 'GREEN' | 'BLUE' | 'PURPLE' | 'YELLOW' | 'RED' | null =
      variant === 'KYBER' &&
      (rawKf === 'UNACTIVATED' ||
        rawKf === 'GREEN' ||
        rawKf === 'BLUE' ||
        rawKf === 'PURPLE' ||
        rawKf === 'YELLOW' ||
        rawKf === 'RED')
        ? rawKf
        : null;

    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'droidex_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
      droidex: {
        variant,
        kyberFilter,
        page,
        totalPages,
        collectedCount,
        totalCount,
        entries,
      },
    };
    return {
      screenKind: 'droidex_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['DROIDEX'],
    };
  }

  // 3b. HAND IN DROID? confirmation modal (Syndicate contract hand-in)
  if (
    /\bHAND\s*IN\s*DR[O0][I1]D\b/.test(fullUpper) ||
    /HAND\s+IN\s+THIS\s+DROID/.test(fullUpper)
  ) {
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'hand_in_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
    };
    return {
      screenKind: 'hand_in_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['HAND_IN'],
    };
  }

  // 3c. Ignore Syndicate REPUTATION prompt ("Turn in Droid for the active contract?")
  if (
    /\bREPUTATION\b/.test(fullUpper) &&
    (/ACTIVE\s+CONTRACT|TURN\s+IN\s+DROID|SELECT\s*DROID/.test(fullUpper))
  ) {
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'hud',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
    };
    return {
      screenKind: 'hud',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: [],
    };
  }

  // 3d. SELECT DROID modal (5x2 grid used for Syndicate hand-in & Scourgedex submit)
  const hasTopSelectDroid = lines.some(
    (l) => l.cy < 0.22 && /\bSELECT\s*DR[O0][I1]D\b/i.test(l.cleanText)
  );
  if (hasTopSelectDroid) {
    const cards: ParsedSelectDroidCard[] = [];
    for (const slot of meta.selectDroidSlots ?? []) {
      const droidId = matchDroidName(slot.lines);
      if (!droidId) continue;
      const kyberColor = extractKyberColorFromLines(slot.lines);
      const variant = extractVariantFromLines(slot.lines, false) ?? (kyberColor ? 'KYBER' : null);
      cards.push({
        index: slot.index,
        droidId,
        variant,
        ...(kyberColor ? { kyberColor } : {}),
        x0: slot.x0,
        y0: slot.y0,
        x1: slot.x1,
        y1: slot.y1,
      });
    }
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'select_droid_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
      selectDroid: { cards },
    };
    return {
      screenKind: 'select_droid_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['SELECT_DROID'],
    };
  }

  // 3e. Ignore Workshop / Core Upgrades / Shop / Slot-buy menus so they never parse as a Droid Card
  if (
    /(?:CORE\s*UP[GD]RADES|CRAFTING\s*SPEED|BLUEPRINT\s*(?:STORAGE|VENDOR|SCRAP)|UPGRADE\s*CHIP\s*(?:STATION|SCRAP)|TRAIT\s*AUTO\s*REROLLER|KYBER\s*AUTO\s*REROLLER|REBIRTH\s*DROID\s*ALERT|LOBBY\s*BOOSTS|FUSION\s*(?:SPEED|PACK)|ICONIC\s*DR[O0]ID[S9]|HUYANG\s*HOLOGRAM|BUY\s*UPGR)/.test(
      fullUpper
    )
  ) {
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'hud',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
    };
    return {
      screenKind: 'hud',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: [],
    };
  }

  // 4. REBIRTH MODAL ("REBIRTH" + "PATH N" / "RANK N" / "YOUR CREDITS WILL RESET" without owner card stack)
  const { keys: matchedControls, controlLines } = findMatchedControls(lines);
  const nonCloseControls = matchedControls.filter((k) => k !== 'CLOSE');
  const hasTrueOwnerBtn = nonCloseControls.some((k) => k !== 'FUSION');

  if (
    /\bREBIRTH\b/.test(fullUpper) &&
    (/\bP[A4]TH\s*[1-6ILT]\b/.test(fullUpper) ||
      /\bRANK\s*[A-Z0-9]{1,3}\b/.test(fullUpper) ||
      /YOUR\s+CREDITS\s+WILL/.test(fullUpper)) &&
    nonCloseControls.length < 2
  ) {
    const isCompleteScreen = /\bLET['’]?[S5]\s*G[O0]\b/.test(fullUpper) || /\bCR[I1]T\s*CHANCE\b/.test(fullUpper);
    const maxRankCy = isCompleteScreen ? 0.55 : 0.35;
    const rois: Record<string, string[]> = {
      rebirth_header: allClean.filter((s) => /REBIRTH/i.test(s)),
      rebirth_rank: lines
        .filter((l) => l.cy < maxRankCy && /\bRANK\s*[A-Z0-9]{1,3}\b/i.test(l.cleanText))
        .map((l) => l.cleanText),
      rebirth_path: lines
        .filter((l) => l.cy < 0.35 && /\bP[A4]TH\s*[1-6ILT]\b/i.test(l.cleanText))
        .map((l) => l.cleanText),
    };
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'rebirth_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois,
    };
    return {
      screenKind: 'rebirth_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['REBIRTH'],
    };
  }

  // 4a. TRADE MODAL (Header-gated so trade spatial parsing only runs when trade cues match!)
  const hasTradeOutcomeBanner =
    /\b(?:TRAD[E3]\s*C[O0]MPLET[E3]D?|TRAD[E3]\s*SUCCE(?:SS|ED)[A-Z]*|TRAD[E3]\s*ACCE?PT[E3]D|TRAD[E3]\s*FIN[I1]SH[E3]D|TRAD[E3]\s*CANC[E3]LL?[E3]D|TRAD[E3]\s*DECL[I1]N[E3]D)\b/.test(
      fullUpper
    );
  const hasTradeHeaderAndStructure =
    !hasTrueOwnerBtn &&
    /\bTRAD(?:E|ING)\b/.test(fullUpper) &&
    /\b(?:YOUR\s*OFFER|THEIR\s*OFFER|YOU\s*GIVE|YOU\s*RECEIVE|OFFERING|RECEIVING|ACCEPT|CONFIRM\s*TRADE|DECLINE|LOCK\s*IN|READY)\b/.test(
      fullUpper
    );
  if (hasTradeOutcomeBanner || hasTradeHeaderAndStructure) {
    const trade = parseTradeModalFromLines(lines, fullUpper);
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'trade_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
      trade,
    };
    return {
      screenKind: 'trade_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['TRADE'],
    };
  }

  // 4b. FUSION STATION MODAL (Header-gated; strictly excludes owned Droid Cards which have true owner buttons!)
  const hasFusionCompleteBanner =
    /\b(?:FUS[I1][O0]N\s*C[O0]MPLET[E3]D?|FUS[I1][O0]N\s*SUCCE(?:SS|ED)[A-Z]*|DR[O0][I1]D\s*FUS[E3]D|CRAFT[E3]D\s*FUS[I1][O0]N)\b/.test(
      fullUpper
    );
  const hasFusionModalHeader =
    !hasTrueOwnerBtn &&
    (/\bFUS[I1][O0]N\s*(?:STAT[I1][O0]N|CHAMB[E3]R|MACH[I1]N[E3]|R[E3]C[I1]P[E3])\b|\bFUS[E3]\s*DR[O0][I1]D\b|\bCRAFT\s*FUS[I1][O0]N\b/.test(
      fullUpper
    ) ||
      (lines.some((l) => l.cy < 0.25 && /\bFUS[I1][O0]N\b/i.test(l.cleanText)) &&
        /\b(?:INGR[E3]D[I1][E3]NTS?|R[E3]QU[I1]R[E3]D|FUS[E3]|CRAFT|R[E3]SULT|[O0]UTPUT|SL[O0]TS?)\b/.test(
          fullUpper
        )));
  if (hasFusionCompleteBanner || hasFusionModalHeader) {
    const fusion = parseFusionModalFromLines(lines, fullUpper);
    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'fusion_modal',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      rois: {},
      fusion,
    };
    return {
      screenKind: 'fusion_modal',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls: ['FUSION_MODAL'],
    };
  }

  // 5. OWNED DROID CARD (100% Text-First — immune to HDR, colorblind mode, aspect ratio, HUD scale!)
  // Require at least 2 distinct controls INCLUDING at least 1 true owner-only button
  // (WORK, SWAP, LOUNGE, CUSTOMIZE, SELL, or RETURN — never just FUSION + CLOSE from a shop/menu!).
  const hasStrongCardAction =
    hasTrueOwnerBtn &&
    matchedControls.length >= 2 &&
    (nonCloseControls.length >= 2 ||
      (nonCloseControls.length >= 1 && matchedControls.includes('CLOSE')));

  if (hasStrongCardAction) {
    // Spatial bounds of the card anchored to the detected action buttons!
    const topBtnY = Math.min(...controlLines.map((l) => l.ny0));
    const sellLine = controlLines.find((l) => /\b[S5][E3]LL\b/i.test(l.cleanText));
    const closeLine = controlLines.find((l) => /\bCL[O0]SE\b/i.test(l.cleanText));
    const companionsLine = lines.find((l) => /\bCOMPANIONS\b/i.test(l.cleanText));
    const perkLine = lines.find((l) => /\bDROID\s*PERK\b|\bWROTOPERK\b/i.test(l.cleanText));

    // Everything below CLOSE (or below COMPANIONS) belongs to companion slots / hotbar, NOT the card title!
    const cardBottomY = closeLine
      ? Math.min(0.95, closeLine.ny1 + 0.02)
      : sellLine
      ? Math.min(0.95, sellLine.ny1 + 0.14)
      : 0.88;
    const titleMaxY = perkLine
      ? perkLine.ny0 + 0.02
      : companionsLine
      ? companionsLine.ny0 - 0.04
      : Math.min(cardBottomY - 0.15, topBtnY + 0.42);
    const titleMinY = Math.max(0.02, topBtnY - 0.18);

    // Collect candidate Droid Name lines from the upper-left card region
    const nameCandidates: Array<{ text: string; score: number }> = [];
    for (const line of lines) {
      if (line.cy < titleMinY || line.cy > titleMaxY) continue;
      // Ignore pure right-side action buttons
      if (line.nx0 > 0.45 && OWNER_CONTROL_PATTERNS.some((p) => p.re.test(line.cleanText))) continue;

      const stripped = stripRightButtonTokens(line.cleanText);
      if (!stripped || stripped.length < 2) continue;
      // Skip pure or glued tier/rarity/type badge lines (e.g. "DEFAULTICONIC AA", "DEFAULT ICONIC COMPANIDW") as name candidates
      if (
        /^(?:DEFAULT|DEFAYLT|GOLD|DIAMOND|RAINBOW|BESKAR|GALACTIC|STELLAR|KYBER|SCOURGE|COMMON|UNCOMMON|RARE|EPIC|LEGENDARY|LEGEMDARY|MYTHIC|MVTHIC|ICONIC|ICONNC|COMPANION|COMPANIDN|COMPANIDW|COMPAMION|AA|A|\s)+$/i.test(
          stripped
        )
      ) {
        continue;
      }

      // Boost lines that directly match a known droid name and/or have tall display font height!
      const directMatch = matchDroidName(stripped);
      const score = (directMatch ? 10 : 0) + line.h * 20 + (line.nx0 < 0.35 ? 1 : 0);
      nameCandidates.push({ text: stripped, score });
    }
    nameCandidates.sort((a, b) => b.score - a.score);

    const droidCardName = nameCandidates.map((c) => c.text);

    // Action lines: every control line + slot counts
    const actionLines = controlLines.map((l) => l.cleanText);

    // Sell button lines: the SELL line + any numeric/metric box horizontally aligned with SELL
    const sellBtnLines: string[] = [];
    if (sellLine) {
      sellBtnLines.push(sellLine.cleanText);
      for (const line of lines) {
        if (line === sellLine) continue;
        if (Math.abs(line.cy - sellLine.cy) <= 0.065 && line.nx0 >= sellLine.nx0 - 0.05) {
          sellBtnLines.push(line.cleanText);
        }
      }
    }

    // Meta lines: tier, rarity, perk, income/s, droid type (strictly above companions/bottom hotbar)
    const metaCutoffY = companionsLine ? companionsLine.ny0 + 0.01 : cardBottomY;
    const metaLines: string[] = [];
    const incomeLines: string[] = [];
    for (const line of lines) {
      if (line.cy < titleMinY || line.cy > metaCutoffY) continue;
      const stripped = stripRightButtonTokens(line.cleanText);
      if (!stripped) continue;
      metaLines.push(stripped);
      if (/\d+(?:[.,]\d+)?\s*[KMBTQA]?\s*\/\s*[s5]\b/i.test(stripped)) {
        incomeLines.push(stripped);
      }
    }

    // Companion names at the bottom of the screen (for HUD telemetry only)
    const bottomLines = lines
      .filter((l) => l.cy > cardBottomY)
      .map((l) => l.cleanText);

    const rois: Record<string, string[]> = {
      droid_card_name: droidCardName,
      droid_card_meta: metaLines,
      droid_card_actions: actionLines,
      ...(sellBtnLines.length > 0 ? { droid_card_sell_btn: sellBtnLines } : {}),
      ...(incomeLines.length > 0 ? { droid_card_income: incomeLines } : {}),
      ...(bottomLines.length > 0 ? { hud_bottom_left: bottomLines } : {}),
    };

    const scan: OcrScanOutput = {
      ok: true,
      elapsedMs: meta.elapsedMs ?? 0,
      screenKind: 'droid_card',
      frameHash: meta.frameHash,
      monitorLabel: meta.monitorLabel,
      visualVariant: meta.visualVariant,
      rois,
    };

    return {
      screenKind: 'droid_card',
      scan,
      parsed: parseScannerFrame(scan),
      matchedControls,
    };
  }

  // 6. FALLBACK: HUD / World View (check sandcrawler feed & bottom-left companions)
  const sandcrawlerLines = allClean.filter((s) => /sandcrawler|spawned/i.test(s));
  const rois: Record<string, string[]> = {
    ...(sandcrawlerLines.length > 0 ? { sandcrawler_feed: sandcrawlerLines } : {}),
    hud_bottom_left: lines.filter((l) => l.cy > 0.72).map((l) => l.cleanText),
  };
  const scan: OcrScanOutput = {
    ok: true,
    elapsedMs: meta.elapsedMs ?? 0,
    screenKind: 'hud',
    frameHash: meta.frameHash,
    monitorLabel: meta.monitorLabel,
    rois,
  };
  return {
    screenKind: 'hud',
    scan,
    parsed: parseScannerFrame(scan),
    matchedControls,
  };
}

export function parseHudRebirthToken(rawRb: string): number | null {
  const trimmed = rawRb.trim();
  const directMatch = trimmed.match(/^(\d{1,2})$/);
  if (directMatch) {
    const val = Number(directMatch[1]);
    if (val >= 1 && val <= 50) return val;
  }
  const prefixed2 = trimmed.match(/^[035689]([1-4]\d|50)$/);
  if (prefixed2) return Number(prefixed2[1]);
  const prefixed1 = trimmed.match(/^[6789]([1-9])$/);
  if (prefixed1) return Number(prefixed1[1]);
  return null;
}

export function getHudRebirthRequiredFrames(
  currentRebirth: number,
  detectedRb: number,
  creditsValue: number | null,
  peakCreditsAtCurrentRb: number | null = null
): number | null {
  if (!Number.isFinite(detectedRb) || detectedRb < 1 || detectedRb > 50) return null;
  if (detectedRb === currentRebirth) return 1;
  // First-time catch-up from RB 0 (real RB 0 hides the green RB icon in Fortnite,
  // so seeing a steady digit 1..50 means the player is already past RB 0).
  if (currentRebirth === 0) return 4;
  // Ignore downward reads from live HUD (glare/clipped digits); allow +1 steps normally and
  // small forward catch-up (+2..+3) after 4-5 steady scans so fast multi-rebirths never get stuck.
  if (detectedRb < currentRebirth || detectedRb > currentRebirth + 3) return null;
  const creditsDropped =
    peakCreditsAtCurrentRb !== null &&
    peakCreditsAtCurrentRb >= 1_000_000 &&
    creditsValue !== null &&
    creditsValue < peakCreditsAtCurrentRb * 0.5;
  if (detectedRb > currentRebirth + 1) {
    return creditsDropped ? 4 : 5;
  }
  // Cross-check Credits drop when progressing +1 from a >= 1M balance:
  // confirm quickly (3 frames) when Credits dropped after a real rebirth;
  // if Credits look unchanged (e.g. fast passive recovery or missed Credits read),
  // still allow after 5 steady consecutive frames so it never gets permanently stuck.
  if (
    peakCreditsAtCurrentRb !== null &&
    peakCreditsAtCurrentRb >= 1_000_000 &&
    creditsValue !== null &&
    creditsValue >= peakCreditsAtCurrentRb * 0.85
  ) {
    return 5;
  }
  return 3;
}

export function isolateHudTextRgba(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  const clamp01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;

    const wLum = clamp01((minC - 172) / 50);
    const wSat = clamp01((65 - (maxC - minC)) / 38);
    const whiteScore = wLum * wSat;

    const gLum = clamp01((g - 145) / 55);
    const gDomR = clamp01((g - r - 18) / 32);
    const gDomB = clamp01((g - b - 14) / 28);
    const greenScore = gLum * gDomR * gDomB;

    const score = whiteScore > greenScore ? whiteScore : greenScore;
    const v = Math.round(255 * score);
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Auto-stretched purple-channel isolator for low-contrast SCOURGE / GALACTIC tier text
 * sitting on hot-pink Mythic or bright-orange Legendary card headers.
 */
export function isolatePurpleTierRgba(rgba: Uint8Array): Uint8Array {
  const pxCount = Math.floor(rgba.length / 4);
  if (pxCount === 0) return new Uint8Array(0);
  const scores = new Float32Array(pxCount);
  let minS = Infinity;
  let maxS = -Infinity;
  for (let p = 0; p < pxCount; p++) {
    const i = p * 4;
    const val = rgba[i + 2] - 0.55 * rgba[i] - 0.45 * rgba[i + 1];
    scores[p] = val;
    if (val < minS) minS = val;
    if (val > maxS) maxS = val;
  }
  const span = Math.max(1, maxS - minS);
  const out = new Uint8Array(rgba.length);
  for (let p = 0; p < pxCount; p++) {
    const norm = (scores[p] - minS) / span;
    const clamped = Math.max(0, Math.min(1, (norm - 0.45) / 0.55));
    const v = Math.round(clamped * 255);
    const i = p * 4;
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }
  return out;
}

export function mergeHudUpdates(
  primary: ParsedHudUpdate,
  fallback: ParsedHudUpdate
): ParsedHudUpdate {
  const companions = [...primary.companions];
  for (const name of fallback.companions) {
    if (!companions.includes(name)) companions.push(name);
  }
  return {
    creditsText: primary.creditsText ?? fallback.creditsText,
    upgradeChipsText: primary.upgradeChipsText ?? fallback.upgradeChipsText,
    novaCrystalsText: primary.novaCrystalsText ?? fallback.novaCrystalsText,
    kyberCrystalsText: primary.kyberCrystalsText ?? fallback.kyberCrystalsText,
    rebirthLevel:
      typeof primary.rebirthLevel === 'number' ? primary.rebirthLevel : fallback.rebirthLevel,
    companions,
  };
}

function assignBottomRowTokens(hud: ParsedHudUpdate, rawBotTokens: string[]): void {
  const tokens =
    rawBotTokens.length >= 3 && /^0+$/.test(rawBotTokens[0])
      ? rawBotTokens.slice(1)
      : rawBotTokens;
  const cleanKyber = (tok: string) => tok.replace(/^0+(\d+)$/, '$1');

  // Bottom row now has up to 3 icons: RB | Kyber | Syndicate Tokens (e.g. 25 | 48 | 2.56K).
  // Only assign rebirthLevel when 2+ tokens are present (at RB 0, the green RB icon is hidden so only Kyber shows).
  // Always read Kyber from tokens[1] so Syndicate Tokens in tokens[2] never overwrite Kyber!
  if (tokens.length >= 2) {
    const rbVal = parseHudRebirthToken(tokens[0]);
    if (rbVal !== null) hud.rebirthLevel = rbVal;
    hud.kyberCrystalsText = cleanKyber(tokens[1]);
  } else if (tokens.length === 1) {
    hud.kyberCrystalsText = cleanKyber(tokens[0]);
  }
}

/**
 * Scale-independent spatial parser for a bottom-left HUD crop scanned by PaddleOCR!
 * Works at ANY Fortnite HUD scale (50%–125%) without needing Auto-Sync calibration:
 * - Credits is the leftmost, tallest metric token (usually with K/M/B/T/Qa suffix).
 * - Chips & Nova sit on the upper row to the right of Credits (left = Chips, right = Nova).
 * - Rebirth & Kyber sit on the lower row below Chips/Nova (left integer 0..50 = Rebirth, right = Kyber).
 */
export function parseHudCropFromTextBoxes(
  boxes: OcrTextBox[],
  imgW: number,
  imgH: number
): ParsedHudUpdate {
  const lines = boxes
    .map((b) => normalizeBox(b, imgW, imgH))
    .filter((x): x is SpatialLine => x !== null);

  const hud: ParsedHudUpdate = { companions: [] };
  if (lines.length === 0) return hud;

  // Extract companion names if visible near the bottom of the crop
  const companionCandidates = ['BB-8', 'CHOPPER', 'B2EMO', 'BD-1', 'R2-D2', 'C-3P0', 'D-0', 'L3-37', 'K-2SO'];
  const fullUpper = lines.map((l) => l.cleanText).join(' ').toUpperCase();
  for (const name of companionCandidates) {
    if (fullUpper.includes(name) && !hud.companions.includes(name)) {
      hud.companions.push(name);
    }
  }

  // Filter to numeric/metric boxes (exclude companion perks, timers, weapon hotbar slots, pickaxe, usernames, and multiplier badges)
  const numericBoxes = lines
    .filter(
      (l) =>
        !/upgrade|chips|crit|chance|amount|companion|[89sb]lot\s*\d|\blo[24t]\b|spawned|playtime|reward|mission|(?:pick)?a[xk]e|level|bars|rank|shield|health|ammo|krazy|soulz+|unlz+|serep|credis/i.test(
          l.cleanText
        ) &&
        !/^\s*\+\s*\d/.test(l.cleanText) &&
        !/^\s*\d+(?:\.\d+)?%\s*$/.test(l.cleanText)
    )
    .map((l) => {
      const cleaned = l.cleanText
        .replace(/\b\d+(?:\.\d+)?x\b/gi, ' ')
        .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
        .replace(/\b\d+\s*\/\s*\d+\b/g, ' ')
        // Normalize zero misread as O/Q in two-digit RB counts (e.g. "2O 20", "C2O 20" -> "20 20")
        .replace(/(^|\s)([CGOQSDUceoq@©]?)([1-5])[OQ](?=\s|$|[01689]\d{1,3}\b)/g, '$1$2$30')
        // Strip green circular Rebirth arrow icon misread as a leading letter/symbol (e.g. "C20 20" -> "20 20", "C20620" -> "20620")
        .replace(/(^|\s)[CGOQSDUceoq@©]([1-4]\d|50|[1-9])(?=\s|$|[01689]\d{1,3}\b)/g, '$1$2')
        // Split 6-digit icon-prefixed "RB-icon + RB + Kyber-icon + Kyber" (e.g. "340646", "540646" -> "40 46")
        .replace(/\b[035689]([1-4]\d|50)[01689](\d{1,3})\b/g, '$1 $2')
        // Split PaddleOCR merged "RB + Kyber crystal icon + Kyber" (e.g. "40646" -> "40 46", "20620" -> "20 20")
        .replace(/\b([1-4]\d|50)[01689](\d{1,3})\b/g, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim();
      const tokens = cleaned ? extractHudRowTokens([cleaned]) : [];
      const single = cleaned ? extractHudCountOrMetric([cleaned]) : null;
      return { line: l, cleaned, tokens, single };
    })
    .filter((x) => x.tokens.length > 0 || Boolean(x.single));

  if (numericBoxes.length === 0) return hud;

  // Check if PaddleOCR merged the entire top currency row horizontally (e.g. "218.83B 17.73K 3.13K")
  const mergedTopRow = numericBoxes.find(
    (b) =>
      b.tokens.length >= 2 &&
      b.line.nx0 < 0.45 &&
      b.line.cy < 0.78 &&
      /[KMBTQA]$/i.test(b.tokens[0])
  );

  if (mergedTopRow) {
    hud.creditsText = mergedTopRow.tokens[0];
    hud.upgradeChipsText = mergedTopRow.tokens[1];
    if (mergedTopRow.tokens.length >= 3) {
      hud.novaCrystalsText = mergedTopRow.tokens[2];
    } else {
      // Check for a separate Nova box on the same horizontal row to the right
      const novaRight = numericBoxes
        .filter(
          (b) =>
            b !== mergedTopRow &&
            b.line.nx0 >= mergedTopRow.line.nx1 - 0.04 &&
            Math.abs(b.line.cy - mergedTopRow.line.cy) <= Math.max(0.06, mergedTopRow.line.h * 1.1)
        )
        .sort((a, b) => a.line.nx0 - b.line.nx0)[0];
      const novaTok = novaRight?.tokens[0] ?? novaRight?.single;
      if (novaTok) hud.novaCrystalsText = novaTok;
    }

    // Bottom row (Rebirth + Kyber) sits directly beneath the merged top row (before player name / level)
    const botBoxes = numericBoxes
      .filter(
        (b) =>
          b !== mergedTopRow &&
          b.line.cy > mergedTopRow.line.cy + Math.max(0.03, mergedTopRow.line.h * 0.5) &&
          b.line.cy <= mergedTopRow.line.cy + 0.48
      )
      .sort((a, b) => a.line.cy - b.line.cy || a.line.nx0 - b.line.nx0);

    // Take only the first vertical row directly below Credits/Chips/Nova (never player level like "262" further down!)
    const firstBotY = botBoxes[0]?.line.cy;
    const botTokens = (
      firstBotY !== undefined
        ? botBoxes.filter((b) => Math.abs(b.line.cy - firstBotY) <= Math.max(0.05, b.line.h * 1.1))
        : []
    )
      .sort((a, b) => a.line.nx0 - b.line.nx0)
      .flatMap((b) => (b.tokens.length > 0 ? b.tokens : b.single ? [b.single] : []));

    assignBottomRowTokens(hud, botTokens);
    return hud;
  }

  // Separated-box layout: 1. Credits = leftmost tall metric box (typically x0 < 0.55 and tallest height, or has K/M/B/T/Qa)
  const creditCandidate = [...numericBoxes]
    .filter((b) => b.line.cx < 0.62 && b.line.cy < 0.78)
    .sort((a, b) => {
      const aHasSuffix = /[KMBTQA]$/i.test(a.tokens[0] ?? a.single ?? '') ? 1 : 0;
      const bHasSuffix = /[KMBTQA]$/i.test(b.tokens[0] ?? b.single ?? '') ? 1 : 0;
      // Strongly prefer taller + leftmost box (Credits font is ~2x taller than Chips/Nova/Rebirth!)
      const aScore = a.line.h * 8 + (1 - a.line.nx0) * 1.4 + aHasSuffix * 0.6;
      const bScore = b.line.h * 8 + (1 - b.line.nx0) * 1.4 + bHasSuffix * 0.6;
      return bScore - aScore;
    })[0];

  if (!creditCandidate) return hud;
  const creditVal = creditCandidate.tokens[0] ?? creditCandidate.single;
  if (!creditVal) return hud;
  const creditHasSuffix = /(?:Qi|Qa|T|B|M|K)$/i.test(creditVal);
  const creditRightX = creditCandidate.line.nx1;
  const creditMidY = creditCandidate.line.cy;

  // Remaining numeric boxes to the right of Credits (strictly within the top+bottom HUD metric band, never lower companion/level rows)
  const rightBoxes = numericBoxes
    .filter(
      (b) =>
        b !== creditCandidate &&
        b.line.cx >= Math.max(0.22, creditRightX - 0.04) &&
        b.line.cy <= creditMidY + 0.25
    )
    .sort((a, b) => a.line.cy - b.line.cy || a.line.nx0 - b.line.nx0);

  // Structural HUD Anchor Rule:
  // If the left Credits token lacks a K/M/B/T/Qa/Qi suffix (e.g. a stray single digit from a menu/badge),
  // require at least 2 aligned right-hand currency boxes in the 2x2 HUD grid before accepting any telemetry!
  if (!creditHasSuffix && rightBoxes.length < 2) {
    return hud;
  }
  hud.creditsText = creditVal;

  if (rightBoxes.length === 0) return hud;

  // Cluster into Top Row (Chips + Nova) vs Bottom Row (Rebirth + Kyber) relative to box height!
  const minY = Math.min(...rightBoxes.map((b) => b.line.cy));
  const maxY = Math.max(...rightBoxes.map((b) => b.line.cy));
  const avgH =
    rightBoxes.reduce((acc, b) => acc + Math.max(0.015, b.line.h), 0) / rightBoxes.length;
  const hasTwoRows = maxY - minY >= Math.max(0.032, avgH * 0.65);
  const splitY = hasTwoRows ? (minY + maxY) / 2 : creditMidY + Math.max(0.03, avgH * 0.5);

  const topRowBoxes = rightBoxes
    .filter((b) => b.line.cy <= splitY)
    .sort((a, b) => a.line.nx0 - b.line.nx0);
  const botCandidates = rightBoxes
    .filter((b) => b.line.cy > splitY)
    .sort((a, b) => a.line.cy - b.line.cy || a.line.nx0 - b.line.nx0);
  const firstBotY = botCandidates[0]?.line.cy;
  const botRowBoxes = (
    firstBotY !== undefined
      ? botCandidates.filter(
          (b) => Math.abs(b.line.cy - firstBotY) <= Math.max(0.05, b.line.h * 1.1)
        )
      : []
  ).sort((a, b) => a.line.nx0 - b.line.nx0);

  const topTokens = topRowBoxes.flatMap((b) => (b.tokens.length > 0 ? b.tokens : b.single ? [b.single] : []));
  const botTokens = botRowBoxes.flatMap((b) => (b.tokens.length > 0 ? b.tokens : b.single ? [b.single] : []));

  if (topTokens.length >= 1) hud.upgradeChipsText = topTokens[0];
  if (topTokens.length >= 2) hud.novaCrystalsText = topTokens[1];

  assignBottomRowTokens(hud, botTokens);

  return hud;
}

/**
 * Converts a scale-independent ParsedHudUpdate into the standard ROI buckets consumed by parseScannerFrame().
 */
export function hudUpdateToRois(hud: ParsedHudUpdate): Record<string, string[]> {
  const rois: Record<string, string[]> = {};
  if (hud.creditsText) {
    rois.hud_credits = [hud.creditsText];
  }
  const topTokens = [hud.upgradeChipsText, hud.novaCrystalsText].filter(
    (v): v is string => Boolean(v)
  );
  if (topTokens.length > 0) {
    rois.hud_row_top = [topTokens.join(' ')];
  }
  if (typeof hud.rebirthLevel === 'number' && hud.kyberCrystalsText) {
    rois.hud_row_bot = [`${hud.rebirthLevel} ${hud.kyberCrystalsText}`];
  } else {
    if (typeof hud.rebirthLevel === 'number') {
      rois.hud_rebirth = [`RANK ${hud.rebirthLevel}`];
    }
    if (hud.kyberCrystalsText) {
      rois.hud_kyber = [hud.kyberCrystalsText];
    }
  }
  if (hud.companions.length > 0) {
    rois.hud_bottom_left = [...hud.companions];
  }
  return rois;
}
