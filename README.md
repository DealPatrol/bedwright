# Bedwright

Phone-friendly workshop job card for Acmer laser engravers and Autodesk Ember 3D printer.

## Laser (Acmer)
- Design library with monograms, keychains, signs, patterns, icons, holiday, personal
- Material presets with recommended power/speed
- **Real GRBL G-code path generation** for monograms (circles, arcs, wreaths, simple letter outlines, keychains, signs, mountains, snowflakes). Custom initial/text supported.
- Generates .gcode you can send via LaserGRBL or LightBurn

## 3D Print (Ember)
Ember is a DLP resin printer that expects sliced .tar.gz (PNG layer stack + settings JSON) via Print Studio or emberprinter.com.

This app gives a simple job card planner. For actual printing tonight:
1. Prepare or download an STL
2. Slice in Autodesk Print Studio or upload to emberprinter.com if your machine is paired online
3. Or build a PNG stack + settings JSON and package as .tar.gz for USB


## Usage
Open index.html on your phone (Safari works). Pick design/material, enter optional initial, generate file, transfer as needed.

Always test on scrap. Wear appropriate safety gear for lasers. Follow Ember resin safety rules.

**Note:** Paths are centered ~35,35 mm for the small Acmer S1 work area. Adjust origin/offset in your sender if needed. Letter outlines are simplified stick/block style for common initials.

## Live app
https://bedwright.vercel.app

## 3D Print: Ender 3 / Ender 3 Pro
The 3D Print tab has a printer choice: Ember (resin, unchanged) and Ender 3 / Ender 3 Pro (filament, 220 x 220 x 250 mm, 0.4 mm nozzle, Bowden, PLA, glass bed).
Ender mode shows PLA job cards (downloadable .txt), links to each model's Printables files page for the STL, an "Open in slicer" link to Kiri:Moto, a browser generator for flat name-keychain G-code, and Android printing help (microSD + USB-C card reader, or Octo4a over USB OTG).

## Laser: send over USB (experimental)
An experimental GRBL sender uses Web Serial, or WebUSB with a CH340 driver when Web Serial is missing. It needs a USB OTG data cable and has not been tested on real hardware.

Design thumbnails are generated from each design's own toolpath and served from img/.

## Higher quality files

- **Laser:** Quality (default) and Fast presets. Quality uses finer arc and Bezier segmentation (about 0.01 mm tolerance; Fast about 0.06 mm). Names and text are drawn from real DejaVu Sans Bold outlines instead of block letters. "Fill closed shapes with hatch lines" engraves the inside of closed shapes (0.1 mm line spacing in Quality, at least 0.2 mm in Fast). Output stays GRBL for the Acmer S1: G21, G90, M4 dynamic power, S0-S1000, M5 between paths.
- **Ender name keychain:** Fine (0.12 mm layers), Standard (0.2 mm, default) and Draft (0.28 mm). Letter outlines are smoother (text mask at 30 px/mm plus outline perimeters). Start script is the stock Ender 3 start with purge lines and no G29/M420, so it is safe without auto bed leveling. 200 C nozzle, 60 C bed, 5 mm Bowden retraction.

## My files (import)

- **Laser:** import SVG (converted to vector engrave G-code, with fill, width, power, speed, line spacing and passes), PNG/JPG (raster engrave in grayscale or Floyd-Steinberg dither, with width, DPI, invert, power and speed), or a ready .gcode/.nc file.
- **Ender:** import .gcode to save and download for the microSD card, OR import any binary/ASCII `.stl` to preview in 3D, orient/scale, slice directly in the browser (Web Worker + vendored ClipperLib 6.4.2), inspect layer-by-layer toolpaths, and download/save ready-to-print Ender 3 `.gcode`.
- Saved files stay on the device (IndexedDB), with rename and delete. Laser files can be downloaded or used with the experimental Send to laser panel.
- SVG `<text>` and embedded images are skipped; convert text to paths first.

## Built-in Ender 3 STL Slicer

- Runs 100% locally on the phone in a Web Worker using vendored ClipperLib 6.4.2 (Boost Software License 1.0).
- Supports binary and ASCII STL files with auto-centering on the 220x220 mm bed (Z = 0), interactive 3D orbit preview, 90-degree X/Y/Z rotation, Lay flat, Scale %, and mm<->inches quick fix.
- Presets: Fine (0.12 mm), Standard (0.20 mm), Draft (0.28 mm); Infill 15/20/40/100%; Walls 2/3/4; Skirt/Brim/None; default 200 C nozzle / 60 C glass bed, 5 mm Bowden retraction, no G29/M420.
- Shows estimated print time, filament length/weight, layer count, overhang warnings (>50 deg), and a layer-by-layer toolpath preview slider.

## Install, offline and sharing

- Add to home screen: `manifest.webmanifest` plus icons in `img/` (192, 512, maskable 512, Apple 180).
- Offline: `sw.js` caches the app on the first visit. It is network-first, so online visits always get the newest files.
- Links can open a tab directly: `/#laser`, `/#print`, `/#ender`, `/#ember`, `/#files`. In Print the address shows the printer, so a copied link keeps it. The last tab used is remembered.
- SEO: title, description, canonical, Open Graph/Twitter card (`img/og-image.png`, 1200x630), JSON-LD `WebApplication`, `robots.txt`, `sitemap.xml`. All point at https://bedwright.vercel.app; change them if a custom domain is added.

## One tap (iPhone and Android)

- **Laser:** tapping a design makes its GRBL G-code right away (Download .gcode / Save to My files). On Android or desktop Chrome, if the laser is already connected over USB, the tap asks the safety check (goggles, ventilation) and then sends the job; a Stop bar stays at the bottom of the screen while it is sent. If no laser is connected, the file is prepared and the page says the laser is not connected. Connecting still needs the browser's USB device picker.
- **iPhone / iPad:** browsing, previews, laser G-code, STL slicing and saving files work in Safari. iPhone browsers cannot use Web Serial or WebUSB, so the laser cannot be started from the page; the Send to laser panels say so. Download uses the share sheet so the file can be saved to Files.
- **Ender 3:** "Ready to print" designs are original Bedwright models built in the browser as STL (one-tap.js, inlined earcut triangulation, ISC) and sliced automatically by the built-in slicer. The Printables models are not bundled because their licenses could not be confirmed, so tapping one says the STL still has to be downloaded from the model page. Prints go on the microSD card and are started on the Ender's screen.
- An iPhone help card explains saving to Files and copying to the microSD card with a card reader.
