/* Bedwright one-tap: tap a design and it is prepared automatically.
   Laser: tapping a design makes its GRBL G-code right away. On Android/desktop Chrome, if the laser is
   already connected over USB, the tap can send it after the safety check. On iPhone the file is prepared
   for download; iPhone browsers cannot reach USB devices.
   Ender: "Ready to slice" designs are original Bedwright models built in the browser as STL and sliced
   automatically. Printables models are not bundled (their licenses were not confirmed), so a tap there
   says the STL still has to come from the model page. */
'use strict';

// ---------- Device ----------
const BW_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const BW_USB_POSSIBLE = !BW_IOS && (('serial' in navigator) || ('usb' in navigator));

function bwDeviceSetup() {
  const laserNote = document.getElementById('laserDeviceNote');
  if (laserNote) {
    laserNote.textContent = BW_IOS
      ? 'iPhone / iPad: tap a design and its G-code is made right away. Tap Download to save it in the Files app, then send it to the laser from a computer with LaserGRBL or LightBurn. iPhone browsers cannot connect to the laser over USB, so the laser cannot be started from this page.'
      : BW_USB_POSSIBLE
        ? 'Tap a design and its G-code is made right away. If the laser is already connected over USB below, the tap asks the safety check and then sends it. To connect, tap Connect laser and pick the laser in the browser\'s USB list.'
        : 'Tap a design and its G-code is made right away. This browser cannot reach USB devices, so download the .gcode and send it with a G-code sender.';
  }
  const iphoneHelp = document.getElementById('iphoneHelp');
  if (iphoneHelp) iphoneHelp.style.display = BW_IOS ? 'block' : 'none';
  if (BW_IOS) {
    ['laserSend', 'mfLaserSend'].forEach(id => {
      const box = document.getElementById(id);
      if (!box || box.querySelector('.ios-usb-note')) return;
      const p = document.createElement('p');
      p.className = 'note ios-usb-note device-note';
      p.textContent = 'Not available on iPhone or iPad: Safari and every other iPhone browser cannot use USB serial or WebUSB. Download the .gcode instead and send it from a computer (LaserGRBL or LightBurn).';
      box.insertBefore(p, box.children[1] || null);
      box.querySelectorAll('button, input').forEach(b => { b.disabled = true; });
    });
  }
}

// ---------- Saving files (iPhone gets the share sheet, which offers "Save to Files") ----------
async function bwSaveFile(data, filename) {
  const isTxt = /\.txt$/i.test(filename);
  const blob = data instanceof Blob ? data : new Blob([data], { type: isTxt ? 'text/plain;charset=utf-8' : 'application/octet-stream' });
  if (BW_IOS && typeof File === 'function' && navigator.share && navigator.canShare) {
    try {
      const file = new File([blob], filename, { type: blob.type });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] });
        return 'shared';
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // fall through to a normal download
    }
  }
  bwDownload(blob, filename);
  return 'downloaded';
}

function bwSetStatus(id, text, kind) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text || '';
  el.className = 'onetap-status' + (kind ? ' ' + kind : '');
}

// ---------- Laser ----------
const OT_LASER = { gcode: null, name: '', fileName: '', seq: 0, sending: false };

function bwLaserFileName(d, text) {
  return 'bedwright-' + d.name.toLowerCase().replace(/ /g, '-') + (text ? '-' + text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '') + '.gcode';
}

function bwLaserPrepare(reason) {
  if (!selectedLaser) return null;
  const d = selectedLaser;
  const text = (document.getElementById('laserText').value || '').trim();
  let g;
  try { g = generatePaths(d, text); }
  catch (e) {
    OT_LASER.gcode = null;
    bwSetStatus('laserTapStatus', 'Could not make G-code for this design: ' + e.message, 'err');
    return null;
  }
  OT_LASER.gcode = g;
  OT_LASER.name = d.name + (text ? ' (' + text + ')' : '');
  OT_LASER.fileName = bwLaserFileName(d, text);
  const box = document.getElementById('laserTapResult');
  if (box) box.style.display = 'block';
  const lines = g.split('\n').filter(l => l.trim()).length;
  const job = (typeof bwLaserJobSettings === 'function') ? bwLaserJobSettings(d) : { power: d.power, speed: d.speed, passes: 1 };
  const made = 'G-code for "' + OT_LASER.name + '" is ready (' + lines + ' lines, ' + job.power + '% power, ' + job.speed + ' mm/min, ' + job.passes + ' pass' + (job.passes === 1 ? '' : 'es') + ', ' + (laserQuality === 'fast' ? 'Fast' : 'Quality') + (laserFillOn ? ', filled' : '') + '). ';
  // Keep the active send message on screen if a job is already streaming.
  if (OT_LASER.sending || (typeof GRBL !== 'undefined' && GRBL.running)) return g;
  if (BW_IOS) {
    bwSetStatus('laserTapStatus', made + 'Tap Download to save it in Files. The laser is not started from an iPhone; send the file from a computer.', '');
  } else if (typeof bwLaserExportOnly === 'function' && bwLaserExportOnly()) {
    bwSetStatus('laserTapStatus', made + 'This machine is export-only. Download GRBL G-code, SVG or DXF and open it in LightBurn or RDWorks.', 'warn');
  } else if (GRBL.connected) {
    bwSetStatus('laserTapStatus', made + 'The laser is connected over USB.', '');
  } else if (BW_USB_POSSIBLE) {
    bwSetStatus('laserTapStatus', made + 'The laser is not connected, so nothing was sent. Download the .gcode, or tap Connect laser below, pick it in the USB list, and tap this design again.', 'warn');
  } else {
    bwSetStatus('laserTapStatus', made + 'This browser cannot reach USB devices, so nothing was sent. Download the .gcode and use a G-code sender.', 'warn');
  }
  return g;
}

