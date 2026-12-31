/* Bedwright in-browser STL / 3MF slicer Web Worker
 * Uses ClipperLib 6.4.2 (vendor/clipper.js, Boost Software License 1.0)
 * Bed size, firmware start/end G-code, nozzle and filament come from the selected printer profile.
 */
'use strict';

importScripts('vendor/clipper.js');
importScripts('js/bw-3mf.js');

let BED_X = 220;
let BED_Y = 220;
let BED_Z = 250;
let NOZZLE_D = 0.4;
let LINE_W = 0.4;
let FILAMENT_D = 1.75;
let FILAMENT_AREA = Math.PI * (FILAMENT_D / 2) * (FILAMENT_D / 2);
const PLA_DENSITY = 1.24; // g/cm^3
const SCALE = 1000; // Clipper integer scale (0.001 mm resolution)
let RETRACT_DIST = 5.0;
let RETRACT_FEED = 2700; // 45 mm/s
const TRAVEL_FEED = 7200; // 120 mm/s
let PRINTER_NAME = 'Creality Ender 3';
let START_GCODE = null;
let END_GCODE = null;

function applyPrinterOpt(opt) {
  opt = opt || {};
  BED_X = Math.max(50, +opt.bedX || 220);
  BED_Y = Math.max(50, +opt.bedY || 220);
  BED_Z = Math.max(50, +opt.bedZ || 250);
  NOZZLE_D = Math.max(0.1, +opt.nozzle || 0.4);
  LINE_W = NOZZLE_D;
  FILAMENT_D = Math.max(1, +opt.filament || 1.75);
  FILAMENT_AREA = Math.PI * (FILAMENT_D / 2) * (FILAMENT_D / 2);
  RETRACT_DIST = Math.max(0, opt.retract == null ? 5 : +opt.retract);
  RETRACT_FEED = Math.max(600, Math.round((+opt.retractSpeed || 45) * 60));
  PRINTER_NAME = opt.printerName || 'printer';
  START_GCODE = Array.isArray(opt.startGcode) ? opt.startGcode : null;
  END_GCODE = Array.isArray(opt.endGcode) ? opt.endGcode : null;
}

const PRESETS = {
  fine:     { layerH: 0.12, firstH: 0.20, topBottom: 6, printFeed: 2400, outerFeed: 1800, firstFeed: 1200, label: 'Fine' },
  standard: { layerH: 0.20, firstH: 0.20, topBottom: 4, printFeed: 3000, outerFeed: 2100, firstFeed: 1200, label: 'Standard' },
  draft:    { layerH: 0.28, firstH: 0.24, topBottom: 3, printFeed: 3300, outerFeed: 2400, firstFeed: 1200, label: 'Draft' }
};

// ---------------- STL Parsing (Binary + ASCII) ----------------

function parseStlBuffer(buf) {
  const byteLen = buf.byteLength;
  if (byteLen < 15) throw new Error('File is too small to be an STL.');

  const dv = new DataView(buf);
  let isBinary = false;
  if (byteLen >= 84) {
    const triCount = dv.getUint32(80, true);
    if (triCount > 0 && 84 + triCount * 50 === byteLen) {
      isBinary = true;
    }
  }

  if (isBinary) {
    const triCount = dv.getUint32(80, true);
    const verts = new Float32Array(triCount * 9);
    let out = 0;
    for (let i = 0; i < triCount; i++) {
      const off = 84 + i * 50 + 12; // skip 12-byte normal
      const x0 = dv.getFloat32(off, true),      y0 = dv.getFloat32(off + 4, true),  z0 = dv.getFloat32(off + 8, true);
      const x1 = dv.getFloat32(off + 12, true), y1 = dv.getFloat32(off + 16, true), z1 = dv.getFloat32(off + 20, true);
      const x2 = dv.getFloat32(off + 24, true), y2 = dv.getFloat32(off + 28, true), z2 = dv.getFloat32(off + 32, true);
      if (isFinite(x0) && isFinite(y0) && isFinite(z0) &&
          isFinite(x1) && isFinite(y1) && isFinite(z1) &&
          isFinite(x2) && isFinite(y2) && isFinite(z2)) {
        verts[out++] = x0; verts[out++] = y0; verts[out++] = z0;
        verts[out++] = x1; verts[out++] = y1; verts[out++] = z1;
        verts[out++] = x2; verts[out++] = y2; verts[out++] = z2;
      }
    }
    return { verts: out === verts.length ? verts : verts.subarray(0, out), format: 'binary', triCount: out / 9 };
  }

  // ASCII STL parser
  const text = new TextDecoder('utf-8').decode(buf);
  const re = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
  const nums = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    nums.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
  }
  const triCount = Math.floor(nums.length / 9);
  if (triCount === 0) throw new Error('No triangles found in STL file.');
  const verts = new Float32Array(triCount * 9);
  for (let i = 0; i < triCount * 9; i++) verts[i] = nums[i];
  return { verts, format: 'ascii', triCount };
}

async function parseMeshBuffer(buf) {
  if (self.BW3MF && BW3MF.is3mfBuffer(buf)) {
    try {
      return await BW3MF.parse3mf(buf);
    } catch (e) {
      throw new Error(e && e.message ? e.message : 'This 3MF file could not be read.');
    }
  }
  return parseStlBuffer(buf);
}

// ---------------- Transform, Auto-Center & Overhang Analysis ----------------

