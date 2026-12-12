// Help Modal Handler — v6.0
// Displays the complete v6.0 tutorial (synced with README.md) using crisp SVG icons.

function _helpHeading(iconId, title){
  return `<div class="help-sec-h"><svg class="icon" style="width:14px;height:14px;vertical-align:-2px;margin-right:6px;color:var(--sky2)"><use href="#icon-${iconId}"></use></svg><strong>${title}</strong></div>`;
}

const HELP_CONTENT = `
<div class="help-doc">
  <div class="help-hero-line">
    <svg class="icon" style="width:18px;height:18px;vertical-align:-3px;margin-right:6px;color:var(--sky2)"><use href="#icon-globe"></use></svg>
    <strong>SFS SYSTEM EDITOR — v6.0 GUIDE</strong>
  </div>
  <p class="help-p">A browser-based planetary system editor for Spaceflight Simulator with live orbital &amp; terrain rendering, heightmap tools, procedural generation, texture creators, real-time WebRTC multiplayer, and featured community packs.</p>

  ${_helpHeading('rocket', 'QUICK START')}
  <ul class="help-ul">
    <li><strong>New System</strong> — Start from scratch with a central star or planet preset.</li>
    <li><strong>Open System</strong> — Import any zipped SFS planet pack (<code>.zip</code>) to explore or edit.</li>
    <li><strong>Featured Systems</strong> — Open or import curated community systems with one tap.</li>
    <li><strong>Resume Autosave</strong> — Live autosave keeps your system, assets, settings, and camera in browser storage.</li>
    <li><strong>Offline Use</strong> — Host the repo locally (Python <code>http.server</code> on PC or Simple HTTP on Android) and load the Textures + Presets ZIP via <em>Load Assets</em>.</li>
  </ul>

  ${_helpHeading('menu', 'LEFT SYSTEM MENU &amp; NAVIGATION')}
  <ul class="help-ul">
    <li>Tap the <strong>three-line menu button</strong> (top-left) for <strong>Save System</strong>, <strong>Export System</strong>, <strong>Assets</strong>, <strong>System Settings</strong>, <strong>Multiplayer (MP)</strong>, and <strong>Back to Main Menu</strong>.</li>
    <li><strong>Back-Button Protection</strong> — Pressing Back on mobile or closing the tab shows a confirmation prompt so you never lose unsaved progress.</li>
    <li><strong>Undo &amp; Redo</strong> — Use the topbar buttons or press <code>Ctrl+Z</code> / <code>Ctrl+Y</code> (<code>Ctrl+Shift+Z</code>).</li>
    <li><strong>Viewport</strong> — Drag to pan, pinch/scroll to zoom, click a body to edit, double-click to zoom in.</li>
    <li><strong>PC Shortcuts</strong> — <code>WASD</code> pan · <code>B</code> add body · <code>R</code> replace · <code>Z</code> zoom-to-fit · <code>Delete</code> remove · <code>Ctrl+S</code> save · <code>Esc</code> close drawers/modals.</li>
  </ul>

  ${_helpHeading('wrench', 'BODY SIDEBAR &amp; PC/TABLET DOCKING')}
  <ul class="help-ul">
    <li>Select any body to edit <strong>BASE</strong>, <strong>ORBIT</strong>, <strong>ATMO</strong>, <strong>TERRAIN</strong>, <strong>VISUALS</strong>, <strong>LANDMARKS</strong>, and <strong>TAGS</strong>. All fields update live without needing Enter.</li>
    <li><strong>Name Generator</strong> — Tap the dice icon for random names, or toggle <strong>SCI</strong> for realistic IAU / catalog scientific designations (e.g. <em>Kepler-442 b</em>, <em>Gliese 667 Cc</em>).</li>
    <li><strong>Resizable Edge &amp; Bottom Dock</strong> — Drag the sidebar's resize handle to adjust width/height or collapse it. On PC/tablet, use the dock toggle (sidebar header or App Settings) to switch between <strong>Right</strong> and multi-column <strong>Bottom</strong> dock.</li>
  </ul>

  ${_helpHeading('mountain', 'TERRAIN, SURFACE ROCKS &amp; ENVIRONMENTS')}
  <ul class="help-ul">
    <li>Toggle <strong>LAND</strong> in the topbar to preview live heightmaps, oceans, SFS-accurate flat-zone transition ramps, and close-up <strong>surface rocks</strong>.</li>
    <li>Open the <strong>Environment (Globe)</strong> dropdown to toggle SOI circles, Atmosphere, Water, Fog, Post-Processing, Clouds, Front Clouds, Surface Texture, <strong>Surface Rocks</strong>, and <strong>Edge Shading</strong> (SFS limb darkening).</li>
    <li><strong>Accurate Depth Mode (Parallax Planets)</strong> — Enabled by default to visualize high-<code>positionZ</code> SFS parallax planets; toggle via <code>accurateDepth(false)</code> in the browser console.</li>
  </ul>

  ${_helpHeading('compass', 'ASTRO LAB &amp; PRACTICAL TOOLS')}
  <ul class="help-ul">
    <li><strong>Landing &amp; Base Site Finder</strong> — Scans a planet's heightmap (excluding water) to rank the flattest sites, jump directly to them, or drop a FlatZone launch pad with one click.</li>
    <li><strong>Orbital Delta-v Calculator</strong> — Computes real Hohmann &amp; Oberth transfer Δv between any two bodies across moon/planet/star trees, including atmospheric ascent &amp; round-trip options.</li>
    <li><strong>Deepest Point &amp; Highest Peak</strong> — Finds the lowest trench, lowest dry land, and highest summit on a body and marks them on the surface.</li>
    <li><strong>Tools Menu (Wrench)</strong> — Drag-to-adjust orbits, High-Res surface, Distance Calculator, Distance Rings, WASD speed, Icon size, and Lock Sidebar.</li>
    <li><strong>Habitability (HZ) &amp; ProcGen (GEN)</strong> — Visualize habitable zones or procedurally generate full systems with lockable seeds.</li>
    <li><strong>Texture Creators</strong> — Generate planets, gas giants, clouds, rings, atmospheres, day/night cycles, watermasks, and polar maps from the main menu.</li>
  </ul>

  ${_helpHeading('settings', 'THEMES, ICONS &amp; BACKGROUNDS')}
  <ul class="help-ul">
    <li>Open <strong>App Settings</strong> (gear icon) to switch between <strong>5 UI Themes</strong> with open-source SVG icon packs: <em>Deep Space</em> (Phosphor), <em>Minimalist</em> (Tabler), <em>Blueprint</em> (Heroicons), <em>Flight Deck</em> (Remix), and <em>Legacy UI</em> (Lucide).</li>
    <li>Customize the <strong>UI Accent Hue</strong>, <strong>Background Color</strong>, <strong>Custom Background Image</strong>, and <strong>6 Animated Backgrounds</strong> (Stars, Nebula, Matrix, Solar Wind, Celestial Astrolabe, Meteor Shower).</li>
  </ul>

  ${_helpHeading('satellite', 'MULTIPLAYER &amp; EXPORTING')}
  <ul class="help-ul">
    <li><strong>Multiplayer (Beta)</strong> — Free peer-to-peer WebRTC co-editing via Left Menu → Multiplayer. Claim bodies to edit without conflicts.</li>
    <li><strong>Export System</strong> — Left Menu → Export System packages your SFS <code>.zip</code>. Make sure the Space Centre is assigned to a valid body in System Settings.</li>
    <li><strong>Lag Tips</strong> — Disable Post-Processing, Fog, or Surface Rocks in the Globe menu, lower the terrain resolution percentage next to LAND, or lock the sidebar while exploring close-up terrain.</li>
  </ul>
</div>
`;

function openHelpModal(){
  const modal = document.getElementById('modal-help');
  if(!modal) return;

  const helpContent = document.getElementById('help-content');
  if(helpContent && !helpContent.hasContent){
    helpContent.innerHTML = HELP_CONTENT;
    helpContent.hasContent = true;
  }

  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeHelpModal(){
  const modal = document.getElementById('modal-help');
  if(!modal) return;

  modal.classList.remove('open');
  document.body.style.overflow = '';
}

document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape'){
    const modal = document.getElementById('modal-help');
    if(modal && modal.classList.contains('open')){
      closeHelpModal();
    }
  }
});

document.addEventListener('click', (e) => {
  const modal = document.getElementById('modal-help');
  if(!modal || !modal.classList.contains('open')) return;
  if(e.target === modal){
    closeHelpModal();
  }
});
