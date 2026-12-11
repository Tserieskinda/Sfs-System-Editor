// ════════════════════════════════ BACKGROUND ANIMATIONS v6.0 ════════════════════════════════
const bgc = document.getElementById('bg');
const bgx = bgc.getContext('2d');
let bgStars = [], bgW, bgH;
let bgTheme = localStorage.getItem('sfs_bg_theme') || 'gamelike';
let customBgColor = localStorage.getItem('sfs_bg_color') || '#04060d';
let customBgImg = null;
let bgNebulaClouds = [];
let bgAuroraCurtains = [];
let bgWarpStreaks = [];
let bgMeteors = [];
let bgTick = 0;

// Game-like starfield (loaded on demand when bgTheme === 'gamelike')
let glStars = [];

// Load saved custom background image if any
(function(){
  const saved = localStorage.getItem('sfs_bg_custom');
  if(saved){
    const img = new Image();
    img.onload = () => { customBgImg = img; };
    img.src = saved;
  }
  const colPicker = document.getElementById('bg-color-picker');
  if(colPicker) colPicker.value = customBgColor;
})();

function setBgTheme(theme){
  bgTheme = theme;
  localStorage.setItem('sfs_bg_theme', theme);
  document.querySelectorAll('.theme-btn').forEach(b => {
    const active = b.dataset.theme === theme;
    b.classList.toggle('active', active);
    b.style.borderColor = active ? 'var(--ac65)' : 'var(--ac20)';
    b.style.background  = active ? 'var(--hp1)'  : 'var(--dp3)';
  });
  _updateCustomBgUI();
  initBg();
}

