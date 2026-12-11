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

function goStart(){
  closeEditorDrawer();
  show('s-start');
  document.getElementById('viewport')?.classList.remove('active');
  _syncThemeBtns();
  if(typeof closeSidebar === 'function') closeSidebar();
  if(typeof exitGroupSelect === 'function') exitGroupSelect();
  // Always reset to main nav when returning to start
  const mainNav = document.getElementById('s-start-main-nav');
  const createNav = document.getElementById('s-start-create-nav');
  if(mainNav)   mainNav.style.display   = '';
  if(createNav) createNav.style.display = 'none';
  // Swap label + SVG icon based on whether a session exists
  const hasSession = _hasActiveSession();
  const lbl  = document.getElementById('btn-new-label');
  const mico = document.getElementById('btn-new-mico');
  const btn  = document.getElementById('btn-new-system');
  if(lbl)  lbl.textContent = hasSession ? 'RESUME SESSION' : 'CREATE NEW SYSTEM';
  if(mico) mico.innerHTML  = hasSession
    ? '<svg class="icon"><use href="#icon-play"></use></svg>'
    : '<svg class="icon"><use href="#icon-sparkle"></use></svg>';
  if(btn)  btn.style.borderColor = hasSession ? 'rgba(48,224,144,.45)' : '';
  if(btn)  btn.style.color       = hasSession ? 'var(--jade)' : '';
  if(hasSession && typeof autosaveMarkDirty === 'function') autosaveMarkDirty(400);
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
  if(Object.keys(bodies || {}).length === 0){
    vpOffX = 0; vpOffY = 0; vpZ = 1;
    const zb = document.getElementById('sb-zoom');
    if(zb) zb.textContent = '100%';
  }
  setTimeout(() => {
    if(typeof resizeViewport === 'function') resizeViewport();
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

function goFeatured(){
  closeEditorDrawer();
  show('s-featured');
  if(typeof exitGroupSelect === 'function') exitGroupSelect();
}
