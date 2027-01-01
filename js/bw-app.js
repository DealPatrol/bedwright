/* Bedwright Phase 1 UI: machine pickers, materials, test grid, export, trace and cleanup. */
'use strict';

function bwLaserProfile() {
  return (window.BWProfiles && BWProfiles.currentLaser()) || { id: 'acmer-s1', name: 'Acmer S1', workX: 130, workY: 130, sMax: 1000, laserMode: 'M4', wattage: 6, wattageTier: '5W', exportOnly: false, baud: 115200 };
}
function bwPrinterProfile() {
  return (window.BWProfiles && BWProfiles.currentPrinter()) || { id: 'ender-3', name: 'Creality Ender 3', bedX: 220, bedY: 220, bedZ: 250, nozzle: 0.4, filament: 1.75, nozzleTemp: 200, bedTemp: 60, retract: 5, retractSpeed: 45, firmware: 'marlin' };
}
function bwLaserArea() { const p = bwLaserProfile(); return { x: p.workX, y: p.workY }; }
function bwLaserSMax() { return bwLaserProfile().sMax || 1000; }
function bwLaserMode() { return bwLaserProfile().laserMode === 'M3' ? 'M3' : 'M4'; }
function bwLaserExportOnly() { return !!bwLaserProfile().exportOnly; }
function bwSliceOpt(base) {
  const p = bwPrinterProfile();
  const o = Object.assign({}, base || {});
  o.bedX = p.bedX; o.bedY = p.bedY; o.bedZ = p.bedZ;
  o.nozzle = p.nozzle; o.filament = p.filament;
  o.retract = p.retract; o.retractSpeed = p.retractSpeed;
  o.printerName = p.name; o.firmware = p.firmware;
  if (o.nozzleTemp == null) o.nozzleTemp = p.nozzleTemp;
  if (o.bedTemp == null) o.bedTemp = p.bedTemp;
  if (window.BWProfiles) {
    const heated = Object.assign({}, p, { nozzleTemp: o.nozzleTemp, bedTemp: o.bedTemp });
    o.startGcode = BWProfiles.printerStartGcode(heated);
    o.endGcode = BWProfiles.printerEndGcode(heated);
  }
  return o;
}

const BW_MAT = { applied: false, power: null, speed: null, passes: 1 };
function bwLaserJobSettings(d) {
  if (!BW_MAT.applied) return { power: d.power, speed: d.speed, passes: 1 };
  return {
    power: BW_MAT.power != null ? BW_MAT.power : d.power,
    speed: BW_MAT.speed != null ? BW_MAT.speed : d.speed,
    passes: BW_MAT.passes || 1
  };
}
function bwRefreshPreparedLaser() {
  if (typeof selectedLaser === 'undefined' || !selectedLaser) return;
  if (typeof bwLaserPrepare === 'function' && typeof OT_LASER !== 'undefined' && (OT_LASER.gcode || selectedLaser)) {
    try { bwLaserPrepare('profile'); } catch (_) {}
  } else if (typeof refreshLaserPreview === 'function') refreshLaserPreview();
}
function bwInvalidatePrintResults() {
  if (typeof OT_PRINT !== 'undefined') {
    OT_PRINT.gcode = null;
    OT_PRINT.stlReady = false;
    if (typeof bwSetPrintStlButton === 'function') bwSetPrintStlButton(false);
    const actions = document.getElementById('enderTapActions');
    if (actions) actions.style.display = 'none';
    if (OT_PRINT.model && typeof bwOnReadyPrintTap === 'function') bwOnReadyPrintTap(OT_PRINT.model);
  }
  if (typeof STL_STATE !== 'undefined' && STL_STATE.meta && typeof stlApplyTransform === 'function') stlApplyTransform();
  // The Make tab's ready-to-print file is for one printer; rebuild it for the new one.
  if (typeof BW_GEN !== 'undefined' && BW_GEN.id && BW_GEN.result && typeof bwGenRebuild === 'function') bwGenRebuild();
}

function bwFillSelect(sel, profiles, currentId) {
  if (!sel) return;
  sel.innerHTML = '';
  (profiles || []).forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === currentId) opt.selected = true;
    sel.appendChild(opt);
  });
}

