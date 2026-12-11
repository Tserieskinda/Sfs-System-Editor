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
// PC / TABLET SIDEBAR DOCK (RIGHT ↔ BOTTOM) + DRAG-TO-RESIZE / COLLAPSE
// ═════════════════════════════════════════════════════════════════════════════
const SidebarDock = (() => {
  const LS_MODE = 'sfs_sidebar_dock'; // 'right' | 'bottom'
  const LS_W    = 'sfs_sidebar_w';
  const LS_H    = 'sfs_sidebar_h';

  let _mode = 'right';
  let _customW = 360;
  let _customH = 310;
  let _dragging = false;

  try {
    const m = localStorage.getItem(LS_MODE);
    if (m === 'bottom' || m === 'right') _mode = m;
    const sw = parseInt(localStorage.getItem(LS_W), 10);
    if (sw >= 260 && sw <= 720) _customW = sw;
    const sh = parseInt(localStorage.getItem(LS_H), 10);
    if (sh >= 130 && sh <= 680) _customH = sh;
  } catch (_) {}

  function _isDesktopOrTablet() {
    return window.innerWidth >= 768;
  }

  function _applyLayout() {
    const sb = document.getElementById('sidebar');
    if (!sb) return;
    const useBottom = _isDesktopOrTablet() && _mode === 'bottom';
    sb.classList.toggle('sb-dock-bottom', useBottom);
    document.body.classList.toggle('sb-is-bottom', useBottom);

    if (_isDesktopOrTablet()) {
      if (useBottom) {
        sb.style.width = '';
        sb.style.height = _customH + 'px';
      } else {
        sb.style.height = '';
        sb.style.width = _customW + 'px';
      }
    } else {
      sb.style.width = '';
      sb.style.height = '';
    }

    // Sync statusbar & toggle button icon/tooltip
    const st = document.getElementById('statusbar');
    if (st) {
      if (_isDesktopOrTablet() && !useBottom && sb.classList.contains('open')) {
        st.style.right = _customW + 'px';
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

    if (typeof resizeViewport === 'function') resizeViewport();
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

    const onMove = (e) => {
      if (!_dragging) return;
      const pt = e.touches ? e.touches[0] : e;
      const isBottom = sb.classList.contains('sb-dock-bottom') || !_isDesktopOrTablet();
      if (isBottom) {
        const dy = startY - pt.clientY;
        const maxH = Math.round(window.innerHeight * 0.84);
        const nextH = Math.max(48, Math.min(maxH, startH + dy));
        sb.style.height = nextH + 'px';
        sb.classList.toggle('sb-collapsing', nextH < 105);
      } else {
        const dx = startX - pt.clientX;
        const maxW = Math.round(window.innerWidth * 0.65);
        const nextW = Math.max(80, Math.min(maxW, startW + dx));
        sb.style.width = nextW + 'px';
        sb.classList.toggle('sb-collapsing', nextW < 150);
      }
    };

    const onEnd = () => {
      if (!_dragging) return;
      _dragging = false;
      sb.classList.remove('sb-resizing');
      const isBottom = sb.classList.contains('sb-dock-bottom') || !_isDesktopOrTablet();
      const rect = sb.getBoundingClientRect();

      if (isBottom) {
        if (rect.height < 105) {
          sb.classList.remove('sb-collapsing');
          sb.style.height = '';
          if (typeof closeSidebar === 'function') closeSidebar();
        } else {
          sb.classList.remove('sb-collapsing');
          if (_isDesktopOrTablet()) {
            _customH = Math.round(rect.height);
            try { localStorage.setItem(LS_H, String(_customH)); } catch (_) {}
          }
          _applyLayout();
        }
      } else {
        if (rect.width < 150) {
          sb.classList.remove('sb-collapsing');
          sb.style.width = '';
          if (typeof closeSidebar === 'function') closeSidebar();
        } else {
          sb.classList.remove('sb-collapsing');
          _customW = Math.max(260, Math.round(rect.width));
          try { localStorage.setItem(LS_W, String(_customW)); } catch (_) {}
          _applyLayout();
        }
      }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
    };

    const onStart = (e) => {
      e.preventDefault();
      const pt = e.touches ? e.touches[0] : e;
      const rect = sb.getBoundingClientRect();
      _dragging = true;
      startX = pt.clientX;
      startY = pt.clientY;
      startW = rect.width;
      startH = rect.height;
      sb.classList.add('sb-resizing');
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onEnd);
      window.addEventListener('touchmove', onMove, { passive: false });
      window.addEventListener('touchend', onEnd);
    };

    handle.addEventListener('mousedown', onStart);
    handle.addEventListener('touchstart', onStart, { passive: false });
  }

  function init() {
    _bindDragHandle();
    _applyLayout();
    window.addEventListener('resize', _applyLayout);
    // Re-sync layout whenever sidebar opens/closes
    const sb = document.getElementById('sidebar');
    if (sb) {
      new MutationObserver(() => {
        if (!_dragging) _applyLayout();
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
