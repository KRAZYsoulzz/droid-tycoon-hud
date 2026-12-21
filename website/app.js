(function () {
  'use strict';

  const DATA = window.DROID_GAME_DATA || { droids: {}, cycles: [], fusionRecipes: {}, fusionShortcuts: {}, upgradeCosts: {} };
  const REPO = 'KRAZYsoulzz/droid-tycoon-hud';
  const LATEST_FALLBACK = `https://github.com/${REPO}/releases/latest`;
  const VARIANT_ORDER = ['BASE', 'GOLD', 'DIAMOND', 'RAINBOW', 'BESKAR', 'GALACTIC', 'STELLAR', 'KYBER', 'SCOURGE'];
  const UPGRADEABLE = ['BASE', 'GOLD', 'DIAMOND', 'RAINBOW', 'BESKAR', 'GALACTIC', 'STELLAR', 'KYBER'];
  const VARIANT_RANK = { BASE: 1, GOLD: 2, DIAMOND: 3, RAINBOW: 4, BESKAR: 5, GALACTIC: 6, STELLAR: 7, KYBER: 8, SCOURGE: 9 };
  const VARIANT_LABEL = {
    BASE: 'Default',
    GOLD: 'Gold',
    DIAMOND: 'Diamond',
    RAINBOW: 'Rainbow',
    BESKAR: 'Beskar',
    GALACTIC: 'Galactic',
    STELLAR: 'Stellar',
    KYBER: 'Kyber',
    SCOURGE: 'Scourge',
  };

  // ---------- Subtle Web Audio UI Chimes (Muted by default) ----------
  let sfxEnabled = false;
  let audioCtx = null;
  function chirp(freq, dur, type, vol) {
    if (!sfxEnabled) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type || 'triangle';
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.25, audioCtx.currentTime + dur);
      gain.gain.setValueAtTime(vol || 0.045, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + dur);
    } catch {
      // Audio unavailable
    }
  }

  const sfxToggle = document.getElementById('sfx-toggle');
  const sfxLabel = document.getElementById('sfx-label');
  sfxToggle?.addEventListener('click', () => {
    sfxEnabled = !sfxEnabled;
    sfxToggle.setAttribute('aria-pressed', String(sfxEnabled));
    sfxLabel.textContent = sfxEnabled ? 'SFX ON' : 'SFX OFF';
    if (sfxEnabled) chirp(520, 0.09, 'sine', 0.05);
  });

  // ---------- Copy helper & Toast ----------
  const copyToast = document.getElementById('copy-toast');
  let toastTimer = null;
  function showToast(msg) {
    if (!copyToast) return;
    copyToast.textContent = msg;
    copyToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => copyToast.classList.remove('show'), 2200);
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    chirp(680, 0.08, 'sine', 0.04);
    showToast(`Copied ${label}: ${text}`);
  }

  document.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = document.getElementById(btn.getAttribute('data-copy-target'));
      if (el) copyText(el.textContent.trim(), btn.getAttribute('data-copy-label') || 'link');
    });
  });

  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      copyText(btn.getAttribute('data-copy'), btn.getAttribute('data-copy-label') || 'text');
    });
  });

  // Keep short share URL matched to actual live hostname when deployed
  const shortUrlEl = document.getElementById('short-url-text');
  if (shortUrlEl && location.hostname && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    shortUrlEl.textContent = location.hostname;
  }

  // ---------- Live GitHub Releases Sync ----------
  function formatBytes(b) {
    if (!b) return '21.5 MB';
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function syncReleaseInfo() {
    try {
      const latestRes = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`);
      if (latestRes.ok) {
        const rel = await latestRes.json();
        const exe = (rel.assets || []).find((a) => a.name.endsWith('.exe'));
        const ver = rel.tag_name || 'v2.0.13';
        const sizeStr = exe ? formatBytes(exe.size) : '21.5 MB';
        const dlUrl = exe ? exe.browser_download_url : LATEST_FALLBACK;

        document.querySelectorAll('.js-download-link').forEach((a) => {
          a.setAttribute('href', dlUrl);
        });
        const heroVer = document.getElementById('hero-version');
        if (heroVer) heroVer.textContent = `${ver} LIVE`;
        const meta = document.getElementById('download-meta');
        if (meta) meta.textContent = `${ver} • ${sizeStr} Installer • Auto-Updates`;
        const ctaMeta = document.getElementById('cta-download-meta');
        if (ctaMeta) ctaMeta.textContent = `${ver} • ${sizeStr} • Windows 10/11`;
      }
    } catch {
      // Fallback links stay intact
    }

    try {
      const allRes = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`);
      if (allRes.ok) {
        const rels = await allRes.json();
        let total = 0;
        for (const r of rels) {
          for (const a of r.assets || []) {
            if (a.name.endsWith('.exe')) total += a.download_count || 0;
          }
        }
        if (total > 0) {
          const heroDl = document.getElementById('hero-dl-pill');
          if (heroDl) heroDl.textContent = `${total.toLocaleString()} DOWNLOADS`;
          const statDl = document.getElementById('stat-downloads');
          if (statDl) statDl.textContent = total.toLocaleString();
        }
      }
    } catch {
      // Keep default stat
    }
  }
  syncReleaseInfo();

  // ---------- Ambient Cursor Glow + Floating Holomotes Canvas ----------
  const glow = document.getElementById('cursor-glow');
  if (glow && matchMedia('(hover: hover)').matches) {
    window.addEventListener('pointermove', (e) => {
      glow.style.left = `${e.clientX}px`;
      glow.style.top = `${e.clientY}px`;
      glow.style.opacity = '1';
    }, { passive: true });
    window.addEventListener('pointerleave', () => { glow.style.opacity = '0'; });
  }

  const canvas = document.getElementById('holo-canvas');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (canvas && !reduced) {
    const ctx = canvas.getContext('2d');
    const dots = Array.from({ length: 44 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.9 + Math.random() * 1.9,
      vy: 0.00018 + Math.random() * 0.00042,
      vx: (Math.random() - 0.5) * 0.00015,
      hue: i % 5 === 0 ? '255, 207, 51' : i % 3 === 0 ? '16, 240, 160' : '0, 238, 255',
      a: 0.18 + Math.random() * 0.42,
    }));

    const resize = () => {
      canvas.width = innerWidth;
      canvas.height = innerHeight;
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const d of dots) {
        d.y -= d.vy;
        d.x += d.vx;
        if (d.y < -0.02) { d.y = 1.02; d.x = Math.random(); }
        if (d.x < -0.02) d.x = 1.02;
        if (d.x > 1.02) d.x = -0.02;
        ctx.fillStyle = `rgba(${d.hue}, ${d.a})`;
        ctx.beginPath();
        ctx.arc(d.x * canvas.width, d.y * canvas.height, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // ---------- 3D Tilt Holographic Collector Card ----------
  const holoCard = document.getElementById('hero-holo-card');
  const holoWrap = document.getElementById('hero-holo-wrap');
  if (holoCard && holoWrap && !reduced) {
    holoWrap.addEventListener('pointermove', (e) => {
      const r = holoCard.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width;
      const py = (e.clientY - r.top) / r.height;
      const rx = (0.5 - py) * 14;
      const ry = (px - 0.5) * 16;
      holoCard.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      holoCard.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      holoCard.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    });
    holoWrap.addEventListener('pointerleave', () => {
      holoCard.style.transform = 'rotateX(0deg) rotateY(0deg)';
    });
  }

  // ---------- Scroll Reveal ----------
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.14 }
  );
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

  // ---------- REAL SELL GUARD SIMULATOR ----------
  const simSelect = document.getElementById('sim-droid-select');
  const simRb = document.getElementById('sim-rb');
  const simRbReadout = document.getElementById('sim-rb-readout');
  const simToast = document.getElementById('sim-toast');

  const simState = {
    cycleId: 'RBC1',
    currentRebirth: 10,
    droidId: 'AMP WALKER',
    variant: 'RAINBOW',
  };

  const fusionCoverage = {};
  for (const [fId, list] of Object.entries(DATA.fusionRecipes || {})) {
    fusionCoverage[fId] = [...new Set([...(fusionCoverage[fId] || []), ...list])];
  }
  for (const [fId, list] of Object.entries(DATA.fusionShortcuts || {})) {
    fusionCoverage[fId] = [...new Set([...(fusionCoverage[fId] || []), ...list])];
  }

  function formatCompact(n) {
    if (!Number.isFinite(n) || n <= 0) return '—';
    if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
    return String(Math.round(n));
  }

  function formatChips(c) {
    if (!c || c <= 0) return null;
    if (c >= 1e6) return `${(c / 1e6).toFixed(1).replace(/\.0$/, '')}M chips`;
    if (c >= 1e3) return `${(c / 1e3).toFixed(1).replace(/\.0$/, '')}K chips`;
    return `${c} chips`;
  }

  function upgradeChips(rarity, fromV, toV) {
    const tbl = (DATA.upgradeCosts || {})[rarity];
    if (!tbl) return null;
    const fi = UPGRADEABLE.indexOf(fromV);
    const ti = UPGRADEABLE.indexOf(toV);
    if (fi === -1 || ti === -1 || ti <= fi) return null;
    let sum = 0;
    for (let i = fi + 1; i <= ti; i++) {
      const step = tbl[UPGRADEABLE[i]];
      if (!step) return null;
      sum += step;
    }
    return sum;
  }

  if (simSelect) {
    const ids = Object.keys(DATA.droids).sort();
    for (const id of ids) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = `${id} (${DATA.droids[id].r})`;
      if (id === simState.droidId) opt.selected = true;
      simSelect.appendChild(opt);
    }
  }

  function renderSim() {
    const { cycleId, currentRebirth, droidId, variant } = simState;
    const meta = DATA.droids[droidId];
    if (!meta || !simToast) return;

    const cycle = DATA.cycles.find((c) => c.id === cycleId) || DATA.cycles[0];
    const remaining = cycle.steps.filter((s) => s.to > currentRebirth);
    const nextStep = remaining[0] || null;
    const haveRank = VARIANT_RANK[variant] || 1;

    const cycleName = cycle.name || cycle.label || cycle.id;
    document.getElementById('sim-out-name').textContent = droidId;
    document.getElementById('sim-out-var').textContent = VARIANT_LABEL[variant].toUpperCase();
    document.getElementById('sim-out-rar').textContent = meta.r;
    document.getElementById('sim-path-name').textContent = cycleName.toUpperCase();
    document.getElementById('sim-next-rb-num').textContent = nextStep ? `RB ${nextStep.to}` : 'COMPLETE';
    simRbReadout.textContent = `RB ${currentRebirth}`;

    // Compute direct needs, covered fusion needs, and ingredient needs
    let nextNeed = null;
    let maxNeed = null;
    let fusionNeed = null;
    let coveredNeed = null;
    const covers = fusionCoverage[droidId] || [];

    for (const step of remaining) {
      for (const [reqId, reqTier] of step.reqs) {
        const rr = VARIANT_RANK[reqTier] || 1;
        if (reqId === droidId) {
          if (!nextNeed) nextNeed = { rb: step.to, tier: reqTier };
          if (!maxNeed || rr > VARIANT_RANK[maxNeed.tier]) maxNeed = { rb: step.to, tier: reqTier };
        }
        if (covers.includes(reqId)) {
          if (!coveredNeed) coveredNeed = { ids: [reqId], nextRb: step.to, nextTier: reqTier, maxRb: step.to, maxTier: reqTier };
          else {
            if (!coveredNeed.ids.includes(reqId)) coveredNeed.ids.push(reqId);
            if (rr > VARIANT_RANK[coveredNeed.maxTier]) { coveredNeed.maxTier = reqTier; coveredNeed.maxRb = step.to; }
          }
        }
        const ings = DATA.fusionRecipes[reqId];
        if (ings && ings.includes(droidId) && !fusionNeed) {
          fusionNeed = { target: reqId, rb: step.to, tier: reqTier };
        }
      }
    }

    const iconEl = document.getElementById('sim-banner-icon');
    const headEl = document.getElementById('sim-out-headline');
    const subEl = document.getElementById('sim-out-detail');
    const statsEl = document.getElementById('sim-out-stats');
    statsEl.innerHTML = '';

    const sellCr = meta.sc && meta.sc[variant] ? formatCompact(meta.sc[variant]) : null;

    if (meta.r === 'ICONIC') {
      simToast.dataset.state = 'iconic';
      iconEl.textContent = '★';
      headEl.textContent = 'ICONIC • NOT IN REBIRTHS';
      subEl.textContent = 'Special Iconic class — never required for Rebirths or Fusions';
    } else if (nextNeed) {
      simToast.dataset.state = 'keep';
      const maxRank = VARIANT_RANK[maxNeed.tier];
      if (haveRank < maxRank) {
        const chips = upgradeChips(meta.r, variant, maxNeed.tier);
        const chipStr = formatChips(chips);
        iconEl.textContent = '▲';
        headEl.textContent = `KEEP • UPGRADE TO ${VARIANT_LABEL[maxNeed.tier].toUpperCase()}`;
        subEl.textContent = `Needed for RB ${maxNeed.rb}${chipStr ? ` (${chipStr})` : ''}${nextNeed.rb !== maxNeed.rb ? ` • First at RB ${nextNeed.rb}` : ''}`;
      } else {
        iconEl.textContent = '⚠';
        headEl.textContent = `KEEP • REBIRTH ${nextNeed.rb}`;
        subEl.textContent = `Meets ${VARIANT_LABEL[maxNeed.tier]} through RB ${maxNeed.rb} on ${cycleName}`;
      }
      statsEl.innerHTML = `
        <div class="vstat"><span>NEXT NEEDED</span><strong class="v-${nextNeed.tier.toLowerCase()}">${VARIANT_LABEL[nextNeed.tier].toUpperCase()} <em>RB ${nextNeed.rb}</em></strong></div>
        <div class="vstat"><span>MAX NEEDED</span><strong class="v-${maxNeed.tier.toLowerCase()}">${VARIANT_LABEL[maxNeed.tier].toUpperCase()} <em>RB ${maxNeed.rb}</em></strong></div>
      `;
    } else if (coveredNeed) {
      simToast.dataset.state = 'fusion';
      iconEl.textContent = '◈';
      const list = coveredNeed.ids.join(' / ');
      const needMore = haveRank < VARIANT_RANK[coveredNeed.maxTier];
      const chipStr = needMore ? formatChips(upgradeChips(meta.r, variant, coveredNeed.maxTier)) : null;
      headEl.textContent = needMore ? `FUSION • UPGRADE FOR ${list}` : `FUSION COVERS ${list}`;
      subEl.textContent = needMore
        ? `Upgrade to ${VARIANT_LABEL[coveredNeed.maxTier]} for RB ${coveredNeed.maxRb}${chipStr ? ` (${chipStr})` : ''}`
        : `Satisfies ${list} through RB ${coveredNeed.maxRb} automatically`;
      statsEl.innerHTML = `
        <div class="vstat"><span>FIRST COVERED</span><strong class="v-${coveredNeed.nextTier.toLowerCase()}">${VARIANT_LABEL[coveredNeed.nextTier].toUpperCase()} <em>RB ${coveredNeed.nextRb}</em></strong></div>
        <div class="vstat"><span>MAX COVERED</span><strong class="v-${coveredNeed.maxTier.toLowerCase()}">${VARIANT_LABEL[coveredNeed.maxTier].toUpperCase()} <em>RB ${coveredNeed.maxRb}</em></strong></div>
      `;
    } else if (fusionNeed) {
      simToast.dataset.state = 'fusion';
      iconEl.textContent = '⚗';
      headEl.textContent = `KEEP • FUSE TO ${fusionNeed.target}`;
      subEl.textContent = `Ingredient for ${fusionNeed.target} (${VARIANT_LABEL[fusionNeed.tier]} • RB ${fusionNeed.rb})`;
    } else {
      simToast.dataset.state = 'safe';
      iconEl.textContent = '✓';
      headEl.textContent = 'SAFE TO SELL';
      subEl.textContent = `Not needed on ${cycleName} after RB ${currentRebirth}${sellCr ? ` • ~${sellCr} credits` : ''}`;
    }

    const reqRow = document.getElementById('sim-next-rb-reqs');
    reqRow.innerHTML = '';
    if (nextStep) {
      for (const [rId, rTier] of nextStep.reqs) {
        const div = document.createElement('div');
        div.className = `req-mini${rId === droidId || covers.includes(rId) ? ' is-selected' : ''}`;
        div.innerHTML = `<strong>${rId}</strong><span>${VARIANT_LABEL[rTier] || rTier}</span>`;
        reqRow.appendChild(div);
      }
    }
  }

  document.querySelectorAll('#sim-paths .pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#sim-paths .pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      simState.cycleId = btn.dataset.cycle;
      chirp(440, 0.06, 'triangle', 0.035);
      renderSim();
    });
  });

  simRb?.addEventListener('input', () => {
    simState.currentRebirth = Number(simRb.value);
    renderSim();
  });

  function selectDroid(id) {
    simState.droidId = id;
    if (simSelect) simSelect.value = id;
    document.querySelectorAll('#sim-quick-droids .qchip').forEach((b) => {
      b.classList.toggle('active', b.dataset.droid === id);
    });
    chirp(560, 0.06, 'sine', 0.03);
    renderSim();
  }

  simSelect?.addEventListener('change', () => selectDroid(simSelect.value));
  document.querySelectorAll('#sim-quick-droids .qchip').forEach((b) => {
    b.addEventListener('click', () => selectDroid(b.dataset.droid));
  });

  document.querySelectorAll('#sim-variants .vpill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#sim-variants .vpill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      simState.variant = btn.dataset.var;
      chirp(360 + VARIANT_ORDER.indexOf(simState.variant) * 40, 0.05, 'triangle', 0.03);
      renderSim();
    });
  });

  renderSim();

  // ---------- F8 / F9 / F10 Interactive Mode Switcher ----------
  const MODES = ['hud', 'mini', 'bar', 'deck'];
  const MODE_TAGS = { hud: 'HUD • PATH 1', mini: 'MINI', bar: 'TOP BAR', deck: 'COMMAND DECK' };
  const vp = document.getElementById('mode-viewport');
  const mhTag = document.getElementById('mh-mode-tag');
  const scanFlash = document.getElementById('vp-scan-flash');
  const f8Btn = document.getElementById('key-f8');
  const f8Lbl = document.getElementById('kc-f8-lbl');
  const f9Btn = document.getElementById('key-f9');
  const f10Btn = document.getElementById('key-f10');
  let modeIdx = 0;

  function setMode(mode) {
    modeIdx = Math.max(0, MODES.indexOf(mode));
    vp.dataset.mode = mode;
    if (mhTag) mhTag.textContent = MODE_TAGS[mode];
    document.querySelectorAll('.mode-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.mode === mode);
    });
    chirp(480 + modeIdx * 90, 0.08, 'triangle', 0.045);
  }

  document.querySelectorAll('.mode-tab').forEach((t) => {
    t.addEventListener('click', () => setMode(t.dataset.mode));
  });

  f10Btn?.addEventListener('click', () => {
    setMode(MODES[(modeIdx + 1) % MODES.length]);
  });

  f8Btn?.addEventListener('click', () => {
    const locked = vp.dataset.locked !== 'true';
    vp.dataset.locked = String(locked);
    if (f8Lbl) f8Lbl.textContent = locked ? 'Unlock Click-Through' : 'Lock Click-Through';
    chirp(locked ? 310 : 620, 0.09, 'square', 0.03);
  });

  f9Btn?.addEventListener('click', () => {
    if (!scanFlash) return;
    scanFlash.classList.remove('flash');
    void scanFlash.offsetWidth;
    scanFlash.classList.add('flash');
    chirp(760, 0.12, 'sine', 0.045);
  });

  vp?.addEventListener('click', (e) => {
    if (vp.dataset.locked !== 'true') return;
    const r = vp.getBoundingClientRect();
    const rip = document.createElement('span');
    rip.className = 'click-ripple';
    rip.style.left = `${e.clientX - r.left}px`;
    rip.style.top = `${e.clientY - r.top}px`;
    vp.appendChild(rip);
    setTimeout(() => rip.remove(), 650);
  });

  // ---------- Interactive Fusion Shortcut Web ----------
  const fvSource = document.getElementById('fv-source');
  const fvTargets = document.getElementById('fv-targets');
  const fvCaption = document.getElementById('fv-caption');

  function renderFusion(id) {
    const raw = fusionCoverage[id] || [];
    const counts = {};
    for (const item of raw) counts[item] = (counts[item] || 0) + 1;
    // Also count duplicates directly from fusionRecipes
    const rec = DATA.fusionRecipes[id] || [];
    const recCounts = {};
    for (const item of rec) recCounts[item] = (recCounts[item] || 0) + 1;

    if (fvSource) fvSource.textContent = id;
    if (fvTargets) {
      fvTargets.innerHTML = '';
      for (const baseId of Object.keys(counts)) {
        const qty = recCounts[baseId] || 1;
        const row = document.createElement('div');
        row.className = 'fv-target';
        row.innerHTML = `<span>${baseId}${qty > 1 ? ` &times;${qty}` : ''}</span><em>COVERED &#10003;</em>`;
        fvTargets.appendChild(row);
      }
    }
    if (fvCaption) {
      const listHtml = Object.keys(counts).map((k) => `<strong>${k}</strong>`).join(', ');
      fvCaption.innerHTML = `Own <strong>${id}</strong> at the required tier and it satisfies ${listHtml} across Rebirth steps automatically.`;
    }
  }

  document.querySelectorAll('.fnode').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.fnode').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      chirp(590, 0.08, 'triangle', 0.04);
      renderFusion(btn.dataset.fusion);
    });
  });

  renderFusion('RIV-3T');
})();