function bwRenderLaserProfile() {
  const p = bwLaserProfile();
  if (typeof LASER_S1_AREA !== 'undefined') LASER_S1_AREA = Math.min(p.workX, p.workY);
  const specs = document.getElementById('laserProfileSpecs');
  if (specs) {
    specs.innerHTML =
      '<li><span>Work area</span><span>' + p.workX + ' × ' + p.workY + ' mm</span></li>' +
      '<li><span>Wattage</span><span>' + p.wattage + ' W (' + p.wattageTier + ' presets)</span></li>' +
      '<li><span>Controller</span><span>' + (p.controller || 'grbl') + '</span></li>' +
      '<li><span>Laser mode</span><span>' + p.laserMode + ' · S0–' + p.sMax + '</span></li>' +
      '<li><span>USB send</span><span>' + (p.exportOnly ? 'Export only' : 'GRBL over USB') + '</span></li>';
  }
  const note = document.getElementById('laserProfileNote');
  if (note) note.textContent = p.notes || '';
  const custom = document.getElementById('laserCustomFields');
  if (custom) {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set('laserCustomX', p.workX); set('laserCustomY', p.workY); set('laserCustomW', p.wattage);
    set('laserCustomS', p.sMax); set('laserCustomMode', p.laserMode);
  }
  bwSyncLaserUsbControls();
  const vecW = document.getElementById('mfVecWidth'); if (vecW) vecW.max = String(p.workX);
  const rasW = document.getElementById('mfRasWidth'); if (rasW) rasW.max = String(p.workX);
  const workNote = document.getElementById('laserWorkNote');
  if (workNote) workNote.textContent = 'Outputs GRBL paths for the selected laser. Test on scrap. Work area ' + p.workX + ' × ' + p.workY + ' mm. Origin bottom-left. Transfer .gcode, SVG or DXF to LaserGRBL, LightBurn or RDWorks.';
}

function bwRenderPrinterProfile() {
  const p = bwPrinterProfile();
  const title = document.getElementById('printerProfileTitle');
  if (title) title.textContent = p.name;
  const specs = document.getElementById('printerProfileSpecs');
  if (specs) {
    specs.innerHTML =
      '<li><span>Bed size</span><span>' + p.bedX + ' × ' + p.bedY + ' × ' + p.bedZ + ' mm</span></li>' +
      '<li><span>Nozzle</span><span>' + p.nozzle + ' mm</span></li>' +
      '<li><span>Filament</span><span>PLA, ' + p.filament + ' mm</span></li>' +
      '<li><span>Firmware</span><span>' + p.firmware + '</span></li>' +
      '<li><span>Defaults</span><span>' + p.nozzleTemp + ' °C nozzle / ' + p.bedTemp + ' °C bed</span></li>';
  }
  const note = document.getElementById('printerProfileNote');
  if (note) note.textContent = p.notes || '';
  const setTemp = (id, v) => { const el = document.getElementById(id); if (el && el.dataset.touched !== '1') el.value = v; };
  setTemp('stlNozzle', p.nozzleTemp); setTemp('stlBed', p.bedTemp);
  const cap = document.getElementById('stlBedCaption');
  if (cap) cap.textContent = 'Drag to rotate preview · ' + p.bedX + ' × ' + p.bedY + ' mm bed';
  const sliceBtn = document.getElementById('btnStlSlice');
  if (sliceBtn && !sliceBtn.disabled) sliceBtn.textContent = 'Slice for ' + p.name;
  bwRefreshPrinterJobCard();
  const custom = document.getElementById('printerCustomFields');
  if (custom) {
    const put = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    put('printerCustomX', p.bedX); put('printerCustomY', p.bedY); put('printerCustomZ', p.bedZ);
    put('printerCustomNozzle', p.nozzle); put('printerCustomFw', p.firmware);
  }
}

function bwSyncLaserUsbControls() {
  const exportOnly = bwLaserExportOnly();
  const ios = typeof BW_IOS !== 'undefined' && BW_IOS;
  const locked = exportOnly || ios;
  ['laserSend', 'mfLaserSend'].forEach(id => {
    const send = document.getElementById(id);
    if (!send) return;
    send.style.opacity = locked ? '0.55' : '1';
    if (locked) send.querySelectorAll('button').forEach(b => { b.disabled = true; });
  });
  if (locked) return;
  const connect = document.getElementById('btnLaserConnect');
  const connect2 = document.getElementById('btnLaserConnect2');
  if (connect) connect.disabled = false;
  if (connect2) connect2.disabled = false;
  if (typeof laserButtons === 'function') laserButtons();
  ['Frame', 'Start', 'Hold', 'Resume', 'Stop'].forEach(k => {
    const a = document.getElementById('btnLaser' + k), b = document.getElementById('btnLaser' + k + '2');
    if (a && b) b.disabled = a.disabled;
  });
}

