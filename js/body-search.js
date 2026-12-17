// ════════════════════════════════ BODY HIERARCHY & SEARCH DROPDOWN ════════════════════════════════

let _bsearchActiveTags = new Set(); // currently active tag filters
let _btreeExpanded = new Set();     // body names currently expanded in the hierarchy
let _btreeLastCenterKey = null;

function _btreeIsOpen(){
  const dd = document.getElementById('body-tree-dropdown');
  return !!(dd && dd.classList.contains('open'));
}

function toggleBodyTreeMenu(){
  if(_btreeIsOpen()) closeBodySearch();
  else openBodySearch();
}
window.toggleBodyTreeMenu = toggleBodyTreeMenu;

function openBodySearch(){
  const dd = document.getElementById('body-tree-dropdown');
  const btn = document.getElementById('btn-body-tree');
  if(!dd) return;
  dd.classList.add('open');
  if(btn){
    btn.classList.add('active');
    btn.setAttribute('aria-expanded', 'true');
  }
  _bsearchBuildTagFilters();
  _bsearchRebuildNow();
}

function closeBodySearch(){
  const dd = document.getElementById('body-tree-dropdown');
  const btn = document.getElementById('btn-body-tree');
  if(dd) dd.classList.remove('open');
  if(btn){
    btn.classList.remove('active');
    btn.setAttribute('aria-expanded', 'false');
  }
}

function bsearchClearInput(){
  const inp = document.getElementById('bsearch-input');
  if(inp){
    inp.value = '';
    inp.focus();
  }
  _bsearchRebuildNow();
}
window.bsearchClearInput = bsearchClearInput;

// ── Tag filter bar ────────────────────────────────────────────────────────────
// Collect all unique tags present across bodies. Only renders chips when tags exist.
function _bsearchBuildTagFilters(){
  const bar = document.getElementById('bsearch-tag-filters');
  if(!bar) return;
  bar.innerHTML = '';

  const allTags = new Set();
  let hasUntagged = false;
  Object.values(bodies).forEach(b => {
    const raw = b.data.editor || '';
    const tags = raw ? raw.split(',').map(t => t.trim()).filter(Boolean) : [];
    if(tags.length === 0) hasUntagged = true;
    tags.forEach(t => allTags.add(t));
  });

  // Hide bar completely when no custom tags exist in the system (keeps dropdown compact)
  if(allTags.size === 0 && !_bsearchActiveTags.has('__untagged__')) return;

  if(hasUntagged){
    bar.appendChild(_bsearchTagChip('__untagged__', 'Untagged',
      'rgba(160,170,190,.75)', 'rgba(140,150,170,.16)', 'rgba(140,150,170,.35)'));
  }

  [...allTags].sort().forEach(tag => {
    const preset = (typeof SB_TAG_PRESETS !== 'undefined')
      ? SB_TAG_PRESETS.find(p => p.label.toLowerCase() === tag.toLowerCase())
      : null;
    const col = preset ? preset.color : 'rgba(120,160,255,.85)';
    bar.appendChild(_bsearchTagChip(tag, tag, col,
      `${col.replace(')',',').replace('rgba(','rgba(').replace(/,[^,]+\)$/,',')}0.12)`,
      `${col.replace(')',',').replace('rgba(','rgba(').replace(/,[^,]+\)$/,',')}0.4)`));
  });
}

function _bsearchTagChip(key, label, color, bgOff, bdOff){
  const chip = document.createElement('button');
  chip.type = 'button';
  const active = _bsearchActiveTags.has(key);

  chip.dataset.tagKey = key;
  chip.style.cssText = [
    'font-family:"JetBrains Mono",monospace','font-size:.5rem','letter-spacing:.05em',
    'padding:2px 7px','border-radius:4px','cursor:pointer','white-space:nowrap',
    'transition:background .12s,border-color .12s,color .12s',
    active
      ? `background:${color}28;border:1px solid ${color};color:${color}`
      : `background:${bgOff};border:1px solid ${bdOff};color:${color}`,
  ].join(';');
  chip.textContent = label;
  chip.onclick = (e) => {
    e.stopPropagation();
    if(_bsearchActiveTags.has(key)) _bsearchActiveTags.delete(key);
    else _bsearchActiveTags.add(key);
    _bsearchBuildTagFilters();
    _bsearchRebuildNow();
  };
  return chip;
}

