// ════════════════════════════════ LIVE AUTOSAVE v6.0 ════════════════════════════════
// Persists the full editor session live to IndexedDB:
//   • bodies + systemSettings + editor metadata (session record, key='session')
//   • non-vanilla textures      (one IDB record per entry, key='tex:<name>')
//   • heightmaps                (one IDB record per entry, key='hm:<name>')
//   • other assets              (one IDB record per entry, key='oth:<name>')
//   • dynamicPresetSources      (named featured-system buckets, key='dps')
//
// Reliability upgrades in v6.0:
//   • Live hooks across pushUndo, _liveSyncNow, finaliseRename, closeSysSettings,
//     removeAsset, importFeatured, loadZipFile, procgen — every edit saves live (~1.2s)
//   • Full IndexedDB reconciliation: deleted assets are cleanly purged from IDB so
//     removed files never reappear on restore
//   • Flushes immediately on visibilitychange (tab hidden) and pagehide (mobile switch)
//   • Restores bodies, settings, camera view, difficulty, title, textures, heightmaps,
//     other assets, and dynamicPresetSources completely with zero window.alert() calls
//   • Exposes manualSaveSystem() for the editor menu drawer + Ctrl+S shortcut
// ─────────────────────────────────────────────────────────────────────────────

const _AS_DB_NAME    = 'sfs-asset-cache';
const _AS_DB_VERSION = 2;
const _AS_STORE      = 'autosave';
const _AS_INTERVAL   = 15_000;
const _AS_SCHEMA_VER = 3;

let _asDb          = null;
let _asTimer       = null;
let _asDebounceTmr = null;
let _asDirty       = false;
let _asSaving      = false;
let _asResaveAfter = false;
let _asLastSavedAt = 0;

// ── DB open ────────────────────────────────────────────────────────────────
function _asOpenDB() {
  if (_asDb) return Promise.resolve(_asDb);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(_AS_DB_NAME, _AS_DB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(_AS_STORE))
        db.createObjectStore(_AS_STORE, { keyPath: 'key' });
      if (!db.objectStoreNames.contains('assets'))
        db.createObjectStore('assets', { keyPath: 'url' });
    };
    req.onsuccess  = e => { _asDb = e.target.result; resolve(_asDb); };
    req.onerror    = e => reject(e.target.error);
    req.onblocked  = ()  => console.warn('[SFS|AS] IDB upgrade blocked — close other tabs');
  });
}

// ── IDB helpers ────────────────────────────────────────────────────────────
function _asPut(db, record) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_AS_STORE, 'readwrite');
    const req = tx.objectStore(_AS_STORE).put(record);
    req.onsuccess = () => resolve();
    req.onerror   = e  => reject(e.target.error);
  });
}

function _asDeleteKey(db, key) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_AS_STORE, 'readwrite');
    const req = tx.objectStore(_AS_STORE).delete(key);
    req.onsuccess = () => resolve();
    req.onerror   = e  => reject(e.target.error);
  });
}

function _asGet(db, key) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_AS_STORE, 'readonly');
    const req = tx.objectStore(_AS_STORE).get(key);
    req.onsuccess = e => resolve(e.target.result || null);
    req.onerror   = e => reject(e.target.error);
  });
}

function _asGetAll(db) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_AS_STORE, 'readonly');
    const req = tx.objectStore(_AS_STORE).getAll();
    req.onsuccess = e => resolve(e.target.result || []);
    req.onerror   = e => reject(e.target.error);
  });
}

function _asGetAllKeys(db) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_AS_STORE, 'readonly');
    const req = tx.objectStore(_AS_STORE).getAllKeys();
    req.onsuccess = e => resolve(e.target.result || []);
    req.onerror   = e => reject(e.target.error);
  });
}

function _asDeleteAll(db) {
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_AS_STORE, 'readwrite');
    const req = tx.objectStore(_AS_STORE).clear();
    req.onsuccess = () => resolve();
    req.onerror   = e  => reject(e.target.error);
  });
}

