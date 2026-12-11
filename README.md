# SFS System Editor — v6.0 Tutorial & Guide

A browser-based planetary system editor for **Spaceflight Simulator (SFS)** with live orbital & terrain preview, heightmap tools, procedural generation, texture creators, real-time WebRTC multiplayer, and featured community systems.

---

## Quick Start

### Using Online (Auto-Updated)
1. Open [https://tserieskinda.github.io/Sfs-System-Editor/](https://tserieskinda.github.io/Sfs-System-Editor/).
2. Wait for the built-in textures & presets pack to load automatically (cached in your browser for faster loads next time).
3. Choose **New System**, **Open System**, **Featured Systems**, or **Resume Autosaved System**.
   - On slower connections, tap **Cancel** on auto-load to import a local assets ZIP manually.

### Running Offline (Optional)
1. Download the repository files (`index.html`, `style.css`, `js/`, `assets/`, `tools/`, `featured/`) and the [SFS Textures + Presets ZIP](https://github.com/Tserieskinda/Sfs-System-Editor/releases/download/v5_0/SFS.Textures.+.Presets.zip).
2. Host the extracted folder on a local HTTP server:
   - **PC:** Open Terminal in the extracted folder, run `python -m http.server 8000`, and visit `http://localhost:8000`.
   - **Android:** Use *Simple HTTP Server* or *Spck Editor*, point it to the extracted folder, start the server, and open the local URL in your browser.
   - **iOS / macOS:** Use any local static web server app pointing to the extracted folder.
3. Click **Load Assets** to import the downloaded Textures + Presets ZIP.

---

## Navigation, Menus & Controls

### Left System Menu (Hamburger Icon)
Tap the **three-line menu button** at the top-left of the editor to open the slide-out drawer:
- **Save System** — Force an immediate live snapshot to browser storage (`Ctrl+S`).
- **Export System** — Package and download your complete SFS `.zip` planet pack.
- **Assets** — Manage custom textures, heightmaps, and extra files.
- **System Settings** — Edit system name, author, version, space centre launch body, and import rules.
- **Multiplayer (MP)** — Host or join a peer-to-peer WebRTC co-editing room.
- **Back to Main Menu** — Return to the start screen (autosaved safely).

### Accidental Back-Button Protection
Pressing the browser or mobile **Back** button while inside the editor opens an in-app confirmation modal (plus browser reload protection) so you never lose work by accident.

### Viewport Controls & Shortcuts
- **Pan / Zoom:** Drag to pan, pinch or scroll wheel to zoom. Double-click/tap a body to zoom directly to it.
- **Undo / Redo:** Use the topbar Undo & Redo buttons or press `Ctrl+Z` / `Ctrl+Y` (`Ctrl+Shift+Z`).
- **PC Shortcuts:** `WASD` to pan camera, `B` to add body, `R` to replace body, `Z` to zoom-to-fit, `Delete` to remove selected body, `Ctrl+S` to save, `Esc` to close drawers/modals.

---

## Body Editing Sidebar & PC/Tablet Docking

Click any body in the viewport to open the editing sidebar:
- **BASE / ORBIT / ATMO / TERRAIN / VISUALS / LANDMARKS / TAGS:** Edit radius, gravity, orbital elements, atmosphere gradients & clouds, heightmap formulas, flat zones, oceans, rings, post-processing keys, and landmarks. All inputs save live as you type or switch tabs.
- **Name Generator (`Dice` + `SCI`):** Generate creative names or toggle **`SCI`** for realistic IAU / catalog scientific designations (e.g., *Kepler-442 b*, *Gliese 667 Cc*, *HD 40307 g*).
- **PC & Tablet Resizable Dock:** Drag the handle on the edge of the sidebar to resize or collapse it. On desktop/tablet, click the **Dock Right / Bottom** button in the sidebar header (or inside App Settings → Theme) to dock the sidebar along the bottom with a multi-column layout.

---

## Terrain, Surface Rocks, Edge Shading & Environments

- **LAND Mode & Resolution:** Toggle **LAND** in the topbar to render live heightmaps, water-land interaction, flat zones (with smooth SFS-accurate transition ramps), and close-up **surface rocks** that stay crisp all the way down to ground level.
- **Environment Menu (Globe Icon):** Toggle individual layers on or off: SOI Circles, Atmosphere, Water, Fog, Post-Processing, Clouds, Front Clouds, Surface Texture, **Surface Rocks**, and **Edge Shading** (SFS-accurate limb darkening & star-lit rim).
- **Accurate Depth Mode (Parallax Planets):** Open the browser developer console and run `accurateDepth(true)` (or `sfsDepth(true)`) to enable accurate Z-depth sorting for SFS `positionZ` parallax planet effects.

---

## Practical Tools & Astro Lab

### Astro Lab (Compass Icon in Topbar)
Open the **Astro Lab** modal for three mission-planning utilities:
1. **Landing & Base Site Finder** — Scans a body's heightmap (excluding oceans) to rank the flattest landing zones (`EXCELLENT` / `GOOD` / `FAIR`), lets you jump straight to the spot on the surface, or add an SFS FlatZone launch pad with one click.
2. **Orbital Delta-v Calculator** — Calculates real patched-conic Hohmann & Oberth transfer Δv between any two bodies in your system (supporting multi-level moon/star hierarchies, atmospheric ascent estimates, aerobraking notes, A↔B swap, and round-trip totals).
3. **Deepest Point & Highest Peak** — Locates the lowest trench, lowest dry terrain, and highest summit on any body and pins them on the surface viewport.

### Other Built-In Tools
- **Tools Menu (Wrench):** Drag-to-adjust orbits, High-Resolution surface toggle, WASD speed, Icon size, Distance Calculator (accurate live body-to-body distance), Distance Rings (AU/km), and Lock Sidebar toggle.
- **Habitability Visualizer (`HZ`):** Displays conservative & optimistic habitable zones around stars.
- **Procedural System Generator (`GEN`):** Build full multi-body systems from presets/archetypes with lockable seeds and scientific or fictional naming.
- **Texture Creators:** Built-in generators for planets, gas giants, clouds, rings, atmospheres, day/night cycles, watermasks, polar transforms, and texture variation.

---

## Themes, Icons & Backgrounds (App Settings)

Open **App Settings** (gear icon) to customize the editor without changing your topbar/sidebar muscle memory:
- **5 UI Themes with Free Open-Source SVG Icon Packs:**
  - *Deep Space* (Phosphor Icons)
  - *Minimalist* (Tabler Icons)
  - *Blueprint* (Heroicons)
  - *Flight Deck* (Remix Icon)
  - *Legacy UI* (Lucide Icons — original look)
- **Backgrounds & Colors:** Choose from 8 backgrounds (Twinkling Stars, Deep Nebula, Matrix, Solar Wind, Celestial Astrolabe, Meteor Shower, Solid Color, or Custom Image) plus live UI Accent Hue and Custom Background Color pickers.

---

## Live Autosave, Opening & Exporting Systems

- **Live Autosave:** Changes, assets, settings, and camera position automatically save to IndexedDB as you work (and flush when switching tabs or closing), and deleted assets are cleanly pruned.
- **Open Existing System:** Compress any SFS planet pack folder into a `.zip`, click **Open System**, and select it to explore or edit.
- **Export System:** Open the left menu → **Export System**. Always ensure the Space Centre is assigned to an existing body in **System Settings** so SFS can launch rockets.
- **Custom Presets:** Download the assets ZIP, place your planet `.txt` in `Custom Presets/Planet Data` and textures/heightmaps in their matching folders, re-zip, and load via **Load Assets**.

---

## Performance & Lag Tips

1. On weaker/mobile devices, open the **Environment (Globe)** menu and disable **Post-Processing**, **Fog**, or **Surface Rocks**.
2. Lower the terrain resolution percentage next to the **LAND** button when editing dense heightmaps.
3. Enable **Lock Sidebar** in the Tools menu while exploring heightmaps close up.
4. Try a Chromium-based browser if canvas frame rates drop.

---

## Known Limitations

- SOI circles and water-land coastlines are close approximations of SFS physics.
- Extreme black-hole mass presets (e.g., 4M solar mass) may cause floating-point orbit artifacts.
- Some custom cloud/landmark edge cases may differ slightly from in-game Unity shaders.

---

## Credits

*(Notice: The author is not responsible if anyone edits another creator's system without permission or redistributes SFS assets without authorization.)*

- **Brought Together By:** Tserieskinda (Tkinda)
- **Assets & ZIP Presets:** Hexastream / Astray Galaxy, Neverger (creator of TTS), Celestia Community
- **Beta Testers & Contributors:**
  - Krameter.Jr (Kramenter) — Initial tester
  - Hexastream — Testing, fixes, suggestions & assets
  - Cyn — Suggestions & optimization fixes
  - Mistiy — Original idea
  - Reoreyboi — Initial mobile testing
  - Cresign — Advanced suggestions
  - Akselajin — QoL suggestions & fixes
  - Razan T3 & Astray — Initial beta testers & contributors
  - Alphanomore — Later contributor
  - Del SFS — Additional help
  - Floating Fuel & SFS Forums Community — Heightmap code reference
  - Everyone on the [SFS Forums Page](https://sfsforum.com/index.php?threads/sfs-system-editor-beta.18444/) & Discord (`@tserieskinda`)!
- **Tools, Coders & Open-Source Libraries:**
  - Claude AI · Gemini AI · Google AI Studio · Tkinda
  - JSZip · PeerJS (WebRTC multiplayer)
  - **SVG Icon Packs:** Lucide (ISC) · Tabler Icons (MIT) · Phosphor Icons (MIT) · Heroicons (MIT) · Remix Icon (Apache 2.0)