async function bwOnLaserDesignTap() {
  const seq = ++OT_LASER.seq;
  const g = bwLaserPrepare('tap');
  if (!g) return;
  if (BW_IOS || !GRBL.connected) return;
  if (typeof bwLaserExportOnly === 'function' && bwLaserExportOnly()) return;
  if (GRBL.running || OT_LASER.sending) {
    bwSetStatus('laserTapStatus', 'A laser job is already running. Press Stop before starting another.', 'warn');
    return;
  }
  const name = OT_LASER.name;
  const ok = confirm('Send "' + name + '" to the connected laser and start engraving?\n\nWear laser safety goggles, keep ventilation on, keep flammables away, and stay with the laser.');
  if (seq !== OT_LASER.seq) return;
  if (!ok) { bwSetStatus('laserTapStatus', 'G-code for "' + name + '" is ready. Not sent: start was cancelled.', 'warn'); return; }
  if (!GRBL.connected) { bwSetStatus('laserTapStatus', 'The laser is not connected, so nothing was sent. The G-code is ready to download.', 'warn'); return; }
  const lines = gcodeToLines(g);
  OT_LASER.sending = true;
  bwStopBar(true, 'Sending "' + name + '" to the laser…');
  try {
    bwSetStatus('laserTapStatus', 'Sending "' + name + '" to the laser. Stay with it. Use Stop to halt.', 'busy');
    const result = await laserStream(lines, 'Engraving');
    if (result && result.ok) {
      bwSetStatus('laserTapStatus', 'All lines of "' + name + '" were sent to the laser. Wait for it to finish moving, and stay with it.', '');
    } else if (result && result.stopped) {
      bwSetStatus('laserTapStatus', 'Stopped. The laser job was halted.', 'warn');
    } else {
      const why = (result && result.error) ? result.error : 'the sender stopped before every line was acknowledged';
      bwSetStatus('laserTapStatus', 'The laser job did not finish. ' + why + '. Check the laser, then try again or download the G-code.', 'err');
    }
  } finally {
    OT_LASER.sending = false;
    bwStopBar(false);
  }
}

// Settings changed after a tap: refresh the prepared file, never send on its own.
function bwLaserSettingsChanged() {
  if (OT_LASER.sending || (typeof GRBL !== 'undefined' && GRBL.running)) {
    // Rebuild the file for later download, but do not hide the live sending status.
    if (selectedLaser) {
      try {
        const text = (document.getElementById('laserText').value || '').trim();
        OT_LASER.gcode = generatePaths(selectedLaser, text);
        OT_LASER.name = selectedLaser.name + (text ? ' (' + text + ')' : '');
        OT_LASER.fileName = bwLaserFileName(selectedLaser, text);
      } catch (_) {}
    }
    return;
  }
  if (OT_LASER.gcode && selectedLaser) bwLaserPrepare('change');
}
['laserText'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('input', bwLaserSettingsChanged); });
document.getElementById('laserFillToggle') && document.getElementById('laserFillToggle').addEventListener('change', () => setTimeout(bwLaserSettingsChanged, 0));
document.querySelectorAll('.lq-btn').forEach(b => b.addEventListener('click', () => setTimeout(bwLaserSettingsChanged, 0)));

async function bwLaserTapDownload() {
  if (typeof selectedLaser !== 'undefined' && selectedLaser && typeof generatePaths === 'function') {
    try { OT_LASER.gcode = generatePaths(selectedLaser, (document.getElementById('laserText').value || '').trim()); } catch (_) {}
  }
  if (!OT_LASER.gcode) { bwToast('Tap a design first.', true); return; }
  const how = await bwSaveFile(OT_LASER.gcode, OT_LASER.fileName);
  if (how === 'cancelled') return;
  bwToast(BW_IOS ? 'Choose "Save to Files" to keep ' + OT_LASER.fileName + '.' : 'Downloaded ' + OT_LASER.fileName + '. Open it in LaserGRBL or LightBurn. Test on scrap first.');
}

async function bwLaserTapSave() {
  if (typeof selectedLaser !== 'undefined' && selectedLaser && typeof generatePaths === 'function') {
    try { OT_LASER.gcode = generatePaths(selectedLaser, (document.getElementById('laserText').value || '').trim()); } catch (_) {}
  }
  if (!OT_LASER.gcode) { bwToast('Tap a design first.', true); return; }
  try {
    await mfPut({ id: mfId(), name: OT_LASER.name, fileName: OT_LASER.fileName, kind: 'laser-gcode', machine: 'laser', created: Date.now(), gcode: OT_LASER.gcode, text: OT_LASER.gcode, blob: null });
    await renderMyFiles();
    bwToast('Saved "' + OT_LASER.name + '" to My files.');
  } catch (e) { bwToast('Could not save: ' + e.message, true); }
}

// Stop bar: always reachable while a job is being sent.
function bwStopBar(show, text) {
  const bar = document.getElementById('laserStopBar');
  if (!bar) return;
  if (text) bar.querySelector('span').textContent = text;
  bar.className = show ? 'show' : '';
}
(function watchRunning() {
  let was = false;
  setInterval(() => {
    const r = !!GRBL.running;
    if (r !== was) { bwStopBar(r); was = r; }
  }, 300);
})();

