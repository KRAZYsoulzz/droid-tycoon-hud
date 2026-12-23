import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '..', 'src', 'data', 'gameData.json');

const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

async function fetchText(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

function extractSingleQuotedJsonParse(code, prefix) {
  const idx = code.indexOf(prefix);
  if (idx === -1) throw new Error(`Missing prefix: ${prefix}`);
  const start = idx + "JSON.parse('".length;
  let i = start;
  let raw = '';
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      const next = code[i + 1];
      if (next === "'") {
        raw += "'";
      } else if (next === '\\') {
        raw += '\\\\';
      } else {
        raw += ch + next;
      }
      i += 2;
      continue;
    }
    if (ch === "'") break;
    raw += ch;
    i++;
  }
  return JSON.parse(raw);
}

function extractJsObjectLiteral(code, marker) {
  const idx = code.indexOf(marker);
  if (idx === -1) throw new Error(`Missing marker: ${marker}`);
  const braceStart = code.indexOf('{', idx);
  let depth = 0;
  let inStr = null;
  for (let i = braceStart; i < code.length; i++) {
    const ch = code[i];
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return JSON.parse(code.slice(braceStart, i + 1));
      }
    }
  }
  throw new Error(`Unclosed object literal for ${marker}`);
}

function extractJsLiteralAfterEquals(code, marker) {
  const idx = code.indexOf(marker);
  if (idx === -1) throw new Error(`Missing marker: ${marker}`);
  const eq = code.indexOf('=', idx);
  let start = eq + 1;
  while (start < code.length && /\s/.test(code[start])) start++;
  const open = code[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = null;
  let esc = false;
  let inLineCmt = false;
  let inBlkCmt = false;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    const nxt = code[i + 1];
    if (inLineCmt) {
      if (ch === '\n') inLineCmt = false;
      continue;
    }
    if (inBlkCmt) {
      if (ch === '*' && nxt === '/') {
        inBlkCmt = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\') {
        esc = true;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '/' && nxt === '/') {
      inLineCmt = true;
      i++;
      continue;
    }
    if (ch === '/' && nxt === '*') {
      inBlkCmt = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return new Function(`return (${code.slice(start, i + 1)})`)();
    }
  }
  throw new Error(`Unclosed literal for ${marker}`);
}

function droidSlug(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/^jo94mn$/, 'j094mn');
}

function normalizeName(name) {
  return String(name || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function parseGonkDroids(gonkJs) {
  // Gonk uses template-literal objects like {id:1,name:`MOUSE`,baseTier:`common`,...}
  // Extract sellUpgradeChips, sellCredits, craftingSeconds, acquisition per droid name & variant
  const byName = {};
  const nameMatches = [...gonkJs.matchAll(/\{id:\d+,name:`([^`]+)`,baseTier:`([^`]+)`,type:`([^`]+)`/g)];
  for (let i = 0; i < nameMatches.length; i++) {
    const m = nameMatches[i];
    const name = normalizeName(m[1]);
    const start = m.index;
    const end = i + 1 < nameMatches.length ? nameMatches[i + 1].index : start + 4000;
    const slice = gonkJs.slice(start, Math.min(end, start + 4500));

    const acqMatch = slice.match(/acquisition:`([^`]+)`/);
    const xpMatch = slice.match(/craftingXp:(\d+(?:\.\d+)?(?:e\d+)?)/i);

    const variants = {};
    for (const v of ['default', 'gold', 'diamond', 'rainbow', 'beskar', 'galactic', 'stellar', 'kyber']) {
      const vMatch = slice.match(new RegExp(`${v}:\\{([^}]+)\\}`));
      if (vMatch) {
        const body = vMatch[1];
        const chipsM = body.match(/sellUpgradeChips:([^,}]+)/);
        const credsM = body.match(/sellCredits:([^,}]+)/);
        const secM = body.match(/craftingSeconds:([^,}]+)/);
        const bpM = body.match(/blueprintCost:([^,}]+)/);
        const parseNum = (s) => {
          if (!s || s === 'null') return null;
          const n = Number(s);
          return Number.isFinite(n) ? n : null;
        };
        variants[v === 'default' ? 'BASE' : v.toUpperCase()] = {
          sellUpgradeChips: parseNum(chipsM?.[1]),
          sellCredits: parseNum(credsM?.[1]),
          craftingSeconds: parseNum(secM?.[1]),
          blueprintCost: parseNum(bpM?.[1]),
        };
      }
    }

    byName[name] = {
      acquisition: acqMatch ? acqMatch[1] : null,
      craftingXp: xpMatch ? Number(xpMatch[1]) : null,
      variants,
    };
  }
  return byName;
}

