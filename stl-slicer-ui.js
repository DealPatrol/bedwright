/* Bedwright in-app STL / 3MF slicer UI + 3D Preview + Layer Preview */
'use strict';

function stlBed() {
  const p = (typeof bwPrinterProfile === 'function') ? bwPrinterProfile() : { bedX: 220, bedY: 220, bedZ: 250, name: 'printer' };
  return { x: p.bedX || 220, y: p.bedY || 220, z: p.bedZ || 250, name: p.name || 'printer' };
}

const STL_STATE = {
  worker: null,
  busy: false,
  verts: null,       // Float32Array of transformed vertices for 3D preview
  meta: null,        // { format, triCount, sizeX, sizeY, sizeZ, minX, maxX, minY, maxY, outOfBounds, overhangArea, overhangPct }
  rotX: 0,
  rotY: 0,
  rotZ: 0,
  scalePct: 100,
  yaw: 0.65,         // 3D preview orbit angles (radians)
  pitch: 0.55,
  slicedGcode: null,
  slicedStats: null,
  previewLayers: null,
  curLayer: 0,
  models: [],          // [{ id, name, sizeX, sizeY, sizeZ, ... }] on the bed
  selectedId: null,
  selectionEpoch: 0,
  arrangeOk: true,
  arrangeMessage: '',
  supportsTouched: false
};

function getStlWorker() {
  if (!STL_STATE.worker) {
    STL_STATE.worker = new Worker('stl-slicer-worker.js');
    STL_STATE.worker.onmessage = onStlWorkerMsg;
    STL_STATE.worker.onerror = (e) => {
      // A crashed worker (for example out of memory on a huge mesh) cannot be reused.
      try { STL_STATE.worker.terminate(); } catch (_) {}
      STL_STATE.worker = null;
      STL_STATE.busy = false;
      STL_STATE.pendingTransform = false;
      stlSetProgress(0, '', false);
      // A crash while reading counts too: the STL is usually too large, and opening it again starts a new slicer.
      const hadModel = !!STL_STATE.meta || !!STL_STATE.loading;
      STL_STATE.loading = false;
      STL_STATE.meta = null; STL_STATE.verts = null;
      const btn = document.getElementById('btnStlSlice');
      if (btn) { btn.disabled = true; btn.textContent = 'Slice for printer'; }
      const dims = document.getElementById('stlDims');
      if (dims) dims.textContent = 'The slicer stopped. Open the STL or 3MF again from My files.';
      stlShowError('The slicer stopped' + (e && e.message ? ' (' + e.message + ')' : '') + '. ' +
        (hadModel ? 'The model may be too large for this phone. Try a lower-detail STL, or close other tabs and try again.' : 'Reload the page and try again.'));
    };
  }
  return STL_STATE.worker;
}

function openEnderStlPicker() {
  const inp = document.getElementById('enderStlInput');
  if (inp) inp.click();
}

async function enderPickStl(ev) {
  setModeFiles();
  await mfPick(ev, 'ender');
}

function stlCurrentOpt() {
  const it = MF.current;
  const num = (id, def) => { const el = document.getElementById(id); const v = el ? parseFloat(el.value) : NaN; return isFinite(v) ? v : def; };
  const val = (id, def) => { const el = document.getElementById(id); return el ? el.value : def; };
  const base = {
    selectedModelId: STL_STATE.selectedId,
    selectionEpoch: STL_STATE.selectionEpoch,
    name: (document.getElementById('mfName')?.value || (it && it.name) || 'model').trim(),
    scalePct: Math.max(1, num('stlScale', 100)),
    rotX: STL_STATE.rotX,
    rotY: STL_STATE.rotY,
    rotZ: STL_STATE.rotZ,
    quality: val('stlQuality', 'standard'),
    infill: num('stlInfill', 20),
    walls: num('stlWalls', 2),
    adhesion: val('stlAdhesion', 'skirt'),
    nozzleTemp: num('stlNozzle', 200),
    bedTemp: num('stlBed', 60),
    supports: val('stlSupports', 'none'),
    supportAngle: Math.max(10, Math.min(85, num('stlSupportAngle', 50)))
  };
  return (typeof bwSliceOpt === 'function') ? bwSliceOpt(base) : base;
}

