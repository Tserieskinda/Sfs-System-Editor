// ════════════════════════════════ BACKGROUND ANIMATIONS v6.1 (HEAVILY OPTIMIZED) ════════════════════════════════
// Performance architecture:
//   • Opaque 2D context ({ alpha: false }) — skips full-screen alpha compositing
//   • Zero-CPU static modes: 'solid' & 'custom' render ONCE and stop requestAnimationFrame
//   • Pauses completely when document.hidden, while dragging viewport, or during active pan/zoom
//   • Zero per-frame getBoundingClientRect() / getComputedStyle() (cached on resize / hue change)
//   • Pre-baked offscreen layers (starfields, nebula sprites, aurora gradients, astrolabe rings)
//   • 1/4-resolution offscreen buffer for soft nebula & aurora curtains (16× less GPU fill-rate)
//   • O(visible planets) radial atmosphere mask in 'gamelike' instead of O(280 stars × planets)
//   • Batched path draws (3 alpha buckets in 'warp', 1 batched spoke path in 'grid')
// ─────────────────────────────────────────────────────────────────────────────────────────────────

const bgc = document.getElementById('bg');
const bgx = bgc.getContext('2d', { alpha: false });

let bgW = 0, bgH = 0;
let bgTheme = localStorage.getItem('sfs_bg_theme') || 'gamelike';
let customBgColor = localStorage.getItem('sfs_bg_color') || '#04060d';
let customBgImg = null;

// Cached UI accent RGB triplet (refreshed by ui-hue.js on hue change — zero getComputedStyle per frame)
let _cachedAcRgb = '120,200,255';
function _readAccentRgb() {
  try {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--ac-rgb').trim();
    if (v) _cachedAcRgb = v;
  } catch (_) {}
  return _cachedAcRgb;
}

// Cached viewport top/left offset (updated on initBg/resize — zero getBoundingClientRect per frame)
let _vpOffLeft = 0;
let _vpOffTop  = 48;
let _vpElRef   = null;

function _refreshVpOffset() {
  if (!_vpElRef) _vpElRef = document.getElementById('viewport');
  if (!_vpElRef) return;
  const isMob = window.innerWidth <= 640;
  _vpOffLeft = 0;
  _vpOffTop  = isMob ? 52 : 48;
}

// Offscreen reusable buffers
let _fxCanvas = null, _fxCtx = null, _fxW = 0, _fxH = 0;
let _glBaseCanvas = null, _glBaseCtx = null;      // pre-baked gamelike static starfield
let _starLayerCanvas = null, _starLayerCtx = null;// pre-baked transparent starfield (nebula/matrix/warp)
let _gridBaseCanvas = null, _gridBaseCtx = null;  // pre-baked astrolabe concentric rings + stars
let _meteorBaseCanvas = null, _meteorBaseCtx = null; // pre-baked dark starfield for meteor mode

// Animation state (compact & GC-free)
let _glTwinkleStars = [];
let _menuTwinkleStars = [];
let _nebulaSprites = [];
let bgNebulaClouds = [];
let bgAuroraCurtains = [];
let bgWarpBuckets = [[], [], []];
let bgMeteors = [];
let bgTick = 0;

// RAF lifecycle control
let _bgRafId = 0;
let _bgLastTs = 0;
let _bgForceRedraw = true;
let _bgLastGlCamKey = '';
let _bgResizeTimer = null;
let _bgLastInitW = 0, _bgLastInitH = 0;

function _makeCanvas(w, h, alpha) {
  const c = document.createElement('canvas');
  c.width  = Math.max(1, w | 0);
  c.height = Math.max(1, h | 0);
  return { c, ctx: c.getContext('2d', { alpha: !!alpha }) };
}

function _isStaticTheme() {
  return bgTheme === 'solid' || (bgTheme === 'custom' && !!customBgImg);
}

function _isInEditor() {
  if (!_vpElRef) _vpElRef = document.getElementById('viewport');
  return !!(_vpElRef && _vpElRef.classList.contains('active'));
}

function _bgStopLoop() {
  if (_bgRafId) {
    cancelAnimationFrame(_bgRafId);
    _bgRafId = 0;
  }
}

function _bgEnsureLoop() {
  if (document.hidden) {
    _bgStopLoop();
    return;
  }
  if (_isStaticTheme()) {
    _bgStopLoop();
    _renderStaticOnce();
    return;
  }
  if (!_bgRafId) {
    _bgForceRedraw = true;
    _bgRafId = requestAnimationFrame(drawBg);
  }
}