// ---------- Ender: original Bedwright models, built as STL in the browser ----------
function bwShapeCircle(cx, cy, r, n) {
  const pts = [];
  n = n || 64;
  for (let i = 0; i < n; i++) { const a = 2 * Math.PI * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}
function bwShapeHeart(w, h, n) {
  const raw = [];
  n = n || 96;
  for (let i = 0; i < n; i++) {
    const t = 2 * Math.PI * i / n;
    raw.push([16 * Math.pow(Math.sin(t), 3), 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)]);
  }
  const xs = raw.map(p => p[0]), ys = raw.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return raw.map(p => [(p[0] - minX) / (maxX - minX) * w, (p[1] - minY) / (maxY - minY) * h]);
}
function bwShapeStar(cx, cy, rOut, rIn) {
  const pts = [];
  for (let i = 0; i < 10; i++) { const r = i % 2 ? rIn : rOut; const a = Math.PI / 2 + i * Math.PI / 5; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}
function bwShapeHex(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + i * Math.PI / 3; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}
function bwShapeRoundedRect(w, h, r, n) {
  const pts = []; n = n || 8;
  const corners = [[w - r, r, -Math.PI / 2], [w - r, h - r, 0], [r, h - r, Math.PI / 2], [r, r, Math.PI]];
  for (const [cx, cy, a0] of corners) for (let i = 0; i <= n; i++) { const a = a0 + (Math.PI / 2) * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return pts;
}
function bwCcw(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a < 0 ? pts.slice().reverse() : pts;
}

// Builds a binary STL: a plate (outer outline minus hole outlines) of thickness t, plus optional
// raised outlines (height rh) on top. outlines: { outer, holes: [] }.
function bwBuildPlateStl(name, plate, raised, t, rh) {
  const tris = [];
  const tri = (a, b, c) => tris.push([a, b, c]);
  const extrude = (outer, holes, z0, z1) => {
    outer = bwCcw(outer);
    holes = (holes || []).map(h => bwCcw(h).reverse()); // holes clockwise
    const flat = [];
    const holeIdx = [];
    outer.forEach(p => flat.push(p[0], p[1]));
    holes.forEach(h => { holeIdx.push(flat.length / 2); h.forEach(p => flat.push(p[0], p[1])); });
    const idx = earcut(flat, holeIdx.length ? holeIdx : null, 2);
    for (let i = 0; i < idx.length; i += 3) {
      const A = [flat[2 * idx[i]], flat[2 * idx[i] + 1]], B = [flat[2 * idx[i + 1]], flat[2 * idx[i + 2]]], C = [flat[2 * idx[i + 2]], flat[2 * idx[i + 3]]];
      tri([A[0], A[1], z1], [B[0], B[1], z1], [C[0], C[1], z1]);
      tri([A[0], A[1], z0], [C[0], C[1], z0], [B[0], B[1], z0]);
    }
    const wall = ring => {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i], q = ring[(i + 1) % ring.length];
        tri([p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1]);
        tri([p[0], p[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]);
      }
    };
    wall(outer);
    holes.forEach(wall);
  };
  extrude(plate.outer, plate.holes, 0, t);
  (raised || []).forEach(r => extrude(r.outer, r.holes, t, t + rh));
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const dv = new DataView(buf);
  const head = 'Bedwright ' + name;
  for (let i = 0; i < Math.min(79, head.length); i++) dv.setUint8(i, head.charCodeAt(i) & 0x7f);
  dv.setUint32(80, tris.length, true);
  let o = 84;
  for (const [a, b, c] of tris) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1; nx /= len; ny /= len; nz /= len;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true); o += 12;
    for (const p of [a, b, c]) { dv.setFloat32(o, p[0], true); dv.setFloat32(o + 4, p[1], true); dv.setFloat32(o + 8, p[2], true); o += 12; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return buf;
}

// earcut (ISC license, Mapbox) inlined: polygon triangulation with holes.
function earcut(data, holeIndices, dim) {
  dim = dim || 2;
  const hasHoles = holeIndices && holeIndices.length;
  const outerLen = hasHoles ? holeIndices[0] * dim : data.length;
  let outerNode = bwEcLinkedList(data, 0, outerLen, dim, true);
  const triangles = [];
  if (!outerNode || outerNode.next === outerNode.prev) return triangles;
  let minX, minY, invSize;
  if (hasHoles) outerNode = bwEcEliminateHoles(data, holeIndices, outerNode, dim);
  if (data.length > 80 * dim) {
    minX = data[0]; minY = data[1];
    let maxX = minX, maxY = minY;
    for (let i = dim; i < outerLen; i += dim) {
      const x = data[i], y = data[i + 1];
      if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    }
    invSize = Math.max(maxX - minX, maxY - minY);
    invSize = invSize !== 0 ? 32767 / invSize : 0;
  }
  bwEcEarcutLinked(outerNode, triangles, dim, minX, minY, invSize, 0);
  return triangles;
}
function bwEcNode(i, x, y) { return { i, x, y, prev: null, next: null, z: 0, prevZ: null, nextZ: null, steiner: false }; }
function bwEcLinkedList(data, start, end, dim, clockwise) {
  let last;
  if (clockwise === (bwEcSignedArea(data, start, end, dim) > 0)) {
    for (let i = start; i < end; i += dim) last = bwEcInsert(i, data[i], data[i + 1], last);
  } else {
    for (let i = end - dim; i >= start; i -= dim) last = bwEcInsert(i, data[i], data[i + 1], last);
  }
  if (last && bwEcEquals(last, last.next)) { bwEcRemove(last); last = last.next; }
  return last;
}
function bwEcFilterPoints(start, end) {
  if (!start) return start;
  if (!end) end = start;
  let p = start, again;
  do {
    again = false;
    if (!p.steiner && (bwEcEquals(p, p.next) || bwEcArea(p.prev, p, p.next) === 0)) {
      bwEcRemove(p); p = end = p.prev;
      if (p === p.next) break;
      again = true;
    } else p = p.next;
  } while (again || p !== end);
  return end;
}
function bwEcEarcutLinked(ear, triangles, dim, minX, minY, invSize, pass) {
  if (!ear) return;
  if (!pass && invSize) bwEcIndexCurve(ear, minX, minY, invSize);
  let stop = ear;
  while (ear.prev !== ear.next) {
    const prev = ear.prev, next = ear.next;
    if (invSize ? bwEcIsEarHashed(ear, minX, minY, invSize) : bwEcIsEar(ear)) {
      triangles.push(prev.i / dim, ear.i / dim, next.i / dim);
      bwEcRemove(ear);
      ear = next.next; stop = next.next;
      continue;
    }
    ear = next;
    if (ear === stop) {
      if (!pass) bwEcEarcutLinked(bwEcFilterPoints(ear), triangles, dim, minX, minY, invSize, 1);
      else if (pass === 1) { ear = bwEcCureLocalIntersections(bwEcFilterPoints(ear), triangles, dim); bwEcEarcutLinked(ear, triangles, dim, minX, minY, invSize, 2); }
      else if (pass === 2) bwEcSplitEarcut(ear, triangles, dim, minX, minY, invSize);
      break;
    }
  }
}
function bwEcIsEar(ear) {
  const a = ear.prev, b = ear, c = ear.next;
  if (bwEcArea(a, b, c) >= 0) return false;
  const ax = a.x, bx = b.x, cx = c.x, ay = a.y, by = b.y, cy = c.y;
  const x0 = Math.min(ax, bx, cx), y0 = Math.min(ay, by, cy), x1 = Math.max(ax, bx, cx), y1 = Math.max(ay, by, cy);
  let p = c.next;
  while (p !== a) {
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 &&
        bwEcPointInTri(ax, ay, bx, by, cx, cy, p.x, p.y) && bwEcArea(p.prev, p, p.next) >= 0) return false;
    p = p.next;
  }
  return true;
}
function bwEcIsEarHashed(ear, minX, minY, invSize) {
  const a = ear.prev, b = ear, c = ear.next;
  if (bwEcArea(a, b, c) >= 0) return false;
  const ax = a.x, bx = b.x, cx = c.x, ay = a.y, by = b.y, cy = c.y;
  const x0 = Math.min(ax, bx, cx), y0 = Math.min(ay, by, cy), x1 = Math.max(ax, bx, cx), y1 = Math.max(ay, by, cy);
  const minZ = bwEcZOrder(x0, y0, minX, minY, invSize), maxZ = bwEcZOrder(x1, y1, minX, minY, invSize);
  let p = ear.prevZ, n = ear.nextZ;
  while (p && p.z >= minZ && n && n.z <= maxZ) {
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p !== a && p !== c &&
        bwEcPointInTri(ax, ay, bx, by, cx, cy, p.x, p.y) && bwEcArea(p.prev, p, p.next) >= 0) return false;
    p = p.prevZ;
    if (n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1 && n !== a && n !== c &&
        bwEcPointInTri(ax, ay, bx, by, cx, cy, n.x, n.y) && bwEcArea(n.prev, n, n.next) >= 0) return false;
    n = n.nextZ;
  }
  while (p && p.z >= minZ) {
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p !== a && p !== c &&
        bwEcPointInTri(ax, ay, bx, by, cx, cy, p.x, p.y) && bwEcArea(p.prev, p, p.next) >= 0) return false;
    p = p.prevZ;
  }
  while (n && n.z <= maxZ) {
    if (n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1 && n !== a && n !== c &&
        bwEcPointInTri(ax, ay, bx, by, cx, cy, n.x, n.y) && bwEcArea(n.prev, n, n.next) >= 0) return false;
    n = n.nextZ;
  }
  return true;
}
function bwEcCureLocalIntersections(start, triangles, dim) {
  let p = start;
  do {
    const a = p.prev, b = p.next.next;
    if (!bwEcEquals(a, b) && bwEcIntersects(a, p, p.next, b) && bwEcLocallyInside(a, b) && bwEcLocallyInside(b, a)) {
      triangles.push(a.i / dim, p.i / dim, b.i / dim);
      bwEcRemove(p); bwEcRemove(p.next);
      p = start = b;
    }
    p = p.next;
  } while (p !== start);
  return bwEcFilterPoints(p);
}
function bwEcSplitEarcut(start, triangles, dim, minX, minY, invSize) {
  let a = start;
  do {
    let b = a.next.next;
    while (b !== a.prev) {
      if (a.i !== b.i && bwEcIsValidDiagonal(a, b)) {
        let c = bwEcSplitPolygon(a, b);
        a = bwEcFilterPoints(a, a.next);
        c = bwEcFilterPoints(c, c.next);
        bwEcEarcutLinked(a, triangles, dim, minX, minY, invSize, 0);
        bwEcEarcutLinked(c, triangles, dim, minX, minY, invSize, 0);
        return;
      }
      b = b.next;
    }
    a = a.next;
  } while (a !== start);
}
function bwEcEliminateHoles(data, holeIndices, outerNode, dim) {
  const queue = [];
  for (let i = 0, len = holeIndices.length; i < len; i++) {
    const start = holeIndices[i] * dim;
    const end = i < len - 1 ? holeIndices[i + 1] * dim : data.length;
    const list = bwEcLinkedList(data, start, end, dim, false);
    if (list === list.next) list.steiner = true;
    queue.push(bwEcLeftmost(list));
  }
  queue.sort((a, b) => a.x - b.x);
  for (let i = 0; i < queue.length; i++) outerNode = bwEcEliminateHole(queue[i], outerNode);
  return outerNode;
}
function bwEcEliminateHole(hole, outerNode) {
  const bridge = bwEcFindHoleBridge(hole, outerNode);
  if (!bridge) return outerNode;
  const bridgeReverse = bwEcSplitPolygon(bridge, hole);
  bwEcFilterPoints(bridgeReverse, bridgeReverse.next);
  return bwEcFilterPoints(bridge, bridge.next);
}
function bwEcFindHoleBridge(hole, outerNode) {
  let p = outerNode;
  const hx = hole.x, hy = hole.y;
  let qx = -Infinity, m;
  do {
    if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
      const x = p.x + (hy - p.y) * (p.next.x - p.x) / (p.next.y - p.y);
      if (x <= hx && x > qx) {
        qx = x;
        m = p.x < p.next.x ? p : p.next;
        if (x === hx) return m;
      }
    }
    p = p.next;
  } while (p !== outerNode);
  if (!m) return null;
  const stop = m, mx = m.x, my = m.y;
  let tanMin = Infinity;
  p = m;
  do {
    if (hx >= p.x && p.x >= mx && hx !== p.x && bwEcPointInTri(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)) {
      const tan = Math.abs(hy - p.y) / (hx - p.x);
      if (bwEcLocallyInside(p, hole) && (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && bwEcSectorContainsSector(m, p)))))) { m = p; tanMin = tan; }
    }
    p = p.next;
  } while (p !== stop);
  return m;
}
function bwEcSectorContainsSector(m, p) { return bwEcArea(m.prev, m, p.prev) < 0 && bwEcArea(p.next, m, m.next) < 0; }
function bwEcIndexCurve(start, minX, minY, invSize) {
  let p = start;
  do {
    if (p.z === 0) p.z = bwEcZOrder(p.x, p.y, minX, minY, invSize);
    p.prevZ = p.prev; p.nextZ = p.next; p = p.next;
  } while (p !== start);
  p.prevZ.nextZ = null; p.prevZ = null;
  bwEcSortLinked(p);
}
function bwEcSortLinked(list) {
  let inSize = 1, numMerges;
  do {
    let p = list, tail = null;
    numMerges = 0; list = null;
    while (p) {
      numMerges++;
      let q = p, pSize = 0;
      for (let i = 0; i < inSize; i++) { pSize++; q = q.nextZ; if (!q) break; }
      let qSize = inSize;
      while (pSize > 0 || (qSize > 0 && q)) {
        let e;
        if (pSize !== 0 && (qSize === 0 || !q || p.z <= q.z)) { e = p; p = p.nextZ; pSize--; }
        else { e = q; q = q.nextZ; qSize--; }
        if (tail) tail.nextZ = e; else list = e;
        e.prevZ = tail; tail = e;
      }
      p = q;
    }
    tail.nextZ = null;
    inSize *= 2;
  } while (numMerges > 1);
  return list;
}
function bwEcZOrder(x, y, minX, minY, invSize) {
  x = (x - minX) * invSize | 0; y = (y - minY) * invSize | 0;
  x = (x | (x << 8)) & 0x00FF00FF; x = (x | (x << 4)) & 0x0F0F0F0F; x = (x | (x << 2)) & 0x33333333; x = (x | (x << 1)) & 0x55555555;
  y = (y | (y << 8)) & 0x00FF00FF; y = (y | (y << 4)) & 0x0F0F0F0F; y = (y | (y << 2)) & 0x33333333; y = (y | (y << 1)) & 0x55555555;
  return x | (y << 1);
}
function bwEcLeftmost(start) { let p = start, l = start; do { if (p.x < l.x || (p.x === l.x && p.y < l.y)) l = p; p = p.next; } while (p !== start); return l; }
function bwEcPointInTri(ax, ay, bx, by, cx, cy, px, py) {
  return (cx - px) * (ay - py) >= (ax - px) * (cy - py) && (ax - px) * (by - py) >= (bx - px) * (ay - py) && (bx - px) * (cy - py) >= (cx - px) * (by - py);
}
function bwEcIsValidDiagonal(a, b) {
  return a.next.i !== b.i && a.prev.i !== b.i && !bwEcIntersectsPolygon(a, b) &&
    ((bwEcLocallyInside(a, b) && bwEcLocallyInside(b, a) && bwEcMiddleInside(a, b) && (bwEcArea(a.prev, a, b.prev) || bwEcArea(a, b.prev, b))) ||
     (bwEcEquals(a, b) && bwEcArea(a.prev, a, a.next) > 0 && bwEcArea(b.prev, b, b.next) > 0));
}
function bwEcArea(p, q, r) { return (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y); }
function bwEcEquals(p1, p2) { return p1.x === p2.x && p1.y === p2.y; }
function bwEcIntersects(p1, q1, p2, q2) {
  const o1 = bwEcSign(bwEcArea(p1, q1, p2)), o2 = bwEcSign(bwEcArea(p1, q1, q2)), o3 = bwEcSign(bwEcArea(p2, q2, p1)), o4 = bwEcSign(bwEcArea(p2, q2, q1));
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && bwEcOnSeg(p1, p2, q1)) return true;
  if (o2 === 0 && bwEcOnSeg(p1, q2, q1)) return true;
  if (o3 === 0 && bwEcOnSeg(p2, p1, q2)) return true;
  if (o4 === 0 && bwEcOnSeg(p2, q1, q2)) return true;
  return false;
}
function bwEcSign(n) { return n > 0 ? 1 : n < 0 ? -1 : 0; }
function bwEcOnSeg(p, q, r) { return q.x <= Math.max(p.x, r.x) && q.x >= Math.min(p.x, r.x) && q.y <= Math.max(p.y, r.y) && q.y >= Math.min(p.y, r.y); }
function bwEcIntersectsPolygon(a, b) {
  let p = a;
  do {
    if (p.i !== a.i && p.next.i !== a.i && p.i !== b.i && p.next.i !== b.i && bwEcIntersects(p, p.next, a, b)) return false;
    p = p.next;
  } while (p !== a);
  return true;
}
function bwEcLocallyInside(a, b) { return bwEcArea(a.prev, a, a.next) < 0 ? bwEcArea(a, b, a.next) >= 0 && bwEcArea(a, a.prev, b) >= 0 : bwEcArea(a, b, a.prev) < 0 || bwEcArea(a, a.next, b) < 0; }
function bwEcMiddleInside(a, b) {
  let p = a, inside = false;
  const px = (a.x + b.x) / 2, py = (a.y + b.y) / 2;
  do {
    if (((p.y > py) !== (p.next.y > py)) && p.next.y !== p.y && (px < (p.next.x - p.x) * (py - p.y) / (p.next.y - p.y) + p.x)) inside = !inside;
    p = p.next;
  } while (p !== a);
  return inside;
}
function bwEcSplitPolygon(a, b) {
  const a2 = bwEcNode(a.i, a.x, a.y), b2 = bwEcNode(b.i, b.x, b.y);
  const an = a.next, bp = b.prev;
  a.next = b; b.prev = a;
  a2.next = an; an.prev = a2;
  b2.next = a2; a2.prev = b2;
  bp.next = b2; b2.prev = bp;
  return b2;
}
function bwEcInsert(i, x, y, last) {
  const p = bwEcNode(i, x, y);
  if (!last) { p.prev = p; p.next = p; }
  else { p.next = last.next; p.prev = last; last.next.prev = p; last.next = p; }
  return p;
}
function bwEcRemove(p) {
  p.next.prev = p.prev; p.prev.next = p.next;
  if (p.prevZ) p.prevZ.nextZ = p.nextZ;
  if (p.nextZ) p.nextZ.prevZ = p.prevZ;
}
function bwEcSignedArea(data, start, end, dim) {
  let sum = 0;
  for (let i = start, j = end - dim; i < end; i += dim) { sum += (data[j] - data[i]) * (data[i + 1] + data[j + 1]); j = i; }
  return sum;
}

