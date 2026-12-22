# Droid Tycoon HUD

Always-on-top live companion overlay for **Star Wars: Droid Tycoon** (Fortnite Creative). Automatically tracks your currencies, scans Droid Cards in real time, protects future Rebirth & Fusion droids, and auto-updates from GitHub.

## Community Download & First-Time Setup (Windows)
1. Grab the latest installer (`Droid Tycoon HUD Setup.exe`) from **[GitHub Releases](https://github.com/KRAZYsoulzz/droid-tycoon-hud/releases/latest)**.
2. Run the installer — all dependencies (including local OCR models) are bundled automatically.
3. Set Fortnite Display Mode to **Windowed Fullscreen** so the overlay floats cleanly on top.
4. **Initial Base Sync:** Your tracker starts completely empty. Walk around your base and open each droid's **Info Panel** for **~1 second** to log it automatically (zero manual typing).
5. **Logging & Selling Tip:** Whenever you log a new droid or sell one, leave its **Info Panel** open for **~1 second** to ensure a clean capture.
6. **Sync Rebirth Path & Scourgedex:** Open your in-game Rebirth screen once to lock onto your Path (1–6) and Rebirth level. Open **Scourgedex** and flip through pages `1/5`–`5/5` (`Q`/`E`) to auto-sync your Scourgedex and auto-remove submitted Scourge copies from Base.
7. **Syndicate Contracts Note:** Giving a droid to the Syndicate may not auto-remove it from Base on all setups (especially controllers) — if a handed-in droid stays listed in Base, just click the **trashcan** icon next to it until full Syndicate turn-in scanning is added.

> **Note:** On first install, Windows SmartScreen may show a "Windows protected your PC" prompt because this is an indie community app. Click **More info → Run anyway**.

## Key Features
- **Live Always-On-Top Overlay (`F10` for Full Command Deck):** Tracks Credits, Upgrade Chips, Nova Crystals, and Kyber Crystals in real time using anti-cheat-safe external screen capture.
- **Smart Sell Guard & Higher-Variant Advisor:** Scans Droid Cards as you open them and tells you immediately whether a droid is **Safe to Sell**, **Needed for Rebirth**, or **Needed for Fusion** — even if you need to upgrade it later.
- **Auto-Synced Rebirth Paths:** Open your Rebirth screen once to automatically lock onto your Rebirth Path (`Path 1`–`Path 6`) and Rebirth level (`1–50`), with exact upgrade chip costs.
- **Global Hotkeys:**
  - `F8` — Lock / Unlock **Click-Through** (clicks pass straight through into Fortnite)
  - `F9` — Force instant screen scan
  - `F10` — Toggle between **Compact HUD** and **Full Command Deck** (remembers your HUD corner position)
- **Built-in Animated Tutorial:** Click **Guide** in the HUD footer (or **Tutorial** in the Command Deck) anytime for a quick visual walkthrough.
- **Auto-Sync HUD Layout:** Playing on a different monitor or resolution? Open **Watcher → Auto-Sync HUD** to calibrate automatically.

## Support the Creator
This is a passion project and work in progress, so there may be occasional bugs. Feature requests are always welcome (though not guaranteed) — if it saved your rebirth droids or sped up your grind, tips are always appreciated!
- **Chime:** `$GageEwalt`
- **Venmo:** `@GageEwalt`
- **Zelle:** `gage.ewalt@gmail.com`

---

## Development (Tauri v2 + Rust)
```bash
npm install
npm test
npm run build
npm run tauri:dev
```
Run Rust unit tests in `src-tauri`:
```bash
cd src-tauri && cargo test
```
Pushing to `main` automatically bumps the patch version and builds + publishes a new signed Windows NSIS release (`latest.json` + `Setup.exe`) via GitHub Actions for automatic in-app updates.

### Optional: Custom Friend Sync Supabase Project
Friend Sync is opt-in (disabled by default on fresh installs). To point builds at a dedicated Supabase project instead of the default fallback in `src/lib/friendSync.ts`, set:
- `VITE_FRIEND_SYNC_SUPABASE_URL`
- `VITE_FRIEND_SYNC_SUPABASE_ANON_KEY`

Also update the `connect-src` allowlist in `src-tauri/tauri.conf.json` to match your Supabase HTTPS/WSS domain.
