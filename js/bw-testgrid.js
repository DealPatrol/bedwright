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
    g.push('G21');
    g.push('G90');
    g.push('M5');

    // axis ticks as tiny marks
    L.speeds.forEach((spd, i) => {
      const x = L.originX + i * (L.cell + L.gap);
      paths.push({ pts: [[x, L.originY - 2], [x + L.cell, L.originY - 2]], closed: false, layer: 'engrave' });
    });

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

  const api = { defaultAxes, layout, buildTestGrid };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWTestGrid = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
