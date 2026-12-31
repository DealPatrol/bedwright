/* Bedwright parametric build library.
   Every model here is original Bedwright geometry, generated on the device from the numbers below.
   Nothing is copied, traced or converted from another creator's model. Sizes come from public
   standards (battery, coin, card and screw dimensions, and the open MIT-licensed Gridfinity grid).
   Rules every model follows: closed solid, flat on the bed, no supports, no overlapping shells
   (the built-in slicer cancels areas where two shells overlap). */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const M = node ? require('./bw-mesh.js') : root.BWMesh;
  const CL = () => node ? require('../vendor/clipper.js') : root.ClipperLib;
  const SC = 10000, TAU = Math.PI * 2;

  /* ---------- 2D ---------- */
  const rr = (x, y, w, d, r) => M.roundedRect(x, y, w, d, r == null ? 3 : r, 6);
  const crr = (cx, cy, w, d, r) => rr(cx - w / 2, cy - d / 2, w, d, r);
  const circ = (x, y, r, n) => M.circle(x, y, r, n || Math.max(24, Math.min(96, Math.round(r * 5))));
  const ngon = (x, y, r, n, a0) => Array.from({ length: n }, (_, i) => { const a = (a0 || 0) + TAU * i / n; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
  const hexAF = (x, y, af) => ngon(x, y, af / Math.sqrt(3), 6, Math.PI / 6);
  const polar = (n, f) => Array.from({ length: n }, (_, i) => { const a = TAU * i / n, r = f(a); return [r * Math.cos(a), r * Math.sin(a)]; });
  const move = (p, x, y) => M.movePts(p, x, y);
  const rot = (p, a) => p.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
  const toC = ps => ps.map(p => p.map(q => ({ X: Math.round(q[0] * SC), Y: Math.round(q[1] * SC) })));
  function groups(tree) {
    const out = [], C = CL();
    const back = c => c.map(q => [q.X / SC, q.Y / SC]);
    const ex = C.JS.PolyTreeToExPolygons(tree);
    ex.forEach(e => { if (Math.abs(C.Clipper.Area(e.outer)) > SC * SC * 0.02) out.push({ o: back(e.outer), h: e.holes.filter(h => Math.abs(C.Clipper.Area(h)) > SC * SC * 0.02).map(back) }); });
    return out;
  }
  function bool(type, a, b) {
    const C = CL(), c = new C.Clipper(), t = new C.PolyTree();
    // Same winding for every input, so overlapping inputs join instead of cancelling.
    c.StrictlySimple = true;
    c.AddPaths(toC(a.map(M.ccw)), C.PolyType.ptSubject, true);
    if (b && b.length) c.AddPaths(toC(b.map(M.ccw)), C.PolyType.ptClip, true);
    c.Execute(C.ClipType[type], t, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    return groups(t);
  }
  const union = a => bool('ctUnion', a);
  const cut = (a, b) => bool('ctDifference', a, b);
  const both = (a, b) => bool('ctIntersection', a, b);
  function offset(paths, d, open) {
    const C = CL(), o = new C.ClipperOffset(2, 0.01 * SC), t = new C.PolyTree();
    o.AddPaths(toC(open ? paths : paths.map(M.ccw)), C.JoinType.jtRound, open ? C.EndType.etOpenRound : C.EndType.etClosedPolygon);
    o.Execute(t, d * SC);
    return groups(t);
  }
  const stroke = (pts, w) => offset([pts], w / 2, true);
  const arc = (x, y, r, a0, a1, n) => Array.from({ length: (n || 32) + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / (n || 32)) * Math.PI / 180; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
  const outs = g => g.map(x => x.o);

  /* ---------- 3D ---------- */
  // Ear clipping can drop points that sit exactly in line, which leaves a gap between a face and its
  // walls. Check the result, and if it is not closed try again with the outline turned a little.
  function faces(outer, holes) {
    holes = holes || [];
    const key = p => p[0] + ',' + p[1];
    const rim = new Set();
    [M.ccw(outer)].concat(holes.map(M.cw)).forEach(r => r.forEach((p, i) => rim.add(key(p) + '>' + key(r[(i + 1) % r.length]))));
    let best = null, bestMiss = Infinity;
    for (const ang of [0, 0.3711, 0.9173, 1.3337, 2.0719, 2.6111]) {
      const c = Math.cos(ang), s = Math.sin(ang), back = new Map();
      const turn = ps => ps.map(p => { const q = [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; back.set(key(q), p); return q; });
      const out = M.triangulate(turn(outer), holes.map(turn)).map(f => f.map(q => back.get(key(q))))
        .filter(([p, q, r]) => Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])) > 1e-9);
      const edges = new Set(); let miss = 0;
      out.forEach(f => f.forEach((p, i) => edges.add(key(p) + '>' + key(f[(i + 1) % 3]))));
      edges.forEach(e => { if (!rim.has(e)) { const [p, q] = e.split('>'); if (!edges.has(q + '>' + p)) miss++; } });
      rim.forEach(e => { if (!edges.has(e)) miss++; });
      if (miss < bestMiss) { best = out; bestMiss = miss; }
      if (!miss) break;
    }
    return best;
  }
  function extrude(mesh, outer, holes, z0, z1) {
    faces(outer, holes).forEach(([a, b, c]) => {
      mesh.tri([a[0], a[1], z1], [b[0], b[1], z1], [c[0], c[1], z1]);
      mesh.tri([a[0], a[1], z0], [c[0], c[1], z0], [b[0], b[1], z0]);
    });
    const o = M.ccw(outer); M.loftRings(mesh, o, o, z0, z1);
    holes.forEach(h => { const k = M.cw(h); M.loftRings(mesh, k, k, z0, z1); });
  }
  // Stack of flat bands. Shapes inside one band never overlap; bands touch face to face.
  function bands(list) {
    const mesh = new M.Mesh();
    list.forEach(([shape, z0, z1]) => {
      (Array.isArray(shape) ? shape : [shape]).forEach(g => extrude(mesh, g.o, g.h || [], z0, z1));
    });
    return mesh;
  }
  // One solid whose outside and through-holes change shape with height. A stack is [[points, z], ...].
  function lofted(outer, holes) {
    const mesh = new M.Mesh(); holes = holes || [];
    const wall = (stack, inward) => {
      for (let i = 0; i + 1 < stack.length; i++) {
        const a = M.ccw(stack[i][0]), b = M.ccw(stack[i + 1][0]);
        if (inward) M.loftRings(mesh, a.reverse(), b.reverse(), stack[i][1], stack[i + 1][1]);
        else M.loftRings(mesh, a, b, stack[i][1], stack[i + 1][1]);
      }
    };
    const cap = (k, up) => {
      const at = s => s[k < 0 ? s.length - 1 : 0];
      const z = at(outer)[1];
      faces(at(outer)[0], holes.map(h => at(h)[0])).forEach(f => {
        const p = f.map(q => [q[0], q[1], z]);
        up ? mesh.tri(p[0], p[1], p[2]) : mesh.tri(p[0], p[2], p[1]);
      });
    };
    wall(outer, false); holes.forEach(h => wall(h, true)); cap(0, false); cap(-1, true);
    return mesh;
  }
  // Open-top vessel: outside stack, inside stack that starts at the floor.
  function cup(outer, inner) {
    const mesh = new M.Mesh();
    const flat = (p, z, up) => faces(p, []).forEach(f => { const q = f.map(v => [v[0], v[1], z]); up ? mesh.tri(q[0], q[1], q[2]) : mesh.tri(q[0], q[2], q[1]); });
    flat(outer[0][0], outer[0][1], false);
    for (let i = 0; i + 1 < outer.length; i++) M.loftRings(mesh, outer[i][0], outer[i + 1][0], outer[i][1], outer[i + 1][1]);
    const O = outer[outer.length - 1], I = inner[inner.length - 1];
    faces(O[0], [I[0]]).forEach(f => { const q = f.map(v => [v[0], v[1], O[1]]); mesh.tri(q[0], q[1], q[2]); });
    for (let i = 0; i + 1 < inner.length; i++) M.loftRings(mesh, inner[i][0].slice().reverse(), inner[i + 1][0].slice().reverse(), inner[i][1], inner[i + 1][1]);
    flat(inner[0][0], inner[0][1], true);
    return mesh;
  }
  const revolve = (prof, n) => lofted(prof.map(([r, z]) => [circ(0, 0, r, n || 64), z]));
  const plate = (shape, h) => bands([[shape, 0, h]]);
  // Block with pockets: solid floor, then walls with the pocket outlines cut out.
  const tray = (o, pockets, floor, h) => bands([[{ o }, 0, floor], [cut([o], pockets), floor, h]]);
  const grid = (nx, ny, px, py, f) => { const a = []; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) a.push(f(i * px, j * py, i, j)); return a; };

  /* ---------- Catalogue ---------- */
  const families = [];
  const fam = (id, name, category, about, variants, make) => families.push({ id, name, category, about, variants, make });
  const mm = n => Number(n.toFixed(1)) + ' mm';

  // -- Gridfinity-compatible (42 mm grid, 7 mm height steps)
  const foot = (cx, cy) => lofted([[35.6, 0.8, 0], [37.2, 1.6, 0.8], [37.2, 1.6, 2.6], [41.5, 3.75, 4.75]].map(([s, r, z]) => [crr(cx, cy, s, s, r), z]));
  function gfBin(nx, ny, u, div, scoop) {
    const mesh = new M.Mesh(), W = nx * 42 - 0.5, D = ny * 42 - 0.5, H = u * 7, t = 1.2;
    grid(nx, ny, 42, 42, (x, y) => mesh.merge(foot(x + 20.75, y + 20.75)));
    const o = rr(0, 0, W, D, 3.75), cols = div || 1, cw = (W - t * (cols + 1)) / cols;
    const pockets = Array.from({ length: cols }, (_, i) => rr(t + i * (cw + t), t, cw, D - 2 * t, 2.55));
    return mesh.merge(bands([[{ o }, 4.75, 7], [{ o, h: pockets }, 7, H]]));
  }
  const gfSizes = [[1, 1], [2, 1], [3, 1], [4, 1], [2, 2], [3, 2], [4, 2], [3, 3], [4, 3], [4, 4]];
  const GF = 'Fits the open 42 mm Gridfinity grid. Print one 1×1 bin and test the fit before a full drawer. ';
  [[3, 'Low'], [6, 'Tall'], [9, 'Deep']].forEach(([u, n]) =>
    fam('gf-bin-' + n.toLowerCase(), n + ' grid bin', 'Gridfinity', GF + 'Open bin, ' + u * 7 + ' mm high, no stacking lip.',
      gfSizes.map(([x, y]) => [x + '×' + y, [x, y, u]]), p => gfBin(...p)));
  [2, 3, 4].forEach(k => fam('gf-divided-' + k, k + '-section grid bin', 'Gridfinity', GF + 'Bin with ' + k + ' equal sections for small parts.',
    [[1, 1], [2, 1], [2, 2], [3, 1], [3, 2], [4, 2]].filter(([x]) => x * 42 / k > 14).map(([x, y]) => [x + '×' + y, [x, y, 6, k]]), p => gfBin(...p)));
  fam('gf-baseplate', 'Grid baseplate', 'Gridfinity', GF + 'Lightweight drawer base that holds grid bins in place.',
    [[1, 1], [2, 1], [2, 2], [3, 2], [3, 3], [4, 2], [4, 3], [4, 4], [5, 4], [5, 5]].map(([x, y]) => [x + '×' + y, [x, y]]),
    ([x, y]) => lofted([[rr(0, 0, x * 42, y * 42, 4), 0], [rr(0, 0, x * 42, y * 42, 4), 4.4]],
      grid(x, y, 42, 42, (a, b) => [[36.3, 1.15, 0], [37.7, 1.85, 0.7], [37.7, 1.85, 2.5], [41.5, 3.75, 4.4]].map(([s, r, z]) => [crr(a + 21, b + 21, s, s, r), z]))));
  const gfBlock = (nx, ny, pockets, floor, H) => {
    const mesh = new M.Mesh(); grid(nx, ny, 42, 42, (x, y) => mesh.merge(foot(x + 20.75, y + 20.75)));
    const o = rr(0, 0, nx * 42 - 0.5, ny * 42 - 0.5, 3.75);
    return mesh.merge(bands([[{ o }, 4.75, floor], [cut([o], pockets), floor, H]]));
  };
  fam('gf-battery', 'Grid battery holder', 'Gridfinity', GF + 'Round pockets sized with clearance for the named cell.',
    [['AA 1×1', [1, 1, 15, 2]], ['AA 2×1', [2, 1, 15, 2]], ['AA 2×2', [2, 2, 15, 2]], ['AAA 1×1', [1, 1, 11.2, 3]], ['AAA 2×1', [2, 1, 11.2, 3]], ['18650 1×1', [1, 1, 19, 2]], ['18650 2×1', [2, 1, 19, 2]]],
    ([x, y, d, k]) => gfBlock(x, y, grid(x * k, y * k, 41.5 / k + 0.5 / k, 41.5 / k + 0.5 / k, (a, b) => circ(a + 20.75 / k, b + 20.75 / k, d / 2)), 7, 28));
  fam('gf-bits', 'Grid hex-bit holder', 'Gridfinity', GF + 'Pockets for 1/4 inch (6.35 mm) hex driver bits.',
    [['1×1, 16 bits', [1, 1]], ['2×1, 32 bits', [2, 1]], ['2×2, 64 bits', [2, 2]]],
    ([x, y]) => gfBlock(x, y, grid(x * 4, y * 4, 10.4, 10.4, (a, b) => hexAF(a + 5 + 0.1, b + 5 + 0.1, 6.8)), 8, 19));

  // -- Bento-style boxes
  const bentoLayouts = {
    '2 sections': [[0, 0, .5, 1], [.5, 0, .5, 1]],
    '3 sections': [[0, 0, .6, 1], [.6, 0, .4, .5], [.6, .5, .4, .5]],
    '4 sections': [[0, 0, .5, .6], [.5, 0, .5, .6], [0, .6, .35, .4], [.35, .6, .65, .4]],
    '5 sections': [[0, 0, .4, 1], [.4, 0, .3, .5], [.7, 0, .3, .5], [.4, .5, .3, .5], [.7, .5, .3, .5]],
    '6 sections': [[0, 0, 1 / 3, .5], [1 / 3, 0, 1 / 3, .5], [2 / 3, 0, 1 / 3, .5], [0, .5, 1 / 3, .5], [1 / 3, .5, 1 / 3, .5], [2 / 3, .5, 1 / 3, .5]]
  };
  const bentoSizes = [['Small', 120, 80, 35], ['Medium', 160, 110, 45], ['Large', 180, 130, 50]];
  const FOOD = 'Printed plastic is not automatically food safe; use removable liners for food. ';
  Object.keys(bentoLayouts).forEach(k => fam('bento-' + k[0], 'Bento box, ' + k, 'Bento boxes', FOOD + 'Matches the Bento lid of the same size.',
    bentoSizes.map(([n, w, d, h]) => [n, [w, d, h]]), ([w, d, h]) => {
      const t = 2, iw = w - t, id = d - t;
      return tray(rr(0, 0, w, d, 10), bentoLayouts[k].map(([x, y, a, b]) => rr(t + x * iw, t + y * id, a * iw - t, b * id - t, 7)), 2, h);
    }));
  fam('bento-lid', 'Bento box lid', 'Bento boxes', FOOD + 'Lift-off lid that wraps the outside of the box. Prints top down.',
    bentoSizes.map(([n, w, d]) => [n, [w, d]]), ([w, d]) => tray(rr(0, 0, w + 5, d + 5, 12.5), [rr(2.1, 2.1, w + 0.8, d + 0.8, 10.4)], 2, 11));

  // -- Vases and planters
  const vaseShape = {
    twist: ['Twisted vase', 'Six soft lobes that turn as they rise.', (a, t) => 1 + .09 * Math.cos(6 * (a + t * 1.1))],
    ribbed: ['Ribbed vase', 'Fine vertical ribs.', a => 1 + .035 * Math.cos(24 * a)],
    wave: ['Wave vase', 'Walls that ripple in and out.', (a, t) => 1 + .05 * Math.sin(t * TAU * 2.5)],
    star: ['Star spiral vase', 'Five-point spiral.', (a, t) => 1 + .15 * Math.cos(5 * (a + t * .9))],
    petal: ['Petal vase', 'Opens from round into eight petals.', (a, t) => 1 + .13 * t * Math.cos(8 * a)],
    hourglass: ['Hourglass vase', 'Smooth narrow waist.', (a, t) => 1 - .2 * Math.sin(Math.PI * t)],
    diamond: ['Faceted vase', 'Eight flat faces with a gentle twist.', (a, t) => { const s = TAU / 8, b = (((a + t * .7) % s) + s) % s - s / 2; return .96 * Math.cos(s / 2) / Math.cos(b) + .04; }]
  };
  Object.keys(vaseShape).forEach(k => { const [n, about, f] = vaseShape[k];
    fam('vase-' + k, n, 'Vases & planters', about + ' For dried or artificial stems; test for leaks before adding water.',
      [['80 mm tall', [24, 80]], ['120 mm tall', [32, 120]], ['160 mm tall', [40, 160]], ['200 mm tall', [48, 200]]], ([r, h]) => {
        const N = 40, w = 2, ring = (z, off) => { const t = z / h; return polar(120, a => r * (0.85 + .25 * t) * f(a, t) - off); };
        const O = [], I = []; for (let i = 0; i <= N; i++) { const z = h * i / N; O.push([ring(z, 0), z]); const zi = 2.4 + (h - 2.4) * i / N; I.push([ring(zi, w), zi]); }
        return cup(O, I);
      }); });
  const potSizes = [['60 mm', 60], ['80 mm', 80], ['100 mm', 100], ['130 mm', 130], ['160 mm', 160]];
  [['round', 'Round planter', 96, 0], ['hex', 'Hexagon planter', 6, 0], ['octagon', 'Octagon planter', 8, Math.PI / 8], ['lowpoly', 'Twisted low-poly planter', 10, .3]].forEach(([k, n, sides, tw]) =>
    fam('planter-' + k, n, 'Vases & planters', 'Five drain holes. Use with the matching saucer size.', potSizes.map(([l, d]) => [l, d]), d => {
      const h = d * .9, g = (r, z) => ngon(0, 0, r, sides, k === 'lowpoly' ? tw * z / h : tw), r0 = d * .36, r1 = d / 2, w = 2.4, at = z => r0 + (r1 - r0) * z / h;
      const drains = [circ(0, 0, 3, 24)].concat([0, 1, 2, 3].map(i => circ(r0 * .5 * Math.cos(i * TAU / 4), r0 * .5 * Math.sin(i * TAU / 4), 3, 24)));
      const N = k === 'lowpoly' ? 6 : 1, zs = Array.from({ length: N + 1 }, (_, i) => 3 + (h - 3) * i / N);
      const base = lofted([[g(at(0), 0), 0], [g(at(3), 3), 3]], drains.map(c => [[c, 0], [c, 3]]));
      return base.merge(lofted(zs.map(z => [g(at(z), z), z]), [zs.map(z => [g(at(z) - w, z), z])]));
    }));
  fam('saucer', 'Planter saucer', 'Vases & planters', 'Drip tray for the planter with the same size name.', potSizes.map(([l, d]) => [l, d]),
    d => cup([[circ(0, 0, d * .46, 96), 0], [circ(0, 0, d * .5, 96), 12]], [[circ(0, 0, d * .46 - 1.4, 96), 2.4], [circ(0, 0, d * .5 - 2.2, 96), 12]]));
  fam('plant-label', 'Plant marker stake', 'Vases & planters', 'Flat garden marker with a space to write on.', [['80 mm', 80], ['110 mm', 110], ['140 mm', 140]],
    l => plate(union([rr(0, 0, 34, 22, 4), [[13, 5], [13, -l + 32], [17, -l + 22], [21, -l + 32], [21, 5]]]), 2.4));
  fam('seed-tray', 'Seed starter tray', 'Vases & planters', 'Cells with a drain hole in each.', [['2×3', [2, 3]], ['3×4', [3, 4]], ['4×5', [4, 5]]], ([x, y]) => {
    const p = 38, o = rr(0, 0, x * p + 2, y * p + 2, 4);
    return bands([[{ o, h: grid(x, y, p, p, (a, b) => circ(a + 20, b + 20, 3, 24)) }, 0, 1.6], [{ o, h: grid(x, y, p, p, (a, b) => rr(a + 2, b + 2, p - 2, p - 2, 5)) }, 1.6, 40]]);
  });

  // -- Phone, tablet and desk
  const side = (pts, t, w) => plate(stroke(pts, t), w);
  const stand = (depth, back, lip, slot) => { const a = 68 * Math.PI / 180, bx = 10 + slot; return [[0, 14 + lip], [0, 14], [bx, 10], [bx + back * Math.cos(a), 10 + back * Math.sin(a)]]; };
  function deviceStand(slot, back, width, depth) {
    const line = stand(depth, back, 10, slot), top = line[3], mid = [line[2][0] + (top[0] - line[2][0]) * .62, line[2][1] + (top[1] - line[2][1]) * .62];
    return plate(union([].concat(outs(stroke(line, 4)), outs(stroke([[0, 14], [0, 2], [depth, 2], mid], 4)))).map(g => ({ o: g.o, h: g.h })), width);
  }
  fam('phone-stand', 'Phone stand', 'Desk & tech', 'Upright stand with a front lip. Prints on its side.', [['Slim, 50 mm wide', [12, 85, 50, 75]], ['Standard, 65 mm wide', [14, 95, 65, 80]], ['Thick case, 70 mm wide', [18, 95, 70, 85]]], p => deviceStand(...p));
  fam('tablet-stand', 'Tablet stand', 'Desk & tech', 'Wider, taller stand for tablets and cookbooks. Prints on its side.', [['90 mm wide', [16, 130, 90, 110]], ['120 mm wide', [20, 150, 120, 125]]], p => deviceStand(...p));
  fam('laptop-dock', 'Vertical laptop dock', 'Desk & tech', 'Holds a closed laptop upright. Measure the closed thickness and add 1–2 mm.', [14, 16, 18, 20, 23, 26].map(s => [s + ' mm slot', s]),
    s => tray(rr(0, 0, 90 + s, 110, 8), [[[45, -5], [45 + s, -5], [45 + s, 115], [45, 115]]], 6, 40));
  fam('under-desk-hook', 'Desk-edge headphone hook', 'Desk & tech', 'Slides onto the edge of a desk. Light items only.', [16, 18, 20, 25, 30, 35].map(s => [s + ' mm desk', s]),
    s => { const g = s + .8 + 5; return side([[45, g], [0, g], [0, 0], [45, 0], [45, -30], ...arc(30, -30, 15, 0, -180, 24).slice(1)], 5, 30); });
  fam('cable-comb', 'Cable comb', 'Desk & tech', 'Push cables into the slots to keep them in a row.', [['4 slots, 4 mm', [4, 4]], ['6 slots, 4 mm', [6, 4]], ['8 slots, 4 mm', [8, 4]], ['4 slots, 6 mm', [4, 6]], ['6 slots, 6 mm', [6, 6]]],
    ([n, d]) => { const p = d + 4; return plate(cut([rr(0, 0, n * p + 4, d + 10, 3)], [].concat(...Array.from({ length: n }, (_, i) => { const x = 4 + d / 2 + i * p; return [circ(x, 4 + d / 2, d / 2, 32), [[x - d * .36, 4 + d / 2], [x + d * .36, 4 + d / 2], [x + d * .36, d + 20], [x - d * .36, d + 20]]]; }))), 6); });
  fam('cable-clip', 'Desk cable clip', 'Desk & tech', 'Flat back for double-sided tape. Prints on its side.', [4, 5, 6, 8, 10].map(d => [d + ' mm cable', d]),
    d => plate(union([].concat(outs(stroke(arc(0, d / 2 + 3, d / 2 + 1.2, 125, 415, 48), 2.4)), [rr(-d / 2 - 7, 0, d + 14, 2.4, 1)])), 14));
  fam('cable-winder', 'Cord winder', 'Desk & tech', 'Flat bobbin with notches that hold the ends.', [['60 mm', 60], ['80 mm', 80], ['100 mm', 100]],
    l => plate(cut([rr(0, 0, l, l * .55, 6)], [crr(l / 2, 0, l * .55, l * .3, 5), crr(l / 2, l * .55, l * .55, l * .3, 5), crr(5, l * .275, 14, 3, 1), crr(l - 5, l * .275, 14, 3, 1)]), 3));
  fam('desk-grommet', 'Desk cable grommet', 'Desk & tech', 'Lines a round desk hole. Prints flange down.', [35, 40, 50, 60, 80].map(d => [d + ' mm hole', d]),
    d => { const r = d / 2 - .3, h = circ(0, 0, r - 2.4, 96); return bands([[{ o: circ(0, 0, d / 2 + 6, 96), h: [h] }, 0, 2.4], [{ o: circ(0, 0, r, 96), h: [h] }, 2.4, 20]]); });
  fam('card-stand', 'Business card holder', 'Desk & tech', 'Slot for a stack of standard business cards.', [['20 cards', 9], ['40 cards', 17], ['60 cards', 25]],
    s => bands([[{ o: rr(0, 0, 97, s + 26, 5) }, 0, 4], [cut([rr(0, 0, 97, s + 26, 5)], [rr(3, 13, 91, s, 1), rr(22, -5, 53, 20, 5)]), 4, 28]]));
  const slotBlock = (id, name, about, vars, sw, sd, px, py, h, deep) => fam(id, name, 'Desk & tech', about, vars, ([x, y]) =>
    tray(rr(0, 0, x * px + 6, y * py + 6, 4), grid(x, y, px, py, (a, b) => crr(a + px / 2 + 3, b + py / 2 + 3, sw, sd, .4)), h - deep, h));
  slotBlock('sd-holder', 'SD card holder', 'Upright slots for full-size SD cards.', [['5 cards', [1, 5]], ['10 cards', [2, 5]], ['20 cards', [2, 10]]], 24.8, 2.8, 29, 7, 18, 14);
  slotBlock('microsd-holder', 'microSD card holder', 'Upright slots for microSD cards.', [['8 cards', [2, 4]], ['18 cards', [3, 6]], ['32 cards', [4, 8]]], 11.6, 1.4, 15, 6, 11, 8);
  slotBlock('usb-holder', 'USB stick holder', 'Slots for USB-A plugs.', [['4 sticks', [2, 2]], ['8 sticks', [2, 4]], ['12 sticks', [3, 4]]], 12.8, 5.2, 24, 14, 16, 12.4);
  fam('pen-block', 'Pen and marker block', 'Desk & tech', 'Straight block with round pockets.', [['6 pens, 12 mm', [3, 2, 12]], ['12 pens, 12 mm', [4, 3, 12]], ['6 markers, 18 mm', [3, 2, 18]], ['12 markers, 18 mm', [4, 3, 18]], ['24 pencils, 9 mm', [6, 4, 9]]],
    ([x, y, d]) => tray(rr(0, 0, x * (d + 5) + 5, y * (d + 5) + 5, 6), grid(x, y, d + 5, d + 5, (a, b) => circ(a + d / 2 + 5, b + d / 2 + 5, d / 2)), 3, 40));
  fam('honeycomb-cup', 'Honeycomb pencil cup', 'Desk & tech', 'Seven joined hexagon cells.', [['24 mm cells, 80 mm', [24, 80]], ['30 mm cells, 95 mm', [30, 95]]],
    ([c, h]) => { const p = c + 2, cs = [[0, 0]].concat([0, 1, 2, 3, 4, 5].map(i => [p * Math.cos(i * TAU / 6), p * Math.sin(i * TAU / 6)])); const o = union(cs.map(([x, y]) => hexAF(x, y, c + 4.4))); const holes = cs.map(([x, y]) => hexAF(x, y, c)); return bands([[o, 0, 2.4], [cut(outs(o), holes), 2.4, h]]); });
  fam('bookend', 'Bookend', 'Desk & tech', 'L-shaped bookend with a cut-out. Prints on its side.', [['90 mm', [90, 70]], ['120 mm', [120, 90]], ['150 mm', [150, 110]]],
    ([h, w]) => plate(union([[[0, 0], [h * .75, 0], [h * .75, 4], [4, 4], [4, h], [0, h]], ...outs(stroke([[3, h * .5], [h * .45, 3]], 4))]), w * .8));
  fam('monitor-foot', 'Stackable riser block', 'Desk & tech', 'Solid block to raise light desk items. Not for heavy furniture.', [['20 mm', 20], ['30 mm', 30], ['40 mm', 40], ['60 mm', 60]],
    h => lofted([[crr(0, 0, 60, 60, 8), 0], [crr(0, 0, 54, 54, 6), h]]));

  // -- Workshop
  const holesRow = (ds, h, gap) => { let x = 6; const c = ds.map(d => { const v = [x + d / 2, d]; x += d + gap; return v; }); return tray(rr(0, 0, x - gap + 6, Math.max(...ds) + 12, 4), c.map(([a, d]) => circ(a, Math.max(...ds) / 2 + 6, d / 2)), 3, h); };
  fam('drill-index', 'Drill bit stand', 'Workshop', 'Stepped holes, each 0.4 mm over the bit size.', [['1–6 mm', [1, 2, 3, 4, 5, 6]], ['1–10 mm', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]], ['3–13 mm', [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]]], ds => holesRow(ds.map(d => d + .4), 25, 5));
  fam('hex-key', 'Hex key stand', 'Workshop', 'Holds the short legs of metric hex keys.', [['1.5–6 mm', [1.5, 2, 2.5, 3, 4, 5, 6]], ['1.5–10 mm', [1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]]], ds => holesRow(ds.map(d => d * 1.155 + .5), 22, 8));
  fam('bit-block', 'Hex-bit block', 'Workshop', 'Pockets for 1/4 inch hex driver bits.', [['10 bits', [5, 2]], ['20 bits', [5, 4]], ['40 bits', [10, 4]], ['60 bits', [10, 6]]],
    ([x, y]) => tray(rr(0, 0, x * 11 + 5, y * 11 + 5, 3), grid(x, y, 11, 11, (a, b) => hexAF(a + 8, b + 8, 6.8)), 2, 14));
  fam('socket-tray', 'Socket tray', 'Workshop', 'Round pockets. Pick by the outside diameter of your sockets.', [['8 × 18 mm', [4, 2, 18]], ['10 × 22 mm', [5, 2, 22]], ['8 × 26 mm', [4, 2, 26]], ['6 × 32 mm', [3, 2, 32]]],
    ([x, y, d]) => tray(rr(0, 0, x * (d + 4) + 4, y * (d + 4) + 4, 4), grid(x, y, d + 4, d + 4, (a, b) => circ(a + d / 2 + 4, b + d / 2 + 4, d / 2 + .3)), 2, 16));
  const cells = { 'AA': 14.9, 'AAA': 11, '18650': 18.9, 'C': 26.8, 'D': 34.8, 'CR123A': 17.4 };
  Object.keys(cells).forEach(k => fam('battery-' + k.toLowerCase(), k + ' battery tray', 'Workshop', 'Upright storage for ' + k + ' cells. Keep the ends from touching metal.',
    (cells[k] > 25 ? [[2, 2], [3, 2], [4, 2]] : [[4, 2], [4, 3], [6, 4]]).map(([x, y]) => [x * y + ' cells', [x, y]]),
    ([x, y]) => { const d = cells[k], p = d + 2.4; return tray(rr(0, 0, x * p + 2.4, y * p + 2.4, 4), grid(x, y, p, p, (a, b) => circ(a + d / 2 + 2.4, b + d / 2 + 2.4, d / 2)), 2, 25); }));
  slotBlockCoin('coin-cell', 'Coin cell holder', [['CR2032 × 8', [20.8, 3.9, 8]], ['CR2025 × 8', [20.8, 3.2, 8]], ['CR2016 × 8', [20.8, 2.3, 8]], ['CR2450 × 6', [25.3, 5.7, 6]]]);
  function slotBlockCoin(id, name, vars) { fam(id, name, 'Workshop', 'Upright slots for coin cells. Keep coin cells away from children.', vars, ([d, t, n]) => tray(rr(0, 0, d + 8, n * (t + 3) + 5, 3), grid(1, n, 1, t + 3, (a, b) => crr(d / 2 + 4, b + t / 2 + 4, d, t, .3)), 3, 13)); }
  const screws = [[3, 5.5], [4, 7], [5, 8], [6, 10], [8, 13], [10, 16]];
  fam('washer', 'Plastic washer', 'Workshop', 'Light-duty washer, 2 mm thick.', screws.map(([m]) => ['M' + m, m]), m => plate({ o: circ(0, 0, m * 1.1 + 1.5, 64), h: [circ(0, 0, m / 2 + .25, 48)] }, 2));
  fam('spacer', 'Round spacer', 'Workshop', 'Standoff tube for light-duty projects.', [].concat(...[3, 4, 5, 6].map(m => [5, 10, 20].map(h => ['M' + m + ' × ' + h + ' mm', [m, h]]))), ([m, h]) => plate({ o: circ(0, 0, m / 2 + 2.6, 64), h: [circ(0, 0, m / 2 + .25, 48)] }, h));
  const lobes = (r, n, d) => polar(120, a => r - d + d * Math.cos(n * a));
  fam('star-knob', 'Star knob', 'Workshop', 'Knob with a pocket for a hex nut and a through hole for the bolt.', screws.slice(1, 5).map(([m, af]) => ['M' + m, [m, af]]),
    ([m, af]) => { const o = lobes(m * 2.2 + 8, 6, 2.4), h = [circ(0, 0, m / 2 + .3, 48)]; return bands([[{ o, h }, 0, 5], [{ o, h: [hexAF(0, 0, af + .4)] }, 5, 5 + m * .9 + 2]]); });
  fam('thumb-wheel', 'Thumb wheel', 'Workshop', 'Knurled wheel that presses over a bolt head or nut.', screws.slice(0, 5).map(([m, af]) => ['M' + m, [m, af]]),
    ([m, af]) => { const o = lobes(af * .58 + 6, 20, .5), h = [circ(0, 0, m / 2 + .3, 48)]; return bands([[{ o, h }, 0, 2], [{ o, h: [hexAF(0, 0, af + .3)] }, 2, 2 + m * .8 + 1]]); });
  fam('door-wedge', 'Door wedge', 'Workshop', 'Solid wedge with a finger hole. Prints on its side.', [['20 mm', [100, 20]], ['30 mm', [120, 30]], ['40 mm', [140, 40]]],
    ([l, h]) => plate({ o: [[0, 0], [l, 0], [l, h], [0, 3]], h: [circ(l - h * .5, h * .46, h * .22, 40)] }, 35));
  fam('hose-adapter', 'Hose adapter', 'Workshop', 'Tapered tube that joins two hose sizes. Measure your hose first.', [['32 to 35 mm', [32, 35]], ['35 to 40 mm', [35, 40]], ['40 to 50 mm', [40, 50]], ['50 to 60 mm', [50, 60]], ['60 to 100 mm', [60, 100]]],
    ([a, b]) => { const k = (b - a) / 2 * 1.3 + 4, z = [[b, 0], [b, 30], [a, 30 + k], [a, 60 + k]]; return lofted(z.map(([d, h]) => [circ(0, 0, d / 2, 96), h]), [z.map(([d, h]) => [circ(0, 0, d / 2 - 2.4, 96), h])]); });
  fam('funnel', 'Funnel', 'Workshop', 'Prints wide end down. Not for hot liquids or food.', [['60 mm', [60, 12]], ['90 mm', [90, 16]], ['120 mm', [120, 20]]],
    ([d, s]) => { const c = (d - s) / 2 * 1.05, z = [[d, 0], [d, 4], [s, 4 + c], [s - 2, 4 + c + 28]]; return lofted(z.map(([q, h]) => [circ(0, 0, q / 2, 96), h]), [z.map(([q, h]) => [circ(0, 0, q / 2 - 1.8, 96), h])]); });
  fam('sanding-block', 'Sanding block', 'Workshop', 'Comfort-grip block for quarter-sheet paper.', [['Standard', [110, 60]], ['Small', [80, 45]]], ([l, w]) => lofted([[rr(0, 0, l, w, 2), 0], [rr(0, 0, l, w, 2), 8], [rr(6, 6, l - 12, w - 12, 8), 20], [rr(3, 3, l - 6, w - 6, 10), 26]]));
  fam('parts-tray', 'Sorting tray', 'Workshop', 'Shallow sections for screws and small parts.', [['2×2', [2, 2]], ['3×2', [3, 2]], ['4×3', [4, 3]], ['5×3', [5, 3]]], ([x, y]) => tray(rr(0, 0, x * 38 + 2, y * 38 + 2, 5), grid(x, y, 38, 38, (a, b) => rr(a + 2, b + 2, 36, 36, 6)), 1.6, 18));
  fam('nozzle-holder', '3D printer nozzle holder', 'Workshop', 'Holes for M6 nozzles, 0.4 mm clearance.', [['6 nozzles', [3, 2]], ['12 nozzles', [4, 3]], ['20 nozzles', [5, 4]]], ([x, y]) => tray(rr(0, 0, x * 13 + 4, y * 13 + 4, 3), grid(x, y, 13, 13, (a, b) => circ(a + 8.5, b + 8.5, 3.2, 32)), 2, 10));

  // -- Kitchen, bath and home
  fam('wall-hook', 'Tape-on wall hook', 'Home', 'Flat back for mounting tape. Light items only. Prints on its side.', [['Small', [40, 14, 14]], ['Medium', [55, 20, 18]], ['Large', [75, 28, 24]]],
    ([h, r, w]) => side([[0, h], [0, r], ...arc(r, r, r, 180, 360, 28).slice(1), [2 * r, r + 6]], 4, w));
  fam('s-hook', 'S hook', 'Home', 'Light-duty hook for rails and wire racks.', [['40 mm', 9], ['60 mm', 14], ['90 mm', 21]], r => plate(stroke([...arc(0, r, r, 170, -90, 40), ...arc(0, -r, r, 90, 350, 40).slice(1)], 4.4), 8));
  fam('rail-hook', 'Over-door hook', 'Home', 'Hangs over the top of a door. Measure the door first. Light items only.', [35, 38, 40, 44].map(s => [s + ' mm door', s]),
    s => side([[0, -30], [0, 0], [s + 4, 0], [s + 4, -70], ...arc(s + 4 + 16, -70, 16, 180, 360, 28).slice(1), [s + 36, -62]], 3.6, 25));
  fam('soap-dish', 'Draining soap dish', 'Home', 'Slotted base that lets water out.', [['100 × 70 mm', [100, 70]], ['120 × 85 mm', [120, 85]]],
    ([w, d]) => { const o = rr(0, 0, w, d, 12); const n = Math.floor((d - 24) / 9); return bands([[{ o, h: Array.from({ length: n }, (_, i) => M.pill(14, 12 + i * 9 + (d - 24 - n * 9) / 2 + 2.5, w - 28, 4, 6)) }, 0, 3], [{ o, h: [rr(2.4, 2.4, w - 4.8, d - 4.8, 9.6)] }, 3, 18]]); });
  fam('toothbrush-stand', 'Toothbrush stand', 'Home', 'Drain-through base, wide holes.', [['2 brushes', 2], ['4 brushes', 4]], n => { const w = n * 22 + 10, o = rr(0, 0, w, 40, 8); return bands([[{ o, h: grid(n, 1, 22, 1, a => circ(a + 16, 20, 3, 24)) }, 0, 3], [{ o, h: grid(n, 1, 22, 1, a => circ(a + 16, 20, 8.5, 48)) }, 3, 60]]); });
  fam('tube-squeezer', 'Tube squeezer key', 'Home', 'Slide onto a tube and wind it up.', [['50 mm', 50], ['65 mm', 65]], w => plate(union([rr(0, 0, w + 14, 12, 4), M.pill(w / 2 - 6, -34, 26, 40, 8)]).map(g => ({ o: g.o, h: [rr(7, 5, w, 2, .6)] })), 8));
  const FT = 'Printed plastic is not automatically food safe. ';
  fam('napkin-ring', 'Napkin ring', 'Home', 'Faceted ring.', [['40 mm', 40], ['45 mm', 45], ['50 mm', 50]], d => { const f = (z, off) => ngon(0, 0, d / 2 + 3 + off, 12, z * .02); return lofted([[f(0, 0), 0], [f(10, 2), 10], [f(20, 0), 20]], [[[circ(0, 0, d / 2, 72), 0], [circ(0, 0, d / 2, 72), 10], [circ(0, 0, d / 2, 72), 20]]]); });
  fam('tealight', 'LED tea light holder', 'Home', 'For battery LED tea lights only. Never use a flame.', [['Round', 96], ['Hexagon', 6], ['Octagon', 8]], n => cup([[ngon(0, 0, 32, n), 0], [ngon(0, 0, 28, n, n < 20 ? .25 : 0), 28]], [[circ(0, 0, 20, n < 20 ? n * 8 : 96), 12], [circ(0, 0, 20, n < 20 ? n * 8 : 96), 28]].map((s, i) => s)));
  fam('trivet', 'Pattern coaster', 'Home', 'Open pattern coaster for cool drinks. PLA softens under hot mugs.', [['Rings, 90 mm', 'rings'], ['Honeycomb, 90 mm', 'hex'], ['Sunburst, 90 mm', 'sun'], ['Waves, 90 mm', 'dots']], k => {
    const R = 45, inner = circ(0, 0, R - 4, 96); let holes = [];
    if (k === 'hex') grid(13, 13, 1, 1, (a, b) => { const x = (a - 6) * 10 + (Math.abs(b - 6) % 2) * 5, y = (b - 6) * 8.66; if (Math.hypot(x, y) < R - 8) holes.push(hexAF(x, y, 8)); });
    if (k === 'dots') grid(13, 13, 1, 1, (a, b) => { const x = (a - 6) * 9, y = (b - 6) * 9; if (Math.hypot(x, y) < R - 8) holes.push(circ(x, y, 2 + 1.4 * Math.sin(a * .9) * Math.cos(b * .9) + .4, 24)); });
    if (k === 'sun') for (let i = 0; i < 18; i++) { const a = i * TAU / 18; holes.push(rot([[14, -1], [38, -4], [40, 0], [38, 4], [14, 1]], a)); }
    if (k === 'rings') [10, 19, 28, 37].forEach((r, j) => { for (let i = 0; i < 4; i++) holes.push(stroke(arc(0, 0, r, i * 90 + 12 + j * 22, i * 90 + 78 + j * 22, 20), 4)[0].o); });
    return bands([[{ o: circ(0, 0, R, 96) }, 0, 1.2], [cut([circ(0, 0, R, 96)], holes), 1.2, 4]]); });
  fam('drawer-divider', 'Drawer divider set piece', 'Home', 'Cross-lap strip. Print several and slot them together.', [['120 mm', [120, 2]], ['160 mm', [160, 3]], ['200 mm', [200, 4]]], ([l, n]) => plate(cut([rr(0, 0, l, 45, 1)], Array.from({ length: n }, (_, i) => { const x = l * (i + 1) / (n + 1); return [[x - 1.3, 22.5], [x + 1.3, 22.5], [x + 1.3, 60], [x - 1.3, 60]]; })), 2));
  fam('furniture-cup', 'Furniture leg cup', 'Home', 'Protects floors under round legs.', [20, 25, 30, 40, 50].map(d => [d + ' mm leg', d]), d => cup([[circ(0, 0, d / 2 + 5, 96), 0], [circ(0, 0, d / 2 + 3, 96), 14]], [[circ(0, 0, d / 2 + .5, 96), 4], [circ(0, 0, d / 2 + .5, 96), 14]]));
  fam('key-bowl', 'Wave catch-all bowl', 'Home', 'Wavy bowl for keys and change.', [['100 mm', 50], ['130 mm', 65], ['160 mm', 80]], R => { const h = R * .55, f = (t, off) => polar(120, a => (R * (.6 + .4 * t)) * (1 + .06 * t * Math.cos(9 * a)) - off), N = 12, O = [], I = []; for (let i = 0; i <= N; i++) { const t = i / N; O.push([f(t, 0), t * h]); const zi = 2.4 + (h - 2.4) * t; I.push([f(zi / h, 2.4), zi]); } return cup(O, I); });
  const frame = (w, d, b) => { const o = rr(0, 0, w + 2 * b, d + 2 * b, 3); return bands([[{ o, h: [rr(b + 4, b + 4, w - 8, d - 8, 1)] }, 0, 3], [{ o, h: [rr(b - .5, b - .5, w + 1, d + 1, 1)] }, 3, 7]]); };
  fam('photo-frame', 'Photo frame front', 'Home', 'Recess in the back holds the photo and a card backing.', [['2 × 3 in', [51, 76, 10]], ['3.5 × 5 in', [89, 127, 14]], ['4 × 6 in', [102, 152, 16]], ['5 × 7 in', [127, 178, 15]]], p => frame(...p));

  // -- Games
  fam('card-tray', 'Playing card tray', 'Games & hobby', 'Tray for poker-size cards (63.5 × 88.9 mm).', [['1 deck', 1], ['2 decks', 2]], n => { const p = 70, o = rr(0, 0, n * p + 3, 97, 4); return bands([[{ o }, 0, 2], [cut([o], grid(n, 1, p, 1, a => rr(a + 3, 3, 67, 91, 1)).concat(grid(n, 1, p, 1, a => crr(a + 36.5, 0, 26, 30, 8)))), 2, 22]]); });
  fam('deck-box', 'Deck box', 'Games & hobby', 'Open-top box for sleeved cards (up to 68 × 93 mm).', [['60 cards', 45], ['100 cards', 72]], t => tray(rr(0, 0, 73, t + 5, 4), [rr(2.2, 2.2, 68.6, t + .6, 2)], 2, 78));
  fam('token-tray', 'Token tray', 'Games & hobby', 'Scoop-sized sections for board game pieces.', [['3 sections', 3], ['4 sections', 4]], n => tray(rr(0, 0, n * 42 + 2, 62, 6), grid(n, 1, 42, 1, a => rr(a + 2, 2, 40, 58, 14)), 1.6, 20));
  fam('dice-tray', 'Hexagon dice tray', 'Games & hobby', 'Low-wall rolling tray. Add felt to quiet it.', [['120 mm', 120], ['160 mm', 160], ['190 mm', 190]], d => tray(ngon(0, 0, d / 2, 6), [ngon(0, 0, d / 2 - 4, 6)], 2, 22));
  fam('checker', 'Checker piece', 'Games & hobby', 'Stackable game piece. Print 12 in each of two colors.', [['25 mm', 25], ['32 mm', 32], ['38 mm', 38]], d => { const o = lobes(d / 2, 24, .5); return bands([[{ o }, 0, 4], [{ o, h: [circ(0, 0, d / 2 - 3, 64)] }, 4, 6], [{ o: circ(0, 0, d / 2 - 5.5, 64) }, 4, 6]]); });
  fam('pawn', 'Game pawn', 'Games & hobby', 'Turned-style pawn for board games.', [['25 mm', 25], ['35 mm', 35], ['50 mm', 50]], h => { const s = h / 35, p = [[9, 0], [9, 3], [7, 5], [4.2, 12], [3.4, 19], [5.6, 21.2], [5.6, 22.2], [4.2, 23.6]]; for (let i = 0; i <= 10; i++) { const a = -48 + i * 13; p.push([6.2 * Math.cos(a * Math.PI / 180), 28.2 + 6.2 * Math.sin(a * Math.PI / 180)]); } return revolve(p.filter((q, i) => !i || q[1] > p[i - 1][1]).map(([r, z]) => [Math.max(.5, r) * s, z * s])); });
  const coins = [['Penny', 19.05], ['Nickel', 21.21], ['Dime', 17.91], ['Quarter', 24.26]];
  fam('coin-holder', 'Coin tube stand', 'Games & hobby', 'One pocket for each US coin: penny, nickel, dime, quarter.', [['25 mm deep', 28], ['45 mm deep', 48]], h => holesRow(coins.map(c => c[1] + 1), h, 5));
  fam('paint-rack', 'Paint bottle rack', 'Games & hobby', 'Pick by bottle diameter.', [['26 mm × 10', [5, 2, 26]], ['26 mm × 15', [5, 3, 26]], ['34 mm × 8', [4, 2, 34]], ['37 mm × 8', [4, 2, 37]]], ([x, y, d]) => tray(rr(0, 0, x * (d + 4) + 4, y * (d + 4) + 4, 5), grid(x, y, d + 4, d + 4, (a, b) => circ(a + d / 2 + 4, b + d / 2 + 4, d / 2 + .5)), 2, 22));
  fam('gear', 'Decorative gear', 'Games & hobby', 'Display gear for steampunk crafts and signs. Not a load-bearing part.', [['12 teeth, 40 mm', [12, 40]], ['18 teeth, 60 mm', [18, 60]], ['24 teeth, 80 mm', [24, 80]], ['36 teeth, 120 mm', [36, 120]]], ([n, d]) => {
    const R = d / 2, m = R / (n / 2 + 1), r = R - 2.2 * m, o = []; for (let i = 0; i < n; i++) { const c = TAU * i / n, s = TAU / n; [[r, -.30], [R, -.13], [R, .13], [r, .30]].forEach(([q, k]) => o.push([q * Math.cos(c + k * s), q * Math.sin(c + k * s)])); }
    const web = Array.from({ length: 5 }, (_, i) => circ(r * .58 * Math.cos(i * TAU / 5), r * .58 * Math.sin(i * TAU / 5), r * .22, 40)); return plate({ o, h: [circ(0, 0, r * .18, 40), ...web] }, 5); });

  // -- Gifts, jewelry and holidays
  const flower = (r, n, k) => polar(144, a => r * (1 - k + k * Math.abs(Math.cos(n * a / 2))));
  const flake = (R, seed) => { const arms = []; for (let i = 0; i < 6; i++) { const T = p => rot(p, i * TAU / 6); arms.push(...outs(stroke(T([[0, 0], [R - 1.5, 0]]), 3))); [[.45, .28], [.7, .2 + seed * .04]].slice(0, 2).forEach(([a, b]) => { arms.push(...outs(stroke(T([[R * a, 0], [R * (a + b * .5), R * b * .87]]), 2.6)), ...outs(stroke(T([[R * a, 0], [R * (a + b * .5), -R * b * .87]]), 2.6))); }); } if (seed) arms.push(ngon(0, 0, R * (.18 + seed * .07), 6)); return arms; };
  const loop = (y, r) => circ(0, y, r || 4.5, 32), loopHole = (y, r) => circ(0, y, r || 2.2, 24);
  const hang = (shapes, y, holes) => plate(cut(outs(union(shapes.concat([loop(y)]))), [loopHole(y)].concat(holes || [])), 3);
  fam('snowflake', 'Snowflake ornament', 'Gifts & holidays', 'Six-fold flake with a hanging loop.', [].concat(...[['Classic', 0], ['Star center', 1], ['Large center', 2]].map(([n, s]) => [30, 45].map(r => [n + ', ' + r * 2 + ' mm', [r, s]]))), ([r, s]) => hang(rotAll(flake(r, s)), r + 2));
  function rotAll(a) { return a.map(p => rot(p, Math.PI / 2)); }
  fam('bauble', 'Flat bauble ornament', 'Gifts & holidays', 'Cut-out bauble with a hanging loop.', [['Hearts', 'heart'], ['Stars', 'star'], ['Flower', 'flower'], ['Rays', 'rays']], k => {
    const R = 35; let h = []; if (k === 'heart') h = [0, 1, 2, 3, 4].map(i => rot(move(M.heart(16, 15, 40), -8, 12), i * TAU / 5)); if (k === 'star') h = [move(M.star(0, 0, 13, 5.5), 0, 0)].concat([0, 1, 2, 3, 4, 5].map(i => move(M.star(0, 0, 6.5, 2.8), 23 * Math.cos(i * TAU / 6), 23 * Math.sin(i * TAU / 6)))); if (k === 'flower') h = Array.from({ length: 8 }, (_, i) => rot(M.pill(10, -4.4, 20, 8.8, 8), i * TAU / 8)); if (k === 'rays') h = Array.from({ length: 12 }, (_, i) => rot([[9, -1.1], [30, -5], [30, 5], [9, 1.1]], i * TAU / 12));
    return hang([circ(0, 0, R, 96)], R + 2, h); });
  fam('tree-ornament', 'Tree ornament', 'Gifts & holidays', 'Layered tree outline with a loop.', [['60 mm', 1], ['90 mm', 1.5]], s => hang([[[-5, 0], [5, 0], [5, 8], [24, 8], [11, 24], [18, 24], [8, 38], [13, 38], [0, 56], [-13, 38], [-8, 38], [-18, 24], [-11, 24], [-24, 8], [-5, 8]].map(([x, y]) => [x * s, y * s])], 56 * s + 1.5));
  const shapes = { Heart: () => move(M.heart(36, 34, 90), -18, -18), Star: () => M.star(0, 0, 20, 9), Flower: () => flower(19, 6, .35), Moon: () => cut([circ(0, 0, 18, 72)], [circ(8, 5, 15, 72)])[0].o, Shield: () => [[-16, 16], [16, 16], [16, 0], [12, -11], [0, -20], [-12, -11], [-16, 0]], Drop: () => polar(96, a => 15).map(([x, y]) => y > 0 ? [x * Math.pow(1 - y / 15, .7) || 0, y * 1.6] : [x, y]).filter((p, i, A) => !i || Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) > .05), Gear: () => polar(144, a => 17 + 2.5 * Math.tanh(4 * Math.cos(10 * a))) };
  const topY = p => Math.max(...p.map(q => q[1]));
  fam('keychain-shape', 'Keychain blank', 'Gifts & holidays', 'Flat shape with a ring hole, ready to paint or engrave.', Object.keys(shapes).map(k => [k, k]), k => { const p = shapes[k](); let y = topY(p); const x = p.reduce((a, q) => q[1] > a[1] ? q : a)[0]; if (k === 'Heart') y -= 9; const at = c => move(c, k === 'Moon' || k === 'Gear' || k === 'Star' || k === 'Flower' ? x : 0, 0); return plate(cut(outs(union([p, at(circ(0, y + 1, 5.5, 40))])), [at(circ(0, y + 1.6, 2.7, 32))]), 3); });
  fam('earring', 'Earring pair blanks', 'Gifts & holidays', 'Two matching drops, 1.6 mm thick. Add your own hooks.', ['Heart', 'Star', 'Flower', 'Drop'].map(k => [k, k]), k => { const p = shapes[k]().map(q => [q[0] * .7, q[1] * .7]); const y = topY(p) - (k === 'Heart' ? 6 : 0); const one = cut(outs(union([p, circ(0, y + 1, 3, 32)])), [circ(0, y + 1.2, 1.2, 20)]); return bands([[one, 0, 1.6], [one.map(g => ({ o: move(g.o, 36, 0), h: g.h.map(h => move(h, 36, 0)) })), 0, 1.6]]); });
  fam('bookmark', 'Corner-cut bookmark', 'Gifts & holidays', 'Thin bookmark, 1 mm thick, with a cut pattern.', [['Hexagons', 'hex'], ['Diamonds', 'dia'], ['Circles', 'dot']], k => plate(cut([rr(0, 0, 35, 140, 4)], Array.from({ length: 11 }, (_, i) => k === 'hex' ? hexAF(17.5, 14 + i * 11.2, 8 - .4 * Math.abs(i - 5)) : k === 'dia' ? ngon(17.5, 14 + i * 11.2, 5.2, 4) : circ(17.5 + 6 * Math.sin(i * .9), 14 + i * 11.2, 3.6, 32))), 1));
  fam('ring', 'Faceted ring', 'Gifts & holidays', 'Sized by inside diameter for US ring sizes. Test the fit first.', [[5, 15.7], [6, 16.5], [7, 17.3], [8, 18.1], [9, 18.9], [10, 19.8], [11, 20.6], [12, 21.4]].map(([s, d]) => ['US ' + s, d]), d => { const f = o => ngon(0, 0, d / 2 + 1.7 + o, 16), c = circ(0, 0, d / 2 + .15, 64); return lofted([[f(0), 0], [f(.8), 3], [f(0), 6]], [[[c, 0], [c, 3], [c, 6]]]); });
  fam('bangle', 'Twist bangle', 'Gifts & holidays', 'Sized by inside diameter.', [['58 mm', 58], ['63 mm', 63], ['68 mm', 68]], d => { const N = 8, H = 12, c = circ(0, 0, d / 2, 120); const zs = Array.from({ length: N + 1 }, (_, i) => H * i / N); return lofted(zs.map(z => [polar(120, a => d / 2 + 3 + .8 * Math.cos(20 * a + z * .35)), z]), [zs.map(z => [c, z])]); });
  fam('gem', 'Display gem', 'Gifts & holidays', 'Brilliant-style decorative gem. Prints on its flat top.', [['30 mm', 30], ['45 mm', 45], ['60 mm', 60]], d => { const r = d / 2, g = (q, z, a) => [ngon(0, 0, q, 8, a), z]; return lofted([g(r * .62, 0, 0), g(r, r * .38, .39), g(r, r * .46, .39), g(.8, r * 1.42, .39)]); });
  fam('trinket-box', 'Trinket box base', 'Gifts & holidays', 'Pairs with the trinket box lid in the same size.', ['Round', 'Hexagon', 'Heart'].flatMap(k => [60, 80].map(s => [k + ', ' + s + ' mm', [k, s]])), ([k, s]) => { const o = boxShape(k, s), i = offset([o], -2.4)[0].o; return bands([[{ o }, 0, 2.4], [{ o, h: [i] }, 2.4, s * .5]]); });
  fam('trinket-lid', 'Trinket box lid', 'Gifts & holidays', 'Drop-in lid. Prints top down.', ['Round', 'Hexagon', 'Heart'].flatMap(k => [60, 80].map(s => [k + ', ' + s + ' mm', [k, s]])), ([k, s]) => { const o = boxShape(k, s), a = offset([o], -2.8)[0].o, b = offset([o], -5)[0].o; return bands([[{ o }, 0, 2.4], [{ o: a, h: [b] }, 2.4, 7]]); });
  function boxShape(k, s) { return k === 'Round' ? circ(0, 0, s / 2, 96) : k === 'Hexagon' ? ngon(0, 0, s / 2, 6) : M.heart(s, s * .92, 100); }

  // -- Cutters and stencils
  const cutter = { Heart: () => M.heart(60, 56, 90), Star: () => M.star(0, 0, 34, 17), Flower: () => flower(32, 6, .3), Circle: () => circ(0, 0, 30, 96), Hexagon: () => ngon(0, 0, 32, 6), Tree: () => [[-6, 0], [6, 0], [6, 9], [27, 9], [13, 28], [19, 28], [0, 60], [-19, 28], [-13, 28], [-27, 9], [-6, 9]], Egg: () => polar(96, a => 27 * (1 + .14 * Math.sin(a)) / 1).map(([x, y]) => [x, y * 1.25]), House: () => [[-24, 0], [24, 0], [24, 30], [0, 54], [-24, 30]], Bone: () => outs(union([rr(-24, -8, 48, 16, 2), circ(-24, 8, 10), circ(-24, -8, 10), circ(24, 8, 10), circ(24, -8, 10)]))[0], Cloud: () => outs(union([circ(-18, 0, 13), circ(18, 0, 13), circ(0, 9, 18), rr(-20, -13, 40, 14, 2)]))[0] };
  fam('cutter', 'Clay and dough cutter', 'Cutters', FT + 'Best for clay; use fresh prints and wash well.', Object.keys(cutter).flatMap(k => [[k + ', small', [k, .75]], [k + ', large', [k, 1.2]]]), ([k, s]) => { const p = cutter[k]().map(q => [q[0] * s, q[1] * s]); const fl = offset([p], 4)[0].o, wall = offset([p], 1.2)[0].o; return bands([[cut([fl], [p]), 0, 2.4], [cut([wall], [p]), 2.4, 14]]); });
  fam('stencil', 'Paint stencil', 'Cutters', 'Thin flexible stencil, 1 mm thick.', Object.keys(cutter).map(k => [k, k]), k => { const p = cutter[k](), b = M.boundsPts(p); return plate({ o: rr(b.minX - 12, b.minY - 12, b.w + 24, b.h + 24, 5), h: [p] }, 1); });

  // -- Printer tests
  fam('cal-cube', 'Calibration cube', 'Printer tests', 'Print, then measure each side with calipers.', [['10 mm', 10], ['20 mm', 20], ['30 mm', 30]], s => { const mesh = new M.Mesh(); M.box(mesh, 0, 0, 0, s, s, s); return mesh; });
  fam('cal-firstlayer', 'First layer patches', 'Printer tests', 'Five thin squares that show whether the bed is level.', [['100 mm spread', 100], ['160 mm spread', 160], ['200 mm spread', 200]], s => { const q = 25; return bands([[[[0, 0], [s - q, 0], [0, s - q], [s - q, s - q], [(s - q) / 2, (s - q) / 2]].map(([x, y]) => ({ o: rr(x, y, q, q, 1) })), 0, .4]]); });
  fam('cal-holes', 'Hole size gauge', 'Printer tests', 'Holes from 2 to 12 mm. Check which bolts and rods fit.', [['5 mm thick', 5], ['10 mm thick', 10]], h => { let x = 5; const c = [2, 3, 4, 5, 6, 8, 10, 12].map(d => { const p = circ(x + d / 2, 11, d / 2, 48); x += d + 4; return p; }); return plate({ o: rr(0, 0, x + 1, 22, 3), h: c }, h); });
  fam('cal-walls', 'Wall thickness gauge', 'Printer tests', 'Fins from 0.4 to 3 mm show the thinnest wall you can print.', [['20 mm tall', 20]], h => { let x = 4; const f = [.4, .6, .8, 1, 1.2, 1.6, 2, 3].map(t => { const r = { o: rr(x, 4, t, 22, 0) }; x += t + 6; return r; }); return bands([[{ o: rr(0, 0, x - 2, 30, 2) }, 0, 2], [f, 2, h]]); });
  fam('cal-string', 'Stringing test', 'Printer tests', 'Separate towers that reveal stringing and retraction problems.', [['2 towers', 2], ['4 towers', 4]], n => { const o = rr(0, 0, n * 25 - 5, 20, 3); return bands([[{ o }, 0, 2], [Array.from({ length: n }, (_, i) => ({ o: circ(10 + i * 25, 10, 5, 48) })), 2, 40]]); });
  fam('cal-tolerance', 'Peg and socket fit test', 'Printer tests', 'A 10 mm peg and five sockets with 0.1 to 0.5 mm clearance.', [['Standard', 1]], () => bands([[[{ o: rr(0, 0, 92, 20, 3), h: [.1, .2, .3, .4, .5].map((c, i) => circ(12 + i * 17, 10, 5 + c / 2, 64)) }, { o: circ(12, 32, 8, 48) }], 0, 6], [{ o: circ(12, 32, 5, 64) }, 6, 18]]));

  /* ---------- Entries ---------- */
  const slug = s => String(s).toLowerCase().replace(/×/g, 'x').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function normalize(mesh) { const b = M.meshBounds(mesh); return mesh.translate(-b.minX, -b.minY, -b.minZ); }
  const entries = [];
  families.forEach(f => {
    f.models = f.variants.map(([label, p]) => {
      let bounds = null;
      const mesh = () => normalize(f.make(p));
      const dims = () => { if (!bounds) { const b = M.meshBounds(mesh()); bounds = [b.w, b.d, b.h]; } return bounds; };
      const name = f.name + ' · ' + label;
      const e = { id: 'bw-' + f.id + '-' + slug(label), name, category: f.category, family: f.id, familyName: f.name, variant: label, mesh,
        build: () => M.encodeStl(mesh(), f.name + ' ' + slug(label)),
        search: (f.name + ' ' + f.category + ' ' + f.about + ' ' + f.variants.map(v => v[0]).join(' ')).toLowerCase(),
        thumb: ['<image href="/img/builds/' + f.id + '.webp" x="0" y="0" width="100" height="70" preserveAspectRatio="xMidYMid meet"/>'] };
      // Sizes are measured from the real geometry the first time they are needed, so the page opens fast.
      Object.defineProperty(e, 'dims', { get: dims, enumerable: true });
      Object.defineProperty(e, 'desc', { get: () => f.about + ' ' + dims().map(mm).join(' × ') + '.', enumerable: true });
      entries.push(e); return e;
    });
  });
  const categories = Array.from(new Set(families.map(f => f.category)));

  /* ---------- Shared gallery: one card per build, with a size picker ---------- */
  function group(models) {
    const out = [], seen = new Map();
    models.forEach(m => {
      if (!m.family) { out.push({ id: m.id, name: m.name, category: m.category || 'Basics', models: [m] }); return; }
      if (!seen.has(m.family)) { const g = { id: m.family, name: m.familyName, category: m.category, models: [] }; seen.set(m.family, g); out.push(g); }
      seen.get(m.family).models.push(m);
    });
    return out;
  }
  const haystack = m => m.search || (m.name + ' ' + (m.category || '') + ' ' + m.desc).toLowerCase();
  function filter(models, query, category) {
    const terms = String(query || '').toLowerCase().replace(/(\d)\s*x\s*(\d)/g, '$1×$2').split(/\s+/).filter(Boolean);
    return models.filter(m => (!category || category === 'All' || (m.category || 'Basics') === category) && terms.every(t => haystack(m).includes(t)));
  }
  // Draws the gallery. Two taps: pick a size if you want one, then Prepare print.
  function gallery(o) {
    const doc = o.doc || root.document, list = group(o.models), limit = o.limit || 24;
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const terms = String(o.query || '').toLowerCase().replace(/(\d)\s*x\s*(\d)/g, '$1×$2').split(/\s+/).filter(Boolean);
    o.grid.replaceChildren();
    list.slice(0, limit).forEach(g => {
      const hit = g.models.find(m => m === o.active) || (g.models.length > 1 && terms.length && g.models.find(m => terms.some(t => String(m.variant).toLowerCase().split(/[ ,]+/).includes(t)))) || g.models[0];
      let chosen = hit;
      const card = doc.createElement('div');
      card.className = 'photo-card build-card' + (g.models.includes(o.active) ? ' active' : '');
      card.dataset.readyDesign = g.id;
      const go = doc.createElement('button');
      go.type = 'button'; go.className = 'build-go';
      go.setAttribute('aria-label', g.name + '. Prepare print');
      go.innerHTML = o.thumb(g.models[0]) + '<div class="label">' + esc(g.name) + '</div><div class="tap-hint">Prepare print</div>';
      go.addEventListener('click', () => o.onTap(chosen));
      card.appendChild(go);
      if (g.models.length > 1) {
        const sel = doc.createElement('select');
        sel.className = 'build-size'; sel.setAttribute('aria-label', 'Size of ' + g.name);
        sel.innerHTML = g.models.map((m, i) => '<option value="' + i + '"' + (m === hit ? ' selected' : '') + '>' + esc(m.variant) + '</option>').join('');
        sel.addEventListener('change', () => { chosen = g.models[+sel.value]; });
        card.appendChild(sel);
      }
      o.grid.appendChild(card);
    });
    return { builds: list.length, shown: Math.min(limit, list.length) };
  }
  function chips(el, models, current, onPick, doc) {
    if (!el) return;
    const names = ['All'].concat(Array.from(new Set(models.map(m => m.category || 'Basics'))));
    el.replaceChildren();
    names.forEach(n => {
      const b = (doc || root.document).createElement('button');
      b.type = 'button'; b.className = 'cat-tab' + (n === current ? ' active' : ''); b.textContent = n;
      b.setAttribute('aria-pressed', String(n === current));
      b.addEventListener('click', () => onPick(n)); el.appendChild(b);
    });
  }
  // Plate and key ring joined into one outline, with the ring hole cut through both.
  const ringPlate = (name, outer, ring, t) => M.encodeStl(normalize(plate(cut(outs(union([outer, ring.outer])), [ring.hole]), t)), name);
  const api = { entries, families, categories, group, filter, haystack, gallery, chips, ringPlate };
  if (node) module.exports = api;
  root.BWBuildLibrary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