function _renderStaticOnce() {
  if (!bgW || !bgH) return;
  if (bgTheme === 'solid') {
    bgx.fillStyle = customBgColor || '#04060d';
    bgx.fillRect(0, 0, bgW, bgH);
    return;
  }
  if (bgTheme === 'custom' && customBgImg) {
    const iw = customBgImg.naturalWidth, ih = customBgImg.naturalHeight;
    if (iw > 0 && ih > 0) {
      const scale = Math.max(bgW / iw, bgH / ih);
      const dw = iw * scale, dh = ih * scale;
      bgx.drawImage(customBgImg, (bgW - dw) * 0.5, (bgH - dh) * 0.5, dw, dh);
      bgx.fillStyle = 'rgba(0,0,0,0.45)';
      bgx.fillRect(0, 0, bgW, bgH);
    } else {
      bgx.fillStyle = customBgColor || '#04060d';
      bgx.fillRect(0, 0, bgW, bgH);
    }
  }
}

// ── Pre-bake Helpers ────────────────────────────────────────────────────────

function _bakeGamelikeStars() {
  const { c, ctx } = _makeCanvas(bgW, bgH, false);
  _glBaseCanvas = c;
  _glBaseCtx = ctx;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, bgW, bgH);

  const count = Math.max(110, Math.min(240, Math.round((bgW * bgH) / 6200)));
  _glTwinkleStars = [];

  // Bucket static stars by tint & brightness so we only set fillStyle 6 times total
  const buckets = {
    wDim: [], wMid: [], wBri: [],
    warm: [], cool: [],
  };

  for (let i = 0; i < count; i++) {
    const x = Math.random() * bgW;
    const y = Math.random() * bgH;
    const r = 0.5 + Math.pow(Math.random(), 2.8) * 1.3;
    const sz = r <= 0.85 ? 1 : (r <= 1.3 ? 1.6 : 2.1);
    const baseA = 0.25 + Math.random() * 0.65;
    const tint = Math.random() < 0.12 ? 1 : (Math.random() < 0.15 ? 2 : 0);

    // Reserve ~24 brighter stars for lightweight animated twinkle; bake all others statically
    if (_glTwinkleStars.length < 24 && baseA > 0.52) {
      _glTwinkleStars.push({
        x: Math.round(x),
        y: Math.round(y),
        sz,
        baseA,
        tint,
        ph: Math.random() * Math.PI * 2,
        sp: 0.03 + Math.random() * 0.045,
      });
      continue;
    }

    if (tint === 1) buckets.warm.push(x, y, sz);
    else if (tint === 2) buckets.cool.push(x, y, sz);
    else if (baseA < 0.45) buckets.wDim.push(x, y, sz);
    else if (baseA < 0.7) buckets.wMid.push(x, y, sz);
    else buckets.wBri.push(x, y, sz);
  }

  const drawBucket = (arr, color) => {
    ctx.fillStyle = color;
    for (let i = 0; i < arr.length; i += 3) {
      ctx.fillRect(arr[i], arr[i + 1], arr[i + 2], arr[i + 2]);
    }
  };
  drawBucket(buckets.wDim, 'rgba(255,255,255,0.34)');
  drawBucket(buckets.wMid, 'rgba(255,255,255,0.58)');
  drawBucket(buckets.wBri, 'rgba(255,255,255,0.85)');
  drawBucket(buckets.warm, 'rgba(255,236,205,0.68)');
  drawBucket(buckets.cool, 'rgba(205,228,255,0.68)');
}

