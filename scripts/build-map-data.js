#!/usr/bin/env node
/* Builds the small data files the premium map generators use.
 * node scripts/build-map-data.js --us-atlas DIR --topojson DIR --celestial DIR
 *  - us-atlas (ISC, US Census boundaries) -> data/us-states.json
 *  - d3-celestial data (BSD-3, Olaf Frohn; stars from XHIP, lines from IAU) -> data/sky.json
 */
'use strict';
const fs = require('fs');
const path = require('path');
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const out = path.join(__dirname, '..', 'data');
fs.mkdirSync(out, { recursive: true });

function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let best = -1, bd = 0;
    const ax = pts[s][0], ay = pts[s][1], bx = pts[e][0], by = pts[e][1];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1e-12;
    for (let i = s + 1; i < e; i++) {
      let t = ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / L; t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(pts[i][0] - ax - t * dx, pts[i][1] - ay - t * dy);
      if (d > bd) { bd = d; best = i; }
    }
    if (bd > tol && best > 0) { keep[best] = 1; stack.push([s, best], [best, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const r4 = n => Math.round(n * 1e4) / 1e4;

if (args['us-atlas'] && args.topojson) {
  const topo = require(path.join(path.resolve(args.topojson), 'dist', 'topojson-client.js'));
  const atlas = JSON.parse(fs.readFileSync(path.join(args['us-atlas'], 'states-10m.json'), 'utf8'));
  const fc = topo.feature(atlas, atlas.objects.states);
  const states = fc.features.map(f => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const rings = [];
    polys.forEach(poly => {
      const ring = poly[0];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      ring.forEach(p => { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); });
      const span = Math.max(maxX - minX, maxY - minY);
      if (span < 0.08) return; // tiny islets
      const s = simplify(ring, 0.004).map(p => [r4(p[0]), r4(p[1])]);
      if (s.length >= 4) rings.push(s);
    });
    return { name: f.properties.name, id: f.id, rings };
  }).filter(s => s.rings.length).sort((a, b) => a.name.localeCompare(b.name));
  fs.writeFileSync(path.join(out, 'us-states.json'), JSON.stringify({
    source: 'us-atlas 3.0.1 (ISC licence, Mike Bostock), from US Census Bureau cartographic boundaries',
    states
  }));
  console.log('states', states.length);
}

if (args.celestial) {
  const stars = JSON.parse(fs.readFileSync(path.join(args.celestial, 'stars.6.json'), 'utf8'));
  const lines = JSON.parse(fs.readFileSync(path.join(args.celestial, 'constellations.lines.json'), 'utf8'));
  const names = JSON.parse(fs.readFileSync(path.join(args.celestial, 'constellations.json'), 'utf8'));
  const r2 = n => Math.round(n * 100) / 100;
  const s = stars.features.filter(f => f.properties.mag <= 5.8).map(f => {
    let ra = f.geometry.coordinates[0]; if (ra < 0) ra += 360;
    return [r2(ra), r2(f.geometry.coordinates[1]), r2(f.properties.mag)];
  });
  const l = [];
  lines.features.forEach(f => f.geometry.coordinates.forEach(seg => l.push(seg.map(p => [r2(p[0] < 0 ? p[0] + 360 : p[0]), r2(p[1])]))));
  const n = names.features.filter(f => (f.properties.rank || '3') <= '2').map(f => [f.properties.name || f.id, r2(f.geometry.coordinates[0] < 0 ? f.geometry.coordinates[0] + 360 : f.geometry.coordinates[0]), r2(f.geometry.coordinates[1])]);
  fs.writeFileSync(path.join(out, 'sky.json'), JSON.stringify({
    source: 'd3-celestial 0.7.35 data (BSD-3-Clause, Olaf Frohn). Stars: XHIP (Anderson & Francis 2012). Lines: IAU.',
    stars: s, lines: l, names: n
  }));
  console.log('stars', s.length, 'lines', l.length, 'names', n.length);
}
