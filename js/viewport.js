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
function getBodyIconRadius(b){
  if(!b) return 4 * iconScale;
  const base = b.preset === 'barycentre' ? 4
    : b.isCenter ? 18
    : b.preset === 'star' ? 14
    : b.preset === 'blackhole' ? 12
    : (b.preset === 'gasgiant' || b.preset === 'ringedgiant') ? 10
    : (b.preset === 'planet' || b.preset === 'marslike' || b.preset === 'mercurylike') ? 7
    : b.preset === 'moon' ? 5
    : 4;
  return base * iconScale;
}
let bodyWorldPos = {};  // populated each drawViewport(); read by zoomToBody()
let viewDifficulty = 'normal'; // 'normal' | 'hard' | 'realistic'
// Data files use Title Case keys ('Normal','Hard','Realistic') — compute once on change
let viewDiffKey = 'Normal'; // Title-case version used for smaDifficultyScale / radiusDifficultyScale lookups
let dragging = false, dragSX, dragSY;
let _imgConsumedDown = false; // true when imgMouseDown consumed the last mousedown — suppresses the click handler
const BODY_PX = { star:28, planet:16, gasgiant:22, ringedgiant:22, marslike:14, mercurylike:12, moon:11, asteroid:7, blackhole:18, barycentre:5 };

// ── Map View & Mobile 4-Corner Selection State ──
let mapViewMode = false;
let mobileSelectedBody = null;
let mobileSelectedLandmark = null; // { body, idx } | null

function toggleMapView(force){
  const next = (typeof force === 'boolean') ? force : !mapViewMode;
  if(next === mapViewMode && typeof force === 'boolean') return mapViewMode;
  mapViewMode = next;
  const sNew = document.getElementById('s-new');
  if(sNew) sNew.classList.toggle('map-view-active', mapViewMode);
  const btn = document.getElementById('btn-map-view-mobile');
  if(btn){
    btn.classList.toggle('active', mapViewMode);
    btn.setAttribute('aria-pressed', mapViewMode ? 'true' : 'false');
  }
  if(!mapViewMode){
    if(vp) vp.style.cursor = '';
  }
  if(typeof window._bgMarkDirty === 'function') window._bgMarkDirty();
  if(typeof SFX !== 'undefined' && typeof SFX.click === 'function') SFX.click();
  if(typeof drawViewport === 'function') drawViewport();
  return mapViewMode;
}
window.toggleMapView = toggleMapView;

function clearMobileSelection(opts){
  const had = !!(mobileSelectedBody || mobileSelectedLandmark);
  mobileSelectedBody = null;
  mobileSelectedLandmark = null;
  const el = document.getElementById('body-sel-actions');
  if(el) el.hidden = true;
  if(had && (!opts || opts.redraw !== false) && typeof drawViewport === 'function') drawViewport();
}
window.clearMobileSelection = clearMobileSelection;

function _parseCssHexOrRgb(str){
  if(!str) return [170, 170, 170];
  if(!_parseCssHexOrRgb._cache) _parseCssHexOrRgb._cache = {};
  if(_parseCssHexOrRgb._cache[str]) return _parseCssHexOrRgb._cache[str];
  const s = String(str).trim();
  if(/^#[0-9a-fA-F]{6}$/.test(s)){
    const rgb = [parseInt(s.slice(1,3),16), parseInt(s.slice(3,5),16), parseInt(s.slice(5,7),16)];
    _parseCssHexOrRgb._cache[str] = rgb;
    return rgb;
  }
  if(/^#[0-9a-fA-F]{3}$/.test(s)){
    const rgb = [parseInt(s[1]+s[1],16), parseInt(s[2]+s[2],16), parseInt(s[3]+s[3],16)];
    _parseCssHexOrRgb._cache[str] = rgb;
    return rgb;
  }
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const cx = c.getContext('2d');
  cx.fillStyle = s; cx.fillRect(0,0,1,1);
  const d = cx.getImageData(0,0,1,1).data;
  const rgb = [d[0], d[1], d[2]];
  _parseCssHexOrRgb._cache[str] = rgb;
  return rgb;
}

function _mapChanNum(v){
  if(typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if(typeof v === 'string' && v.trim() !== ''){
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function _getBodyMapColorRGBA(b){
  const mc = b?.data?.BASE_DATA?.mapColor;
  if(!mc || typeof mc !== 'object') return [0, 0, 0, 0];
  const r  = Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.r) * 255)));
  const g  = Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.g) * 255)));
  const bl = Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.b) * 255)));
  const a  = Math.max(0, Math.min(1, _mapChanNum(mc.a)));
  return [r, g, bl, a];
}

function _getRingMapColorRGBA(RD){
  const mc = RD?.mapColor;
  if(!mc) return [0, 0, 0, 0];
  if(typeof mc === 'string'){
    const s = mc.trim();
    if(s.startsWith('#') && (s.length === 7 || s.length === 9)){
      const r = parseInt(s.slice(1, 3), 16) || 0;
      const g = parseInt(s.slice(3, 5), 16) || 0;
      const b = parseInt(s.slice(5, 7), 16) || 0;
      const a = s.length === 9 ? ((parseInt(s.slice(7, 9), 16) || 0) / 255) : 0;
      return [r, g, b, a];
    }
  }
  if(typeof mc !== 'object') return [0, 0, 0, 0];
  const r  = Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.r) * 255)));
  const g  = Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.g) * 255)));
  const bl = Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.b) * 255)));
  const a  = Math.max(0, Math.min(1, _mapChanNum(mc.a)));
  return [r, g, bl, a];
}

