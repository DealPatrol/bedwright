/* Star map lampshade: a full-size tapered shade with the real night sky as light holes.
 * The shade prints as 3 to 8 upright panels that bolt together, plus a holder that fits the lamp.
 *
 * Every wall facet is flat and every hole sits inside one facet, so panels stay watertight.
 * Solids touch but never overlap, because the built-in slicer reads overlaps as gaps. */
'use strict';
(function (root) {
  const isNode = typeof module !== 'undefined' && !!module.exports;
  const MeshLib = isNode ? require('./bw-mesh.js') : root.BWMesh;
  const D2R = Math.PI / 180, TAU = Math.PI * 2;
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

  const TAB_T = 3, TAB_D = 10, BOLT_R = 1.7;           // bolt tabs along the seams, M3 clearance
  const FORK_GAP = 6.6, FORK_T = 3.5, PLATE_H = 5, FORK_H = 14, FORK_BOLT_Z = 9.5;

  // 5 x 7 dot letters: five columns each, bit 0 is the top row.
  const DOTS = {
    '!': '00005F0000', '"': '0007000700', '#': '147F147F14', '&': '3649562050', "'": '0008070300', '(': '001C224100', ')': '0041221C00',
    '+': '08083E0808', ',': '0050300000', '-': '0808080808', '.': '0060600000', '/': '2010080402', ':': '0036360000', '?': '0201590906',
    '0': '3E5149453E', '1': '00427F4000', '2': '7249494946', '3': '2141494D33', '4': '1814127F10', '5': '2745454539', '6': '3C4A494931', '7': '4121110907', '8': '3649494936', '9': '464949291E',
    A: '7C1211127C', B: '7F49494936', C: '3E41414122', D: '7F4141413E', E: '7F49494941', F: '7F09090901', G: '3E41415173', H: '7F0808087F', I: '00417F4100', J: '2040413F01',
    K: '7F08142241', L: '7F40404040', M: '7F021C027F', N: '7F0408107F', O: '3E4141413E', P: '7F09090906', Q: '3E4151215E', R: '7F09192946', S: '2649494932', T: '01017F0101',
    U: '3F4040403F', V: '1F2040201F', W: '3F4038403F', X: '6314081463', Y: '0304780403', Z: '6159494D43', '·': '0000080000'
  };
  function dotColumns(ch) {
    const hex = DOTS[ch];
    return hex ? [0, 2, 4, 6, 8].map(i => parseInt(hex.slice(i, i + 2), 16)) : null;
  }
  function cleanText(s, max) {
    const t = String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/[–—]/g, '-').toUpperCase().trim();
    return Array.from(t).slice(0, max).join('');
  }

  // Panels needed so one panel's width stays inside the bed.
  function panelCount(diameter, bed) {
    for (const n of [3, 4, 6, 8]) if (diameter * Math.sin(Math.PI / n) <= bed - 8) return n;
    return 8;
  }

  // Extrude a 2D outline, then place each (x, y, height) point in space.
  function extrudeMapped(mesh, outer, holes, h, place, flip) {
    const m = new MeshLib.Mesh();
    MeshLib.extrude(m, outer, holes, 0, h);
    m.tris.forEach(t => { const q = t.map(p => place(p[0], p[1], p[2])); if (flip) mesh.tri(q[0], q[2], q[1]); else mesh.tri(q[0], q[1], q[2]); });
  }

  /* p: bottomMm, topMm, heightMm, wallMm, holeMm (lamp fitting), dropMm, bedX, bedY, sky, utcMs, lat, lon,
   *    maxMag, lines, title, subtitle, piece ('all' | '1'..'8' | 'holder')
   * astro: { altAz, gmstDeg, julianDay } from bw-maps.js */
  function build(p, astro) {
    const Db = clamp(num(p.bottomMm, 250), 100, 500), Dt = clamp(num(p.topMm, 180), 80, 500);
    const H = clamp(num(p.heightMm, 200), 80, 400);
    const wall = clamp(num(p.wallMm, 2), 1.2, 4);
    const holeD = clamp(num(p.holeMm, 11), 5, 60);
    const drop = clamp(num(p.dropMm, 25), 10, H - 60);
    const bed = Math.min(num(p.bedX, 220), num(p.bedY, 220));
    const N = panelCount(Math.max(Db, Dt), bed);
    const F = Math.max(8, Math.round(Math.PI * Db / 11 / N)) * N;
    const half = Math.PI / F, perPanel = F / N;

    // Diameters are corner to corner, so the shade is never larger than asked.
    const cornerR = z => (Db + (Dt - Db) * z / H) / 2;
    const apo = z => cornerR(z) * Math.cos(half);
    const innerR = z => (apo(z) - wall) / Math.cos(half);
    const halfW = z => cornerR(z) * Math.sin(half);
    const dir = th => [Math.cos(th), Math.sin(th)];
    const corner = (k, r, z) => { const d = dir((k % F) * TAU / F); return [d[0] * r(z), d[1] * r(z), z]; };

    /* ---- Light holes, as circles on each facet: x along the facet, z up ---- */
    const holes = Array.from({ length: F }, () => []);
    let seq = 0;
    const jitter = () => { const v = Math.sin(++seq * 12.9898) * 43758.5453; return (v - Math.floor(v) - 0.5) * 0.04; };
    const put = (i, x, z, r, gap, segs) => {
      if (z - r < 2 || z + r > H - 3) return false;
      const list = holes[i];
      for (const q of list) if (Math.hypot(q.x - x, q.z - z) < q.r + r + gap) return false;
      // Holes in a perfect line leave zero-width triangles, so nudge each one by up to 0.02 mm.
      list.push({ x: x + jitter(), z: z + jitter(), r, segs });
      return true;
    };

    const pitch = 2 * halfW(0) / 6;                      // one letter per facet: 5 dot columns and a space
    const title = cleanText(p.title, F - 2), subtitle = cleanText(p.subtitle, F - 2);
    let bandTop = 4;
    const cut = [];
    const writeRow = (text, z0) => {
      const chars = Array.from(text), first = Math.round(F / 2 - chars.length / 2);   // centred on south
      chars.forEach((ch, k) => {
        const cols = dotColumns(ch); if (!cols) return;
        const i = (first + k + F) % F;
        cols.forEach((bits, c) => {
          for (let row = 0; row < 7; row++) if (bits & (1 << row)) {
            const z = z0 + (6 - row) * pitch;
            put(i, (c - 2) * 2 * halfW(z) / 6, z, pitch * 0.3, 0, 8);
          }
        });
      });
    };
    if (subtitle) { writeRow(subtitle, bandTop + 3); bandTop += 3 + 7 * pitch; }
    if (title) { writeRow(title, bandTop + 3); bandTop += 3 + 7 * pitch; }
    if (cleanText(p.title, 200).length > title.length) cut.push('message');
    if (cleanText(p.subtitle, 200).length > subtitle.length) cut.push('second line');
    const tab0 = bandTop + 1, sky0 = bandTop + 5, sky1 = H - 6;

    const lst = (astro.gmstDeg(astro.julianDay(p.utcMs)) + num(p.lon, 0) + 360) % 360;
    const lat = num(p.lat, 33.52);
    // From outside, azimuth runs left to right, the same way round as looking up at the real sky.
    const place = (alt, az, r, gap, segs) => {
      const z = sky0 + (sky1 - sky0) * alt / 90;
      const u = az / 360 * F, i = Math.min(F - 1, Math.floor(u));
      const w = halfW(z);
      const lo = -w + r + 0.6 + (i % perPanel === 0 ? TAB_T : 0);
      const hi = w - r - 0.6 - (i % perPanel === perPanel - 1 ? TAB_T : 0);
      if (lo > hi) return false;
      return put(i, clamp((u - i - 0.5) * 2 * w, lo, hi), z, r, gap, segs);
    };
    const scale = clamp(Db / 250, 0.8, 1.4), maxMag = clamp(num(p.maxMag, 4.6), 2, 5.8);
    let stars = 0, dots = 0;
    p.sky.stars.filter(s => s[2] <= maxMag).sort((a, b) => a[2] - b[2]).forEach(s => {
      const h = astro.altAz(s[0], s[1], lat, lst);
      if (h.alt <= 0.5) return;
      const d = clamp(clamp(4.2 - (s[2] + 1.5) * 0.52, 1.3, 4.2) * scale, 1.3, 2 * halfW(H) - 1.6);
      if (place(h.alt, h.az, d / 2, 0.8, 12)) stars++;
    });
    // Constellations are dotted lines, so the wall stays in one piece.
    if (p.lines !== false) (p.sky.lines || []).forEach(seg => {
      for (let k = 0; k + 1 < seg.length; k++) {
        const a = astro.altAz(seg[k][0], seg[k][1], lat, lst), b = astro.altAz(seg[k + 1][0], seg[k + 1][1], lat, lst);
        if (a.alt <= 1 || b.alt <= 1) continue;
        const da = ((b.az - a.az + 540) % 360) - 180;
        if (Math.abs(da) > 90) continue;
        const mid = sky0 + (sky1 - sky0) * (a.alt + b.alt) / 180;
        const len = Math.hypot(da * D2R * cornerR(mid), (b.alt - a.alt) / 90 * (sky1 - sky0));
        const n = Math.max(1, Math.round(len / 4.5));
        for (let j = 1; j < n; j++) if (place(a.alt + (b.alt - a.alt) * j / n, (a.az + da * j / n + 360) % 360, 0.6, 0.8, 8)) dots++;
      }
    });

    /* ---- One panel ---- */
    const armZ = H - drop;
    const boltZ = [armZ];
    for (let z = armZ - 60; z > tab0 + TAB_D + 8; z -= 60) boltZ.push(z);
    if (armZ - tab0 > 45 && boltZ[boltZ.length - 1] - tab0 > 45) boltZ.push(tab0 + TAB_D + 8);

    function panel(n) {
      const m = new MeshLib.Mesh();
      const from = n * perPanel, to = from + perPanel;
      for (let i = from; i < to; i++) {
        const mid = (i + 0.5) * TAU / F, r = dir(mid), t = [-r[1], r[0]];
        const on = (off) => (x, z) => { const a = apo(z) - off; return [r[0] * a + t[0] * x, r[1] * a + t[1] * x, z]; };
        const outP = on(0), inP = on(wall);
        const key = (x, z) => x.toFixed(6) + ',' + z.toFixed(6);
        const corners = [[-halfW(0), 0, i], [halfW(0), 0, i + 1], [halfW(H), H, i + 1], [-halfW(H), H, i]];
        const special = new Map(corners.map(c => [key(c[0], c[1]), c]));
        const at = (inner) => (x, z) => {
          const c = special.get(key(x, z));
          return c ? corner(c[2], inner ? innerR : cornerR, z) : (inner ? inP : outP)(x, z);
        };
        const O = at(false), I = at(true);
        const rings = holes[i].map(h => MeshLib.cw(MeshLib.circle(h.x, h.z, h.r, h.segs)));
        MeshLib.triangulate(corners.map(c => [c[0], c[1]]), rings).forEach(f => {
          m.tri(O(f[0][0], f[0][1]), O(f[1][0], f[1][1]), O(f[2][0], f[2][1]));
          m.tri(I(f[0][0], f[0][1]), I(f[2][0], f[2][1]), I(f[1][0], f[1][1]));
        });
        rings.forEach(g => g.forEach((a, k) => { const b = g[(k + 1) % g.length]; m.quad(I(a[0], a[1]), I(b[0], b[1]), O(b[0], b[1]), O(a[0], a[1])); }));
        m.quad(corner(i, innerR, H), corner(i, cornerR, H), corner(i + 1, cornerR, H), corner(i + 1, innerR, H));
        m.quad(corner(i, innerR, 0), corner(i + 1, innerR, 0), corner(i + 1, cornerR, 0), corner(i, cornerR, 0));
      }
      m.quad(corner(from, innerR, 0), corner(from, cornerR, 0), corner(from, cornerR, H), corner(from, innerR, H));
      m.quad(corner(to, innerR, 0), corner(to, innerR, H), corner(to, cornerR, H), corner(to, cornerR, 0));

      // Bolt tabs flush against the inside of the wall, with a 45 degree start so they need no supports.
      [[from, 1], [to, -1]].forEach(([k, side]) => {
        const s = dir(k * TAU / F), f = (k + side * 0.5) * TAU / F, e = [-Math.sin(f) * side, Math.cos(f) * side];
        const outline = [[0, tab0], [-TAB_D, tab0 + TAB_D], [-TAB_D, H], [0, H]];
        const bolts = boltZ.map(z => MeshLib.circle(-TAB_D / 2, z, BOLT_R, 16));
        extrudeMapped(m, outline, bolts, TAB_T, (d, z, h) => { const q = innerR(z) + d; return [s[0] * q + e[0] * h, s[1] * q + e[1] * h, z]; }, side > 0);
      });
      return m;
    }

    /* ---- Holder: hub for the lamp fitting, arms that bolt into the seams ---- */
    const arms = N === 6 ? 3 : (N === 8 ? 4 : N);
    function holder() {
      const m = new MeshLib.Mesh();
      const zLo = armZ - FORK_BOLT_Z, zHi = zLo + FORK_H;
      const tip = Math.min(apo(zLo), apo(zHi)) - wall - 0.8;
      const rail = Math.min(innerR(zLo), innerR(zHi)) - TAB_D - 0.8;     // arm stops short of the bolt tabs
      const hubR = holeD / 2 + 8, w = FORK_GAP / 2 + FORK_T, back = rail - 12;
      const boltR = innerR(armZ) - TAB_D / 2;
      const Maps = astro, lines = [];
      const rect = (th, x0, x1, y0, y1) => { const c = Math.cos(th), s = Math.sin(th); return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(q => [q[0] * c - q[1] * s, q[0] * s + q[1] * c]); };
      const shapes = [MeshLib.circle(0, 0, hubR, 64)];
      for (let a = 0; a < arms; a++) {
        const th = a * TAU / arms;
        shapes.push(rect(th, 0, rail, -w, w), rect(th, back, tip, FORK_GAP / 2, w), rect(th, back, tip, -w, -FORK_GAP / 2));
      }
      const solid = Maps.unionShapes(shapes, [MeshLib.circle(0, 0, holeD / 2, 48)]);
      solid.forEach(g => MeshLib.extrude(m, g.outer, g.holes, 0, PLATE_H));
      for (let a = 0; a < arms; a++) {
        const d = dir(a * TAU / arms), t = [-d[1], d[0]];
        [FORK_GAP / 2, -w].forEach(y0 => extrudeMapped(m, [[back, PLATE_H], [tip, PLATE_H], [tip, FORK_H], [back, FORK_H]],
          [MeshLib.circle(boltR, FORK_BOLT_Z, BOLT_R, 16)], FORK_T,
          (r, z, h) => [d[0] * r + t[0] * (y0 + h), d[1] * r + t[1] * (y0 + h), z], true));
      }
      return m;
    }

    const turn = (m, th) => { const c = Math.cos(th), s = Math.sin(th); const o = new MeshLib.Mesh(); o.tris = m.tris.map(t => t.map(q => [q[0] * c - q[1] * s, q[0] * s + q[1] * c, q[2]])); return o; };
    const settle = m => { const b = MeshLib.meshBounds(m); return m.translate(1 - b.minX, 1 - b.minY, -b.minZ); };
    // Turn a piece on the bed to the angle with the smallest footprint.
    const lay = (m, th) => {
      let best = null;
      for (let k = 0; k < 6; k++) { const q = turn(m, th + k * 15 * D2R), b = MeshLib.meshBounds(q), s = Math.max(b.w, b.d); if (!best || s < best.s - 0.01) best = { q, s }; }
      return settle(best.q);
    };
    const names = Array.from({ length: N }, (_, k) => String(k + 1)).concat('holder');
    const piece = names.includes(String(p.piece)) ? String(p.piece) : 'all';
    const make = id => id === 'holder' ? lay(holder(), 0) : lay(panel(+id - 1), -Math.PI / 2 - (+id - 0.5) * TAU / N);
    // Tell people before they download pieces their printer cannot make.
    const tooBig = [], bedX = num(p.bedX, 220), bedY = num(p.bedY, 220), bedZ = num(p.bedZ, 250);
    if (H > bedZ) tooBig.push('Panels are ' + H + ' mm tall but the printer reaches ' + bedZ + ' mm. Lower the height.');
    if (!MeshLib.fitOnBed(...(b => [b.w, b.d])(MeshLib.meshBounds(make('1'))), bedX, bedY).fits) tooBig.push('Panels are wider than the ' + bedX + ' × ' + bedY + ' mm bed. Make the shade narrower.');
    if (!MeshLib.fitOnBed(...(b => [b.w, b.d])(MeshLib.meshBounds(make('holder'))), bedX, bedY).fits) tooBig.push('The holder is wider than the ' + bedX + ' × ' + bedY + ' mm bed. Make the top narrower.');
    let mesh;
    if (piece === 'all') {
      mesh = new MeshLib.Mesh();
      for (let k = 0; k < N; k++) mesh.merge(panel(k));
      mesh.merge(holder().translate(0, 0, armZ - FORK_BOLT_Z));
      mesh = settle(turn(mesh, Math.PI / 2));             // south, with the message, faces the front
    } else mesh = make(piece);

    return {
      mesh, piece, pieces: names, make, tooBig,
      info: { stars, dots, panels: N, arms, facets: F, bottom: Db, top: Dt, height: H, cut, lst, boltsPerSeam: boltZ.length, holeD, drop },
      unrolled: { F, H, halfW, holes }
    };
  }

  const api = { build, panelCount, cleanText, dotColumns };
  if (isNode) module.exports = api;
  root.BWLampshade = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