// Loop ring attached on the left of a plate: returns outline + hole.
function bwRing(cx, cy, rOut, rIn) { return { outer: bwShapeCircle(cx, cy, rOut, 48), hole: bwShapeCircle(cx, cy, rIn, 40) }; }

const BW_READY_PRINTS = [
  { id: 'heart-tag', name: 'Heart Keychain Tag', desc: 'Flat heart tag, 3 mm thick, with a key ring loop. About 45 × 40 mm.',
    build() { const ring = bwRing(6, 20, 6, 2.8); const heart = bwShapeHeart(36, 34, 120).map(p => [p[0] + 9, p[1] + 3]); return bwBuildPlateStl('heart tag', { outer: heart, holes: [] }, [], 3, 0.8, ring); } },
  { id: 'star-tag', name: 'Star Keychain Tag', desc: 'Flat star tag with a key ring loop. About 50 × 42 mm.',
    build() { const ring = bwRing(9.3, 21, 5.5, 2.6); const star = bwShapeStar(30, 21, 21, 9); return bwBuildPlateStl('star tag', { outer: star, holes: [] }, [], 3, 0.8, ring); } },
  { id: 'hex-tag', name: 'Hexagon Tag', desc: 'Flat hexagon tag with a key ring loop. About 52 × 40 mm.',
    build() { const ring = bwRing(7.2, 20, 5.5, 2.6); const hex = bwShapeHex(30, 20, 21); return bwBuildPlateStl('hex tag', { outer: hex, holes: [] }, [], 3, 0.8, ring); } },
  { id: 'round-tag', name: 'Round Tag', desc: 'Round tag with a hole for a key ring. 40 mm across, 3 mm thick.',
    build() { return bwBuildPlateStl('round tag', { outer: bwShapeCircle(20, 20, 20, 80), holes: [bwShapeCircle(20, 35, 2.6, 32)] }, [], 3, 0); } },
  { id: 'name-plate', name: 'Name Plate (MAKER)', desc: 'Rounded plate with a key ring hole and a raised panel. 60 × 24 mm.',
    build() {
      const outer = bwShapeRoundedRect(60, 24, 5, 8);
      const hole = bwShapeCircle(6, 12, 2.6, 32);
      // raised filled panel (the built-in slicer fails on a raised ring outline, so the panel is solid)
      const panel = bwShapeRoundedRect(44, 16, 3, 8).map(p => [p[0] + 12, p[1] + 4]);
      return bwBuildPlateStl('name plate', { outer, holes: [hole] }, [{ outer: panel, holes: [] }], 2.4, 0.8);
    } }
];

