// ════════════════════════════════ NAV & EXIT PROTECTION ════════════════════════════════
// Reliable cross-platform file input trigger (Android blocks programmatic .click()
// unless called synchronously from a user gesture with no ancestor overflow:hidden)
function triggerFileInput(id){
  const el = document.getElementById(id);
  if(el) el.click();
}

function show(id){
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hide'));
  const el = document.getElementById(id);
  if(el) el.classList.remove('hide');
}

function _syncThemeBtns(){
  document.querySelectorAll('.theme-btn').forEach(b => {
    const active = b.dataset.theme === bgTheme;
    b.classList.toggle('active', active);
    b.style.borderColor = active ? 'var(--ac65)' : 'var(--ac20)';
    b.style.background  = active ? 'var(--hp1)'  : 'var(--dp3)';
  });
}

// ── Mobile Back-Button & Accidental-Exit Guard ──────────────────────────────
// Prevents mobile users from losing progress when pressing browser/hardware Back
// or closing the tab:
//   1. Registers `beforeunload` when a system has bodies ("Leave site?" browser prompt)
//   2. Pushes a history sentinel while active in the editor so pressing Back on mobile
//      intercepts `popstate`, re-pushes the sentinel, and opens a clean confirmation dialog.
let _exitGuardArmed = false;

function _hasActiveSession(){
  return typeof bodies !== 'undefined' && bodies && Object.keys(bodies).length > 0;
}

function _armHistoryGuard(){
  if(_exitGuardArmed) return;
  try {
    if(!history.state || !history.state.sfsEditorGuard){
      history.pushState({ sfsEditorGuard: true, ts: Date.now() }, '');
    }
    _exitGuardArmed = true;
  } catch(_){}
}