// Screen-safe Map View annulus renderer: draws an exact ring between inner_px
// and outer_px using evenodd winding with explicit moveTo separation at small/medium
// radii, and screen-local arc tessellation when zoomed far in (R > 25000px) so
// Chromium/Skia never collapses or drops large-radius rings.
function _drawMapViewAnnulus(ctx, cx, cy, inner_px, outer_px, fillStyle, W, H, diagPx){
  if(!Number.isFinite(cx) || !Number.isFinite(cy) ||
     !Number.isFinite(inner_px) || !Number.isFinite(outer_px) ||
     inner_px < 0 || outer_px <= inner_px || outer_px <= 0.25){
    return;
  }
  const nearX = cx < 0 ? 0 : (cx > W ? W : cx);
  const nearY = cy < 0 ? 0 : (cy > H ? H : cy);
  const minDist = Math.hypot(nearX - cx, nearY - cy);
  if(minDist > outer_px + 2) return;

  const d00 = Math.hypot(-cx, -cy);
  const d10 = Math.hypot(W - cx, -cy);
  const d11 = Math.hypot(W - cx, H - cy);
  const d01 = Math.hypot(-cx, H - cy);
  const maxDist = Math.max(d00, d10, d11, d01);
  if(inner_px > 0 && maxDist <= inner_px - 2) return;

  if(maxDist <= outer_px - 2 && (inner_px <= 0 || minDist >= inner_px + 2)){
    ctx.fillStyle = fillStyle;
    ctx.fillRect(0, 0, W, H);
    return;
  }

  const MAX_ARC_R = 25000;
  ctx.fillStyle = fillStyle;

  if(outer_px <= MAX_ARC_R){
    ctx.beginPath();
    ctx.arc(cx, cy, outer_px, 0, Math.PI * 2);
    if(inner_px > 0){
      ctx.moveTo(cx + inner_px, cy);
      ctx.arc(cx, cy, inner_px, 0, Math.PI * 2, true);
    }
    ctx.fill('evenodd');
    return;
  }

  if(maxDist <= outer_px - 2 && inner_px > 0){
    if(inner_px <= MAX_ARC_R){
      ctx.beginPath();
      ctx.rect(-2, -2, W + 4, H + 4);
      ctx.moveTo(cx + inner_px, cy);
      ctx.arc(cx, cy, inner_px, 0, Math.PI * 2, true);
      ctx.fill('evenodd');
      return;
    }
    const innerArc = _calcVisiblePlanetArc(cx, cy, inner_px, inner_px, W, H);
    if(innerArc.visible && !innerArc.offscreen && !innerArc.fullCircle && !innerArc.interiorSolid){
      const midA = innerArc.thetaStart + innerArc.thetaSpan * 0.5;
      const backX = -Math.cos(midA) * (diagPx * 2.5);
      const backY =  Math.sin(midA) * (diagPx * 2.5);
      const segs = 128;
      const p0x = cx + Math.cos(innerArc.thetaStart) * inner_px;
      const p0y = cy - Math.sin(innerArc.thetaStart) * inner_px;
      const p1x = cx + Math.cos(innerArc.thetaEnd) * inner_px;
      const p1y = cy - Math.sin(innerArc.thetaEnd) * inner_px;
      ctx.beginPath();
      ctx.rect(-2, -2, W + 4, H + 4);
      ctx.moveTo(p0x + backX, p0y + backY);
      for(let i = 0; i <= segs; i++){
        const a = innerArc.thetaStart + (i / segs) * innerArc.thetaSpan;
        ctx.lineTo(cx + Math.cos(a) * inner_px, cy - Math.sin(a) * inner_px);
      }
      ctx.lineTo(p1x + backX, p1y + backY);
      ctx.closePath();
      ctx.fill('evenodd');
      return;
    }
  }

  const bandArc = _calcVisiblePlanetArc(cx, cy, inner_px, outer_px, W, H);
  if(!bandArc.visible || bandArc.offscreen || bandArc.interiorSolid) return;
  const segs = 128;
  const backR = (inner_px > 0 && (outer_px - inner_px) <= diagPx * 3)
    ? inner_px
    : Math.max(0, outer_px - diagPx * 3);
  ctx.beginPath();
  for(let i = 0; i <= segs; i++){
    const a = bandArc.thetaStart + (i / segs) * bandArc.thetaSpan;
    const x = cx + Math.cos(a) * outer_px;
    const y = cy - Math.sin(a) * outer_px;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  for(let i = segs; i >= 0; i--){
    const a = bandArc.thetaStart + (i / segs) * bandArc.thetaSpan;
    ctx.lineTo(cx + Math.cos(a) * backR, cy - Math.sin(a) * backR);
  }
  ctx.closePath();
  ctx.fill();
}

// SFS Circle_Fade SOI renderer: transparent inside 0–60% radius, linear white
// fade from 60% to 100% radius with a crisp circular outer edge at soiR_px.
// Falls back to screen-local linear gradient + visible arc polygon when zoomed
// far in (outerR > 25000px) so Chromium/Skia never loses precision.
function _drawSoiCircleFade(ctx, cx, cy, outerR, edgeAlpha, W, H, diagPx){
  if(!Number.isFinite(cx) || !Number.isFinite(cy) ||
     !Number.isFinite(outerR) || outerR <= 0.5 ||
     !Number.isFinite(edgeAlpha) || edgeAlpha <= 0.001){
    return;
  }
  const innerR = outerR * 0.6;
  const nearX = cx < 0 ? 0 : (cx > W ? W : cx);
  const nearY = cy < 0 ? 0 : (cy > H ? H : cy);
  const minDist = Math.hypot(nearX - cx, nearY - cy);
  if(minDist > outerR + 2) return;

  const d00 = Math.hypot(-cx, -cy);
  const d10 = Math.hypot(W - cx, -cy);
  const d11 = Math.hypot(W - cx, H - cy);
  const d01 = Math.hypot(-cx, H - cy);
  const maxDist = Math.max(d00, d10, d11, d01);
  if(maxDist <= innerR - 2) return;

  const MAX_ARC_R = 25000;
  if(outerR <= MAX_ARC_R){
    const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(1, `rgba(255,255,255,${edgeAlpha.toFixed(4)})`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.moveTo(cx + innerR, cy);
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
    return;
  }

  const vx = W * 0.5 - cx;
  const vy = H * 0.5 - cy;
  const distC = Math.hypot(vx, vy);
  if(distC < 1e-3) return;
  const ux = vx / distC;
  const uy = vy / distC;
  const bandW = outerR - innerR;
  const rStart = Math.max(innerR, distC - diagPx);
  const rEnd   = Math.min(outerR, distC + diagPx);
  if(rEnd <= rStart + 1e-3) return;

  const t0 = Math.max(0, Math.min(1, (rStart - innerR) / bandW));
  const t1 = Math.max(0, Math.min(1, (rEnd - innerR) / bandW));
  const grad = ctx.createLinearGradient(
    cx + ux * rStart, cy + uy * rStart,
    cx + ux * rEnd,   cy + uy * rEnd
  );
  grad.addColorStop(0, `rgba(255,255,255,${(t0 * edgeAlpha).toFixed(4)})`);
  grad.addColorStop(1, `rgba(255,255,255,${(t1 * edgeAlpha).toFixed(4)})`);
  ctx.fillStyle = grad;

  if(maxDist <= outerR - 2 && minDist >= innerR + 2){
    ctx.fillRect(0, 0, W, H);
    return;
  }

  if(maxDist <= outerR - 2){
    const innerArc = _calcVisiblePlanetArc(cx, cy, innerR, innerR, W, H);
    if(innerArc.visible && !innerArc.offscreen && !innerArc.fullCircle && !innerArc.interiorSolid){
      const midA = innerArc.thetaStart + innerArc.thetaSpan * 0.5;
      const backX = -Math.cos(midA) * (diagPx * 2.5);
      const backY =  Math.sin(midA) * (diagPx * 2.5);
      const segs = 128;
      const p0x = cx + Math.cos(innerArc.thetaStart) * innerR;
      const p0y = cy - Math.sin(innerArc.thetaStart) * innerR;
      const p1x = cx + Math.cos(innerArc.thetaEnd) * innerR;
      const p1y = cy - Math.sin(innerArc.thetaEnd) * innerR;
      ctx.beginPath();
      ctx.rect(-2, -2, W + 4, H + 4);
      ctx.moveTo(p0x + backX, p0y + backY);
      for(let i = 0; i <= segs; i++){
        const a = innerArc.thetaStart + (i / segs) * innerArc.thetaSpan;
        ctx.lineTo(cx + Math.cos(a) * innerR, cy - Math.sin(a) * innerR);
      }
      ctx.lineTo(p1x + backX, p1y + backY);
      ctx.closePath();
      ctx.fill('evenodd');
      return;
    }
  }

  const bandArc = _calcVisiblePlanetArc(cx, cy, innerR, outerR, W, H);
  if(!bandArc.visible || bandArc.offscreen || bandArc.interiorSolid) return;
  const segs = 128;
  const backR = Math.max(innerR, outerR - diagPx * 3);
  ctx.beginPath();
  for(let i = 0; i <= segs; i++){
    const a = bandArc.thetaStart + (i / segs) * bandArc.thetaSpan;
    const x = cx + Math.cos(a) * outerR;
    const y = cy - Math.sin(a) * outerR;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  for(let i = segs; i >= 0; i--){
    const a = bandArc.thetaStart + (i / segs) * bandArc.thetaSpan;
    ctx.lineTo(cx + Math.cos(a) * backR, cy - Math.sin(a) * backR);
  }
  ctx.closePath();
  ctx.fill();
}

// Samples a 1D RGBA radial ring strip at a PoT resolution (32..nativeWidth, never upscaled)
// and caches the Uint8ClampedArray in drawViewport._ringSrcCache.
function _getRingStripPoT(ringTex, ringImg, targetSZ){
  if(!drawViewport._ringSrcCache) drawViewport._ringSrcCache = {};
  const sz = Math.max(2, Math.floor(targetSZ));
  const key = ringTex + '|' + sz;
  let strip = _objCacheGet(drawViewport._ringSrcCache, key);
  if(!strip){
    const c = document.createElement('canvas');
    c.width = sz;
    c.height = 1;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(ringImg, 0, 0, sz, 1);
    strip = x.getImageData(0, 0, sz, 1).data;
    _objCacheSet(drawViewport._ringSrcCache, key, strip, 64);
  }
  return strip;
}

function _sampleRingStripRGBA(stripData, stripLen, u){
  const f = Math.max(0, Math.min(1, u)) * (stripLen - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(stripLen - 1, i0 + 1);
  const frac = f - i0;
  const o0 = i0 * 4;
  if(frac <= 1e-6 || i0 === i1){
    return [stripData[o0], stripData[o0 + 1], stripData[o0 + 2], stripData[o0 + 3]];
  }
  const o1 = i1 * 4;
  const inv = 1 - frac;
  return [
    Math.round(stripData[o0]     * inv + stripData[o1]     * frac),
    Math.round(stripData[o0 + 1] * inv + stripData[o1 + 1] * frac),
    Math.round(stripData[o0 + 2] * inv + stripData[o1 + 2] * frac),
    Math.round(stripData[o0 + 3] * inv + stripData[o1 + 3] * frac)
  ];
}

// Populates gradient stops ONLY for the visible UV sub-range [u0, u1] of a ring strip,
// deduplicating consecutive identical RGBA runs and caching full-ring stop arrays.
function _applyVisibleRingStops(grad, stripData, stripLen, u0, u1, visSpanPx, fullCacheKey){
  const uMin = Math.max(0, Math.min(1, u0));
  const uMax = Math.max(uMin, Math.min(1, u1));
  const uSpan = uMax - uMin;
  const rawSteps = Math.max(1, Math.ceil(uSpan * (stripLen - 1)));
  const N = Math.min(rawSteps, Math.max(2, Math.ceil(visSpanPx)), 1024);

  const isFullRing = fullCacheKey && uMin <= 1e-6 && uMax >= 1 - 1e-6 && N === stripLen - 1;
  if(isFullRing){
    if(!drawViewport._ringStopCache) drawViewport._ringStopCache = {};
    let cached = _objCacheGet(drawViewport._ringStopCache, fullCacheKey);
    if(!cached){
      cached = [];
      for(let i = 0; i <= N; i++){
        const o = i * 4;
        const r = stripData[o], g = stripData[o + 1], b = stripData[o + 2], a = stripData[o + 3];
        if(i > 0 && i < N){
          const op = (i - 1) * 4, on = (i + 1) * 4;
          if(r === stripData[op] && g === stripData[op + 1] && b === stripData[op + 2] && a === stripData[op + 3] &&
             r === stripData[on] && g === stripData[on + 1] && b === stripData[on + 2] && a === stripData[on + 3]){
            continue;
          }
        }
        cached.push([i / N, `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`]);
      }
      _objCacheSet(drawViewport._ringStopCache, fullCacheKey, cached, 64);
    }
    for(let i = 0; i < cached.length; i++){
      grad.addColorStop(cached[i][0], cached[i][1]);
    }
    return;
  }

  let prev = null;
  let cur = _sampleRingStripRGBA(stripData, stripLen, uMin);
  for(let i = 0; i <= N; i++){
    const next = (i < N) ? _sampleRingStripRGBA(stripData, stripLen, uMin + ((i + 1) / N) * uSpan) : null;
    const samePrev = prev && cur[0] === prev[0] && cur[1] === prev[1] && cur[2] === prev[2] && cur[3] === prev[3];
    const sameNext = next && cur[0] === next[0] && cur[1] === next[1] && cur[2] === next[2] && cur[3] === next[3];
    if(i === 0 || i === N || !(samePrev && sameNext)){
      const t = Math.max(0, Math.min(1, i / N));
      grad.addColorStop(t, `rgba(${cur[0]},${cur[1]},${cur[2]},${(cur[3] / 255).toFixed(3)})`);
    }
    prev = cur;
    cur = next;
  }
}

// Screen-culled, zoom-unlimited Normal View ring renderer:
//   - Culls completely if the viewport is outside outer_px or inside the inner_px hole.
//   - Computes the exact visible radial sub-interval [visR0, visR1] and samples ONLY those stops.
//   - Uses radial gradients up to 250k px (exact curvature) and a screen-local radial linear
//     gradient beyond 250k px (immune to Skia float32 overflow).
//   - Draws ONLY the visible fillRect or visible arc wedge — never off-screen geometry.
function _drawRingAnnulusTextured(ctx, cx, cy, inner_px, outer_px, stripData, stripLen, W, H, diagPx, fullCacheKey){
  if(!Number.isFinite(cx) || !Number.isFinite(cy) ||
     !Number.isFinite(inner_px) || !Number.isFinite(outer_px) ||
     inner_px < 0 || outer_px <= inner_px || outer_px <= 0.5 || !stripData || stripLen < 2){
    return;
  }

  const nearX = cx < 0 ? 0 : (cx > W ? W : cx);
  const nearY = cy < 0 ? 0 : (cy > H ? H : cy);
  const minDist = Math.hypot(nearX - cx, nearY - cy);
  if(minDist > outer_px + 2) return;

  const d00 = Math.hypot(-cx, -cy);
  const d10 = Math.hypot(W - cx, -cy);
  const d11 = Math.hypot(W - cx, H - cy);
  const d01 = Math.hypot(-cx, H - cy);
  const maxDist = Math.max(d00, d10, d11, d01);
  if(inner_px > 0 && maxDist < inner_px - 2) return;

  const visR0 = Math.max(inner_px, Math.max(0, minDist - 2));
  const visR1 = Math.min(outer_px, maxDist + 2);
  const visSpan = visR1 - visR0;
  if(!Number.isFinite(visSpan) || visSpan <= 1e-4) return;

  const ringSpan = outer_px - inner_px;
  const u0 = (visR0 - inner_px) / ringSpan;
  const u1 = (visR1 - inner_px) / ringSpan;

  const GRAD_LINEAR_R = 250000;
  let grad;
  if(visR1 <= GRAD_LINEAR_R){
    grad = ctx.createRadialGradient(cx, cy, visR0, cx, cy, visR1);
  } else {
    const vx = W * 0.5 - cx;
    const vy = H * 0.5 - cy;
    const distC = Math.hypot(vx, vy);
    if(distC < 1e-3) return;
    const ux = vx / distC;
    const uy = vy / distC;
    grad = ctx.createLinearGradient(
      cx + ux * visR0, cy + uy * visR0,
      cx + ux * visR1, cy + uy * visR1
    );
  }
  _applyVisibleRingStops(grad, stripData, stripLen, u0, u1, visSpan, fullCacheKey);

  ctx.save();
  ctx.fillStyle = grad;

  // Case 1: entire viewport lies strictly inside the ring band
  if(maxDist <= outer_px - 2 && (inner_px <= 0 || minDist >= inner_px + 2)){
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    return;
  }

  // Case 2: moderate radius — exact visible annulus
  if(visR1 <= diagPx * 4){
    ctx.beginPath();
    ctx.arc(cx, cy, visR1, 0, Math.PI * 2);
    if(visR0 > 0){
      ctx.moveTo(cx + visR0, cy);
      ctx.arc(cx, cy, visR0, 0, Math.PI * 2, true);
    }
    ctx.fill('evenodd');
    ctx.restore();
    return;
  }

  // Case 3: zoomed in — trace ONLY the visible arc sector intersecting the screen
  const arc = _calcVisiblePlanetArc(cx, cy, visR0, visR1, W, H);
  if(!arc.visible || arc.offscreen || arc.interiorSolid){
    ctx.restore();
    return;
  }
  if(arc.fullCircle){
    ctx.beginPath();
    ctx.arc(cx, cy, visR1, 0, Math.PI * 2);
    if(visR0 > 0){
      ctx.moveTo(cx + visR0, cy);
      ctx.arc(cx, cy, visR0, 0, Math.PI * 2, true);
    }
    ctx.fill('evenodd');
    ctx.restore();
    return;
  }

  const segs = Math.max(24, Math.min(128, Math.ceil((visR1 * arc.thetaSpan) / 16)));
  ctx.beginPath();
  for(let i = 0; i <= segs; i++){
    const a = arc.thetaStart + (i / segs) * arc.thetaSpan;
    const x = cx + Math.cos(a) * visR1;
    const y = cy - Math.sin(a) * visR1;
    if(i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  if(visR0 > 0){
    for(let i = segs; i >= 0; i--){
      const a = arc.thetaStart + (i / segs) * arc.thetaSpan;
      ctx.lineTo(cx + Math.cos(a) * visR0, cy - Math.sin(a) * visR0);
    }
  } else {
    ctx.lineTo(cx, cy);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Samples a 1D vertical atmosphere gradient strip at a PoT height (32..nativeHeight,
// never upscaled) and stores it bottom-to-top (index 0 = inner surface, index sz-1 = outer edge)
// so it maps directly to u in [0, 1] inside _applyVisibleRingStops.
function _getAtmoStripPoT(atmoTex, srcImg, targetSZ){
  if(!drawViewport._atmoStripCache) drawViewport._atmoStripCache = {};
  const sz = Math.max(2, Math.floor(targetSZ));
  const key = atmoTex + '|' + sz;
  let strip = _objCacheGet(drawViewport._atmoStripCache, key);
  if(!strip){
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = sz;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.drawImage(srcImg, 0, 0, 1, sz);
    const raw = x.getImageData(0, 0, 1, sz).data;
    strip = new Uint8ClampedArray(sz * 4);
    for(let i = 0; i < sz; i++){
      const si = (sz - 1 - i) * 4;
      const di = i * 4;
      strip[di]     = raw[si];
      strip[di + 1] = raw[si + 1];
      strip[di + 2] = raw[si + 2];
      strip[di + 3] = raw[si + 3];
    }
    _objCacheSet(drawViewport._atmoStripCache, key, strip, 64);
  }
  return strip;
}

// Fast screen-culled radial renderer for 1D (uniform-X) atmosphere gradients:
// matches polar-disc inner fill (r <= inner_px) and radial band (inner_px..outer_px)
// at PoT height resolution without allocating any SZxSZ polar canvas or LUT.
function _drawAtmoRadial1D(ctx, cx, cy, inner_px, outer_px, stripData, stripLen, W, H, diagPx, fullCacheKey){
  if(!Number.isFinite(cx) || !Number.isFinite(cy) ||
     !Number.isFinite(inner_px) || !Number.isFinite(outer_px) ||
     outer_px <= 0.5 || outer_px <= inner_px || !stripData || stripLen < 2){
    return;
  }
  const nearX = cx < 0 ? 0 : (cx > W ? W : cx);
  const nearY = cy < 0 ? 0 : (cy > H ? H : cy);
  const minDist = Math.hypot(nearX - cx, nearY - cy);
  if(minDist > outer_px + 2) return;

  const dstX = Math.max(0, Math.floor(cx - outer_px - 1));
  const dstY = Math.max(0, Math.floor(cy - outer_px - 1));
  const dstR = Math.min(W, Math.ceil(cx + outer_px + 1));
  const dstB = Math.min(H, Math.ceil(cy + outer_px + 1));
  const dstW = dstR - dstX;
  const dstH = dstB - dstY;
  if(dstW <= 0 || dstH <= 0) return;

  const maxDist = Math.max(
    Math.hypot(-cx, -cy),
    Math.hypot(W - cx, -cy),
    Math.hypot(W - cx, H - cy),
    Math.hypot(-cx, H - cy)
  );

  // Viewport lies strictly inside the inner core (r <= inner_px): solid inner-row fill
  if(inner_px > 0 && maxDist <= inner_px){
    if(stripData[3] > 0){
      ctx.fillStyle = `rgba(${stripData[0]},${stripData[1]},${stripData[2]},${(stripData[3] / 255).toFixed(3)})`;
      ctx.fillRect(dstX, dstY, dstW, dstH);
    }
    return;
  }

  const visR0 = Math.max(Math.max(0, inner_px), Math.max(0, minDist - 2));
  const visR1 = Math.min(outer_px, maxDist + 2);
  const visSpan = visR1 - visR0;
  if(!Number.isFinite(visSpan) || visSpan <= 1e-4) return;

  const bandSpan = outer_px - Math.max(0, inner_px);
  const u0 = (visR0 - Math.max(0, inner_px)) / bandSpan;
  const u1 = (visR1 - Math.max(0, inner_px)) / bandSpan;

  const GRAD_LINEAR_R = 250000;
  let grad;
  let stopKey = fullCacheKey;
  if(visR1 <= GRAD_LINEAR_R){
    grad = ctx.createRadialGradient(cx, cy, visR0, cx, cy, visR1);
  } else {
    const vx = W * 0.5 - cx;
    const vy = H * 0.5 - cy;
    const distC = Math.hypot(vx, vy);
    if(distC < 1e-3) return;
    const ux = vx / distC;
    const uy = vy / distC;
    grad = ctx.createLinearGradient(
      cx + ux * visR0, cy + uy * visR0,
      cx + ux * visR1, cy + uy * visR1
    );
    stopKey = null;
  }
  _applyVisibleRingStops(grad, stripData, stripLen, u0, u1, visSpan, stopKey);

  ctx.save();
  _clipCircleFast(ctx, { x: cx, y: cy }, outer_px, W, H, diagPx);
  ctx.fillStyle = grad;
  ctx.fillRect(dstX, dstY, dstW, dstH);
  ctx.restore();
}

function _drawMapWaterStrips(ctx, b, sp, dispR_px, radius_m, frameTerr){
  const WD = b?.data?.WATER_DATA;
  if(!WD || !frameTerr || frameTerr.offscreen || frameTerr.interiorSolid) return;
  const sd = frameTerr.sampleData;
  if(!sd || !sd.heights || !sd.depressions || sd.heights.length < 2) return;
  const pxPerM = dispR_px / Math.max(1, radius_m);
  const wmc = WD.mapColor;
  if(!wmc || typeof wmc !== 'object') return;
  const wr = Math.max(0, Math.min(255, Math.round(_mapChanNum(wmc.r) * 255)));
  const wg = Math.max(0, Math.min(255, Math.round(_mapChanNum(wmc.g) * 255)));
  const wb = Math.max(0, Math.min(255, Math.round(_mapChanNum(wmc.b) * 255)));
  const wa = Math.max(0, Math.min(1, _mapChanNum(wmc.a)));
  if(wa <= 0) return;

  const arcCache = frameTerr.arcCache;
  const profile  = frameTerr.profile;
  const TWO_PI   = Math.PI * 2;
  const arcVis   = frameTerr.arcVis;

  let items = null; // [{ idx, ang }]
  let closed = false;
  let heights = null;
  let deps = null;

  if(arcCache && arcCache.heights && arcCache.clodIndices?.length){
    const rango = _extractVerticesFromArcCache(arcCache, arcVis.thetaStart, arcVis.thetaEnd);
    if(rango && rango.iEnd > rango.iStart){
      heights = arcCache.heights;
      deps    = arcCache.depressions;
      items   = [];
      for(let k = rango.iStart; k <= rango.iEnd; k++){
        const idx = rango.indices[k];
        items.push({ idx, ang: arcCache.thetaStart + idx * rango.stepAng });
      }
      closed = false;
    }
  } else if(profile && profile.heights && profile.clodCache?.indices?.length){
    heights = profile.heights;
    deps    = profile.depressions;
    const indices = profile.clodCache.indices;
    if(!arcVis.fullCircle && indices.length > 2){
      const slice = _extractVisibleArcFromProfile(profile, indices, arcVis.thetaStart, arcVis.thetaSpan);
      if(slice.length >= 2){
        items = slice.map(s => ({ idx: s.idx, ang: s.angulo }));
        closed = false;
      }
    }
    if(!items){
      const paso = TWO_PI / heights.length;
      items = new Array(indices.length);
      for(let i = 0; i < indices.length; i++){
        const idx = indices[i];
        items[i] = { idx, ang: idx * paso };
      }
      closed = true;
    }
  }

  if(!items || items.length < 2 || !deps) return;

  const cnt = items.length;
  const totalSegs = closed ? cnt : cnt - 1;
  ctx.save();
  ctx.fillStyle = `rgba(${wr},${wg},${wb},${wa})`;
  ctx.beginPath();
  let hasAny = false;
  const emitRun = (from, to) => {
    hasAny = true;
    for(let k = from; k <= to; k++){
      const v = items[k % cnt];
      const x = sp.x + Math.cos(v.ang) * dispR_px;
      const y = sp.y - Math.sin(v.ang) * dispR_px;
      if(k === from) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for(let k = to; k >= from; k--){
      const v = items[k % cnt];
      const floorR = Math.min(dispR_px, Math.max(0, radius_m + heights[v.idx]) * pxPerM);
      ctx.lineTo(sp.x + Math.cos(v.ang) * floorR, sp.y - Math.sin(v.ang) * floorR);
    }
    ctx.closePath();
  };

  let inStrip = false, stripStart = 0;
  for(let s = 0; s < totalSegs; s++){
    const v0 = items[s];
    const v1 = items[(s + 1) % cnt];
    const isW = ((deps[v0.idx] > 0) || (deps[v1.idx] > 0)) && (heights[v0.idx] < 0 || heights[v1.idx] < 0);
    if(isW){
      if(!inStrip){ inStrip = true; stripStart = s; }
    } else if(inStrip){
      emitRun(stripStart, s);
      inStrip = false;
    }
  }
  if(inStrip) emitRun(stripStart, totalSegs);
  if(hasAny) ctx.fill();
  ctx.restore();
}

function cancelCameraTransition(){
  const hadTransition = !!(window._zoomTransitionToken || window._zoomTransitionFocus || typeof window._prevTerrainDetailBeforeZoom === 'number');
  if(window._zoomTransitionToken) window._zoomTransitionToken.cancelled = true;
  window._zoomTransitionToken = null;
  window._zoomTransitionFocus = null;
  if(typeof window._prevTerrainDetailBeforeZoom === 'number'){
    window.terrainDetail = window._prevTerrainDetailBeforeZoom;
    window._prevTerrainDetailBeforeZoom = null;
  }
  if(hadTransition && typeof drawViewport === 'function') drawViewport();
}
window.cancelCameraTransition = cancelCameraTransition;

function _getBodyVisualExtentM(name){
  const b = bodies[name];
  if(!b) return 0;
  const radiusMult = getRadiusDifficultyMult(b.data.BASE_DATA);
  const baseR = (b.data.BASE_DATA?.radius || 1) * radiusMult;
  const atmoH = (b.data.ATMOSPHERE_PHYSICS_DATA?.height || 0) * getAtmoDifficultyMult(b.data);
  const atmoR = atmoH > 0 ? (baseR + atmoH) : baseR;
  const ringOuter = b.data.RINGS_DATA?.endRadius ? (b.data.RINGS_DATA.endRadius * radiusMult) : 0;
  return Math.max(atmoR, ringOuter);
}

function _isBodyInsideSOIMap(name){
  const b = bodies[name];
  if(!b || b.isCenter || !b.data?.ORBIT_DATA || !vp) return false;
  const wp = bodyWorldPos[name];
  if(!wp) return false;
  const scl = getSMAScale();
  if(!(scl > 0)) return false;
  const soiM = computeSOI_m(name);
  if(!soiM || soiM <= 0) return false;
  const soiR_px = soiM * scl * vpZ;
  if(!(soiR_px > 0) || !Number.isFinite(soiR_px)) return false;
  const sp = worldToScreen(wp.x, wp.y);
  const bodyR_px = Math.max(
    _getBodyVisualExtentM(name) * scl * vpZ,
    bodyTerrainPeakPx[name] || 0,
    4
  );
  const bodyVis = sp.x + bodyR_px >= 0 && sp.x - bodyR_px <= vp.width &&
                  sp.y + bodyR_px >= 0 && sp.y - bodyR_px <= vp.height;
  if(!bodyVis) return false;
  const spansH = sp.x - soiR_px < 0 && sp.x + soiR_px > vp.width;
  const spansV = sp.y - soiR_px < 0 && sp.y + soiR_px > vp.height;
  return spansH || spansV;
}

function isBodyFocused(name){
  if(!name || !bodies[name] || !vp) return false;
  if(_isBodyInsideSOIMap(name)) return true;
  const wp = bodyWorldPos[name];
  if(!wp) return false;
  const scl = getSMAScale();
  if(!(scl > 0)) return false;
  const extM = _getBodyVisualExtentM(name);
  const soiM = computeSOI_m(name);
  const b = bodies[name];
  if(!b.data?.ORBIT_DATA || !(soiM && soiM > extM * 3)){
    const sp = worldToScreen(wp.x, wp.y);
    const vis = sp.x >= 0 && sp.x <= vp.width && sp.y >= 0 && sp.y <= vp.height;
    const rPx = extM * scl * vpZ;
    const minDim = Math.max(1, Math.min(vp.width, vp.height));
    return vis && rPx >= minDim * 0.1;
  }
  return false;
}
window.isBodyFocused = isBodyFocused;

function focusBodyCamera(name){
  if(!name || !bodies[name]) return;
  if(typeof zoomToBody === 'function') zoomToBody(name);
}
window.focusBodyCamera = focusBodyCamera;

function unfocusBodyCamera(name){
  const b = bodies[name];
  if(!b || !vp) return;
  const wp = bodyWorldPos[name];
  if(!wp) return;
  cancelCameraTransition();
  const myToken = { cancelled: false };
  window._zoomTransitionToken = myToken;

  const W = vp.width, H = vp.height;
  const minDim = Math.max(1, Math.min(W, H));
  const scl = getSMAScale();
  const extM = _getBodyVisualExtentM(name);
  const soiM = computeSOI_m(name);

  let maxChild_m = 0;
  for(const candName of Object.keys(bodies)){
    const cb = bodies[candName];
    const cod = cb?.data?.ORBIT_DATA;
    if(!cod || cod.parent !== name) continue;
    const ecc = Number.isFinite(Number(cod.eccentricity)) ? Math.max(0, Math.min(0.999, Number(cod.eccentricity))) : 0;
    const apo = effectiveSMA(cod) * (1 + ecc);
    if(Number.isFinite(apo) && apo > maxChild_m) maxChild_m = apo;
  }

  let endZ;
  if(soiM && soiM > 0){
    const outM = Math.max(soiM, extM * 5);
    endZ = outM > 0 ? (minDim * 0.18) / (outM * scl) : vpZ * 0.2;
  } else {
    const outM = Math.max(maxChild_m * 1.1, extM * 5);
    endZ = outM > 0 ? (minDim * 0.25) / (outM * scl) : vpZ * 0.2;
  }
  endZ = Math.max(0.0001, endZ);
  if(endZ >= vpZ * 0.95) endZ = Math.max(0.0001, vpZ * 0.2);

  const startZ = Math.max(0.0001, vpZ);
  const startX = vpOffX, startY = vpOffY;
  const endX = -wp.x, endY = -wp.y;
  const deltaLog = Math.abs(Math.log2(endZ / startZ));
  const dur = Math.min(620, Math.max(320, 300 + deltaLog * 34));
  const t0 = performance.now();
  const invZ0 = 1 / startZ, invZ1 = 1 / endZ, invDelta = invZ0 - invZ1;

  const _prevDetail = (typeof window.terrainDetail === 'number') ? window.terrainDetail : 100;
  window._prevTerrainDetailBeforeZoom = _prevDetail;
  window.terrainDetail = Math.min(_prevDetail, 35);

  function _ease(t){ return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function step(now){
    if(myToken.cancelled) return;
    const t = Math.min(1, Math.max(0, (now - t0) / dur));
    const e = _ease(t);
    if(t >= 1){
      if(window._zoomTransitionToken === myToken) window._zoomTransitionToken = null;
      vpOffX = endX; vpOffY = endY; vpZ = endZ;
      window.terrainDetail = _prevDetail;
      window._prevTerrainDetailBeforeZoom = null;
      const zb = document.getElementById('sb-zoom');
      if(zb) zb.textContent = Math.round(vpZ * 100) + '%';
      drawViewport();
      return;
    }
    vpZ = Math.max(0.0001, startZ * Math.pow(endZ / startZ, e));
    const camFrac = Math.abs(invDelta) > Math.max(invZ0, invZ1) * 1e-6
      ? (1 / vpZ - invZ1) / invDelta
      : 1 - e;
    vpOffX = endX + (startX - endX) * camFrac;
    vpOffY = endY + (startY - endY) * camFrac;
    const zb = document.getElementById('sb-zoom');
    if(zb) zb.textContent = Math.round(vpZ * 100) + '%';
    drawViewport();
    requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}
window.unfocusBodyCamera = unfocusBodyCamera;

function _drawMobileSelectionIndicator(){
  if(!mobileSelectedBody || !bodies[mobileSelectedBody]){
    mobileSelectedBody = null;
    return;
  }
  const sp = bodyScreenPos[mobileSelectedBody];
  if(!sp || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return;
  const half = 22, arm = 9;
  if(sp.x + half < -4 || sp.x - half > vp.width + 4 || sp.y + half < -4 || sp.y - half > vp.height + 4) return;

  const traceCorners = () => {
    ctx2.beginPath();
    ctx2.moveTo(sp.x - half, sp.y - half + arm);
    ctx2.lineTo(sp.x - half, sp.y - half);
    ctx2.lineTo(sp.x - half + arm, sp.y - half);

    ctx2.moveTo(sp.x + half - arm, sp.y - half);
    ctx2.lineTo(sp.x + half, sp.y - half);
    ctx2.lineTo(sp.x + half, sp.y - half + arm);

    ctx2.moveTo(sp.x + half, sp.y + half - arm);
    ctx2.lineTo(sp.x + half, sp.y + half);
    ctx2.lineTo(sp.x + half - arm, sp.y + half);

    ctx2.moveTo(sp.x - half + arm, sp.y + half);
    ctx2.lineTo(sp.x - half, sp.y + half);
    ctx2.lineTo(sp.x - half, sp.y + half - arm);
  };
  ctx2.save();
  ctx2.lineCap = 'square';
  ctx2.lineJoin = 'miter';
  traceCorners();
  ctx2.strokeStyle = 'rgba(0, 0, 0, 0.78)';
  ctx2.lineWidth = 4;
  ctx2.stroke();
  traceCorners();
  ctx2.strokeStyle = '#f4f7fb';
  ctx2.lineWidth = 2;
  ctx2.stroke();
  ctx2.restore();
}

function _updateMobileSelectionUI(){
  const box = document.getElementById('body-sel-actions');
  const nameEl = document.getElementById('sel-body-name');
  const zoomBtn = document.getElementById('sel-body-zoom');
  if(!box || !nameEl || !zoomBtn) return;

  if(!mobileSelectedBody || !bodies[mobileSelectedBody] || !bodyScreenPos[mobileSelectedBody]){
    mobileSelectedBody = null;
    box.hidden = true;
    return;
  }

  const vpRect = vp.getBoundingClientRect();
  const sp = bodyScreenPos[mobileSelectedBody];
  const offM = 40;
  if(!Number.isFinite(sp.x) || !Number.isFinite(sp.y) ||
     sp.x < -offM || sp.x > vp.width + offM || sp.y < -offM || sp.y > vp.height + offM){
    box.hidden = true;
    return;
  }

  box.hidden = false;
  nameEl.textContent = mobileSelectedBody;
  const focused = isBodyFocused(mobileSelectedBody);
  zoomBtn.textContent = focused ? 'ZOOM OUT' : 'ZOOM IN';
  zoomBtn.setAttribute('aria-label', focused ? `Zoom out ${mobileSelectedBody}` : `Zoom in ${mobileSelectedBody}`);

  const scrX = vpRect.left + sp.x;
  const scrY = vpRect.top + sp.y;
  const panelW = box.offsetWidth || 148;
  const panelH = box.offsetHeight || 64;
  const boxHalf = 22, gap = 8, pad = 10;
  const minX = vpRect.left + pad;
  const maxX = Math.max(minX, vpRect.right - panelW - pad);
  const minY = vpRect.top + pad;
  const maxY = Math.max(minY, vpRect.bottom - panelH - pad);
  const clampX = x => Math.min(maxX, Math.max(minX, x));
  const clampY = y => Math.min(maxY, Math.max(minY, y));

  const blockers = [];
  const mapBtn = document.getElementById('btn-map-view-mobile');
  if(mapBtn && mapBtn.offsetWidth > 0) blockers.push(mapBtn.getBoundingClientRect());
  const sbEl = document.getElementById('sidebar');
  if(sbEl && sbEl.classList.contains('open')) blockers.push(sbEl.getBoundingClientRect());

  const collides = (x, y) => blockers.some(r =>
    r.width > 0 && r.height > 0 &&
    x < r.right + 6 && x + panelW > r.left - 6 &&
    y < r.bottom + 6 && y + panelH > r.top - 6
  );
  const validPos = (x, y, ignoreBlockers = false) =>
    x >= minX && x <= maxX && y >= minY && y <= maxY && (ignoreBlockers || !collides(x, y));

  const cands = [
    { x: clampX(scrX - panelW / 2), y: scrY + boxHalf + gap },
    { x: clampX(scrX - panelW / 2), y: scrY - boxHalf - gap - panelH },
    { x: scrX + boxHalf + gap, y: clampY(scrY - panelH / 2) },
    { x: scrX - boxHalf - gap - panelW, y: clampY(scrY - panelH / 2) }
  ];
  const chosen = cands.find(c => validPos(c.x, c.y, false)) ||
                 cands.find(c => validPos(c.x, c.y, true)) ||
                 { x: clampX(scrX - panelW / 2), y: clampY(scrY + boxHalf + gap) };

  box.style.transform = `translate(${Math.round(chosen.x)}px, ${Math.round(chosen.y)}px)`;
}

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
  _disposeCanvasCache(drawViewport._atmoTileCache);
  _disposeCanvasCache(drawViewport._cloudCache);
  _disposeCanvasCache(drawViewport._cloudTileCache);
  _disposeCanvasCache(drawViewport._planetTexCache);
  _disposeCanvasCache(drawViewport._waterCache);
  _disposeCanvasCache(drawViewport._fogCache);
  if(drawViewport._fogReuseCanvas && typeof HTMLCanvasElement !== 'undefined' && drawViewport._fogReuseCanvas instanceof HTMLCanvasElement){
    drawViewport._fogReuseCanvas.width = 0; drawViewport._fogReuseCanvas.height = 0;
  }
  drawViewport._fogReuseCanvas = null;
  drawViewport._fogReuseRGB    = '';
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
  drawViewport._atmoTileCache  = {};
  drawViewport._atmoStripCache = {};
  drawViewport._atmoSrcCache   = {};
  drawViewport._cloudCache     = {};
  drawViewport._cloudTileCache = {};
  drawViewport._cloudSrcCache  = {};
  drawViewport._planetTexCache = {};
  drawViewport._waterCache     = {};
  drawViewport._waterMaskPx    = {};
  drawViewport._waterEdgeMaskPx = {};
  drawViewport._fogCache       = {};
  drawViewport._tcDownCache    = {};
  drawViewport._surfCache      = {};
  drawViewport._surfCacheOrder = [];
  drawViewport._fcTexCache     = {};
  drawViewport._fcCompCache    = {};
  drawViewport._fcScratchPool  = [];
  drawViewport._iconColCache   = {};
  drawViewport._atmoStopCache  = {};
  drawViewport._ringStopCache  = {};
  drawViewport._ringSrcCache   = {};
  drawViewport._lodPoTState    = {};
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
  if(typeof cancelCameraTransition === 'function') cancelCameraTransition();
  const _oldDiffKey = viewDiffKey;
  const _oldScale = getSMAScale();
  const order = ['normal','hard','realistic'];
  viewDifficulty = order[(order.indexOf(viewDifficulty) + 1) % order.length];
  viewDiffKey = viewDifficulty.charAt(0).toUpperCase() + viewDifficulty.slice(1); // 'Normal'|'Hard'|'Realistic'
  // Scale camera position and zoom with difficulty (Normal=1, Hard=2, Realistic=20).
  // Physical camera position (m) and view span (m) scale by _diffRatio while compensating
  // for any simultaneous change in getSMAScale(), preventing camera jumps or sudden zoom shifts.
  _cachedSMAScale = null;
  const _newScale = getSMAScale();
  const _diffScaleOld = _DEF_SMA_SCALE[_oldDiffKey] ?? 1;
  const _diffScaleNew = _DEF_SMA_SCALE[viewDiffKey] ?? 1;
  const _diffRatio = _diffScaleNew / _diffScaleOld;
  const _smaScaleRatio = (_oldScale > 0 && _newScale > 0) ? (_newScale / _oldScale) : 1;
  const _camScale = _smaScaleRatio * _diffRatio;
  if(Number.isFinite(_camScale) && _camScale > 0){
    vpOffX *= _camScale;
    vpOffY *= _camScale;
    vpZ = Math.max(0.0001, vpZ / _camScale);
    const zb = document.getElementById('sb-zoom');
    if(zb) zb.textContent = Math.round(vpZ * 100) + '%';
    if(typeof _imgOverlays !== 'undefined'){
      _imgOverlays.forEach(ov => {
        if(!ov.lockToBody || ov.lockToBody === 'None'){
          ov.worldX *= _camScale;
          ov.worldY *= _camScale;
        }
        ov.worldW *= _camScale;
        ov.worldH *= _camScale;
      });
    }
  }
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
  if(drawViewport._ringSrcCache)  drawViewport._ringSrcCache  = {};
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
  if(L){
    delete _polarLUTs[SZ];
    _polarLUTs[SZ] = L;
    return L;
  }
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
  L = { rad, uu };
  if(SZ <= 1024){
    _polarLUTs[SZ] = L;
    const keys = Object.keys(_polarLUTs);
    while(keys.length > 8){
      delete _polarLUTs[keys.shift()];
    }
  }
  return L;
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

// Safe mapColor (0-1 float -> 0-255 int, alpha 0-1) helpers — default missing mapColor or channels to 0
function _safeMapRGB(mc, dr = 0, dg = 0, db = 0){
  if(!mc || typeof mc !== 'object') return [dr, dg, db];
  return [
    (mc.r != null && mc.r !== '') ? Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.r) * 255))) : dr,
    (mc.g != null && mc.g !== '') ? Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.g) * 255))) : dg,
    (mc.b != null && mc.b !== '') ? Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.b) * 255))) : db,
  ];
}
function _safeMapRGBA(mc){
  if(!mc || typeof mc !== 'object') return [0, 0, 0, 0];
  return [
    Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.r) * 255))),
    Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.g) * 255))),
    Math.max(0, Math.min(255, Math.round(_mapChanNum(mc.b) * 255))),
    Math.max(0, Math.min(1, _mapChanNum(mc.a))),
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
// Computes target power-of-2 resolution (128, 256, 512, 1024, ...) matching how
// many real pixels the body occupies on screen, never exceeding the texture's native size.
function _zoomPowerOf2Size(screenPx, nativeMax = 2048, minSz = 128) {
  const cap = (Number.isFinite(nativeMax) && nativeMax > 0) ? Math.floor(nativeMax) : 2048;
  const floor = Math.min(minSz, cap);
  const target = Math.max(floor, Math.round(screenPx));
  let sz = floor;
  while (sz < target && sz < cap) {
    sz *= 2;
  }
  return Math.max(16, Math.min(sz, cap));
}

