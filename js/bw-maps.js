/* Premium map generators: 3D terrain maps, city street maps and night-sky star maps.
 * Pure geometry, so it runs in the browser and in node tests. Data fetching lives in bw-maps-ui.js.
 * Data credits (shown in the app): elevation from AWS Terrain Tiles (USGS 3DEP/SRTM/GMTED and others),
 * streets from OpenStreetMap (ODbL, "© OpenStreetMap contributors"), stars from d3-celestial (BSD-3),
 * US state borders from us-atlas (ISC, US Census Bureau).
 */
(function (root) {
  'use strict';

  const isNode = typeof module !== 'undefined' && module.exports;
  const MeshLib = isNode ? require('./bw-mesh.js') : root.BWMesh;
  const Export = isNode ? require('./bw-export.js') : root.BWExport;
  const Gen = isNode ? require('./bw-generators.js') : root.BWGenerators;
  const ThreeMF = isNode ? require('./bw-3mf.js') : root.BW3MF;
  function clipperLib() { return isNode ? require('../vendor/clipper.js') : root.ClipperLib; }

  function num(v, def) { const n = parseFloat(v); return isFinite(n) ? n : def; }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  const D2R = Math.PI / 180;

  /* ---------- Clipper helpers (mm <-> integer) ---------- */
  const SC = 1000;
  function toPath(pts) { return pts.map(p => ({ X: Math.round(p[0] * SC), Y: Math.round(p[1] * SC) })); }
  function fromPath(path) { return path.map(q => [q.X / SC, q.Y / SC]); }
  function treeToGroups(tree) {
    const groups = [];
    const walk = node => {
      node.Childs().forEach(ch => {
        if (!ch.IsHole()) {
          const outer = fromPath(ch.Contour());
          const holes = [];
          ch.Childs().forEach(h => { holes.push(fromPath(h.Contour())); walk(h); });
          if (outer.length >= 3) groups.push({ outer, holes: holes.filter(h => h.length >= 3) });
        }
      });
    };
    walk(tree);
    return groups;
  }
  function groupsToPaths(groups) {
    const out = [];
    (groups || []).forEach(g => { out.push(toPath(g.outer)); (g.holes || []).forEach(h => out.push(toPath(h))); });
    return out;
  }
  function boolOp(type, subj, clip) {
    const CL = clipperLib();
    const c = new CL.Clipper();
    if (subj.length) c.AddPaths(subj, CL.PolyType.ptSubject, true);
    if (clip && clip.length) c.AddPaths(clip, CL.PolyType.ptClip, true);
    const tree = new CL.PolyTree();
    const t = { union: CL.ClipType.ctUnion, intersect: CL.ClipType.ctIntersection, diff: CL.ClipType.ctDifference }[type];
    c.Execute(t, tree, CL.PolyFillType.pftNonZero, CL.PolyFillType.pftNonZero);
    return treeToGroups(tree);
  }
  // groups -> groups
  function gUnion(a) { return boolOp('union', groupsToPaths(a), []); }
  function gIntersect(a, b) { return boolOp('intersect', groupsToPaths(a), groupsToPaths(b)); }
  function gDiff(a, b) { return boolOp('diff', groupsToPaths(a), groupsToPaths(b)); }
  function ring(pts) { return [{ outer: pts, holes: [] }]; }

  // Buffer open polylines: lines = [{pts, w}] (w = full width in mm). Returns groups.
  function bufferLines(lines, extra) {
    const CL = clipperLib();
    const byW = new Map();
    lines.forEach(l => {
      if (!l.pts || l.pts.length < 2) return;
      const k = Math.round(l.w * 100) / 100;
      if (!byW.has(k)) byW.set(k, []);
      byW.get(k).push(toPath(l.pts));
    });
    let all = [];
    byW.forEach((paths, w) => {
      const co = new CL.ClipperOffset(2, 0.04 * SC);
      co.AddPaths(paths, CL.JoinType.jtRound, CL.EndType.etOpenRound);
      const out = new CL.Paths();
      co.Execute(out, (w / 2 + (extra || 0)) * SC);
      all = all.concat(out);
    });
    if (!all.length) return [];
    return boolOp('union', all, []);
  }
  function offsetGroups(groups, delta) {
    const CL = clipperLib();
    const co = new CL.ClipperOffset(2, 0.04 * SC);
    co.AddPaths(groupsToPaths(groups), CL.JoinType.jtRound, CL.EndType.etClosedPolygon);
    const tree = new CL.PolyTree();
    co.Execute(tree, delta * SC);
    return treeToGroups(tree);
  }
  function dropSlivers(groups, minArea) {
    return groups.filter(g => Math.abs(MeshLib.signedArea(g.outer)) >= (minArea || 0.05));
  }
  function extrudeGroups(mesh, groups, z0, z1) {
    groups.forEach(g => MeshLib.extrude(mesh, g.outer, g.holes, z0, z1));
  }
  function groupsArea(groups) {
    let a = 0;
    groups.forEach(g => { a += Math.abs(MeshLib.signedArea(g.outer)); g.holes.forEach(h => { a -= Math.abs(MeshLib.signedArea(h)); }); });
    return a;
  }

  /* ---------- Shapes ---------- */
  function shapeRing(kind, w, h, cx, cy) {
    cx = cx == null ? w / 2 : cx; cy = cy == null ? h / 2 : cy;
    const r = Math.min(w, h) / 2;
    if (kind === 'circle') return MeshLib.circle(cx, cy, r, 160);
    if (kind === 'hexagon') return MeshLib.hexagon(cx, cy, r);
    if (kind === 'heart') {
      const hw = Math.min(w, h * 1.08), hh = hw * 0.92;
      return MeshLib.movePts(MeshLib.heart(hw, hh, 160), cx - hw / 2, cy - hh / 2);
    }
    if (kind === 'square') { const s = Math.min(w, h); return MeshLib.roundedRect(cx - s / 2, cy - s / 2, s, s, Math.min(6, s / 14), 6); }
    return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  }

  // A label tab below a shape: rounded rectangle that overlaps the shape bottom.
  function labelTab(shapeBounds, tabH, kind) {
    const w = Math.min(shapeBounds.w * (kind === 'rect' || kind === 'square' ? 1 : 0.86), shapeBounds.w);
    const x = shapeBounds.minX + (shapeBounds.w - w) / 2;
    const overlap = kind === 'rect' || kind === 'square' ? 0.01 : Math.min(18, shapeBounds.h * 0.12);
    return MeshLib.roundedRect(x, shapeBounds.minY - tabH, w, tabH + overlap, Math.min(6, tabH / 3), 6);
  }

  function textGroups(font, text, cx, cy, size, maxW) {
    if (!text || !String(text).trim()) return [];
    const glyphs = Gen.placeText(font, String(text).trim(), cx, cy, size, maxW);
    return MeshLib.groupContours(glyphs);
  }

  /* ---------- Multi-part 3MF ---------- */
  function hexColor(c) { return /^#[0-9a-f]{6}$/i.test(c || '') ? c.toUpperCase() + 'FF' : '#808080FF'; }
  function encode3mfParts(parts, title) {
    parts = parts.filter(p => p.mesh && p.mesh.tris.length);
    const esc = s => String(s).replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n';
    xml += ' <metadata name="Title">' + esc(title || 'Bedwright map') + '</metadata>\n <metadata name="Application">Bedwright</metadata>\n <resources>\n';
    xml += '  <basematerials id="1">' + parts.map(p => '<base name="' + esc(p.name) + '" displaycolor="' + hexColor(p.color) + '"/>').join('') + '</basematerials>\n';
    const chunks = [xml];
    parts.forEach((p, k) => {
      const map = new Map();
      const verts = [];
      const tris = [];
      const idx = q => {
        const key = q[0].toFixed(4) + ',' + q[1].toFixed(4) + ',' + q[2].toFixed(4);
        let i = map.get(key);
        if (i === undefined) { i = verts.length; map.set(key, i); verts.push(q); }
        return i;
      };
      p.mesh.tris.forEach(t => {
        const a = idx(t[0]), b = idx(t[1]), c = idx(t[2]);
        if (a !== b && b !== c && a !== c) tris.push(a, b, c);
      });
      const vs = verts.map(v => '<vertex x="' + +v[0].toFixed(4) + '" y="' + +v[1].toFixed(4) + '" z="' + +v[2].toFixed(4) + '"/>').join('');
      let ts = '';
      for (let i = 0; i < tris.length; i += 3) ts += '<triangle v1="' + tris[i] + '" v2="' + tris[i + 1] + '" v3="' + tris[i + 2] + '"/>';
      chunks.push('  <object id="' + (k + 2) + '" name="' + esc(p.name) + '" type="model" pid="1" pindex="' + k + '"><mesh><vertices>' + vs + '</vertices><triangles>' + ts + '</triangles></mesh></object>\n');
    });
    const assembly = parts.length + 2;
    chunks.push('  <object id="' + assembly + '" name="' + esc(title || 'Bedwright map') + '" type="model"><components>' +
      parts.map((p, k) => '<component objectid="' + (k + 2) + '"/>').join('') + '</components></object>\n');
    chunks.push(' </resources>\n <build><item objectid="' + assembly + '"/></build>\n</model>\n');
    return ThreeMF.zipStore({
      '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
      '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
      '3D/3dmodel.model': chunks.join('')
    });
  }

  function mergeParts(parts) {
    const m = new MeshLib.Mesh();
    parts.forEach(p => m.merge(p.mesh));
    return m;
  }

  /* ---------- Heightfield solid clipped to any outline ---------- */
  // zg: top Z at each grid node, row-major, row 0 = y 0 (south). Rings in mm, inside [0,W]x[0,H].
  function heightfieldSolid(mesh, zg, gw, gh, dx, dy, rings) {
    const W = (gw - 1) * dx, H = (gh - 1) * dy;
    const gx = i => i * dx, gy = j => j * dy;
    const zAt = (x, y) => {
      const fx = x / dx, fy = y / dy;
      let i = Math.floor(fx), j = Math.floor(fy);
      if (i > gw - 2) i = gw - 2; if (j > gh - 2) j = gh - 2; if (i < 0) i = 0; if (j < 0) j = 0;
      const tx = clamp(fx - i, 0, 1), ty = clamp(fy - j, 0, 1);
      const z00 = zg[j * gw + i], z10 = zg[j * gw + i + 1], z01 = zg[(j + 1) * gw + i], z11 = zg[(j + 1) * gw + i + 1];
      return (z00 * (1 - tx) + z10 * tx) * (1 - ty) + (z01 * (1 - tx) + z11 * tx) * ty;
    };
    if (!rings || !rings.length) rings = [[[0, 0], [gx(gw - 1), 0], [gx(gw - 1), gy(gh - 1)], [0, gy(gh - 1)]]];
    // Clamp, orient CCW, and insert every grid-line crossing so each edge stays inside one cell.
    const dense = rings.map(r => {
      const pts = MeshLib.ccw(MeshLib.dedupe ? MeshLib.dedupe(r) : r).map(p => [clamp(p[0], 0, W), clamp(p[1], 0, H)]);
      const out = [];
      for (let k = 0; k < pts.length; k++) {
        const a = pts[k], b = pts[(k + 1) % pts.length];
        out.push(a);
        const cuts = [];
        if (a[0] !== b[0]) {
          const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]);
          for (let i = Math.floor(lo / dx) + 1; gx(i) < hi; i++) {
            const X = gx(i); if (X <= lo) continue;
            const t = (X - a[0]) / (b[0] - a[0]);
            cuts.push([t, X, a[1] + t * (b[1] - a[1]), 'v']);
          }
        }
        if (a[1] !== b[1]) {
          const lo = Math.min(a[1], b[1]), hi = Math.max(a[1], b[1]);
          for (let j = Math.floor(lo / dy) + 1; gy(j) < hi; j++) {
            const Y = gy(j); if (Y <= lo) continue;
            const t = (Y - a[1]) / (b[1] - a[1]);
            cuts.push([t, a[0] + t * (b[0] - a[0]), Y, 'h']);
          }
        }
        cuts.sort((p, q) => p[0] - q[0]);
        for (let c = 0; c < cuts.length; c++) {
          const cu = cuts[c], nx = cuts[c + 1];
          if (nx && Math.abs(nx[0] - cu[0]) < 1e-9 && nx[3] !== cu[3]) {
            // passes through a grid node: snap to it
            const X = cu[3] === 'v' ? cu[1] : nx[1], Y = cu[3] === 'h' ? cu[2] : nx[2];
            out.push([X, Y]); c++;
          } else out.push([cu[1], cu[2]]);
        }
      }
      // drop exact duplicates
      const clean = [];
      out.forEach(p => { const q = clean[clean.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) clean.push(p); });
      if (clean.length > 1 && clean[0][0] === clean[clean.length - 1][0] && clean[0][1] === clean[clean.length - 1][1]) clean.pop();
      return clean;
    }).filter(r => r.length >= 3);

    const cellsX = gw - 1, cellsY = gh - 1;
    const boundary = new Map(); // cell index -> true
    dense.forEach(r => {
      for (let k = 0; k < r.length; k++) {
        const a = r[k], b = r[(k + 1) % r.length];
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        const i = clamp(Math.floor(mx / dx), 0, cellsX - 1), j = clamp(Math.floor(my / dy), 0, cellsY - 1);
        boundary.set(j * cellsX + i, true);
      }
    });
    const P = (x, y) => [x, y, zAt(x, y)];
    // Every top triangle gets a flat twin on the bottom, so the bottom shares the walls' vertices exactly.
    const topTri = (a, b, c) => {
      mesh.tri(P(a[0], a[1]), P(b[0], b[1]), P(c[0], c[1]));
      mesh.tri([a[0], a[1], 0], [c[0], c[1], 0], [b[0], b[1], 0]);
    };
    // Interior cells: scanline inside test at each cell-row centre.
    for (let j = 0; j < cellsY; j++) {
      const yc = gy(j) + dy / 2;
      const xs = [];
      dense.forEach(r => {
        for (let k = 0; k < r.length; k++) {
          const a = r[k], b = r[(k + 1) % r.length];
          if ((a[1] > yc) !== (b[1] > yc)) xs.push(a[0] + (yc - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
        }
      });
      xs.sort((p, q) => p - q);
      for (let i = 0; i < cellsX; i++) {
        if (boundary.has(j * cellsX + i)) continue;
        const xc = gx(i) + dx / 2;
        let n = 0; for (let k = 0; k < xs.length && xs[k] < xc; k++) n++;
        if (n % 2 === 0) continue;
        const x0 = gx(i), x1 = gx(i + 1), y0 = gy(j), y1 = gy(j + 1);
        topTri([x0, y0], [x1, y0], [x1, y1]); topTri([x0, y0], [x1, y1], [x0, y1]);
      }
    }
    // Boundary cells: clip each ring against the cell (Sutherland-Hodgman), triangulate the piece.
    const clipEdge = (poly, inside, cross) => {
      const out = [];
      for (let k = 0; k < poly.length; k++) {
        const cur = poly[k], prev = poly[(k + poly.length - 1) % poly.length];
        const ci = inside(cur), pi = inside(prev);
        if (ci >= 0) {
          if (pi < 0 && ci > 0) out.push(cross(prev, cur));
          out.push(cur);
        } else if (pi > 0) out.push(cross(prev, cur));
      }
      return out;
    };
    boundary.forEach((_, key) => {
      const i = key % cellsX, j = (key - i) / cellsX;
      const x0 = gx(i), x1 = gx(i + 1), y0 = gy(j), y1 = gy(j + 1);
      const crossX = X => (a, b) => [X, a[1] + (X - a[0]) / (b[0] - a[0]) * (b[1] - a[1])];
      const crossY = Y => (a, b) => [a[0] + (Y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), Y];
      dense.forEach(r => {
        let poly = r;
        poly = clipEdge(poly, p => p[0] === x0 ? 0 : (p[0] > x0 ? 1 : -1), crossX(x0)); if (poly.length < 3) return;
        poly = clipEdge(poly, p => p[0] === x1 ? 0 : (p[0] < x1 ? 1 : -1), crossX(x1)); if (poly.length < 3) return;
        poly = clipEdge(poly, p => p[1] === y0 ? 0 : (p[1] > y0 ? 1 : -1), crossY(y0)); if (poly.length < 3) return;
        poly = clipEdge(poly, p => p[1] === y1 ? 0 : (p[1] < y1 ? 1 : -1), crossY(y1)); if (poly.length < 3) return;
        const clean = [];
        poly.forEach(p => { const q = clean[clean.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) clean.push(p); });
        if (clean.length > 1 && clean[0][0] === clean[clean.length - 1][0] && clean[0][1] === clean[clean.length - 1][1]) clean.pop();
        if (clean.length < 3 || Math.abs(MeshLib.signedArea(clean)) < 1e-9) return;
        MeshLib.triangulate(clean, []).forEach(f => {
          const area = (f[1][0] - f[0][0]) * (f[2][1] - f[0][1]) - (f[1][1] - f[0][1]) * (f[2][0] - f[0][0]);
          if (area > 0) topTri(f[0], f[1], f[2]);
          else if (area < 0) topTri(f[0], f[2], f[1]);
        });
      });
    });
    // Walls.
    dense.forEach(r => {
      for (let k = 0; k < r.length; k++) {
        const a = r[k], b = r[(k + 1) % r.length];
        mesh.quad([a[0], a[1], 0], [b[0], b[1], 0], P(b[0], b[1]), P(a[0], a[1]));
      }
    });
    return { W, H, zAt, rings: dense };
  }

  /* ---------- 3D terrain map ---------- */
  // terrain: { elev: Float32Array (gw*gh, row 0 = south), gw, gh, widthM, heightM, lon1, lat1, lon2, lat2, name }
  function sampleTerrain(gw, gh) {
    const elev = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = i / (gw - 1) - 0.5, y = j / (gh - 1) - 0.5;
      elev[j * gw + i] = 900 * Math.exp(-((x - 0.1) ** 2 + (y + 0.05) ** 2) * 14) + 420 * Math.exp(-((x + 0.25) ** 2 + (y - 0.2) ** 2) * 30) +
        60 * Math.sin(x * 21) * Math.cos(y * 17) + 120;
    }
    return { elev, gw, gh, widthM: 12000, heightM: 12000, lon1: -1, lat1: -1, lon2: 1, lat2: 1, name: 'Sample mountain', sample: true };
  }

  function resizeGrid(t, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(t.gw, t.gh));
    if (scale >= 1) return t;
    const gw = Math.max(8, Math.round(t.gw * scale)), gh = Math.max(8, Math.round(t.gh * scale));
    const elev = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const fx = i * (t.gw - 1) / (gw - 1), fy = j * (t.gh - 1) / (gh - 1);
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(t.gw - 1, x0 + 1), y1 = Math.min(t.gh - 1, y0 + 1);
      const tx = fx - x0, ty = fy - y0;
      const e = (a, b) => t.elev[b * t.gw + a];
      elev[j * gw + i] = (e(x0, y0) * (1 - tx) + e(x1, y0) * tx) * (1 - ty) + (e(x0, y1) * (1 - tx) + e(x1, y1) * tx) * ty;
    }
    return Object.assign({}, t, { elev, gw, gh });
  }

  function buildTerrain(p, ctx) {
    const src = (p.terrain && p.terrain.elev) ? p.terrain : sampleTerrain(120, 120);
    const t = resizeGrid(src, clamp(Math.round(num(p.detail, 180)), 60, 320));
    const size = clamp(num(p.sizeMm, 150), 40, 400);
    const base = clamp(num(p.baseMm, 3), 1.2, 15);
    const relief = clamp(num(p.reliefMm, 20), 2, 120);
    const shape = p.shape || 'rect';
    const flatten = p.flattenWater !== false;
    const aspect = t.widthM / t.heightM;
    const W = aspect >= 1 ? size : size * aspect, H = aspect >= 1 ? size / aspect : size;
    const dx = W / (t.gw - 1), dy = H / (t.gh - 1);
    let rings = null;
    if (shape === 'state' && p.stateRings && p.stateRings.length) {
      rings = p.stateRings.map(r => r.map(q => [(q[0] - t.lon1) / (t.lon2 - t.lon1) * W, (q[1] - t.lat1) / (t.lat2 - t.lat1) * H]));
    } else if (shape !== 'rect' && shape !== 'state') {
      rings = [shapeRing(shape, W, H)];
    }
    // Elevation range over the part that is printed.
    const insideNode = (() => {
      if (!rings) return () => true;
      return (x, y) => { let c = false; rings.forEach(r => { if (MeshLib.pointInPoly([x, y], r)) c = !c; }); return c; };
    })();
    let minE = Infinity, maxE = -Infinity;
    const step = Math.max(1, Math.round(Math.max(t.gw, t.gh) / 90));
    for (let j = 0; j < t.gh; j += step) for (let i = 0; i < t.gw; i += step) {
      let e = t.elev[j * t.gw + i];
      if (flatten && e < 0) e = 0;
      if (!insideNode(i * dx, j * dy)) continue;
      if (e < minE) minE = e; if (e > maxE) maxE = e;
    }
    if (!isFinite(minE)) { minE = 0; maxE = 1; }
    const range = Math.max(1, maxE - minE);
    const zg = new Float64Array(t.gw * t.gh);
    for (let k = 0; k < zg.length; k++) {
      let e = t.elev[k];
      if (flatten && e < 0) e = 0;
      zg[k] = base + clamp((e - minE) / range, 0, 1.15) * relief;
    }
    const mesh = new MeshLib.Mesh();
    const hf = heightfieldSolid(mesh, zg, t.gw, t.gh, dx, dy, rings);
    // A light copy for the on-screen 3D preview (the full mesh can have 100k+ triangles).
    const pg = Math.min(72, Math.max(t.gw, t.gh));
    const pgw = Math.max(8, Math.round(pg * (t.gw - 1) / (Math.max(t.gw, t.gh) - 1)) + 1), pgh = Math.max(8, Math.round(pg * (t.gh - 1) / (Math.max(t.gw, t.gh) - 1)) + 1);
    const pdx = hf.W / (pgw - 1), pdy = hf.H / (pgh - 1);
    const pz = new Float64Array(pgw * pgh);
    for (let j = 0; j < pgh; j++) for (let i = 0; i < pgw; i++) pz[j * pgw + i] = hf.zAt(Math.min(hf.W, i * pdx), Math.min(hf.H, j * pdy));
    const previewMesh = new MeshLib.Mesh();
    try { heightfieldSolid(previewMesh, pz, pgw, pgh, pdx, pdy, rings); } catch (_) { previewMesh.tris = []; }
    const mmPerM = W / t.widthM;
    const exaggeration = relief / (range * mmPerM);
    // Filament swap heights for a 4-colour layered print (no AMS needed).
    const layer = clamp(num(p.layerMm, 0.2), 0.08, 0.4);
    const snap = z => Math.round(z / layer) * layer;
    const zFor = e => base + clamp((e - minE) / range, 0, 1) * relief;
    const bands = [];
    const hasWater = minE <= 2;
    if (hasWater) bands.push({ z: snap(base + layer), color: 'Green', why: 'land just above water and lowlands' });
    else bands.push({ z: snap(base + layer), color: 'Green', why: 'lowlands' });
    bands.push({ z: snap(zFor(minE + range * 0.42)), color: 'Brown', why: 'hills' });
    bands.push({ z: snap(zFor(minE + range * 0.78)), color: 'White', why: 'high peaks' });
    const colorSwaps = [{ z: 0, color: hasWater ? 'Blue' : 'Dark green', why: 'base and water' }].concat(bands);
    return Gen.finishExternal(mesh, 'terrain-map', {
      laser: false, print: true, colorSwaps,
      info: {
        name: t.name || '', minE, maxE, exaggeration, widthKm: t.widthM / 1000, heightKm: t.heightM / 1000, sample: !!t.sample
      },
      heightPreview: { zg, gw: t.gw, gh: t.gh, base, relief, dx, dy, rings: rings ? hf.rings : null },
      previewMesh: previewMesh.tris.length ? previewMesh : null
    });
  }

  /* ---------- City street map from OpenStreetMap ---------- */
  const ROAD_W = {
    motorway: 2.0, trunk: 1.9, primary: 1.6, secondary: 1.35, tertiary: 1.15,
    motorway_link: 1.2, trunk_link: 1.2, primary_link: 1.1, secondary_link: 1.0, tertiary_link: 0.95,
    residential: 0.85, unclassified: 0.85, living_street: 0.8, road: 0.8,
    service: 0.6, track: 0.6, pedestrian: 0.7,
    footway: 0.5, path: 0.5, cycleway: 0.5, steps: 0.5, bridleway: 0.5
  };
  const MAIN = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
  const PATHS = new Set(['footway', 'path', 'cycleway', 'steps', 'bridleway', 'pedestrian', 'track']);

  // Join open ways into closed rings by matching end points.
  function joinRings(ways) {
    const rings = [];
    const open = [];
    ways.forEach(w => {
      if (w.length < 2) return;
      const a = w[0], b = w[w.length - 1];
      if (a[0] === b[0] && a[1] === b[1] && w.length >= 4) rings.push(w.slice(0, -1));
      else open.push(w.slice());
    });
    const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
    while (open.length) {
      let cur = open.shift();
      let grew = true;
      while (grew && !same(cur[0], cur[cur.length - 1])) {
        grew = false;
        for (let k = 0; k < open.length; k++) {
          const w = open[k];
          const e = cur[cur.length - 1];
          if (same(w[0], e)) cur = cur.concat(w.slice(1));
          else if (same(w[w.length - 1], e)) cur = cur.concat(w.slice(0, -1).reverse());
          else if (same(w[w.length - 1], cur[0])) cur = w.concat(cur.slice(1));
          else if (same(w[0], cur[0])) cur = w.slice().reverse().concat(cur.slice(1));
          else continue;
          open.splice(k, 1); grew = true; break;
        }
      }
      if (same(cur[0], cur[cur.length - 1]) && cur.length >= 4) rings.push(cur.slice(0, -1));
    }
    return rings;
  }

  // Overpass JSON (out geom) -> features in local metres (x east, y north) around the centre.
  function parseOsm(osm, center) {
    const lat0 = center.lat, lon0 = center.lon;
    const kx = 111320 * Math.cos(lat0 * D2R), ky = 110540;
    const proj = g => [(g.lon - lon0) * kx, (g.lat - lat0) * ky];
    const roads = [], water = [], waterLines = [], parks = [], buildings = [];
    (osm.elements || []).forEach(el => {
      const tags = el.tags || {};
      if (el.type === 'way' && el.geometry) {
        const pts = el.geometry.map(proj);
        if (tags.highway && !tags.area) {
          if (tags.highway === 'proposed' || tags.highway === 'construction' || tags.highway === 'platform') return;
          roads.push({ pts, cls: tags.highway, bridge: !!tags.bridge, tunnel: tags.tunnel === 'yes' });
          return;
        }
        const closed = pts.length >= 4 && el.geometry[0].lat === el.geometry[el.geometry.length - 1].lat && el.geometry[0].lon === el.geometry[el.geometry.length - 1].lon;
        if (tags.waterway && !closed) { waterLines.push({ pts, cls: tags.waterway }); return; }
        if (!closed) return;
        const ringPts = pts.slice(0, -1);
        if (tags.natural === 'water' || tags.waterway === 'riverbank' || tags.landuse === 'reservoir' || tags.landuse === 'basin') water.push(ringPts);
        else if (tags.leisure === 'park' || tags.leisure === 'garden' || tags.leisure === 'golf_course' || tags.landuse === 'grass' || tags.landuse === 'recreation_ground' || tags.leisure === 'nature_reserve' || tags.landuse === 'forest' || tags.natural === 'wood' || tags.landuse === 'cemetery') parks.push(ringPts);
        else if (tags.building) buildings.push(ringPts);
      } else if (el.type === 'relation' && el.members) {
        const outers = [], inners = [];
        el.members.forEach(m => { if (m.type === 'way' && m.geometry) (m.role === 'inner' ? inners : outers).push(m.geometry.map(proj)); });
        const target = (tags.natural === 'water' || tags.waterway === 'riverbank' || tags.landuse === 'reservoir') ? 'water'
          : (tags.leisure === 'park' || tags.leisure === 'nature_reserve' || tags.landuse === 'forest' || tags.natural === 'wood') ? 'parks'
          : tags.building ? 'buildings' : null;
        if (!target) return;
        const list = target === 'water' ? water : target === 'parks' ? parks : buildings;
        joinRings(outers).forEach(r => list.push(r));
        if (target === 'water') joinRings(inners).forEach(r => list.push({ hole: r }));
      }
    });
    return { roads, water, waterLines, parks, buildings };
  }

  /* ---------- Mapbox Vector Tiles (OpenFreeMap / OpenMapTiles schema) ---------- */
  function Pbf(buf) { this.buf = buf; this.pos = 0; this.len = buf.length; }
  Pbf.prototype.varint = function () {
    let val = 0, shift = 0, b;
    do { b = this.buf[this.pos++]; val += (b & 0x7f) * Math.pow(2, shift); shift += 7; } while (b >= 0x80 && this.pos < this.len);
    return val;
  };
  Pbf.prototype.bytes = function () { const n = this.varint(); const out = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return out; };
  Pbf.prototype.skip = function (wt) {
    if (wt === 0) this.varint(); else if (wt === 1) this.pos += 8; else if (wt === 2) this.pos += this.varint(); else if (wt === 5) this.pos += 4; else throw new Error('Bad tile data');
  };
  function utf8(bytes) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
    return Buffer.from(bytes).toString('utf8');
  }
  function readValue(b) {
    const p = new Pbf(b); let v = null;
    while (p.pos < p.len) {
      const tag = p.varint(), f = tag >> 3, wt = tag & 7;
      if (f === 1) v = utf8(p.bytes());
      else if (f === 2) { v = new DataView(p.buf.buffer, p.buf.byteOffset + p.pos, 4).getFloat32(0, true); p.pos += 4; }
      else if (f === 3) { v = new DataView(p.buf.buffer, p.buf.byteOffset + p.pos, 8).getFloat64(0, true); p.pos += 8; }
      else if (f === 4 || f === 5) v = p.varint();
      else if (f === 6) { const n = p.varint(); v = (n % 2) ? -(n + 1) / 2 : n / 2; }
      else if (f === 7) v = !!p.varint();
      else p.skip(wt);
    }
    return v;
  }
  function packed(p) { const b = new Pbf(p.bytes()); const out = []; while (b.pos < b.len) out.push(b.varint()); return out; }
  function decodeMvt(u8, wanted) {
    const tile = new Pbf(u8 instanceof Uint8Array ? u8 : new Uint8Array(u8));
    const layers = {};
    while (tile.pos < tile.len) {
      const tag = tile.varint();
      if ((tag >> 3) !== 3 || (tag & 7) !== 2) { tile.skip(tag & 7); continue; }
      const L = new Pbf(tile.bytes());
      const layer = { name: '', extent: 4096, keys: [], values: [], raw: [] };
      while (L.pos < L.len) {
        const t = L.varint(), f = t >> 3, wt = t & 7;
        if (f === 1) layer.name = utf8(L.bytes());
        else if (f === 2) layer.raw.push(L.bytes());
        else if (f === 3) layer.keys.push(utf8(L.bytes()));
        else if (f === 4) layer.values.push(readValue(L.bytes()));
        else if (f === 5) layer.extent = L.varint();
        else L.skip(wt);
      }
      if (wanted && !wanted.includes(layer.name)) continue;
      layer.features = layer.raw.map(fb => {
        const F = new Pbf(fb); const feat = { type: 0, tags: {}, geom: [] };
        while (F.pos < F.len) {
          const t = F.varint(), f = t >> 3, wt = t & 7;
          if (f === 2) { const tg = packed(F); for (let i = 0; i + 1 < tg.length; i += 2) feat.tags[layer.keys[tg[i]]] = layer.values[tg[i + 1]]; }
          else if (f === 3) feat.type = F.varint();
          else if (f === 4) feat.geom = packed(F);
          else F.skip(wt);
        }
        return feat;
      });
      delete layer.raw;
      layers[layer.name] = layer;
    }
    return layers;
  }
  // Geometry commands -> rings/lines in tile units.
  function mvtGeometry(cmds) {
    const parts = []; let cur = null, x = 0, y = 0, i = 0;
    const zz = n => (n >>> 1) ^ -(n & 1);
    while (i < cmds.length) {
      const c = cmds[i++], id = c & 7, count = c >> 3;
      if (id === 1 || id === 2) {
        for (let k = 0; k < count; k++) {
          x += zz(cmds[i++]); y += zz(cmds[i++]);
          if (id === 1) { cur = [[x, y]]; parts.push(cur); } else if (cur) cur.push([x, y]);
        }
      } else if (id === 7) { if (cur) cur.closed = true; }
    }
    return parts;
  }
  const MVT_ROAD = { motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', minor: 'residential', service: 'service', track: 'track', path: 'footway', busway: 'service' };
  // tiles: [{ z, x, y, data: Uint8Array }] -> features in local metres around centre (same shape as parseOsm).
  function mvtToFeatures(tiles, center) {
    const lat0 = center.lat, lon0 = center.lon;
    const kx = 111320 * Math.cos(lat0 * D2R), ky = 110540;
    const roads = [], water = [], waterLines = [], parks = [], buildings = [];
    tiles.forEach(t => {
      const layers = decodeMvt(t.data, ['transportation', 'water', 'waterway', 'park', 'landcover', 'landuse', 'building']);
      const n = Math.pow(2, t.z);
      const toLocal = (layer) => (q) => {
        const wx = (t.x + q[0] / layer.extent) / n, wy = (t.y + q[1] / layer.extent) / n;
        const lon = wx * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * wy))) / D2R;
        return [(lon - lon0) * kx, (lat - lat0) * ky];
      };
      const polys = (layer, feat, list, withHoles) => {
        const conv = toLocal(layer);
        let outer = null;
        mvtGeometry(feat.geom).forEach(r => {
          if (r.length < 3) return;
          let a = 0; for (let k = 0; k < r.length; k++) { const p = r[k], q = r[(k + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; }
          const pts = r.map(conv);
          if (a > 0) { outer = pts; list.push(pts); }
          else if (withHoles && outer) list.push({ hole: pts });
        });
      };
      const tr = layers.transportation;
      if (tr) tr.features.forEach(f => {
        if (f.type !== 2) return;
        const cls = MVT_ROAD[f.tags.class]; if (!cls) return;
        const conv = toLocal(tr);
        const sub = f.tags.subclass;
        const c2 = cls === 'footway' && (sub === 'cycleway' || sub === 'path' || sub === 'steps') ? sub : (f.tags.ramp ? cls + '_link' : cls);
        mvtGeometry(f.geom).forEach(l => { if (l.length >= 2) roads.push({ pts: l.map(conv), cls: ROAD_W[c2] ? c2 : cls, tunnel: f.tags.brunnel === 'tunnel' }); });
      });
      if (layers.water) layers.water.features.forEach(f => { if (f.type === 3 && f.tags.brunnel !== 'tunnel') polys(layers.water, f, water, true); });
      if (layers.waterway) layers.waterway.features.forEach(f => {
        if (f.type !== 2 || f.tags.brunnel === 'tunnel' || !['river', 'canal', 'stream'].includes(f.tags.class)) return;
        const conv = toLocal(layers.waterway);
        mvtGeometry(f.geom).forEach(l => { if (l.length >= 2) waterLines.push({ pts: l.map(conv), cls: f.tags.class }); });
      });
      if (layers.park) layers.park.features.forEach(f => { if (f.type === 3) polys(layers.park, f, parks, false); });
      if (layers.landcover) layers.landcover.features.forEach(f => { if (f.type === 3 && (f.tags.class === 'wood' || f.tags.class === 'grass')) polys(layers.landcover, f, parks, false); });
      if (layers.landuse) layers.landuse.features.forEach(f => { if (f.type === 3 && ['cemetery', 'stadium', 'pitch', 'playground'].includes(f.tags.class)) polys(layers.landuse, f, parks, false); });
      if (layers.building) layers.building.features.forEach(f => { if (f.type === 3) polys(layers.building, f, buildings, false); });
    });
    return { roads, water, waterLines, parks, buildings };
  }

  function sampleOsm() {
    // A tiny made-up town so the generator shows something before a place is loaded.
    const els = [];
    let id = 1;
    const ll = (x, y) => ({ lat: y / 110540, lon: x / 111320 });
    const way = (tags, pts) => els.push({ type: 'way', id: id++, tags, geometry: pts.map(p => ll(p[0], p[1])) });
    for (let k = -4; k <= 4; k++) {
      way({ highway: k % 4 === 0 ? 'primary' : 'residential' }, [[k * 180, -900], [k * 180 + 40, 900]]);
      way({ highway: k % 3 === 0 ? 'secondary' : 'residential' }, [[-900, k * 170], [900, k * 170 - 30]]);
    }
    way({ highway: 'trunk' }, [[-900, -700], [-200, -100], [300, 250], [900, 800]]);
    const river = []; for (let x = -1000; x <= 1000; x += 100) river.push([x, 520 + Math.sin(x / 260) * 120]);
    const riverB = river.map(p => [p[0], p[1] + 110]).reverse();
    const rv = river.concat(riverB); rv.push(rv[0]);
    way({ natural: 'water' }, rv);
    way({ leisure: 'park' }, [[-500, -500], [-250, -500], [-250, -300], [-500, -300], [-500, -500]]);
    return { elements: els, center: { lat: 0, lon: 0 }, radiusM: 1000, name: 'Sample town', sample: true };
  }

  function buildCity(p, ctx) {
    const osm = (p.osm && (p.osm.elements || p.osm.feats)) ? p.osm : sampleOsm();
    const center = osm.center || { lat: 0, lon: 0 };
    const radiusM = clamp(num(osm.radiusM, 1000), 200, 6000);
    const size = clamp(num(p.sizeMm, 150), 60, 350);
    const shape = p.shape || 'circle';
    const base = clamp(num(p.baseMm, 2), 1.2, 6);
    const weight = clamp(num(p.roadWeight, 1), 0.6, 2.2);
    const detail = p.roadDetail || 'streets';
    const withBuildings = !!p.buildings;
    const withWater = p.water !== false;
    const withParks = p.parks !== false;
    const rim = clamp(num(p.rimMm, 2.4), 0, 8);
    const mmPerM = size / (2 * radiusM);
    const feats = osm.feats || parseOsm(osm, center);
    const half = size / 2;
    const toMm = pts => pts.map(q => [q[0] * mmPerM + half, q[1] * mmPerM + half]);
    const outline = shapeRing(shape === 'rect' ? 'square' : shape, size, size, half, half);
    const outlineG = ring(MeshLib.ccw(outline));
    const inner = rim > 0 ? offsetGroups(outlineG, -rim) : outlineG;
    // Heights (top of each colour), stacked so a 1-spool printer can swap filament.
    const zWater = base + 0.4, zPark = base + 0.8, zBuild = base + 1.2, zRoad = base + 1.6;
    // Roads
    const roadLines = [];
    feats.roads.forEach(r => {
      if (r.tunnel) return;
      const cls = r.cls;
      if (detail === 'main' && !MAIN.has(cls)) return;
      if (detail !== 'paths' && PATHS.has(cls)) return;
      const w = (ROAD_W[cls] || 0.7) * weight;
      roadLines.push({ pts: toMm(r.pts), w: Math.max(0.6, w) });
    });
    let roads = roadLines.length ? gIntersect(bufferLines(roadLines), inner) : [];
    roads = dropSlivers(roads, 0.08);
    // Water: polygons minus holes, plus rivers drawn as lines.
    let water = [];
    if (withWater) {
      const outers = feats.water.filter(w => !w.hole).map(w => ({ outer: MeshLib.ccw(toMm(w)), holes: [] }));
      const holes = feats.water.filter(w => w.hole).map(w => ({ outer: MeshLib.ccw(toMm(w.hole)), holes: [] }));
      const lines = feats.waterLines.map(l => ({ pts: toMm(l.pts), w: l.cls === 'river' ? 2.4 : l.cls === 'canal' ? 1.6 : 0.9 }));
      let wg = outers.length ? gUnion(outers) : [];
      if (holes.length && wg.length) wg = gDiff(wg, holes);
      if (lines.length) wg = gUnion(wg.concat(bufferLines(lines)));
      water = wg.length ? gIntersect(wg, inner) : [];
    }
    let parks = [];
    if (withParks && feats.parks.length) parks = gIntersect(gUnion(feats.parks.map(r => ({ outer: MeshLib.ccw(toMm(r)), holes: [] }))), inner);
    let builds = [];
    if (withBuildings && feats.buildings.length) builds = gIntersect(gUnion(feats.buildings.map(r => ({ outer: MeshLib.ccw(toMm(r)), holes: [] }))), inner);
    // Keep colour parts from overlapping.
    if (roads.length) {
      if (builds.length) builds = gDiff(builds, roads);
      if (parks.length) parks = gDiff(parks, roads);
      if (water.length) water = gDiff(water, roads);
    }
    if (builds.length) { if (parks.length) parks = gDiff(parks, builds); if (water.length) water = gDiff(water, builds); }
    if (parks.length && water.length) parks = gDiff(parks, water);
    water = dropSlivers(water, 0.2); parks = dropSlivers(parks, 0.2); builds = dropSlivers(builds, 0.1);
    // Label tab
    const title = String(p.title == null ? (osm.name || '') : p.title).trim();
    const subtitle = String(p.subtitle == null ? '' : p.subtitle).trim();
    let baseG = outlineG;
    let textG = [];
    const ob = MeshLib.boundsPts(outline);
    if ((title || subtitle) && p.label !== false) {
      const tabH = subtitle ? Math.max(20, size * 0.16) : Math.max(15, size * 0.12);
      const tab = labelTab({ minX: ob.minX, minY: ob.minY, w: ob.w, h: ob.h }, tabH, shape);
      baseG = gUnion(outlineG.concat(ring(MeshLib.ccw(tab))));
      const maxW = ob.w * (shape === 'rect' || shape === 'square' ? 0.9 : 0.74);
      if (title) textG = textG.concat(textGroups(ctx.font, title, half, ob.minY - (subtitle ? tabH * 0.36 : tabH * 0.5), Math.min(tabH * (subtitle ? 0.36 : 0.5), size * 0.08), maxW));
      if (subtitle) textG = textG.concat(textGroups(ctx.font, subtitle, half, ob.minY - tabH * 0.75, Math.min(tabH * 0.2, size * 0.045), maxW));
    }
    const rimG = rim > 0 ? gDiff(outlineG, inner) : [];
    const parts = [];
    const add = (name, color, groups, z0, z1) => {
      if (!groups.length) return;
      const m = new MeshLib.Mesh(); extrudeGroups(m, groups, z0, z1); parts.push({ name, color, mesh: m, groups });
    };
    add('Base', p.colorBase || '#1F2430', baseG, 0, base);
    add('Water', p.colorWater || '#3A7BD5', water, base, zWater);
    add('Parks', p.colorParks || '#3FA34D', parks, base, zPark);
    add('Buildings', p.colorBuildings || '#9AA3AE', builds, base, zBuild);
    add('Streets', p.colorRoads || '#F4F1EA', gUnion(roads.concat(rimG)), base, zRoad);
    add('Text', p.colorText || '#F4F1EA', textG, base, zRoad);
    const mesh = mergeParts(parts);
    // Laser: cut the outline, fill-engrave streets and text, line-engrave water edges.
    const minY = MeshLib.boundsPts(baseG[0].outer).minY;
    const shift = g => g.map(q => [q[0], q[1] - minY + 1]);
    const lpaths = [];
    baseG.forEach(g => lpaths.push({ pts: shift(g.outer), closed: true, layer: 'cut' }));
    roads.concat(textG, builds).forEach(g => { lpaths.push({ pts: shift(g.outer), closed: true, layer: 'engrave-fill' }); g.holes.forEach(h => lpaths.push({ pts: shift(h), closed: true, layer: 'engrave-fill' })); });
    water.forEach(g => { lpaths.push({ pts: shift(g.outer), closed: true, layer: 'engrave' }); g.holes.forEach(h => lpaths.push({ pts: shift(h), closed: true, layer: 'engrave' })); });
    const sheetH = ob.maxY - minY + 2;
    const svg = Export.pathsToSvg(lpaths, { name: 'city-map', widthMm: size + 2, heightMm: sheetH, margin: 0 });
    const dxf = Export.pathsToDxf(lpaths, { name: 'city-map', heightMm: sheetH });
    mesh.translate(0, -minY + 1, 0);
    parts.forEach(pt => pt.mesh.translate(0, -minY + 1, 0));
    const swaps = [{ z: 0, color: 'Base colour', why: 'base' }];
    if (water.length) swaps.push({ z: base, color: 'Water colour', why: 'water' });
    if (parks.length) swaps.push({ z: zWater, color: 'Park colour', why: 'parks' });
    if (builds.length) swaps.push({ z: parks.length ? zPark : zWater, color: 'Building colour', why: 'buildings' });
    swaps.push({ z: builds.length ? zBuild : (parks.length ? zPark : (water.length ? zWater : base)), color: 'Street colour', why: 'streets, rim and text' });
    return Gen.finishExternal(mesh, 'city-map', {
      parts, laser: true, print: true, paths: lpaths, svg, dxf, sheetW: size + 2, sheetH,
      colorSwaps: swaps,
      info: { name: osm.name || '', roads: roadLines.length, water: water.length, parks: parks.length, buildings: builds.length, sample: !!osm.sample, radiusM }
    });
  }

  /* ---------- Star map (night sky for a date and place) ---------- */
  function julianDay(ms) { return ms / 86400000 + 2440587.5; }
  function gmstDeg(jd) {
    const d = jd - 2451545.0, T = d / 36525;
    let g = 280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - T * T * T / 38710000;
    g %= 360; if (g < 0) g += 360; return g;
  }
  function altAz(raDeg, decDeg, latDeg, lstDeg) {
    const H = (lstDeg - raDeg) * D2R, dec = decDeg * D2R, lat = latDeg * D2R;
    const sinAlt = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
    const alt = Math.asin(clamp(sinAlt, -1, 1));
    const az = Math.atan2(-Math.sin(H) * Math.cos(dec), Math.sin(dec) * Math.cos(lat) - Math.cos(dec) * Math.cos(H) * Math.sin(lat));
    return { alt: alt / D2R, az: ((az / D2R) + 360) % 360 };
  }
  function skyProject(sky, opts) {
    const jd = julianDay(opts.utcMs);
    const lst = (gmstDeg(jd) + opts.lon + 360) % 360;
    const R = opts.radius;
    const xy = (alt, az) => { const r = R * (90 - alt) / 90; return [-r * Math.sin(az * D2R), r * Math.cos(az * D2R)]; };
    const stars = [];
    sky.stars.forEach(s => {
      if (s[2] > opts.maxMag) return;
      const h = altAz(s[0], s[1], opts.lat, lst);
      if (h.alt <= 0.5) return;
      const q = xy(h.alt, h.az); stars.push({ x: q[0], y: q[1], mag: s[2] });
    });
    const lines = [];
    (opts.lines ? sky.lines : []).forEach(seg => {
      let cur = [];
      seg.forEach(pt => {
        const h = altAz(pt[0], pt[1], opts.lat, lst);
        if (h.alt > 1) cur.push(xy(h.alt, h.az));
        else { if (cur.length >= 2) lines.push(cur); cur = []; }
      });
      if (cur.length >= 2) lines.push(cur);
    });
    return { stars, lines, lst };
  }
  function sampleSky() {
    // A handful of bright stars so tests and the first preview work before sky.json loads.
    return {
      stars: [[101.29, -16.72, -1.46], [279.23, 38.78, 0.03], [213.92, 19.18, -0.05], [88.79, 7.41, 0.5], [78.63, -8.2, 0.13], [37.95, 89.26, 1.98],
        [114.83, 5.22, 0.34], [297.7, 8.87, 0.77], [310.36, 45.28, 1.25], [165.93, 61.75, 1.8], [165.46, 56.38, 2.37], [178.46, 53.69, 2.44], [183.86, 57.03, 3.3], [193.51, 55.96, 1.77], [200.98, 54.93, 2.27], [206.89, 49.31, 1.86]],
      lines: [[[165.93, 61.75], [165.46, 56.38], [178.46, 53.69], [183.86, 57.03], [165.93, 61.75]], [[183.86, 57.03], [193.51, 55.96], [200.98, 54.93], [206.89, 49.31]]],
      names: []
    };
  }

  function buildStarMap(p, ctx) {
    const sky = (p.sky && p.sky.stars) ? p.sky : sampleSky();
    if (p.style === 'lamp') return buildStarLamp(p, sky);
    const size = clamp(num(p.sizeMm, 140), 60, 300);
    const base = clamp(num(p.baseMm, 2.4), 1.2, 6);
    const style = p.style || 'holes';
    const maxMag = clamp(num(p.maxMag, 4.6), 2, 5.8);
    const lat = clamp(num(p.lat, 33.52), -89.9, 89.9), lon = clamp(num(p.lon, -86.81), -180, 180);
    const utcMs = isFinite(p.utcMs) ? p.utcMs : Date.UTC(2026, 11, 24, 3, 0, 0);
    const rim = 3;
    const R = size / 2;
    const Rsky = R - rim;
    const proj = skyProject(sky, { utcMs, lat, lon, radius: Rsky - 1.2, maxMag, lines: p.lines !== false });
    const minD = style === 'holes' ? 0.9 : 0.8;
    const starD = mag => clamp(2.6 - (mag + 1.5) * 0.3, minD, 2.6) * clamp(size / 140, 0.8, 1.6);
    const starRings = proj.stars.map(s => ({ outer: MeshLib.ccw(MeshLib.circle(s.x, s.y, starD(s.mag) / 2, s.mag < 1.5 ? 20 : 12)), holes: [] }));
    // Overlapping stars merge; tidy the joins so no hair-thin slivers are left in the mesh.
    const tidy = groups => {
      const C = clipperLib(), t = new C.PolyTree(), c = new C.Clipper();
      c.AddPaths(C.Clipper.CleanPolygons(groupsToPaths(groups), 0.03 * SC), C.PolyType.ptSubject, true);
      c.Execute(C.ClipType.ctUnion, t, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
      return treeToGroups(t);
    };
    const starsG = starRings.length ? tidy(gUnion(starRings)).map(g => ({ outer: g.outer, holes: [] })) : [];
    const lineW = clamp(num(p.lineW, 0.6), 0.4, 1.2);
    let linesG = proj.lines.length ? bufferLines(proj.lines.map(l => ({ pts: l, w: lineW }))) : [];
    const skyDisk = ring(MeshLib.ccw(MeshLib.circle(0, 0, Rsky, 180)));
    linesG = linesG.length ? gIntersect(linesG, skyDisk) : [];
    if (linesG.length && starsG.length) linesG = gDiff(linesG, offsetGroups(starsG, style === 'holes' ? 0.5 : 0.3));
    linesG = dropSlivers(linesG, 0.05);
    const outline = MeshLib.ccw(MeshLib.circle(0, 0, R, 200));
    let baseG = ring(outline);
    const title = String(p.title == null ? 'The night we met' : p.title).trim();
    const subtitle = String(p.subtitle || '').trim();
    let textG = [];
    if (title || subtitle) {
      const tabH = subtitle ? Math.max(22, size * 0.2) : Math.max(16, size * 0.13);
      const tab = labelTab({ minX: -R, minY: -R, w: size, h: size }, tabH, 'circle');
      baseG = gUnion(baseG.concat(ring(MeshLib.ccw(tab))));
      const maxW = size * 0.74;
      if (title) textG = textG.concat(textGroups(ctx.font, title, 0, -R - (subtitle ? tabH * 0.34 : tabH * 0.5), Math.min(tabH * (subtitle ? 0.3 : 0.45), size * 0.07), maxW));
      if (subtitle) textG = textG.concat(textGroups(ctx.font, subtitle, 0, -R - tabH * 0.72, Math.min(tabH * 0.17, size * 0.04), maxW));
    }
    const rimG = gDiff(ring(outline), skyDisk);
    const parts = [];
    const add = (name, color, groups, z0, z1) => {
      if (!groups.length) return;
      const m = new MeshLib.Mesh(); extrudeGroups(m, groups, z0, z1); parts.push({ name, color, mesh: m, groups });
    };
    const raise = clamp(num(p.raiseMm, 0.8), 0.4, 3);
    if (style === 'holes') {
      // Through-holes glow when the plaque sits in front of a light.
      const plate = starsG.length ? gDiff(baseG, starsG) : baseG;
      add('Night sky', p.colorBase || '#141B2D', plate, 0, base);
    } else {
      add('Night sky', p.colorBase || '#141B2D', baseG, 0, base);
      add('Stars', p.colorStars || '#F6E7A8', starsG, base, base + raise);
    }
    add('Constellations', p.colorLines || '#C9D3E8', linesG, base, base + raise * 0.6);
    add('Rim and text', p.colorText || '#F6E7A8', gUnion(rimG.concat(textG)), base, base + raise);
    const mesh = mergeParts(parts);
    // Laser: cut outline, fill-engrave stars, lines and text.
    const b = MeshLib.boundsPts(baseG[0].outer);
    const sh = pts => pts.map(q => [q[0] - b.minX + 1, q[1] - b.minY + 1]);
    const lpaths = [];
    baseG.forEach(g => lpaths.push({ pts: sh(g.outer), closed: true, layer: 'cut' }));
    lpaths.push({ pts: sh(MeshLib.circle(0, 0, Rsky, 180)), closed: true, layer: 'engrave' });
    starsG.concat(linesG, textG).forEach(g => { lpaths.push({ pts: sh(g.outer), closed: true, layer: 'engrave-fill' }); g.holes.forEach(h => lpaths.push({ pts: sh(h), closed: true, layer: 'engrave-fill' })); });
    const sheetW = b.w + 2, sheetH = b.h + 2;
    const svg = Export.pathsToSvg(lpaths, { name: 'star-map', widthMm: sheetW, heightMm: sheetH, margin: 0 });
    const dxf = Export.pathsToDxf(lpaths, { name: 'star-map', heightMm: sheetH });
    mesh.translate(-b.minX + 1, -b.minY + 1, 0);
    parts.forEach(pt => pt.mesh.translate(-b.minX + 1, -b.minY + 1, 0));
    const swaps = style === 'holes'
      ? [{ z: 0, color: 'Dark blue or black', why: 'night sky plate' }, { z: base, color: 'Gold or white', why: 'constellations, rim and text' }]
      : [{ z: 0, color: 'Dark blue or black', why: 'night sky plate' }, { z: base, color: 'Gold or white', why: 'stars, lines, rim and text' }];
    return Gen.finishExternal(mesh, 'star-map', {
      parts, laser: true, print: true, paths: lpaths, svg, dxf, sheetW, sheetH, colorSwaps: swaps,
      info: { stars: proj.stars.length, lines: proj.lines.length, lst: proj.lst }
    });
  }

  // Full-size lampshade with the same sky (js/bw-lampshade.js).
  function buildStarLamp(p, sky) {
    const Lamp = isNode ? require('./bw-lampshade.js') : root.BWLampshade;
    const unionShapes = (add, cut) => gDiff(gUnion(add.map(s => ({ outer: MeshLib.ccw(s), holes: [] }))), cut.map(s => ({ outer: MeshLib.ccw(s), holes: [] })));
    const lamp = Lamp.build(Object.assign({}, p, { sky, utcMs: isFinite(p.utcMs) ? p.utcMs : Date.UTC(2026, 11, 24, 3) }), { altAz, gmstDeg, julianDay, unionShapes });
    return Gen.finishExternal(lamp.mesh, 'star-lampshade', { lamp, info: lamp.info, laser: false, print: lamp.piece !== 'all' });
  }

  const CATALOG = [
    { id: 'terrain', name: '3D Terrain Map', badge: 'Premium · 3D', desc: 'Any mountain, lake, park or US state as a raised relief map from real elevation data. Rectangle, circle, hexagon, heart or state shape, with a 4-colour swap guide.', print: true, laser: false, premium: true, credit: 'Elevation: AWS Terrain Tiles (USGS 3DEP, SRTM, GMTED2010 and other public sources). State borders: US Census Bureau, via us-atlas.' },
    { id: 'city', name: 'City Street Map', badge: 'Premium · 3D + Laser', desc: 'Every street of any town from OpenStreetMap, with water, parks and optional buildings. Multicolour 3MF, title plate, and a laser engrave file.', print: true, laser: true, premium: true, credit: 'Map data © OpenStreetMap contributors (ODbL), served by OpenFreeMap © OpenMapTiles. Keep the OpenStreetMap credit with prints you sell, for example in the listing or on the back of the print.' },
    { id: 'stars', name: 'Star Map Night Light', badge: 'Premium · 3D + Laser', desc: 'The real night sky over any place on any date. Backlit plaque or a full-size lampshade, with star holes, constellations and a custom message.', print: true, laser: true, premium: true, credit: 'Star positions: XHIP catalogue via d3-celestial (BSD-3-Clause, Olaf Frohn). Constellation lines: IAU.' }
  ];
  const BUILDERS = { terrain: buildTerrain, city: buildCity, stars: buildStarMap };

  const api = {
    CATALOG, BUILDERS, decodeMvt, mvtToFeatures, mvtGeometry, buildTerrain, buildCity, buildStarMap, heightfieldSolid, encode3mfParts, parseOsm, joinRings,
    skyProject, altAz, gmstDeg, julianDay, sampleTerrain, sampleOsm, shapeRing, bufferLines
  };
  if (Gen && Gen.register) CATALOG.forEach(c => Gen.register(c, BUILDERS[c.id]));
  if (isNode) module.exports = api;
  root.BWMaps = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