// ── Hierarchy construction ───────────────────────────────────────────────────
function _btreeBuildHierarchy(){
  const names = Object.keys(bodies);
  const nameSet = new Set(names);
  const childrenMap = new Map();
  names.forEach(n => childrenMap.set(n, []));

  const parentOf = new Map();
  names.forEach(n => {
    const b = bodies[n];
    const p = (!b.isCenter && b.data?.ORBIT_DATA?.parent) ? b.data.ORBIT_DATA.parent : null;
    if(p && p !== n && nameSet.has(p)){
      parentOf.set(n, p);
    } else {
      parentOf.set(n, null);
    }
  });

  // Cycle guard: break any parent cycles by detaching one edge to root
  names.forEach(n => {
    const seen = new Set([n]);
    let cur = parentOf.get(n);
    while(cur){
      if(seen.has(cur)){
        parentOf.set(n, null);
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur);
    }
  });

  const roots = [];
  names.forEach(n => {
    const p = parentOf.get(n);
    if(p) childrenMap.get(p).push(n);
    else roots.push(n);
  });

  const sortChildren = (arr) => {
    arr.sort((a, b) => {
      const oda = bodies[a]?.data?.ORBIT_DATA;
      const odb = bodies[b]?.data?.ORBIT_DATA;
      const sa = oda ? (typeof effectiveSMA === 'function' ? effectiveSMA(oda) : Number(oda.semiMajorAxis) || Infinity) : Infinity;
      const sb = odb ? (typeof effectiveSMA === 'function' ? effectiveSMA(odb) : Number(odb.semiMajorAxis) || Infinity) : Infinity;
      if(Number.isFinite(sa) && Number.isFinite(sb) && sa !== sb) return sa - sb;
      return a.localeCompare(b);
    });
  };

  roots.sort((a, b) => {
    const ba = bodies[a], bb = bodies[b];
    if(!!ba.isCenter !== !!bb.isCenter) return ba.isCenter ? -1 : 1;
    const sa = (ba.preset === 'star' || ba.preset === 'blackhole') ? 0 : 1;
    const sb = (bb.preset === 'star' || bb.preset === 'blackhole') ? 0 : 1;
    if(sa !== sb) return sa - sb;
    return a.localeCompare(b);
  });
  childrenMap.forEach(sortChildren);

  // Auto-expand system root when a fresh system is opened or nothing is expanded yet
  const centerName = roots.find(n => bodies[n]?.isCenter) || roots[0] || null;
  if(centerName !== _btreeLastCenterKey){
    _btreeExpanded.clear();
    _btreeLastCenterKey = centerName;
    if(centerName) _btreeExpanded.add(centerName);
  } else {
    // Prune deleted bodies from expanded set
    for(const k of [..._btreeExpanded]){
      if(!nameSet.has(k)) _btreeExpanded.delete(k);
    }
  }

  return { roots, childrenMap };
}

