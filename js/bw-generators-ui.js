/* Generators gallery UI: cards, live preview, bed checks, download and one-tap handoff. */
'use strict';

const BW_GEN = {
  id: null,
  result: null,
  yaw: 0.7,
  pitch: 0.55,
  dragging: false,
  lastX: 0,
  lastY: 0,
  image: null,
  cookieImage: null,
  badgeImage: null,
  badgeName: '',
  font: null
};

function bwGenPrinterBed() {
  const p = (typeof bwPrinterProfile === 'function') ? bwPrinterProfile() : { bedX: 220, bedY: 220, bedZ: 250, name: 'printer' };
  return { x: p.bedX || 220, y: p.bedY || 220, z: p.bedZ || 250, name: p.name || 'printer' };
}
function bwGenLaserBed() {
  const p = (typeof bwLaserProfile === 'function') ? bwLaserProfile() : { workX: 130, workY: 130, name: 'laser' };
  return { x: p.workX || 130, y: p.workY || 130, name: p.name || 'laser' };
}

function bwGenEnsureFont() {
  if (BW_GEN.font) return Promise.resolve(BW_GEN.font);
  if (typeof loadOutlineFont === 'function') {
    return loadOutlineFont().then(f => { BW_GEN.font = f || (typeof fontObj !== 'undefined' ? fontObj : null); return BW_GEN.font; });
  }
  return Promise.resolve(null);
}

function bwGenVal(id, def) {
  const el = document.getElementById(id);
  if (!el) return def;
  if (el.type === 'checkbox') return el.checked;
  return el.value;
}
function bwGenNum(id, def) {
  const n = parseFloat(bwGenVal(id, def));
  return isFinite(n) ? n : def;
}

function bwGenSyncQrFields() {
  const mode = bwGenVal('genQrMode', 'url');
  document.querySelectorAll('[data-qr]').forEach(el => { el.style.display = el.getAttribute('data-qr') === mode ? '' : 'none'; });
}
function bwGenParams() {
  const id = BW_GEN.id;
  if (window.BWMapsUI && BWMapsUI.handles(id)) return BWMapsUI.params(id);
  if (id === 'keychain') return {
    text: bwGenVal('genKcText', 'MAKER'), shape: bwGenVal('genKcShape', 'pill'),
    holeD: bwGenNum('genKcHole', 5), width: bwGenNum('genKcW', 60), height: bwGenNum('genKcH', 22),
    baseH: bwGenNum('genKcBase', 2.4), textH: bwGenNum('genKcTextH', 0.8)
  };
  if (id === 'qr') {
    bwGenSyncQrFields();
    return {
    qrMode: bwGenVal('genQrMode', 'url'), url: bwGenVal('genQrUrl', 'https://bedwright.vercel.app'),
    text: bwGenVal('genQrText', 'Bedwright'), ssid: bwGenVal('genQrSsid', 'Workshop'),
    password: bwGenVal('genQrPass', ''), wifiAuth: bwGenVal('genQrAuth', 'WPA'),
    moduleMm: bwGenNum('genQrMod', 1.6), mountHoles: bwGenVal('genQrHoles', false),
    deskStand: bwGenVal('genQrStand', false), holeD: bwGenNum('genQrHoleD', 3.2)
    };
  }
  if (id === 'tags') return {
    labels: bwGenVal('genTagLabels', 'Router\nPrinter\nMonitor'), tagStyle: bwGenVal('genTagStyle', 'ziptie'),
    tagW: bwGenNum('genTagW', 42), tagH: bwGenNum('genTagH', 16), tagT: bwGenNum('genTagT', 2)
  };
  if (id === 'box') return {
    boxW: bwGenNum('genBoxW', 80), boxD: bwGenNum('genBoxD', 60), boxH: bwGenNum('genBoxH', 40),
    wall: bwGenNum('genBoxWall', 2), divRows: bwGenNum('genBoxRows', 1), divCols: bwGenNum('genBoxCols', 2),
    lid: bwGenVal('genBoxLid', true), materialT: bwGenNum('genBoxMat', 3)
  };
  if (id === 'cookie') return {
    cutterShape: bwGenVal('genCkShape', 'heart'), cutterSize: bwGenNum('genCkSize', 55),
    cutterH: bwGenNum('genCkH', 14), bladeT: bwGenNum('genCkBlade', 0.9), rimW: bwGenNum('genCkRim', 8),
    silhouette: BW_GEN.cookieImage
  };
  if (id === 'badge') return {
    badgeShape: bwGenVal('genBdShape', 'circle'), badgeSize: bwGenNum('genBdSize', 50),
    badgeBase: bwGenNum('genBdBase', 2.4), badgeRaise: bwGenNum('genBdRaise', 1.2),
    badgeHole: bwGenVal('genBdHole', true) && bwGenVal('genBdShape', 'circle') !== 'cutout',
    silhouette: BW_GEN.badgeImage
  };
  if (id === 'litho') return {
    lithoW: bwGenNum('genLiW', 80), minT: bwGenNum('genLiMin', 0.8), maxT: bwGenNum('genLiMax', 3.2),
    invert: bwGenVal('genLiInv', false), lithoStyle: bwGenVal('genLiStyle', 'flat'),
    detail: bwGenNum('genLiDetail', 120), image: BW_GEN.image
  };
  return {};
}