function stlClearResult() {
  STL_STATE.slicedGcode = null;
  STL_STATE.slicedStats = null;
  STL_STATE.previewLayers = null;
  const res = document.getElementById('stlResultWrap');
  if (res) res.style.display = 'none';
}

async function stlLoadItem(item) {
  stlClearResult();
  STL_STATE.rotX = 0; STL_STATE.rotY = 0; STL_STATE.rotZ = 0;
  STL_STATE.scalePct = 100;
  STL_STATE.yaw = 0.65; STL_STATE.pitch = 0.55;
  const scEl = document.getElementById('stlScale');
  if (scEl) scEl.value = '100';
  stlSetProgress(0, '', false);
  STL_STATE.meta = null; STL_STATE.verts = null; STL_STATE.loading = true; STL_STATE.pendingTransform = false;
  STL_STATE.models = []; STL_STATE.selectedId = null; STL_STATE.supportsTouched = false; STL_STATE.arrangeOk = true;
  stlRenderModelList();
  drawStl3dPreview();
  const dims = document.getElementById('stlDims');
  if (dims) dims.textContent = (item && item.kind === '3mf') ? 'Reading 3MF…' : 'Reading STL…';
  const warn = document.getElementById('stlWarn');
  if (warn) warn.style.display = 'none';
  const btn = document.getElementById('btnStlSlice');
  if (btn) { btn.disabled = true; btn.textContent = (item && item.kind === '3mf') ? 'Reading 3MF…' : 'Reading STL…'; }

  try {
    if (!item.blob) throw new Error('the file data is missing. Import the model again.');
    const buf = await item.blob.arrayBuffer();
    if (!buf.byteLength) throw new Error('the file is empty.');
    const w = getStlWorker();
    w.postMessage({ cmd: 'parse', buffer: buf, opt: stlCurrentOpt(), name: (item.name || item.fileName || 'model') }, [buf]);
  } catch (e) {
    STL_STATE.loading = false;
    if (btn) btn.textContent = 'Slice for printer';
    if (dims) dims.textContent = 'Could not read model: ' + e.message;
  }
}