function _showExitGuardModal(){
  let modal = document.getElementById('modal-exit-guard');
  if(!modal){
    modal = document.createElement('div');
    modal.id = 'modal-exit-guard';
    modal.className = 'exit-guard-overlay';
    modal.innerHTML = `
      <div class="mpanel exit-guard-panel">
        <div class="exit-guard-head">
          <svg class="icon" style="width:20px;height:20px;color:var(--amber,#f0b040)"><use href="#icon-alert-triangle"></use></svg>
          <h2>UNSAVED PROGRESS GUARD</h2>
        </div>
        <p class="exit-guard-msg">
          You pressed Back while editing a system. Your work is protected so you don't lose progress accidentally.
        </p>
        <div class="exit-guard-actions">
          <button class="mf-btn ok" id="eg-stay">STAY IN EDITOR</button>
          <button class="mf-btn" id="eg-save-menu">SAVE &amp; GO TO MENU</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector('#eg-stay').onclick = () => {
      modal.classList.remove('open');
      if(typeof SFX !== 'undefined') SFX.click();
    };
    modal.querySelector('#eg-save-menu').onclick = async () => {
      modal.classList.remove('open');
      if(typeof autosaveFlush === 'function') await autosaveFlush();
      goStart();
    };
  }
  modal.classList.add('open');
  if(typeof SFX !== 'undefined') SFX.warning();
}

window.addEventListener('beforeunload', (e) => {
  if(_hasActiveSession()){
    if(typeof autosaveFlush === 'function') { try { autosaveFlush(); } catch(_){} }
    e.preventDefault();
    e.returnValue = '';
    return '';
  }
});

window.addEventListener('popstate', () => {
  const inEditor = !document.getElementById('s-new')?.classList.contains('hide');
  if(_hasActiveSession() || inEditor){
    // Re-push sentinel immediately so repeated Back taps still stay protected
    try { history.pushState({ sfsEditorGuard: true, ts: Date.now() }, ''); } catch(_){}
    // If a drawer or modal is open, close it cleanly first!
    const drawer = document.getElementById('editor-drawer');
    if(drawer && drawer.classList.contains('open')){
      if(typeof closeEditorDrawer === 'function') closeEditorDrawer();
      return;
    }
    const astroModal = document.getElementById('modal-explorer');
    if(astroModal && astroModal.classList.contains('open')){
      if(typeof ExplorerTools !== 'undefined') ExplorerTools.close();
      return;
    }
    const sb = document.getElementById('sidebar');
    if(sb && sb.classList.contains('open') && window.innerWidth <= 768){
      if(typeof closeSidebar === 'function') closeSidebar();
      return;
    }
    if(_hasActiveSession()){
      _showExitGuardModal();
    } else if(inEditor){
      goStart();
    }
  }
});

// ── Left Slide-Out Editor Menu Drawer ───────────────────────────────────────
function toggleEditorDrawer(){
  const drawer = document.getElementById('editor-drawer');
  const backdrop = document.getElementById('editor-drawer-backdrop');
  if(!drawer) return;
  const open = !drawer.classList.contains('open');
  drawer.classList.toggle('open', open);
  if(backdrop) backdrop.classList.toggle('open', open);
  if(typeof SFX !== 'undefined') SFX.select();
}

function closeEditorDrawer(){
  const drawer = document.getElementById('editor-drawer');
  const backdrop = document.getElementById('editor-drawer-backdrop');
  if(drawer) drawer.classList.remove('open');
  if(backdrop) backdrop.classList.remove('open');
}

// ── Camera Position Persistence (survives Exit to Menu & reload) ─────────────
const _CAM_LS_KEY = 'sfs_editor_cam_v1';
let _savedEditorCam = null;

function _syncZoomHudFromVp(){
  const zb = document.getElementById('sb-zoom');
  if(!zb || typeof vpZ === 'undefined') return;
  const pct = vpZ * 100;
  if(pct >= 10000)      zb.textContent = Math.round(pct).toLocaleString() + '%';
  else if(pct >= 10)    zb.textContent = Math.round(pct) + '%';
  else if(pct >= 0.1)   zb.textContent = pct.toFixed(1) + '%';
  else                  zb.textContent = pct.toPrecision(2) + '%';
}

function saveEditorCamera(){
  if(typeof vpOffX === 'undefined' || typeof vpOffY === 'undefined' || typeof vpZ === 'undefined') return null;
  if(!Number.isFinite(vpOffX) || !Number.isFinite(vpOffY) || !Number.isFinite(vpZ) || vpZ <= 0) return null;
  const titleEl = document.getElementById('tb-title');
  const snap = {
    vpOffX,
    vpOffY,
    vpZ,
    title: titleEl ? titleEl.textContent : '',
    bodyCount: _hasActiveSession() ? Object.keys(bodies).length : 0,
    ts: Date.now(),
  };
  _savedEditorCam = snap;
  try { localStorage.setItem(_CAM_LS_KEY, JSON.stringify(snap)); } catch(_){}
  return snap;
}

function clearSavedEditorCamera(){
  _savedEditorCam = null;
  try { localStorage.removeItem(_CAM_LS_KEY); } catch(_){}
}

function restoreEditorCamera(explicitCam){
  const cam = explicitCam || _savedEditorCam;
  if(!cam) return false;
  if(Number.isFinite(cam.vpOffX)) vpOffX = cam.vpOffX;
  if(Number.isFinite(cam.vpOffY)) vpOffY = cam.vpOffY;
  if(Number.isFinite(cam.vpZ) && cam.vpZ > 0) vpZ = cam.vpZ;
  _syncZoomHudFromVp();
  return true;
}

window.saveEditorCamera       = saveEditorCamera;
window.clearSavedEditorCamera = clearSavedEditorCamera;
window.restoreEditorCamera    = restoreEditorCamera;
window._syncZoomHudFromVp     = _syncZoomHudFromVp;

function goStart(){
  const hasSession = _hasActiveSession();
  // Capture exact camera position BEFORE closing sidebar or hiding editor
  if(hasSession){
    saveEditorCamera();
    if(typeof autosaveFlush === 'function') autosaveFlush();
    else if(typeof autosaveMarkDirty === 'function') autosaveMarkDirty(150);
  }
  closeEditorDrawer();
  show('s-start');
  document.getElementById('viewport')?.classList.remove('active');
  if(typeof window._bgOnScreenChange === 'function') window._bgOnScreenChange();
  _syncThemeBtns();
  if(typeof closeSidebar === 'function') closeSidebar();
  if(typeof exitGroupSelect === 'function') exitGroupSelect();
  // Always reset to main nav when returning to start
  const mainNav = document.getElementById('s-start-main-nav');
  const createNav = document.getElementById('s-start-create-nav');
  if(mainNav)   mainNav.style.display   = '';
  if(createNav) createNav.style.display = 'none';
  // Swap label + SVG icon based on whether a session exists
  const lbl  = document.getElementById('btn-new-label');
  const mico = document.getElementById('btn-new-mico');
  const btn  = document.getElementById('btn-new-system');
  if(lbl)  lbl.textContent = hasSession ? 'RESUME SESSION' : 'CREATE NEW SYSTEM';
  if(mico) mico.innerHTML  = hasSession
    ? '<svg class="icon"><use href="#icon-play"></use></svg>'
    : '<svg class="icon"><use href="#icon-sparkle"></use></svg>';
  if(btn)  btn.style.borderColor = hasSession ? 'rgba(48,224,144,.45)' : '';
  if(btn)  btn.style.color       = hasSession ? 'var(--jade)' : '';
}

function goNew(){
  closeEditorDrawer();
  show('s-new');
  _armHistoryGuard();
  const sNew = document.getElementById('s-new');
  if(sNew){
    sNew.style.pointerEvents = 'none';
    setTimeout(() => { sNew.style.pointerEvents = ''; }, 420);
  }
  document.getElementById('viewport')?.classList.add('active');
  if(typeof window._bgOnScreenChange === 'function') window._bgOnScreenChange();
  if(Object.keys(bodies || {}).length === 0){
    clearSavedEditorCamera();
    vpOffX = 0; vpOffY = 0; vpZ = 1;
    _syncZoomHudFromVp();
  } else {
    // Restore exact remembered camera position if exiting & returning to this session
    if(_savedEditorCam){
      restoreEditorCamera(_savedEditorCam);
    } else {
      _syncZoomHudFromVp();
    }
  }
  setTimeout(() => {
    if(typeof resizeViewport === 'function') resizeViewport();
    if(Object.keys(bodies || {}).length > 0 && _savedEditorCam){
      restoreEditorCamera(_savedEditorCam);
      if(typeof drawViewport === 'function') drawViewport();
    }
  }, 80);
  if(typeof syncAddBodyBtn === 'function') syncAddBodyBtn();
  if(typeof syncUndoRedoBtns === 'function') syncUndoRedoBtns();
}

function goOpen(){
  closeEditorDrawer();
  show('s-open');
  if(typeof exitGroupSelect === 'function') exitGroupSelect();
  const hasSession = _hasActiveSession();
  const warn = document.getElementById('open-session-warn');
  if(warn) warn.style.display = hasSession ? '' : 'none';
  const importBtn = document.getElementById('btn-import-system');
  if(importBtn) importBtn.style.display = hasSession ? '' : 'none';
}

// "START WITH EMPTY SYSTEM" from the open screen — uses in-app confirm modal (no window.confirm)
let _pendingEmptyConfirm = false;
function goNewFromOpen(){
  if(_hasActiveSession() && !_pendingEmptyConfirm){
    if(typeof confirmClearAll === 'function'){
      const btn = document.getElementById('btn-start-empty-open');
      if(btn && btn.dataset.armed !== '1'){
        btn.dataset.armed = '1';
        const orig = btn.innerHTML;
        btn.innerHTML = '<svg class="icon"><use href="#icon-alert-triangle"></use></svg> TAP AGAIN TO CLEAR &amp; START EMPTY';
        setTimeout(() => { if(btn.dataset.armed === '1'){ btn.dataset.armed = '0'; btn.innerHTML = orig; } }, 3500);
        if(typeof SFX !== 'undefined') SFX.warning();
        return;
      }
      if(btn) btn.dataset.armed = '0';
    }
    bodies = {};
    clearSavedEditorCamera();
    assets.textures = []; assets.heightmaps = []; assets.other = [];
    if(typeof clearUndoRedo === 'function') clearUndoRedo();
    else { undoStack = []; redoStack = []; }
    Object.keys(textureCache).forEach(k => delete textureCache[k]);
    Object.keys(texPixelCache).forEach(k => delete texPixelCache[k]);
    if(typeof autosaveClear === 'function') autosaveClear();
    if(typeof updateStatusBar === 'function') updateStatusBar();
    if(typeof syncAddBodyBtn === 'function') syncAddBodyBtn();
    document.getElementById('empty-state')?.classList.remove('gone');
  }
  goNew();
}

// ── Featured Systems Preview Pre-Decode & Thumbnail Cache ───────────────────
// Downscales multi-MB preview PNGs in memory to card-width bitmaps (~760px) and
// keeps strong decoded references so fast mobile/desktop scrolling NEVER evicts
// or stalls re-decoding thumbnails.
const _fsThumbCache = new Map();
let _fsWarmed = false;

function _warmFeaturedPreviews(){
  if(_fsWarmed) return;
  _fsWarmed = true;
  const imgs = document.querySelectorAll('#s-featured .fs-card-preview img');
  const maxW = Math.min(820, Math.max(480, Math.round(Math.min(window.innerWidth, 900) * Math.min(window.devicePixelRatio || 1, 1.5))));

  imgs.forEach(img => {
    const origSrc = img.getAttribute('src');
    if(!origSrc) return;
    img.loading = 'eager';
    img.decoding = 'async';

    const processLoaded = () => {
      if(_fsThumbCache.has(origSrc)) return;
      const nw = img.naturalWidth, nh = img.naturalHeight;
      if(!nw || !nh) return;
      // Lock natural aspect ratio on wrapper so scrolling never reflows
      const box = img.parentElement;
      if(box && box.classList.contains('fs-card-preview')){
        box.style.aspectRatio = `${nw} / ${nh}`;
      }
      // If source image is larger than display size, rasterize once to a compact
      // GPU-friendly JPEG/WebP blob URL so Chromium never evicts giant PNG bitmaps
      if(nw > maxW){
        try {
          const scale = maxW / nw;
          const cw = Math.round(nw * scale);
          const ch = Math.max(1, Math.round(nh * scale));
          const cv = document.createElement('canvas');
          cv.width = cw;
          cv.height = ch;
          const cx = cv.getContext('2d', { alpha: false });
          cx.fillStyle = '#070a12';
          cx.fillRect(0, 0, cw, ch);
          cx.drawImage(img, 0, 0, cw, ch);
          cv.toBlob(blob => {
            if(!blob) return;
            const blobUrl = URL.createObjectURL(blob);
            const warmImg = new Image();
            warmImg.decoding = 'async';
            warmImg.onload = () => {
              if(typeof warmImg.decode === 'function') warmImg.decode().catch(() => {});
              _fsThumbCache.set(origSrc, { url: blobUrl, img: warmImg });
              img.src = blobUrl;
              img.classList.add('fs-img-ready');
            };
            warmImg.src = blobUrl;
          }, 'image/jpeg', 0.86);
          return;
        } catch(_){}
      }
      if(typeof img.decode === 'function') img.decode().catch(() => {});
      _fsThumbCache.set(origSrc, { url: origSrc, img });
      img.classList.add('fs-img-ready');
    };

    if(img.complete && img.naturalWidth > 0){
      processLoaded();
    } else {
      img.addEventListener('load', processLoaded, { once: true });
    }
  });
}

// Warm featured previews gently during idle time after initial load
if(typeof requestIdleCallback === 'function'){
  window.addEventListener('load', () => requestIdleCallback(_warmFeaturedPreviews, { timeout: 2500 }), { once: true });
} else {
  window.addEventListener('load', () => setTimeout(_warmFeaturedPreviews, 1500), { once: true });
}

function goFeatured(){
  closeEditorDrawer();
  show('s-featured');
  if(typeof window._bgOnScreenChange === 'function') window._bgOnScreenChange();
  if(typeof exitGroupSelect === 'function') exitGroupSelect();
  _warmFeaturedPreviews();
}