function bwGenShowGallery() {
  BW_GEN.id = null;
  BW_GEN.result = null;
  if (location.hash.indexOf('#make/') === 0 && history.replaceState) history.replaceState(null, '', '#generators');
  const gal = document.getElementById('genGallery');
  const work = document.getElementById('genWorkspace');
  if (gal) gal.style.display = 'block';
  if (work) work.style.display = 'none';
}

function bwGenOpen(id) {
  BW_GEN.id = id;
  const gal = document.getElementById('genGallery');
  const work = document.getElementById('genWorkspace');
  if (gal) gal.style.display = 'none';
  if (work) work.style.display = 'block';
  document.querySelectorAll('.gen-form').forEach(el => { el.style.display = el.dataset.gen === id ? 'block' : 'none'; });
  const meta = (BWGenerators.CATALOG || []).find(c => c.id === id);
  const title = document.getElementById('genWorkTitle');
  if (title && meta) title.textContent = meta.name;
  const laserRow = document.getElementById('genLaserActions');
  if (laserRow) laserRow.style.display = meta && meta.laser ? 'flex' : 'none';
  const laserSend = document.getElementById('genSendLaserBtn');
  if (laserSend) laserSend.style.display = meta && meta.laser ? 'block' : 'none';
  if (history.replaceState && location.hash !== '#make/' + id) history.replaceState(null, '', '#make/' + id);
  if (window.BWMapsUI) BWMapsUI.onOpen(id);
  const credit = document.getElementById('genCredit');
  if (credit) credit.textContent = (meta && meta.credit) || '';
  bwGenRebuild();
  if (work) work.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function bwGenSetStatus(text, kind) {
  const el = document.getElementById('genStatus');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'onetap-status' + (kind ? ' ' + kind : '');
}

function bwGenBedNote(result) {
  const printer = bwGenPrinterBed();
  const laser = bwGenLaserBed();
  const w = result.widthMm || result.bounds.w;
  const d = result.depthMm || result.bounds.d;
  const h = result.heightMm || result.bounds.h;
  const lines = [];
  let printerWarn = false;
  lines.push('Model ' + w.toFixed(1) + ' × ' + d.toFixed(1) + ' × ' + h.toFixed(1) + ' mm.');
  let warn = false;
  if (result.print !== false) {
    const fit = BWMesh.fitOnBed(w, d, printer.x, printer.y);
    const tall = h > printer.z + 0.01;
    if (!fit.fits || tall) {
      warn = true; printerWarn = true;
      lines.push('Too large for ' + printer.name + ' (' + printer.x + ' × ' + printer.y + ' × ' + printer.z + ' mm).');
    } else lines.push('Fits ' + printer.name + ' bed (' + printer.x + ' × ' + printer.y + ' mm).');
  }
  if (result.lamp && result.lamp.piece === 'all') {
    if (result.lamp.tooBig.length) { warn = true; printerWarn = true; lines.push(...result.lamp.tooBig); }
    else lines.push('Every piece fits ' + printer.name + '.');
  }
  if (result.laser) {
    const lw = result.sheetW || w, lh = result.sheetH || d;
    const fitL = BWMesh.fitOnBed(lw, lh, laser.x, laser.y);
    if (!fitL.fits) {
      warn = true;
      lines.push('Laser sheet ' + lw.toFixed(1) + ' × ' + lh.toFixed(1) + ' mm is larger than ' + laser.name + ' (' + laser.x + ' × ' + laser.y + ' mm).');
    } else lines.push('Laser file fits ' + laser.name + ' (' + laser.x + ' × ' + laser.y + ' mm).');
  }
  return { text: lines.join(' '), warn, printerWarn };
}

async function bwGenRebuild() {
  if (!BW_GEN.id || !window.BWGenerators) return;
  bwGenPrintReset();
  bwGenSetStatus('Building ' + BW_GEN.id + '…', 'busy');
  try {
    const font = await bwGenEnsureFont();
    const printer = bwGenPrinterBed();
    const laser = bwGenLaserBed();
    const ctx = { font, bedX: Math.min(printer.x, laser.x), bedY: Math.min(printer.y, laser.y) };
    const buildId = BW_GEN.id;
    // Let the "Building…" status paint before heavy map builds.
    if (window.BWMapsUI && BWMapsUI.handles(buildId)) await new Promise(r => setTimeout(r, 16));
    if (BW_GEN.id !== buildId) return;
    const result = BWGenerators.build(buildId, bwGenParams(), ctx);
    BW_GEN.result = result;
    const mapInfo = window.BWMapsUI ? BWMapsUI.afterBuild(buildId, result) : null;
    const note = bwGenBedNote(result);
    const dims = document.getElementById('genDims');
    if (dims) {
      dims.textContent = note.text;
      dims.className = 'stl-dims' + (note.warn ? ' stl-warn-box' : '');
    }
    bwGenDrawPreview();
    bwGenSetStatus(note.warn ? ((mapInfo ? mapInfo + ' ' : '') + note.text) : ((mapInfo ? mapInfo + ' ' : '') + 'Ready: ' + result.triCount.toLocaleString() + ' triangles.'), note.warn ? 'warn' : '');
    // Only the printer's own fit decides Print; a laser sheet that is too big does not.
    bwGenSchedulePrint(result, note.printerWarn);
  } catch (e) {
    BW_GEN.result = null;
    bwGenPrintReset();
    bwGenSetStatus(e.message || String(e), 'err');
  }
}

function bwGenDrawPreview() {
  const result = BW_GEN.result;
  const c2 = document.getElementById('genPreview2d');
  const c3 = document.getElementById('genPreview3d');
  if (c2) bwGenDraw2d(c2, result);
  if (c3) bwGenDraw3d(c3, result);
}

function bwGenDraw2d(cv, result) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.fillStyle = '#070a12'; ctx.fillRect(0, 0, W, H);
  if (!result) return;
  if (window.BWMapsUI && BWMapsUI.draw2d(cv, result)) return;
  if (result.qr) {
    const qr = result.qr, n = qr.size, quiet = 2;
    const scale = Math.min((W - 16) / (n + quiet * 2), (H - 16) / (n + quiet * 2));
    const ox = (W - (n + quiet * 2) * scale) / 2, oy = (H - (n + quiet * 2) * scale) / 2;
    ctx.fillStyle = '#fff'; ctx.fillRect(ox, oy, (n + quiet * 2) * scale, (n + quiet * 2) * scale);
    ctx.fillStyle = '#1a1612';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.modules[y][x]) ctx.fillRect(ox + (x + quiet) * scale, oy + (y + quiet) * scale, scale + 0.2, scale + 0.2);
    return;
  }
  if (result.image && BW_GEN.id === 'litho') {
    const img = result.image;
    const scale = Math.min((W - 12) / img.w, (H - 12) / img.h);
    const ox = (W - img.w * scale) / 2, oy = (H - img.h * scale) / 2;
    const pix = ctx.createImageData(img.w, img.h);
    for (let i = 0; i < img.w * img.h; i++) {
      const g = img.gray[i];
      pix.data[i * 4] = pix.data[i * 4 + 1] = pix.data[i * 4 + 2] = g;
      pix.data[i * 4 + 3] = 255;
    }
    const tmp = document.createElement('canvas'); tmp.width = img.w; tmp.height = img.h;
    tmp.getContext('2d').putImageData(pix, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, ox, oy, img.w * scale, img.h * scale);
    return;
  }
  const paths = result.paths || [];
  if (!paths.length) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  paths.forEach(p => p.pts.forEach(q => { minX = Math.min(minX, q[0]); minY = Math.min(minY, q[1]); maxX = Math.max(maxX, q[0]); maxY = Math.max(maxY, q[1]); }));
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  const sc = Math.min((W - 20) / bw, (H - 20) / bh);
  const ox = (W - bw * sc) / 2, oy = (H + bh * sc) / 2;
  paths.forEach(p => {
    ctx.beginPath();
    p.pts.forEach((q, i) => {
      const x = ox + (q[0] - minX) * sc, y = oy - (q[1] - minY) * sc;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    if (p.closed) ctx.closePath();
    ctx.strokeStyle = p.layer === 'cut' ? '#ff5a6a' : (p.layer === 'engrave-fill' ? '#22e4ff' : '#eef3fb');
    ctx.lineWidth = 1.2;
    if (p.layer === 'engrave-fill') { ctx.fillStyle = '#22e4ff'; ctx.fill(); }
    else ctx.stroke();
  });
}

function bwGenDraw3d(cv, result) {
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.fillStyle = '#0a0e17'; ctx.fillRect(0, 0, W, H);
  if (!result || !result.mesh) return;
  const verts = BWMesh.vertsForPreview(result.previewMesh || result.mesh);
  const b = result.bounds;
  const printer = bwGenPrinterBed();
  const yaw = BW_GEN.yaw, pitch = BW_GEN.pitch;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cx0 = (b.minX + b.maxX) / 2, cy0 = (b.minY + b.maxY) / 2, cz0 = (b.minZ + b.maxZ) / 2;
  const span = Math.max(b.w, b.d, b.h, 20) * 1.7;
  const pxScale = Math.min(W, H) * 0.72 / span;
  const proj = (x, y, z) => {
    const dx = x - cx0, dy = y - cy0, dz = z - cz0;
    const x1 = dx * cy - dy * sy;
    const y1 = dx * sy + dy * cy;
    const y2 = y1 * sp + dz * cp;
    const z2 = y1 * cp - dz * sp;
    return [W / 2 + x1 * pxScale, H * 0.56 - y2 * pxScale, z2];
  };
  ctx.strokeStyle = 'rgba(148,170,210,0.18)';
  ctx.beginPath();
  const bedX = printer.x, bedY = printer.y;
  const step = bedX > 280 ? 25 : 20;
  for (let g = 0; g <= bedX + 0.01; g += step) { const a = proj(g, 0, 0), c = proj(g, bedY, 0); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); }
  for (let g = 0; g <= bedY + 0.01; g += step) { const a = proj(0, g, 0), c = proj(bedX, g, 0); ctx.moveTo(a[0], a[1]); ctx.lineTo(c[0], c[1]); }
  ctx.stroke();
  const triCount = verts.length / 9;
  const skip = triCount > 40000 ? Math.ceil(triCount / 40000) : 1;
  const lx = 0.45, ly = -0.55, lz = 0.7;
  const colors = window.BWMapsUI ? BWMapsUI.triColors(result) : null;
  const drawList = [];
  for (let t = 0; t < triCount; t += skip) {
    const o = t * 9;
    const ax = verts[o], ay = verts[o + 1], az = verts[o + 2];
    const bx = verts[o + 3], by = verts[o + 4], bz = verts[o + 5];
    const cx = verts[o + 6], cy2 = verts[o + 7], cz = verts[o + 8];
    const pa = proj(ax, ay, az), pb = proj(bx, by, bz), pc = proj(cx, cy2, cz);
    const cross2d = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (cross2d > 0) continue;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy2 - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mag = Math.hypot(nx, ny, nz) || 1;
    const ndl = Math.max(0, (nx * lx + ny * ly + nz * lz) / mag);
    const item = { pa, pb, pc, z: (pa[2] + pb[2] + pc[2]) / 3, wz: (az + bz + cz) / 3, light: Math.round(36 + ndl * 32) };
    if (colors && colors[t]) { const k = 0.5 + ndl * 0.62, c = colors[t]; item.fill = 'rgb(' + Math.min(255, c[0] * k | 0) + ',' + Math.min(255, c[1] * k | 0) + ',' + Math.min(255, c[2] * k | 0) + ')'; }
    drawList.push(item);
  }
  // Stacked colour layers (maps, plaques) read best drawn bottom layer first.
  if (result.parts && result.parts.length > 1) drawList.sort((a, b) => (a.wz - b.wz) || (a.z - b.z));
  else drawList.sort((a, b) => a.z - b.z);
  drawList.forEach(t => {
    ctx.beginPath(); ctx.moveTo(t.pa[0], t.pa[1]); ctx.lineTo(t.pb[0], t.pb[1]); ctx.lineTo(t.pc[0], t.pc[1]); ctx.closePath();
    ctx.fillStyle = t.fill || ('hsl(186, 70%, ' + t.light + '%)');
    ctx.fill();
  });
}

