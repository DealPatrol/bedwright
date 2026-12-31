#!/usr/bin/env node
'use strict';
/* Renders img/builds/<family>.webp from the real model geometry in js/bw-build-library.js.
   Run after changing a build: node scripts/render-builds.js   (needs python3 with Pillow for WebP) */
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const root = path.join(__dirname, '..'), L = require('../js/bw-build-library.js');
const W = 300, H = 210, S = 3, out = path.join(root, 'img/builds');
const color = { 'Gridfinity': [80, 200, 255], 'Bento boxes': [255, 176, 92], 'Vases & planters': [96, 224, 170], 'Desk & tech': [130, 160, 255], 'Workshop': [255, 206, 90], 'Home': [110, 214, 220], 'Games & hobby': [200, 140, 255], 'Gifts & holidays': [255, 130, 165], 'Cutters': [255, 150, 110], 'Printer tests': [175, 195, 220] };
// Models that print on their side are shown standing up, the way they are used.
const upright = new Set(['phone-stand', 'tablet-stand', 'under-desk-hook', 'cable-clip', 'bookend', 'door-wedge', 'wall-hook', 's-hook', 'rail-hook', 'drawer-divider', 'photo-frame', 'snowflake', 'bauble', 'tree-ornament', 'keychain-shape', 'earring', 'tube-squeezer', 'plant-label']);
const flip = new Set(['funnel', 'gem']);
function render(f) {
  const pick = f.models[Math.floor((f.models.length - 1) / 2)], w = W * S, h = H * S;
  let t = pick.mesh().tris;
  if (upright.has(f.id)) t = t.map(q => q.map(([x, y, z]) => [x, -z, y]));
  if (flip.has(f.id)) t = t.map(q => q.map(([x, y, z]) => [x, -y, -z]));
  const az = (upright.has(f.id) ? -28 : -32) * Math.PI / 180, el = (upright.has(f.id) ? 18 : 38) * Math.PI / 180;
  const pr = ([x, y, z]) => { const a = x * Math.cos(az) - y * Math.sin(az), b = x * Math.sin(az) + y * Math.cos(az); return [a, z * Math.cos(el) + b * Math.sin(el), b * Math.cos(el) - z * Math.sin(el)]; };
  const P = t.map(q => q.map(pr)); let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
  P.forEach(q => q.forEach(p => { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); }));
  const s = Math.min(w * .84 / (b - a), h * .84 / (d - c)), ox = w / 2 - s * (a + b) / 2, oy = h / 2 + s * (c + d) / 2;
  const zb = new Float32Array(w * h).fill(1e9), px = Buffer.alloc(w * h * 4), col = color[f.category];
  P.forEach(q => {
    const [A, B, C] = q.map(p => [ox + s * p[0], oy - s * p[1], p[2]]);
    const u = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]], v = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(...n) || 1; n = n.map(k => k / l); if (n[2] > 0) n = n.map(k => -k);
    const lit = Math.max(0, n[0] * -.45 + n[1] * .72 + n[2] * -.53), sh = .24 + .82 * lit;
    const den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]); if (Math.abs(den) < 1e-9) return;
    const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), x1 = Math.min(w - 1, Math.ceil(Math.max(A[0], B[0], C[0]))), y0 = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), y1 = Math.min(h - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / den, j = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / den, k = 1 - i - j;
      if (i < -1e-6 || j < -1e-6 || k < -1e-6) continue;
      const z = i * A[2] + j * B[2] + k * C[2], o = y * w + x; if (z >= zb[o]) continue; zb[o] = z;
      for (let m = 0; m < 3; m++) px[o * 4 + m] = Math.min(255, col[m] * sh + 18 * lit); px[o * 4 + 3] = 255;
    }
  });
  const tmp = path.join(out, f.id + '.rgba'); fs.writeFileSync(tmp, px);
}
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
L.families.forEach(render);
const r = spawnSync('python3', ['-c', `
import sys,glob,os
from PIL import Image
for p in glob.glob(sys.argv[1]+'/*.rgba'):
    Image.frombytes('RGBA',(${W * S},${H * S}),open(p,'rb').read()).resize((${W},${H}),Image.LANCZOS).save(p[:-5]+'.webp',quality=78,method=6)
    os.remove(p)
`, out], { stdio: 'inherit' });
process.exit(r.status);
