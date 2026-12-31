# Bedwright

Phone-friendly workshop tool for common lasers and 3D printers. Free local tools need no sign-up and keep files on the device. Optional cloud AI sends a chosen photo or helper message; printer-host uploads require a separate confirmation.

## Premium map prints
- **3D Terrain Map** (`/#make/terrain`): search any place or pick a US state; real elevation from AWS Terrain Tiles (USGS 3DEP, SRTM, GMTED2010 and others). Rectangle, circle, hexagon, heart or the state's own outline. Watertight STL plus a 4-colour filament swap guide.
- **City Street Map** (`/#make/city`): streets, water, parks and optional buildings from OpenStreetMap via the Overpass API (place search via Nominatim, one request per tap). Circle, square, hexagon or heart with a title plate. Multicolour 3MF (one part per colour), STL, and laser SVG/DXF. Credit "© OpenStreetMap contributors" (ODbL) on prints you sell.
- **Star Map Night Light** (`/#make/stars`): the real sky for a place, date and time (stars from d3-celestial's XHIP data, BSD-3-Clause; IAU constellation lines). Star holes for a backlit plaque or raised stars, with a message plate. STL, 3MF, SVG, DXF.
- Data files: `data/us-states.json` (us-atlas, ISC, US Census) and `data/sky.json`. Rebuild with `node scripts/build-map-data.js --us-atlas DIR --topojson DIR --celestial DIR` from the npm packages `us-atlas@3`, `topojson-client@3` and `d3-celestial@0.7.35`.
- Landing pages for search engines: `/3d-terrain-map/`, `/3d-city-map/`, `/star-map/`. Rebuild with `node scripts/build-map-pages.js` (run it after `build-designs.js`, which rewrites the sitemap).

## Design library
- **Designs** tab with 10,000+ free SVG designs in 28 categories (US states, animals, holidays, food, sports, fantasy and more), with search, a Solid / Line art filter and deep links (`/#designs/animals`, `/#design/<id>`).
- Each design can go straight to the laser workspace, the **Design to 3D Badge** generator (raised badge, magnet or cut-out), the cookie cutter + stencil generator, or download as SVG.
- Static category pages for search engines at `/designs/<category>/`, plus `/designs/credits/`.
- Sources, all from GitHub with licences that allow commercial use: game-icons/icons (CC BY 3.0, a few artists CC0; credit the artist when selling items), phosphor-icons/core, tabler/tabler-icons, microsoft/fluentui-emoji (High Contrast set) and coryetzkorn/state-svg-defs (all MIT). Brand logos and UI-only icons are left out.
- Rebuild: clone those repos, then `node scripts/build-designs.js --game-icons DIR --phosphor DIR --tabler DIR --fluent DIR --states DIR`. It rewrites `designs/` and `sitemap.xml`.

- Unified design tab: choose engraving/badges or ready 3D prints, search the original models, or visit external creator catalogs to download a licensed STL/3MF and import it. Quick engraving opt-in prepares the preview without starting hardware; art attribution follows the preview. Bambu printer selections provide an STL for Bambu Studio instead of generic G-code. External sources are [Printables](https://www.printables.com/search/models), [Thingiverse](https://www.thingiverse.com/search), [Thangs](https://thangs.com/explore), [Openclipart](https://openclipart.org/share) and [Wikimedia Commons](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia); no files are scraped or mirrored. The ready-print and Photo to 3D host uploads do not start hardware; [OctoPrint](https://docs.octoprint.org/en/main/api/files.html) and [Moonraker](https://moonraker.readthedocs.io/en/stable/external_api/file_manager/) use explicit upload-only flags. Physical-machine compatibility still needs on-device validation.

## Laser
- **My Laser** picker with JSON profiles for Acmer S1 / P1 / P2, Ortur Laser Master, Atomstack, Sculpfun, Longer Ray5, xTool D1 / D1 Pro, Creality Falcon, Generic GRBL / grblHAL / FluidNC, and CO2 / Ruida export-only.
- Custom work area, wattage, S-max and M3/M4, saved in localStorage.
- 23 ready designs, SVG import, PNG/JPG/WEBP raster engraving, Quality/Fast, hatch fill.
- GRBL `.gcode` / `.nc` plus **SVG** and **DXF** export with millimetre sizes and engrave/cut layers.
- Material presets keyed by material + wattage tier + engrave/cut, with a **test on scrap** note and locally saved verified presets.
- One-tap **material test grid** (power vs speed) sized to the selected laser.
- Client-side **auto-trace** and **background cleanup** (no paid API).
- Experimental USB sender (Web Serial or WebUSB CH340). Not tested on real hardware. Disabled for Ruida export-only profiles.

## 3D Print
- **My 3D Printer** picker: Ender 3 / 3 Pro / 3 V3 / K1, Prusa MK3S+ / MK4 / Mini, Bambu A1 / A1 Mini / P1S / X1C, Elegoo Neptune, Anycubic Kobra, Voron, Generic FDM.
- In-browser slicer for **STL and 3MF**. Bed size, nozzle, temps, start/end G-code and firmware flavor come from the profile.
- **Automatic supports** in the slicer: None, Touching build plate (picked automatically when overhangs are found) or Everywhere, with an overhang angle (default 50°). Supports are sparse lines (~15%) with a 0.7 mm XY gap and a one-layer Z gap, shown in purple in the layer preview, and their filament is included in the estimates.
- **Multiple models on the bed**: add more STL/3MF files, duplicate the selected model a chosen number of times, remove a model, and tap **Auto-arrange** to pack them on the bed with a 5 mm gap. All models slice together into one G-code; if they do not fit, Bedwright says so.
- **481 original ready-to-print models** (122 designs, most in several sizes): Gridfinity-compatible bins and baseplates, bento boxes, vases, planters, phone stands, hooks, battery and tool holders, game accessories, ornaments, cutters and printer tests. Pick a size, tap the picture, download. Generated on the device by `js/bw-build-library.js` and `js/bw-ready-library.js`; nothing is copied from other creators' models. After changing a build, run `node scripts/render-builds.js` to redraw `img/builds/`.
- Name-keychain generator and Ember resin job cards.
- **Generators** hub: keychain/nameplate, QR plaque, cable tags, organizer box, cookie cutter/stencil, and photo lithophane. Each builder is client-side and can download STL (plus SVG/DXF where it applies) or send the file straight into the slicer or laser workspace.

## Live app
https://bedwright.vercel.app

## Tests
```
node tests/run.js
```

## Install, offline and sharing
- Add to home screen via `manifest.webmanifest`.
- Offline: `sw.js` caches the app after the first visit (network first).
- **Photo to 3D Print** (3D Print tab, FDM printer, `/#photo-print`): pick a photo and Bedwright builds a relief plaque (flat base, darker details raised) or a backlit lithophane as a watertight STL, previews it, and slices it with the built-in slicer. Download .gcode or .stl, or save to My files.
- Deep links: `/#designs`, `/#laser`, `/#print`, `/#generators`, `/#ender`, `/#ember`, `/#files`.

Always test on scrap. Wear laser safety gear. Follow printer safety rules.