function stlShowError(msg) {
  const warn = document.getElementById('stlWarn');
  if (!warn) return;
  warn.style.display = 'block';
  warn.className = 'stl-warn-box err';
  warn.textContent = msg;
  warn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function stlApplyTransform() {
  stlClearResult();
  if (!STL_STATE.meta || STL_STATE.busy) {
    // Still reading or slicing: remember the change and apply it as soon as the slicer is free,
    // so the preview never shows an older pose or scale than the next slice will use.
    if (STL_STATE.loading || STL_STATE.busy) STL_STATE.pendingTransform = true;
    return;
  }
  STL_STATE.pendingTransform = false;
  const w = getStlWorker();
  w.postMessage({ cmd: 'transform', opt: stlCurrentOpt() });
}

function stlFlushPendingTransform() {
  if (STL_STATE.pendingTransform && STL_STATE.meta && !STL_STATE.busy) stlApplyTransform();
}

function stlRotate(axis) {
  if (axis === 'x') STL_STATE.rotX = (STL_STATE.rotX + 90) % 360;
  if (axis === 'y') STL_STATE.rotY = (STL_STATE.rotY + 90) % 360;
  if (axis === 'z') STL_STATE.rotZ = (STL_STATE.rotZ + 90) % 360;
  stlApplyTransform();
}

function stlLayFlat() {
  STL_STATE.rotX = 0; STL_STATE.rotY = 0; STL_STATE.rotZ = 0;
  STL_STATE.yaw = 0.65; STL_STATE.pitch = 0.55;
  stlApplyTransform();
}

function stlScaleFactor(mult) {
  const el = document.getElementById('stlScale');
  const cur = Math.max(1, parseFloat(el.value) || 100);
  const next = Math.max(1, Math.min(50000, +(cur * mult).toFixed(2)));
  el.value = String(next);
  stlApplyTransform();
}

function stlRunSlice() {
  if (STL_STATE.busy || STL_STATE.loading) return;
  if (!STL_STATE.meta) { stlShowError('Import an STL or 3MF file first, then wait for the preview to load.'); return; }
  const opt = stlCurrentOpt();
  STL_STATE.busy = true;
  stlClearResult();
  const btn = document.getElementById('btnStlSlice');
  if (btn) { btn.disabled = true; btn.textContent = 'Slicing…'; }
  stlSetProgress(2, 'Starting slicer…', true);
  getStlWorker().postMessage({ cmd: 'slice', opt });
}

function stlSetProgress(pct, stage, show) {
  const wrap = document.getElementById('stlProgressWrap');
  if (!wrap) return;
  wrap.style.display = show ? 'block' : 'none';
  const fill = document.getElementById('stlProgressBar');
  const lbl = document.getElementById('stlProgressText');
  if (fill) fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
  if (lbl) lbl.textContent = stage ? (pct + '% — ' + stage) : '';
}

function onStlWorkerMsg(ev) {
  const m = ev.data || {};
  if (m.type === 'cleared') {
    STL_STATE.meta = null; STL_STATE.verts = null; STL_STATE.models = [];
    stlClearResult();
    stlRenderModelList();
    drawStl3dPreview();
    const dims = document.getElementById('stlDims');
    if (dims) dims.textContent = 'No model on the bed. Open an STL or 3MF from My files, or tap + Add model.';
    const btn = document.getElementById('btnStlSlice');
    if (btn) { btn.disabled = true; btn.textContent = 'Slice for printer'; }
    return;
  }
  if (m.type === 'parsed' || m.type === 'transformed') {
    STL_STATE.loading = false;
    STL_STATE.models = m.models || [];
    // An earlier queued layout must not steal a selection made since it was sent.
    const keepSelection = m.selectionEpoch != null && m.selectionEpoch < STL_STATE.selectionEpoch
      && STL_STATE.models.some(x => x.id === STL_STATE.selectedId);
    if (!keepSelection) STL_STATE.selectedId = m.selectedId;
    STL_STATE.arrangeOk = m.arrangeOk !== false;
    STL_STATE.arrangeMessage = m.arrangeMessage || '';
    stlSyncSelectedControls();
    stlAutoSupports(m);
    stlRenderModelList();
    const b = document.getElementById('btnStlSlice');
    if (b) b.textContent = 'Slice for printer';
    STL_STATE.verts = m.verts;
    STL_STATE.meta = m;
    stlRenderMeta();
    drawStl3dPreview();
    stlFlushPendingTransform();
  } else if (m.type === 'progress') {
    stlSetProgress(m.pct, m.stage, true);
  } else if (m.type === 'sliced') {
    STL_STATE.busy = false;
    const btn = document.getElementById('btnStlSlice');
    if (btn) { btn.disabled = false; btn.textContent = 'Slice again'; }
    stlSetProgress(100, 'Sliced!', false);
    if (!m.previewLayers || !m.previewLayers.length || !m.gcode) {
      stlShowError('Slicing finished but produced no layers. The model may be too thin or not a closed solid. Try a larger Scale % or another STL.');
      stlFlushPendingTransform();
      return;
    }
    STL_STATE.slicedGcode = m.gcode;
    STL_STATE.slicedStats = m.stats;
    STL_STATE.previewLayers = m.previewLayers;
    STL_STATE.curLayer = Math.min(m.previewLayers.length - 1, Math.floor(m.previewLayers.length / 2));
    if (MF.current && MF.current.kind === 'stl') {
      MF.current.slicedGcode = m.gcode;
    }
    stlRenderResults();
    stlFlushPendingTransform();
  } else if (m.type === 'error') {
    const wasLoading = STL_STATE.loading;
    STL_STATE.busy = false;
    STL_STATE.loading = false;
    const btn = document.getElementById('btnStlSlice');
    if (btn) { btn.textContent = 'Slice for printer'; btn.disabled = !STL_STATE.meta || !!STL_STATE.meta.outOfBounds; }
    stlSetProgress(0, '', false);
    if (wasLoading || !STL_STATE.meta) {
      const dims = document.getElementById('stlDims');
      if (dims) dims.textContent = 'Could not read this model.';
      stlShowError('Could not read this model: ' + m.message + ' Use a binary/ASCII .stl or a .3mf with mesh data, and make sure the download finished.');
    } else {
      stlShowError('Slicing failed: ' + m.message);
    }
    stlFlushPendingTransform();
  }
}

function stlRenderMeta() {
  const m = STL_STATE.meta;
  const dims = document.getElementById('stlDims');
  const warn = document.getElementById('stlWarn');
  const btn = document.getElementById('btnStlSlice');
  if (!m || !dims) return;

  const bed = stlBed();
  const badge = m.outOfBounds
    ? '<span class="stl-badge err">Exceeds ' + bed.x + '×' + bed.y + '×' + bed.z + '</span>'
    : '<span class="stl-badge ok">Fits ' + bed.name + ' bed</span>';
  dims.innerHTML =
    '<strong>' + m.sizeX.toFixed(1) + ' × ' + m.sizeY.toFixed(1) + ' × ' + m.sizeZ.toFixed(1) + ' mm</strong> ' +
    badge +
    '<div style="font-size:12px; color:var(--muted); margin-top:2px;">' +
    m.triCount.toLocaleString() + ' triangles' + (m.format ? ' (' + m.format.toUpperCase() + ')' : '') +
    ' · Auto-centered on ' + bed.x + '×' + bed.y + ' bed, Z = 0</div>';

  const warns = [];
  if (m.outOfBounds) {
    warns.push('Model exceeds the ' + bed.x + ' × ' + bed.y + ' × ' + bed.z + ' mm build volume. Reduce Scale % or tap ÷25.4 if exported in inches.');
  } else if (Math.max(m.sizeX, m.sizeY, m.sizeZ) < 5) {
    warns.push('Model looks very small (< 5 mm). If it was designed in inches, tap "×25.4 (in→mm)".');
  }
  if (m.triCount > 80000) {
    warns.push('Large mesh (' + m.triCount.toLocaleString() + ' triangles): slicing may take 15–45 seconds on a phone.');
  }
  const supMode = (document.getElementById('stlSupports') || {}).value || 'none';
  const supAngle = Math.round(parseFloat((document.getElementById('stlSupportAngle') || {}).value) || 50);
  if (m.overhangPct >= 3 && m.overhangArea >= 15) {
    if (supMode === 'none') {
      warns.push('Overhang notice: ~' + m.overhangPct.toFixed(0) + '% of surface (' + m.overhangArea.toFixed(0) + ' mm²) has steep overhangs (>' + supAngle + '°). Supports are set to None — choose "Touching build plate" under Supports, or rotate the model flat on the bed if possible.');
    } else {
      warns.push('Overhangs found (>' + supAngle + '°): supports (' + (supMode === 'buildplate' ? 'touching build plate' : 'everywhere') + ') will be added when you slice.');
    }
  }
  if (STL_STATE.models.length > 1 && !STL_STATE.arrangeOk) {
    warns.push(STL_STATE.arrangeMessage || 'The models do not fit on the bed. Remove a model or scale them down.');
  }

  if (warn) {
    if (warns.length) {
      warn.style.display = 'block';
      warn.className = 'stl-warn-box' + (m.outOfBounds ? ' err' : '');
      warn.textContent = warns.join(' ');
    } else {
      warn.style.display = 'none';
    }
  }
  if (btn) btn.disabled = !!m.outOfBounds;
  const am = document.getElementById('stlArrangeMsg');
  if (am) {
    if (STL_STATE.models.length > 1 && STL_STATE.arrangeMessage) {
      am.style.display = 'block';
      am.className = 'stl-arrange-msg' + (STL_STATE.arrangeOk ? '' : ' err');
      am.textContent = STL_STATE.arrangeMessage;
    } else {
      am.style.display = 'none';
    }
  }
}

function formatDuration(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return h + 'h ' + rm + 'm';
}

function stlRenderResults() {
  const wrap = document.getElementById('stlResultWrap');
  const statsEl = document.getElementById('stlStats');
  const slider = document.getElementById('stlLayerSlider');
  const s = STL_STATE.slicedStats;
  const layers = STL_STATE.previewLayers;
  if (!wrap || !s || !layers) return;

  // Validate generated G-code
  const chk = inspectGcode(STL_STATE.slicedGcode);
  const hasAbl = STL_STATE.slicedGcode.split('\n').some(l => /^\s*(G29|M420)(?!\d)/i.test(l.replace(/;.*$/, '')));
  const bed = stlBed();
  const inBounds = chk.minX >= -0.01 && chk.maxX <= bed.x + 0.01 && chk.minY >= -0.01 && chk.maxY <= bed.y + 0.01;
  const checkText = (inBounds && !hasAbl && !chk.bad.length)
    ? bed.x + '×' + bed.y + ' OK · No ABL'
    : 'Check bounds/G-code';

  statsEl.innerHTML =
    '<div class="stl-stat"><div class="v">' + formatDuration(s.timeSec) + '</div><div class="k">Est. time</div></div>' +
    '<div class="stl-stat"><div class="v">' + s.layers + '</div><div class="k">Layers</div></div>' +
    '<div class="stl-stat"><div class="v">' + s.filamentM + ' m · ' + s.filamentG + ' g</div><div class="k">PLA filament' + (s.supportFilamentM > 0 ? ' (supports ' + s.supportFilamentM + ' m · ' + s.supportFilamentG + ' g)' : '') + '</div></div>' +
    '<div class="stl-stat"><div class="v" style="color:' + (inBounds && !hasAbl ? '#34e39a' : '#ff5a6a') + ';">' + checkText + '</div><div class="k">' + s.lines.toLocaleString() + ' lines</div></div>';

  slider.min = '0';
  slider.max = String(Math.max(0, layers.length - 1));
  slider.value = String(STL_STATE.curLayer);

  wrap.style.display = 'block';
  drawStlLayerPreview(STL_STATE.curLayer);
  wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function stlStepLayer(delta) {
  const layers = STL_STATE.previewLayers;
  if (!layers || !layers.length) return;
  const next = Math.max(0, Math.min(layers.length - 1, STL_STATE.curLayer + delta));
  STL_STATE.curLayer = next;
  const sl = document.getElementById('stlLayerSlider');
  if (sl) sl.value = String(next);
  drawStlLayerPreview(next);
}

function stlOnLayerSlide(val) {
  const idx = parseInt(val, 10) || 0;
  STL_STATE.curLayer = idx;
  drawStlLayerPreview(idx);
}

function stlDownloadGcode() {
  if (!STL_STATE.slicedGcode) { (typeof bwToast === 'function' ? bwToast : mfMsg)('Slice the STL first.', true); return; }
  const it = MF.current;
  const rawName = (document.getElementById('mfName')?.value || (it && it.name) || 'ender-print').trim();
  const base = rawName.replace(/[^\w\- ]+/g, '').trim().replace(/ /g, '-') || 'ender-print';
  const q = document.getElementById('stlQuality')?.value || 'standard';
  bwDownload(STL_STATE.slicedGcode, base + '-' + q + '.gcode');
  if (typeof bwToast === 'function') bwToast('Downloaded ' + base + '-' + q + '.gcode. Copy it to the printer memory card or send it with your usual host.');
}

async function stlSaveGcodeToMyFiles() {
  if (!STL_STATE.slicedGcode) { (typeof bwToast === 'function' ? bwToast : mfMsg)('Slice the STL first.', true); return; }
  const it = MF.current;
  const rawName = (document.getElementById('mfName')?.value || (it && it.name) || 'ender-print').trim();
  const q = document.getElementById('stlQuality')?.value || 'standard';
  const saveName = rawName + ' (' + q + ')';
  const rec = {
    id: mfId(),
    name: saveName,
    fileName: saveName.replace(/[^\w\- ]+/g, '').replace(/ /g, '-') + '.gcode',
    kind: 'ender-gcode',
    machine: 'print',
    created: Date.now(),
    settings: stlCurrentOpt(),
    gcode: STL_STATE.slicedGcode,
    text: STL_STATE.slicedGcode,
    blob: null
  };
  try {
    await mfPut(rec);
    mfMsg('Saved "' + saveName + '" (.gcode) to My files.');
    if (typeof bwToast === 'function') bwToast('Saved "' + saveName + '" to My files.');
    await renderMyFiles();
  } catch (e) {
    mfMsg('Could not save G-code: ' + e.message);
  }
}

// ---------------- 3D Software Preview Canvas (Orbitable) ----------------

function drawStl3dPreview() {
  const cv = document.getElementById('stl3dCanvas');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0a0e17';
  ctx.fillRect(0, 0, W, H);

  const verts = STL_STATE.verts;
  const m = STL_STATE.meta;
  if (!verts || !m) return;

  const yaw = STL_STATE.yaw;
  const pitch = STL_STATE.pitch;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);

  // Camera centered on model midpoint (or bed center)
  const bed = stlBed();
  const cx0 = bed.x / 2, cy0 = bed.y / 2, cz0 = Math.min(m.sizeZ * 0.45, 80);
  // Auto-scale so both the model and bed context are clearly visible
  const span = Math.max(m.sizeX, m.sizeY, m.sizeZ, 40) * 1.65;
  const viewSpan = Math.min(280, Math.max(span, 60));
  const pxScale = Math.min(W, H) * 0.72 / viewSpan;

  const proj = (x, y, z) => {
    const dx = x - cx0, dy = y - cy0, dz = z - cz0;
    const x1 = dx * cy - dy * sy;
    const y1 = dx * sy + dy * cy;
    const y2 = y1 * sp + dz * cp;
    const z2 = y1 * cp - dz * sp; // depth (larger = closer)
    return [W / 2 + x1 * pxScale, H * 0.56 - y2 * pxScale, z2];
  };

  ctx.strokeStyle = 'rgba(148,170,210,0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const gridStep = bed.x > 280 || bed.y > 280 ? 25 : 20;
  for (let g = 0; g <= bed.x + 0.01; g += gridStep) {
    const a = proj(g, 0, 0), b = proj(g, bed.y, 0);
    ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
  }
  for (let g = 0; g <= bed.y + 0.01; g += gridStep) {
    const c = proj(0, g, 0), d = proj(bed.x, g, 0);
    ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]);
  }
  ctx.stroke();

  const b0 = proj(0, 0, 0), b1 = proj(bed.x, 0, 0), b2 = proj(bed.x, bed.y, 0), b3 = proj(0, bed.y, 0);
  ctx.strokeStyle = m.outOfBounds ? '#ff5a6a' : '#22e4ff';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(b0[0], b0[1]); ctx.lineTo(b1[0], b1[1]); ctx.lineTo(b2[0], b2[1]); ctx.lineTo(b3[0], b3[1]); ctx.closePath();
  ctx.stroke();

  const fr = proj(bed.x / 2, -10, 0);
  ctx.fillStyle = '#95a1b6';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('FRONT (' + bed.x + ' mm)', fr[0], fr[1]);
  ctx.textAlign = 'left';

  // Collect triangles (subsample cleanly if very high poly so phone stays snappy)
  const triCount = verts.length / 9;
  const step = triCount > 6000 ? Math.ceil(triCount / 6000) : 1;
  const drawList = [];
  // Light vector
  const lx = 0.45, ly = -0.55, lz = 0.70;

  for (let t = 0; t < triCount; t += step) {
    const o = t * 9;
    const ax = verts[o],     ay = verts[o + 1], az = verts[o + 2];
    const bx = verts[o + 3], by = verts[o + 4], bz = verts[o + 5];
    const cx = verts[o + 6], cy2 = verts[o + 7], cz = verts[o + 8];
    const pa = proj(ax, ay, az);
    const pb = proj(bx, by, bz);
    const pc = proj(cx, cy2, cz);

    // 2D screen cross product for backface culling
    const cross2d = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (cross2d > 0) continue;

    // 3D normal for Lambert shading
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy2 - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const mag = Math.hypot(nx, ny, nz) || 1;
    const ndl = Math.max(0, (nx * lx + ny * ly + nz * lz) / mag);
    const light = Math.round(34 + ndl * 34); // lightness 34%..68%
    const depth = (pa[2] + pb[2] + pc[2]) / 3;
    drawList.push({ pa, pb, pc, depth, light });
  }

  // Painter's algorithm (back to front)
  drawList.sort((a, b) => a.depth - b.depth);
  const hue = m.outOfBounds ? 355 : 186;
  const sat = m.outOfBounds ? 80 : 78;
  for (let i = 0; i < drawList.length; i++) {
    const d = drawList[i];
    ctx.fillStyle = 'hsl(' + hue + ',' + sat + '%,' + d.light + '%)';
    ctx.beginPath();
    ctx.moveTo(d.pa[0], d.pa[1]);
    ctx.lineTo(d.pb[0], d.pb[1]);
    ctx.lineTo(d.pc[0], d.pc[1]);
    ctx.closePath();
    ctx.fill();
  }
}