function bwRefreshPrinterJobCard() {
  if (typeof selectedEnder === 'undefined' || !selectedEnder || typeof enderRows !== 'function') return;
  const card = document.getElementById('enderJobCard');
  if (!card) return;
  card.innerHTML = enderRows(selectedEnder).map(r => '<li><span>' + r[0] + '</span><span>' + r[1] + '</span></li>').join('');
}

function bwLookupMaterialPreset() {
  const mat = document.getElementById('matSelect');
  const op = document.getElementById('matOp');
  if (!mat || !op || !window.BWProfiles) return null;
  return BWProfiles.lookupPreset(mat.value, bwLaserProfile().wattageTier, op.value);
}

function bwShowMaterialPreset() {
  const out = document.getElementById('matPresetOut');
  const preset = bwLookupMaterialPreset();
  if (!preset) { if (out) out.textContent = 'No preset for this combination.'; return null; }
  if (out) {
    out.textContent = preset.power + '% power · ' + preset.speed + ' mm/min · ' + preset.passes + ' pass' + (preset.passes === 1 ? '' : 'es') +
      (preset.source === 'saved' ? ' (your saved preset)' : ' (library starting point)') +
      '. Test on scrap first.' + (BW_MAT.applied ? ' Applied to the selected design.' : ' Designs keep their own settings until you apply this preset.');
  }
  return preset;
}

function bwRefreshMaterialForLaser() {
  bwShowMaterialPreset();
  if (BW_MAT.applied) bwApplyMaterialPreset();
}

function bwApplyMaterialPreset() {
  const preset = bwShowMaterialPreset();
  if (!preset) return;
  BW_MAT.applied = true;
  BW_MAT.power = preset.power;
  BW_MAT.speed = preset.speed;
  BW_MAT.passes = preset.passes || 1;
  bwShowMaterialPreset();
  if (typeof selectedLaser !== 'undefined' && selectedLaser) {
    const bar = document.getElementById('laserSettings');
    if (bar) {
      bar.innerHTML = '<div><div class="val">' + preset.power + '%</div><div class="lbl">Power</div></div>' +
        '<div><div class="val">' + preset.speed + '</div><div class="lbl">Speed</div></div>' +
        '<div><div class="val">' + preset.passes + '</div><div class="lbl">Pass</div></div>';
    }
    bwRefreshPreparedLaser();
  }
  const vp = document.getElementById('mfVecPower'); if (vp) vp.value = preset.power;
  const vs = document.getElementById('mfVecSpeed'); if (vs) vs.value = preset.speed;
  const vpass = document.getElementById('mfVecPasses'); if (vpass) vpass.value = preset.passes || 1;
  const rp = document.getElementById('mfRasPower'); if (rp) rp.value = preset.power;
  const rs = document.getElementById('mfRasSpeed'); if (rs) rs.value = preset.speed;
}

function bwSaveMaterialPreset() {
  if (!window.BWProfiles) return;
  const mat = document.getElementById('matSelect').value;
  const op = document.getElementById('matOp').value;
  const laser = bwLaserProfile();
  const current = BWProfiles.lookupPreset(mat, laser.wattageTier, op) || { power: 50, speed: 3000, passes: 1 };
  const power = parseFloat(prompt('Power % for this material', current.power));
  if (!isFinite(power)) return;
  const speed = parseFloat(prompt('Speed mm/min', current.speed));
  if (!isFinite(speed)) return;
  const passes = parseFloat(prompt('Passes', current.passes));
  BWProfiles.saveUserPreset({ material: mat, tier: laser.wattageTier, op, power, speed, passes: isFinite(passes) ? passes : 1 });
  bwApplyMaterialPreset();
  if (typeof bwToast === 'function') bwToast('Saved your verified preset on this device.');
}

