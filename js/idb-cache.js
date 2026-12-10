// ── SFS Asset IndexedDB Cache ─────────────────────────────────────────────────
// Caches fully-processed asset payloads (base64 data-URLs + preset JSON) so
// that autoLoadRemoteAssets() can serve from disk on subsequent page loads
// instead of re-downloading and re-decompressing the zips.
//
// STRUCTURE
//   DB name : 'sfs-asset-cache'   version: 1
//   Store   : 'assets'
//     key   : url (string, e.g. 'assets/Vanilla Presets + textures.zip')
//     value : { url, etag, size, cachedAt, textures, presets, heightmaps, namedSources }
//
//   textures    : [ { name, url (data-URI), size, vanilla } ]
//   presets     : { vanilla: {…}, custom: {…} }
//   heightmaps  : [ { name, url|content, size } ]
//   namedSources: { label: { presets:{…}, zipName } }   (for named imports – usually empty for autoload)
// ─────────────────────────────────────────────────────────────────────────────

const _IDB_NAME      = 'sfs-asset-cache';
const _IDB_VERSION   = 2; // bumped to match autosave.js (adds 'autosave' store)
const _IDB_STORE     = 'assets';
// Bump this when the cached payload schema changes so old entries are
// automatically ignored and re-fetched on next startup.
const _PAYLOAD_VER   = 3; // v3: payload split into parts (see idbCacheWrite)

let _db = null;

function _openDB(){
  if(_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(_IDB_NAME, _IDB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if(!db.objectStoreNames.contains(_IDB_STORE)){
        db.createObjectStore(_IDB_STORE, { keyPath: 'url' });
      }
      // autosave.js shares this DB — ensure its store exists regardless of open order
      if(!db.objectStoreNames.contains('autosave')){
        db.createObjectStore('autosave', { keyPath: 'key' });
      }
    };
    req.onsuccess = e => { _db = e.target.result; resolve(_db); };
    req.onerror   = e => reject(e.target.error);
  });
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Read a cached payload for `url`.
 * Returns the stored record or null if not found.
 */
async function idbCacheRead(url){
  try {
    const db = await _openDB();
    return new Promise((resolve, reject) => {
      const tx  = db.transaction(_IDB_STORE, 'readonly');
      const req = tx.objectStore(_IDB_STORE).get(url);
      req.onsuccess = e => {
        const rec = e.target.result || null;
        // Reject records from a different schema version — they will be
        // re-fetched and re-written with the current version stamp.
        if(rec && rec._payloadVer !== _PAYLOAD_VER){
          console.log(`[SFS|IDB] Stale payload version for "${url}" — discarding`);
          resolve(null);
        } else {
          resolve(rec);
        }
      };
      req.onerror = e => reject(e.target.error);
    });
  } catch(e){
    console.warn('[SFS|IDB] read error:', e);
    return null;
  }
}

/**
 * Write a processed payload to the cache — in PARTS.
 *
 * A single record holding every texture of a large zip had to be structured-
 * cloned in one go on both write and read, which spikes memory far past what
 * older phones allow and crashed the renderer. The payload is now split into
 * parts of roughly _PART_BYTES of texture data each (key "<url>#p<k>"), and a
 * small META record (key "<url>") is written LAST, so a half-finished write
 * (tab closed, crash) is never mistaken for a usable cache.
 *
 * @param {string} url         - The zip URL key
 * @param {string|null} etag   - ETag or Last-Modified header value (for revalidation)
 * @param {number} size        - Content-Length of the original zip (0 if unknown)
 * @param {object} payload     - { textures, presets, heightmaps, namedSources }
 */
const _PART_BYTES = 4 * 1024 * 1024; // ~4 MB of texture data per IDB record

function _idbPut(db, rec){
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_IDB_STORE, 'readwrite');
    const req = tx.objectStore(_IDB_STORE).put(rec);
    req.onsuccess = () => resolve(true);
    req.onerror   = e => reject(e.target.error);
  });
}
function _idbDeleteParts(db, url){
  return new Promise((resolve, reject) => {
    const tx  = db.transaction(_IDB_STORE, 'readwrite');
    tx.objectStore(_IDB_STORE).delete(IDBKeyRange.bound(url + '#p', url + '#p\uffff'));
    tx.oncomplete = () => resolve(true);
    tx.onerror    = e => reject(e.target.error);
  });
}

