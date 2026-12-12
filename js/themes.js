/**
 * themes.js — 5 UI Themes (with Open-Source SVG Icon Pack Styles) +
 *             PC/Tablet Resizable Bottom-Dock Sidebar Controller (v6.0)
 *
 * Themes:
 *   1. legacy     — Classic SFS System Editor UI (Lucide Icons)
 *   2. minimalist — Clean Swiss flat dark hairlines (Tabler Icons style)
 *   3. deepspace  — Aerospace obsidian telemetry panels (Phosphor Icons style)
 *   4. blueprint  — Technical CAD orbital drafting lines (Heroicons style)
 *   5. flightdeck — High-contrast avionics console (Remix Icon style)
 *
 * All 5 themes preserve full compatibility with custom UI Accent Hue,
 * custom Background Color, and custom Background Image!
 */

const UIThemes = (() => {
  const LS_THEME = 'sfs_ui_theme';
  const THEMES = {
    legacy: {
      id: 'legacy',
      name: 'Legacy (Classic)',
      pack: 'Lucide Icons (ISC)',
      desc: 'Original SFS System Editor styling preserved for muscle memory',
      strokeWidth: 1.9,
      linecap: 'round',
      linejoin: 'round',
    },
    minimalist: {
      id: 'minimalist',
      name: 'Minimalist',
      pack: 'Tabler Icons (MIT)',
      desc: 'Clean Swiss-grid surfaces, crisp 1px hairlines, ultra-thin 1.5px strokes',
      strokeWidth: 1.45,
      linecap: 'round',
      linejoin: 'round',
    },
    deepspace: {
      id: 'deepspace',
      name: 'Deep Space',
      pack: 'Phosphor Icons (MIT)',
      desc: 'Refined obsidian aerospace cockpit panels with balanced contrast',
      strokeWidth: 1.75,
      linecap: 'round',
      linejoin: 'round',
    },
    blueprint: {
      id: 'blueprint',
      name: 'Orbital Blueprint',
      pack: 'Heroicons (MIT)',
      desc: 'Sharp technical drafting borders, zero corner radius, precision CAD framing',
      strokeWidth: 1.6,
      linecap: 'square',
      linejoin: 'miter',
    },
    flightdeck: {
      id: 'flightdeck',
      name: 'Flight Deck',
      pack: 'Remix Icon (Apache 2.0)',
      desc: 'High-contrast instrument switches with bold 2.15px geometric strokes',
      strokeWidth: 2.15,
      linecap: 'square',
      linejoin: 'round',
    },
  };

  // Distinct icon pack symbol variants swapped cleanly on theme change
  // (all clean open-license vector paths inspired by Lucide / Tabler / Phosphor / Heroicons / Remix)
  const PACK_VARIANTS = {
    legacy: {
      'icon-menu': '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>',
      'icon-compass': '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
      'icon-undo': '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
      'icon-redo': '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/>',
    },
    minimalist: {
      'icon-menu': '<path d="M4 7h16"/><path d="M4 12h12"/><path d="M4 17h16"/>',
      'icon-compass': '<circle cx="12" cy="12" r="9"/><path d="M8 16l2-6 6-2-2 6-6 2z"/><circle cx="12" cy="12" r="1"/>',
      'icon-undo': '<path d="M9 14l-4-4 4-4"/><path d="M5 10h11a4 4 0 1 1 0 8h-1"/>',
      'icon-redo': '<path d="M15 14l4-4-4-4"/><path d="M19 10H8a4 4 0 1 0 0 8h1"/>',
    },
    deepspace: {
      'icon-menu': '<path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h18"/>',
      'icon-compass': '<circle cx="12" cy="12" r="9.5"/><path d="M12 2.5v2"/><path d="M12 19.5v2"/><path d="M2.5 12h2"/><path d="M19.5 12h2"/><polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5"/>',
      'icon-undo': '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
      'icon-redo': '<polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>',
    },
    blueprint: {
      'icon-menu': '<rect x="3" y="5" width="18" height="2"/><rect x="3" y="11" width="18" height="2"/><rect x="3" y="17" width="18" height="2"/>',
      'icon-compass': '<rect x="3" y="3" width="18" height="18"/><polygon points="16 8 14 14 8 16 10 10 16 8"/>',
      'icon-undo': '<polyline points="8 7 3 12 8 17"/><line x1="3" y1="12" x2="21" y2="12"/>',
      'icon-redo': '<polyline points="16 7 21 12 16 17"/><line x1="3" y1="12" x2="21" y2="12"/>',
    },
    flightdeck: {
      'icon-menu': '<path d="M3 5h18M3 12h14M3 19h18"/>',
      'icon-compass': '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5 5-2z"/>',
      'icon-undo': '<path d="M5.5 9.5L9 6M5.5 9.5L9 13M5.5 9.5H15a4.5 4.5 0 0 1 0 9h-3"/>',
      'icon-redo': '<path d="M18.5 9.5L15 6M18.5 9.5L15 13M18.5 9.5H9a4.5 4.5 0 0 0 0 9h3"/>',
    },
  };

  let _current = 'deepspace';
  try {
    const saved = localStorage.getItem(LS_THEME);
    if (saved && THEMES[saved]) _current = saved;
  } catch (_) {}

  function _applyIconPack(id) {
    const t = THEMES[id] || THEMES.legacy;
    const root = document.documentElement;
    root.style.setProperty('--icon-sw', String(t.strokeWidth));
    root.style.setProperty('--icon-cap', t.linecap);
    root.style.setProperty('--icon-join', t.linejoin);

    const map = PACK_VARIANTS[id] || PACK_VARIANTS.legacy;
    for (const [symId, inner] of Object.entries(map)) {
      const sym = document.getElementById(symId);
      if (sym) sym.innerHTML = inner;
    }
  }

  function apply(id) {
    if (!THEMES[id]) id = 'legacy';
    _current = id;
    document.documentElement.setAttribute('data-ui-theme', id);
    try { localStorage.setItem(LS_THEME, id); } catch (_) {}
    _applyIconPack(id);
    _syncButtons();
  }

  function _syncButtons() {
    document.querySelectorAll('.ui-theme-card').forEach(btn => {
      const on = btn.dataset.uitheme === _current;
      btn.classList.toggle('active', on);
    });
  }

  function init() {
    apply(_current);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    THEMES,
    get() { return _current; },
    set(id) {
      apply(id);
      if (typeof SFX !== 'undefined') SFX.select();
    },
    sync: _syncButtons,
  };
})();