function bwMakeTestGrid() {
  if (!window.BWTestGrid) return;
  const laser = bwLaserProfile();
  const grid = BWTestGrid.buildTestGrid(laser);
  window.BW_TESTGRID = grid;
  const status = document.getElementById('testGridStatus');
  if (status) status.textContent = 'Test grid ready for ' + laser.name + ' (' + laser.wattage + ' W, ' + laser.workX + ' × ' + laser.workY + ' mm). Test on scrap.';
  const box = document.getElementById('testGridActions');
  if (box) box.style.display = 'flex';
  const cv = document.getElementById('testGridPreview');
  if (cv && typeof drawGcodePreview === 'function') drawGcodePreview(grid.gcode, cv, 'laser');
}

async function bwDownloadTestGrid(kind) {
  const grid = window.BW_TESTGRID;
  if (!grid) { if (typeof bwToast === 'function') bwToast('Make a test grid first.', true); return; }
  if (kind === 'svg' && window.BWExport) {
    await bwSaveFile(BWExport.pathsToSvg(grid.paths, { name: 'Material test grid', widthMm: grid.widthMm, heightMm: grid.heightMm, margin: 0 }), 'bedwright-test-grid.svg');
  } else if (kind === 'dxf' && window.BWExport) {
    await bwSaveFile(BWExport.pathsToDxf(grid.paths), 'bedwright-test-grid.dxf');
  } else {
    await bwSaveFile(grid.gcode, 'bedwright-test-grid.gcode');
  }
}

function bwCurrentLaserPaths() {
  if (typeof selectedLaser === 'undefined' || !selectedLaser) return null;
  const text = (document.getElementById('laserText') && document.getElementById('laserText').value.trim()) || '';
  const g = generatePaths(selectedLaser, text);
  if (typeof OT_LASER !== 'undefined') OT_LASER.gcode = g;
  return { gcode: g, paths: (window.BWExport ? BWExport.gcodeToExportPaths(g) : []), name: selectedLaser.name };
}

async function bwExportLaser(kind) {
  const cur = bwCurrentLaserPaths();
  if (!cur) { if (typeof bwToast === 'function') bwToast('Tap a design first.', true); return; }
  const base = 'bedwright-' + cur.name.toLowerCase().replace(/ /g, '-');
  if (kind === 'svg') await bwSaveFile(BWExport.pathsToSvg(cur.paths, { name: cur.name }), base + '.svg');
  else if (kind === 'dxf') await bwSaveFile(BWExport.pathsToDxf(cur.paths), base + '.dxf');
  else await bwSaveFile(cur.gcode, base + '.gcode');
}

async function bwExportMyFile(kind) {
  const it = typeof MF !== 'undefined' ? MF.current : null;
  if (!it || !it.gcode) { if (typeof mfMsg === 'function') mfMsg('Nothing to export yet.'); return; }
  if (it.machine !== 'laser') { if (typeof mfMsg === 'function') mfMsg('SVG and DXF export are for laser files.'); return; }
  const paths = BWExport.gcodeToExportPaths(it.gcode);
  const base = (it.name || 'design').replace(/[^\w\- ]+/g, '').trim().replace(/ /g, '-') || 'design';
  if (kind === 'svg') await bwSaveFile(BWExport.pathsToSvg(paths, { name: it.name }), base + '.svg');
  else await bwSaveFile(BWExport.pathsToDxf(paths), base + '.dxf');
}

const BW_TRACE = { img: null, cleaned: null };

async function bwLoadTraceFile(ev) {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    BW_TRACE.img = await loadImageFile(file);
    BW_TRACE.cleaned = null;
    bwRunCleanup(false);
    bwRunTrace();
  } catch (e) {
    const st = document.getElementById('traceStatus');
    if (st) st.textContent = e.message;
  }
}

function bwDrawImageToCanvas(img, canvas, maxSide) {
  const scale = Math.min(1, (maxSide || 640) / Math.max(img.naturalWidth, img.naturalHeight));
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return ctx;
}

