#!/usr/bin/env node
'use strict';
// Builds the demo model used by Photo to 3D when the AI service is not switched on:
// a snowman (OBJ, Y up like AI generators) with a 3-colour texture. Run: node scripts/build-demo-model.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const out = path.join(__dirname, '..', 'demo');
fs.mkdirSync(out, { recursive: true });

function radius(z) {
  const sph = (cz, r) => { const d = z - cz; return d * d <= r * r ? Math.sqrt(r * r - d * d) : 0; };
  let r = Math.max(sph(20, 20), sph(47, 14), sph(68, 10));
  if (z >= 77 && z <= 79.5) r = Math.max(r, 13);
  if (z >= 79.5 && z <= 95) r = Math.max(r, 7.5);
  return r;
}
const prof = [];
for (let z = 0; z <= 95.0001; z += 1) prof.push([radius(z), z]);
prof[0][0] = 0;
prof.push([0, 95]);
const SEG = 64;
const v = [], vt = [], f = [];
prof.forEach(([r, z]) => {
  for (let i = 0; i < SEG; i++) { const a = i / SEG * Math.PI * 2; v.push([r * Math.cos(a), z, -r * Math.sin(a)]); }
  for (let i = 0; i <= SEG; i++) vt.push([i / SEG, z / 95]);
});
for (let k = 0; k + 1 < prof.length; k++) {
  for (let i = 0; i < SEG; i++) {
    const a = k * SEG + i, b = k * SEG + (i + 1) % SEG, c = (k + 1) * SEG + (i + 1) % SEG, d = (k + 1) * SEG + i;
    const ta = k * (SEG + 1) + i, tb = ta + 1, tc = (k + 1) * (SEG + 1) + i + 1, td = (k + 1) * (SEG + 1) + i;
    // counter-clockwise seen from outside with Y up
    f.push([[a, ta], [b, tb], [c, tc]], [[a, ta], [c, tc], [d, td]]);
  }
}
let obj = '# Bedwright demo snowman\nmtllib snowman.mtl\n';
obj += v.map(p => 'v ' + p.map(n => +n.toFixed(3)).join(' ')).join('\n') + '\n';
obj += vt.map(p => 'vt ' + p.map(n => +n.toFixed(4)).join(' ')).join('\n') + '\n';
obj += f.map(t => 'f ' + t.map(q => (q[0] + 1) + '/' + (q[1] + 1)).join(' ')).join('\n') + '\n';
fs.writeFileSync(path.join(out, 'snowman.obj'), obj);

// texture: row 0 is the top of the model
const W = 8, H = 256;
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  const z = (1 - y / (H - 1)) * 95;
  let c = [244, 246, 251];
  if (z >= 57 && z <= 61) c = [214, 40, 40];
  if (z >= 76.5) c = [29, 29, 31];
  raw[y * (W * 3 + 1)] = 0;
  for (let x = 0; x < W; x++) raw.set(c, y * (W * 3 + 1) + 1 + x * 3);
}
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
fs.writeFileSync(path.join(out, 'snowman.png'), png);
console.log('demo/snowman.obj', v.length, 'vertices', f.length, 'triangles; demo/snowman.png');
