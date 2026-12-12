// ════════════════════════════════ SFS SURFACE ROCKS ════════════════════════════════
// Authentic Spaceflight Simulator surface rock renderer extracted from game assets
// (RoundedRock.png, SquaredRock.png, Rock Round/Square prefabs, DynamicTerrain.cs).
// Renders ONLY when LAND (envFlags.heightmaps) AND envFlags.rocks are ON and the
// camera is zoomed close to the planetary surface. Aggressively arc- and frustum-
// culled with a strict per-frame budget for smooth performance on weak devices.
(function(){
  const ROCK_SPRITES_B64 = {
    'Rock Round':  'data:image/png;base64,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',
    'Rock Square': 'data:image/png;base64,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',
  };

  // Unity prefab world dimensions at size = 1.0:
  //   Rock Round:  RoundedRock (463x465, PPU 100) * localScale(0.8, 0.6) -> 3.70m x 2.79m
  //   Rock Square: SquaredRock (128x128, PPU 400) * localScale(5.0, 4.0) -> 1.60m x 1.28m
  const ROCK_PREFAB_DIMS = {
    'Rock Round':  { w: 3.70, h: 2.79 },
    'Rock Square': { w: 1.60, h: 1.28 },
  };

  const _baseImgs = {};
  const _basePixels = {}; // type -> { data, w, h }
  const _tintCache = {};  // "type|r,g,b" -> HTMLCanvasElement
  const _tintKeys = [];
  const MAX_TINT_CACHE = 48;
  const _bodyTintCache = {}; // bodyKey -> [r, g, b]

  function _initSprites(){
    if(typeof Image === 'undefined') return;
    for(const [type, src] of Object.entries(ROCK_SPRITES_B64)){
      const img = new Image();
      img.onload = () => {
        _baseImgs[type] = img;
        try {
          const c = document.createElement('canvas');
          c.width = img.naturalWidth || 64;
          c.height = img.naturalHeight || 64;
          const cx = c.getContext('2d');
          cx.drawImage(img, 0, 0);
          _basePixels[type] = {
            data: cx.getImageData(0, 0, c.width, c.height).data,
            w: c.width,
            h: c.height
          };
        } catch(_e) {}
        if(typeof drawViewport === 'function') drawViewport();
      };
      img.src = src;
    }
  }
  _initSprites();

  // Multiply-tinted 64x64 sprite cache (matches SFS/Rock shader: v1.rgb * tex.rgb)
  function _getTintedRock(type, r, g, b){
    const qr = (r >> 4) << 4;
    const qg = (g >> 4) << 4;
    const qb = (b >> 4) << 4;
    const key = type + '|' + qr + ',' + qg + ',' + qb;
    const hit = _tintCache[key];
    if(hit) return hit;

    const px = _basePixels[type];
    if(!px) return _baseImgs[type] || null;
    if(typeof document === 'undefined') return null;

    const c = document.createElement('canvas');
    c.width = px.w;
    c.height = px.h;
    const cx = c.getContext('2d');
    const out = cx.createImageData(px.w, px.h);
    const sd = px.data, dd = out.data;
    const rf = (qr + 8) / 255, gf = (qg + 8) / 255, bf = (qb + 8) / 255;
    for(let i = 0; i < sd.length; i += 4){
      const a = sd[i + 3];
      if(!a) continue;
      dd[i]     = Math.min(255, (sd[i]     * rf + 0.5) | 0);
      dd[i + 1] = Math.min(255, (sd[i + 1] * gf + 0.5) | 0);
      dd[i + 2] = Math.min(255, (sd[i + 2] * bf + 0.5) | 0);
      dd[i + 3] = a;
    }
    cx.putImageData(out, 0, 0);

    _tintCache[key] = c;
    _tintKeys.push(key);
    if(_tintKeys.length > MAX_TINT_CACHE){
      const old = _tintKeys.shift();
      const oc = _tintCache[old];
      delete _tintCache[old];
      if(oc){ oc.width = 0; oc.height = 0; }
    }
    return c;
  }

  // Sample average terrain surface color for a body (cached)
  function _getBodyRockBaseRGB(name, b){
    const td = b.data?.TERRAIN_DATA?.TERRAIN_TEXTURE_DATA;
    const surfTex = td?.surfaceTexture_A || td?.planetTexture || '';
    const mc = b.data?.BASE_DATA?.mapColor;
    const key = name + '|' + surfTex + '|' + (mc ? `${mc.r},${mc.g},${mc.b}` : '');
    if(_bodyTintCache[key]) return _bodyTintCache[key];

    let rgb = null;
    if(surfTex && surfTex !== 'None' && typeof textureCache !== 'undefined'){
      const img = textureCache[surfTex];
      if(img && img.complete && img.naturalWidth > 0 && typeof document !== 'undefined'){
        try {
          const c = document.createElement('canvas');
          c.width = 8; c.height = 8;
          const cx = c.getContext('2d');
          cx.drawImage(img, 0, 0, 8, 8);
          const d = cx.getImageData(0, 0, 8, 8).data;
          let sr = 0, sg = 0, sb = 0, n = 0;
          for(let i = 0; i < d.length; i += 4){
            if(d[i+3] > 20){ sr += d[i]; sg += d[i+1]; sb += d[i+2]; n++; }
          }
          if(n > 0) rgb = [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
        } catch(_e) {}
      }
    }
    if(!rgb && mc){
      rgb = [
        Math.max(40, Math.min(245, Math.round((mc.r ?? 0.55) * 255))),
        Math.max(40, Math.min(245, Math.round((mc.g ?? 0.55) * 255))),
        Math.max(40, Math.min(245, Math.round((mc.b ?? 0.55) * 255)))
      ];
    }
    if(!rgb) rgb = [150, 146, 140];
    _bodyTintCache[key] = rgb;
    return rgb;
  }

  // Fast deterministic hash + Mulberry32 PRNG
  function _hashStr(s){
    let h = 2166136261 >>> 0;
    for(let i = 0; i < s.length; i++){
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function _mulberry32(seed){
    let a = seed >>> 0;
    return function(){
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function _inFlatZone(angleRad, flatZones, radius_m){
    if(!flatZones || !flatZones.length || !(radius_m > 0)) return false;
    const TWO_PI = Math.PI * 2;
    for(let i = 0; i < flatZones.length; i++){
      const fz = flatZones[i];
      if(!fz) continue;
      let da = (angleRad - (fz.angle || 0)) % TWO_PI;
      if(da > Math.PI) da -= TWO_PI;
      else if(da < -Math.PI) da += TWO_PI;
      const halfInner = ((fz.width || 0) * 0.5 + (fz.transition || 0) * 0.35) / radius_m;
      if(Math.abs(da) <= halfInner) return true;
    }
    return false;
  }

  // Sample height & local surface tangent angle directly from cached terrain samples (O(1))
  function _sampleHeightAndSlope(angleRad, terrSamples, radius_m){
    const TWO_PI = Math.PI * 2;
    const heights = terrSamples.heights;
    const hN = heights.length;
    if(!hN) return { h: 0, normalRad: angleRad };

    let idxF;
    let dAngle;
    if(terrSamples.arcStart != null && terrSamples.arcEnd != null && terrSamples.arcEnd > terrSamples.arcStart){
      let a = angleRad;
      while(a < terrSamples.arcStart) a += TWO_PI;
      while(a > terrSamples.arcEnd)   a -= TWO_PI;
      const span = terrSamples.arcEnd - terrSamples.arcStart;
      if(a < terrSamples.arcStart || a > terrSamples.arcEnd) return null;
      idxF = ((a - terrSamples.arcStart) / span) * (hN - 1);
      dAngle = span / Math.max(1, hN - 1);
    } else {
      const normA = ((angleRad % TWO_PI) + TWO_PI) % TWO_PI;
      idxF = (normA / TWO_PI) * hN;
      dAngle = TWO_PI / hN;
    }

    const i0 = Math.max(0, Math.min(hN - 1, Math.floor(idxF)));
    const i1 = (terrSamples.arcStart != null) ? Math.min(hN - 1, i0 + 1) : ((i0 + 1) % hN);
    const frac = idxF - i0;
    const h0 = heights[i0] || 0;
    const h1 = heights[i1] || 0;
    const h = h0 + (h1 - h0) * frac;

    // Slope angle relative to pure radial outward normal
    const ds = Math.max(0.5, (radius_m + h) * dAngle);
    const slopeRad = Math.atan2(h1 - h0, ds);
    return { h, normalRad: angleRad - slopeRad, slopeRad };
  }

  function _drawFallbackRock(ctx, type, x, y, w, h, rot, r, g, b){
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    if(type === 'Rock Square'){
      ctx.moveTo(-w * 0.45, h * 0.35);
      ctx.lineTo(-w * 0.48, -h * 0.15);
      ctx.lineTo(-w * 0.18, -h * 0.48);
      ctx.lineTo(w * 0.32, -h * 0.40);
      ctx.lineTo(w * 0.48, h * 0.05);
      ctx.lineTo(w * 0.38, h * 0.38);
    } else {
      ctx.ellipse(0, 0, w * 0.46, h * 0.44, 0, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Public entry point called from viewport.js inside the terrain draw pass.
  // Returns the number of rocks rendered (useful for diagnostics/testing).
  function drawSurfaceRocks(ctx, b, name, sp, physR_px, radius_m, W, H, terrSamples, zoomSettled){
    if(typeof envFlags === 'undefined' || !envFlags.heightmaps || envFlags.rocks === false) return 0;
    const rockData = b?.data?.TERRAIN_DATA?.rocks;
    if(!rockData || !(rockData.rockDensity > 0)) return 0;
    if(!terrSamples || !terrSamples.heights || terrSamples.heights.length < 2) return 0;
    if(!Number.isFinite(physR_px) || !Number.isFinite(radius_m) || radius_m <= 0) return 0;

    const rockType = ROCK_PREFAB_DIMS[rockData.rockType] ? rockData.rockType : 'Rock Square';
    const dims = ROCK_PREFAB_DIMS[rockType];
    const minSize = Math.max(0.05, Number(rockData.minSize) || 0.2);
    const maxSize = Math.max(minSize, Number(rockData.maxSize) || 0.8);
    const powerCurve = Math.max(0.1, Number(rockData.powerCurve) || 2.0);
    const maxAngleRad = ((Number(rockData.maxAngle) || 25) * Math.PI) / 180;
    const density = Math.min(3.0, Math.max(0.01, Number(rockData.rockDensity) || 0.5));

    // Close-to-surface LOD gate: rocks fade in once largest rock >= 1.6px and NEVER fade out when zoomed closer
    const pxPerM = physR_px / radius_m;
    const maxRockPx = Math.max(dims.w, dims.h) * maxSize * pxPerM;
    if(maxRockPx < 1.6) return 0;

    const fadeA = Math.min(1, (maxRockPx - 1.6) / 3.0);

    // Compute true terrain height bounds once per terrSamples object so elevated mountains / deep craters
    // are NEVER mistakenly culled out at extreme surface zoom!
    if(terrSamples._rockMinH === undefined || terrSamples._rockMaxH === undefined){
      const hs = terrSamples.heights;
      let mn = hs[0] || 0, mx = mn;
      for(let i = 1; i < hs.length; i++){
        const v = hs[i];
        if(v < mn) mn = v;
        if(v > mx) mx = v;
      }
      terrSamples._rockMinH = mn;
      terrSamples._rockMaxH = mx;
    }

    // Radial frustum reject against viewport bounding circle using true min/max terrain elevation
    const toVX = W * 0.5 - sp.x;
    const toVY = H * 0.5 - sp.y;
    const distC = Math.hypot(toVX, toVY);
    const halfDiag = Math.hypot(W, H) * 0.6 + Math.max(64, maxRockPx * 3);
    const minSurfR = Math.max(0, physR_px * (1 + terrSamples._rockMinH / radius_m) - maxRockPx * 2);
    const maxSurfR = physR_px * (1 + terrSamples._rockMaxH / radius_m) + maxRockPx * 2;
    if(distC + halfDiag < minSurfR || distC - halfDiag > maxSurfR) return 0;

    // Narrow visible arc window: intersect terrSamples arc with the exact viewport angular cone
    // so ultra-close zoom only iterates chunks actually facing the screen (never exhausting MAX_ROCKS off-screen!)
    const TWO_PI = Math.PI * 2;
    const baseA = Math.atan2(-toVY, toVX);
    let visStart, visEnd;
    if(distC > halfDiag && minSurfR > 0){
      const coneHalfA = Math.min(Math.PI, Math.asin(Math.min(1, halfDiag / Math.max(1, distC))) + (halfDiag / Math.max(1, distC)) * 0.15 + 0.015);
      visStart = baseA - coneHalfA;
      visEnd   = baseA + coneHalfA;
      if(terrSamples.arcStart != null && terrSamples.arcEnd != null && terrSamples.arcEnd > terrSamples.arcStart){
        // Align cone to terrSamples.arcStart..arcEnd modulo 2π
        let shift = 0;
        const midCone = (visStart + visEnd) * 0.5;
        const midArc  = (terrSamples.arcStart + terrSamples.arcEnd) * 0.5;
        shift = Math.round((midArc - midCone) / TWO_PI) * TWO_PI;
        visStart = Math.max(terrSamples.arcStart, visStart + shift);
        visEnd   = Math.min(terrSamples.arcEnd,   visEnd + shift);
      }
    } else if(terrSamples.arcStart != null && terrSamples.arcEnd != null && terrSamples.arcEnd > terrSamples.arcStart){
      visStart = terrSamples.arcStart;
      visEnd   = terrSamples.arcEnd;
    } else {
      visStart = 0;
      visEnd   = TWO_PI;
    }
    const visSpan = Math.min(TWO_PI, Math.max(0, visEnd - visStart));
    if(visSpan <= 1e-9) return 0;

    // Fixed world-space chunks around the planet circumference so rocks never swim on pan/zoom
    const circ_m = TWO_PI * radius_m;
    const CHUNK_M = 128;
    const totalChunks = Math.max(8, Math.round(circ_m / CHUNK_M));
    const chunkAng = TWO_PI / totalChunks;
    const chunkArcM = circ_m / totalChunks;
    const slotsPerChunk = Math.max(1, Math.min(240, Math.floor(chunkArcM * density * 2.0)));

    const cStart = Math.floor(visStart / chunkAng) - 1;
    const cEnd   = Math.ceil(visEnd / chunkAng) + 1;
    const visChunks = Math.max(1, cEnd - cStart + 1);
    // Budget cap for weak devices: keep draw count bounded & deterministic
    const MAX_ROCKS = zoomSettled ? 180 : 100;
    const estRocks = visChunks * slotsPerChunk * 0.5;
    const stride = estRocks > MAX_ROCKS ? Math.max(1, Math.ceil(estRocks / MAX_ROCKS)) : 1;
    // At deep zoom (stride === 1) never hide smaller rocks; when striding, prioritize larger visible rocks
    const minVisPx = stride > 1 ? Math.max(2.0, Math.min(maxRockPx * 0.32, 12)) : 1.25;

    const bodyHash = _hashStr(name || 'body');
    const [baseR, baseG, baseB] = _getBodyRockBaseRGB(name, b);
    const flatZones = b.data?.TERRAIN_DATA?.flatZones;
    const hasWater = !!(b.data?.WATER_DATA?.lowerTerrain && b.data?.WATER_DATA?.oceanMaskTexture && b.data.WATER_DATA.oceanMaskTexture !== 'None');
    const hasSprite = !!(_basePixels[rockType] || _baseImgs[rockType]);

    let drawn = 0;
    ctx.save();
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * fadeA;

    for(let ci = cStart; ci <= cEnd; ci++){
      const wrapCi = ((ci % totalChunks) + totalChunks) % totalChunks;
      const rand = _mulberry32((bodyHash ^ Math.imul(wrapCi + 1, 2654435761)) >>> 0);
      const chunkStartA = ci * chunkAng;
      const invSlots = 1 / slotsPerChunk;

      for(let s = 0; s < slotsPerChunk; s++){
        if(rand() > 0.5) continue;
        const posJitter = rand();
        const sizeRand  = rand();
        const angRand   = rand();
        const colRand   = rand();

        if(stride > 1 && ((s + wrapCi) % stride) !== 0) continue;

        const angle = chunkStartA + ((s + posJitter * 3.0) * invSlots) * chunkAng;
        if(angle < visStart || angle > visEnd) continue;

        const size = minSize + (maxSize - minSize) * Math.pow(sizeRand, powerCurve);
        const rw = dims.w * size * pxPerM;
        const rh = dims.h * size * pxPerM;
        if(rh < minVisPx && rw < minVisPx) continue;

        if(_inFlatZone(angle, flatZones, radius_m)) continue;

        const samp = _sampleHeightAndSlope(angle, terrSamples, radius_m);
        if(!samp) continue;
        if(hasWater && samp.h < -0.5) continue;

        const rPx = physR_px * (1 + samp.h / radius_m);
        const cosA = Math.cos(angle), sinA = Math.sin(angle);
        // Embed rock base slightly into terrain so it sits naturally on slopes
        const embedR = rPx + rh * 0.28;
        const rx = sp.x + embedR * cosA;
        const ry = sp.y - embedR * sinA;
        const pad = Math.max(rw, rh);
        if(rx + pad < 0 || rx - pad > W || ry + pad < 0 || ry - pad > H) continue;

        // SFS DynamicTerrain.cs line 108-113: orientation + slope-dependent shading
        const randTilt = -maxAngleRad + 2 * maxAngleRad * angRand;
        const canvasRot = (Math.PI * 0.5 - samp.normalRad) + randTilt;
        const slopeShade = Math.max(0.55, Math.min(1.45, 1.0 + Math.tan(samp.slopeRad) * 0.8));
        const varShade = 0.90 + 0.15 * colRand;
        const shade = slopeShade * varShade;
        const rr = Math.max(0, Math.min(255, Math.round(baseR * shade)));
        const rg = Math.max(0, Math.min(255, Math.round(baseG * shade)));
        const rb = Math.max(0, Math.min(255, Math.round(baseB * shade)));

        if(hasSprite){
          const sprite = _getTintedRock(rockType, rr, rg, rb);
          if(sprite){
            ctx.save();
            ctx.translate(rx, ry);
            ctx.rotate(canvasRot);
            ctx.drawImage(sprite, -rw * 0.5, -rh * 0.5, rw, rh);
            ctx.restore();
          } else {
            _drawFallbackRock(ctx, rockType, rx, ry, rw, rh, canvasRot, rr, rg, rb);
          }
        } else {
          _drawFallbackRock(ctx, rockType, rx, ry, rw, rh, canvasRot, rr, rg, rb);
        }

        drawn++;
        if(drawn >= MAX_ROCKS) break;
      }
      if(drawn >= MAX_ROCKS) break;
    }

    ctx.restore();
    return drawn;
  }

  function clearRockCache(){
    for(const k of Object.keys(_bodyTintCache)) delete _bodyTintCache[k];
  }

  if(typeof window !== 'undefined'){
    window.drawSurfaceRocks = drawSurfaceRocks;
    window.clearRockCache = clearRockCache;
  }
})();