// Orbit drag handler for 3D canvas
(function initStl3dOrbit() {
  let dragging = false, lastX = 0, lastY = 0;
  document.addEventListener('pointerdown', (e) => {
    if (e.target && e.target.id === 'stl3dCanvas') {
      dragging = true; lastX = e.clientX; lastY = e.clientY;
      try { e.target.setPointerCapture(e.pointerId); } catch (_) {}
    }
  });
  document.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    STL_STATE.yaw += dx * 0.012;
    STL_STATE.pitch = Math.max(0.08, Math.min(1.45, STL_STATE.pitch + dy * 0.012));
    drawStl3dPreview();
  });
  document.addEventListener('pointerup', () => { dragging = false; });
  document.addEventListener('pointercancel', () => { dragging = false; });
})();

// ---------------- 2D Layer-by-Layer Toolpath Preview ----------------

function drawStlLayerPreview(layerIdx) {
  const cv = document.getElementById('stlLayerCanvas');
  const lbl = document.getElementById('stlLayerLabel');
  const layers = STL_STATE.previewLayers;
  if (!cv || !layers || !layers[layerIdx]) return;

  const L = layers[layerIdx];
  if (lbl) lbl.textContent = 'Layer ' + (layerIdx + 1) + ' / ' + layers.length + ' · Z = ' + L.z.toFixed(2) + ' mm';

  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#070a12';
  ctx.fillRect(0, 0, W, H);

  // Compute bounding box from model meta + margin so preview fills canvas cleanly
  const m = STL_STATE.meta;
  const pad = 8;
  const bed = stlBed();
  const minX = m ? Math.max(0, m.minX - pad) : 0;
  const maxX = m ? Math.min(bed.x, m.maxX + pad) : bed.x;
  const minY = m ? Math.max(0, m.minY - pad) : 0;
  const maxY = m ? Math.min(bed.y, m.maxY + pad) : bed.y;
  const span = Math.max(maxX - minX, maxY - minY, 10);
  const sc = (Math.min(W, H) - 24) / span;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const tx = x => W / 2 + (x - cx) * sc;
  const ty = y => H / 2 - (y - cy) * sc;

  // 10 mm bed grid
  ctx.strokeStyle = 'rgba(148,170,210,0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let g = Math.floor(minX / 10) * 10; g <= maxX; g += 10) {
    ctx.moveTo(tx(g), 0); ctx.lineTo(tx(g), H);
  }
  for (let g = Math.floor(minY / 10) * 10; g <= maxY; g += 10) {
    ctx.moveTo(0, ty(g)); ctx.lineTo(W, ty(g));
  }
  ctx.stroke();

  const drawSegs = (arr, color, width) => {
    if (!arr || !arr.length) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < arr.length; i += 4) {
      ctx.moveTo(tx(arr[i]), ty(arr[i + 1]));
      ctx.lineTo(tx(arr[i + 2]), ty(arr[i + 3]));
    }
    ctx.stroke();
  };

  drawSegs(L.adhesion, '#7d889c', 1.4);
  drawSegs(L.support, '#c26bff', 1.3);
  drawSegs(L.fill, '#3dffc2', 1.3);
  drawSegs(L.inner, '#5b8cff', 1.6);
  drawSegs(L.outer, '#ff8a3d', 2.0);
}

