#!/bin/sh
# Copies the web app into www/ for the iPhone build (Capacitor). Server functions stay on the website.
set -e
cd "$(dirname "$0")/.."
rm -rf www
mkdir www
for f in index.html manifest.webmanifest favicon.png robots.txt sw.js one-tap.js stl-slicer-ui.js stl-slicer-worker.js; do cp "$f" www/; done
for d in css js img fonts profiles data designs demo vendor privacy terms 3d-terrain-map 3d-city-map star-map photo-to-3d-print; do cp -R "$d" www/; done
echo "www/ is ready. Next: npx cap sync ios"
