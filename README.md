# Droid Tycoon HUD

Transparent always-on-top desktop HUD overlay and live screen-watching companion for **Star Wars: Droid Tycoon** (Fortnite Creative).

## Features
- **Compact Overlay HUD (`F10` to toggle Command Deck):** Always-on-top transparent Beskar datapad overlay with click-through toggle (`F8`), instant scan (`F9`), live inventory, Next Rebirth progress, Super Rebirth (`SRB`) tracker, and **Sell Guard** target level (`Goal: RB n`).
- **Higher-Variant Safe-Sell Advisor:** Evaluates every owned droid against all remaining rebirths up to your chosen target (`RB 50` or `Goal RB`), fusion recipes, and `RIV-3T` shortcuts so you never sell a lower-tier droid needed at a higher variant later.
- **Complete 2026 Database (`src/data/gameData.json`):** 111 droids, 28 fusion recipes, and all 6 Rebirth Paths (`RBC1`–`RBC6`, 50 rebirths each), plus interactive Droidex & Scourgedex checklists.
- **Anti-Cheat-Safe External Screen Watcher:** Uses native Windows screen capture + WinRT OCR (`electron/scanner-worker.ps1`) plus a Stat-Fingerprint solver (`income/s + perk + rarity + type`) and green-circle-anchored HUD telemetry (`Credits`, `Upgrade Chips`, `Nova Crystals`, `Kyber Crystals`, `Rebirth`).

## Quick Start
```bash
npm install
npm test
npm run build
npm run electron
```

- **Global Hotkeys:** `F8` Lock / Click-Through · `F9` Force Scan Now · `F10` Toggle Compact HUD / Full Command Deck

## Key Files
- `electron/main.cjs` — Electron transparent overlay window, hotkeys, monitor auto-follow, and IPC bridge (`scanner:scan-screen`, `scanner:scan-file`)
- `electron/scanner-worker.ps1` — Fast C# screen classifier, WinRT OCR worker, and anchored HUD cropper
- `src/lib/ocrParser.ts` — OCR line parsing, Stat-Fingerprint solver, and Sell-Chips tier fallback (`parseScannerFrame`)
- `src/lib/sellAdvisor.ts` — Safe-sell evaluation, Goal RB filtering, Super Rebirth protection, and upcoming needs
- `src/store/useTrackerStore.ts` — Persisted state, atomic scan deduplication (`addDroidFromScan`), and Super Rebirth reset
- `src/data/gameData.json` — Complete droid, fusion, and rebirth cycle dataset

## Continuing in AI Studio (`gemini-decision-1` / Gemma 4 Vision)
To upgrade screen recognition from local WinRT OCR to **Gemini Decisions API (`gemini-decision-1`)** or **local Gemma 4**:
1. Capture the active display or modal crop in `electron/main.cjs` inside `scanner:scan-screen` (or extend `electron/scanner-worker.ps1` to return a cropped base64 PNG/JPEG).
2. Classify screen kind (`droid_card`, `upgrade_modal`, `rebirth_modal`, `super_rebirth_modal`, `hud`) and select `(droidId, variant, kyberColor)` with confidence scores.
3. Map the result directly into `ParsedFrameResult` (`src/lib/ocrParser.ts`) consumed by `processScanResult` in `src/App.tsx` — all UI, Sell Advisor, Droidex, and deduplication logic work unchanged.
