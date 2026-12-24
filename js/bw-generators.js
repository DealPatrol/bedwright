/* Client-side parametric generators: watertight STL plus laser SVG/DXF paths. */
(function (root) {
  'use strict';

  const MeshLib = (typeof module !== 'undefined' && module.exports) ? require('./bw-mesh.js') : root.BWMesh;
  const QR = (typeof module !== 'undefined' && module.exports) ? require('./bw-qr.js') : root.BWQR;
  const Trace = (typeof module !== 'undefined' && module.exports) ? require('./bw-trace.js') : root.BWTrace;
  const Export = (typeof module !== 'undefined' && module.exports) ? require('./bw-export.js') : root.BWExport;

  function num(v, def) { const n = parseFloat(v); return isFinite(n) ? n : def; }
  function clamp(n, a, b) { return MeshLib.clamp(n, a, b); }

  function flattenFontPath(font, text, sizeMm) {
    if (!font) throw new Error('The outline font is still loading. Try again in a moment.');
    const fp = font.getPath(String(text || ''), 0, 0, sizeMm * 1.35);
    const paths = [];
    let cur = null, cx = 0, cy = 0;
    const tol = Math.max(0.08, sizeMm * 0.02);
    function bez(p0, p1, p2, p3, out) {
      const d = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
      if (d < tol) { out.push(p3); return; }
      const m01 = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
      const m12 = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      const m23 = [(p2[0] + p3[0]) / 2, (p2[1] + p3[1]) / 2];
      const m012 = [(m01[0] + m12[0]) / 2, (m01[1] + m12[1]) / 2];
      const m123 = [(m12[0] + m23[0]) / 2, (m12[1] + m23[1]) / 2];
      const mid = [(m012[0] + m123[0]) / 2, (m012[1] + m123[1]) / 2];
      bez(p0, m01, m012, mid, out); bez(mid, m123, m23, p3, out);
    }
    (fp.commands || []).forEach(c => {
      if (c.type === 'M') { cur = { pts: [[c.x, -c.y]], closed: false }; paths.push(cur); cx = c.x; cy = c.y; }
      else if (c.type === 'L') { if (cur) cur.pts.push([c.x, -c.y]); cx = c.x; cy = c.y; }
      else if (c.type === 'C') { const out = []; bez([cx, cy], [c.x1, c.y1], [c.x2, c.y2], [c.x, c.y], out); out.forEach(p => cur && cur.pts.push([p[0], -p[1]])); cx = c.x; cy = c.y; }
      else if (c.type === 'Q') {
        const c1 = [cx + 2 / 3 * (c.x1 - cx), cy + 2 / 3 * (c.y1 - cy)];
        const c2 = [c.x + 2 / 3 * (c.x1 - c.x), c.y + 2 / 3 * (c.y1 - c.y)];
        const out = []; bez([cx, cy], c1, c2, [c.x, c.y], out); out.forEach(p => cur && cur.pts.push([p[0], -p[1]])); cx = c.x; cy = c.y;
      } else if (c.type === 'Z' && cur) cur.closed = true;
    });
    const cleaned = paths.map(p => ({ closed: true, pts: MeshLib.simplify(p.pts, 0.04) })).filter(p => p.pts.length >= 3);
    if (!cleaned.length) return { paths: [], width: 0, height: 0 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    cleaned.forEach(p => p.pts.forEach(q => { minX = Math.min(minX, q[0]); minY = Math.min(minY, q[1]); maxX = Math.max(maxX, q[0]); maxY = Math.max(maxY, q[1]); }));
    const h = maxY - minY || 1;
    const s = sizeMm / h;
    const scaled = cleaned.map(p => ({ closed: true, pts: p.pts.map(q => [(q[0] - minX) * s, (q[1] - minY) * s]) }));
    return { paths: scaled, width: (maxX - minX) * s, height: sizeMm };
  }

  function placeText(font, text, cx, cy, sizeMm, maxW) {
    let laid = flattenFontPath(font, text, sizeMm);
    if (maxW && laid.width > maxW && laid.width > 0) {
      const s = maxW / laid.width;
      laid = { paths: laid.paths.map(p => ({ closed: true, pts: p.pts.map(q => [q[0] * s, q[1] * s]) })), width: laid.width * s, height: laid.height * s };
    }
    const dx = cx - laid.width / 2, dy = cy - laid.height / 2;
    return laid.paths.map(p => ({ closed: true, layer: 'engrave', pts: p.pts.map(q => [q[0] + dx, q[1] + dy]) }));
  }

  function exportPack(paths, name, w, h) {
    const svg = Export.pathsToSvg(paths, { name, widthMm: w, heightMm: h, margin: 0 });
    const dxf = Export.pathsToDxf(paths, { name, heightMm: h });
    return { svg, dxf, paths };
  }

  function finish(mesh, name, extra) {
    const stl = MeshLib.encodeStl(mesh, name);
    const ascii = MeshLib.encodeAsciiStl(mesh, name);
    const bounds = MeshLib.meshBounds(mesh);
    return Object.assign({
      name, mesh, stl, ascii, bounds,
      widthMm: bounds.w, depthMm: bounds.d, heightMm: bounds.h,
      triCount: bounds.triCount
    }, extra || {});
  }

  function keychainShape(kind, w, h) {
    if (kind === 'pill') return MeshLib.pill(0, 0, w, h, 12);
    if (kind === 'tag') return MeshLib.tagShape(0, 0, w, h);
    return MeshLib.roundedRect(0, 0, w, h, Math.min(3, h / 6), 5);
  }

  function buildKeychain(p, ctx) {
    const text = String(p.text || 'MAKER').trim() || 'MAKER';
    const shape = p.shape || 'pill';
    const w = clamp(num(p.width, 60), 28, 160);
    const h = clamp(num(p.height, 22), 14, 80);
    const holeMargin = 1.8;
    const holeD = clamp(num(p.holeD, 5), 2.5, Math.min(12, h - holeMargin * 2, w * 0.4));
    const baseH = clamp(num(p.baseH, 2.4), 1.2, 6);
    const textH = clamp(num(p.textH, 0.8), 0.4, 2.4);
    const outer = keychainShape(shape, w, h);
    const holeR = holeD / 2;
    let holeCx = shape === 'tag' ? Math.min(h * 0.42, 9) : Math.min(h * 0.38, 8);
    holeCx = Math.max(holeCx, holeR + holeMargin);
    const hole = MeshLib.circle(holeCx, h / 2, holeR, 28);
    const mesh = new MeshLib.Mesh();
    MeshLib.extrude(mesh, outer, [hole], 0, baseH);
    const frameX = holeCx + holeD / 2 + 2.2;
    const frame = MeshLib.roundedRect(frameX, 1.8, Math.max(12, w - frameX - 1.8), Math.max(8, h - 3.6), 1.6, 4);
    const frameIn = MeshLib.roundedRect(frameX + 1.1, 2.9, Math.max(10, w - frameX - 4.0), Math.max(6, h - 5.8), 1.1, 4);
    MeshLib.extrude(mesh, frame, [frameIn], baseH, baseH + Math.min(0.6, textH));
    const textX = (holeCx + holeD / 2 + w) / 2 + 1;
    const glyphs = placeText(ctx.font, text, textX, h / 2, Math.min(h * 0.48, 10), w - holeCx - holeD - 8);
    MeshLib.groupContours(glyphs).forEach(g => MeshLib.extrude(mesh, g.outer, g.holes, baseH, baseH + textH));
    const paths = [
      { pts: outer, closed: true, layer: 'cut' },
      { pts: hole, closed: true, layer: 'cut' }
    ].concat(glyphs.map(g => ({ pts: g.pts, closed: true, layer: 'engrave' })));
    const pack = exportPack(paths, 'keychain', w + 2, h + 2);
    return finish(mesh, 'keychain', { paths, svg: pack.svg, dxf: pack.dxf, laser: true, print: true });
  }

  function qrPayload(p) {
    const mode = p.qrMode || 'url';
    if (mode === 'wifi') return QR.wifiPayload(p.ssid || 'Bedwright', p.password || '', p.wifiAuth || 'WPA');
    if (mode === 'text') return String(p.text || 'Bedwright');
    return String(p.url || 'https://bedwright.vercel.app');
  }

  function buildQr(p, ctx) {
    const payload = qrPayload(p);
    const qr = QR.encode(payload);
    const moduleMm = clamp(num(p.moduleMm, 1.6), 0.8, 4);
    const quiet = 2;
    let plate = (qr.size + quiet * 2) * moduleMm;
    const baseH = clamp(num(p.baseH, 2), 1.2, 5);
    const raiseH = clamp(num(p.raiseH, 0.8), 0.4, 2);
    const holesOn = !!p.mountHoles;
    const standOn = !!p.deskStand;
    const holeD = clamp(num(p.holeD, 3.2), 2, 6);
    const holeR = holeD / 2;
    const cornerR = 2.2;
    const holeInset = Math.max(holeR + 1.8, cornerR + holeR + 0.8);
    const holePad = holesOn ? holeInset + holeR + 1.4 : 0;
    const qrPlate = plate;
    plate = qrPlate + holePad * 2;
    const mesh = new MeshLib.Mesh();
    const outer = MeshLib.roundedRect(0, 0, plate, plate, cornerR, 5);
    const holes = [];
    if (holesOn) {
      holes.push(MeshLib.circle(holeInset, holeInset, holeR, 20));
      holes.push(MeshLib.circle(plate - holeInset, holeInset, holeR, 20));
      holes.push(MeshLib.circle(holeInset, plate - holeInset, holeR, 20));
      holes.push(MeshLib.circle(plate - holeInset, plate - holeInset, holeR, 20));
    }
    MeshLib.extrude(mesh, outer, holes, 0, baseH);
    const ox = holePad + quiet * moduleMm, oy = holePad + quiet * moduleMm;
    for (let y = 0; y < qr.size; y++) {
      let x = 0;
      while (x < qr.size) {
        if (!qr.modules[qr.size - 1 - y][x]) { x++; continue; }
        let x2 = x + 1;
        while (x2 < qr.size && qr.modules[qr.size - 1 - y][x2]) x2++;
        MeshLib.box(mesh, ox + x * moduleMm, oy + y * moduleMm, baseH, (x2 - x) * moduleMm, moduleMm, raiseH);
        x = x2;
      }
    }
    if (standOn) {
      const stand = new MeshLib.Mesh();
      const sw = plate, sd = 12, sh = 18;
      const p = [[0, 0, 0], [sw, 0, 0], [sw, sd, 0], [0, sd, 0], [0, sd, sh], [sw, sd, sh]];
      stand.quad(p[0], p[1], p[2], p[3]);
      stand.quad(p[3], p[2], p[5], p[4]);
      stand.quad(p[0], p[4], p[5], p[1]);
      stand.tri(p[0], p[3], p[4]);
      stand.tri(p[1], p[5], p[2]);
      stand.translate(0, plate + 6, 0);
      mesh.merge(stand);
    }
    const paths = [{ pts: outer, closed: true, layer: 'cut' }];
    holes.forEach(h => paths.push({ pts: h, closed: true, layer: 'cut' }));
    for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) {
      if (!qr.modules[y][x]) continue;
      const px = ox + x * moduleMm, py = oy + (qr.size - 1 - y) * moduleMm;
      paths.push({ pts: [[px, py], [px + moduleMm, py], [px + moduleMm, py + moduleMm], [px, py + moduleMm]], closed: true, layer: 'engrave-fill' });
    }
    const pack = exportPack(paths, 'qr-plaque', plate, standOn ? plate + 16 + 10 : plate);
    return finish(mesh, 'qr-plaque', { paths, svg: pack.svg, dxf: pack.dxf, qr, payload, laser: true, print: true });
  }

  function tagOutline(style, w, h) {
    if (style === 'clip') {
      const jaw = Math.min(8, h * 0.38);
      return [
        [0, 0], [w, 0], [w, h], [0, h], [0, h * 0.62],
        [jaw, h * 0.62], [jaw, h * 0.38], [0, h * 0.38]
      ];
    }
    return MeshLib.roundedRect(0, 0, w, h, 2.2, 5);
  }

  function layoutItems(items, bedX, bedY, gap) {
    const placed = [];
    let x = gap, y = gap, rowH = 0;
    items.forEach(it => {
      if (x + it.w + gap > bedX && x > gap) { x = gap; y += rowH + gap; rowH = 0; }
      placed.push(Object.assign({}, it, { x, y }));
      x += it.w + gap;
      rowH = Math.max(rowH, it.h);
    });
    const usedW = placed.reduce((m, it) => Math.max(m, it.x + it.w), 0) + gap;
    const usedH = placed.reduce((m, it) => Math.max(m, it.y + it.h), 0) + gap;
    return { placed, widthMm: usedW, heightMm: usedH, fits: usedW <= bedX + 0.01 && usedH <= bedY + 0.01 };
  }

  function buildTags(p, ctx) {
    const labels = String(p.labels || 'Router\nPrinter\nMonitor').split(/\n+/).map(s => s.trim()).filter(Boolean).slice(0, 24);
    if (!labels.length) throw new Error('Enter at least one tag label, one per line.');
    const style = p.tagStyle || 'ziptie';
    const w = clamp(num(p.tagW, 42), 24, 80);
    const h = clamp(num(p.tagH, 16), 10, 36);
    const thick = clamp(num(p.tagT, 2), 1.2, 4);
    const bedX = num(ctx.bedX, 220), bedY = num(ctx.bedY, 220);
    const layout = layoutItems(labels.map(lb => ({ label: lb, w, h })), bedX, bedY, 3);
    const mesh = new MeshLib.Mesh();
    const paths = [];
    layout.placed.forEach(it => {
      const outer = MeshLib.movePts(tagOutline(style, w, h), it.x, it.y);
      const holes = [];
      if (style !== 'clip') {
        holes.push(MeshLib.roundedRect(it.x + 2.2, it.y + h / 2 - 1.3, 7.5, 2.6, 1.1, 4));
      }
      MeshLib.extrude(mesh, outer, holes, 0, thick);
      const glyphs = placeText(ctx.font, it.label, it.x + (style === 'clip' ? w * 0.58 : w * 0.62), it.y + h / 2, Math.min(6.5, h * 0.42), w * 0.55);
      MeshLib.groupContours(glyphs).forEach(g => MeshLib.extrude(mesh, g.outer, g.holes, thick, thick + 0.6));
      paths.push({ pts: outer, closed: true, layer: 'cut' });
      holes.forEach(hh => paths.push({ pts: hh, closed: true, layer: 'cut' }));
      glyphs.forEach(g => paths.push({ pts: g.pts, closed: true, layer: 'engrave' }));
    });
    const pack = exportPack(paths, 'cable-tags', layout.widthMm, layout.heightMm);
    return finish(mesh, 'cable-tags', {
      paths, svg: pack.svg, dxf: pack.dxf, layout, labels, laser: true, print: true,
      widthMm: layout.widthMm, depthMm: layout.heightMm
    });
  }

  function fingerEdge(x0, y0, x1, y1, thickness, outward) {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const nx = -uy * outward, ny = ux * outward;
    let fingers = Math.max(3, Math.round(len / Math.max(6, thickness * 2.4)));
    if (fingers % 2 === 0) fingers += 1;
    const fw = len / fingers;
    const pts = [[x0, y0]];
    for (let i = 0; i < fingers; i++) {
      const a = i * fw, b = (i + 1) * fw;
      const tab = i % 2 === 0;
      const ox = tab ? nx * thickness : 0, oy = tab ? ny * thickness : 0;
      pts.push([x0 + ux * a + ox, y0 + uy * a + oy]);
      pts.push([x0 + ux * b + ox, y0 + uy * b + oy]);
    }
    pts.push([x1, y1]);
    return pts;
  }

  function fingerPanel(w, h, t, tabs) {
    // tabs: {bottom, right, top, left} 1 = male tabs stick out
    const b = fingerEdge(0, 0, w, 0, t, tabs.bottom ? -1 : 1);
    const r = fingerEdge(w, 0, w, h, t, tabs.right ? 1 : -1);
    const top = fingerEdge(w, h, 0, h, t, tabs.top ? 1 : -1);
    const l = fingerEdge(0, h, 0, 0, t, tabs.left ? -1 : 1);
    return b.concat(r.slice(1), top.slice(1), l.slice(1));
  }

  function buildBox(p) {
    const W = clamp(num(p.boxW, 80), 30, 220);
    const D = clamp(num(p.boxD, 60), 30, 220);
    const H = clamp(num(p.boxH, 40), 16, 160);
    const wall = clamp(num(p.wall, 2), 1.2, 6);
    const rows = clamp(Math.round(num(p.divRows, 0)), 0, 6);
    const cols = clamp(Math.round(num(p.divCols, 0)), 0, 6);
    const lidOn = !!p.lid;
    const matT = clamp(num(p.materialT, 3), 1.5, 8);
    const mesh = new MeshLib.Mesh();
    MeshLib.box(mesh, 0, 0, 0, W, D, wall);
    MeshLib.box(mesh, 0, 0, wall, wall, D, H - wall);
    MeshLib.box(mesh, W - wall, 0, wall, wall, D, H - wall);
    MeshLib.box(mesh, wall, 0, wall, W - 2 * wall, wall, H - wall);
    MeshLib.box(mesh, wall, D - wall, wall, W - 2 * wall, wall, H - wall);
    if (cols > 1) {
      const innerW = W - 2 * wall;
      for (let i = 1; i < cols; i++) {
        const x = wall + innerW * i / cols - wall / 2;
        MeshLib.box(mesh, x, wall, wall, wall, D - 2 * wall, H - wall - 0.4);
      }
    }
    if (rows > 1) {
      const innerD = D - 2 * wall;
      for (let i = 1; i < rows; i++) {
        const y = wall + innerD * i / rows - wall / 2;
        MeshLib.box(mesh, wall, y, wall, W - 2 * wall, wall, H - wall - 0.4);
      }
    }
    if (lidOn) {
      const lx = W + 8;
      const lidW = W + 1.2, lidD = D + 1.2;
      const clearance = 0.4;
      const lipW = Math.max(4, W - 2 * wall - clearance);
      const lipD = Math.max(4, D - 2 * wall - clearance);
      MeshLib.box(mesh, lx, 0, 0, lidW, lidD, wall);
      MeshLib.box(mesh, lx + (lidW - lipW) / 2, (lidD - lipD) / 2, wall, lipW, lipD, 3);
    }
    const gap = 4;
    const panels = [];
    const add = (pts, x, y) => panels.push(MeshLib.movePts(pts, x, y));
    add(fingerPanel(W, D, matT, { bottom: 1, right: 1, top: 1, left: 1 }), matT, matT);
    add(fingerPanel(W, H, matT, { bottom: 0, right: 0, top: 0, left: 0 }), matT, D + gap + matT * 2);
    add(fingerPanel(W, H, matT, { bottom: 0, right: 0, top: 0, left: 0 }), matT, D + H + gap * 2 + matT * 3);
    add(fingerPanel(D, H, matT, { bottom: 1, right: 1, top: 1, left: 1 }), W + gap + matT * 2, matT);
    add(fingerPanel(D, H, matT, { bottom: 1, right: 1, top: 1, left: 1 }), W + gap + matT * 2, H + gap + matT * 2);
    const lidInfo = lidOn ? {
      openingW: W - 2 * wall, openingD: D - 2 * wall,
      lipW: Math.max(4, W - 2 * wall - 0.4), lipD: Math.max(4, D - 2 * wall - 0.4)
    } : null;
    if (lidOn) add(fingerPanel(W + 1.2, D + 1.2, matT, { bottom: 0, right: 0, top: 0, left: 0 }), W + D + gap * 2 + matT * 4, matT);
    const sheetW = Math.max.apply(null, panels.map(pts => MeshLib.boundsPts(pts).maxX)) + matT;
    const sheetH = Math.max.apply(null, panels.map(pts => MeshLib.boundsPts(pts).maxY)) + matT;
    const paths = panels.map(pts => ({ pts, closed: true, layer: 'cut' }));
    const pack = exportPack(paths, 'box-panels', sheetW, sheetH);
    return finish(mesh, 'organizer-box', {
      paths, svg: pack.svg, dxf: pack.dxf, laser: true, print: true,
      sheetW, sheetH, materialT: matT, lid: lidInfo
    });
  }

  function pawShape(cx, cy, s) {
    const pts = [];
    const pad = MeshLib.circle(cx, cy - s * 0.12, s * 0.34, 28);
    // single outline approximation: pad plus toes as a polar blob
    for (let i = 0; i < 72; i++) {
      const a = 2 * Math.PI * i / 72;
      let r = s * 0.34;
      const toes = [[-0.28, 0.28], [-0.1, 0.4], [0.1, 0.4], [0.28, 0.28]];
      toes.forEach(([tx, ty]) => {
        const dx = Math.cos(a) - tx, dy = Math.sin(a) - ty;
        const d = Math.hypot(Math.cos(a) * 0.55 - tx, Math.sin(a) * 0.55 - ty);
        if (d < 0.22) r = Math.max(r, s * 0.52);
      });
      const wobble = 1 + 0.08 * Math.cos(4 * a);
      pts.push([cx + Math.cos(a) * r * wobble, cy + Math.sin(a) * r * wobble]);
    }
    return pts;
  }
  function boneShape(w, h) {
    const r = h * 0.48, cy = h / 2, lx = r, rx = w - r;
    const pts = [];
    for (let i = 0; i <= 18; i++) {
      const a = -Math.PI * 0.42 + (Math.PI * 0.84) * i / 18;
      pts.push([rx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    pts.push([lx + r * 0.25, h * 0.78], [lx, h]);
    for (let i = 0; i <= 18; i++) {
      const a = Math.PI * 0.58 + (Math.PI * 0.84) * i / 18;
      pts.push([lx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    pts.push([lx + r * 0.25, h * 0.22], [rx - r * 0.25, h * 0.22]);
    return pts;
  }
  function treeShape(w, h) {
    return [
      [w * 0.5, h], [w * 0.78, h * 0.62], [w * 0.66, h * 0.62], [w * 0.86, h * 0.34],
      [w * 0.7, h * 0.34], [w * 0.92, h * 0.08], [w * 0.58, h * 0.08], [w * 0.58, 0],
      [w * 0.42, 0], [w * 0.42, h * 0.08], [w * 0.08, h * 0.08], [w * 0.3, h * 0.34],
      [w * 0.14, h * 0.34], [w * 0.34, h * 0.62], [w * 0.22, h * 0.62]
    ];
  }

  function builtinSilhouette(kind, size) {
    const s = size || 50;
    if (kind === 'heart') return MeshLib.heart(s, s * 0.92, 72);
    if (kind === 'star') return MeshLib.star(s / 2, s / 2, s / 2, s / 4.4);
    if (kind === 'paw') return pawShape(s / 2, s / 2, s);
    if (kind === 'bone') return boneShape(s * 1.15, s * 0.55);
    if (kind === 'tree') return treeShape(s, s * 1.15);
    if (kind === 'hexagon') return MeshLib.hexagon(s / 2, s / 2, s / 2);
    return MeshLib.circle(s / 2, s / 2, s / 2, 64);
  }

  function silhouetteFromImage(gray, w, h, widthMm) {
    if (!Trace) throw new Error('Auto-trace is not available.');
    const traced = Trace.traceBitmap(gray, w, h, { threshold: 140, smoothing: 1, outline: true, pxPerMm: w / widthMm, invert: false });
    if (!traced.paths.length) throw new Error('No outline found in that image. Try a darker silhouette on a light background.');
    traced.paths.sort((a, b) => Math.abs(MeshLib.signedArea(b.pts)) - Math.abs(MeshLib.signedArea(a.pts)));
    return MeshLib.simplify(traced.paths[0].pts, 0.25);
  }

  function buildCookie(p, ctx) {
    const size = clamp(num(p.cutterSize, 55), 24, 140);
    let outline;
    if (p.silhouette && p.silhouette.gray) outline = silhouetteFromImage(p.silhouette.gray, p.silhouette.w, p.silhouette.h, size);
    else outline = builtinSilhouette(p.cutterShape || 'heart', size);
    const b = MeshLib.boundsPts(outline);
    outline = MeshLib.movePts(outline, -b.minX + 4, -b.minY + 4);
    const blade = clamp(num(p.bladeT, 0.9), 0.6, 1.6);
    const rim = clamp(num(p.rimW, 8), 4, 16);
    const height = clamp(num(p.cutterH, 14), 8, 24);
    const rimH = 3.2;
    const inner = MeshLib.ccw(outline);
    function outward(dist) {
      const off = MeshLib.offsetPolygon(inner, dist);
      const nested = inner.every(p => MeshLib.pointInPoly(p, off)) && Math.abs(MeshLib.signedArea(off)) > Math.abs(MeshLib.signedArea(inner));
      if (nested && off.length === inner.length) return off;
      const b = MeshLib.boundsPts(inner);
      const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
      const sx = (b.w + dist * 2) / (b.w || 1), sy = (b.h + dist * 2) / (b.h || 1);
      return inner.map(p => [cx + (p[0] - cx) * sx, cy + (p[1] - cy) * sy]);
    }
    const bladeOuter = outward(blade);
    const rimOuter = outward(rim);
    const inR = inner;
    const blR = bladeOuter;
    const rmR = rimOuter;
    const mesh = new MeshLib.Mesh();
    const wall = (ring, z0, z1, flip) => {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        if (flip) mesh.quad([p[0], p[1], z0], [p[0], p[1], z1], [q[0], q[1], z1], [q[0], q[1], z0]);
        else mesh.quad([p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]);
      }
    };
    wall(inR, 0, height, true);
    MeshLib.loftRings(mesh, blR, rmR, 0, height - rimH);
    wall(rmR, height - rimH, height, false);
    const bottom = MeshLib.triangulate(blR, [MeshLib.cw(inR)]);
    bottom.forEach(f => mesh.tri([f[0][0], f[0][1], 0], [f[2][0], f[2][1], 0], [f[1][0], f[1][1], 0]));
    const top = MeshLib.triangulate(rmR, [MeshLib.cw(inR)]);
    top.forEach(f => mesh.tri([f[0][0], f[0][1], height], [f[1][0], f[1][1], height], [f[2][0], f[2][1], height]));
    const bb = MeshLib.boundsPts(rmR);
    const stencilOuter = (function () {
      const off = MeshLib.offsetPolygon(inner, 10);
      if (inner.every(p => MeshLib.pointInPoly(p, off)) && Math.abs(MeshLib.signedArea(off)) > Math.abs(MeshLib.signedArea(inner))) return off;
      const bb = MeshLib.boundsPts(inner);
      const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2;
      return inner.map(p => [cx + (p[0] - cx) * ((bb.w + 20) / (bb.w || 1)), cy + (p[1] - cy) * ((bb.h + 20) / (bb.h || 1))]);
    })();
    const paths = [
      { pts: MeshLib.movePts(stencilOuter, 0, 0), closed: true, layer: 'cut' },
      { pts: inner, closed: true, layer: 'cut' }
    ];
    const sw = Math.max(bb.maxX, MeshLib.boundsPts(stencilOuter).maxX) + 4;
    const sh = Math.max(bb.maxY, MeshLib.boundsPts(stencilOuter).maxY) + 4;
    const pack = exportPack(paths, 'cookie-stencil', sw, sh);
    return finish(mesh, 'cookie-cutter', { paths, svg: pack.svg, dxf: pack.dxf, outline: inner, laser: true, print: true });
  }

  // All traced contours of a silhouette, nested by depth: even depth = solid, odd = hole.
  function silhouetteGroups(gray, w, h, widthMm) {
    if (!Trace) throw new Error('Auto-trace is not available.');
    const traced = Trace.traceBitmap(gray, w, h, { threshold: 140, smoothing: 1, outline: true, pxPerMm: w / widthMm, invert: false });
    const rings = traced.paths.map(p => MeshLib.simplify(p.pts, 0.12)).filter(r => r.length >= 3)
      .map(pts => ({ pts, area: Math.abs(MeshLib.signedArea(pts)) })).filter(r => r.area > 0.25)
      .sort((a, b) => b.area - a.area);
    if (!rings.length) throw new Error('No shape found in that design. Try a bolder design.');
    rings.forEach((r, i) => {
      r.parent = -1;
      for (let j = i - 1; j >= 0; j--) if (MeshLib.pointInPoly(r.pts[0], rings[j].pts)) { r.parent = j; break; }
    });
    rings.forEach(r => { let d = 0, q = r; while (q.parent >= 0) { d++; q = rings[q.parent]; } r.depth = d; });
    const groups = [];
    rings.forEach((r, i) => { if (r.depth % 2 === 0) groups.push({ idx: i, outer: MeshLib.ccw(r.pts), holes: [] }); });
    rings.forEach(r => { if (r.depth % 2 === 1) { const g = groups.find(gg => gg.idx === r.parent); if (g) g.holes.push(MeshLib.cw(r.pts)); } });
    return groups;
  }

  function buildBadge(p, ctx) {
    const shape = p.badgeShape || 'circle';
    const size = clamp(num(p.badgeSize, 50), 20, 160);
    const baseH = clamp(num(p.badgeBase, 2.4), 1, 6);
    const raiseH = clamp(num(p.badgeRaise, 1.2), 0.4, 6);
    const hole = !!p.badgeHole;
    const holeR = clamp(num(p.badgeHoleD, 4.5), 2.5, 10) / 2;
    const margin = 2.5;
    // Design box: the space the design may fill on the base.
    let boxW, boxH, cy = 0;
    if (shape === 'cutout') { boxW = size; boxH = size; }
    else if (shape === 'square') { boxW = size - margin * 2; boxH = size - margin * 2 - (hole ? holeR * 2 + margin : 0); cy = hole ? -(holeR * 2 + margin) / 2 : 0; }
    else { const r = size / 2 - margin; boxW = r * 1.38; boxH = r * 1.38 - (hole ? holeR * 2 + 1.5 : 0); cy = hole ? -(holeR + 0.75) : 0; }
    let groups;
    if (p.silhouette && p.silhouette.gray) groups = silhouetteGroups(p.silhouette.gray, p.silhouette.w, p.silhouette.h, 100);
    else groups = [{ outer: MeshLib.ccw(builtinSilhouette('heart', 100)), holes: [] }];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    groups.forEach(g => g.outer.forEach(q => { minX = Math.min(minX, q[0]); minY = Math.min(minY, q[1]); maxX = Math.max(maxX, q[0]); maxY = Math.max(maxY, q[1]); }));
    const dw = maxX - minX || 1, dh = maxY - minY || 1;
    let sc = Math.min(boxW / dw, boxH / dh);
    const R = size / 2;
    const place = (pts, k) => pts.map(q => [(q[0] - (minX + maxX) / 2) * k, (q[1] - (minY + maxY) / 2) * k + cy]);
    if (shape === 'circle') {
      // Shrink until every point sits inside the rim (and below the keyring hole).
      for (let i = 0; i < 40; i++) {
        let ok = true;
        groups.forEach(g => g.outer.forEach(q => {
          const x = (q[0] - (minX + maxX) / 2) * sc, y = (q[1] - (minY + maxY) / 2) * sc + cy;
          if (Math.hypot(x, y) > R - margin) ok = false;
          if (hole && y > R - margin - holeR * 2 - 1.2) ok = false;
        }));
        if (ok) break;
        sc *= 0.96;
      }
    }
    const placed = groups.map(g => ({ outer: place(g.outer, sc), holes: g.holes.map(h => place(h, sc)) }));
    const mesh = new MeshLib.Mesh();
    const paths = [];
    let sheetW, sheetH, ox, oy;
    if (shape === 'cutout') {
      placed.forEach(g => {
        MeshLib.extrude(mesh, g.outer, g.holes, 0, baseH + raiseH);
        paths.push({ pts: g.outer, closed: true, layer: 'cut' });
        g.holes.forEach(h => paths.push({ pts: h, closed: true, layer: 'cut' }));
      });
      ox = dw * sc / 2 + 2; oy = dh * sc / 2 + 2; sheetW = dw * sc + 4; sheetH = dh * sc + 4;
    } else {
      const base = shape === 'square' ? MeshLib.roundedRect(-R, -R, size, size, Math.min(6, size / 8), 6) : MeshLib.circle(0, 0, R, 96);
      const holes = hole ? [MeshLib.cw(MeshLib.circle(0, R - margin - holeR, holeR, 32))] : [];
      MeshLib.extrude(mesh, MeshLib.ccw(base), holes, 0, baseH);
      placed.forEach(g => MeshLib.extrude(mesh, g.outer, g.holes, baseH, baseH + raiseH));
      paths.push({ pts: base, closed: true, layer: 'cut' });
      holes.forEach(h => paths.push({ pts: h, closed: true, layer: 'cut' }));
      placed.forEach(g => { paths.push({ pts: g.outer, closed: true, layer: 'engrave-fill' }); g.holes.forEach(h => paths.push({ pts: h, closed: true, layer: 'engrave-fill' })); });
      ox = R + 2; oy = R + 2; sheetW = size + 4; sheetH = size + 4;
    }
    mesh.translate(ox, oy, 0);
    const moved = paths.map(q => ({ pts: MeshLib.movePts(q.pts, ox, oy), closed: true, layer: q.layer }));
    const pack = exportPack(moved, 'design-badge', sheetW, sheetH);
    return finish(mesh, 'design-badge', { paths: moved, svg: pack.svg, dxf: pack.dxf, laser: true, print: true, sheetW, sheetH });
  }

  function sampleGray(w, h) {
    w = w || 96; h = h || 96;
    const gray = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const nx = (x / (w - 1)) * 2 - 1, ny = (y / (h - 1)) * 2 - 1;
      const face = Math.exp(-(nx * nx * 1.6 + (ny + 0.05) * (ny + 0.05) * 1.3));
      const eyeL = Math.exp(-((nx + 0.28) * (nx + 0.28) + (ny + 0.12) * (ny + 0.12)) * 40);
      const eyeR = Math.exp(-((nx - 0.28) * (nx - 0.28) + (ny + 0.12) * (ny + 0.12)) * 40);
      const mouth = Math.exp(-((nx * nx) * 8 + (ny - 0.32) * (ny - 0.32) * 30));
      let v = 210 - face * 90 - eyeL * 80 - eyeR * 80 + mouth * 40;
      gray[y * w + x] = clamp(v, 0, 255);
    }
    return { gray, w, h };
  }

  function downsample(gray, w, h, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const nw = Math.max(8, Math.round(w * scale)), nh = Math.max(8, Math.round(h * scale));
    if (nw === w && nh === h) return { gray, w, h };
    const out = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const sx = Math.min(w - 1, Math.round(x * (w - 1) / (nw - 1)));
      const sy = Math.min(h - 1, Math.round(y * (h - 1) / (nh - 1)));
      out[y * nw + x] = gray[sy * w + sx];
    }
    return { gray: out, w: nw, h: nh };
  }

  function buildLithophane(p, ctx) {
    const src = (p.image && p.image.gray) ? p.image : sampleGray(96, 96);
    const img = downsample(src.gray, src.w, src.h, clamp(Math.round(num(p.detail, 120)), 48, 180));
    const width = clamp(num(p.lithoW, 80), 30, 180);
    const minT = clamp(num(p.minT, 0.8), 0.4, 2);
    const maxT = clamp(num(p.maxT, 3.2), minT + 0.4, 6);
    const invert = !!p.invert;
    const style = p.lithoStyle || 'flat';
    const height = width * img.h / img.w;
    const thickAt = (x, y) => {
      let g = img.gray[y * img.w + x] / 255;
      if (invert) g = 1 - g;
      // darker pixels -> thicker, classic lithophane
      return minT + (1 - g) * (maxT - minT);
    };
    const mesh = new MeshLib.Mesh();
    const nx = img.w, ny = img.h;
    const dx = width / (nx - 1), dy = height / (ny - 1);
    const frame = style === 'framed' ? 4 : 0;
    const radius = style === 'curved' ? Math.max(28, width / 1.6) : 0;
    function pos(ix, iy, zOff) {
      const x = ix * dx, y = (ny - 1 - iy) * dy;
      const t = (ix === 0 || iy === 0 || ix === nx - 1 || iy === ny - 1) && frame ? maxT + 0.6 : thickAt(ix, iy);
      if (style === 'curved') {
        const ang = (x - width / 2) / radius;
        const r = radius + t;
        return [r * Math.sin(ang), y, radius - r * Math.cos(ang) + (zOff || 0)];
      }
      return [x + frame, y + frame, t + (zOff || 0)];
    }
    function back(ix, iy) {
      const x = ix * dx, y = (ny - 1 - iy) * dy;
      if (style === 'curved') {
        const ang = (x - width / 2) / radius;
        return [radius * Math.sin(ang), y, radius - radius * Math.cos(ang)];
      }
      return [x + frame, y + frame, 0];
    }
    for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const a = pos(x, y), b = pos(x + 1, y), c = pos(x + 1, y + 1), d = pos(x, y + 1);
      mesh.quad(a, b, c, d);
      const a2 = back(x, y), b2 = back(x + 1, y), c2 = back(x + 1, y + 1), d2 = back(x, y + 1);
      mesh.quad(a2, d2, c2, b2);
    }
    for (let x = 0; x < nx - 1; x++) {
      mesh.quad(back(x, 0), back(x + 1, 0), pos(x + 1, 0), pos(x, 0));
      mesh.quad(pos(x, ny - 1), pos(x + 1, ny - 1), back(x + 1, ny - 1), back(x, ny - 1));
    }
    for (let y = 0; y < ny - 1; y++) {
      mesh.quad(pos(0, y), pos(0, y + 1), back(0, y + 1), back(0, y));
      mesh.quad(back(nx - 1, y), back(nx - 1, y + 1), pos(nx - 1, y + 1), pos(nx - 1, y));
    }
    if (frame) {
      const fw = width + frame * 2, fh = height + frame * 2;
      MeshLib.box(mesh, 0, 0, 0, fw, frame, maxT + 0.8);
      MeshLib.box(mesh, 0, fh - frame, 0, fw, frame, maxT + 0.8);
      MeshLib.box(mesh, 0, frame, 0, frame, height, maxT + 0.8);
      MeshLib.box(mesh, fw - frame, frame, 0, frame, height, maxT + 0.8);
    }
    const lithoBounds = MeshLib.meshBounds(mesh);
    if (lithoBounds.minZ < 0) mesh.translate(0, 0, -lithoBounds.minZ);
    return finish(mesh, 'lithophane', { laser: false, print: true, image: img, lithoStyle: style });
  }

  const CATALOG = [
    { id: 'keychain', name: 'Keychain & Nameplate Factory', badge: '3D + Laser', desc: 'Custom text on a pill, rectangle or tag, with a keyring hole. Raised STL plus cut/engrave SVG and DXF.', print: true, laser: true },
    { id: 'qr', name: 'QR Code Plaque Generator', badge: '3D + Laser', desc: 'Turn a URL, text or Wi-Fi login into a scannable raised plaque and a laser-engrave file.', print: true, laser: true },
    { id: 'tags', name: 'Cable & Bin Tag Generator', badge: '3D + Laser', desc: 'Batch labels with zip-tie slots or snap clips, laid out on your printer or laser bed.', print: true, laser: true },
    { id: 'box', name: 'Custom Box & Organizer Builder', badge: '3D + Laser', desc: 'Parametric box with optional dividers and lid, plus finger-joint laser panels that match material thickness.', print: true, laser: true },
    { id: 'cookie', name: 'Cookie Cutter & Stencil Maker', badge: '3D + Laser', desc: 'Built-in shapes or a traced silhouette become a comfort-rim cutter and a matching laser stencil.', print: true, laser: true },
    { id: 'badge', name: 'Design to 3D Badge', badge: '3D + Laser', desc: 'Any library design becomes a raised badge, magnet or keychain on a round or square base, or a stand-alone cut-out.', print: true, laser: true },
    { id: 'litho', name: 'Photo to 3D Lithophane', badge: '3D Print', desc: 'Turn a photo into a flat, curved or framed lithophane mesh with live 3D preview.', print: true, laser: false }
  ];

  function build(id, params, ctx) {
    ctx = ctx || {};
    if (id === 'keychain') return buildKeychain(params || {}, ctx);
    if (id === 'qr') return buildQr(params || {}, ctx);
    if (id === 'tags') return buildTags(params || {}, ctx);
    if (id === 'box') return buildBox(params || {}, ctx);
    if (id === 'cookie') return buildCookie(params || {}, ctx);
    if (id === 'litho') return buildLithophane(params || {}, ctx);
    if (id === 'badge') return buildBadge(params || {}, ctx);
    if (EXTRA[id]) return EXTRA[id](params || {}, ctx);
    throw new Error('Unknown generator: ' + id);
  }

  // Other modules (premium map makers) add their builders here.
  const EXTRA = {};
  function register(meta, fn) {
    if (!meta || !fn) return;
    EXTRA[meta.id] = fn;
    const at = CATALOG.findIndex(c => c.id === meta.id);
    if (at >= 0) CATALOG[at] = meta;
    else {
      // Premium makers lead the gallery.
      const firstPlain = CATALOG.findIndex(c => !c.premium);
      CATALOG.splice(firstPlain < 0 ? CATALOG.length : firstPlain, 0, meta);
    }
  }

  const api = {
    CATALOG, build, register, finishExternal: finish, silhouetteGroups, flattenFontPath, placeText, sampleGray, builtinSilhouette,
    qrPayload, layoutItems, fingerPanel
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWGenerators = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
