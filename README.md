# Bedwright

Phone-friendly workshop tool for common lasers and 3D printers. Free, no sign-up, files stay on the device.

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
- Five original Ready to print models, name-keychain generator, Ember resin job cards.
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
- Deep links: `/#laser`, `/#print`, `/#generators`, `/#ender`, `/#ember`, `/#files`.

Always test on scrap. Wear laser safety gear. Follow printer safety rules.
