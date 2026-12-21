/* Client-side auto-trace and background cleanup. No network, no API keys. */
(function (root) {
  'use strict';

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  function imageToGray(data, w, h) {
    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const a = data[i * 4 + 3] / 255;
      const g = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      gray[i] = g * a + 255 * (1 - a);
    }
    return gray;
  }

  function thresholdMask(gray, w, h, threshold, invert) {
    const mask = new Uint8Array(w * h);
    const t = clamp(threshold, 0, 255);
    for (let i = 0; i < w * h; i++) {
      const on = gray[i] < t;
      mask[i] = invert ? (on ? 0 : 1) : (on ? 1 : 0);
    }
    return mask;
  }

  function neighbors(mask, w, h, x, y) {
    const out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx]) out.push([xx, yy]);
    }
    return out;
  }

  function traceContours(mask, w, h) {
    const seen = new Uint8Array(w * h);
    const contours = [];
    const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!mask[i] || seen[i]) continue;
        // start a contour on a boundary pixel
        const leftEmpty = x === 0 || !mask[i - 1];
        if (!leftEmpty) continue;
        const pts = [];
        let cx = x, cy = y, dir = 0, guard = 0;
        do {
          pts.push([cx, cy]);
          seen[cy * w + cx] = 1;
          let found = false;
          for (let k = 0; k < 8; k++) {
            const nd = (dir + 6 + k) % 8; // start looking from left of current heading
            const nx = cx + dirs[nd][0], ny = cy + dirs[nd][1];
            if (nx >= 0 && ny >= 0 && nx < w && ny < h && mask[ny * w + nx]) {
              cx = nx; cy = ny; dir = nd; found = true; break;
            }
          }
          if (!found) break;
          guard++;
        } while ((cx !== x || cy !== y) && guard < w * h * 2);
        if (pts.length >= 8) contours.push(pts);
      }
    }
    return contours;
  }

  function douglasPeucker(pts, tol) {
    if (pts.length < 3) return pts.slice();
    const sq = tol * tol;
    function dist2(p, a, b) {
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
        const d = dist2(pts[i], pts[s], pts[e]);
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > sq) {
        rec(s, idx, out);
        rec(idx, e, out);
      } else out.push(pts[e]);
    }
    const out = [pts[0]];
    rec(0, pts.length - 1, out);
    return out;
  }

  function chaikin(pts, closed, rounds) {
    let cur = pts.slice();
    for (let r = 0; r < rounds; r++) {
      const next = [];
      const n = cur.length;
      const last = closed ? n : n - 1;
      if (!closed) next.push(cur[0]);
      for (let i = 0; i < last; i++) {
        const a = cur[i], b = cur[(i + 1) % n];
        next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
        next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
      }
      if (!closed) next.push(cur[n - 1]);
      cur = next;
    }
    return cur;
  }

  function traceBitmap(gray, w, h, opt) {
    const o = Object.assign({ threshold: 128, invert: false, smoothing: 1, outline: true, minArea: 12, pxPerMm: 10 }, opt || {});
    const mask = thresholdMask(gray, w, h, o.threshold, o.invert);
    let contours = traceContours(mask, w, h);
    const paths = [];
    contours.forEach(c => {
      if (c.length < o.minArea) return;
      let pts = douglasPeucker(c, Math.max(0.4, 1.6 - o.smoothing * 0.3));
      if (o.smoothing > 0) pts = chaikin(pts, true, Math.min(3, Math.round(o.smoothing)));
      const mm = pts.map(p => [p[0] / o.pxPerMm, (h - p[1]) / o.pxPerMm]);
      paths.push({ pts: mm, closed: true, layer: o.outline ? 'cut' : 'engrave' });
    });
    return { mask, paths, contours: contours.length };
  }

  function sampleCorners(data, w, h) {
    const pts = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [Math.floor(w / 2), 0], [Math.floor(w / 2), h - 1]];
    let r = 0, g = 0, b = 0, n = 0;
    pts.forEach(([x, y]) => {
      x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
      const i = (y * w + x) * 4;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    });
    return [r / n, g / n, b / n];
  }

  function removeBackground(data, w, h, opt) {
    const o = Object.assign({ tolerance: 42, contrast: 1, threshold: null, key: null, feather: 8 }, opt || {});
    const key = o.key || sampleCorners(data, w, h);
    const out = new Uint8ClampedArray(data.length);
    const tol = Math.max(1, o.tolerance);
    const contrast = o.contrast || 1;
    for (let i = 0; i < w * h; i++) {
      let r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], a = data[i * 4 + 3];
      r = clamp((r - 128) * contrast + 128, 0, 255);
      g = clamp((g - 128) * contrast + 128, 0, 255);
      b = clamp((b - 128) * contrast + 128, 0, 255);
      const dist = Math.hypot(r - key[0], g - key[1], b - key[2]);
      let alpha = a;
      if (dist < tol) alpha = 0;
      else if (dist < tol + o.feather) alpha = Math.round(a * (dist - tol) / o.feather);
      if (o.threshold != null) {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        if (gray > o.threshold) alpha = 0;
      }
      out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = alpha;
    }
    return { data: out, key };
  }

  function pathsToSvg(paths, widthMm, heightMm) {
    const exp = (typeof module !== 'undefined' && module.exports && root.BWExport) ? root.BWExport : root.BWExport;
    if (exp && exp.pathsToSvg) return exp.pathsToSvg(paths, { widthMm, heightMm, margin: 0, name: 'Bedwright trace' });
    const body = (paths || []).map(p => {
      const d = 'M' + p.pts.map(q => q[0].toFixed(3) + ' ' + q[1].toFixed(3)).join(' L ') + (p.closed ? ' Z' : '');
      return '<path d="' + d + '" fill="none" stroke="#000" stroke-width="0.1"/>';
    }).join('');
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + widthMm + 'mm" height="' + heightMm + 'mm" viewBox="0 0 ' + widthMm + ' ' + heightMm + '">' + body + '</svg>';
  }

  const api = { imageToGray, thresholdMask, traceBitmap, removeBackground, sampleCorners, pathsToSvg, douglasPeucker };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWTrace = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