// The ring is a separate outline that overlaps the plate; the slicer joins overlapping outlines per layer.
// Implemented by merging ring into plate via union is not needed if the ring overlaps: instead add ring as
// raised? No: build ring as its own solid of the same thickness, exported in the same STL. The slicer unions
// the layer outlines, so overlapping solids print as one piece.
const _bwBuildPlateStl = bwBuildPlateStl;
bwBuildPlateStl = function(name, plate, raised, t, rh, ring) {
  const a = _bwBuildPlateStl(name, plate, raised, t, rh);
  if (!ring) return a;
  const b = _bwBuildPlateStl(name + ' ring', { outer: ring.outer, holes: [ring.hole] }, [], t, 0);
  return bwMergeStl(a, b);
};
function bwMergeStl(a, b) {
  const na = new DataView(a).getUint32(80, true), nb = new DataView(b).getUint32(80, true);
  const out = new ArrayBuffer(84 + (na + nb) * 50);
  new Uint8Array(out, 0, 80).set(new Uint8Array(a, 0, 80));
  new DataView(out).setUint32(80, na + nb, true);
  new Uint8Array(out, 84, na * 50).set(new Uint8Array(a, 84, na * 50));
  new Uint8Array(out, 84 + na * 50, nb * 50).set(new Uint8Array(b, 84, nb * 50));
  return out;
}