function bwGenBindPreview() {
  const cv = document.getElementById('genPreview3d');
  if (!cv || cv.dataset.bound) return;
  cv.dataset.bound = '1';
  const start = (x, y) => { BW_GEN.dragging = true; BW_GEN.lastX = x; BW_GEN.lastY = y; };
  const move = (x, y) => {
    if (!BW_GEN.dragging) return;
    BW_GEN.yaw += (x - BW_GEN.lastX) * 0.01;
    BW_GEN.pitch = Math.max(-1.2, Math.min(1.2, BW_GEN.pitch + (y - BW_GEN.lastY) * 0.01));
    BW_GEN.lastX = x; BW_GEN.lastY = y;
    bwGenDraw3d(cv, BW_GEN.result);
  };
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); start(e.clientX, e.clientY); });
  cv.addEventListener('pointermove', e => move(e.clientX, e.clientY));
  cv.addEventListener('pointerup', () => { BW_GEN.dragging = false; });
}

async function bwGenDownload(kind) {
  const r = BW_GEN.result;
  if (!r) { if (typeof bwToast === 'function') bwToast('Build a generator first.', true); return; }
  if (kind === 'stl' && r.lamp && r.lamp.piece === 'all') return BWMapsUI.downloadLamp();   // the assembled shade is only a preview
  const base = (window.BWMapsUI && BWMapsUI.handles(BW_GEN.id)) ? BWMapsUI.fileBase() : 'bedwright-' + (BW_GEN.id || 'generator');
  if (kind === 'stl') await bwSaveFile(new Blob([r.stl], { type: 'model/stl' }), base + '.stl');
  else if (kind === 'svg') await bwSaveFile(r.svg, base + '.svg');
  else if (kind === 'dxf') await bwSaveFile(r.dxf, base + '.dxf');
}

