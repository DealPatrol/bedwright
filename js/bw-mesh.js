/* Bedwright mesh helpers: shapes, triangulation, binary STL, bounds and manifold checks. */
(function (root) {
  'use strict';

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function hypot2(x, y) { return Math.sqrt(x * x + y * y); }

  function signedArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a / 2;
  }
  function ccw(pts) { return signedArea(pts) < 0 ? pts.slice().reverse() : pts.slice(); }
  function cw(pts) { return signedArea(pts) > 0 ? pts.slice().reverse() : pts.slice(); }

  function boundsPts(pts) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    (pts || []).forEach(p => {
      if (p[0] < minX) minX = p[0]; if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0]; if (p[1] > maxY) maxY = p[1];
    });
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, w: 0, h: 0 };
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }

  function movePts(pts, dx, dy) { return pts.map(p => [p[0] + dx, p[1] + dy]); }
  function scalePts(pts, sx, sy, ox, oy) {
    ox = ox || 0; oy = oy || 0; sy = sy == null ? sx : sy;
    return pts.map(p => [ox + (p[0] - ox) * sx, oy + (p[1] - oy) * sy]);
  }

  function circle(cx, cy, r, n) {
    const pts = []; n = n || 48;
    for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return pts;
  }
  function roundedRect(x, y, w, h, r, n) {
    r = Math.max(0, Math.min(r, w / 2, h / 2)); n = n || 6;
    if (r < 0.05) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const pts = [];
    const corners = [[x + w - r, y + r, -Math.PI / 2], [x + w - r, y + h - r, 0], [x + r, y + h - r, Math.PI / 2], [x + r, y + r, Math.PI]];
    corners.forEach(([cx, cy, a0]) => {
      for (let i = 0; i <= n; i++) { const a = a0 + (Math.PI / 2) * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    });
    return pts;
  }
  function pill(x, y, w, h, n) { return roundedRect(x, y, w, h, Math.min(w, h) / 2, n || 10); }
  function hexagon(cx, cy, r) {
    const pts = [];
    for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return pts;
  }
  function star(cx, cy, rOut, rIn, n) {
    n = n || 5; const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? rIn : rOut;
      const a = Math.PI / 2 + i * Math.PI / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }
  function heart(w, h, n) {
    const raw = []; n = n || 80;
    for (let i = 0; i < n; i++) {
      const t = 2 * Math.PI * i / n;
      raw.push([16 * Math.pow(Math.sin(t), 3), 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)]);
    }
    const b = boundsPts(raw);
    return raw.map(p => [(p[0] - b.minX) / (b.w || 1) * w, (p[1] - b.minY) / (b.h || 1) * h]);
  }
  function tagShape(x, y, w, h) {
    const tip = Math.min(h * 0.55, w * 0.22);
    return [[x + tip, y], [x + w, y], [x + w, y + h], [x + tip, y + h], [x, y + h / 2]];
  }

  function pointInPoly(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      const hit = ((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / ((yj - yi) || 1e-12) + xi);
      if (hit) inside = !inside;
    }
    return inside;
  }

  function offsetPolygon(pts, dist) {
    const src = ccw(pts);
    const n = src.length;
    if (n < 3) return src;
    const out = [];
    for (let i = 0; i < n; i++) {
      const prev = src[(i + n - 1) % n], cur = src[i], next = src[(i + 1) % n];
      let e1x = cur[0] - prev[0], e1y = cur[1] - prev[1];
      let e2x = next[0] - cur[0], e2y = next[1] - cur[1];
      const l1 = hypot2(e1x, e1y) || 1, l2 = hypot2(e2x, e2y) || 1;
      e1x /= l1; e1y /= l1; e2x /= l2; e2y /= l2;
      const n1x = e1y, n1y = -e1x, n2x = e2y, n2y = -e2x;
      let bx = n1x + n2x, by = n1y + n2y;
      const bl = hypot2(bx, by);
      if (bl < 1e-8) { bx = n1x; by = n1y; }
      else { bx /= bl; by /= bl; }
      const den = bx * n1x + by * n1y;
      const miter = Math.abs(den) < 0.2 ? dist : dist / den;
      const lim = Math.abs(dist) * 4;
      const m = clamp(miter, -lim, lim);
      out.push([cur[0] + bx * m, cur[1] + by * m]);
    }
    return out;
  }

  function simplify(pts, tol) {
    if (!pts || pts.length < 4) return (pts || []).slice();
    const sq = tol * tol;
    function d2(p, a, b) {
      const vx = b[0] - a[0], vy = b[1] - a[1];
      const wx = p[0] - a[0], wy = p[1] - a[1];
      const c1 = vx * wx + vy * wy;
      if (c1 <= 0) return wx * wx + wy * wy;
      const c2 = vx * vx + vy * vy;
      if (c2 <= c1) { const dx = p[0] - b[0], dy = p[1] - b[1]; return dx * dx + dy * dy; }
      const t = c1 / c2;
      const dx = p[0] - (a[0] + t * vx), dy = p[1] - (a[1] + t * vy);
      return dx * dx + dy * dy;
    }
    function rec(s, e, out) {
      let maxD = 0, idx = s;
      for (let i = s + 1; i < e; i++) {
        const d = d2(pts[i], pts[s], pts[e]);
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > sq) { rec(s, idx, out); rec(idx, e, out); }
      else out.push(pts[e]);
    }
    const out = [pts[0]];
    rec(0, pts.length - 1, out);
    return out;
  }

  function dedupe(pts) {
    const out = [];
    (pts || []).forEach(p => {
      const q = out[out.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-7) out.push([p[0], p[1]]);
    });
    if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-7) out.pop();
    return out;
  }

  function triangulate(outer, holes) {
    outer = ccw(dedupe(outer));
    holes = (holes || []).map(h => cw(dedupe(h))).filter(h => h.length >= 3);
    if (outer.length < 3) return [];
    const data = [];
    const holeIdx = [];
    outer.forEach(p => data.push(p[0], p[1]));
    holes.forEach(h => { holeIdx.push(data.length / 2); h.forEach(p => data.push(p[0], p[1])); });
    const idx = earcut(data, holeIdx.length ? holeIdx : null, 2);
    const faces = [];
    for (let i = 0; i < idx.length; i += 3) {
      faces.push([
        [data[2 * idx[i]], data[2 * idx[i] + 1]],
        [data[2 * idx[i + 1]], data[2 * idx[i + 1] + 1]],
        [data[2 * idx[i + 2]], data[2 * idx[i + 2] + 1]]
      ]);
    }
    return faces;
  }

  function Mesh() { this.tris = []; }
  Mesh.prototype.tri = function (a, b, c) {
    if (!a || !b || !c) return;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-18) return;
    this.tris.push([a, b, c]);
  };
  Mesh.prototype.quad = function (a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); };
  Mesh.prototype.merge = function (other) {
    (other.tris || other).forEach(t => this.tris.push(t));
    return this;
  };
  Mesh.prototype.translate = function (dx, dy, dz) {
    this.tris = this.tris.map(t => t.map(p => [p[0] + dx, p[1] + dy, p[2] + dz]));
    return this;
  };

  function extrude(mesh, outer, holes, z0, z1) {
    outer = ccw(outer);
    holes = (holes || []).map(h => cw(h));
    const faces = triangulate(outer, holes);
    faces.forEach(f => {
      mesh.tri([f[0][0], f[0][1], z1], [f[1][0], f[1][1], z1], [f[2][0], f[2][1], z1]);
      mesh.tri([f[0][0], f[0][1], z0], [f[2][0], f[2][1], z0], [f[1][0], f[1][1], z0]);
    });
    const wall = ring => {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        mesh.quad([p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]);
      }
    };
    wall(outer);
    holes.forEach(wall);
  }

  function box(mesh, x, y, z, w, d, h) {
    const x1 = x + w, y1 = y + d, z1 = z + h;
    mesh.quad([x, y, z1], [x1, y, z1], [x1, y1, z1], [x, y1, z1]);
    mesh.quad([x, y, z], [x, y1, z], [x1, y1, z], [x1, y, z]);
    mesh.quad([x, y, z], [x1, y, z], [x1, y, z1], [x, y, z1]);
    mesh.quad([x1, y, z], [x1, y1, z], [x1, y1, z1], [x1, y, z1]);
    mesh.quad([x1, y1, z], [x, y1, z], [x, y1, z1], [x1, y1, z1]);
    mesh.quad([x, y1, z], [x, y, z], [x, y, z1], [x, y1, z1]);
  }

  function loftRings(mesh, a, b, za, zb) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const p = a[i], q = a[(i + 1) % n], r = b[(i + 1) % n], s = b[i];
      mesh.quad([p[0], p[1], za], [q[0], q[1], za], [r[0], r[1], zb], [s[0], s[1], zb]);
    }
  }

  function resample(pts, n) {
    pts = ccw(pts);
    const seg = [];
    let peri = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      seg.push(len); peri += len;
    }
    const out = [];
    for (let i = 0; i < n; i++) {
      let d = peri * i / n;
      let k = 0;
      while (k < seg.length - 1 && d > seg[k]) { d -= seg[k]; k++; }
      const a = pts[k], b = pts[(k + 1) % pts.length];
      const t = seg[k] ? d / seg[k] : 0;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    return out;
  }

  function encodeStl(mesh, name) {
    const tris = mesh.tris || mesh;
    const buf = new ArrayBuffer(84 + tris.length * 50);
    const dv = new DataView(buf);
    const head = 'Bedwright ' + (name || 'generator');
    for (let i = 0; i < Math.min(79, head.length); i++) dv.setUint8(i, head.charCodeAt(i) & 0x7f);
    dv.setUint32(80, tris.length, true);
    let o = 84;
    tris.forEach(t => {
      const a = t[0], b = t[1], c = t[2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1; nx /= len; ny /= len; nz /= len;
      dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true); o += 12;
      [a, b, c].forEach(p => { dv.setFloat32(o, p[0], true); dv.setFloat32(o + 4, p[1], true); dv.setFloat32(o + 8, p[2], true); o += 12; });
      dv.setUint16(o, 0, true); o += 2;
    });
    return buf;
  }

  function encodeAsciiStl(mesh, name) {
    const tris = mesh.tris || mesh;
    const lines = ['solid ' + (name || 'bedwright')];
    tris.forEach(t => {
      const a = t[0], b = t[1], c = t[2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      lines.push('  facet normal ' + (nx / len) + ' ' + (ny / len) + ' ' + (nz / len));
      lines.push('    outer loop');
      [a, b, c].forEach(p => lines.push('      vertex ' + p[0] + ' ' + p[1] + ' ' + p[2]));
      lines.push('    endloop');
      lines.push('  endfacet');
    });
    lines.push('endsolid ' + (name || 'bedwright'));
    return lines.join('\n') + '\n';
  }

  function parseStl(buf) {
    const u8 = buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf;
    if (u8.length >= 84) {
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      const n = dv.getUint32(80, true);
      if (84 + n * 50 === u8.length) {
        const tris = [];
        let o = 84;
        for (let i = 0; i < n; i++) {
          o += 12;
          const t = [];
          for (let k = 0; k < 3; k++) {
            t.push([dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)]);
            o += 12;
          }
          o += 2;
          tris.push(t);
        }
        return { tris, format: 'binary' };
      }
    }
    const text = typeof buf === 'string' ? buf : new TextDecoder().decode(u8);
    const tris = [];
    const verts = [];
    text.replace(/vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/g, (_, x, y, z) => {
      verts.push([parseFloat(x), parseFloat(y), parseFloat(z)]);
      if (verts.length === 3) { tris.push(verts.splice(0, 3)); }
      return '';
    });
    return { tris, format: 'ascii' };
  }

  function meshBounds(mesh) {
    const tris = mesh.tris || mesh;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let finite = true;
    tris.forEach(t => t.forEach(p => {
      if (![p[0], p[1], p[2]].every(Number.isFinite)) finite = false;
      if (p[0] < minX) minX = p[0]; if (p[1] < minY) minY = p[1]; if (p[2] < minZ) minZ = p[2];
      if (p[0] > maxX) maxX = p[0]; if (p[1] > maxY) maxY = p[1]; if (p[2] > maxZ) maxZ = p[2];
    }));
    if (!tris.length) return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0, w: 0, d: 0, h: 0, finite: true, triCount: 0 };
    return { minX, minY, minZ, maxX, maxY, maxZ, w: maxX - minX, d: maxY - minY, h: maxZ - minZ, finite, triCount: tris.length };
  }

  function edgeKey(a, b) {
    const r = n => n.toFixed(4);
    return r(a[0]) + ',' + r(a[1]) + ',' + r(a[2]) + '>' + r(b[0]) + ',' + r(b[1]) + ',' + r(b[2]);
  }
  function manifoldReport(mesh) {
    const tris = mesh.tris || mesh;
    const edges = new Map();
    tris.forEach(t => {
      for (let i = 0; i < 3; i++) {
        const k = edgeKey(t[i], t[(i + 1) % 3]);
        edges.set(k, (edges.get(k) || 0) + 1);
      }
    });
    let unmatched = 0;
    edges.forEach((count, k) => {
      const parts = k.split('>');
      const rev = parts[1] + '>' + parts[0];
      if ((edges.get(rev) || 0) !== count) unmatched++;
    });
    return { edges: edges.size, unmatched, watertight: unmatched === 0 && tris.length > 0 };
  }

  function vertsForPreview(mesh) {
    const tris = mesh.tris || mesh;
    const out = new Float32Array(tris.length * 9);
    let o = 0;
    tris.forEach(t => t.forEach(p => { out[o++] = p[0]; out[o++] = p[1]; out[o++] = p[2]; }));
    return out;
  }

  function groupContours(paths) {
    const rings = (paths || []).map(p => ({ pts: (p.pts || p).slice(), area: Math.abs(signedArea(p.pts || p)) }))
      .filter(r => r.pts.length >= 3)
      .sort((a, b) => b.area - a.area);
    const used = rings.map(() => false);
    const groups = [];
    for (let i = 0; i < rings.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      const holes = [];
      for (let j = i + 1; j < rings.length; j++) {
        if (used[j]) continue;
        if (pointInPoly(rings[j].pts[0], rings[i].pts)) { holes.push(rings[j].pts); used[j] = true; }
      }
      groups.push({ outer: rings[i].pts, holes });
    }
    return groups;
  }

  function fitOnBed(w, d, bedX, bedY, margin) {
    margin = margin == null ? 4 : margin;
    const fits = w <= bedX - 0.01 && d <= bedY - 0.01;
    const fitsRot = d <= bedX - 0.01 && w <= bedY - 0.01;
    return {
      fits: fits || fitsRot,
      rotated: !fits && fitsRot,
      overflowX: Math.max(0, w - bedX),
      overflowY: Math.max(0, d - bedY),
      bedX, bedY, margin
    };
  }

  // earcut (ISC license, Mapbox) inlined: polygon triangulation with holes.
  function earcut(data, holeIndices, dim) {
    dim = dim || 2;
    const hasHoles = holeIndices && holeIndices.length;
    const outerLen = hasHoles ? holeIndices[0] * dim : data.length;
    let outerNode = bwEcLinkedList(data, 0, outerLen, dim, true);
    const triangles = [];
    if (!outerNode || outerNode.next === outerNode.prev) return triangles;
    let minX, minY, invSize;
    if (hasHoles) outerNode = bwEcEliminateHoles(data, holeIndices, outerNode, dim);
    if (data.length > 80 * dim) {
      minX = data[0]; minY = data[1];
      let maxX = minX, maxY = minY;
      for (let i = dim; i < outerLen; i += dim) {
        const x = data[i], y = data[i + 1];
        if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
      }
      invSize = Math.max(maxX - minX, maxY - minY);
      invSize = invSize !== 0 ? 32767 / invSize : 0;
    }
    bwEcEarcutLinked(outerNode, triangles, dim, minX, minY, invSize, 0);
    return triangles;
  }
  function bwEcNode(i, x, y) { return { i, x, y, prev: null, next: null, z: 0, prevZ: null, nextZ: null, steiner: false }; }
  function bwEcLinkedList(data, start, end, dim, clockwise) {
    let last;
    if (clockwise === (bwEcSignedArea(data, start, end, dim) > 0)) {
      for (let i = start; i < end; i += dim) last = bwEcInsert(i, data[i], data[i + 1], last);
    } else {
      for (let i = end - dim; i >= start; i -= dim) last = bwEcInsert(i, data[i], data[i + 1], last);
    }
    if (last && bwEcEquals(last, last.next)) { bwEcRemove(last); last = last.next; }
    return last;
  }
  function bwEcFilterPoints(start, end) {
    if (!start) return start;
    if (!end) end = start;
    let p = start, again;
    do {
      again = false;
      if (!p.steiner && (bwEcEquals(p, p.next) || bwEcArea(p.prev, p, p.next) === 0)) {
        bwEcRemove(p); p = end = p.prev;
        if (p === p.next) break;
        again = true;
      } else p = p.next;
    } while (again || p !== end);
    return end;
  }
  function bwEcEarcutLinked(ear, triangles, dim, minX, minY, invSize, pass) {
    if (!ear) return;
    if (!pass && invSize) bwEcIndexCurve(ear, minX, minY, invSize);
    let stop = ear;
    while (ear.prev !== ear.next) {
      const prev = ear.prev, next = ear.next;
      if (invSize ? bwEcIsEarHashed(ear, minX, minY, invSize) : bwEcIsEar(ear)) {
        triangles.push(prev.i / dim, ear.i / dim, next.i / dim);
        bwEcRemove(ear);
        ear = next.next; stop = next.next;
        continue;
      }
      ear = next;
      if (ear === stop) {
        if (!pass) bwEcEarcutLinked(bwEcFilterPoints(ear), triangles, dim, minX, minY, invSize, 1);
        else if (pass === 1) { ear = bwEcCureLocalIntersections(bwEcFilterPoints(ear), triangles, dim); bwEcEarcutLinked(ear, triangles, dim, minX, minY, invSize, 2); }
        else if (pass === 2) bwEcSplitEarcut(ear, triangles, dim, minX, minY, invSize);
        break;
      }
    }
  }
  function bwEcIsEar(ear) {
    const a = ear.prev, b = ear, c = ear.next;
    if (bwEcArea(a, b, c) >= 0) return false;
    const ax = a.x, bx = b.x, cx = c.x, ay = a.y, by = b.y, cy = c.y;
    const x0 = Math.min(ax, bx, cx), y0 = Math.min(ay, by, cy), x1 = Math.max(ax, bx, cx), y1 = Math.max(ay, by, cy);
    let p = c.next;
    while (p !== a) {
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 &&
          bwEcPointInTri(ax, ay, bx, by, cx, cy, p.x, p.y) && bwEcArea(p.prev, p, p.next) >= 0) return false;
      p = p.next;
    }
    return true;
  }
  function bwEcIsEarHashed(ear, minX, minY, invSize) {
    const a = ear.prev, b = ear, c = ear.next;
    if (bwEcArea(a, b, c) >= 0) return false;
    const ax = a.x, bx = b.x, cx = c.x, ay = a.y, by = b.y, cy = c.y;
    const x0 = Math.min(ax, bx, cx), y0 = Math.min(ay, by, cy), x1 = Math.max(ax, bx, cx), y1 = Math.max(ay, by, cy);
    const minZ = bwEcZOrder(x0, y0, minX, minY, invSize), maxZ = bwEcZOrder(x1, y1, minX, minY, invSize);
    let p = ear.prevZ, n = ear.nextZ;
    while (p && p.z >= minZ && n && n.z <= maxZ) {
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p !== a && p !== c &&
          bwEcPointInTri(ax, ay, bx, by, cx, cy, p.x, p.y) && bwEcArea(p.prev, p, p.next) >= 0) return false;
      p = p.prevZ;
      if (n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1 && n !== a && n !== c &&
          bwEcPointInTri(ax, ay, bx, by, cx, cy, n.x, n.y) && bwEcArea(n.prev, n, n.next) >= 0) return false;
      n = n.nextZ;
    }
    while (p && p.z >= minZ) {
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p !== a && p !== c &&
          bwEcPointInTri(ax, ay, bx, by, cx, cy, p.x, p.y) && bwEcArea(p.prev, p, p.next) >= 0) return false;
      p = p.prevZ;
    }
    while (n && n.z <= maxZ) {
      if (n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1 && n !== a && n !== c &&
          bwEcPointInTri(ax, ay, bx, by, cx, cy, n.x, n.y) && bwEcArea(n.prev, n, n.next) >= 0) return false;
      n = n.nextZ;
    }
    return true;
  }
  function bwEcCureLocalIntersections(start, triangles, dim) {
    let p = start;
    do {
      const a = p.prev, b = p.next.next;
      if (!bwEcEquals(a, b) && bwEcIntersects(a, p, p.next, b) && bwEcLocallyInside(a, b) && bwEcLocallyInside(b, a)) {
        triangles.push(a.i / dim, p.i / dim, b.i / dim);
        bwEcRemove(p); bwEcRemove(p.next);
        p = start = b;
      }
      p = p.next;
    } while (p !== start);
    return bwEcFilterPoints(p);
  }
  function bwEcSplitEarcut(start, triangles, dim, minX, minY, invSize) {
    let a = start;
    do {
      let b = a.next.next;
      while (b !== a.prev) {
        if (a.i !== b.i && bwEcIsValidDiagonal(a, b)) {
          let c = bwEcSplitPolygon(a, b);
          a = bwEcFilterPoints(a, a.next);
          c = bwEcFilterPoints(c, c.next);
          bwEcEarcutLinked(a, triangles, dim, minX, minY, invSize, 0);
          bwEcEarcutLinked(c, triangles, dim, minX, minY, invSize, 0);
          return;
        }
        b = b.next;
      }
      a = a.next;
    } while (a !== start);
  }
  function bwEcEliminateHoles(data, holeIndices, outerNode, dim) {
    const queue = [];
    for (let i = 0, len = holeIndices.length; i < len; i++) {
      const start = holeIndices[i] * dim;
      const end = i < len - 1 ? holeIndices[i + 1] * dim : data.length;
      const list = bwEcLinkedList(data, start, end, dim, false);
      if (list === list.next) list.steiner = true;
      queue.push(bwEcLeftmost(list));
    }
    queue.sort((a, b) => a.x - b.x);
    for (let i = 0; i < queue.length; i++) outerNode = bwEcEliminateHole(queue[i], outerNode);
    return outerNode;
  }
  function bwEcEliminateHole(hole, outerNode) {
    const bridge = bwEcFindHoleBridge(hole, outerNode);
    if (!bridge) return outerNode;
    const bridgeReverse = bwEcSplitPolygon(bridge, hole);
    bwEcFilterPoints(bridgeReverse, bridgeReverse.next);
    return bwEcFilterPoints(bridge, bridge.next);
  }
  function bwEcFindHoleBridge(hole, outerNode) {
    let p = outerNode;
    const hx = hole.x, hy = hole.y;
    let qx = -Infinity, m;
    do {
      if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
        const x = p.x + (hy - p.y) * (p.next.x - p.x) / (p.next.y - p.y);
        if (x <= hx && x > qx) {
          qx = x;
          m = p.x < p.next.x ? p : p.next;
          if (x === hx) return m;
        }
      }
      p = p.next;
    } while (p !== outerNode);
    if (!m) return null;
    const stop = m, mx = m.x, my = m.y;
    let tanMin = Infinity;
    p = m;
    do {
      if (hx >= p.x && p.x >= mx && hx !== p.x && bwEcPointInTri(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)) {
        const tan = Math.abs(hy - p.y) / (hx - p.x);
        if (bwEcLocallyInside(p, hole) && (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && bwEcSectorContainsSector(m, p)))))) { m = p; tanMin = tan; }
      }
      p = p.next;
    } while (p !== stop);
    return m;
  }
  function bwEcSectorContainsSector(m, p) { return bwEcArea(m.prev, m, p.prev) < 0 && bwEcArea(p.next, m, m.next) < 0; }
  function bwEcIndexCurve(start, minX, minY, invSize) {
    let p = start;
    do {
      if (p.z === 0) p.z = bwEcZOrder(p.x, p.y, minX, minY, invSize);
      p.prevZ = p.prev; p.nextZ = p.next; p = p.next;
    } while (p !== start);
    p.prevZ.nextZ = null; p.prevZ = null;
    bwEcSortLinked(p);
  }
  function bwEcSortLinked(list) {
    let inSize = 1, numMerges;
    do {
      let p = list, tail = null;
      numMerges = 0; list = null;
      while (p) {
        numMerges++;
        let q = p, pSize = 0;
        for (let i = 0; i < inSize; i++) { pSize++; q = q.nextZ; if (!q) break; }
        let qSize = inSize;
        while (pSize > 0 || (qSize > 0 && q)) {
          let e;
          if (pSize !== 0 && (qSize === 0 || !q || p.z <= q.z)) { e = p; p = p.nextZ; pSize--; }
          else { e = q; q = q.nextZ; qSize--; }
          if (tail) tail.nextZ = e; else list = e;
          e.prevZ = tail; tail = e;
        }
        p = q;
      }
      tail.nextZ = null;
      inSize *= 2;
    } while (numMerges > 1);
    return list;
  }
  function bwEcZOrder(x, y, minX, minY, invSize) {
    x = (x - minX) * invSize | 0; y = (y - minY) * invSize | 0;
    x = (x | (x << 8)) & 0x00FF00FF; x = (x | (x << 4)) & 0x0F0F0F0F; x = (x | (x << 2)) & 0x33333333; x = (x | (x << 1)) & 0x55555555;
    y = (y | (y << 8)) & 0x00FF00FF; y = (y | (y << 4)) & 0x0F0F0F0F; y = (y | (y << 2)) & 0x33333333; y = (y | (y << 1)) & 0x55555555;
    return x | (y << 1);
  }
  function bwEcLeftmost(start) { let p = start, l = start; do { if (p.x < l.x || (p.x === l.x && p.y < l.y)) l = p; p = p.next; } while (p !== start); return l; }
  function bwEcPointInTri(ax, ay, bx, by, cx, cy, px, py) {
    return (cx - px) * (ay - py) >= (ax - px) * (cy - py) && (ax - px) * (by - py) >= (bx - px) * (ay - py) && (bx - px) * (cy - py) >= (cx - px) * (by - py);
  }
  function bwEcIsValidDiagonal(a, b) {
    return a.next.i !== b.i && a.prev.i !== b.i && !bwEcIntersectsPolygon(a, b) &&
      ((bwEcLocallyInside(a, b) && bwEcLocallyInside(b, a) && bwEcMiddleInside(a, b) && (bwEcArea(a.prev, a, b.prev) || bwEcArea(a, b.prev, b))) ||
       (bwEcEquals(a, b) && bwEcArea(a.prev, a, a.next) > 0 && bwEcArea(b.prev, b, b.next) > 0));
  }
  function bwEcArea(p, q, r) { return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y); }
  function bwEcEquals(p1, p2) { return p1.x === p2.x && p1.y === p2.y; }
  function bwEcIntersects(p1, q1, p2, q2) {
    const o1 = bwEcSign(bwEcArea(p1, q1, p2)), o2 = bwEcSign(bwEcArea(p1, q1, q2)), o3 = bwEcSign(bwEcArea(p2, q2, p1)), o4 = bwEcSign(bwEcArea(p2, q2, q1));
    if (o1 !== o2 && o3 !== o4) return true;
    if (o1 === 0 && bwEcOnSeg(p1, p2, q1)) return true;
    if (o2 === 0 && bwEcOnSeg(p1, q2, q1)) return true;
    if (o3 === 0 && bwEcOnSeg(p2, p1, q2)) return true;
    if (o4 === 0 && bwEcOnSeg(p2, q1, q2)) return true;
    return false;
  }
  function bwEcSign(n) { return n > 0 ? 1 : n < 0 ? -1 : 0; }
  function bwEcOnSeg(p, q, r) { return q.x <= Math.max(p.x, r.x) && q.x >= Math.min(p.x, r.x) && q.y <= Math.max(p.y, r.y) && q.y >= Math.min(p.y, r.y); }
  function bwEcIntersectsPolygon(a, b) {
    let p = a;
    do {
      if (p.i !== a.i && p.next.i !== a.i && p.i !== b.i && p.next.i !== b.i && bwEcIntersects(p, p.next, a, b)) return false;
      p = p.next;
    } while (p !== a);
    return true;
  }
  function bwEcLocallyInside(a, b) { return bwEcArea(a.prev, a, a.next) < 0 ? bwEcArea(a, b, a.next) >= 0 && bwEcArea(a, a.prev, b) >= 0 : bwEcArea(a, b, a.prev) < 0 || bwEcArea(a, a.next, b) < 0; }
  function bwEcMiddleInside(a, b) {
    let p = a, inside = false;
    const px = (a.x + b.x) / 2, py = (a.y + b.y) / 2;
    do {
      if (((p.y > py) !== (p.next.y > py)) && p.next.y !== p.y && (px < (p.next.x - p.x) * (py - p.y) / (p.next.y - p.y) + p.x)) inside = !inside;
      p = p.next;
    } while (p !== a);
    return inside;
  }
  function bwEcSplitPolygon(a, b) {
    const a2 = bwEcNode(a.i, a.x, a.y), b2 = bwEcNode(b.i, b.x, b.y);
    const an = a.next, bp = b.prev;
    a.next = b; b.prev = a;
    a2.next = an; an.prev = a2;
    b2.next = a2; a2.prev = b2;
    bp.next = b2; b2.prev = bp;
    return b2;
  }
  function bwEcInsert(i, x, y, last) {
    const p = bwEcNode(i, x, y);
    if (!last) { p.prev = p; p.next = p; }
    else { p.next = last.next; p.prev = last; last.next.prev = p; last.next = p; }
    return p;
  }
  function bwEcRemove(p) {
    p.next.prev = p.prev; p.prev.next = p.next;
    if (p.prevZ) p.prevZ.nextZ = p.nextZ;
    if (p.nextZ) p.nextZ.prevZ = p.prevZ;
  }
  function bwEcSignedArea(data, start, end, dim) {
    let sum = 0;
    for (let i = start, j = end - dim; i < end; i += dim) { sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]); j = i; }
    return sum;
  }


  const api = {
    clamp, signedArea, ccw, cw, boundsPts, movePts, scalePts,
    circle, roundedRect, pill, hexagon, star, heart, tagShape,
    pointInPoly, offsetPolygon, simplify, triangulate, resample,
    Mesh, extrude, box, loftRings,
    encodeStl, encodeAsciiStl, parseStl, meshBounds, manifoldReport, vertsForPreview,
    groupContours, fitOnBed
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWMesh = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