// ── Mark dirty & schedule live debounced write ──────────────────────────────
function autosaveMarkDirty(delayMs = 1200) {
  _asDirty = true;
  clearTimeout(_asDebounceTmr);
  _asDebounceTmr = setTimeout(() => {
    _asDebounceTmr = null;
    autosaveWrite();
  }, Math.max(150, delayMs));
}

function _updateDrawerSaveStamp() {
  const el = document.getElementById('drawer-save-status');
  if (!el) return;
  if (!_asLastSavedAt) {
    el.textContent = 'Auto-saves live';
  } else {
    const d = new Date(_asLastSavedAt);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    el.textContent = `Saved ${hh}:${mm}:${ss}`;
  }
}

// ── Write (with full key reconciliation) ────────────────────────────────────
async function autosaveWrite(opts = {}) {
  if (_asSaving) {
    _asResaveAfter = true;
    return false;
  }
  if (!opts.skipFlush && typeof flushSidebarEdits === 'function') {
    try { flushSidebarEdits(); } catch (_) {}
  }
  if (typeof bodies === 'undefined' || !bodies) return false;
  const bodyCount = Object.keys(bodies).length;
  if (bodyCount === 0) {
    _asDirty = false;
    return false;
  }

  _asSaving = true;
  let ok = false;
  try {
    const db = await _asOpenDB();

    const textures   = (typeof assets !== 'undefined' && Array.isArray(assets.textures)   ? assets.textures   : []).filter(e => e && !e.vanilla);
    const heightmaps = (typeof assets !== 'undefined' && Array.isArray(assets.heightmaps) ? assets.heightmaps : []).filter(e => e && !e.vanilla);
    const other      = (typeof assets !== 'undefined' && Array.isArray(assets.other)      ? assets.other      : []).filter(e => e && !e.vanilla);
    const dps        = (typeof dynamicPresetSources !== 'undefined' && dynamicPresetSources) ? dynamicPresetSources : {};

    const validKeys = new Set(['session']);
    for (const t of textures)   validKeys.add('tex:' + t.name);
    for (const h of heightmaps) validKeys.add('hm:' + h.name);
    for (const o of other)      validKeys.add('oth:' + o.name);
    if (Object.keys(dps).length > 0) validKeys.add('dps');

    const titleEl = document.getElementById('tb-title');
    const savedAt = Date.now();

    await _asPut(db, {
      key:        'session',
      _schemaVer: _AS_SCHEMA_VER,
      savedAt,
      bodyCount,
      texCount:   textures.length,
      hmCount:    heightmaps.length,
      othCount:   other.length,
      dpsKeys:    Object.keys(dps),
      title:      titleEl ? titleEl.textContent : '',
      selectedBody: (typeof selectedBody !== 'undefined' && selectedBody && bodies[selectedBody]) ? selectedBody : null,
      view: {
        vpOffX: typeof vpOffX !== 'undefined' ? vpOffX : 0,
        vpOffY: typeof vpOffY !== 'undefined' ? vpOffY : 0,
        vpZ:    typeof vpZ    !== 'undefined' ? vpZ    : 1,
        diff:   typeof viewDiffKey !== 'undefined' ? viewDiffKey : 'Normal',
      },
      bodies:     typeof sfsClone === 'function' ? sfsClone(bodies) : JSON.parse(JSON.stringify(bodies)),
      settings:   typeof sfsClone === 'function'
                    ? sfsClone(typeof systemSettings !== 'undefined' ? systemSettings : {})
                    : JSON.parse(JSON.stringify(typeof systemSettings !== 'undefined' ? systemSettings : {})),
    });

    for (const t of textures) {
      await _asPut(db, { key: 'tex:' + t.name, name: t.name, url: t.url || null, size: t.size || 0 });
    }
    for (const h of heightmaps) {
      await _asPut(db, { key: 'hm:' + h.name, name: h.name, url: h.url || null, content: h.content || null, size: h.size || 0 });
    }
    for (const o of other) {
      await _asPut(db, { key: 'oth:' + o.name, name: o.name, url: o.url || null, content: o.content || null, size: o.size || 0 });
    }
    if (Object.keys(dps).length > 0) {
      await _asPut(db, { key: 'dps', data: JSON.parse(JSON.stringify(dps)) });
    }

    // Reconcile: delete any stale keys from removed textures/heightmaps/other/dps
    const existingKeys = await _asGetAllKeys(db);
    for (const k of existingKeys) {
      if (!validKeys.has(k)) {
        await _asDeleteKey(db, k);
      }
    }

    _asDirty = false;
    _asLastSavedAt = savedAt;
    _updateDrawerSaveStamp();
    ok = true;
  } catch (e) {
    console.warn('[SFS|AS] write error:', e);
  } finally {
    _asSaving = false;
    if (_asResaveAfter) {
      _asResaveAfter = false;
      autosaveMarkDirty(400);
    }
  }
  return ok;
}

