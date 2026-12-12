// ════════════════════════════════ STATE ════════════════════════════════
let bodies = {};        // { name: { data, preset, isCenter } }
let selectedBody = null;
let isForCenter = false;
let selectedPresetKey = 'Sun'; // now uses name-key instead of type-id


// ════════════════════════════════ UNDO / REDO STACKS ════════════════════════════════
const MAX_UNDO = 40;
let undoStack = [];
let redoStack = [];

function syncUndoRedoBtns(){
  const undoBtn = document.getElementById('undo-btn');
  const redoBtn = document.getElementById('redo-btn');
  if(undoBtn){
    undoBtn.disabled = undoStack.length === 0;
    undoBtn.classList.toggle('undo-active', undoStack.length > 0);
  }
  if(redoBtn){
    redoBtn.disabled = redoStack.length === 0;
    redoBtn.classList.toggle('undo-active', redoStack.length > 0);
  }
}

function clearUndoRedo(){
  undoStack = [];
  redoStack = [];
  syncUndoRedoBtns();
}

function pushUndo(){
  // Deep-clone current bodies state and push onto undo stack; new action clears redo stack
  const ser = typeof sfsSnapshotStringify === 'function' ? sfsSnapshotStringify : JSON.stringify;
  undoStack.push(ser(bodies));
  if(undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack = [];
  syncUndoRedoBtns();
}

function _applyHistorySnapshot(snapshot){
  const parse = typeof sfsSnapshotParse === 'function' ? sfsSnapshotParse : JSON.parse;
  bodies = parse(snapshot);
  // Clear or refresh sidebar depending on whether selected body still exists
  if(selectedBody && !bodies[selectedBody]){
    if(typeof closeSidebar === 'function') closeSidebar();
  } else if(selectedBody && bodies[selectedBody] && typeof fillSidebar === 'function'){
    fillSidebar(selectedBody);
  }
  // Restore empty-state if no center left, hide if center restored
  const hasCenter = Object.values(bodies).some(b => b.isCenter);
  const es = document.getElementById('empty-state');
  if(es) es.classList.toggle('gone', hasCenter);
  if(typeof invalidateTerrainCache === 'function') invalidateTerrainCache('*');
  if(typeof updateStatusBar === 'function') updateStatusBar();
  if(typeof syncAddBodyBtn === 'function') syncAddBodyBtn();
  if(typeof resizeViewport === 'function') resizeViewport();
  if(typeof drawViewport === 'function') drawViewport();
  if(typeof autosaveMarkDirty === 'function') autosaveMarkDirty(1200);
}

function undoAction(){
  if(!undoStack.length) return;
  const ser = typeof sfsSnapshotStringify === 'function' ? sfsSnapshotStringify : JSON.stringify;
  redoStack.push(ser(bodies));
  if(redoStack.length > MAX_UNDO) redoStack.shift();
  const snapshot = undoStack.pop();
  _applyHistorySnapshot(snapshot);
  syncUndoRedoBtns();
}

function redoAction(){
  if(!redoStack.length) return;
  const ser = typeof sfsSnapshotStringify === 'function' ? sfsSnapshotStringify : JSON.stringify;
  undoStack.push(ser(bodies));
  if(undoStack.length > MAX_UNDO) undoStack.shift();
  const snapshot = redoStack.pop();
  _applyHistorySnapshot(snapshot);
  syncUndoRedoBtns();
}

// ── Keyboard shortcuts ──────────────────────────────────────────────────────
// Returns true if focus is inside any text/number input — shortcuts must be
// suppressed in that case to avoid interfering with typing.
function isTypingTarget(){
  const t = document.activeElement;
  if(!t) return false;
  const tag = t.tagName;
  if(tag === 'TEXTAREA') return true;
  if(tag === 'INPUT'){
    const ty = (t.type||'').toLowerCase();
    // range sliders are NOT typing targets
    if(ty === 'range') return false;
    return true; // text, number, email, search, password, etc.
  }
  if(t.isContentEditable) return true;
  return false;
}

// WASD camera pan — held-key state & RAF loop
const _wasd = { w:false, a:false, s:false, d:false };
let _wasdRaf = null;
function _wasdStep(){
  const anyDown = _wasd.w || _wasd.a || _wasd.s || _wasd.d;
  if(!anyDown){ _wasdRaf = null; return; }
  // Base speed in world-units/frame; divide by vpZ so screen pixels/frame
  // stays constant regardless of zoom level.
  const spd = (parseFloat(document.getElementById('wasd-sensitivity')?.value) || 6) / vpZ;
  if(_wasd.w) vpOffY += spd;   // W = pan up
  if(_wasd.s) vpOffY -= spd;   // S = pan down
  if(_wasd.a) vpOffX += spd;   // A = pan left
  if(_wasd.d) vpOffX -= spd;   // D = pan right
  drawViewport();
  _wasdRaf = requestAnimationFrame(_wasdStep);
}

document.addEventListener('keydown', e => {
  // ── Ctrl+Z / Cmd+Z undo & Ctrl+Y / Ctrl+Shift+Z redo (always active) ──
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey){
    e.preventDefault();
    undoAction();
    return;
  }
  if((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))){
    e.preventDefault();
    redoAction();
    return;
  }
  // ── Ctrl+S quick manual save ──
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's'){
    e.preventDefault();
    if(typeof manualSaveSystem === 'function') manualSaveSystem();
    return;
  }
  // ── All other shortcuts: suppress inside text/number inputs ──
  if(isTypingTarget()) return;
  if(e.ctrlKey || e.metaKey || e.altKey) return;

  switch(e.key){
    // Body actions
    case 'z': case 'Z':
      e.preventDefault();
      if(selectedBody) zoomToBody(selectedBody);
      break;
    case 'b': case 'B':
      e.preventDefault();
      addBodyPrompt();
      return;
    case 'r': case 'R':
      e.preventDefault();
      if(selectedBody) replaceBodyPrompt();
      return;
    case 'Escape':
      e.preventDefault();
      if(document.getElementById('txt-err-menu')?.classList.contains('open') && typeof TxtErrorLog !== 'undefined'){
        TxtErrorLog.closeMenu();
        break;
      }
      if(document.getElementById('modal-confirm-load')?.classList.contains('open') && typeof resolveReplaceSessionModal === 'function'){
        resolveReplaceSessionModal(false);
        break;
      }
      if(document.getElementById('modal-delete')?.classList.contains('open') && typeof closeDeleteModal === 'function'){
        closeDeleteModal();
        break;
      }
      if(document.getElementById('modal-clear')?.classList.contains('open') && typeof closeClearAll === 'function'){
        closeClearAll();
        break;
      }
      if(typeof closeEditorDrawer === 'function') closeEditorDrawer();
      if(typeof groupSelectMode !== 'undefined' && groupSelectMode){
        if(typeof exitGroupSelect === 'function') exitGroupSelect();
      }
      break;
    case 'Delete':
      e.preventDefault();
      if(typeof groupSelectMode !== 'undefined' && groupSelectMode && typeof groupSelDeleteAll === 'function'){
        groupSelDeleteAll();
      } else if(selectedBody){
        confirmDeleteBody();
      }
      return;
    // WASD camera movement
    case 'w': case 'W': e.preventDefault(); _wasd.w = true; break;
    case 'a': case 'A': e.preventDefault(); _wasd.a = true; break;
    case 's': case 'S': e.preventDefault(); _wasd.s = true; break;
    case 'd': case 'D': e.preventDefault(); _wasd.d = true; break;
  }
  // Start RAF loop if any movement key is now held
  if((_wasd.w||_wasd.a||_wasd.s||_wasd.d) && !_wasdRaf)
    _wasdRaf = requestAnimationFrame(_wasdStep);
});

document.addEventListener('keyup', e => {
  switch(e.key){
    case 'w': case 'W': _wasd.w = false; break;
    case 'a': case 'A': _wasd.a = false; break;
    case 's': case 'S': _wasd.s = false; break;
    case 'd': case 'D': _wasd.d = false; break;
  }
});