function bwRunCleanup(updateTrace) {
  if (!BW_TRACE.img || !window.BWTrace) return;
  const src = document.getElementById('traceSource');
  const dst = document.getElementById('traceClean');
  if (!src || !dst) return;
  const ctx = bwDrawImageToCanvas(BW_TRACE.img, src, 520);
  const img = ctx.getImageData(0, 0, src.width, src.height);
  const tol = parseFloat(document.getElementById('bgTolerance').value) || 42;
  const contrast = parseFloat(document.getElementById('bgContrast').value) || 1;
  const cut = document.getElementById('bgThreshold').value;
  const cleaned = BWTrace.removeBackground(img.data, src.width, src.height, {
    tolerance: tol,
    contrast: contrast,
    threshold: cut === '' ? null : parseFloat(cut)
  });
  dst.width = src.width; dst.height = src.height;
  const out = dst.getContext('2d').createImageData(src.width, src.height);
  out.data.set(cleaned.data);
  dst.getContext('2d').putImageData(out, 0, 0);
  BW_TRACE.cleaned = { canvas: dst, w: src.width, h: src.height, data: cleaned.data };
  if (updateTrace !== false) bwRunTrace();
}

function bwRunTrace() {
  if (!window.BWTrace) return;
  const canvas = (BW_TRACE.cleaned && BW_TRACE.cleaned.canvas) || document.getElementById('traceSource');
  if (!canvas || !canvas.width) return;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const gray = BWTrace.imageToGray(img.data, canvas.width, canvas.height);
  // treat transparent pixels as white so removed backgrounds do not become cuts
  if (BW_TRACE.cleaned) {
    for (let i = 0; i < canvas.width * canvas.height; i++) {
      if (BW_TRACE.cleaned.data[i * 4 + 3] < 16) gray[i] = 255;
    }
  }
  const threshold = parseFloat(document.getElementById('traceThreshold').value) || 128;
  const smoothingRaw = parseFloat(document.getElementById('traceSmooth').value);
  const smoothing = isFinite(smoothingRaw) ? smoothingRaw : 1;
  const outline = document.getElementById('traceOutline').value === 'outline';
  const widthMm = parseFloat(document.getElementById('traceWidth').value) || 60;
  const pxPerMm = canvas.width / widthMm;
  const traced = BWTrace.traceBitmap(gray, canvas.width, canvas.height, { threshold, smoothing, outline, pxPerMm, invert: document.getElementById('traceInvert').checked });
  window.BW_TRACE_RESULT = traced;
  const preview = document.getElementById('tracePreview');
  if (preview) {
    preview.width = canvas.width; preview.height = canvas.height;
    const pctx = preview.getContext('2d');
    pctx.fillStyle = '#070a12'; pctx.fillRect(0, 0, preview.width, preview.height);
    pctx.strokeStyle = outline ? '#ff5a6a' : '#22e4ff';
    pctx.lineWidth = 1.2;
    traced.paths.forEach(p => {
      pctx.beginPath();
      p.pts.forEach((q, i) => {
        const x = q[0] * pxPerMm, y = canvas.height - q[1] * pxPerMm;
        if (i === 0) pctx.moveTo(x, y); else pctx.lineTo(x, y);
      });
      if (p.closed) pctx.closePath();
      pctx.stroke();
    });
  }
  const st = document.getElementById('traceStatus');
  if (st) st.textContent = traced.paths.length ? (traced.paths.length + ' path' + (traced.paths.length === 1 ? '' : 's') + ' traced. Download SVG or make laser G-code.') : 'No outlines found. Adjust threshold or cleanup.';
}

async function bwDownloadTrace(kind) {
  const traced = window.BW_TRACE_RESULT;
  if (!traced || !traced.paths.length) { if (typeof bwToast === 'function') bwToast('Trace an image first.', true); return; }
  const widthMm = parseFloat(document.getElementById('traceWidth').value) || 60;
  const heightMm = widthMm * ((document.getElementById('traceSource').height || 1) / (document.getElementById('traceSource').width || 1));
  if (kind === 'svg') {
    await bwSaveFile(BWExport.pathsToSvg(traced.paths, { name: 'Traced design', widthMm, heightMm, margin: 0 }), 'bedwright-trace.svg');
    return;
  }
  const laser = bwLaserProfile();
  const fitted = fitPaths(traced.paths, Math.min(widthMm, laser.workX), laser.workX / 2, laser.workY / 2);
  const cut = document.getElementById('traceOutline').value === 'outline';
  const preset = window.BWProfiles ? BWProfiles.lookupPreset((document.getElementById('matSelect') || {}).value || 'basswood', laser.wattageTier, cut ? 'cut' : 'engrave') : null;
  const g = buildLaserGcode(fitted.paths, {
    power: preset ? preset.power : (cut ? 90 : 50),
    speed: preset ? preset.speed : (cut ? 400 : 3000),
    passes: preset ? preset.passes : (cut ? 3 : 1),
    name: 'trace',
    mode: 'engrave'
  });
  await bwSaveFile(g, 'bedwright-trace.gcode');
}

