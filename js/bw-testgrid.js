/* Material test grid: power vs speed squares sized to the selected laser bed and wattage. */
(function (root) {
  'use strict';

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  function defaultAxes(profile) {
    const w = (profile && profile.wattage) || 10;
    const speeds = w >= 30 ? [2000, 4000, 6000, 8000, 10000] : w >= 15 ? [1500, 3000, 4500, 6000, 8000] : [1000, 2000, 3000, 4000, 5000];
    const powers = [10, 25, 40, 55, 70, 85, 100];
    return { speeds, powers };
  }

  function layout(profile, opt) {
    const p = profile || { workX: 130, workY: 130, sMax: 1000, laserMode: 'M4', wattage: 10, name: 'Laser' };
    const axes = defaultAxes(p);
    const speeds = (opt && opt.speeds) || axes.speeds;
    const powers = (opt && opt.powers) || axes.powers;
    const margin = Math.min(6, Math.max(1, Math.min(p.workX, p.workY) * 0.04));
    const label = Math.min(8, Math.max(1, Math.min(p.workX, p.workY) * 0.06));
    const gap = Math.min(1.2, Math.max(0.3, Math.min(p.workX, p.workY) * 0.01));
    const maxW = Math.max(1, p.workX - margin * 2 - label);
    const maxH = Math.max(1, p.workY - margin * 2 - label);
    const rawCell = Math.min((maxW - gap * (speeds.length - 1)) / speeds.length, (maxH - gap * (powers.length - 1)) / powers.length);
    const cell = clamp(rawCell, 0.8, 12);
    const gridW = speeds.length * cell + (speeds.length - 1) * gap;
    const gridH = powers.length * cell + (powers.length - 1) * gap;
    const originX = margin + label;
    const originY = margin + label;
    return { speeds, powers, cell, gap, originX, originY, gridW, gridH, margin, label, profile: p };
  }


  // small stroke digits for axis labels (each digit in a 0..1 box, y up)
  const DIGITS = {
    '0': [[[0,0],[1,0],[1,2],[0,2],[0,0]]],
    '1': [[[0.3,1.5],[0.6,2],[0.6,0]], [[0.2,0],[1,0]]],
    '2': [[[0,1.6],[0.3,2],[0.8,2],[1,1.6],[1,1.2],[0,0.3],[0,0],[1,0]]],
    '3': [[[0,1.8],[0.3,2],[0.8,2],[1,1.7],[0.8,1.05],[0.4,1],[0.8,1],[1,0.4],[0.8,0],[0.3,0],[0,0.2]]],
    '4': [[[0.8,0],[0.8,2],[0,0.6],[1,0.6]]],
    '5': [[[1,2],[0,2],[0,1.1],[0.7,1.1],[1,0.7],[1,0.3],[0.7,0],[0.2,0],[0,0.2]]],
    '6': [[[0.9,2],[0.3,1.6],[0,0.8],[0,0.3],[0.3,0],[0.7,0],[1,0.3],[1,0.7],[0.7,1],[0.2,1],[0,0.7]]],
    '7': [[[0,2],[1,2],[0.4,0]]],
    '8': [[[0.3,1],[0,1.3],[0,1.7],[0.3,2],[0.7,2],[1,1.7],[1,1.3],[0.7,1],[0.3,1],[0,0.7],[0,0.3],[0.3,0],[0.7,0],[1,0.3],[1,0.7],[0.7,1]]],
    '9': [[[0.1,0],[0.7,0.4],[1,1.2],[1,1.7],[0.7,2],[0.3,2],[0,1.7],[0,1.3],[0.3,1],[0.8,1],[1,1.3]]],
    '%': [[[0,0],[1,2]], [[0.1,1.8],[0.1,1.8]]]
  };
  function labelPaths(text, x, y, h, center) {
    const w = h * 0.55, gap = h * 0.25;
    const chars = String(text).split('');
    const total = chars.length * w + (chars.length - 1) * gap;
    let cx = center ? x - total / 2 : x;
    const out = [];
    chars.forEach(ch => {
      (DIGITS[ch] || []).forEach(st => {
        if (st.length < 2 || (st.length === 2 && st[0][0] === st[1][0] && st[0][1] === st[1][1])) return;
        out.push({ pts: st.map(q => [cx + q[0] * w, y + q[1] / 2 * h]), closed: false, layer: 'engrave' });
      });
      cx += w + gap;
    });
    return out;
  }

  function squarePath(x, y, s) {
    return { pts: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]], closed: true, layer: 'engrave-fill' };
  }

  function hatchSquare(x, y, s, spacing) {
    const lines = [];
    for (let yy = y + spacing / 2; yy < y + s; yy += spacing) {
      lines.push({ pts: [[x, yy], [x + s, yy]], closed: false, layer: 'engrave' });
    }
    return lines;
  }

  function buildTestGrid(profile, opt) {
    const L = layout(profile, opt || {});
    const p = L.profile;
    const sMax = p.sMax || 1000;
    const mode = p.laserMode === 'M3' ? 'M3' : 'M4';
    const spacing = (opt && opt.spacing) || 0.2;
    const paths = [];
    const g = [];
    g.push('; Bedwright material test grid');
    g.push('; Machine: ' + (p.name || 'Laser') + ', ' + (p.wattage || '?') + ' W, bed ' + p.workX + ' x ' + p.workY + ' mm');
    g.push('; Rows = power %, columns = speed mm/min. Test on scrap. This is a starting map, not a verified recipe.');
    if (opt && opt.label) g.push('; Grid for: ' + opt.label);
    g.push('G21');
    g.push('G90');
    g.push('M5');

    // axis ticks as tiny marks
    L.speeds.forEach((spd, i) => {
      const x = L.originX + i * (L.cell + L.gap);
      paths.push({ pts: [[x, L.originY - 2], [x + L.cell, L.originY - 2]], closed: false, layer: 'engrave' });
    });

    // axis labels: speed above each column, power left of each row, engraved lightly
    const labH = Math.max(1.2, Math.min(3.2, L.label * 0.55));
    const labels = [];
    L.speeds.forEach((spd, i) => {
      const x = L.originX + i * (L.cell + L.gap) + L.cell / 2;
      labelPaths(String(spd), x, L.originY + L.gridH + Math.max(1, L.gap + 0.6), labH, true).forEach(pth => labels.push(pth));
    });
    L.powers.forEach((pwr, row) => {
      const y = L.originY + row * (L.cell + L.gap) + L.cell / 2 - labH / 2;
      const txt = String(pwr);
      const wEst = txt.length * labH * 0.8;
      labelPaths(txt, Math.max(0.2, L.originX - 1 - wEst), y, labH, false).forEach(pth => labels.push(pth));
    });
    const fits = labels.every(pth => pth.pts.every(q => q[0] >= 0 && q[1] >= 0 && q[0] <= p.workX && q[1] <= p.workY));
    if (labels.length && fits && !(opt && opt.labels === false)) {
      const lp = Math.max(1, Math.round(((opt && opt.labelPower) || 70) / 100 * sMax));
      g.push('; axis labels');
      labels.forEach(pth => {
        paths.push(pth);
        g.push('G0 X' + pth.pts[0][0].toFixed(3) + ' Y' + pth.pts[0][1].toFixed(3));
        g.push(mode + ' S' + lp);
        for (let i = 1; i < pth.pts.length; i++) g.push('G1 X' + pth.pts[i][0].toFixed(3) + ' Y' + pth.pts[i][1].toFixed(3) + ' F' + Math.min(1500, Math.max(600, L.speeds[0])));
        g.push('M5');
      });
    }

    L.powers.forEach((pwr, row) => {
      L.speeds.forEach((spd, col) => {
        const x = L.originX + col * (L.cell + L.gap);
        const y = L.originY + row * (L.cell + L.gap);
        const outline = squarePath(x, y, L.cell);
        paths.push(outline);
        const fills = hatchSquare(x, y, L.cell, spacing);
        fills.forEach(f => paths.push(f));
        const sVal = Math.max(1, Math.round(pwr / 100 * sMax));
        g.push('; P' + pwr + '% F' + spd);
        fills.forEach(f => {
          g.push('G0 X' + f.pts[0][0].toFixed(3) + ' Y' + f.pts[0][1].toFixed(3));
          g.push(mode + ' S' + sVal);
          g.push('G1 X' + f.pts[1][0].toFixed(3) + ' Y' + f.pts[1][1].toFixed(3) + ' F' + spd);
          g.push('M5');
        });
        g.push('G0 X' + outline.pts[0][0].toFixed(3) + ' Y' + outline.pts[0][1].toFixed(3));
        g.push(mode + ' S' + sVal);
        for (let i = 1; i < outline.pts.length; i++) g.push('G1 X' + outline.pts[i][0].toFixed(3) + ' Y' + outline.pts[i][1].toFixed(3) + ' F' + spd);
        g.push('G1 X' + outline.pts[0][0].toFixed(3) + ' Y' + outline.pts[0][1].toFixed(3) + ' F' + spd);
        g.push('M5');
      });
    });
    g.push('M5');
    g.push('G0 X0 Y0');
    g.push('; end');
    return {
      gcode: g.join('\n') + '\n',
      paths,
      layout: L,
      widthMm: L.originX + L.gridW + L.margin,
      heightMm: L.originY + L.gridH + L.margin
    };
  }

  const api = { defaultAxes, layout, buildTestGrid, labelPaths };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWTestGrid = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