function bwThumbSvg(model) {
  // simple outline drawing of the model's plate for the card
  const paths = model.thumb || [];
  return '<svg viewBox="0 0 100 70" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + paths.join('') + '</svg>';
}
function bwPoly(pts, fill, stroke) {
  return '<polygon points="' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') + '" fill="' + (fill || '#c9a15a') + '" stroke="' + (stroke || '#7a5a22') + '" stroke-width="1"/>';
}
BW_READY_PRINTS.forEach(m => {
  const tf = (pts, s, dx, dy) => pts.map(p => [p[0] * s + dx, 70 - (p[1] * s + dy)]);
  if (m.id === 'heart-tag') m.thumb = [bwPoly(tf(bwShapeCircle(6, 20, 6, 32), 1.3, 8, 8), '#e8d3a6'), bwPoly(tf(bwShapeCircle(6, 20, 2.8, 24), 1.3, 8, 8), '#f3efe8'), bwPoly(tf(bwShapeHeart(36, 34, 60).map(p => [p[0] + 9, p[1] + 3]), 1.3, 8, 8), '#d98c8c', '#8a3b3b')];
  if (m.id === 'star-tag') m.thumb = [bwPoly(tf(bwShapeCircle(9.3, 21, 5.5, 32), 1.3, 6, 8), '#e8d3a6'), bwPoly(tf(bwShapeCircle(9.3, 21, 2.6, 24), 1.3, 6, 8), '#f3efe8'), bwPoly(tf(bwShapeStar(30, 21, 21, 9), 1.3, 6, 8), '#e0c060', '#7a5a22')];
  if (m.id === 'hex-tag') m.thumb = [bwPoly(tf(bwShapeCircle(7.2, 20, 5.5, 32), 1.3, 8, 8), '#e8d3a6'), bwPoly(tf(bwShapeCircle(7.2, 20, 2.6, 24), 1.3, 8, 8), '#f3efe8'), bwPoly(tf(bwShapeHex(30, 20, 21), 1.3, 8, 8), '#8fb3c9', '#34566b')];
  if (m.id === 'round-tag') m.thumb = [bwPoly(tf(bwShapeCircle(20, 20, 20, 60), 1.3, 22, 8), '#a9c49a', '#3f5c34'), bwPoly(tf(bwShapeCircle(20, 35, 2.6, 24), 1.3, 22, 8), '#f3efe8')];
  if (m.id === 'name-plate') m.thumb = [bwPoly(tf(bwShapeRoundedRect(60, 24, 5, 6), 1.3, 10, 19), '#c9a15a'), bwPoly(tf(bwShapeCircle(6, 12, 2.6, 24), 1.3, 10, 19), '#f3efe8'), '<text x="52" y="40" font-size="11" font-weight="bold" text-anchor="middle" fill="#4a3510">MAKER</text>'];
});

if (typeof BWReadyLibrary !== 'undefined') BW_READY_PRINTS.push(...BWReadyLibrary.entries);

// ---------- Ender one-tap slicing with its own worker (does not disturb My files) ----------
const OT_PRINT = { worker: null, seq: 0, gcode: null, model: null, fileName: '', stats: null, stl: null, stlReady: false, stlModelId: null, cancelSlice: null, layers: null, previewBed: null };

function bwSetPrintStlButton(ready) {
  const btn = document.getElementById('enderTapStl');
  if (!btn) return;
  btn.disabled = !ready;
  btn.textContent = ready ? "Download this model's STL" : 'STL available after slicing finishes';
}