async function autosaveFlush() {
  clearTimeout(_asDebounceTmr);
  _asDebounceTmr = null;
  return await autosaveWrite();
}

// Manual "Save System" action (from left menu drawer or Ctrl+S)
async function manualSaveSystem() {
  if (typeof bodies === 'undefined' || Object.keys(bodies).length === 0) {
    if (typeof showEditorToast === 'function') showEditorToast('Nothing to save yet — add a body first', 'warn');
    return false;
  }
  const ok = await autosaveFlush();
  if (ok) {
    if (typeof SFX !== 'undefined') SFX.positive();
    if (typeof showEditorToast === 'function') {
      const n = Object.keys(bodies).length;
      showEditorToast(`System saved (${n} ${n === 1 ? 'body' : 'bodies'})`, 'ok');
    }
  } else if (typeof showEditorToast === 'function') {
    showEditorToast('Save failed — check browser storage permissions', 'warn');
  }
  return ok;
}

// ── Clear ──────────────────────────────────────────────────────────────────
async function autosaveClear() {
  clearTimeout(_asDebounceTmr);
  _asDebounceTmr = null;
  _asDirty = false;
  _asLastSavedAt = 0;
  _updateDrawerSaveStamp();
  try {
    const db = await _asOpenDB();
    await _asDeleteAll(db);
  } catch (e) {
    console.warn('[SFS|AS] clear error:', e);
  }
}

// ── Read session manifest ──────────────────────────────────────────────────
async function _asReadSession() {
  try {
    const db  = await _asOpenDB();
    const rec = await _asGet(db, 'session');
    if (!rec) return null;
    // Support restoring both v2 and v3 schema cleanly
    if (rec._schemaVer !== _AS_SCHEMA_VER && rec._schemaVer !== 2) {
      await _asDeleteAll(db);
      return null;
    }
    return rec;
  } catch (e) {
    console.warn('[SFS|AS] read error:', e);
    return null;
  }
}