async function idbCacheWrite(url, etag, size, payload){
  try {
    const db = await _openDB();
    // Invalidate first: remove the old meta + parts so a failed rewrite can't
    // leave a meta pointing at a mix of old and new parts.
    await idbCacheDelete(url);
    await _idbDeleteParts(db, url);

    const textures   = payload.textures   || [];
    const heightmaps = payload.heightmaps || [];
    const items = [];
    for(const t of textures)   items.push({ k:'t', v:t, n:(t.url||'').length });
    for(const h of heightmaps) items.push({ k:'h', v:h, n:(h.url||h.content||'').length });

    let part = null, partBytes = 0, nParts = 0, approxBytes = 0;
    const flush = async () => {
      if(!part) return;
      await _idbPut(db, { url: url + '#p' + nParts, _part: true, ...part });
      nParts++; part = null; partBytes = 0;
    };
    for(const it of items){
      if(!part) part = { textures: [], heightmaps: [] };
      (it.k === 't' ? part.textures : part.heightmaps).push(it.v);
      partBytes += it.n; approxBytes += it.n;
      if(partBytes >= _PART_BYTES) await flush();
    }
    await flush();

    await _idbPut(db, {
      url, etag, size, cachedAt: Date.now(), _payloadVer: _PAYLOAD_VER,
      parts: nParts, texCount: textures.length, hmCount: heightmaps.length,
      approxBytes,
      presets: payload.presets || { vanilla:{}, custom:{} },
      namedSources: payload.namedSources || {}
    });
    return true;
  } catch(e){
    console.warn('[SFS|IDB] write error:', e);
    try{ const db = await _openDB(); await idbCacheDelete(url); await _idbDeleteParts(db, url); }catch(_){}
    return false;
  }
}

/**
 * Read ONE part of a cached payload: { textures, heightmaps } (or null).
 */
async function idbCacheReadPart(url, k){
  try {
    const db = await _openDB();
    return new Promise((resolve, reject) => {
      const req = db.transaction(_IDB_STORE, 'readonly').objectStore(_IDB_STORE).get(url + '#p' + k);
      req.onsuccess = e => resolve(e.target.result || null);
      req.onerror   = e => reject(e.target.error);
    });
  } catch(e){
    console.warn('[SFS|IDB] part read error:', e);
    return null;
  }
}

/**
 * Delete a cached entry (e.g. when the user force-refreshes assets).
 */
async function idbCacheDelete(url){
  try {
    const db = await _openDB();
    return new Promise((resolve, reject) => {
      const tx  = db.transaction(_IDB_STORE, 'readwrite');
      const req = tx.objectStore(_IDB_STORE).delete(url);
      req.onsuccess = () => resolve(true);
      req.onerror   = e => reject(e.target.error);
    });
  } catch(e){
    console.warn('[SFS|IDB] delete error:', e);
    return false;
  }
}

/**
 * Clear the entire asset cache (used by "clear cache" button).
 */
async function idbCacheClear(){
  try {
    const db = await _openDB();
    return new Promise((resolve, reject) => {
      const tx  = db.transaction(_IDB_STORE, 'readwrite');
      const req = tx.objectStore(_IDB_STORE).clear();
      req.onsuccess = () => resolve(true);
      req.onerror   = e => reject(e.target.error);
    });
  } catch(e){
    console.warn('[SFS|IDB] clear error:', e);
    return false;
  }
}

/**
 * Returns total estimated byte size of all cached entries. Only the small META
 * records are read (they carry approxBytes) — never the texture parts — so
 * this is safe to call on a phone.
 */
async function idbCacheStats(){
  try {
    const db = await _openDB();
    const keys = await new Promise((resolve, reject) => {
      const req = db.transaction(_IDB_STORE, 'readonly').objectStore(_IDB_STORE).getAllKeys();
      req.onsuccess = e => resolve(e.target.result || []);
      req.onerror   = e => reject(e.target.error);
    });
    const entries = []; let totalBytes = 0;
    for(const key of keys){
      if(String(key).includes('#p')) continue; // a part, not a meta record
      const r = await new Promise(res => {
        const q = db.transaction(_IDB_STORE, 'readonly').objectStore(_IDB_STORE).get(key);
        q.onsuccess = e => res(e.target.result || null);
        q.onerror   = () => res(null);
      });
      if(!r) continue;
      const bytes = r.approxBytes || 0;
      totalBytes += bytes;
      entries.push({ url: r.url, etag: r.etag, cachedAt: r.cachedAt,
                     texCount: r.texCount || 0,
                     presetCount: Object.keys((r.presets||{}).vanilla||{}).length + Object.keys((r.presets||{}).custom||{}).length,
                     approxBytes: bytes });
    }
    return { entries, totalBytes };
  } catch(e){
    return { entries: [], totalBytes: 0 };
  }
}