async function bwGenSendSlicer() {
  const r = BW_GEN.result;
  if (!r || !r.stl) { if (typeof bwToast === 'function') bwToast('Build a generator first.', true); return; }
  if (r.lamp && r.lamp.piece === 'all') { if (typeof bwToast === 'function') bwToast('Pick one panel or the holder under "Show and download" first.', true); return; }
  const blob = new Blob([r.stl], { type: 'model/stl' });
  const item = { id: typeof mfId === 'function' ? mfId() : null, name: (BWGenerators.CATALOG.find(c => c.id === BW_GEN.id) || {}).name || 'Generator', fileName: ((window.BWMapsUI && BWMapsUI.handles(BW_GEN.id)) ? BWMapsUI.fileBase() : 'bedwright-' + BW_GEN.id) + '.stl', kind: 'stl', machine: 'ender', created: Date.now(), blob };
  if (typeof setPrinter === 'function') setPrinter('ender');
  if (typeof setModeFiles === 'function') setModeFiles();
  MF.current = item;
  document.getElementById('mfEditor').style.display = 'block';
  document.getElementById('mfEditorTitle').textContent = 'Generator STL (printer)';
  document.getElementById('mfName').value = item.name;
  document.getElementById('mfLaserVectorOpts').style.display = 'none';
  document.getElementById('mfLaserRasterOpts').style.display = 'none';
  document.getElementById('mfStlOpts').style.display = 'block';
  document.getElementById('mfPreview').style.display = 'none';
  document.getElementById('mfDownloadBtn').textContent = 'Download raw .stl';
  document.getElementById('mfSendBtn').style.display = 'none';
  const expRow = document.getElementById('mfLaserExportRow');
  if (expRow) expRow.style.display = 'none';
  if (typeof mfRebuild === 'function') mfRebuild();
  document.getElementById('mfEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (typeof bwToast === 'function') bwToast('Loaded the generator STL into the slicer.');
}

async function bwGenSendLaser() {
  const r = BW_GEN.result;
  if (!r || !r.svg) { if (typeof bwToast === 'function') bwToast('This generator has no laser file.', true); return; }
  const item = { id: typeof mfId === 'function' ? mfId() : null, name: (BWGenerators.CATALOG.find(c => c.id === BW_GEN.id) || {}).name || 'Generator', fileName: 'bedwright-' + BW_GEN.id + '.svg', kind: 'svg', machine: 'laser', created: Date.now(), text: r.svg };
  if (typeof setModeFiles === 'function') setModeFiles();
  MF.current = item;
  document.getElementById('mfEditor').style.display = 'block';
  document.getElementById('mfEditorTitle').textContent = 'Generator SVG (laser)';
  document.getElementById('mfName').value = item.name;
  document.getElementById('mfLaserVectorOpts').style.display = 'block';
  document.getElementById('mfLaserRasterOpts').style.display = 'none';
  document.getElementById('mfStlOpts').style.display = 'none';
  document.getElementById('mfPreview').style.display = 'block';
  document.getElementById('mfDownloadBtn').textContent = 'Download';
  document.getElementById('mfSendBtn').style.display = 'block';
  const expRow = document.getElementById('mfLaserExportRow');
  if (expRow) expRow.style.display = 'flex';
  let minX = Infinity, maxX = -Infinity;
  (r.paths || []).forEach(p => (p.pts || []).forEach(q => { if (q[0] < minX) minX = q[0]; if (q[0] > maxX) maxX = q[0]; }));
  const nativeW = (isFinite(minX) && isFinite(maxX)) ? Math.max(5, maxX - minX) : (r.widthMm || 60);
  const width = Math.min(bwGenLaserBed().x, nativeW);
  const wEl = document.getElementById('mfVecWidth');
  if (wEl) wEl.value = String(+width.toFixed(2));
  const modeEl = document.getElementById('mfVecMode');
  if (modeEl) modeEl.value = (r.paths || []).some(p => p.layer === 'engrave-fill') ? 'fill' : 'line';
  if (typeof mfRebuild === 'function') mfRebuild();
  document.getElementById('mfEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
  if (typeof bwToast === 'function') bwToast('Loaded the generator SVG into the laser workspace.');
}

// ---------- One-tap Print: pick a maker, type the words, press Print ----------
// The print file is sliced in the background as soon as the model is built, so the Print tap
// saves it straight away (iPhone only lets a tap open the save sheet, not a finished timer).
const BW_GEN_PRINT = { result: null, gcode: null, fileName: '', stats: null, worker: null, timer: null, pct: 0, error: '', state: 'idle' };

function bwGenPrinterProfile() {
  return (typeof bwPrinterProfile === 'function') ? bwPrinterProfile() : { id: 'ender-3', name: 'Creality Ender 3', firmware: 'marlin', bedX: 220, bedY: 220, bedZ: 250 };
}
function bwGenPrintName() {
  const meta = (BWGenerators.CATALOG || []).find(c => c.id === BW_GEN.id) || {};
  const base = (window.BWMapsUI && BWMapsUI.handles(BW_GEN.id)) ? BWMapsUI.fileBase() : 'bedwright-' + (BW_GEN.id || 'print');
  return { name: meta.name || 'Print', base };
}
function bwGenPrintReset() {
  const P = BW_GEN_PRINT;
  clearTimeout(P.timer); P.timer = null;
  if (P.worker) { try { P.worker.terminate(); } catch (_) {} P.worker = null; }
  P.result = null; P.gcode = null; P.stats = null; P.pct = 0; P.error = ''; P.state = 'idle';
  bwGenPrintRender();
}
function bwGenPrintKind(result) {
  const printer = bwGenPrinterProfile();
  if (!result || result.print === false) return 'none';
  if (result.lamp && result.lamp.piece === 'all') return 'lamp';
  if (printer.firmware === 'bambu') return 'bambu';
  return 'gcode';
}
function bwGenSchedulePrint(result, tooBig) {
  const P = BW_GEN_PRINT;
  P.result = result;
  const kind = bwGenPrintKind(result);
  if (kind !== 'gcode') { P.state = kind; bwGenPrintRender(); return; }
  if (tooBig) { P.state = 'toobig'; bwGenPrintRender(); return; }
  P.state = 'waiting';
  bwGenPrintRender();
  // Wait until the words stop changing before slicing.
  P.timer = setTimeout(() => bwGenSlicePrint(result), 900);
}
function bwGenSliceOpt(result) {
  const lamp = !!result.lamp;
  const base = { name: bwGenPrintName().name, scalePct: 100, rotX: 0, rotY: 0, rotZ: 0, quality: 'standard', infill: 20, walls: lamp ? 3 : 2, adhesion: lamp ? 'brim' : 'skirt', supports: 'none' };
  return (typeof bwSliceOpt === 'function') ? bwSliceOpt(base) : Object.assign(base, { nozzleTemp: 200, bedTemp: 60 });
}
function bwGenSlicePrint(result) {
  const P = BW_GEN_PRINT;
  if (P.result !== result || !result.stl) return;
  const opt = bwGenSliceOpt(result);
  const w = new Worker('stl-slicer-worker.js');
  P.worker = w; P.state = 'slicing'; P.pct = 0; bwGenPrintRender();
  const done = (err, m) => {
    if (P.worker !== w) return;
    try { w.terminate(); } catch (_) {}
    P.worker = null;
    if (err) { P.state = 'error'; P.error = err; bwGenPrintRender(); return; }
    const printer = bwGenPrinterProfile();
    P.gcode = m.gcode; P.stats = m.stats; P.state = 'ready';
    P.fileName = (printer.id || 'printer') + '-' + bwGenPrintName().base.replace(/^bedwright-/, '') + '.gcode';
    bwGenPrintRender();
  };
  w.onerror = e => done((e && e.message) || 'the slicer stopped');
  w.onmessage = ev => {
    const m = ev.data || {};
    if (m.type === 'progress') { P.pct = Math.round(m.pct || 0); bwGenPrintRender(); }
    else if (m.type === 'parsed') { if (m.outOfBounds) done('the model does not fit the printer bed'); else w.postMessage({ cmd: 'slice', opt }); }
    else if (m.type === 'sliced') { if (!m.gcode || !m.previewLayers || !m.previewLayers.length) done('slicing made no layers'); else done(null, m); }
    else if (m.type === 'error') done(m.message);
  };
  const src = result.stl instanceof ArrayBuffer ? result.stl : result.stl.buffer.slice(result.stl.byteOffset, result.stl.byteOffset + result.stl.byteLength);
  const copy = src.slice(0);
  w.postMessage({ cmd: 'parse', buffer: copy, opt, name: bwGenPrintName().name }, [copy]);
}
function bwGenFmtTime(sec) {
  const m = Math.round((sec || 0) / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}
function bwGenPrintRender() {
  const btn = document.getElementById('genPrintBtn');
  const info = document.getElementById('genPrintInfo');
  if (!btn || !info) return;
  const P = BW_GEN_PRINT, printer = bwGenPrinterProfile(), short = printer.name || 'my printer';
  let label = 'Print on ' + short, text = '', disabled = false;
  if (P.state === 'idle' || P.state === 'waiting' || P.state === 'slicing') {
    disabled = true;
    label = P.state === 'slicing' ? 'Getting the print ready… ' + P.pct + '%' : 'Getting the print ready…';
    text = 'Bedwright is making the print file for ' + short + '. Keep typing if you want; it starts again when you stop.';
  } else if (P.state === 'ready') {
    const s = P.stats || {};
    text = 'Ready for ' + short + ': about ' + bwGenFmtTime(s.timeSec) + ', ' + (s.filamentG || 0) + ' g of PLA, ' + (s.layers || 0) + ' layers. Print saves the file; put it on the printer’s memory card and pick it on the printer screen.';
  } else if (P.state === 'bambu') {
    label = 'Print on ' + short + ' (file for Bambu Studio)';
    text = 'Bambu printers print from Bambu Studio, so Print saves the model for it.';
  } else if (P.state === 'lamp') {
    label = 'Save every lampshade piece';
    text = 'Print saves a .zip with each panel and the holder, plus printing steps.';
  } else if (P.state === 'toobig') {
    disabled = true; label = 'Too big for ' + short;
    text = 'Make it smaller above, or pick a bigger printer in 3D Print.';
  } else if (P.state === 'none') {
    disabled = true; label = 'Laser only';
    text = 'This maker makes a laser file. Use the laser buttons below.';
  } else if (P.state === 'error') {
    text = 'Could not make the print file (' + P.error + '). Tap Print to try again, or use Download .stl below with your own slicer.';
  }
  btn.textContent = label;
  btn.disabled = disabled;
  info.textContent = text;
}
async function bwGenPrint() {
  const P = BW_GEN_PRINT, r = BW_GEN.result;
  if (!r) { if (typeof bwToast === 'function') bwToast('Pick a print first.', true); return; }
  if (P.state === 'lamp') return BWMapsUI.downloadLamp();
  if (P.state === 'bambu') return bwGenDownload('stl');
  if (P.state === 'error') { bwGenSchedulePrint(r, false); return; }
  if (P.state !== 'ready' || !P.gcode) return;
  const how = await bwSaveFile(P.gcode, P.fileName);
  if (how === 'cancelled') return;
  const printer = bwGenPrinterProfile();
  if (typeof bwToast === 'function') bwToast((how === 'shared' ? 'Save ' : 'Saved ') + P.fileName + '. Copy it to the ' + (printer.name || 'printer') + ' memory card and start it from the printer screen.');
}

function bwGenReadImage(file, dest) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 360;
      const sc = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(8, Math.round(img.width * sc));
      c.height = Math.max(8, Math.round(img.height * sc));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const gray = BWTrace.imageToGray(data, c.width, c.height);
      dest.gray = gray; dest.w = c.width; dest.h = c.height;
      resolve(dest);
    };
    img.onerror = () => reject(new Error('Could not read that image.'));
    img.src = URL.createObjectURL(file);
  });
}

