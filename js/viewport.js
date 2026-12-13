// ════════════════════════════════ CANVAS / KEPLERIAN RENDERER ════════════════════════════════
const vp = document.getElementById('viewport');
const ctx2 = vp.getContext('2d');
let vpOffX = 0, vpOffY = 0, vpZ = 1;
let iconScale = parseFloat(localStorage.getItem('sfs_icon_scale') || '0.75');

function setIconScale(v){
  iconScale = Math.max(0.3, Math.min(1.5, v));
  localStorage.setItem('sfs_icon_scale', iconScale);
  const sl = document.getElementById('icon-scale-slider');
  if(sl) sl.value = iconScale;
  const lbl = document.getElementById('icon-scale-val');
  if(lbl) lbl.textContent = Math.round(iconScale * 100) + '%';
  drawViewport();
}
let bodyWorldPos = {};  // populated each drawViewport(); read by zoomToBody()
let viewDifficulty = 'normal'; // 'normal' | 'hard' | 'realistic'
// Data files use Title Case keys ('Normal','Hard','Realistic') — compute once on change
let viewDiffKey = 'Normal'; // Title-case version used for smaDifficultyScale / radiusDifficultyScale lookups
let dragging = false, dragSX, dragSY;
let _imgConsumedDown = false; // true when imgMouseDown consumed the last mousedown — suppresses the click handler
const BODY_PX = { star:28, planet:16, gasgiant:22, ringedgiant:22, marslike:14, mercurylike:12, moon:11, asteroid:7, blackhole:18, barycentre:5 };

// Bounded plain-object LRU cache helpers — keeps VRAM usage safe on integrated GPUs
// while remaining compatible with tools.js / sidebar.js resetting caches to `{}`.
function _objCacheGet(cache, key){
  if(!cache) return undefined;
  const v = cache[key];
  if(v !== undefined){ delete cache[key]; cache[key] = v; }
  return v;
}
function _objCacheSet(cache, key, val, maxEntries){
  if(!cache) return;
  if(cache[key] !== undefined) delete cache[key];
  cache[key] = val;
  const keys = Object.keys(cache);
  while(keys.length > maxEntries){
    const oldKey = keys.shift();
    const oldVal = cache[oldKey];
    delete cache[oldKey];
    if(oldVal && typeof HTMLCanvasElement !== 'undefined' && oldVal instanceof HTMLCanvasElement){
      oldVal.width = 0; oldVal.height = 0;
    }
  }
}
function _disposeCanvasCache(cache){
  if(!cache) return;
  for(const k of Object.keys(cache)){
    const v = cache[k];
    if(v && typeof HTMLCanvasElement !== 'undefined' && v instanceof HTMLCanvasElement){
      v.width = 0; v.height = 0;
    }
  }
}
function clearViewportRenderCaches(){
  if(typeof drawViewport !== 'function') return;
  _disposeCanvasCache(drawViewport._atmoPolarCache);
  _disposeCanvasCache(drawViewport._cloudCache);
  _disposeCanvasCache(drawViewport._waterCache);
  _disposeCanvasCache(drawViewport._fogCache);
  _disposeCanvasCache(drawViewport._tcDownCache);
  _disposeCanvasCache(drawViewport._surfCache);
  _disposeCanvasCache(drawViewport._fcTexCache);
  _disposeCanvasCache(drawViewport._fcCompCache);
  if(Array.isArray(drawViewport._fcScratchPool)){
    for(const c of drawViewport._fcScratchPool){
      if(c && typeof HTMLCanvasElement !== 'undefined' && c instanceof HTMLCanvasElement){
        c.width = 0; c.height = 0;
      }
    }
  }
  drawViewport._atmoPolarCache = {};
  drawViewport._atmoSrcCache   = {};
  drawViewport._cloudCache     = {};
  drawViewport._cloudSrcCache  = {};
  drawViewport._waterCache     = {};
  drawViewport._waterMaskPx    = {};
  drawViewport._fogCache       = {};
  drawViewport._tcDownCache    = {};
  drawViewport._surfCache      = {};
  drawViewport._surfCacheOrder = [];
  drawViewport._fcTexCache     = {};
  drawViewport._fcCompCache    = {};
  drawViewport._fcScratchPool  = [];
  drawViewport._orbitRGBCache  = {};
  drawViewport._glowRGBCache   = {};
  drawViewport._iconColCache   = {};
  drawViewport._atmoStopCache  = {};
  drawViewport._ringStopCache  = {};
  if(typeof clearRockCache === 'function') clearRockCache();
}

// Draw a high-sided polygon approximating a circle — avoids the per-frame bezier
// tessellation cost of ctx.arc() when the radius is large on screen.
function polygonCircle(ctx, cx, cy, r, sides){
  const step = (Math.PI * 2) / sides;
  ctx.moveTo(cx + r, cy);
  for(let i = 1; i <= sides; i++) ctx.lineTo(cx + r * Math.cos(step * i), cy + r * Math.sin(step * i));
}

function _circleCoversVP(sp, R, W, H, diagPx){
  if(R <= diagPx * 0.5) return false;
  const r2 = R * R;
  const x0 = sp.x, y0 = sp.y, x1 = W - sp.x, y1 = H - sp.y;
  return (x0*x0 + y0*y0 <= r2) && (x1*x1 + y0*y0 <= r2) &&
         (x0*x0 + y1*y1 <= r2) && (x1*x1 + y1*y1 <= r2);
}

// Fast circle clip that skips clipping entirely when the disc covers all 4 viewport corners,
// and avoids Skia giant-arc tessellation when zoomed far in (R > diagPx * 4) by clipping
// to the small visible limb arc + screen-local back closure.
function _clipCircleFast(ctx, sp, R, W, H, diagPx){
  if(_circleCoversVP(sp, R, W, H, diagPx)) return;
  if(R <= diagPx * 4){
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, R, 0, Math.PI * 2);
    ctx.clip();
    return;
  }
  const toVX = W * 0.5 - sp.x;
  const toVY = H * 0.5 - sp.y;
  const baseA = Math.atan2(toVY, toVX);
  const halfA = Math.min(Math.PI * 0.45, (diagPx * 0.85) / R + 0.02);
  const startA = baseA - halfA;
  const endA   = baseA + halfA;
  const segs   = 48;
  const step   = (endA - startA) / segs;
  const ux = Math.cos(baseA), uy = Math.sin(baseA);
  const backD = diagPx * 2.5;
  ctx.beginPath();
  let fx = 0, fy = 0, lx = 0, ly = 0;
  for(let i = 0; i <= segs; i++){
    const a = startA + i * step;
    const px = sp.x + R * Math.cos(a);
    const py = sp.y + R * Math.sin(a);
    if(i === 0){ fx = px; fy = py; ctx.moveTo(px, py); }
    else { ctx.lineTo(px, py); }
    if(i === segs){ lx = px; ly = py; }
  }
  ctx.lineTo(lx - ux * backD, ly - uy * backD);
  ctx.lineTo(fx - ux * backD, fy - uy * backD);
  ctx.closePath();
  ctx.clip();
}

// SMA scale: map the largest SMA to ~38% of the viewport half-width in pixels
const SMA_SCALE_TARGET = 0.38;
let _cachedSMAScale = null; // invalidated at start of _drawViewportNow each frame
function getSMAScale(){
  if(_cachedSMAScale !== null) return _cachedSMAScale;
  const names = Object.keys(bodies);
  let maxSMA = 0;
  names.forEach(n=>{
    const od = bodies[n].data.ORBIT_DATA;
    const sma = od ? effectiveSMA(od) : 0;
    if(Number.isFinite(sma) && sma > maxSMA) maxSMA = sma;
  });
  const halfW = (vp.width || window.innerWidth || 800) / 2;
  let result;
  if(maxSMA <= 0){
    const centerName = names.find(n => bodies[n].isCenter);
    const rawR = centerName ? Number((bodies[centerName].data.BASE_DATA||{}).radius) : 1;
    const centerR = (Number.isFinite(rawR) && rawR > 0 && rawR < 1e30) ? rawR : 1;
    result = 20 / centerR;
  } else {
    result = (halfW * SMA_SCALE_TARGET) / maxSMA;
  }
  if(!Number.isFinite(result) || result <= 0) result = 1e-6;
  _cachedSMAScale = result;
  return result;
}

// Convert SMA (metres) → pixels given current scale
function smaToPixels(sma){
  const s = Number.isFinite(sma) ? sma * getSMAScale() : 0;
  return Number.isFinite(s) ? s : 0;
}

// Returns SMA scaled for the current viewDifficulty, matching game's SmaScale(planet).
// Files store the Normal-mode SMA. Default multipliers: Normal=1, Hard=2, Realistic=20.
// Per-body smaDifficultyScale overrides the default entirely (same as game behaviour).
function effectiveSMA(od){
  if(!od) return 0;
  const raw = Number(od.semiMajorAxis);
  // Treat missing/non-finite/negative or Unity Infinity sentinel (1e38) safely as 0
  if(!Number.isFinite(raw) || raw <= 0 || raw >= 1e30) return 0;
  const scale = od.smaDifficultyScale;
  const rawMult = (scale && scale[viewDiffKey] != null) ? Number(scale[viewDiffKey]) : (_DEF_SMA_SCALE[viewDiffKey] ?? 1);
  const mult = (Number.isFinite(rawMult) && rawMult >= 0 && rawMult < 1e30) ? rawMult : (_DEF_SMA_SCALE[viewDiffKey] ?? 1);
  const res = raw * mult;
  return Number.isFinite(res) ? res : 0;
}

// Default SMA difficulty multipliers — matches game's defaultDistanceScales: Normal=1, Hard=2, Realistic=20.
// Planet files store the Normal-mode SMA. The game multiplies it by this scale for harder difficulties.
const _DEF_SMA_SCALE = { Normal: 1, Hard: 2, Realistic: 20 };

// Mirrors Difficulty.RadiusScale() — defaultPlanetScales: Normal=1, Hard=2, Realistic=20
const _DEF_RADIUS_SCALE = { normal: 1.0, hard: 2.0, realistic: 20.0 };
function getRadiusDifficultyMult(bd){
  const def = _DEF_RADIUS_SCALE[viewDifficulty] ?? 1;
  if(!bd) return def;
  const s = bd.radiusDifficultyScale;
  if(s && s[viewDiffKey] != null){
    const v = Number(s[viewDiffKey]);
    if(Number.isFinite(v) && v > 0 && v < 1e30) return v;
  }
  return def;
}

// Mirrors Difficulty.AtmosphereScale():
//   1. Try atmospherePhysics.heightDifficultyScale[difficulty]
//   2. Try atmosphereVisuals.GRADIENT.heightDifficultyScale[difficulty]
//   3. DefaultAtmoHeightScale: Normal=1.0, Hard=1.6667, Realistic=3.3333
const _DEF_ATMO_SCALE = { normal: 1.0, hard: 1.6666667, realistic: 3.3333333 };
function getAtmoDifficultyMult(bd){
  const def = _DEF_ATMO_SCALE[viewDifficulty] ?? 1;
  if(!bd) return def;
  const physScale = bd.ATMOSPHERE_PHYSICS_DATA?.heightDifficultyScale;
  if(physScale && physScale[viewDiffKey] != null){
    const v = Number(physScale[viewDiffKey]);
    if(Number.isFinite(v) && v >= 0 && v < 1e30) return v;
  }
  const gradScale = bd.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.heightDifficultyScale;
  if(gradScale && gradScale[viewDiffKey] != null){
    const v = Number(gradScale[viewDiffKey]);
    if(Number.isFinite(v) && v >= 0 && v < 1e30) return v;
  }
  return def;
}

function cycleDifficulty(){
  const order = ['normal','hard','realistic'];
  viewDifficulty = order[(order.indexOf(viewDifficulty) + 1) % order.length];
  viewDiffKey = viewDifficulty.charAt(0).toUpperCase() + viewDifficulty.slice(1); // 'Normal'|'Hard'|'Realistic'
  const labels = {
    normal:     '<svg class="icon"><use href="#icon-scale"></use></svg> NORMAL',
    hard:       '<svg class="icon"><use href="#icon-swords"></use></svg> HARD',
    realistic:  '<svg class="icon"><use href="#icon-globe"></use></svg> REALISTIC'
  };
  const btn = document.getElementById('btn-difficulty');
  if(btn) btn.innerHTML = labels[viewDifficulty];
  // Invalidate all cached gradient stops — they depend on difficulty (atmo, ring fades)
  if(drawViewport._atmoStopCache) drawViewport._atmoStopCache = {};
  if(drawViewport._ringStopCache) drawViewport._ringStopCache = {};
  // Refresh orbital period — effective SMA and parent GM both change with difficulty
  if(typeof updatePeriodFromSMA === 'function') updatePeriodFromSMA();
  // Refresh SOI display — depends on effectiveSMA and soiDifficultyScale
  if(typeof updateSOIDisplay === 'function') updateSOIDisplay();
  // Re-populate sidebar so SMA and radius fields reflect the new difficulty multiplier
  if(typeof fillSidebar === 'function' && typeof selectedBody !== 'undefined' && selectedBody)
    fillSidebar(selectedBody);
  drawViewport();
}

function toggleDistRings(){
  const on = localStorage.getItem('sfs_dist_rings') !== '0';
  localStorage.setItem('sfs_dist_rings', on ? '0' : '1');
  _syncDistRingsBtn();
  drawViewport();
}

function _syncDistRingsBtn(){
  const btn = document.getElementById('btn-dist-rings');
  if(!btn) return;
  const on = localStorage.getItem('sfs_dist_rings') !== '0';
  btn.style.opacity    = on ? '1' : '0.4';
  btn.style.background = on ? 'rgba(120,200,255,.1)' : '';
}

// ── Habitable-zone viewport overlay ─────────────────────────────────────────
// Toggled independently of the HZ Visualizer modal — the modal is the control
// panel (pick star / spectral type / luminosity override), this is the
// always-on-canvas gradient rendering of whatever the modal last computed.
// Reading from localStorage (rather than requiring the modal to be open)
// means the band persists across sessions and doesn't depend on the modal's
// DOM existing, since drawViewport can run before the user ever opens Utils.
function toggleHZBand(){
  const on = localStorage.getItem('sfs_hz_band') === '1';
  localStorage.setItem('sfs_hz_band', on ? '0' : '1');
  _syncHZBandBtn();
  drawViewport();
}

function _syncHZBandBtn(){
  const btn = document.getElementById('btn-hz-band');
  if(!btn) return;
  const on = localStorage.getItem('sfs_hz_band') === '1';
  btn.style.opacity    = on ? '1' : '0.4';
  btn.style.background = on ? 'rgba(255,140,90,.1)' : '';
}
document.addEventListener('DOMContentLoaded', _syncHZBandBtn);

// ── Distance ring scale presets ────────────────────────────────────────────────
// Each preset defines a named scale and its ring values in AU.
// LY values are stored as AU (1 LY = 63241 AU) so the renderer is unchanged.
const _LY = 63241; // AU per light-year
const _DIST_RING_PRESETS = [
  { id: 'inner',   label: 'Inner system', sub: '0.1 – 2 AU',            rings: [0.1, 0.25, 0.5, 1, 2] },
  { id: 'solar',   label: 'Solar system', sub: '1 – 50 AU',             rings: [1, 5, 10, 20, 30, 50] },
  { id: '100au',   label: '100 AU scale', sub: '10 – 100 AU',           rings: [10, 25, 50, 75, 100] },
  { id: '1kau',    label: '1 000 AU',     sub: '100 – 1 000 AU',        rings: [100, 250, 500, 1000] },
  { id: '0.1ly',   label: '0.1 LY',       sub: '0.01 – 0.1 LY',        rings: [0.01*_LY, 0.025*_LY, 0.05*_LY, 0.1*_LY] },
  { id: '1ly',     label: '1 LY',         sub: '0.1 – 1 LY',           rings: [0.1*_LY, 0.25*_LY, 0.5*_LY, _LY] },
  { id: '10ly',    label: '10 LY',        sub: '1 – 10 LY',            rings: [_LY, 2*_LY, 5*_LY, 10*_LY] },
  { id: '100ly',   label: '100 LY',       sub: '10 – 100 LY',          rings: [10*_LY, 25*_LY, 50*_LY, 100*_LY] },
];

// Returns the ring AU array for the active preset.
function _getDistRingsCfg(){
  const id = localStorage.getItem('sfs_dist_rings_preset') || 'solar';
  const p  = _DIST_RING_PRESETS.find(p => p.id === id) || _DIST_RING_PRESETS[1];
  return p.rings.slice();
}

// Build a nice label for a ring value — auto-selects AU vs LY.
function _ringLabel(au){
  if(au >= _LY * 0.09){
    const ly = au / _LY;
    const s  = ly >= 10 ? Math.round(ly) : (ly >= 1 ? +ly.toFixed(1) : +ly.toFixed(2));
    return s + ' LY';
  }
  const s = au >= 10 ? Math.round(au) : (au >= 1 ? +au.toFixed(1) : +au.toFixed(2));
  return s + ' AU';
}

function openDistRingsMenu(){
  const modal = document.getElementById('dist-rings-modal');
  if(!modal) return;
  _distRingsRenderPresets();
  modal.style.display = 'flex';
}

function closeDistRingsMenu(){
  const modal = document.getElementById('dist-rings-modal');
  if(modal) modal.style.display = 'none';
}

function _distRingsRenderPresets(){
  const list = document.getElementById('dist-rings-list');
  if(!list) return;
  const active = localStorage.getItem('sfs_dist_rings_preset') || 'solar';
  list.innerHTML = _DIST_RING_PRESETS.map(p => {
    const on = p.id === active;
    const ringStr = p.rings.map(_ringLabel).join(', ');
    return `<div onclick="_distRingsSelectPreset('${p.id}')" style="
        display:flex;align-items:center;gap:10px;padding:7px 10px;margin-bottom:5px;
        border-radius:7px;cursor:pointer;border:1px solid ${on ? 'rgba(120,200,255,.45)' : 'rgba(120,200,255,.1)'};
        background:${on ? 'rgba(120,200,255,.1)' : 'rgba(120,200,255,.03)'};
        transition:background .12s,border-color .12s;">
      <div style="width:14px;height:14px;border-radius:50%;flex-shrink:0;
        border:2px solid ${on ? 'rgba(120,200,255,.9)' : 'rgba(120,200,255,.3)'};
        background:${on ? 'rgba(120,200,255,.7)' : 'transparent'};
        box-shadow:${on ? '0 0 6px rgba(120,200,255,.5)' : 'none'};"></div>
      <div style="flex:1;min-width:0;">
        <div style="font-size:.72rem;color:${on ? 'rgba(180,220,255,.95)' : 'rgba(150,185,230,.7)'};
          letter-spacing:.04em;">${p.label}</div>
        <div style="font-size:.58rem;color:rgba(110,150,200,.5);margin-top:1px;
          white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${ringStr}</div>
      </div>
    </div>`;
  }).join('');
}

function _distRingsSelectPreset(id){
  localStorage.setItem('sfs_dist_rings_preset', id);
  _distRingsRenderPresets();
  drawViewport();
}

function _distRingsReset(){
  localStorage.removeItem('sfs_dist_rings_preset');
  _distRingsRenderPresets();
  drawViewport();
}

// Sync dist-rings button state on load
(function _initDistRingsBtn(){
  const _go = () => _syncDistRingsBtn();
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _go);
  else _go();
})();

// Keplerian: given SMA(px), ecc, argPeriapsis, return {cx,cy,rx,ry,angle, bodyX, bodyY}
// In SFS, argument of periapsis rotates the ellipse. Body is placed at periapsis (true anomaly=0).
function orbitGeometry(smaPx, ecc, aopDeg, parentCX, parentCY){
  smaPx    = Number.isFinite(smaPx) && smaPx >= 0 ? smaPx : 0;
  ecc      = Number.isFinite(ecc) ? Math.max(0, Math.min(0.999, ecc)) : 0;
  aopDeg   = Number.isFinite(aopDeg) ? aopDeg : 0;
  parentCX = Number.isFinite(parentCX) ? parentCX : 0;
  parentCY = Number.isFinite(parentCY) ? parentCY : 0;
  const aop = aopDeg * Math.PI / 180;
  const rx = smaPx;                   // semi-major
  const ry = smaPx * Math.sqrt(1 - ecc*ecc);  // semi-minor
  const c  = smaPx * ecc;             // focus offset along major axis
  // SFS is Y-up; canvas is Y-down — negate all sin/Y terms so AOP matches in-game
  const ellCX = parentCX - c *  Math.cos(aop);
  const ellCY = parentCY + c *  Math.sin(aop); // +sin = flip Y
  const bodyX = parentCX + (smaPx - c) *  Math.cos(aop);
  const bodyY = parentCY - (smaPx - c) *  Math.sin(aop); // -sin = flip Y
  return { ellCX, ellCY, rx, ry, angle: -aop, bodyX, bodyY }; // -aop flips ellipse rotation too
}

function resizeViewport(){
  const isMobile = window.innerWidth <= 640;
  const topH  = isMobile ? 52 : 48;
  const botH  = isMobile ? 44 : 28;
  const w = window.innerWidth;
  const h = window.innerHeight - topH - botH;
  if(w > 0 && h > 0 && (vp.width !== w || vp.height !== h)){ vp.width = w; vp.height = h; }
  drawViewport();
}

function worldToScreen(wx, wy){
  return {
    x: (wx + vpOffX) * vpZ + vp.width/2,
    y: (wy + vpOffY) * vpZ + vp.height/2
  };
}

function screenToWorld(sx, sy){
  return {
    x: (sx - vp.width/2) / vpZ - vpOffX,
    y: (sy - vp.height/2) / vpZ - vpOffY
  };
}

// Module-level visibility map — updated each drawViewport call, used by click handler
let bodyVisible = {};

// Store computed screen positions and visibility for hit-testing
let bodyScreenPos = {};
let bodyVisibleMap = {};
// Max terrain radius in pixels for each body (updated each draw frame).
// Keyed by body name. 0 means no terrain / not yet computed.
let bodyTerrainPeakPx = {};
let showFrontClouds = true; // legacy alias — kept for draw code gate
let dbgFogOpacity = 1.0;   // kept for any legacy references (unused by new system)

// ── Front-cloud edge debug ──
// Toggle from the console with toggleFcDebug(). When on, each front-cloud
// layer logs its geometry (once per unique parameter set) and draws overlay
// rings on top of the planet showing: the intended outer disc edge (fcR_px),
// where the fade math reaches full erase, and where the fade starts — plus
// small unscaled thumbnails of the raw scratch-canvas mask (pre-blit-scaling)
// stacked in the top-left corner, one per visible front-cloud layer.
let FC_DEBUG = false;
function toggleFcDebug(){
  FC_DEBUG = !FC_DEBUG;
  console.log('[FC_DEBUG]', FC_DEBUG ? 'ON' : 'OFF');
  if(typeof drawViewport === 'function') drawViewport();
}
if(typeof window !== 'undefined') window.toggleFcDebug = toggleFcDebug;

// ── Accurate Depth Mode (global Z-sorting & parallax planet visualization) ──
// Enabled by default. Toggle from the browser console with toggleAccurateDepth() or accurateDepth().
// When ON, all visual layers (star glow, rings, atmosphere gradients, body cores,
// front clouds) across ALL bodies are sorted globally by SFS positionZ instead of
// per-parent hierarchy depth, enabling SFS parallax planets (radius~0 + large
// GRADIENT.positionZ + GRADIENT.height).
let _accurateDepthMode = true;
function toggleAccurateDepth(force){
  _accurateDepthMode = (typeof force === 'boolean') ? force : !_accurateDepthMode;
  if(typeof envFlags !== 'undefined') envFlags.accurateDepth = _accurateDepthMode;
  console.log('[ACCURATE_DEPTH]', _accurateDepthMode ? 'ON (3D perspective Z-parallax + SFS SortingLayer depth enabled, FOV 38°)' : 'OFF');
  if(typeof _syncEnvButtons === 'function') _syncEnvButtons();
  if(typeof drawViewport === 'function') drawViewport();
  return _accurateDepthMode;
}
function setAccurateDepth(on){ return toggleAccurateDepth(!!on); }
function enableAccurateDepth(){ return toggleAccurateDepth(true); }
if(typeof window !== 'undefined'){
  window.toggleAccurateDepth = toggleAccurateDepth;
  window.accurateDepth = toggleAccurateDepth;
  window.setAccurateDepth = setAccurateDepth;
  window.enableAccurateDepth = enableAccurateDepth;
  window.parallaxMode = toggleAccurateDepth;
  Object.defineProperty(window, 'accurateDepthMode', {
    get: () => _accurateDepthMode,
    set: v => toggleAccurateDepth(!!v),
    configurable: true
  });
}

// ── Environment render flags ──
const envFlags = {
  soi:           true,
  atmo:          true,
  clouds:        true,
  fclouds:       true,
  fog:           true,
  water:         true,
  surface:       true,
  rocks:         true,
  edgeShading:   true,
  physAtmo:      false,
  postProc:      true,
  accurateDepth: true,
  heightmaps:    true,
};

function toggleEnvFlag(key){
  envFlags[key] = !envFlags[key];
  if(typeof SFX !== 'undefined') SFX.click();
  if(key === 'accurateDepth'){
    toggleAccurateDepth(envFlags.accurateDepth);
    return;
  }
  // Keep legacy alias in sync
  if(key === 'fclouds') showFrontClouds = envFlags.fclouds;
  // Remove GPU tint filter from canvas when post-proc is turned off
  if(key === 'postProc' && !envFlags.postProc) _clearPostProcessingFilter();
  _syncEnvButtons();
  drawViewport();
}

function _syncEnvButtons(){
  for(const key of Object.keys(envFlags)){
    const btn = document.getElementById('env-btn-' + key);
    if(!btn) continue;
    if(btn.classList.contains('tog')){
      btn.classList.toggle('on', !!envFlags[key]);
    } else {
      btn.classList.toggle('env-off', !envFlags[key]);
    }
  }
}

let _envDropOpen = false;
function toggleEnvDropdown(){
  _envDropOpen = !_envDropOpen;
  const dd = document.getElementById('env-dropdown');
  if(_envDropOpen){
    dd.style.display = 'block';
    const btn = document.getElementById('btn-env');
    positionToolbarDropdown(dd, btn);
  } else {
    dd.style.display = 'none';
  }
}

// Legacy stubs — referenced by any surviving onclick attrs
function toggleFrontClouds(){ toggleEnvFlag('fclouds'); }
function toggleSOI(){ toggleEnvFlag('soi'); }

// ── SOI calculation (mirrors SFS game logic exactly) ──
// Source: Kepler.GetSphereOfInfluence, Difficulty.ScalePlanetData, Planet.SetupInteractions
//
// Pipeline (all difficulty scaling happens BEFORE the formula):
//   1. radius      *= radiusDifficultyScale[diff]  (default Normal=1, Hard=2, Realistic=20)
//   2. gravity     *= gravityDifficultyScale[diff]  (default 1.0 — rarely overridden)
//   3. mass         = gravity × radius²             (Kepler.GetMass)
//   4. sma         *= smaDifficultyScale[diff]      (default Normal=1, Hard=2, Realistic=20)
//   5. multiplierSOI *= soiDifficultyScale[diff]    (default multiplierSOI = 0, scale default 1.0)
//   6. SOI          = sma × (mass_body/mass_parent)^0.4 × multiplierSOI
//
// Bodies with no ORBIT_DATA parent get SOI = Infinity (system center).
// Mirrors Difficulty.GravityScale() — default is 1.0, only overridden if gravityDifficultyScale is set.
function _getGravityDiffMult(bd){
  const s = bd?.gravityDifficultyScale;
  if(s && s[viewDiffKey] != null) return s[viewDiffKey];
  return 1.0;
}

// Derives difficulty-scaled mass for a body, mirroring SFS:
//   mass = (gravity × gravityScale) × (radius × radiusScale)²
// Barycenters have gravity=0 — fall back to surrogate 5.0 so Hill sphere remains computable.
function _effectiveMass(bd){
  if(!bd) return 5;
  const r = (bd.radius  || 0) * getRadiusDifficultyMult(bd);
  const g = ((bd.gravity || 0) || 5) * _getGravityDiffMult(bd);
  return g * r * r;
}

function computeSOI_m(name){
  const b = bodies[name];
  const od = b?.data?.ORBIT_DATA;
  if(!od || !od.parent) return null;
  const parent = bodies[od.parent];
  if(!parent) return null;

  const bd  = b.data.BASE_DATA      || {};
  const pbd = parent.data.BASE_DATA || {};

  // Difficulty-scaled masses (mirrors Planet.cs: mass = Kepler.GetMass(gravity, radius))
  const mass_b = _effectiveMass(bd);
  const mass_p = _effectiveMass(pbd);
  if(mass_b <= 0 || mass_p <= 0) return null;

  // Difficulty-scaled SMA (mirrors Difficulty.SmaScale applied before SOI computation)
  const sma_eff = effectiveSMA(od);
  if(sma_eff <= 0) return null;

  // multiplierSOI is scaled by soiDifficultyScale[difficulty] then applied to the formula
  // (mirrors Difficulty.ScalePlanetData: planet.orbit.multiplierSOI *= SoiScale(planet))
  const sds      = od.soiDifficultyScale || {};
  const soiDiff  = (sds[viewDiffKey] != null) ? sds[viewDiffKey] : 1.0;
  const _rawSoi  = od.multiplierSOI;
  const _baseSoi = (_rawSoi === '' || _rawSoi == null) ? 0 : Number(_rawSoi);
  const soiMult  = (Number.isFinite(_baseSoi) ? _baseSoi : 0) * soiDiff;

  // Core formula: SOI = sma × (mass_body / mass_parent)^0.4 × multiplierSOI
  const soi = sma_eff * Math.pow(mass_b / mass_p, 0.4) * soiMult;
  return Number.isFinite(soi) ? soi : null;
}

function _fmtSOI_m(m){
  if(m === null || m === undefined || !isFinite(m)) return null;
  if(m >= 1e9)  return (m/1e9).toFixed(2) + ' Gm';
  if(m >= 1e6)  return (m/1e6).toFixed(2) + ' Mm';
  if(m >= 1e3)  return (m/1e3).toFixed(1) + ' km';
  return m.toFixed(0) + ' m';
}

function updateSOIDisplay(){
  const el = document.getElementById('or-soi-radius');
  if(!el) return;
  if(!selectedBody || !bodies[selectedBody]){el.textContent=''; return;}
  // System centre has no ORBIT_DATA → infinite SOI, skip display
  const od = bodies[selectedBody]?.data?.ORBIT_DATA;
  if(!od || !od.parent){el.textContent=''; return;}
  // Temporarily patch the live multiplier value into the data so computeSOI_m sees it
  const _rawSoiStr = document.getElementById('or-soi')?.value;
  const inputVal = (_rawSoiStr != null && _rawSoiStr.trim() === '')
    ? 0
    : (typeof _parseDec === 'function' ? _parseDec(_rawSoiStr) : parseFloat(_rawSoiStr));
  const prev = od.multiplierSOI;
  if(Number.isFinite(inputVal)) od.multiplierSOI = inputVal;
  const soi_m = computeSOI_m(selectedBody);
  od.multiplierSOI = prev; // restore
  const fmt = _fmtSOI_m(soi_m);
  el.textContent = fmt ? '= ' + fmt : '';
}

// ── Debug: survey CLOUDS radial-tiling behavior across every loaded body ──
// Run window.debugCloudsSummary() in the browser console. For each body with
// a CLOUDS texture, prints R/gradH/cloudH (metres) and the derived
// cloudSizeY — the single number that determines whether the texture renders
// as one clean, non-repeating pass (cloudSizeY < 1, e.g. Somber's ring trick)
// or wraps into multiple stacked layers (cloudSizeY >= 1, a normal multi-band
// cloud planet). Use this to check whether an issue is specific to
// single-pass "trick" textures (rings/halos) or shows up on ordinary
// multi-layer cloud planets too — same computation the renderer itself uses,
// just surfaced for every body at once instead of one console log per body
// per render.
window.debugCloudsSummary = function(){
  const rows = [];
  for(const name of Object.keys(bodies)){
    const b = bodies[name];
    const CLD = b.data.ATMOSPHERE_VISUALS_DATA?.CLOUDS;
    if(!CLD || !CLD.texture || CLD.texture === 'None') continue;
    const atmoMult    = getAtmoDifficultyMult(b.data);
    const radiusMult  = getRadiusDifficultyMult(b.data.BASE_DATA);
    const R_m         = ((b.data.BASE_DATA || {}).radius || 1) * radiusMult;
    const atmoPhysH_m = (b.data.ATMOSPHERE_PHYSICS_DATA?.height || 0) * atmoMult;
    const gradH_m     = (b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.height || atmoPhysH_m) * atmoMult;
    const cloudH_m    = Math.max(1, (CLD.height || 1)) * atmoMult;
    const startH_m    = (CLD.startHeight || 0) * atmoMult;
    const widthM      = Math.max(1, (CLD.width || 1)) * atmoMult;
    const cloudSizeY  = (R_m + gradH_m) / cloudH_m;
    const numTiles    = Math.max(1, Math.ceil((R_m + startH_m) * 6.283185307 / widthM - 1e-6));
    rows.push({
      name,
      texture: CLD.texture,
      R_m: Math.round(R_m),
      gradH_m: Math.round(gradH_m),
      cloudH_m: Math.round(cloudH_m),
      startH_m: Math.round(startH_m),
      cloudSizeY: +cloudSizeY.toFixed(4),
      angularTiles: numTiles,
      mode: cloudSizeY < 1 ? 'single-pass (no wrap)' : `multi-pass (~${cloudSizeY.toFixed(2)}x)`
    });
  }
  console.table(rows);
  return rows;
};

// Forces the one-time-per-body [CLD] console log (which includes actual
// rendered physR_px / atmoDisk_px pixel values at the CURRENT zoom level) to
// fire again on the next frame — useful for comparing computed pixel values
// directly against pixels measured off a screenshot. Call with no argument
// to re-log every body with clouds, or window.debugCloudPixelsRefresh('Somber')
// for just one.
window.debugCloudPixelsRefresh = function(name){
  if(!drawViewport._cldDbg) return;
  if(name){ delete drawViewport._cldDbg[name]; }
  else { drawViewport._cldDbg = {}; }
  drawViewport();
};

// ── Live CLOUDS debug panel ───────────────────────────────────────────────
// Defaults match the currently-confirmed-correct rendering exactly (no
// offset, wrap mode, scale=1, angular flip on) — opening the panel changes
// nothing until you actually move a control.
// formulaMode defaults to 'real': v1.y*(_CloudStartY+1) - _CloudStartY, then
// *_CloudSizeY — decoded directly from a RenderDoc capture of the compiled
// SFS/Atmosphere pixel shader (ps_4_0 disassembly), not inferred from
// screenshots. 'legacy' (the old offsetY + v_disc*cloudSizeY*scaleY shape)
// is kept selectable in the panel for comparison / in case v1.y turns out to
// need a different orientation or scale than assumed here.
window._cldDebug = {
  radialFlip: false,
  vInputFlip: false,
  angularFlip: true,
  scaleY: 1,
  offsetY: 0,
  wrapMode: 'wrap', // 'wrap' | 'clamp'
  formulaMode: 'exact' // 'legacy' | 'real' | 'exact' — see formula comment at the render site
};

// window.showCloudDebugPanel() opens a small floating control panel for
// window._cldDebug. Every control forces an immediate re-render (bypassing
// the disc cache, since cacheKey includes all these params) so the effect
// of a change is visible right away. Close with the × or by calling
// window.hideCloudDebugPanel().
window.showCloudDebugPanel = function(){
  if(document.getElementById('cldDebugPanel')) return;
  const panel = document.createElement('div');
  panel.id = 'cldDebugPanel';
  panel.style.cssText = `
    position:fixed; top:70px; right:16px; z-index:99999;
    background:#151515; color:#eee; font:12px/1.4 'Segoe UI', sans-serif;
    border:1px solid #333; border-radius:10px; padding:14px 16px;
    width:280px; box-shadow:0 4px 24px rgba(0,0,0,0.6);
  `;
  const row = (label, control) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:7px 0;">
    <label style="color:#aaa;">${label}</label>${control}</div>`;
  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <b style="font-size:13px;">Cloud/Ring Debug</b>
      <span id="cldDebugClose" style="cursor:pointer;color:#888;padding:0 4px;">✕</span>
    </div>
    ${row('Radial flip (output)', '<input type="checkbox" id="cldFlipR">')}
    ${row('Input flip (v1.y dir)', '<input type="checkbox" id="cldFlipIn">')}
    ${row('Angular flip', '<input type="checkbox" id="cldFlipA">')}
    ${row('Formula', `<select id="cldFormula" style="background:#222;color:#eee;border:1px solid #444;border-radius:4px;">
      <option value="legacy">legacy (offset + v·scale)</option>
      <option value="real">real shader (scale·(v·(start+1)−start))</option>
      <option value="exact">exact (derived, no v1.y guess)</option></select>`)}
    ${row('Wrap mode', `<select id="cldWrapMode" style="background:#222;color:#eee;border:1px solid #444;border-radius:4px;">
      <option value="wrap">wrap (frac)</option><option value="clamp">clamp</option></select>`)}
    ${row('cloudSizeY ×', `<span style="display:flex;align-items:center;gap:6px;">
      <input type="range" id="cldScaleY" min="0.05" max="3" step="0.01" value="1" style="width:80px;">
      <input type="number" id="cldScaleYNum" value="1" step="0.01" style="width:56px;background:#222;color:#eee;border:1px solid #444;border-radius:4px;padding:2px 4px;">
    </span>`)}
    ${row('offset', `<span style="display:flex;align-items:center;gap:6px;">
      <input type="range" id="cldOffsetY" min="-2" max="2" step="0.01" value="0" style="width:80px;">
      <input type="number" id="cldOffsetYNum" value="0" step="0.01" style="width:56px;background:#222;color:#eee;border:1px solid #444;border-radius:4px;padding:2px 4px;">
    </span>`)}
    <div style="display:flex;gap:8px;margin-top:10px;">
      <button id="cldDebugReset" style="flex:1;padding:6px;border:none;border-radius:6px;background:#333;color:#eee;cursor:pointer;">Reset</button>
      <button id="cldDebugLog" style="flex:1;padding:6px;border:none;border-radius:6px;background:#00a8ff;color:#fff;cursor:pointer;">Log values</button>
    </div>
    <div style="color:#666;font-size:10.5px;margin-top:8px;">Changes apply live. Cache is keyed on these values, so nothing is left stale.</div>
  `;
  document.body.appendChild(panel);

  const d = window._cldDebug;
  const $ = id => document.getElementById(id);
  $('cldFlipR').checked = d.radialFlip;
  $('cldFlipIn').checked = d.vInputFlip;
  $('cldFlipA').checked = d.angularFlip;
  $('cldFormula').value = d.formulaMode;
  $('cldWrapMode').value = d.wrapMode;
  $('cldScaleY').value = d.scaleY;
  $('cldScaleYNum').value = d.scaleY;
  $('cldOffsetY').value = d.offsetY;
  $('cldOffsetYNum').value = d.offsetY;

  const refresh = () => { if(drawViewport._cldDbg) drawViewport._cldDbg = {}; drawViewport(); };
  $('cldFlipR').onchange = e => { d.radialFlip = e.target.checked; refresh(); };
  $('cldFlipIn').onchange = e => { d.vInputFlip = e.target.checked; refresh(); };
  $('cldFlipA').onchange = e => { d.angularFlip = e.target.checked; refresh(); };
  $('cldFormula').onchange = e => { d.formulaMode = e.target.value; refresh(); };
  $('cldWrapMode').onchange = e => { d.wrapMode = e.target.value; refresh(); };
  $('cldScaleY').oninput = e => {
    d.scaleY = +e.target.value; $('cldScaleYNum').value = d.scaleY; refresh();
  };
  $('cldScaleYNum').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if(isNaN(v)) return;
    d.scaleY = v; $('cldScaleY').value = v; refresh();
  });
  $('cldOffsetY').oninput = e => {
    d.offsetY = +e.target.value; $('cldOffsetYNum').value = d.offsetY; refresh();
  };
  $('cldOffsetYNum').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    if(isNaN(v)) return;
    d.offsetY = v; $('cldOffsetY').value = v; refresh();
  });
  $('cldDebugReset').onclick = () => {
    d.radialFlip = false; d.vInputFlip = false; d.angularFlip = true; d.scaleY = 1; d.offsetY = 0; d.wrapMode = 'wrap'; d.formulaMode = 'exact';
    $('cldFlipR').checked = false; $('cldFlipIn').checked = false; $('cldFlipA').checked = true; $('cldWrapMode').value = 'wrap'; $('cldFormula').value = 'exact';
    $('cldScaleY').value = 1; $('cldScaleYNum').value = 1;
    $('cldOffsetY').value = 0; $('cldOffsetYNum').value = 0;
    refresh();
  };
  $('cldDebugLog').onclick = () => console.log('[CLD DEBUG]', JSON.parse(JSON.stringify(d)));
  $('cldDebugClose').onclick = () => window.hideCloudDebugPanel();
};

window.hideCloudDebugPanel = function(){
  const p = document.getElementById('cldDebugPanel');
  if(p) p.remove();
};

// ── Reference screenshot overlay ──────────────────────────────────────────
// Same trick that got the Somber/Uzume rings to 0.005 precision (matching
// front-clouds against rings against a real screenshot), generalized: load
// an actual in-game screenshot, lay it semi-transparent (or difference-
// blended, which makes even 1px misalignment glow) directly on top of the
// live editor render, and manually align the PLANET BODY (the reliable,
// debug-panel-independent anchor) between the two with drag/scroll/arrow
// keys. Once the planet bodies coincide exactly, any remaining mismatch in
// the cloud bands is purely down to the cloud debug panel's offset/scale —
// so you can nudge those sliders and watch the bands converge live, instead
// of eyeballing two separate screenshots and typing in a guessed number.
window.showCloudOverlayTool = function(){
  if(document.getElementById('cldOverlayPanel')) return;

  const img = document.createElement('img');
  img.id = 'cldOverlayImg';
  img.style.cssText = `
    position:fixed; left:50%; top:50%; pointer-events:none;
    opacity:0.5; mix-blend-mode:normal; transform-origin:0 0;
    transform:translate(-50%,-50%) scale(1); z-index:99998; user-select:none;
    display:none;
  `;
  document.body.appendChild(img);

  const ov = { x: 0, y: 0, scale: 1, opacity: 0.5, blend: 'normal', dragging: false, dx0: 0, dy0: 0 };
  const applyTransform = () => {
    img.style.left = `calc(50% + ${ov.x}px)`;
    img.style.top  = `calc(50% + ${ov.y}px)`;
    img.style.transform = `translate(-50%,-50%) scale(${ov.scale})`;
    img.style.opacity = ov.opacity;
    img.style.mixBlendMode = ov.blend;
  };

  const panel = document.createElement('div');
  panel.id = 'cldOverlayPanel';
  panel.style.cssText = `
    position:fixed; top:70px; right:310px; z-index:99999;
    background:#151515; color:#eee; font:12px/1.4 'Segoe UI', sans-serif;
    border:1px solid #333; border-radius:10px; padding:14px 16px;
    width:250px; box-shadow:0 4px 24px rgba(0,0,0,0.6);
  `;
  const row = (label, control) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:7px 0;">
    <label style="color:#aaa;">${label}</label>${control}</div>`;
  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <b style="font-size:13px;">Reference Overlay</b>
      <span id="cldOvClose" style="cursor:pointer;color:#888;padding:0 4px;">✕</span>
    </div>
    <input type="file" id="cldOvFile" accept="image/*" style="width:100%;font-size:11px;margin-bottom:8px;">
    ${row('Opacity', '<input type="range" id="cldOvOpacity" min="0" max="1" step="0.01" value="0.5" style="width:120px;">')}
    ${row('Blend', `<select id="cldOvBlend" style="background:#222;color:#eee;border:1px solid #444;border-radius:4px;">
      <option value="normal">normal</option><option value="difference">difference</option>
      <option value="exclusion">exclusion</option></select>`)}
    ${row('Scale', `<span style="display:flex;gap:6px;">
      <input type="range" id="cldOvScale" min="0.1" max="4" step="0.001" value="1" style="width:80px;">
      <input type="number" id="cldOvScaleNum" value="1" step="0.001" style="width:56px;background:#222;color:#eee;border:1px solid #444;border-radius:4px;padding:2px 4px;">
    </span>`)}
    ${row('X / Y', `<span style="display:flex;gap:4px;">
      <input type="number" id="cldOvX" value="0" step="1" style="width:48px;background:#222;color:#eee;border:1px solid #444;border-radius:4px;padding:2px 4px;">
      <input type="number" id="cldOvY" value="0" step="1" style="width:48px;background:#222;color:#eee;border:1px solid #444;border-radius:4px;padding:2px 4px;">
    </span>`)}
    <div style="color:#666;font-size:10.5px;margin-top:8px;line-height:1.5;">
      Drag the image to move, scroll to scale. Arrow keys nudge 1px (hold Shift for 10px) while an X/Y box is focused.
      Align the <b>planet body</b> first — that's the reliable anchor — then compare cloud bands.
    </div>
  `;
  document.body.appendChild(panel);

  const $ = id => document.getElementById(id);
  $('cldOvFile').onchange = e => {
    const f = e.target.files[0];
    if(!f) return;
    const reader = new FileReader();
    reader.onload = ev => { img.src = ev.target.result; img.style.display = 'block'; };
    reader.readAsDataURL(f);
  };
  $('cldOvOpacity').oninput = e => { ov.opacity = +e.target.value; applyTransform(); };
  $('cldOvBlend').onchange = e => { ov.blend = e.target.value; applyTransform(); };
  $('cldOvScale').oninput = e => { ov.scale = +e.target.value; $('cldOvScaleNum').value = ov.scale; applyTransform(); };
  $('cldOvScaleNum').addEventListener('input', e => {
    const v = parseFloat(e.target.value); if(isNaN(v)) return;
    ov.scale = v; $('cldOvScale').value = v; applyTransform();
  });
  $('cldOvX').addEventListener('input', e => { ov.x = +e.target.value || 0; applyTransform(); });
  $('cldOvY').addEventListener('input', e => { ov.y = +e.target.value || 0; applyTransform(); });
  [$('cldOvX'), $('cldOvY')].forEach(inp => {
    inp.addEventListener('keydown', e => {
      if(e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (inp.id === 'cldOvY' ? -1 : 1);
      inp.value = (parseFloat(inp.value) || 0) + delta;
      inp.dispatchEvent(new Event('input'));
    });
  });
  $('cldOvClose').onclick = () => {
    panel.remove(); img.remove();
  };

  // Drag to reposition
  img.style.pointerEvents = 'auto';
  img.style.cursor = 'move';
  img.addEventListener('mousedown', e => {
    ov.dragging = true; ov.dx0 = e.clientX - ov.x; ov.dy0 = e.clientY - ov.y;
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if(!ov.dragging) return;
    ov.x = e.clientX - ov.dx0; ov.y = e.clientY - ov.dy0;
    $('cldOvX').value = Math.round(ov.x); $('cldOvY').value = Math.round(ov.y);
    applyTransform();
  });
  window.addEventListener('mouseup', () => { ov.dragging = false; });
  img.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.02 : 0.98;
    ov.scale = Math.max(0.05, Math.min(10, ov.scale * factor));
    $('cldOvScale').value = ov.scale; $('cldOvScaleNum').value = ov.scale.toFixed(3);
    applyTransform();
  }, { passive: false });

  applyTransform();
};

window.hideCloudOverlayTool = function(){
  const p = document.getElementById('cldOverlayPanel');
  const i = document.getElementById('cldOverlayImg');
  if(p) p.remove();
  if(i) i.remove();
};

// PERF: per-pixel radius + wrapped angle for an SZxSZ polar warp never depend on the texture or
// innerFrac, so compute them once per size. Rebuilding the atmosphere polar canvas then only does
// table lookups instead of 1M sqrt()+atan2() calls each time innerFrac crosses a cache bucket.
const _polarLUTs = {};
function _getPolarLUT(SZ){
  let L = _polarLUTs[SZ];
  if(L) return L;
  const rad = new Float32Array(SZ*SZ), uu = new Float32Array(SZ*SZ);
  const half = SZ/2, TAU = Math.PI*2;
  for(let py=0; py<SZ; py++){
    const dy = py - half;
    for(let px=0; px<SZ; px++){
      const dx = px - half, i = py*SZ+px;
      rad[i] = Math.sqrt(dx*dx + dy*dy) / half;
      let a = Math.atan2(dy, dx) / TAU; if(a < 0) a += 1;
      uu[i] = (1 - a) % 1;
    }
  }
  return (_polarLUTs[SZ] = { rad, uu });
}

// Throttle drawViewport to one RAF per call — prevents stacking on rapid scroll/zoom
let _drawPending = false;
function drawViewport(){
  if(_drawPending) return;
  _drawPending = true;
  requestAnimationFrame(() => { _drawPending = false; _drawViewportNow(); });
}

// Terrain rendering: arc culling (only evaluate/build the visible slice of
// terrain) is now always on — it was previously an opt-in "Optimized" mode
// behind a quality toggle while a close-zoom silhouette bug was tracked
// down (see _getTerrainSamples' arcVertexCount history). That bug is fixed;
// arc culling is the only mode now, so the quality toggle, the vertex-
// density (%) slider, and the dev diagnostics overlay have been removed.
// A known rare edge case remains (extreme radius + shallow local terrain +
// deep zoom can hit float32 precision limits in the canvas transform,
// producing blocky terrain) — accepted for now, not fixed.

// Safe mapColor (0-1 float -> 0-255 int) helper — handles empty {} or partial C# Color objects without NaN
function _safeMapRGB(mc, dr, dg, db){
  return [
    Number.isFinite(mc?.r) ? Math.max(0, Math.min(255, Math.round(mc.r * 255))) : dr,
    Number.isFinite(mc?.g) ? Math.max(0, Math.min(255, Math.round(mc.g * 255))) : dg,
    Number.isFinite(mc?.b) ? Math.max(0, Math.min(255, Math.round(mc.b * 255))) : db,
  ];
}

// ── Post-processing helpers (mirrors SFS PostProcessingModule.cs + WorldView.cs + PostProcessing.cs) ──
const _SFS_DEFAULT_PP_KEY = Object.freeze({
  height: 0,
  shadowIntensity: 1.75,
  starIntensity: 1,
  hueShift: 0,
  saturation: 0.95,
  contrast: 1.1,
  red: 1,
  green: 1,
  blue: 1,
});

function _lerpPPKey(a, b, t){
  const L = (x,y) => x + (y-x)*t;
  return {
    height:          L(a.height ?? 0,           b.height ?? 0),
    shadowIntensity: L(a.shadowIntensity ?? 1.75, b.shadowIntensity ?? 1.75),
    starIntensity:   L(a.starIntensity ?? 1,    b.starIntensity ?? 1),
    hueShift:        L(a.hueShift ?? 0,         b.hueShift ?? 0),
    saturation:      L(a.saturation ?? 1,       b.saturation ?? 1),
    contrast:        L(a.contrast ?? 1.1,       b.contrast ?? 1.1),
    red:             L(a.red ?? 1,              b.red ?? 1),
    green:           L(a.green ?? 1,            b.green ?? 1),
    blue:            L(a.blue ?? 1,             b.blue ?? 1),
  };
}

function getPostProcessKey(bodyData, altM){
  const rawKeys = bodyData?.POST_PROCESSING?.keys;
  if(!rawKeys || rawKeys.length === 0) return null;
  // Ensure keys are ordered ascending by height without mutating source array
  let keys = rawKeys;
  if(rawKeys.length > 1){
    let sorted = true;
    for(let i = 1; i < rawKeys.length; i++){
      if((rawKeys[i].height ?? 0) < (rawKeys[i - 1].height ?? 0)){ sorted = false; break; }
    }
    if(!sorted) keys = rawKeys.slice().sort((a, b) => (a.height ?? 0) - (b.height ?? 0));
  }
  const h0 = keys[0].height ?? 0;
  const hLast = keys[keys.length - 1].height ?? 0;
  if(altM <= h0) return keys[0];
  if(altM >= hLast) return keys[keys.length - 1];
  for(let i = 0; i < keys.length - 1; i++){
    const hi = keys[i].height ?? 0;
    const hj = keys[i + 1].height ?? 0;
    if(altM <= hj){
      const span = hj - hi;
      const t = span > 1e-6 ? Math.max(0, Math.min(1, (altM - hi) / span)) : 0;
      return _lerpPPKey(keys[i], keys[i + 1], t);
    }
  }
  return keys[keys.length - 1];
}

// ── Exact SFS WorldView.UpdatePostProcessing() planet & altitude resolver ────
// Finds the deepest body in the SOI hierarchy containing the camera center,
// computes camera altitude + SFS viewDistance (halfViewH / tan(30°)),
// evaluates PostProcessingModule.Evaluate(height + viewDistance), and computes
// maxStarIntensity = InverseLerp(1.2, 1.8, (height + viewDistance/2500) / gradH).
function _resolveSfsPostProcessing(names, centerName, scl){
  if(!scl || !Number.isFinite(scl) || scl <= 0 || !vp || !vp.width || !vp.height){
    return { bodyName: centerName, key: _SFS_DEFAULT_PP_KEY, starIntensity: 1, altM: 0, viewDistM: 0 };
  }
  const camW = screenToWorld(vp.width * 0.5, vp.height * 0.5);
  // Unity CameraManager.PositionCamera(): orthographicSize = tan(0.5 * 60deg) * distance
  const halfViewH_m = (vp.height * 0.5) / Math.max(1e-30, scl * vpZ);
  const viewDistM = halfViewH_m / 0.57735027;

  let bestName = null;
  let bestSoi  = Infinity;
  let bestDistM = Infinity;

  // 1. Deepest (smallest real SOI) body whose SOI contains the camera center
  //    and whose SOI circle spans opposite edges of the viewport.
  for(let i = 0; i < names.length; i++){
    const n = names[i];
    const b = bodies[n];
    if(!b || b.isCenter || b.preset === 'barycentre' || isDayNightCarrier(n)) continue;
    // Skip bodies without real gravity or SOI (VFX carriers have no real SOI)
    const _gRaw = b.data?.BASE_DATA?.gravity;
    if(!Number.isFinite(_gRaw) || _gRaw <= 0) continue;
    if(b.data?.ORBIT_DATA && (b.data.ORBIT_DATA.multiplierSOI ?? 0) <= 0) continue;
    const wp = bodyWorldPos[n];
    if(!wp) continue;
    const rad_m = (b.data?.BASE_DATA?.radius || 0) * getRadiusDifficultyMult(b.data?.BASE_DATA);
    if(rad_m <= 0) continue;
    const soi_m = computeSOI_m(n);
    if(!soi_m || soi_m <= 0) continue;
    const dist_m = Math.hypot(camW.x - wp.x, camW.y - wp.y) / scl;
    if(dist_m > soi_m) continue;

    // Require the SOI circle to extend past opposite edges of the screen
    const sp = worldToScreen(wp.x, wp.y);
    const soiR_px = soi_m * scl * vpZ;
    const spansHoriz = (sp.x - soiR_px < 0) && (sp.x + soiR_px > vp.width);
    const spansVert  = (sp.y - soiR_px < 0) && (sp.y + soiR_px > vp.height);
    if(!spansHoriz && !spansVert) continue;

    if(soi_m < bestSoi || (soi_m === bestSoi && dist_m < bestDistM)){
      bestSoi = soi_m;
      bestName = n;
      bestDistM = dist_m;
    }
  }

  // 2. Fallback to system center body (Sun / central star) just like SFS space view
  if(!bestName && centerName && bodies[centerName]){
    bestName = centerName;
    const wp = bodyWorldPos[centerName] || { x: 0, y: 0 };
    bestDistM = Math.hypot(camW.x - wp.x, camW.y - wp.y) / scl;
  }

  const activeBody = bestName ? bodies[bestName] : null;
  if(!activeBody){
    return { bodyName: null, key: _SFS_DEFAULT_PP_KEY, starIntensity: 1, altM: 0, viewDistM };
  }

  const activeRad_m = (activeBody.data?.BASE_DATA?.radius || 0) * getRadiusDifficultyMult(activeBody.data?.BASE_DATA);
  const altM = Math.max(0, bestDistM - activeRad_m);

  // WorldView.cs: Evaluate(num + viewDistance.Value), or SFS default fallback Key
  const hasPP = !!(activeBody.data?.POST_PROCESSING?.keys?.length);
  const key = hasPP
    ? getPostProcessKey(activeBody.data, altM + viewDistM)
    : _SFS_DEFAULT_PP_KEY;

  // WorldView.cs: hideStarsInAtmosphere -> InverseLerp(1.2, 1.8, (height + viewDist/2500) / gradH)
  let maxStarIntensity = 1;
  const grad = activeBody.data?.ATMOSPHERE_VISUALS_DATA?.GRADIENT;
  const gradH_m = (grad && grad.height ? grad.height : 0) * getAtmoDifficultyMult(activeBody.data);
  const hasAtmoVis = gradH_m > 0 && grad?.texture && grad.texture !== 'None';
  if(envFlags.atmo && hasAtmoVis){
    const ratio = (altM + viewDistM / 2500) / gradH_m;
    maxStarIntensity = Math.max(0, Math.min(1, (ratio - 1.2) / 0.6));
  }
  const starIntensity = Math.max(0, Math.min(1, Math.min(key.starIntensity ?? 1, maxStarIntensity)));

  return { bodyName: bestName, key, starIntensity, altM, viewDistM };
}

// ── Exact GPU Shader Port of SFS/Post Processing (hash 55af3e31676ad5c6) ────
// Direct 1:1 HLSL -> GLSL translation of the decompiled Unity fragment shader
// in full 32-bit float (no 8-bit SVG clamping on contrast > 1 or negative contrast,
// exact Rodrigues hue axis 0.57735002, exact 0.22/0.707/0.071 saturation luma,
// exact 0.3/0.59/0.11 SetAmbient multiplier luma, and exact alpha compositing
// over black space so transparent atmosphere rims never misfire the 0.5 threshold).
const PP_BRIGHTNESS_BOOST = 1.0;

const _PP_VS_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  v_uv.y = 1.0 - v_uv.y;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const _PP_FS_SRC = `
precision highp float;
uniform sampler2D u_tex;
uniform float u_hue;
uniform float u_saturation;
uniform float u_contrast;
uniform vec3  u_multiplier;
varying vec2 v_uv;

void main() {
  vec4 col = texture2D(u_tex, v_uv);
  if (col.a <= 0.0001) {
    gl_FragColor = vec4(0.0);
    return;
  }
  // Input texture is uploaded with UNPACK_PREMULTIPLY_ALPHA_WEBGL=true so col.rgb
  // already equals exact space-composited premultiplied RGB from Canvas2D.
  vec3 r0 = col.rgb;

  // 1. Asymmetric contrast (SFS shader steps 1-4): only channels strictly > 0.5 scale
  vec3 r1 = (r0 - vec3(0.5)) * u_contrast + vec3(0.5);
  r0.x = (r0.x > 0.5) ? r1.x : r0.x;
  r0.y = (r0.y > 0.5) ? r1.y : r0.y;
  r0.z = (r0.z > 0.5) ? r1.z : r0.z;

  // 2. Rodrigues hue rotation around uniform gray axis (0.57735002 = 1/sqrt(3))
  const float A = 0.57735002;
  vec3 kCross = vec3(
    A * (r0.z - r0.y),
    A * (r0.x - r0.z),
    A * (r0.y - r0.x)
  );
  float rad = 0.0174532924 * u_hue;
  float s = sin(rad);
  float c = cos(rad);
  float kDot = dot(vec3(A), r0) * A;
  r0 = r0 * c + kCross * s + vec3(kDot * (1.0 - c));

  // 3. Saturation with exact shader luma weights (0.22, 0.707, 0.071)
  float luma = dot(r0, vec3(0.219999999, 0.707000017, 0.0710000023));
  r0 = mix(vec3(luma), r0, u_saturation);

  // 4. Unclamped SetAmbient Multiplier tint (exact shader step 19)
  r0 *= u_multiplier;

  // Output valid premultiplied RGBA (clamped 0..1 with outA >= max(outRgb))
  vec3 outRgb = clamp(r0, vec3(0.0), vec3(1.0));
  float outA = clamp(max(col.a, max(outRgb.r, max(outRgb.g, outRgb.b))), 0.0, 1.0);
  gl_FragColor = vec4(outRgb, outA);
}`;

let _ppGlCanvas = null;
let _ppGl = null;
let _ppGlProg = null;
let _ppGlTex = null;
let _ppGlBuf = null;
let _ppGlLoc = null;
let _ppGlFailed = false;

function _initPPWebGL(){
  if(_ppGlFailed) return false;
  if(_ppGl && _ppGlProg) return true;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if(!gl){ _ppGlFailed = true; return false; }

    c.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      _ppGl = null;
      _ppGlProg = null;
      _ppGlTex = null;
      _ppGlBuf = null;
      _ppGlLoc = null;
    }, false);

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if(!gl.getShaderParameter(sh, gl.COMPILE_STATUS)){
        console.warn('[SFS|PP] shader error:', gl.getShaderInfoLog(sh));
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, _PP_VS_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, _PP_FS_SRC);
    if(!vs || !fs){ _ppGlFailed = true; return false; }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if(!gl.getProgramParameter(prog, gl.LINK_STATUS)){
      console.warn('[SFS|PP] link error:', gl.getProgramInfoLog(prog));
      _ppGlFailed = true;
      return false;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    gl.useProgram(prog);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    _ppGlCanvas = c;
    _ppGl = gl;
    _ppGlProg = prog;
    _ppGlTex = tex;
    _ppGlBuf = buf;
    _ppGlLoc = {
      tex: gl.getUniformLocation(prog, 'u_tex'),
      hue: gl.getUniformLocation(prog, 'u_hue'),
      sat: gl.getUniformLocation(prog, 'u_saturation'),
      con: gl.getUniformLocation(prog, 'u_contrast'),
      mul: gl.getUniformLocation(prog, 'u_multiplier'),
    };
    gl.uniform1i(_ppGlLoc.tex, 0);
    return true;
  } catch(e){
    console.warn('[SFS|PP] WebGL init failed, using SVG fallback:', e);
    _ppGlFailed = true;
    return false;
  }
}

// Fallback SVG matrix builder (only used if WebGL is completely unavailable)
function _buildPostProcessMatrix(hueDeg, sat, r, g, b){
  const rad = hueDeg * Math.PI / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const a = 0.57735002;
  const k = (1 - c) / 3;
  const H = [
    [c + k,       k - s*a,     k + s*a],
    [k + s*a,     c + k,       k - s*a],
    [k - s*a,     k + s*a,     c + k]
  ];
  const lr = 0.22, lg = 0.707, lb = 0.071;
  const S = [
    [sat + (1-sat)*lr,  (1-sat)*lg,        (1-sat)*lb      ],
    [(1-sat)*lr,        sat + (1-sat)*lg,  (1-sat)*lb      ],
    [(1-sat)*lr,        (1-sat)*lg,        sat + (1-sat)*lb]
  ];
  const M = [[0,0,0],[0,0,0],[0,0,0]];
  for(let i=0;i<3;i++) for(let j=0;j<3;j++)
    M[i][j] = S[i][0]*H[0][j] + S[i][1]*H[1][j] + S[i][2]*H[2][j];
  const lumaT = 0.3*r + 0.59*g + 0.11*b;
  const invL = lumaT > 1e-6 ? (PP_BRIGHTNESS_BOOST / lumaT) : 0;
  const mr = r * invL, mg = g * invL, mb = b * invL;
  M[0] = M[0].map(v => v*mr);
  M[1] = M[1].map(v => v*mg);
  M[2] = M[2].map(v => v*mb);
  return M;
}

let _ppSvgFilter = null;
let _ppSvgFilterKey = '';
function _ensureSvgFilter(filterId, contrast, M){
  const key = contrast.toFixed(4) + '|' + M.map(row => row.map(v => v.toFixed(5)).join(',')).join('|');
  if(key === _ppSvgFilterKey && _ppSvgFilter) return;
  _ppSvgFilterKey = key;
  if(_ppSvgFilter) _ppSvgFilter.remove();
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('style','position:absolute;width:0;height:0;overflow:hidden');
  svg.setAttribute('aria-hidden','true');
  const defs = document.createElementNS(ns, 'defs');
  const filter = document.createElementNS(ns, 'filter');
  filter.setAttribute('id', filterId);
  filter.setAttribute('color-interpolation-filters','sRGB');
  const top = Math.max(0, 0.5 + 0.5*contrast);
  const feCT = document.createElementNS(ns, 'feComponentTransfer');
  ['feFuncR','feFuncG','feFuncB'].forEach(tag => {
    const f = document.createElementNS(ns, tag);
    f.setAttribute('type','table');
    f.setAttribute('tableValues', `0 0.5 ${top}`);
    feCT.appendChild(f);
  });
  filter.appendChild(feCT);
  const [[m00,m01,m02],[m10,m11,m12],[m20,m21,m22]] = M;
  const fe = document.createElementNS(ns, 'feColorMatrix');
  fe.setAttribute('type','matrix');
  fe.setAttribute('values',
    `${m00} ${m01} ${m02} 0 0  ` +
    `${m10} ${m11} ${m12} 0 0  ` +
    `${m20} ${m21} ${m22} 0 0  ` +
    `0 0 0 1 0`);
  filter.appendChild(fe);
  defs.appendChild(filter);
  svg.appendChild(defs);
  document.body.appendChild(svg);
  _ppSvgFilter = svg;
}

function _applyPostProcessingOverlay(ctx, w, h, key){
  if(!key || !w || !h) return;
  const hueDeg = Number.isFinite(key.hueShift)   ? key.hueShift   : 0;
  const sat    = Number.isFinite(key.saturation) ? key.saturation : 1;
  const con    = Number.isFinite(key.contrast)   ? key.contrast   : 1;
  const r      = Number.isFinite(key.red)        ? key.red        : 1;
  const g      = Number.isFinite(key.green)      ? key.green      : 1;
  const b      = Number.isFinite(key.blue)       ? key.blue       : 1;

  // PostProcessing.cs SetAmbient: luma = 0.3*r + 0.59*g + 0.11*b; Multiplier = rgb / luma
  const lumaT = 0.3 * r + 0.59 * g + 0.11 * b;
  const invL  = lumaT > 1e-6 ? (PP_BRIGHTNESS_BOOST / lumaT) : 0;
  const mr = r * invL, mg = g * invL, mb = b * invL;

  // Skip pass entirely when parameters are an exact no-op
  if(
    Math.abs(hueDeg) < 1e-4 &&
    Math.abs(sat - 1) < 1e-4 &&
    Math.abs(con - 1) < 1e-4 &&
    Math.abs(mr - 1) < 1e-4 &&
    Math.abs(mg - 1) < 1e-4 &&
    Math.abs(mb - 1) < 1e-4
  ){
    return;
  }

  // Primary path: exact GPU fragment shader pass (in-place before editor overlays!)
  if(_initPPWebGL()){
    const gl = _ppGl;
    if(_ppGlCanvas.width !== w || _ppGlCanvas.height !== h){
      _ppGlCanvas.width = w;
      _ppGlCanvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, _ppGlTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);

    gl.useProgram(_ppGlProg);
    gl.uniform1f(_ppGlLoc.hue, hueDeg);
    gl.uniform1f(_ppGlLoc.sat, sat);
    gl.uniform1f(_ppGlLoc.con, con);
    gl.uniform3f(_ppGlLoc.mul, mr, mg, mb);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Replace world pixels in-place so editor overlays drawn afterward stay 100% ungraded
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(_ppGlCanvas, 0, 0);
    ctx.restore();
    return;
  }

  // Fallback only if WebGL is unavailable
  const M = _buildPostProcessMatrix(hueDeg, sat, r, g, b);
  const FILTER_ID = '_sfs_pp_full';
  _ensureSvgFilter(FILTER_ID, con, M);
  ctx.canvas.style.filter = `url(#${FILTER_ID})`;
}

// Called when post-proc is disabled to remove any fallback canvas filter
function _clearPostProcessingFilter(){
  if(vp) vp.style.filter = '';
}
// Day/night carrier detection — shared with tools.js hit-testing (selectBody/
// zoomToBody click paths) so these physically-tiny invisible carrier bodies
// (named e.g. "DN", "DayNightCycle", "Day and Night", or auto-named
// "<parent>_DayNight" by the DN tool) are never the thing a click/double-click
// resolves to instead of the real planet they orbit. Kept at module scope
// (not inside _drawViewportNow) precisely so it's one definition used
// everywhere this needs to be checked, rather than drifting copies.
const DN_CARRIER_NAME_RE = /(?:^|[^a-z0-9])(d[\s_-]?n|day[\s_-]?(?:and[\s_-]?)?night(?:[\s_-]?cycle)?)(?:[^a-z0-9]|$)/i;
function isDayNightCarrier(n){
  if(bodies[n]?.preset === 'dayNightCycle') return true;
  return DN_CARRIER_NAME_RE.test(n);
}

// Power-of-2 zoom-dependent texture sizing (128px, 256px, 512px, 1024px, etc.)
// capped at native texture max dimension, preserving full culling.
function _zoomPowerOf2Size(screenPx, nativeMax = 2048) {
  const target = Math.max(64, Math.round(screenPx));
  let sz = 128;
  while (sz < target && sz < 2048 && sz < nativeMax) {
    sz *= 2;
  }
  return Math.min(sz, nativeMax || 2048);
}

// Per-body effective detail fraction (0-1), combining three independent
// inputs into the one number every terrain/texture-resolution read below
// actually uses:
//   1. window.terrainDetail — the user's own manual baseline slider (0-100)
//   2. drawViewport._adaptiveDetail — the FPS-driven multiplier computed at
//      the top of _drawViewportNow (backs off automatically when frames are
//      coming in slow, recovers when they're fast again)
//   3. Selected-body priority — the currently selected body always renders
//      at full detail (both 1 and 2 above are bypassed for it entirely) so
//      the one body the user is actually looking at/editing never degrades,
//      even while every other visible body is being scaled back to keep
//      the frame rate up.
// Called once per body per detail-consuming site, so it stays cheap (a
// couple of property reads and a comparison) rather than doing anything
// expensive here.
function _effectiveDetailFrac(name){
  const manual = (typeof window !== 'undefined' && window.terrainDetail != null)
    ? window.terrainDetail / 100 : 1;
  const adaptive = (drawViewport._adaptiveDetail != null) ? drawViewport._adaptiveDetail : 1;
  // Keep focused/selected body at full detail on capable hardware, while still
  // backing off gracefully on struggling low-mid devices so selecting never stalls FPS.
  const isFocused = (typeof selectedBody !== 'undefined' && name === selectedBody) ||
                    window._zoomTransitionFocus === name;
  if(isFocused){
    const focusedAdaptive = adaptive >= 0.75 ? 1 : Math.max(0.35, adaptive / 0.75);
    return manual * focusedAdaptive;
  }
  return manual * adaptive;
}

// -- Large-scene fast paths ---------------------------------------------------
// Once more than this many bodies are being drawn in one frame, plain icon-only
// bodies switch to a cheaper (flat-fill) icon, labels are thinned so they don't
// pile up, and tiny SOI circles use fewer segments. Scenes at or below the
// threshold render exactly as before.
const FAST_ICON_BODY_THRESHOLD = 200;

// A "plain icon" carries none of the per-body data that the full draw pipeline
// exists to render (terrain, atmosphere, clouds, rings, water, landmarks) and is
// not a star/black hole/barycentre, so the only thing the full pipeline would
// draw for it is the icon disc, selection rings and label.
// A "VFX carrier": a near-zero-radius body at (or near) SMA 0 whose whole job is to paint a
// CLOUDS texture band over its parent (e.g. a rotating gas-giant surface layer). Like the
// front-cloud decorators it has no independent presence, so LOD/overlap culling must not apply.
function _isCloudVfxCarrier(b){
  const av = b?.data?.ATMOSPHERE_VISUALS_DATA;
  const c = av?.CLOUDS;
  if(c && c.texture && c.texture !== 'None' && (c.alpha === undefined || c.alpha > 0.005)) return true;
  // Gradient-only / parallax carrier: atmosphere GRADIENT texture painted by a body
  // that has no ATMOSPHERE_PHYSICS_DATA & no TERRAIN_DATA, or radius <= 0.
  const g = av?.GRADIENT;
  const rawR = Number(b?.data?.BASE_DATA?.radius);
  return !!(g && g.texture && g.texture !== 'None' &&
    ((!Number.isFinite(rawR) || rawR <= 0) || (!b.data.ATMOSPHERE_PHYSICS_DATA && !b.data.TERRAIN_DATA)));
}

function _isPlainIconBody(b){
  if(b.isCenter) return false;
  const p = b.preset;
  if(p === 'star' || p === 'blackhole' || p === 'barycentre') return false;
  const d = b.data;
  return !(d.TERRAIN_DATA || d.ATMOSPHERE_PHYSICS_DATA || d.ATMOSPHERE_VISUALS_DATA ||
           d.FRONT_CLOUDS_DATA || d.RINGS_DATA || d.WATER_DATA ||
           (d.LANDMARKS && d.LANDMARKS.length));
}

// ── Promote lazily-registered vanilla textures that the CURRENT system
// actually references, ahead of the background sweep in assets.js.
// Scans selectedBody immediately and throttles full-system scans to avoid
// redundant per-frame traversal on 200+ body systems during pan/zoom.
function _promoteBodyTextures(d){
  if(!d) return;
  const av = d.ATMOSPHERE_VISUALS_DATA;
  if(av){
    if(av.GRADIENT?.texture) ensureTextureDecoded(av.GRADIENT.texture);
    if(av.CLOUDS?.texture)   ensureTextureDecoded(av.CLOUDS.texture);
  }
  if(d.FRONT_CLOUDS_DATA?.cloudsTexture) ensureTextureDecoded(d.FRONT_CLOUDS_DATA.cloudsTexture);
  const ttd = d.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA;
  if(ttd){
    if(ttd.planetTexture)     ensureTextureDecoded(ttd.planetTexture);
    if(ttd.surfaceTexture_A)  ensureTextureDecoded(ttd.surfaceTexture_A);
    if(ttd.surfaceTexture_B)  ensureTextureDecoded(ttd.surfaceTexture_B);
    if(ttd.terrainTexture_C)  ensureTextureDecoded(ttd.terrainTexture_C);
  }
  if(d.RINGS_DATA?.ringsTexture)      ensureTextureDecoded(d.RINGS_DATA.ringsTexture);
  if(d.WATER_DATA?.oceanMaskTexture)  ensureTextureDecoded(d.WATER_DATA.oceanMaskTexture);
}

function _promoteReferencedTextures(){
  if(typeof ensureTextureDecoded !== 'function') return;
  if(typeof _lazyTexRegistry !== 'undefined'){
    let _hasLazy = false;
    for(const _k in _lazyTexRegistry){ _hasLazy = true; break; }
    if(!_hasLazy) return;
  }
  if(typeof selectedBody !== 'undefined' && selectedBody && bodies[selectedBody]?.data){
    _promoteBodyTextures(bodies[selectedBody].data);
  }
  const now = performance.now();
  const bodyCount = Object.keys(bodies).length;
  if(_promoteReferencedTextures._lastCount === bodyCount &&
     (now - (_promoteReferencedTextures._lastT || 0)) < 400){
    return;
  }
  _promoteReferencedTextures._lastCount = bodyCount;
  _promoteReferencedTextures._lastT = now;
  for(const name in bodies){
    _promoteBodyTextures(bodies[name]?.data);
  }
}

window._hoveredLandmark = window._hoveredLandmark || null;
let _lmHitTargets = [];

function _lmNormAngleDegGlobal(a){ while(a>180) a-=360; while(a<=-180) a+=360; return a; }

window._hitTestLandmark = function(mx, my){
  let best = null;
  let bestScore = Infinity;
  for(let i = _lmHitTargets.length - 1; i >= 0; i--){
    const t = _lmHitTargets[i];
    const dDot = Math.hypot(mx - t.lx, my - t.ly);
    const inLabel = mx >= t.lx - t.labelHalfW && mx <= t.lx + t.labelHalfW &&
                    my >= t.ly - 24 && my <= t.ly + 4;
    if(dDot <= 13 || inLabel){
      const score = dDot; // prioritize dot/label hits
      if(score < bestScore){
        bestScore = score;
        best = { body: t.body, idx: t.idx };
      }
      continue;
    }
    if(Math.abs(t.angSpan) > 0.01){
      const angRad = Math.atan2(-(my - t.spY), mx - t.spX);
      const angDeg = angRad * 180 / Math.PI;
      const dAng = Math.abs(_lmNormAngleDegGlobal(angDeg - t.midDeg));
      if(dAng <= Math.abs(t.angSpan) * 0.5 + 0.5){
        let surfR = t.physR_px;
        if(t.terrRes && t.radius_m > 0){
          const TWO_PI = Math.PI * 2;
          const normAng = ((angRad % TWO_PI) + TWO_PI) % TWO_PI;
          const idx = Math.round(normAng / TWO_PI * t.terrRes.N) % t.terrRes.N;
          const h = t.terrRes.heights[idx] || 0;
          surfR = t.physR_px * (1 + h / t.radius_m);
        }
        const distC = Math.hypot(mx - t.spX, my - t.spY);
        if(distC >= surfR - 14 && distC <= surfR + 22){
          const score = 1000 + dAng * 10 + Math.abs(distC - surfR);
          if(score < bestScore){
            bestScore = score;
            best = { body: t.body, idx: t.idx };
          }
        }
      }
    }
  }
  return best;
};

function _drawViewportNow(){
  _lmHitTargets = [];
  if(window._hoveredLandmark && !bodies[window._hoveredLandmark.body]) window._hoveredLandmark = null;
  _promoteReferencedTextures();
  // Track global camera motion — splitting zoom from pan so panning doesn't
  // force zoom-dependent offscreen canvases (polar atmosphere, clouds, front
  // clouds, terrain N) to downscale and then spike-rebuild 140ms later.
  const _camNow = performance.now();
  const _vpZoomMoved = (
    drawViewport._lastVpZ == null ||
    Math.abs(vpZ - drawViewport._lastVpZ) > drawViewport._lastVpZ * 0.005
  );
  const _vpMoved = _vpZoomMoved ||
    Math.abs(vpOffX - (drawViewport._lastVpOffX ?? vpOffX)) * vpZ > 0.5 ||
    Math.abs(vpOffY - (drawViewport._lastVpOffY ?? vpOffY)) * vpZ > 0.5;
  if(_vpZoomMoved) drawViewport._lastZoomMoveT = _camNow;
  if(_vpMoved) drawViewport._lastCamMoveT = _camNow;
  drawViewport._lastVpZ = vpZ;
  drawViewport._lastVpOffX = vpOffX;
  drawViewport._lastVpOffY = vpOffY;
  const _zoomSettled = (_camNow - (drawViewport._lastZoomMoveT || 0)) > 120;
  const _camSettled = (_camNow - (drawViewport._lastCamMoveT || 0)) > 120;
  window._lastViewportDrawMs = _camNow;
  if(!_camSettled || !_zoomSettled){
    clearTimeout(drawViewport._settleTimer);
    drawViewport._settleTimer = setTimeout(() => {
      if(typeof drawViewport === 'function') drawViewport();
      if(typeof window._bgMarkDirty === 'function') window._bgMarkDirty();
    }, 140);
  }
  // ── Adaptive detail: measure real frame-to-frame time and back off the
  // shared detail baseline when frames are coming in slow, recover when
  // they're fast again. Only samples while draws are actually happening
  // (pan/zoom/animation) — idle periods between draws don't fire this and
  // the last resolved value just holds, which is the right behavior since
  // there's no rendering work to be slow at when nothing's being drawn.
  (function _sampleAdaptiveDetail(){
    const now = performance.now();
    const last = drawViewport._lastFrameT;
    drawViewport._lastFrameT = now;
    if(last == null) return; // first frame this session — nothing to compare yet
    const dt = now - last;
    // Ignore gaps that are clearly "was idle, not actually slow" — e.g. the
    // first frame after minutes of no interaction shouldn't read as a stall.
    if(dt <= 0 || dt > 500) return;
    const fps = 1000 / dt;
    if(!drawViewport._fpsHistory) drawViewport._fpsHistory = [];
    const hist = drawViewport._fpsHistory;
    hist.push(fps);
    if(hist.length > 20) hist.shift(); // ~last 20 drawn frames, not wall-clock time
    const avgFps = hist.reduce((a,b)=>a+b, 0) / hist.length;

    // Target window: above 50fps we're comfortable and drift detail back up;
    // below 30fps we're visibly stuttering and back detail off. Between the
    // two, hold steady rather than hunting — avoids oscillating every frame
    // right at the boundary.
    if(drawViewport._adaptiveDetail == null) drawViewport._adaptiveDetail = 1;
    const FPS_LOW = 30, FPS_HIGH = 50;
    const STEP = 0.03; // per-frame nudge — reaches full range over ~1-2s of sustained low/high fps, not an instant jump
    if(avgFps < FPS_LOW){
      drawViewport._adaptiveDetail = Math.max(0.2, drawViewport._adaptiveDetail - STEP);
    } else if(avgFps > FPS_HIGH){
      drawViewport._adaptiveDetail = Math.min(1, drawViewport._adaptiveDetail + STEP);
    }
  })();

  // NOTE: _terrainClipCache is intentionally NOT cleared here. Its cache key
  // (bodyName|N|radius_m|arcKey — see _getUnitTerrainPath) already excludes
  // screen position and zoom level by design: paths are built in unit-radius
  // space and placed via translate+scale at draw time, so a cached Path2D
  // stays valid across camera movement and only needs rebuilding when N or
  // the visible arc genuinely changes. Wiping the whole cache every frame
  // defeated that entirely — every visible terrain body's Path2D (often
  // thousands of lineTo calls for a large planet) was being rebuilt from
  // scratch on every single frame, which was the dominant cost of the
  // zoom/pan stutter. The cache is still bounded (300-entry eviction) and
  // still explicitly invalidated on real changes via invalidateTerrainCache().
  // Self-heal: if canvas has no size, set it now
  if(!vp.width || !vp.height){
    vp.width  = window.innerWidth;
    vp.height = Math.max(100, window.innerHeight - 76);
  }
  // Always clear the PP CSS filter at frame start — it is re-applied below only if active.
  // This prevents stale filters persisting across frames when PP is toggled or no body found.
  vp.style.filter = '';
  const _prevSMAScale = _cachedSMAScale;
  _cachedSMAScale = null; // invalidate per-frame cache
  const _newSMAScale = getSMAScale();
  // When getSMAScale changes (body added/removed changing maxSMA), all bodyWorldPos values
  // rescale proportionally. Compensate vpOffX/Y and unlocked overlay worldX/Y by the same
  // ratio so nothing visually jumps.
  if (_prevSMAScale !== null && _prevSMAScale !== _newSMAScale && _newSMAScale > 0) {
    const ratio = _newSMAScale / _prevSMAScale;
    vpOffX *= ratio;
    vpOffY *= ratio;
    if (typeof _imgOverlays !== 'undefined') {
      _imgOverlays.forEach(ov => {
        if (!ov.lockToBody || ov.lockToBody === 'None') {
          ov.worldX *= ratio;
          ov.worldY *= ratio;
        }
        // worldW/H drive screen size (worldW * vpZ) — rescale for all overlays
        ov.worldW *= ratio;
        ov.worldH *= ratio;
      });
    }
  }
  ctx2.clearRect(0, 0, vp.width, vp.height);

  const names = Object.keys(bodies);
  if(names.length === 0) return;
  // Computed once and reused everywhere below — was a separate names.find()
  // linear scan in 3 different places every frame (distance rings, the
  // habitable-zone band, and the post-processing pass).
  const _centerBodyName = names.find(n => bodies[n].isCenter);

  // ── STEP 1: compute all world positions (centre = origin) ──
  // Multi-pass so moons (children of planets) resolve correctly
  // Reset the module-level position map for this frame
  // Reassigning a fresh object is faster than deleting keys one at a time
  // (delete-heavy mutation forces V8 to de-optimize the object's hidden
  // class every frame). Safe because every reader (sidebar.js, tools.js,
  // and the rest of this file) reads the current value of the module-level
  // `bodyWorldPos` binding, not a captured reference to the old object.
  bodyWorldPos = {};
  // Seed center at origin; bodies with no orbit data also sit at origin
  names.forEach(n => { if(bodies[n].isCenter || !bodies[n].data.ORBIT_DATA) bodyWorldPos[n] = {x:0, y:0}; });
  // Also seed any parent name that's referenced but not in bodies (e.g. 'Sun' fallback)
  names.forEach(n => {
    const par = bodies[n].data.ORBIT_DATA?.parent;
    if(par && !bodies[par]) bodyWorldPos[par] = {x:0, y:0};
  });

  // Resolve nested parents to arbitrary depth, with cycle fallback
  let _resolvedProgress = true;
  while(_resolvedProgress){
    _resolvedProgress = false;
    for(let _ni = 0; _ni < names.length; _ni++){
      const name = names[_ni];
      if(bodyWorldPos[name]) continue;
      const od = bodies[name].data.ORBIT_DATA;
      if(!od){ bodyWorldPos[name] = {x:0, y:0}; _resolvedProgress = true; continue; }
      const parentPos = bodyWorldPos[od.parent];
      if(!parentPos) continue; // parent not yet resolved
      const smaPx = smaToPixels(effectiveSMA(od));
      const rawEcc = Number(od.eccentricity);
      const ecc = Number.isFinite(rawEcc) ? Math.max(0, Math.min(0.999, rawEcc)) : 0;
      const rawAop = Number(od.argumentOfPeriapsis);
      const aop = Number.isFinite(rawAop) ? rawAop : 0;
      const g = orbitGeometry(smaPx, ecc, aop, parentPos.x, parentPos.y);
      bodyWorldPos[name] = {
        x: Number.isFinite(g.bodyX) ? g.bodyX : parentPos.x,
        y: Number.isFinite(g.bodyY) ? g.bodyY : parentPos.y
      };
      _resolvedProgress = true;
    }
  }
  // Anchor any remaining unresolved bodies (e.g. parent cycles) safely at origin
  for(let _ni = 0; _ni < names.length; _ni++){
    const name = names[_ni];
    if(!bodyWorldPos[name]) bodyWorldPos[name] = {x:0, y:0};
  }

  // ── STEP 3: compute LOD visibility/fade, then draw bodies ──
  // Every orbiting body fades based on its OWN screen-orbit size.
  // Tiny orbit on screen = too crowded to show = fade out.
  // Center body is always fully visible.
  // Selected body is always fully visible.
  //
  // Thresholds (screen pixels of the body's own SMA):
  //   < BODY_FADE_MIN  → invisible
  //   > BODY_FADE_MAX  → fully visible
  //   label fades in even later (at 2× BODY_FADE_MAX)

  const BODY_FADE_MIN = 20;   // own orbit px: below this body is hidden
  const BODY_FADE_MAX = 60;   // own orbit px: above this body is fully visible

  const bodyVisible  = {};
  const bodyFadeVal  = {};
  const labelFadeVal = {};

  names.forEach(name => {
    const b = bodies[name];
    const od = b.data.ORBIT_DATA;

    // Center: always fully visible (also exempt from zoom-transition culling
    // below — keeping the star/anchor visible during a zoom avoids a
    // disorienting "everything but the sun vanished" flash)
    if(b.isCenter || !od){
      bodyVisible[name]=true; bodyFadeVal[name]=1; labelFadeVal[name]=1; return;
    }

    // Own orbit in screen pixels
    const ownSMApx = smaToPixels(effectiveSMA(od)) * vpZ;

    const f  = Math.max(0, Math.min(1, (ownSMApx - BODY_FADE_MIN) / (BODY_FADE_MAX - BODY_FADE_MIN)));
    const lf = Math.max(0, Math.min(1, (ownSMApx - BODY_FADE_MAX) / BODY_FADE_MAX));

    bodyVisible[name]  = f > 0;
    bodyFadeVal[name]  = f;
    labelFadeVal[name] = lf;

    // During a zoomToBody() pan/zoom transition, cull every body except the
    // one being zoomed to. This avoids repeatedly rebuilding per-body caches
    // (atmosphere polar disc, water overlay, surface pixel samples) for every
    // OTHER visible body on every animation frame while vpZ sweeps through
    // multiple cache-bucket boundaries — that repeated rebuild across many
    // bodies, every frame, for ~300ms is what caused the double-click-to-zoom
    // stutter on large systems. Only the target body still needs to render at
    // full fidelity throughout the transition; everything else reappears
    // instantly once _zoomTransitionFocus is cleared at animation end.
    if(window._zoomTransitionFocus && name !== window._zoomTransitionFocus){
      bodyVisible[name] = false;
      return;
    }

    // Front-cloud decorator exemption: bodies whose only job is to paint a
    // FRONT_CLOUDS_DATA disc over their parent (day/night terminators, city
    // lights, bioluminescence) are deliberately placed at a very small or
    // near-zero SMA — that's the whole trick, not an accident. The own-SMA
    // fade above exists to hide clutter from real, distant satellites; it
    // has no business culling a body with no independent presence of its
    // own. Without this, any decorator body orbiting inside BODY_FADE_MIN
    // (~20px on screen) is thrown out before it ever reaches the draw loop,
    // silently deleting the whole effect (e.g. Earth's city lights, or a
    // close-orbit shadow disc) instead of just fading its OWN disc/label,
    // which is all the original fade was ever meant to do.
    const fcd = b.data.FRONT_CLOUDS_DATA;
    const _gradParallax = _accurateDepthMode &&
      b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT &&
      b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT.texture &&
      b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT.texture !== 'None' &&
      Math.abs(b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT.positionZ || 0) > 1;
    if((fcd && fcd.cloudsTexture && fcd.cloudsTexture !== 'None') || _isCloudVfxCarrier(b) || _gradParallax){
      bodyVisible[name] = true;
      bodyFadeVal[name] = 1;
      // Label fade stays as computed — we still don't want a label floating
      // over the parent for a body that's invisible by design.
    }

    // Selected body always fully shown
    if(selectedBody === name){ bodyVisible[name]=true; bodyFadeVal[name]=1; labelFadeVal[name]=1; }
  });

  bodyVisibleMap = bodyVisible;

  // ── STEP 2: draw orbit ellipses ──
  const W = vp.width, H = vp.height;
  const diagPx = Math.hypot(W, H);
  // Pre-parse body colours once (cached per body color string, not per frame)
  if(!drawViewport._orbitRGBCache) drawViewport._orbitRGBCache = {};
  const orbitRGB = {};
  {
    // Only create the temp canvas when there's a cache miss
    let tmp = null, tc = null;
    names.forEach(name => {
      const colorStr = (bodies[name].color || '#aaaaaa,#555555').split(',')[0].trim();
      if(!drawViewport._orbitRGBCache[colorStr]){
        if(!tmp){ tmp = document.createElement('canvas'); tmp.width=1; tmp.height=1; tc = tmp.getContext('2d'); }
        tc.clearRect(0,0,1,1); tc.fillStyle = colorStr; tc.fillRect(0,0,1,1);
        const d = tc.getImageData(0,0,1,1).data;
        drawViewport._orbitRGBCache[colorStr] = [d[0], d[1], d[2]];
      }
      orbitRGB[name] = drawViewport._orbitRGBCache[colorStr];
    });
  }

  // Additive compositing — overlapping orbits brighten naturally
  ctx2.save();
  ctx2.globalCompositeOperation = 'lighter';

  // Batch orbit lines that share the same stroke style (color + line width +
  // quantized alpha) into one Path2D, stroked once per bucket instead of
  // once per body. Canvas draw-call overhead (state changes + submission)
  // dominates over raw path cost once there are many bodies — asteroid
  // belts especially, where most bodies already share the exact same preset
  // color, collapsing hundreds of stroke() calls into a handful of buckets.
  // Alpha is quantized to steps of 1/48 (~0.021) — far finer than
  // perceptible for a translucent orbit line — so bodies at slightly
  // different fade levels still land in the same bucket.
  const _orbitBuckets = new Map(); // "cr,cg,cb|lineWidth|quantizedAlpha" -> {path, rgb, lineWidth, alpha}

  names.forEach(name => {
    const b = bodies[name];
    const od = b.data.ORBIT_DATA;
    if(!od || b.isCenter) return;
    if((od.direction ?? 1) === 0) return; // stationary — no orbit ellipse
    const fade = bodyFadeVal[name] ?? 1;
    if(fade === 0 && selectedBody !== name) return;

    const smaPx = smaToPixels(effectiveSMA(od));
    const rxS = smaPx * vpZ;
    if(!Number.isFinite(rxS) || rxS < 0.5) return; // sub-pixel or invalid — skip

    const rawEcc = Number(od.eccentricity);
    const ecc = Number.isFinite(rawEcc) ? Math.max(0, Math.min(0.999, rawEcc)) : 0;
    const rawAop = Number(od.argumentOfPeriapsis);
    const aop = Number.isFinite(rawAop) ? rawAop : 0;
    const parentPos = bodyWorldPos[od.parent] || {x:0,y:0};
    const g = orbitGeometry(smaPx, ecc, aop, parentPos.x, parentPos.y);
    const sc = worldToScreen(g.ellCX, g.ellCY);
    const ryS = g.ry * vpZ;
    if(!Number.isFinite(sc.x) || !Number.isFinite(sc.y) || !Number.isFinite(ryS) || ryS < 0) return;

    // Off-screen cull: ellipse bounding box vs viewport (with margin)
    const margin = 4;
    if(sc.x + rxS < -margin || sc.x - rxS > W + margin ||
       sc.y + ryS < -margin || sc.y - ryS > H + margin) return;

    const isSelected = selectedBody === name;
    const [cr,cg,cb] = orbitRGB[name];
    const alpha = isSelected ? Math.min(1, 0.8 * fade) : Math.min(1, 0.22 * fade);
    const lineWidth = isSelected ? 2 : 1;

    const qa = Math.round(alpha * 48) / 48;
    const key = cr+','+cg+','+cb+'|'+lineWidth+'|'+qa;
    let bucket = _orbitBuckets.get(key);
    if(!bucket){
      bucket = { path: new Path2D(), cr, cg, cb, lineWidth, alpha: qa };
      _orbitBuckets.set(key, bucket);
    }
    const path = bucket.path;

    if(rxS > diagPx * 0.5) {
      // Zoomed in: ellipse is larger than viewport.
      // A giant-arc ellipse() is slow because the browser bezier-approximates
      // the full curve. Instead: manually tessellate ONLY the visible arc window.
      // Computed in absolute screen coordinates so it drops straight into a
      // shared batched path regardless of which body it belongs to.

      // Direction from ellipse centre toward viewport centre, in ellipse-local space
      const cosRot = Math.cos(-g.angle), sinRot = Math.sin(-g.angle);
      const toVX = W * 0.5 - sc.x;
      const toVY = H * 0.5 - sc.y;
      const lx = toVX * cosRot - toVY * sinRot;
      const ly = toVX * sinRot + toVY * cosRot;
      // Parametric angle pointing toward viewport centre
      const baseAngle = Math.atan2(ly / (ryS || 1), lx / (rxS || 1));
      // Half-angle of arc to draw: enough to cover the screen plus 20% margin
      const halfAngle = Math.min(Math.PI, (diagPx * 2.4) / Math.max(rxS, ryS));

      const startA = baseAngle - halfAngle;
      const endA   = baseAngle + halfAngle;
      const segs   = 48; // fixed cost regardless of zoom
      const step   = (endA - startA) / segs;
      const cosG = Math.cos(g.angle), sinG = Math.sin(g.angle);
      for(let i = 0; i <= segs; i++){
        const t  = startA + i * step;
        const ex = rxS * Math.cos(t);
        const ey = ryS * Math.sin(t);
        const sx = sc.x + ex * cosG - ey * sinG;
        const sy = sc.y + ex * sinG + ey * cosG;
        i === 0 ? path.moveTo(sx, sy) : path.lineTo(sx, sy);
      }
    } else {
      // Small enough — native ellipse() is fast and smooth. Its own rotation
      // parameter replaces the old per-body translate+rotate+ellipse(0,0,...),
      // since a shared batched path can't carry a per-body context transform —
      // each body's ellipse must already be positioned/rotated in absolute
      // coordinates when added to the path.
      path.ellipse(sc.x, sc.y, rxS, ryS, g.angle, 0, Math.PI * 2);
    }
  });

  for(const {path, cr, cg, cb, lineWidth, alpha} of _orbitBuckets.values()){
    ctx2.strokeStyle = `rgba(${cr},${cg},${cb},${alpha})`;
    ctx2.lineWidth = lineWidth;
    ctx2.stroke(path);
  }

  ctx2.restore(); // end lighter composite

  // ── Distance rings ────────────────────────────────────────────────────────
  // Concentric circles around the SELECTED body (or centre if nothing selected).
  // Only drawn when the setting is enabled (localStorage sfs_dist_rings).
  // Uses exact viewport annulus culling + visible arc slicing so large radii
  // never trigger Chromium dashed-arc stray lines across the screen.
  if(localStorage.getItem('sfs_dist_rings') !== '0'){
    const _ringBodyName = (typeof selectedBody !== 'undefined' && selectedBody && bodies[selectedBody])
      ? selectedBody
      : _centerBodyName;
    if(_ringBodyName && bodyWorldPos[_ringBodyName]){
      const _rWP = bodyWorldPos[_ringBodyName];
      const _cSP = worldToScreen(_rWP.x, _rWP.y);
      const _AU      = 1.496e11;
      const _smaScl  = getSMAScale();

      const _ringAUs  = typeof _getDistRingsCfg === 'function' ? _getDistRingsCfg() : [0.1,0.25,0.5,1,2,5,10,20,50,100,500,1000];
      const _RINGS = _ringAUs.map(au => ({
        m: _AU * au,
        label: typeof _ringLabel === 'function' ? _ringLabel(au) : au + ' AU',
      }));

      const _diagPx2 = Math.hypot(vp.width, vp.height);
      const _halfDiag2 = _diagPx2 * 0.55;
      const _vCx = vp.width * 0.5, _vCy = vp.height * 0.5;
      const _distToCenter = Math.hypot(_vCx - _cSP.x, _vCy - _cSP.y);
      const _acRgb = getComputedStyle(document.documentElement).getPropertyValue('--ac-rgb').trim() || '120,200,255';

      ctx2.save();
      ctx2.lineWidth = 0.85;

      if(Number.isFinite(_cSP.x) && Number.isFinite(_cSP.y) && Number.isFinite(_distToCenter))
      for(const {m, label} of _RINGS){
        const _rpx = m * _smaScl * vpZ;
        if(!Number.isFinite(_rpx) || _rpx < 22 || _rpx > _diagPx2 * 60) continue;
        // Exact annulus cull: skip rings completely outside or completely enclosing the viewport
        if(_distToCenter - _halfDiag2 > _rpx) continue;
        if(_distToCenter + _halfDiag2 < _rpx) continue;

        const _fadeIn    = Math.min(1, (_rpx - 22) / 24);
        const _coverage  = Math.min(1, _diagPx2 / _rpx);
        const _alpha     = _fadeIn * Math.min(1, _coverage * 3.2) * 0.36;
        if(_alpha < 0.015) continue;

        ctx2.strokeStyle = `rgba(${_acRgb},${_alpha.toFixed(3)})`;
        ctx2.setLineDash([4, 6]);
        ctx2.beginPath();
        if(_rpx > _diagPx2 * 1.15 && _distToCenter > 1){
          // Draw only the visible arc slice to prevent huge-radius Skia chord glitches
          const _baseAng = Math.atan2(_vCy - _cSP.y, _vCx - _cSP.x);
          const _halfArc = Math.min(Math.PI, (_halfDiag2 / _rpx) * 1.45 + 0.04);
          ctx2.arc(_cSP.x, _cSP.y, _rpx, _baseAng - _halfArc, _baseAng + _halfArc);
        } else {
          ctx2.arc(_cSP.x, _cSP.y, _rpx, 0, Math.PI * 2);
        }
        ctx2.stroke();
        ctx2.setLineDash([]);

        if(_alpha > 0.04){
          // Place label at top of ring if visible, otherwise along the visible arc toward viewport center
          let _lx = _cSP.x, _ly = _cSP.y - _rpx;
          if(_lx < 28 || _lx > vp.width - 28 || _ly < 18 || _ly > vp.height - 18){
            const _ang = Math.atan2(_vCy - _cSP.y, _vCx - _cSP.x);
            _lx = _cSP.x + Math.cos(_ang) * _rpx;
            _ly = _cSP.y + Math.sin(_ang) * _rpx;
          }
          if(_lx >= 20 && _lx <= vp.width - 20 && _ly >= 14 && _ly <= vp.height - 14){
            ctx2.globalAlpha = Math.min(0.9, _alpha * 2.3);
            ctx2.fillStyle = `rgba(${_acRgb},1)`;
            ctx2.font = '10px "JetBrains Mono",monospace';
            ctx2.textAlign = 'center';
            ctx2.textBaseline = 'bottom';
            ctx2.fillText(label, _lx, _ly - 3);
            ctx2.globalAlpha = 1;
          }
        }
      }

      ctx2.restore();
    }
  }
  // ── End distance rings ────────────────────────────────────────────────────

  // ── Habitable-zone gradient band (Universe Sandbox style) ───────────────
  // Draws concentric red→green→blue color bands around the star, using the
  // same inverse-square-law HZ math as the Habitability Visualizer modal
  // (js/utils.js: _hzGetViewportZone / HZ_FLUX_INNER / HZ_FLUX_OUTER).
  // Rendered as three overlapping radial gradients rather than hard-edged
  // rings so the transition reads as a continuous temperature gradient
  // (too-hot → habitable → too-cold), matching the "soft glow" look of
  // Universe Sandbox's HZ overlay rather than a technical diagram ring.
  if(localStorage.getItem('sfs_hz_band') === '1' && typeof _hzGetViewportZone === 'function'){
    const _hz = _hzGetViewportZone();
    if(_hz && bodyWorldPos[_hz.starName]){
      const _hzWP  = bodyWorldPos[_hz.starName];
      const _hzSP  = worldToScreen(_hzWP.x, _hzWP.y);
      // _hz.inner_m/outer_m are TRUE physical AU distances (inverse-square-law
      // from the star's real luminosity) — i.e. they're already in "Realistic
      // difficulty" terms, since Realistic scales the file's Normal-mode SMA
      // up by the default 20x to approximate real-world distances (see
      // _DEF_SMA_SCALE / effectiveSMA above). getSMAScale() converts
      // *difficulty-scaled* (effectiveSMA) metres to px, matching where bodies
      // actually render — so a physically-real HZ radius has to be brought
      // into the current difficulty's terms first (i.e. divided back down out
      // of the 20x Realistic scaling, then scaled up by whatever the current
      // difficulty's own default multiplier is) before that conversion is
      // valid. Without this, the band only lined up in Realistic mode (where
      // this ratio is 1) and was oversized relative to actual planet
      // positions in Normal/Hard. This only matches the *default* per-body
      // scale, not a custom smaDifficultyScale override on a particular body.
      const _hzDiffAdjust = (_DEF_SMA_SCALE[viewDiffKey] ?? 1) / _DEF_SMA_SCALE.Realistic;
      const _hzScl = getSMAScale() * vpZ;
      const _innerPx = _hz.inner_m * _hzDiffAdjust * _hzScl;
      const _outerPx = _hz.outer_m * _hzDiffAdjust * _hzScl;
      // Inner/outer glow radii — extend a bit past the HZ edges themselves so
      // the red (too-hot) and blue (too-cold) zones are visually legible
      // rather than clipping exactly at the boundary. Scaled relative to the
      // band width so it looks proportional whether the HZ is a tight ring
      // (hot O/B star) or a huge span (dim M dwarf).
      const _bandWidth = Math.max(1, _outerPx - _innerPx);
      const _hotEdgePx  = Math.max(1, _innerPx - _bandWidth * 0.6);
      const _coldEdgePx = _outerPx + _bandWidth * 1.4;

      const _diagPx3 = Math.hypot(vp.width, vp.height);
      if(Number.isFinite(_hzSP.x) && Number.isFinite(_hzSP.y) && Number.isFinite(_coldEdgePx) && _coldEdgePx > 8 && _hotEdgePx < _diagPx3 * 3){
        ctx2.save();
        // Fade the whole overlay in as it grows on-screen, same shape as the
        // distance-rings fade, so it doesn't pop in harshly when zooming.
        const _hzFadeIn = Math.min(1, Math.max(0, (_outerPx - 8) / 24));
        ctx2.globalAlpha = _hzFadeIn * 0.55;
        ctx2.globalCompositeOperation = 'screen'; // additive-ish glow over dark space bg

        const grad = ctx2.createRadialGradient(_hzSP.x, _hzSP.y, 0, _hzSP.x, _hzSP.y, _coldEdgePx);
        // Stops expressed as fractions of _coldEdgePx (the gradient's outer radius).
        const _fracHot   = Math.min(0.98, _hotEdgePx  / _coldEdgePx);
        const _fracInner = Math.min(0.98, _innerPx    / _coldEdgePx);
        const _fracOuter = Math.min(0.99, _outerPx    / _coldEdgePx);
        grad.addColorStop(0,                          'rgba(255,70,40,0.85)');   // near star: scorching red
        grad.addColorStop(Math.max(0.001,_fracHot),   'rgba(255,140,40,0.35)'); // warming toward HZ
        grad.addColorStop(Math.max(_fracHot+0.001,_fracInner), 'rgba(90,230,110,0.55)'); // HZ inner edge: green
        grad.addColorStop((_fracInner+_fracOuter)/2,  'rgba(70,210,160,0.55)'); // HZ midpoint
        grad.addColorStop(Math.max(_fracInner+0.001,_fracOuter), 'rgba(80,160,255,0.30)'); // HZ outer edge: cooling to blue
        grad.addColorStop(1,                          'rgba(60,90,220,0)');     // fades to transparent

        ctx2.fillStyle = grad;
        ctx2.beginPath();
        ctx2.arc(_hzSP.x, _hzSP.y, _coldEdgePx, 0, Math.PI * 2);
        ctx2.fill();

        ctx2.restore();

        // Crisp boundary lines at the true inner/outer HZ edges — helps
        // precisely place a planet even though the fill itself is a soft
        // gradient. Faint, dashed, same visual language as distance rings.
        if(_innerPx > 8){
          ctx2.save();
          ctx2.globalAlpha = _hzFadeIn * 0.5;
          ctx2.strokeStyle = 'rgba(120,255,150,0.8)';
          ctx2.setLineDash([3,5]);
          ctx2.lineWidth = 1;
          ctx2.beginPath(); ctx2.arc(_hzSP.x, _hzSP.y, _innerPx, 0, Math.PI*2); ctx2.stroke();
          ctx2.beginPath(); ctx2.arc(_hzSP.x, _hzSP.y, _outerPx, 0, Math.PI*2); ctx2.stroke();
          ctx2.restore();
        }
      }
    }
  }
  // ── End habitable-zone band ──────────────────────────────────────────────


  const centerName2 = _centerBodyName;
  const centerR_m = centerName2 ? ((bodies[centerName2].data.BASE_DATA||{}).radius || 1) : 1;
  const CENTER_PX = BODY_PX['star'];

  // ── Draw order: parents before children, then positionZ among siblings ──
  // Object.keys(bodies) has no meaningful order — it just reflects import/creation
  // order — so with no sort at all, a moon that happens to come before its planet
  // in the zip gets drawn (and thus visually painted over) first, hiding its own
  // effects behind the planet. This matters most for the "invisible moon with
  // front clouds" day/night trick: the moon's front-cloud disc must paint AFTER
  // the body it's decorating, which only happens reliably if we draw the orbit
  // hierarchy root-to-leaf.
  //
  // Hierarchy depth alone isn't the whole story, though. The actual game
  // (FrontClouds.cs) gives every front-cloud layer the exact same sortingOrder
  // (200) on every body — the ONLY thing that ever differentiates draw order
  // between them is each layer's own world Z, i.e. planet.data.frontClouds.
  // positionZ (Vector3.forward * positionZ, so more-negative Z sits closer to
  // camera and draws on top). Advanced setups stack multiple invisible moons
  // on the SAME parent to fake e.g. clouds (positionZ +5000, further back) +
  // a day/night terminator (positionZ ~0, middle) + city lights (positionZ
  // -5000, frontmost) — three siblings all at the same hierarchy depth, whose
  // correct relative order depends entirely on positionZ, not on which was
  // imported first. So: depth is still the primary (coarse) key, but among
  // bodies at the same depth we now break ties by positionZ — more positive
  // sorts earlier (drawn first/behind), more negative sorts later (drawn
  // last/in front) — matching the game exactly. Bodies without front-cloud
  // data are treated as positionZ=0 (neutral middle), same as the engine's
  // own convention of clouds/atmosphere/rings being local Z offsets from an
  // implicit zero at the body's own root. Both maps are memoized fresh each
  // frame since bodies/orbits can be edited live; Array.sort is stable, so
  // any remaining ties keep their original relative order.
  const _bodyDepth = {};
  function _depthOf(n, guard){
    if(_bodyDepth[n] !== undefined) return _bodyDepth[n];
    guard = guard || 0;
    const b = bodies[n];
    const par = b?.data?.ORBIT_DATA?.parent;
    if(!b || b.isCenter || !par || !bodies[par] || guard > 24) return (_bodyDepth[n] = 0);
    return (_bodyDepth[n] = _depthOf(par, guard + 1) + 1);
  }
  names.forEach(n => _depthOf(n));
  const _bodyFcZ = {};
  names.forEach(n => {
    const fcd = bodies[n]?.data?.FRONT_CLOUDS_DATA;
    _bodyFcZ[n] = (fcd && typeof fcd.positionZ === 'number') ? fcd.positionZ : 0;
  });
  // This ONLY reorders which body's ICON draws first in this same pass — it
  // does not touch _bodyFcZ or the separate _fcDeferred front-cloud disc pass
  // below, which is what actually renders the day/night terminator effect and
  // must keep sorting purely by positionZ regardless of hierarchy depth.
  // Forcing these bodies to draw_order-first means every other body (their
  // parent/grandparent included) naturally paints over their icon afterward,
  // via ordinary painter's-algorithm — no cull, no special-case skip, just
  // correct back-to-front order for the icon specifically. (isDayNightCarrier
  // is defined at module scope above, shared with tools.js hit-testing.)
  const drawOrder = names.slice().sort((a, b) => {
    const dnA = isDayNightCarrier(a), dnB = isDayNightCarrier(b);
    if(dnA !== dnB) return dnA ? -1 : 1; // DN carriers always draw first (furthest back)
    return (_bodyDepth[a] - _bodyDepth[b]) || (_bodyFcZ[b] - _bodyFcZ[a]);
  });

  bodyScreenPos = {};
  // Front-cloud composites are collected here instead of drawn immediately.
  // Reason: each body's surface/terrain/atmosphere is painted in this same
  // per-body pass, in drawOrder (hierarchy-depth-primary, positionZ only
  // breaking ties among siblings at the same depth). That's correct for
  // ordering separate decorator bodies against EACH OTHER, but it means a
  // body whose own FRONT_CLOUDS_DATA.positionZ happens to be very negative
  // (e.g. bioluminescence/city-lights painted directly on the planet itself,
  // not via a separate invisible moon) gets its ENTIRE draw pass — surface
  // included — sorted ahead of a sibling shadow body's pass, since the sort
  // key can't tell "this body's own decorative layer" apart from "this body's
  // solid surface". The shadow body then paints first and gets immediately
  // painted over by the planet's own surface, so the darkening never shows.
  // Fix: draw every body's surface/terrain/atmosphere fully in this loop as
  // before (unchanged), but defer the front-cloud disc itself into a second,
  // separate pass at the very end, sorted purely by positionZ across ALL
  // bodies regardless of hierarchy depth or which body they visually sit on.
  // That lets a shadow disc darken any surface it geometrically overlaps,
  // while still letting a more-negative-Z layer (front clouds, city lights)
  // paint back on top of that shadow afterward — matching the game, where
  // FrontClouds.cs gives every layer the same sortingOrder and only
  // positionZ (a flat, global Z) ever decides relative order.
  const _fcDeferred = [];
  const _fcDebugItems = [];
  const _depthQueue = _accurateDepthMode ? [] : null;
  let _depthSeq = 0;
  const _overlayQueue = _accurateDepthMode ? [] : null;
  // SFS perspective camera projection (World_PC.unity: fieldOfView = 38°, CameraManager.cs: z = -camDist).
  // Moving the camera (vpOffX/vpOffY) or zooming (vpZ) shifts & scales Z-offset layers relative to z=0.
  const _SFS_TAN_HALF_FOV = Math.tan(19 * Math.PI / 180); // tan(38° / 2) ≈ 0.3443276
  const _frameSMAScale = getSMAScale();
  const _framePxPerM = _frameSMAScale * vpZ;
  const _camDist_m = _framePxPerM > 0 ? (H * 0.5) / (_framePxPerM * _SFS_TAN_HALF_FOV) : 1e12;
  const _halfW = W * 0.5, _halfH = H * 0.5;
  function _projectZ(sp2, z_m, isAtmoGradient){
    if(!_accurateDepthMode || !Number.isFinite(z_m) || Math.abs(z_m) < 1e-6){
      return { x: sp2.x, y: sp2.y, persp: 1, visible: true, zEff: 0 };
    }
    // WorldEnvironment.cs UpdateAtmospherePosition: positive GRADIENT positionZ shifts by -0.25 * viewDistance
    const zEff = (isAtmoGradient && z_m > 0) ? Math.max(0, z_m - _camDist_m * 0.25) : z_m;
    const denom = _camDist_m + zEff;
    if(denom <= Math.max(0.05, _camDist_m * 0.02)){
      return { x: sp2.x, y: sp2.y, persp: 0, visible: false, zEff };
    }
    const persp = _camDist_m / denom;
    return {
      x: _halfW + (sp2.x - _halfW) * persp,
      y: _halfH + (sp2.y - _halfH) * persp,
      persp,
      visible: true,
      zEff
    };
  }
  // Screen-space discs drawn so far this frame, used by the icon-overlap cull
  // below to keep bigger bodies visually on top of smaller ones.
  const _drawnDiscs = [];
  // Large-scene mode is decided once per frame from the number of bodies that
  // survived LOD culling, so it can't flip mid-frame.
  let _visCount = 0;
  for(let _vi = 0; _vi < names.length; _vi++) if(bodyVisible[names[_vi]]) _visCount++;
  const _fastMode = _visCount > FAST_ICON_BODY_THRESHOLD;
  // Coarse spatial hash of label anchor points already placed this frame.
  const _labelGrid = new Set();
  const _LABEL_CELL_W = 64, _LABEL_CELL_H = 14;
  drawOrder.forEach((name) => {
    try {
    const b = bodies[name];
    const wp = bodyWorldPos[name] || {x:0, y:0};
    const sp = worldToScreen(wp.x, wp.y);
    bodyScreenPos[name] = sp; // always store for hit-test even if not drawn

    if(!bodyVisible[name]){ 
      if(!_sfsDbgLogged['cull_'+name]){ _sfsDbgLogged['cull_'+name]=true; console.log(`[SFS|CULL] "${name}" hidden by LOD ownSMApx too small`); }
      return; // LOD cull
    }

    const _rawRadius = Number((b.data.BASE_DATA||{}).radius);
    const _isVfxZero = !Number.isFinite(_rawRadius) || _rawRadius <= 0;
    const bodyRadius_m = (!_isVfxZero && _rawRadius < 1e30) ? _rawRadius : 1;
    const _effectiveHasTerrain = !!b.data.TERRAIN_DATA && !_isVfxZero;

    // Fixed icon sizes — always the same pixel size regardless of zoom.
    // physR_px grows as you zoom in; once it exceeds the icon, the icon takes over.
    // This way bodies are always visible at any zoom level.
    const iconR = (b.isCenter ? 18
                : b.preset === 'star'         ? 14
                : b.preset === 'blackhole'    ? 12
                : (b.preset === 'gasgiant' || b.preset === 'ringedgiant') ? 10
                : (b.preset === 'planet' || b.preset === 'marslike' || b.preset === 'mercurylike') ? 7
                : b.preset === 'moon'         ? 5
                : b.preset === 'barycentre'   ? 4
                : 4) * iconScale; // asteroid

    // Physical radius in screen pixels at current zoom.
    // Apply radiusDifficultyScale so the body disc scales correctly relative to
    // orbital distances — matches game's ScalePlanetData(basics.radius *= radiusScale).
    const scale = getSMAScale();
    const radiusMult = getRadiusDifficultyMult(b.data.BASE_DATA);
    const physR_px = bodyRadius_m * radiusMult * scale * vpZ;

    // Use whichever is larger: icon floor or physical size. No viewport cap —
    // removing it lets the planet fill and exceed the screen when zoomed in,
    // and keeps atmosphere/clouds proportional at all zoom levels.
    const r = Math.max(iconR, physR_px);
    if(!Number.isFinite(sp.x) || !Number.isFinite(sp.y) || !Number.isFinite(physR_px) || !Number.isFinite(r) || r <= 0) return;

    // Difficulty-scaled SFS Z positions (mirrors Difficulty.ScalePlanetData):
    //   GRADIENT.positionZ (default -1)  *= atmoMult
    //   RINGS.positionZ    (default  0)  *= radiusMult
    //   FRONT_CLOUDS.positionZ (default -5000) *= atmoMult
    const _atmoMultDepth = getAtmoDifficultyMult(b.data);
    const _gradZRaw = b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.positionZ;
    const _atmoGradZ = (typeof _gradZRaw === 'number' ? _gradZRaw : -1) * _atmoMultDepth;
    const _atmoProj = _projectZ(sp, _atmoGradZ, true);
    const _atmoSp = { x: _atmoProj.x, y: _atmoProj.y };

    // Screen-space cull: check orthographic z=0 bounds (including tall terrain heightmaps)
    // AND any Z-projected layer bounds.
    let _cullR = r;
    if(_effectiveHasTerrain && envFlags.heightmaps && bodyRadius_m > 0){
      const _cullRm = Math.max(1, bodyRadius_m * radiusMult);
      const _cullTB = _getTerrainHeightBounds(name, b, _cullRm);
      if(_cullTB && _cullTB.maxH > 0){
        const _terrOuterR = Math.max(r, physR_px) * (1 + _cullTB.maxH / _cullRm);
        if(Number.isFinite(_terrOuterR) && _terrOuterR > _cullR) _cullR = _terrOuterR;
      }
    }
    let _anyProjOnScreen = false;
    if(b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT){
      const _GRD = b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT;
      const _cAtmoMult = _atmoMultDepth;
      const _outerM = (_isVfxZero ? (_GRD.height || 0) : ((b.data.ATMOSPHERE_PHYSICS_DATA?.height || 0) + (_GRD.height || 0))) * _cAtmoMult;
      if(Number.isFinite(_outerM) && _outerM > 0){
        const _rawAtmoR = _isVfxZero
          ? (_outerM * scale * vpZ)
          : Math.max(r, physR_px * (Math.max(1e-6, bodyRadius_m * radiusMult) + _outerM) / Math.max(1e-6, bodyRadius_m * radiusMult));
        _cullR = Math.max(_cullR, _rawAtmoR);
        if(_accurateDepthMode && _atmoProj.visible){
          const _pAtmoR = _rawAtmoR * _atmoProj.persp;
          if(_atmoSp.x + _pAtmoR >= 0 && _atmoSp.x - _pAtmoR <= W && _atmoSp.y + _pAtmoR >= 0 && _atmoSp.y - _pAtmoR <= H){
            _anyProjOnScreen = true;
          }
        }
      }
    }
    if(b.data.RINGS_DATA && b.data.RINGS_DATA.endRadius){
      const _ringRatio = b.data.RINGS_DATA.endRadius / bodyRadius_m;
      if(Number.isFinite(_ringRatio) && _ringRatio > 0){
        const _rawRingR = r * _ringRatio;
        _cullR = Math.max(_cullR, _rawRingR);
        if(_accurateDepthMode){
          const _rZ = ((typeof b.data.RINGS_DATA.positionZ === 'number') ? b.data.RINGS_DATA.positionZ : 0) * radiusMult;
          const _rP = _projectZ(sp, _rZ, false);
          if(_rP.visible){
            const _prR = _rawRingR * _rP.persp;
            if(_rP.x + _prR >= 0 && _rP.x - _prR <= W && _rP.y + _prR >= 0 && _rP.y - _prR <= H) _anyProjOnScreen = true;
          }
        }
      }
    }
    if(b.data.FRONT_CLOUDS_DATA && b.data.FRONT_CLOUDS_DATA.cloudsTexture &&
       b.data.FRONT_CLOUDS_DATA.cloudsTexture !== 'None'){
      const _fcAtmoMult  = _atmoMultDepth;
      const _fcR_eff_px   = bodyRadius_m * radiusMult;
      const _fcHeight_m   = Math.max(-_fcR_eff_px * 0.99, (b.data.FRONT_CLOUDS_DATA.height || 0) * _fcAtmoMult);
      const _fcCullR_px   = (_fcR_eff_px + _fcHeight_m) * scale * vpZ;
      _cullR = Math.max(_cullR, _fcCullR_px);
      if(_accurateDepthMode){
        const _fZ = ((typeof b.data.FRONT_CLOUDS_DATA.positionZ === 'number') ? b.data.FRONT_CLOUDS_DATA.positionZ : -5000) * _fcAtmoMult;
        const _fP = _projectZ(sp, _fZ, false);
        if(_fP.visible){
          const _pfR = _fcCullR_px * _fP.persp;
          if(_fP.x + _pfR >= 0 && _fP.x - _pfR <= W && _fP.y + _pfR >= 0 && _fP.y - _pfR <= H) _anyProjOnScreen = true;
        }
      }
    }
    const _orthoOffScreen = sp.x + _cullR < 0 || sp.x - _cullR > W || sp.y + _cullR < 0 || sp.y - _cullR > H;
    if(_orthoOffScreen && !_anyProjOnScreen) return;

    const _isParallaxGrad = _accurateDepthMode && _atmoGradZ > 1 &&
      !!(b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture && b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT.texture !== 'None');
    if(iconR >= physR_px && !_isCloudVfxCarrier(b) && !_isParallaxGrad){
      for(let _oi = 0; _oi < _drawnDiscs.length; _oi++){
        const _d = _drawnDiscs[_oi];
        if(_d.r <= r * 1.05) continue; // not meaningfully bigger — no cull
        const _dx = sp.x - _d.x, _dy = sp.y - _d.y;
        if(Math.sqrt(_dx*_dx + _dy*_dy) < _d.r * 0.85){
          if(!_sfsDbgLogged['ovcull_'+name]){ _sfsDbgLogged['ovcull_'+name]=true; console.log(`[SFS|CULL] "${name}" icon hidden inside larger "${_d.name}" icon`); }
          return; // culled — smaller icon fully overlapped by a bigger one
        }
      }
    }
    if(!_isParallaxGrad) _drawnDiscs.push({x: sp.x, y: sp.y, r, name});

    const bodyFadeA  = bodyFadeVal[name]  ?? 1;
    const labelFadeA = labelFadeVal[name] ?? 1;
    // SFS SortingLayers (ProjectSettings/TagManager.asset):
    //   layer 0 = "Back"    (sortingOrder 0: Atmosphere GRADIENT+CLOUDS, Rings)
    //   layer 1 = "Default" (sortingOrder 10: Terrain/Water/Body disc, sortingOrder 200: FrontClouds)
    const _runDepth = _depthQueue
      ? (layer, order, z, sub, fn) => {
          const _fadeA = bodyFadeA;
          _depthQueue.push({ layer, order, z, sub, seq: _depthSeq++, fn: () => {
            ctx2.save();
            ctx2.globalAlpha = _fadeA;
            try { fn(); } finally { ctx2.restore(); }
          }});
        }
      : (_l, _o, _z, _s, fn) => fn();
    const _emitOverlay = _overlayQueue
      ? (fn) => { _overlayQueue.push(fn); }
      : (fn) => fn();

    const _isPureVfxCarrier = !_effectiveHasTerrain && !b.data.ATMOSPHERE_PHYSICS_DATA &&
      (!b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture || b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT.texture === 'None') &&
      !!(b.data.FRONT_CLOUDS_DATA || (b.data.ATMOSPHERE_VISUALS_DATA?.CLOUDS?.texture && b.data.ATMOSPHERE_VISUALS_DATA.CLOUDS.texture !== 'None'));

    // -- Fast path for plain icon bodies in large scenes --------------------------
    if(_fastMode && r <= iconR && physR_px <= iconR && selectedBody !== name &&
       !(typeof groupSelectMode !== 'undefined' && groupSelectMode &&
         typeof groupSelected !== 'undefined' && groupSelected.has(name)) &&
       _isPlainIconBody(b)){
      const _fA = bodyFadeA;
      const _mc = b.data.BASE_DATA?.mapColor;
      const [_mcr, _mcg, _mcb] = _safeMapRGB(_mc, 170, 170, 204);
      const _fr = Math.max(0, _mcr - 20);
      const _fg = Math.max(0, _mcg - 20);
      const _fb = Math.max(0, _mcb - 20);
      const _iconFade = Math.max(0, Math.min(1, 1 - (physR_px - 8) / 22));
      if(_iconFade > 0){
        _runDepth(1, 10, 0, 0, () => {
          ctx2.globalAlpha = _fA * _iconFade;
          ctx2.fillStyle = `rgb(${_fr},${_fg},${_fb})`;
          ctx2.beginPath(); ctx2.arc(sp.x, sp.y, r, 0, Math.PI*2); ctx2.fill();
          ctx2.globalAlpha = 1;
        });
      }
      const _lA = labelFadeA;
      if(_lA > 0.01){
        const _gx = Math.floor(sp.x / _LABEL_CELL_W), _gy = Math.floor(sp.y / _LABEL_CELL_H);
        const _gk = _gx * 100003 + _gy;
        if(!_labelGrid.has(_gk)){
          _labelGrid.add(_gk);
          _emitOverlay(() => {
            const _fs = Math.round(9 * iconScale);
            ctx2.globalAlpha = _lA;
            ctx2.font = `${_fs}px "JetBrains Mono",monospace`;
            ctx2.textAlign = 'center';
            const _ly = sp.y + r + _fs + 2;
            ctx2.fillStyle = 'rgba(0,0,0,0.65)';
            ctx2.fillText(name, sp.x+1, _ly+1);
            ctx2.fillStyle = 'rgba(160,210,255,0.85)';
            ctx2.fillText(name, sp.x, _ly);
            ctx2.globalAlpha = 1;
          });
        }
      }
      return;
    }

    const [c1, c2] = (b.color || '#aaaaaa,#555555').split(',');

    // ── Atmosphere halo — geometry helpers (shared by body pass & post-finally label overlay) ──
    const _atmoH_m  = (b.data.ATMOSPHERE_PHYSICS_DATA?.height || 0) * getAtmoDifficultyMult(b.data);
    const _gradH_m  = (b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.height || _atmoH_m) * getAtmoDifficultyMult(b.data);
    const _R_eff_px = _isVfxZero ? 0 : (bodyRadius_m * radiusMult);
    // Visual gradient renders whenever GRADIENT texture + height > 0, even with NO physical atmosphere.
    const _hasVisualGrad = !!(
      b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture &&
      b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT.texture !== 'None'
    ) && _gradH_m > 0;
    // Physics-less gradient carrier (VFX shell / parallax planet): visual gradient alone defines extent.
    const _gradOnly = (!b.data.ATMOSPHERE_PHYSICS_DATA || (b.data.ATMOSPHERE_PHYSICS_DATA.height || 0) <= 0) &&
      !_effectiveHasTerrain && _hasVisualGrad;
    const _atmoOuterPx = (_atmoH_m > 0 || _hasVisualGrad)
      ? (_isVfxZero ? (_gradH_m * scale * vpZ) : (physR_px * (_R_eff_px + _gradH_m) / _R_eff_px))
      : physR_px;
    const _projAtmoOuterPx = _atmoProj.visible ? (_atmoOuterPx * _atmoProj.persp) : 0;
    const _projPhysR_px    = _atmoProj.visible ? (physR_px * _atmoProj.persp) : 0;

    // Shared with post-finally label & overlay pass
    let _useParallaxOverlay = false;
    let _ovSp = sp;
    let _surfaceRpx = () => r;
    let _terrRadius_m = bodyRadius_m * radiusMult;
    let _terrProfData = null;

    ctx2.save();
    try {
    ctx2.globalAlpha = bodyFadeA;

    // ── Barycentre: small cross marker ──
    if(b.preset === 'barycentre'){
      const _hasOwnVisuals = !!(b.data.FRONT_CLOUDS_DATA || b.data.ATMOSPHERE_PHYSICS_DATA ||
                                 b.data.ATMOSPHERE_VISUALS_DATA || b.data.WATER_DATA ||
                                 b.data.RINGS_DATA || _effectiveHasTerrain ||
                                 (b.data.LANDMARKS && b.data.LANDMARKS.length));
      const _hideBaryMarker = _accurateDepthMode && _hasOwnVisuals && (_gradOnly || _isVfxZero || _isCloudVfxCarrier(b));
      const _bDrawSp = (_hideBaryMarker && _isParallaxGrad && _atmoProj.visible) ? _atmoSp : sp;
      if(_hideBaryMarker && _isParallaxGrad && _atmoProj.visible) bodyScreenPos[name] = _atmoSp;
      _emitOverlay(() => {
        ctx2.save();
        ctx2.globalAlpha = bodyFadeA;
        if(!_hideBaryMarker){
          ctx2.strokeStyle = 'rgba(180,180,255,0.5)';
          ctx2.lineWidth = 1;
          ctx2.beginPath(); ctx2.moveTo(sp.x-6,sp.y); ctx2.lineTo(sp.x+6,sp.y); ctx2.stroke();
          ctx2.beginPath(); ctx2.moveTo(sp.x,sp.y-6); ctx2.lineTo(sp.x,sp.y+6); ctx2.stroke();
          ctx2.beginPath(); ctx2.arc(sp.x,sp.y,4,0,Math.PI*2);
          ctx2.strokeStyle='rgba(180,180,255,0.35)'; ctx2.stroke();
        }
        const _bSelR = _hideBaryMarker ? Math.max(10, Math.min(_projAtmoOuterPx || _atmoOuterPx, diagPx * 0.45)) : 10;
        if(selectedBody===name){ ctx2.beginPath(); polygonCircle(ctx2,_bDrawSp.x,_bDrawSp.y,_bSelR,64); ctx2.closePath(); ctx2.strokeStyle='rgba(80,180,255,0.75)'; ctx2.lineWidth=1.5; ctx2.setLineDash([3,3]); ctx2.stroke(); ctx2.setLineDash([]); }
        if(typeof groupSelectMode !== 'undefined' && groupSelectMode && typeof groupSelected !== 'undefined' && groupSelected.has(name)){ ctx2.beginPath(); polygonCircle(ctx2,_bDrawSp.x,_bDrawSp.y,_bSelR+1,64); ctx2.closePath(); ctx2.strokeStyle='rgba(255,155,40,0.9)'; ctx2.lineWidth=2; ctx2.setLineDash([3,3]); ctx2.stroke(); ctx2.setLineDash([]); }
        if(!_hideBaryMarker || labelFadeA > 0.01){
          ctx2.fillStyle='rgba(150,200,240,0.7)'; ctx2.font='9px "JetBrains Mono",monospace'; ctx2.textAlign='center';
          ctx2.fillText(name, _bDrawSp.x, _bDrawSp.y + (_hideBaryMarker ? Math.min(_bSelR, 28) : 18));
        }
        ctx2.restore();
      });
      if(!_hasOwnVisuals){
        return; // finally block below restores ctx2
      }
    }

    // ── Star / black hole glow ──
    const hasCloudDisc = !!(
      (b.data.ATMOSPHERE_VISUALS_DATA?.CLOUDS?.texture &&
       b.data.ATMOSPHERE_VISUALS_DATA.CLOUDS.texture !== 'None') ||
      (b.data.FRONT_CLOUDS_DATA?.cloudsTexture &&
       b.data.FRONT_CLOUDS_DATA.cloudsTexture !== 'None')
    );
    const _glowGradTex = b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture;
    const hasAtmoGrad = !!(
      envFlags.atmo &&
      _glowGradTex && _glowGradTex !== 'None' &&
      _gradH_m > 0 &&
      textureCache[_glowGradTex]?.complete &&
      textureCache[_glowGradTex].naturalWidth > 0
    );
    const glowSuppressFade = (hasCloudDisc || hasAtmoGrad) ? Math.max(0, 1 - (physR_px - 10) / 20) : 1;
    if((b.preset==='star' || b.preset==='blackhole') && glowSuppressFade > 0 && _atmoProj.visible){
      const isBH = b.preset === 'blackhole';

      let sr = 255, sg = 255, sb = 255;
      const atmoTex2 = b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture;
      const apx = atmoTex2 && atmoTex2 !== 'None' && texPixelCache[atmoTex2 + '_atmos'];
      if(apx){
        sr = apx[63*4]; sg = apx[63*4+1]; sb = apx[63*4+2];
        const bri = Math.max(sr, sg, sb);
        if(bri < 20){ sr = 255; sg = 255; sb = 255; }
        else if(bri < 180){ const f = 255/bri; sr=Math.min(255,sr*f|0); sg=Math.min(255,sg*f|0); sb=Math.min(255,sb*f|0); }
      } else {
        if(!drawViewport._glowRGBCache) drawViewport._glowRGBCache = {};
        if(!drawViewport._glowRGBCache[b.glow]){
          const tmp = document.createElement('canvas'); tmp.width=1; tmp.height=1;
          const tc = tmp.getContext('2d'); tc.fillStyle = b.glow; tc.fillRect(0,0,1,1);
          const pd = tc.getImageData(0,0,1,1).data;
          drawViewport._glowRGBCache[b.glow] = [pd[0], pd[1], pd[2]];
        }
        [sr, sg, sb] = drawViewport._glowRGBCache[b.glow];
      }
      const glowR = Math.min(r * (isBH ? 5 : 4) * _atmoProj.persp, diagPx * 1.5);
      if(Number.isFinite(glowR) && glowR > 0){
        _runDepth(0, 0, _atmoGradZ + 0.01, 0, () => {
          const grd = ctx2.createRadialGradient(_atmoSp.x, _atmoSp.y, 0, _atmoSp.x, _atmoSp.y, glowR);
          if(isBH){
            grd.addColorStop(0,    `rgba(0,0,0,1)`);
            grd.addColorStop(0.08, `rgba(${sr},${sg},${sb},0.9)`);
            grd.addColorStop(0.18, `rgba(${sr},${sg},${sb},0.4)`);
            grd.addColorStop(0.35, `rgba(${sr},${sg},${sb},0.12)`);
            grd.addColorStop(1,    `rgba(${sr},${sg},${sb},0)`);
          } else {
            grd.addColorStop(0,    `rgba(255,255,255,0.95)`);
            grd.addColorStop(0.04, `rgba(255,255,255,0.9)`);
            grd.addColorStop(0.12, `rgba(${sr},${sg},${sb},0.85)`);
            grd.addColorStop(0.25, `rgba(${sr},${sg},${sb},0.45)`);
            grd.addColorStop(0.45, `rgba(${sr},${sg},${sb},0.15)`);
            grd.addColorStop(0.7,  `rgba(${sr},${sg},${sb},0.04)`);
            grd.addColorStop(1,    `rgba(${sr},${sg},${sb},0)`);
          }
          ctx2.save();
          ctx2.globalAlpha *= glowSuppressFade;
          ctx2.globalCompositeOperation = 'lighter';
          ctx2.beginPath(); ctx2.arc(_atmoSp.x, _atmoSp.y, glowR, 0, Math.PI*2);
          ctx2.fillStyle = grd; ctx2.fill();
          ctx2.restore();
        });
      }
    }

    // ── Rings (RINGS_DATA) — drawn behind planet disc ──
    if(b.data.RINGS_DATA){
      const RD = b.data.RINGS_DATA;
      const ringTex = RD.ringsTexture;
      const pxCache = ringTex && texPixelCache[ringTex + '_ring'];
      if(pxCache){
        const startR_m = RD.startRadius || 0;
        const endR_m   = RD.endRadius   || 0;
        if(endR_m > startR_m && startR_m > 0){
          const _ringZ     = ((typeof RD.positionZ === 'number') ? RD.positionZ : 0) * radiusMult;
          const _ringProj  = _projectZ(sp, _ringZ, false);
          if(_ringProj.visible){
            const ringScale  = (physR_px / bodyRadius_m) * _ringProj.persp;
            const inner_px   = Math.max(ringScale * startR_m, physR_px * _ringProj.persp);
            const outer_px   = ringScale * endR_m;
            const ringFade   = Math.max(0, Math.min(1, 1 - (inner_px - diagPx) / (2 * diagPx)));
            if(ringFade > 0.01){
              const safeOuter  = Math.min(outer_px, diagPx * 4);
              const safeInner  = Math.min(inner_px, safeOuter * 0.9999);
              if(Number.isFinite(safeInner) && Number.isFinite(safeOuter) && safeOuter > 0.5 && safeOuter > safeInner &&
                 _ringProj.x + safeOuter > 0 && _ringProj.x - safeOuter < W && _ringProj.y + safeOuter > 0 && _ringProj.y - safeOuter < H){
                if(!drawViewport._ringStopCache) drawViewport._ringStopCache = {};
                const ringStopKey = ringTex + '|' + ringFade.toFixed(3);
                if(!drawViewport._ringStopCache[ringStopKey]){
                  const N = 64;
                  const stops = [];
                  for(let i = 0; i <= N; i++){
                    const t  = i / N;
                    const ci = Math.round(t * 63) * 4;
                    const cr = pxCache[ci], cg = pxCache[ci+1], cb = pxCache[ci+2], ca = pxCache[ci+3];
                    const alpha = (ca / 255) * ringFade;
                    stops.push([t, `rgba(${cr},${cg},${cb},${Math.min(1,alpha).toFixed(3)})`]);
                  }
                  drawViewport._ringStopCache[ringStopKey] = stops;
                }
                const stops = drawViewport._ringStopCache[ringStopKey];
                const _rCx = _ringProj.x, _rCy = _ringProj.y;
                _runDepth(0, 0, _ringZ, 4, () => {
                  const grad = ctx2.createRadialGradient(_rCx, _rCy, safeInner, _rCx, _rCy, safeOuter);
                  for(const [t, col] of stops) grad.addColorStop(t, col);
                  ctx2.save();
                  ctx2.beginPath();
                  ctx2.arc(_rCx, _rCy, safeOuter, 0, Math.PI*2);
                  ctx2.arc(_rCx, _rCy, safeInner, 0, Math.PI*2, true);
                  ctx2.fillStyle = grad;
                  ctx2.fill();
                  ctx2.restore();
                });
              }
            }
          }
        }
      }
    }

    // ── Atmosphere LOD fade computation ──
    const _atmoPhysOuter_m = _R_eff_px + _gradH_m;
    const _atmoLod = _isParallaxGrad
      ? 0.75
      : (_atmoPhysOuter_m > 0
          ? Math.min(32, Math.max(2, 2 * Math.log10(Math.max(1, _atmoPhysOuter_m / 1e5))))
          : 2);
    const _atmoSizeForFade = _accurateDepthMode ? _projAtmoOuterPx : _atmoOuterPx;
    const atmoFade = Math.max(0, Math.min(1, (_atmoSizeForFade - _atmoLod) / Math.max(_atmoLod, 0.01)));

    // ── Physical atmosphere overlay (debug) ────────────────────────────────
    if(envFlags.physAtmo && b.data.ATMOSPHERE_PHYSICS_DATA){
      const _aphys_H  = (b.data.ATMOSPHERE_PHYSICS_DATA.height || 0) * getAtmoDifficultyMult(b.data);
      if(_aphys_H > 0){
        const _aphys_innerPx = physR_px;
        const _aphys_outerPx = physR_px * (bodyRadius_m * radiusMult + _aphys_H) / (bodyRadius_m * radiusMult);
        if(_aphys_outerPx > 0.5){
          _emitOverlay(() => {
            const _NSIDES = 72;
            ctx2.save();
            ctx2.globalAlpha = 0.22;
            ctx2.fillStyle = '#7fc8ff';
            ctx2.beginPath();
            for(let _i=0;_i<_NSIDES;_i++){
              const _a = (_i/_NSIDES)*Math.PI*2;
              const _x = sp.x + Math.cos(_a)*_aphys_outerPx;
              const _y = sp.y + Math.sin(_a)*_aphys_outerPx;
              _i===0 ? ctx2.moveTo(_x,_y) : ctx2.lineTo(_x,_y);
            }
            ctx2.closePath();
            for(let _i=0;_i<_NSIDES;_i++){
              const _a = -(_i/_NSIDES)*Math.PI*2;
              const _ix = sp.x + Math.cos(_a)*_aphys_innerPx;
              const _iy = sp.y + Math.sin(_a)*_aphys_innerPx;
              _i===0 ? ctx2.moveTo(_ix,_iy) : ctx2.lineTo(_ix,_iy);
            }
            ctx2.closePath();
            ctx2.fill('evenodd');
            ctx2.globalAlpha = 0.55;
            ctx2.strokeStyle = '#7fc8ff';
            ctx2.lineWidth = Math.max(1, Math.min(2, _aphys_outerPx * 0.012));
            ctx2.beginPath();
            for(let _i=0;_i<_NSIDES;_i++){
              const _a = (_i/_NSIDES)*Math.PI*2;
              const _x = sp.x + Math.cos(_a)*_aphys_outerPx;
              const _y = sp.y + Math.sin(_a)*_aphys_outerPx;
              _i===0 ? ctx2.moveTo(_x,_y) : ctx2.lineTo(_x,_y);
            }
            ctx2.closePath();
            ctx2.stroke();
            if(_aphys_outerPx > 30){
              ctx2.globalAlpha = 0.85;
              ctx2.fillStyle = '#7fc8ff';
              ctx2.font = `bold ${Math.max(9, Math.min(13, _aphys_outerPx * 0.04))}px "JetBrains Mono", monospace`;
              ctx2.textAlign = 'left';
              ctx2.textBaseline = 'middle';
              const _hkm = (_aphys_H/1000).toFixed(0);
              ctx2.fillText(`atmo ${_hkm} km`, sp.x + _aphys_outerPx + 4, sp.y - _aphys_outerPx * 0.15);
            }
            ctx2.restore();
          });
        }
      }
    }

    // ── Surface base fill — fallback only when polar atmosphere won't draw inner disc ──
    const atmoTex0 = b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture;
    const _atmoSrcReady0 = !!(
      envFlags.atmo &&
      _hasVisualGrad &&
      atmoTex0 && atmoTex0 !== 'None' &&
      textureCache[atmoTex0]?.complete &&
      textureCache[atmoTex0].naturalWidth > 0
    );
    if(!_atmoSrcReady0 && atmoFade > 0 && _atmoProj.visible && !_effectiveHasTerrain && !(_accurateDepthMode && (_gradOnly || _isVfxZero)) &&
       b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT &&
       _projPhysR_px > 0 && _atmoSp.x + _projPhysR_px > 0 && _atmoSp.x - _projPhysR_px < W && _atmoSp.y + _projPhysR_px > 0 && _atmoSp.y - _projPhysR_px < H){
      if(atmoTex0 && atmoTex0 !== 'None'){
        let fr0 = 255, fg0 = 255, fb0 = 255;
        const apx0 = texPixelCache[atmoTex0 + '_atmos'];
        if(apx0){ fr0 = apx0[63*4]; fg0 = apx0[63*4+1]; fb0 = apx0[63*4+2]; }
        _runDepth(0, 0, _atmoGradZ, 1, () => {
          ctx2.save();
          ctx2.globalAlpha = atmoFade;
          ctx2.globalCompositeOperation = 'source-over';
          ctx2.fillStyle = `rgb(${fr0},${fg0},${fb0})`;
          if(_circleCoversVP(_atmoSp, _projPhysR_px, W, H, diagPx)){
            ctx2.fillRect(0, 0, W, H);
          } else if(_projPhysR_px > diagPx * 4){
            _clipCircleFast(ctx2, _atmoSp, _projPhysR_px, W, H, diagPx);
            ctx2.fillRect(0, 0, W, H);
          } else {
            ctx2.beginPath(); ctx2.arc(_atmoSp.x, _atmoSp.y, _projPhysR_px, 0, Math.PI*2);
            ctx2.fill();
          }
          ctx2.restore();
        });
      }
    }

    if(envFlags.atmo && _atmoProj.visible && atmoFade > 0 && b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT){
      const GRD = b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT;
      const gradH_m  = _gradH_m;
      const atmoTex  = GRD.texture;
      const _gradZ   = _atmoGradZ;

      if(gradH_m > 0 && atmoTex && atmoTex !== 'None'){
        const srcImg = textureCache[atmoTex];
        if(srcImg && srcImg.complete && srcImg.naturalWidth > 0){
          const R_eff_px_atmo = Math.max(1e-6, bodyRadius_m * radiusMult);
          const raw_outer_r_px = _isVfxZero
            ? (gradH_m * scale * vpZ)
            : (physR_px * (R_eff_px_atmo + gradH_m) / R_eff_px_atmo);
          const outer_r_px = raw_outer_r_px * _atmoProj.persp;
          if(Number.isFinite(outer_r_px) && outer_r_px > 0.5 &&
             _atmoSp.x + outer_r_px > 0 && _atmoSp.x - outer_r_px < W && _atmoSp.y + outer_r_px > 0 && _atmoSp.y - outer_r_px < H){
            const hasTerrain = _effectiveHasTerrain;
            const drawR = outer_r_px;
            const innerFrac = _isVfxZero ? 0 : (_projPhysR_px / drawR);
            if(hasTerrain && innerFrac >= 1.0){
              // Planet disc fills atmosphere — nothing to draw
            } else {
              if(!drawViewport._atmoSrcCache) drawViewport._atmoSrcCache = {};
              let _atmoSrc = _objCacheGet(drawViewport._atmoSrcCache, atmoTex);
              if(!_atmoSrc){
                const sc = document.createElement('canvas');
                sc.width = srcImg.naturalWidth; sc.height = srcImg.naturalHeight;
                sc.getContext('2d').drawImage(srcImg, 0, 0);
                const srcD = sc.getContext('2d').getImageData(0,0,sc.width,sc.height).data;
                const innerRow = sc.height - 1;
                let rSum=0,gSum=0,bSum=0,aSum=0;
                for(let ix=0;ix<sc.width;ix++){
                  const ii=(innerRow*sc.width+ix)*4;
                  rSum+=srcD[ii]; gSum+=srcD[ii+1]; bSum+=srcD[ii+2]; aSum+=srcD[ii+3];
                }
                const cnt = Math.max(1, sc.width);
                _atmoSrc = {
                  data: srcD, w: sc.width, h: sc.height,
                  innerRGBA: [rSum/cnt+.5|0, gSum/cnt+.5|0, bSum/cnt+.5|0, aSum/cnt+.5|0]
                };
                _objCacheSet(drawViewport._atmoSrcCache, atmoTex, _atmoSrc, 32);
              }
              const {data: srcD, w: SW, h: SH, innerRGBA} = _atmoSrc;
              const [inner_r, inner_g, inner_b, inner_a] = innerRGBA;

              if(!hasTerrain && innerFrac >= 0.998){
                if(inner_a > 0){
                  _runDepth(0, 0, _gradZ, 2, () => {
                    ctx2.save();
                    ctx2.globalAlpha *= atmoFade;
                    ctx2.globalCompositeOperation = 'source-over';
                    ctx2.fillStyle = `rgba(${inner_r},${inner_g},${inner_b},${(inner_a/255).toFixed(3)})`;
                    if(_circleCoversVP(_atmoSp, drawR, W, H, diagPx)){
                      ctx2.fillRect(0, 0, W, H);
                    } else if(drawR > diagPx * 4){
                      _clipCircleFast(ctx2, _atmoSp, drawR, W, H, diagPx);
                      ctx2.fillRect(0, 0, W, H);
                    } else {
                      ctx2.beginPath();
                      ctx2.arc(_atmoSp.x, _atmoSp.y, drawR, 0, Math.PI*2);
                      ctx2.fill();
                    }
                    ctx2.restore();
                  });
                }
              } else {
                const innerFracClamped = Math.min(0.999, innerFrac);
                const innerFracQ = (Math.round(innerFracClamped * 200) / 200).toFixed(3);
                const atmoBandFrac = 1 - innerFracClamped;
                const targetSZ = (atmoBandFrac < 0.15 || _projPhysR_px > 120 || outer_r_px > 120) ? 1024 : 512;
                const SZ = _zoomSettled ? targetSZ : Math.min(512, targetSZ);

                if(!drawViewport._atmoPolarCache) drawViewport._atmoPolarCache = {};
                const cacheKey = atmoTex + '|' + innerFracQ + '|' + SZ;
                let polarCanvas = _objCacheGet(drawViewport._atmoPolarCache, cacheKey);

                if(!polarCanvas){
                  polarCanvas = document.createElement('canvas');
                  polarCanvas.width = SZ; polarCanvas.height = SZ;
                  const pCtx = polarCanvas.getContext('2d');
                  const outD = pCtx.createImageData(SZ, SZ);
                  const od = outD.data;
                  const _lut = _getPolarLUT(SZ), _lutRad = _lut.rad, _lutU = _lut.uu;
                  const _invBand = 1 / (1 - innerFracClamped);
                  const totalPx = SZ * SZ;
                  for(let li = 0; li < totalPx; li++){
                    const radFrac = _lutRad[li];
                    if(radFrac > 1.0) continue;
                    const oi = li * 4;
                    const sx = Math.min(SW-1, Math.max(0, Math.round(_lutU[li] * (SW-1))));
                    if(radFrac <= innerFracClamped){
                      const si = ((SH - 1) * SW + sx) * 4;
                      od[oi]=srcD[si]; od[oi+1]=srcD[si+1]; od[oi+2]=srcD[si+2]; od[oi+3]=srcD[si+3];
                      continue;
                    }
                    const t = (radFrac - innerFracClamped) * _invBand;
                    const texRowF = (1 - t) * (SH - 1);
                    const sy0 = Math.min(SH-1, Math.max(0, Math.floor(texRowF)));
                    const sy1 = Math.min(SH-1, sy0 + 1);
                    const fy  = texRowF - sy0;
                    const si0 = (sy0 * SW + sx) * 4;
                    const si1 = (sy1 * SW + sx) * 4;
                    od[oi]   = srcD[si0]   + (srcD[si1]   - srcD[si0])   * fy + 0.5 | 0;
                    od[oi+1] = srcD[si0+1] + (srcD[si1+1] - srcD[si0+1]) * fy + 0.5 | 0;
                    od[oi+2] = srcD[si0+2] + (srcD[si1+2] - srcD[si0+2]) * fy + 0.5 | 0;
                    od[oi+3] = srcD[si0+3] + (srcD[si1+3] - srcD[si0+3]) * fy + 0.5 | 0;
                  }
                  pCtx.putImageData(outD, 0, 0);
                  _objCacheSet(drawViewport._atmoPolarCache, cacheKey, polarCanvas, 36);
                }

                // ── Draw the polar disc — viewport-cropped ──
                _runDepth(0, 0, _gradZ, 2, () => {
                  ctx2.save();
                  ctx2.globalAlpha *= atmoFade;
                  ctx2.globalCompositeOperation = 'source-over';
                  _clipCircleFast(ctx2, _atmoSp, drawR, W, H, diagPx);

                  const pSZ = polarCanvas.width;
                  const fullD = drawR * 2;
                  const discL = _atmoSp.x - drawR, discT = _atmoSp.y - drawR;
                  const dstX = Math.max(0, discL);
                  const dstY = Math.max(0, discT);
                  const dstR = Math.min(W, discL + fullD);
                  const dstB = Math.min(H, discT + fullD);
                  const dstW = dstR - dstX;
                  const dstH = dstB - dstY;

                  if(dstW > 0 && dstH > 0){
                    const scaleP = pSZ / fullD;
                    const srcX = (dstX - discL) * scaleP;
                    const srcY = (dstY - discT) * scaleP;
                    const srcW = dstW * scaleP;
                    const srcH = dstH * scaleP;
                    ctx2.imageSmoothingEnabled = true;
                    ctx2.imageSmoothingQuality = _zoomSettled ? 'high' : 'low';
                    ctx2.drawImage(polarCanvas, srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH);
                  }

                  ctx2.restore();
                });
              }
            }
          }
        }
      }
    }

    // ── Body disc ──
    // Draw order: (1) terrain polygon or fallback disc  (2) texture on top  (3) water overlay
    // The terrain polygon is ALWAYS the base fill — texture clips on top of it.
    const ptex = b.data.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA?.planetTexture;
    const texImg = envFlags.surface && ptex && ptex !== 'None' && textureCache[ptex]
                   && textureCache[ptex].complete && textureCache[ptex].naturalWidth > 0
                   ? textureCache[ptex] : null;

    // ── LOD tier ─────────────────────────────────────────────────────────────
    // Controls sample counts for terrain / surface texture / rocks based on
    // how large the planet appears on screen (physR_px).
    //   0 = tiny (smooth disc only — no heightmap sampling at all)
    //   1 = far  (coarse terrain shape, no surface texture)
    //   2 = mid  (terrain shape + surface texture at low N)
    //   3 = near (full detail)
    const LOD = physR_px < 6   ? 0
              : physR_px < 40  ? 1
              : physR_px < 120 ? 2
              :                  3;
    const hasWater = !!(b.data.WATER_DATA?.lowerTerrain && b.data.WATER_DATA?.oceanMaskTexture
                        && b.data.WATER_DATA.oceanMaskTexture !== 'None');
    const terrainDrawThreshold = hasWater ? 80 : 6;
    const _terrR_m = Math.max(1, bodyRadius_m * radiusMult);
    const _dispR_px = Math.max(r, physR_px);
    const _detailMult = Math.max(0.05, _effectiveDetailFrac(name));

    // Prepare zoom-adaptive, visible-only CLOD terrain geometry for this frame
    if(!envFlags.heightmaps) delete bodyTerrainPeakPx[name];
    const _frameTerr = (envFlags.heightmaps && _effectiveHasTerrain && physR_px > terrainDrawThreshold && LOD > 0)
      ? _prepareFrameTerrain(name, b, sp, _dispR_px, _terrR_m, _detailMult, W, H)
      : null;
    const _arcInfo = _frameTerr ? _frameTerr.arcVis : null;
    const terrN = _frameTerr?.sampleData?.N || (LOD === 0 ? 0 : _calcTerrainSampleCount(_dispR_px, _detailMult));

    if (!drawViewport._lastPhysR) drawViewport._lastPhysR = {};
    if (!drawViewport._lastMoveT) drawViewport._lastMoveT = {};
    const _prevPhysR = drawViewport._lastPhysR[name];
    const _movedNow = _prevPhysR != null && Math.abs(physR_px - _prevPhysR) > _prevPhysR * 0.015;
    if (_movedNow || _prevPhysR == null) drawViewport._lastMoveT[name] = _camNow;
    drawViewport._lastPhysR[name] = physR_px;
    const _settled = _zoomSettled && ((_camNow - (drawViewport._lastMoveT[name] || 0)) > 120);

    if(!(_accurateDepthMode && (_gradOnly || _isVfxZero || _isPureVfxCarrier) && !_effectiveHasTerrain)){
    _runDepth(1, 10, 0, 0, () => {
    // ── Step 1: Base fill — terrain polygon or icon gradient ─────────────────
    {
      const mc_disc = b.data.BASE_DATA?.mapColor;
      const _terrainDrawn = !!(_frameTerr && !_frameTerr.offscreen &&
        drawTerrainBody(ctx2, b, name, sp, _dispR_px, _terrR_m, mc_disc, _frameTerr, texImg));

      // Surface rocks — SFS DynamicTerrain.GenerateRocks
      if(_terrainDrawn && !_frameTerr.interiorSolid && envFlags.rocks && b.data.TERRAIN_DATA?.rocks && typeof drawSurfaceRocks === 'function'){
        const _rockSamples = _frameTerr.sampleData;
        if(_rockSamples && _rockSamples.heights){
          drawSurfaceRocks(ctx2, b, name, sp, _dispR_px, _terrR_m, W, H, _rockSamples, _settled);
        }
      }

      if(!_terrainDrawn){
        if(_effectiveHasTerrain && physR_px > terrainDrawThreshold){
          if(!envFlags.heightmaps){
            bodyTerrainPeakPx[name] = _dispR_px;
            const [mr, mg, mb] = _safeMapRGB(mc_disc, 100, 100, 120);
            ctx2.save();
            _clipCircleFast(ctx2, sp, _dispR_px, W, H, diagPx);
            ctx2.fillStyle = `rgb(${mr},${mg},${mb})`;
            ctx2.fillRect(0, 0, W, H);
            ctx2.restore();
          }
          // otherwise intentionally empty — no fallback disc for terrain bodies while loading or offscreen
        } else {
        const mc = mc_disc;
        const atmoH  = b.data.ATMOSPHERE_PHYSICS_DATA?.height  ?? 1;
        const atmoD  = b.data.ATMOSPHERE_PHYSICS_DATA?.density ?? 1;
        const gradH  = b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.height ?? 1;
        const hasCollider = b.data.TERRAIN_DATA?.collider !== false;
        const isStationary = (b.data.ORBIT_DATA?.direction ?? 1) === 0;
        const isBarycentre = b.preset === 'barycentre' ||
          (atmoH === 0 && atmoD === 0 && gradH === 0 && !hasCollider && isStationary);
        const [mr, mg, mb] = isBarycentre ? [102, 102, 136] : _safeMapRGB(mc, 170, 170, 204);
        if(!drawViewport._iconColCache) drawViewport._iconColCache = {};
        const icKey = `${mr},${mg},${mb}`;
        if(!drawViewport._iconColCache[icKey]){
          drawViewport._iconColCache[icKey] = [
            `rgb(${Math.min(255,mr+50)},${Math.min(255,mg+50)},${Math.min(255,mb+50)})`,
            `rgb(${mr},${mg},${mb})`,
            `rgb(${Math.max(0,mr-60)},${Math.max(0,mg-60)},${Math.max(0,mb-60)})`
          ];
        }
        const [hi, mid, lo] = drawViewport._iconColCache[icKey];
        const iconFade = _effectiveHasTerrain
          ? 1
          : Math.max(0, Math.min(1, 1 - (physR_px - 8) / 22));
        if(iconFade > 0 && Number.isFinite(sp.x) && Number.isFinite(sp.y) && Number.isFinite(r) && r > 0){
          const grad = ctx2.createRadialGradient(sp.x-r*.25, sp.y-r*.25, r*.1, sp.x, sp.y, r);
          grad.addColorStop(0,    hi);
          grad.addColorStop(0.45, mid);
          grad.addColorStop(1,    lo);
          ctx2.save();
          ctx2.globalAlpha *= iconFade;
          ctx2.beginPath(); ctx2.arc(sp.x, sp.y, r, 0, Math.PI*2);
          ctx2.fillStyle = grad; ctx2.fill();
          ctx2.restore();
        }
        }
      }
    }

    // ── Step 2: Planet texture — clipped to terrain silhouette ───────────────
    if(texImg && physR_px > 1 && !_arcInfo?.offscreen){
      let ptCutout      = b.data.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA?.planetTextureCutout      ?? 0;
      let ptRotDeg      = b.data.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA?.planetTextureRotation    ?? 0;
      let ptDontDistort = b.data.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA?.planetTextureDontDistort ?? false;
      if(selectedBody === name && !liveSync._filling){
        const cutEl = document.getElementById('tt-cut');
        const rotEl = document.getElementById('tt-rot');
        const ndEl  = document.getElementById('tt-nd');
        if(cutEl && cutEl.value !== '') ptCutout  = parseFloat(cutEl.value) || 0;
        if(rotEl && rotEl.value !== '') ptRotDeg  = parseFloat(rotEl.value) || 0;
        if(ndEl) ptDontDistort = !ndEl.classList.contains('on');
      }

      const hasWater    = !!(b.data.WATER_DATA);
      const dontDistort = hasWater || ptDontDistort;

      const cutoutAbs = Math.max(0.01, Math.abs((ptCutout !== 0) ? ptCutout : 1.0));
      const _baseR    = Math.max(r, physR_px);
      const rotRad    = -ptRotDeg * Math.PI / 180;

      let drawHalf;
      if(dontDistort){
        drawHalf = _baseR / cutoutAbs;
      } else {
        const _maxFrac = (_frameTerr?.profile?.maxH_raw > 0)
          ? (_frameTerr.profile.maxH_raw / _terrR_m)
          : 0;
        drawHalf = _baseR * (1 + _maxFrac) / cutoutAbs;
      }

      const nativeMaxTex = Math.max(texImg.naturalWidth, texImg.naturalHeight);
      const planetTexSZ = _zoomPowerOf2Size(drawHalf * 2, nativeMaxTex);
      const planetTexKey = 'ptx|' + ptex + '|' + planetTexSZ + '|' + ptCutout.toFixed(3) + '|' + ptRotDeg.toFixed(1) + '|' + (dontDistort ? 1 : 0);
      if(!drawViewport._planetTexCache) drawViewport._planetTexCache = {};
      let planetTexCanvas = _objCacheGet(drawViewport._planetTexCache, planetTexKey);
      if(!planetTexCanvas){
        planetTexCanvas = document.createElement('canvas');
        planetTexCanvas.width = planetTexCanvas.height = planetTexSZ;
        const pCtx = planetTexCanvas.getContext('2d');
        pCtx.save();
        pCtx.translate(planetTexSZ / 2, planetTexSZ / 2);
        pCtx.rotate(rotRad);
        const halfSZ = planetTexSZ / 2;
        pCtx.drawImage(texImg, -halfSZ, -halfSZ, planetTexSZ, planetTexSZ);
        pCtx.restore();
        _objCacheSet(drawViewport._planetTexCache, planetTexKey, planetTexCanvas, 40);
      }

      const _displayR = Math.max(r, physR_px);
      const _tcp = envFlags.heightmaps && (_frameTerr?.path || (_effectiveHasTerrain && physR_px > terrainDrawThreshold && !_frameTerr?.interiorSolid && _terrainClipPath(b, name, sp, _displayR, _terrR_m, terrN, _arcInfo)));

      ctx2.save();
      if (_tcp) {
        _applyTerrainClip(ctx2, _tcp, sp, _displayR);
      } else if (!_frameTerr?.interiorSolid) {
        _clipCircleFast(ctx2, sp, _displayR, W, H, diagPx);
      }
      ctx2.translate(sp.x, sp.y);
      ctx2.rotate(rotRad);
      // Additional screen-bounds clip in rotated local space to prevent the GPU
      // rasterizing a massive off-screen rect. Compute viewport AABB in local space.
      { const cosR = Math.cos(-rotRad), sinR = Math.sin(-rotRad);
        const corners = [[0,0],[W,0],[0,H],[W,H]];
        let lxMn=Infinity,lxMx=-Infinity,lyMn=Infinity,lyMx=-Infinity;
        for (const [cx,cy] of corners) {
          const lx = cx-sp.x, ly = cy-sp.y;
          const rx = cosR*lx - sinR*ly, ry = sinR*lx + cosR*ly;
          if(rx<lxMn)lxMn=rx; if(rx>lxMx)lxMx=rx;
          if(ry<lyMn)lyMn=ry; if(ry>lyMx)lyMx=ry;
        }
        // Clamp to texture rect and add 1px margin
        const dx = Math.max(-drawHalf, lxMn-1), dy = Math.max(-drawHalf, lyMn-1);
        const dw = Math.min(drawHalf, lxMx+1) - dx, dh = Math.min(drawHalf, lyMx+1) - dy;
        if (dw > 0 && dh > 0) {
          // Map dest rect back to source UV
          const iw = texImg.naturalWidth, ih = texImg.naturalHeight;
          const toSrcX = iw / (drawHalf*2), toSrcY = ih / (drawHalf*2);
          const sx = Math.max(0, (dx + drawHalf) * toSrcX);
          const sy = Math.max(0, (dy + drawHalf) * toSrcY);
          const sw = Math.min(iw - sx, dw * toSrcX);
          const sh = Math.min(ih - sy, dh * toSrcY);
          if (sw > 0 && sh > 0)
            ctx2.drawImage(texImg, sx, sy, sw, sh, dx, dy, dw, dh);
        }
      }
      ctx2.restore();
    } else if(!texImg && ptex && ptex !== 'None'){
      // Texture named but not in cache yet — log once
      if(!_sfsDbgLogged) _sfsDbgLogged = {};
      if(!_sfsDbgLogged[name]){
        _sfsDbgLogged[name] = true;
        const cacheImg = textureCache[ptex];
        console.warn(`[SFS|NODRAW] ${name} | planetTexture:"${ptex}" | inCache:${!!cacheImg}` +
          (cacheImg ? ` | complete:${cacheImg.complete} naturalW:${cacheImg.naturalWidth}` : '') +
          ` | physR_px:${physR_px.toFixed(1)}`);
      }
    }

    // ── Water overlay (WATER_DATA) ─────────────────────────────────────────
    // Black = deep water, lighter grey = shallower, white = land.
    // We render the water mask as a colour overlay on the planet disc.
    // ── Surface Textures A & B — tiled world-space overlay on terrain surface ──────────
    // ── Surface Textures A & B — tiled strip at terrain surface ───────────────
    // Game tiles A and B in world-space arc coordinates, blended by textureFormula.
    if(envFlags.surface && b.data.TERRAIN_DATA && LOD >= 2 && !_arcInfo?.offscreen){
      const TTD  = b.data.TERRAIN_DATA.TERRAIN_TEXTURE_DATA;
      const saName = TTD?.surfaceTexture_A;
      const sbName = TTD?.surfaceTexture_B;
      const saSize = TTD?.surfaceTextureSize_A;
      const sbSize = TTD?.surfaceTextureSize_B;
      const layerM  = (TTD?.surfaceLayerSize != null && TTD.surfaceLayerSize >= 0) ? TTD.surfaceLayerSize : 20;
      const maxFadeV = (TTD?.maxFade != null && TTD.maxFade >= 0) ? TTD.maxFade : 1.0;
      const minFadeV = (TTD?.minFade != null && TTD.minFade >= 0) ? TTD.minFade : 0.0;

      // Per-texture LOD thresholds — surfaceLOD_A/B override the default 80px fade-in distance.
      // Negative / missing = use default. The fade window is always 140px wide.
      const _lodA = (TTD?.surfaceLOD_A != null && TTD.surfaceLOD_A >= 0) ? TTD.surfaceLOD_A : 80;
      const _lodB = (TTD?.surfaceLOD_B != null && TTD.surfaceLOD_B >= 0) ? TTD.surfaceLOD_B : 80;
      // Combined fade start = minimum of the two active textures (show whichever kicks in first)
      const saHasTex = saName && saName !== 'None';
      const sbHasTex = sbName && sbName !== 'None';
      const abLodStart = (saHasTex && sbHasTex) ? Math.min(_lodA, _lodB)
                       : saHasTex ? _lodA : sbHasTex ? _lodB : 80;

      const saImg = saHasTex && textureCache[saName]?.complete && textureCache[saName].naturalWidth > 0 ? textureCache[saName] : null;
      const sbImg = sbHasTex && textureCache[sbName]?.complete && textureCache[sbName].naturalWidth > 0 ? textureCache[sbName] : null;

      if((saImg || sbImg) && layerM > 0){
        const surfFade = Math.min(1, (physR_px - abLodStart) / 140);
        if(surfFade > 0){
          const radius_m = bodyRadius_m * radiusMult;
          // N: strips per revolution — derived from LOD tier, then scaled by terrain detail.
          // LOD 2 (mid) = 90 strips, LOD 3 (near) = 180. Each strip is one drawImage call.
          const _detailFracSurf = Math.max(0.05, _effectiveDetailFrac(name));
          const N = Math.max(12, Math.round((LOD >= 3 ? 180 : 90) * _detailFracSurf));

          // GetRepeat: SurfaceArea = 2π*radius_m, factor = 4.712389 = 3π/2
          // Negative sizes are valid sentinel values in SFS (-1 = default); use abs for tiling math.
          const SURF_AREA = 2 * Math.PI * radius_m;
          const REP_FACTOR = 4.712389;
          const saAbsX = saSize && saSize.x !== 0 ? Math.abs(saSize.x) : 100;
          const saAbsY = saSize && saSize.y !== 0 ? Math.abs(saSize.y) : 100;
          const sbAbsX = sbSize && sbSize.x !== 0 ? Math.abs(sbSize.x) : 100;
          const sbAbsY = sbSize && sbSize.y !== 0 ? Math.abs(sbSize.y) : 100;
          const repAx = saImg ? SURF_AREA / (saAbsX * REP_FACTOR) : 8;
          const repAy = saImg ? radius_m / saAbsY : 4;
          const repBx = sbImg ? SURF_AREA / (sbAbsX * REP_FACTOR) : 8;
          const repBy = sbImg ? radius_m / sbAbsY : 4;

          // textureFormula blend per angle
          const blendArr = _evalTextureFormula(name, b, radius_m, N);
          // terrain heights for surface-following strip
          const terrRes  = !envFlags.heightmaps
            ? null
            : ((_frameTerr?.sampleData && !_frameTerr.interiorSolid)
              ? _frameTerr.sampleData
              : _getTerrainSamples(name, b, radius_m, N, _arcInfo));

          const discR_px = Math.max(r, physR_px);
          const layerPx  = (layerM / radius_m) * discR_px;

          // Pre-sample textures at TEX_SZ resolution
          const TEX_SZ = Math.max(8, Math.round(128 * _detailFracSurf));
          function ensurePixels(img) {
            if(!img) return;
            // Re-sample if the cached size doesn't match the current TEX_SZ
            if(img._spx && img._spxSz === TEX_SZ) return;
            const tc = document.createElement('canvas'); tc.width = tc.height = TEX_SZ;
            tc.getContext('2d').drawImage(img, 0, 0, TEX_SZ, TEX_SZ);
            img._spx   = tc.getContext('2d').getImageData(0,0,TEX_SZ,TEX_SZ).data;
            img._spxSz = TEX_SZ;
          }
          ensurePixels(saImg); ensurePixels(sbImg);

          function sampleTex(img, u, v) {
            const tx = (((u % 1) + 1) % 1 * TEX_SZ) | 0;
            const ty = (((v % 1) + 1) % 1 * TEX_SZ) | 0;
            const i4 = (ty * TEX_SZ + tx) * 4;
            return [img._spx[i4]/255, img._spx[i4+1]/255, img._spx[i4+2]/255];
          }

          // ── Polar-mapped surface layer canvas ──────────────────────────────────
          // Render A/B surface textures into a square offscreen canvas in screen space,
          // sampling texture coordinates in polar space around the planet centre.
          // One drawImage call replaces the broken per-strip-rect approach.
          // Canvas size: 2*(discR_px+layerPx) square, planet centre at (SZ/2, SZ/2).
          // Size the offscreen canvas: diameter of planet + layer, scaled by detail,
          // capped at 1024 to keep memory/CPU reasonable.
          const _surfSZFull = Math.ceil((discR_px + layerPx) * 2);
          const _surfSZ = Math.min(1024, Math.max(64, Math.round(_surfSZFull * _detailFracSurf)));
          const _surfCx = _surfSZ / 2, _surfCy = _surfSZ / 2;
          const _pxPerM  = discR_px / radius_m; // screen pixels per metre

          // NOTE: cKey previously only recorded terrRes?1:0 (just "do we have
          // terrain data") rather than which ARC that data covers. Since
          // surfOff is a persistent offscreen canvas cached across frames,
          // that meant once built for one visible arc (e.g. while looking at
          // one part of the planet), it was reused UNCHANGED for every later
          // frame at the same zoom/N/texture settings — even after panning
          // to a completely different arc of the same planet. The canvas
          // just kept showing its original baked-in crater/hill pattern
          // pasted at the new screen position, which reads as "detail looks
          // flat/static regardless of panning" even though the underlying
          // per-pixel sampling math (see the arcCulled branch above) is
          // correct for whichever single build actually ran.
          //
          // Fix: key on the actual arc range so a genuine pan/zoom that
          // changes what's visible invalidates and rebuilds this canvas.
          // Rounded to ~0.01 rad (~0.6°) so we don't rebuild on meaningless
          // sub-degree jitter — still far finer than any visible seam.
          //
          // This canvas can be up to 1024×1024 pixels, each doing trig +
          // texture sampling — genuinely expensive to rebuild, which is
          // exactly the kind of per-frame cost the terrN settle-timer above
          // was built to avoid during active pan/zoom. So reuse the same
          // _settled flag here: keep showing the last-built (possibly
          // slightly stale/offset) canvas while the gesture is still moving,
          // and only let the arc key advance — triggering a real rebuild —
          // once the view has settled. The scheduled settle-timer redraw
          // above already guarantees a follow-up frame fires shortly after
          // motion stops, so this reliably catches up within ~150ms.
          const _liveArcKeyPart = (terrRes && terrRes.arcCulled)
            ? `${terrRes.arcStart.toFixed(2)},${terrRes.arcEnd.toFixed(2)}`
            : (terrRes ? 'full' : 'none');
          if (!drawViewport._lastArcKey) drawViewport._lastArcKey = {};
          const _arcKeyPart = _settled
            ? (drawViewport._lastArcKey[name] = _liveArcKeyPart)
            : (drawViewport._lastArcKey[name] || _liveArcKeyPart);
          const cKey = `sAB3|${name}|${radius_m.toFixed(0)}|${saName}|${sbName}|${layerM}|${maxFadeV}|${minFadeV}|${N}|${TEX_SZ}|${blendArr?1:0}|${_arcKeyPart}|${saAbsX}|${saAbsY}|${sbAbsX}|${sbAbsY}|${_lodA}|${_lodB}|${_surfSZ}`;
          if(!drawViewport._surfCache) drawViewport._surfCache = {};
          if(!drawViewport._surfCacheOrder) drawViewport._surfCacheOrder = [];
          let surfOff = drawViewport._surfCache[cKey];

          if(!surfOff){
            surfOff = document.createElement('canvas');
            surfOff.width = surfOff.height = _surfSZ;
            const sc = surfOff.getContext('2d');
            const imgData = sc.createImageData(_surfSZ, _surfSZ);
            const pix = imgData.data;

            // Compute radial band bounds in surfOff pixels so ~85% of pixels outside
            // the thin surface annulus skip Math.sqrt + Math.atan2 completely.
            let _surfMinR = discR_px, _surfMaxR = discR_px + layerPx;
            if(terrRes && terrRes.heights){
              let _mnH = 0, _mxH = 0;
              for(let _hi = 0; _hi < terrRes.heights.length; _hi++){
                const _hh = terrRes.heights[_hi];
                if(_hh < _mnH) _mnH = _hh;
                if(_hh > _mxH) _mxH = _hh;
              }
              _surfMinR = discR_px * (1 + _mnH / radius_m);
              _surfMaxR = discR_px * (1 + _mxH / radius_m) + layerPx;
            }
            const _dMin = Math.max(0, _surfMinR - 2);
            const _dMax = _surfMaxR + 2;
            const _dMin2 = _dMin * _dMin, _dMax2 = _dMax * _dMax;
            const _pyMin = Math.max(0, Math.floor(_surfCy - _dMax));
            const _pyMax = Math.min(_surfSZ - 1, Math.ceil(_surfCy + _dMax));
            const _pxMin = Math.max(0, Math.floor(_surfCx - _dMax));
            const _pxMax = Math.min(_surfSZ - 1, Math.ceil(_surfCx + _dMax));

            for(let py = _pyMin; py <= _pyMax; py++){
              const dy = py - _surfCy;
              const dy2 = dy * dy;
              for(let px2 = _pxMin; px2 <= _pxMax; px2++){
                const dx = px2 - _surfCx;
                const distSq = dx * dx + dy2;
                if(distSq < _dMin2 || distSq > _dMax2) continue;
                const distPx = Math.sqrt(distSq);

                // Terrain radius at this angle (pixels)
                const rawAngle = Math.atan2(-dy, dx); // trig angle, always 0..2π
                const angle01  = ((rawAngle / (Math.PI*2)) + 1) % 1;
                let surfR_px = discR_px;
                if(terrRes && terrRes.heights){
                  const hN = terrRes.heights.length;
                  let hIdx;
                  if (terrRes.arcCulled) {
                    const TWO_PI = Math.PI * 2;
                    let a = rawAngle;
                    while (a < terrRes.arcStart) a += TWO_PI;
                    while (a > terrRes.arcEnd) a -= TWO_PI;
                    if (a < terrRes.arcStart || a > terrRes.arcEnd) {
                      surfR_px = discR_px;
                      hIdx = null;
                    } else {
                      const arcSpanLocal = terrRes.arcEnd - terrRes.arcStart;
                      const tLocal = arcSpanLocal > 0 ? (a - terrRes.arcStart) / arcSpanLocal : 0;
                      hIdx = tLocal * (hN - 1);
                    }
                  } else {
                    hIdx = angle01 * hN;
                  }
                  if (hIdx != null) {
                    const hLo  = Math.max(0, Math.min(hN - 1, Math.floor(hIdx)));
                    const hHi  = terrRes.arcCulled ? Math.min(hN - 1, hLo + 1) : (hLo + 1) % hN;
                    const hFrac = hIdx - Math.floor(hIdx);
                    const h = terrRes.heights[hLo] * (1-hFrac) + terrRes.heights[hHi] * hFrac;
                    surfR_px = discR_px * (1 + h / radius_m);
                  }
                }
                const outerR_px = surfR_px + layerPx;

                // Only paint pixels in the surface layer band
                if(distPx < surfR_px || distPx > outerR_px) continue;

                // depthT: 0 at outer edge (surface top), 1 at inner edge (surface base)
                const depthT = layerPx > 0 ? (outerR_px - distPx) / layerPx : 0;
                const fade   = minFadeV + (maxFadeV - minFadeV) * (1 - depthT);
                if(fade < 0.005) continue;

                const ai    = Math.round(angle01 * (N-1));
                const blend = blendArr ? Math.max(0, Math.min(1, blendArr[ai])) : 0;
                const uA = angle01 * repAx,  vA = depthT * repAy;
                const uB = angle01 * repBx,  vB = depthT * repBy;

                let rr, gg, bb;
                if(saImg && sbImg){
                  const [ar,ag,ab] = sampleTex(saImg, uA, vA);
                  const [br,bg,bb2] = sampleTex(sbImg, uB, vB);
                  rr = ar+(br-ar)*blend; gg = ag+(bg-ag)*blend; bb = ab+(bb2-ab)*blend;
                } else if(saImg){
                  [rr,gg,bb] = sampleTex(saImg, uA, vA);
                } else {
                  [rr,gg,bb] = sampleTex(sbImg, uB, vB);
                }

                const idx = (py * _surfSZ + px2) * 4;
                pix[idx]   = Math.round(rr * 255);
                pix[idx+1] = Math.round(gg * 255);
                pix[idx+2] = Math.round(bb * 255);
                pix[idx+3] = Math.round(fade * 255);
              }
            }
            sc.putImageData(imgData, 0, 0);
            drawViewport._surfCache[cKey] = surfOff;
            drawViewport._surfCacheOrder.push(cKey);
            if (drawViewport._surfCacheOrder.length > 40) {
              const evict = drawViewport._surfCacheOrder.shift();
              delete drawViewport._surfCache[evict];
            }
          }

          ctx2.save();
          ctx2.globalAlpha *= surfFade;
          ctx2.globalCompositeOperation = 'multiply';
          ctx2.imageSmoothingEnabled = true;
          ctx2.imageSmoothingQuality = _zoomSettled ? 'high' : 'low';
          ctx2.drawImage(surfOff,
            sp.x - _surfCx, sp.y - _surfCy, _surfSZ, _surfSZ);
          ctx2.restore();
        }
      }
    }

    if(envFlags.water && atmoFade > 0 && b.data.WATER_DATA){
      const WD = b.data.WATER_DATA;
      const maskTex = WD.oceanMaskTexture;
      const maskImg = maskTex && maskTex !== 'None' && textureCache[maskTex];
      if(maskImg && maskImg.complete && maskImg.naturalWidth > 0){
        const sandC   = WD.sand    || {r:.9, g:.86,b:.81,a:1};
        const shalC   = WD.shallow || {r:.1, g:.68,b:1,  a:.4};
        const deepC   = WD.deep    || {r:.1, g:.15,b:.55,a:1};
        const cacheKey = maskTex + '|' + _surfaceSZ()
          + [sandC.r,sandC.g,sandC.b,sandC.a,shalC.r,shalC.g,shalC.b,shalC.a,
             deepC.r,deepC.g,deepC.b,deepC.a].map(v=>v.toFixed(3)).join(',');
        if(!drawViewport._waterCache) drawViewport._waterCache = {};
        let wCanvas = _objCacheGet(drawViewport._waterCache, cacheKey);
        if(!wCanvas){
          const SZ = _surfaceSZ();
          wCanvas = document.createElement('canvas');
          wCanvas.width = wCanvas.height = SZ;
          const wx2 = wCanvas.getContext('2d');
          // Draw the mask into an offscreen canvas to read pixels
          const mc = document.createElement('canvas');
          mc.width = mc.height = SZ;
          const mx2 = mc.getContext('2d');
          mx2.drawImage(maskImg, 0, 0, SZ, SZ);
          const mData = mx2.getImageData(0, 0, SZ, SZ).data;
          // Build output image
          const oData = wx2.createImageData(SZ, SZ);
          const od = oData.data;
          // The ocean mask is an azimuthal disc projection: 0=open ocean, 128=coastline,
          // 255=land interior.  The coastal gradient on the water side spans roughly
          // maskVal 114-127 (~7-10px wide at 512px canvas resolution).
          //
          // FIX (Bug 2): the previous code used thresholds 116/124 which exposed too
          // wide a visible fringe of cyan/shallow colour.  Inspecting the vanilla Earth
          // mask and comparing to in-game screenshots reveals the water should appear
          // almost entirely as flat deep colour from orbit — only the last ~3-4 value
          // steps immediately before the 128 coast boundary should show any transition.
          //
          // Correct thresholds confirmed by pixel analysis of Earth_OceanMask_V2.png:
          //   0   – 123 : flat deep colour  (open ocean + most of coastal gradient)
          //   124 – 125 : deep → shallow blend  (~2px, nearly invisible)
          //   126 – 127 : shallow → sand blend  (~1-2px, barely a pixel fringe)
          //
          // The shallow colour's own alpha (e.g. Earth's shallow.a = 0.4) is correctly
          // preserved here.  The extra opacity_Surface global scale is applied at draw
          // time via globalAlpha, keeping the two knobs independent.
          const cx = SZ/2, cy = SZ/2, cr = SZ/2;
          for(let py=0; py<SZ; py++){
            for(let px2=0; px2<SZ; px2++){
              const dx = px2-cx, dy = py-cy;
              if(dx*dx+dy*dy > cr*cr) continue; // outside inscribed circle — skip
              const idx = (py*SZ+px2)*4;
              const maskVal = mData[idx];
              if(maskVal >= 128) continue; // land — skip
              let r2,g2,b2,a2;
              if(maskVal < 124){
                // Open ocean — flat deep colour (the vast majority of water pixels)
                r2=deepC.r; g2=deepC.g; b2=deepC.b; a2=deepC.a;
              } else if(maskVal < 126){
                // Narrow deep→shallow fringe (~2 value steps right at the coast)
                const t=(maskVal-124)/2;
                r2=deepC.r+(shalC.r-deepC.r)*t; g2=deepC.g+(shalC.g-deepC.g)*t;
                b2=deepC.b+(shalC.b-deepC.b)*t; a2=deepC.a+(shalC.a-deepC.a)*t;
              } else {
                // Shore pixel — shallow→sand (~2 value steps, right at land edge)
                const t=(maskVal-126)/2;
                r2=shalC.r+(sandC.r-shalC.r)*t; g2=shalC.g+(sandC.g-shalC.g)*t;
                b2=shalC.b+(sandC.b-shalC.b)*t; a2=shalC.a+(sandC.a-shalC.a)*t;
              }
              od[idx]   = Math.round(r2*255);
              od[idx+1] = Math.round(g2*255);
              od[idx+2] = Math.round(b2*255);
              od[idx+3] = Math.round(Math.min(1,a2)*255);
            }
          }
          wx2.putImageData(oData, 0, 0);
          _objCacheSet(drawViewport._waterCache, cacheKey, wCanvas, 24);
        }
        let wtCutout = b.data.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA?.planetTextureCutout  ?? 1;
        let wtRotDeg = b.data.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA?.planetTextureRotation ?? 0;
        if(selectedBody === name && !liveSync._filling){
          const cutEl = document.getElementById('tt-cut');
          const rotEl = document.getElementById('tt-rot');
          if(cutEl && cutEl.value !== '') wtCutout = parseFloat(cutEl.value) || 1;
          if(rotEl && rotEl.value !== '') wtRotDeg  = parseFloat(rotEl.value) || 0;
        }
        const wtCutoutAbs = Math.max(0.01, Math.min(1, Math.abs(wtCutout !== 0 ? wtCutout : 1.0)));
        const wtDrawHalf = r / wtCutoutAbs;
        const wtRotRad   = -wtRotDeg * Math.PI / 180;
        const waterAlpha = Math.min(1, (WD.opacity_Surface ?? 0.8));
        const wtClipR = Math.max(r, physR_px);
        if(sp.x + wtClipR > 0 && sp.x - wtClipR < W && sp.y + wtClipR > 0 && sp.y - wtClipR < H){
          ctx2.save();
          _clipCircleFast(ctx2, sp, wtClipR, W, H, diagPx);
          ctx2.globalAlpha *= waterAlpha;
          ctx2.translate(sp.x, sp.y);
          ctx2.rotate(wtRotRad);
          ctx2.drawImage(wCanvas, -wtDrawHalf, -wtDrawHalf, wtDrawHalf*2, wtDrawHalf*2);
          ctx2.restore();
        }
      }
    }

    // ── Terrain Texture C — tiled close-up detail overlay ──────────────────
    if(envFlags.surface && b.data.TERRAIN_DATA && !_arcInfo?.offscreen){
      const TTD = b.data.TERRAIN_DATA.TERRAIN_TEXTURE_DATA;
      const tcName = TTD?.terrainTexture_C;
      const tcSize = TTD?.terrainTextureSize_C;
      const tcImg  = tcName && tcName !== 'None' && tcSize &&
                     textureCache[tcName] && textureCache[tcName].complete &&
                     textureCache[tcName].naturalWidth > 0
                     ? textureCache[tcName] : null;
      const _lodC = (TTD?.surfaceLOD_C != null && TTD.surfaceLOD_C >= 0) ? TTD.surfaceLOD_C : 80;
      if(tcImg && physR_px > _lodC){
        const tcSzX = tcSize && tcSize.x !== 0 ? Math.abs(tcSize.x) : 100;
        const tcSzY = tcSize && tcSize.y !== 0 ? Math.abs(tcSize.y) : 100;
        const tileW_px = (tcSzX / (bodyRadius_m * radiusMult)) * physR_px;
        const tileH_px = (tcSzY / (bodyRadius_m * radiusMult)) * physR_px;
        if(tileW_px >= 0.5 && tileH_px >= 0.5){
          const tcAlpha = Math.min(1, (physR_px - _lodC) / 120) * 0.55;
          ctx2.save();
          const _tccp = envFlags.heightmaps && (_frameTerr?.path || (_effectiveHasTerrain && physR_px > terrainDrawThreshold && !_frameTerr?.interiorSolid && _terrainClipPath(b, name, sp, Math.max(r, physR_px), bodyRadius_m * radiusMult, terrN, _arcInfo)));
          if(_tccp){ _applyTerrainClip(ctx2, _tccp, sp, Math.max(r, physR_px)); }
          else if(!_frameTerr?.interiorSolid) { _clipCircleFast(ctx2, sp, Math.max(r, physR_px), W, H, diagPx); }
          ctx2.globalAlpha *= tcAlpha;
          ctx2.globalCompositeOperation = 'multiply';
          const _detailFracC = Math.max(0.05, _effectiveDetailFrac(name));
          const _tcSrc = (() => {
            if(_detailFracC >= 1) return tcImg;
            const _tcSz = Math.max(4, Math.round(tcImg.naturalWidth * _detailFracC));
            const _tcSzH = Math.max(4, Math.round(tcImg.naturalHeight * _detailFracC));
            const _ckC = `tcDown|${tcName}|${_tcSz}|${_tcSzH}`;
            if(!drawViewport._tcDownCache) drawViewport._tcDownCache = {};
            let _dc = _objCacheGet(drawViewport._tcDownCache, _ckC);
            if(!_dc){
              _dc = document.createElement('canvas');
              _dc.width = _tcSz; _dc.height = _tcSzH;
              _dc.getContext('2d').drawImage(tcImg, 0, 0, _tcSz, _tcSzH);
              _objCacheSet(drawViewport._tcDownCache, _ckC, _dc, 32);
            }
            return _dc;
          })();
          const pat = ctx2.createPattern(_tcSrc, 'repeat');
          if(pat){
            const mx = new DOMMatrix();
            mx.a = tileW_px / _tcSrc.width;
            mx.d = tileH_px / _tcSrc.height;
            mx.e = sp.x % tileW_px;
            mx.f = sp.y % tileH_px;
            pat.setTransform(mx);
            ctx2.fillStyle = pat;
            const _tcMaxR = _frameTerr ? Math.max(r, _frameTerr.maxRpx || physR_px) : Math.max(r, physR_px);
            const _fx0 = Math.max(0, sp.x - _tcMaxR - tileW_px);
            const _fy0 = Math.max(0, sp.y - _tcMaxR - tileH_px);
            const _fx1 = Math.min(W, sp.x + _tcMaxR + tileW_px);
            const _fy1 = Math.min(H, sp.y + _tcMaxR + tileH_px);
            if(_fx1 > _fx0 && _fy1 > _fy0){
              ctx2.fillRect(_fx0, _fy0, _fx1 - _fx0, _fy1 - _fy0);
            }
          }
          ctx2.restore();
        }
      }
    }
    // ── SFS-accurate body edge / limb shading ────────────────────────────────
    if(envFlags.edgeShading !== false && _effectiveHasTerrain && !_isVfxZero && !b.isCenter &&
       b.preset !== 'star' && b.preset !== 'blackhole' && b.preset !== 'barycentre' &&
       physR_px >= 6 && !_frameTerr?.interiorSolid){
      const _dispEdgeR = Math.max(r, physR_px);
      const _edgeR_m = Math.max(1, bodyRadius_m * radiusMult);
      const _edgeBounds = !envFlags.heightmaps
        ? { minH: 0, maxH: 0 }
        : (_frameTerr?.profile
          ? { minH: _frameTerr.profile.minH_raw, maxH: _frameTerr.profile.maxH_raw }
          : _getTerrainHeightBounds(name, b, _edgeR_m));
      const _edgeOuterR = _edgeBounds && _edgeBounds.maxH > 0
        ? _dispEdgeR * (1 + _edgeBounds.maxH / _edgeR_m)
        : _dispEdgeR;

      let _shadInt = 1.0;
      const _ppKeys = b.data.POST_PROCESSING?.keys;
      if(_ppKeys && _ppKeys.length){
        const _k0 = _ppKeys[0];
        if(typeof _k0?.shadowIntensity === 'number' && Number.isFinite(_k0.shadowIntensity)){
          _shadInt = Math.max(0.15, Math.min(2.2, _k0.shadowIntensity));
        }
      }

      let _sunDx = -wp.x, _sunDy = -wp.y;
      const _sunDist = Math.hypot(_sunDx, _sunDy);
      if(_sunDist > 1e-6){ _sunDx /= _sunDist; _sunDy /= _sunDist; }
      else { _sunDx = -0.6; _sunDy = -0.8; }

      const _edgeTcp = envFlags.heightmaps && (_frameTerr?.path || (physR_px > terrainDrawThreshold && _terrainClipPath(b, name, sp, _dispEdgeR, _edgeR_m, terrN, _arcInfo)));

      ctx2.save();
      if(_edgeTcp){
        _applyTerrainClip(ctx2, _edgeTcp, sp, _dispEdgeR);
      } else {
        _clipCircleFast(ctx2, sp, _dispEdgeR, W, H, diagPx);
      }

      if(_edgeOuterR < diagPx * 18){
        const _focusShift = _edgeOuterR * 0.16;
        const _fx = sp.x + _sunDx * _focusShift;
        const _fy = sp.y + _sunDy * _focusShift;
        const _rimAlpha = Math.min(0.56, 0.20 + _shadInt * 0.14);
        const _midAlpha = _rimAlpha * 0.28;
        const _eg = ctx2.createRadialGradient(_fx, _fy, _edgeOuterR * 0.52, sp.x, sp.y, _edgeOuterR * 1.03);
        _eg.addColorStop(0.0, 'rgba(0,0,0,0)');
        _eg.addColorStop(0.68, `rgba(0,0,0,${_midAlpha.toFixed(3)})`);
        _eg.addColorStop(0.92, `rgba(0,0,0,${(_rimAlpha * 0.72).toFixed(3)})`);
        _eg.addColorStop(1.0, `rgba(0,0,0,${_rimAlpha.toFixed(3)})`);
        ctx2.fillStyle = _eg;
        const _bx0 = Math.max(0, sp.x - _edgeOuterR - 2);
        const _by0 = Math.max(0, sp.y - _edgeOuterR - 2);
        const _bx1 = Math.min(W, sp.x + _edgeOuterR + 2);
        const _by1 = Math.min(H, sp.y + _edgeOuterR + 2);
        if(_bx1 > _bx0 && _by1 > _by0) ctx2.fillRect(_bx0, _by0, _bx1 - _bx0, _by1 - _by0);
      } else if(_edgeTcp){
        const _subAlpha = Math.min(0.32, 0.12 + _shadInt * 0.08);
        ctx2.save();
        if(_edgeTcp._isScreenSpace){
          ctx2.strokeStyle = `rgba(0,0,0,${_subAlpha.toFixed(3)})`;
          ctx2.lineWidth = Math.max(2.5, Math.min(10, _dispEdgeR * 0.0005));
          ctx2.stroke(_edgeTcp);
        } else {
          ctx2.translate(sp.x, sp.y);
          ctx2.scale(_dispEdgeR, _dispEdgeR);
          ctx2.strokeStyle = `rgba(0,0,0,${_subAlpha.toFixed(3)})`;
          ctx2.lineWidth = Math.max(2.5, Math.min(10, _dispEdgeR * 0.0005)) / _dispEdgeR;
          ctx2.stroke(_edgeTcp);
        }
        ctx2.restore();
      }
      ctx2.restore();
    }
    }); // end _runDepth(1, 10, 0, 0) body terrain/surface/water pass
    }

    // ── Cloud texture band — SFS Atmosphere.cs renders CLOUDS + GRADIENT on SortingLayer "Back" at GRADIENT.positionZ ──
    if(envFlags.clouds && _atmoProj.visible){
      const CLD = b.data.ATMOSPHERE_VISUALS_DATA?.CLOUDS;
      if(CLD && CLD.texture && CLD.texture !== 'None'){
        const srcImg = textureCache[CLD.texture];
        if(srcImg && srcImg.complete && srcImg.naturalWidth > 0){
          // ScalePlanetData multiplies all atmosphere heights by atmoMult before shader setup
          const atmoMult  = getAtmoDifficultyMult(b.data);
          const startH_m  = (CLD.startHeight || 0)                              * atmoMult;
          const cloudH_m  = Math.max(1, (CLD.height || 1))                      * atmoMult;
          const rawAlpha  = CLD.alpha || 0;
          const widthM    = Math.max(1, (CLD.width || 1)) * atmoMult; // ScalePlanetData: width *= atmoMult

          if(rawAlpha > 0.005){
            const R_eff_px    = bodyRadius_m * radiusMult;
            const gradH_cld   = _gradH_m;
            const atmoOuter_m = R_eff_px + gradH_cld;
            const atmoDisk_px = (physR_px * atmoOuter_m / R_eff_px) * _atmoProj.persp;
            const inner_px    = physR_px * _atmoProj.persp;
            const outer_px    = atmoDisk_px;

            const cldThr = 2;
            if(Number.isFinite(atmoDisk_px) && atmoDisk_px >= cldThr &&
               _atmoSp.x + outer_px > 0 && _atmoSp.x - outer_px < W && _atmoSp.y + outer_px > 0 && _atmoSp.y - outer_px < H){
              const cldFade = Math.max(0, Math.min(1, (atmoDisk_px - cldThr) / Math.max(cldThr, 0.01)));
              if(cldFade > 0){
                const baseAlpha = Math.min(rawAlpha, 1) * cldFade;
                const numTiles = Math.max(1, Math.ceil((R_eff_px + startH_m) * 6.283185307 / widthM - 1e-6));
                const cloudSizeY = (R_eff_px + gradH_cld) / cloudH_m;
                const cloudStartY_val = (R_eff_px + startH_m + gradH_cld) / gradH_cld - 1;

                if(!drawViewport._cldDbg) drawViewport._cldDbg = {};
                if(!drawViewport._cldDbg[name]){ drawViewport._cldDbg[name]=true; console.log(`[CLD] ${name}: R=${R_eff_px}, startH=${startH_m}, cloudH=${cloudH_m}, gradH=${gradH_cld}, numTiles=${numTiles}, cloudSizeY=${cloudSizeY.toFixed(3)}, cloudStartY=${cloudStartY_val.toFixed(3)} | PIXELS: physR_px=${physR_px.toFixed(2)}, atmoDisk_px=${atmoDisk_px.toFixed(2)}, outer/inner ratio=${(atmoDisk_px/Math.max(1e-6,inner_px)).toFixed(4)} (theoretical (R+gradH)/R=${(atmoOuter_m/R_eff_px).toFixed(4)})`); }

                const targetCldSZ = _surfaceSZ();
                const cldSZ = _zoomSettled ? targetCldSZ : Math.min(512, targetCldSZ);
                const cacheKey = 'cld9:' + CLD.texture
                                + '|' + R_eff_px.toFixed(1)
                                + '|' + gradH_cld.toFixed(1)
                                + '|' + startH_m.toFixed(1)
                                + '|' + cloudH_m.toFixed(1)
                                + '|' + numTiles
                                + '|' + cloudSizeY.toFixed(3)
                                + '|' + cldSZ
                                + '|' + window._cldDebug.radialFlip
                                + '|' + window._cldDebug.vInputFlip
                                + '|' + window._cldDebug.angularFlip
                                + '|' + window._cldDebug.scaleY
                                + '|' + window._cldDebug.offsetY
                                + '|' + window._cldDebug.wrapMode
                                + '|' + window._cldDebug.formulaMode;
                if(!drawViewport._cloudCache) drawViewport._cloudCache = {};
                let wc = _objCacheGet(drawViewport._cloudCache, cacheKey);
                if(!wc){
                  const SZ = cldSZ;
                  wc = document.createElement('canvas');
                  wc.width = wc.height = SZ;
                  const wctx = wc.getContext('2d');

                  if(!drawViewport._cloudSrcCache) drawViewport._cloudSrcCache = {};
                  let cldSrc = _objCacheGet(drawViewport._cloudSrcCache, CLD.texture);
                  if(!cldSrc){
                    const sc = document.createElement('canvas');
                    sc.width = srcImg.naturalWidth; sc.height = srcImg.naturalHeight;
                    sc.getContext('2d').drawImage(srcImg, 0, 0);
                    cldSrc = {
                      sd: sc.getContext('2d').getImageData(0, 0, sc.width, sc.height).data,
                      tw: sc.width, th: sc.height
                    };
                    _objCacheSet(drawViewport._cloudSrcCache, CLD.texture, cldSrc, 24);
                  }
                  const { sd, tw, th } = cldSrc;

                  const od = wctx.createImageData(SZ, SZ);
                  const out = od.data;
                  const outerN = SZ / 2;
                  const innerN = outerN * (inner_px / atmoDisk_px);
                  const edgeFade = 1.5;
                  const _lut = _getPolarLUT(SZ), _lutRad = _lut.rad, _lutU = _lut.uu;
                  const dbg = window._cldDebug;
                  const _isEarthCloudsExempt = (CLD.texture === 'Earth_Clouds');
                  const cloudH_mEff = cloudH_m;
                  const cloudSizeYEff = cloudSizeY;
                  const _angFlip = dbg.angularFlip;
                  const _radFlip = dbg.radialFlip;
                  const _fMode = dbg.formulaMode;
                  const _wMode = dbg.wrapMode;
                  const _vInFlip = dbg.vInputFlip;
                  const _dbgScaleY = dbg.scaleY;
                  const _dbgOffsetY = dbg.offsetY;
                  const _denomN = Math.max(1e-6, outerN - innerN);
                  const _minDist = innerN - edgeFade;
                  const _maxDist = outerN + edgeFade;
                  const totalPx = SZ * SZ;

                  for(let li = 0; li < totalPx; li++){
                    const dist = _lutRad[li] * outerN;
                    if(dist < _minDist || dist > _maxDist) continue;
                    const innerAlpha = Math.min(1, (dist - _minDist) / edgeFade);
                    const outerAlpha = Math.min(1, (_maxDist - dist) / edgeFade);
                    const edgeA = Math.min(innerAlpha, outerAlpha);
                    const v_disc = Math.max(0, Math.min(1, (outerN - dist) / _denomN));
                    let v_raw;
                    if(_fMode === 'exact'){
                      const num = (R_eff_px + gradH_cld) - v_disc * (R_eff_px + startH_m + gradH_cld);
                      v_raw = _dbgOffsetY + (1 - _dbgScaleY * (num / cloudH_mEff));
                    } else if(_fMode === 'real'){
                      const v_disc_input = _vInFlip ? (1 - v_disc) : v_disc;
                      const csY = cloudSizeYEff * _dbgScaleY;
                      const cStart = cloudStartY_val + _dbgOffsetY;
                      v_raw = csY * (v_disc_input * (cStart + 1) - cStart);
                    } else {
                      const v_disc_input = _vInFlip ? (1 - v_disc) : v_disc;
                      v_raw = _dbgOffsetY + v_disc_input * cloudSizeYEff * _dbgScaleY;
                    }
                    let v_frac = (_isEarthCloudsExempt || _wMode === 'clamp')
                      ? Math.max(0, Math.min(1, v_raw))
                      : v_raw - Math.floor(v_raw);
                    if(_radFlip) v_frac = 1 - v_frac;
                    const ang = _angFlip ? _lutU[li] : ((1 - _lutU[li]) % 1);
                    const u = (ang * numTiles) % 1;
                    const sx = Math.min(tw - 1, Math.floor(u * tw));
                    const texRowF = v_frac * (th - 1);
                    const sy0 = Math.min(th - 1, Math.max(0, Math.floor(texRowF)));
                    const sy1 = Math.min(th - 1, sy0 + 1);
                    const fy  = texRowF - sy0;
                    const si0 = (sy0 * tw + sx) * 4;
                    const si1 = (sy1 * tw + sx) * 4;
                    const oi = li * 4;
                    out[oi]     = sd[si0]     + (sd[si1]     - sd[si0])     * fy + 0.5 | 0;
                    out[oi + 1] = sd[si0 + 1] + (sd[si1 + 1] - sd[si0 + 1]) * fy + 0.5 | 0;
                    out[oi + 2] = sd[si0 + 2] + (sd[si1 + 2] - sd[si0 + 2]) * fy + 0.5 | 0;
                    const a0 = sd[si0 + 3], a1 = sd[si1 + 3];
                    out[oi + 3] = Math.round((a0 + (a1 - a0) * fy) * edgeA);
                  }
                  wctx.putImageData(od, 0, 0);
                  _objCacheSet(drawViewport._cloudCache, cacheKey, wc, 32);
                }

                // Viewport-crop the cloud disc blit so close-up views only rasterize visible pixels
                const fullD = outer_px * 2;
                const discL = _atmoSp.x - outer_px, discT = _atmoSp.y - outer_px;
                const dstX = Math.max(0, discL), dstY = Math.max(0, discT);
                const dstW = Math.min(W, discL + fullD) - dstX;
                const dstH = Math.min(H, discT + fullD) - dstY;
                if(dstW > 0 && dstH > 0){
                  _runDepth(0, 0, _atmoGradZ, 3, () => {
                    const scaleC = wc.width / fullD;
                    ctx2.save();
                    ctx2.globalAlpha *= baseAlpha;
                    ctx2.imageSmoothingEnabled = true;
                    ctx2.imageSmoothingQuality = _zoomSettled ? 'high' : 'low';
                    ctx2.globalCompositeOperation = 'source-over';
                    ctx2.drawImage(wc,
                      (dstX - discL) * scaleC, (dstY - discT) * scaleC, dstW * scaleC, dstH * scaleC,
                      dstX, dstY, dstW, dstH);
                    ctx2.restore();
                  });
                }
              }
            }
          }
        }
      }
    }

    // ── FOG overlay (terrain/water material property on "Default" order 10) ──
    if(envFlags.fog && !_arcInfo?.offscreen && atmoFade > 0 && b.data.TERRAIN_DATA && b.data.ATMOSPHERE_VISUALS_DATA?.FOG?.keys){
      const fogKeys = b.data.ATMOSPHERE_VISUALS_DATA.FOG.keys;
      if(fogKeys.length >= 1){
        const evalFog = (keys, dist) => {
          const sorted = keys.slice().sort((a,b) => a.distance - b.distance);
          if(dist <= sorted[0].distance) return sorted[0].color;
          const last = sorted[sorted.length - 1];
          if(dist >= last.distance) return last.color;
          for(let i = 0; i < sorted.length - 1; i++){
            if(dist <= sorted[i+1].distance){
              const span = sorted[i+1].distance - sorted[i].distance;
              const t = span > 0 ? (dist - sorted[i].distance) / span : 0;
              const ca = sorted[i].color || {}, cb = sorted[i+1].color || {};
              const ar = ca.r ?? 0, ag = ca.g ?? 0, ab = ca.b ?? 0, aa = ca.a ?? 0;
              const br = cb.r ?? 0, bg = cb.g ?? 0, bb = cb.b ?? 0, ba = cb.a ?? 0;
              return { r: ar+(br-ar)*t, g: ag+(bg-ag)*t, b: ab+(bb-ab)*t, a: aa+(ba-aa)*t };
            }
          }
          return last.color || { r: 0, g: 0, b: 0, a: 0 };
        };
        const fogColor = evalFog(fogKeys, bodyRadius_m) || {};
        const fr = Number.isFinite(fogColor.r) ? fogColor.r : 0;
        const fg = Number.isFinite(fogColor.g) ? fogColor.g : 0;
        const fb = Number.isFinite(fogColor.b) ? fogColor.b : 0;
        const fa = Number.isFinite(fogColor.a) ? fogColor.a : 0;
        const fogAlpha = Math.max(0, Math.min(1, fa * dbgFogOpacity));
        const fogR_px = _frameTerr?.maxRpx ? Math.max(physR_px, _frameTerr.maxRpx) : physR_px;
        if(fogAlpha > 0.005 && Number.isFinite(fogR_px) && fogR_px > 0.5 &&
           sp.x + fogR_px > 0 && sp.x - fogR_px < W && sp.y + fogR_px > 0 && sp.y - fogR_px < H){
          const frI = Math.max(0, Math.min(255, Math.round(fr*255)));
          const fgI = Math.max(0, Math.min(255, Math.round(fg*255)));
          const fbI = Math.max(0, Math.min(255, Math.round(fb*255)));
          const fogCacheKey = 'fog:' + frI + ',' + fgI + ',' + fbI + ',' + fogAlpha.toFixed(4);
          if(!drawViewport._fogCache) drawViewport._fogCache = {};
          let fogCanvas = _objCacheGet(drawViewport._fogCache, fogCacheKey);
          if(!fogCanvas){
            const SZ = 256;
            fogCanvas = document.createElement('canvas');
            fogCanvas.width = fogCanvas.height = SZ;
            const fCtx = fogCanvas.getContext('2d');
            const half = SZ / 2;
            const fogGrad = fCtx.createRadialGradient(half, half, 0, half, half, half);
            fogGrad.addColorStop(0,    `rgba(${frI},${fgI},${fbI},0)`);
            fogGrad.addColorStop(0.5,  `rgba(${frI},${fgI},${fbI},${(fogAlpha*0.25).toFixed(4)})`);
            fogGrad.addColorStop(0.94, `rgba(${frI},${fgI},${fbI},${fogAlpha.toFixed(4)})`);
            fogGrad.addColorStop(1.0,  `rgba(${frI},${fgI},${fbI},${fogAlpha.toFixed(4)})`);
            fCtx.fillStyle = fogGrad;
            fCtx.fillRect(0, 0, SZ, SZ);
            _objCacheSet(drawViewport._fogCache, fogCacheKey, fogCanvas, 24);
          }
          const fullD = fogR_px * 2;
          const discL = sp.x - fogR_px, discT = sp.y - fogR_px;
          const dstX = Math.max(0, discL), dstY = Math.max(0, discT);
          const dstW = Math.min(W, discL + fullD) - dstX;
          const dstH = Math.min(H, discT + fullD) - dstY;
          if(dstW > 0 && dstH > 0){
            _runDepth(1, 10, 0, 1, () => {
              ctx2.save();
              ctx2.globalAlpha = 1;
              ctx2.globalCompositeOperation = 'source-over';
              if (_frameTerr?.path) {
                _applyTerrainClip(ctx2, _frameTerr.path, sp, fogR_px);
              } else if (!_frameTerr?.interiorSolid) {
                _clipCircleFast(ctx2, sp, fogR_px, W, H, diagPx);
              }
              const scaleF = fogCanvas.width / fullD;
              ctx2.drawImage(fogCanvas,
                (dstX - discL) * scaleF, (dstY - discT) * scaleF, dstW * scaleF, dstH * scaleF,
                dstX, dstY, dstW, dstH);
              ctx2.restore();
            });
          }
        }
      }
    }

    // ── Front Clouds overlay (FRONT_CLOUDS_DATA) ──
    if(envFlags.fclouds && b.data.FRONT_CLOUDS_DATA){
      const FCD = b.data.FRONT_CLOUDS_DATA;
      const fcTex = FCD.cloudsTexture;
      const fcImg = fcTex && fcTex !== 'None' && textureCache[fcTex];
      if(fcImg && fcImg.complete && fcImg.naturalWidth > 0){
        let fcCutout = FCD.cloudTextureCutout ?? 0.5;
        if(selectedBody === name && !liveSync._filling){
          const fcCutEl = document.getElementById('fc-cut');
          if(fcCutEl && fcCutEl.value !== '') fcCutout = parseFloat(fcCutEl.value) ?? fcCutout;
        }
        const fcCutClamped = Math.max(0, Math.min(1, fcCutout));
        const fcAtmoMult  = getAtmoDifficultyMult(b.data);
        const _fcZDepth   = ((typeof FCD.positionZ === 'number') ? FCD.positionZ : -5000) * fcAtmoMult;
        const _fcProj     = _projectZ(sp, _fcZDepth, false);
        const R_eff_px_fc = bodyRadius_m * radiusMult;
        const fcHeight_m  = Math.max(-R_eff_px_fc * 0.99, (FCD.height || 0) * fcAtmoMult);
        const rawFcR_px   = (R_eff_px_fc + fcHeight_m) * scale * vpZ;
        const fcR_px      = _fcProj.visible ? (rawFcR_px * _fcProj.persp) : 0;
        const _fcSp       = { x: _fcProj.x, y: _fcProj.y };
        const fcPhysOuter_m = R_eff_px_fc + fcHeight_m;
        const fcLod = fcPhysOuter_m > 0
          ? Math.min(32, Math.max(2, 2 * Math.log10(Math.max(1, fcPhysOuter_m / 1e5))))
          : 2;
        let fcAlpha = Math.max(0, Math.min(1, (fcR_px - fcLod) / Math.max(fcLod, 0.01)));
        // WorldEnvironment.cs UpdateFog: smooth fade as camera approaches |positionZ|
        if(_accurateDepthMode && _fcZDepth < 0){
          const _fcAbsZ = Math.abs(_fcZDepth) + 1;
          fcAlpha *= Math.max(0, Math.min(1, (_camDist_m - _fcAbsZ) / Math.max(1, _fcAbsZ * 0.5)));
        }
        if(_fcProj.visible && fcAlpha > 0.01 && Number.isFinite(fcR_px) && fcR_px > 0 &&
           _fcSp.x + fcR_px > 0 && _fcSp.x - fcR_px < W && _fcSp.y + fcR_px > 0 && _fcSp.y - fcR_px < H){
          const fcFadeZoneSpecified = FCD.fadeZoneHeight != null;
          const fcFadeZone_m = (FCD.fadeZoneHeight || 0) * fcAtmoMult;
          const fadeDenom = Math.max(1e-6, bodyRadius_m + fcHeight_m);
          const fadeZoneFrac = fcFadeZoneSpecified
            ? Math.min(1, Math.max(0, fcFadeZone_m) / fadeDenom)
            : 0.08;

          const _fcTexNeeded = fcR_px * 2;
          const _fcSrcMax = Math.max(fcImg.naturalWidth, fcImg.naturalHeight) * fcCutClamped;
          const _fcMaxSZ = (_zoomSettled && _fcTexNeeded > 1024 && _fcSrcMax > 640) ? 2048 : 1024;
          let fcTexSZ = _zoomSettled ? _surfaceSZ() : Math.min(512, _surfaceSZ());
          while (fcTexSZ < _fcTexNeeded && fcTexSZ < _fcMaxSZ) fcTexSZ *= 2;
          const fcTexCacheKey = 'fctex:' + fcTex + '|' + fcCutClamped.toFixed(3) + '|' + fcTexSZ + '|' + (FCD.sharpenAlpha ? 1 : 0);
          if(!drawViewport._fcTexCache) drawViewport._fcTexCache = {};
          let fcTexCanvas = _objCacheGet(drawViewport._fcTexCache, fcTexCacheKey);
          if(!fcTexCanvas){
            const SZ = fcTexSZ;
            fcTexCanvas = document.createElement('canvas');
            fcTexCanvas.width = fcTexCanvas.height = SZ;
            const tCtx = fcTexCanvas.getContext('2d');
            const cx = SZ / 2, cy = SZ / 2;
            const dh = fcCutClamped > 0 ? cx / fcCutClamped : cx;
            tCtx.drawImage(fcImg, cx - dh, cy - dh, dh*2, dh*2);
            if(FCD.sharpenAlpha){
              const id = tCtx.getImageData(0, 0, SZ, SZ);
              const d = id.data;
              for(let p = 3; p < d.length; p += 4){
                const a = d[p] / 255;
                d[p] = Math.max(0, Math.min(1, (a - 0.25) * 1.5)) * 255;
              }
              tCtx.putImageData(id, 0, 0);
            }
            _objCacheSet(drawViewport._fcTexCache, fcTexCacheKey, fcTexCanvas, 32);
          }

          const scx = fcTexSZ / 2, scy = fcTexSZ / 2, scr = fcTexSZ / 2;
          const scaleScrToScreen = fcR_px > 0 ? (scr / fcR_px) : 1;
          const MIN_FADE_SCREEN_PX = 2.5;
          const fadeZone_screen_px = Math.max(MIN_FADE_SCREEN_PX, fcR_px * fadeZoneFrac);
          const fadeZone_sc = Math.min(scr, fadeZone_screen_px * scaleScrToScreen);
          const aaMargin_sc = Math.max(0.5, 1.0 * scaleScrToScreen);
          const fadeOuterR = Math.max(0, scr - aaMargin_sc);

          if(!drawViewport._fcCompCache) drawViewport._fcCompCache = {};
          const fcCompKey = fcTexCacheKey + '|' + fadeZone_sc.toFixed(2);
          let fcCompCanvas = _objCacheGet(drawViewport._fcCompCache, fcCompKey);
          if(!fcCompCanvas){
            fcCompCanvas = document.createElement('canvas');
            fcCompCanvas.width = fcTexSZ;
            fcCompCanvas.height = fcTexSZ;
            const sCtx = fcCompCanvas.getContext('2d');
            sCtx.save();
            sCtx.beginPath(); sCtx.arc(scx, scy, scr, 0, Math.PI*2); sCtx.clip();
            sCtx.drawImage(fcTexCanvas, 0, 0, fcTexSZ, fcTexSZ);
            sCtx.restore();
            if(fadeZone_sc > 0.01 && Number.isFinite(fadeOuterR) && fadeOuterR > 0){
              sCtx.save();
              sCtx.globalCompositeOperation = 'destination-out';
              const innerEraseR = Math.max(0, fadeOuterR - fadeZone_sc);
              const fadeGrad = sCtx.createRadialGradient(scx, scy, innerEraseR, scx, scy, fadeOuterR);
              fadeGrad.addColorStop(0, 'rgba(0,0,0,0)');
              fadeGrad.addColorStop(1, 'rgba(0,0,0,1)');
              sCtx.fillStyle = fadeGrad;
              if(innerEraseR > 1){
                sCtx.beginPath();
                sCtx.rect(0, 0, fcTexSZ, fcTexSZ);
                sCtx.arc(scx, scy, innerEraseR, 0, Math.PI * 2, true);
                sCtx.fill('evenodd');
              } else {
                sCtx.fillRect(0, 0, fcTexSZ, fcTexSZ);
              }
              sCtx.restore();
            }
            _objCacheSet(drawViewport._fcCompCache, fcCompKey, fcCompCanvas, 40);
          }

          if(FC_DEBUG){
            if(!drawViewport._fcDbgLogged) drawViewport._fcDbgLogged = {};
            const _dbgKey = name + '|' + fcTexCacheKey + '|' + fadeZone_sc.toFixed(2) + '|' + fcR_px.toFixed(2);
            if(drawViewport._fcDbgLogged[_dbgKey] !== true){
              drawViewport._fcDbgLogged[_dbgKey] = true;
              const scaleFactor = scr > 0 ? (fcR_px / scr) : 0;
              console.log(
                `[FC_DEBUG] ${name}\n` +
                `  fcR_px (on-screen cloud radius)       = ${fcR_px.toFixed(2)}\n` +
                `  fcTexSZ (scratch canvas resolution)   = ${fcTexSZ}\n` +
                `  scr (scratch clip radius)             = ${scr.toFixed(2)}\n` +
                `  scale factor (screen px / scratch px) = ${scaleFactor.toFixed(4)}\n` +
                `  aaMargin_sc (scratch px)                = ${aaMargin_sc.toFixed(2)}  →  ${(aaMargin_sc*scaleFactor).toFixed(3)} screen px\n` +
                `  fadeOuterR (scratch px, full-erase pt) = ${fadeOuterR.toFixed(2)}  →  screen radius ${(fadeOuterR*scaleFactor).toFixed(2)}\n` +
                `  fadeZone_sc (scratch px, fade width)   = ${fadeZone_sc.toFixed(2)}  →  ${(fadeZone_sc*scaleFactor).toFixed(2)} screen px\n` +
                `  fadeZoneFrac (config)                  = ${fadeZoneFrac.toFixed(4)}\n` +
                `  fade start screen radius               = ${((fadeOuterR-fadeZone_sc)*scaleFactor).toFixed(2)}\n` +
                `  entry blit size (screen px)            = ${(fcR_px*2).toFixed(2)}  (source ${fcTexSZ}px → ${fcTexSZ===Math.round(fcR_px*2)?'1:1':'SCALED'})`
              );
            }
          }

          const _fcEntry = {
            z: (typeof FCD.positionZ === 'number') ? FCD.positionZ : 0,
            scratch: fcCompCanvas,
            x: _fcSp.x - fcR_px,
            y: _fcSp.y - fcR_px,
            size: fcR_px * 2,
            alpha: fcAlpha,
            _dbgName: name,
            _dbgSpX: _fcSp.x, _dbgSpY: _fcSp.y,
            _dbgFcR_px: fcR_px, _dbgScr: scr,
            _dbgFadeOuterR: fadeOuterR, _dbgFadeZoneSc: fadeZone_sc,
            _dbgAaMargin: aaMargin_sc, _dbgFcTexSZ: fcTexSZ
          };
          if(FC_DEBUG) _fcDebugItems.push(_fcEntry);
          if(_depthQueue){
            _runDepth(1, 200, _fcZDepth, 0, () => {
              const dstX = Math.max(0, _fcEntry.x);
              const dstY = Math.max(0, _fcEntry.y);
              const dstW = Math.min(W, _fcEntry.x + _fcEntry.size) - dstX;
              const dstH = Math.min(H, _fcEntry.y + _fcEntry.size) - dstY;
              if(dstW <= 0 || dstH <= 0) return;
              const texW = _fcEntry.scratch.width;
              if(!texW) return;
              const s = texW / _fcEntry.size;
              const srcX = (dstX - _fcEntry.x) * s;
              const srcY = (dstY - _fcEntry.y) * s;
              const srcW = dstW * s;
              const srcH = dstH * s;
              if(srcW <= 0 || srcH <= 0) return;
              ctx2.globalAlpha *= _fcEntry.alpha;
              ctx2.imageSmoothingEnabled = true;
              ctx2.imageSmoothingQuality = _zoomSettled ? 'high' : 'low';
              ctx2.drawImage(_fcEntry.scratch, srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH);
            });
          } else {
            _fcDeferred.push(_fcEntry);
          }
        }
      }
    }

    // ── Terrain surface helper (mirrors _lmSurfaceXY from landmarks) ──
    let _terrRes360 = undefined;
    _terrRadius_m = bodyRadius_m * radiusMult;
    const _terrArcData = _frameTerr?.arcCache || null;
    _terrProfData = _frameTerr?.profile || null;
    _surfaceRpx = function(rad) {
      if(_terrArcData && _terrArcData.heights && _terrArcData.heights.length > 1){
        const TWO_PI = Math.PI * 2;
        const midArc = _terrArcData.thetaStart + _terrArcData.thetaSpan * 0.5;
        const shift = Math.round((midArc - rad) / TWO_PI) * TWO_PI;
        const a = rad + shift;
        if(a >= _terrArcData.thetaStart && a <= _terrArcData.thetaEnd){
          const t = (a - _terrArcData.thetaStart) / _terrArcData.thetaSpan;
          const hN = _terrArcData.heights.length;
          const hIdx = t * (hN - 1);
          const hLo = Math.max(0, Math.min(hN - 1, Math.floor(hIdx)));
          const hHi = Math.min(hN - 1, hLo + 1);
          const hFrac = hIdx - hLo;
          const h = _terrArcData.heights[hLo] * (1 - hFrac) + _terrArcData.heights[hHi] * hFrac;
          return Math.max(r, physR_px * (1 + h / _terrRadius_m));
        }
      }
      if(_terrProfData && _terrProfData.heights && _terrProfData.heights.length > 1){
        const TWO_PI = Math.PI * 2;
        const normAng = ((rad % TWO_PI) + TWO_PI) % TWO_PI;
        const hN = _terrProfData.heights.length;
        const hIdx = (normAng / TWO_PI) * hN;
        const hLo = Math.floor(hIdx) % hN;
        const hHi = (hLo + 1) % hN;
        const hFrac = hIdx - Math.floor(hIdx);
        const h = _terrProfData.heights[hLo] * (1 - hFrac) + _terrProfData.heights[hHi] * hFrac;
        return Math.max(r, physR_px * (1 + h / _terrRadius_m));
      }
      if(_terrRes360 === undefined){
        _terrRes360 = (envFlags.heightmaps && _effectiveHasTerrain && physR_px > terrainDrawThreshold)
          ? _getTerrainSamples(name, b, _terrRadius_m, 360, null)
          : null;
      }
      if(_terrRes360 && _terrRes360.heights){
        const normAng = ((rad % (Math.PI*2)) + Math.PI*2) % (Math.PI*2);
        const idx = Math.round(normAng / (Math.PI*2) * _terrRes360.N) % _terrRes360.N;
        const h = _terrRes360.heights[idx] || 0;
        return Math.max(r, physR_px * (1 + h / _terrRadius_m));
      }
      if(_accurateDepthMode && (_gradOnly || _isVfxZero) && _atmoOuterPx > r){
        return Math.min(_atmoOuterPx, diagPx * 0.45);
      }
      return r;
    };

    // ── Selection ring + Group-select ring (visible-arc tessellated at close zoom) ──
    _useParallaxOverlay = _accurateDepthMode && _isParallaxGrad && (_gradOnly || _isVfxZero) && _atmoProj.visible;
    _ovSp = _useParallaxOverlay ? _atmoSp : sp;
    const _hasSelRing = selectedBody === name;
    const _hasGrpRing = typeof groupSelectMode !== 'undefined' && groupSelectMode &&
                        typeof groupSelected !== 'undefined' && groupSelected.has(name);
    if(_hasSelRing || _hasGrpRing){
      const _ringHBounds = (envFlags.heightmaps && !_useParallaxOverlay && _effectiveHasTerrain && physR_px > terrainDrawThreshold)
        ? (_terrProfData
            ? { minH: _terrProfData.minH_raw, maxH: _terrProfData.maxH_raw }
            : _getTerrainHeightBounds(name, b, _terrRadius_m))
        : null;
      const _ringRefR = _useParallaxOverlay
        ? Math.min(_projAtmoOuterPx, diagPx * 0.45)
        : ((_accurateDepthMode && (_gradOnly || _isVfxZero) && _atmoOuterPx > r)
            ? Math.min(_atmoOuterPx, diagPx * 0.45)
            : r);
      const _strokeRing = (gap, color, width) => {
        const minR = _ringHBounds
          ? Math.max(1, physR_px * (1 + _ringHBounds.minH / _terrRadius_m) + gap)
          : (_ringRefR + gap);
        const maxR = _ringHBounds
          ? Math.max(minR, physR_px * (1 + _ringHBounds.maxH / _terrRadius_m) + gap)
          : (_ringRefR + gap);
        if(maxR > diagPx * 0.5){
          const toVX = W * 0.5 - _ovSp.x, toVY = H * 0.5 - _ovSp.y;
          const distC = Math.hypot(toVX, toVY);
          const halfDiag = diagPx * 0.55;
          if(distC + halfDiag < minR || distC - halfDiag > maxR) return;
          const baseAngle = Math.atan2(-toVY, toVX);
          const halfAngle = Math.min(Math.PI, (diagPx * 2.4) / Math.max(1, minR));
          const ringSteps = 128;
          const startA = halfAngle < Math.PI - 1e-4 ? (baseAngle - halfAngle) : 0;
          const spanA  = halfAngle < Math.PI - 1e-4 ? (halfAngle * 2) : Math.PI * 2;
          ctx2.beginPath();
          for(let _si = 0; _si <= ringSteps; _si++){
            const rad = startA + (_si / ringSteps) * spanA;
            const rPx = (_useParallaxOverlay ? _ringRefR : _surfaceRpx(rad)) + gap;
            const px = _ovSp.x + rPx * Math.cos(rad);
            const py = _ovSp.y - rPx * Math.sin(rad);
            _si === 0 ? ctx2.moveTo(px, py) : ctx2.lineTo(px, py);
          }
          if(halfAngle >= Math.PI - 1e-4) ctx2.closePath();
        } else {
          const ringSteps = 128;
          ctx2.beginPath();
          for(let _si = 0; _si <= ringSteps; _si++){
            const rad = (_si / ringSteps) * Math.PI * 2;
            const rPx = (_useParallaxOverlay ? _ringRefR : _surfaceRpx(rad)) + gap;
            const px = _ovSp.x + rPx * Math.cos(rad);
            const py = _ovSp.y - rPx * Math.sin(rad);
            _si === 0 ? ctx2.moveTo(px, py) : ctx2.lineTo(px, py);
          }
          ctx2.closePath();
        }
        ctx2.strokeStyle = color; ctx2.lineWidth = width;
        ctx2.setLineDash([4,4]); ctx2.stroke(); ctx2.setLineDash([]);
      };
      const _selColor = (typeof window.uiHueAccentRGBA === 'function') ? window.uiHueAccentRGBA(0.8) : 'rgba(80,180,255,0.75)';
      _emitOverlay(() => {
        ctx2.save();
        ctx2.globalAlpha = bodyFadeA;
        if(_hasSelRing) _strokeRing(6, _selColor, 1.5);
        if(_hasGrpRing) _strokeRing(_hasSelRing ? 10 : 6, 'rgba(255,155,40,0.9)', 2);
        ctx2.restore();
      });
    }

    } finally {
      ctx2.restore(); // always balances bodyFadeA save even on early return or error
    }

    // ── Label — fades out earlier than the body ──
    let _labelOk = true;
    if(_fastMode && selectedBody !== name){
      const _gk2 = Math.floor(_ovSp.x / _LABEL_CELL_W) * 100003 + Math.floor(_ovSp.y / _LABEL_CELL_H);
      if(_labelGrid.has(_gk2)) _labelOk = false; else _labelGrid.add(_gk2);
    }
    if(labelFadeA > 0.01 && _labelOk){
      const _lblSelCol = (typeof window.uiHueAccentRGBA === 'function') ? window.uiHueAccentRGBA(0.98, 78) : 'rgba(180,230,255,0.98)';
      const _lblCol    = (typeof window.uiHueAccentRGBA === 'function') ? window.uiHueAccentRGBA(0.85, 74) : 'rgba(160,210,255,0.85)';
      _emitOverlay(() => {
        const fontSize = Math.round(9 * iconScale);
        ctx2.globalAlpha = labelFadeA;
        ctx2.font = `${fontSize}px "JetBrains Mono",monospace`;
        ctx2.textAlign = 'center';
        const displayName = (selectedBody===name && drawViewport._pendingName) ? drawViewport._pendingName : name;
        const bottomRpx = _useParallaxOverlay ? Math.min(_projAtmoOuterPx, diagPx * 0.45) : _surfaceRpx(Math.PI * 1.5);
        const labelY = _ovSp.y + bottomRpx + fontSize + 2;
        ctx2.fillStyle = 'rgba(0,0,0,0.65)';
        ctx2.fillText(displayName, _ovSp.x+1, labelY + 1);
        ctx2.fillStyle = selectedBody===name ? _lblSelCol : _lblCol;
        ctx2.fillText(displayName, _ovSp.x, labelY);
        ctx2.globalAlpha = 1;
      });
    }

    // ── Landmarks ──
    const lms = b.data.LANDMARKS;
    if(lms && lms.length && physR_px > 40){
      const lmAlpha = Math.min(1, (physR_px - 40) / 60);
      const NEON_COLORS = [
        '#00ffff',
        '#ff00ff',
        '#00ff44',
        '#ffee00',
        '#ff6600',
        '#aa00ff',
      ];
      const showLmArcs = document.getElementById('lm-show')?.checked && selectedBody === name;

      _emitOverlay(() => {
        const _lmTerrRes = (envFlags.heightmaps && _effectiveHasTerrain)
          ? (_terrProfData ? { heights: _terrProfData.heights, N: _terrProfData.muestras } : _getTerrainSamples(name, b, _terrRadius_m, 360, null))
          : null;
        const _lmRadius_m = _terrRadius_m;

        function _lmSurfaceXY(deg) {
          const rad = deg * Math.PI / 180;
          let rPx = physR_px;
          if(_lmTerrRes) {
            const normAng = ((rad % (Math.PI*2)) + Math.PI*2) % (Math.PI*2);
            const idx = Math.round(normAng / (Math.PI*2) * _lmTerrRes.N) % _lmTerrRes.N;
            const h = _lmTerrRes.heights[idx] || 0;
            rPx = physR_px * (1 + h / _lmRadius_m);
          }
          return { x: sp.x + rPx * Math.cos(rad), y: sp.y - rPx * Math.sin(rad), rPx };
        }

        function _lmNormAngleDeg(a){ while(a>180) a-=360; while(a<=-180) a+=360; return a; }
        function _lmNormPosAngleDeg(a){ while(a>360) a-=360; while(a<0) a+=360; return a; }

        lms.forEach((lm, lmIdx) => {
          if(!lm.name) return;
          const neon = NEON_COLORS[lmIdx % NEON_COLORS.length];
          const lmWidth  = _lmNormAngleDeg(lm.endAngle - lm.startAngle) || 0;
          const midDeg   = _lmNormPosAngleDeg(lm.startAngle + lmWidth / 2);
          const { x: lx, y: ly } = _lmSurfaceXY(midDeg);
          const isHovered = !!(window._hoveredLandmark &&
            window._hoveredLandmark.body === name &&
            window._hoveredLandmark.idx === lmIdx);

          ctx2.font = 'bold 12px "JetBrains Mono",monospace';
          const _lblW = ctx2.measureText(lm.name).width;
          _lmHitTargets.push({
            body: name,
            idx: lmIdx,
            lx,
            ly,
            labelHalfW: Math.max(20, _lblW * 0.5 + 8),
            spX: sp.x,
            spY: sp.y,
            physR_px,
            terrRes: _lmTerrRes,
            radius_m: _lmRadius_m,
            angSpan: lmWidth,
            midDeg
          });

          if(showLmArcs || isHovered){
            const angStart = lm.startAngle;
            const angSpan  = lmWidth;
            const arcLenPx = Math.abs(angSpan) * Math.PI / 180 * physR_px;
            const arcSteps = Math.max(8, Math.min(360, Math.ceil(Math.max(Math.abs(angSpan), arcLenPx / 6))));

            function _lmSurfR(rad) {
              if(!_lmTerrRes) return physR_px;
              const normAng = ((rad % (Math.PI*2)) + Math.PI*2) % (Math.PI*2);
              const idx = Math.round(normAng / (Math.PI*2) * _lmTerrRes.N) % _lmTerrRes.N;
              const h = _lmTerrRes.heights[idx] || 0;
              return physR_px * (1 + h / _lmRadius_m);
            }

            function _buildLmArcPath(offset_px) {
              const p = new Path2D();
              for(let si = 0; si <= arcSteps; si++){
                const deg = angStart + (si / arcSteps) * angSpan;
                const rad = deg * Math.PI / 180;
                const rPx = _lmSurfR(rad) + offset_px;
                const px = sp.x + rPx * Math.cos(rad);
                const py = sp.y - rPx * Math.sin(rad);
                si === 0 ? p.moveTo(px, py) : p.lineTo(px, py);
              }
              return p;
            }

            if(isHovered){
              // Highlight occupied surface band along the terrain contour (0px -> +14px)
              const bandPath = new Path2D();
              for(let si = 0; si <= arcSteps; si++){
                const deg = angStart + (si / arcSteps) * angSpan;
                const rad = deg * Math.PI / 180;
                const rPx = _lmSurfR(rad) + 14;
                const px = sp.x + rPx * Math.cos(rad);
                const py = sp.y - rPx * Math.sin(rad);
                si === 0 ? bandPath.moveTo(px, py) : bandPath.lineTo(px, py);
              }
              for(let si = arcSteps; si >= 0; si--){
                const deg = angStart + (si / arcSteps) * angSpan;
                const rad = deg * Math.PI / 180;
                const rPx = _lmSurfR(rad);
                bandPath.lineTo(sp.x + rPx * Math.cos(rad), sp.y - rPx * Math.sin(rad));
              }
              bandPath.closePath();

              ctx2.save();
              ctx2.globalAlpha = lmAlpha * 0.24;
              ctx2.fillStyle = neon;
              ctx2.fill(bandPath);

              // Crisp radial boundary ticks at startAngle and endAngle
              ctx2.globalAlpha = lmAlpha * 0.95;
              ctx2.strokeStyle = neon;
              ctx2.lineWidth = 2;
              ctx2.shadowColor = neon;
              ctx2.shadowBlur = 8;
              [angStart, angStart + angSpan].forEach(deg => {
                const rad = deg * Math.PI / 180;
                const baseR = _lmSurfR(rad);
                ctx2.beginPath();
                ctx2.moveTo(sp.x + (baseR - 2) * Math.cos(rad), sp.y - (baseR - 2) * Math.sin(rad));
                ctx2.lineTo(sp.x + (baseR + 15) * Math.cos(rad), sp.y - (baseR + 15) * Math.sin(rad));
                ctx2.stroke();
              });
              ctx2.restore();
            }

            ctx2.save();
            ctx2.globalAlpha = lmAlpha * (isHovered ? 0.55 : 0.45);
            ctx2.strokeStyle = neon;
            ctx2.lineWidth = isHovered ? 11 : 10;
            ctx2.lineCap = 'round';
            ctx2.shadowColor = neon;
            ctx2.shadowBlur = isHovered ? 16 : 14;
            ctx2.stroke(_buildLmArcPath(isHovered ? 7 : 5));
            ctx2.restore();

            ctx2.save();
            ctx2.globalAlpha = lmAlpha * (isHovered ? 0.98 : 0.9);
            ctx2.strokeStyle = neon;
            ctx2.lineWidth = isHovered ? 3.5 : 3;
            ctx2.lineCap = 'round';
            ctx2.shadowColor = neon;
            ctx2.shadowBlur = 8;
            ctx2.stroke(_buildLmArcPath(isHovered ? 7 : 5));
            ctx2.restore();
          }

          const _hlNeon = showLmArcs || isHovered;
          ctx2.save();
          ctx2.globalAlpha = lmAlpha;
          ctx2.beginPath(); ctx2.arc(lx, ly, isHovered ? 4.8 : 3.5, 0, Math.PI*2);
          ctx2.fillStyle = _hlNeon ? neon : 'rgba(255,255,255,0.95)';
          if(_hlNeon){
            ctx2.shadowColor = neon;
            ctx2.shadowBlur = isHovered ? 10 : 8;
          }
          ctx2.fill();

          ctx2.font = 'bold 12px "JetBrains Mono",monospace';
          ctx2.fillStyle = _hlNeon ? neon : 'rgba(255,255,255,0.95)';
          ctx2.textAlign = 'center';
          ctx2.shadowColor = _hlNeon ? neon : 'rgba(0,0,0,0.85)';
          ctx2.shadowBlur = _hlNeon ? (isHovered ? 10 : 8) : 4;
          ctx2.fillText(lm.name, lx, ly - 10);
          ctx2.restore();
        });
        ctx2.globalAlpha = 1;
      });
    }

    // ── Flat Zones — draw arc on circumference when checkbox is on ──
    const showFZ = document.getElementById('fz-show')?.checked && selectedBody === name;
    if(showFZ && r > 8){
      const liveFzs = collectFlatZones();
      const fzs = liveFzs.length ? liveFzs : (b.data.TERRAIN_DATA?.flatZones || []);
      if(fzs && fzs.length){
        _emitOverlay(() => {
          fzs.forEach(fz => {
            const bodyR = (b.data.BASE_DATA||{}).radius || 1;
            const centre = fz.angle || 0;
            const halfW  = (fz.width || 0) / bodyR;
            const cStart = -(centre + halfW);
            const cEnd   = -(centre - halfW);
            ctx2.beginPath();
            ctx2.arc(sp.x, sp.y, r + 4, cStart, cEnd);
            ctx2.strokeStyle = 'rgba(80,255,160,0.25)';
            ctx2.lineWidth = 7;
            ctx2.lineCap = 'round';
            ctx2.stroke();
            ctx2.beginPath();
            ctx2.arc(sp.x, sp.y, r + 4, cStart, cEnd);
            ctx2.strokeStyle = 'rgba(120,255,180,1.0)';
            ctx2.lineWidth = 3;
            ctx2.lineCap = 'round';
            ctx2.stroke();
            const cx2 = sp.x + (r+2) * Math.cos(-centre);
            const cy2 = sp.y + (r+2) * Math.sin(-centre);
            const ox = sp.x + (r+14) * Math.cos(-centre);
            const oy = sp.y + (r+14) * Math.sin(-centre);
            ctx2.beginPath(); ctx2.moveTo(cx2, cy2); ctx2.lineTo(ox, oy);
            ctx2.strokeStyle = 'rgba(120,255,180,0.9)';
            ctx2.lineWidth = 2; ctx2.stroke();
          });
          ctx2.lineCap = 'butt';
        });
      }
    }
    } catch(e) {
      if(!_sfsDbgLogged['err_'+name]){
        _sfsDbgLogged['err_'+name] = true;
        console.error('[SFS|DRAW] Error drawing body "'+name+'": '+e.message, e);
      }
    }
  });

  if(_depthQueue){
    // ── Accurate Depth Mode: SFS-exact SortingLayer -> sortingOrder -> positionZ descending ──
    _depthQueue.sort((a, b) => (a.layer - b.layer) || (a.order - b.order) || (b.z - a.z) || (a.sub - b.sub) || (a.seq - b.seq));
    for(let _di = 0; _di < _depthQueue.length; _di++){
      try {
        _depthQueue[_di].fn();
      } catch(e) {
        console.error('[SFS|DEPTH] Error in depth pass:', e);
      }
    }
    if(_overlayQueue){
      for(let _oi = 0; _oi < _overlayQueue.length; _oi++){
        try {
          _overlayQueue[_oi]();
        } catch(e) {
          console.error('[SFS|OVERLAY] Error in overlay pass:', e);
        }
      }
    }
  } else {
    // ── Deferred front-cloud pass — globally Z-sorted across ALL bodies ──
    _fcDeferred
      .sort((a, b) => b.z - a.z)
      .forEach(entry => {
        try {
          if(!entry.scratch || !Number.isFinite(entry.x) || !Number.isFinite(entry.y) || !Number.isFinite(entry.size) || entry.size <= 0) return;
          const dstX = Math.max(0, entry.x);
          const dstY = Math.max(0, entry.y);
          const dstW = Math.min(W, entry.x + entry.size) - dstX;
          const dstH = Math.min(H, entry.y + entry.size) - dstY;
          if(dstW <= 0 || dstH <= 0) return;
          const texW = entry.scratch.width;
          if(!texW) return;
          const s = texW / entry.size;
          const srcX = (dstX - entry.x) * s;
          const srcY = (dstY - entry.y) * s;
          const srcW = dstW * s;
          const srcH = dstH * s;
          if(srcW <= 0 || srcH <= 0) return;
          ctx2.save();
          ctx2.globalAlpha = entry.alpha;
          ctx2.imageSmoothingEnabled = true;
          ctx2.imageSmoothingQuality = _zoomSettled ? 'high' : 'low';
          ctx2.drawImage(entry.scratch, srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH);
          ctx2.restore();
        } catch(e) {
          if(!_sfsDbgLogged['fc_err_'+(entry._dbgName||'')]){
            _sfsDbgLogged['fc_err_'+(entry._dbgName||'')] = true;
            console.error('[SFS|DRAW] Error compositing deferred front-clouds: '+e.message, e);
          }
        }
      });
  }

  // ── Front-cloud debug overlay ──
  const _dbgFcList = _fcDebugItems.length ? _fcDebugItems : _fcDeferred;
  if(FC_DEBUG && _dbgFcList.length){
    ctx2.save();
    _dbgFcList.forEach(entry => {
      if(entry._dbgFcR_px == null) return;
      const scaleFactor = entry._dbgScr > 0 ? (entry._dbgFcR_px / entry._dbgScr) : 0;
      const rOuter = entry._dbgFcR_px;
      const rFadeOuter = entry._dbgFadeOuterR * scaleFactor;
      const rFadeStart = (entry._dbgFadeOuterR - entry._dbgFadeZoneSc) * scaleFactor;

      const ring = (radius, color) => {
        ctx2.beginPath();
        ctx2.arc(entry._dbgSpX, entry._dbgSpY, Math.max(0, radius), 0, Math.PI*2);
        ctx2.strokeStyle = color;
        ctx2.lineWidth = 1;
        ctx2.setLineDash([3,3]);
        ctx2.stroke();
      };
      ring(rOuter, 'rgba(255,0,0,0.9)');
      ring(rFadeOuter, 'rgba(255,150,0,0.9)');
      ring(rFadeStart, 'rgba(0,220,255,0.9)');
      ctx2.setLineDash([]);

      ctx2.font = '10px monospace';
      ctx2.fillStyle = 'rgba(255,255,255,0.9)';
      ctx2.fillText(
        `${entry._dbgName} fcR=${rOuter.toFixed(1)} tex=${entry._dbgFcTexSZ} scale=${scaleFactor.toFixed(2)}`,
        entry._dbgSpX + rOuter + 4, entry._dbgSpY
      );
    });

    const THUMB = 160;
    let ty = 8;
    const seenScratch = new Set();
    _dbgFcList.forEach(entry => {
      if(!entry.scratch || seenScratch.has(entry.scratch)) return;
      seenScratch.add(entry.scratch);
      ctx2.save();
      ctx2.fillStyle = 'rgba(0,0,0,0.6)';
      ctx2.fillRect(8, ty, THUMB, THUMB + 14);
      ctx2.drawImage(entry.scratch, 8, ty, THUMB, THUMB);
      ctx2.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx2.lineWidth = 1;
      ctx2.strokeRect(8, ty, THUMB, THUMB);
      ctx2.font = '10px monospace';
      ctx2.fillStyle = '#fff';
      ctx2.fillText(`${entry._dbgName} mask (${entry._dbgFcTexSZ}px raw)`, 10, ty + THUMB + 11);
      ctx2.restore();
      ty += THUMB + 20;
    });
    ctx2.restore();
  }

  // ── Post-processing: SFS WorldView.UpdatePostProcessing() + GPU shader pass ──
  // Resolves the body whose SOI contains the camera center, evaluates its
  // POST_PROCESSING curve at (cameraAltitude + viewDistance), applies the exact
  // SFS/Post Processing pixel shader in-place BEFORE editor overlays (SOI, HUD),
  // and drives gamelike starfield fade via starIntensity & hideStarsInAtmosphere.
  const _ppResolved = _resolveSfsPostProcessing(names, _centerBodyName, _newSMAScale);
  const _ppKey = _ppResolved.key;

  const _prevStarInt = typeof window._sfsBgStarIntensity === 'number' ? window._sfsBgStarIntensity : 1;
  window._sfsBgStarIntensity = _ppResolved.starIntensity;
  if(Math.abs(_prevStarInt - _ppResolved.starIntensity) > 0.015 && typeof window._bgMarkDirty === 'function'){
    window._bgMarkDirty();
  }

  // Apply exact GPU post-processing pass in-place BEFORE editor overlays
  // (SOI circles, distance rings, image overlays stay 100% crisp and ungraded)
  if(envFlags.postProc && _ppKey){
    _applyPostProcessingOverlay(ctx2, vp.width, vp.height, _ppKey);
  }

  // ── SOI pass — drawn on top of everything else ──
  if(envFlags.soi){
    ctx2.save();

    // Batch unselected SOI circles (usually the vast majority — e.g. hundreds
    // of asteroids) into alpha-quantized Path2D buckets, stroked once per
    // bucket instead of once per body. They all share the same dash pattern
    // and line width, so only strokeStyle differs between buckets. The
    // selected body (at most one) keeps its own draw — a different dash
    // pattern/line width anyway, and there's no batching benefit for one shape.
    // Alpha quantized to steps of 1/48 (~0.021) — imperceptibly fine for a
    // translucent dashed circle.
    const _soiFast = _fastMode; // same per-frame decision as the icon fast path
    const _soiBuckets = new Map(); // quantizedAlpha -> Path2D
    const _soiLabels  = [];        // deferred — only selected/large-on-screen SOIs get one

    function _buildSoiPath(path, sp, soiR_px, W2, H2){
      if(soiR_px > diagPx * 0.5) {
        const toVX = W2 * 0.5 - sp.x;
        const toVY = H2 * 0.5 - sp.y;
        const baseAngle = Math.atan2(toVY, toVX);
        const halfAngle = Math.min(Math.PI, (diagPx * 2.4) / soiR_px);
        const segs = 48;
        const startA = baseAngle - halfAngle;
        const arcStep = (halfAngle * 2) / segs;
        for(let i = 0; i <= segs; i++){
          const a = startA + i * arcStep;
          const px = sp.x + soiR_px * Math.cos(a);
          const py = sp.y + soiR_px * Math.sin(a);
          i === 0 ? path.moveTo(px, py) : path.lineTo(px, py);
        }
        // open arc — no closePath
      } else {
        const sides = (_soiFast && soiR_px < 40) ? 16 : Math.max(32, Math.min(96, Math.ceil(soiR_px * 0.5)));
        const step  = (Math.PI * 2) / sides;
        for(let i = 0; i <= sides; i++){
          const a = i * step;
          const px = sp.x + soiR_px * Math.cos(a);
          const py = sp.y + soiR_px * Math.sin(a);
          i === 0 ? path.moveTo(px, py) : path.lineTo(px, py);
        }
        path.closePath();
      }
    }

    names.forEach(name => {
      const b = bodies[name];
      if(b.isCenter || !b.data.ORBIT_DATA) return;
      if(!bodyVisible[name] && selectedBody !== name) return;

      const soiR_m = computeSOI_m(name);
      if(!soiR_m || soiR_m <= 0) return;

      const wp  = bodyWorldPos[name] || {x:0, y:0};
      const sp  = worldToScreen(wp.x, wp.y);
      const sc  = getSMAScale();
      const soiR_px = soiR_m * sc * vpZ;  // SOI radius in screen pixels
      if(!Number.isFinite(soiR_px) || soiR_px <= 0 || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return;

      // Cull: SOI circle entirely off-screen
      const W2 = vp.width, H2 = vp.height;
      if(sp.x + soiR_px < 0 || sp.x - soiR_px > W2 ||
         sp.y + soiR_px < 0 || sp.y - soiR_px > H2) return;

      // Large scenes: a circle under 8px is already fading to invisible -- skip building it.
      if(_soiFast && soiR_px < 8 && selectedBody !== name) return;

      // Fade-out when the SOI circle is very small on screen (< 10px = almost invisible)
      // Fade-out also when very far away — use body's own LOD fade value.
      const bodyF   = bodyFadeVal[name] ?? 1;
      const sizeFade = Math.max(0, Math.min(1, (soiR_px - 6) / 10));
      let   alpha    = bodyF * sizeFade;

      // Selected body always gets full SOI alpha
      if(selectedBody === name) alpha = Math.max(alpha, 0.85);

      if(alpha < 0.01) return;

      const isSelected = selectedBody === name;

      if(isSelected){
        // Drawn immediately — different dash/width, and batching a single
        // shape has no benefit.
        const path = new Path2D();
        _buildSoiPath(path, sp, soiR_px, W2, H2);
        ctx2.setLineDash([8, 5]);
        ctx2.strokeStyle = `rgba(192,128,255,${(alpha * 0.9).toFixed(3)})`;
        ctx2.lineWidth = 1.5;
        ctx2.stroke(path);
        ctx2.setLineDash([]);
      } else {
        const qa = Math.round((alpha * 0.55) * 48) / 48;
        let path = _soiBuckets.get(qa);
        if(!path){ path = new Path2D(); _soiBuckets.set(qa, path); }
        _buildSoiPath(path, sp, soiR_px, W2, H2);
      }

      // Small label showing SOI radius when body is selected or SOI > 40px
      if((isSelected || soiR_px > 40) && alpha > 0.2){
        _soiLabels.push({sp, soiR_px, soiR_m, isSelected, alpha});
      }
    });

    // Stroke each unselected alpha bucket once — dash pattern and line width
    // are identical across the whole group, so only strokeStyle changes.
    if(_soiBuckets.size){
      ctx2.setLineDash([4, 6]);
      ctx2.lineWidth = 1;
      for(const [qa, path] of _soiBuckets){
        ctx2.strokeStyle = `rgba(160,100,255,${qa})`;
        ctx2.stroke(path);
      }
      ctx2.setLineDash([]);
    }

    // Labels — rare (only selected or large-on-screen SOIs), drawn individually.
    if(_soiLabels.length){
      ctx2.font = '8px "JetBrains Mono",monospace';
      ctx2.textAlign = 'center';
      _soiLabels.forEach(({sp, soiR_px, soiR_m, isSelected, alpha}) => {
        const soiKm = soiR_m / 1000;
        const soiLabel = soiKm >= 1e6
          ? (soiKm / 1e6).toFixed(2) + ' Gm'
          : soiKm >= 1e3
          ? (soiKm / 1e3).toFixed(1) + ' Mm'
          : soiKm.toFixed(0) + ' km';
        ctx2.globalAlpha = alpha * 0.75;
        ctx2.fillStyle = isSelected ? 'rgba(210,170,255,0.9)' : 'rgba(180,140,255,0.75)';
        ctx2.fillText('SOI ' + soiLabel, sp.x, sp.y - soiR_px - 4);
      });
      ctx2.globalAlpha = 1;
    }

    ctx2.restore();
  }

  // ── Distance indicators overlay ──
  if(typeof _drawDistanceIndicators === 'function'){
    _drawDistanceIndicators(ctx2, vpZ, vpOffX, vpOffY, vp.width, vp.height);
  }

  // ── Explorer Tools surface beacon / target pin overlay ──
  if(typeof ExplorerTools !== 'undefined' && typeof ExplorerTools.drawViewportOverlay === 'function'){
    ExplorerTools.drawViewportOverlay(ctx2, vp.width, vp.height);
  }

  // ── Image overlays — drawn on top of everything ──
  if(typeof imgDrawOverlays === 'function'){
    imgDrawOverlays(ctx2, vpZ, vpOffX, vpOffY, vp.width, vp.height);
  }

  // ── Multiplayer presence overlay (peer lock halos + live world cursors) ──
  if(typeof CollabSync !== 'undefined' && typeof CollabSync.drawViewportPresence === 'function'){
    CollabSync.drawViewportPresence(ctx2, vp.width, vp.height);
  }
}

function shadeHex(hex, amt){
  // darken/lighten a hex colour string by amt (negative = darker)
  try {
    let c = hex.trim().replace('#','');
    if(c.length===3) c=c.split('').map(x=>x+x).join('');
    const n = parseInt(c,16);
    const r = Math.max(0,Math.min(255,((n>>16)&0xff)+amt));
    const g = Math.max(0,Math.min(255,((n>>8)&0xff)+amt));
    const b = Math.max(0,Math.min(255,(n&0xff)+amt));
    return `rgb(${r},${g},${b})`;
  } catch(e){ return hex; }
}



// ══════════════════════════════════════════════════════════════════════════════
//  SFS TERRAIN ENGINE — HeightMap evaluator + TerrainSampler JS port
//  Mirrors: HeightMap.cs · TerrainSampler.cs · TerrainModule.cs
// ══════════════════════════════════════════════════════════════════════════════

// ── HeightMap cache — keyed by asset name ────────────────────────────────────
const _hmCache = {};

// ── HeightMap.EvaluateDoubleOut — mirrors game C# exactly ────────────────────
// Game: a *= (points.Length-1); num = (int)a % (points.Length-1); frac = a % 1
// The caller passes a as angle_rad * (radius_m / width), which can be a very
// large number (e.g. 20000+). Operating directly on such values loses fractional
// precision: at a=80,000,000 a float64 has ~1 ULP of ~0.016, so
// (a - Math.floor(a)) snaps to 0 or 1 in chunks -> hard steps -> rectangular blocks.
// Fix: wrap a to [0,1) at low magnitude first, then scale by N.
function _hmEval(points, a) {
  const N = points.length - 1; // index range 0..N-1; points[N] is wrap sentinel
  if (N <= 0) return 0;
  // Wrap to [0,1) before scaling -- preserves fractional precision regardless of
  // how large the tiling multiplier (radius_m/width) is.
  a = ((a % 1) + 1) % 1;
  a *= N;
  const lo = Math.trunc(a) | 0;             // integer index, always in [0, N-1]
  const t  = a - lo;                        // fractional part, precise since a < N+1
  return points[lo] * (1 - t) + points[lo + 1] * t;
}

// ── Parse JSON-text heightmap → Float64Array ──────────────────────────────────
function _parseHmText(content, filename) {
  const label = filename ? `"${filename}"` : '(unknown)';
  if (!content || !content.trim()) {
    console.warn(`[SFS|HM] ${label}: empty content`);
    return new Float64Array([0, 1]);
  }

  // ── Format 1: Unity JsonUtility  { "points": [0.1, 0.2, ...] }
  try {
    const obj = JSON.parse(content);
    if (Array.isArray(obj.points) && obj.points.length > 1) {
      console.log(`[SFS|HM] ${label}: parsed JSON {points:[]} → ${obj.points.length} pts, range [${Math.min(...obj.points).toFixed(4)}, ${Math.max(...obj.points).toFixed(4)}]`);
      return new Float64Array(obj.points);
    }
    if (Array.isArray(obj) && obj.length > 1) {
      console.log(`[SFS|HM] ${label}: parsed JSON array → ${obj.length} pts`);
      return new Float64Array(obj);
    }
    console.warn(`[SFS|HM] ${label}: JSON parsed OK but no usable array (keys: ${Object.keys(obj).join(',')})`);
  } catch(e) {
    console.log(`[SFS|HM] ${label}: not JSON (${e.message.slice(0,40)}), trying plain float list…`);
  }

  // ── Format 2: plain whitespace/comma-separated floats (some export tools)
  const nums = content.trim().split(/[\s,;]+/).map(Number).filter(v => !isNaN(v));
  if (nums.length > 1) {
    console.log(`[SFS|HM] ${label}: parsed plain floats → ${nums.length} pts, range [${Math.min(...nums).toFixed(4)}, ${Math.max(...nums).toFixed(4)}]`);
    return new Float64Array(nums);
  }

  console.error(`[SFS|HM] ${label}: FAILED to parse — content starts with: ${JSON.stringify(content.slice(0,80))}`);
  if (typeof TxtErrorLog !== 'undefined') {
    const looksJson = /^\s*[\[{]/.test(content);
    let errObj = null;
    if (looksJson) {
      try { JSON.parse(content); } catch(je) { errObj = je; }
    }
    TxtErrorLog.add({
      fileName: filename || 'heightmap.txt',
      source: 'Heightmap',
      raw: content,
      error: errObj,
      reason: errObj
        ? `Invalid Heightmap JSON: ${errObj.message}`
        : 'Could not parse heightmap .txt — expected JSON {"points": [...]} or numeric height values.'
    });
  }
  return new Float64Array([0, 1]);
}

// ── Parse PNG heightmap → Promise<Float64Array> ───────────────────────────────
// SFS PNG heightmaps are silhouette images: terrain fills from the bottom up.
// Encoding: black = sky/empty, non-black = terrain body.
// Per column, scan TOP→BOTTOM to find the first non-black pixel.
// That row y gives height fraction = 1 - (y / H)  (0=flat, 1=full radius).
// Files are RGB with no alpha (sometimes JPEG data inside a .png extension).
// A luminance threshold of 8 rejects compression noise from near-black sky.
// Game convention: column x → points[W - x - 1] (horizontally mirrored).
function _parseHmPng(dataUrl) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const W = img.width, H = img.height;
      const oc = document.createElement('canvas');
      oc.width = W; oc.height = H;
      oc.getContext('2d').drawImage(img, 0, 0);
      const px = oc.getContext('2d').getImageData(0, 0, W, H).data;

      // Detect whether alpha channel varies (true RGBA PNG with transparency mask).
      // JPEG-inside-PNG and plain RGB PNGs will have alpha=255 everywhere.
      let hasAlphaVariation = false;
      for (let i = 3; i < px.length; i += 4) {
        if (px[i] < 255) { hasAlphaVariation = true; break; }
      }

      // Game (HeightMap.cs): scan bottom→top (Unity Y-up, j=0 is bottom row).
      // First pixel where alpha < 1.0 = terrain top edge.
      // height = (j + alpha_frac) / H   where j=0 means bottom of image.
      // Canvas pixel data is Y-down, so bottom row = index (H-1-j).
      // Only alpha is used — RGB content is irrelevant.
      const pts = new Float64Array(W);
      for (let x = 0; x < W; x++) {
        let frac = 1.0; // default: full height (all pixels opaque = solid column)
        for (let j = 0; j < H; j++) {
          // j=0 → bottom of image → canvas row (H-1)
          const canvasY = H - 1 - j;
          const a = px[(canvasY * W + x) * 4 + 3] / 255;
          if (a < 1.0) {
            frac = (j + a) / H;
            break;
          }
        }
        pts[W - x - 1] = frac;
      }
      if (!hasAlphaVariation) {
        console.warn(`[SFS|HM] PNG has no alpha variation — all columns will be height 1.0. ` +
          `SFS heightmap PNGs must have an alpha channel (RGBA). JPEG files are not supported.`);
      }

      resolve(pts);
    };
    img.onerror = () => resolve(new Float64Array([0, 1]));
    img.src = dataUrl;
  });
}

// ── Resolve heightmap by name → Float64Array (sync) or null (loading) ────────
function _getHeightMap(hmName) {
  if (!hmName || hmName === 'null' || hmName === 'None') return new Float64Array([0, 1]);
  if (_hmCache[hmName] instanceof Float64Array) return _hmCache[hmName];
  if (_hmCache[hmName]) return null; // Promise in-flight

  // Search assets — match by full name OR basename (formula uses name without extension,
  // but custom uploaded files have e.name = "Earth.txt")
  const assetList = (typeof assets !== 'undefined') ? assets.heightmaps : [];
  const entry = assetList.find(e =>
    e.name === hmName ||
    e.name.replace(/\.[^.]+$/, '') === hmName
  );

  if (!entry) {
    // Do NOT permanently cache flat here — assets load async and may arrive later.
    // Return flat without caching so the next render retries the lookup.
    return new Float64Array([0, 1]);
  }

  if (entry.content) {
    // .txt heightmap — parse JSON immediately and cache by lookup name
    const parsed = _parseHmText(entry.content, entry.name);
    _hmCache[hmName] = parsed;
    return _hmCache[hmName];
  }

  if (entry.url) {
    _hmCache[hmName] = _parseHmPng(entry.url).then(pts => {
      _hmCache[hmName] = pts;
      // No cache invalidation needed: bodies whose terrain formula didn't
      // depend on this heightmap already have valid cached entries (a
      // pending/null heightmap makes _getTerrainSamples bail out WITHOUT
      // caching — see the `if (!heights) return fallback;` guard there), so
      // there's nothing stale to clear. A redraw alone lets any body that
      // WAS blocked on this specific heightmap retry and cache successfully
      // now that it's ready — without forcing every other body in the
      // system to recompute and rebuild its terrain for no reason. (This
      // used to call invalidateTerrainCache('*') here, which wiped the
      // whole system's terrain cache on every single heightmap PNG that
      // finished decoding — the more custom heightmaps a system has, the
      // more redundant full-system rebuilds happened in the seconds after
      // load, which is almost certainly the dropped-fps window you're
      // seeing after loading a system with several custom heightmaps.)
      if (typeof drawViewport === 'function') drawViewport();
    });
    return null;
  }

  return new Float64Array([0, 1]);
}

// ── TerrainSampler JS port ────────────────────────────────────────────────────
// Mirrors Compiler.Compile() + Executor.Calculate().
// Returns Float64Array of heights (metres), or null if an asset is still loading.
//
// KEY DIFFERENCES FROM GAME:
//   - surfaceArea = radius_m  (game passes planet.data.basics.radius)
//   - Strings in formula lines may be quoted ("name") OR bare identifiers (name)
//   - OUTPUT is the required output variable name (game checks userVariables["OUTPUT"])
//
// Parsed-formula cache — the terrain formula's TEXT rarely changes, but this
// function used to be re-parsed character-by-character on every single
// evaluation (i.e. every time N changed during a smooth zoom). Splitting
// parse (cached, once per formula text) from execute (still runs per-call,
// since it depends on the current angle/N/radius) removes that redundant
// string-parsing work from the hot path.
const _formulaOpsCache = {};
function _compileTerrainFormula(formulaLines) {
  const fKey = formulaLines.join('§');
  const cached = _formulaOpsCache[fKey];
  if (cached) return cached;

  const ops = [];

  // ── Parser — mirrors game's character-by-character approach ─────────────────
  // Handles: VARNAME = FUNC(args)  and  FUNC(args)
  // Args: quoted strings "foo", bare identifiers bar, numbers 123.4
  for (const rawLine of formulaLines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('//')) continue;

    // State machine parser (mirrors game exactly)
    let inString = false, inIdent = false, inNumber = false, inFunc = false;
    let strBuf = null, identBuf = null, numBuf = null;
    let fname = '', varName = null, isAssign = false;
    const args = [];

    for (let ci = 0; ci < line.length; ci++) {
      const c = line[ci];

      if (!inFunc) {
        // Outside function call — parsing "VARNAME =" or "FUNCNAME"
        if (c === '(') {
          // Open function
          if (inIdent) { fname = identBuf; identBuf = null; inIdent = false; }
          inFunc = true;
        } else if (c === '=' && inIdent) {
          // Assignment: varName = ...
          varName = identBuf.trim(); identBuf = null; inIdent = false; isAssign = true;
        } else if (c === ' ' || c === '\t') {
          // whitespace — if we were accumulating an ident and no = yet, keep it
          // (game trims names)
        } else if (char_isLetter(c)) {
          if (!inIdent) { inIdent = true; identBuf = ''; }
          identBuf += c;
        }
        continue;
      }

      // Inside function args
      if (inString) {
        if (c === '"') { inString = false; args.push(strBuf); strBuf = null; }
        else strBuf += c;
      } else if (inIdent) {
        if (c === ',' || c === ')') {
          args.push(identBuf.trim()); identBuf = null; inIdent = false;
          if (c === ')') { inFunc = false; }
        } else {
          identBuf += c;
        }
      } else if (inNumber) {
        if (c === ',' || c === ')') {
          args.push(parseFloat(numBuf)); numBuf = null; inNumber = false;
          if (c === ')') { inFunc = false; }
        } else {
          numBuf += c;
        }
      } else {
        if (c === '"') { inString = true; strBuf = ''; }
        else if (c === ')') { inFunc = false; }
        else if (c === ',') { /* separator between args */ }
        else if (c === ' ' || c === '\t') { /* skip whitespace */ }
        else if (c === '-' || char_isDigit(c)) { inNumber = true; numBuf = c; }
        else if (char_isLetter(c)) { inIdent = true; identBuf = c; }
      }
    }

    ops.push({ fname, varName, isAssign, args });
  }

  const cacheKeys = Object.keys(_formulaOpsCache);
  if (cacheKeys.length >= 100) delete _formulaOpsCache[cacheKeys[0]];
  _formulaOpsCache[fKey] = ops;
  return ops;
}

function _evalTerrainFormula(formulaLines, angles_rad, radius_m) {
  if (!formulaLines || formulaLines.length === 0) return null;

  const N = angles_rad.length;
  const userVars = {};
  // current output target — mirrors sampler.output pointer
  let outputTarget = new Float64Array(N); // default flat if no OUTPUT assigned

  function getVar(name) {
    if (!userVars[name]) userVars[name] = new Float64Array(N);
    return userVars[name];
  }

  const ops = _compileTerrainFormula(formulaLines);

  for (const op of ops) {
    const { fname, varName, isAssign, args } = op;

    // Execute the parsed function call
    const target = isAssign ? getVar(varName) : outputTarget;
    if (isAssign) {
      outputTarget = target;
    }

    switch (fname) {
      case 'AddHeightMap': {
        const hmName  = args[0];
        const width   = typeof args[1] === 'number' ? args[1] : parseFloat(args[1]);
        const hmHeight= typeof args[2] === 'number' ? args[2] : parseFloat(args[2]);
        const curveName = (args[3] && args[3] !== 'null' && args[3] !== 'None') ? args[3] : null;
        const multName  = args[4] ? args[4] : null;

        const pts = _getHeightMap(hmName);
        if (!pts) return null; // still loading

        const curvePts = curveName ? _getHeightMap(curveName) : null;
        if (curveName && !curvePts) return null;

        const multArr = multName ? getVar(multName) : null;
        // Game: num = surfaceArea / width  where surfaceArea = radius_m
        const num = radius_m / width;

        for (let i = 0; i < N; i++) {
          let v = _hmEval(pts, angles_rad[i] * num);
          if (curvePts) v = _hmEval(curvePts, Math.max(0, Math.min(1, v)));
          if (multArr)  v *= multArr[i];
          target[i] += v * hmHeight;
        }
        break;
      }
      case 'ApplyCurve': {
        const cPts = _getHeightMap(args[0]);
        if (!cPts) return null;
        for (let i = 0; i < N; i++) {
          target[i] = _hmEval(cPts, Math.max(0, Math.min(1, target[i])));
        }
        break;
      }
      case 'Add': {
        const v = typeof args[0] === 'number' ? args[0] : parseFloat(args[0]);
        for (let i = 0; i < N; i++) target[i] += v;
        break;
      }
      case 'Multiply': {
        const v = typeof args[0] === 'number' ? args[0] : parseFloat(args[0]);
        for (let i = 0; i < N; i++) target[i] *= v;
        break;
      }
      case 'ClampMinMax': {
        const mn = typeof args[0] === 'number' ? args[0] : parseFloat(args[0]);
        const mx = typeof args[1] === 'number' ? args[1] : parseFloat(args[1]);
        for (let i = 0; i < N; i++) target[i] = Math.max(mn, Math.min(mx, target[i]));
        break;
      }
      default:
        if (fname) console.warn('[SFS|TERRAIN] Unknown function:', fname);
    }
  }

  // Game returns userVariables["OUTPUT"] — if not set, returns zeros
  return userVars['OUTPUT'] || new Float64Array(N);
}

// ── Seeded RNG matching .NET System.Random (subtractive generator) ────────────
// .NET uses a 55-element subtractive table seeded from the integer seed.
// This matches DynamicTerrain.GenerateRocks: new System.Random((int)(from*100000))
function _seededRng(seed) {
  seed = seed | 0;
  // .NET System.Random init
  const MBIG = 2147483647;
  const table = new Int32Array(56);
  let mj = 161803398 - Math.abs(seed);
  table[55] = mj;
  let mk = 1;
  for (let i = 1; i < 55; i++) {
    const ii = (21 * i) % 55;
    table[ii] = mk;
    mk = mj - mk;
    if (mk < 0) mk += MBIG;
    mj = table[ii];
  }
  for (let k = 1; k < 5; k++) {
    for (let i = 1; i < 56; i++) {
      table[i] -= table[1 + (i + 30) % 55];
      if (table[i] < 0) table[i] += MBIG;
    }
  }
  let inext = 0, inextp = 21;
  return function() {
    if (++inext  >= 56) inext  = 1;
    if (++inextp >= 56) inextp = 1;
    let retVal = table[inext] - table[inextp];
    if (retVal < 0) retVal += MBIG;
    table[inext] = retVal;
    return retVal / MBIG;
  };
}

// ── Evaluate textureFormula → per-vertex blend [0..1] across N samples ────────
// Same evaluator as terrain formula but for the texture sampler.
// Returns Float64Array[N] with values in [0..1], or null if still loading.
function _evalTextureFormula(bodyName, b, radius_m, N) {
  const TD = b.data.TERRAIN_DATA;
  if (!TD) return null;
  const formula = TD.textureFormula;
  if (!formula || formula.length === 0) return new Float64Array(N); // all zeros → full A
  // Reuse terrain sample cache with a 'tex|' prefix key
  const fHash = formula.join('§');
  const key = `tex|${bodyName}|${radius_m.toFixed(0)}|${N}|${fHash}`;
  if (_terrainSampleCache[key]) return _terrainSampleCache[key].heights;
  const angles = new Float64Array(N);
  for (let i = 0; i < N; i++) angles[i] = (i / N) * Math.PI * 2;
  const result = _evalTerrainFormula(formula, angles, radius_m);
  if (!result) return null;
  // Clamp to [0,1]
  const clamped = new Float64Array(N);
  for (let i = 0; i < N; i++) clamped[i] = Math.max(0, Math.min(1, result[i]));
  _terrainSampleCache[key] = { heights: clamped, angles };
  return clamped;
}

function char_isLetter(c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'; }
function char_isDigit(c)  { return c >= '0' && c <= '9'; }

// ── Water depression (mirrors GetTerrainSamples water loop) ──────────────────
// Game: num = GetWaterColor(CosSin(angle - texRotRad)) * 2f
//       depression = num * oceanDepth + 50
// GetWaterColor samples the ocean mask texture: black(0)=water, white(1)=land
// So waterMask = maskR (red channel, 0=ocean, 1=land)
// num = (1 - maskR) * 2  → ranges 0 (land) to 2 (deep ocean)
// cutout mirrors game's GetWaterColor UV formula:
//   vector = normalPosition * (cutout * 0.5) + (0.5, 0.5)
// where normalPosition is a unit vector (cos,sin).
// The mask canvas stores the texture occupying the full [0,1] UV space,
// so we must scale the unit circle by (cutout * 0.5) before mapping to pixels.
function _applyWaterDepression(heights, angles_rad, maskPixels, maskSZ, oceanDepth, texRotRad, cutout, depressionOut) {
  if (!maskPixels) return;
  const SZ = maskSZ;
  // cutout scales how far from centre the planet edge sits in UV space.
  // cutout=1 → edge at UV 0 or 1 (full texture). cutout<1 → edge sits inside.
  // Game: vector = normalPosition * (cutout * 0.5) + 0.5
  // Negative cutout flips both axes (same as the main texture). Use signed value.
  const uvScale = cutout * 0.5; // signed — game passes cutout directly (can be negative)
  const SZ2 = SZ;
  for (let i = 0; i < angles_rad.length; i++) {
    const ang = angles_rad[i] - texRotRad;
    // Game UV: vec = normalPos * (cutout*0.5) + 0.5  — Y-up in game, flip for canvas
    const uvX =  Math.cos(ang) * uvScale + 0.5;
    const uvY = -Math.sin(ang) * uvScale + 0.5;  // negate sin: game +Y is up, canvas +Y is down
    // Convert UV [0,1] → pixel [0,SZ]
    const fx = uvX * SZ;
    const fy = uvY * SZ;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = x0 + 1, y1 = y0 + 1;
    const tx = fx - x0, ty = fy - y0;
    const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
    const sample = (px, py) => {
      const cx2 = clamp(px, 0, SZ-1), cy2 = clamp(py, 0, SZ-1);
      return maskPixels[(cy2 * SZ + cx2) * 4] / 255;
    };
    const r00 = sample(x0, y0), r10 = sample(x1, y0);
    const r01 = sample(x0, y1), r11 = sample(x1, y1);
    const pixelR = r00*(1-tx)*(1-ty) + r10*tx*(1-ty) + r01*(1-tx)*ty + r11*tx*ty;
    // Game: GetWaterColor = 1 - r - 0.5 = 0.5 - r
    //       num = GetWaterColor * 2  (ranges -1 land → +1 ocean)
    //       depression = num * oceanDepth + 50
    const num = (0.5 - pixelR) * 2 * oceanDepth + 50;
    if (num > 0) {
      heights[i] -= num;
      if (depressionOut) depressionOut[i] = num;
    } else if (depressionOut) {
      depressionOut[i] = 0;
    }
  }
}

// ── FlatZones (mirrors SFS TerrainSampler.cs smoothstep flatzone blending) ───
// In SFS, flatZone.width is the flat plateau width (m), flatZone.transition is
// the transition ramp width on EACH side (m), and blending follows cubic Hermite
// smoothstep (3t² - 2t³) so launchpads & bases blend smoothly into terrain.
function _applyFlatZones(heights, angles_rad, flatZones, radius_m, depressions) {
  if (!flatZones || !flatZones.length || !(radius_m > 0)) return;
  const TWO_PI = Math.PI * 2;
  for (const fz of flatZones) {
    if (!fz) continue;
    const width_m = Math.max(0, Number(fz.width) || 0);
    const trans_m = Math.max(0, Number(fz.transition) || 0);
    const halfInner = (width_m * 0.5) / radius_m;           // inner plateau half-angle (rad)
    const halfFull  = (width_m * 0.5 + trans_m) / radius_m; // outer transition half-angle (rad)
    const angleCenter = Number(fz.angle) || 0;              // radians — stored directly from JSON
    const targetH = Number(fz.height) || 0;
    const transSpan = halfFull - halfInner;

    for (let i = 0; i < angles_rad.length; i++) {
      // Wrap angular delta into [-pi, pi] so arc-culled ranges near 0/2pi match flatzones accurately
      let da = (angles_rad[i] - angleCenter) % TWO_PI;
      if (da > Math.PI) da -= TWO_PI;
      else if (da < -Math.PI) da += TWO_PI;
      const dist = Math.abs(da);
      if (dist >= halfFull) continue;
      let tc;
      if (dist <= halfInner || transSpan <= 1e-12) {
        tc = 1;
      } else {
        const u = Math.max(0, Math.min(1, (halfFull - dist) / transSpan));
        // Cubic Hermite smoothstep (matches SFS Mathf.SmoothStep)
        tc = u * u * (3 - 2 * u);
      }
      if (tc > 0) {
        heights[i] = heights[i] * (1 - tc) + targetH * tc;
        if (depressions) depressions[i] *= (1 - tc);
      }
    }
  }
}

// ── Zoom-adaptive visible-only CLOD terrain pipeline ─────────────────────────
const _TERRAIN_PROFILE_MAX_SAMPLES = 32768;
const _terrainSampleCache = {};
const _terrainProfileCache = {};
const _terrainArcCache = {};
const _maxTerrainHeightCache = {};
const _terrainClipCache = {};

function _calcTerrainSampleCount(physR_px, detailMult = 1) {
  const samplesPerScreen = Math.max(16, Math.ceil(physR_px * Math.PI * 2 * Math.max(0.05, detailMult)));
  return 2 ** Math.ceil(Math.log2(samplesPerScreen));
}

function _normalizeAngleDelta(ang) {
  const TWO_PI = Math.PI * 2;
  return ((ang + Math.PI) % TWO_PI + TWO_PI) % TWO_PI - Math.PI;
}

function _calcVisiblePlanetArc(cx, cy, rMinPx, rMaxPx, width, height) {
  const TWO_PI = Math.PI * 2;
  if (!(rMaxPx > 0) || !Number.isFinite(cx) || !Number.isFinite(cy)) {
    return {
      visible: false,
      offscreen: true,
      fullCircle: false,
      interiorSolid: false,
      thetaStart: 0,
      thetaEnd: TWO_PI,
      thetaSpan: TWO_PI,
    };
  }

  const nearX = cx < 0 ? 0 : (cx > width ? width : cx);
  const nearY = cy < 0 ? 0 : (cy > height ? height : cy);
  if (Math.hypot(nearX - cx, nearY - cy) > rMaxPx + 2) {
    return {
      visible: false,
      offscreen: true,
      fullCircle: false,
      interiorSolid: false,
      thetaStart: 0,
      thetaEnd: TWO_PI,
      thetaSpan: TWO_PI,
    };
  }

  const d00 = Math.hypot(-cx, -cy);
  const d10 = Math.hypot(width - cx, -cy);
  const d11 = Math.hypot(width - cx, height - cy);
  const d01 = Math.hypot(-cx, height - cy);
  const maxCornerDist = Math.max(d00, d10, d11, d01);
  if (rMinPx > 0 && maxCornerDist < rMinPx - 2) {
    return {
      visible: true,
      offscreen: false,
      fullCircle: false,
      interiorSolid: true,
      thetaStart: 0,
      thetaEnd: TWO_PI,
      thetaSpan: TWO_PI,
    };
  }

  if (cx >= -2 && cx <= width + 2 && cy >= -2 && cy <= height + 2) {
    return {
      visible: true,
      offscreen: false,
      fullCircle: true,
      interiorSolid: false,
      thetaStart: 0,
      thetaEnd: TWO_PI,
      thetaSpan: TWO_PI,
    };
  }

  const thetaRef = Math.atan2(-(height * 0.5 - cy), width * 0.5 - cx);
  const dA = _normalizeAngleDelta(Math.atan2(cy, -cx) - thetaRef);
  const dB = _normalizeAngleDelta(Math.atan2(cy, width - cx) - thetaRef);
  const dC = _normalizeAngleDelta(Math.atan2(-(height - cy), width - cx) - thetaRef);
  const dD = _normalizeAngleDelta(Math.atan2(-(height - cy), -cx) - thetaRef);
  const minDelta = Math.min(dA, dB, dC, dD);
  const maxDelta = Math.max(dA, dB, dC, dD);
  const pad = Math.min(0.05, Math.max(1e-5, (maxDelta - minDelta) * 0.04));
  const thetaStart = thetaRef + minDelta - pad;
  const thetaEnd = thetaRef + maxDelta + pad;
  const thetaSpan = thetaEnd - thetaStart;

  if (!(thetaSpan > 0) || thetaSpan >= Math.PI * 1.85) {
    return {
      visible: true,
      offscreen: false,
      fullCircle: true,
      interiorSolid: false,
      thetaStart: 0,
      thetaEnd: TWO_PI,
      thetaSpan: TWO_PI,
    };
  }

  return {
    visible: true,
    offscreen: false,
    fullCircle: false,
    interiorSolid: false,
    thetaStart,
    thetaEnd,
    thetaSpan,
  };
}

function _distanciaPuntoSegmentoSq(x, y, inicioX, inicioY, finX, finY) {
  const dx = finX - inicioX;
  const dy = finY - inicioY;
  const lenSq = dx * dx + dy * dy;
  const pos = lenSq
    ? Math.max(0, Math.min(1, ((x - inicioX) * dx + (y - inicioY) * dy) / lenSq))
    : 0;
  const ex = x - (inicioX + pos * dx);
  const ey = y - (inicioY + pos * dy);
  return ex * ex + ey * ey;
}

function _calcTerrainCLODIndices(heights, depressions, hasWater, radius_m, thetaStart, thetaSpan, isFullCircle, clodPxPerM) {
  const N = heights.length;
  if (N <= 2) {
    const trivial = new Uint32Array(N);
    for (let i = 0; i < N; i++) trivial[i] = i;
    return trivial;
  }

  const escala = Math.max(Math.abs(clodPxPerM), 1e-12);
  const coordX = new Float64Array(N);
  const coordY = new Float64Array(N);
  const kept = new Uint8Array(N);
  const divisor = isFullCircle ? N : (N - 1);

  for (let i = 0; i < N; i++) {
    const ang = thetaStart + (i / divisor) * thetaSpan;
    const rad = Math.max(0, radius_m + heights[i]) * escala;
    coordX[i] = Math.cos(ang) * rad;
    coordY[i] = -Math.sin(ang) * rad;
  }

  const anchorsSet = isFullCircle
    ? new Set([0, Math.floor(N / 2), N])
    : new Set([0, N - 1]);

  if (hasWater && depressions && depressions.length === N) {
    const limit = isFullCircle ? N : N - 1;
    for (let i = 0; i < limit; i++) {
      const next = isFullCircle ? (i + 1) % N : i + 1;
      if ((depressions[i] > 0) !== (depressions[next] > 0)) {
        anchorsSet.add(i);
        anchorsSet.add(next);
      }
    }
  }

  const anchors = Array.from(anchorsSet).sort((a, b) => a - b);
  const maxExamined = N * 16;
  let examined = 0;
  let exceeded = false;
  const umbralSq = 0.75 * 0.75;

  clodSegments:
  for (let a = 0; a < anchors.length - 1; a++) {
    const start = anchors[a];
    const end = anchors[a + 1];
    kept[start % N] = 1;
    kept[end % N] = 1;
    const stack = [start, end];
    while (stack.length) {
      const segEnd = stack.pop();
      const segStart = stack.pop();
      if (segEnd - segStart < 2) continue;

      const sIdx = segStart % N;
      const eIdx = segEnd % N;
      let maxDist = umbralSq;
      let maxIdx = -1;
      for (let p = segStart + 1; p < segEnd; p++) {
        examined++;
        if (examined > maxExamined) {
          exceeded = true;
          break;
        }
        const pIdx = p % N;
        const d = _distanciaPuntoSegmentoSq(
          coordX[pIdx], coordY[pIdx],
          coordX[sIdx], coordY[sIdx],
          coordX[eIdx], coordY[eIdx]
        );
        if (d > maxDist) {
          maxDist = d;
          maxIdx = p;
        }
      }

      if (exceeded) {
        kept.fill(1);
        break clodSegments;
      }
      if (maxIdx !== -1) {
        kept[maxIdx % N] = 1;
        stack.push(segStart, maxIdx, maxIdx, segEnd);
      }
    }
  }

  let total = 0;
  for (let i = 0; i < N; i++) {
    if (kept[i]) total++;
  }
  const indices = new Uint32Array(total);
  let cursor = 0;
  for (let i = 0; i < N; i++) {
    if (kept[i]) {
      indices[cursor++] = i;
    }
  }
  return indices;
}

function _getBodyTerrainFormula(b) {
  const TD = b?.data?.TERRAIN_DATA;
  if (!TD) return null;
  const tfd = TD.terrainFormulaDifficulties;
  const formula = (tfd && (tfd[viewDiffKey] || tfd[viewDifficulty] || tfd['Normal'] || tfd['normal'])) || TD.terrainFormula;
  return (formula && formula.length) ? formula : null;
}

function _getBodyTerrainFlatZones(b) {
  const TD = b?.data?.TERRAIN_DATA;
  if (!TD) return [];
  const fzd = TD.flatZonesDifficulties;
  return (fzd && (fzd[viewDiffKey] || fzd['Normal'])) || TD.flatZones || [];
}

function _getBodyTerrainSignature(b, radius_m, formula, flatZones) {
  const TD = b.data.TERRAIN_DATA;
  const WD = b.data.WATER_DATA;
  const maskTex = WD?.oceanMaskTexture || '';
  const maskReady = (WD?.lowerTerrain && maskTex && maskTex !== 'None' &&
    typeof textureCache !== 'undefined' && textureCache[maskTex]?.complete &&
    textureCache[maskTex]?.naturalWidth > 0) ? 1 : 0;
  const fzKey = (flatZones && flatZones.length)
    ? flatZones.map(fz => `${fz.angle ?? 0}:${fz.width ?? 0}:${fz.transition ?? 0}:${fz.height ?? 0}`).join(',')
    : '';
  const wKey = WD
    ? `${WD.lowerTerrain ? 1 : 0}|${maskTex}|${maskReady}|${WD.oceanDepth ?? 3000}|${TD.TERRAIN_TEXTURE_DATA?.planetTextureRotation ?? 0}|${TD.TERRAIN_TEXTURE_DATA?.planetTextureCutout ?? 1}`
    : 'nw';
  return `${radius_m.toFixed(2)}|${viewDiffKey}|${formula.join('§')}|${fzKey}|${wKey}`;
}

function _evalTerrainSlice(b, TD, formula, flatZones, radius_m, sampleCount, thetaStart, thetaSpan, isFullCircle) {
  const TWO_PI = Math.PI * 2;
  const divisor = isFullCircle ? sampleCount : Math.max(1, sampleCount - 1);
  const angles = new Float64Array(sampleCount);
  const anglesNorm = new Float64Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const th = thetaStart + (i / divisor) * thetaSpan;
    angles[i] = th;
    anglesNorm[i] = ((th % TWO_PI) + TWO_PI) % TWO_PI;
  }

  const heights = _evalTerrainFormula(formula, anglesNorm, radius_m);
  if (!heights) return null;

  const depressions = new Float64Array(sampleCount);
  _applyWaterDepressionIfNeeded(b, TD, heights, angles, depressions);
  _applyFlatZones(heights, angles, flatZones, radius_m, depressions);
  return { heights, depressions };
}

function _ensureTerrainProfile(bodyName, b, sig, formula, flatZones, radius_m, baseTarget, clodPxPerM, hasWater) {
  const TWO_PI = Math.PI * 2;
  const existing = _terrainProfileCache[bodyName];
  if (existing && existing.sig === sig && existing.muestras >= baseTarget) {
    if (!existing.clodCache || Math.abs(clodPxPerM / existing.clodCache.pxPerM - 1) > 0.12) {
      existing.clodCache = {
        pxPerM: clodPxPerM,
        indices: _calcTerrainCLODIndices(
          existing.heights,
          existing.depressions,
          hasWater,
          radius_m,
          0,
          TWO_PI,
          true,
          clodPxPerM
        ),
      };
    }
    return existing;
  }

  const evalTarget = Math.max(baseTarget, (existing && existing.sig === sig) ? existing.muestras : 16);
  const slice = _evalTerrainSlice(b, b.data.TERRAIN_DATA, formula, flatZones, radius_m, evalTarget, 0, TWO_PI, true);
  if (!slice) {
    // Async heightmap still loading — reuse existing same-signature profile if available
    return (existing && existing.sig === sig) ? existing : null;
  }

  let minH_raw = Infinity, maxH_raw = -Infinity;
  const heights = slice.heights;
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    if (h < minH_raw) minH_raw = h;
    if (h > maxH_raw) maxH_raw = h;
  }
  if (!Number.isFinite(minH_raw)) minH_raw = 0;
  if (!Number.isFinite(maxH_raw)) maxH_raw = 0;
  if (hasWater) {
    minH_raw = Math.min(0, minH_raw);
    maxH_raw = Math.max(0, maxH_raw);
  }

  const clodIndices = _calcTerrainCLODIndices(
    heights,
    slice.depressions,
    hasWater,
    radius_m,
    0,
    TWO_PI,
    true,
    clodPxPerM
  );

  const prof = {
    sig,
    muestras: evalTarget,
    heights,
    depressions: slice.depressions,
    minH_raw,
    maxH_raw,
    clodCache: { pxPerM: clodPxPerM, indices: clodIndices },
  };
  _terrainProfileCache[bodyName] = prof;
  return prof;
}

function _arcCacheCoversVisible(arcCache, visStart, visEnd, sig, arcTarget, targetRes) {
  if (!arcCache || arcCache.sig !== sig) return false;
  const TWO_PI = Math.PI * 2;
  const midCache = arcCache.thetaStart + arcCache.thetaSpan * 0.5;
  const midVis = (visStart + visEnd) * 0.5;
  const shift = Math.round((midCache - midVis) / TWO_PI) * TWO_PI;
  const vStart = visStart + shift;
  const vEnd = visEnd + shift;
  if (vStart < arcCache.thetaStart || vEnd > arcCache.thetaEnd) return false;
  const cacheRes = arcCache.thetaSpan / Math.max(1, arcCache.muestras - 1);
  if (cacheRes > targetRes * 1.55) return false;
  if (arcCache.muestras < arcTarget * 0.65 && arcCache.muestras < _TERRAIN_PROFILE_MAX_SAMPLES) return false;
  return true;
}

function _extractVisibleArcFromProfile(profile, indices, visStart, visSpan) {
  const TWO_PI = Math.PI * 2;
  const total = profile.heights.length;
  const m = indices.length;
  const s = ((visStart % TWO_PI) + TWO_PI) % TWO_PI;
  const e = s + visSpan;
  const paso = TWO_PI / total;
  const res = [];

  function findFirstGE(targetAng) {
    let lo = 0, hi = m;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (indices[mid] * paso < targetAng) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  if (e <= TWO_PI) {
    const iStart = findFirstGE(s);
    let iEnd = findFirstGE(e);
    if (iEnd >= m) iEnd = m - 1;
    const prevPos = (iStart - 1 + m) % m;
    const prevAng = indices[prevPos] * paso - (iStart === 0 ? TWO_PI : 0);
    res.push({ angulo: prevAng, idx: indices[prevPos] });
    for (let k = iStart; k <= iEnd; k++) {
      res.push({ angulo: indices[k] * paso, idx: indices[k] });
    }
    const nextPos = iEnd + 1;
    if (nextPos < m) {
      res.push({ angulo: indices[nextPos] * paso, idx: indices[nextPos] });
    } else {
      res.push({ angulo: indices[0] * paso + TWO_PI, idx: indices[0] });
    }
  } else {
    const eWrap = e - TWO_PI;
    const iStart = findFirstGE(s);
    let iEnd = findFirstGE(eWrap);
    if (iEnd >= m) iEnd = m - 1;
    const prevPos = (iStart - 1 + m) % m;
    const prevAng = indices[prevPos] * paso - (iStart === 0 ? TWO_PI : 0);
    res.push({ angulo: prevAng, idx: indices[prevPos] });
    for (let k = iStart; k < m; k++) {
      res.push({ angulo: indices[k] * paso, idx: indices[k] });
    }
    for (let k = 0; k <= iEnd; k++) {
      res.push({ angulo: indices[k] * paso + TWO_PI, idx: indices[k] });
    }
    const nextPos = (iEnd + 1) % m;
    const nextAng = indices[nextPos] * paso + (iEnd + 1 < m ? TWO_PI : TWO_PI * 2);
    res.push({ angulo: nextAng, idx: indices[nextPos] });
  }
  return res;
}

function _extractVerticesFromArcCache(arcCache, visStart, visEnd) {
  const TWO_PI = Math.PI * 2;
  const midArc = arcCache.thetaStart + arcCache.thetaSpan * 0.5;
  const midVis = (visStart + visEnd) * 0.5;
  const shift = Math.round((midArc - midVis) / TWO_PI) * TWO_PI;
  const vStart = visStart + shift;
  const vEnd = visEnd + shift;
  if (vStart < arcCache.thetaStart || vEnd > arcCache.thetaEnd) return null;

  const indices = arcCache.clodIndices;
  const n = arcCache.heights.length;
  const m = indices.length;
  const denom = Math.max(1, n - 1);
  const stepAng = arcCache.thetaSpan / denom;

  let lo = 0, hi = m;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arcCache.thetaStart + indices[mid] * stepAng < vStart) lo = mid + 1;
    else hi = mid;
  }
  const iStart = Math.max(0, lo - 1);

  lo = iStart;
  hi = m;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arcCache.thetaStart + indices[mid] * stepAng <= vEnd) lo = mid + 1;
    else hi = mid;
  }
  const iEnd = Math.min(m - 1, lo);

  return { iStart, iEnd, stepAng, indices };
}

function _closeTerrainArcPolygon(path, sp, physR_px, angStart, rStart, angEnd, rEnd, vpW, vpH) {
  if (physR_px <= 100000) {
    path.lineTo(sp.x, sp.y);
    path.closePath();
    return;
  }
  const inwardDist = Math.min(physR_px * 0.9, Math.hypot(vpW, vpH) * 2 + 400);
  const rFinIn = Math.max(0, rEnd - inwardDist);
  const rIniIn = Math.max(0, rStart - inwardDist);
  path.lineTo(sp.x + Math.cos(angEnd) * rFinIn, sp.y - Math.sin(angEnd) * rFinIn);
  path.lineTo(sp.x + Math.cos(angStart) * rIniIn, sp.y - Math.sin(angStart) * rIniIn);
  path.closePath();
}

function _prepareFrameTerrain(bodyName, b, sp, dispR_px, radius_m, detailMult, vpW, vpH) {
  const TD = b?.data?.TERRAIN_DATA;
  const formula = _getBodyTerrainFormula(b);
  if (!TD || !formula) return null;

  const TWO_PI = Math.PI * 2;
  const flatZones = _getBodyTerrainFlatZones(b);
  const hasWater = !!(b.data.WATER_DATA);
  const pxPerM = Math.max(1e-12, dispR_px / Math.max(1, radius_m));
  const muestrasFull = _calcTerrainSampleCount(dispR_px, detailMult);
  const baseTarget = Math.min(_TERRAIN_PROFILE_MAX_SAMPLES, Math.max(16, muestrasFull));
  const sig = _getBodyTerrainSignature(b, radius_m, formula, flatZones);

  const profile = _ensureTerrainProfile(bodyName, b, sig, formula, flatZones, radius_m, baseTarget, pxPerM, hasWater);
  let rMinPx, rMaxPx;
  if (profile) {
    rMinPx = Math.max(0, radius_m + profile.minH_raw) * pxPerM;
    rMaxPx = Math.max(dispR_px, (radius_m + profile.maxH_raw) * pxPerM);
  } else {
    const bnd = _getTerrainHeightBounds(bodyName, b, radius_m);
    rMinPx = Math.max(0, radius_m + bnd.minH) * pxPerM;
    rMaxPx = Math.max(dispR_px, (radius_m + bnd.maxH) * pxPerM);
  }

  const arcVis = _calcVisiblePlanetArc(sp.x, sp.y, rMinPx, rMaxPx, vpW, vpH);
  if (!arcVis.visible) {
    return {
      offscreen: true,
      interiorSolid: false,
      arcVis,
      path: null,
      maxRpx: rMaxPx,
      profile,
      arcCache: null,
      sampleData: null,
    };
  }
  if (arcVis.interiorSolid) {
    return {
      offscreen: false,
      interiorSolid: true,
      arcVis,
      path: null,
      maxRpx: rMaxPx,
      profile,
      arcCache: null,
      sampleData: null,
    };
  }

  let arcCache = _terrainArcCache[bodyName] || null;
  if (muestrasFull > _TERRAIN_PROFILE_MAX_SAMPLES && !arcVis.fullCircle) {
    const visSpan = arcVis.thetaSpan;
    const margin = Math.min(Math.PI * 0.25, Math.max(visSpan * 0.5, 1e-5));
    const bufStart = arcVis.thetaStart - margin;
    const bufEnd = arcVis.thetaEnd + margin;
    const bufSpan = bufEnd - bufStart;
    if (bufSpan < Math.PI * 1.85) {
      const arcByScreen = Math.ceil(bufSpan * dispR_px * 1.5 * Math.max(0.05, detailMult));
      const arcTarget = Math.max(64, Math.min(_TERRAIN_PROFILE_MAX_SAMPLES, arcByScreen));
      const targetRes = bufSpan / Math.max(1, arcTarget - 1);
      if (!_arcCacheCoversVisible(arcCache, arcVis.thetaStart, arcVis.thetaEnd, sig, arcTarget, targetRes)) {
        const sliceRes = _evalTerrainSlice(b, TD, formula, flatZones, radius_m, arcTarget, bufStart, bufSpan, false);
        if (sliceRes) {
          const clodIndices = _calcTerrainCLODIndices(
            sliceRes.heights,
            sliceRes.depressions,
            hasWater,
            radius_m,
            bufStart,
            bufSpan,
            false,
            pxPerM
          );
          arcCache = {
            sig,
            thetaStart: bufStart,
            thetaEnd: bufEnd,
            thetaSpan: bufSpan,
            muestras: arcTarget,
            heights: sliceRes.heights,
            depressions: sliceRes.depressions,
            clodIndices,
            clodPxPerM: pxPerM,
          };
          _terrainArcCache[bodyName] = arcCache;
        }
      }
    }
  } else {
    arcCache = null;
  }

  if (!arcVis.fullCircle && arcCache && arcCache.sig === sig && arcCache.heights.length > 1) {
    if (!arcCache.clodIndices?.length || Math.abs(pxPerM / arcCache.clodPxPerM - 1) > 0.12) {
      arcCache.clodIndices = _calcTerrainCLODIndices(
        arcCache.heights,
        arcCache.depressions,
        hasWater,
        radius_m,
        arcCache.thetaStart,
        arcCache.thetaSpan,
        false,
        pxPerM
      );
      arcCache.clodPxPerM = pxPerM;
    }

    const rango = _extractVerticesFromArcCache(arcCache, arcVis.thetaStart, arcVis.thetaEnd);
    if (rango && rango.iEnd > rango.iStart) {
      const { iStart, iEnd, stepAng, indices } = rango;
      const heights = arcCache.heights;
      const path = new Path2D();
      path._isScreenSpace = true;
      let ang0 = 0, r0 = 0, angLast = 0, rLast = 0, maxVertexRpx = dispR_px;
      for (let k = iStart; k <= iEnd; k++) {
        const idx = indices[k];
        const ang = arcCache.thetaStart + idx * stepAng;
        const rad = Math.max(0, radius_m + heights[idx]) * pxPerM;
        if (rad > maxVertexRpx) maxVertexRpx = rad;
        const x = sp.x + Math.cos(ang) * rad;
        const y = sp.y - Math.sin(ang) * rad;
        if (k === iStart) {
          ang0 = ang;
          r0 = rad;
          path.moveTo(x, y);
        } else {
          path.lineTo(x, y);
        }
        if (k === iEnd) {
          angLast = ang;
          rLast = rad;
        }
      }
      _closeTerrainArcPolygon(path, sp, dispR_px, ang0, r0, angLast, rLast, vpW, vpH);
      return {
        offscreen: false,
        interiorSolid: false,
        arcVis,
        path,
        maxRpx: maxVertexRpx,
        profile,
        arcCache,
        sampleData: {
          heights: arcCache.heights,
          depressions: arcCache.depressions,
          N: arcCache.heights.length,
          arcCulled: true,
          arcStart: arcCache.thetaStart,
          arcEnd: arcCache.thetaEnd,
        },
      };
    }
  }

  if (profile && profile.heights.length > 1) {
    const clodIndices = profile.clodCache.indices;
    const heights = profile.heights;
    const sampleData = {
      heights,
      depressions: profile.depressions,
      N: profile.muestras,
      arcCulled: false,
    };

    if (!arcVis.fullCircle && clodIndices.length > 2) {
      const slice = _extractVisibleArcFromProfile(profile, clodIndices, arcVis.thetaStart, arcVis.thetaSpan);
      if (slice.length >= 2) {
        const path = new Path2D();
        path._isScreenSpace = true;
        let r0 = 0, rLast = 0, maxVertexRpx = dispR_px;
        for (let k = 0; k < slice.length; k++) {
          const item = slice[k];
          const rad = Math.max(0, radius_m + heights[item.idx]) * pxPerM;
          if (rad > maxVertexRpx) maxVertexRpx = rad;
          const x = sp.x + Math.cos(item.angulo) * rad;
          const y = sp.y - Math.sin(item.angulo) * rad;
          if (k === 0) {
            r0 = rad;
            path.moveTo(x, y);
          } else {
            path.lineTo(x, y);
          }
          if (k === slice.length - 1) rLast = rad;
        }
        _closeTerrainArcPolygon(
          path,
          sp,
          dispR_px,
          slice[0].angulo,
          r0,
          slice[slice.length - 1].angulo,
          rLast,
          vpW,
          vpH
        );
        return {
          offscreen: false,
          interiorSolid: false,
          arcVis,
          path,
          maxRpx: maxVertexRpx,
          profile,
          arcCache: null,
          sampleData,
        };
      }
    }

    const paso = TWO_PI / heights.length;
    const path = new Path2D();
    path._isScreenSpace = true;
    let maxVertexRpx = dispR_px;
    for (let i = 0; i < clodIndices.length; i++) {
      const idx = clodIndices[i];
      const ang = idx * paso;
      const rad = Math.max(0, radius_m + heights[idx]) * pxPerM;
      if (rad > maxVertexRpx) maxVertexRpx = rad;
      const x = sp.x + Math.cos(ang) * rad;
      const y = sp.y - Math.sin(ang) * rad;
      if (i === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    }
    path.closePath();
    return {
      offscreen: false,
      interiorSolid: false,
      arcVis,
      path,
      maxRpx: maxVertexRpx,
      profile,
      arcCache: null,
      sampleData,
    };
  }

  return null;
}

function _getTerrainHeightBounds(bodyName, b, radius_m) {
  const TD = b.data.TERRAIN_DATA;
  if (!TD) return { minH: 0, maxH: 0 };
  const formula = _getBodyTerrainFormula(b);
  if (!formula) return { minH: 0, maxH: 0 };

  const fHash = formula.join('§');
  const key = `${bodyName}|${radius_m.toFixed(0)}|${viewDiffKey}|${fHash}`;
  if (_maxTerrainHeightCache[key] != null) return _maxTerrainHeightCache[key];

  const N = 1001;
  const angles = new Float64Array(N);
  for (let i = 0; i < N; i++) angles[i] = (Math.PI / 500) * i;
  const heights = _evalTerrainFormula(formula, angles, radius_m);
  if (!heights) return { minH: 0, maxH: 0 };

  const depressions = new Float64Array(N);
  _applyWaterDepressionIfNeeded(b, TD, heights, angles, depressions);
  _applyFlatZones(heights, angles, _getBodyTerrainFlatZones(b), radius_m, depressions);

  let maxH = 0, minH = 0;
  for (let i = 0; i < N; i++) {
    if (heights[i] > maxH) maxH = heights[i];
    if (heights[i] < minH) minH = heights[i];
  }
  const result = { minH: minH - 200, maxH: maxH + 200 };

  const keys = Object.keys(_maxTerrainHeightCache);
  if (keys.length >= 100) delete _maxTerrainHeightCache[keys[0]];
  _maxTerrainHeightCache[key] = result;
  return result;
}

function _getMaxTerrainHeight(bodyName, b, radius_m) {
  return _getTerrainHeightBounds(bodyName, b, radius_m).maxH;
}

function _getUnitTerrainPath(bodyName, result, N, radius_m) {
  const arcKey = result.arcCulled ? `a${Math.round(result.arcStart / 0.002)}_${Math.round(result.arcEnd / 0.002)}` : 'full';
  const key = `${bodyName}|${N}|${radius_m.toFixed(0)}|${arcKey}`;
  let path = _terrainClipCache[key];
  if (!path) {
    path = new Path2D();
    _buildTerrainPathUnit(path, result, radius_m);
    const keys = Object.keys(_terrainClipCache);
    if (keys.length >= 300) delete _terrainClipCache[keys[0]];
    _terrainClipCache[key] = path;
  }
  return path;
}

function invalidateTerrainCache(bodyName) {
  const all = bodyName === '*';
  const prefix = bodyName + '|';
  for (const k of Object.keys(_terrainSampleCache)) {
    if (all || k.startsWith(prefix)) delete _terrainSampleCache[k];
  }
  for (const k of Object.keys(_terrainClipCache)) {
    if (all || k.startsWith(prefix)) delete _terrainClipCache[k];
  }
  for (const k of Object.keys(_maxTerrainHeightCache)) {
    if (all || k.startsWith(prefix)) delete _maxTerrainHeightCache[k];
  }
  if (all) {
    for (const k of Object.keys(_terrainProfileCache)) delete _terrainProfileCache[k];
    for (const k of Object.keys(_terrainArcCache)) delete _terrainArcCache[k];
  } else {
    delete _terrainProfileCache[bodyName];
    delete _terrainArcCache[bodyName];
  }
  if (drawTerrainBody._lastSample) {
    if (all) {
      for (const k of Object.keys(drawTerrainBody._lastSample)) delete drawTerrainBody._lastSample[k];
    } else if (drawTerrainBody._lastSample[bodyName]) {
      delete drawTerrainBody._lastSample[bodyName];
    }
  }
}

function _getTerrainSamples(bodyName, b, radius_m, N, arcInfo) {
  const TD = b.data.TERRAIN_DATA;
  if (!TD) return null;

  const formula = _getBodyTerrainFormula(b);
  if (!formula) return null;

  const fHash = formula.join('§');
  const TWO_PI = Math.PI * 2;
  const rawArcStart = arcInfo ? (arcInfo.arcStart ?? arcInfo.thetaStart) : null;
  const rawArcEnd = arcInfo ? (arcInfo.arcEnd ?? arcInfo.thetaEnd) : null;
  const useArcCull = arcInfo && !arcInfo.fullCircle && !arcInfo.offscreen &&
    Number.isFinite(rawArcStart) && Number.isFinite(rawArcEnd) && N > 180;

  if (!useArcCull) {
    const key = `${bodyName}|${radius_m.toFixed(0)}|${viewDiffKey}|${N}|${fHash}`;
    if (_terrainSampleCache[key]) return _terrainSampleCache[key];

    let fallback = null;
    for (const k of Object.keys(_terrainSampleCache)) {
      if (k.startsWith(`${bodyName}|${radius_m.toFixed(0)}|${viewDiffKey}|`) && !k.includes('|arc|')) {
        fallback = _terrainSampleCache[k];
        break;
      }
    }

    const angles = new Float64Array(N);
    for (let i = 0; i < N; i++) angles[i] = (i / N) * TWO_PI;
    const heights = _evalTerrainFormula(formula, angles, radius_m);
    if (!heights) return fallback;

    const depressions = new Float64Array(N);
    _applyWaterDepressionIfNeeded(b, TD, heights, angles, depressions);
    _applyFlatZones(heights, angles, _getBodyTerrainFlatZones(b), radius_m, depressions);

    const result = { heights, depressions, angles, N, arcCulled: false };
    const keys = Object.keys(_terrainSampleCache);
    if (keys.length >= 50) delete _terrainSampleCache[keys[0]];
    _terrainSampleCache[key] = result;
    return result;
  }

  const arcSpanForSnap = Math.max(1e-5, rawArcEnd - rawArcStart);
  const DEG2 = Math.min(TWO_PI / 180, Math.max(TWO_PI / 3600, arcSpanForSnap * 0.02));
  const snapS = Math.floor(rawArcStart / DEG2) * DEG2;
  const snapE = Math.ceil(rawArcEnd / DEG2) * DEG2;

  const arcKey = `${bodyName}|${radius_m.toFixed(0)}|${viewDiffKey}|arc|${N}|${snapS.toFixed(4)}|${snapE.toFixed(4)}|${fHash}`;
  if (_terrainSampleCache[arcKey]) return _terrainSampleCache[arcKey];

  const arcSpan = snapE - snapS;
  const arcVertexCount = Math.max(2, Math.round(N) + 1);
  const angArr = new Float64Array(arcVertexCount);
  const angNorm = new Float64Array(arcVertexCount);
  for (let i = 0; i < arcVertexCount; i++) {
    const a = snapS + (i / (arcVertexCount - 1)) * arcSpan;
    angArr[i] = a;
    angNorm[i] = ((a % TWO_PI) + TWO_PI) % TWO_PI;
  }

  const heights = _evalTerrainFormula(formula, angNorm, radius_m);
  if (!heights) {
    return _getTerrainSamples(bodyName, b, radius_m, 360, null);
  }

  const depressions = new Float64Array(angArr.length);
  _applyWaterDepressionIfNeeded(b, TD, heights, angArr, depressions);
  _applyFlatZones(heights, angArr, _getBodyTerrainFlatZones(b), radius_m, depressions);

  const result = {
    heights,
    depressions,
    angles: angArr,
    N: angArr.length,
    arcCulled: true,
    arcStart: snapS,
    arcEnd: snapE,
    discR_px: null,
  };
  const keys = Object.keys(_terrainSampleCache);
  if (keys.length >= 60) delete _terrainSampleCache[keys[0]];
  _terrainSampleCache[arcKey] = result;
  return result;
}

function _applyWaterDepressionIfNeeded(b, TD, heights, angles, depressionOut) {
  if (!b.data.WATER_DATA?.lowerTerrain) return;
  const WD = b.data.WATER_DATA;
  const maskTex = WD.oceanMaskTexture;
  if (!maskTex || maskTex === 'None') return;
  if (!drawViewport._waterMaskPx) drawViewport._waterMaskPx = {};
  const cacheKey = maskTex + '_px';
  if (!drawViewport._waterMaskPx[cacheKey]) {
    const img = typeof textureCache !== 'undefined' && textureCache[maskTex];
    if (img && img.complete && img.naturalWidth > 0) {
      const SZ = 1024;
      const src = document.createElement('canvas'); src.width = src.height = SZ;
      src.getContext('2d').drawImage(img, 0, 0, SZ, SZ);
      const mc = document.createElement('canvas'); mc.width = mc.height = SZ;
      const mCtx = mc.getContext('2d');
      mCtx.filter = 'blur(3px)';
      mCtx.drawImage(src, 0, 0);
      mCtx.filter = 'none';
      drawViewport._waterMaskPx[cacheKey] = { px: mCtx.getImageData(0,0,SZ,SZ).data, sz: SZ };
    }
  }
  const wmp = drawViewport._waterMaskPx[cacheKey];
  if (wmp) {
    const texRotRad = (TD.TERRAIN_TEXTURE_DATA?.planetTextureRotation ?? 0) * Math.PI / 180;
    const cutout = TD.TERRAIN_TEXTURE_DATA?.planetTextureCutout ?? 1.0;
    _applyWaterDepression(heights, angles, wmp.px, wmp.sz, WD.oceanDepth || 3000, texRotRad, cutout, depressionOut);
  }
}

function _buildTerrainPathUnit(ctx_or_p, result, radius_m) {
  const { heights, angles, arcCulled, arcStart, arcEnd } = result;
  const N = angles.length;

  if (!arcCulled) {
    const r0 = 1 + heights[0] / radius_m;
    ctx_or_p.moveTo(Math.cos(angles[0]) * r0, -Math.sin(angles[0]) * r0);
    for (let i = 1; i < N; i++) {
      const rr = 1 + heights[i] / radius_m;
      ctx_or_p.lineTo(Math.cos(angles[i]) * rr, -Math.sin(angles[i]) * rr);
    }
  } else {
    if (N === 0) {
      ctx_or_p.arc(0, 0, 1, 0, Math.PI * 2);
      return;
    }
    const r0 = 1 + heights[0] / radius_m;
    ctx_or_p.moveTo(Math.cos(angles[0]) * r0, -Math.sin(angles[0]) * r0);
    for (let i = 1; i < N; i++) {
      const rr = 1 + heights[i] / radius_m;
      ctx_or_p.lineTo(Math.cos(angles[i]) * rr, -Math.sin(angles[i]) * rr);
    }
    ctx_or_p.arc(0, 0, 1, -arcEnd, -arcStart, true);
  }
}

function drawTerrainBody(ctx, b, bodyName, sp, dispR_px, radius_m, mapColor, frameTerr, texImg) {
  if (!b.data.TERRAIN_DATA || !frameTerr) return false;
  if (frameTerr.offscreen) return true;

  bodyTerrainPeakPx[bodyName] = frameTerr.maxRpx || dispR_px;

  const hasTex = !!(texImg && texImg.complete && texImg.naturalWidth > 0 && radius_m >= 15000);
  if (hasTex) {
    if (!texImg._edgeDisk) {
      const tw = texImg.naturalWidth, th = texImg.naturalHeight;
      const ec = document.createElement('canvas');
      ec.width = tw; ec.height = th;
      ec.getContext('2d').drawImage(texImg, 0, 0);
      const px = ec.getContext('2d').getImageData(0, 0, tw, th).data;

      const bandH    = Math.max(2, Math.round(th * 0.10));
      const startRow = Math.floor((th - bandH) / 2);
      const endRow   = startRow + bandH;

      const colR = new Float32Array(tw);
      const colG = new Float32Array(tw);
      const colB = new Float32Array(tw);
      for (let row = startRow; row < endRow; row++) {
        for (let col = 0; col < tw; col++) {
          const i = (row * tw + col) * 4;
          colR[col] += px[i];
          colG[col] += px[i+1];
          colB[col] += px[i+2];
        }
      }
      let sumR = 0, sumG = 0, sumB = 0;
      for (let col = 0; col < tw; col++) {
        colR[col] /= bandH; colG[col] /= bandH; colB[col] /= bandH;
        sumR += colR[col]; sumG += colG[col]; sumB += colB[col];
      }
      const meanR = sumR / tw, meanG = sumG / tw, meanB = sumB / tw;
      texImg._edgeDisk = { colR, colG, colB, meanR, meanG, meanB, tw };
    }

    const { colR, colG, colB, meanR, meanG, meanB, tw } = texImg._edgeDisk;
    const SZ = 128;
    if (!texImg._edgePat) {
      const pc = document.createElement('canvas');
      pc.width = SZ; pc.height = SZ;
      const pctx = pc.getContext('2d');
      const imgData = pctx.createImageData(SZ, SZ);
      const d = imgData.data;
      const cx = SZ / 2, cy = SZ / 2;
      for (let py = 0; py < SZ; py++) {
        for (let px2 = 0; px2 < SZ; px2++) {
          const dx = px2 - cx, dy = py - cy;
          const dist = Math.sqrt(dx*dx + dy*dy);
          const maxR = cx;
          if (dist > maxR) {
            const i4 = (py*SZ+px2)*4;
            d[i4]=Math.round(meanR); d[i4+1]=Math.round(meanG); d[i4+2]=Math.round(meanB); d[i4+3]=255;
            continue;
          }
          const angle = (Math.atan2(-dy, dx) / (Math.PI*2) + 1) % 1;
          const col   = Math.round(angle * (tw - 1));
          const frac  = dist / maxR;
          const er = colR[col], eg = colG[col], eb = colB[col];
          const i4 = (py * SZ + px2) * 4;
          d[i4]   = Math.round(meanR + (er - meanR) * frac);
          d[i4+1] = Math.round(meanG + (eg - meanG) * frac);
          d[i4+2] = Math.round(meanB + (eb - meanB) * frac);
          d[i4+3] = 255;
        }
      }
      pctx.putImageData(imgData, 0, 0);
      texImg._edgePat = pc;
    }
  }

  const _vw2 = ctx.canvas.width, _vh2 = ctx.canvas.height;
  if (frameTerr.interiorSolid) {
    if (hasTex && texImg._edgeDisk) {
      const { meanR, meanG, meanB } = texImg._edgeDisk;
      ctx.fillStyle = `rgb(${Math.round(meanR)},${Math.round(meanG)},${Math.round(meanB)})`;
    } else {
      const [mr, mg, mb] = _safeMapRGB(mapColor, 100, 100, 120);
      ctx.fillStyle = `rgb(${mr},${mg},${mb})`;
    }
    ctx.fillRect(0, 0, _vw2, _vh2);
    return true;
  }

  const _terrPath = frameTerr.path;
  if (!_terrPath) return false;

  if (hasTex) {
    const _diagPx2 = Math.sqrt(_vw2 * _vw2 + _vh2 * _vh2);
    if (dispR_px <= _diagPx2 * 4 || !_circleCoversVP(sp, dispR_px, _vw2, _vh2, _diagPx2)) {
      const fullL = sp.x - dispR_px, fullT = sp.y - dispR_px, fullS = dispR_px * 2;
      const dstX = Math.max(0, fullL), dstY = Math.max(0, fullT);
      const dstR = Math.min(_vw2, fullL + fullS);
      const dstB = Math.min(_vh2, fullT + fullS);
      const dstW = dstR - dstX, dstH = dstB - dstY;
      if (dstW > 0 && dstH > 0) {
        const SZ = texImg._edgePat.width;
        const scale = SZ / fullS;
        const srcX = (dstX - fullL) * scale, srcY = (dstY - fullT) * scale;
        const srcW = dstW * scale,            srcH = dstH * scale;
        ctx.save();
        _applyTerrainClip(ctx, _terrPath, sp, dispR_px);
        ctx.drawImage(texImg._edgePat, srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH);
        ctx.restore();
      }
    }
  } else {
    const [mr, mg, mb] = _safeMapRGB(mapColor, 100, 100, 120);
    ctx.save();
    ctx.fillStyle = `rgb(${mr},${mg},${mb})`;
    ctx.fill(_terrPath);
    ctx.restore();
  }

  return true;
}

function _terrainClipPath(b, bodyName, sp, physR_px, radius_m, N, arcInfo) {
  if (!b.data.TERRAIN_DATA) return null;
  if (!N) N = physR_px < 10 ? 90 : physR_px < 40 ? 180 : 360;

  let result = _getTerrainSamples(bodyName, b, radius_m, N, arcInfo);
  if (!result) {
    result = _getTerrainSamples(bodyName, b, radius_m, 360, null);
    if (!result) {
      for (const fallN of [720, 180, 90]) {
        result = _getTerrainSamples(bodyName, b, radius_m, fallN, null);
        if (result) break;
      }
    }
  }
  if (!result) return null;
  return _getUnitTerrainPath(bodyName, result, result.N, radius_m);
}

function _applyTerrainClip(ctx, path, sp, physR_px) {
  if (path && path._isScreenSpace) {
    ctx.clip(path);
    return;
  }
  ctx.translate(sp.x, sp.y);
  ctx.scale(physR_px, physR_px);
  ctx.clip(path);
  ctx.scale(1 / physR_px, 1 / physR_px);
  ctx.translate(-sp.x, -sp.y);
}