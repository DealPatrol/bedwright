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

## Live demo
Once GitHub Pages is enabled on the `main` branch (root), open:
https://dealpatrol.github.io/bedwright/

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