let _btreeSvgSeq = 0;
function _btreeMakeSphereSvg(b){
  const mc = b?.data?.BASE_DATA?.mapColor;
  if(!mc || typeof mc !== 'object'){
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="16" height="16" style="display:block"><circle cx="10" cy="10" r="7" fill="none" stroke="rgba(160,180,210,0.45)" stroke-width="1.4" stroke-dasharray="2.5 2"/></svg>`;
  }
  const mr = Number.isFinite(Number(mc.r)) ? Number(mc.r) : 0;
  const mg = Number.isFinite(Number(mc.g)) ? Number(mc.g) : 0;
  const mb = Number.isFinite(Number(mc.b)) ? Number(mc.b) : 0;
  const ma = Number.isFinite(Number(mc.a)) ? Math.max(0, Math.min(1, Number(mc.a))) : 0;
  if(ma <= 0.01){
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="16" height="16" style="display:block"><circle cx="10" cy="10" r="7" fill="none" stroke="rgba(160,180,210,0.45)" stroke-width="1.4" stroke-dasharray="2.5 2"/></svg>`;
  }
  const hdr = Math.max(1, mr, mg, mb);
  const r = Math.max(0, Math.min(1, mr / hdr));
  const g = Math.max(0, Math.min(1, mg / hdr));
  const bl = Math.max(0, Math.min(1, mb / hdr));
  const hex = v => Math.round(v * 255).toString(16).padStart(2, '0');
  const base = `#${hex(r)}${hex(g)}${hex(bl)}`;
  const hi   = `#${hex(Math.min(1, r + 0.42))}${hex(Math.min(1, g + 0.42))}${hex(Math.min(1, bl + 0.42))}`;
  const sh   = `#${hex(r * 0.28)}${hex(g * 0.28)}${hex(bl * 0.28)}`;
  const gid  = `btg_${++_btreeSvgSeq}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="16" height="16" style="display:block"><defs><radialGradient id="${gid}" cx="35%" cy="30%" r="65%"><stop offset="0%" stop-color="${hi}" stop-opacity="${ma}"/><stop offset="48%" stop-color="${base}" stop-opacity="${ma}"/><stop offset="100%" stop-color="${sh}" stop-opacity="${ma}"/></radialGradient></defs><circle cx="10" cy="10" r="7.5" fill="url(#${gid})"/></svg>`;
}

// ── List rebuild ──────────────────────────────────────────────────────────────
let _bsearchTimer = null;
function bsearchRebuild(){
  clearTimeout(_bsearchTimer);
  _bsearchTimer = setTimeout(_bsearchRebuildNow, 90);
}