// ── Restore ────────────────────────────────────────────────────────────────
async function autosaveRestore() {
  const btn = document.getElementById('as-restore-btn');
  if (btn) btn.remove();

  const db = await _asOpenDB();

  const prog = document.createElement('div');
  prog.style.cssText = [
    'position:fixed','inset:0','z-index:10001',
    'background:var(--dp0,#0a0c12)',
    'display:flex','flex-direction:column',
    'align-items:center','justify-content:center','gap:12px',
    'font-family:var(--font-mono,"JetBrains Mono",monospace)',
    'font-size:13px','color:var(--sky2,#88b8ff)',
  ].join(';');
  const progIcon = document.createElement('div');
  progIcon.style.cssText = 'font-size:28px';
  progIcon.innerHTML = '<svg class="icon" style="width:1em;height:1em"><use href="#icon-save"></use></svg>';
  const progMsg = document.createElement('div');
  progMsg.textContent = 'Restoring session…';
  prog.append(progIcon, progMsg);
  document.body.appendChild(prog);

  const setMsg = t => { progMsg.textContent = t; };

  try {
    const rec = await _asGet(db, 'session');
    if (!rec || !rec.bodies) { prog.remove(); return; }

    const allRecs = await _asGetAll(db);

    // 1. Textures (non-vanilla)
    const texRecs = allRecs.filter(r => r.key && r.key.startsWith('tex:'));
    if (texRecs.length > 0) {
      setMsg(`Restoring textures (0 / ${texRecs.length})…`);
      let done = 0;
      for (const r of texRecs) {
        if (!assets.textures.find(a => a.name === r.name)) {
          const entry = { name: r.name, url: r.url, size: r.size || 0 };
          assets.textures.push(entry);
          const texName = r.name.replace(/\.[^.]+$/, '');
          if (typeof cacheTexture     === 'function' && r.url) cacheTexture(texName, r.url);
          if (typeof renderAssetThumb === 'function') renderAssetThumb(entry);
        }
        done++;
        if (done % 5 === 0) {
          setMsg(`Restoring textures (${done} / ${texRecs.length})…`);
          await new Promise(r => setTimeout(r, 0));
        }
      }
    }

    // 2. Heightmaps
    const hmRecs = allRecs.filter(r => r.key && r.key.startsWith('hm:'));
    if (hmRecs.length > 0) {
      setMsg('Restoring heightmaps…');
      for (const r of hmRecs) {
        if (!assets.heightmaps.find(a => a.name === r.name)) {
          const entry = { name: r.name, size: r.size || 0 };
          if (r.url)     entry.url     = r.url;
          if (r.content) entry.content = r.content;
          assets.heightmaps.push(entry);
          if (typeof renderAssetRow        === 'function') renderAssetRow(entry, 'heightmaps');
          if (typeof injectCustomHeightmap === 'function') injectCustomHeightmap(entry.name);
        }
      }
    }

    // 3. Other assets
    const othRecs = allRecs.filter(r => r.key && r.key.startsWith('oth:'));
    if (othRecs.length > 0) {
      setMsg('Restoring assets…');
      for (const r of othRecs) {
        if (!assets.other.find(a => a.name === r.name)) {
          const entry = { name: r.name, size: r.size || 0 };
          if (r.url)     entry.url     = r.url;
          if (r.content) entry.content = r.content;
          assets.other.push(entry);
          if (typeof renderAssetRow === 'function') renderAssetRow(entry, 'other');
        }
      }
    }

    // 4. dynamicPresetSources
    const dpsRec = allRecs.find(r => r.key === 'dps');
    if (dpsRec && dpsRec.data && typeof dynamicPresetSources !== 'undefined') {
      setMsg('Restoring featured presets…');
      for (const [label, src] of Object.entries(dpsRec.data)) {
        dynamicPresetSources[label] = src;
        if (typeof dynamicPresets !== 'undefined') {
          for (const [pname, pdata] of Object.entries(src.presets || {})) {
            if (!dynamicPresets.vanilla[pname] && !dynamicPresets.custom[pname])
              dynamicPresets.custom[pname] = pdata;
          }
        }
      }
      if (typeof buildAllPresets     === 'function') buildAllPresets();
      if (typeof prsRefreshNamedTabs === 'function') prsRefreshNamedTabs();
    }

    // 5. Bodies + settings + editor view metadata
    setMsg('Restoring system…');
    bodies = typeof sfsClone === 'function' ? sfsClone(rec.bodies) : JSON.parse(JSON.stringify(rec.bodies));
    if (rec.settings && typeof systemSettings !== 'undefined') {
      Object.assign(systemSettings, rec.settings);
    }
    if (rec.title) {
      const tbTitle = document.getElementById('tb-title');
      if (tbTitle) tbTitle.textContent = rec.title;
    }

    // Elect center body if none flagged
    if (!Object.values(bodies).some(b => b.isCenter)) {
      const sorted = Object.entries(bodies).sort(
        ([, a], [, b]) =>
          ((b.data && b.data.BASE_DATA ? b.data.BASE_DATA.radius : 0) || 0) -
          ((a.data && a.data.BASE_DATA ? a.data.BASE_DATA.radius : 0) || 0)
      );
      if (sorted.length) sorted[0][1].isCenter = true;
    }

    // Clear stale caches
    if (typeof invalidateTerrainCache === 'function') invalidateTerrainCache('*');
    if (typeof _hmCache !== 'undefined') Object.keys(_hmCache).forEach(k => delete _hmCache[k]);
    if (typeof clearUndoRedo === 'function') clearUndoRedo();

    // Update UI
    const es = document.getElementById('empty-state');
    if (es && Object.values(bodies).some(b => b.isCenter)) es.classList.add('gone');

    if (typeof refreshTexPickerLists === 'function') refreshTexPickerLists();
    if (typeof updateAssetEmptyState === 'function') updateAssetEmptyState();
    if (typeof updateStatusBar       === 'function') updateStatusBar();
    if (typeof syncAddBodyBtn        === 'function') syncAddBodyBtn();
    if (typeof buildAllPresets       === 'function') buildAllPresets();

    // Restore saved camera / difficulty BEFORE navigating so first paint is exact
    let camView = rec.view || null;
    try {
      const lsRaw = localStorage.getItem('sfs_editor_cam_v1');
      if (lsRaw) {
        const lsCam = JSON.parse(lsRaw);
        if (lsCam && Number.isFinite(lsCam.vpOffX) && Number.isFinite(lsCam.vpOffY) && Number.isFinite(lsCam.vpZ) && lsCam.vpZ > 0) {
          if (!camView || (lsCam.ts && lsCam.ts >= (rec.savedAt || 0) - 2000 && lsCam.bodyCount === Object.keys(bodies).length)) {
            camView = Object.assign({}, camView || {}, lsCam);
          }
        }
      }
    } catch (_) {}

    if (typeof _cachedSMAScale !== 'undefined') _cachedSMAScale = null;
    if (camView) {
      if (Number.isFinite(camView.vpOffX)) vpOffX = camView.vpOffX;
      if (Number.isFinite(camView.vpOffY)) vpOffY = camView.vpOffY;
      if (Number.isFinite(camView.vpZ) && camView.vpZ > 0) vpZ = camView.vpZ;
      if (camView.diff && typeof viewDiffKey !== 'undefined') viewDiffKey = camView.diff;
      if (typeof saveEditorCamera === 'function') saveEditorCamera();
    }

    // Navigate to editor (will keep restored camera & sync zoom HUD)
    if (typeof goNew === 'function') goNew();
    if (typeof window._syncZoomHudFromVp === 'function') window._syncZoomHudFromVp();

    _asLastSavedAt = rec.savedAt || Date.now();
    _updateDrawerSaveStamp();

    setTimeout(() => {
      if (camView) {
        if (Number.isFinite(camView.vpOffX)) vpOffX = camView.vpOffX;
        if (Number.isFinite(camView.vpOffY)) vpOffY = camView.vpOffY;
        if (Number.isFinite(camView.vpZ) && camView.vpZ > 0) vpZ = camView.vpZ;
        if (typeof window._syncZoomHudFromVp === 'function') window._syncZoomHudFromVp();
      }
      if (typeof resizeViewport === 'function') resizeViewport();
      if (typeof drawViewport   === 'function') drawViewport();
      if (rec.selectedBody && bodies[rec.selectedBody] && typeof selectBody === 'function') {
        selectBody(rec.selectedBody);
      }
    }, 220);

    if (typeof showEditorToast === 'function') showEditorToast('Session restored', 'ok');
  } catch (e) {
    console.error('[SFS|AS] restore error:', e);
    if (typeof showEditorToast === 'function') showEditorToast('Restore failed — check console for details', 'warn');
  } finally {
    prog.remove();
  }
}