function setUiTheme(id) { UIThemes.set(id); }

// ═════════════════════════════════════════════════════════════════════════════
// PC / TABLET / MOBILE SIDEBAR DOCK (RIGHT ↔ BOTTOM) + PERSISTENT DRAG RESIZE
// ═════════════════════════════════════════════════════════════════════════════
const SidebarDock = (() => {
  const LS_MODE = 'sfs_sidebar_dock'; // 'right' | 'bottom'
  const LS_W    = 'sfs_sidebar_w';    // desktop right-dock width
  const LS_H    = 'sfs_sidebar_h';    // desktop bottom-dock height
  const LS_MH   = 'sfs_sidebar_mh';   // mobile bottom-sheet height

  const MIN_DESKTOP_W = 180;
  const COLLAPSE_W    = 110;
  const MIN_BOTTOM_H  = 84;
  const COLLAPSE_H    = 62;

  let _mode    = 'right';
  let _customW = 360;
  let _customH = 310;
  let _mobileH = null; // null = default CSS (45vh) until user drags
  let _dragging = false;

  try {
    const m = localStorage.getItem(LS_MODE);
    if (m === 'bottom' || m === 'right') _mode = m;
    const sw = parseInt(localStorage.getItem(LS_W), 10);
    if (Number.isFinite(sw) && sw >= MIN_DESKTOP_W && sw <= 1400) _customW = sw;
    const sh = parseInt(localStorage.getItem(LS_H), 10);
    if (Number.isFinite(sh) && sh >= MIN_BOTTOM_H && sh <= 1400) _customH = sh;
    const smh = parseInt(localStorage.getItem(LS_MH), 10);
    if (Number.isFinite(smh) && smh >= MIN_BOTTOM_H && smh <= 1400) _mobileH = smh;
  } catch (_) {}

  function _isDesktopOrTablet() {
    return window.innerWidth >= 768;
  }

  function _maxBottomH() {
    const chrome = _isDesktopOrTablet() ? 84 : 104; // leave topbar + statusbar clear
    return Math.max(MIN_BOTTOM_H + 40, window.innerHeight - chrome);
  }

  function _maxRightW() {
    return Math.max(MIN_DESKTOP_W + 40, Math.round(window.innerWidth * 0.78));
  }

  function _applyLayout(skipViewportResize) {
    const sb = document.getElementById('sidebar');
    if (!sb) return;
    const isDesk = _isDesktopOrTablet();
    const useBottom = isDesk && _mode === 'bottom';
    sb.classList.toggle('sb-dock-bottom', useBottom);
    document.body.classList.toggle('sb-is-bottom', useBottom);

    if (isDesk) {
      if (useBottom) {
        const clampedH = Math.max(MIN_BOTTOM_H, Math.min(_maxBottomH(), _customH));
        sb.style.width = '';
        sb.style.height = clampedH + 'px';
      } else {
        const clampedW = Math.max(MIN_DESKTOP_W, Math.min(_maxRightW(), _customW));
        sb.style.height = '';
        sb.style.width = clampedW + 'px';
      }
    } else {
      // Mobile bottom sheet: keep exact user-dragged height instead of snapping back!
      sb.style.width = '';
      if (_mobileH !== null) {
        const clampedMH = Math.max(MIN_BOTTOM_H, Math.min(_maxBottomH(), _mobileH));
        sb.style.height = clampedMH + 'px';
      } else {
        sb.style.height = '';
      }
    }

    // Sync statusbar & toggle button icon/tooltip
    const st = document.getElementById('statusbar');
    if (st) {
      if (isDesk && !useBottom && sb.classList.contains('open')) {
        const appliedW = Math.max(MIN_DESKTOP_W, Math.min(_maxRightW(), _customW));
        st.style.right = appliedW + 'px';
      } else {
        st.style.right = '0px';
      }
    }

    const dockBtn = document.getElementById('sb-dock-toggle');
    if (dockBtn) {
      dockBtn.title = useBottom ? 'Dock sidebar to Right' : 'Dock sidebar to Bottom (PC/Tablet)';
      dockBtn.classList.toggle('active', useBottom);
    }
    const sel = document.getElementById('opt-sidebar-dock');
    if (sel) sel.value = _mode;

    if (!skipViewportResize && typeof resizeViewport === 'function') resizeViewport();
  }

  function setMode(mode) {
    _mode = (mode === 'bottom') ? 'bottom' : 'right';
    try { localStorage.setItem(LS_MODE, _mode); } catch (_) {}
    _applyLayout();
    if (typeof SFX !== 'undefined') SFX.select();
  }

  function toggleMode() {
    setMode(_mode === 'bottom' ? 'right' : 'bottom');
  }

  function _bindDragHandle() {
    const handle = document.getElementById('sb-resize-handle');
    const sb = document.getElementById('sidebar');
    if (!handle || !sb || handle._bound) return;
    handle._bound = true;

    let startX = 0, startY = 0, startW = 0, startH = 0;
    let lastW = 0, lastH = 0, moved = false;

    const onMove = (e) => {
      if (!_dragging) return;
      if (e.cancelable) e.preventDefault();
      const pt = e.touches ? e.touches[0] : e;
      if (!pt) return;
      moved = true;
      const isBottom = sb.classList.contains('sb-dock-bottom') || !_isDesktopOrTablet();
      if (isBottom) {
        const dy = startY - pt.clientY;
        const nextH = Math.max(36, Math.min(_maxBottomH(), Math.round(startH + dy)));
        lastH = nextH;
        sb.style.height = nextH + 'px';
        sb.classList.toggle('sb-collapsing', nextH < COLLAPSE_H);
      } else {
        const dx = startX - pt.clientX;
        const nextW = Math.max(70, Math.min(_maxRightW(), Math.round(startW + dx)));
        lastW = nextW;
        sb.style.width = nextW + 'px';
        const st = document.getElementById('statusbar');
        if (st && sb.classList.contains('open')) st.style.right = nextW + 'px';
        sb.classList.toggle('sb-collapsing', nextW < COLLAPSE_W);
      }
    };

    const onEnd = () => {
      if (!_dragging) return;
      _dragging = false;
      sb.classList.remove('sb-resizing');
      const isDesk = _isDesktopOrTablet();
      const isBottom = sb.classList.contains('sb-dock-bottom') || !isDesk;

      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);

      if (!moved) {
        sb.classList.remove('sb-collapsing');
        return;
      }

      if (isBottom) {
        const finalH = lastH || Math.round(sb.getBoundingClientRect().height);
        sb.classList.remove('sb-collapsing');
        if (finalH < COLLAPSE_H) {
          // Collapse sidebar cleanly, but keep the user's last non-collapsed height for next open
          if (typeof closeSidebar === 'function') closeSidebar();
          _applyLayout(true);
        } else {
          const clampedH = Math.max(MIN_BOTTOM_H, Math.min(_maxBottomH(), finalH));
          if (isDesk) {
            _customH = clampedH;
            try { localStorage.setItem(LS_H, String(_customH)); } catch (_) {}
          } else {
            _mobileH = clampedH;
            try { localStorage.setItem(LS_MH, String(_mobileH)); } catch (_) {}
          }
          sb.style.height = clampedH + 'px';
          _applyLayout();
        }
      } else {
        const finalW = lastW || Math.round(sb.getBoundingClientRect().width);
        sb.classList.remove('sb-collapsing');
        if (finalW < COLLAPSE_W) {
          if (typeof closeSidebar === 'function') closeSidebar();
          _applyLayout(true);
        } else {
          const clampedW = Math.max(MIN_DESKTOP_W, Math.min(_maxRightW(), finalW));
          _customW = clampedW;
          try { localStorage.setItem(LS_W, String(_customW)); } catch (_) {}
          sb.style.width = clampedW + 'px';
          _applyLayout();
        }
      }
    };

    const onStart = (e) => {
      if (e.cancelable) e.preventDefault();
      const pt = e.touches ? e.touches[0] : e;
      if (!pt) return;
      const rect = sb.getBoundingClientRect();
      _dragging = true;
      moved = false;
      startX = pt.clientX;
      startY = pt.clientY;
      startW = rect.width;
      startH = rect.height;
      lastW = Math.round(rect.width);
      lastH = Math.round(rect.height);
      sb.classList.add('sb-resizing');
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onEnd);
      window.addEventListener('touchmove', onMove, { passive: false });
      window.addEventListener('touchend', onEnd);
      window.addEventListener('touchcancel', onEnd);
    };

    handle.addEventListener('mousedown', onStart);
    handle.addEventListener('touchstart', onStart, { passive: false });
  }

  function init() {
    _bindDragHandle();
    _applyLayout(true);
    let _lastWinW = window.innerWidth;
    window.addEventListener('resize', () => {
      if (_dragging) return;
      // Avoid layout jitter on mobile address-bar show/hide unless width or extreme height changed
      const curW = window.innerWidth;
      if (curW < 768 && curW === _lastWinW) {
        _applyLayout(true);
        return;
      }
      _lastWinW = curW;
      _applyLayout();
    });
    // Re-sync layout whenever sidebar opens/closes
    const sb = document.getElementById('sidebar');
    if (sb) {
      new MutationObserver(() => {
        if (!_dragging) _applyLayout(true);
      }).observe(sb, { attributes: true, attributeFilter: ['class'] });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    getMode() { return _mode; },
    setMode,
    toggleMode,
    apply: _applyLayout,
  };
})();