function _bsearchRebuildNow(){
  const inp = document.getElementById('bsearch-input');
  const clr = document.getElementById('bsearch-clear');
  const rawQ = inp ? inp.value : '';
  const q = rawQ.toLowerCase().trim();
  if(clr) clr.hidden = rawQ.length === 0;

  const list = document.getElementById('bsearch-list');
  if(!list) return;
  list.innerHTML = '';

  const allNames = Object.keys(bodies);
  if(allNames.length === 0){
    const empty = document.createElement('div');
    empty.className = 'btree-empty';
    empty.textContent = 'No bodies in system';
    list.appendChild(empty);
    return;
  }

  const wantUntagged = _bsearchActiveTags.has('__untagged__');
  const tagFilters   = [..._bsearchActiveTags].filter(t => t !== '__untagged__');
  const isFiltering  = q.length > 0 || wantUntagged || tagFilters.length > 0;

  const matchesSelf = (name) => {
    const b = bodies[name];
    if(!b) return false;
    if(q && !name.toLowerCase().includes(q)) return false;
    const raw  = b.data.editor || '';
    const tags = raw ? raw.split(',').map(t => t.trim().toLowerCase()).filter(Boolean) : [];
    if(wantUntagged && tagFilters.length === 0) return tags.length === 0;
    if(wantUntagged && tagFilters.length > 0)   return tags.length === 0 && tagFilters.every(f => tags.includes(f.toLowerCase()));
    if(tagFilters.length > 0) return tagFilters.every(f => tags.includes(f.toLowerCase()));
    return true;
  };

  const { roots, childrenMap } = _btreeBuildHierarchy();

  // Compute match & descendant visibility maps
  const directMatch = new Set();
  const visibleNode = new Set();
  const computeVis = (name) => {
    const selfOk = matchesSelf(name);
    if(selfOk) directMatch.add(name);
    let anyChild = false;
    const kids = childrenMap.get(name) || [];
    for(const k of kids){
      if(computeVis(k)) anyChild = true;
    }
    const vis = selfOk || anyChild;
    if(vis) visibleNode.add(name);
    return vis;
  };
  roots.forEach(computeVis);

  if(visibleNode.size === 0){
    const empty = document.createElement('div');
    empty.className = 'btree-empty';
    empty.textContent = 'No bodies found';
    list.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  const renderNode = (name, depth) => {
    if(!visibleNode.has(name)) return;
    const b = bodies[name];
    const allKids = childrenMap.get(name) || [];
    const visKids = isFiltering ? allKids.filter(k => visibleNode.has(k)) : allKids;
    const hasKids = visKids.length > 0;
    const isExpanded = isFiltering ? hasKids : _btreeExpanded.has(name);

    const row = document.createElement('div');
    const isSel = name === selectedBody || (typeof mobileSelectedBody === 'string' && name === mobileSelectedBody);
    const isDirect = isFiltering && directMatch.has(name);
    row.className = 'btree-row' +
      (isSel ? ' active' : '') +
      (isDirect ? ' btree-match' : '') +
      (isFiltering && !directMatch.has(name) ? ' btree-ancestor-dim' : '');
    row.dataset.body = name;
    row.setAttribute('role', 'treeitem');
    row.style.setProperty('--depth', String(Math.min(depth, 8)));

    // Expand / collapse chevron (or aligned spacer for leaf bodies)
    if(hasKids){
      const tog = document.createElement('button');
      tog.type = 'button';
      tog.className = 'btree-toggle' + (isExpanded ? ' expanded' : '');
      tog.setAttribute('aria-label', isExpanded ? `Collapse ${name}` : `Expand ${name}`);
      tog.setAttribute('aria-expanded', String(isExpanded));
      tog.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#icon-chevron-right"></use></svg>';
      tog.addEventListener('click', (e) => {
        e.stopPropagation();
        if(_btreeExpanded.has(name)) _btreeExpanded.delete(name);
        else _btreeExpanded.add(name);
        _bsearchRebuildNow();
      });
      row.appendChild(tog);
    } else {
      const sp = document.createElement('span');
      sp.className = 'btree-spacer';
      sp.setAttribute('aria-hidden', 'true');
      row.appendChild(sp);
    }

    // Colored sphere icon
    const ico = document.createElement('span');
    ico.className = 'btree-sphere';
    ico.innerHTML = _btreeMakeSphereSvg(b);
    row.appendChild(ico);

    // Body name (with inline substring highlight when searching)
    const lbl = document.createElement('span');
    lbl.className = 'btree-name';
    lbl.title = name;
    if(q && isDirect){
      const lowerName = name.toLowerCase();
      let pos = 0;
      let idx = lowerName.indexOf(q, pos);
      while(idx !== -1){
        if(idx > pos) lbl.appendChild(document.createTextNode(name.slice(pos, idx)));
        const mk = document.createElement('mark');
        mk.className = 'btree-hl';
        mk.textContent = name.slice(idx, idx + q.length);
        lbl.appendChild(mk);
        pos = idx + q.length;
        idx = lowerName.indexOf(q, pos);
      }
      if(pos < name.length) lbl.appendChild(document.createTextNode(name.slice(pos)));
    } else {
      lbl.textContent = name;
    }
    row.appendChild(lbl);

    // Subtle child count when collapsed
    if(hasKids && !isExpanded){
      const cnt = document.createElement('span');
      cnt.className = 'btree-child-count';
      cnt.textContent = String(visKids.length);
      row.appendChild(cnt);
    }

    // Eye button — focus camera on this body
    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'btree-eye';
    eye.title = `Focus ${name}`;
    eye.setAttribute('aria-label', `Focus ${name}`);
    eye.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#icon-eye"></use></svg>';
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      btreeFocusBody(name);
    });
    row.appendChild(eye);

    // Clicking the row selects the body for editing
    row.addEventListener('click', () => {
      selectBody(name);
      _btreeHighlightSelected();
      if(window.innerWidth <= 640) closeBodySearch();
    });

    frag.appendChild(row);

    if(hasKids && isExpanded){
      for(const kid of visKids){
        renderNode(kid, depth + 1);
      }
    }
  };

  roots.forEach(r => renderNode(r, 0));
  list.appendChild(frag);
}