async function bwGenOnLithoFile(ev) {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  BW_GEN.image = BW_GEN.image || {};
  try { await bwGenReadImage(file, BW_GEN.image); bwGenRebuild(); }
  catch (e) { bwGenSetStatus(e.message, 'err'); }
}
async function bwGenOnCookieFile(ev) {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  BW_GEN.cookieImage = {};
  const ck = document.getElementById('genCkPicked');
  if (ck) ck.style.display = 'none';
  try { await bwGenReadImage(file, BW_GEN.cookieImage); bwGenRebuild(); }
  catch (e) { bwGenSetStatus(e.message, 'err'); }
}
function bwGenUseSamplePhoto() {
  BW_GEN.image = BWGenerators.sampleGray(96, 96);
  bwGenRebuild();
}
function bwGenClearCookieImage() {
  BW_GEN.cookieImage = null;
  const ck = document.getElementById('genCkPicked');
  if (ck) ck.style.display = 'none';
  bwGenRebuild();
}

function bwGenRenderGallery() {
  const grid = document.getElementById('genGrid');
  if (!grid || !window.BWGenerators) return;
  grid.innerHTML = '';
  BWGenerators.CATALOG.forEach(g => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'photo-card gen-card' + (g.premium ? ' gen-premium' : '');
    card.dataset.gen = g.id;
    card.setAttribute('aria-label', g.name + ', ' + g.badge);
    card.innerHTML = '<div class="gen-thumb gen-thumb-' + g.id + '"></div><div class="label">' + g.name + '</div><div class="tap-hint">' + g.desc + '</div><div class="settings-badge">' + g.badge + '</div>';
    card.onclick = () => bwGenOpen(g.id);
    grid.appendChild(card);
  });
}

function setModeGenerators() {
  document.getElementById('laserSection').style.display = 'none';
  document.getElementById('printSection').style.display = 'none';
  const files = document.getElementById('filesSection');
  if (files) files.style.display = 'none';
  const gen = document.getElementById('generatorsSection');
  if (gen) gen.style.display = 'block';
  if (typeof bwSyncTabs === 'function') bwSyncTabs('generators');
  bwGenRenderGallery();
  bwGenBindPreview();
  if (!BW_GEN.id) bwGenShowGallery();
}

function bwGenInit() {
  bwGenRenderGallery();
  bwGenBindPreview();
  const work = document.getElementById('genWorkspace');
  // Inputs that load new map data rebuild on their own; place boxes wait for Find.
  const own = new Set(['genTrArea', 'genTrState', 'genCtRadius', 'genCtBuild', 'genTrPlace', 'genCtPlace', 'genStPlace']);
  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (BW_GEN.id) bwGenRebuild(); }, 220); };
  if (work) work.querySelectorAll('input, select, textarea').forEach(el => {
    if (own.has(el.id)) return;
    el.addEventListener('input', later);
    el.addEventListener('change', later);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bwGenInit);
else bwGenInit();