// ---------------- Supports + multiple models on the bed ----------------

function stlHasOverhangs(m) {
  return !!m && m.overhangPct >= 3 && m.overhangArea >= 15;
}

function stlAutoSupports(m) {
  // Default: Touching build plate when overhangs are found, otherwise None, until the user picks.
  if (STL_STATE.supportsTouched) return;
  const sel = document.getElementById('stlSupports');
  if (sel) sel.value = stlHasOverhangs(m) ? 'buildplate' : 'none';
}

function stlSupportChanged() {
  STL_STATE.supportsTouched = true;
  stlClearResult();
  if (STL_STATE.meta) stlRenderMeta();
}

function stlSyncSelectedControls() {
  const sel = (STL_STATE.models || []).find(x => x.id === STL_STATE.selectedId);
  if (sel) {
    STL_STATE.rotX = sel.rotX || 0;
    STL_STATE.rotY = sel.rotY || 0;
    STL_STATE.rotZ = sel.rotZ || 0;
  }
  const el = document.getElementById('stlScale');
  if (sel && el && STL_STATE.models.length > 1) el.value = String(+(+sel.scalePct || 100).toFixed(2));
}

function stlRenderModelList() {
  const list = document.getElementById('stlModelList');
  if (!list) return;
  const models = STL_STATE.models || [];
  list.innerHTML = '';
  models.forEach((m, i) => {
    const row = document.createElement('div');
    row.className = 'stl-model-row';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'stl-model-pick' + (m.id === STL_STATE.selectedId ? ' active' : '');
    pick.setAttribute('aria-pressed', m.id === STL_STATE.selectedId ? 'true' : 'false');
    const nm = String(m.name || 'model').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    pick.innerHTML = (i + 1) + '. ' + nm + '<small>' + m.sizeX.toFixed(1) + ' × ' + m.sizeY.toFixed(1) + ' × ' + m.sizeZ.toFixed(1) + ' mm' +
      (models.length > 1 && m.id === STL_STATE.selectedId ? ' · selected (scale and rotate apply here)' : '') + '</small>';
    pick.onclick = () => stlSelectModel(m.id);
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'stl-model-remove';
    rm.textContent = 'Remove';
    rm.setAttribute('aria-label', 'Remove ' + (m.name || 'model'));
    rm.onclick = () => stlRemoveModel(m.id);
    row.appendChild(pick);
    row.appendChild(rm);
    list.appendChild(row);
  });
  const multi = models.length > 1;
  const arr = document.getElementById('btnStlArrange');
  if (arr) arr.disabled = !multi;
}

