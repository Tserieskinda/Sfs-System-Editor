// ════════════════════════════════════════════════════════════════════════════
// TXT ERROR LOG — Captures failed/rejected .txt planet & config files,
// shows a bottom-right alert button only when errors exist, lists each failed
// .txt collapsed, and expands on click to show the rejection reason + invalid
// JSON parts highlighted in red.
// ════════════════════════════════════════════════════════════════════════════

const TxtErrorLog = (() => {
  const _entries = []; // { id, fileName, source, raw, reason, summary, issues, expanded }
  let _menuOpen = false;
  let _nextId = 1;

  function _esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function _lineColAt(text, pos) {
    const clamped = Math.max(0, Math.min(pos, text.length));
    let line = 1, col = 1;
    for (let i = 0; i < clamped; i++) {
      if (text.charCodeAt(i) === 10) { line++; col = 1; }
      else col++;
    }
    return { line, col };
  }

  function _posFromLineCol(text, targetLine, targetCol) {
    let line = 1, col = 1;
    for (let i = 0; i < text.length; i++) {
      if (line === targetLine && col === targetCol) return i;
      if (text.charCodeAt(i) === 10) {
        if (line === targetLine) return i;
        line++; col = 1;
      } else {
        col++;
      }
    }
    return text.length;
  }

  // Extract position from V8/SpiderMonkey/WebKit JSON.parse SyntaxError messages
  function _extractErrorOffset(raw, errMsg) {
    if (!errMsg) return null;
    const msg = String(errMsg);
    const lcMatch = msg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
    if (lcMatch) {
      const l = parseInt(lcMatch[1], 10);
      const c = parseInt(lcMatch[2], 10);
      return { pos: _posFromLineCol(raw, l, c), line: l, col: c };
    }
    const posMatch = msg.match(/position\s+(\d+)/i);
    if (posMatch) {
      const p = parseInt(posMatch[1], 10);
      const lc = _lineColAt(raw, p);
      return { pos: p, line: lc.line, col: lc.col };
    }
    return null;
  }

  // Fault-tolerant JSON scanner: finds invalid JSON tokens/syntax spans
  // so every broken part in the JSON can be marked in red.
  function analyzeJsonErrors(raw, errMsg) {
    const text = typeof raw === 'string' ? raw : '';
    const issues = [];

    if (!text.trim()) {
      return {
        summary: 'Empty file',
        reason: 'The .txt file is empty — expected a valid SFS JSON object.',
        issues: [{ start: 0, end: text.length, line: 1, col: 1, msg: 'Empty file' }]
      };
    }

    const addIssue = (start, end, msg) => {
      const s = Math.max(0, Math.min(start, text.length));
      const e = Math.max(s + 1, Math.min(end, text.length));
      const lc = _lineColAt(text, s);
      issues.push({ start: s, end: Math.min(e, text.length), line: lc.line, col: lc.col, msg });
    };

    const len = text.length;
    let i = 0;

    const skipWsAndComments = () => {
      while (i < len) {
        const ch = text[i];
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
          i++;
          continue;
        }
        if (ch === '\uFEFF' || /[\u200B-\u200D]/.test(ch)) {
          i++;
          continue;
        }
        // JS-style comments (invalid in JSON)
        if (ch === '/' && text[i + 1] === '/') {
          const s = i;
          while (i < len && text[i] !== '\n') i++;
          addIssue(s, i, 'Comments (//) are not valid in JSON');
          continue;
        }
        if (ch === '/' && text[i + 1] === '*') {
          const s = i;
          i += 2;
          while (i < len && !(text[i] === '*' && text[i + 1] === '/')) i++;
          if (i < len) i += 2;
          addIssue(s, i, 'Block comments (/* ... */) are not valid in JSON');
          continue;
        }
        break;
      }
    };

    const readDoubleString = () => {
      const s = i;
      i++; // skip opening "
      while (i < len) {
        const ch = text[i];
        if (ch === '\\') {
          if (i + 1 >= len) {
            addIssue(s, i + 1, 'Unterminated escape sequence in string');
            i = len;
            return false;
          }
          const esc = text[i + 1];
          if (!'"\\/bfnrtu'.includes(esc)) {
            addIssue(i, i + 2, `Invalid escape sequence "\\${esc}"`);
          }
          i += 2;
          continue;
        }
        if (ch === '"') {
          i++;
          return true;
        }
        if (ch === '\n' || ch === '\r') {
          addIssue(s, i, 'Unterminated string (missing closing ")');
          return false;
        }
        i++;
      }
      addIssue(s, len, 'Unterminated string (missing closing ")');
      return false;
    };

    const readSingleString = () => {
      const s = i;
      i++;
      while (i < len) {
        const ch = text[i];
        if (ch === '\\') { i += 2; continue; }
        if (ch === '\'') { i++; break; }
        if (ch === '\n' || ch === '\r') break;
        i++;
      }
      addIssue(s, i, 'Single-quoted strings are invalid in JSON (use double quotes ")');
    };

    const readBareWord = () => {
      const s = i;
      while (i < len && !/[\s,:\[\]{}"']/.test(text[i])) i++;
      return { start: s, end: i, word: text.slice(s, i) };
    };

    const readNumber = () => {
      const s = i;
      if (text[i] === '-') i++;
      if (text[i] === '.' && i + 1 < len && /[0-9]/.test(text[i + 1])) {
        i++;
        while (i < len && /[0-9]/.test(text[i])) i++;
      } else {
        if (i >= len || !/[0-9]/.test(text[i])) {
          const bw = readBareWord();
          if (bw.word === 'Infinity' && text[s] === '-') return;
          addIssue(s, bw.end, `Invalid number "${text.slice(s, bw.end)}"`);
          return;
        }
        while (i < len && /[0-9]/.test(text[i])) i++;
        if (text[i] === '.') {
          i++;
          while (i < len && /[0-9]/.test(text[i])) i++;
        }
      }
      if (text[i] === 'e' || text[i] === 'E') {
        i++;
        if (text[i] === '+' || text[i] === '-') i++;
        if (i >= len || !/[0-9]/.test(text[i])) {
          addIssue(s, i, `Malformed exponent in number "${text.slice(s, i)}"`);
        }
        while (i < len && /[0-9]/.test(text[i])) i++;
      }
      // Trailing invalid identifier chars attached to number (e.g. 123abc)
      if (i < len && /[A-Za-z_$]/.test(text[i])) {
        while (i < len && !/[\s,:\[\]{}"']/.test(text[i])) i++;
        addIssue(s, i, `Invalid number token "${text.slice(s, i)}"`);
      }
    };

    let depth = 0;
    const parseValue = () => {
      if (depth > 256) return;
      skipWsAndComments();
      if (i >= len) {
        addIssue(Math.max(0, len - 1), len, 'Unexpected end of file — expected a JSON value');
        return;
      }
      const ch = text[i];
      if (ch === '{') {
        depth++;
        parseObject();
        depth--;
        return;
      }
      if (ch === '[') {
        depth++;
        parseArray();
        depth--;
        return;
      }
      if (ch === '"') {
        readDoubleString();
        return;
      }
      if (ch === '\'') {
        readSingleString();
        return;
      }
      if (ch === '-' || (ch >= '0' && ch <= '9')) {
        readNumber();
        return;
      }
      if (ch === '.') {
        if (i + 1 < len && /[0-9]/.test(text[i + 1])) {
          readNumber();
          return;
        }
        const bw = readBareWord();
        addIssue(bw.start, bw.end, `Number "${bw.word}" must start with a digit (e.g. 0${bw.word})`);
        return;
      }
      if (ch === '}' || ch === ']' || ch === ',' || ch === ':') {
        addIssue(i, i + 1, `Unexpected "${ch}" — expected a value`);
        i++;
        return;
      }
      const bw = readBareWord();
      if (bw.word === 'true' || bw.word === 'false' || bw.word === 'null' || /^nan$/i.test(bw.word) || bw.word === 'Infinity') return;
      addIssue(bw.start, bw.end, `Invalid JSON value "${bw.word}"`);
    };

    const parseObject = () => {
      const openPos = i;
      i++; // {
      skipWsAndComments();
      if (i < len && text[i] === '}') { i++; return; }

      while (i < len) {
        skipWsAndComments();
        if (i >= len) {
          addIssue(openPos, openPos + 1, 'Unclosed "{" — missing closing "}"');
          return;
        }
        if (text[i] === '}') { i++; return; }

        // Expect property key
        if (text[i] === '"') {
          readDoubleString();
        } else if (text[i] === '\'') {
          readSingleString();
        } else if (text[i] === ',') {
          addIssue(i, i + 1, 'Unexpected extra comma ","');
          i++;
          continue;
        } else if (text[i] === ']') {
          addIssue(i, i + 1, 'Unexpected "]" inside object (expected "}")');
          i++;
          return;
        } else {
          const bw = readBareWord();
          addIssue(bw.start, bw.end, `Unquoted or invalid key "${bw.word}" — object keys must be in double quotes`);
        }

        skipWsAndComments();
        if (i >= len) {
          addIssue(openPos, openPos + 1, 'Unclosed "{" — expected ":" and value');
          return;
        }
        if (text[i] === ':') {
          i++;
        } else {
          const errPos = i;
          const endPos = Math.min(len, i + 1);
          addIssue(errPos, endPos, `Expected ":" after property name (found "${text[i]}")`);
          if (text[i] === ',' || text[i] === '}') {
            if (text[i] === ',') i++;
            continue;
          }
        }

        parseValue();
        skipWsAndComments();
        if (i >= len) {
          addIssue(openPos, openPos + 1, 'Unclosed "{" — missing closing "}"');
          return;
        }
        if (text[i] === ',') {
          const commaPos = i;
          i++;
          skipWsAndComments();
          if (i < len && text[i] === '}') {
            addIssue(commaPos, commaPos + 1, 'Trailing comma "," before "}"');
            i++;
            return;
          }
          continue;
        }
        if (text[i] === '}') {
          i++;
          return;
        }
        // Missing comma before next property!
        if (text[i] === '"' || text[i] === '\'' || /[A-Za-z0-9_{[]/.test(text[i])) {
          const tokEnd = Math.min(len, i + (text[i] === '"' ? 1 : 0));
          const peekStart = i;
          if (text[i] === '"') {
            readDoubleString();
            addIssue(peekStart, i, 'Missing comma "," before this property');
            // Rewind to parse this property properly in the next loop iteration
            i = peekStart;
            continue;
          } else {
            addIssue(i, Math.min(len, i + 1), 'Missing comma "," between object properties');
            continue;
          }
        }
        addIssue(i, i + 1, `Expected "," or "}" (found "${text[i]}")`);
        i++;
      }
      addIssue(openPos, openPos + 1, 'Unclosed "{" — missing closing "}"');
    };

    const parseArray = () => {
      const openPos = i;
      i++; // [
      skipWsAndComments();
      if (i < len && text[i] === ']') { i++; return; }

      while (i < len) {
        skipWsAndComments();
        if (i >= len) {
          addIssue(openPos, openPos + 1, 'Unclosed "[" — missing closing "]"');
          return;
        }
        if (text[i] === ']') { i++; return; }
        if (text[i] === '}') {
          addIssue(i, i + 1, 'Unexpected "}" inside array (expected "]")');
          i++;
          return;
        }
        parseValue();
        skipWsAndComments();
        if (i >= len) {
          addIssue(openPos, openPos + 1, 'Unclosed "[" — missing closing "]"');
          return;
        }
        if (text[i] === ',') {
          const commaPos = i;
          i++;
          skipWsAndComments();
          if (i < len && text[i] === ']') {
            addIssue(commaPos, commaPos + 1, 'Trailing comma "," before "]"');
            i++;
            return;
          }
          continue;
        }
        if (text[i] === ']') {
          i++;
          return;
        }
        addIssue(i, Math.min(len, i + 1), `Missing comma "," or "]" (found "${text[i]}")`);
        if (text[i] === '"' || text[i] === '{' || text[i] === '[' || /[-0-9tfn]/.test(text[i])) {
          continue;
        }
        i++;
      }
      addIssue(openPos, openPos + 1, 'Unclosed "[" — missing closing "]"');
    };

    parseValue();
    skipWsAndComments();
    if (i < len) {
      addIssue(i, len, 'Unexpected extra content after end of JSON document');
    }

    // Also include JSON.parse's exact reported position if we didn't capture a nearby span
    const parsedOffset = _extractErrorOffset(text, errMsg);
    if (parsedOffset) {
      const hasNear = issues.some(iss => Math.abs(iss.start - parsedOffset.pos) <= 4);
      if (!hasNear) {
        // Expand to token bounds around parsedOffset.pos
        let s = parsedOffset.pos;
        let e = parsedOffset.pos + 1;
        while (s > 0 && !/[\s,:\[\]{}]/.test(text[s - 1])) s--;
        while (e < len && !/[\s,:\[\]{}]/.test(text[e])) e++;
        addIssue(s, e, errMsg || `Syntax error at line ${parsedOffset.line}, col ${parsedOffset.col}`);
      }
    }

    // Deduplicate & sort spans
    issues.sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const iss of issues) {
      const prev = merged[merged.length - 1];
      if (prev && iss.start < prev.end) {
        prev.end = Math.max(prev.end, iss.end);
        if (iss.msg && !prev.msg.includes(iss.msg)) prev.msg += ' · ' + iss.msg;
      } else {
        merged.push({ ...iss });
      }
    }

    const first = merged[0];
    const reason = errMsg
      ? `JSON syntax error${first ? ` (line ${first.line}, col ${first.col})` : ''}: ${errMsg}`
      : (first ? `Invalid JSON at line ${first.line}, col ${first.col}: ${first.msg}` : 'Invalid JSON syntax');
    const summary = first ? `Invalid JSON · Line ${first.line}` : 'Invalid JSON';

    return { summary, reason, issues: merged };
  }

  // Find the [start, end] span of a `"key": value` pair or key in raw JSON text
  function _findJsonKeySpan(raw, keyName, parentKey) {
    if (!raw || !keyName) return null;
    let searchFrom = 0;
    if (parentKey) {
      const pRe = new RegExp(`"${parentKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:`);
      const pm = pRe.exec(raw);
      if (pm) searchFrom = pm.index;
    }
    const re = new RegExp(`"${keyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*([^,}\\]]+|\\{[\\s\\S]*?\\}|\\[[\\s\\S]*?\\])?`);
    const slice = raw.slice(searchFrom);
    const m = re.exec(slice);
    if (!m) return null;
    const start = searchFrom + m.index;
    const end = start + m[0].length;
    const lc = _lineColAt(raw, start);
    return { start, end, line: lc.line, col: lc.col };
  }

  // Validate a parsed JSON value as an SFS Planet Data object
  function validatePlanetData(data, raw) {
    const text = typeof raw === 'string' ? raw : '';
    const issues = [];
    const reasons = [];

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      const end = Math.min(text.length, Math.max(1, text.trimEnd().length));
      return {
        ok: false,
        summary: 'Not a JSON object',
        reason: 'Planet file root must be a JSON object { ... } (found ' + (Array.isArray(data) ? 'array' : typeof data) + ').',
        issues: [{ start: 0, end, line: 1, col: 1, msg: 'Root must be a JSON object { ... }' }]
      };
    }

    if (!Object.prototype.hasOwnProperty.call(data, 'BASE_DATA')) {
      reasons.push('Missing required "BASE_DATA" section.');
      const end = Math.min(text.length, text.indexOf('\n') > 0 ? text.indexOf('\n') : text.length);
      issues.push({ start: 0, end: Math.max(1, end), line: 1, col: 1, msg: 'Missing required "BASE_DATA" section' });
    } else if (!data.BASE_DATA || typeof data.BASE_DATA !== 'object' || Array.isArray(data.BASE_DATA)) {
      reasons.push('"BASE_DATA" must be a JSON object.');
      const span = _findJsonKeySpan(text, 'BASE_DATA');
      if (span) issues.push({ ...span, msg: '"BASE_DATA" must be an object' });
    } else {
      const bd = data.BASE_DATA;
      if (bd.radius !== undefined && (typeof bd.radius !== 'number' || !Number.isFinite(bd.radius) || bd.radius < 0)) {
        reasons.push('"BASE_DATA.radius" must be a non-negative finite number.');
        const span = _findJsonKeySpan(text, 'radius', 'BASE_DATA');
        if (span) issues.push({ ...span, msg: 'Invalid radius value' });
      }
      const _gValid =
        bd.gravity === undefined ||
        (typeof bd.gravity === 'number' && (Number.isFinite(bd.gravity) || Number.isNaN(bd.gravity))) ||
        (typeof bd.gravity === 'string' && /^nan$/i.test(bd.gravity.trim()));
      if (!_gValid) {
        reasons.push('"BASE_DATA.gravity" must be a finite number or NaN.');
        const span = _findJsonKeySpan(text, 'gravity', 'BASE_DATA');
        if (span) issues.push({ ...span, msg: 'Invalid gravity value' });
      }
    }

    const objSections = [
      'ORBIT_DATA', 'ATMOSPHERE_PHYSICS_DATA', 'ATMOSPHERE_VISUALS_DATA',
      'TERRAIN_DATA', 'RINGS_DATA', 'WATER_DATA', 'POST_PROCESSING', 'FRONT_CLOUDS_DATA'
    ];
    for (const sec of objSections) {
      if (data[sec] != null && (typeof data[sec] !== 'object' || Array.isArray(data[sec]))) {
        reasons.push(`"${sec}" must be a JSON object.`);
        const span = _findJsonKeySpan(text, sec);
        if (span) issues.push({ ...span, msg: `"${sec}" must be an object` });
      }
    }

    if (data.ORBIT_DATA && typeof data.ORBIT_DATA === 'object' && !Array.isArray(data.ORBIT_DATA)) {
      const od = data.ORBIT_DATA;
      if (od.semiMajorAxis !== undefined && (typeof od.semiMajorAxis !== 'number' || !Number.isFinite(od.semiMajorAxis))) {
        reasons.push('"ORBIT_DATA.semiMajorAxis" must be a finite number.');
        const span = _findJsonKeySpan(text, 'semiMajorAxis', 'ORBIT_DATA');
        if (span) issues.push({ ...span, msg: 'Invalid semiMajorAxis value' });
      }
      if (od.direction !== undefined && (typeof od.direction !== 'number' || !Number.isInteger(od.direction))) {
        reasons.push('"ORBIT_DATA.direction" must be an integer (decimals are not allowed).');
        const span = _findJsonKeySpan(text, 'direction', 'ORBIT_DATA');
        if (span) issues.push({ ...span, msg: 'Invalid direction (must be an integer, no decimals)' });
      }
    }

    if (reasons.length > 0) {
      if (!issues.length && text.length > 0) {
        issues.push({ start: 0, end: Math.min(text.length, 60), line: 1, col: 1, msg: reasons[0] });
      }
      return {
        ok: false,
        summary: reasons[0].replace(/\.$/, ''),
        reason: reasons.join(' '),
        issues
      };
    }

    return { ok: true };
  }

  // Render raw JSON/txt with line numbers and red <mark> spans for invalid parts
  function _renderAnnotatedCode(raw, issues) {
    const text = typeof raw === 'string' ? raw : '';
    const lines = text.split(/\r?\n/);
    const normIssues = (issues || []).slice().sort((a, b) => a.start - b.start);

    // Compute exact char offset of each line in `text`
    const lineRanges = [];
    let cursor = 0;
    for (let idx = 0; idx < lines.length; idx++) {
      const lineStr = lines[idx];
      const start = cursor;
      const end = start + lineStr.length;
      lineRanges.push({ num: idx + 1, start, end, text: lineStr });
      cursor = end;
      if (text[cursor] === '\r') cursor++;
      if (text[cursor] === '\n') cursor++;
    }

    const htmlLines = [];
    for (const lr of lineRanges) {
      const overlapping = normIssues.filter(iss => iss.start < lr.end && iss.end > lr.start);
      // Also catch zero-length or end-of-line issues pinned to this line
      const pinnedEmpty = overlapping.length === 0 && normIssues.some(iss => iss.line === lr.num);
      const isBad = overlapping.length > 0 || pinnedEmpty;

      let lineHtml = '';
      if (overlapping.length === 0) {
        lineHtml = _esc(lr.text) || '&nbsp;';
        if (pinnedEmpty) {
          const hint = normIssues.find(iss => iss.line === lr.num);
          lineHtml += `<mark class="tel-hl" title="${_esc(hint.msg || 'Invalid JSON')}"> ↵ </mark>`;
        }
      } else {
        let pos = 0;
        for (const iss of overlapping) {
          const relStart = Math.max(0, iss.start - lr.start);
          const relEnd = Math.min(lr.text.length, iss.end - lr.start);
          if (relStart > pos) {
            lineHtml += _esc(lr.text.slice(pos, relStart));
          }
          if (relEnd > relStart) {
            const badSlice = lr.text.slice(relStart, relEnd);
            lineHtml += `<mark class="tel-hl" title="${_esc(iss.msg || 'Invalid JSON')}">${_esc(badSlice)}</mark>`;
            pos = Math.max(pos, relEnd);
          }
        }
        if (pos < lr.text.length) {
          lineHtml += _esc(lr.text.slice(pos));
        }
        if (!lineHtml) lineHtml = '&nbsp;';
      }

      htmlLines.push(
        `<div class="tel-code-line${isBad ? ' bad' : ''}">` +
        `<span class="tel-ln">${lr.num}</span>` +
        `<span class="tel-lc">${lineHtml}</span>` +
        `</div>`
      );
    }

    return htmlLines.join('');
  }

  function add({ fileName, source = 'TXT', raw = '', reason = '', summary = '', error = null, issues = null } = {}) {
    const cleanName = String(fileName || 'unknown.txt');
    let finalReason = reason;
    let finalSummary = summary;
    let finalIssues = Array.isArray(issues) ? issues : null;

    if (!finalIssues) {
      const errMsg = error ? (error.message || String(error)) : reason;
      const analyzed = analyzeJsonErrors(raw, errMsg);
      finalIssues = analyzed.issues;
      if (!finalReason) finalReason = analyzed.reason;
      if (!finalSummary) finalSummary = analyzed.summary;
    }
    if (!finalSummary) finalSummary = 'Rejected .txt';
    if (!finalReason) finalReason = 'The editor could not accept this .txt file.';

    // Deduplicate same file + source
    const existingIdx = _entries.findIndex(e => e.fileName === cleanName && e.source === source);
    const entry = {
      id: existingIdx >= 0 ? _entries[existingIdx].id : _nextId++,
      fileName: cleanName,
      source,
      raw: String(raw || ''),
      reason: finalReason,
      summary: finalSummary,
      issues: finalIssues,
      expanded: false // always starts collapsed in the menu list
    };
    if (existingIdx >= 0) _entries[existingIdx] = entry;
    else _entries.push(entry);

    _render();
  }

  function clearFile(fileName) {
    if (!fileName) return;
    let changed = false;
    for (let i = _entries.length - 1; i >= 0; i--) {
      if (_entries[i].fileName === fileName) {
        _entries.splice(i, 1);
        changed = true;
      }
    }
    if (changed) _render();
  }

  function clearSource(source) {
    if (!source) return;
    let changed = false;
    for (let i = _entries.length - 1; i >= 0; i--) {
      if (_entries[i].source === source) {
        _entries.splice(i, 1);
        changed = true;
      }
    }
    if (changed) _render();
  }

  function clearAll() {
    _entries.length = 0;
    _menuOpen = false;
    _render();
  }

  function toggleMenu() {
    if (!_entries.length) {
      _menuOpen = false;
      _render();
      return;
    }
    _menuOpen = !_menuOpen;
    _render();
  }

  function closeMenu() {
    _menuOpen = false;
    _render();
  }

  function toggleItem(id) {
    const entry = _entries.find(e => e.id === id);
    if (!entry) return;
    entry.expanded = !entry.expanded;
    _render();
  }

  function _render() {
    const btn = document.getElementById('txt-err-btn');
    const menu = document.getElementById('txt-err-menu');
    const countBtn = document.getElementById('txt-err-count');
    const countMenu = document.getElementById('txt-err-menu-count');
    const list = document.getElementById('txt-err-list');

    if (!btn || !menu) return;

    const count = _entries.length;
    if (count === 0) {
      btn.style.display = 'none';
      menu.classList.remove('open');
      _menuOpen = false;
      if (list) list.innerHTML = '';
      return;
    }

    btn.style.display = 'flex';
    btn.classList.toggle('open', _menuOpen);
    if (countBtn) countBtn.textContent = String(count);
    if (countMenu) countMenu.textContent = `(${count})`;
    menu.classList.toggle('open', _menuOpen);

    if (!list) return;
    list.innerHTML = _entries.map(e => {
      const codeHtml = e.expanded ? _renderAnnotatedCode(e.raw, e.issues) : '';
      return `
        <div class="tel-item${e.expanded ? ' expanded' : ''}" data-tel-id="${e.id}">
          <button type="button" class="tel-item-head" onclick="TxtErrorLog.toggleItem(${e.id})" aria-expanded="${e.expanded ? 'true' : 'false'}">
            <span class="tel-item-dot" aria-hidden="true"></span>
            <span class="tel-item-main">
              <span class="tel-item-name">${_esc(e.fileName)}</span>
              <span class="tel-item-sub">${_esc(e.source)} · ${_esc(e.summary)}</span>
            </span>
            <span class="tel-item-chev">${e.expanded ? '▾' : '▸'}</span>
          </button>
          ${e.expanded ? `
            <div class="tel-item-body">
              <div class="tel-reason">
                <svg class="icon"><use href="#icon-alert-triangle"></use></svg>
                <span>${_esc(e.reason)}</span>
              </div>
              <div class="tel-code" role="region" aria-label="Invalid JSON details">${codeHtml}</div>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  }

  return {
    add,
    clearFile,
    clearSource,
    clearAll,
    toggleMenu,
    closeMenu,
    toggleItem,
    analyzeJsonErrors,
    validatePlanetData,
    getCount: () => _entries.length
  };
})();

if (typeof window !== 'undefined') window.TxtErrorLog = TxtErrorLog;