function transformMesh(rawVerts, opt, place) {
  const scale = Math.max(0.001, (opt.scalePct || 100) / 100);
  const rx = ((opt.rotX || 0) * Math.PI) / 180;
  const ry = ((opt.rotY || 0) * Math.PI) / 180;
  const rz = ((opt.rotZ || 0) * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  const n = rawVerts.length;
  const out = new Float32Array(n);
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < n; i += 3) {
    let x = rawVerts[i] * scale;
    let y = rawVerts[i + 1] * scale;
    let z = rawVerts[i + 2] * scale;
    // Rotate X
    let y1 = y * cx - z * sx, z1 = y * sx + z * cx; y = y1; z = z1;
    // Rotate Y
    let x1 = x * cy + z * sy; z1 = -x * sy + z * cy; x = x1; z = z1;
    // Rotate Z
    x1 = x * cz - y * sz; y1 = x * sz + y * cz; x = x1; y = y1;

    out[i] = x; out[i + 1] = y; out[i + 2] = z;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  // Center on 220x220 bed, drop lowest Z to 0.0
  // place (multi-model layout) gives the wanted bounding-box minimum; otherwise center on the bed
  const dx = place ? place.minX - minX : BED_X / 2 - (minX + maxX) / 2;
  const dy = place ? place.minY - minY : BED_Y / 2 - (minY + maxY) / 2;
  const dz = -minZ;

  for (let i = 0; i < n; i += 3) {
    out[i] += dx;
    out[i + 1] += dy;
    out[i + 2] += dz;
  }

  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;

  // Overhang analysis
  let totalArea = 0;
  let overhangArea = 0;
  for (let i = 0; i < n; i += 9) {
    const ax = out[i],     ay = out[i + 1], az = out[i + 2];
    const bx = out[i + 3], by = out[i + 4], bz = out[i + 5];
    const cx2 = out[i + 6], cy2 = out[i + 7], cz2 = out[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx2 - ax, vy = cy2 - ay, vz = cz2 - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const mag = Math.hypot(nx, ny, nz);
    if (mag < 1e-9) continue;
    const area = 0.5 * mag;
    totalArea += area;
    const nzn = nz / mag;
    const triMinZ = Math.min(az, bz, cz2);
    // Downward-facing surface steeper than ~50 deg overhang and lifted off bed
    if (nzn < -Math.cos(overhangAngleRad(opt)) && triMinZ > 0.35) {
      overhangArea += area;
    }
  }

  const outOfBounds = sizeX > BED_X + 0.01 || sizeY > BED_Y + 0.01 || sizeZ > BED_Z + 0.01;
  return {
    verts: out,
    triCount: n / 9,
    sizeX, sizeY, sizeZ,
    minX: minX + dx, maxX: maxX + dx,
    minY: minY + dy, maxY: maxY + dy,
    minZ: 0, maxZ: sizeZ,
    outOfBounds,
    overhangArea,
    overhangPct: totalArea > 0 ? (overhangArea / totalArea) * 100 : 0
  };
}

function measurePlacedMesh(verts, opt) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < verts.length; i += 3) {
    const x = verts[i], y = verts[i + 1], z = verts[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  let totalArea = 0, overhangArea = 0;
  const cosA = Math.cos(overhangAngleRad(opt));
  for (let i = 0; i < verts.length; i += 9) {
    const ax = verts[i], ay = verts[i + 1], az = verts[i + 2];
    const bx = verts[i + 3], by = verts[i + 4], bz = verts[i + 5];
    const cx2 = verts[i + 6], cy2 = verts[i + 7], cz2 = verts[i + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx2 - ax, vy = cy2 - ay, vz = cz2 - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mag = Math.hypot(nx, ny, nz);
    if (mag < 1e-9) continue;
    totalArea += 0.5 * mag;
    if (nz / mag < -cosA && Math.min(az, bz, cz2) > 0.35) overhangArea += 0.5 * mag;
  }
  const sizeX = maxX - minX, sizeY = maxY - minY, sizeZ = maxZ - minZ;
  const outOfBounds = minX < -0.01 || minY < -0.01 || maxX > BED_X + 0.01 || maxY > BED_Y + 0.01 || sizeZ > BED_Z + 0.01;
  return {
    verts, triCount: verts.length / 9,
    sizeX, sizeY, sizeZ, minX, maxX, minY, maxY, minZ, maxZ,
    outOfBounds, overhangArea,
    overhangPct: totalArea > 0 ? (overhangArea / totalArea) * 100 : 0
  };
}

function overhangAngleRad(opt) {
  const a = Math.max(10, Math.min(85, +(opt && opt.supportAngle) || 50));
  return a * Math.PI / 180;
}

// ---------------- Clipper Geometry Helpers ----------------

function offsetPolys(polys, deltaMm) {
  if (!polys || !polys.length) return [];
  const co = new ClipperLib.ClipperOffset(2.0, 25);
  co.AddPaths(polys, ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const res = new ClipperLib.Paths();
  co.Execute(res, Math.round(deltaMm * SCALE));
  return ClipperLib.Clipper.CleanPolygons(res, 15);
}

function boolPolys(subj, clip, clipType) {
  if (!subj || !subj.length) return [];
  if ((!clip || !clip.length) && clipType === ClipperLib.ClipType.ctDifference) return subj;
  if ((!clip || !clip.length) && clipType === ClipperLib.ClipType.ctIntersection) return [];
  const cpr = new ClipperLib.Clipper();
  cpr.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
  if (clip && clip.length) cpr.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  const res = new ClipperLib.Paths();
  cpr.Execute(clipType, res, ClipperLib.PolyFillType.pftEvenOdd, ClipperLib.PolyFillType.pftEvenOdd);
  return ClipperLib.Clipper.CleanPolygons(res, 15);
}

function unionPolys(a, b) {
  const all = [];
  if (a && a.length) for (let i = 0; i < a.length; i++) all.push(a[i]);
  if (b && b.length) for (let i = 0; i < b.length; i++) all.push(b[i]);
  if (!all.length) return [];
  const cpr = new ClipperLib.Clipper();
  cpr.AddPaths(all, ClipperLib.PolyType.ptSubject, true);
  const res = new ClipperLib.Paths();
  cpr.Execute(ClipperLib.ClipType.ctUnion, res, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return ClipperLib.Clipper.CleanPolygons(res, 15);
}

// ---------------- Triangle-Plane Slicing & Contour Stitching ----------------

function sliceLayerTriangles(verts, triIndices, z) {
  const segs = [];
  const eps = 1e-5;
  for (let k = 0; k < triIndices.length; k++) {
    const i = triIndices[k] * 9;
    let x0 = verts[i],     y0 = verts[i + 1], z0 = verts[i + 2];
    let x1 = verts[i + 3], y1 = verts[i + 4], z1 = verts[i + 5];
    let x2 = verts[i + 6], y2 = verts[i + 7], z2 = verts[i + 8];
    if (z0 === z) z0 += eps;
    if (z1 === z) z1 += eps;
    if (z2 === z) z2 += eps;

    const a0 = z0 > z, a1 = z1 > z, a2 = z2 > z;
    if ((a0 && a1 && a2) || (!a0 && !a1 && !a2)) continue;

    const pts = [];
    if (a0 !== a1) { const t = (z - z0) / (z1 - z0); pts.push(x0 + t * (x1 - x0), y0 + t * (y1 - y0)); }
    if (a1 !== a2) { const t = (z - z1) / (z2 - z1); pts.push(x1 + t * (x2 - x1), y1 + t * (y2 - y1)); }
    if (a2 !== a0) { const t = (z - z2) / (z0 - z2); pts.push(x2 + t * (x0 - x2), y2 + t * (y0 - y2)); }
    if (pts.length === 4) {
      if (Math.hypot(pts[2] - pts[0], pts[3] - pts[1]) > 1e-5) {
        segs.push([pts[0], pts[1], pts[2], pts[3]]);
      }
    }
  }
  return segs;
}

function stitchSegmentsToPolys(segs) {
  if (!segs.length) return [];
  const keyOf = (x, y) => Math.round(x * 1000) + ',' + Math.round(y * 1000);
  const adj = new Map();
  const addAdj = (k, idx) => {
    let arr = adj.get(k);
    if (!arr) { arr = []; adj.set(k, arr); }
    arr.push(idx);
  };
  for (let i = 0; i < segs.length; i++) {
    addAdj(keyOf(segs[i][0], segs[i][1]), i);
    addAdj(keyOf(segs[i][2], segs[i][3]), i);
  }

  const used = new Uint8Array(segs.length);
  const chains = [];

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const chain = [[segs[i][0], segs[i][1]], [segs[i][2], segs[i][3]]];

    // Extend forward
    while (true) {
      const tip = chain[chain.length - 1];
      const list = adj.get(keyOf(tip[0], tip[1]));
      let nextIdx = -1;
      if (list) {
        for (let j = 0; j < list.length; j++) {
          if (!used[list[j]]) { nextIdx = list[j]; break; }
        }
      }
      if (nextIdx === -1) break;
      used[nextIdx] = 1;
      const s = segs[nextIdx];
      const d0 = Math.hypot(s[0] - tip[0], s[1] - tip[1]);
      const d1 = Math.hypot(s[2] - tip[0], s[3] - tip[1]);
      if (d0 <= d1) chain.push([s[2], s[3]]);
      else chain.push([s[0], s[1]]);
    }

    // Extend backward if not yet closed
    while (true) {
      const head = chain[0];
      const tip = chain[chain.length - 1];
      if (chain.length > 2 && Math.hypot(head[0] - tip[0], head[1] - tip[1]) < 0.002) break;
      const list = adj.get(keyOf(head[0], head[1]));
      let prevIdx = -1;
      if (list) {
        for (let j = 0; j < list.length; j++) {
          if (!used[list[j]]) { prevIdx = list[j]; break; }
        }
      }
      if (prevIdx === -1) break;
      used[prevIdx] = 1;
      const s = segs[prevIdx];
      const d0 = Math.hypot(s[0] - head[0], s[1] - head[1]);
      const d1 = Math.hypot(s[2] - head[0], s[3] - head[1]);
      if (d0 <= d1) chain.unshift([s[2], s[3]]);
      else chain.unshift([s[0], s[1]]);
    }

    chains.push(chain);
  }

  // Merge any open chains whose endpoints are within 0.15 mm (tolerant of slightly non-watertight STLs)
  const closed = [];
  const open = [];
  for (const ch of chains) {
    const a = ch[0], b = ch[ch.length - 1];
    if (ch.length >= 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05) {
      ch.pop();
      if (ch.length >= 3) closed.push(ch);
    } else {
      open.push(ch);
    }
  }

  let merged = true;
  while (merged && open.length > 1) {
    merged = false;
    for (let i = 0; i < open.length && !merged; i++) {
      const ci = open[i];
      const tip = ci[ci.length - 1];
      let bestJ = -1, bestRev = false, bestD = 0.2;
      for (let j = 0; j < open.length; j++) {
        if (i === j) continue;
        const cj = open[j];
        const dStart = Math.hypot(tip[0] - cj[0][0], tip[1] - cj[0][1]);
        if (dStart < bestD) { bestD = dStart; bestJ = j; bestRev = false; }
        const dEnd = Math.hypot(tip[0] - cj[cj.length - 1][0], tip[1] - cj[cj.length - 1][1]);
        if (dEnd < bestD) { bestD = dEnd; bestJ = j; bestRev = true; }
      }
      if (bestJ !== -1) {
        const cj = open.splice(bestJ, 1)[0];
        if (bestRev) cj.reverse();
        for (let k = 1; k < cj.length; k++) ci.push(cj[k]);
        merged = true;
      }
    }
  }
  for (const ch of open) {
    if (ch.length >= 3 && Math.hypot(ch[0][0] - ch[ch.length - 1][0], ch[0][1] - ch[ch.length - 1][1]) < 0.5) {
      closed.push(ch);
    }
  }

  if (!closed.length) return [];
  const rawPaths = closed.map(ch => ch.map(p => ({ X: Math.round(p[0] * SCALE), Y: Math.round(p[1] * SCALE) })));
  const simp = ClipperLib.Clipper.SimplifyPolygons(rawPaths, ClipperLib.PolyFillType.pftEvenOdd);
  return ClipperLib.Clipper.CleanPolygons(simp, 15);
}

// ---------------- Rotated Scanline Hatching (Solid Skins & Infill) ----------------

function hatchPolys(polys, spacingMm, angleDeg) {
  if (!polys || !polys.length || spacingMm <= 0) return [];
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(-rad), s = Math.sin(-rad);
  const rc = Math.cos(rad), rs = Math.sin(rad);

  const rotPolys = [];
  let minY = Infinity, maxY = -Infinity;
  for (let p = 0; p < polys.length; p++) {
    const poly = polys[p];
    if (poly.length < 3) continue;
    const rp = new Array(poly.length);
    for (let i = 0; i < poly.length; i++) {
      const x = poly[i].X / SCALE;
      const y = poly[i].Y / SCALE;
      const rx = x * c - y * s;
      const ry = x * s + y * c;
      rp[i] = [rx, ry];
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }
    rotPolys.push(rp);
  }
  if (!rotPolys.length || !isFinite(minY)) return [];

  const lines = [];
  const yStart = Math.floor(minY / spacingMm) * spacingMm + spacingMm * 0.5;
  let flip = false;

  for (let y = yStart; y <= maxY; y += spacingMm) {
    const xs = [];
    for (let p = 0; p < rotPolys.length; p++) {
      const rp = rotPolys[p];
      const len = rp.length;
      for (let i = 0, j = len - 1; i < len; j = i++) {
        const y0 = rp[j][1], y1 = rp[i][1];
        if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
          const t = (y - y0) / (y1 - y0);
          xs.push(rp[j][0] + t * (rp[i][0] - rp[j][0]));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    const rowSegs = [];
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = xs[k], x1 = xs[k + 1];
      if (x1 - x0 < 0.15) continue;
      const ax = x0 * rc - y * rs, ay = x0 * rs + y * rc;
      const bx = x1 * rc - y * rs, by = x1 * rs + y * rc;
      rowSegs.push([ax, ay, bx, by]);
    }
    if (!rowSegs.length) continue;
    if (flip) {
      rowSegs.reverse();
      for (let k = 0; k < rowSegs.length; k++) {
        const seg = rowSegs[k];
        lines.push([seg[2], seg[3], seg[0], seg[1]]);
      }
    } else {
      for (let k = 0; k < rowSegs.length; k++) lines.push(rowSegs[k]);
    }
    flip = !flip;
  }
  return lines;
}

// ---------------- Travel Ordering Helpers ----------------

function orderLoops(polys, startX, startY) {
  if (!polys || !polys.length) return [];
  // Skip empty paths: an empty loop has no start point and used to crash slicing on some relief meshes.
  const rem = polys.filter(p => p && p.length).map(p => p.map(pt => [pt.X / SCALE, pt.Y / SCALE]));
  const ordered = [];
  let cx = startX, cy = startY;
  while (rem.length) {
    let bestI = 0, bestV = 0, bestD = Infinity;
    for (let i = 0; i < rem.length; i++) {
      const loop = rem[i];
      for (let v = 0; v < loop.length; v++) {
        const d = (loop[v][0] - cx) ** 2 + (loop[v][1] - cy) ** 2;
        if (d < bestD) { bestD = d; bestI = i; bestV = v; }
      }
    }
    const loop = rem.splice(bestI, 1)[0];
    const rot = loop.slice(bestV).concat(loop.slice(0, bestV));
    ordered.push(rot);
    cx = rot[0][0]; cy = rot[0][1];
  }
  return ordered;
}

function clampLoopToBed(loop) {
  for (let i = 0; i < loop.length; i++) {
    if (loop[i][0] < 1.0 || loop[i][0] > BED_X - 1.0 || loop[i][1] < 1.0 || loop[i][1] > BED_Y - 1.0) {
      return false;
    }
  }
  return true;
}


// ---------------- Automatic Supports ----------------
// Supports: 'none' | 'buildplate' (only columns that reach the build plate) | 'everywhere'.
// Overhangs: layer region minus the layer below grown by the horizontal step a slope at the
// overhang angle makes in one layer (layerH / tan(angle)), at least 0.2 mm.

function polyAreaMm2(polys) {
  let a = 0;
  for (let i = 0; i < polys.length; i++) a += ClipperLib.Clipper.Area(polys[i]);
  return Math.abs(a) / (SCALE * SCALE);
}

function dropTinyPolys(polys, minMm2) {
  return (polys || []).filter(p => p.length >= 3 && Math.abs(ClipperLib.Clipper.Area(p)) / (SCALE * SCALE) >= minMm2);
}

function buildSupports(slicePolys, layers, preset, mode, angleDeg) {
  const n = slicePolys.length;
  const support = new Array(n).fill(null).map(() => []);
  const overhangs = new Array(n).fill(null).map(() => []);
  const ang = Math.max(10, Math.min(85, angleDeg || 50)) * Math.PI / 180;
  const XY_GAP = 0.7;
  let overhangArea = 0;
  for (let l = 1; l < n; l++) {
    const cur = slicePolys[l];
    if (!cur || !cur.length) continue;
    const below = slicePolys[l - 1] || [];
    const step = Math.max(0.2, layers[l].h / Math.tan(ang));
    const grown = below.length ? offsetPolys(below, step) : [];
    const ov = dropTinyPolys(boolPolys(cur, grown, ClipperLib.ClipType.ctDifference), 0.3);
    overhangs[l] = ov;
    overhangArea += polyAreaMm2(ov);
  }
  if (mode === 'none') return { support, overhangArea, hasOverhang: overhangArea >= 4 };

  // Keep supports away from the model sideways (XY gap) on every layer.
  const keepOut = slicePolys.map(p => (p && p.length) ? offsetPolys(p, XY_GAP) : []);
  // Z gap of one layer under the overhang: the layer directly below an overhang stays empty,
  // support starts on the layer two below it and carries straight down.
  let carry = [];
  for (let l = n - 1; l >= 0; l--) {
    const seedLayer = l + 2;
    if (seedLayer < n && overhangs[seedLayer].length) carry = unionPolys(carry, overhangs[seedLayer]);
    if (carry.length && keepOut[l].length) carry = boolPolys(carry, keepOut[l], ClipperLib.ClipType.ctDifference);
    carry = dropTinyPolys(carry, 0.4);
    support[l] = carry;
  }
  // Leave a one-layer gap above model surfaces that a support column lands on.
  for (let l = 1; l < n; l++) {
    if (support[l].length && keepOut[l - 1].length) {
      support[l] = dropTinyPolys(boolPolys(support[l], keepOut[l - 1], ClipperLib.ClipType.ctDifference), 0.4);
    }
  }
  if (mode === 'buildplate') {
    // Keep only support that connects straight down to the build plate through support below.
    let prev = support[0];
    for (let l = 1; l < n; l++) {
      if (!support[l].length) { prev = []; continue; }
      const reach = prev.length ? offsetPolys(prev, 0.3) : [];
      support[l] = reach.length ? dropTinyPolys(boolPolys(support[l], reach, ClipperLib.ClipType.ctIntersection), 0.4) : [];
      prev = support[l];
    }
  }
  return { support, overhangArea, hasOverhang: overhangArea >= 4 };
}

// ---------------- Bed Packing (auto-arrange) ----------------
// Shelf packing of 2D bounding boxes with a gap, kept inside the bed with a margin for the skirt.

function packBoxes(items, bedX, bedY, gap, margin) {
  gap = gap == null ? 5 : gap;
  margin = margin == null ? 6 : margin;
  const usableW = bedX - 2 * margin, usableH = bedY - 2 * margin;
  const order = items.map((it, i) => ({ i, w: it.w, h: it.h }))
    .sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || (b.w * b.h) - (a.w * a.h));
  const placed = new Array(items.length);
  let x = 0, y = 0, rowH = 0, usedW = 0;
  for (const it of order) {
    if (it.w > usableW + 1e-6 || it.h > usableH + 1e-6) {
      return { ok: false, placed: [], reason: 'A model is ' + it.w.toFixed(1) + ' × ' + it.h.toFixed(1) + ' mm, too big for the ' + bedX + ' × ' + bedY + ' mm bed.' };
    }
    if (x > 0 && x + it.w > usableW + 1e-6) {
      x = 0;
      y += rowH + gap;
      rowH = 0;
    }
    if (y + it.h > usableH + 1e-6) {
      return { ok: false, placed: [], reason: items.length + ' models do not fit on the ' + bedX + ' × ' + bedY + ' mm bed with a ' + gap + ' mm gap. Remove a model or scale them down.' };
    }
    placed[it.i] = { minX: x, minY: y, w: it.w, h: it.h };
    x += it.w + gap;
    usedW = Math.max(usedW, x - gap);
    rowH = Math.max(rowH, it.h);
  }
  const usedH = y + rowH;
  const offX = (bedX - usedW) / 2, offY = (bedY - usedH) / 2;
  placed.forEach(p => { if (p) { p.minX += offX; p.minY += offY; } });
  return { ok: true, placed, usedW, usedH };
}

// ---------------- Main Slicing Pipeline ----------------

function sliceModel(rawVerts, opt) {
  const preset = PRESETS[opt.quality] || PRESETS.standard;
  const walls = Math.max(1, Math.min(6, Math.round(opt.walls || 2)));
  const infillPct = Math.max(0, Math.min(100, Math.round(opt.infill == null ? 20 : opt.infill)));
  const adhesion = opt.adhesion || 'skirt'; // 'skirt' | 'brim' | 'none'
  const nozzleTemp = Math.max(170, Math.min(250, Math.round(opt.nozzleTemp || 200)));
  const bedTemp = Math.max(0, Math.min(90, Math.round(opt.bedTemp == null ? 60 : opt.bedTemp)));
  const modelName = (opt.name || 'model').replace(/[^\w\- ]+/g, '');

  applyPrinterOpt(opt);
  self.postMessage({ type: 'progress', pct: 3, stage: 'Positioning model on ' + BED_X + '×' + BED_Y + ' bed…' });
  // Multi-model jobs arrive already transformed and arranged on the bed.
  const mesh = opt.preplaced ? measurePlacedMesh(rawVerts, opt) : transformMesh(rawVerts, opt);
  if (mesh.sizeZ < 0.05) throw new Error('Model height is less than 0.05 mm.');
  if (mesh.outOfBounds) {
    throw new Error(
      'Model (' + mesh.sizeX.toFixed(1) + ' × ' + mesh.sizeY.toFixed(1) + ' × ' + mesh.sizeZ.toFixed(1) +
      ' mm) exceeds the ' + BED_X + ' × ' + BED_Y + ' × ' + BED_Z + ' mm build volume. Scale it down or use mm↔in before slicing.'
    );
  }

  // Build layer Z table
  const layers = [];
  let zTop = preset.firstH;
  let idx = 0;
  while (zTop - (idx === 0 ? preset.firstH : preset.layerH) * 0.5 < mesh.sizeZ) {
    const h = idx === 0 ? preset.firstH : preset.layerH;
    layers.push({ idx, zTop, h, zSlice: zTop - h * 0.5 });
    idx++;
    zTop = preset.firstH + idx * preset.layerH;
    if (idx > 3000) throw new Error('Too many layers (>3000). Check model scale.');
  }
  const totalLayers = layers.length;
  if (totalLayers === 0) throw new Error('Model produced 0 layers.');

  // Spatial Z-bucket triangles into layers
  self.postMessage({ type: 'progress', pct: 8, stage: 'Indexing ' + mesh.triCount.toLocaleString() + ' triangles…' });
  const buckets = Array.from({ length: totalLayers }, () => []);
  const v = mesh.verts;
  for (let t = 0; t < mesh.triCount; t++) {
    const o = t * 9;
    const z0 = v[o + 2], z1 = v[o + 5], z2 = v[o + 8];
    const tMin = Math.min(z0, z1, z2);
    const tMax = Math.max(z0, z1, z2);
    let l0 = tMin <= preset.firstH ? 0 : Math.floor((tMin - preset.firstH) / preset.layerH);
    let l1 = tMax <= preset.firstH ? 0 : Math.ceil((tMax - preset.firstH) / preset.layerH) + 1;
    if (l0 < 0) l0 = 0;
    if (l1 >= totalLayers) l1 = totalLayers - 1;
    for (let l = l0; l <= l1; l++) {
      if (tMin <= layers[l].zSlice && tMax >= layers[l].zSlice) {
        buckets[l].push(t);
      }
    }
  }

  // Pass 1: Slice all layers into clean closed polygons
  const slicePolys = new Array(totalLayers);
  for (let l = 0; l < totalLayers; l++) {
    const segs = sliceLayerTriangles(v, buckets[l], layers[l].zSlice);
    slicePolys[l] = stitchSegmentsToPolys(segs);
    if (l % Math.max(1, Math.floor(totalLayers / 25)) === 0) {
      self.postMessage({
        type: 'progress',
        pct: 10 + Math.round((l / totalLayers) * 35),
        stage: 'Slicing contours: layer ' + (l + 1) + ' / ' + totalLayers + '…'
      });
    }
  }

  // Supports
  const supportMode = (opt.supports === 'buildplate' || opt.supports === 'everywhere') ? opt.supports : 'none';
  const supportAngle = Math.max(10, Math.min(85, +opt.supportAngle || 50));
  self.postMessage({ type: 'progress', pct: 44, stage: supportMode === 'none' ? 'Checking overhangs…' : 'Generating supports…' });
  const sup = buildSupports(slicePolys, layers, preset, supportMode, supportAngle);
  const supportPolys = sup.support;
  const supportDensity = 0.15;

  // Pass 2: Generate walls, skins, infill, adhesion, and emit G-code
  const gcode = [
    '; Bedwright slicer — ' + PRINTER_NAME,
    '; Model: ' + modelName,
    '; Size: ' + mesh.sizeX.toFixed(1) + ' x ' + mesh.sizeY.toFixed(1) + ' x ' + mesh.sizeZ.toFixed(1) + ' mm | Layers: ' + totalLayers,
    '; Preset: ' + preset.label + ' (' + preset.layerH.toFixed(2) + ' mm, first layer ' + preset.firstH.toFixed(2) + ' mm)',
    '; Walls: ' + walls + ' | Infill: ' + infillPct + '% | Adhesion: ' + adhesion,
    '; Supports: ' + (supportMode === 'none' ? 'none' : (supportMode === 'buildplate' ? 'touching build plate' : 'everywhere') + ', overhang angle ' + supportAngle + ' deg, 15% lines, XY gap 0.7 mm, Z gap 1 layer'),
    '; Nozzle: ' + nozzleTemp + ' C | Bed: ' + bedTemp + ' C | Filament: ' + FILAMENT_D + ' mm PLA | Retraction: ' + RETRACT_DIST + ' mm'
  ].concat(START_GCODE || [
    'G21 ; millimeters',
    'G90 ; absolute positioning',
    'M82 ; absolute extrusion',
    'M106 S0 ; fan off for first layer',
    'M140 S' + bedTemp + ' ; start heating bed',
    'M104 S' + nozzleTemp + ' ; start heating nozzle',
    'M117 Homing...',
    'G28 ; home all axes while the heaters warm up',
    'G1 Z10 F3000 ; lift the nozzle off the bed while it heats',
    'M117 Heating bed...',
    'M190 S' + bedTemp + ' ; wait for bed',
    'M117 Heating nozzle...',
    'M109 S' + nozzleTemp + ' ; wait for nozzle',
    'M117 Printing...',
    'G92 E0 ; reset extruder',
    'G1 Z2.0 F3000 ; lift Z',
    'G1 X0.1 Y20.0 Z0.3 F5000 ; move to purge line start',
    'G1 X0.1 Y' + Math.max(40, BED_Y - 20).toFixed(1) + ' Z0.3 F1500 E15 ; first purge line',
    'G1 X0.4 Y' + Math.max(40, BED_Y - 20).toFixed(1) + ' Z0.3 F5000 ; step over',
    'G1 X0.4 Y20.0 Z0.3 F1500 E30 ; second purge line',
    'G92 E0 ; reset extruder for print',
    'G1 Z2.0 F3000 ; lift Z'
  ]);

  let curX = 0.4, curY = 20.0, curZ = 2.0, curE = 0.0;
  let retracted = false;
  let totalTimeSec = 180; // ~3 min heat-up + homing estimate
  const previewLayers = new Array(totalLayers);
  let supportExtruded = 0;
  let countingSupport = false;

  const f3 = n => n.toFixed(3);
  const f5 = n => n.toFixed(5);

  const travelTo = (tx, ty) => {
    const dist = Math.hypot(tx - curX, ty - curY);
    if (dist < 0.005) return;
    if (dist > 1.5 && !retracted && curE > 0) {
      gcode.push('G1 E' + f5(curE - RETRACT_DIST) + ' F' + RETRACT_FEED + ' ; retract');
      retracted = true;
      totalTimeSec += RETRACT_DIST / (RETRACT_FEED / 60);
    }
    gcode.push('G0 X' + f3(tx) + ' Y' + f3(ty) + ' F' + TRAVEL_FEED);
    totalTimeSec += dist / (TRAVEL_FEED / 60);
    curX = tx; curY = ty;
  };

  const extrudeTo = (tx, ty, feed, ePerMm) => {
    const dist = Math.hypot(tx - curX, ty - curY);
    if (dist < 0.002) return;
    if (retracted) {
      gcode.push('G1 E' + f5(curE) + ' F' + RETRACT_FEED + ' ; unretract');
      retracted = false;
      totalTimeSec += RETRACT_DIST / (RETRACT_FEED / 60);
    }
    curE += dist * ePerMm;
    if (countingSupport) supportExtruded += dist * ePerMm;
    gcode.push('G1 X' + f3(tx) + ' Y' + f3(ty) + ' E' + f5(curE) + ' F' + feed);
    totalTimeSec += dist / (feed / 60);
    curX = tx; curY = ty;
  };

  const emitLoop = (loop, feed, ePerMm, previewArr) => {
    if (loop.length < 2) return;
    travelTo(loop[0][0], loop[0][1]);
    for (let i = 1; i <= loop.length; i++) {
      const p = loop[i % loop.length];
      const px = curX, py = curY;
      extrudeTo(p[0], p[1], feed, ePerMm);
      previewArr.push(px, py, p[0], p[1]);
    }
  };

  const emitSegments = (segs, feed, ePerMm, previewArr) => {
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      travelTo(s[0], s[1]);
      extrudeTo(s[2], s[3], feed, ePerMm);
      previewArr.push(s[0], s[1], s[2], s[3]);
    }
  };

  for (let l = 0; l < totalLayers; l++) {
    const L = layers[l];
    const polys = slicePolys[l];
    const ePerMm = (LINE_W * L.h) / FILAMENT_AREA;
    const isFirst = l === 0;
    const outerFeed = isFirst ? preset.firstFeed : preset.outerFeed;
    const innerFeed = isFirst ? preset.firstFeed : preset.printFeed;

    const pOuter = [], pInner = [], pFill = [], pAdh = [], pSup = [];
    const supHere = supportPolys[l] || [];

    gcode.push(';LAYER:' + l);
    if (l === 1) gcode.push('M106 S128 ; cooling fan 50%');
    else if (l === 2) gcode.push('M106 S255 ; cooling fan 100%');

    gcode.push('G0 Z' + L.zTop.toFixed(3) + ' F600');
    totalTimeSec += Math.abs(L.zTop - curZ) / 10;
    curZ = L.zTop;

    if (polys && polys.length) {
      // Adhesion (Skirt or Brim) on Layer 0
      if (isFirst && adhesion !== 'none') {
        const baseUnion = unionPolys(polys, supHere);
        if (adhesion === 'skirt') {
          gcode.push(';TYPE:SKIRT');
          for (const d of [4.0, 4.45]) {
            const sk = orderLoops(offsetPolys(baseUnion, d), curX, curY);
            for (const loop of sk) {
              if (clampLoopToBed(loop)) emitLoop(loop, preset.firstFeed, ePerMm, pAdh);
            }
          }
        } else if (adhesion === 'brim') {
          gcode.push(';TYPE:BRIM');
          for (let b = 7; b >= 0; b--) {
            const br = orderLoops(offsetPolys(baseUnion, 0.20 + b * LINE_W), curX, curY);
            for (const loop of br) {
              if (clampLoopToBed(loop)) emitLoop(loop, preset.firstFeed, ePerMm, pAdh);
            }
          }
        }
      }

      // Walls: compute outer (0) and inner (1..walls-1)
      const wallSets = [];
      for (let w = 0; w < walls; w++) {
        const wp = offsetPolys(polys, -(LINE_W * 0.5 + w * LINE_W));
        wallSets.push(wp);
      }

      // Emit inner walls first, then outer wall
      if (walls > 1) {
        gcode.push(';TYPE:WALL-INNER');
        for (let w = walls - 1; w >= 1; w--) {
          const ordered = orderLoops(wallSets[w], curX, curY);
          for (const loop of ordered) emitLoop(loop, innerFeed, ePerMm, pInner);
        }
      }
      gcode.push(';TYPE:WALL-OUTER');
      const outerOrdered = orderLoops(wallSets[0], curX, curY);
      for (const loop of outerOrdered) emitLoop(loop, outerFeed, ePerMm, pOuter);

      // Inner region for solid skins + sparse infill
      const innerRegion = offsetPolys(polys, -(walls * LINE_W - LINE_W * 0.15));
      if (innerRegion.length) {
        const angle = (l % 2 === 0) ? 45 : -45;
        const isSolidLayer = (l < preset.topBottom) || (l >= totalLayers - preset.topBottom) || (infillPct >= 100);

        if (isSolidLayer) {
          gcode.push(';TYPE:SKIN');
          const segs = hatchPolys(innerRegion, LINE_W, angle);
          emitSegments(segs, innerFeed, ePerMm, pFill);
        } else {
          // Detect exposed bottom/top skins within topBottom layers
          const below = slicePolys[l - preset.topBottom] || [];
          const above = slicePolys[l + preset.topBottom] || [];
          const expBot = boolPolys(innerRegion, below, ClipperLib.ClipType.ctDifference);
          const expTop = boolPolys(innerRegion, above, ClipperLib.ClipType.ctDifference);
          let skinPolys = unionPolys(expBot, expTop);
          let sparsePolys = innerRegion;

          if (skinPolys.length) {
            // Slight overlap with infill so skin anchors
            const skinExp = offsetPolys(skinPolys, 0.25);
            skinPolys = boolPolys(skinExp, innerRegion, ClipperLib.ClipType.ctIntersection);
            sparsePolys = boolPolys(innerRegion, skinPolys, ClipperLib.ClipType.ctDifference);
          }

          if (skinPolys.length) {
            gcode.push(';TYPE:SKIN');
            const skinSegs = hatchPolys(skinPolys, LINE_W, angle);
            emitSegments(skinSegs, innerFeed, ePerMm, pFill);
          }
          if (infillPct > 0 && sparsePolys.length) {
            gcode.push(';TYPE:FILL');
            const spacing = LINE_W / (infillPct / 100);
            const infillSegs = hatchPolys(sparsePolys, spacing, angle);
            emitSegments(infillSegs, innerFeed, ePerMm, pFill);
          }
        }
      }
    }

    if (supHere.length) {
      gcode.push(';TYPE:SUPPORT');
      countingSupport = true;
      const supFeed = isFirst ? preset.firstFeed : preset.printFeed;
      // One outline keeps the sparse lines joined; lines at ~15% density, direction flips each layer.
      const outline = orderLoops(offsetPolys(supHere, -LINE_W * 0.5), curX, curY);
      for (const loop of outline) emitLoop(loop, supFeed, ePerMm, pSup);
      const innerSup = offsetPolys(supHere, -LINE_W);
      const spacing = LINE_W / supportDensity;
      const supSegs = hatchPolys(innerSup.length ? innerSup : supHere, spacing, (l % 2 === 0) ? 0 : 90);
      emitSegments(supSegs, supFeed, ePerMm, pSup);
      countingSupport = false;
    }

    previewLayers[l] = {
      z: L.zTop,
      outer: new Float32Array(pOuter),
      inner: new Float32Array(pInner),
      fill: new Float32Array(pFill),
      adhesion: new Float32Array(pAdh),
      support: new Float32Array(pSup)
    };

    if (l % Math.max(1, Math.floor(totalLayers / 40)) === 0) {
      self.postMessage({
        type: 'progress',
        pct: 45 + Math.round((l / totalLayers) * 52),
        stage: 'Generating toolpaths: layer ' + (l + 1) + ' / ' + totalLayers + '…'
      });
    }
  }

  (END_GCODE || [
    '; End G-code',
    'G91 ; relative positioning',
    'G1 E-' + RETRACT_DIST + ' F' + RETRACT_FEED + ' ; retract',
    'G1 Z10 F600 ; lift nozzle',
    'G90 ; absolute positioning',
    'G1 X0 Y' + Math.max(10, BED_Y - 5).toFixed(1) + ' F3000 ; present print forward',
    'M106 S0 ; fan off',
    'M104 S0 ; hotend off',
    'M140 S0 ; bed off',
    'M84 ; disable steppers'
  ]).forEach(l => gcode.push(l));

  const gcodeText = gcode.join('\n') + '\n';
  const filamentMm = curE + 30; // include purge lines
  const filamentM = filamentMm / 1000;
  const filamentCm3 = (filamentMm * FILAMENT_AREA) / 1000;
  const filamentG = filamentCm3 * PLA_DENSITY;

  self.postMessage({ type: 'progress', pct: 100, stage: 'Done!' });

  return {
    gcode: gcodeText,
    stats: {
      layers: totalLayers,
      lines: gcode.length,
      timeSec: Math.round(totalTimeSec),
      filamentM: +filamentM.toFixed(2),
      filamentG: +filamentG.toFixed(1),
      sizeX: +mesh.sizeX.toFixed(1),
      sizeY: +mesh.sizeY.toFixed(1),
      sizeZ: +mesh.sizeZ.toFixed(1),
      overhangArea: +mesh.overhangArea.toFixed(1),
      overhangPct: +mesh.overhangPct.toFixed(1),
      supports: supportMode,
      supportAngle,
      supportLayers: supportPolys.filter(p => p && p.length).length,
      supportFilamentM: +(supportExtruded / 1000).toFixed(2),
      supportFilamentG: +((supportExtruded * FILAMENT_AREA) / 1000 * PLA_DENSITY).toFixed(1),
      layerOverhangArea: +sup.overhangArea.toFixed(1),
      needsSupport: sup.hasOverhang
    },
    previewLayers
  };
}

// ---------------- Worker Message Router ----------------
// models holds every model on the bed. One model keeps the original single-model behaviour
// (auto-centered). Two or more are arranged with packBoxes.

let models = [];
let nextModelId = 1;
let selectedId = null;
let arrangeState = { ok: true, message: '' };

function modelById(id) {
  return models.find(m => m.id === id) || null;
}

function modelOpt(m, opt) {
  return Object.assign({}, opt, { scalePct: m.scalePct, rotX: m.rotX, rotY: m.rotY, rotZ: m.rotZ });
}

function syncExplicitSelection(opt) {
  if (opt.selectedModelId == null) return; // one-tap uses its single model
  if (!modelById(opt.selectedModelId)) throw new Error('The selected model is no longer on the bed.');
  selectedId = opt.selectedModelId;
}
function applyUiTransformToSelected(opt) {
  syncExplicitSelection(opt);
  const m = modelById(selectedId) || models[0];
  if (!m) return;
  if (opt.scalePct != null) m.scalePct = opt.scalePct;
  if (opt.rotX != null) m.rotX = opt.rotX;
  if (opt.rotY != null) m.rotY = opt.rotY;
  if (opt.rotZ != null) m.rotZ = opt.rotZ;
}

function boxesOverlap(a, b, gap) {
  return a.minX < b.maxX + gap && b.minX < a.maxX + gap && a.minY < b.maxY + gap && b.minY < a.maxY + gap;
}

// Lay out models. Returns combined vertices and per-model info.
function layoutModels(opt, forceArrange) {
  applyPrinterOpt(opt);
  const infos = models.map(m => {
    const mesh = transformMesh(m.rawVerts, modelOpt(m, opt));
    return { m, mesh };
  });
  arrangeState = { ok: true, message: '' };
  if (models.length > 1) {
    const needArrange = forceArrange || models.some(m => !m.placed);
    let overlap = false;
    if (!needArrange) {
      for (let i = 0; i < models.length && !overlap; i++) {
        for (let j = i + 1; j < models.length; j++) {
          const a = models[i], b = models[j];
          if (boxesOverlap(
            { minX: a.placeX, minY: a.placeY, maxX: a.placeX + infos[i].mesh.sizeX, maxY: a.placeY + infos[i].mesh.sizeY },
            { minX: b.placeX, minY: b.placeY, maxX: b.placeX + infos[j].mesh.sizeX, maxY: b.placeY + infos[j].mesh.sizeY }, 0.5)) overlap = true;
        }
      }
      const outside = models.some((m, i) => m.placeX < -0.01 || m.placeY < -0.01 || m.placeX + infos[i].mesh.sizeX > BED_X + 0.01 || m.placeY + infos[i].mesh.sizeY > BED_Y + 0.01);
      if (overlap || outside) {
        // Try to fix it automatically before complaining.
        const packed = packBoxes(infos.map(x => ({ w: x.mesh.sizeX, h: x.mesh.sizeY })), BED_X, BED_Y, 5, 6);
        if (packed.ok) {
          packed.placed.forEach((p, i) => { models[i].placeX = p.minX; models[i].placeY = p.minY; models[i].placed = true; });
        } else {
          arrangeState = { ok: false, message: packed.reason };
        }
      }
    } else {
      const packed = packBoxes(infos.map(x => ({ w: x.mesh.sizeX, h: x.mesh.sizeY })), BED_X, BED_Y, 5, 6);
      if (packed.ok) {
        packed.placed.forEach((p, i) => { models[i].placeX = p.minX; models[i].placeY = p.minY; models[i].placed = true; });
        arrangeState = { ok: true, message: 'Arranged ' + models.length + ' models on the ' + BED_X + ' × ' + BED_Y + ' mm bed with a 5 mm gap.' };
      } else {
        arrangeState = { ok: false, message: packed.reason };
        // Show them centered so the user sees the problem.
        models.forEach(m => { m.placed = false; });
      }
    }
  }

  const outInfos = [];
  let total = 0;
  const placedMeshes = infos.map((x, i) => {
    const m = x.m;
    let mesh = x.mesh;
    if (models.length > 1 && m.placed) {
      mesh = transformMesh(m.rawVerts, modelOpt(m, opt), { minX: m.placeX, minY: m.placeY });
    }
    total += mesh.verts.length;
    outInfos.push({
      id: m.id, name: m.name, format: m.format, triCount: mesh.triCount,
      sizeX: mesh.sizeX, sizeY: mesh.sizeY, sizeZ: mesh.sizeZ,
      minX: mesh.minX, maxX: mesh.maxX, minY: mesh.minY, maxY: mesh.maxY,
      scalePct: m.scalePct, rotX: m.rotX, rotY: m.rotY, rotZ: m.rotZ
    });
    return mesh;
  });
  const combined = new Float32Array(total);
  let o = 0;
  placedMeshes.forEach(mesh => { combined.set(mesh.verts, o); o += mesh.verts.length; });
  const measured = measurePlacedMesh(combined, opt);
  if (models.length > 1 && arrangeState.ok) {
    // Final check: arranged boxes must be inside the bed and not overlap.
    for (let i = 0; i < outInfos.length && arrangeState.ok; i++) {
      for (let j = i + 1; j < outInfos.length; j++) {
        if (boxesOverlap(outInfos[i], outInfos[j], 0.01)) {
          arrangeState = { ok: false, message: 'Models overlap on the bed. Tap Auto-arrange, or remove a model.' };
          break;
        }
      }
    }
  }
  return { combined, measured, infos: outInfos };
}

function layoutReply(type, opt, forceArrange) {
  const lay = layoutModels(opt, forceArrange);
  const mm = lay.measured;
  const sel = modelById(selectedId) || models[0];
  self.postMessage({
    type,
    format: sel ? sel.format : null,
    triCount: mm.triCount,
    sizeX: mm.sizeX, sizeY: mm.sizeY, sizeZ: mm.sizeZ,
    minX: mm.minX, maxX: mm.maxX, minY: mm.minY, maxY: mm.maxY,
    outOfBounds: mm.outOfBounds || !arrangeState.ok,
    overhangArea: mm.overhangArea,
    overhangPct: mm.overhangPct,
    verts: lay.combined,
    models: lay.infos,
    selectedId: sel ? sel.id : null,
    selectionEpoch: opt.selectionEpoch,
    arrangeOk: arrangeState.ok,
    arrangeMessage: arrangeState.message
  });
}

function newModel(parsed, name, opt) {
  return {
    id: nextModelId++, name: name || 'model', rawVerts: parsed.verts, format: parsed.format,
    scalePct: Math.max(1, +opt.scalePct || 100), rotX: +opt.rotX || 0, rotY: +opt.rotY || 0, rotZ: +opt.rotZ || 0,
    placeX: 0, placeY: 0, placed: false
  };
}

self.onmessage = async function(ev) {
  const msg = ev.data || {};
  const opt = msg.opt || {};
  try {
    if (msg.cmd === 'parse') {
      applyPrinterOpt(opt);
      const parsed = await parseMeshBuffer(msg.buffer);
      const m = newModel(parsed, msg.name, { scalePct: 100 });
      models = [m];
      selectedId = m.id;
      layoutReply('parsed', opt, false);
    } else if (msg.cmd === 'add') {
      if (!models.length) {
        // Same as parse when nothing is loaded.
      }
      applyPrinterOpt(opt);
      const parsed = await parseMeshBuffer(msg.buffer);
      const m = newModel(parsed, msg.name, { scalePct: 100 });
      models.push(m);
      selectedId = m.id;
      models.forEach(x => { x.placed = false; });
      layoutReply(models.length === 1 ? 'parsed' : 'transformed', opt, true);
    } else if (msg.cmd === 'duplicate') {
      syncExplicitSelection(opt);
      const src = modelById(msg.id) || modelById(selectedId) || models[0];
      if (!src) throw new Error('No model loaded.');
      const count = Math.max(1, Math.min(30, Math.round(msg.count || 1)));
      for (let k = 0; k < count; k++) {
        models.push(Object.assign({}, src, { id: nextModelId++, rawVerts: src.rawVerts, placed: false }));
      }
      models.forEach(x => { x.placed = false; });
      layoutReply('transformed', opt, true);
    } else if (msg.cmd === 'remove') {
      syncExplicitSelection(opt);
      const idx = models.findIndex(m => m.id === msg.id);
      if (idx < 0) throw new Error('That model is not on the bed.');
      models.splice(idx, 1);
      if (!models.length) {
        selectedId = null;
        self.postMessage({ type: 'cleared' });
        return;
      }
      if (!modelById(selectedId)) selectedId = models[Math.max(0, idx - 1)].id;
      models.forEach(x => { x.placed = false; });
      layoutReply('transformed', opt, models.length > 1);
    } else if (msg.cmd === 'select') {
      if (!modelById(msg.id)) throw new Error('The selected model is no longer on the bed.');
      selectedId = msg.id;
      if (!msg.silent) layoutReply('transformed', opt, false);
    } else if (msg.cmd === 'arrange') {
      syncExplicitSelection(opt);
      if (!models.length) throw new Error('No model loaded.');
      models.forEach(x => { x.placed = false; });
      layoutReply('transformed', opt, true);
    } else if (msg.cmd === 'transform') {
      if (!models.length) throw new Error('No model loaded.');
      applyPrinterOpt(opt);
      applyUiTransformToSelected(opt);
      // A size change can make arranged models overlap, so re-pack when there are several.
      layoutReply('transformed', opt, models.length > 1);
    } else if (msg.cmd === 'slice') {
      if (!models.length) throw new Error('No model loaded.');
      applyPrinterOpt(opt);
      applyUiTransformToSelected(opt);
      let raw = models[0].rawVerts;
      let sliceOpt = modelOpt(models[0], opt);
      if (models.length > 1) {
        const lay = layoutModels(opt, false);
        if (!arrangeState.ok) throw new Error(arrangeState.message || 'The models do not fit on the bed.');
        if (lay.measured.outOfBounds) throw new Error('The models do not fit inside the ' + BED_X + ' × ' + BED_Y + ' × ' + BED_Z + ' mm build volume. Remove a model or scale them down.');
        raw = lay.combined;
        sliceOpt = Object.assign({}, opt, { preplaced: true, name: models.length + ' models' });
      }
      const res = sliceModel(raw, sliceOpt);
      self.postMessage({ type: 'sliced', gcode: res.gcode, stats: res.stats, previewLayers: res.previewLayers });
    }
  } catch (e) {
    self.postMessage({ type: 'error', message: e && e.message ? e.message : String(e) });
  }
};

// Exposed for unit tests in Node (no effect inside the browser worker).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { packBoxes, buildSupports };
}