function stlSelectModel(id) {
  if (STL_STATE.busy || STL_STATE.loading || id === STL_STATE.selectedId || !STL_STATE.models.some(m=>m.id===id)) return;
  STL_STATE.selectedId = id;
  STL_STATE.selectionEpoch++;
  // Selection is immediate in the UI; synchronize the worker without a stale layout response.
  getStlWorker().postMessage({cmd:'select',id,silent:true});
  stlSyncSelectedControls();
  stlRenderModelList();
}

function stlPickAddModel() {
  const inp = document.getElementById('stlAddInput');
  if (inp) inp.click();
}

async function stlAddFiles(ev) {
  const files = Array.from((ev.target && ev.target.files) || []);
  if (ev.target) ev.target.value = '';
  if (!files.length) return;
  if (STL_STATE.busy) { stlShowError('Wait for slicing to finish, then add the model.'); return; }
  stlClearResult();
  const w = getStlWorker();
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      if (!buf.byteLength) throw new Error(f.name + ' is empty.');
      const is3mf = /\.3mf$/i.test(f.name);
      STL_STATE.loading = true;
      const dims = document.getElementById('stlDims');
      if (dims && !STL_STATE.meta) dims.textContent = is3mf ? 'Reading 3MF…' : 'Reading STL…';
      w.postMessage({ cmd: STL_STATE.meta || STL_STATE.models.length ? 'add' : 'parse', buffer: buf, opt: stlCurrentOpt(), name: f.name.replace(/\.(stl|3mf)$/i, '') }, [buf]);
      // Wait for the worker to finish this file before sending the next one.
      await stlWaitForWorker();
    } catch (e) {
      stlShowError('Could not add ' + f.name + ': ' + e.message);
    }
  }
}

