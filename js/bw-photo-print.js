/* Bedwright Photo to 3D Print: turns a photo into a relief plaque or lithophane STL,
   then slices it with the built-in printer slicer (stl-slicer-worker.js). Runs on the phone; nothing is uploaded. */
(function (root) {
  'use strict';

  // ---------- pure image + mesh helpers (also usable from Node tests) ----------
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  // rgba -> luminance 0..255, transparent pixels treated as white
  function toGray(rgba, w, h) {
    const g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const a = rgba[i * 4 + 3] / 255;
      const l = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
      g[i] = l * a + 255 * (1 - a);
    }
    return g;
  }

  // Bounding box of everything that is not near-white background, with a small margin.
  function contentBounds(gray, w, h, thresh) {
    thresh = thresh == null ? 238 : thresh;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (gray[y * w + x] < thresh) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return { x: 0, y: 0, w: w, h: h, trimmed: false };
    const m = Math.round(Math.max(w, h) * 0.015);
    minX = Math.max(0, minX - m); minY = Math.max(0, minY - m);
    maxX = Math.min(w - 1, maxX + m); maxY = Math.min(h - 1, maxY + m);
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const trimmed = bw < w * 0.985 || bh < h * 0.985;
    return { x: minX, y: minY, w: bw, h: bh, trimmed: trimmed };
  }

  // Area-average resample of a gray image region into gw x gh.
  function resample(gray, w, h, box, gw, gh) {
    const out = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) {
      const sy0 = box.y + j * box.h / gh, sy1 = box.y + (j + 1) * box.h / gh;
      for (let i = 0; i < gw; i++) {
        const sx0 = box.x + i * box.w / gw, sx1 = box.x + (i + 1) * box.w / gw;
        let sum = 0, n = 0;
        const y0 = Math.floor(sy0), y1 = Math.min(h - 1, Math.max(y0, Math.ceil(sy1) - 1));
        const x0 = Math.floor(sx0), x1 = Math.min(w - 1, Math.max(x0, Math.ceil(sx1) - 1));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { sum += gray[y * w + x]; n++; }
        out[j * gw + i] = n ? sum / n : 255;
      }
    }
    return out;
  }

  function blur(g, w, h, radius) {
    radius = Math.round(radius);
    if (radius < 1) return g;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -radius; k <= radius; k++) { const xx = x + k; if (xx < 0 || xx >= w) continue; s += g[y * w + xx]; n++; }
      tmp[y * w + x] = s / n;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let k = -radius; k <= radius; k++) { const yy = y + k; if (yy < 0 || yy >= h) continue; s += tmp[yy * w + x]; n++; }
      out[y * w + x] = s / n;
    }
    return out;
  }

  // Tone: brightness -100..100, contrast -100..100, gamma 0.3..3
  function tone(v, o) {
    let x = v / 255;
    x = x + (o.brightness || 0) / 100;
    const c = clamp(o.contrast || 0, -99, 99) / 100;
    const f = (1 + c) / (1 - c);
    x = (x - 0.5) * f + 0.5;
    x = clamp(x, 0, 1);
    const gm = o.gamma || 1;
    if (gm !== 1) x = Math.pow(x, gm);
    return x;
  }

  /* Build the height field (vertex grid) for a relief plaque or lithophane.
     gray/w/h: source luminance. Returns { z, gw, gh, widthMm, heightMm, minZ, maxZ, mode } */
  function buildHeightField(gray, w, h, opt) {
    const o = Object.assign({ mode: 'relief', widthMm: 110, trim: true, baseMm: 1.6, reliefMm: 2.0, minT: 0.8, maxT: 3.0,
      contrast: 30, brightness: 0, gamma: 1, smooth: 0, frame: false, frameMm: 3, frameRaiseMm: 1.0, detail: 140, invert: false }, opt || {});
    const box = o.trim ? contentBounds(gray, w, h) : { x: 0, y: 0, w: w, h: h, trimmed: false };
    const widthMm = clamp(+o.widthMm || 110, 20, 200);
    const aspect = box.h / box.w;
    const heightMm = widthMm * aspect;
    const detail = clamp(Math.round(o.detail || 128), 40, 220);
    let gw, gh;
    if (widthMm >= heightMm) { gw = detail; gh = Math.max(12, Math.round(detail * aspect)); }
    else { gh = detail; gw = Math.max(12, Math.round(detail / aspect)); }
    let g = resample(gray, w, h, box, gw, gh);
    if (o.smooth > 0) g = blur(g, gw, gh, o.smooth);
    const z = new Float32Array(gw * gh);
    const base = clamp(+o.baseMm || 1.6, 0.6, 6);
    const relief = clamp(+o.reliefMm || 2.0, 0.4, 8);
    const minT = clamp(+o.minT || 0.8, 0.4, 2.5);
    const maxT = clamp(+o.maxT || 3.0, minT + 0.4, 6);
    for (let i = 0; i < gw * gh; i++) {
      let t = tone(g[i], o);
      if (o.invert) t = 1 - t;
      const dark = 1 - t;
      z[i] = o.mode === 'litho' ? minT + dark * (maxT - minT) : base + dark * relief;
    }
    // Optional raised border frame (rounded inner corners), kept inside the outline.
    if (o.frame) {
      const fw = clamp(+o.frameMm || 3, 1, 10);
      const raise = clamp(+o.frameRaiseMm || 1.0, 0.2, 4);
      const dx = widthMm / (gw - 1), dy = heightMm / (gh - 1);
      const r = fw * 1.2;
      let topMax = 0;
      for (let i = 0; i < z.length; i++) if (z[i] > topMax) topMax = z[i];
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
        const x = i * dx, y = j * dy;
        const ex = Math.min(x, widthMm - x), ey = Math.min(y, heightMm - y);
        let inside;
        if (ex < r && ey < r) inside = Math.hypot(r - ex, r - ey) < r; // rounded corner zone
        else inside = true;
        const inBorder = !inside || ex < fw || ey < fw;
        if (inBorder) z[j * gw + i] = Math.max(z[j * gw + i], topMax + raise * 0.6);
      }
    }
    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < z.length; i++) { if (z[i] < minZ) minZ = z[i]; if (z[i] > maxZ) maxZ = z[i]; }
    return { z: z, gw: gw, gh: gh, widthMm: widthMm, heightMm: heightMm, minZ: minZ, maxZ: maxZ, mode: o.mode, trimmed: box.trimmed, crop: box };
  }

  // Watertight solid: height-field top, flat bottom at z=0, vertical side walls.
  function heightFieldToTriangles(hf) {
    const gw = hf.gw, gh = hf.gh, z = hf.z;
    const dx = hf.widthMm / (gw - 1), dy = hf.heightMm / (gh - 1);
    const tris = [];
    const T = (i, j) => [i * dx, (gh - 1 - j) * dy, z[j * gw + i]];
    const B = (i, j) => [i * dx, (gh - 1 - j) * dy, 0];
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const a = T(i, j), b = T(i + 1, j), c = T(i + 1, j + 1), d = T(i, j + 1);
      // image row j+1 is lower in model Y, so flip order to keep top faces pointing up
      tris.push([a, d, c], [a, c, b]);
      const a2 = B(i, j), b2 = B(i + 1, j), c2 = B(i + 1, j + 1), d2 = B(i, j + 1);
      tris.push([a2, b2, c2], [a2, c2, d2]);
    }
    // Walls run opposite to the top surface's boundary edge so every edge is shared both ways.
    const wall = (t1, t2, b1, b2) => { tris.push([t2, t1, b1], [t2, b1, b2]); };
    for (let i = 0; i < gw - 1; i++) {
      wall(T(i + 1, 0), T(i, 0), B(i + 1, 0), B(i, 0));                 // top edge of image (max Y)
      wall(T(i, gh - 1), T(i + 1, gh - 1), B(i, gh - 1), B(i + 1, gh - 1)); // bottom edge
    }
    for (let j = 0; j < gh - 1; j++) {
      wall(T(0, j), T(0, j + 1), B(0, j), B(0, j + 1));                 // left edge
      wall(T(gw - 1, j + 1), T(gw - 1, j), B(gw - 1, j + 1), B(gw - 1, j)); // right edge
    }
    return tris;
  }

  function encodeBinaryStl(tris, name) {
    const buf = new ArrayBuffer(84 + tris.length * 50);
    const dv = new DataView(buf);
    const head = 'Bedwright ' + (name || 'photo print');
    for (let i = 0; i < Math.min(79, head.length); i++) dv.setUint8(i, head.charCodeAt(i) & 0x7f);
    dv.setUint32(80, tris.length, true);
    let o = 84;
    for (const t of tris) {
      const a = t[0], b = t[1], c = t[2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / len, true); dv.setFloat32(o + 4, ny / len, true); dv.setFloat32(o + 8, nz / len, true); o += 12;
      for (const p of t) { dv.setFloat32(o, p[0], true); dv.setFloat32(o + 4, p[1], true); dv.setFloat32(o + 8, p[2], true); o += 12; }
      dv.setUint16(o, 0, true); o += 2;
    }
    return buf;
  }

  const core = { toGray, contentBounds, resample, blur, tone, buildHeightField, heightFieldToTriangles, encodeBinaryStl };
  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  if (typeof document === 'undefined') return;

  // ---------- UI ----------
  const S = { img: null, name: 'photo', gray: null, w: 0, h: 0, hf: null, stl: null, tris: 0, gcode: null, stats: null, seq: 0, worker: null,
    mode: 'relief', widthMm: 110, quality: 'fine' };

  function $(id) { return document.getElementById(id); }
  function num(id, d) { const v = parseFloat($(id).value); return isFinite(v) ? v : d; }
  function status(text, kind) {
    const el = $('ppStatus'); if (!el) return;
    el.textContent = text || '';
    el.className = 'onetap-status' + (kind ? ' ' + kind : '');
  }
  function toast(msg, err) { if (typeof bwToast === 'function') bwToast(msg, err); }

  function readOptions() {
    return {
      mode: S.mode,
      widthMm: S.widthMm,
      trim: $('ppTrim').checked,
      baseMm: num('ppBase', 1.6),
      reliefMm: num('ppRelief', 2.0),
      minT: num('ppMinT', 0.8),
      maxT: num('ppMaxT', 3.0),
      contrast: num('ppContrast', 30),
      brightness: num('ppBright', 0),
      smooth: num('ppSmooth', 0),
      frame: $('ppFrame').checked,
      detail: parseInt($('ppDetail').value, 10) || 150
    };
  }

  function mount() {
    const anchor = $('enderStlCard');
    if (!anchor || $('photoPrintCard')) return;
    const card = document.createElement('div');
    card.className = 'card';
    card.id = 'photoPrintCard';
    card.innerHTML =
      '<label for="ppFile">Photo to 3D Print</label>' +
      '<p class="note">Pick a photo or drawing. Bedwright turns it into a 3D relief plaque (or a backlit lithophane), then slices it for My 3D Printer. Flat on the bed, no supports. Nothing is uploaded.</p>' +
      '<input type="file" id="ppFile" accept="image/jpeg,image/png,image/webp,image/*" style="display:none">' +
      '<button type="button" id="ppPick" onclick="document.getElementById(\'ppFile\').click()">Choose a photo</button>' +
      '<div id="ppBody" style="display:none; margin-top:12px;">' +
        '<span class="small-label">Style</span>' +
        '<div class="cat-tabs" id="ppModes">' +
          '<button type="button" class="cat-tab active" data-m="relief" id="ppModeRelief">Relief plaque</button>' +
          '<button type="button" class="cat-tab" data-m="litho" id="ppModeLitho">Lithophane (backlit)</button>' +
        '</div>' +
        '<span class="small-label">Width</span>' +
        '<div class="cat-tabs" id="ppWidths">' +
          '<button type="button" class="cat-tab" data-w="80">80 mm coaster</button>' +
          '<button type="button" class="cat-tab" data-w="100">100 mm</button>' +
          '<button type="button" class="cat-tab active" data-w="110">110 mm plaque</button>' +
          '<button type="button" class="cat-tab" data-w="140">140 mm large</button>' +
        '</div>' +
        '<div class="row"><div><span class="small-label">Custom width (mm)</span><input type="number" id="ppWidth" min="20" max="200" step="1" value="110"></div>' +
        '<div><span class="small-label">Detail</span><select id="ppDetail"><option value="100">Standard</option><option value="128">High</option><option value="140" selected>Ultra</option></select></div></div>' +
        '<label style="display:flex; align-items:center; gap:8px; margin:6px 0; font-size:14px;"><input type="checkbox" id="ppTrim" checked style="width:auto;"> Trim extra white border</label>' +
        '<div class="row" id="ppReliefOpts"><div><span class="small-label">Base thickness (mm)</span><input type="number" id="ppBase" min="0.6" max="6" step="0.1" value="1.6"></div>' +
        '<div><span class="small-label">Relief height (mm)</span><input type="number" id="ppRelief" min="0.4" max="8" step="0.1" value="2.0"></div></div>' +
        '<div class="row" id="ppLithoOpts" style="display:none;"><div><span class="small-label">Thinnest (mm)</span><input type="number" id="ppMinT" min="0.4" max="2.5" step="0.1" value="0.8"></div>' +
        '<div><span class="small-label">Thickest (mm)</span><input type="number" id="ppMaxT" min="1" max="6" step="0.1" value="3.0"></div></div>' +
        '<div class="row"><div><span class="small-label">Contrast <span id="ppContrastV">30</span></span><input type="range" id="ppContrast" min="-50" max="80" step="1" value="30"></div>' +
        '<div><span class="small-label">Brightness <span id="ppBrightV">0</span></span><input type="range" id="ppBright" min="-60" max="60" step="1" value="0"></div></div>' +
        '<div class="row"><div><span class="small-label">Smoothing <span id="ppSmoothV">0</span></span><input type="range" id="ppSmooth" min="0" max="4" step="1" value="0"></div>' +
        '<div><span class="small-label">Layer quality</span><select id="ppQuality"><option value="fine" selected>Fine (0.12 mm)</option><option value="standard">Standard (0.20 mm)</option><option value="draft">Draft (0.28 mm)</option></select></div></div>' +
        '<label style="display:flex; align-items:center; gap:8px; margin:6px 0; font-size:14px;"><input type="checkbox" id="ppFrame" style="width:auto;"> Raised border frame with rounded corners</label>' +
        '<canvas id="ppPreview" width="640" height="440" style="width:100%; border-radius:12px; background:#070a12; display:block; margin-top:8px;" aria-label="3D relief preview"></canvas>' +
        '<p class="note" id="ppInfo"></p>' +
        '<button type="button" id="ppSlice">Make Ender G-code</button>' +
        '<div class="onetap-status" id="ppStatus" role="status" aria-live="polite"></div>' +
        '<div class="stl-stats" id="ppStats"></div>' +
        '<div class="btn-row" id="ppActions" style="display:none;">' +
          '<button type="button" id="ppDlGcode">Download .gcode</button>' +
          '<button type="button" class="btn-secondary" id="ppDlStl">Download .stl</button>' +
        '</div>' +
        '<div class="btn-row" id="ppActions2" style="display:none;">' +
          '<button type="button" class="btn-secondary" id="ppSave">Save to My files</button>' +
        '</div>' +
      '</div>';
    anchor.parentNode.insertBefore(card, anchor);

    $('ppFile').addEventListener('change', onFile);
    $('ppModes').addEventListener('click', e => {
      const b = e.target.closest('button[data-m]'); if (!b) return;
      S.mode = b.dataset.m;
      Array.from($('ppModes').children).forEach(x => x.classList.toggle('active', x === b));
      $('ppReliefOpts').style.display = S.mode === 'relief' ? '' : 'none';
      $('ppLithoOpts').style.display = S.mode === 'litho' ? '' : 'none';
      rebuild();
    });
    $('ppWidths').addEventListener('click', e => {
      const b = e.target.closest('button[data-w]'); if (!b) return;
      S.widthMm = +b.dataset.w; $('ppWidth').value = S.widthMm;
      Array.from($('ppWidths').children).forEach(x => x.classList.toggle('active', x === b));
      rebuild();
    });
    $('ppWidth').addEventListener('input', () => {
      S.widthMm = clamp(num('ppWidth', 110), 20, 200);
      Array.from($('ppWidths').children).forEach(x => x.classList.toggle('active', +x.dataset.w === S.widthMm));
      rebuild();
    });
    ['ppTrim', 'ppBase', 'ppRelief', 'ppMinT', 'ppMaxT', 'ppContrast', 'ppBright', 'ppSmooth', 'ppFrame', 'ppDetail'].forEach(id => {
      $(id).addEventListener('input', () => {
        $('ppContrastV').textContent = $('ppContrast').value;
        $('ppBrightV').textContent = $('ppBright').value;
        $('ppSmoothV').textContent = $('ppSmooth').value;
        rebuild();
      });
    });
    $('ppQuality').addEventListener('change', () => { S.quality = $('ppQuality').value; if (S.gcode) slice(); });
    $('ppSlice').addEventListener('click', slice);
    $('ppDlGcode').addEventListener('click', async () => {
      if (!S.gcode) return;
      const fn = fileBase() + '-' + S.quality + '.gcode';
      if (typeof bwSaveFile === 'function') await bwSaveFile(S.gcode, fn); else bwDownload(S.gcode, fn);
    });
    $('ppDlStl').addEventListener('click', async () => {
      if (!S.stl) return;
      const blob = new Blob([S.stl], { type: 'model/stl' });
      if (typeof bwSaveFile === 'function') await bwSaveFile(blob, fileBase() + '.stl'); else bwDownload(blob, fileBase() + '.stl');
    });
    $('ppSave').addEventListener('click', async () => {
      if (!S.gcode) return;
      try {
        await mfPut({ id: mfId(), name: S.name + (S.mode === 'litho' ? ' lithophane' : ' relief plaque'), fileName: fileBase() + '.gcode', kind: 'ender-gcode', machine: 'ender', created: Date.now(), gcode: S.gcode, text: S.gcode, blob: null });
        if (typeof renderMyFiles === 'function') await renderMyFiles();
        toast('Saved to My files.');
      } catch (e) { toast('Could not save: ' + e.message, true); }
    });
  }

  function fileBase() {
    const base = (S.name || 'photo').replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'photo';
    return base + (S.mode === 'litho' ? '-lithophane' : '-relief');
  }

  async function onFile(ev) {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    try {
      const img = await loadImageFile(f);
      S.img = img; S.name = f.name || 'photo';
      const maxSide = 1400;
      const sc = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * sc)), h = Math.max(1, Math.round(img.naturalHeight * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      S.gray = toGray(ctx.getImageData(0, 0, w, h).data, w, h); S.w = w; S.h = h;
      $('ppBody').style.display = 'block';
      $('ppPick').textContent = 'Choose a different photo';
      rebuild();
      status('', '');
    } catch (e) { toast(e.message || 'This image could not be read.', true); }
    ev.target.value = '';
  }

  let rebuildTimer = null;
  function rebuild() {
    if (!S.gray) return;
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(doRebuild, 60);
  }
  function doRebuild() {
    const o = readOptions();
    S.hf = buildHeightField(S.gray, S.w, S.h, o);
    const tris = heightFieldToTriangles(S.hf);
    S.tris = tris.length;
    S.stl = encodeBinaryStl(tris, fileBase());
    S.triList = tris;
    S.gcode = null; S.stats = null;
    $('ppActions').style.display = 'none'; $('ppActions2').style.display = 'none'; $('ppStats').innerHTML = '';
    drawPreview(S.hf);
    const hf = S.hf;
    $('ppInfo').textContent = hf.widthMm.toFixed(1) + ' × ' + hf.heightMm.toFixed(1) + ' mm, ' +
      (S.mode === 'litho' ? 'thickness ' : 'height ') + hf.minZ.toFixed(2) + '–' + hf.maxZ.toFixed(2) + ' mm · ' +
      tris.length.toLocaleString() + ' triangles' + (o.trim && hf.trimmed ? ' · white border trimmed' : '') +
      (S.mode === 'relief' ? '. Dark lines and details stand up from the flat base.' : '. Dark areas are thicker; hold it up to a light.');
  }

  // Preview: shaded relief seen from above at a slight tilt, plus the flat front edge of the base.
  // Raised (darker) details are shaded deeper and lit from the upper left so lines stay readable.
  function drawPreview(hf) {
    const cv = $('ppPreview');
    const W = cv.width, H = cv.height;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#070a12'; ctx.fillRect(0, 0, W, H);
    const gw = hf.gw, gh = hf.gh, z = hf.z;
    const img = ctx.createImageData(gw, gh);
    const dx = hf.widthMm / (gw - 1), dy = hf.heightMm / (gh - 1);
    const L = [-0.55, 0.55, 0.63], ll = Math.hypot(L[0], L[1], L[2]);
    const range = Math.max(1e-6, hf.maxZ - hf.minZ);
    const litho = S.mode === 'litho';
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const il = Math.max(0, i - 1), ir = Math.min(gw - 1, i + 1), ju = Math.max(0, j - 1), jd = Math.min(gh - 1, j + 1);
      const dzdx = (z[j * gw + ir] - z[j * gw + il]) / ((ir - il) * dx || 1);
      const dzdy = -(z[jd * gw + i] - z[ju * gw + i]) / ((jd - ju) * dy || 1);
      let nx = -dzdx, ny = -dzdy, nz = 1; const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      const lit = clamp((nx * L[0] + ny * L[1] + nz * L[2]) / ll, 0, 1);
      const d = (z[j * gw + i] - hf.minZ) / range;
      const shade = (0.55 + 0.45 * lit) * (1 - 0.62 * d);
      const base = litho ? [250, 244, 226] : [232, 214, 184];
      const k = (j * gw + i) * 4;
      img.data[k] = Math.round(base[0] * shade + 30 * (1 - shade) * 0.6);
      img.data[k + 1] = Math.round(base[1] * shade + 20 * (1 - shade) * 0.6);
      img.data[k + 2] = Math.round(base[2] * shade + 12 * (1 - shade) * 0.6);
      img.data[k + 3] = 255;
    }
    const t = document.createElement('canvas'); t.width = gw; t.height = gh;
    t.getContext('2d').putImageData(img, 0, 0);
    const pad = 28, edge = 14;
    const sc = Math.min((W - pad * 2) / hf.widthMm, (H - pad * 2 - edge) / (hf.heightMm * 0.92));
    const pw = hf.widthMm * sc, ph = hf.heightMm * 0.92 * sc;
    const ox = (W - pw) / 2, oy = (H - ph - edge) / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(34,228,255,0.25)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#8a7354';
    ctx.fillRect(ox, oy + ph, pw, edge);
    ctx.restore();
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(t, ox, oy, pw, ph);
    ctx.strokeStyle = 'rgba(34,228,255,0.35)'; ctx.strokeRect(ox, oy, pw, ph + edge);
    ctx.fillStyle = '#95a1b6'; ctx.font = '16px -apple-system, system-ui, sans-serif';
    ctx.fillText(hf.widthMm.toFixed(0) + ' × ' + hf.heightMm.toFixed(0) + ' mm · ' + (litho ? 'lithophane' : 'relief plaque') + ' · up to ' + hf.maxZ.toFixed(1) + ' mm tall', ox, Math.min(H - 6, oy + ph + edge + 20));
  }

  function sliceInWorker(buf, opt) {
    return new Promise((resolve, reject) => {
      if (S.worker) { try { S.worker.terminate(); } catch (_) {} }
      const w = new Worker('stl-slicer-worker.js');
      S.worker = w;
      w.onerror = e => reject(new Error((e && e.message) || 'the slicer stopped'));
      w.onmessage = ev => {
        const m = ev.data || {};
        if (m.type === 'progress') status((m.stage || 'Slicing…') + ' ' + Math.round(m.pct || 0) + '%', 'busy');
        else if (m.type === 'parsed') {
          if (m.outOfBounds) { try { w.terminate(); } catch (_) {} reject(new Error('the model does not fit the printer bed')); return; }
          w.postMessage({ cmd: 'slice', opt });
        } else if (m.type === 'sliced') {
          try { w.terminate(); } catch (_) {}
          if (!m.gcode) { reject(new Error('slicing produced no G-code')); return; }
          resolve(m);
        } else if (m.type === 'error') { try { w.terminate(); } catch (_) {} reject(new Error(m.message)); }
      };
      const copy = buf.slice(0);
      w.postMessage({ cmd: 'parse', buffer: copy, opt }, [copy]);
    });
  }

  async function slice() {
    if (!S.stl) { toast('Choose a photo first.', true); return; }
    const seq = ++S.seq;
    S.quality = $('ppQuality').value;
    const printer = (typeof bwPrinterProfile === 'function') ? bwPrinterProfile() : { name: 'Creality Ender 3', id: 'ender-3' };
    status('Slicing for ' + printer.name + '…', 'busy');
    $('ppActions').style.display = 'none'; $('ppActions2').style.display = 'none';
    const base = { name: fileBase(), scalePct: 100, rotX: 0, rotY: 0, rotZ: 0, quality: S.quality, infill: 20, walls: 2, adhesion: 'skirt' };
    const opt = (typeof bwSliceOpt === 'function') ? bwSliceOpt(base) : Object.assign({ nozzleTemp: 200, bedTemp: 60 }, base);
    try {
      const res = await sliceInWorker(S.stl, opt);
      if (seq !== S.seq) return;
      S.gcode = res.gcode; S.stats = res.stats;
      const s = res.stats || {};
      const dur = (typeof formatDuration === 'function' && s.timeSec != null) ? formatDuration(s.timeSec) : Math.round((s.timeSec || 0) / 60) + ' min';
      $('ppStats').innerHTML =
        '<div class="stl-stat"><div class="v">' + dur + '</div><div class="k">Est. time</div></div>' +
        '<div class="stl-stat"><div class="v">' + (s.layers || '') + '</div><div class="k">Layers</div></div>' +
        '<div class="stl-stat"><div class="v">' + (s.filamentM != null ? s.filamentM + ' m · ' + s.filamentG + ' g' : '') + '</div><div class="k">PLA filament</div></div>';
      $('ppActions').style.display = 'flex'; $('ppActions2').style.display = 'flex';
      const note = (typeof bwEnderStartNote === 'function') ? ' ' + bwEnderStartNote() : '';
      status('G-code ready for ' + printer.name + '.' + note, '');
    } catch (e) {
      if (seq !== S.seq) return;
      status('Could not slice: ' + e.message, 'err');
    }
  }

  const INITIAL_HASH = (typeof location !== 'undefined' ? location.hash || '' : '').slice(1).toLowerCase();
  let initialPending = INITIAL_HASH === 'photo-print' || INITIAL_HASH === 'photo-to-3d-print-ender';
  function openFromHash() {
    let h = (location.hash || '').slice(1).toLowerCase();
    if (initialPending) { initialPending = false; h = INITIAL_HASH; if (location.hash !== '#' + INITIAL_HASH && history.replaceState) history.replaceState(null, '', '#' + INITIAL_HASH); }
    if (h !== 'photo-print' && h !== 'photo-to-3d-print-ender') return;
    if (typeof setPrinter === 'function') setPrinter('ender');
    if (typeof setMode === 'function') setMode('print');
    const c = $('photoPrintCard'); if (c) setTimeout(() => c.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  function init() {
    mount();
    // The page restores its own tab at the end of load, so apply the deep link after that.
    setTimeout(openFromHash, 0);
    window.addEventListener('load', () => setTimeout(openFromHash, 0));
    window.addEventListener('hashchange', openFromHash);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  root.BWPhotoPrint = Object.assign({ state: S, rebuild: doRebuild, slice: slice }, core);
})(typeof window !== 'undefined' ? window : globalThis);
