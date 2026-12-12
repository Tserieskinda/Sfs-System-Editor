// ══════════════════════════ MULTIPLAYER MODAL (MP) ══════════════════════════
// Thin UI layer over Collab (js/collab.js) — host/join modal, invite links,
// persistent nickname, live RTT badges, click-to-follow peer bodies, live
// cursor toggle, iframe-safe inline confirmations, and draggable session chat.

const MP = (() => {
  const NICK_KEY = 'sfs_mp_nick';
  let activeTab = 'host';
  let wired = false;

  function _toast(msg, kind){
    if(typeof showEditorToast === 'function') showEditorToast(msg, kind || 'info');
  }
  function _sfx(kind){
    if(typeof SFX === 'undefined') return;
    if(kind === 'pos' && SFX.positive) SFX.positive();
    else if(kind === 'warn' && SFX.warning) SFX.warning();
    else if(kind === 'sel' && SFX.select) SFX.select();
    else if(SFX.click) SFX.click();
  }

  // Inline two-click confirmation (iframe-safe replacement for window.confirm)
  const _armedBtns = new WeakMap();
  function _needsConfirm(btn, confirmLabel){
    if(!btn) return false;
    const prev = _armedBtns.get(btn);
    if(prev){
      clearTimeout(prev.timer);
      btn.innerHTML = prev.html;
      btn.style.borderColor = prev.borderColor;
      btn.style.background = prev.background;
      btn.style.color = prev.color;
      _armedBtns.delete(btn);
      return false; // second click -> confirmed!
    }
    const saved = {
      html: btn.innerHTML,
      borderColor: btn.style.borderColor,
      background: btn.style.background,
      color: btn.style.color,
      timer: setTimeout(() => {
        btn.innerHTML = saved.html;
        btn.style.borderColor = saved.borderColor;
        btn.style.background = saved.background;
        btn.style.color = saved.color;
        _armedBtns.delete(btn);
      }, 3500)
    };
    _armedBtns.set(btn, saved);
    btn.textContent = confirmLabel;
    btn.style.borderColor = 'var(--amber, #f5a623)';
    btn.style.background = 'rgba(245,166,35,.16)';
    btn.style.color = 'var(--amber, #f5a623)';
    _sfx('warn');
    return true; // first click -> armed, wait for second click
  }

  function _loadSavedName(){
    try {
      const saved = localStorage.getItem(NICK_KEY);
      if(saved && saved.trim()){
        const el = document.getElementById('mp-name');
        if(el) el.value = saved.trim().slice(0, 20);
      }
    } catch(e){}
  }

  function saveName(val){
    try {
      const clean = String(val || '').trim().slice(0, 20);
      if(clean) localStorage.setItem(NICK_KEY, clean);
    } catch(e){}
  }

  function _extractCode(raw){
    const s = String(raw || '').trim();
    if(!s) return '';
    // Allow pasting full invite URL (?join=XXXXX or #join=XXXXX)
    const m = s.match(/[?&#]join=([A-Za-z0-9]{5})/i);
    if(m) return m[1].toUpperCase();
    return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  }

  function normalizeCodeInput(inputEl){
    if(!inputEl) return;
    const extracted = _extractCode(inputEl.value);
    if(inputEl.value !== extracted) inputEl.value = extracted;
  }

  function openModal(){
    _wireEventsOnce();
    _loadSavedName();
    document.getElementById('modal-multiplayer').classList.add('open');
    _syncModalToState();
    _syncCursorToggles();
  }

  function closeModal(){
    document.getElementById('modal-multiplayer').classList.remove('open');
  }

  function _isModalOpen(){
    return !!document.getElementById('modal-multiplayer')?.classList.contains('open');
  }

  function switchTab(tab){
    activeTab = tab;
    const hostBtn = document.getElementById('mp-tab-host');
    const joinBtn = document.getElementById('mp-tab-join');
    const hostContent = document.getElementById('mp-host-content');
    const joinContent = document.getElementById('mp-join-content');

    const activeStyle = { background: 'var(--ac13)', border: '1px solid var(--ac28)', borderBottom: 'none', color: 'var(--sky2)' };
    const inactiveStyle = { background: 'transparent', border: '1px solid transparent', borderBottom: 'none', color: 'var(--ink4)' };

    Object.assign(hostBtn.style, tab === 'host' ? activeStyle : inactiveStyle);
    Object.assign(joinBtn.style, tab === 'join' ? activeStyle : inactiveStyle);
    hostContent.style.display = tab === 'host' ? '' : 'none';
    joinContent.style.display = tab === 'join' ? '' : 'none';
  }

  function _getName(){
    const v = (document.getElementById('mp-name')?.value || '').trim();
    const finalName = v || 'Player';
    saveName(finalName);
    return finalName;
  }

  // ── Hosting ──
  function startHost(btnEl){
    if(Collab.isActive()){
      _toast('Already in a session — leave it first.', 'warn');
      _sfx('warn');
      return;
    }
    const btn = btnEl || document.getElementById('mp-host-start-btn');
    const bodyCount = typeof bodies !== 'undefined' ? Object.keys(bodies).length : 0;
    if(bodyCount > 0){
      if(_needsConfirm(btn, `HOST WITH ${bodyCount} BOD${bodyCount === 1 ? 'Y' : 'IES'}? CLICK AGAIN`)){
        _toast('Click again to host your current system (or switch to JOIN tab).', 'info');
        return;
      }
    }
    Collab.setStateProvider(() => (typeof bodies !== 'undefined' ? bodies : {}));
    if(btn){ btn.disabled = true; btn.textContent = 'Starting…'; }

    Collab.hostSession(_getName()).then(({ code }) => {
      document.getElementById('mp-host-idle').style.display = 'none';
      document.getElementById('mp-host-active').style.display = '';
      document.getElementById('mp-code-display').textContent = code;
      _renderPeerList();
      _syncCursorToggles();
      _showChatWidget();
      _sfx('pos');
      _toast(`Hosting session ${code}`, 'ok');
    }).catch(err => {
      _toast('Could not start hosting: ' + (err?.message || err), 'err');
      _sfx('warn');
      if(btn){ btn.disabled = false; btn.innerHTML = '<span class="mico">▶</span>START HOSTING'; }
    });
  }

  function _copyText(text, btn, okLabel){
    const done = ok => {
      if(btn){
        const prev = btn.innerHTML;
        btn.textContent = ok ? (okLabel || '✓ COPIED') : '⚠ COPY FAILED';
        setTimeout(() => { btn.innerHTML = prev; }, 1400);
      }
      if(ok){ _sfx('pos'); } else { _sfx('warn'); }
    };
    if(navigator.clipboard?.writeText){
      navigator.clipboard.writeText(text).then(() => done(true)).catch(() => done(false));
    } else {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.focus(); ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        done(true);
      } catch(e){ done(false); }
    }
  }

  function copyCode(){
    const code = Collab.getSessionCode?.() || document.getElementById('mp-code-display')?.textContent?.trim();
    if(!code || code.startsWith('—')) return;
    _copyText(code, document.getElementById('mp-copy-btn'), '✓ CODE COPIED');
    _toast(`Session code ${code} copied`, 'ok');
  }

  function copyInviteLink(){
    const code = Collab.getSessionCode?.() || document.getElementById('mp-code-display')?.textContent?.trim();
    if(!code || code.startsWith('—')) return;
    const base = `${window.location.origin}${window.location.pathname}`;
    const url = `${base}?join=${encodeURIComponent(code)}`;
    const btn = document.getElementById('mp-host-active')?.style.display !== 'none'
      ? document.getElementById('mp-link-btn')
      : document.getElementById('mp-link-btn-join');
    _copyText(url, btn, '✓ LINK COPIED');
    _toast('Invite link copied to clipboard', 'ok');
  }

  // ── Joining ──
  function startJoin(btnEl){
    if(Collab.isActive()){
      _toast('Already in a session — leave it first.', 'warn');
      _sfx('warn');
      return;
    }
    const codeInput = document.getElementById('mp-code-input');
    const code = _extractCode(codeInput?.value || '');
    if(codeInput) codeInput.value = code;
    const errEl = document.getElementById('mp-join-error');
    errEl.style.display = 'none';

    if(code.length < 5){
      errEl.textContent = 'Enter a 5-character session code or invite link.';
      errEl.style.display = '';
      _sfx('warn');
      return;
    }

    const btn = btnEl || document.getElementById('mp-join-start-btn');
    if(btn){ btn.disabled = true; btn.textContent = 'Connecting…'; }

    Collab.joinSession(code, _getName()).then(() => {
      document.getElementById('mp-join-idle').style.display = 'none';
      document.getElementById('mp-join-active').style.display = '';
      _updateJoinStatusText();
      _renderPeerList();
      _syncCursorToggles();
      _showChatWidget();
      _sfx('pos');
      _toast(`Joined session ${code}`, 'ok');
    }).catch(() => {
      errEl.textContent = 'Could not connect — check the code and try again.';
      errEl.style.display = '';
      _sfx('warn');
      if(btn){ btn.disabled = false; btn.innerHTML = '<span class="mico">▶</span>JOIN SESSION'; }
    });
  }

  function leave(btnEl){
    if(btnEl && Collab.isActive()){
      const me = Collab.getMyInfo();
      const label = me.isHost ? 'CONFIRM END SESSION?' : 'CONFIRM LEAVE?';
      if(_needsConfirm(btnEl, label)) return;
    }
    Collab.leaveSession();
    _resetModalToIdle();
    _hideChatWidget();
    _toast('Left multiplayer session', 'info');
  }

  function toggleCursors(){
    if(typeof CollabSync === 'undefined' || typeof CollabSync.isCursorsEnabled !== 'function') return;
    const next = !CollabSync.isCursorsEnabled();
    CollabSync.setCursorsEnabled(next);
    _syncCursorToggles();
    _sfx('sel');
  }

  function _syncCursorToggles(){
    const on = typeof CollabSync !== 'undefined' && typeof CollabSync.isCursorsEnabled === 'function'
      ? CollabSync.isCursorsEnabled()
      : true;
    document.querySelectorAll('.mp-cursor-toggle').forEach(b => {
      b.textContent = on ? 'ON' : 'OFF';
      b.classList.toggle('off', !on);
    });
  }

  function _updateJoinStatusText(){
    const el = document.getElementById('mp-join-status');
    if(!el) return;
    const code = Collab.getSessionCode?.();
    const rtt = Collab.getMyRtt?.();
    const parts = ['✓ Connected'];
    if(code) parts.push(`[${code}]`);
    if(rtt != null) parts.push(`${rtt}ms`);
    el.textContent = parts.join(' · ');
  }

  function _resetModalToIdle(){
    document.getElementById('mp-host-idle').style.display = '';
    document.getElementById('mp-host-active').style.display = 'none';
    document.getElementById('mp-join-idle').style.display = '';
    document.getElementById('mp-join-active').style.display = 'none';
    document.getElementById('mp-code-display').textContent = '— — — — —';
    document.getElementById('mp-code-input').value = '';
    document.getElementById('mp-join-error').style.display = 'none';
    const hostStartBtn = document.getElementById('mp-host-start-btn');
    if(hostStartBtn){ hostStartBtn.disabled = false; hostStartBtn.innerHTML = '<span class="mico">▶</span>START HOSTING'; }
    const joinBtn = document.getElementById('mp-join-start-btn');
    if(joinBtn){ joinBtn.disabled = false; joinBtn.innerHTML = '<span class="mico">▶</span>JOIN SESSION'; }
  }

  function _syncModalToState(){
    if(!Collab.isActive()){
      _resetModalToIdle();
      switchTab(activeTab === 'join' ? 'join' : 'host');
      return;
    }
    const info = Collab.getMyInfo();
    if(info.isHost){
      switchTab('host');
      document.getElementById('mp-host-idle').style.display = 'none';
      document.getElementById('mp-host-active').style.display = '';
      if(info.code) document.getElementById('mp-code-display').textContent = info.code;
    } else {
      switchTab('join');
      document.getElementById('mp-join-idle').style.display = 'none';
      document.getElementById('mp-join-active').style.display = '';
      _updateJoinStatusText();
    }
    _renderPeerList();
  }

  // ── Peer list rendering (shared roster mirror, fed by Collab events) ──
  let roster = {}; // peerId -> {name, color, role}

  function _pingBadgeHtml(pid){
    const ms = typeof Collab.getPeerRtt === 'function' ? Collab.getPeerRtt(pid) : null;
    if(ms == null) return '';
    const col = ms < 100 ? 'var(--jade, #30e090)' : ms < 250 ? 'var(--amber, #f5a623)' : 'var(--rose, #ff4060)';
    return `<span class="mp-peer-ping" style="color:${col}" title="Round-trip latency">${ms}ms</span>`;
  }

  function _peerChipHtml(pid, info){
    const me = Collab.getMyInfo();
    const isMe = pid === me.peerId;
    const role = info.role || 'member';
    const roleLabel = { manager: 'MANAGER', member: 'MEMBER', visitor: 'VISITOR' }[role] || role.toUpperCase();
    const roleColor = { manager: 'var(--jade, #30e090)', member: 'var(--sky2)', visitor: 'var(--ink4)' }[role] || 'var(--ink4)';
    const editingBody = (typeof CollabSync !== 'undefined' && typeof CollabSync.getPeerEditingBody === 'function')
      ? CollabSync.getPeerEditingBody(pid)
      : null;
    const editBtnHtml = editingBody
      ? `<button class="mp-peer-edit-btn" onclick="MP.followPeerBody(${JSON.stringify(editingBody)})" title="Jump camera to ${_esc(editingBody)}">✎ ${_esc(editingBody)}</button>`
      : '';
    const pingHtml = _pingBadgeHtml(pid);

    let rightSide;
    if(me.isHost && !isMe){
      rightSide = `
        <select onchange="MP.setPeerRole('${pid}', this.value)" title="Change role"
          style="margin-left:auto;background:var(--dp2,#151515);color:var(--ink2);border:1px solid var(--ac22);border-radius:4px;font-family:inherit;font-size:.6rem;padding:2px 4px">
          <option value="manager" ${role === 'manager' ? 'selected' : ''}>Manager</option>
          <option value="member" ${role === 'member' ? 'selected' : ''}>Member</option>
          <option value="visitor" ${role === 'visitor' ? 'selected' : ''}>Visitor</option>
        </select>
        <button onclick="MP.kickPeerUI('${pid}', ${JSON.stringify(info.name || 'Peer')}, this)" title="Kick from session"
          style="background:none;border:1px solid var(--ac22);border-radius:4px;color:var(--ink4);font-size:.62rem;padding:2px 6px;cursor:pointer"><svg class="icon"><use href="#icon-user-x"></use></svg></button>
        <button onclick="MP.banPeerUI('${pid}', ${JSON.stringify(info.name || 'Peer')}, this)" title="Ban from this session"
          style="background:none;border:1px solid rgba(220,80,80,.35);border-radius:4px;color:var(--rose);font-size:.62rem;padding:2px 6px;cursor:pointer"><svg class="icon"><use href="#icon-ban"></use></svg></button>`;
    } else {
      rightSide = `<span style="margin-left:auto;font-size:.56rem;letter-spacing:.05em;color:${roleColor}">${roleLabel}</span>`;
    }

    return `<div class="mp-peer-chip">
      <span class="mp-peer-dot" style="background:${info.color || '#888'}"></span>
      <span>${_esc(info.name || 'Peer')}${isMe ? '<span class="mp-peer-you">(you)</span>' : ''}</span>
      ${pingHtml}
      ${editBtnHtml}
      ${rightSide}
    </div>`;
  }
  function _esc(s){ return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

  function followPeerBody(bodyName){
    if(!bodyName) return;
    closeModal();
    const newScreen = document.getElementById('s-new');
    if(newScreen && newScreen.classList.contains('hide') && typeof openNewSystem === 'function'){
      openNewSystem();
    }
    if(typeof zoomToBody === 'function'){
      setTimeout(() => zoomToBody(bodyName), 40);
      _sfx('sel');
      _toast(`Following ${bodyName}`, 'info');
    }
  }

  function setPeerRole(peerId, role){
    Collab.setRole(peerId, role);
    _sfx('sel');
  }
  function kickPeerUI(peerId, name, btnEl){
    if(_needsConfirm(btnEl, 'KICK?')) return;
    Collab.kickPeer(peerId, 'Removed by host');
    _toast(`Kicked ${name || 'peer'}`, 'info');
  }
  function banPeerUI(peerId, name, btnEl){
    if(_needsConfirm(btnEl, 'BAN?')) return;
    Collab.banPeer(peerId, 'Banned by host');
    _toast(`Banned ${name || 'peer'} for this session`, 'warn');
  }

  function _renderPeerList(){
    const html = Object.keys(roster).length
      ? Object.entries(roster).map(([pid, info]) => _peerChipHtml(pid, info)).join('')
      : `<div style="font-size:.62rem;color:var(--ink4);text-align:center;padding:8px 0">Waiting for others to join…</div>`;
    const hostEl = document.getElementById('mp-peer-list');
    const joinEl = document.getElementById('mp-peer-list-join');
    if(hostEl) hostEl.innerHTML = html;
    if(joinEl) joinEl.innerHTML = html;
  }

  // ── Floating chat widget ──
  let chatBubbleEl = null, chatPanelEl = null, chatListEl = null, chatInputEl = null;
  let chatOpen = false;
  let chatMessages = []; // {peerId?, name, color, text, system?, ts}
  let unread = 0;

  const CHAT_POS_KEY = 'sfs-chat-bubble-pos';
  function _loadChatPos(){
    try {
      const raw = localStorage.getItem(CHAT_POS_KEY);
      if(raw) return JSON.parse(raw);
    } catch(e){}
    return { top: 56, left: 10 };
  }
  function _saveChatPos(top, left){
    try { localStorage.setItem(CHAT_POS_KEY, JSON.stringify({ top, left })); } catch(e){}
  }

  function _makeDraggable(el, onDragEnd){
    let dragging = false, moved = false, startX = 0, startY = 0, startTop = 0, startLeft = 0;
    el.style.touchAction = 'none';

    el.addEventListener('pointerdown', e => {
      dragging = true; moved = false;
      startX = e.clientX; startY = e.clientY;
      const rect = el.getBoundingClientRect();
      startTop = rect.top; startLeft = rect.left;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      if(!dragging) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if(Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if(!moved) return;
      const pad = 4;
      const maxLeft = window.innerWidth - el.offsetWidth - pad;
      const maxTop = window.innerHeight - el.offsetHeight - pad;
      const newLeft = Math.min(Math.max(startLeft + dx, pad), Math.max(maxLeft, pad));
      const newTop  = Math.min(Math.max(startTop + dy, pad), Math.max(maxTop, pad));
      el.style.left = newLeft + 'px';
      el.style.top  = newTop + 'px';
      el.style.right = 'auto'; el.style.bottom = 'auto';
    });
    el.addEventListener('pointerup', e => {
      dragging = false;
      el.releasePointerCapture(e.pointerId);
      if(moved){ onDragEnd(el.offsetTop, el.offsetLeft); }
      else { el._wasTap = true; }
    });
  }

  function _ensureChatDom(){
    if(chatBubbleEl) return;

    const style = document.createElement('style');
    style.textContent = `
      #mpc-bubble {
        position: fixed; z-index: 99998;
        width: 44px; height: 44px; border-radius: 50%;
        background: rgba(var(--dp-rgb,9,16,32),.95); border: 1.5px solid var(--ac30);
        color: var(--sky2); font-size: 1.15rem; display: flex; align-items: center; justify-content: center;
        cursor: grab; box-shadow: 0 2px 12px rgba(0,0,0,.45); user-select: none;
      }
      #mpc-bubble.hidden { display: none; }
      #mpc-badge {
        position: absolute; top: -4px; right: -4px; min-width: 16px; height: 16px; padding: 0 4px;
        border-radius: 8px; background: var(--rose); color: #fff; font-size: .58rem; font-weight: bold;
        display: flex; align-items: center; justify-content: center; font-family: 'JetBrains Mono', monospace;
        pointer-events: none;
      }
      #mpc-badge.hidden { display: none; }
      #mpc-panel {
        position: fixed; z-index: 99998;
        width: min(296px, calc(100vw - 20px)); max-height: min(370px, 60vh);
        display: flex; flex-direction: column;
        background: rgba(var(--dp-rgb,9,16,32),.97); border: 1.5px solid var(--ac28); border-radius: 10px;
        box-shadow: 0 4px 20px rgba(0,0,0,.5); overflow: hidden; backdrop-filter: blur(8px);
      }
      #mpc-panel.hidden { display: none; }
      #mpc-head {
        display: flex; justify-content: space-between; align-items: center;
        padding: 9px 10px; border-bottom: 1px solid var(--ac18);
        font-family: 'JetBrains Mono', monospace; font-size: .66rem; letter-spacing: .06em; color: var(--sky2);
      }
      #mpc-head button { background: none; border: none; color: var(--ink4); cursor: pointer; font-size: 1rem; padding: 4px 6px; }
      #mpc-list { flex: 1; overflow-y: auto; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; min-height: 100px; -webkit-overflow-scrolling: touch; }
      .mpc-msg { font-size: .72rem; line-height: 1.4; }
      .mpc-msg .mpc-ts { font-size: .56rem; color: var(--ink4); opacity: .65; margin-right: 5px; font-family: 'JetBrains Mono', monospace; }
      .mpc-msg .mpc-name { font-weight: bold; margin-right: 5px; }
      .mpc-msg.mpc-system { color: var(--ink4); font-style: italic; font-size: .66rem; }
      .mpc-msg .mpc-text { color: var(--ink2); word-break: break-word; }
      #mpc-inputrow { display: flex; gap: 6px; padding: 8px; border-top: 1px solid var(--ac18); }
      #mpc-input {
        flex: 1; min-width: 0; background: var(--dp3); border: 1px solid var(--ac22); border-radius: 4px;
        padding: 9px 8px; color: var(--ink2); font-family: 'JetBrains Mono', monospace; font-size: .8rem;
      }
      #mpc-send {
        background: var(--ac13); border: 1px solid var(--ac28); color: var(--sky2); border-radius: 4px;
        padding: 0 14px; font-family: 'JetBrains Mono', monospace; font-size: .68rem; cursor: pointer;
        min-height: 38px;
      }
      #mpc-send:hover { background: var(--ac20); }
      #mpc-empty { color: var(--ink4); font-size: .64rem; text-align: center; padding: 10px 0; }
    `;
    document.head.appendChild(style);

    const pos = _loadChatPos();

    chatBubbleEl = document.createElement('div');
    chatBubbleEl.id = 'mpc-bubble';
    chatBubbleEl.classList.add('hidden');
    chatBubbleEl.style.top = pos.top + 'px';
    chatBubbleEl.style.left = pos.left + 'px';
    chatBubbleEl.title = 'Session chat — tap to open, drag to move';
    chatBubbleEl.innerHTML = `<svg class="icon"><use href="#icon-message-circle"></use></svg><span id="mpc-badge" class="hidden">0</span>`;
    _makeDraggable(chatBubbleEl, (top, left) => _saveChatPos(top, left));
    chatBubbleEl.addEventListener('click', () => {
      if(chatBubbleEl._wasTap){ chatBubbleEl._wasTap = false; toggleChat(); }
    });
    document.body.appendChild(chatBubbleEl);

    chatPanelEl = document.createElement('div');
    chatPanelEl.id = 'mpc-panel';
    chatPanelEl.classList.add('hidden');
    chatPanelEl.innerHTML = `
      <div id="mpc-head"><span><svg class="icon"><use href="#icon-message-circle"></use></svg> SESSION CHAT</span><button id="mpc-close-btn" title="Close">✕</button></div>
      <div id="mpc-list"></div>
      <div id="mpc-inputrow">
        <input id="mpc-input" maxlength="240" placeholder="Message…" autocomplete="off">
        <button id="mpc-send">SEND</button>
      </div>
    `;
    document.body.appendChild(chatPanelEl);

    chatListEl = chatPanelEl.querySelector('#mpc-list');
    chatInputEl = chatPanelEl.querySelector('#mpc-input');
    chatPanelEl.querySelector('#mpc-close-btn').onclick = () => setChatOpen(false);
    chatPanelEl.querySelector('#mpc-send').onclick = _sendChatMsg;
    chatInputEl.addEventListener('keydown', e => {
      if(e.key === 'Enter'){ e.preventDefault(); _sendChatMsg(); }
    });
  }

  function _positionChatPanel(){
    if(!chatBubbleEl || !chatPanelEl) return;
    const b = chatBubbleEl.getBoundingClientRect();
    const panelW = chatPanelEl.offsetWidth || 296;
    const panelH = chatPanelEl.offsetHeight || 370;
    const pad = 8;

    let left = b.left;
    if(left + panelW + pad > window.innerWidth) left = window.innerWidth - panelW - pad;
    left = Math.max(pad, left);

    let top = b.bottom + pad;
    if(top + panelH + pad > window.innerHeight){
      top = b.top - panelH - pad;
      if(top < pad) top = pad;
    }

    chatPanelEl.style.left = left + 'px';
    chatPanelEl.style.top = top + 'px';
  }

  function _peerNameFor(peerId){
    if(peerId === Collab.getMyInfo().peerId) return 'You';
    return roster[peerId]?.name || 'Peer';
  }
  function _peerColorFor(peerId){
    return roster[peerId]?.color || '#888';
  }
  function _fmtTime(ts){
    const d = new Date(ts || Date.now());
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function _chatMsgHtml(m){
    const tsHtml = `<span class="mpc-ts">${_fmtTime(m.ts)}</span>`;
    if(m.system) return `<div class="mpc-msg mpc-system">${tsHtml}${_esc(m.text)}</div>`;
    return `<div class="mpc-msg">${tsHtml}<span class="mpc-name" style="color:${m.color || '#888'}">${_esc(m.name)}:</span><span class="mpc-text">${_esc(m.text)}</span></div>`;
  }

  function _renderChat(){
    if(!chatListEl) return;
    chatListEl.innerHTML = chatMessages.length
      ? chatMessages.map(_chatMsgHtml).join('')
      : `<div id="mpc-empty">No messages yet — say hi.</div>`;
    chatListEl.scrollTop = chatListEl.scrollHeight;
    const badge = document.getElementById('mpc-badge');
    if(badge){
      badge.textContent = unread > 9 ? '9+' : String(unread);
      badge.classList.toggle('hidden', unread === 0);
    }
  }

  function _pushChatMsg(m){
    if(!m.ts) m.ts = Date.now();
    chatMessages.push(m);
    if(chatMessages.length > 200) chatMessages.shift();
    if(!chatOpen && !m.system) unread++;
    _renderChat();
  }

  function pushSystemNotice(text){
    if(!chatBubbleEl || !text) return;
    _pushChatMsg({ system: true, text });
  }

  function _sendChatMsg(){
    const text = (chatInputEl?.value || '').trim();
    if(!text) return;
    const me = Collab.getMyInfo();
    _pushChatMsg({ peerId: me.peerId, name: 'You', color: me.color, text, ts: Date.now() });
    Collab.sendChat(text);
    _sfx('click');
    chatInputEl.value = '';
    chatInputEl.focus();
  }

  function setChatOpen(open){
    chatOpen = open;
    if(!chatPanelEl) return;
    if(open) _positionChatPanel();
    chatPanelEl.classList.toggle('hidden', !open);
    if(open){ unread = 0; _renderChat(); chatInputEl?.focus(); }
  }
  function toggleChat(){ setChatOpen(!chatOpen); }

  function _showChatWidget(){
    _ensureChatDom();
    chatMessages = [];
    unread = 0;
    chatBubbleEl.classList.remove('hidden');
    _renderChat();
  }
  function _hideChatWidget(){
    if(chatBubbleEl) chatBubbleEl.classList.add('hidden');
    setChatOpen(false);
    chatMessages = [];
  }

  function _wireEventsOnce(){
    if(wired) return;
    wired = true;

    Collab.on('state-sync', d => {
      roster = d.roster || {};
      const me = Collab.getMyInfo();
      if(me.peerId && !roster[me.peerId]) roster[me.peerId] = { name: me.name, color: me.color, role: me.role };
      _renderPeerList();
    });
    Collab.on('hosted', () => {
      const me = Collab.getMyInfo();
      roster = { [me.peerId]: { name: me.name, color: me.color, role: me.role } };
      _renderPeerList();
    });
    Collab.on('peer-joined', d => {
      roster[d.peerId] = d.info || { name: 'Peer' };
      _renderPeerList();
      _sfx('pos');
      _toast(`${d.info?.name || 'A peer'} joined the session`, 'ok');
      if(chatBubbleEl) _pushChatMsg({ system: true, text: `${d.info?.name || 'A peer'} joined the session` });
    });
    Collab.on('peer-left', d => {
      const name = roster[d.peerId]?.name || 'A peer';
      delete roster[d.peerId];
      _renderPeerList();
      _sfx('click');
      _toast(`${name} left the session`, 'info');
      if(chatBubbleEl) _pushChatMsg({ system: true, text: `${name} left the session` });
    });
    Collab.on('role-changed', d => {
      const isMe = d.peerId === Collab.getMyInfo().peerId;
      if(roster[d.peerId]) roster[d.peerId].role = d.role;
      _renderPeerList();
      const name = isMe ? 'Your' : (roster[d.peerId]?.name || 'A peer') + "'s";
      if(isMe) _toast(`Your role is now ${d.role}`, 'info');
      if(chatBubbleEl) _pushChatMsg({ system: true, text: `${name} role changed to ${d.role}` });
    });
    Collab.on('permission-denied', d => {
      _toast(d.reason || "That action isn't allowed.", 'warn');
      _sfx('warn');
      if(chatBubbleEl) _pushChatMsg({ system: true, text: `⚠ ${d.reason || "That action isn't allowed."}` });
    });
    Collab.on('kicked', d => {
      const msg = d.banned
        ? `You were banned from this session. ${d.reason || ''}`.trim()
        : `You were removed from this session. ${d.reason || ''}`.trim();
      _toast(msg, 'err');
      _sfx('warn');
      _resetModalToIdle();
      _hideChatWidget();
    });
    Collab.on('chat', d => {
      if(d.peerId === Collab.getMyInfo().peerId) return;
      _pushChatMsg({ peerId: d.peerId, name: _peerNameFor(d.peerId), color: _peerColorFor(d.peerId), text: d.text, ts: Date.now() });
      _sfx('sel');
    });
    Collab.on('host-disconnected', () => {
      _toast('Lost connection to the host.', 'err');
      _sfx('warn');
      roster = {};
      _resetModalToIdle();
      _hideChatWidget();
    });
    Collab.on('left', () => {
      roster = {};
    });
    Collab.on('rtt-updated', () => {
      if(_isModalOpen()){
        _updateJoinStatusText();
        _renderPeerList();
      }
    });
    Collab.on('locks-changed', () => { if(_isModalOpen()) _renderPeerList(); });
    Collab.on('lock-ack', () => { if(_isModalOpen()) _renderPeerList(); });
    Collab.on('unlock', () => { if(_isModalOpen()) _renderPeerList(); });
  }

  // Auto-detect ?join=CODE or #join=CODE invite links on startup
  function _checkInviteUrl(){
    _loadSavedName();
    let code = '';
    try {
      const params = new URLSearchParams(window.location.search);
      code = _extractCode(params.get('join') || '');
      if(!code && window.location.hash){
        const hm = window.location.hash.match(/join=([A-Za-z0-9]{5})/i);
        if(hm) code = hm[1].toUpperCase();
      }
      if(code && code.length === 5){
        const inp = document.getElementById('mp-code-input');
        if(inp) inp.value = code;
        activeTab = 'join';
        openModal();
        switchTab('join');
        _toast(`Invite code ${code} ready — enter your name and click Join!`, 'info');
        if(window.history && window.history.replaceState){
          params.delete('join');
          const qs = params.toString();
          const cleanUrl = window.location.pathname + (qs ? '?' + qs : '') + (window.location.hash.replace(/#?join=[A-Za-z0-9]+/i, '') || '');
          window.history.replaceState({}, '', cleanUrl);
        }
      }
    } catch(e){}
  }

  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', _checkInviteUrl);
  } else {
    setTimeout(_checkInviteUrl, 0);
  }

  return {
    openModal, closeModal, switchTab,
    startHost, startJoin, leave,
    copyCode, copyInviteLink, saveName, normalizeCodeInput,
    toggleCursors, followPeerBody, pushSystemNotice,
    setPeerRole, kickPeerUI, banPeerUI
  };
})();