function _bakeStarLayer() {
  const { c, ctx } = _makeCanvas(bgW, bgH, true);
  _starLayerCanvas = c;
  _starLayerCtx = ctx;
  _menuTwinkleStars = [];

  const total = 110;
  const dim = [], mid = [], warm = [], cool = [];
  for (let i = 0; i < total; i++) {
    const x = Math.random() * bgW;
    const y = Math.random() * bgH;
    const sz = Math.random() < 0.72 ? 1.2 : 1.9;
    const a = 0.14 + Math.random() * 0.5;
    const tint = Math.random() < 0.16 ? 1 : (Math.random() < 0.28 ? 2 : 0);
    if (_menuTwinkleStars.length < 18 && a > 0.36) {
      _menuTwinkleStars.push({
        x: Math.round(x), y: Math.round(y), sz, baseA: a, tint,
        ph: Math.random() * Math.PI * 2,
        sp: 0.028 + Math.random() * 0.036,
      });
      continue;
    }
    if (tint === 1) warm.push(x, y, sz);
    else if (tint === 2) cool.push(x, y, sz);
    else if (a < 0.35) dim.push(x, y, sz);
    else mid.push(x, y, sz);
  }
  const paint = (arr, col) => {
    ctx.fillStyle = col;
    for (let i = 0; i < arr.length; i += 3) ctx.fillRect(arr[i], arr[i + 1], arr[i + 2], arr[i + 2]);
  };
  paint(dim,  'rgba(215,232,255,0.28)');
  paint(mid,  'rgba(215,232,255,0.56)');
  paint(warm, 'rgba(255,232,195,0.52)');
  paint(cool, 'rgba(195,228,255,0.56)');
}

