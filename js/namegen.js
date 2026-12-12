/**
 * namegen.js — Context-Aware Astronomical & Linguistic Name Generator
 * Generates rich, pronounceable, body-type-aware names (stars, black holes,
 * gas/ice giants, earth-like, desert/lava, icy, moons, asteroids, barycentres)
 * with clean phonotactics, catalog/mythic variety, and system-wide uniqueness.
 */

const NameGen = (() => {

  // ── Archetype-specific syllable & root pools ───────────────────────────
  const POOLS = {
    star: {
      onset: ['Sol','Hel','Aur','Vael','Kael','Alt','Rig','Cyg','Den','Ald','Syr','Veg','Ant','Pol','Arc','Cap','Oph','Lyr','Cen','Ser','Thal','Hyper','Eos','Aet','Phoeb','Zeph','Or','Tar','Val','Kor'],
      mid:   ['ar','el','or','an','ir','al','en','ul','is','os','ae','ia','eo','io','au','ra','la','na','ri','va'],
      coda:  ['ion','is','os','us','ar','or','on','an','el','a','ia','ea','eus','ius','aeon','aris','oris','alis','en'],
      rare:  ['Solara','Aurelion','Helios','Vaelor','Altairis','Cygnara','Aldebara','Vespera','Caelestis','Hyperion','Luminar','Pyrelis','Sovereign','Radiant','Kaelen'],
      suffix:[' Prime',' Major',' Minor',' A',' B',' Alpha',' Australis',' Borealis'],
      suffixChance: 0.14,
      catalogChance: 0.14,
      catalogPrefixes: ['HD','HIP','HR','Gliese','Kepler','TRAPPIST','Wolf','Ross','LHS','TOI','Tau','Epsilon','Sigma','Delta','Gamma'],
    },
    blackhole: {
      onset: ['Nox','Umb','Ereb','Abyss','Vesp','Khar','Nih','Mael','Vor','Styg','Obs','Shad','Tart','Chth','Acher','Teneb','Sable','Rift','Null','Onyx'],
      mid:   ['ar','or','ul','ix','en','os','an','ir','um','ra','ro','va','th','k'],
      coda:  ['on','is','us','ax','ix','or','um','ar','os','eth','oth','yn','a'],
      rare:  ['Erebus','Noxis','Umbrax','Abyssar','Vesperon','Acheron','Tartarus','Maelstrom','Singularis','Oblivion','Eventide','Darkstar'],
      suffix:[' X-1',' X-2',' X-3',' IX',' Omega',' Void',' Deep',' Zero',' Prime'],
      suffixChance: 0.25,
      catalogChance: 0.24,
      catalogPrefixes: ['SGR','Cygnus X','GRS','V404','TON','M87','PSR','XTE','GW','NGC'],
    },
    gasGiant: {
      onset: ['Jov','Zeph','Aeth','Bor','Cael','Thal','Vort','Nimb','Temp','Bar','Gal','Khor','Kron','Mag','Olym','Sol','Str','Torn','Tyr','Ur','Val','Vey','Xan','Zor','Bram','Ghor','Lom','Ral','Alon'],
      mid:   ['ar','or','al','ol','er','ul','an','on','ara','ora','ala','era','ula','ona','ir','um'],
      coda:  ['on','or','ar','us','os','an','is','ax','ox','urn','orm','alis','ion','eus','a'],
      rare:  ['Jovara','Zephiron','Aetheris','Thalassor','Vortalis','Nimbora','Boreon','Tempestia','Kronara','Solvane','Colossus','Goliath'],
      suffix:[' Major',' Prime',' IV',' V',' VI',' VII',' Magnus',' Maxima'],
      suffixChance: 0.12,
      catalogChance: 0.08,
      catalogPrefixes: ['HD','Kepler','WASP','HAT-P','KELT','XO'],
    },
    iceGiant: {
      onset: ['Cael','Bor','Neph','Glac','Cry','Thal','Vey','Lyr','Ael','Cer','Mir','Ner','Pel','Syr','Teth','Var','Zep','Alv','Brin','Fros','Kyr','Niv'],
      mid:   ['ar','el','il','or','ur','an','en','in','ia','ea','ir','ul'],
      coda:  ['us','is','on','ia','ea','ar','or','en','a','alis','ion','eus'],
      rare:  ['Caelum','Borealis','Nephelis','Cryon','Veyra','Thalassa','Nereus','Syrinx','Glaciara','Aurelia'],
      suffix:[' Outer',' Far',' VII',' VIII',' IX',' Borealis',' Minor'],
      suffixChance: 0.12,
      catalogChance: 0.08,
      catalogPrefixes: ['GJ','Kepler','TOI','HD'],
    },
    earthlike: {
      onset: ['Verd','Aur','Thal','Cal','Sylv','Elyr','Mar','Sol','Aval','Lum','Terr','Gai','Eden','Flor','Ser','Val','Mir','Cael','Alv','Bel','Cor','Del','El','Lar','Ner','Or','Pel','Syr','Vyr'],
      mid:   ['an','en','in','ar','er','ir','al','el','il','or','ia','ea','ra','la','na','va','li'],
      coda:  ['ia','ea','a','is','on','en','ar','or','in','al','el','ra','la','na','tis','lia','ria','via'],
      rare:  ['Aurelia','Verdantia','Thalassa','Elyria','Sylvania','Calypso','Avalon','Lumina','Terra Nova','Arcadia','Hesperia','Pacifica'],
      suffix:[' Prime',' Nova',' II',' III',' IV'],
      suffixChance: 0.10,
      catalogChance: 0.06,
      catalogPrefixes: ['Kepler','TOI','GJ','TRAPPIST'],
    },
    hot: {
      onset: ['Pyr','Ign','Khar','Cind','Sir','Vulc','Ash','Scor','Ferr','Ar','Brak','Drak','Krad','Morn','Rhal','Sorn','Thrak','Vrax','Cald','Embr','Fyr','Heph','Krak','Magm','Solf','Torr','Zhar'],
      mid:   ['ar','er','or','ur','an','on','ak','ek','ok','ra','ro','ri','al','el'],
      coda:  ['is','us','os','ar','or','ax','ex','ox','a','ia','on','an','um','es','ath'],
      rare:  ['Pyrrha','Ignis','Kharak','Cinderis','Vulcanis','Sirocco','Scoria','Ashara','Hephaestus','Caldera','Solferino','Brimstone'],
      suffix:[' Prime',' I',' II',' Inferna',' Minor'],
      suffixChance: 0.12,
      catalogChance: 0.07,
      catalogPrefixes: ['CoRoT','Kepler','K2','HD'],
    },
    icy: {
      onset: ['Glac','Bor','Niv','Cry','Valk','Ym','Eir','Sval','Tund','Fros','Kald','Rime','Skad','Vint','Ael','Cyr','Isk','Kyr','Lyr','Myr','Nyr','Syr','Thul','Vyr'],
      mid:   ['ar','er','ir','or','al','el','il','an','en','in','is','ri','li','ni'],
      coda:  ['is','a','ia','ea','on','en','ir','ar','or','us','yn','yra','na','la','ra'],
      rare:  ['Glacis','Nivis','Eira','Valkyra','Thule','Skadi','Ymiris','Tundris','Rimefall','Boreas','Kaldora','Svalbard'],
      suffix:[' Far',' Rim',' VIII',' IX',' X',' Minor'],
      suffixChance: 0.12,
      catalogChance: 0.07,
      catalogPrefixes: ['GJ','LHS','TOI','OGLE'],
    },
    moon: {
      onset: ['Sel','Lyr','Ner','Cal','Phaed','Orph','El','Mir','Thal','Cer','Syl','Cael','Pho','Lys','Nyv','Ith','Ely','Myr','Ver','Ael','Al','Ar','Av','Caer','Phel','Hal','Lar','Mel','Nai','Teth'],
      mid:   ['a','e','i','o','ra','la','na','ma','va','li','ni','ri','el','il','ar','er','in','en'],
      coda:  ['a','ia','ea','na','ra','la','is','e','o','on','en','in','lia','ria','nia','una','era','ina','ova','ara','ela','yra','via','mia'],
      rare:  ['Selene','Lyra','Nereis','Elara','Phaedra','Miriel','Thalia','Orphia','Caelia','Callia','Naiada','Halcyon','Vesper','Alcyone'],
      suffix:[' Minor',' II',' III',' IV',' V'],
      suffixChance: 0.08,
      catalogChance: 0.04,
      catalogPrefixes: ['S/2024','S/2025','S/2026'],
    },
    asteroid: {
      onset: ['Vest','Pall','Korr','Benn','Ryug','Er','Juno','Hyg','Psy','Id','Gasp','Math','Itok','Apoph','Ceres','Dact','Hekt','Ikar','Kall','Lutet','Nem','Ork','Phol','Quao','Sedn','Varun'],
      mid:   ['a','e','i','o','u','ar','er','or','an','on','al','el'],
      coda:  ['a','o','us','is','os','on','ar','or','es','ix','ax','um','u','e'],
      rare:  ['Vesta','Pallas','Bennu','Ryugu','Psyche','Hygiea','Lutetia','Mathilde','Itokawa','Eros','Gaspra','Ida','Dactyl'],
      suffix:[''],
      suffixChance: 0.0,
      catalogChance: 0.30,
      catalogPrefixes: ['2024','2025','2026','1998','2004','2019','2021'],
    },
  };

  const ROMAN = ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'];
  const EXO_LETTERS = ['b','c','d','e','f','g','h'];
  const AST_LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWXYZ';

  // ── Per-pool cooldown maps ─────────────────────────────────────────────
  const _cooldowns = new Map();
  let _rollCount = 0;

  function _pf(arr, poolId, rng) {
    const r = rng || Math.random;
    const map = _cooldowns.get(poolId) || new Map();
    _cooldowns.set(poolId, map);
    const ttl  = Math.max(1, Math.floor(arr.length * 0.55));
    const now  = _rollCount;
    const fresh = arr.filter(x => { const e = map.get(x); return e == null || e <= now; });
    const chosen = fresh.length
      ? fresh[Math.floor(r() * fresh.length)]
      : arr.reduce((a, b) => (map.get(a) || 0) <= (map.get(b) || 0) ? a : b);
    map.set(chosen, now + ttl);
    return chosen;
  }

  // ── Session pair memory ────────────────────────────────────────────────
  const _usedNames  = new Set();
  let   _sessionBody = null;

  function _clearSession(newBody) {
    if (newBody === _sessionBody) return;
    _usedNames.clear();
    _sessionBody = newBody;
    for (const key of _cooldowns.keys()) {
      if (key.startsWith('onset:')) _cooldowns.delete(key);
    }
  }

  // ── Smart phonotactic join ─────────────────────────────────────────────
  const _VOW = new Set(['a','e','i','o','u','y']);
  const _LINK_VOWELS = ['a','e','i','o'];
  function _isVow(ch) { return !!ch && _VOW.has(ch.toLowerCase()); }

  function _join(l, r) {
    if (!l) return r;
    if (!r) return l;
    const lc = l.slice(-1).toLowerCase();
    const rc = r[0].toLowerCase();
    // Avoid identical doubled letters across boundary
    if (lc === rc) return l + r.slice(1);
    // Avoid triple-vowel pileups
    if (_isVow(lc) && _isVow(rc)) {
      const l2 = l.length >= 2 ? l.slice(-2, -1).toLowerCase() : '';
      if (_isVow(l2) || lc === 'a' || lc === 'e' || lc === 'o') {
        return l.slice(0, -1) + r;
      }
      return l + r;
    }
    // Avoid awkward 3+ consonant clusters (e.g. "Thrak" + "kr" or "st" + "bl")
    const lEndC = !_isVow(lc) && l.length >= 2 && !_isVow(l.slice(-2, -1));
    const rStartC = !_isVow(rc) && (r.length >= 2 && !_isVow(r[1]));
    if (!_isVow(lc) && !_isVow(rc) && (lEndC || rStartC)) {
      const lv = _LINK_VOWELS[(l.length + r.length) % _LINK_VOWELS.length];
      return l + lv + r;
    }
    return l + r;
  }

  function _cap(s) {
    if (!s) return '';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // ── Detect body archetype from editor body object ──────────────────────
  function _detectKind(body, bodyName) {
    if (!body || !body.data) return 'earthlike';
    const d = body.data;
    const preset = (body.preset || '').toLowerCase();
    const tags = (d.editor || '').toLowerCase();
    if (preset === 'barycentre' || tags.includes('barycentre')) return 'barycentre';
    if (preset === 'blackhole' || tags.includes('black hole')) return 'blackhole';
    if (preset === 'star' || body.isCenter || tags.includes('star')) return 'star';
    if (preset === 'gasgiant' || tags.includes('gas giant')) return 'gasGiant';
    if (preset === 'icegiant' || tags.includes('ice giant')) return 'iceGiant';
    if (preset === 'asteroid' || tags.includes('asteroid') || tags.includes('comet')) return 'asteroid';

    const radius = d.BASE_DATA?.radius || 0;
    const parent = d.ORBIT_DATA?.parent;
    const parentBody = (typeof bodies !== 'undefined' && parent) ? bodies[parent] : null;
    if (parentBody && !parentBody.isCenter) {
      if (radius > 0 && radius < 25000) return 'asteroid';
      return 'moon';
    }
    if (radius > 0 && radius < 30000) return 'asteroid';
    if (radius >= 2.5e6 && !d.TERRAIN_DATA) return 'gasGiant';
    if (tags.includes('icy') || tags.includes('cold') || tags.includes('dwarf')) return 'icy';
    if (tags.includes('hot') || tags.includes('lava') || tags.includes('desert') || tags.includes('volcanic')) return 'hot';
    if (tags.includes('earth') || tags.includes('ocean') || tags.includes('habitable') || d.WATER_DATA) return 'earthlike';
    if (d.ATMOSPHERE_PHYSICS_DATA?.density > 0.008) return 'hot';
    if (!d.ATMOSPHERE_PHYSICS_DATA && radius < 200000) return 'icy';
    return 'earthlike';
  }

  function _makeCatalog(pool, kind, rng) {
    const r = rng || Math.random;
    const pre = _pf(pool.catalogPrefixes, 'cat:' + kind, r);
    if (kind === 'asteroid') {
      const l1 = AST_LETTERS[Math.floor(r() * AST_LETTERS.length)];
      const l2 = AST_LETTERS[Math.floor(r() * AST_LETTERS.length)];
      const num = Math.floor(r() * 290) + 1;
      return `${pre} ${l1}${l2}${num}`;
    }
    if (kind === 'blackhole') {
      const num = Math.floor(r() * 8900 + 100);
      return `${pre}-${num}`;
    }
    if (kind === 'star') {
      if (['Tau','Epsilon','Sigma','Delta','Gamma'].includes(pre)) {
        const cons = ['Ceti','Eridani','Draconis','Cygni','Lyrae','Scorpii','Centauri','Aurigae','Persei','Orionis','Aquilae','Tauri'];
        return `${pre} ${_pf(cons, 'cons', r)}`;
      }
      return `${pre} ${Math.floor(r() * 8900 + 100)}`;
    }
    if (kind === 'moon') {
      return `${pre} M${Math.floor(r() * 24 + 1)}`;
    }
    // Exoplanet catalog name
    const num = Math.floor(r() * 890 + 100);
    const letIdx = Math.floor(r() * EXO_LETTERS.length);
    return `${pre}-${num} ${EXO_LETTERS[letIdx]}`;
  }

  function _normalizeKind(kind) {
    if (!kind) return null;
    const k = String(kind).toLowerCase();
    if (k.includes('black') || k === 'bh') return 'blackhole';
    if (k.includes('bary')) return 'barycentre';
    if (k.includes('star') || k.includes('sun')) return 'star';
    if (k.includes('gas') || k.includes('jupiter') || k.includes('saturn')) return 'gasGiant';
    if (k.includes('icegiant') || k.includes('ice_giant') || k.includes('neptune') || k.includes('uranus')) return 'iceGiant';
    if (k.includes('asteroid') || k.includes('comet') || k.includes('belt')) return 'asteroid';
    if (k.includes('moon') || k.includes('sat')) return 'moon';
    if (k.includes('icy') || k.includes('cold') || k.includes('dwarf') || k.includes('frozen')) return 'icy';
    if (k.includes('hot') || k.includes('lava') || k.includes('desert') || k.includes('venus') || k.includes('merc') || k.includes('mars') || k.includes('rocky')) return 'hot';
    if (k.includes('earth') || k.includes('ocean') || k.includes('temp') || k.includes('hab')) return 'earthlike';
    return 'earthlike';
  }

  // ── Scientific Naming Mode (IAU / Exoplanet / Catalog Designations) ────
  const SCI_LS_KEY = 'sfs_namegen_sci';
  let _scientificMode = false;
  try { _scientificMode = localStorage.getItem(SCI_LS_KEY) === '1'; } catch (_) {}

  const SCI_CONSTELLATIONS = ['Ceti','Eridani','Draconis','Cygni','Lyrae','Scorpii','Centauri','Aurigae','Persei','Orionis','Aquilae','Tauri','Virginis','Leonis','Pegasi','Andromedae','Cassiopeiae','Hydrae','Carinae','Velorum'];
  const SCI_BAYER = ['Alpha','Beta','Gamma','Delta','Epsilon','Zeta','Eta','Theta','Kappa','Lambda','Sigma','Tau','Upsilon','Omicron','Psi'];
  const SCI_STAR_CATS = ['HD','HIP','HR','Gliese','GJ','Kepler','TRAPPIST','TOI','LHS','Wolf','Ross','Luyten','K2','HD','GJ'];
  const SCI_EXO_CATS  = ['Kepler','TOI','HD','GJ','WASP','HAT-P','K2','CoRoT','TRAPPIST','OGLE','LHS'];
  const SCI_BH_CATS   = ['SGR','Cygnus X','GRS','V404','TON','M87','PSR','XTE','GW','NGC','MAXI J','GRO J'];

  function _generateScientific(kind, parentName, existing, rng) {
    const r = rng || Math.random;
    const cleanP = parentName ? parentName.replace(/\s+(I|II|III|IV|V|VI|VII|VIII|IX|X)$/i, '').trim() : null;

    if (kind === 'barycentre') {
      const code = AST_LETTERS[Math.floor(r() * AST_LETTERS.length)] + AST_LETTERS[Math.floor(r() * AST_LETTERS.length)];
      return `AB-${code} Barycentre`;
    }
    if (kind === 'star') {
      const roll = r();
      if (roll < 0.28) {
        return `${_pf(SCI_BAYER, 'sci_bayer', r)} ${_pf(SCI_CONSTELLATIONS, 'sci_cons', r)}`;
      }
      if (roll < 0.42) {
        return `${Math.floor(r() * 88 + 12)} ${_pf(SCI_CONSTELLATIONS, 'sci_cons', r)}`;
      }
      const pre = _pf(SCI_STAR_CATS, 'sci_star', r);
      if (pre === 'HD' || pre === 'HIP') return `${pre} ${Math.floor(r() * 220000 + 1000)}`;
      if (pre === 'Kepler' || pre === 'TOI' || pre === 'K2' || pre === 'TRAPPIST') return `${pre}-${Math.floor(r() * 1900 + 10)}`;
      return `${pre} ${Math.floor(r() * 980 + 12)}${r() < 0.25 ? ' A' : ''}`;
    }
    if (kind === 'blackhole') {
      const pre = _pf(SCI_BH_CATS, 'sci_bh', r);
      if (pre === 'GW') return `GW${Math.floor(r() * 12 + 15)}0${Math.floor(r() * 8 + 1)}${Math.floor(r() * 19 + 10)}`;
      if (pre === 'GRS' || pre === 'MAXI J' || pre === 'GRO J') return `${pre}${Math.floor(r() * 1900 + 1000)}+${Math.floor(r() * 89 + 10)}`;
      if (pre === 'PSR') return `PSR B${Math.floor(r() * 1900 + 1000)}+${Math.floor(r() * 59 + 10)}`;
      return `${pre}-${Math.floor(r() * 890 + 10)}*`;
    }
    if (kind === 'asteroid') {
      const yr = 1996 + Math.floor(r() * 31);
      const l1 = AST_LETTERS[Math.floor(r() * AST_LETTERS.length)];
      const l2 = AST_LETTERS[Math.floor(r() * AST_LETTERS.length)];
      const num = Math.floor(r() * 480) + 1;
      return r() < 0.35 ? `(${Math.floor(r() * 490000 + 10000)}) ${yr} ${l1}${l2}${num}` : `${yr} ${l1}${l2}${num}`;
    }
    if (kind === 'moon') {
      if (cleanP) {
        if (r() < 0.65) {
          for (const rNum of ROMAN) {
            const cand = `${cleanP} ${rNum}`;
            if (!existing[cand] && !_usedNames.has(cand)) return cand;
          }
        }
        const initial = cleanP.charAt(0).toUpperCase();
        return `S/${2020 + Math.floor(r() * 7)} ${initial} ${Math.floor(r() * 32 + 1)}`;
      }
      return `S/${2020 + Math.floor(r() * 7)} M ${Math.floor(r() * 40 + 1)}`;
    }
    // Planet (earthlike / gasGiant / iceGiant / hot / icy)
    if (cleanP && r() < 0.58) {
      for (const letter of EXO_LETTERS) {
        const cand = `${cleanP} ${letter}`;
        if (!existing[cand] && !_usedNames.has(cand)) return cand;
      }
    }
    const pre = _pf(SCI_EXO_CATS, 'sci_exo', r);
    const letter = EXO_LETTERS[Math.floor(r() * EXO_LETTERS.length)];
    if (pre === 'HD' || pre === 'GJ') return `${pre} ${Math.floor(r() * 180000 + 120)} ${letter}`;
    return `${pre}-${Math.floor(r() * 1900 + 10)} ${letter}`;
  }

  function _syncSciBtns() {
    document.querySelectorAll('.namegen-sci-btn').forEach(btn => {
      btn.classList.toggle('on', _scientificMode);
      btn.setAttribute('aria-pressed', _scientificMode ? 'true' : 'false');
      btn.title = _scientificMode
        ? 'Scientific catalog names ON (click for mythic/classic names)'
        : 'Switch to Scientific catalog names (IAU / HD / Kepler / Gliese)';
    });
  }

  // ── Main generator ─────────────────────────────────────────────────────
  function generate(opts) {
    _rollCount++;
    let kind = null;
    let parentName = null;
    let rng = Math.random;
    let useSci = _scientificMode;

    if (typeof opts === 'string') {
      kind = _normalizeKind(opts);
    } else if (opts && typeof opts === 'object') {
      if (typeof opts.rng === 'function') rng = opts.rng;
      if (opts.scientific !== undefined) useSci = !!opts.scientific;
      if (opts.kind) kind = _normalizeKind(opts.kind);
      else if (opts.body) kind = _detectKind(opts.body, opts.name);
      parentName = opts.parent || opts.body?.data?.ORBIT_DATA?.parent || null;
    }

    if (!kind) {
      const keys = ['star','earthlike','gasGiant','iceGiant','hot','icy','moon','asteroid'];
      kind = keys[Math.floor(rng() * keys.length)];
    }

    const existing = (typeof bodies !== 'undefined' && bodies) ? bodies : {};

    if (useSci) {
      for (let attempt = 0; attempt < 16; attempt++) {
        let name = _generateScientific(kind, parentName, existing, rng);
        name = name.replace(/\s+/g, ' ').replace(/[\/\\:*?"<>|]/g, '').trim();
        if (!name || name.length < 2) continue;
        if ((!existing[name] && !_usedNames.has(name)) || attempt === 15) {
          _usedNames.add(name);
          return name;
        }
      }
    }

    if (kind === 'barycentre') {
      const tag = Math.floor(rng() * 89 + 10);
      return `Barycentre_${tag}`;
    }

    const pool = POOLS[kind] || POOLS.earthlike;

    for (let attempt = 0; attempt < 16; attempt++) {
      let name = '';

      if (kind === 'moon' && parentName && rng() < 0.22) {
        const cleanParent = parentName.replace(/\s+(I|II|III|IV|V|VI|VII|VIII|IX|X)$/i, '');
        for (const rNum of ROMAN) {
          const cand = `${cleanParent} ${rNum}`;
          if (!existing[cand] && !_usedNames.has(cand)) { name = cand; break; }
        }
      }

      if (!name && rng() < pool.catalogChance) {
        name = _makeCatalog(pool, kind, rng);
      }

      if (!name && pool.rare && rng() < 0.18) {
        name = _pf(pool.rare, 'rare:' + kind, rng);
      }

      if (!name) {
        const rollLen = rng();
        const o = _pf(pool.onset, 'onset:' + kind, rng);
        const c = _pf(pool.coda,  'coda:' + kind, rng);
        if (rollLen < 0.42) {
          name = _cap(_join(o, c));
        } else {
          const m = _pf(pool.mid, 'mid:' + kind, rng);
          name = _cap(_join(_join(o, m), c));
        }
        if (pool.suffixChance > 0 && rng() < pool.suffixChance) {
          const sfx = _pf(pool.suffix, 'sfx:' + kind, rng);
          if (sfx) name += sfx;
        }
      }

      name = name.replace(/\s+/g, ' ').replace(/[\/\\:*?"<>|]/g, '').trim();
      if (!name || name.length < 3) continue;

      if ((!existing[name] && !_usedNames.has(name)) || attempt === 15) {
        _usedNames.add(name);
        return name;
      }
    }
    return 'Aurelia ' + Math.floor(rng() * 900 + 100);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', _syncSciBtns);
    } else {
      setTimeout(_syncSciBtns, 0);
    }
  }

  // ── Public API ─────────────────────────────────────────────────────────
  return {
    generate(opts) {
      return generate(opts);
    },
    isScientific() {
      return _scientificMode;
    },
    setScientific(on) {
      _scientificMode = !!on;
      try { localStorage.setItem(SCI_LS_KEY, _scientificMode ? '1' : '0'); } catch (_) {}
      _syncSciBtns();
    },
    toggleScientific() {
      this.setScientific(!_scientificMode);
      if (typeof SFX !== 'undefined') SFX.select();
      if (typeof showEditorToast === 'function') {
        showEditorToast(_scientificMode ? 'Scientific catalog names enabled' : 'Classic names enabled', 'info');
      }
    },
    clearSession(bodyName) {
      _clearSession(bodyName || null);
    },
    roll() {
      const input = document.getElementById('sbb-name-input');
      if (!input) return;
      const curName = (typeof selectedBody !== 'undefined' && selectedBody) ? selectedBody : null;
      const curBody = (curName && typeof bodies !== 'undefined') ? bodies[curName] : null;
      _clearSession(curName);
      const kind = curBody ? _detectKind(curBody, curName) : null;
      const parent = curBody?.data?.ORBIT_DATA?.parent || null;
      const name = generate({ kind, parent, body: curBody });
      input.value = name;
      if (typeof renameBody     === 'function') renameBody(name);
      if (typeof finaliseRename === 'function') finaliseRename(name);
      input.classList.add('namegen-flash');
      setTimeout(() => input.classList.remove('namegen-flash'), 420);
      const btn = document.querySelector('.namegen-dice');
      if (btn) {
        btn.classList.remove('rolling');
        void btn.offsetWidth;
        btn.classList.add('rolling');
        setTimeout(() => btn.classList.remove('rolling'), 380);
      }
      if (typeof SFX !== 'undefined') SFX.select();
    },
  };
})();