// ── Inject RESTORE SESSION button into the start screen ───────────────────
function _asInjectRestoreBtn(rec) {
  if (document.getElementById('as-restore-btn')) return;

  const age      = _asFmtAge(Date.now() - (rec.savedAt || Date.now()));
  const bodyWord = rec.bodyCount === 1 ? 'body' : 'bodies';
  const parts    = [`${rec.bodyCount} ${bodyWord}`];
  if (rec.texCount  > 0) parts.push(`${rec.texCount} tex`);
  if (rec.hmCount   > 0) parts.push(`${rec.hmCount} hm`);
  if (rec.dpsKeys && rec.dpsKeys.length > 0) parts.push(`${rec.dpsKeys.length} pack${rec.dpsKeys.length > 1 ? 's' : ''}`);

  const nav = document.getElementById('s-start-main-nav');
  if (!nav) return;

  const wrap = document.createElement('div');
  wrap.id = 'as-restore-btn';
  wrap.style.cssText = 'display:contents';

  const btnRestore = document.createElement('button');
  btnRestore.className = 'menu-btn primary menu-btn-restore';
  btnRestore.innerHTML =
    `<span class="mico"><svg class="icon"><use href="#icon-save"></use></svg></span>` +
    `<span class="as-restore-label">` +
      `<span>RESTORE SESSION</span>` +
      `<span class="as-restore-sub">${parts.join(' · ')} · ${age}</span>` +
    `</span>` +
    `<span class="arr"><svg class="icon" style="width:14px;height:14px"><use href="#icon-chevron-right"></use></svg></span>`;
  btnRestore.onclick = () => autosaveRestore();

  const lnkDiscard = document.createElement('button');
  lnkDiscard.className = 'as-discard-link';
  lnkDiscard.innerHTML = '<svg class="icon" style="width:11px;height:11px;vertical-align:-1px;margin-right:4px"><use href="#icon-x"></use></svg>discard autosave';
  lnkDiscard.onclick = () => { wrap.remove(); autosaveClear(); };

  wrap.append(btnRestore, lnkDiscard);
  nav.insertBefore(wrap, nav.firstChild);
}