function bwSliceBuffer(buf, opt) {
  if (OT_PRINT.cancelSlice) OT_PRINT.cancelSlice();
  return new Promise((resolve, reject) => {
    const w = new Worker('stl-slicer-worker.js');
    OT_PRINT.worker = w;
    let done = false, timer;
    function finish(error, value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { w.terminate(); } catch (_) {}
      if (OT_PRINT.worker === w) { OT_PRINT.worker = null; OT_PRINT.cancelSlice = null; }
      if (error) reject(error); else resolve(value);
    }
    OT_PRINT.cancelSlice = () => finish(new Error('Replaced by a new selection'));
    timer = setTimeout(() => finish(new Error('Slicing took too long; choose a smaller model or import the STL into your slicer')), 120000);
    w.onerror = e => finish(new Error((e && e.message) || 'the slicer stopped'));
    w.onmessage = ev => {
      const m = ev.data || {};
      if (m.type === 'parsed') {
        if (m.outOfBounds) { finish(new Error('the model does not fit the selected printer bed')); return; }
        w.postMessage({ cmd: 'slice', opt });
      } else if (m.type === 'sliced') {
        if (!m.gcode || !m.previewLayers || !m.previewLayers.length) { finish(new Error('slicing produced no layers')); return; }
        finish(null, m);
      } else if (m.type === 'error') finish(new Error(m.message));
    };
    const copy = buf.slice(0);
    w.postMessage({ cmd: 'parse', buffer: copy, opt }, [copy]);
  });
}

function bwRenderReadyPrints() {
  const grid = document.getElementById('enderReadyGrid');
  if (!grid) return;
  grid.innerHTML = '';
  const query = (document.getElementById('enderReadySearch')?.value || '').trim().toLowerCase();
  BW_READY_PRINTS.filter(m => query.split(/\s+/).every(term => (m.name+' '+(m.category||'')+' '+m.desc).toLowerCase().includes(term))).forEach(m => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'photo-card' + (OT_PRINT.model === m ? ' active' : '');
    card.dataset.ready = m.id;
    card.setAttribute('aria-label', m.name + '. Tap to slice for the selected printer');
    card.innerHTML = bwThumbSvg(m) + '<div class="label">' + m.name + '</div><div class="tap-hint">Tap to slice</div><div class="settings-badge">PLA</div>';
    card.onclick = () => bwOnReadyPrintTap(m);
    grid.appendChild(card);
  });
}

function bwReadyDrawLayer(index) {
  const L=OT_PRINT.layers?.[Number(index)], cv=document.getElementById('enderTapCanvas');
  if (!L || !cv || !OT_PRINT.previewBed) return;
  const ctx=cv.getContext('2d'), {x,y}=OT_PRINT.previewBed, w=cv.width,h=cv.height;
  if (!ctx || !(x>0&&y>0)) return;
  ctx.clearRect(0,0,w,h); ctx.fillStyle='#101722';ctx.fillRect(0,0,w,h);
  const scale=Math.min((w-24)/x,(h-24)/y), left=(w-x*scale)/2, bottom=(h+y*scale)/2;
  ctx.strokeStyle='#667788';ctx.strokeRect(left,bottom-y*scale,x*scale,y*scale);
  for (const [key,color] of [['adhesion','#a9b0bb'],['support','#ad81ff'],['fill','#46d8b0'],['inner','#76a9ff'],['outer','#ffb05a']]) {
    const a=L[key]||[];ctx.strokeStyle=color;ctx.lineWidth=1.3;ctx.beginPath();
    for(let k=0;k+3<a.length;k+=4){ctx.moveTo(left+a[k]*scale,bottom-a[k+1]*scale);ctx.lineTo(left+a[k+2]*scale,bottom-a[k+3]*scale);}
    ctx.stroke();
  }
  document.getElementById('enderTapLayerLabel').textContent='Layer '+(Number(index)+1)+' of '+OT_PRINT.layers.length+' · Z '+L.z.toFixed(2)+' mm · full bed preview';
}
async function bwOnReadyPrintTap(m) {
  const seq = ++OT_PRINT.seq;
  if (OT_PRINT.cancelSlice) OT_PRINT.cancelSlice();
  OT_PRINT.model = m; OT_PRINT.gcode = null; OT_PRINT.layers=null; OT_PRINT.previewBed=null;
  const preview=document.getElementById('enderTapPreview'); if(preview) preview.style.display='none';
  OT_PRINT.stl = null; OT_PRINT.stlReady = false; OT_PRINT.stlModelId = null;
  bwSetPrintStlButton(false);
  bwRenderReadyPrints();
  const box = document.getElementById('enderTapResult');
  box.style.display = 'block';
  document.getElementById('enderTapTitle').textContent = m.name;
  document.getElementById('enderTapDesc').textContent = m.desc + ' Original Bedwright design.';
  document.getElementById('enderTapActions').style.display = 'none';
  document.getElementById('enderTapStats').innerHTML = '';
  const printer = (typeof bwPrinterProfile === 'function') ? bwPrinterProfile() : { name: 'printer', nozzleTemp: 200, bedTemp: 60 };
  bwSetStatus('enderTapStatus', 'Slicing "' + m.name + '" for ' + printer.name + '…', 'busy');
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  let stl;
  try { stl = m.build(); } catch (e) { bwSetStatus('enderTapStatus', 'Could not build this model: ' + e.message, 'err'); return; }
  // Bambu printers use their own machine-aware workflow; never offer the generic
  // one-tap G-code as a directly executable Bambu job.
  if (printer.firmware === 'bambu') {
    OT_PRINT.stl = stl; OT_PRINT.stlReady = true; OT_PRINT.stlModelId = m.id;
    bwSetPrintStlButton(true);
    bwSetStatus('enderTapStatus', 'Model ready. Download STL and open in Bambu Studio with your printer and material profile. Nothing was sent.', '');
    return;
  }
  const opt = (typeof bwSliceOpt === 'function')
    ? bwSliceOpt({ name: m.name, scalePct: 100, rotX: 0, rotY: 0, rotZ: 0, quality: 'standard', infill: 20, walls: 2, adhesion: 'skirt' })
    : { name: m.name, scalePct: 100, rotX: 0, rotY: 0, rotZ: 0, quality: 'standard', infill: 20, walls: 2, adhesion: 'skirt', nozzleTemp: 200, bedTemp: 60 };
  try {
    const res = await bwSliceBuffer(stl, opt);
    if (seq !== OT_PRINT.seq) return;
    OT_PRINT.gcode = res.gcode;
    OT_PRINT.stats = res.stats;
    OT_PRINT.layers=res.previewLayers;
    OT_PRINT.previewBed={x:opt.bedX||220,y:opt.bedY||220};
    const slider=document.getElementById('enderTapLayer');
    if(preview&&slider){preview.style.display='block';slider.max=String(res.previewLayers.length-1);slider.value='0';bwReadyDrawLayer(0);}

    OT_PRINT.fileName = (printer.id || 'printer') + '-' + m.id + '-standard.gcode';
    const s = res.stats;
    document.getElementById('enderTapStats').innerHTML =
      '<div class="stl-stat"><div class="v">' + formatDuration(s.timeSec) + '</div><div class="k">Est. time</div></div>' +
      '<div class="stl-stat"><div class="v">' + s.layers + '</div><div class="k">Layers</div></div>' +
      '<div class="stl-stat"><div class="v">' + s.filamentM + ' m · ' + s.filamentG + ' g</div><div class="k">PLA filament</div></div>';
    document.getElementById('enderTapActions').style.display = 'flex';
    bwSetStatus('enderTapStatus', 'Sliced "' + m.name + '". The .gcode is ready to save. ' + bwEnderStartNote(), '');
    OT_PRINT.stl = stl;
    OT_PRINT.stlReady = true;
    OT_PRINT.stlModelId = m.id;
    bwSetPrintStlButton(true);
  } catch (e) {
    if (seq !== OT_PRINT.seq) return;
    OT_PRINT.stl = stl; OT_PRINT.stlReady = true; OT_PRINT.stlModelId = m.id;
    bwSetPrintStlButton(true);
    bwSetStatus('enderTapStatus', 'Could not slice "' + m.name + '": ' + e.message + '. No G-code was prepared. Download STL to use your slicer.', 'err');
  }
}