function _bakeNebulaSprites() {
  const hues = [215, 255, 195, 285, 230, 175];
  _nebulaSprites = hues.map(hue => {
    const S = 128;
    const { c, ctx } = _makeCanvas(S, S, true);
    const half = S * 0.5;
    const g = ctx.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0,   `hsla(${hue},78%,56%,1)`);
    g.addColorStop(0.5, `hsla(${hue + 18},68%,38%,0.45)`);
    g.addColorStop(1,   `hsla(${hue},50%,20%,0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    return c;
  });
}

function _initFxBuffer() {
  // 1/4 resolution for blurry atmospheric nebula & aurora (16× lower GPU fill-rate)
  _fxW = Math.max(160, Math.round(bgW * 0.25));
  _fxH = Math.max(90,  Math.round(bgH * 0.25));
  const { c, ctx } = _makeCanvas(_fxW, _fxH, false);
  _fxCanvas = c;
  _fxCtx = ctx;
}

function _bakeNebulaState() {
  if (!_nebulaSprites.length) _bakeNebulaSprites();
  const maxDim = Math.max(_fxW, _fxH);
  bgNebulaClouds = Array.from({ length: 6 }, (_, i) => ({
    x: Math.random() * _fxW,
    y: Math.random() * _fxH,
    rx: (0.28 + Math.random() * 0.28) * maxDim,
    ry: (0.20 + Math.random() * 0.20) * maxDim,
    angle: Math.random() * Math.PI * 2,
    vx: (Math.random() - 0.5) * 0.14,
    vy: (Math.random() - 0.5) * 0.10,
    va: (Math.random() - 0.5) * 0.0012,
    spriteIdx: i % _nebulaSprites.length,
    alpha: 0.065 + Math.random() * 0.055,
    ph: Math.random() * Math.PI * 2,
  }));
}

function _bakeAuroraState() {
  const hues = [150, 170, 190, 140];
  bgAuroraCurtains = hues.map((hue, i) => {
    const yBase = _fxH * (0.18 + i * 0.17);
    const amp   = _fxH * (0.07 + Math.random() * 0.07);
    const thickness = _fxH * (0.14 + Math.random() * 0.12);
    const alpha = 0.06 + Math.random() * 0.045;
    // Pre-create vertical gradient ONCE — zero gradient allocations per frame!
    const grad = _fxCtx.createLinearGradient(0, yBase - amp, 0, yBase + amp + thickness * 1.4);
    grad.addColorStop(0,    `hsla(${hue},85%,58%,0)`);
    grad.addColorStop(0.26, `hsla(${hue},90%,55%,${(alpha * 1.35).toFixed(3)})`);
    grad.addColorStop(0.62, `hsla(${hue + 22},80%,42%,${(alpha * 0.62).toFixed(3)})`);
    grad.addColorStop(1,    `hsla(${hue + 35},70%,30%,0)`);
    return {
      yBase,
      amp,
      freq: 0.008 + Math.random() * 0.009,
      speed: (0.012 + Math.random() * 0.012) * (i % 2 === 0 ? 1 : -1),
      ph: Math.random() * Math.PI * 2,
      grad,
    };
  });
}

function _bakeWarpStreaks() {
  bgWarpBuckets = [[], [], []];
  const count = 64;
  for (let i = 0; i < count; i++) {
    const band = i % 3;
    bgWarpBuckets[band].push({
      x: Math.random() * bgW,
      y: Math.random() * bgH,
      speed: 0.55 + band * 0.55 + Math.random() * 0.5,
      len: 10 + band * 10 + Math.random() * 14,
    });
  }
}

function _bakeGridBase() {
  const { c, ctx } = _makeCanvas(bgW, bgH, false);
  _gridBaseCanvas = c;
  _gridBaseCtx = ctx;

  ctx.fillStyle = customBgColor || '#04070f';
  ctx.fillRect(0, 0, bgW, bgH);

  // Blit dim starfield first
  if (_starLayerCanvas) {
    ctx.globalAlpha = 0.65;
    ctx.drawImage(_starLayerCanvas, 0, 0);
    ctx.globalAlpha = 1;
  }

  // Pre-render the 5 concentric orbital coordinate rings ONCE!
  const cx = bgW * 0.5, cy = bgH * 0.5;
  const maxR = Math.hypot(bgW, bgH) * 0.52;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = 1;
  for (let k = 1; k <= 5; k++) {
    const rad = (maxR / 5) * k;
    ctx.strokeStyle = `rgba(${_cachedAcRgb},${(0.055 + (k % 2) * 0.032).toFixed(3)})`;
    ctx.setLineDash(k % 2 === 0 ? [3, 9] : []);
    ctx.beginPath();
    ctx.arc(0, 0, rad, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();
}

function _bakeMeteorBase() {
  const { c, ctx } = _makeCanvas(bgW, bgH, false);
  _meteorBaseCanvas = c;
  _meteorBaseCtx = ctx;
  ctx.fillStyle = customBgColor || '#02040a';
  ctx.fillRect(0, 0, bgW, bgH);
  if (_starLayerCanvas) ctx.drawImage(_starLayerCanvas, 0, 0);
}

// ── Public Settings / Custom BG API ─────────────────────────────────────────

(function () {
  const saved = localStorage.getItem('sfs_bg_custom');
  if (saved) {
    const img = new Image();
    img.onload = () => {
      customBgImg = img;
      if (bgTheme === 'custom') _bgEnsureLoop();
    };
    img.src = saved;
  }
  const colPicker = document.getElementById('bg-color-picker');
  if (colPicker) colPicker.value = customBgColor;
})();

function setBgTheme(theme) {
  bgTheme = theme;
  localStorage.setItem('sfs_bg_theme', theme);
  document.querySelectorAll('.theme-btn').forEach(b => {
    const active = b.dataset.theme === theme;
    b.classList.toggle('active', active);
    b.style.borderColor = active ? 'var(--ac65)' : 'var(--ac20)';
    b.style.background  = active ? 'var(--hp1)'  : 'var(--dp3)';
  });
  _updateCustomBgUI();
  _bgLastGlCamKey = '';
  initBg(true);
}

function setCustomBgColor(hex) {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return;
  customBgColor = hex;
  localStorage.setItem('sfs_bg_color', hex);
  const picker = document.getElementById('bg-color-picker');
  if (picker && picker.value !== hex) picker.value = hex;
  // Re-bake base canvases that depend on customBgColor
  if (bgTheme === 'grid' && bgW > 0) _bakeGridBase();
  else if (bgTheme === 'meteor' && bgW > 0) _bakeMeteorBase();
  _bgForceRedraw = true;
  if (_isStaticTheme()) _renderStaticOnce();
}

function resetCustomBgColor() {
  setCustomBgColor('#04060d');
}

function _updateCustomBgUI() {
  const clearBtn = document.getElementById('clear-custom-bg-btn');
  const lbl = document.getElementById('custom-bg-label');
  const hasImage = !!localStorage.getItem('sfs_bg_custom');
  if (clearBtn) clearBtn.style.display = hasImage ? 'flex' : 'none';
  if (lbl) lbl.textContent = hasImage ? 'Custom image loaded' : 'Upload any image as background';
}

function loadCustomBgImage(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const dataUrl = e.target.result;
    const img = new Image();
    img.onload = () => {
      const MAX = 1920;
      let w = img.naturalWidth, h = img.naturalHeight;
      if (w > MAX || h > MAX) {
        const s = MAX / Math.max(w, h);
        w = Math.round(w * s); h = Math.round(h * s);
      }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      const compressed = c.toDataURL('image/jpeg', 0.85);
      try {
        localStorage.setItem('sfs_bg_custom', compressed);
      } catch (_) {
        try { localStorage.setItem('sfs_bg_custom', c.toDataURL('image/jpeg', 0.55)); } catch (__) {}
      }
      const finalImg = new Image();
      finalImg.onload = () => {
        customBgImg = finalImg;
        setBgTheme('custom');
      };
      finalImg.src = localStorage.getItem('sfs_bg_custom') || compressed;
    };
    img.src = dataUrl;
  };
  reader.readAsDataURL(file);
  input.value = '';
}

function clearCustomBg() {
  localStorage.removeItem('sfs_bg_custom');
  customBgImg = null;
  if (bgTheme === 'custom') setBgTheme('gamelike');
  else _updateCustomBgUI();
}

// ── Init (only bakes layers needed by the active theme!) ────────────────────

function initBg(force) {
  const nextW = window.innerWidth;
  const nextH = window.innerHeight;
  // Ignore minor mobile address-bar height jitter when width hasn't changed
  if (!force && nextW === _bgLastInitW && Math.abs(nextH - _bgLastInitH) < 70 && bgW > 0) {
    _refreshVpOffset();
    return;
  }
  _bgLastInitW = nextW;
  _bgLastInitH = nextH;
  bgW = bgc.width  = nextW;
  bgH = bgc.height = nextH;

  _readAccentRgb();
  _refreshVpOffset();
  bgMeteors = [];
  _bgForceRedraw = true;
  _bgLastGlCamKey = '';

  // Bake only what the active background mode actually uses (fast startup & low RAM!)
  if (bgTheme === 'gamelike') {
    _bakeGamelikeStars();
  } else if (bgTheme === 'nebula') {
    _initFxBuffer();
    _bakeNebulaState();
    _bakeStarLayer();
  } else if (bgTheme === 'matrix') {
    _initFxBuffer();
    _bakeAuroraState();
    _bakeStarLayer();
  } else if (bgTheme === 'warp') {
    _bakeStarLayer();
    _bakeWarpStreaks();
  } else if (bgTheme === 'grid') {
    _bakeStarLayer();
    _bakeGridBase();
  } else if (bgTheme === 'meteor') {
    _bakeStarLayer();
    _bakeMeteorBase();
  }

  _bgEnsureLoop();
}

// ── Fast Twinkle Helper (zero string allocations!) ──────────────────────────
const _TWINKLE_COLS = ['#ffffff', '#ffeccd', '#cde4ff'];
function _drawTwinkleStars(stars, tick, maxAlpha) {
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const a = s.baseA * (0.55 + 0.45 * Math.sin(tick * s.sp + s.ph)) * maxAlpha;
    if (a < 0.04) continue;
    bgx.globalAlpha = a;
    bgx.fillStyle = _TWINKLE_COLS[s.tint];
    bgx.fillRect(s.x, s.y, s.sz, s.sz);
  }
  bgx.globalAlpha = 1;
}

// ── Main Frame Loop ─────────────────────────────────────────────────────────

function drawBg(ts) {
  _bgRafId = 0;
  if (document.hidden || _isStaticTheme()) {
    if (_isStaticTheme()) _renderStaticOnce();
    return;
  }
  _bgRafId = requestAnimationFrame(drawBg);

  // Yield 100% of main thread & GPU during active viewport dragging or zoom/pan bursts
  const inEditor = _isInEditor();
  if (inEditor) {
    if (typeof vpDragging !== 'undefined' && vpDragging) return;
    if (!_bgForceRedraw && window._lastViewportDrawMs && (performance.now() - window._lastViewportDrawMs) < 160) {
      return;
    }
  }

  // Adaptive frame interval:
  //   • Editor active: gentle 8fps for gamelike, 12fps for animated ambient themes
  //   • Menu screens: smooth 24fps for ambient themes, 12fps for gamelike star twinkle
  const minInterval = bgTheme === 'gamelike'
    ? (inEditor ? 130 : 85)
    : (inEditor ? 84  : 42);

  if (!_bgForceRedraw && ts && (ts - _bgLastTs) < minInterval) return;
  _bgLastTs = ts || performance.now();
  _bgForceRedraw = false;
  bgTick++;

  if (inEditor && typeof mapViewMode !== 'undefined' && mapViewMode) {
    bgx.fillStyle = '#000000';
    bgx.fillRect(0, 0, bgW, bgH);
    return;
  }

  // ── 1. GAMELIKE STARFIELD (pre-baked blit + SFS starIntensity + O(planets) atmo masks) ──
  if (bgTheme === 'gamelike') {
    if (!_glBaseCanvas) _bakeGamelikeStars();
    // Mirror PostProcessing.cs: starsMaterial.SetColor("_Color", new Color(1,1,1, starIntensity))
    const starInt = (inEditor && typeof window._sfsBgStarIntensity === 'number')
      ? Math.max(0, Math.min(1, window._sfsBgStarIntensity))
      : 1;

    if (starInt <= 0.005) {
      bgx.fillStyle = '#000000';
      bgx.fillRect(0, 0, bgW, bgH);
      return;
    }

    if (starInt >= 0.995) {
      bgx.drawImage(_glBaseCanvas, 0, 0);
    } else {
      bgx.fillStyle = '#000000';
      bgx.fillRect(0, 0, bgW, bgH);
      bgx.globalAlpha = starInt;
      bgx.drawImage(_glBaseCanvas, 0, 0);
      bgx.globalAlpha = 1;
    }
    _drawTwinkleStars(_glTwinkleStars, bgTick, starInt);

    // Mask stars behind planet discs & fade through atmospheres in O(visible planets)
    if (
      inEditor &&
      typeof envFlags !== 'undefined' && envFlags.atmo &&
      typeof bodies !== 'undefined' &&
      typeof bodyWorldPos !== 'undefined' &&
      typeof worldToScreen === 'function' &&
      typeof getSMAScale === 'function'
    ) {
      const scl = getSMAScale();
      const _vpZ = typeof vpZ !== 'undefined' ? vpZ : 1;
      const bodyNames = Object.keys(bodies);
      for (let i = 0; i < bodyNames.length; i++) {
        const name = bodyNames[i];
        const b = bodies[name];
        const wp = bodyWorldPos[name];
        if (!wp || !b || !b.data || !b.data.BASE_DATA) continue;
        const radius_m = b.data.BASE_DATA.radius || 0;
        if (radius_m <= 0) continue;
        const rMult = typeof getRadiusDifficultyMult === 'function' ? getRadiusDifficultyMult(b.data.BASE_DATA) : 1;
        const aMult = typeof getAtmoDifficultyMult === 'function' ? getAtmoDifficultyMult(b.data) : 1;
        const physR_px = radius_m * rMult * scl * _vpZ;
        const grad = b.data.ATMOSPHERE_VISUALS_DATA && b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT;
        const gradH_m = (grad && grad.height ? grad.height : 0) * aMult;
        const hasAtmo = gradH_m > 0 && grad.texture && grad.texture !== 'None';
        const outerR_px = hasAtmo ? physR_px * (radius_m * rMult + gradH_m) / (radius_m * rMult) : physR_px;
        if (outerR_px < 4) continue;
        const sp = worldToScreen(wp.x, wp.y);
        const sx = sp.x + _vpOffLeft;
        const sy = sp.y + _vpOffTop;
        if (sx + outerR_px < 0 || sx - outerR_px > bgW || sy + outerR_px < 0 || sy - outerR_px > bgH) continue;

        if (hasAtmo && outerR_px > physR_px + 1.5 && outerR_px < 12000) {
          // Single radial black fade hides stars smoothly inside atmosphere (no per-star loop!)
          const g = bgx.createRadialGradient(sx, sy, Math.max(0, physR_px), sx, sy, outerR_px);
          g.addColorStop(0,   'rgba(0,0,0,1)');
          g.addColorStop(0.5, 'rgba(0,0,0,0.72)');
          g.addColorStop(1,   'rgba(0,0,0,0)');
          bgx.fillStyle = g;
          bgx.beginPath();
          bgx.arc(sx, sy, outerR_px, 0, Math.PI * 2);
          bgx.fill();
        } else if (physR_px >= 4 && physR_px < 12000) {
          bgx.fillStyle = '#000000';
          bgx.beginPath();
          bgx.arc(sx, sy, physR_px, 0, Math.PI * 2);
          bgx.fill();
        }
      }
    }
    return;
  }

  // ── 2. NEBULA (1/4-res offscreen + pre-baked cloud sprites = 16× faster!) ──
  if (bgTheme === 'nebula') {
    if (!_fxCanvas || !bgNebulaClouds.length) { _initFxBuffer(); _bakeNebulaState(); _bakeStarLayer(); }
    _fxCtx.fillStyle = customBgColor || '#03040c';
    _fxCtx.fillRect(0, 0, _fxW, _fxH);

    for (let i = 0; i < bgNebulaClouds.length; i++) {
      const c = bgNebulaClouds[i];
      c.x += c.vx; c.y += c.vy; c.angle += c.va;
      if (c.x < -c.rx) c.x = _fxW + c.rx;
      if (c.x > _fxW + c.rx) c.x = -c.rx;
      if (c.y < -c.ry) c.y = _fxH + c.ry;
      if (c.y > _fxH + c.ry) c.y = -c.ry;
      const pulse = c.alpha * (0.76 + 0.24 * Math.sin(bgTick * 0.014 + c.ph));
      _fxCtx.save();
      _fxCtx.globalAlpha = pulse;
      _fxCtx.translate(c.x, c.y);
      _fxCtx.rotate(c.angle);
      _fxCtx.drawImage(_nebulaSprites[c.spriteIdx], -c.rx, -c.ry, c.rx * 2, c.ry * 2);
      _fxCtx.restore();
    }
    _fxCtx.globalAlpha = 1;

    // 1 GPU bilinear upscale + 1 cached star layer blit + 18 twinkle dots
    bgx.drawImage(_fxCanvas, 0, 0, bgW, bgH);
    if (_starLayerCanvas) bgx.drawImage(_starLayerCanvas, 0, 0);
    _drawTwinkleStars(_menuTwinkleStars, bgTick, 0.9);
    return;
  }

  // ── 3. AURORA BOREALIS (1/4-res offscreen + cached vertical gradients) ────
  if (bgTheme === 'matrix') {
    if (!_fxCanvas || !bgAuroraCurtains.length) { _initFxBuffer(); _bakeAuroraState(); _bakeStarLayer(); }
    _fxCtx.fillStyle = customBgColor || '#02060a';
    _fxCtx.fillRect(0, 0, _fxW, _fxH);

    const step = 18;
    for (let i = 0; i < bgAuroraCurtains.length; i++) {
      const c = bgAuroraCurtains[i];
      c.ph += c.speed;
      _fxCtx.beginPath();
      for (let x = 0; x <= _fxW + step; x += step) {
        const y = c.yBase
          + Math.sin(x * c.freq + c.ph) * c.amp
          + Math.sin(x * c.freq * 1.65 - c.ph * 0.6) * (c.amp * 0.38);
        if (x === 0) _fxCtx.moveTo(x, y);
        else _fxCtx.lineTo(x, y);
      }
      _fxCtx.lineTo(_fxW, _fxH);
      _fxCtx.lineTo(0, _fxH);
      _fxCtx.closePath();
      _fxCtx.fillStyle = c.grad;
      _fxCtx.fill();
    }

    bgx.drawImage(_fxCanvas, 0, 0, bgW, bgH);
    if (_starLayerCanvas) bgx.drawImage(_starLayerCanvas, 0, 0);
    _drawTwinkleStars(_menuTwinkleStars, bgTick, 0.8);
    return;
  }

  // ── 4. SOLAR WIND / STAR DRIFT (3 batched stroke passes instead of 95!) ──
  if (bgTheme === 'warp') {
    if (!_starLayerCanvas || !bgWarpBuckets[0].length) { _bakeStarLayer(); _bakeWarpStreaks(); }
    bgx.fillStyle = customBgColor || '#03050b';
    bgx.fillRect(0, 0, bgW, bgH);
    bgx.globalAlpha = 0.55;
    bgx.drawImage(_starLayerCanvas, 0, 0);
    bgx.globalAlpha = 1;

    const alphas = [0.16, 0.28, 0.44];
    const widths = [0.85, 1.0,  1.35];
    for (let b = 0; b < 3; b++) {
      const list = bgWarpBuckets[b];
      bgx.strokeStyle = `rgba(${_cachedAcRgb},${alphas[b]})`;
      bgx.lineWidth = widths[b];
      bgx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.x -= p.speed * 1.5;
        p.y += p.speed * 0.24;
        if (p.x + p.len < 0) { p.x = bgW + p.len; p.y = Math.random() * bgH; }
        if (p.y > bgH + 20)  { p.y = -20; p.x = Math.random() * bgW; }
        bgx.moveTo(p.x, p.y);
        bgx.lineTo(p.x + p.len, p.y - p.len * 0.16);
      }
      bgx.stroke();
    }
    return;
  }

  // ── 5. CELESTIAL ASTROLABE GRID (pre-baked rings + 1 batched spoke stroke) ─
  if (bgTheme === 'grid') {
    if (!_gridBaseCanvas) { _bakeStarLayer(); _bakeGridBase(); }
    bgx.drawImage(_gridBaseCanvas, 0, 0);

    const cx = bgW * 0.5, cy = bgH * 0.5;
    const maxR = Math.hypot(bgW, bgH) * 0.52;
    const innerR = maxR * 0.15;
    const rot = bgTick * 0.0014;

    bgx.strokeStyle = `rgba(${_cachedAcRgb},0.06)`;
    bgx.lineWidth = 1;
    bgx.beginPath();
    for (let a = 0; a < 12; a++) {
      const ang = rot + (a * Math.PI) / 6;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      bgx.moveTo(cx + ca * innerR, cy + sa * innerR);
      bgx.lineTo(cx + ca * maxR,   cy + sa * maxR);
    }
    bgx.stroke();
    _drawTwinkleStars(_menuTwinkleStars, bgTick, 0.72);
    return;
  }

  // ── 6. DEEP METEOR SHOWER (pre-baked starfield + zero gradients/frame) ───
  if (bgTheme === 'meteor') {
    if (!_meteorBaseCanvas) { _bakeStarLayer(); _bakeMeteorBase(); }
    bgx.drawImage(_meteorBaseCanvas, 0, 0);
    _drawTwinkleStars(_menuTwinkleStars, bgTick, 0.85);

    if (bgMeteors.length < 3 && Math.random() < 0.032) {
      const vx = -(5.5 + Math.random() * 5.0);
      const vy = 3.8 + Math.random() * 3.6;
      const mag = Math.hypot(vx, vy) || 1;
      const len = 44 + Math.random() * 64;
      bgMeteors.push({
        x: Math.random() * bgW * 1.15,
        y: -10 - Math.random() * 60,
        vx, vy,
        dx: (vx / mag) * len,
        dy: (vy / mag) * len,
        life: 0,
        maxLife: 32 + Math.random() * 22,
      });
    }

    for (let i = bgMeteors.length - 1; i >= 0; i--) {
      const m = bgMeteors[i];
      m.x += m.vx; m.y += m.vy; m.life++;
      const t = m.life / m.maxLife;
      if (t >= 1 || m.x < -120 || m.y > bgH + 120) {
        bgMeteors.splice(i, 1);
        continue;
      }
      const alpha = Math.sin(t * Math.PI) * 0.75;
      const mx = m.x - m.dx * 0.45;
      const my = m.y - m.dy * 0.45;
      const tx = m.x - m.dx;
      const ty = m.y - m.dy;

      // 2-segment tapered streak — zero CanvasGradient allocations!
      bgx.lineWidth = 1.5;
      bgx.strokeStyle = '#eef7ff';
      bgx.globalAlpha = alpha;
      bgx.beginPath(); bgx.moveTo(m.x, m.y); bgx.lineTo(mx, my); bgx.stroke();

      bgx.lineWidth = 1.0;
      bgx.strokeStyle = '#8cc8ff';
      bgx.globalAlpha = alpha * 0.35;
      bgx.beginPath(); bgx.moveTo(mx, my); bgx.lineTo(tx, ty); bgx.stroke();
    }
    bgx.globalAlpha = 1;
    return;
  }

  // Fallback
  bgx.fillStyle = customBgColor || '#04060d';
  bgx.fillRect(0, 0, bgW, bgH);
}

// ── Cross-module Hooks (called by ui-hue.js, nav-state.js, viewport.js) ─────

window._bgRefreshAccent = function (rgbStr) {
  if (rgbStr) _cachedAcRgb = rgbStr;
  else _readAccentRgb();
  if (bgTheme === 'grid' && bgW > 0) _bakeGridBase();
  _bgForceRedraw = true;
};

window._bgMarkDirty = function () {
  _bgForceRedraw = true;
  if (_isStaticTheme()) _renderStaticOnce();
};

window._bgOnScreenChange = function () {
  _refreshVpOffset();
  _bgForceRedraw = true;
  _bgEnsureLoop();
};

document.addEventListener('visibilitychange', () => {
  if (document.hidden) _bgStopLoop();
  else _bgEnsureLoop();
});

window.addEventListener('resize', () => {
  clearTimeout(_bgResizeTimer);
  _bgResizeTimer = setTimeout(() => initBg(false), 140);
});

initBg(true);