function stlWaitForWorker() {
  return new Promise(resolve => {
    const w = getStlWorker();
    const prev = w.onmessage;
    const t = setTimeout(() => { w.onmessage = prev; resolve(); }, 60000);
    w.onmessage = (ev) => {
      prev(ev);
      const ty = ev.data && ev.data.type;
      if (ty === 'parsed' || ty === 'transformed' || ty === 'error' || ty === 'cleared') {
        clearTimeout(t);
        w.onmessage = prev;
        resolve();
      }
    };
  });
}

function stlSendModelCmd(msg) {
  if (!STL_STATE.meta) { stlShowError('Open an STL or 3MF first.'); return; }
  if (STL_STATE.busy || STL_STATE.loading) { stlShowError('Wait for the slicer to finish, then try again.'); return; }
  stlClearResult();
  getStlWorker().postMessage(Object.assign({ opt: stlCurrentOpt() }, msg));
}

function stlDuplicateModel() {
  const el = document.getElementById('stlCopyCount');
  const count = Math.max(1, Math.min(30, Math.round(parseFloat(el && el.value) || 1)));
  stlSendModelCmd({ cmd: 'duplicate', id: STL_STATE.selectedId, count });
}

function stlArrangeModels() {
  stlSendModelCmd({ cmd: 'arrange' });
}

function stlRemoveModel(id) {
  stlSendModelCmd({ cmd: 'remove', id });
}