function bwEnderStartNote() {
  return BW_IOS
    ? 'On iPhone, tap Download and choose "Save to Files". Copy it to the printer\'s memory card with a compatible card reader (Lightning or USB-C, depending on your iPhone), then start the print from the printer\'s screen.'
    : 'Copy the .gcode to the printer\'s memory card or send it with your usual host, then start the print on the printer. Bedwright cannot start the printer.';
}

let bwReadyUploading=false;
async function bwReadyUploadToHost() {
  if (bwReadyUploading || !OT_PRINT.gcode) return;
  const link=typeof BWPrintLink!=='undefined' && BWPrintLink.get();
  if (!link?.url) { bwToast('Set up the printer host in Photo to 3D → Print over Wi-Fi, or download the file.',true);return; }
  if (BWPrintLink.blocked(link)) { bwToast('This browser blocks the local HTTP connection. Download G-code, then open your printer dashboard.',true);return; }
  const printer=bwPrinterProfile();
  if (printer.firmware==='bambu' || (link.type==='moonraker'&&printer.firmware!=='klipper')) {bwToast('The selected printer profile does not match this host. Select the correct printer first.',true);return;}
  if(!confirm('Upload '+OT_PRINT.fileName+' to your configured '+link.type+' host for '+printer.name+'? Verify the profile and host first. This uploads only, without starting a print.')) return;
  const button=document.getElementById('enderTapUpload'); bwReadyUploading=true;button.disabled=true;
  try {
    await BWReadyLibrary.uploadPrepared(link,OT_PRINT.gcode,OT_PRINT.fileName);
    bwToast('Host accepted the file. Review it and start at the printer dashboard.');
  } catch(e) {bwToast(e.message+' Use Download if needed.',true);}
  finally {bwReadyUploading=false;button.disabled=false;}
}

async function bwEnderTapDownload() {
  if (!OT_PRINT.gcode) { bwToast('Tap a print design first.', true); return; }
  const how = await bwSaveFile(OT_PRINT.gcode, OT_PRINT.fileName);
  if (how === 'cancelled') return;
  bwToast(BW_IOS ? 'Choose "Save to Files" to keep ' + OT_PRINT.fileName + '.' : 'Downloaded ' + OT_PRINT.fileName + '. Copy it to the microSD card.');
}
async function bwEnderTapSave() {
  if (!OT_PRINT.gcode) { bwToast('Tap a print design first.', true); return; }
  try {
    const nm = OT_PRINT.model.name + ' (standard)';
    await mfPut({ id: mfId(), name: nm, fileName: OT_PRINT.fileName, kind: 'ender-gcode', machine: 'print', created: Date.now(), gcode: OT_PRINT.gcode, text: OT_PRINT.gcode, blob: null });
    await renderMyFiles();
    bwToast('Saved "' + nm + '" to My files.');
  } catch (e) { bwToast('Could not save: ' + e.message, true); }
}
async function bwEnderTapDownloadStl() {
  if (!OT_PRINT.stlReady || !OT_PRINT.stl || !OT_PRINT.model || OT_PRINT.stlModelId !== OT_PRINT.model.id) {
    bwToast('Wait until this model finishes slicing before downloading its STL.', true);
    return;
  }
  await bwSaveFile(new Blob([OT_PRINT.stl], { type: 'model/stl' }), 'bedwright-' + OT_PRINT.model.id + '.stl');
}

// Printables models: not bundled, so say so plainly.
function bwOnEnderModelTap(m) {
  const el = document.getElementById('enderSourceNote');
  if (el) el.textContent = 'STL source: ' + m.source + '. The files page lists ' + m.stl + '. Bedwright does not include this model\'s STL, so it was not sliced. Download the STL from the model page, then tap "Slice downloaded STL in Bedwright". ' +
    (BW_IOS ? 'After slicing, save the .gcode to Files and copy it to the memory card with a card reader; start the print on the printer screen.' : 'The sliced .gcode goes on the memory card, and the print is started on the printer screen.');
}

// Name keychain generator: keep its note accurate on iPhone.
(function fixNameNote() {
  if (!BW_IOS) return;
  const orig = makeEnderNameGcode;
  makeEnderNameGcode = function() {
    orig();
    const info = document.getElementById('enderGcodeInfo');
    if (info) info.textContent = info.textContent.replace('Copy it to the microSD card or send it with Octo4a.', 'Save it to Files, copy it to the memory card with a card reader, and start the print on the printer screen.');
  };
})();

bwDeviceSetup();
bwRenderReadyPrints();
document.getElementById('enderTapLayer')?.addEventListener('input',e=>bwReadyDrawLayer(e.target.value));
document.getElementById('enderReadySearch')?.addEventListener('input', bwRenderReadyPrints);
bwSetPrintStlButton(false);