async function bwDownloadCleanPng() {
  const c = BW_TRACE.cleaned && BW_TRACE.cleaned.canvas;
  if (!c) { if (typeof bwToast === 'function') bwToast('Load an image first.', true); return; }
  const blob = await new Promise(res => c.toBlob(res, 'image/png'));
  await bwSaveFile(blob, 'bedwright-clean.png');
}

function bwBindUi() {
  const laserSel = document.getElementById('laserProfileSelect');
  const printerSel = document.getElementById('printerProfileSelect');
  if (laserSel) laserSel.onchange = () => { BWProfiles.setLaserId(laserSel.value); bwRenderLaserProfile(); bwRefreshMaterialForLaser(); bwRefreshPreparedLaser(); };
  if (printerSel) printerSel.onchange = () => {
    BWProfiles.setPrinterId(printerSel.value);
    ['stlNozzle', 'stlBed'].forEach(id => { const el = document.getElementById(id); if (el) delete el.dataset.touched; });
    bwRenderPrinterProfile();
    bwInvalidatePrintResults();
  };
  ['stlNozzle', 'stlBed'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', () => { el.dataset.touched = '1'; });
  });
  const saveLaser = document.getElementById('laserCustomSave');
  if (saveLaser) saveLaser.onclick = () => {
    BWProfiles.saveLaserCustom({
      workX: parseFloat(document.getElementById('laserCustomX').value),
      workY: parseFloat(document.getElementById('laserCustomY').value),
      wattage: parseFloat(document.getElementById('laserCustomW').value),
      sMax: parseFloat(document.getElementById('laserCustomS').value),
      laserMode: document.getElementById('laserCustomMode').value
    });
    bwRenderLaserProfile();
    bwRefreshMaterialForLaser();
    bwRefreshPreparedLaser();
    if (typeof bwToast === 'function') bwToast('Custom laser settings saved on this device.');
  };
  const savePrinter = document.getElementById('printerCustomSave');
  if (savePrinter) savePrinter.onclick = () => {
    BWProfiles.savePrinterCustom({
      bedX: parseFloat(document.getElementById('printerCustomX').value),
      bedY: parseFloat(document.getElementById('printerCustomY').value),
      bedZ: parseFloat(document.getElementById('printerCustomZ').value),
      nozzle: parseFloat(document.getElementById('printerCustomNozzle').value),
      firmware: document.getElementById('printerCustomFw').value
    });
    bwRenderPrinterProfile();
    bwInvalidatePrintResults();
    if (typeof bwToast === 'function') bwToast('Custom printer settings saved on this device.');
  };
  ['matSelect', 'matOp'].forEach(id => { const el = document.getElementById(id); if (el) el.onchange = bwRefreshMaterialForLaser; });
  ['bgTolerance', 'bgContrast', 'bgThreshold'].forEach(id => { const el = document.getElementById(id); if (el) el.oninput = () => bwRunCleanup(true); });
  ['traceThreshold', 'traceSmooth', 'traceOutline', 'traceWidth'].forEach(id => { const el = document.getElementById(id); if (el) el.oninput = bwRunTrace; });
  const inv = document.getElementById('traceInvert'); if (inv) inv.onchange = bwRunTrace;
}

async function bwInitUniversal() {
  if (!window.BWProfiles) return;
  await BWProfiles.loadAll();
  bwFillSelect(document.getElementById('laserProfileSelect'), BWProfiles.state.lasers.profiles, BWProfiles.state.laserId);
  bwFillSelect(document.getElementById('printerProfileSelect'), BWProfiles.state.printers.profiles, BWProfiles.state.printerId);
  const mat = document.getElementById('matSelect');
  if (mat) {
    mat.innerHTML = '';
    (BWProfiles.state.materials.materials || []).forEach(m => {
      const o = document.createElement('option'); o.value = m.id; o.textContent = m.name; mat.appendChild(o);
    });
  }
  bwBindUi();
  bwRenderLaserProfile();
  bwRenderPrinterProfile();
  bwShowMaterialPreset();
  bwRefreshPreparedLaser();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bwInitUniversal);
else bwInitUniversal();