// Selects a power-of-2 LOD size with symmetric ±15% hysteresis and settle-gated
// upgrades so continuous zoom gestures never stutter rebuilding CPU textures mid-motion.
function _pickLodPoT(lodKey, screenPx, nativeMax, settled, minSz = 128, maxCap = nativeMax, hasCacheFn = null) {
  const natCap = (Number.isFinite(nativeMax) && nativeMax > 0) ? nativeMax : 2048;
  const userCap = (maxCap === Infinity) ? natCap : ((Number.isFinite(maxCap) && maxCap > 0) ? maxCap : natCap);
  const cap = Math.max(16, Math.floor(Math.min(natCap, userCap)));
  const target = _zoomPowerOf2Size(screenPx, cap, minSz);
  if (!drawViewport._lodPoTState) drawViewport._lodPoTState = {};
  const prev = drawViewport._lodPoTState[lodKey];
  if (!prev || prev > cap) {
    // First paint: during active zoom, cap cold CPU builds at 256 so first frame stays smooth
    const initSz = (!settled && target > 256 && (!hasCacheFn || !hasCacheFn(target)))
      ? Math.min(256, cap)
      : target;
    drawViewport._lodPoTState[lodKey] = initSz;
    return initSz;
  }
  if (target > prev) {
    // Require hysteresis margin AND settled camera (unless target is already cached for free)
    const alreadyCached = !!(hasCacheFn && hasCacheFn(target));
    if (screenPx > prev * 1.15 && (settled || alreadyCached)) {
      drawViewport._lodPoTState[lodKey] = target;
      return target;
    }
    return prev;
  }
  if (target < prev) {
    // Step down once comfortably below the step-down boundary (15% deadband)
    const alreadyCached = !!(hasCacheFn && hasCacheFn(target));
    const downThresh = Math.max(prev * 0.5, target) * 0.85;
    if (screenPx < downThresh && (settled || alreadyCached)) {
      drawViewport._lodPoTState[lodKey] = target;
      return target;
    }
    return prev;
  }
  return prev;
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
// A "VFX carrier": an auxiliary non-terrain shell/decorator (zero radius, invisible
// mapColor, near-zero SMA, or zero-gravity non-atmospheric shell) whose sole purpose
// is to paint clouds, a parallax gradient/glare, front-clouds, or rings over another
// body. Real planets/moons/stars never qualify, so LOD/parent-overlap culling still
// applies to them normally.
function _isCloudVfxCarrier(b){
  if(!b || b.isCenter) return false;
  const d = b.data;
  if(!d) return false;
  const rawR = Number(d.BASE_DATA?.radius);
  const isZeroR = !Number.isFinite(rawR) || rawR <= 0;
  const hasTerrain = !!d.TERRAIN_DATA && !isZeroR;
  if(hasTerrain) return false;
  const mapA = _getBodyMapColorRGBA(b)[3];
  const sma = Number(d.ORBIT_DATA?.semiMajorAxis);
  const nearZeroSMA = !!d.ORBIT_DATA && Number.isFinite(sma) && sma <= 10;
  const grav = Number(d.BASE_DATA?.gravity);
  const noGravity = !Number.isFinite(grav) || grav <= 0.001;
  const hasAtmoPhys = !!d.ATMOSPHERE_PHYSICS_DATA;
  if(!(isZeroR || mapA <= 0 || nearZeroSMA || (!hasAtmoPhys && noGravity))) return false;
  const av = d.ATMOSPHERE_VISUALS_DATA;
  const c = av?.CLOUDS;
  if(c && c.texture && c.texture !== 'None' && (c.alpha === undefined || c.alpha > 0.005)) return true;
  const g = av?.GRADIENT;
  if(g && g.texture && g.texture !== 'None') return true;
  const fcd = d.FRONT_CLOUDS_DATA;
  if(fcd && fcd.cloudsTexture && fcd.cloudsTexture !== 'None') return true;
  const rd = d.RINGS_DATA;
  if(rd && rd.ringsTexture && rd.ringsTexture !== 'None') return true;
  return false;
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
  let bestDist = 12;
  for(let i = _lmHitTargets.length - 1; i >= 0; i--){
    const t = _lmHitTargets[i];
    const dDot = Math.hypot(mx - t.lx, my - t.ly);
    if(dDot <= bestDist){
      bestDist = dDot;
      best = { body: t.body, idx: t.idx };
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
  if(mapViewMode){
    ctx2.fillStyle = '#000000';
    ctx2.fillRect(0, 0, vp.width, vp.height);
  } else {
    ctx2.clearRect(0, 0, vp.width, vp.height);
  }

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
    // True VFX decorator exemption: only auxiliary non-terrain shell/carrier
    // bodies (day/night terminators, city lights, parallax glares, cloud shells)
    // bypass the own-SMA fade. Real planets/moons that happen to carry clouds,
    // front-clouds, gradients, or rings must still obey LOD & parent-overlap rules.
    if(isDayNightCarrier(name) || _isCloudVfxCarrier(b)){
      bodyVisible[name] = true;
      bodyFadeVal[name] = 1;
      // Label fade stays as computed — we still don't want a label floating
      // over the parent for a body that's invisible by design.
    }

    // Selected body always fully shown
    if(selectedBody === name || mobileSelectedBody === name){ bodyVisible[name]=true; bodyFadeVal[name]=1; labelFadeVal[name]=1; }
  });

  bodyVisibleMap = bodyVisible;

  // ── STEP 2: draw Map View SOI fade circles (behind orbits & bodies) + orbit ellipses ──
  const W = vp.width, H = vp.height;
  const diagPx = Math.hypot(W, H);
  const _soiLabelsMap = [];
  if(mapViewMode && envFlags.soi){
    const _soiSclMap = getSMAScale() * vpZ;
    ctx2.save();
    for(let _si = 0; _si < names.length; _si++){
      const name = names[_si];
      const b = bodies[name];
      if(b.isCenter || !b.data.ORBIT_DATA) continue;
      if(window._zoomTransitionFocus && name !== window._zoomTransitionFocus) continue;
      const isSel = selectedBody === name || mobileSelectedBody === name;
      if(!bodyVisible[name] && !isSel) continue;

      const soiR_m = computeSOI_m(name);
      if(!soiR_m || soiR_m <= 0) continue;

      const wp = bodyWorldPos[name] || {x:0, y:0};
      const sp = worldToScreen(wp.x, wp.y);
      const soiR_px = soiR_m * _soiSclMap;
      if(!Number.isFinite(soiR_px) || soiR_px <= 0 || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) continue;
      if(sp.x + soiR_px < 0 || sp.x - soiR_px > W || sp.y + soiR_px < 0 || sp.y - soiR_px > H) continue;

      const bodyF = bodyFadeVal[name] ?? 1;
      const sizeFade = Math.max(0, Math.min(1, (soiR_px - 6) / 10));
      let alpha = bodyF * sizeFade;
      if(isSel) alpha = Math.max(alpha, 0.85);
      if(alpha < 0.01) continue;

      const edgeAlpha = alpha * (isSel ? 0.13 : 0.08);
      _drawSoiCircleFade(ctx2, sp.x, sp.y, soiR_px, edgeAlpha, W, H, diagPx);

      if((isSel || soiR_px > 40) && alpha > 0.2){
        _soiLabelsMap.push({sp, soiR_px, soiR_m, isSelected: isSel, alpha});
      }
    }
    ctx2.restore();
  }
  // Read body colours from BASE_DATA.mapColor so orbits match each body's color
  const orbitRGB = {};
  const orbitAlpha = {};
  {
    names.forEach(name => {
      const [r, g, bl, a] = _getBodyMapColorRGBA(bodies[name]);
      orbitRGB[name] = [r, g, bl];
      orbitAlpha[name] = a;
    });
  }

  // Direct body color compositing in both Normal View and Map View
  ctx2.save();
  ctx2.globalCompositeOperation = 'source-over';

  const _orbitBuckets = new Map(); // "cr,cg,cb|lineWidth|quantizedAlpha" -> {path, rgb, lineWidth, alpha}

  names.forEach(name => {
    const b = bodies[name];
    const od = b.data.ORBIT_DATA;
    if(!od || b.isCenter) return;
    if((od.direction ?? 1) === 0) return; // stationary — no orbit ellipse
    const fade = bodyFadeVal[name] ?? 1;
    if(fade === 0 && selectedBody !== name && mobileSelectedBody !== name) return;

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

    const isSelected = selectedBody === name || mobileSelectedBody === name;
    const [cr,cg,cb] = orbitRGB[name];
    const baseA = orbitAlpha[name] ?? 0;
    const _insigMapMult = (mapViewMode && b.data?.BASE_DATA?.significant === false) ? 0.35 : 1;
    const alpha = mapViewMode
      ? Math.max(0, Math.min(1, baseA * fade * _insigMapMult))
      : (isSelected ? Math.max(0, Math.min(1, baseA * 0.85 * fade)) : Math.max(0, Math.min(1, baseA * 0.42 * fade)));
    if(alpha <= 0) return;
    const lineWidth = isSelected ? (mapViewMode ? 1.5 : 2) : 1;

    const qa = mapViewMode
      ? Math.max(1/255, Math.round(alpha * 255) / 255)
      : Math.max(1/255, Math.round(alpha * 48) / 48);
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
      // Small enough — native ellipse() is fast and smooth. Start a fresh subpath
      // at the ellipse's start point (angle 0) so Canvas 2D doesn't connect
      // consecutive orbits in the same Path2D bucket with straight lines.
      path.moveTo(sc.x + rxS * Math.cos(g.angle), sc.y + rxS * Math.sin(g.angle));
      path.ellipse(sc.x, sc.y, rxS, ryS, g.angle, 0, Math.PI * 2);
    }
  });

  for(const {path, cr, cg, cb, lineWidth, alpha} of _orbitBuckets.values()){
    ctx2.strokeStyle = `rgba(${cr},${cg},${cb},${alpha})`;
    ctx2.lineWidth = lineWidth;
    ctx2.stroke(path);
  }

  ctx2.restore(); // end orbit composite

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
  // ── Draw order: deepest descendants first, ancestors/stars last ──
  // Hierarchy order (Moon -> Planet -> Star) guarantees parent markers and discs
  // always render above their descendants. Normal View VFX decorators keep their
  // special ordering: day/night icon carriers draw furthest back (-1) and
  // cloud/parallax VFX shells draw after solid bodies (+1) when !_accurateDepthMode.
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

  const _isNormalVfxDecorator = (n) => {
    if(mapViewMode) return false;
    const b = bodies[n];
    if(!b) return false;
    return isDayNightCarrier(n) || _isCloudVfxCarrier(b);
  };

  // Precompute screen positions/radii for ancestor-overlap culling (after orbits, before body draw)
  const _frameSMAScalePre = getSMAScale();
  const _cullSp = {};
  const _cullRMap = {};
  const _cullIconRMap = {};
  const _cullPhysRMap = {};
  names.forEach(n => {
    const b = bodies[n];
    const wp = bodyWorldPos[n] || {x:0, y:0};
    const sp = worldToScreen(wp.x, wp.y);
    bodyScreenPos[n] = sp;
    _cullSp[n] = sp;
    const rawR = Number((b.data.BASE_DATA||{}).radius);
    const isVfxZ = !Number.isFinite(rawR) || rawR <= 0;
    const radM = (!isVfxZ && rawR < 1e30) ? rawR : 1;
    const iR = getBodyIconRadius(b);
    const rMult = getRadiusDifficultyMult(b.data.BASE_DATA);
    const pR = radM * rMult * _frameSMAScalePre * vpZ;
    _cullIconRMap[n] = iR;
    _cullPhysRMap[n] = pR;
    _cullRMap[n] = Math.max(iR, pR);
  });

  // Hide any descendant whose marker overlaps any visible ancestor (Star > Planet > Moon).
  // Processed top-down (shallowest parents first) so parent markers always have priority
  // and descendants of an already-hidden parent are hidden as well.
  // Runs after orbit ellipses so orbit paths stay visible even when a child marker tucks behind its parent.
  const _culledByAncestor = new Set();
  if(!window._zoomTransitionFocus){
    const _cullOrder = names.slice().sort((a, b) => (_bodyDepth[a] ?? 0) - (_bodyDepth[b] ?? 0));
    _cullOrder.forEach(n => {
      if(!bodyVisible[n] || _isNormalVfxDecorator(n)) return;
      const spChild = _cullSp[n];
      const rChild = _cullRMap[n];
      if(!spChild || !Number.isFinite(spChild.x) || !Number.isFinite(spChild.y) || !Number.isFinite(rChild)) return;
      const childInMarkerMode = _cullPhysRMap[n] <= _cullIconRMap[n];
      let cur = n, guard = 0;
      while(guard < 24){
        const par = bodies[cur]?.data?.ORBIT_DATA?.parent;
        if(!par || !bodies[par]) break;
        if(_culledByAncestor.has(par)){
          _culledByAncestor.add(n);
          break;
        }
        const ancB = bodies[par];
        const ancAlphaOk = ancB.preset === 'barycentre' || !mapViewMode || _getBodyMapColorRGBA(ancB)[3] > 0;
        const ancEligible = bodyVisible[par] &&
          !isDayNightCarrier(par) && !_isCloudVfxCarrier(ancB) && ancAlphaOk;
        if(ancEligible){
          const ancInMarkerMode = _cullPhysRMap[par] <= _cullIconRMap[par];
          if(childInMarkerMode || ancInMarkerMode){
            const spAnc = _cullSp[par];
            const rAnc = _cullRMap[par];
            if(spAnc && Number.isFinite(spAnc.x) && Number.isFinite(spAnc.y) && Number.isFinite(rAnc)){
              if(Math.hypot(spChild.x - spAnc.x, spChild.y - spAnc.y) <= rChild + rAnc){
                _culledByAncestor.add(n);
                break;
              }
            }
          }
        }
        cur = par;
        guard++;
      }
    });
    _culledByAncestor.forEach(n => { bodyVisible[n] = false; });
  }

  const _drawRank = (n) => {
    if(mapViewMode) return 0;
    if(isDayNightCarrier(n)) return -1;
    const b = bodies[n];
    if(!b) return 0;
    if(_isCloudVfxCarrier(b)) return 1;
    return 0;
  };
  const drawOrder = names.slice().sort((a, b) => {
    const ra = _drawRank(a), rb = _drawRank(b);
    if(ra !== rb) return ra - rb;
    return (_bodyDepth[b] - _bodyDepth[a]) || (_bodyFcZ[b] - _bodyFcZ[a]);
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
  const _ringDeferred = [];
  const _fcDebugItems = [];
  const _depthQueue = (!mapViewMode && _accurateDepthMode) ? [] : null;
  let _depthSeq = 0;
  const _overlayQueue = (!mapViewMode && _accurateDepthMode) ? [] : null;
  // SFS perspective camera projection (World_PC.unity: fieldOfView = 38°, CameraManager.cs: z = -camDist).
  // Moving the camera (vpOffX/vpOffY) or zooming (vpZ) shifts & scales Z-offset layers relative to z=0.
  const _SFS_TAN_HALF_FOV = Math.tan(19 * Math.PI / 180); // tan(38° / 2) ≈ 0.3443276
  const _frameSMAScale = getSMAScale();
  const _framePxPerM = _frameSMAScale * vpZ;
  const _camDist_m = _framePxPerM > 0 ? (H * 0.5) / (_framePxPerM * _SFS_TAN_HALF_FOV) : 1e12;
  const _halfW = W * 0.5, _halfH = H * 0.5;
  // SFS WorldView viewDistance (halfViewH / tan(30°)) & world-space camera center,
  // used by per-body zoom-adaptive FOG and positionZ cloud fade-out.
  const _camWorldCenter = screenToWorld(_halfW, _halfH);
  const _viewDist_m = _framePxPerM > 0 ? (_halfH / _framePxPerM) / 0.57735027 : 1e12;
  function _projectZ(sp2, z_m, isAtmoGradient){
    if(mapViewMode || !_accurateDepthMode || !Number.isFinite(z_m) || Math.abs(z_m) < 1e-6){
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

  // Map View global passes before bodies (mirrors System Editor HTML):
  //   1) All visible rings (never culled by BODY_FADE_MIN or ancestor overlap)
  //   2) All visible physical atmospheres (solid translucent white halos)
  if(mapViewMode){
    const _mvScl = _frameSMAScalePre * vpZ;
    for(let _ri = 0; _ri < names.length; _ri++){
      const rName = names[_ri];
      if(window._zoomTransitionFocus && rName !== window._zoomTransitionFocus) continue;
      const rb = bodies[rName];
      const RD = rb?.data?.RINGS_DATA;
      if(!RD) continue;
      const startR_m = Number(RD.startRadius ?? 0);
      const endR_m   = Number(RD.endRadius   ?? 0);
      if(!Number.isFinite(startR_m) || !Number.isFinite(endR_m) || startR_m < 0 || endR_m <= startR_m) continue;
      const ringMult = getRadiusDifficultyMult(rb.data.BASE_DATA);
      const inner_px = startR_m * ringMult * _mvScl;
      const outer_px = endR_m   * ringMult * _mvScl;
      if(!Number.isFinite(outer_px) || outer_px <= 0.25 || outer_px <= inner_px) continue;
      const spR = _cullSp[rName];
      if(!spR || !Number.isFinite(spR.x) || !Number.isFinite(spR.y)) continue;
      const [rr, rg, rbCol, ra] = _getRingMapColorRGBA(RD);
      if(ra <= 0) continue;
      _drawMapViewAnnulus(
        ctx2, spR.x, spR.y, inner_px, outer_px,
        `rgba(${rr},${rg},${rbCol},${ra})`, W, H, diagPx
      );
    }

    ctx2.save();
    ctx2.fillStyle = 'rgba(255, 255, 255, 0.1)';
    for(let _ai = 0; _ai < names.length; _ai++){
      const aName = names[_ai];
      if(window._zoomTransitionFocus && aName !== window._zoomTransitionFocus) continue;
      const ab = bodies[aName];
      if(!ab?.data?.ATMOSPHERE_PHYSICS_DATA) continue;
      const _aphys_H = (ab.data.ATMOSPHERE_PHYSICS_DATA.height || 0) * getAtmoDifficultyMult(ab.data);
      if(!Number.isFinite(_aphys_H) || _aphys_H <= 0) continue;
      const spA = _cullSp[aName];
      if(!spA || !Number.isFinite(spA.x) || !Number.isFinite(spA.y)) continue;
      const _aRawR = Number((ab.data.BASE_DATA||{}).radius);
      const _aIsZero = !Number.isFinite(_aRawR) || _aRawR <= 0;
      const _aBaseM = (!_aIsZero && _aRawR < 1e30) ? (_aRawR * getRadiusDifficultyMult(ab.data.BASE_DATA)) : 0;
      const _aphys_outerPx = (_aBaseM + _aphys_H) * _mvScl;
      if(!Number.isFinite(_aphys_outerPx) || _aphys_outerPx <= 0.5) continue;
      if(spA.x + _aphys_outerPx < 0 || spA.x - _aphys_outerPx > W || spA.y + _aphys_outerPx < 0 || spA.y - _aphys_outerPx > H) continue;
      if(_circleCoversVP(spA, _aphys_outerPx, W, H, diagPx)){
        ctx2.fillRect(0, 0, W, H);
      } else if(_aphys_outerPx > diagPx * 4){
        ctx2.save();
        _clipCircleFast(ctx2, spA, _aphys_outerPx, W, H, diagPx);
        ctx2.fillRect(0, 0, W, H);
        ctx2.restore();
      } else {
        ctx2.beginPath();
        ctx2.arc(spA.x, spA.y, _aphys_outerPx, 0, Math.PI * 2);
        ctx2.fill();
      }
    }
    ctx2.restore();
  }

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

    // Fixed icon sizes — unified between Render View and Map View, scaled by iconScale.
    // physR_px grows as you zoom in; once it exceeds the icon, the physical disc takes over.
    const iconR = getBodyIconRadius(b);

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
      const _ringEndPx = (Number(b.data.RINGS_DATA.endRadius) || 0) * radiusMult * scale * vpZ;
      const _ringRatio = (Number(b.data.RINGS_DATA.endRadius) || 0) / bodyRadius_m;
      const _rawRingR = Math.max(
        Number.isFinite(_ringEndPx) ? _ringEndPx : 0,
        (Number.isFinite(_ringRatio) && _ringRatio > 0) ? (r * _ringRatio) : 0
      );
      if(_rawRingR > 0){
        _cullR = Math.max(_cullR, _rawRingR);
        if(_accurateDepthMode){
          const _rZ = (Number(b.data.RINGS_DATA.positionZ) || 0) * radiusMult;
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
    const _isParallaxRing = _accurateDepthMode &&
      !!(b.data.RINGS_DATA && b.data.RINGS_DATA.ringsTexture && b.data.RINGS_DATA.ringsTexture !== 'None') &&
      Math.abs((Number(b.data.RINGS_DATA.positionZ) || 0) * radiusMult) > 1;
    const _myDepth = _bodyDepth[name] ?? 0;
    if(!b.isCenter && iconR >= physR_px && !_isCloudVfxCarrier(b) && !_isParallaxGrad && !_isParallaxRing){
      for(let _oi = 0; _oi < _drawnDiscs.length; _oi++){
        const _d = _drawnDiscs[_oi];
        if(_d.depth > _myDepth) continue; // deeper child must never cull shallower parent
        if(_d.r <= r * 1.05) continue; // not meaningfully bigger — no cull
        const _dx = sp.x - _d.x, _dy = sp.y - _d.y;
        if(Math.sqrt(_dx*_dx + _dy*_dy) < _d.r * 0.85){
          if(!_sfsDbgLogged['ovcull_'+name]){ _sfsDbgLogged['ovcull_'+name]=true; console.log(`[SFS|CULL] "${name}" icon hidden inside larger "${_d.name}" icon`); }
          return; // culled — smaller icon fully overlapped by a bigger one
        }
      }
    }
    if(!_isParallaxGrad && b.preset !== 'barycentre' && !isDayNightCarrier(name) && !_isCloudVfxCarrier(b) &&
       (!mapViewMode || _getBodyMapColorRGBA(b)[3] > 0)){
      _drawnDiscs.push({x: sp.x, y: sp.y, r, name, depth: _myDepth});
    }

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

    const _isInsignificantBody = b.data?.BASE_DATA?.significant === false;
    // In Map View, bodies with significant = false render with reduced marker opacity
    // while in marker mode (smoothly recovering to full opacity once zoomed into physical size).
    const _sigMarkerAlpha = (mapViewMode && _isInsignificantBody)
      ? (0.35 + 0.65 * Math.max(0, Math.min(1, (physR_px - iconR) / Math.max(1, iconR))))
      : 1;

    // -- Fast path for plain icon bodies in large scenes --------------------------
    if(_fastMode && r <= iconR && physR_px <= iconR && selectedBody !== name && mobileSelectedBody !== name &&
       !(typeof groupSelectMode !== 'undefined' && groupSelectMode &&
         typeof groupSelected !== 'undefined' && groupSelected.has(name)) &&
       _isPlainIconBody(b)){
      const _fA = bodyFadeA;
      const [_mcr, _mcg, _mcb, _mca] = _getBodyMapColorRGBA(b);
      const _fr = mapViewMode ? _mcr : Math.max(0, _mcr - 20);
      const _fg = mapViewMode ? _mcg : Math.max(0, _mcg - 20);
      const _fb = mapViewMode ? _mcb : Math.max(0, _mcb - 20);
      const _iconFade = mapViewMode ? (_mca * _sigMarkerAlpha) : Math.max(0, Math.min(1, 1 - (physR_px - 8) / 22)) * _mca;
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
    let _terrArcData = null;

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
        const _bCross = 6 * iconScale;
        const _bCirc  = 4 * iconScale;
        if(!_hideBaryMarker){
          ctx2.save();
          ctx2.globalAlpha = bodyFadeA * _sigMarkerAlpha;
          ctx2.strokeStyle = 'rgba(180,180,255,0.5)';
          ctx2.lineWidth = 1;
          ctx2.beginPath(); ctx2.moveTo(sp.x - _bCross, sp.y); ctx2.lineTo(sp.x + _bCross, sp.y); ctx2.stroke();
          ctx2.beginPath(); ctx2.moveTo(sp.x, sp.y - _bCross); ctx2.lineTo(sp.x, sp.y + _bCross); ctx2.stroke();
          ctx2.beginPath(); ctx2.arc(sp.x, sp.y, _bCirc, 0, Math.PI*2);
          ctx2.strokeStyle='rgba(180,180,255,0.35)'; ctx2.stroke();
          ctx2.restore();
        }
        const _bSelR = _hideBaryMarker ? Math.max(10, Math.min(_projAtmoOuterPx || _atmoOuterPx, diagPx * 0.45)) : Math.max(8, 10 * iconScale);
        if(selectedBody===name){ ctx2.beginPath(); polygonCircle(ctx2,_bDrawSp.x,_bDrawSp.y,_bSelR,64); ctx2.closePath(); ctx2.strokeStyle='rgba(80,180,255,0.75)'; ctx2.lineWidth=1.5; ctx2.setLineDash([3,3]); ctx2.stroke(); ctx2.setLineDash([]); }
        if(typeof groupSelectMode !== 'undefined' && groupSelectMode && typeof groupSelected !== 'undefined' && groupSelected.has(name)){ ctx2.beginPath(); polygonCircle(ctx2,_bDrawSp.x,_bDrawSp.y,_bSelR+1,64); ctx2.closePath(); ctx2.strokeStyle='rgba(255,155,40,0.9)'; ctx2.lineWidth=2; ctx2.setLineDash([3,3]); ctx2.stroke(); ctx2.setLineDash([]); }
        if(!_hideBaryMarker || labelFadeA > 0.01){
          const _bFontSz = Math.round(9 * iconScale);
          ctx2.fillStyle='rgba(150,200,240,0.7)'; ctx2.font=`${_bFontSz}px "JetBrains Mono",monospace`; ctx2.textAlign='center';
          ctx2.fillText(name, _bDrawSp.x, _bDrawSp.y + (_hideBaryMarker ? Math.min(_bSelR, 28) : (_bCross + _bFontSz + 3)));
        }
        ctx2.restore();
      });
      if(!_hasOwnVisuals){
        return; // finally block below restores ctx2
      }
    }

    // ── Rings (RINGS_DATA) — Normal View radial texture (Map View draws in global pre-pass) ──
    // Applies full positionZ (3D perspective + front/back depth sorting), power-of-2
    // distance-adaptive texture resolution capped at native width, strict visible-only
    // screen culling/arc drawing, and NO zoom-in fade-out.
    if(!mapViewMode && b.data.RINGS_DATA){
      const RD = b.data.RINGS_DATA;
      const startR_m = Number(RD.startRadius ?? 0);
      const endR_m   = Number(RD.endRadius   ?? 0);
      const ringTex  = RD.ringsTexture;
      if(ringTex && ringTex !== 'None' && Number.isFinite(startR_m) && Number.isFinite(endR_m) && startR_m >= 0 && endR_m > startR_m){
        const ringImg = textureCache[ringTex];
        const hasNativeImg = !!(ringImg && ringImg.complete && ringImg.naturalWidth > 0);
        const fallbackStrip = texPixelCache[ringTex + '_ring'];
        if(hasNativeImg || fallbackStrip){
          const _ringZ    = (Number(RD.positionZ) || 0) * radiusMult;
          const _ringProj = _projectZ(sp, _ringZ, false);
          if(_ringProj.visible){
            const ringScale = radiusMult * scale * vpZ * _ringProj.persp;
            const inner_px  = Math.max(0, ringScale * startR_m);
            const outer_px  = ringScale * endR_m;
            const _rCx = _ringProj.x, _rCy = _ringProj.y;

            if(Number.isFinite(inner_px) && Number.isFinite(outer_px) && outer_px > 0.5 && outer_px > inner_px){
              // Fast viewport intersection check before doing any texture sampling or depth queueing
              const _rnX = _rCx < 0 ? 0 : (_rCx > W ? W : _rCx);
              const _rnY = _rCy < 0 ? 0 : (_rCy > H ? H : _rCy);
              const _rMinD = Math.hypot(_rnX - _rCx, _rnY - _rCy);
              const _rMaxD = Math.max(
                Math.hypot(-_rCx, -_rCy),
                Math.hypot(W - _rCx, -_rCy),
                Math.hypot(W - _rCx, H - _rCy),
                Math.hypot(-_rCx, H - _rCy)
              );
              const _ringOnScreen = (_rMinD <= outer_px + 2) && (inner_px <= 0 || _rMaxD >= inner_px - 2);
              if(_ringOnScreen){
                const bandSpanPx = outer_px - inner_px;
                let stripData, stripLen, fullStopKey;
                if(hasNativeImg){
                  const nativeW = ringImg.naturalWidth;
                  const _texResCapR = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
                  const _ringCap = Math.min(nativeW, _texResCapR);
                  const ringTexSZ = _pickLodPoT(
                    `ring|${name}|${ringTex}`,
                    bandSpanPx,
                    nativeW,
                    _zoomSettled,
                    32,
                    _ringCap,
                    (sz) => !!drawViewport._ringSrcCache?.[`${ringTex}|${sz}`]
                  );
                  stripData = _getRingStripPoT(ringTex, ringImg, ringTexSZ);
                  stripLen = ringTexSZ;
                  fullStopKey = `${ringTex}|${ringTexSZ}`;
                } else {
                  stripData = fallbackStrip;
                  stripLen = 64;
                  fullStopKey = `${ringTex}|64`;
                }

                const _drawRingNow = () => {
                  _drawRingAnnulusTextured(
                    ctx2, _rCx, _rCy, inner_px, outer_px,
                    stripData, stripLen, W, H, diagPx, fullStopKey
                  );
                };

                if(_depthQueue){
                  // Negative positionZ sits in front of the planet (layer 1, order 200, Z-sorted with front clouds);
                  // zero/positive positionZ sits behind the planet (layer 0, order 0, Z-sorted with atmospheres/rings).
                  if(_ringZ < 0){
                    _runDepth(1, 200, _ringZ, 1, _drawRingNow);
                  } else {
                    _runDepth(0, 0, _ringZ, 4, _drawRingNow);
                  }
                } else if(_ringZ < 0){
                  const _fadeA = bodyFadeA;
                  _ringDeferred.push({
                    z: _ringZ,
                    fn: () => {
                      ctx2.save();
                      ctx2.globalAlpha = _fadeA;
                      try { _drawRingNow(); } finally { ctx2.restore(); }
                    }
                  });
                } else {
                  _drawRingNow();
                }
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
    const _atmoSizeForFade = (!mapViewMode && _accurateDepthMode) ? _projAtmoOuterPx : _atmoOuterPx;
    const atmoFade = Math.max(0, Math.min(1, (_atmoSizeForFade - _atmoLod) / Math.max(_atmoLod, 0.01)));

    // ── Surface base fill — fallback only when polar atmosphere won't draw inner disc ──
    const atmoTex0 = b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture;
    const _atmoSrcReady0 = !!(
      !mapViewMode &&
      envFlags.atmo &&
      _hasVisualGrad &&
      atmoTex0 && atmoTex0 !== 'None' &&
      textureCache[atmoTex0]?.complete &&
      textureCache[atmoTex0].naturalWidth > 0
    );
    if(!mapViewMode && !_atmoSrcReady0 && atmoFade > 0 && _atmoProj.visible && !_effectiveHasTerrain && !(_accurateDepthMode && (_gradOnly || _isVfxZero)) &&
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

    if(!mapViewMode && envFlags.atmo && _atmoProj.visible && atmoFade > 0 && b.data.ATMOSPHERE_VISUALS_DATA?.GRADIENT){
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
                // Detect whether the atmosphere texture is purely 1D radial (uniform across X)
                let isUniformX = sc.width <= 1;
                if(!isUniformX){
                  isUniformX = true;
                  const rowStep = Math.max(1, Math.floor(sc.height / 24));
                  const colStep = Math.max(1, Math.floor(sc.width / 32));
                  outerAtmoCheck:
                  for(let iy = 0; iy < sc.height; iy += rowStep){
                    const base = (iy * sc.width) * 4;
                    const r0 = srcD[base], g0 = srcD[base+1], b0 = srcD[base+2], a0 = srcD[base+3];
                    for(let ix = colStep; ix < sc.width; ix += colStep){
                      const ii = (iy * sc.width + ix) * 4;
                      if(Math.abs(srcD[ii] - r0) > 2 || Math.abs(srcD[ii+1] - g0) > 2 ||
                         Math.abs(srcD[ii+2] - b0) > 2 || Math.abs(srcD[ii+3] - a0) > 2){
                        isUniformX = false;
                        break outerAtmoCheck;
                      }
                    }
                    const lastI = (iy * sc.width + sc.width - 1) * 4;
                    if(Math.abs(srcD[lastI] - r0) > 2 || Math.abs(srcD[lastI+1] - g0) > 2 ||
                       Math.abs(srcD[lastI+2] - b0) > 2 || Math.abs(srcD[lastI+3] - a0) > 2){
                      isUniformX = false;
                      break outerAtmoCheck;
                    }
                  }
                }
                _atmoSrc = {
                  data: isUniformX ? null : srcD,
                  w: sc.width, h: sc.height,
                  isUniformX,
                  innerRGBA: [rSum/cnt+.5|0, gSum/cnt+.5|0, bSum/cnt+.5|0, aSum/cnt+.5|0]
                };
                _objCacheSet(drawViewport._atmoSrcCache, atmoTex, _atmoSrc, 32);
              }
              const {data: srcD, w: SW, h: SH, isUniformX, innerRGBA} = _atmoSrc;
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
              } else if(isUniformX){
                // ── 1D radial atmosphere: PoT height LOD (32..nativeH, capped by user limit) ──
                const _atmoInnerPx = _isVfxZero ? 0 : _projPhysR_px;
                const _atmoBandPx = Math.max(1, drawR - _atmoInnerPx);
                const _atmoUserCap = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
                const _atmo1DCap = Math.min(SH, _atmoUserCap);
                const atmoStripSZ = _pickLodPoT(
                  `atmo1d|${name}|${atmoTex}`,
                  _atmoBandPx,
                  SH,
                  _zoomSettled,
                  32,
                  _atmo1DCap,
                  (sz) => !!drawViewport._atmoStripCache?.[`${atmoTex}|${sz}`]
                );
                const atmoStripData = _getAtmoStripPoT(atmoTex, srcImg, atmoStripSZ);
                const atmoStopKey = `a1d|${atmoTex}|${atmoStripSZ}`;
                _runDepth(0, 0, _gradZ, 2, () => {
                  ctx2.save();
                  ctx2.globalAlpha *= atmoFade;
                  ctx2.globalCompositeOperation = 'source-over';
                  _drawAtmoRadial1D(ctx2, _atmoSp.x, _atmoSp.y, _atmoInnerPx, drawR, atmoStripData, atmoStripSZ, W, H, diagPx, atmoStopKey);
                  ctx2.restore();
                });
              } else {
                // ── 2D textured atmosphere: PoT resolution LOD (128..nativeMax, capped by user limit) ──
                const fullD = drawR * 2;
                const discL = _atmoSp.x - drawR, discT = _atmoSp.y - drawR;
                const dstX = Math.max(0, discL);
                const dstY = Math.max(0, discT);
                const dstR = Math.min(W, discL + fullD);
                const dstB = Math.min(H, discT + fullD);
                const dstW = dstR - dstX;
                const dstH = dstB - dstY;
                if(dstW > 0 && dstH > 0){
                  const innerFracClamped = Math.min(0.999, innerFrac);
                  const innerFracQ = (Math.round(innerFracClamped * 200) / 200).toFixed(3);
                  const nativeAtmoMax = Math.max(SW, SH);
                  const _atmoUserCap = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
                  const _atmo2DCap = Math.min(nativeAtmoMax, _atmoUserCap);
                  if(!drawViewport._atmoPolarCache) drawViewport._atmoPolarCache = {};
                  const targetSZ = _pickLodPoT(
                    `atmo2d|${name}|${atmoTex}`,
                    fullD,
                    nativeAtmoMax,
                    _zoomSettled,
                    128,
                    _atmo2DCap,
                    (sz) => sz <= 1024 && !!drawViewport._atmoPolarCache[`${atmoTex}|${innerFracQ}|${sz}`]
                  );

                  if(targetSZ > 1024 && _camSettled){
                    // High-res settled mode (>1024px): rasterize ONLY the visible viewport crop
                    // at exact targetSZ density — avoids 4096x4096 offscreen canvases & huge LUTs.
                    const tDstX = Math.max(0, Math.floor(discL));
                    const tDstY = Math.max(0, Math.floor(discT));
                    const tDstR = Math.min(W, Math.ceil(discL + fullD));
                    const tDstB = Math.min(H, Math.ceil(discT + fullD));
                    const tDstW = tDstR - tDstX;
                    const tDstH = tDstB - tDstY;
                    if(tDstW > 0 && tDstH > 0){
                      const effScale = Math.min(1, targetSZ / fullD);
                      const tileW = Math.max(1, Math.ceil(tDstW * effScale));
                      const tileH = Math.max(1, Math.ceil(tDstH * effScale));
                      if(!drawViewport._atmoTileCache) drawViewport._atmoTileCache = {};
                      const tileKey = `${atmoTex}|${innerFracQ}|${targetSZ}|${_atmoSp.x.toFixed(1)}|${_atmoSp.y.toFixed(1)}|${drawR.toFixed(1)}|${tDstX},${tDstY},${tileW}x${tileH}`;
                      let tileCanvas = _objCacheGet(drawViewport._atmoTileCache, tileKey);
                      if(!tileCanvas){
                        tileCanvas = document.createElement('canvas');
                        tileCanvas.width = tileW; tileCanvas.height = tileH;
                        const pCtx = tileCanvas.getContext('2d');
                        const outD = pCtx.createImageData(tileW, tileH);
                        const od = outD.data;
                        const _invBand = 1 / (1 - innerFracClamped);
                        const invDrawR = 1 / drawR;
                        const invTAU = 1 / (Math.PI * 2);
                        const stepX = tDstW / tileW;
                        const stepY = tDstH / tileH;
                        for(let py = 0; py < tileH; py++){
                          const dy = (tDstY + (py + 0.5) * stepY) - _atmoSp.y;
                          const dy2 = dy * dy;
                          const rowOff = py * tileW;
                          for(let px = 0; px < tileW; px++){
                            const dx = (tDstX + (px + 0.5) * stepX) - _atmoSp.x;
                            const radFrac = Math.sqrt(dx * dx + dy2) * invDrawR;
                            if(radFrac > 1.0) continue;
                            let a = Math.atan2(dy, dx) * invTAU; if(a < 0) a += 1;
                            const u = (1 - a) % 1;
                            const sx = Math.min(SW - 1, Math.max(0, Math.round(u * (SW - 1))));
                            const oi = (rowOff + px) * 4;
                            if(radFrac <= innerFracClamped){
                              const si = ((SH - 1) * SW + sx) * 4;
                              od[oi]=srcD[si]; od[oi+1]=srcD[si+1]; od[oi+2]=srcD[si+2]; od[oi+3]=srcD[si+3];
                              continue;
                            }
                            const t = (radFrac - innerFracClamped) * _invBand;
                            const texRowF = (1 - t) * (SH - 1);
                            const sy0 = Math.min(SH - 1, Math.max(0, Math.floor(texRowF)));
                            const sy1 = Math.min(SH - 1, sy0 + 1);
                            const fy  = texRowF - sy0;
                            const si0 = (sy0 * SW + sx) * 4;
                            const si1 = (sy1 * SW + sx) * 4;
                            od[oi]   = srcD[si0]   + (srcD[si1]   - srcD[si0])   * fy + 0.5 | 0;
                            od[oi+1] = srcD[si0+1] + (srcD[si1+1] - srcD[si0+1]) * fy + 0.5 | 0;
                            od[oi+2] = srcD[si0+2] + (srcD[si1+2] - srcD[si0+2]) * fy + 0.5 | 0;
                            od[oi+3] = srcD[si0+3] + (srcD[si1+3] - srcD[si0+3]) * fy + 0.5 | 0;
                          }
                        }
                        pCtx.putImageData(outD, 0, 0);
                        _objCacheSet(drawViewport._atmoTileCache, tileKey, tileCanvas, 8);
                      }
                      _runDepth(0, 0, _gradZ, 2, () => {
                        ctx2.save();
                        ctx2.globalAlpha *= atmoFade;
                        ctx2.globalCompositeOperation = 'source-over';
                        _clipCircleFast(ctx2, _atmoSp, drawR, W, H, diagPx);
                        ctx2.imageSmoothingEnabled = true;
                        ctx2.imageSmoothingQuality = 'high';
                        ctx2.drawImage(tileCanvas, tDstX, tDstY, tDstW, tDstH);
                        ctx2.restore();
                      });
                    }
                  } else {
                    const SZ = Math.min(1024, targetSZ);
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
                    _runDepth(0, 0, _gradZ, 2, () => {
                      ctx2.save();
                      ctx2.globalAlpha *= atmoFade;
                      ctx2.globalCompositeOperation = 'source-over';
                      _clipCircleFast(ctx2, _atmoSp, drawR, W, H, diagPx);
                      const pSZ = polarCanvas.width;
                      const scaleP = pSZ / fullD;
                      const srcX = (dstX - discL) * scaleP;
                      const srcY = (dstY - discT) * scaleP;
                      const srcW = dstW * scaleP;
                      const srcH = dstH * scaleP;
                      ctx2.imageSmoothingEnabled = true;
                      ctx2.imageSmoothingQuality = _zoomSettled ? 'high' : 'low';
                      ctx2.drawImage(polarCanvas, srcX, srcY, srcW, srcH, dstX, dstY, dstW, dstH);
                      ctx2.restore();
                    });
                  }
                }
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
    const texImg = !mapViewMode && envFlags.surface && ptex && ptex !== 'None' && textureCache[ptex]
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
    const _showHeightmaps = mapViewMode || envFlags.heightmaps;
    const terrainDrawThreshold = mapViewMode ? Math.max(4, iconR) : (hasWater ? 80 : 6);
    const _terrR_m = Math.max(1, bodyRadius_m * radiusMult);
    const _dispR_px = Math.max(r, physR_px);
    const _detailMult = Math.max(0.05, _effectiveDetailFrac(name));

    // Prepare zoom-adaptive, visible-only CLOD terrain geometry for this frame
    if(!_showHeightmaps) delete bodyTerrainPeakPx[name];
    const _frameTerr = (_showHeightmaps && _effectiveHasTerrain && physR_px >= terrainDrawThreshold && (mapViewMode || LOD > 0))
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

    let _waterDrawn = false;
    let _waterEdgeInfo = null;
    let _bodyWaterUnionPath = undefined;
    if(mapViewMode || ((b.preset === 'star' || b.preset === 'blackhole') && !_isVfxZero) || !(_accurateDepthMode && (_gradOnly || _isVfxZero || _isPureVfxCarrier) && !_effectiveHasTerrain)){
    _runDepth(1, 10, 0, 0, () => {
    // ── Step 1: Base fill — terrain polygon or flat/icon disc ─────────────────
    {
      const mc_disc = b.data.BASE_DATA?.mapColor;
      const _terrainDrawn = !!(_frameTerr && !_frameTerr.offscreen &&
        drawTerrainBody(ctx2, b, name, sp, _dispR_px, _terrR_m, mc_disc, _frameTerr, mapViewMode ? null : texImg));

      if(mapViewMode && _terrainDrawn && b.data.WATER_DATA && !_frameTerr.interiorSolid){
        _drawMapWaterStrips(ctx2, b, sp, _dispR_px, _terrR_m, _frameTerr);
      }

      // Surface rocks — SFS DynamicTerrain.GenerateRocks (Normal View only)
      if(!mapViewMode && _terrainDrawn && !_frameTerr.interiorSolid && envFlags.rocks && b.data.TERRAIN_DATA?.rocks && typeof drawSurfaceRocks === 'function'){
        const _rockSamples = _frameTerr.sampleData;
        if(_rockSamples && _rockSamples.heights){
          drawSurfaceRocks(ctx2, b, name, sp, _dispR_px, _terrR_m, W, H, _rockSamples, _settled);
        }
      }

      if(!_terrainDrawn){
        if(mapViewMode){
          const [mr, mg, mb, ma] = _getBodyMapColorRGBA(b);
          const _mapMarkerA = ma * _sigMarkerAlpha;
          if(_mapMarkerA > 0 && Number.isFinite(sp.x) && Number.isFinite(sp.y) && Number.isFinite(r) && r > 0){
            ctx2.save();
            ctx2.globalAlpha *= _mapMarkerA;
            ctx2.fillStyle = `rgb(${mr},${mg},${mb})`;
            if(_circleCoversVP(sp, r, W, H, diagPx)){
              ctx2.fillRect(0, 0, W, H);
            } else if(r > diagPx * 4){
              _clipCircleFast(ctx2, sp, r, W, H, diagPx);
              ctx2.fillRect(0, 0, W, H);
            } else {
              ctx2.beginPath(); ctx2.arc(sp.x, sp.y, r, 0, Math.PI * 2); ctx2.fill();
            }
            ctx2.restore();
          }
        } else if(_effectiveHasTerrain && physR_px > terrainDrawThreshold){
          if(!envFlags.heightmaps){
            bodyTerrainPeakPx[name] = _dispR_px;
            const [mr, mg, mb, ma] = _safeMapRGBA(mc_disc);
            if(ma > 0){
              ctx2.save();
              ctx2.globalAlpha *= ma;
              _clipCircleFast(ctx2, sp, _dispR_px, W, H, diagPx);
              ctx2.fillStyle = `rgb(${mr},${mg},${mb})`;
              ctx2.fillRect(0, 0, W, H);
              ctx2.restore();
            }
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
        const [mr, mg, mb, ma] = isBarycentre ? [102, 102, 136, 1] : _safeMapRGBA(mc);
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
        const iconFade = (_effectiveHasTerrain
          ? 1
          : Math.max(0, Math.min(1, 1 - (physR_px - 8) / 22))) * ma;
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
    if(!mapViewMode && texImg && physR_px > 1 && !_arcInfo?.offscreen){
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

      const nativeW = texImg.naturalWidth, nativeH = texImg.naturalHeight;
      const nativeMaxTex = Math.max(nativeW, nativeH);
      const _ptUserCap = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
      const _ptCap = Math.min(nativeMaxTex, _ptUserCap);
      const _ptScreenDiam = drawHalf * 2;
      if(!drawViewport._planetTexCache) drawViewport._planetTexCache = {};
      const _ptLodKey = `ptx|${name}|${ptex}`;
      const planetTexSZ = _pickLodPoT(
        _ptLodKey, _ptScreenDiam, nativeMaxTex, _settled, 128, _ptCap,
        (sz) => sz >= nativeMaxTex || !!drawViewport._planetTexCache[`ptxMip|${ptex}|${sz}`]
      );

      // Use native texImg directly when zoomed in to/past native resolution;
      // use downscaled PoT mipmap when the planet occupies fewer pixels on screen.
      let srcTex = texImg;
      let srcW = nativeW, srcH = nativeH;
      if(planetTexSZ < nativeMaxTex){
        const mipKey = `ptxMip|${ptex}|${planetTexSZ}`;
        let mipCanvas = _objCacheGet(drawViewport._planetTexCache, mipKey);
        if(!mipCanvas){
          const scaleMip = planetTexSZ / nativeMaxTex;
          const mw = Math.max(1, Math.round(nativeW * scaleMip));
          const mh = Math.max(1, Math.round(nativeH * scaleMip));
          mipCanvas = document.createElement('canvas');
          mipCanvas.width = mw; mipCanvas.height = mh;
          const mCtx = mipCanvas.getContext('2d');
          mCtx.imageSmoothingEnabled = true;
          mCtx.imageSmoothingQuality = 'high';
          mCtx.drawImage(texImg, 0, 0, mw, mh);
          _objCacheSet(drawViewport._planetTexCache, mipKey, mipCanvas, 48);
        }
        srcTex = mipCanvas;
        srcW = mipCanvas.width;
        srcH = mipCanvas.height;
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
          // Map dest rect back to source UV (PoT mipmap or native texture)
          const toSrcX = srcW / (drawHalf*2), toSrcY = srcH / (drawHalf*2);
          const sx = Math.max(0, (dx + drawHalf) * toSrcX);
          const sy = Math.max(0, (dy + drawHalf) * toSrcY);
          const sw = Math.min(srcW - sx, dw * toSrcX);
          const sh = Math.min(srcH - sy, dh * toSrcY);
          if (sw > 0 && sh > 0)
            ctx2.drawImage(srcTex, sx, sy, sw, sh, dx, dy, dw, dh);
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
    if(!mapViewMode && envFlags.surface && b.data.TERRAIN_DATA && LOD >= 2 && !_arcInfo?.offscreen){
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

          // Pre-sample surface A/B textures at PoT resolution capped by each texture's native size
          function ensurePixels(img) {
            if(!img) return;
            const natMax = Math.max(img.naturalWidth || 128, img.naturalHeight || 128);
            const targetSz = _zoomPowerOf2Size(Math.round(256 * _detailFracSurf), natMax, 64);
            if(img._spx && img._spxSz === targetSz) return;
            const tc = document.createElement('canvas'); tc.width = tc.height = targetSz;
            tc.getContext('2d').drawImage(img, 0, 0, targetSz, targetSz);
            img._spx   = tc.getContext('2d').getImageData(0,0,targetSz,targetSz).data;
            img._spxSz = targetSz;
          }
          ensurePixels(saImg); ensurePixels(sbImg);

          function sampleTex(img, u, v) {
            const sz = img._spxSz || 128;
            const tx = (((u % 1) + 1) % 1 * sz) | 0;
            const ty = (((v % 1) + 1) % 1 * sz) | 0;
            const i4 = (ty * sz + tx) * 4;
            return [img._spx[i4]/255, img._spx[i4+1]/255, img._spx[i4+2]/255];
          }

          // ── Polar-mapped surface layer canvas (zoom-independent PoT resolution) ──
          // Compute maximum outer radius in meters so the cached offscreen canvas is
          // completely independent of continuous zoom and only rebuilds across PoT tiers.
          let _mnH_m = 0, _mxH_m = 0;
          if(terrRes && terrRes.heights){
            for(let _hi = 0; _hi < terrRes.heights.length; _hi++){
              const _hh = terrRes.heights[_hi];
              if(_hh < _mnH_m) _mnH_m = _hh;
              if(_hh > _mxH_m) _mxH_m = _hh;
            }
          }
          const _surfMaxM = Math.max(radius_m + layerM, radius_m + _mxH_m + layerM);
          const _surfDrawHalf = discR_px * (_surfMaxM / radius_m);
          const _surfScreenDiam = _surfDrawHalf * 2 * _detailFracSurf;
          const _surfUserCap = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
          const _nativeSurfCap = Math.min(1024, _surfUserCap, Math.max(
            saImg ? Math.max(saImg.naturalWidth, saImg.naturalHeight) : 0,
            sbImg ? Math.max(sbImg.naturalWidth, sbImg.naturalHeight) : 0,
            128
          ));

          const _liveArcKeyPart = (terrRes && terrRes.arcCulled)
            ? `${terrRes.arcStart.toFixed(2)},${terrRes.arcEnd.toFixed(2)}`
            : (terrRes ? 'full' : 'none');
          if (!drawViewport._lastArcKey) drawViewport._lastArcKey = {};
          const _arcKeyPart = _settled
            ? (drawViewport._lastArcKey[name] = _liveArcKeyPart)
            : (drawViewport._lastArcKey[name] || _liveArcKeyPart);
          const _texSzKey = `${saImg?saImg._spxSz:0}_${sbImg?sbImg._spxSz:0}`;
          const _surfKeyBase = `sAB4|${name}|${radius_m.toFixed(0)}|${_surfMaxM.toFixed(0)}|${saName}|${sbName}|${layerM}|${maxFadeV}|${minFadeV}|${N}|${_texSzKey}|${blendArr?1:0}|${_arcKeyPart}|${saAbsX}|${saAbsY}|${sbAbsX}|${sbAbsY}|${_lodA}|${_lodB}`;
          if(!drawViewport._surfCache) drawViewport._surfCache = {};
          if(!drawViewport._surfCacheOrder) drawViewport._surfCacheOrder = [];

          const _surfSZ = _pickLodPoT(
            `surf|${name}`, _surfScreenDiam, _nativeSurfCap, _settled, 128, _nativeSurfCap,
            (sz) => !!drawViewport._surfCache[`${_surfKeyBase}|${sz}`]
          );
          const _surfCx = _surfSZ / 2, _surfCy = _surfSZ / 2;
          const cKey = `${_surfKeyBase}|${_surfSZ}`;
          let surfOff = drawViewport._surfCache[cKey];

          if(!surfOff){
            surfOff = document.createElement('canvas');
            surfOff.width = surfOff.height = _surfSZ;
            const sc = surfOff.getContext('2d');
            const imgData = sc.createImageData(_surfSZ, _surfSZ);
            const pix = imgData.data;

            const _mPerPx = _surfMaxM / _surfCx;
            const _pxPerM_c = _surfCx / _surfMaxM;
            const _dMin = Math.max(0, (radius_m + _mnH_m) * _pxPerM_c - 2);
            const _dMax = _surfCx + 2;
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
                const distM = Math.sqrt(distSq) * _mPerPx;

                const rawAngle = Math.atan2(-dy, dx);
                const angle01  = ((rawAngle / (Math.PI*2)) + 1) % 1;
                let surfR_m = radius_m;
                if(terrRes && terrRes.heights){
                  const hN = terrRes.heights.length;
                  let hIdx;
                  if (terrRes.arcCulled) {
                    const TWO_PI = Math.PI * 2;
                    let a = rawAngle;
                    while (a < terrRes.arcStart) a += TWO_PI;
                    while (a > terrRes.arcEnd) a -= TWO_PI;
                    if (a < terrRes.arcStart || a > terrRes.arcEnd) {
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
                    surfR_m = radius_m + h;
                  }
                }
                const outerR_m = surfR_m + layerM;

                if(distM < surfR_m || distM > outerR_m) continue;

                const depthT = layerM > 0 ? (outerR_m - distM) / layerM : 0;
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

          // Draw only the visible screen sub-rect of surfOff
          const _sDx = Math.max(sp.x - _surfDrawHalf, -1);
          const _sDy = Math.max(sp.y - _surfDrawHalf, -1);
          const _sDw = Math.min(sp.x + _surfDrawHalf, W + 1) - _sDx;
          const _sDh = Math.min(sp.y + _surfDrawHalf, H + 1) - _sDy;
          if(_sDw > 0 && _sDh > 0){
            const _sToSrc = _surfSZ / (_surfDrawHalf * 2);
            const _sSx = Math.max(0, (_sDx - (sp.x - _surfDrawHalf)) * _sToSrc);
            const _sSy = Math.max(0, (_sDy - (sp.y - _surfDrawHalf)) * _sToSrc);
            const _sSw = Math.min(_surfSZ - _sSx, _sDw * _sToSrc);
            const _sSh = Math.min(_surfSZ - _sSy, _sDh * _sToSrc);
            if(_sSw > 0 && _sSh > 0){
              ctx2.save();
              ctx2.globalAlpha *= surfFade;
              ctx2.globalCompositeOperation = 'multiply';
              ctx2.imageSmoothingEnabled = true;
              ctx2.imageSmoothingQuality = _zoomSettled ? 'high' : 'low';
              ctx2.drawImage(surfOff, _sSx, _sSy, _sSw, _sSh, _sDx, _sDy, _sDw, _sDh);
              ctx2.restore();
            }
          }
        }
      }
    }

    if(!mapViewMode && envFlags.water && atmoFade > 0 && b.data.WATER_DATA){
      const WD = b.data.WATER_DATA;
      const maskTex = WD.oceanMaskTexture;
      const maskImg = maskTex && maskTex !== 'None' && textureCache[maskTex];
      if(maskImg && maskImg.complete && maskImg.naturalWidth > 0){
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
          const sandC   = WD.sand    || {r:.9, g:.86,b:.81,a:1};
          const shalC   = WD.shallow || {r:.1, g:.68,b:1,  a:.4};
          const deepC   = WD.deep    || {r:.1, g:.15,b:.55,a:1};
          const colorSig = [sandC.r,sandC.g,sandC.b,sandC.a,shalC.r,shalC.g,shalC.b,shalC.a,
                            deepC.r,deepC.g,deepC.b,deepC.a].map(v=>v.toFixed(3)).join(',');
          if(!drawViewport._waterCache) drawViewport._waterCache = {};
          const nativeWaterMax = Math.max(maskImg.naturalWidth, maskImg.naturalHeight);
          const _waterUserCap = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
          const _waterCap = Math.min(nativeWaterMax, _waterUserCap);
          // Power-of-2 waterMask LOD (128, 256, 512, 1024, ...) capped at native texture size
          // and optional user resolution limit, with settle-gated upgrades and hysteresis.
          const SZ = _pickLodPoT(
            `water|${name}|${maskTex}`, wtDrawHalf * 2, nativeWaterMax, _settled, 128, _waterCap,
            (sz) => !!drawViewport._waterCache[`${maskTex}|${sz}|${colorSig}`]
          );
          const cacheKey = `${maskTex}|${SZ}|${colorSig}`;
          let wCanvas = _objCacheGet(drawViewport._waterCache, cacheKey);
          if(!wCanvas){
            wCanvas = document.createElement('canvas');
            wCanvas.width = wCanvas.height = SZ;
            const wx2 = wCanvas.getContext('2d');
            const mc = document.createElement('canvas');
            mc.width = mc.height = SZ;
            const mx2 = mc.getContext('2d');
            mx2.drawImage(maskImg, 0, 0, SZ, SZ);
            const mData = mx2.getImageData(0, 0, SZ, SZ).data;
            const oData = wx2.createImageData(SZ, SZ);
            const od = oData.data;
            const cx = SZ/2, cy = SZ/2, cr = SZ/2;
            const cr2 = cr * cr;
            for(let py=0; py<SZ; py++){
              const dy = py - cy;
              const dy2 = dy * dy;
              for(let px2=0; px2<SZ; px2++){
                const dx = px2 - cx;
                if(dx*dx + dy2 > cr2) continue;
                const idx = (py*SZ + px2)*4;
                const maskVal = mData[idx];
                if(maskVal >= 128) continue;
                let r2,g2,b2,a2;
                if(maskVal < 124){
                  r2=deepC.r; g2=deepC.g; b2=deepC.b; a2=deepC.a;
                } else if(maskVal < 126){
                  const t=(maskVal-124)/2;
                  r2=deepC.r+(shalC.r-deepC.r)*t; g2=deepC.g+(shalC.g-deepC.g)*t;
                  b2=deepC.b+(shalC.b-deepC.b)*t; a2=deepC.a+(shalC.a-deepC.a)*t;
                } else {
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
            _objCacheSet(drawViewport._waterCache, cacheKey, wCanvas, 32);
          }

          ctx2.save();
          _clipCircleFast(ctx2, sp, wtClipR, W, H, diagPx);
          ctx2.globalAlpha *= waterAlpha;
          ctx2.translate(sp.x, sp.y);
          ctx2.rotate(wtRotRad);
          // Screen-bounds UV crop in rotated local space so zoomed-in water skips off-screen pixels
          { const cosR = Math.cos(-wtRotRad), sinR = Math.sin(-wtRotRad);
            const corners = [[0,0],[W,0],[0,H],[W,H]];
            let lxMn=Infinity,lxMx=-Infinity,lyMn=Infinity,lyMx=-Infinity;
            for (const [ccx,ccy] of corners) {
              const lx = ccx - sp.x, ly = ccy - sp.y;
              const rx = cosR*lx - sinR*ly, ry = sinR*lx + cosR*ly;
              if(rx<lxMn)lxMn=rx; if(rx>lxMx)lxMx=rx;
              if(ry<lyMn)lyMn=ry; if(ry>lyMx)lyMx=ry;
            }
            const dx = Math.max(-wtDrawHalf, lxMn - 1), dy = Math.max(-wtDrawHalf, lyMn - 1);
            const dw = Math.min(wtDrawHalf, lxMx + 1) - dx, dh = Math.min(wtDrawHalf, lyMx + 1) - dy;
            if (dw > 0 && dh > 0) {
              const toSrc = SZ / (wtDrawHalf * 2);
              const sx = Math.max(0, (dx + wtDrawHalf) * toSrc);
              const sy = Math.max(0, (dy + wtDrawHalf) * toSrc);
              const sw = Math.min(SZ - sx, dw * toSrc);
              const sh = Math.min(SZ - sy, dh * toSrc);
              if (sw > 0 && sh > 0){
                ctx2.drawImage(wCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
                if(waterAlpha > 0.01){
                  _waterDrawn = true;
                  _waterEdgeInfo = { maskTex, maskImg, wtRotRad, wtCutoutAbs, wtClipR, wtDrawHalf };
                }
              }
            }
          }
          ctx2.restore();
        }
      }
    }

    // ── Terrain Texture C — tiled close-up detail overlay ──────────────────
    if(!mapViewMode && envFlags.surface && b.data.TERRAIN_DATA && !_arcInfo?.offscreen){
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
            const natW = tcImg.naturalWidth, natH = tcImg.naturalHeight;
            const natMax = Math.max(natW, natH);
            const _tcUserCap = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
            const _tcCap = Math.min(natMax, _tcUserCap);
            const tileScreenMax = Math.max(tileW_px, tileH_px) * _detailFracC;
            if(!drawViewport._tcDownCache) drawViewport._tcDownCache = {};
            const targetPoT = _pickLodPoT(
              `tc|${name}|${tcName}`, tileScreenMax, natMax, _settled, 128, _tcCap,
              (sz) => sz >= natMax || !!drawViewport._tcDownCache[`tcDown|${tcName}|${sz}`]
            );
            if(targetPoT >= natMax) return tcImg;
            const _ckC = `tcDown|${tcName}|${targetPoT}`;
            let _dc = _objCacheGet(drawViewport._tcDownCache, _ckC);
            if(!_dc){
              const sc = targetPoT / natMax;
              const _tcSz = Math.max(4, Math.round(natW * sc));
              const _tcSzH = Math.max(4, Math.round(natH * sc));
              _dc = document.createElement('canvas');
              _dc.width = _tcSz; _dc.height = _tcSzH;
              const dCtx = _dc.getContext('2d');
              dCtx.imageSmoothingEnabled = true;
              dCtx.imageSmoothingQuality = 'high';
              dCtx.drawImage(tcImg, 0, 0, _tcSz, _tcSzH);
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
    if(!mapViewMode && envFlags.edgeShading !== false && (_effectiveHasTerrain || _waterDrawn) && !_isVfxZero && !b.isCenter &&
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

      let _edgeTcp = envFlags.heightmaps && (_frameTerr?.path || (physR_px > terrainDrawThreshold && _terrainClipPath(b, name, sp, _dispEdgeR, _edgeR_m, terrN, _arcInfo)));
      // When water is rendered, terrain may be lowered below sea level (e.g. WATER_DATA.lowerTerrain).
      // Expand the edge-shading clip silhouette to the union of terrain and sea-level water so
      // ocean limbs receive the exact same darkening without clipping at the submerged seabed.
      if(_edgeTcp && _waterDrawn && _waterEdgeInfo && _frameTerr){
        if(_bodyWaterUnionPath === undefined){
          _bodyWaterUnionPath = _buildWaterUnionEdgePath(sp, _dispEdgeR, _edgeR_m, _frameTerr, _waterEdgeInfo, W, H);
        }
        if(_bodyWaterUnionPath) _edgeTcp = _bodyWaterUnionPath;
      }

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
    if(!mapViewMode && envFlags.clouds && _atmoProj.visible){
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
              let cldFade = Math.max(0, Math.min(1, (atmoDisk_px - cldThr) / Math.max(cldThr, 0.01)));
              // Negative GRADIENT.positionZ puts the cloud layer in front of z=0;
              // fade smoothly to 0 as camera view distance zooms past |positionZ|.
              if(_atmoGradZ < 0){
                const _cldAbsZ = Math.abs(_atmoGradZ);
                cldFade *= Math.max(0, Math.min(1, (_viewDist_m - _cldAbsZ) / Math.max(1, _cldAbsZ * 0.5)));
              }
              if(cldFade > 0.01){
                const baseAlpha = Math.min(rawAlpha, 1) * cldFade;
                const numTiles = Math.max(1, Math.ceil((R_eff_px + startH_m) * 6.283185307 / widthM - 1e-6));
                const cloudSizeY = (R_eff_px + gradH_cld) / cloudH_m;
                const cloudStartY_val = (R_eff_px + startH_m + gradH_cld) / gradH_cld - 1;

                if(!drawViewport._cldDbg) drawViewport._cldDbg = {};
                if(!drawViewport._cldDbg[name]){ drawViewport._cldDbg[name]=true; console.log(`[CLD] ${name}: R=${R_eff_px}, startH=${startH_m}, cloudH=${cloudH_m}, gradH=${gradH_cld}, numTiles=${numTiles}, cloudSizeY=${cloudSizeY.toFixed(3)}, cloudStartY=${cloudStartY_val.toFixed(3)} | PIXELS: physR_px=${physR_px.toFixed(2)}, atmoDisk_px=${atmoDisk_px.toFixed(2)}, outer/inner ratio=${(atmoDisk_px/Math.max(1e-6,inner_px)).toFixed(4)} (theoretical (R+gradH)/R=${(atmoOuter_m/R_eff_px).toFixed(4)})`); }

                const fullD = outer_px * 2;
                const discL = _atmoSp.x - outer_px, discT = _atmoSp.y - outer_px;
                const dstX = Math.max(0, discL), dstY = Math.max(0, discT);
                const dstW = Math.min(W, discL + fullD) - dstX;
                const dstH = Math.min(H, discT + fullD) - dstY;
                if(dstW > 0 && dstH > 0){
                  // Power-of-2 cloud LOD (128, 256, 512, 1024, 2048, ...) capped at native
                  // cloud texture resolution (accounting for angular tiling) and optional user limit.
                  const twNative = srcImg.naturalWidth, thNative = srcImg.naturalHeight;
                  const nativeCloudMax = numTiles > 1
                    ? Math.min(8192, Math.max(twNative, thNative, Math.round((twNative * numTiles) / Math.PI)))
                    : Math.max(twNative, thNative);
                  const _cldUserCap = (typeof getTextureResLimitCap === 'function') ? getTextureResLimitCap() : Infinity;
                  const _cldCap = Math.min(nativeCloudMax, _cldUserCap);

                  const cacheKeyBase = 'cld9:' + CLD.texture
                                  + '|' + R_eff_px.toFixed(1)
                                  + '|' + gradH_cld.toFixed(1)
                                  + '|' + startH_m.toFixed(1)
                                  + '|' + cloudH_m.toFixed(1)
                                  + '|' + numTiles
                                  + '|' + cloudSizeY.toFixed(3)
                                  + '|' + window._cldDebug.radialFlip
                                  + '|' + window._cldDebug.vInputFlip
                                  + '|' + window._cldDebug.angularFlip
                                  + '|' + window._cldDebug.scaleY
                                  + '|' + window._cldDebug.offsetY
                                  + '|' + window._cldDebug.wrapMode
                                  + '|' + window._cldDebug.formulaMode;
                  if(!drawViewport._cloudCache) drawViewport._cloudCache = {};
                  const targetCldSZ = _pickLodPoT(
                    `cld|${name}|${CLD.texture}`,
                    fullD,
                    nativeCloudMax,
                    _settled,
                    128,
                    _cldCap,
                    (sz) => sz <= 1024 && !!drawViewport._cloudCache[`${cacheKeyBase}|${sz}`]
                  );

                  const _getCldSrc = () => {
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
                    return cldSrc;
                  };

                  if(targetCldSZ > 1024 && _camSettled && _settled){
                    // High-res settled mode (>1024px): rasterize ONLY the visible viewport crop
                    // at exact targetCldSZ density — crisp up to native/user cap without 4096x4096 RAM spikes.
                    const tDstX = Math.max(0, Math.floor(discL));
                    const tDstY = Math.max(0, Math.floor(discT));
                    const tDstR = Math.min(W, Math.ceil(discL + fullD));
                    const tDstB = Math.min(H, Math.ceil(discT + fullD));
                    const tDstW = tDstR - tDstX;
                    const tDstH = tDstB - tDstY;
                    if(tDstW > 0 && tDstH > 0){
                      const effScale = Math.min(1, targetCldSZ / fullD);
                      const tileW = Math.max(1, Math.ceil(tDstW * effScale));
                      const tileH = Math.max(1, Math.ceil(tDstH * effScale));
                      if(!drawViewport._cloudTileCache) drawViewport._cloudTileCache = {};
                      const tileKey = `${cacheKeyBase}|${targetCldSZ}|${_atmoSp.x.toFixed(1)}|${_atmoSp.y.toFixed(1)}|${outer_px.toFixed(1)}|${tDstX},${tDstY},${tileW}x${tileH}`;
                      let tileCanvas = _objCacheGet(drawViewport._cloudTileCache, tileKey);
                      if(!tileCanvas){
                        const { sd, tw, th } = _getCldSrc();
                        tileCanvas = document.createElement('canvas');
                        tileCanvas.width = tileW; tileCanvas.height = tileH;
                        const wctx = tileCanvas.getContext('2d');
                        const od = wctx.createImageData(tileW, tileH);
                        const out = od.data;
                        const outerN = targetCldSZ / 2;
                        const innerN = outerN * (inner_px / atmoDisk_px);
                        const edgeFade = 1.5;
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
                        const invOuterPx = 1 / outer_px;
                        const invTAU = 1 / (Math.PI * 2);
                        const stepX = tDstW / tileW;
                        const stepY = tDstH / tileH;

                        for(let py = 0; py < tileH; py++){
                          const dy = (tDstY + (py + 0.5) * stepY) - _atmoSp.y;
                          const dy2 = dy * dy;
                          const rowOff = py * tileW;
                          for(let px = 0; px < tileW; px++){
                            const dx = (tDstX + (px + 0.5) * stepX) - _atmoSp.x;
                            const dist = Math.sqrt(dx * dx + dy2) * invOuterPx * outerN;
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
                            let a = Math.atan2(dy, dx) * invTAU; if(a < 0) a += 1;
                            const uu = (1 - a) % 1;
                            const ang = _angFlip ? uu : ((1 - uu) % 1);
                            const u = (ang * numTiles) % 1;
                            const sx = Math.min(tw - 1, Math.floor(u * tw));
                            const texRowF = v_frac * (th - 1);
                            const sy0 = Math.min(th - 1, Math.max(0, Math.floor(texRowF)));
                            const sy1 = Math.min(th - 1, sy0 + 1);
                            const fy  = texRowF - sy0;
                            const si0 = (sy0 * tw + sx) * 4;
                            const si1 = (sy1 * tw + sx) * 4;
                            const oi = (rowOff + px) * 4;
                            out[oi]     = sd[si0]     + (sd[si1]     - sd[si0])     * fy + 0.5 | 0;
                            out[oi + 1] = sd[si0 + 1] + (sd[si1 + 1] - sd[si0 + 1]) * fy + 0.5 | 0;
                            out[oi + 2] = sd[si0 + 2] + (sd[si1 + 2] - sd[si0 + 2]) * fy + 0.5 | 0;
                            const a0 = sd[si0 + 3], a1 = sd[si1 + 3];
                            out[oi + 3] = Math.round((a0 + (a1 - a0) * fy) * edgeA);
                          }
                        }
                        wctx.putImageData(od, 0, 0);
                        _objCacheSet(drawViewport._cloudTileCache, tileKey, tileCanvas, 8);
                      }
                      _runDepth(0, 0, _atmoGradZ, 3, () => {
                        ctx2.save();
                        ctx2.globalAlpha *= baseAlpha;
                        ctx2.imageSmoothingEnabled = true;
                        ctx2.imageSmoothingQuality = 'high';
                        ctx2.globalCompositeOperation = 'source-over';
                        ctx2.drawImage(tileCanvas, tDstX, tDstY, tDstW, tDstH);
                        ctx2.restore();
                      });
                    }
                  } else {
                    const cldSZ = Math.min(1024, targetCldSZ);
                    const cacheKey = `${cacheKeyBase}|${cldSZ}`;
                    let wc = _objCacheGet(drawViewport._cloudCache, cacheKey);
                    if(!wc){
                      const SZ = cldSZ;
                      wc = document.createElement('canvas');
                      wc.width = wc.height = SZ;
                      const wctx = wc.getContext('2d');
                      const { sd, tw, th } = _getCldSrc();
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
    }

    // ── FOG overlay (terrain/water material property on "Default" order 10) ──
    const _fogLodFade = Math.max(0, Math.min(1, (_atmoOuterPx - _atmoLod) / Math.max(_atmoLod, 0.01)));
    if(!mapViewMode && envFlags.fog && !_arcInfo?.offscreen && _fogLodFade > 0 && (b.data.TERRAIN_DATA || b.data.WATER_DATA) && b.data.ATMOSPHERE_VISUALS_DATA?.FOG?.keys){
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
        // Evaluate FOG dynamically using camera altitude + view distance relative to this body
        // (mirrors SFS WorldView.cs altM + viewDistM, normalized by atmosphere difficulty multiplier).
        const _bodyCamDist_m = Math.hypot(_camWorldCenter.x - wp.x, _camWorldCenter.y - wp.y) / Math.max(1e-30, scale);
        const _bodyAlt_m = Math.max(0, _bodyCamDist_m - bodyRadius_m * radiusMult);
        const _fogDist_m = (_bodyAlt_m + _viewDist_m) / Math.max(1e-6, _atmoMultDepth);
        const fogColor = evalFog(fogKeys, _fogDist_m) || {};
        const fr = Number.isFinite(fogColor.r) ? fogColor.r : 0;
        const fg = Number.isFinite(fogColor.g) ? fogColor.g : 0;
        const fb = Number.isFinite(fogColor.b) ? fogColor.b : 0;
        const fa = Number.isFinite(fogColor.a) ? fogColor.a : 0;
        const fogAlpha = Math.max(0, Math.min(1, fa * dbgFogOpacity * _fogLodFade));
        const fogR_px = _frameTerr?.maxRpx ? Math.max(physR_px, _frameTerr.maxRpx) : physR_px;
        if(fogAlpha > 0.005 && Number.isFinite(fogR_px) && fogR_px > 0.5 &&
           sp.x + fogR_px > 0 && sp.x - fogR_px < W && sp.y + fogR_px > 0 && sp.y - fogR_px < H){
          const frI = Math.max(0, Math.min(255, Math.round(fr*255)));
          const fgI = Math.max(0, Math.min(255, Math.round(fg*255)));
          const fbI = Math.max(0, Math.min(255, Math.round(fb*255)));
          const fullD = fogR_px * 2;
          const discL = sp.x - fogR_px, discT = sp.y - fogR_px;
          const dstX = Math.max(0, discL), dstY = Math.max(0, discT);
          const dstW = Math.min(W, discL + fullD) - dstX;
          const dstH = Math.min(H, discT + fullD) - dstY;
          if(dstW > 0 && dstH > 0){
            _runDepth(1, 10, 0, 1, () => {
              ctx2.save();
              ctx2.globalCompositeOperation = 'source-over';
              if (_frameTerr?.path) {
                let _fogClipPath = _frameTerr.path;
                if (_waterDrawn && _waterEdgeInfo) {
                  if (_bodyWaterUnionPath === undefined) {
                    _bodyWaterUnionPath = _buildWaterUnionEdgePath(sp, Math.max(r, physR_px), _terrR_m, _frameTerr, _waterEdgeInfo, W, H);
                  }
                  if (_bodyWaterUnionPath) _fogClipPath = _bodyWaterUnionPath;
                }
                _applyTerrainClip(ctx2, _fogClipPath, sp, fogR_px);
              } else if (!_frameTerr?.interiorSolid) {
                _clipCircleFast(ctx2, sp, fogR_px, W, H, diagPx);
              }
              if(fogR_px <= 250000){
                const fogGrad = ctx2.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, fogR_px);
                fogGrad.addColorStop(0,    `rgba(${frI},${fgI},${fbI},0)`);
                fogGrad.addColorStop(0.5,  `rgba(${frI},${fgI},${fbI},${(fogAlpha*0.25).toFixed(4)})`);
                fogGrad.addColorStop(0.94, `rgba(${frI},${fgI},${fbI},${fogAlpha.toFixed(4)})`);
                fogGrad.addColorStop(1.0,  `rgba(${frI},${fgI},${fbI},${fogAlpha.toFixed(4)})`);
                ctx2.fillStyle = fogGrad;
                ctx2.fillRect(dstX, dstY, dstW, dstH);
              } else {
                const rgbKey = `${frI},${fgI},${fbI}`;
                let fogCanvas = drawViewport._fogReuseCanvas;
                if(!fogCanvas || fogCanvas.width !== 256 || fogCanvas.height !== 256){
                  fogCanvas = document.createElement('canvas');
                  fogCanvas.width = fogCanvas.height = 256;
                  drawViewport._fogReuseCanvas = fogCanvas;
                  drawViewport._fogReuseRGB = '';
                }
                if(drawViewport._fogReuseRGB !== rgbKey){
                  const fCtx = fogCanvas.getContext('2d');
                  fCtx.clearRect(0, 0, 256, 256);
                  const fogGrad = fCtx.createRadialGradient(128, 128, 0, 128, 128, 128);
                  fogGrad.addColorStop(0,    `rgba(${frI},${fgI},${fbI},0)`);
                  fogGrad.addColorStop(0.5,  `rgba(${frI},${fgI},${fbI},0.25)`);
                  fogGrad.addColorStop(0.94, `rgba(${frI},${fgI},${fbI},1)`);
                  fogGrad.addColorStop(1.0,  `rgba(${frI},${fgI},${fbI},1)`);
                  fCtx.fillStyle = fogGrad;
                  fCtx.fillRect(0, 0, 256, 256);
                  drawViewport._fogReuseRGB = rgbKey;
                }
                ctx2.globalAlpha *= fogAlpha;
                const scaleF = fogCanvas.width / fullD;
                ctx2.drawImage(fogCanvas,
                  (dstX - discL) * scaleF, (dstY - discT) * scaleF, dstW * scaleF, dstH * scaleF,
                  dstX, dstY, dstW, dstH);
              }
              ctx2.restore();
            });
          }
        }
      }
    }

    // ── Front Clouds overlay (FRONT_CLOUDS_DATA) ──
    if(!mapViewMode && envFlags.fclouds && b.data.FRONT_CLOUDS_DATA){
      const FCD = b.data.FRONT_CLOUDS_DATA;
      const fcTex = FCD.cloudsTexture;
      const fcImg = fcTex && fcTex !== 'None' && textureCache[fcTex];
      if(fcImg && fcImg.complete && fcImg.naturalWidth > 0){
        let fcCutout = FCD.cloudTextureCutout ?? 1;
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
        // PositionZ disappearance: smoothly fade front clouds out as camera view distance
        // zooms past |positionZ| (applies to all negative positionZ layers, and to planetary
        // positive positionZ cloud layers while preserving distant background parallax glares).
        const _fcIsFarBgVfx = (_fcZDepth > 0) && !_effectiveHasTerrain && (_fcZDepth > Math.max(R_eff_px_fc * 2, 1e6));
        if(Math.abs(_fcZDepth) > 1e-6 && !_fcIsFarBgVfx){
          const _fcAbsZ = Math.abs(_fcZDepth);
          fcAlpha *= Math.max(0, Math.min(1, (_viewDist_m - _fcAbsZ) / Math.max(1, _fcAbsZ * 0.5)));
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
    _terrArcData = _frameTerr?.arcCache || null;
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

    // ── Landmarks (Map View & Render View — clean HTML-style dots, radial labels & highlight arcs) ──
    const lms = b.data.LANDMARKS;
    if(lms && lms.length && physR_px > 40){
      const showLmArcs = !!(document.getElementById('lm-show')?.checked && selectedBody === name);

      _emitOverlay(() => {
        const TWO_PI = Math.PI * 2;
        const _lmRadius_m = _terrRadius_m;
        const _lmProf = _effectiveHasTerrain ? _terrProfData : null;
        const _lmArc  = _effectiveHasTerrain ? _terrArcData  : null;
        const _lmRes360 = (_effectiveHasTerrain && !_lmProf && !_lmArc)
          ? _getTerrainSamples(name, b, _lmRadius_m, 360, null)
          : null;

        function _lmSurfR(rad) {
          if(_lmArc && _lmArc.heights && _lmArc.heights.length > 1){
            const midArc = _lmArc.thetaStart + _lmArc.thetaSpan * 0.5;
            const shift = Math.round((midArc - rad) / TWO_PI) * TWO_PI;
            const a = rad + shift;
            if(a >= _lmArc.thetaStart && a <= _lmArc.thetaEnd){
              const t = (a - _lmArc.thetaStart) / _lmArc.thetaSpan;
              const hN = _lmArc.heights.length;
              const hIdx = t * (hN - 1);
              const hLo = Math.max(0, Math.min(hN - 1, Math.floor(hIdx)));
              const hHi = Math.min(hN - 1, hLo + 1);
              const hFrac = hIdx - hLo;
              const h = _lmArc.heights[hLo] * (1 - hFrac) + _lmArc.heights[hHi] * hFrac;
              return Math.max(0, physR_px * (1 + h / _lmRadius_m));
            }
          }
          if(_lmProf && _lmProf.heights && _lmProf.heights.length > 1){
            const normAng = ((rad % TWO_PI) + TWO_PI) % TWO_PI;
            const hN = _lmProf.heights.length;
            const hIdx = (normAng / TWO_PI) * hN;
            const hLo = Math.floor(hIdx) % hN;
            const hHi = (hLo + 1) % hN;
            const hFrac = hIdx - Math.floor(hIdx);
            const h = _lmProf.heights[hLo] * (1 - hFrac) + _lmProf.heights[hHi] * hFrac;
            return Math.max(0, physR_px * (1 + h / _lmRadius_m));
          }
          if(_lmRes360 && _lmRes360.heights){
            const normAng = ((rad % TWO_PI) + TWO_PI) % TWO_PI;
            const hN = _lmRes360.N;
            const hIdx = (normAng / TWO_PI) * hN;
            const hLo = Math.floor(hIdx) % hN;
            const hHi = (hLo + 1) % hN;
            const hFrac = hIdx - Math.floor(hIdx);
            const h = _lmRes360.heights[hLo] * (1 - hFrac) + _lmRes360.heights[hHi] * hFrac;
            return Math.max(0, physR_px * (1 + h / _lmRadius_m));
          }
          return physR_px;
        }

        function _lmVisibleSegments(lmStartRad, lmExtRad, arcVis){
          const lmEndRad = lmStartRad + lmExtRad;
          if(arcVis.fullCircle) return [[lmStartRad, lmEndRad]];
          const vStart = arcVis.thetaStart, vEnd = arcVis.thetaEnd;
          const vMid = (vStart + vEnd) * 0.5;
          const baseShift = Math.round((vMid - (lmStartRad + lmExtRad * 0.5)) / TWO_PI) * TWO_PI;
          const segs = [];
          for(const offset of [baseShift - TWO_PI, baseShift, baseShift + TWO_PI]){
            const s0 = Math.max(vStart, lmStartRad + offset);
            const s1 = Math.min(vEnd, lmEndRad + offset);
            if(s1 > s0) segs.push([s0, s1]);
          }
          return segs;
        }

        function _lmTraceTerrainOffset(segStart, segEnd, offsetPx){
          if(!(segEnd > segStart)) return false;
          if(_lmArc && _lmArc.heights && _lmArc.heights.length > 1 && _lmArc.clodIndices?.length){
            const midArc = _lmArc.thetaStart + _lmArc.thetaSpan * 0.5;
            const midSeg = (segStart + segEnd) * 0.5;
            const shift = Math.round((midArc - midSeg) / TWO_PI) * TWO_PI;
            const s0 = segStart + shift, s1 = segEnd + shift;
            if(s0 >= _lmArc.thetaStart && s1 <= _lmArc.thetaEnd){
              const heights = _lmArc.heights;
              const indices = _lmArc.clodIndices;
              const stepAng = _lmArc.thetaSpan / Math.max(1, heights.length - 1);
              const rStart = _lmSurfR(s0) + offsetPx;
              ctx2.moveTo(sp.x + Math.cos(s0) * rStart, sp.y - Math.sin(s0) * rStart);
              let lo = 0, hi = indices.length;
              while(lo < hi){
                const mid = (lo + hi) >> 1;
                if(_lmArc.thetaStart + indices[mid] * stepAng <= s0) lo = mid + 1;
                else hi = mid;
              }
              for(let k = lo; k < indices.length; k++){
                const idx = indices[k];
                const ang = _lmArc.thetaStart + idx * stepAng;
                if(ang >= s1) break;
                const rad = Math.max(0, physR_px * (1 + heights[idx] / _lmRadius_m)) + offsetPx;
                ctx2.lineTo(sp.x + Math.cos(ang) * rad, sp.y - Math.sin(ang) * rad);
              }
              const rEnd = _lmSurfR(s1) + offsetPx;
              ctx2.lineTo(sp.x + Math.cos(s1) * rEnd, sp.y - Math.sin(s1) * rEnd);
              return true;
            }
          }
          if(_lmProf && _lmProf.heights && _lmProf.heights.length > 1 && _lmProf.clodCache?.indices?.length){
            const heights = _lmProf.heights;
            const indices = _lmProf.clodCache.indices;
            const paso = TWO_PI / heights.length;
            const rStart = _lmSurfR(segStart) + offsetPx;
            ctx2.moveTo(sp.x + Math.cos(segStart) * rStart, sp.y - Math.sin(segStart) * rStart);
            const tStart = Math.floor(segStart / TWO_PI);
            const tEnd = Math.floor(segEnd / TWO_PI);
            for(let t = tStart; t <= tEnd; t++){
              const turn = t * TWO_PI;
              let lo = 0, hi = indices.length;
              while(lo < hi){
                const mid = (lo + hi) >> 1;
                if(indices[mid] * paso + turn <= segStart) lo = mid + 1;
                else hi = mid;
              }
              for(let k = lo; k < indices.length; k++){
                const idx = indices[k];
                const ang = idx * paso + turn;
                if(ang >= segEnd) break;
                const rad = Math.max(0, physR_px * (1 + heights[idx] / _lmRadius_m)) + offsetPx;
                ctx2.lineTo(sp.x + Math.cos(ang) * rad, sp.y - Math.sin(ang) * rad);
              }
            }
            const rEnd = _lmSurfR(segEnd) + offsetPx;
            ctx2.lineTo(sp.x + Math.cos(segEnd) * rEnd, sp.y - Math.sin(segEnd) * rEnd);
            return true;
          }
          if(_lmRes360 && _lmRes360.heights){
            const arcLenPx = (segEnd - segStart) * physR_px;
            const steps = Math.max(8, Math.min(240, Math.ceil(arcLenPx / 6)));
            for(let si = 0; si <= steps; si++){
              const ang = segStart + (si / steps) * (segEnd - segStart);
              const rad = _lmSurfR(ang) + offsetPx;
              const px = sp.x + Math.cos(ang) * rad;
              const py = sp.y - Math.sin(ang) * rad;
              si === 0 ? ctx2.moveTo(px, py) : ctx2.lineTo(px, py);
            }
            return true;
          }
          return false;
        }

        const _tieneTerreno = !!(_lmArc?.heights?.length > 1 || _lmProf?.heights?.length > 1 || _lmRes360?.heights?.length > 1);
        const _rMinPx = (_lmProf && _lmRadius_m > 0)
          ? Math.max(0, physR_px * (1 + _lmProf.minH_raw / _lmRadius_m))
          : physR_px;
        const _rMaxPx = (_lmProf && _lmRadius_m > 0)
          ? Math.max(0, physR_px * (1 + _lmProf.maxH_raw / _lmRadius_m)) + 4
          : physR_px + 4;
        const _lmArcVis = _calcVisiblePlanetArc(sp.x, sp.y, _rMinPx, _rMaxPx, W, H);

        lms.forEach((lm, lmIdx) => {
          if(!lm || !lm.name) return;
          if(!Number.isFinite(lm.startAngle) || !Number.isFinite(lm.endAngle)) return;
          const rawSpan = _lmNormAngleDegGlobal(lm.endAngle - lm.startAngle);
          const angStartDeg = rawSpan >= 0 ? lm.startAngle : lm.endAngle;
          const extensionDeg = Math.abs(rawSpan);
          if(!(extensionDeg > 0) || extensionDeg > 180) return;

          const midDeg = angStartDeg + extensionDeg * 0.5;
          const anguloMedio = midDeg * Math.PI / 180;
          const radioSuperficie = _lmSurfR(anguloMedio);
          if(radioSuperficie * 2 < 100) return; // matches HTML diametroMinimoLandmark = 100

          const radioLinea = radioSuperficie + 2.5;
          const lx = sp.x + radioLinea * Math.cos(anguloMedio);
          const ly = sp.y - radioLinea * Math.sin(anguloMedio);

          _lmHitTargets.push({ body: name, idx: lmIdx, lx, ly });

          const resaltado = !!(
            showLmArcs ||
            (window._hoveredLandmark && window._hoveredLandmark.body === name && window._hoveredLandmark.idx === lmIdx) ||
            (mobileSelectedLandmark && mobileSelectedLandmark.body === name && mobileSelectedLandmark.idx === lmIdx)
          );

          ctx2.save();
          ctx2.globalAlpha = 1;

          if(resaltado && _lmArcVis.visible && !_lmArcVis.interiorSolid){
            const segs = _lmVisibleSegments(angStartDeg * Math.PI / 180, extensionDeg * Math.PI / 180, _lmArcVis);
            if(segs.length){
              ctx2.beginPath();
              let trazoAlgo = false;
              for(let sIdx = 0; sIdx < segs.length; sIdx++){
                const [segStart, segEnd] = segs[sIdx];
                if(_tieneTerreno && _lmTraceTerrainOffset(segStart, segEnd, 1.5)){
                  trazoAlgo = true;
                } else if(!_tieneTerreno){
                  if(_lmArcVis.fullCircle || radioLinea <= 100000){
                    if(sIdx > 0){
                      ctx2.moveTo(sp.x + Math.cos(segStart) * radioLinea, sp.y - Math.sin(segStart) * radioLinea);
                    }
                    ctx2.arc(sp.x, sp.y, radioLinea, -segStart, -segEnd, true);
                  } else {
                    const pasos = 64;
                    for(let i = 0; i <= pasos; i++){
                      const ang = segStart + (i / pasos) * (segEnd - segStart);
                      const px = sp.x + Math.cos(ang) * radioLinea;
                      const py = sp.y - Math.sin(ang) * radioLinea;
                      i === 0 ? ctx2.moveTo(px, py) : ctx2.lineTo(px, py);
                    }
                  }
                  trazoAlgo = true;
                }
              }
              if(trazoAlgo){
                ctx2.strokeStyle = 'rgba(255, 255, 255, 0.88)';
                ctx2.lineWidth = 1.5;
                ctx2.stroke();
              }
            }
          }

          if(lx >= -16 && lx <= W + 16 && ly >= -16 && ly <= H + 16){
            ctx2.beginPath();
            ctx2.arc(lx, ly, 3.2, 0, TWO_PI);
            ctx2.fillStyle = 'white';
            ctx2.fill();
          }

          if(resaltado){
            ctx2.font = '12px sans-serif';
            const textProj = Math.abs(Math.cos(anguloMedio)) * ctx2.measureText(lm.name).width * 0.5 +
                             Math.abs(Math.sin(anguloMedio)) * 7;
            const textDist = radioLinea + textProj + 7;
            const textoX = sp.x + textDist * Math.cos(anguloMedio);
            const textoY = sp.y - textDist * Math.sin(anguloMedio);
            if(textoX >= -200 && textoX <= W + 200 && textoY >= -80 && textoY <= H + 80){
              ctx2.textAlign = 'center';
              ctx2.textBaseline = 'middle';
              ctx2.lineWidth = 3;
              ctx2.strokeStyle = 'black';
              ctx2.strokeText(lm.name, textoX, textoY);
              ctx2.fillStyle = 'white';
              ctx2.fillText(lm.name, textoX, textoY);
            }
          }

          ctx2.restore();
        });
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
    // ── Deferred front-cloud & negative-Z ring pass — globally Z-sorted across ALL bodies ──
    const _postDeferred = _fcDeferred.map(e => ({ type: 'fc', z: e.z, entry: e }))
      .concat(_ringDeferred.map(e => ({ type: 'ring', z: e.z, entry: e })))
      .sort((a, b) => b.z - a.z);
    _postDeferred.forEach(item => {
      if(item.type === 'ring'){
        try { item.entry.fn(); } catch(e) { console.error('[SFS|DRAW] Error compositing deferred ring:', e); }
        return;
      }
      const entry = item.entry;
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
  if(!mapViewMode){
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
  }

  // ── SOI pass (Normal View Circle_Fade circles + SOI labels for both modes) ──
  if(envFlags.soi){
    ctx2.save();
    const _soiLabels = mapViewMode ? _soiLabelsMap : [];

    if(!mapViewMode){
      const _soiFast = _fastMode;
      const W2 = vp.width, H2 = vp.height;
      const _soiScl = getSMAScale() * vpZ;

      names.forEach(name => {
        const b = bodies[name];
        if(b.isCenter || !b.data.ORBIT_DATA) return;
        const isSelected = selectedBody === name || mobileSelectedBody === name;
        if(!bodyVisible[name] && !isSelected) return;

        const soiR_m = computeSOI_m(name);
        if(!soiR_m || soiR_m <= 0) return;

        const wp = bodyWorldPos[name] || {x:0, y:0};
        const sp = worldToScreen(wp.x, wp.y);
        const soiR_px = soiR_m * _soiScl;
        if(!Number.isFinite(soiR_px) || soiR_px <= 0 || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return;

        if(sp.x + soiR_px < 0 || sp.x - soiR_px > W2 ||
           sp.y + soiR_px < 0 || sp.y - soiR_px > H2) return;

        if(_soiFast && soiR_px < 8 && !isSelected) return;

        const bodyF = bodyFadeVal[name] ?? 1;
        const sizeFade = Math.max(0, Math.min(1, (soiR_px - 6) / 10));
        let alpha = bodyF * sizeFade;
        if(isSelected) alpha = Math.max(alpha, 0.85);
        if(alpha < 0.01) return;

        const edgeAlpha = alpha * (isSelected ? 0.13 : 0.08);
        _drawSoiCircleFade(ctx2, sp.x, sp.y, soiR_px, edgeAlpha, W2, H2, diagPx);

        if((isSelected || soiR_px > 40) && alpha > 0.2){
          _soiLabels.push({sp, soiR_px, soiR_m, isSelected, alpha});
        }
      });
    }

    // Labels — drawn on top for readability
    if(_soiLabels.length){
      ctx2.font = '8px "JetBrains Mono",monospace';
      ctx2.textAlign = 'center';
      _soiLabels.forEach(({sp, soiR_px, soiR_m, isSelected, alpha}) => {
        const ly = sp.y - soiR_px - 4;
        if(sp.x < -80 || sp.x > vp.width + 80 || ly < -20 || ly > vp.height + 20) return;
        const soiKm = soiR_m / 1000;
        const soiLabel = soiKm >= 1e6
          ? (soiKm / 1e6).toFixed(2) + ' Gm'
          : soiKm >= 1e3
          ? (soiKm / 1e3).toFixed(1) + ' Mm'
          : soiKm.toFixed(0) + ' km';
        ctx2.globalAlpha = alpha * 0.75;
        ctx2.fillStyle = isSelected ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.65)';
        ctx2.fillText('SOI ' + soiLabel, sp.x, ly);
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

  // ── Mobile 4-corner selection indicator + floating EDIT / ZOOM actions ──
  _drawMobileSelectionIndicator();
  _updateMobileSelectionUI();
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
      const natMax = Math.max(img.naturalWidth, img.naturalHeight);
      const SZ = _zoomPowerOf2Size(Math.min(1024, natMax), natMax, 128);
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
      ctx.fillRect(0, 0, _vw2, _vh2);
    } else {
      const [mr, mg, mb, ma] = _safeMapRGBA(mapColor);
      if (ma > 0) {
        ctx.fillStyle = `rgba(${mr},${mg},${mb},${ma})`;
        ctx.fillRect(0, 0, _vw2, _vh2);
      }
    }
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
    const [mr, mg, mb, ma] = _safeMapRGBA(mapColor);
    if (ma > 0) {
      ctx.save();
      ctx.fillStyle = `rgba(${mr},${mg},${mb},${ma})`;
      ctx.fill(_terrPath);
      ctx.restore();
    }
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

function _getWaterEdgeMaskPx(maskTex, maskImg) {
  if (!maskTex || !maskImg || !maskImg.complete || !(maskImg.naturalWidth > 0)) return null;
  if (!drawViewport._waterEdgeMaskPx) drawViewport._waterEdgeMaskPx = {};
  let entry = drawViewport._waterEdgeMaskPx[maskTex];
  if (entry) return entry;
  const natMax = Math.max(maskImg.naturalWidth, maskImg.naturalHeight);
  const sz = Math.max(16, Math.min(512, natMax));
  const c = document.createElement('canvas');
  c.width = c.height = sz;
  const cx = c.getContext('2d');
  cx.drawImage(maskImg, 0, 0, sz, sz);
  const rgba = cx.getImageData(0, 0, sz, sz).data;
  const px = new Uint8Array(sz * sz);
  for (let i = 0, j = 0; i < px.length; i++, j += 4) px[i] = rgba[j];
  entry = { px, sz };
  drawViewport._waterEdgeMaskPx[maskTex] = entry;
  return entry;
}

function _hasWaterAtLimbAngle(waterEdgeInfo, ang) {
  const em = _getWaterEdgeMaskPx(waterEdgeInfo.maskTex, waterEdgeInfo.maskImg);
  if (!em) return null;
  if (!(waterEdgeInfo.wtDrawHalf > 0)) return false;
  const uvScale = (waterEdgeInfo.wtClipR / (2 * waterEdgeInfo.wtDrawHalf)) * 0.996;
  const a = ang + waterEdgeInfo.wtRotRad;
  const du = Math.cos(a) * uvScale;
  const dv = -Math.sin(a) * uvScale;
  if (du * du + dv * dv > 0.25) return false;
  const px = Math.max(0, Math.min(em.sz - 1, Math.floor((0.5 + du) * em.sz)));
  const py = Math.max(0, Math.min(em.sz - 1, Math.floor((0.5 + dv) * em.sz)));
  return em.px[py * em.sz + px] < 128;
}

function _buildWaterUnionEdgePath(sp, dispEdgeR, radius_m, frameTerr, waterEdgeInfo, vpW, vpH) {
  if (!frameTerr || frameTerr.offscreen || frameTerr.interiorSolid) return null;
  const pxPerM = dispEdgeR / Math.max(1, radius_m);
  const TWO_PI = Math.PI * 2;
  const arcCache = frameTerr.arcCache;
  const profile = frameTerr.profile;
  const arcVis = frameTerr.arcVis;

  let items = null;
  let closed = false;
  let heights = null;
  let deps = null;

  if (arcCache && arcCache.heights && arcCache.clodIndices?.length) {
    const rango = _extractVerticesFromArcCache(arcCache, arcVis.thetaStart, arcVis.thetaEnd);
    if (rango && rango.iEnd > rango.iStart) {
      heights = arcCache.heights;
      deps = arcCache.depressions;
      items = [];
      for (let k = rango.iStart; k <= rango.iEnd; k++) {
        const idx = rango.indices[k];
        items.push({ idx, ang: arcCache.thetaStart + idx * rango.stepAng });
      }
      closed = false;
    }
  } else if (profile && profile.heights && profile.clodCache?.indices?.length) {
    heights = profile.heights;
    deps = profile.depressions;
    const indices = profile.clodCache.indices;
    if (!arcVis.fullCircle && indices.length > 2) {
      const slice = _extractVisibleArcFromProfile(profile, indices, arcVis.thetaStart, arcVis.thetaSpan);
      if (slice.length >= 2) {
        items = slice.map(s => ({ idx: s.idx, ang: s.angulo }));
        closed = false;
      }
    }
    if (!items) {
      const paso = TWO_PI / heights.length;
      items = new Array(indices.length);
      for (let i = 0; i < indices.length; i++) {
        const idx = indices[i];
        items[i] = { idx, ang: idx * paso };
      }
      closed = true;
    }
  }

  if (!items || items.length < 2 || !heights) return null;

  const traceSeaArc = (path, a0, a1) => {
    const span = a1 - a0;
    if (span <= 1e-6) return;
    if (dispEdgeR <= 100000) {
      path.arc(sp.x, sp.y, dispEdgeR, -a0, -a1, true);
    } else {
      const steps = Math.max(2, Math.min(64, Math.ceil(Math.sqrt(dispEdgeR * span * span / 2))));
      for (let s = 1; s <= steps; s++) {
        const ang = a0 + (s / steps) * span;
        path.lineTo(sp.x + Math.cos(ang) * dispEdgeR, sp.y - Math.sin(ang) * dispEdgeR);
      }
    }
  };

  const path = new Path2D();
  path._isScreenSpace = true;
  let anyRaised = false;
  let firstAng = 0, firstRad = 0, firstOnWater = false;
  let prevAng = 0, prevRad = 0, prevOnWater = false;

  for (let k = 0; k < items.length; k++) {
    const v = items[k];
    const terrRad = Math.max(0, radius_m + heights[v.idx]) * pxPerM;
    let onWater = false;
    let rad = terrRad;
    if (terrRad < dispEdgeR) {
      const mWater = _hasWaterAtLimbAngle(waterEdgeInfo, v.ang);
      const isW = (mWater !== null) ? mWater : !!(deps && deps[v.idx] > 0);
      if (isW) {
        rad = dispEdgeR;
        onWater = true;
        anyRaised = true;
      }
    }
    const x = sp.x + Math.cos(v.ang) * rad;
    const y = sp.y - Math.sin(v.ang) * rad;
    if (k === 0) {
      firstAng = v.ang;
      firstRad = rad;
      firstOnWater = onWater;
      path.moveTo(x, y);
    } else if (prevOnWater && onWater && v.ang > prevAng && dispEdgeR * (1 - Math.cos((v.ang - prevAng) * 0.5)) > 0.25) {
      traceSeaArc(path, prevAng, v.ang);
    } else {
      path.lineTo(x, y);
    }
    prevAng = v.ang;
    prevRad = rad;
    prevOnWater = onWater;
  }

  if (!anyRaised) return null;

  if (closed) {
    const closeEnd = firstAng + TWO_PI;
    if (prevOnWater && firstOnWater && closeEnd > prevAng && dispEdgeR * (1 - Math.cos((closeEnd - prevAng) * 0.5)) > 0.25) {
      traceSeaArc(path, prevAng, closeEnd);
    }
    path.closePath();
  } else {
    _closeTerrainArcPolygon(path, sp, dispEdgeR, firstAng, firstRad, prevAng, prevRad, vpW, vpH);
  }
  return path;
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