function btreeFocusBody(name){
  if(!name || !bodies[name]) return;
  if((!bodyWorldPos || !bodyWorldPos[name]) && typeof computeBodyWorldPositions === 'function'){
    bodyWorldPos = computeBodyWorldPositions();
  }
  const isTouchOrNarrow = window.matchMedia && window.matchMedia('(max-width: 900px), (pointer: coarse), (hover: none)').matches;
  if(isTouchOrNarrow && typeof mobileSelectedBody !== 'undefined'){
    mobileSelectedBody = name;
    if(typeof mobileSelectedLandmark !== 'undefined') mobileSelectedLandmark = null;
  }
  if(typeof focusBodyCamera === 'function') focusBodyCamera(name);
  else if(typeof zoomToBody === 'function') zoomToBody(name);
  _btreeHighlightSelected();
  if(window.innerWidth <= 640) closeBodySearch();
}
window.btreeFocusBody = btreeFocusBody;

function _btreeHighlightSelected(){
  const list = document.getElementById('bsearch-list');
  if(!list) return;
  const rows = list.querySelectorAll('.btree-row');
  rows.forEach(row => {
    const n = row.dataset.body;
    const isSel = n === selectedBody || (typeof mobileSelectedBody === 'string' && n === mobileSelectedBody);
    row.classList.toggle('active', isSel);
  });
}
window._btreeHighlightSelected = _btreeHighlightSelected;

function _btreeSyncOnBodiesChange(){
  if(_btreeIsOpen()){
    _bsearchBuildTagFilters();
    _bsearchRebuildNow();
  }
}
window._btreeSyncOnBodiesChange = _btreeSyncOnBodiesChange;

function bsearchZoom(name){
  closeBodySearch();
  selectBody(name);
  zoomToBody(name);
}

function downloadBodyTxt(name){
  const b = bodies[name];
  if(!b) return;
  const _dd = JSON.parse(JSON.stringify(b.data));
  const { version: _dv, editor: _etags, ..._dr } = _dd;
  const out = { version: _dv || '1.5', ..._dr, ...(_etags !== undefined ? { editor: _etags } : {}) };
  const blob = new Blob([JSON.stringify(out, null, 2)], {type:'text/plain'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name + '.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Close dropdown on outside click/tap or Escape
document.addEventListener('mousedown', e => {
  const wrap = document.getElementById('body-tree-wrap');
  if(_btreeIsOpen() && wrap && !wrap.contains(e.target)) closeBodySearch();
});
document.addEventListener('touchstart', e => {
  const wrap = document.getElementById('body-tree-wrap');
  if(_btreeIsOpen() && wrap && !wrap.contains(e.target)) closeBodySearch();
}, { passive: true });
document.addEventListener('keydown', e => {
  if(e.key === 'Escape' && _btreeIsOpen()){
    e.preventDefault();
    closeBodySearch();
  }
});

initTexPickers();
document.querySelectorAll('input[type="number"].finput').forEach(el => el.step = 'any');
_syncThemeBtns();
setTimeout(_syncEnvButtons, 0);
document.getElementById('modal-appsettings').addEventListener('mousedown', function(e){ if(e.target===this) closeAppSettings(); });
document.getElementById('modal-appsettings').addEventListener('touchend', function(e){ if(e.target===this){ e.preventDefault(); closeAppSettings(); } });
(function(){
  const sl = document.getElementById('icon-scale-slider');
  if(sl) sl.value = iconScale;
  const lbl = document.getElementById('icon-scale-val');
  if(lbl) lbl.textContent = Math.round(iconScale * 100) + '%';
})();
show('s-start');