function _asFmtAge(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90)  return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 90)  return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48)  return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

// ── Heartbeat + Page Lifecycle Flush ────────────────────────────────────────
function _asStartTimer() {
  if (_asTimer) return;
  _asTimer = setInterval(() => { if (_asDirty) autosaveWrite(); }, _AS_INTERVAL);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && typeof bodies !== 'undefined' && Object.keys(bodies).length > 0) {
    autosaveWrite({ skipFlush: false });
  }
});

window.addEventListener('pagehide', () => {
  if (typeof bodies !== 'undefined' && Object.keys(bodies).length > 0) {
    autosaveWrite({ skipFlush: false });
  }
});

// ── Live Hooks (installed after all scripts load) ───────────────────────────
function _asWrap(fnName, delayMs) {
  const orig = window[fnName];
  if (typeof orig !== 'function' || orig._asHooked) return;
  const wrapped = function () {
    const res = orig.apply(this, arguments);
    if (res && typeof res.then === 'function') {
      res.then(() => autosaveMarkDirty(delayMs));
    } else {
      autosaveMarkDirty(delayMs);
    }
    return res;
  };
  wrapped._asHooked = true;
  window[fnName] = wrapped;
}

function _asInstallLiveHooks() {
  _asWrap('pushUndo',         1200);
  _asWrap('finaliseRename',   1000);
  _asWrap('closeSysSettings',  800);
  _asWrap('removeAsset',      1000);
  _asWrap('importFeatured',   1200);
  _asWrap('loadZipFile',      1200);
  // Hook _liveSyncNow softly with a slightly longer debounce so sliders/typing don't spam IDB
  if (typeof window._liveSyncNow === 'function' && !window._liveSyncNow._asHooked) {
    const origLive = window._liveSyncNow;
    const wrappedLive = function () {
      const r = origLive.apply(this, arguments);
      if (typeof liveSync !== 'undefined' && !liveSync._filling) {
        autosaveMarkDirty(1600);
      }
      return r;
    };
    wrappedLive._asHooked = true;
    window._liveSyncNow = wrappedLive;
  }
}

// ── Init ───────────────────────────────────────────────────────────────────
async function _asInit() {
  _asStartTimer();
  _asInstallLiveHooks();
  // Re-run once more on window load in case late-loaded scripts define/override functions
  window.addEventListener('load', _asInstallLiveHooks, { once: true });

  const rec = await _asReadSession();
  if (!rec || !rec.bodies || Object.keys(rec.bodies).length === 0) return;

  const _inject = () => {
    if (document.getElementById('s-start-main-nav')) {
      _asInjectRestoreBtn(rec);
    } else {
      setTimeout(_inject, 100);
    }
  };
  _inject();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', _asInit);
} else {
  _asInit();
}
