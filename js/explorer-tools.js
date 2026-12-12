/**
 * explorer-tools.js — Practical Astrodynamics & Surface Survey Suite (v6.0)
 * Three real, physics-driven tools operating on the live system:
 *   1. Landing & Base Location Finder (evaluates actual terrain heightmaps + water)
 *   2. Orbital Delta-v Calculator (real μ = g·R², Hohmann transfers across parent trees, atmo drag)
 *   3. Deepest Point & Highest Peak Finder (full 360° heightmap scan + jump-to-spot)
 */

const ExplorerTools = (() => {
  let _activeTab = 'landing';
  let _pin = null; // { bodyName, angleRad, heightM, label, color, createdAt }
  let _dvRoundTrip = false;

  const G_STD = 9.80665;

  // ── Helper: get bodies with terrain / all bodies ──────────────────────────
  function _getAllBodyNames() {
    if (typeof bodies === 'undefined' || !bodies) return [];
    return Object.keys(bodies).filter(n => bodies[n] && bodies[n].data);
  }

  function _getTerrainBodyNames() {
    return _getAllBodyNames().filter(n => {
      const b = bodies[n];
      return b.data?.TERRAIN_DATA && (b.data?.BASE_DATA?.radius || 0) > 0;
    });
  }

  function _effectiveRadiusM(b) {
    const r = Number(b?.data?.BASE_DATA?.radius) || 0;
    const mult = typeof getRadiusDifficultyMult === 'function' ? getRadiusDifficultyMult(b.data) : 1;
    return r * mult;
  }

  function _effectiveAtmoHeightM(b) {
    const ap = b?.data?.ATMOSPHERE_PHYSICS_DATA;
    if (!ap || !(ap.height > 0)) return 0;
    const mult = typeof getAtmoDifficultyMult === 'function' ? getAtmoDifficultyMult(b.data) : 1;
    return ap.height * mult;
  }

  function _sampleFullHeightmap(bodyName, sampleCount) {
    const b = bodies[bodyName];
    if (!b || !b.data?.TERRAIN_DATA) return null;
    const radius_m = _effectiveRadiusM(b);
    if (!(radius_m > 0)) return null;
    const N = sampleCount || 2880;
    if (typeof _getTerrainSamples !== 'function') return null;
    // Pass null for arcInfo so we always evaluate the full 360° circumference
    const res = _getTerrainSamples(bodyName, b, radius_m, N, null);
    if (!res || !res.heights || !res.heights.length) return null;
    const hasWater = !!(b.data?.WATER_DATA?.lowerTerrain && b.data?.WATER_DATA?.oceanMaskTexture && b.data.WATER_DATA.oceanMaskTexture !== 'None');
    return { heights: res.heights, radius_m, N: res.heights.length, hasWater };
  }

  function _fmtM(m) {
    if (!Number.isFinite(m)) return '—';
    const abs = Math.abs(m);
    if (abs >= 1e6) return (m / 1e6).toFixed(2) + ' Mm';
    if (abs >= 1e4) return (m / 1e3).toFixed(2) + ' km';
    return Math.round(m).toLocaleString() + ' m';
  }

  function _fmtDeg(rad) {
    let deg = ((rad * 180 / Math.PI) % 360 + 360) % 360;
    return deg.toFixed(2) + '°';
  }

  // ── 1. LANDING / BASE LOCATION FINDER ─────────────────────────────────────
  function findLandingSites(bodyName, maxSlopeDeg = 5, maxSites = 8) {
    const sample = _sampleFullHeightmap(bodyName, 2880);
    if (!sample) return { error: 'This body has no terrain heightmap to scan.', sites: [] };

    const { heights, radius_m, N, hasWater } = sample;
    const TWO_PI = Math.PI * 2;
    const dAngle = TWO_PI / N;
    const stepM = radius_m * dAngle;

    // Compute per-sample local slope (degrees) and dry-land mask
    const slopes = new Float32Array(N);
    const isDry  = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const h0 = heights[i];
      const hPrev = heights[(i - 1 + N) % N];
      const hNext = heights[(i + 1) % N];
      const dh = Math.max(Math.abs(hNext - h0), Math.abs(h0 - hPrev));
      const slopeDeg = Math.atan2(dh, Math.max(0.5, stepM)) * (180 / Math.PI);
      slopes[i] = slopeDeg;
      isDry[i] = (!hasWater || h0 > 1.5) ? 1 : 0;
    }

    // Find contiguous flat spans where slope <= maxSlopeDeg and dry
    const runs = [];
    let i = 0;
    while (i < N) {
      if (!isDry[i] || slopes[i] > maxSlopeDeg) { i++; continue; }
      const start = i;
      let maxS = 0, sumS = 0, sumH = 0, minH = Infinity, maxH = -Infinity;
      while (i < N && isDry[i] && slopes[i] <= maxSlopeDeg) {
        const s = slopes[i], h = heights[i];
        if (s > maxS) maxS = s;
        sumS += s; sumH += h;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
        i++;
      }
      const len = i - start;
      if (len >= 2) {
        const midIdx = (start + (len >> 1)) % N;
        const widthM = len * stepM;
        const avgSlope = sumS / len;
        const meanH = sumH / len;
        const relief = maxH - minH;
        // Score favors wide spans with ultra-low slope and gentle relief
        const score = widthM / (0.35 + avgSlope * 0.9 + maxS * 0.4) - relief * 0.15;
        runs.push({
          angleRad: (midIdx / N) * TWO_PI,
          widthM,
          meanH,
          maxSlopeDeg: maxS,
          avgSlopeDeg: avgSlope,
          reliefM: relief,
          score,
          grade: avgSlope <= 1.2 && widthM >= stepM * 6 ? 'EXCELLENT' : (avgSlope <= 3.0 ? 'GOOD' : 'FAIR'),
        });
      }
    }

    // Fallback: if strict threshold found nothing, find least-steep sliding windows
    if (!runs.length) {
      const win = 5;
      for (let k = 0; k < N; k += 4) {
        if (!isDry[k]) continue;
        let maxS = 0, sumS = 0, sumH = 0, ok = true;
        for (let w = 0; w < win; w++) {
          const idx = (k + w) % N;
          if (!isDry[idx]) { ok = false; break; }
          if (slopes[idx] > maxS) maxS = slopes[idx];
          sumS += slopes[idx];
          sumH += heights[idx];
        }
        if (!ok) continue;
        runs.push({
          angleRad: (((k + 2) % N) / N) * TWO_PI,
          widthM: win * stepM,
          meanH: sumH / win,
          maxSlopeDeg: maxS,
          avgSlopeDeg: sumS / win,
          reliefM: 0,
          score: -sumS,
          grade: 'ROUGH',
        });
      }
    }

    // Deduplicate nearby sites (at least 12° apart) and keep top maxSites
    runs.sort((a, b) => b.score - a.score);
    const picked = [];
    const minSep = (12 * Math.PI) / 180;
    for (const r of runs) {
      let tooClose = false;
      for (const p of picked) {
        let da = Math.abs(r.angleRad - p.angleRad) % TWO_PI;
        if (da > Math.PI) da = TWO_PI - da;
        if (da < minSep) { tooClose = true; break; }
      }
      if (!tooClose) {
        picked.push(r);
        if (picked.length >= maxSites) break;
      }
    }
    return { radius_m, stepM, hasWater, sites: picked };
  }

  // ── 2. DEEPEST POINT & HIGHEST PEAK FINDER ────────────────────────────────
  function findExtremePoints(bodyName) {
    const sample = _sampleFullHeightmap(bodyName, 3600);
    if (!sample) return { error: 'This body has no terrain heightmap to scan.' };

    const { heights, radius_m, N, hasWater } = sample;
    const TWO_PI = Math.PI * 2;
    let minH = Infinity, minIdx = 0;
    let maxH = -Infinity, maxIdx = 0;
    let minDryH = Infinity, minDryIdx = -1;
    let sumH = 0;

    for (let i = 0; i < N; i++) {
      const h = heights[i];
      sumH += h;
      if (h < minH) { minH = h; minIdx = i; }
      if (h > maxH) { maxH = h; maxIdx = i; }
      if (hasWater && h >= 0 && h < minDryH) { minDryH = h; minDryIdx = i; }
    }

    const dAngle = TWO_PI / N;
    const stepM = radius_m * dAngle;
    const slopeAt = (idx) => {
      const h0 = heights[idx], h1 = heights[(idx + 1) % N], hm = heights[(idx - 1 + N) % N];
      return Math.atan2(Math.max(Math.abs(h1 - h0), Math.abs(h0 - hm)), Math.max(0.5, stepM)) * 180 / Math.PI;
    };

    return {
      radius_m,
      hasWater,
      meanH: sumH / N,
      reliefM: maxH - minH,
      deepest: {
        heightM: minH,
        angleRad: (minIdx / N) * TWO_PI,
        slopeDeg: slopeAt(minIdx),
      },
      highest: {
        heightM: maxH,
        angleRad: (maxIdx / N) * TWO_PI,
        slopeDeg: slopeAt(maxIdx),
      },
      lowestDry: minDryIdx >= 0 ? {
        heightM: minDryH,
        angleRad: (minDryIdx / N) * TWO_PI,
        slopeDeg: slopeAt(minDryIdx),
      } : null,
    };
  }

  // ── 3. ORBITAL DELTA-V CALCULATOR ─────────────────────────────────────────
  function _getMu(bodyName) {
    const b = bodies[bodyName];
    if (!b || !b.data?.BASE_DATA) return 0;
    const R = _effectiveRadiusM(b);
    const g = Math.max(0, Number(b.data.BASE_DATA.gravity) || 0);
    // In SFS, gravity is surface g at BASE_DATA.radius, so μ = g * R^2
    return g * R * R;
  }

  function _getLowOrbitAltM(bodyName) {
    const b = bodies[bodyName];
    if (!b) return 10000;
    const R = _effectiveRadiusM(b);
    const atmoH = _effectiveAtmoHeightM(b);
    const timewarpH = Number(b.data?.BASE_DATA?.timewarpHeight) || 0;
    const minSafe = Math.max(atmoH + Math.max(4000, R * 0.02), timewarpH * 1.05, R * 0.06, 5000);
    return minSafe;
  }

  function _getAncestorChain(bodyName) {
    const chain = [];
    const seen = new Set();
    let cur = bodyName;
    while (cur && bodies[cur] && !seen.has(cur)) {
      seen.add(cur);
      chain.push(cur);
      if (bodies[cur].isCenter) break;
      const p = bodies[cur].data?.ORBIT_DATA?.parent;
      if (!p || !bodies[p]) break;
      cur = p;
    }
    return chain; // [body, parent, grandparent, ..., center]
  }

  function _getBodySMA(bodyName) {
    const od = bodies[bodyName]?.data?.ORBIT_DATA;
    if (!od) return 0;
    return typeof effectiveSMA === 'function' ? effectiveSMA(od) : (Number(od.semiMajorAxis) || 0);
  }

  function _hohmannBurns(muParent, r1, r2) {
    if (!(muParent > 0) || !(r1 > 0) || !(r2 > 0) || Math.abs(r1 - r2) < 1) {
      return { dv1: 0, dv2: 0, vInf1: 0, vInf2: 0 };
    }
    const aTrans = 0.5 * (r1 + r2);
    const v1 = Math.sqrt(muParent / r1);
    const v2 = Math.sqrt(muParent / r2);
    const vt1 = Math.sqrt(muParent * (2 / r1 - 1 / aTrans));
    const vt2 = Math.sqrt(muParent * (2 / r2 - 1 / aTrans));
    const dv1 = Math.abs(vt1 - v1);
    const dv2 = Math.abs(v2 - vt2);
    return { dv1, dv2, vInf1: dv1, vInf2: dv2 };
  }

  // Hyperbolic ejection / capture burn from low parking orbit rPark given hyperbolic excess vInf
  function _oberthBurn(muBody, rPark, vInf) {
    if (!(muBody > 0) || !(rPark > 0)) return vInf;
    const vCirc = Math.sqrt(muBody / rPark);
    const vPeri = Math.sqrt(vInf * vInf + (2 * muBody) / rPark);
    return Math.max(0, vPeri - vCirc);
  }

  function calculateDeltaV(originName, destName, roundTrip = false) {
    if (!originName || !destName || !bodies[originName] || !bodies[destName]) {
      return { error: 'Select both an origin and destination body.' };
    }
    if (originName === destName) {
      const mu = _getMu(originName);
      const R = _effectiveRadiusM(bodies[originName]);
      const hLow = _getLowOrbitAltM(originName);
      const atmoH = _effectiveAtmoHeightM(bodies[originName]);
      const vOrb = mu > 0 ? Math.sqrt(mu / (R + hLow)) : 0;
      const gLoss = vOrb * (atmoH > 0 ? 0.24 : 0.14);
      const atmoLoss = atmoH > 0 ? Math.min(900, Math.sqrt(atmoH) * 2.2) : 0;
      const launch = vOrb + gLoss + atmoLoss;
      return {
        originName, destName, total: launch,
        steps: [{ label: `Launch ${originName} → Low Orbit (${_fmtM(hLow)})`, dv: launch, note: atmoH > 0 ? 'Includes gravity & atmospheric drag' : 'Vacuum ascent + gravity loss' }],
        notes: ['Same origin & destination: showing surface-to-low-orbit Δv.']
      };
    }

    const computeOneWay = (fromName, toName) => {
      const steps = [];
      const notes = [];
      const fromB = bodies[fromName], toB = bodies[toName];
      const muFrom = _getMu(fromName), muTo = _getMu(toName);
      const rFrom = _effectiveRadiusM(fromB), rTo = _effectiveRadiusM(toB);
      const hFrom = _getLowOrbitAltM(fromName), hTo = _getLowOrbitAltM(toName);
      const rParkFrom = rFrom + hFrom, rParkTo = rTo + hTo;
      const atmoFrom = _effectiveAtmoHeightM(fromB), atmoTo = _effectiveAtmoHeightM(toB);

      // Step 1: Launch to Low Orbit (unless origin is a star / gas giant without terrain)
      const fromCanLand = !!fromB.data?.TERRAIN_DATA && fromB.preset !== 'star' && fromB.preset !== 'blackhole';
      if (fromCanLand && muFrom > 0) {
        const vOrb = Math.sqrt(muFrom / rParkFrom);
        const gravLoss = vOrb * (atmoFrom > 0 ? 0.22 : 0.14);
        const dragLoss = atmoFrom > 0 ? Math.min(950, Math.sqrt(atmoFrom) * 2.1 * Math.min(2, (fromB.data?.ATMOSPHERE_PHYSICS_DATA?.density || 0.005) / 0.005)) : 0;
        const launchDv = vOrb + gravLoss + dragLoss;
        steps.push({
          label: `Ascent: ${fromName} → Low Orbit (${_fmtM(hFrom)})`,
          dv: launchDv,
          note: atmoFrom > 0 ? `v_orb ${Math.round(vOrb)} + grav/drag ${Math.round(gravLoss + dragLoss)} m/s` : `Vacuum v_orb ${Math.round(vOrb)} + gravity loss`
        });
      } else {
        notes.push(`${fromName} has no solid surface — starting from low orbit (${_fmtM(hFrom)}).`);
      }

      // Walk ancestor chains to find Lowest Common Ancestor (LCA)
      const chainA = _getAncestorChain(fromName);
      const chainB = _getAncestorChain(toName);
      let lca = null;
      for (const a of chainA) {
        if (chainB.includes(a)) { lca = a; break; }
      }

      if (!lca) {
        return { error: `No shared orbital hierarchy found between ${fromName} and ${toName}.` };
      }

      const idxA = chainA.indexOf(lca);
      const idxB = chainB.indexOf(lca);

      // Case A: Origin is direct/indirect ancestor of Destination (e.g., Earth -> Moon, Sun -> Mars)
      if (idxA === 0 && idxB > 0) {
        let curParent = lca;
        for (let k = idxB - 1; k >= 0; k--) {
          const child = chainB[k];
          const muP = _getMu(curParent);
          const rStart = (curParent === fromName) ? rParkFrom : _getLowOrbitAltM(curParent) + _effectiveRadiusM(bodies[curParent]);
          const rTarget = _getBodySMA(child);
          const { dv1, dv2 } = _hohmannBurns(muP, rStart, rTarget);
          steps.push({ label: `Transfer Injection (${curParent} → ${child})`, dv: dv1, note: `Hohmann apogee ${_fmtM(rTarget)}` });
          const muC = _getMu(child);
          const rParkC = _effectiveRadiusM(bodies[child]) + _getLowOrbitAltM(child);
          const capDv = _oberthBurn(muC, rParkC, dv2);
          steps.push({ label: `Orbital Capture at ${child}`, dv: capDv, note: `Capture into ${_fmtM(_getLowOrbitAltM(child))} orbit` });
          curParent = child;
        }
      }
      // Case B: Destination is ancestor of Origin (e.g., Moon -> Earth)
      else if (idxB === 0 && idxA > 0) {
        for (let k = 0; k < idxA; k++) {
          const child = chainA[k];
          const parent = chainA[k + 1];
          const muP = _getMu(parent);
          const rChildSMA = _getBodySMA(child);
          const rTarget = (parent === toName) ? rParkTo : (_effectiveRadiusM(bodies[parent]) + _getLowOrbitAltM(parent));
          const { dv1, dv2 } = _hohmannBurns(muP, rChildSMA, rTarget);
          const ejDv = _oberthBurn(_getMu(child), _effectiveRadiusM(bodies[child]) + _getLowOrbitAltM(child), dv1);
          steps.push({ label: `Escape ${child} → ${parent}`, dv: ejDv, note: `Drop periapsis to ${_fmtM(rTarget)}` });
          const aeroCap = (parent === toName && atmoTo > 0);
          steps.push({
            label: aeroCap ? `Aerocapture / Orbit Insertion at ${parent}` : `Capture at ${parent}`,
            dv: aeroCap ? Math.min(dv2, 120) : dv2,
            note: aeroCap ? `Aerobraking saves ~${Math.round(Math.max(0, dv2 - 120))} m/s` : `Circularize at ${_fmtM(rTarget - _effectiveRadiusM(bodies[parent]))}`
          });
        }
      }
      // Case C: Siblings or branches under LCA (e.g., Earth -> Mars, Moon -> Mars, Phobos -> Europa)
      else {
        // 1. Escape up from Origin to the branch child just below LCA
        for (let k = 0; k < idxA - 1; k++) {
          const child = chainA[k];
          const parent = chainA[k + 1];
          const muC = _getMu(child);
          const rParkC = _effectiveRadiusM(bodies[child]) + _getLowOrbitAltM(child);
          const vEsc = muC > 0 ? (Math.sqrt((2 * muC) / rParkC) - Math.sqrt(muC / rParkC)) : 0;
          steps.push({ label: `Escape ${child} into ${parent} orbit`, dv: vEsc, note: 'SOI escape burn' });
        }
        // 2. Hohmann transfer around LCA between branchA and branchB
        const branchA = chainA[idxA - 1];
        const branchB = chainB[idxB - 1];
        const muLCA = _getMu(lca);
        const smaA = _getBodySMA(branchA);
        const smaB = _getBodySMA(branchB);
        const { dv1, dv2 } = _hohmannBurns(muLCA, smaA, smaB);

        const ejDv = (branchA === fromName)
          ? _oberthBurn(muFrom, rParkFrom, dv1)
          : _oberthBurn(_getMu(branchA), _effectiveRadiusM(bodies[branchA]) + _getLowOrbitAltM(branchA), dv1);
        steps.push({
          label: `Transfer Burn (${branchA} → ${branchB} around ${lca})`,
          dv: ejDv,
          note: `v∞ = ${Math.round(dv1)} m/s (Oberth effect applied)`
        });

        // 3. Capture at branchB and descend to Destination if it's a moon of branchB
        const aeroBranchB = (branchB === toName && atmoTo > 0);
        const rawCapB = _oberthBurn(_getMu(branchB), _effectiveRadiusM(bodies[branchB]) + _getLowOrbitAltM(branchB), dv2);
        steps.push({
          label: aeroBranchB ? `Capture at ${branchB} (Propulsive / Aero)` : `Capture at ${branchB}`,
          dv: aeroBranchB ? rawCapB * 0.25 : rawCapB,
          note: aeroBranchB ? `Full propulsive: ${Math.round(rawCapB)} m/s · Aerobraking cuts ~75%` : `v∞ = ${Math.round(dv2)} m/s`
        });

        for (let k = idxB - 2; k >= 0; k--) {
          const parent = chainB[k + 1];
          const child = chainB[k];
          const muP = _getMu(parent);
          const rStart = _effectiveRadiusM(bodies[parent]) + _getLowOrbitAltM(parent);
          const rTarget = _getBodySMA(child);
          const h = _hohmannBurns(muP, rStart, rTarget);
          steps.push({ label: `Moon Transfer (${parent} → ${child})`, dv: h.dv1, note: `SMA ${_fmtM(rTarget)}` });
          const cDv = _oberthBurn(_getMu(child), _effectiveRadiusM(bodies[child]) + _getLowOrbitAltM(child), h.dv2);
          steps.push({ label: `Capture at ${child}`, dv: cDv, note: `Low orbit ${_fmtM(_getLowOrbitAltM(child))}` });
        }
      }

      // Final Step: Landing on destination (if solid surface)
      const toCanLand = !!toB.data?.TERRAIN_DATA && toB.preset !== 'star' && toB.preset !== 'blackhole';
      if (toCanLand && muTo > 0) {
        const vOrbTo = Math.sqrt(muTo / rParkTo);
        if (atmoTo > 0) {
          const chuteDv = Math.min(220, vOrbTo * 0.08);
          steps.push({
            label: `Deorbit & Landing on ${toName}`,
            dv: chuteDv,
            note: `Atmosphere (${_fmtM(atmoTo)}) enables heatshield/chute landing (vac equiv: ${Math.round(vOrbTo * 1.12)} m/s)`
          });
        } else {
          const landDv = vOrbTo * 1.14;
          steps.push({
            label: `Powered Landing on ${toName}`,
            dv: landDv,
            note: 'No atmosphere — full propulsive descent'
          });
        }
      } else {
        notes.push(`${toName} has no solid surface — terminating in low orbit.`);
      }

      const total = steps.reduce((acc, s) => acc + (Number.isFinite(s.dv) ? s.dv : 0), 0);
      return { steps, notes, total };
    };

    const out = computeOneWay(originName, destName);
    if (out.error) return out;
    if (!roundTrip) return { originName, destName, ...out };

    const ret = computeOneWay(destName, originName);
    if (ret.error) return out;
    return {
      originName, destName, roundTrip: true,
      total: out.total + ret.total,
      outboundTotal: out.total,
      returnTotal: ret.total,
      steps: [
        { header: `OUTBOUND: ${originName} → ${destName} (${Math.round(out.total).toLocaleString()} m/s)` },
        ...out.steps,
        { header: `RETURN: ${destName} → ${originName} (${Math.round(ret.total).toLocaleString()} m/s)` },
        ...ret.steps,
      ],
      notes: [...new Set([...out.notes, ...ret.notes])],
    };
  }

  // ── Jump viewport directly onto a surface angle & drop animated beacon ────
  function jumpToSurface(bodyName, angleRad, heightM, label, color) {
    const b = bodies[bodyName];
    if (!b) return;
    // Enable LAND heightmaps so the user sees the real terrain immediately
    if (typeof envFlags !== 'undefined' && !envFlags.heightmaps && typeof toggleEnvFlag === 'function') {
      toggleEnvFlag('heightmaps');
    }
    if (typeof selectBody === 'function') selectBody(bodyName);

    const wp = (typeof bodyWorldPos !== 'undefined' && bodyWorldPos[bodyName]) ? bodyWorldPos[bodyName] : { x: 0, y: 0 };
    const radius_m = _effectiveRadiusM(b);
    const scale = typeof getSMAScale === 'function' ? getSMAScale() : 1e-9;
    const physR_world = radius_m * scale;
    const surfR_world = physR_world * (1 + (heightM || 0) / Math.max(1, radius_m));

    // Surface coordinate in world units (viewport uses x = cx + r*cos(a), y = cy - r*sin(a))
    const wx = wp.x + surfR_world * Math.cos(angleRad);
    const wy = wp.y - surfR_world * Math.sin(angleRad);

    // Zoom in so ~1.5km–6km of surface spans the viewport cleanly
    const targetSpanM = Math.max(400, Math.min(radius_m * 0.12, 5000));
    const vpEl = document.getElementById('viewport');
    const viewPx = vpEl ? Math.min(vpEl.width, vpEl.height) * 0.65 : 420;
    const desiredZ = viewPx / Math.max(1e-12, targetSpanM * scale);

    if (typeof vpZ !== 'undefined') vpZ = Math.max(1e-6, desiredZ);
    if (typeof vpOffX !== 'undefined') vpOffX = -wx;
    if (typeof vpOffY !== 'undefined') vpOffY = -wy;

    _pin = {
      bodyName,
      angleRad,
      heightM: heightM || 0,
      label: label || 'TARGET',
      color: color || '#38e8a0',
      createdAt: Date.now(),
    };

    close();
    if (typeof updateStatusBar === 'function') updateStatusBar();
    if (typeof drawViewport === 'function') drawViewport();
    if (typeof SFX !== 'undefined') SFX.positive();
    if (typeof showEditorToast === 'function') {
      showEditorToast(`Focused ${bodyName} at ${_fmtDeg(angleRad)} (${_fmtM(heightM)})`, 'ok');
    }
  }

  function clearPin() {
    _pin = null;
    if (typeof drawViewport === 'function') drawViewport();
  }

  // Called by viewport.js after distance indicators
  function drawViewportOverlay(ctx, vpW, vpH) {
    if (!_pin || !bodies[_pin.bodyName]) return;
    if (Date.now() - _pin.createdAt > 45000) { _pin = null; return; }
    if (typeof bodyWorldPos === 'undefined' || !bodyWorldPos[_pin.bodyName]) return;
    if (typeof worldToScreen !== 'function' || typeof getSMAScale !== 'function') return;

    const b = bodies[_pin.bodyName];
    const radius_m = _effectiveRadiusM(b);
    if (!(radius_m > 0)) return;
    const wp = bodyWorldPos[_pin.bodyName];
    const scale = getSMAScale();
    const surfR_world = radius_m * scale * (1 + (_pin.heightM || 0) / radius_m);
    const wx = wp.x + surfR_world * Math.cos(_pin.angleRad);
    const wy = wp.y - surfR_world * Math.sin(_pin.angleRad);
    const sp = worldToScreen(wx, wy);
    if (!Number.isFinite(sp.x) || !Number.isFinite(sp.y)) return;
    if (sp.x < -80 || sp.x > vpW + 80 || sp.y < -80 || sp.y > vpH + 80) return;

    ctx.save();
    ctx.strokeStyle = _pin.color;
    ctx.fillStyle = _pin.color;
    ctx.lineWidth = 1.6;

    // Crisp survey crosshair + outer ring
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 11, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(sp.x - 17, sp.y); ctx.lineTo(sp.x - 6, sp.y);
    ctx.moveTo(sp.x + 6, sp.y);  ctx.lineTo(sp.x + 17, sp.y);
    ctx.moveTo(sp.x, sp.y - 17); ctx.lineTo(sp.x, sp.y - 6);
    ctx.moveTo(sp.x, sp.y + 6);  ctx.lineTo(sp.x, sp.y + 17);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // Callout label above pin
    const txt = `${_pin.label} · ${_fmtM(_pin.heightM)} (${_fmtDeg(_pin.angleRad)})`;
    ctx.font = 'bold 10px "JetBrains Mono",monospace';
    const tw = ctx.measureText(txt).width + 14;
    const bx = Math.max(8, Math.min(vpW - tw - 8, sp.x - tw / 2));
    const by = Math.max(8, sp.y - 38);
    ctx.fillStyle = 'rgba(6,10,18,.9)';
    ctx.strokeStyle = _pin.color;
    ctx.lineWidth = 1;
    ctx.fillRect(bx, by, tw, 20);
    ctx.strokeRect(bx, by, tw, 20);
    ctx.fillStyle = _pin.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, bx + tw / 2, by + 10);
    ctx.restore();
  }

  function addFlatZoneAt(bodyName, angleRad, heightM) {
    const b = bodies[bodyName];
    if (!b || !b.data?.TERRAIN_DATA) return;
    if (typeof pushUndo === 'function') pushUndo();
    if (!Array.isArray(b.data.TERRAIN_DATA.flatZones)) b.data.TERRAIN_DATA.flatZones = [];
    b.data.TERRAIN_DATA.flatZones.push({
      height: Math.round(heightM * 10) / 10,
      angle: Number(angleRad.toFixed(5)),
      width: 600,
      transition: 400,
    });
    if (typeof invalidateTerrainCache === 'function') invalidateTerrainCache(bodyName);
    if (selectedBody === bodyName && typeof fillSidebar === 'function') fillSidebar(bodyName);
    if (typeof drawViewport === 'function') drawViewport();
    if (typeof autosaveMarkDirty === 'function') autosaveMarkDirty(800);
    if (typeof SFX !== 'undefined') SFX.positive();
    if (typeof showEditorToast === 'function') showEditorToast(`FlatZone added on ${bodyName} at ${_fmtDeg(angleRad)}`, 'ok');
  }

  // ── UI Rendering & Modal Lifecycle ────────────────────────────────────────
  function _ensureModal() {
    let el = document.getElementById('modal-explorer');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'modal-explorer';
    el.className = 'explorer-overlay';
    el.innerHTML = `
      <div class="mpanel explorer-panel" onclick="event.stopPropagation()">
        <div class="explorer-head">
          <div class="explorer-title-wrap">
            <svg class="icon explorer-head-ico"><use href="#icon-compass"></use></svg>
            <div>
              <h2>ASTRO LAB</h2>
              <p>Surface survey, orbital delta-v &amp; terrain extremes</p>
            </div>
          </div>
          <button class="explorer-close" onclick="ExplorerTools.close()" aria-label="Close Astro Lab">
            <svg class="icon"><use href="#icon-x"></use></svg>
          </button>
        </div>
        <div class="explorer-tabs">
          <button class="exp-tab on" data-tab="landing" onclick="ExplorerTools.switchTab('landing')">
            <svg class="icon"><use href="#icon-flag"></use></svg> LANDING SITES
          </button>
          <button class="exp-tab" data-tab="deltav" onclick="ExplorerTools.switchTab('deltav')">
            <svg class="icon"><use href="#icon-rocket"></use></svg> DELTA-V
          </button>
          <button class="exp-tab" data-tab="deepest" onclick="ExplorerTools.switchTab('deepest')">
            <svg class="icon"><use href="#icon-arrow-down-to-line"></use></svg> DEEPEST POINT
          </button>
        </div>
        <div id="explorer-body" class="explorer-body"></div>
      </div>`;
    el.addEventListener('click', () => close());
    document.body.appendChild(el);
    return el;
  }

  function _renderTab() {
    const host = document.getElementById('explorer-body');
    if (!host) return;
    document.querySelectorAll('#modal-explorer .exp-tab').forEach(b => {
      b.classList.toggle('on', b.dataset.tab === _activeTab);
    });

    const terrainBodies = _getTerrainBodyNames();
    const allBodies = _getAllBodyNames();
    const defTerrain = (selectedBody && terrainBodies.includes(selectedBody)) ? selectedBody : (terrainBodies[0] || '');

    if (_activeTab === 'landing') {
      if (!terrainBodies.length) {
        host.innerHTML = `<div class="exp-empty">Add a planet or moon with terrain heightmaps first to scan landing sites.</div>`;
        return;
      }
      host.innerHTML = `
        <div class="exp-controls">
          <label class="exp-field">
            <span>TARGET BODY</span>
            <select id="exp-land-body" class="fselect">${terrainBodies.map(n => `<option value="${n}" ${n === defTerrain ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
          <label class="exp-field exp-field-sm">
            <span>MAX SLOPE (°)</span>
            <input id="exp-land-slope" class="finput" type="number" min="0.5" max="25" step="0.5" value="4">
          </label>
          <button class="mf-btn ok exp-run-btn" onclick="ExplorerTools.runLandingScan()">
            <svg class="icon"><use href="#icon-search"></use></svg> SCAN
          </button>
        </div>
        <div id="exp-land-results" class="exp-results"></div>`;
      runLandingScan();
    } else if (_activeTab === 'deltav') {
      if (allBodies.length < 1) {
        host.innerHTML = `<div class="exp-empty">Add at least one body to your system to calculate orbital delta-v.</div>`;
        return;
      }
      const defOrigin = (selectedBody && allBodies.includes(selectedBody)) ? selectedBody : (allBodies.find(n => !bodies[n].isCenter) || allBodies[0]);
      const defDest = allBodies.find(n => n !== defOrigin && !bodies[n].isCenter) || allBodies.find(n => n !== defOrigin) || defOrigin;
      host.innerHTML = `
        <div class="exp-controls exp-dv-controls">
          <label class="exp-field">
            <span>ORIGIN</span>
            <select id="exp-dv-from" class="fselect" onchange="ExplorerTools.runDeltaV()">${allBodies.map(n => `<option value="${n}" ${n === defOrigin ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
          <button class="exp-swap-btn" onclick="ExplorerTools.swapDeltaV()" title="Swap origin and destination">
            <svg class="icon"><use href="#icon-repeat"></use></svg>
          </button>
          <label class="exp-field">
            <span>DESTINATION</span>
            <select id="exp-dv-to" class="fselect" onchange="ExplorerTools.runDeltaV()">${allBodies.map(n => `<option value="${n}" ${n === defDest ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
          <label class="exp-check-row">
            <input type="checkbox" id="exp-dv-rt" ${_dvRoundTrip ? 'checked' : ''} onchange="ExplorerTools.runDeltaV()">
            <span>Round trip</span>
          </label>
        </div>
        <div id="exp-dv-results" class="exp-results"></div>`;
      runDeltaV();
    } else if (_activeTab === 'deepest') {
      if (!terrainBodies.length) {
        host.innerHTML = `<div class="exp-empty">Add a planet or moon with terrain heightmaps first to scan elevation extremes.</div>`;
        return;
      }
      host.innerHTML = `
        <div class="exp-controls">
          <label class="exp-field">
            <span>TARGET BODY</span>
            <select id="exp-deep-body" class="fselect" onchange="ExplorerTools.runDeepestScan()">${terrainBodies.map(n => `<option value="${n}" ${n === defTerrain ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
          <button class="mf-btn ok exp-run-btn" onclick="ExplorerTools.runDeepestScan()">
            <svg class="icon"><use href="#icon-search"></use></svg> SCAN
          </button>
        </div>
        <div id="exp-deep-results" class="exp-results"></div>`;
      runDeepestScan();
    }
  }

  function runLandingScan() {
    const bodyName = document.getElementById('exp-land-body')?.value;
    const slope = Math.max(0.5, parseFloat(document.getElementById('exp-land-slope')?.value) || 4);
    const outEl = document.getElementById('exp-land-results');
    if (!outEl || !bodyName) return;
    const res = findLandingSites(bodyName, slope, 8);
    if (res.error) { outEl.innerHTML = `<div class="exp-empty">${res.error}</div>`; return; }
    if (!res.sites.length) {
      outEl.innerHTML = `<div class="exp-empty">No dry landing flats found under ${slope}° slope. Try raising max slope.</div>`;
      return;
    }
    const esc = s => String(s).replace(/'/g, "\\'");
    outEl.innerHTML = `
      <div class="exp-meta">Scanned 2,880 points on <b>${bodyName}</b> (R = ${_fmtM(res.radius_m)})${res.hasWater ? ' · Ocean areas excluded' : ''}</div>
      <div class="exp-list">
        ${res.sites.map((s, idx) => `
          <div class="exp-card">
            <div class="exp-card-main">
              <div class="exp-card-title">
                <span class="exp-rank">#${idx + 1}</span>
                <span>${_fmtDeg(s.angleRad)}</span>
                <span class="exp-grade exp-grade-${s.grade.toLowerCase()}">${s.grade}</span>
              </div>
              <div class="exp-card-stats">
                <span>Elev <b>${_fmtM(s.meanH)}</b></span>
                <span>Span <b>${_fmtM(s.widthM)}</b></span>
                <span>Max slope <b>${s.maxSlopeDeg.toFixed(1)}°</b></span>
              </div>
            </div>
            <div class="exp-card-btns">
              <button class="exp-act-btn" onclick="ExplorerTools.jumpToSurface('${esc(bodyName)}',${s.angleRad},${s.meanH},'LANDING #${idx + 1}','#38e8a0')" title="Focus viewport here">
                <svg class="icon"><use href="#icon-crosshair"></use></svg> JUMP
              </button>
              <button class="exp-act-btn exp-act-sec" onclick="ExplorerTools.addFlatZoneAt('${esc(bodyName)}',${s.angleRad},${s.meanH})" title="Add a FlatZone pad at this coordinate">
                + PAD
              </button>
            </div>
          </div>`).join('')}
      </div>`;
  }

  function swapDeltaV() {
    const f = document.getElementById('exp-dv-from');
    const t = document.getElementById('exp-dv-to');
    if (f && t) { const tmp = f.value; f.value = t.value; t.value = tmp; runDeltaV(); }
  }

  function runDeltaV() {
    const fromName = document.getElementById('exp-dv-from')?.value;
    const toName = document.getElementById('exp-dv-to')?.value;
    _dvRoundTrip = !!document.getElementById('exp-dv-rt')?.checked;
    const outEl = document.getElementById('exp-dv-results');
    if (!outEl) return;
    const res = calculateDeltaV(fromName, toName, _dvRoundTrip);
    if (res.error) { outEl.innerHTML = `<div class="exp-empty">${res.error}</div>`; return; }
    outEl.innerHTML = `
      <div class="exp-dv-total">
        <div>
          <div class="exp-dv-route">${fromName} ${res.roundTrip ? '⇄' : '→'} ${toName}</div>
          <div class="exp-dv-sub">Estimated mission Δv budget (difficulty: ${typeof viewDiffKey !== 'undefined' ? viewDiffKey : 'Normal'})</div>
        </div>
        <div class="exp-dv-val">${Math.round(res.total).toLocaleString()} <span>m/s</span></div>
      </div>
      <div class="exp-dv-steps">
        ${res.steps.map(st => st.header
          ? `<div class="exp-dv-sec">${st.header}</div>`
          : `<div class="exp-dv-row">
              <div>
                <div class="exp-dv-step-lbl">${st.label}</div>
                ${st.note ? `<div class="exp-dv-step-note">${st.note}</div>` : ''}
              </div>
              <div class="exp-dv-step-num">${Math.round(st.dv).toLocaleString()} m/s</div>
            </div>`).join('')}
      </div>
      ${res.notes && res.notes.length ? `<div class="exp-dv-notes">${res.notes.join(' · ')}</div>` : ''}`;
  }

  function runDeepestScan() {
    const bodyName = document.getElementById('exp-deep-body')?.value;
    const outEl = document.getElementById('exp-deep-results');
    if (!outEl || !bodyName) return;
    const res = findExtremePoints(bodyName);
    if (res.error) { outEl.innerHTML = `<div class="exp-empty">${res.error}</div>`; return; }
    const esc = s => String(s).replace(/'/g, "\\'");
    outEl.innerHTML = `
      <div class="exp-meta">Full 3,600-point elevation scan on <b>${bodyName}</b> · Mean ${_fmtM(res.meanH)} · Total relief ${_fmtM(res.reliefM)}</div>
      <div class="exp-list">
        <div class="exp-card exp-card-deep">
          <div class="exp-card-main">
            <div class="exp-card-title">
              <svg class="icon" style="color:var(--sky2)"><use href="#icon-arrow-down-to-line"></use></svg>
              <span>DEEPEST POINT</span>
            </div>
            <div class="exp-card-big">${_fmtM(res.deepest.heightM)}</div>
            <div class="exp-card-stats">
              <span>Angle <b>${_fmtDeg(res.deepest.angleRad)}</b> (${res.deepest.angleRad.toFixed(4)} rad)</span>
              <span>Local slope <b>${res.deepest.slopeDeg.toFixed(1)}°</b></span>
            </div>
          </div>
          <div class="exp-card-btns">
            <button class="exp-act-btn" onclick="ExplorerTools.jumpToSurface('${esc(bodyName)}',${res.deepest.angleRad},${res.deepest.heightM},'DEEPEST','#58c8ff')">
              <svg class="icon"><use href="#icon-crosshair"></use></svg> JUMP
            </button>
          </div>
        </div>
        ${res.lowestDry ? `
        <div class="exp-card">
          <div class="exp-card-main">
            <div class="exp-card-title">
              <svg class="icon" style="color:var(--jade)"><use href="#icon-map"></use></svg>
              <span>LOWEST DRY LAND</span>
            </div>
            <div class="exp-card-big">${_fmtM(res.lowestDry.heightM)}</div>
            <div class="exp-card-stats">
              <span>Angle <b>${_fmtDeg(res.lowestDry.angleRad)}</b></span>
              <span>Slope <b>${res.lowestDry.slopeDeg.toFixed(1)}°</b></span>
            </div>
          </div>
          <div class="exp-card-btns">
            <button class="exp-act-btn" onclick="ExplorerTools.jumpToSurface('${esc(bodyName)}',${res.lowestDry.angleRad},${res.lowestDry.heightM},'LOWEST DRY','#38e8a0')">
              <svg class="icon"><use href="#icon-crosshair"></use></svg> JUMP
            </button>
          </div>
        </div>` : ''}
        <div class="exp-card">
          <div class="exp-card-main">
            <div class="exp-card-title">
              <svg class="icon" style="color:var(--amber)"><use href="#icon-mountain-snow"></use></svg>
              <span>HIGHEST PEAK</span>
            </div>
            <div class="exp-card-big">${_fmtM(res.highest.heightM)}</div>
            <div class="exp-card-stats">
              <span>Angle <b>${_fmtDeg(res.highest.angleRad)}</b> (${res.highest.angleRad.toFixed(4)} rad)</span>
              <span>Local slope <b>${res.highest.slopeDeg.toFixed(1)}°</b></span>
            </div>
          </div>
          <div class="exp-card-btns">
            <button class="exp-act-btn" onclick="ExplorerTools.jumpToSurface('${esc(bodyName)}',${res.highest.angleRad},${res.highest.heightM},'HIGHEST PEAK','#f0b040')">
              <svg class="icon"><use href="#icon-crosshair"></use></svg> JUMP
            </button>
          </div>
        </div>
      </div>`;
  }

  function open(tab) {
    if (tab) _activeTab = tab;
    const el = _ensureModal();
    el.classList.add('open');
    _renderTab();
    if (typeof SFX !== 'undefined') SFX.select();
  }

  function close() {
    const el = document.getElementById('modal-explorer');
    if (el) el.classList.remove('open');
  }

  function switchTab(tab) {
    _activeTab = tab;
    _renderTab();
    if (typeof SFX !== 'undefined') SFX.click();
  }

  return {
    open, close, switchTab,
    runLandingScan, runDeltaV, swapDeltaV, runDeepestScan,
    findLandingSites, calculateDeltaV, findExtremePoints,
    jumpToSurface, addFlatZoneAt, clearPin, drawViewportOverlay,
  };
})();