async function main() {
  console.log('Fetching droidindex.com, gonk.tools & srbcontrol.com bundles...');
  const [homeHtml, gonkHtml, srbHtml] = await Promise.all([
    fetchText('https://droidindex.com'),
    fetchText('https://gonk.tools'),
    fetchText('https://srbcontrol.com/'),
  ]);

  const diChunks = [...new Set([...homeHtml.matchAll(/\/_next\/static\/chunks\/[^"']+\.js/g)].map((m) => m[0]))];
  const gonkScriptMatch = gonkHtml.match(/\/assets\/index-[^"']+\.js/);
  if (!gonkScriptMatch) throw new Error('Could not locate gonk.tools bundle');

  let d8574 = null;
  let d8128 = null;
  for (const chunkPath of diChunks) {
    const text = await fetchText(`https://droidindex.com${chunkPath}`);
    if (text.includes('JSON.parse(\'{"droids"')) d8574 = text;
    if (text.includes('JSON.parse(\'{"2BB":')) d8128 = text;
  }
  if (!d8574 || !d8128) {
    throw new Error(`Missing expected droidindex chunks (8574=${Boolean(d8574)}, 8128=${Boolean(d8128)})`);
  }

  const gonkJs = await fetchText(`https://gonk.tools${gonkScriptMatch[0]}`);

  const baseData = extractSingleQuotedJsonParse(d8574, 'JSON.parse(\'{"droids"');
  const detailData = extractSingleQuotedJsonParse(d8128, 'JSON.parse(\'{"2BB":');
  const gonkExtra = parseGonkDroids(gonkJs);
  const srbCycles = extractJsLiteralAfterEquals(srbHtml, 'const CYCLES =');
  const srbRecipes = extractJsLiteralAfterEquals(srbHtml, 'const FUSION_RECIPES =');
  const srbLevelCrystals = extractJsLiteralAfterEquals(srbHtml, 'const REBIRTH_LEVEL_CRYSTALS =');

  // Map slug -> canonical droidindex droid name so srbcontrol fusion recipes use identical IDs
  const canonicalBySlug = new Map();
  for (const rawName of Object.keys(baseData.droids)) {
    canonicalBySlug.set(droidSlug(rawName), normalizeName(rawName));
  }
  const toCanonicalName = (raw) => canonicalBySlug.get(droidSlug(raw)) || normalizeName(raw);

  const fusionMap = {};
  for (const rec of srbRecipes) {
    fusionMap[toCanonicalName(rec.name)] = (rec.inputs || []).map(toCanonicalName);
  }

  // Build exact Kyber minimum color lookup from srbcontrol.com (cycleNum:rb:droidSlug -> BLUE|PURPLE|YELLOW|null)
  const srbMinColors = new Map();
  for (let c = 1; c <= 6; c++) {
    const steps = srbCycles[c] || srbCycles[String(c)] || [];
    for (const step of steps) {
      for (const entry of step.d || []) {
        const [dName, _tier, minColor] = entry;
        const key = `${c}:${step.lvl}:${droidSlug(dName)}`;
        srbMinColors.set(key, minColor ? normalizeName(minColor) : null);
      }
    }
  }

  // Also extract RB unlocks and nova crystals from 8574
  const unlocksMap = {
    1: 'WORKER SLOT',
    2: 'LOUNGE SLOT',
    3: 'DROID FUSION',
    4: 'COMPANION SLOT',
    5: 'WORKER SLOT',
    6: 'LOUNGE SLOT',
    7: '+10% CRIT CHANCE',
    8: 'BLUEPRINT WORKSHOP',
    9: 'WORKER SLOT',
    10: '+10% CRIT AMOUNT',
    11: 'LOUNGE SLOT',
    12: 'WORKER SLOT',
    14: 'WORKER SLOT',
    15: 'COMPANION SLOT',
    16: '+10% CRIT CHANCE',
    17: 'LOUNGE SLOT',
    18: 'WORKER SLOT',
    20: '+10% CRIT AMOUNT',
    21: 'WORKER SLOT',
    22: 'LOUNGE SLOT',
    24: '+10% CRIT CHANCE',
    25: 'COMPANION SLOT',
    26: 'WORKER SLOT',
    28: 'LOUNGE SLOT',
    30: '+10% CRIT AMOUNT',
    50: 'BASE PAINT',
  };

  const novaMap = {};
  for (const [lvlStr, amount] of Object.entries(srbLevelCrystals)) {
    const lvl = Number(lvlStr);
    const val = Number(amount);
    if (Number.isFinite(lvl) && Number.isFinite(val) && val > 0) {
      novaMap[lvl] = val;
    }
  }

  // Build canonical droids map
  const droids = {};
  for (const [rawName, info] of Object.entries(baseData.droids)) {
    const name = normalizeName(rawName);
    const extra = detailData[rawName] || detailData[name] || {};
    const gonk = gonkExtra[name] || gonkExtra[name.replace('DRK-1 PROBE', 'PROBE')] || null;

    const income = { ...(info.income || {}), ...(extra.income || {}) };
    const cost = { ...(extra.cost || {}) };
    const perk = { ...(extra.perk || {}) };

    // Determine sellUpgradeChips & crafting info from gonk when available, or estimate chips by tier/rarity
    const sellUpgradeChips = {};
    const sellCredits = {};
    const craftingSeconds = {};
    if (gonk?.variants) {
      for (const [vKey, vObj] of Object.entries(gonk.variants)) {
        if (vObj.sellUpgradeChips != null) sellUpgradeChips[vKey] = vObj.sellUpgradeChips;
        if (vObj.sellCredits != null) sellCredits[vKey] = vObj.sellCredits;
        if (vObj.craftingSeconds != null) craftingSeconds[vKey] = vObj.craftingSeconds;
        if (cost[vKey] == null && vObj.blueprintCost != null) cost[vKey] = vObj.blueprintCost;
      }
    }

    const isFusion = Boolean(fusionMap[name] || fusionMap[rawName]);
    const acquisition = isFusion
      ? 'fusion'
      : gonk?.acquisition || (info.rarity === 'ICONIC' ? 'iconic' : 'sandcrawler');

    droids[name] = {
      id: name,
      name,
      rarity: info.rarity,
      type: info.type,
      acquisition,
      fusionIngredients: (fusionMap[name] || fusionMap[rawName] || null)?.map(normalizeName) || null,
      income,
      cost,
      perk,
      sellUpgradeChips,
      sellCredits,
      craftingSeconds,
      // Every non-Iconic droid (101/101) has a Scourge variant in-game & in Scourgedex
      hasScourge: info.rarity !== 'ICONIC',
    };
  }

  // Ensure newer Iconic droids tracked in-game & on srbcontrol.com are always present even before droidindex adds them
  const supplementalIconics = [
    { id: 'SCOURGE PRIME', type: 'PROTOCOL' },
    { id: 'BOSS B9', type: 'PROTOCOL' },
    { id: 'B2EMO', type: 'PROTOCOL' },
    { id: 'B1 MERCENARY', type: 'PROTOCOL' },
  ];
  for (const extraIconic of supplementalIconics) {
    if (!droids[extraIconic.id]) {
      droids[extraIconic.id] = {
        id: extraIconic.id,
        name: extraIconic.id,
        rarity: 'ICONIC',
        type: extraIconic.type,
        acquisition: 'iconic',
        fusionIngredients: null,
        income: {},
        cost: {},
        perk: {},
        sellUpgradeChips: {},
        sellCredits: {},
        craftingSeconds: {},
        hasScourge: false,
      };
    }
  }

  // Known fusion shortcuts (multi-requirement droids in rebirth checks)
  const fusionShortcuts = {
    'RIV-3T': ['RIC', 'IG', 'KX'],
  };

  // Build cycles (RBC1..RBC6)
  const cycleSubtitles = {
    1: 'Cycle 1 • OG Path (repeats after Cycle 6)',
    2: 'Cycle 2 • Super Rebirth 1',
    3: 'Cycle 3 • Super Rebirth 2',
    4: 'Cycle 4 • Super Rebirth 3',
    5: 'Cycle 5 • Super Rebirth 4',
    6: 'Cycle 6 • Super Rebirth 5',
  };

  const cycles = baseData.cycles.map((c) => ({
    id: `RBC${c.id}`,
    number: c.id,
    label: `Path ${c.id} (RBC${c.id})`,
    subtitle: cycleSubtitles[c.id] || `Cycle ${c.id}`,
    steps: c.steps.map((s) => ({
      from: s.from,
      to: s.to,
      credits: s.credits,
      unlocks: s.unlocks ?? unlocksMap[s.to] ?? null,
      nova: novaMap[s.to] ?? s.nova ?? null,
      reqs: s.reqs.map((r) => {
        const droid = normalizeName(r.droid);
        const tier = normalizeName(r.tier);
        const srbKey = `${c.id}:${s.to}:${droidSlug(droid)}`;
        const rawCol = r.colour ? normalizeName(r.colour) : null;
        const colour = srbMinColors.has(srbKey)
          ? srbMinColors.get(srbKey)
          : rawCol && rawCol !== 'UNKNOWN'
          ? rawCol
          : null;
        return { droid, tier, colour };
      }),
    })),
  }));

  // Validate all references
  const missingDroids = new Set();
  for (const c of cycles) {
    for (const step of c.steps) {
      for (const req of step.reqs) {
        if (!droids[req.droid]) missingDroids.add(req.droid);
      }
    }
  }
  for (const [fDroid, ings] of Object.entries(fusionMap)) {
    if (!droids[normalizeName(fDroid)]) missingDroids.add(normalizeName(fDroid));
    for (const ing of ings) {
      if (!droids[normalizeName(ing)]) missingDroids.add(normalizeName(ing));
    }
  }

  if (missingDroids.size > 0) {
    throw new Error(`Unresolved droid references found: ${[...missingDroids].join(', ')}`);
  }

  const output = {
    version: '2026.12',
    generatedAt: new Date().toISOString(),
    variants: [
      { id: 'BASE', label: 'Default', short: 'DEF', rank: 1 },
      { id: 'GOLD', label: 'Gold', short: 'GLD', rank: 2 },
      { id: 'DIAMOND', label: 'Diamond', short: 'DIA', rank: 3 },
      { id: 'RAINBOW', label: 'Rainbow', short: 'RBW', rank: 4 },
      { id: 'BESKAR', label: 'Beskar', short: 'BSK', rank: 5 },
      { id: 'GALACTIC', label: 'Galactic', short: 'GLC', rank: 6 },
      { id: 'STELLAR', label: 'Stellar', short: 'STL', rank: 7 },
      { id: 'KYBER', label: 'Kyber', short: 'KYB', rank: 8 },
      { id: 'SCOURGE', label: 'Scourge', short: 'SCR', rank: 9 },
    ],
    kyberColors: ['GREEN', 'BLUE', 'PURPLE', 'YELLOW'],
    rarities: ['COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'MYTHIC', 'ICONIC'],
    types: ['WORKER', 'ASTROMECH', 'BATTLE', 'PROTOCOL'],
    fusionRecipes: Object.fromEntries(
      Object.entries(fusionMap).map(([k, v]) => [normalizeName(k), v.map(normalizeName)])
    ),
    fusionShortcuts,
    droids,
    cycles,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2), 'utf8');

  console.log(`Synced ${Object.keys(droids).length} droids, ${Object.keys(output.fusionRecipes).length} fusion recipes, and ${cycles.length} rebirth cycles (${cycles.map((c) => `${c.id}:${c.steps.length}`).join(', ')}) -> ${OUT_PATH}`);
}

main().catch((err) => {
  console.error('SYNC FAILED:', err);
  process.exit(1);
});
