/* Laser design export: SVG and DXF with millimetre units and separate engrave/cut layers. */
(function (root) {
  'use strict';

  function boundsOf(paths) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    (paths || []).forEach(p => (p.pts || []).forEach(q => {
      if (q[0] < minX) minX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] > maxY) maxY = q[1];
    }));
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0, w: 0, h: 0 };
    return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
  }

  function pathD(pts, closed) {
    if (!pts || pts.length < 2) return '';
    let d = 'M' + pts[0][0].toFixed(3) + ' ' + pts[0][1].toFixed(3);
    for (let i = 1; i < pts.length; i++) d += ' L' + pts[i][0].toFixed(3) + ' ' + pts[i][1].toFixed(3);
    if (closed) d += ' Z';
    return d;
  }

  function layerOf(p, fallback) {
    if (p.layer) return p.layer;
    if (p.cut) return 'cut';
    if (p.fill) return 'engrave-fill';
    return fallback || 'engrave';
  }

  function colorOf(layer) {
    if (layer === 'cut') return '#ff0000';
    if (layer === 'engrave-fill') return '#0000ff';
    return '#000000';
  }

  function pathsToSvg(paths, opt) {
    const o = Object.assign({ name: 'Bedwright design', widthMm: null, heightMm: null, margin: 1, flipY: true }, opt || {});
    const b = boundsOf(paths);
    const margin = o.margin;
    const w = (o.widthMm != null ? o.widthMm : b.w + margin * 2) || 10;
    const h = (o.heightMm != null ? o.heightMm : b.h + margin * 2) || 10;
    const dx = o.widthMm != null ? 0 : margin - b.minX;
    const dy = o.heightMm != null ? 0 : margin - b.minY;
    const groups = { engrave: [], 'engrave-fill': [], cut: [] };
    (paths || []).forEach(p => {
      const layer = layerOf(p);
      const pts = (p.pts || []).map(q => {
        const x = q[0] + dx;
        const y = o.flipY ? (h - (q[1] + dy)) : (q[1] + dy);
        return [x, y];
      });
      const d = pathD(pts, !!p.closed);
      if (!d) return;
      if (!groups[layer]) groups[layer] = [];
      const filled = layer === 'engrave-fill';
      groups[layer].push('<path d="' + d + '" fill="' + (filled ? colorOf(layer) : 'none') + '" stroke="' + colorOf(layer) + '" stroke-width="0.1"/>');
    });
    const body = Object.keys(groups).filter(k => groups[k].length).map(k =>
      '  <g id="' + k + '" inkscape:label="' + k + '" data-layer="' + k + '">\n    ' + groups[k].join('\n    ') + '\n  </g>'
    ).join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ' +
      'width="' + w.toFixed(3) + 'mm" height="' + h.toFixed(3) + 'mm" viewBox="0 0 ' + w.toFixed(3) + ' ' + h.toFixed(3) + '">\n' +
      '  <title>' + String(o.name).replace(/[<>&]/g, '') + '</title>\n' +
      '  <desc>Bedwright laser export. Units are millimetres. Black = engrave, blue = fill, red = cut.</desc>\n' +
      body + '\n</svg>\n';
  }

  function dxfPair(code, value) { return String(code) + '\n' + String(value) + '\n'; }

  function pathsToDxf(paths, opt) {
    const o = Object.assign({ name: 'Bedwright design', flipY: false, heightMm: null }, opt || {});
    const b = boundsOf(paths);
    const h = o.heightMm != null ? o.heightMm : (b.maxY + 1);
    let out = '';
    out += dxfPair(0, 'SECTION');
    out += dxfPair(2, 'HEADER');
    out += dxfPair(9, '$INSUNITS');
    out += dxfPair(70, 4); // millimetres
    out += dxfPair(9, '$MEASUREMENT');
    out += dxfPair(70, 1);
    out += dxfPair(0, 'ENDSEC');
    out += dxfPair(0, 'SECTION');
    out += dxfPair(2, 'TABLES');
    out += dxfPair(0, 'TABLE');
    out += dxfPair(2, 'LAYER');
    out += dxfPair(70, 3);
    [['ENGRAVE', 7], ['FILL', 5], ['CUT', 1]].forEach(([name, color]) => {
      out += dxfPair(0, 'LAYER');
      out += dxfPair(2, name);
      out += dxfPair(70, 0);
      out += dxfPair(62, color);
      out += dxfPair(6, 'CONTINUOUS');
    });
    out += dxfPair(0, 'ENDTAB');
    out += dxfPair(0, 'ENDSEC');
    out += dxfPair(0, 'SECTION');
    out += dxfPair(2, 'ENTITIES');
    (paths || []).forEach(p => {
      const pts = p.pts || [];
      if (pts.length < 2) return;
      const layer = layerOf(p) === 'cut' ? 'CUT' : (layerOf(p) === 'engrave-fill' ? 'FILL' : 'ENGRAVE');
      out += dxfPair(0, 'LWPOLYLINE');
      out += dxfPair(8, layer);
      out += dxfPair(90, pts.length);
      out += dxfPair(70, p.closed ? 1 : 0);
      pts.forEach(q => {
        const y = o.flipY ? (h - q[1]) : q[1];
        out += dxfPair(10, q[0].toFixed(4));
        out += dxfPair(20, y.toFixed(4));
      });
    });
    out += dxfPair(0, 'ENDSEC');
    out += dxfPair(0, 'EOF');
    return out;
  }

  function arcCenterFromRadius(x, y, nx, ny, radius, cw) {
    const dx = nx - x, dy = ny - y;
    const dist = Math.hypot(dx, dy);
    let r = Math.abs(radius);
    // Rounded coordinates can make a near-semicircle chord slightly longer than the diameter.
    const slack = Math.max(0.05, r * 0.002);
    if (!(r > 0) || dist < 1e-9 || dist > r * 2 + slack) return null;
    if (dist > r * 2) r = dist / 2;
    const h = Math.sqrt(Math.max(0, r * r - (dist * dist) / 4));
    const mx = (x + nx) / 2, my = (y + ny) / 2;
    const px = -dy / dist, py = dx / dist;
    const sign = (cw ? -1 : 1) * (radius < 0 ? -1 : 1);
    return { i: mx + sign * h * px - x, j: my + sign * h * py - y };
  }

  function arcPoints(x, y, nx, ny, i, j, cw) {
    const ox = x + i, oy = y + j;
    const r = Math.hypot(x - ox, y - oy) || 0.001;
    let a0 = Math.atan2(y - oy, x - ox), a1 = Math.atan2(ny - oy, nx - ox);
    let sweep = cw ? a0 - a1 : a1 - a0;
    if (sweep <= 1e-9) sweep += 2 * Math.PI;
    const n = Math.max(8, Math.ceil(sweep / (Math.PI / 18)));
    const pts = [];
    for (let k = 1; k <= n; k++) {
      const a = cw ? a0 - sweep * k / n : a0 + sweep * k / n;
      pts.push([ox + r * Math.cos(a), oy + r * Math.sin(a)]);
    }
    return pts;
  }

  function gcodeToExportPaths(gcode) {
    const paths = [];
    let cur = null, x = 0, y = 0, cutting = false;
    const startCut = () => {
      cur = { pts: [[x, y]], closed: false, layer: 'engrave' };
      paths.push(cur);
    };
    String(gcode || '').split(/\r?\n/).forEach(raw => {
      const l = raw.replace(/;.*$/, '').trim();
      if (!l) return;
      const c = (/^(G0|G1|G2|G3|G00|G01|G02|G03|M3|M4|M5)(?!\d)/i.exec(l) || [])[1];
      if (!c) return;
      const C = c.toUpperCase().replace(/^G0(\d)$/, 'G$1');
      const sMatch = /S(-?[\d.]+)/i.exec(l);
      if (C === 'M5') { cutting = false; cur = null; return; }
      if (C === 'M3' || C === 'M4') {
        cutting = !sMatch || parseFloat(sMatch[1]) > 0;
        if (!cutting) cur = null;
        return;
      }
      if (sMatch) cutting = parseFloat(sMatch[1]) > 0;
      const mx = /X(-?[\d.]+)/i.exec(l), my = /Y(-?[\d.]+)/i.exec(l);
      const nx = mx ? parseFloat(mx[1]) : x, ny = my ? parseFloat(my[1]) : y;
      if (C === 'G0' || !cutting) {
        cur = null;
        x = nx; y = ny;
        return;
      }
      if (!cur) startCut();
      if (C === 'G1') cur.pts.push([nx, ny]);
      else if (C === 'G2' || C === 'G3') {
        const mi = /I(-?[\d.]+)/i.exec(l), mj = /J(-?[\d.]+)/i.exec(l), mr = /R(-?[\d.]+)/i.exec(l);
        let i = mi ? parseFloat(mi[1]) : null;
        let j = mj ? parseFloat(mj[1]) : null;
        if (i == null && j == null && mr) {
          const center = arcCenterFromRadius(x, y, nx, ny, parseFloat(mr[1]), C === 'G2');
          if (center) { i = center.i; j = center.j; }
        }
        if (i == null && j == null) cur.pts.push([nx, ny]);
        else arcPoints(x, y, nx, ny, i || 0, j || 0, C === 'G2').forEach(p => cur.pts.push(p));
      }
      x = nx; y = ny;
    });
    return paths.filter(p => p.pts.length > 1);
  }

  const api = { boundsOf, pathsToSvg, pathsToDxf, gcodeToExportPaths, pathD };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