function setCustomBgColor(hex){
  if(!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return;
  customBgColor = hex;
  localStorage.setItem('sfs_bg_color', hex);
  const picker = document.getElementById('bg-color-picker');
  if(picker && picker.value !== hex) picker.value = hex;
  if(bgTheme === 'solid') drawBg();
}

function resetCustomBgColor(){
  setCustomBgColor('#04060d');
}

function _updateCustomBgUI(){
  const clearBtn = document.getElementById('clear-custom-bg-btn');
  const lbl = document.getElementById('custom-bg-label');
  const hasImage = !!localStorage.getItem('sfs_bg_custom');
  if(clearBtn) clearBtn.style.display = hasImage ? 'flex' : 'none';
  if(lbl) lbl.textContent = hasImage ? 'Custom image loaded' : 'Upload any image as background';
}

function loadCustomBgImage(input){
  const file = input.files && input.files[0];
  if(!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const dataUrl = e.target.result;
    const img = new Image();
    img.onload = () => {
      const MAX = 1920;
      let w = img.naturalWidth, h = img.naturalHeight;
      if(w > MAX || h > MAX){
        const s = MAX / Math.max(w, h);
        w = Math.round(w * s); h = Math.round(h * s);
      }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      const compressed = c.toDataURL('image/jpeg', 0.85);
      try {
        localStorage.setItem('sfs_bg_custom', compressed);
      } catch(err){
        try { localStorage.setItem('sfs_bg_custom', c.toDataURL('image/jpeg', 0.55)); } catch(_){}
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

function clearCustomBg(){
  localStorage.removeItem('sfs_bg_custom');
  customBgImg = null;
  if(bgTheme === 'custom') setBgTheme('gamelike');
  else _updateCustomBgUI();
}

function initBg(){
  bgW = bgc.width  = window.innerWidth;
  bgH = bgc.height = window.innerHeight;

  bgStars = Array.from({length: 140}, () => ({
    x: Math.random()*bgW, y: Math.random()*bgH,
    r: Math.random()*1.2+.2, a: Math.random()*.55+.1,
    ph: Math.random()*Math.PI*2, sp: Math.random()*.005+.002,
    hue: Math.random()<.18 ? 38 : Math.random()<.3 ? 210 : 0
  }));

  bgNebulaClouds = Array.from({length: 12}, (_, i) => ({
    x: Math.random()*bgW, y: Math.random()*bgH,
    rx: (Math.random()*.32+.22)*Math.max(bgW,bgH),
    ry: (Math.random()*.22+.14)*Math.max(bgW,bgH),
    angle: Math.random()*Math.PI*2,
    vx: (Math.random()-.5)*.22, vy: (Math.random()-.5)*.16,
    va: (Math.random()-.5)*.0006,
    hue: [215, 255, 195, 285, 230, 175][i % 6],
    sat: 65 + Math.random()*25,
    alpha: Math.random()*.065 + .035,
    ph: Math.random()*Math.PI*2
  }));

  bgAuroraCurtains = Array.from({length: 6}, (_, i) => ({
    yBase: bgH * (0.15 + i * 0.13),
    amp: bgH * (0.06 + Math.random() * 0.08),
    freq: 0.0018 + Math.random() * 0.0022,
    speed: (0.006 + Math.random() * 0.008) * (i % 2 === 0 ? 1 : -1),
    ph: Math.random() * Math.PI * 2,
    hue: [150, 168, 185, 138, 195, 160][i % 6],
    thickness: bgH * (0.08 + Math.random() * 0.09),
    alpha: 0.045 + Math.random() * 0.045
  }));

  // Solar Wind / Star Drift particles
  bgWarpStreaks = Array.from({length: 95}, () => ({
    x: Math.random() * bgW,
    y: Math.random() * bgH,
    speed: 0.35 + Math.random() * 1.45,
    len: 8 + Math.random() * 34,
    a: 0.12 + Math.random() * 0.42,
    w: Math.random() < 0.2 ? 1.4 : 0.85,
  }));

  // Deep Meteor Shower initial state
  bgMeteors = [];

  // Game-like starfield
  const glCount = Math.max(120, Math.min(280, Math.round((bgW * bgH) / 5500)));
  glStars = Array.from({length: glCount}, () => ({
    x: Math.random() * bgW,
    y: Math.random() * bgH,
    r: 0.45 + Math.pow(Math.random(), 2.8) * 1.35,
    baseA: 0.25 + Math.random() * 0.65,
    twinklePh: Math.random() * Math.PI * 2,
    twinkleSp: 0.008 + Math.random() * 0.022,
    warm: Math.random() < 0.12,
    cool: Math.random() < 0.15,
  }));
}

let _bgLastTs = 0;
function drawBg(ts){
  requestAnimationFrame(drawBg);
  if(ts && ts - _bgLastTs < 33) return;
  if(typeof vpDragging !== 'undefined' && vpDragging) return;
  _bgLastTs = ts || 0;
  bgTick++;

  if(bgTheme === 'solid'){
    bgx.fillStyle = customBgColor || '#04060d';
    bgx.fillRect(0, 0, bgW, bgH);
    return;
  }

  if(bgTheme === 'custom' && customBgImg){
    const iw = customBgImg.naturalWidth, ih = customBgImg.naturalHeight;
    const scale = Math.max(bgW/iw, bgH/ih);
    const dw = iw*scale, dh = ih*scale;
    bgx.drawImage(customBgImg, (bgW-dw)/2, (bgH-dh)/2, dw, dh);
    bgx.fillStyle = 'rgba(0,0,0,0.45)';
    bgx.fillRect(0, 0, bgW, bgH);
    return;
  }

  if(bgTheme === 'gamelike'){
    bgx.fillStyle = '#000000';
    bgx.fillRect(0, 0, bgW, bgH);

    let atmoZones = [];
    const vpEl = document.getElementById('viewport');
    const inEditor = vpEl && vpEl.classList.contains('active')
      && typeof bodies !== 'undefined'
      && typeof bodyWorldPos !== 'undefined'
      && typeof worldToScreen === 'function'
      && typeof getSMAScale === 'function';

    if(inEditor && typeof envFlags !== 'undefined' && envFlags.atmo){
      const vpRect = vpEl.getBoundingClientRect();
      const scl = getSMAScale();
      const _vpZ = typeof vpZ !== 'undefined' ? vpZ : 1;
      for(const [name, b] of Object.entries(bodies)){
        const wp = bodyWorldPos[name];
        if(!wp) continue;
        const radius_m = b.data?.BASE_DATA?.radius || 0;
        if(radius_m <= 0) continue;
        const rMult = typeof getRadiusDifficultyMult === 'function' ? getRadiusDifficultyMult(b.data) : 1;
        const aMult = typeof getAtmoDifficultyMult === 'function' ? getAtmoDifficultyMult(b.data) : 1;
        const physR_px = radius_m * rMult * scl * _vpZ;
        const gradH_m = (b.data?.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.height || 0) * aMult;
        const hasAtmo = gradH_m > 0 && b.data?.ATMOSPHERE_VISUALS_DATA?.GRADIENT?.texture
                        && b.data.ATMOSPHERE_VISUALS_DATA.GRADIENT.texture !== 'None';
        const outerR_px = hasAtmo ? physR_px * (radius_m * rMult + gradH_m) / (radius_m * rMult) : physR_px;
        if(outerR_px < 4) continue;
        const sp = worldToScreen(wp.x, wp.y);
        const sx = sp.x + vpRect.left;
        const sy = sp.y + vpRect.top;
        if(sx + outerR_px < 0 || sx - outerR_px > bgW || sy + outerR_px < 0 || sy - outerR_px > bgH) continue;
        atmoZones.push({ x: sx, y: sy, innerR: physR_px, outerR: outerR_px, hasAtmo });
      }
    }

    for(let i = 0; i < glStars.length; i++){
      const s = glStars[i];
      let a = s.baseA * (0.82 + 0.18 * Math.sin(bgTick * s.twinkleSp + s.twinklePh));
      if(atmoZones.length > 0){
        for(let j = 0; j < atmoZones.length; j++){
          const z = atmoZones[j];
          const dx = s.x - z.x, dy = s.y - z.y;
          const d2 = dx*dx + dy*dy;
          if(d2 < z.outerR * z.outerR){
            const d = Math.sqrt(d2);
            if(d <= z.innerR){
              a = 0;
              break;
            } else if(z.hasAtmo){
              const t = (d - z.innerR) / Math.max(1, z.outerR - z.innerR);
              a *= t * t;
            }
          }
        }
      }
      if(a < 0.015) continue;
      bgx.fillStyle = s.warm
        ? `rgba(255,236,205,${a.toFixed(3)})`
        : s.cool
          ? `rgba(205,228,255,${a.toFixed(3)})`
          : `rgba(255,255,255,${a.toFixed(3)})`;
      if(s.r <= 0.8){
        bgx.fillRect(s.x, s.y, s.r * 1.6, s.r * 1.6);
      } else {
        bgx.beginPath();
        bgx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        bgx.fill();
      }
    }
    return;
  }

  if(bgTheme === 'nebula'){
    bgx.fillStyle = customBgColor || '#03040c';
    bgx.fillRect(0, 0, bgW, bgH);
    bgNebulaClouds.forEach(c => {
      c.x += c.vx; c.y += c.vy; c.angle += c.va;
      if(c.x < -c.rx) c.x = bgW + c.rx;
      if(c.x > bgW + c.rx) c.x = -c.rx;
      if(c.y < -c.ry) c.y = bgH + c.ry;
      if(c.y > bgH + c.ry) c.y = -c.ry;
      const pulse = c.alpha * (0.75 + 0.25*Math.sin(bgTick*.008 + c.ph));
      bgx.save();
      bgx.translate(c.x, c.y);
      bgx.rotate(c.angle);
      bgx.scale(1, c.ry/c.rx);
      const g = bgx.createRadialGradient(0, 0, 0, 0, 0, c.rx);
      g.addColorStop(0,   `hsla(${c.hue},${c.sat}%,55%,${pulse})`);
      g.addColorStop(0.5, `hsla(${c.hue+18},${c.sat-10}%,38%,${pulse*.45})`);
      g.addColorStop(1,   `hsla(${c.hue},50%,20%,0)`);
      bgx.fillStyle = g;
      bgx.beginPath(); bgx.arc(0, 0, c.rx, 0, Math.PI*2); bgx.fill();
      bgx.restore();
    });
    bgStars.forEach(s => {
      const a = s.a * (.45 + .55*Math.sin(bgTick*s.sp + s.ph));
      bgx.fillStyle = s.hue ? `hsla(${s.hue},85%,85%,${a})` : `rgba(215,232,255,${a})`;
      bgx.beginPath(); bgx.arc(s.x, s.y, s.r, 0, Math.PI*2); bgx.fill();
    });
    return;
  }

  if(bgTheme === 'matrix'){
    bgx.fillStyle = customBgColor || '#02060a';
    bgx.fillRect(0, 0, bgW, bgH);
    bgAuroraCurtains.forEach(c => {
      c.ph += c.speed;
      const step = 28;
      bgx.save();
      bgx.beginPath();
      for(let x = 0; x <= bgW + step; x += step){
        const y = c.yBase
          + Math.sin(x * c.freq + c.ph) * c.amp
          + Math.sin(x * c.freq * 1.7 - c.ph * 0.6) * (c.amp * 0.4);
        if(x === 0) bgx.moveTo(x, y);
        else bgx.lineTo(x, y);
      }
      bgx.lineTo(bgW, bgH); bgx.lineTo(0, bgH); bgx.closePath();
      const grad = bgx.createLinearGradient(0, c.yBase - c.amp, 0, c.yBase + c.amp + c.thickness * 1.4);
      grad.addColorStop(0,   `hsla(${c.hue},85%,58%,0)`);
      grad.addColorStop(0.25,`hsla(${c.hue},90%,55%,${c.alpha * 1.3})`);
      grad.addColorStop(0.6, `hsla(${c.hue+22},80%,42%,${c.alpha * 0.6})`);
      grad.addColorStop(1,   `hsla(${c.hue+35},70%,30%,0)`);
      bgx.fillStyle = grad;
      bgx.fill();
      bgx.restore();
    });
    bgStars.forEach(s => {
      const a = s.a * (.4 + .6*Math.sin(bgTick*s.sp + s.ph));
      bgx.fillStyle = `rgba(190,245,235,${a * 0.85})`;
      bgx.beginPath(); bgx.arc(s.x, s.y, s.r * 0.9, 0, Math.PI*2); bgx.fill();
    });
    return;
  }

  // ── NEW v6.0 Animation 1: Solar Wind / Star Drift ────────────────────────
  if(bgTheme === 'warp'){
    bgx.fillStyle = customBgColor || '#03050b';
    bgx.fillRect(0, 0, bgW, bgH);
    const acRgb = getComputedStyle(document.documentElement).getPropertyValue('--ac-rgb').trim() || '120,200,255';
    for(let i = 0; i < bgWarpStreaks.length; i++){
      const p = bgWarpStreaks[i];
      p.x -= p.speed * 1.35;
      p.y += p.speed * 0.22;
      if(p.x + p.len < 0){ p.x = bgW + p.len; p.y = Math.random() * bgH; }
      if(p.y > bgH + 20){ p.y = -20; p.x = Math.random() * bgW; }
      bgx.strokeStyle = `rgba(${acRgb},${p.a.toFixed(3)})`;
      bgx.lineWidth = p.w;
      bgx.beginPath();
      bgx.moveTo(p.x, p.y);
      bgx.lineTo(p.x + p.len, p.y - p.len * 0.16);
      bgx.stroke();
    }
    bgStars.forEach(s => {
      const a = s.a * 0.55;
      bgx.fillStyle = `rgba(220,235,255,${a.toFixed(3)})`;
      bgx.fillRect(s.x, s.y, s.r, s.r);
    });
    return;
  }

  // ── NEW v6.0 Animation 2: Celestial Astrolabe Grid ───────────────────────
  if(bgTheme === 'grid'){
    bgx.fillStyle = customBgColor || '#04070f';
    bgx.fillRect(0, 0, bgW, bgH);
    const acRgb = getComputedStyle(document.documentElement).getPropertyValue('--ac-rgb').trim() || '120,200,255';
    const cx = bgW * 0.5, cy = bgH * 0.5;
    const maxR = Math.hypot(bgW, bgH) * 0.52;
    const rot = bgTick * 0.0008;

    bgx.save();
    bgx.translate(cx, cy);
    bgx.lineWidth = 1;
    // Concentric orbital coordinate rings
    for(let k = 1; k <= 5; k++){
      const rad = (maxR / 5) * k;
      bgx.strokeStyle = `rgba(${acRgb},${(0.055 + (k % 2) * 0.03).toFixed(3)})`;
      bgx.setLineDash(k % 2 === 0 ? [3, 9] : []);
      bgx.beginPath();
      bgx.arc(0, 0, rad, 0, Math.PI * 2);
      bgx.stroke();
    }
    bgx.setLineDash([]);
    // Slowly rotating radial azimuth lines
    bgx.strokeStyle = `rgba(${acRgb},0.05)`;
    for(let a = 0; a < 12; a++){
      const ang = rot + (a * Math.PI) / 6;
      bgx.beginPath();
      bgx.moveTo(Math.cos(ang) * (maxR * 0.15), Math.sin(ang) * (maxR * 0.15));
      bgx.lineTo(Math.cos(ang) * maxR, Math.sin(ang) * maxR);
      bgx.stroke();
    }
    bgx.restore();

    bgStars.forEach(s => {
      const a = s.a * (.45 + .55 * Math.sin(bgTick * s.sp + s.ph));
      bgx.fillStyle = `rgba(215,232,255,${(a * 0.7).toFixed(3)})`;
      bgx.fillRect(s.x, s.y, s.r, s.r);
    });
    return;
  }

  // ── NEW v6.0 Animation 3: Deep Meteor Shower ─────────────────────────────
  if(bgTheme === 'meteor'){
    bgx.fillStyle = customBgColor || '#02040a';
    bgx.fillRect(0, 0, bgW, bgH);
    bgStars.forEach(s => {
      const a = s.a * (.5 + .5 * Math.sin(bgTick * s.sp + s.ph));
      bgx.fillStyle = s.hue ? `hsla(${s.hue},80%,85%,${a.toFixed(3)})` : `rgba(220,235,255,${a.toFixed(3)})`;
      bgx.beginPath(); bgx.arc(s.x, s.y, s.r, 0, Math.PI * 2); bgx.fill();
    });
    if(bgMeteors.length < 4 && Math.random() < 0.025){
      bgMeteors.push({
        x: Math.random() * bgW * 1.15,
        y: -10 - Math.random() * 60,
        vx: -(4.5 + Math.random() * 4.5),
        vy: 3.2 + Math.random() * 3.4,
        len: 42 + Math.random() * 65,
        life: 0,
        maxLife: 38 + Math.random() * 28,
      });
    }
    for(let i = bgMeteors.length - 1; i >= 0; i--){
      const m = bgMeteors[i];
      m.x += m.vx; m.y += m.vy; m.life++;
      const t = m.life / m.maxLife;
      const alpha = Math.sin(Math.min(1, t) * Math.PI) * 0.72;
      if(t >= 1 || m.x < -120 || m.y > bgH + 120){
        bgMeteors.splice(i, 1);
        continue;
      }
      const mag = Math.hypot(m.vx, m.vy) || 1;
      const tx = m.x - (m.vx / mag) * m.len;
      const ty = m.y - (m.vy / mag) * m.len;
      const g = bgx.createLinearGradient(m.x, m.y, tx, ty);
      g.addColorStop(0, `rgba(240,248,255,${alpha.toFixed(3)})`);
      g.addColorStop(1, 'rgba(140,200,255,0)');
      bgx.strokeStyle = g;
      bgx.lineWidth = 1.4;
      bgx.beginPath(); bgx.moveTo(m.x, m.y); bgx.lineTo(tx, ty); bgx.stroke();
    }
    return;
  }

  // Fallback
  bgx.fillStyle = customBgColor || '#04060d';
  bgx.fillRect(0, 0, bgW, bgH);
}

window.addEventListener('resize', initBg);
initBg();
requestAnimationFrame(drawBg);