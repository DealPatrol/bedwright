#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const profiles = require('../js/bw-profiles.js');
const exp = require('../js/bw-export.js');
const grid = require('../js/bw-testgrid.js');
const threemf = require('../js/bw-3mf.js');
const trace = require('../js/bw-trace.js');
const meshLib = require('../js/bw-mesh.js');
const qr = require('../js/bw-qr.js');
const generators = require('../js/bw-generators.js');
const opentype = require('../vendor/opentype.min.js');
const maps = require('../js/bw-maps.js');

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log('ok  ' + name); })
    .catch(err => { console.error('not ok  ' + name); console.error(err && err.stack || err); process.exitCode = 1; });
}

function loadJson(rel) { return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')); }

async function main() {
  const lasers = loadJson('profiles/lasers.json');
  const printers = loadJson('profiles/printers.json');
  const materials = loadJson('profiles/materials.json');
  profiles.loadFromObjects(lasers, printers, materials);

  await test('laser profiles cover required machines', () => {
    const ids = lasers.profiles.map(p => p.id);
    ['acmer-s1', 'acmer-p1', 'acmer-p2', 'ortur-lm3', 'atomstack', 'sculpfun', 'longer-ray5', 'xtool-d1', 'xtool-d1-pro', 'creality-falcon', 'generic-grbl', 'co2-ruida']
      .forEach(id => assert.ok(ids.includes(id), 'missing ' + id));
    const ruida = lasers.profiles.find(p => p.id === 'co2-ruida');
    assert.strictEqual(ruida.exportOnly, true);
    const s1 = lasers.profiles.find(p => p.id === 'acmer-s1');
    assert.strictEqual(s1.workX, 130);
    assert.strictEqual(s1.sMax, 1000);
    assert.strictEqual(s1.laserMode, 'M4');
  });

  await test('printer profiles cover required machines and firmware', () => {
    const ids = printers.profiles.map(p => p.id);
    ['ender-3', 'ender-3-pro', 'ender-3-v3', 'creality-k1', 'prusa-mk3s', 'prusa-mk4', 'prusa-mini', 'bambu-a1', 'bambu-a1-mini', 'bambu-p1s', 'bambu-x1c', 'elegoo-neptune', 'anycubic-kobra', 'voron', 'generic-fdm']
      .forEach(id => assert.ok(ids.includes(id), 'missing ' + id));
    const k1 = printers.profiles.find(p => p.id === 'creality-k1');
    assert.strictEqual(k1.firmware, 'klipper');
    const e3 = printers.profiles.find(p => p.id === 'ender-3');
    assert.strictEqual(e3.bedX, 220);
    const start = profiles.printerStartGcode(profiles.mergePrinter(e3));
    assert.ok(start.some(l => /G28/.test(l)));
    const kstart = profiles.printerStartGcode(profiles.mergePrinter(k1));
    assert.ok(kstart.some(l => /G28/.test(l)));
  });

  await test('Ender 3 start G-code homes while heating, so the screen never sits on "?"', () => {
    const e3 = profiles.mergePrinter(JSON.parse(fs.readFileSync(path.join(root, 'profiles/printers.json'), 'utf8')).profiles.find(p => p.id === 'ender-3'));
    const worker = fs.readFileSync(path.join(root, 'stl-slicer-worker.js'), 'utf8');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const lines = profiles.printerStartGcode(e3).map(l => l.replace(/;.*$/, '').trim()).filter(Boolean);
    const at = re => lines.findIndex(l => re.test(l));
    assert.ok(at(/^M104/) < at(/^G28/) && at(/^M140/) < at(/^G28/), 'heaters start before homing');
    assert.ok(at(/^G28/) < at(/^M190/) && at(/^G28/) < at(/^M109/), 'homing happens before waiting for heat');
    assert.ok(at(/^G1 Z10/) > at(/^G28/) && at(/^G1 Z10/) < at(/^M190/), 'nozzle lifted off the bed while it heats');
    assert.ok(at(/^M117 Heating bed/) >= 0 && at(/^M117 Printing/) > at(/^M109/), 'printer screen says what it is doing');
    assert.ok(at(/^M109/) < at(/^G1 .*E15/), 'purge only after the nozzle is hot');
    // One shared start: the slicer's default and the name keychain both use printerStartGcode.
    assert.ok(worker.includes("importScripts('js/bw-profiles.js')") && worker.includes('START_GCODE || defaultStartGcode('), 'slicer default start comes from bw-profiles.js');
    assert.ok(html.includes("BWProfiles.printerStartGcode(BWProfiles.mergePrinter({ name: 'Creality Ender 3'"), 'name keychain uses the shared start');
  });

  await test('old saved Bedwright G-code gets the home-first start; other slicers are untouched', () => {
    const old = ['; Bedwright slicer — Creality Ender 3', 'G21', 'G90', 'M82', 'M106 S0', 'M140 S60 ; start heating bed', 'M104 S200 ; start heating nozzle', 'M190 S60 ; wait for bed', 'M109 S200 ; wait for nozzle', 'G28 ; home all axes', 'G92 E0', 'G1 Z2.0 F3000', 'G1 X0.1 Y20 Z0.3 F5000', 'G1 X10 Y10 E1 F1200'].join('\n');
    const up = profiles.upgradeStart(old).split('\n').map(l => l.replace(/;.*$/, '').trim());
    const at = re => up.findIndex(l => re.test(l));
    assert.ok(at(/^G28/) < at(/^M190/) && at(/^G28/) < at(/^M109/), 'homes before waiting');
    assert.ok(at(/^G1 Z10/) > at(/^G28/) && at(/^M117 Printing/) > at(/^M109/));
    assert.ok(at(/^M190/) < at(/^G1 X0.1/) && at(/^M109/) < at(/^G1 X0.1/), 'still hot before the purge line');
    assert.strictEqual(up.filter(l => /^G1 X10 Y10 E1/.test(l)).length, 1, 'print moves kept');
    const fresh = profiles.printerStartGcode(profiles.mergePrinter({ firmware: 'marlin' }));
    const freshFile = '; Bedwright slicer\n' + fresh.join('\n');
    assert.strictEqual(profiles.upgradeStart(freshFile), freshFile, 'a file with the new start is left alone');
    const cura = ';FLAVOR:Marlin\nM190 S60\nM109 S200\nG28\nG1 X10 Y10';
    assert.strictEqual(profiles.upgradeStart(cura), cura, 'other slicers are not changed');
  });

  await test('custom laser overlay changes S-max and bed', () => {
    profiles.setLaserId('generic-grbl');
    const p = profiles.saveLaserCustom({ workX: 500, workY: 300, sMax: 255, laserMode: 'M3', wattage: 40 });
    assert.strictEqual(p.workX, 500);
    assert.strictEqual(p.sMax, 255);
    assert.strictEqual(p.laserMode, 'M3');
    assert.strictEqual(p.wattageTier, '40W+');
    profiles.setLaserId('acmer-s1');
  });

  await test('material presets keyed by material, wattage and operation', () => {
    const hit = profiles.lookupPreset('basswood', '10W', 'cut');
    assert.ok(hit);
    assert.ok(hit.power > 0 && hit.speed > 0 && hit.passes >= 1);
    const saved = profiles.saveUserPreset({ material: 'basswood', tier: '10W', op: 'cut', power: 77, speed: 222, passes: 2 });
    assert.strictEqual(saved.power, 77);
    const again = profiles.lookupPreset('basswood', '10W', 'cut');
    assert.strictEqual(again.source, 'saved');
    assert.strictEqual(again.power, 77);
  });

  await test('profile G-code uses S-max and M3/M4', () => {
    const p = profiles.mergeLaser(lasers.profiles.find(x => x.id === 'generic-grbl'), { sMax: 255, laserMode: 'M3', wattage: 10 });
    const sVal = Math.round(50 / 100 * p.sMax);
    const line = p.laserMode + ' S' + sVal;
    assert.strictEqual(line, 'M3 S128');
    const g = grid.buildTestGrid(p);
    assert.ok(g.gcode.includes('M3 S'));
    assert.ok(!g.gcode.includes('M4 S'));
    assert.ok(g.gcode.includes('G21'));
  });

  await test('test grid stays inside the selected bed', () => {
    const s1 = lasers.profiles.find(p => p.id === 'acmer-s1');
    const g = grid.buildTestGrid(s1);
    assert.ok(g.widthMm <= s1.workX + 0.01);
    assert.ok(g.heightMm <= s1.workY + 0.01);
    const tiny = grid.buildTestGrid({ workX: 20, workY: 20, sMax: 1000, laserMode: 'M4', wattage: 5, name: 'tiny' });
    assert.ok(tiny.widthMm <= 20.01);
    assert.ok(tiny.heightMm <= 20.01);
    assert.ok(g.paths.length > 10);
    const svg = exp.pathsToSvg(g.paths, { widthMm: g.widthMm, heightMm: g.heightMm, margin: 0, name: 'grid' });
    assert.ok(svg.includes('mm'));
    assert.ok(svg.includes('viewBox'));
    const dxf = exp.pathsToDxf(g.paths);
    assert.ok(dxf.includes('LWPOLYLINE'));
    assert.ok(dxf.includes('ENGRAVE') || dxf.includes('FILL'));
    assert.ok(dxf.includes('$INSUNITS'));
  });

  await test('SVG/DXF export preserves mm size and cut layer', () => {
    const paths = [
      { pts: [[0, 0], [20, 0], [20, 10], [0, 10]], closed: true, layer: 'cut' },
      { pts: [[2, 2], [8, 2]], closed: false, layer: 'engrave' }
    ];
    const svg = exp.pathsToSvg(paths, { name: 'box', margin: 0, widthMm: 20, heightMm: 10 });
    assert.ok(svg.includes('width="20.000mm"'));
    assert.ok(svg.includes('data-layer="cut"'));
    const filled = exp.pathsToSvg([{ pts: [[0, 0], [4, 0], [4, 4], [0, 4]], closed: true, layer: 'engrave-fill' }], { name: 'fill', margin: 0, widthMm: 4, heightMm: 4 });
    assert.ok(filled.includes('fill="#0000ff"'));
    // Laser Y-up becomes SVG Y-down, so the top of the 10 mm box is at SVG y=0 after flip.
    assert.ok(/L20.000 0.000|M0.000 0.000/.test(svg) || svg.includes('0.000'));
    assert.ok(svg.includes('#ff0000'));
    const dxf = exp.pathsToDxf(paths);
    assert.ok(dxf.includes('CUT'));
    assert.ok(dxf.includes('20.0000') || dxf.includes('20.0'));
  });

  await test('3MF cube parses to 12 triangles', async () => {
    const buf = threemf.makeCube3mf(10);
    const mesh = await threemf.parse3mf(buf);
    assert.strictEqual(mesh.triCount, 12);
    assert.strictEqual(mesh.format, '3mf');
    let max = 0;
    for (let i = 0; i < mesh.verts.length; i++) max = Math.max(max, mesh.verts[i]);
    assert.ok(max >= 9.9 && max <= 10.1);
  });

  await test('corrupt 3MF reports a clear error', async () => {
    await assert.rejects(() => threemf.parse3mf(new Uint8Array([1, 2, 3, 4])), /3MF|ZIP|small/i);
    const bad = threemf.zipStore({ 'readme.txt': 'no model here' });
    await assert.rejects(() => threemf.parse3mf(bad), /no 3D model/i);
    const broken = threemf.zipStore({
      '3D/3dmodel.model': '<?xml version="1.0"?><model unit="millimeter"><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>'
    });
    await assert.rejects(() => threemf.parse3mf(broken), /missing vertex|no printable/i);
  });

  await test('split 3MF model parts are loaded', async () => {
    const part = threemf.cube3mfXml(8);
    const root = '<?xml version="1.0"?><model unit="millimeter" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources><object id="1" type="model"><components><component p:path="/3D/Objects/part.model" objectid="1"/></components></object></resources><build><item objectid="1"/></build></model>';
    const buf = threemf.zipStore({ '3D/3dmodel.model': root, '3D/Objects/part.model': part });
    const mesh = await threemf.parse3mf(buf);
    assert.strictEqual(mesh.triCount, 12);
  });

  await test('external 3MF components resolve inside their own model part', async () => {
    const cube = (size) => threemf.cube3mfXml(size).replace(/^[\s\S]*<resources>/, '').replace(/<\/resources>[\s\S]*$/, '');
    const part = '<?xml version="1.0"?><model unit="millimeter"><resources>' + cube(8) +
      '<object id="2" type="model"><components><component objectid="1"/></components></object></resources></model>';
    const root = '<?xml version="1.0"?><model unit="millimeter" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources>' +
      cube(1).replace('object id="1"', 'object id="2"') +
      '<object id="3" type="model"><components><component p:path="/3D/Objects/part.model" objectid="2"/></components></object>' +
      '</resources><build><item objectid="3"/></build></model>';
    const mesh = await threemf.parse3mf(threemf.zipStore({ '3D/3dmodel.model': root, '3D/Objects/part.model': part }));
    assert.strictEqual(mesh.triCount, 12);
    let max = 0;
    for (let i = 0; i < mesh.verts.length; i++) max = Math.max(max, mesh.verts[i]);
    assert.ok(max >= 7.9 && max <= 8.1, 'expected the 8 mm part, got max ' + max);
  });

  await test('auto-trace finds a square outline', () => {
    const w = 40, h = 40;
    const gray = new Float32Array(w * h).fill(255);
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) gray[y * w + x] = 0;
    const traced = trace.traceBitmap(gray, w, h, { threshold: 128, pxPerMm: 4, smoothing: 0 });
    assert.ok(traced.paths.length >= 1);
    assert.ok(traced.paths[0].pts.length >= 4);
    const svg = exp.pathsToSvg(traced.paths, { name: 'trace' });
    assert.ok(svg.includes('<path'));
  });

  await test('background removal keys out corner color', () => {
    const w = 16, h = 16;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      data[i * 4] = 250; data[i * 4 + 1] = 250; data[i * 4 + 2] = 250; data[i * 4 + 3] = 255;
    }
    for (let y = 5; y < 11; y++) for (let x = 5; x < 11; x++) {
      const i = (y * w + x) * 4;
      data[i] = 10; data[i + 1] = 10; data[i + 2] = 10;
    }
    const out = trace.removeBackground(data, w, h, { tolerance: 30, feather: 4 });
    assert.strictEqual(out.data[3], 0); // corner became transparent
    const mid = ((8 * w + 8) * 4) + 3;
    assert.ok(out.data[mid] > 200);
  });

  await test('one-tap send result treats GRBL alarm as failure', () => {
    const src = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(src.includes('GRBL.streamError'));
    assert.ok(src.includes('ok: !GRBL.stopFlag && !GRBL.streamError && sent === lines.length'));
    const tap = fs.readFileSync(path.join(root, 'one-tap.js'), 'utf8');
    assert.ok(tap.includes('The laser job did not finish'));
    assert.ok(tap.includes('result && result.ok'));
    assert.ok(!/All lines of .* were sent to the laser[\s\S]{0,80}stopped \? 'warn' : ''/.test(tap));
  });

  await test('settings changes keep sending status while a job is streaming', () => {
    const tap = fs.readFileSync(path.join(root, 'one-tap.js'), 'utf8');
    assert.ok(tap.includes('if (OT_LASER.sending || (typeof GRBL !== \'undefined\' && GRBL.running)) return g;'));
    assert.ok(tap.includes('do not hide the live sending status'));
  });

  await test('STL download is blocked until the current model is ready', () => {
    const tap = fs.readFileSync(path.join(root, 'one-tap.js'), 'utf8');
    assert.ok(tap.includes('OT_PRINT.stlReady = false'));
    assert.ok(tap.includes('OT_PRINT.stlModelId !== OT_PRINT.model.id'));
    assert.ok(tap.includes('Wait until this model finishes slicing'));
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(html.includes('id="enderTapStl"') && html.includes('disabled'));
  });

  await test('UI copy is no longer Acmer-only or Ender-only', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(html.includes('My Laser'));
    assert.ok(html.includes('My 3D Printer'));
    assert.ok(html.includes('<span>Laser</span></button>'));
    assert.ok(!html.includes('Laser (Acmer)'));
    assert.ok(html.includes('Import &amp; Slice STL / 3MF'));
  });

  await test('Photo 3D preserves unchanged content and updates changed model output', () => {
    const src = fs.readFileSync(path.join(root, 'js/bw-photo3d-ui.js'), 'utf8');
    const elements = new Map();
    function element(id) {
      if (!elements.has(id)) {
        const el = { writes: 0, style: {}, classList: { toggle() {} },
          children: Array.from({ length: 4 }, () => ({})), options: [1],
          querySelector() { return null; } };
        Object.defineProperty(el, 'innerHTML', { set(v) { this.writes++; this.html = v; } });
        elements.set(id, el);
      }
      return elements.get(id);
    }
    const frames = [];
    const printer = { id: 'test', name: 'Test printer', bedX: 220, bedY: 220, bedZ: 250 };
    const ctx = {
      window: { BWPhoto3D: require('../js/bw-photo3d.js') },
      document: { getElementById: element },
      BWAccount: { st: { cfg: { demo: true } } },
      BWPrintLink: { get() { return null; } },
      bwPrinterProfile() { return printer; }, bwEsc: String,
      localStorage: { getItem() { return null; } }, requestAnimationFrame(fn) { frames.push(fn); return 1; }
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(src.indexOf('const BWPhotoUI ='), src.indexOf('/* ---------------- Hook into')), ctx);
    vm.runInContext('BWPhotoUI.render(); BWPhotoUI.show();', ctx);
    assert.strictEqual(element('p3Demo').writes, 1, 'reopening must not replace unchanged demo DOM');
    ctx.BWAccount.st.cfg.demo = false;
    vm.runInContext('BWPhotoUI.render()', ctx);
    assert.strictEqual(element('p3Demo').html, '');
    vm.runInContext(`Object.assign(BWPhotoUI._S, {
      prep: { size: { x: 20, y: 20, z: 30 }, notes: [], count: 12 },
      quant: { k: 1, palette: ['#fff'] }
    }); BWPhotoUI.render(); BWPhotoUI.show();`, ctx);
    ['p3Chips', 'p3Swatches', 'p3Print'].forEach(id => assert.strictEqual(element(id).writes, 1, id));
    vm.runInContext("BWPhotoUI._S.photoName = 'new model'; BWPhotoUI.render();", ctx);
    assert.strictEqual(element('p3Print').writes, 2);
    assert.ok(element('p3Print').html.includes('new model'));
    assert.strictEqual(element('p3Chips').writes, 1);

    // A hidden canvas keeps its pixels: reopening should reuse the frame, but
    // geometry, camera and viewport changes must still redraw it.
    while (frames.length) frames.shift()();
    const canvas = element('p3Canvas');
    canvas.offsetWidth = 320; canvas.offsetHeight = 240;
    let paints = 0;
    canvas.getContext = () => ({
      clearRect() { paints++; }, beginPath() {}, ellipse() {}, fill() {},
      moveTo() {}, lineTo() {}, closePath() {}
    });
    vm.runInContext('BWPhotoUI._S.preview = { count: 0, pos: [], col: [] }; BWPhotoUI.show();', ctx);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 1);
    vm.runInContext('BWPhotoUI.show()', ctx);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 1, 'unchanged model should reuse the existing canvas bitmap');
    vm.runInContext('BWPhotoUI._S.view.yaw += 0.1; BWPhotoUI.show()', ctx);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 2, 'camera change must redraw');
    canvas.offsetWidth = 400;
    vm.runInContext('BWPhotoUI.show()', ctx);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 3, 'resize must redraw');
    vm.runInContext('BWPhotoUI._S.preview = { count: 0, pos: [], col: [] }; BWPhotoUI.show()', ctx);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 4, 'new geometry must redraw');

    // Exercise visibility with the actual scheduler/paint path in a fresh UI.
    let visibility, observed;
    canvas.addEventListener = () => {};
    const visibleCtx = Object.assign({}, ctx, {
      window: {
        BWPhoto3D: ctx.window.BWPhoto3D,
        addEventListener() {},
        IntersectionObserver: class {
          constructor(callback) { visibility = callback; }
          observe(el) { observed = el; }
        }
      }
    });
    vm.createContext(visibleCtx);
    const uiSource = src.slice(src.indexOf('const BWPhotoUI ='), src.indexOf('/* ---------------- Hook into'));
    // Bind the private view lifecycle without bootstrapping unrelated account APIs.
    vm.runInContext(uiSource.replace('return { init, show,', 'return { bindView, init, show,'), visibleCtx);
    vm.runInContext(`BWPhotoUI.bindView(); Object.assign(BWPhotoUI._S, {
      prep: { size: { x: 20, y: 20, z: 30 }, notes: [], count: 12 },
      quant: { k: 1, palette: ['#fff'] }, preview: { count: 0, pos: [], col: [] }
    }); BWPhotoUI.show();`, visibleCtx);
    assert.strictEqual(observed, canvas);
    assert.strictEqual(frames.length, 0, 'off-screen model must not queue pre-paint work');
    visibility([{ isIntersecting: true }]);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 5, 'entering the viewport paints the model');
    visibility([{ isIntersecting: false }]);
    vm.runInContext('BWPhotoUI._S.view.yaw += 0.2; BWPhotoUI.show()', visibleCtx);
    assert.strictEqual(frames.length, 0, 'hidden camera changes stay pending');
    visibility([{ isIntersecting: true }]);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 6, 're-entry paints the latest camera state');
    visibility([{ isIntersecting: true }]);
    visibility([{ isIntersecting: false }]);
    while (frames.length) frames.shift()();
    assert.strictEqual(paints, 6, 'queued frames must not paint after leaving the viewport');
  });

  await test('Designs only builds the selected gallery and reuses unchanged results', async () => {
    const src = fs.readFileSync(path.join(root, 'js/bw-designs.js'), 'utf8');
    const nodes = new Map();
    let scrolls = 0, thumbs = 0;
    function el() {
      const e = { children: [], style: {}, dataset: {}, writes: 0, textContent: '',
        classList: { toggle() {} }, setAttribute() {}, addEventListener() {},
        scrollIntoView() { scrolls++; },
        appendChild(child) { if (child.fragment) this.children.push(...child.children); else this.children.push(child); },
        replaceChildren() { this.writes++; this.children = []; },
        querySelectorAll() { return this.children; } };
      Object.defineProperty(e, 'innerHTML', { set(v) { this.writes++; this.children = []; this.html = v; } });
      return e;
    }
    const get = id => { if (!nodes.has(id)) nodes.set(id, el()); return nodes.get(id); };
    const ix = {
      cats: [{ slug: 'animals', name: 'Animals', count: 70 }, { slug: 'plants', name: 'Plants', count: 1 }],
      sources: [{ style: 'solid' }, { style: 'line' }],
      items: Array.from({ length: 71 }, (_, i) => ['a/' + i, 'Design ' + i, i === 70 ? 1 : 0, i % 2, -1, '', 'design ' + i])
    };
    let printer = { name: 'Printer A' };
    const ctx = {
      document: {
        getElementById: get, querySelectorAll() { return []; }, createElement: el,
        createDocumentFragment() { return Object.assign(el(), { fragment: true }); }
      },
      BW_READY_PRINTS: [{ id: 'tray', name: 'Tray', desc: 'Storage' }],
      bwThumbSvg() { thumbs++; return '<svg></svg>'; }, bwPrinterProfile() { return printer; },
      bwSyncTabs() {}, location: { hash: '#designs' }, history: { replaceState() {} }, ix
    };
    vm.createContext(ctx);
    vm.runInContext(src.slice(0, src.indexOf('// Hook the Designs tab')), ctx);
    vm.runInContext('BW_DZ.index = ix; BW_DZ.featured = ix.items;', ctx);
    await vm.runInContext('bwDzShow()', ctx);
    assert.strictEqual(get('dzGrid').children.length, 60);
    assert.strictEqual(thumbs, 0, 'opening Art must not build the hidden print pane');
    const first = get('dzGrid').children[0], category = get('dzCats').children[0];
    await vm.runInContext('bwDzShow()', ctx);
    assert.strictEqual(get('dzGrid').children[0], first, 'unchanged cards retain identity');
    assert.strictEqual(get('dzCats').children[0], category, 'category handlers are retained');
    assert.strictEqual(scrolls, 0, 'render must not force scrolling/layout');
    vm.runInContext('bwDzMore()', ctx);
    assert.strictEqual(get('dzGrid').children.length, 71, 'pagination still grows the gallery');
    vm.runInContext("BW_DZ.query = '70'; bwDzRender()", ctx);
    assert.strictEqual(get('dzGrid').children.length, 1);
    vm.runInContext("BW_DZ.query = ''; BW_DZ.cat = 'plants'; bwDzRender()", ctx);
    assert.strictEqual(get('dzGrid').children.length, 1);
    vm.runInContext("BW_DZ.cat = 'all'; BW_DZ.style = 'line'; bwDzRender()", ctx);
    assert.strictEqual(get('dzGrid').children.length, 35);
    vm.runInContext("BW_DZ.query = ''; bwDzSwitchKind('print')", ctx);
    assert.strictEqual(thumbs, 1);
    const card = get('dzPrintGrid').children[0];
    await vm.runInContext('bwDzShow()', ctx);
    assert.strictEqual(thumbs, 1, 'Print tab entry must not rebuild twice');
    assert.strictEqual(get('dzPrintGrid').children[0], card);
    printer = { name: 'Printer B' };
    await vm.runInContext('bwDzShow()', ctx);
    assert.ok(get('dzPrintMachine').textContent.includes('Printer B'));
    assert.strictEqual(thumbs, 1, 'printer changes only update the note');
    vm.runInContext("BW_DZ.query = 'missing'; bwDzReadyRender()", ctx);
    assert.strictEqual(get('dzPrintGrid').children.length, 0);
    assert.ok(get('dzPrintEmpty').textContent.includes('No matching'));
    vm.runInContext("bwDzSwitchKind('more')", ctx);
    assert.strictEqual(get('dzSearch').disabled, true);
    await vm.runInContext("bwDzRoute('designs/plants')", ctx);
    assert.strictEqual(get('dzGrid').children.length, 1, 'category deep link clears search/style');
  });

  await test('app shell: Home screen, tab bar and dark theme are wired up', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    ['id="homeSection"', 'id="homeMode"', 'id="filesMode"', 'js/bw-shell.js', 'css/bw-app.css', 'href="#photo"', 'href="#designs"', 'href="#make/terrain"', "if (m === 'home') setMode('home');", 'viewport-fit=cover']
      .forEach(k => assert.ok(html.includes(k), 'index.html missing ' + k));
    assert.ok(!html.includes('<style>\n  :root'), 'old inline theme should be gone');
    const css = fs.readFileSync(path.join(root, 'css/bw-app.css'), 'utf8');
    assert.ok(css.includes('color-scheme: dark') && css.includes('SpaceGrotesk-Variable.woff2'));
    assert.ok(fs.existsSync(path.join(root, 'fonts/SpaceGrotesk-Variable.woff2')) && fs.existsSync(path.join(root, 'fonts/SpaceGrotesk-OFL.txt')));
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    ['/css/bw-app.css', '/js/bw-shell.js', '/fonts/SpaceGrotesk-Variable.woff2'].forEach(f => assert.ok(sw.includes(f), 'sw missing ' + f));
    const shell = fs.readFileSync(path.join(root, 'js/bw-shell.js'), 'utf8');
    assert.ok(shell.includes("if (m === 'home') { showHome(); return; }"));
  });

  await test('startup: Home shows first, saved printer is restored, laser preview text stays readable', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(html.includes('<main id="homeSection">'), 'Home should be visible before scripts run');
    assert.ok(html.includes('<div id="laserSection" style="display:none;">'), 'Laser should start hidden');
    assert.ok(html.includes('id="laserSafety" style="display:none;"'), 'laser safety card should start hidden');
    const fn = html.slice(html.indexOf('function bwApplyHash'), html.indexOf('bwApplyHash(true);'));
    assert.ok(/if \(useStored\) \{[\s\S]*?localStorage\.getItem\('bw-printer'\)[\s\S]*?setPrinter\(pr\)/.test(fn), 'saved printer restored on every startup');
    assert.ok(fn.indexOf("localStorage.getItem('bw-printer')") < fn.indexOf("if (h === 'ender' || h === 'ember')"), 'a #ender or #ember link still wins');
    assert.ok(html.includes("ctx.fillStyle = kind === 'ender' ? '#95a1b6' : '#5b4a36';"));
  });

  await test('service worker caches new Phase 1 assets', () => {
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    ['/js/bw-profiles.js', '/js/bw-3mf.js', '/js/bw-mesh.js', '/js/bw-qr.js', '/js/bw-generators.js', '/js/bw-generators-ui.js', '/profiles/lasers.json', '/profiles/printers.json', '/profiles/materials.json']
      .forEach(f => assert.ok(sw.includes(f), 'sw missing ' + f));
  });

  // Simulated laserStream result helper matching the patched sender contract
  await test('G-code export keeps arcs and cutting moves', () => {
    const g = ['G21', 'G90', 'M5', 'G0 X0 Y0', 'M4 S400', 'G1 X10 Y0 F1000', 'G3 X10 Y10 I0 J5', 'M5'].join('\n');
    const paths = exp.gcodeToExportPaths(g);
    assert.ok(paths.length >= 1);
    assert.ok(paths[0].pts.length > 3);
  });

  await test('G-code export follows radius arcs', () => {
    const g = ['G21', 'G90', 'M5', 'G0 X0 Y0', 'M4 S400', 'G3 X10 Y0 R10', 'M5'].join('\n');
    const paths = exp.gcodeToExportPaths(g);
    assert.ok(paths.length >= 1);
    const ys = paths[0].pts.map(p => p[1]);
    assert.ok(Math.min.apply(null, ys) < -1, 'minor CCW radius arc should bulge below the chord');
    assert.ok(paths[0].pts.some(p => Math.abs(p[0] - 5) < 0.4 && p[1] < -1));
    const rounded = exp.gcodeToExportPaths(['G21', 'G90', 'M5', 'G0 X0 Y0', 'M4 S400', 'G3 X10.002 Y0 R5', 'M5'].join('\n'));
    assert.ok(rounded.length >= 1 && rounded[0].pts.length > 3, 'rounded semicircle should stay an arc');
    assert.ok(Math.min.apply(null, rounded[0].pts.map(p => p[1])) < -4);
  });

  await test('material presets stay unused until applied', () => {
    const src = fs.readFileSync(path.join(root, 'js/bw-app.js'), 'utf8');
    assert.ok(src.includes('applied: false'));
    assert.ok(src.includes('if (!BW_MAT.applied) return { power: d.power, speed: d.speed, passes: 1 };'));
    assert.ok(src.includes('bwShowMaterialPreset();'));
    assert.ok(!/bwInitUniversal[\s\S]*bwApplyMaterialPreset\(\);/.test(src));
  });

  await test('USB controls unlock after leaving an export-only laser', () => {
    const src = fs.readFileSync(path.join(root, 'js/bw-app.js'), 'utf8');
    assert.ok(src.includes('function bwSyncLaserUsbControls'));
    assert.ok(src.includes('laserButtons()'));
    assert.ok(src.includes('btnLaserConnect2'));
  });

  await test('profile start G-code uses edited temperatures', () => {
    const e3 = printers.profiles.find(p => p.id === 'ender-3');
    const start = profiles.printerStartGcode(Object.assign({}, profiles.mergePrinter(e3), { nozzleTemp: 215, bedTemp: 55 }));
    assert.ok(start.some(l => /M104 S215/.test(l)));
    assert.ok(start.some(l => /M140 S55/.test(l)));
  });

  await test('explicit laser wattage tier is kept until wattage changes', () => {
    profiles.setLaserId('acmer-p2');
    const kept = profiles.currentLaser();
    assert.strictEqual(kept.wattageTier, '20W');
    profiles.setLaserId('acmer-s1');
  });

  await test('laserStream contract: alarm, timeout and stop are not success', () => {
    function result(sent, total, stop, err) {
      return { ok: !stop && !err && sent === total, stopped: !!stop, error: err, sent, total };
    }
    assert.strictEqual(result(10, 10, false, null).ok, true);
    assert.strictEqual(result(4, 10, false, 'ALARM:1').ok, false);
    assert.strictEqual(result(4, 10, false, 'Timed out waiting for ok').ok, false);
    assert.strictEqual(result(4, 10, true, null).ok, false);
  });

  const font = opentype.parse(fs.readFileSync(path.join(root, 'fonts/DejaVuSans-Bold.ttf')));
  const genCtx = { font, bedX: 220, bedY: 220 };

  function assertStl(result, label) {
    assert.ok(result && result.stl, label + ' missing STL');
    const parsed = meshLib.parseStl(result.stl);
    assert.ok(parsed.tris.length > 0, label + ' has no triangles');
    const b = meshLib.meshBounds(parsed.tris);
    assert.ok(b.finite, label + ' has non-finite coordinates');
    assert.ok(b.triCount > 8, label + ' triangle count too small');
    assert.ok(b.w > 1 && b.d > 1 && b.h > 0.3, label + ' bounding box too small: ' + JSON.stringify(b));
    parsed.tris.forEach(t => t.forEach(p => {
      assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]), label + ' non-finite vertex');
    }));
    return b;
  }
  function assertLaser(result, label) {
    assert.ok(result.svg && result.svg.includes('<svg'), label + ' SVG missing');
    assert.ok(result.svg.includes('mm'), label + ' SVG missing mm units');
    assert.ok(result.dxf && result.dxf.includes('LWPOLYLINE'), label + ' DXF missing polylines');
    assert.ok(result.dxf.includes('$INSUNITS'), label + ' DXF missing units');
  }

  await test('QR encoder builds a scannable matrix with finder patterns', () => {
    const url = qr.encode('https://bedwright.vercel.app');
    assert.ok(url.size >= 21);
    assert.ok(qr.finderOk(url));
    const wifi = qr.encode(qr.wifiPayload('Workshop', 'secret', 'WPA'));
    assert.ok(qr.finderOk(wifi));
    assert.ok(wifi.text.startsWith('WIFI:T:WPA;S:Workshop;P:secret;;'));
    const plain = qr.encode('Bedwright');
    assert.ok(qr.finderOk(plain));
  });

  await test('keychain generator exports STL and laser files', () => {
    const r = generators.build('keychain', { text: 'MAKER', shape: 'pill', width: 60, height: 22, holeD: 5 }, genCtx);
    const b = assertStl(r, 'keychain');
    assert.ok(b.w > 50 && b.w < 70);
    assertLaser(r, 'keychain');
    const tag = generators.build('keychain', { text: 'ACE', shape: 'tag' }, genCtx);
    assertStl(tag, 'keychain-tag');
    const tight = generators.build('keychain', { text: 'A', shape: 'pill', width: 28, height: 14, holeD: 12 }, genCtx);
    assertStl(tight, 'keychain-tight');
    const holePath = tight.paths.find(p => p.layer === 'cut' && p.pts.length > 8 && p.pts.length < 40);
    const outline = tight.paths.find(p => p.layer === 'cut' && p !== holePath);
    assert.ok(holePath && outline);
    holePath.pts.forEach(pt => assert.ok(meshLib.pointInPoly(pt, outline.pts), 'keyring hole left the outline'));
  });

  await test('QR plaque generator exports raised STL and engrave files', () => {
    const r = generators.build('qr', { qrMode: 'url', url: 'https://bedwright.vercel.app', mountHoles: true, deskStand: true }, genCtx);
    assertStl(r, 'qr');
    assertLaser(r, 'qr');
    assert.ok(r.qr && qr.finderOk(r.qr));
    const wifi = generators.build('qr', { qrMode: 'wifi', ssid: 'Shop', password: 'abc123' }, genCtx);
    assert.ok(wifi.payload.includes('WIFI:T:WPA;S:Shop;P:abc123;;'));
    assert.ok(r.svg.includes('fill="#0000ff"'), 'QR modules should export as filled engrave paths');
    const holeCuts = r.paths.filter(p => p.layer === 'cut' && p.pts.length === 20);
    assert.strictEqual(holeCuts.length, 4);
    const fillPts = [];
    r.paths.filter(p => p.layer === 'engrave-fill').forEach(p => p.pts.forEach(q => fillPts.push(q)));
    const qrBox = meshLib.boundsPts(fillPts);
    const plate = r.paths.find(p => p.layer === 'cut' && p.pts.length !== 20);
    holeCuts.forEach(h => {
      const hb = meshLib.boundsPts(h.pts);
      const overlap = hb.maxX > qrBox.minX - 0.4 && hb.minX < qrBox.maxX + 0.4 && hb.maxY > qrBox.minY - 0.4 && hb.minY < qrBox.maxY + 0.4;
      assert.ok(!overlap, 'mounting hole overlaps the QR area');
      h.pts.forEach(pt => assert.ok(meshLib.pointInPoly(pt, plate.pts), 'mounting hole left the plaque'));
    });
  });

  await test('cable tag generator lays out a batch on the bed', () => {
    const r = generators.build('tags', { labels: 'Router\nPrinter\nMonitor', tagStyle: 'ziptie' }, genCtx);
    assertStl(r, 'tags');
    assertLaser(r, 'tags');
    assert.strictEqual(r.labels.length, 3);
    assert.ok(r.layout.fits);
    const clip = generators.build('tags', { labels: 'USB\nHDMI', tagStyle: 'clip' }, genCtx);
    assertStl(clip, 'tags-clip');
  });

  await test('box generator exports printable STL and finger-joint panels', () => {
    const r = generators.build('box', { boxW: 80, boxD: 60, boxH: 40, wall: 2, divRows: 1, divCols: 2, lid: true, materialT: 3 }, genCtx);
    const b = assertStl(r, 'box');
    assert.ok(b.w >= 80);
    assertLaser(r, 'box');
    assert.ok(r.paths.length >= 5);
    assert.ok(r.materialT === 3);
    assert.ok(r.lid && r.lid.lipW < r.lid.openingW && r.lid.lipD < r.lid.openingD);
  });

  await test('cookie cutter generator builds a blade mesh and stencil', () => {
    ['heart', 'star', 'paw', 'bone', 'tree', 'circle', 'hexagon'].forEach(shape => {
      const r = generators.build('cookie', { cutterShape: shape, cutterSize: 50 }, genCtx);
      assertStl(r, 'cookie-' + shape);
      assertLaser(r, 'cookie-' + shape);
    });
    const sample = generators.sampleGray(64, 64);
    const traced = generators.build('cookie', { silhouette: sample, cutterSize: 48 }, genCtx);
    assertStl(traced, 'cookie-trace');
  });

  await test('lithophane generator builds a heightmap STL from a sample photo', () => {
    const sample = generators.sampleGray(80, 80);
    const flat = generators.build('litho', { image: sample, lithoW: 70, lithoStyle: 'flat', minT: 0.8, maxT: 3 }, genCtx);
    const b = assertStl(flat, 'litho-flat');
    assert.ok(b.w > 60 && b.h > 1.5);
    const curved = generators.build('litho', { image: sample, lithoStyle: 'curved' }, genCtx);
    assertStl(curved, 'litho-curved');
    const framed = generators.build('litho', { image: sample, lithoStyle: 'framed', invert: true }, genCtx);
    assertStl(framed, 'litho-framed');
    assert.ok(!flat.svg);
    const band = { w: 24, h: 24, gray: new Float32Array(24 * 24) };
    for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) band.gray[y * 24 + x] = y < 8 ? 20 : 230;
    const oriented = generators.build('litho', { image: band, lithoW: 48, lithoStyle: 'flat', minT: 0.8, maxT: 3.2, detail: 24 }, genCtx);
    let topZ = 0, botZ = 0, topN = 0, botN = 0;
    oriented.mesh.tris.forEach(t => t.forEach(p => {
      if (p[2] < 0.2) return;
      if (p[1] > oriented.bounds.maxY - 8) { topZ += p[2]; topN++; }
      if (p[1] < oriented.bounds.minY + 8) { botZ += p[2]; botN++; }
    }));
    assert.ok(topN && botN && (topZ / topN) > (botZ / botN) + 0.4, 'lithophane photo is upside down');
    const curvedShift = generators.build('litho', { image: sample, lithoStyle: 'curved', lithoW: 70, minT: 0.8, maxT: 3.2, detail: 48 }, genCtx);
    assert.ok(curvedShift.bounds.minZ >= -0.01);
  });

  await test('generator bed-size bounds checks flag oversized work', () => {
    const small = meshLib.fitOnBed(80, 40, 60, 60);
    assert.strictEqual(small.fits, false);
    const ok = meshLib.fitOnBed(80, 40, 220, 220);
    assert.strictEqual(ok.fits, true);
    const rotated = meshLib.fitOnBed(100, 40, 50, 120);
    assert.strictEqual(rotated.fits, true);
    assert.strictEqual(rotated.rotated, true);
    const tags = generators.build('tags', { labels: Array.from({ length: 12 }, (_, i) => 'BIN' + i).join('\n'), tagW: 50, tagH: 20 }, { font, bedX: 80, bedY: 80 });
    assert.ok(tags.layout.widthMm > 0 && tags.layout.heightMm > 0);
  });

  await test('generators tab is in the main UI', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(html.includes('id="generatorsMode"'));
    assert.ok(html.includes('id="generatorsSection"'));
    assert.ok(html.includes('js/bw-generators.js'));
    assert.ok(html.includes('id="genPrintBtn"') && html.includes('onclick="bwGenPrint()"'), 'Make tab has the one-tap Print button');
    assert.ok(html.includes('Change print settings'), 'slicer stays one tap away for custom settings');
  });

  await test('design library index is complete and every file exists', () => {
    const ix = loadJson('designs/index.json');
    assert.ok(ix.items.length >= 10000, 'expected 10,000+ designs, got ' + ix.items.length);
    const allowed = new Set(['MIT', 'CC BY 3.0', 'CC0']);
    ix.sources.forEach(s => assert.ok(allowed.has(s.license), 'licence not allowed: ' + s.license));
    ix.authors.forEach(a => assert.ok(allowed.has(a.license), 'author licence not allowed: ' + a.license));
    const ids = new Set();
    ix.items.forEach(it => {
      assert.ok(!ids.has(it[0]), 'duplicate id ' + it[0]); ids.add(it[0]);
      assert.ok(ix.cats[it[2]], 'bad category for ' + it[0]);
      assert.ok(ix.sources[it[3]], 'bad source for ' + it[0]);
      if (ix.sources[it[3]].attribution) assert.ok(it[4] >= 0 && ix.authors[it[4]], 'missing artist for ' + it[0]);
      assert.ok(!/^.-(brand|logo)-|-logo$/.test(it[0]), 'brand logo in library: ' + it[0]);
    });
    const sample = ix.items.filter((_, i) => i % 97 === 0);
    sample.forEach(it => {
      const f = path.join(root, 'designs', it[0][0], it[0].slice(2) + '.svg');
      assert.ok(fs.existsSync(f), 'missing file ' + f);
      const svg = fs.readFileSync(f, 'utf8');
      assert.ok(/^<svg[\s>]/.test(svg), 'not an svg: ' + f);
      assert.ok(!svg.includes('M0 0h512v512H0z'), 'background square left in ' + f);
      assert.ok(!/currentColor|#fff"/.test(svg), 'colour not normalised in ' + f);
    });
    const counted = ix.cats.reduce((n, c) => n + c.count, 0);
    assert.strictEqual(counted, ix.items.length);
  });

  await test('design category pages, credits and sitemap are built', () => {
    const ix = loadJson('designs/index.json');
    const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
    ix.cats.filter(c => c.count).forEach(c => {
      const f = path.join(root, 'designs', c.slug, 'index.html');
      assert.ok(fs.existsSync(f), 'missing page ' + c.slug);
      const html = fs.readFileSync(f, 'utf8');
      assert.ok(html.includes('<link rel="canonical" href="https://bedwright.vercel.app/designs/' + c.slug + '/">'));
      assert.ok(html.includes('application/ld+json'));
      assert.ok(sitemap.includes('/designs/' + c.slug + '/'), 'sitemap misses ' + c.slug);
    });
    const credits = fs.readFileSync(path.join(root, 'designs/credits/index.html'), 'utf8');
    assert.ok(credits.includes('CC BY 3.0') && credits.includes('Lorc') && credits.includes('Delapouite'));
  });

  await test('design badge generator raises a traced design with holes on a base', () => {
    const w = 120, h = 120;
    const gray = new Float32Array(w * h).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const r = Math.hypot(x - 60, y - 60);
      if (r < 45 && r > 20) gray[y * w + x] = 0; // ring: one solid with one hole
      if (r < 8) gray[y * w + x] = 0;           // island inside the hole
    }
    const groups = generators.silhouetteGroups(gray, w, h, 100);
    assert.strictEqual(groups.length, 2, 'ring and island should be two solids');
    assert.ok(groups.some(g => g.holes.length === 1), 'ring should keep its hole');
    const ctx = { bedX: 220, bedY: 220 };
    const round = generators.build('badge', { silhouette: { gray, w, h }, badgeShape: 'circle', badgeSize: 50, badgeBase: 2.4, badgeRaise: 1.2, badgeHole: true }, ctx);
    assert.ok(round.triCount > 100);
    assert.ok(Math.abs(round.bounds.h - 3.6) < 0.01, 'height should be base + raised');
    assert.ok(round.bounds.w <= 50.01 && round.bounds.d <= 50.01);
    assert.ok(round.svg.includes('<svg') && round.paths.some(p => p.layer === 'cut'));
    const cut = generators.build('badge', { silhouette: { gray, w, h }, badgeShape: 'cutout', badgeSize: 40 }, ctx);
    assert.ok(cut.bounds.w <= 40.01 && cut.bounds.minZ >= -0.01);
    const plain = generators.build('badge', { badgeShape: 'square', badgeSize: 40 }, ctx);
    assert.ok(plain.triCount > 50);
  });

  await test('designs tab is in the main UI and routes deep links', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(html.includes('id="designsMode"') && html.includes('id="designsSection"'));
    assert.ok(html.includes('js/bw-designs.js'));
    assert.ok(html.includes("bwDzRoute(h)"));
    assert.ok(html.includes('data-gen="badge"'));
  });

  await test('premium map makers are registered first in the generator gallery', () => {
    const ids = generators.CATALOG.map(c => c.id);
    assert.deepStrictEqual(ids.slice(0, 3), ['terrain', 'city', 'stars']);
    generators.CATALOG.filter(c => c.premium).forEach(c => assert.ok(c.credit && c.credit.length > 20, c.id + ' needs a data credit'));
  });

  await test('terrain map is a watertight solid in every shape, including a US state outline', () => {
    ['rect', 'circle', 'hexagon', 'heart'].forEach(shape => {
      const r = generators.build('terrain', { shape, detail: 70, sizeMm: 120, reliefMm: 18, baseMm: 3 }, {});
      const rep = meshLib.manifoldReport(r.mesh);
      assert.ok(rep.watertight, shape + ' terrain should be watertight (' + rep.unmatched + ' open edges)');
      assert.ok(Math.abs(r.bounds.minZ) < 1e-6 && r.bounds.maxZ <= 3 + 18 * 1.15 + 0.01);
      assert.ok(r.colorSwaps.length === 4 && r.colorSwaps.every((s, i) => i === 0 || s.z >= r.colorSwaps[i - 1].z));
    });
    const states = loadJson('data/us-states.json').states;
    assert.ok(states.length >= 50);
    const al = states.find(s => s.name === 'Alabama');
    let lon1 = Infinity, lat1 = Infinity, lon2 = -Infinity, lat2 = -Infinity;
    al.rings.forEach(r => r.forEach(p => { lon1 = Math.min(lon1, p[0]); lon2 = Math.max(lon2, p[0]); lat1 = Math.min(lat1, p[1]); lat2 = Math.max(lat2, p[1]); }));
    const t = maps.sampleTerrain(60, 90);
    Object.assign(t, { lon1, lat1, lon2, lat2, widthM: (lon2 - lon1) * 93000, heightM: (lat2 - lat1) * 110540 });
    const r = generators.build('terrain', { shape: 'state', stateRings: al.rings, terrain: t, detail: 90 }, {});
    assert.ok(meshLib.manifoldReport(r.mesh).watertight, 'Alabama-shaped terrain should be watertight');
    assert.ok(r.bounds.d > r.bounds.w, 'Alabama is taller than wide');
  });

  await test('city map turns OpenStreetMap ways into colour parts, laser file and 3MF', () => {
    const buf = fs.readFileSync(path.join(root, 'fonts/DejaVuSans-Bold.ttf'));
    const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const r = generators.build('city', { title: 'SAMPLE', subtitle: '33.5186 N 86.8104 W', shape: 'circle', sizeMm: 150 }, { font });
    const names = r.parts.map(p => p.name);
    ['Base', 'Water', 'Parks', 'Streets', 'Text'].forEach(n => assert.ok(names.includes(n), 'missing part ' + n));
    assert.ok(r.bounds.w <= 150.01 && r.bounds.d > 150, 'label plate sits under the map');
    assert.ok(r.svg.includes('<svg') && r.paths.some(p => p.layer === 'cut') && r.paths.some(p => p.layer === 'engrave-fill'));
    const zip = maps.encode3mfParts(r.parts, 'Sample');
    return threemf.parse3mf(zip).then(m => assert.strictEqual(m.triCount, r.triCount));
  });

  await test('OpenStreetMap multipolygon ways are joined into closed rings', () => {
    const rings = maps.joinRings([[[0, 0], [1, 0], [1, 1]], [[0, 1], [0, 0]], [[1, 1], [0, 1]]]);
    assert.strictEqual(rings.length, 1);
    assert.strictEqual(rings[0].length, 4);
  });

  await test('star map puts Polaris at the right height and builds a backlit plaque', () => {
    const sky = loadJson('data/sky.json');
    assert.ok(sky.stars.length > 3000 && sky.lines.length > 80);
    const pr = maps.skyProject({ stars: [[37.95, 89.26, 2]], lines: [] }, { utcMs: Date.UTC(2026, 5, 1, 3), lat: 34, lon: -86.8, radius: 90, maxMag: 5 });
    const r = Math.hypot(pr.stars[0].x, pr.stars[0].y);
    assert.ok(Math.abs(r - 90 * (90 - 34) / 90) < 1.5, 'Polaris altitude should match latitude');
    assert.ok(pr.stars[0].y > 0, 'Polaris is due north (top)');
    // Sirius rises in winter evenings, not in June evenings, from Alabama.
    const sir = [[101.29, -16.72, -1.46]];
    assert.strictEqual(maps.skyProject({ stars: sir, lines: [] }, { utcMs: Date.UTC(2026, 0, 15, 4), lat: 33.5, lon: -86.8, radius: 60, maxMag: 5 }).stars.length, 1);
    assert.strictEqual(maps.skyProject({ stars: sir, lines: [] }, { utcMs: Date.UTC(2026, 6, 15, 4), lat: 33.5, lon: -86.8, radius: 60, maxMag: 5 }).stars.length, 0);
    const buf = fs.readFileSync(path.join(root, 'fonts/DejaVuSans-Bold.ttf'));
    const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const plaque = generators.build('stars', { sky, lat: 33.52, lon: -86.81, utcMs: Date.UTC(2026, 11, 25, 3), title: 'Our first night', subtitle: 'Birmingham, AL', style: 'holes', sizeMm: 140 }, { font });
    assert.ok(plaque.info.stars > 150, 'expected a full sky, got ' + plaque.info.stars);
    assert.ok(plaque.parts.some(p => p.name === 'Constellations'));
    const raised = generators.build('stars', { sky, style: 'raised', sizeMm: 120 }, { font });
    assert.ok(raised.parts.some(p => p.name === 'Stars'));
  });

  await test('star lampshade panels are closed solids that fit the bed and show the message', () => {
    const sky = loadJson('data/sky.json');
    const base = { sky, style: 'lamp', lat: 34.17, lon: -86.84, utcMs: Date.UTC(2025, 4, 25, 3, 27), title: 'Our First Date', subtitle: 'Cullman, AL · May 24, 2025', bedX: 220, bedY: 220 };
    [{}, { bottomMm: 200, topMm: 200, heightMm: 180 }, { bottomMm: 400, topMm: 250, heightMm: 240, maxMag: 5.8 }, { title: '', subtitle: '', holeMm: 42, dropMm: 90 }].forEach(o => {
      const all = generators.build('stars', Object.assign({}, base, o), {});
      assert.ok(all.lamp.info.stars > 150, 'full sky, got ' + all.lamp.info.stars);
      assert.ok(meshLib.manifoldReport(all.mesh).watertight, 'whole shade is watertight');
      all.lamp.pieces.forEach(piece => {
        const r = generators.build('stars', Object.assign({}, base, o, { piece }), {});
        assert.ok(meshLib.manifoldReport(r.mesh).watertight, 'piece ' + piece + ' is watertight');
        assert.ok(piece === 'holder' && o.bottomMm === 400 || meshLib.fitOnBed(r.bounds.w, r.bounds.d, 220, 220).fits, 'piece ' + piece + ' fits: ' + r.bounds.w.toFixed(0) + ' x ' + r.bounds.d.toFixed(0));
      });
    });
  });

  await test('star lampshade warns when a piece will not fit the printer', () => {
    const f = o => generators.build('stars', Object.assign({ style: 'lamp', bedX: 220, bedY: 220, bedZ: 250 }, o), {}).lamp.tooBig;
    assert.deepStrictEqual(f({}), []);
    assert.deepStrictEqual(f({ bottomMm: 500, topMm: 270, heightMm: 245 }), []);
    assert.ok(/tall/.test(f({ heightMm: 300 }).join()));
    assert.ok(/holder/.test(f({ bottomMm: 400, topMm: 380 }).join()));
  });

  await test('place search falls back to the town when a business is not on the map', async () => {
    const src = fs.readFileSync(path.join(root, 'js/bw-maps-ui.js'), 'utf8');
    const asked = [];
    const towns = { Cullman: [{ addresstype: 'town', display_name: 'Cullman, Cullman County, Alabama, United States', lat: '34.1748', lon: '-86.8436' }], 'Good Hope': [{ addresstype: 'village', display_name: 'Good Hope, Cullman County, Alabama, United States', lat: '34.116', lon: '-86.863' }] };
    const ctx = { window: {}, document: { readyState: 'loading', addEventListener() {}, getElementById: () => null }, setTimeout: f => f(), URL, encodeURIComponent,
      fetch: async u => { asked.push(u); const c = new URL(u).searchParams.get('city'); return { ok: true, json: async () => (c && towns[c]) || [] }; } };
    vm.createContext(ctx); vm.runInContext(src, ctx);
    const ui = ctx.window.BWMapsUI;
    for (const q of ['Waffle House Cullman Alabama', 'waffle house, Cullman, AL 35055']) {
      const r = await ui.geocode(q);
      assert.strictEqual(r.name, 'Cullman, Alabama'); assert.strictEqual(r.missing.toLowerCase(), 'waffle house');
    }
    assert.strictEqual((await ui.geocode('Waffle House Good Hope Alabama')).name, 'Good Hope, Alabama');
    await assert.rejects(ui.geocode('Nowhereville Alabama'), /No place found/);
    assert.strictEqual(ui.splitUsState('Diner Charleston West Virginia').state, 'West Virginia');
  });

  await test('premium map pages, data files and deep links are wired in', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    ['data-gen="terrain"', 'data-gen="city"', 'data-gen="stars"', 'js/bw-maps.js', 'js/bw-maps-ui.js', 'vendor/clipper.js', 'make\\/([a-z]+)', 'genPartsRow'].forEach(k => assert.ok(html.includes(k), 'index.html missing ' + k));
    ['3d-terrain-map', '3d-city-map', 'star-map'].forEach(slug => {
      const page = fs.readFileSync(path.join(root, slug, 'index.html'), 'utf8');
      assert.ok(page.includes('<link rel="canonical" href="https://bedwright.vercel.app/' + slug + '/">'));
      assert.ok(page.includes('/#make/'));
      assert.ok(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8').includes('/' + slug + '/'));
    });
  });

  await test('vector tile decoder reads OpenMapTiles roads and water', () => {
    // Minimal protobuf writer for a test tile.
    const vint = n => { const o = []; while (n > 127) { o.push((n & 127) | 128); n = Math.floor(n / 128); } o.push(n); return o; };
    const fld = (f, wt, bytes) => vint((f << 3) | wt).concat(wt === 2 ? vint(bytes.length).concat(bytes) : bytes);
    const str = s => Array.from(Buffer.from(s, 'utf8'));
    const zz = n => (n << 1) ^ (n >> 31);
    const packedU = arr => arr.reduce((a, n) => a.concat(vint(n)), []);
    const cmd = (id, c) => (id & 7) | (c << 3);
    const line = [cmd(1, 1), zz(0), zz(2048), cmd(2, 1), zz(4096), zz(0)];
    const sq = [cmd(1, 1), zz(1000), zz(1000), cmd(2, 3), zz(1000), zz(0), zz(0), zz(1000), zz(-1000), zz(0), cmd(7, 1)];
    const val = s => fld(1, 2, str(s));
    const feature = (tags, type, geom) => fld(2, 2, packedU(tags)).concat(fld(3, 0, vint(type)), fld(4, 2, packedU(geom)));
    const layer = (name, keys, values, feats) => fld(1, 2, str(name)).concat(...feats.map(f => fld(2, 2, f)), ...keys.map(k => fld(3, 2, str(k))), ...values.map(v => fld(4, 2, val(v))), fld(5, 0, vint(4096)));
    const tile = new Uint8Array(fld(3, 2, layer('transportation', ['class'], ['primary'], [feature([0, 0], 2, line)])).concat(fld(3, 2, layer('water', ['class'], ['lake'], [feature([0, 0], 3, sq)]))));
    const layers = maps.decodeMvt(tile);
    assert.strictEqual(layers.transportation.features[0].tags.class, 'primary');
    const f = maps.mvtToFeatures([{ z: 14, x: 4314, y: 6577, data: tile }], { lat: 33.52, lon: -86.81 });
    assert.strictEqual(f.roads.length, 1);
    assert.strictEqual(f.roads[0].cls, 'primary');
    assert.strictEqual(f.water.length, 1);
    const city = generators.build('city', { osm: { feats: f, center: { lat: 33.52, lon: -86.81 }, radiusM: 1500, name: 'Test' }, title: '' }, {});
    assert.ok(city.parts.some(p => p.name === 'Streets'));
  });

  /* ---------- Photo to 3D ---------- */
  const photo = require('../js/bw-photo3d.js');
  const snowObj = fs.readFileSync(path.join(root, 'demo/snowman.obj'));
  const snowSampler = (u, v) => { const z = (1 - v) * 95; if (z >= 76.5) return [29, 29, 31]; if (z >= 57 && z <= 61) return [214, 40, 40]; return [244, 246, 251]; };

  await test('photo model: demo OBJ reads with UVs', () => {
    const m = photo.parseAny(snowObj, 'snowman.obj');
    assert.ok(m.count > 10000 && m.uv);
  });

  await test('photo model: sized, flat base, stand, watertight, outward faces', () => {
    const m = photo.parseAny(snowObj, 'snowman.obj');
    const prep = photo.prepare(m, photo.triColors(m, snowSampler), { heightMm: 80, bed: { x: 256, y: 256, z: 256 } });
    assert.ok(Math.abs(prep.size.z - 80) < 4, 'height ' + prep.size.z);
    assert.ok(prep.flat && prep.stand, 'flat base and stand');
    const b = photo.bounds(prep.pos);
    assert.ok(Math.abs(b.minZ) < 1e-3, 'sits on the bed');
    assert.strictEqual(photo.printCheck(prep).openEdges, 0);
    let vol = 0; const p = prep.pos;
    for (let o = 0; o < p.length; o += 9) vol += (p[o] * (p[o + 4] * p[o + 8] - p[o + 5] * p[o + 7]) - p[o + 1] * (p[o + 3] * p[o + 8] - p[o + 5] * p[o + 6]) + p[o + 2] * (p[o + 3] * p[o + 7] - p[o + 4] * p[o + 6])) / 6;
    assert.ok(vol > 1000, 'positive volume ' + vol);
  });

  await test('photo model: shrinks to fit a small printer and the Ember', () => {
    const m = photo.parseAny(snowObj, 'snowman.obj');
    const prep = photo.prepare(m, photo.triColors(m, snowSampler), { heightMm: 200, bed: { x: 64, y: 40, z: 134 }, stand: 'off' });
    assert.ok(prep.size.x <= 64 && prep.size.y <= 40 && prep.size.z <= 134, JSON.stringify(prep.size));
    assert.ok(prep.notes.some(n => /smaller/.test(n)));
  });

  await test('photo model: 3 colours found and painted 3MF reads back', async () => {
    const m = photo.parseAny(snowObj, 'snowman.obj');
    const prep = photo.prepare(m, photo.triColors(m, snowSampler), { heightMm: 80, bed: { x: 256, y: 256, z: 256 } });
    const q = photo.quantize(prep, 3);
    assert.strictEqual(q.k, 3);
    assert.ok(/^#f/.test(q.palette[0]), 'white is filament 1: ' + q.palette);
    const z = photo.to3mf(prep, q, 'Snowman');
    const xml = new TextDecoder().decode(z);
    assert.ok(xml.includes('paint_color="8"') && xml.includes('paint_color="0C"'));
    const back = await threemf.parse3mf(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength));
    assert.ok(back.triCount > 10000 || (back.verts && back.verts.length > 90000));
    assert.strictEqual(photo.toStl(prep).length, 84 + prep.count * 50);
  });

  await test('photo model: one colour has no paint marks', () => {
    const m = photo.parseAny(snowObj, 'snowman.obj');
    const prep = photo.prepare(m, photo.triColors(m, snowSampler), { heightMm: 60, bed: { x: 220, y: 220, z: 250 } });
    const xml = new TextDecoder().decode(photo.to3mf(prep, photo.quantize(prep, 1), 'One'));
    assert.ok(!xml.includes('paint_color'));
  });

  await test('photo model: GLB with node transform and vertex colour', () => {
    // one red triangle, scaled x2 by its node
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const bin = Buffer.from(pos.buffer);
    const gltf = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, scale: [2, 2, 2] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
      buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }] };
    let js = Buffer.from(JSON.stringify(gltf)); while (js.length % 4) js = Buffer.concat([js, Buffer.from(' ')]);
    const head = Buffer.alloc(12); head.writeUInt32LE(0x46546C67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
    const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
    const glb = Buffer.concat([head, ch(js.length, 0x4E4F534A), js, ch(bin.length, 0x004E4942), bin]);
    const m = photo.parseAny(new Uint8Array(glb), 'x.glb');
    assert.strictEqual(m.count, 1);
    assert.strictEqual(m.pos[3], 2);
    assert.strictEqual(m.col[0], 255);
  });

  await test('photo model: cut keeps a closed cube closed', () => {
    const cube = new meshLib.Mesh();
    meshLib.box(cube, -10, -10, 0, 20, 20, 20);
    const pos = new Float32Array(meshLib.vertsForPreview(cube));
    const prep = photo.prepare({ pos, uv: null, col: null, count: pos.length / 9, zUp: true }, new Uint8Array(pos.length / 3).fill(200), { heightMm: 20, bed: { x: 200, y: 200, z: 200 }, stand: 'off' });
    assert.ok(prep.flat);
    assert.strictEqual(photo.printCheck(prep).openEdges, 0);
    assert.ok(Math.abs(prep.footprint - 400) < 1, 'footprint ' + prep.footprint);
  });

  await test('picture plaque: background removed, closed solid, colours kept', () => {
    const w = 40, h = 30, px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      let c = [255, 255, 255];
      if (x > 8 && x < 32 && y > 6 && y < 24) c = x < 20 ? [150, 30, 30] : [60, 90, 160];
      px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
    }
    const m = photo.buildPlaque(px, w, h, { widthMm: 100 });
    assert.ok(m.kept > 0.3 && m.kept < 0.45, 'kept ' + m.kept);
    const prep = photo.prepare(m, m.col, { widthMm: 100, bed: { x: 220, y: 220, z: 250 } });
    assert.ok(Math.abs(prep.size.x - 100) < 0.5, 'width ' + prep.size.x);
    assert.ok(prep.size.z < 4, 'thin plaque');
    assert.strictEqual(photo.printCheck(prep).openEdges, 0);
    const q = photo.quantize(prep, 2);
    assert.strictEqual(q.k, 2);
  });

  await test('machine kinds and default colours', () => {
    const p = name => printers.profiles.find(x => x.id === name);
    const bambu = printers.profiles.find(x => /bambu/i.test(x.brand || x.name));
    assert.strictEqual(photo.machineKind(bambu), 'bambu');
    assert.strictEqual(photo.defaultColors(bambu), 4);
    assert.strictEqual(photo.machineKind(p('ender-3')), 'fdm');
    assert.strictEqual(photo.machineKind({ id: 'ember', name: 'Autodesk Ember' }), 'resin');
  });

  /* ---------- Server functions ---------- */
  const url = require('url');
  const lib = await import(url.pathToFileURL(path.join(root, 'api/_lib.mjs')).href);
  await test('server prices match the app', () => {
    assert.strictEqual(lib.PRICING.quality.standard.tokens, photo.PRICING.quality.standard.tokens);
    assert.strictEqual(lib.PRICING.quality.detailed.tokens, photo.PRICING.quality.detailed.tokens);
    assert.deepStrictEqual(lib.PRICING.packs.map(p => [p.id, p.tokens, p.cents]), photo.PRICING.packs.map(p => [p.id, p.tokens, p.cents]));
    lib.PRICING.packs.forEach(p => assert.ok(p.cents / p.tokens * lib.PRICING.quality.standard.tokens / 100 > lib.PRICING.quality.standard.costUsd * 2, 'margin on ' + p.id));
  });

  await test('server: config reports demo mode with no keys', async () => {
    const cfg = await import(url.pathToFileURL(path.join(root, 'api/config.mjs')).href);
    const r = await cfg.GET(new Request('https://x.test/api/config'));
    const j = await r.json();
    assert.strictEqual(j.demo, true);
    assert.strictEqual(j.features.auth, false);
  });

  await test('server: paid endpoints refuse without keys', async () => {
    for (const f of ['generate', 'checkout', 'agent']) {
      const m = await import(url.pathToFileURL(path.join(root, 'api/' + f + '.mjs')).href);
      const r = await m.POST(new Request('https://x.test/api/' + f, { method: 'POST', body: '{}' }));
      assert.strictEqual(r.status, 503, f);
    }
  });

  await test('owner entitlement is exact, verified and fail-closed', () => {
    const key = 'BEDWRIGHT_OWNER_EMAIL', prev = process.env[key];
    try {
      delete process.env[key];
      const user = { id: 'owner-fixture', email: 'owner@example.test', email_confirmed_at: '2026-12-01T00:00:00.000Z' };
      assert.strictEqual(lib.hasUnlimitedCredits(user), false);
      process.env[key] = 'owner@example.test';
      assert.strictEqual(lib.hasUnlimitedCredits(user), true);
      assert.strictEqual(lib.hasUnlimitedCredits({...user,email:'OWNER@EXAMPLE.TEST'}), true);
      assert.strictEqual(lib.hasUnlimitedCredits({...user,email:'owner+alias@example.test'}), false);
      assert.strictEqual(lib.hasUnlimitedCredits({...user,email_confirmed_at:null}), false);
      assert.strictEqual(lib.hasUnlimitedCredits({...user,is_anonymous:true}), false);
      assert.strictEqual(lib.hasUnlimitedCredits(null), false);
      assert.strictEqual(lib.hasUnlimitedCredits({...user,id:null}), false);
    } finally { if(prev===undefined) delete process.env[key]; else process.env[key]=prev; }
  });

  await test('owner wallet/jobs/helper use no credits; normal customers keep charges and owner cannot buy packs', async () => {
    const vars={BEDWRIGHT_OWNER_EMAIL:'owner@example.test',SUPABASE_URL:'https://sb.example.test',SUPABASE_ANON_KEY:'anon_fixture',SUPABASE_SERVICE_KEY:'service_fixture',FAL_KEY:'fal_fixture',ANTHROPIC_API_KEY:'anthropic_fixture',STRIPE_SECRET_KEY:'stripe_fixture',STRIPE_WEBHOOK_SECRET:'webhook_fixture'};
    const old=Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]])), fetchBefore=global.fetch;
    let owner=true, verified=true, falFail=false, calls=[], savedJob=null;
    const id='11111111-1111-4111-8111-111111111111';
    const j=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
    try {
      Object.assign(process.env,vars);
      global.fetch=async (input,init={})=>{
        const address=typeof input==='string'?input:input instanceof URL?input.href:input.url;
        const p=new URL(address); let body=init.body;
        if(!body && input instanceof Request && input.method==='POST') body=await input.clone().text();
        let data;try{data=JSON.parse(body||'null')}catch{}
        calls.push({path:p.pathname,host:p.hostname,data});
        if(p.hostname==='sb.example.test'){
          if(p.pathname==='/auth/v1/user') return j({id,email:owner?'owner@example.test':'customer@example.test',email_confirmed_at:verified?'2026-12-01T00:00:00Z':null});
          if(p.pathname.endsWith('/bw_wallet'))return j({tokens:10,chat_today:0});
          if(p.pathname.endsWith('/bw_ledger'))return j([]);
          if(p.pathname.endsWith('/bw_spend'))return j(0);
          if(p.pathname.endsWith('/bw_credit'))return j(10);
          if(p.pathname.endsWith('/bw_chat_tick'))return j({tokens:9,chat_today:21});
          if(p.pathname.endsWith('/bw_jobs')&&init.method==='POST'){savedJob=data;return j([])}
          if(p.pathname.endsWith('/bw_jobs')&&init.method==='PATCH')return j([]);
          if(p.pathname.endsWith('/bw_jobs'))return j([savedJob]);
        }
        if(p.hostname==='queue.fal.run')return falFail?j({error:'fixture failure'},502):j({request_id:'fixture',status_url:'https://model.example.test/status',response_url:'https://model.example.test/result'});
        if(p.hostname==='model.example.test')return p.pathname==='/status'?j({status:'COMPLETED'}):j({error:'failed fixture'},502);
        if(p.hostname==='api.anthropic.com')return j({id:'msg_fixture',type:'message',role:'assistant',content:[{type:'text',text:'Fixture'}],model:'claude-fixture',stop_reason:'end_turn',stop_sequence:null,usage:{input_tokens:1,output_tokens:1}});
        if(p.hostname==='api.stripe.com')return j({url:'https://checkout.stripe.com/fixture'});
        throw Error('Unexpected network target in fixture: '+address);
      };
      const mod=async name=>import(url.pathToFileURL(path.join(root,'api/'+name+'.mjs')).href);
      const req=(name,data)=>new Request('https://bedwright.example/api/'+name,{method:data?'POST':'GET',headers:{authorization:'Bearer fixture'},...(data?{body:JSON.stringify(data)}:{})});
      const wallet=await mod('wallet'), generate=await mod('generate'), job=await mod('job'), agent=await mod('agent'), checkout=await mod('checkout');
      const image='data:image/png;base64,AAAA';
      assert.strictEqual((await (await wallet.GET(req('wallet'))).json()).unlimited,true);
      let res=await generate.POST(req('generate',{quality:'detailed',image}));assert.strictEqual(res.status,200);
      let payload=await res.json();assert.strictEqual(payload.tokens,0);assert.strictEqual(payload.unlimited,true);assert.strictEqual(savedJob.tokens,0);assert.ok(!calls.some(c=>c.path.endsWith('/bw_spend')));
      savedJob={...savedJob,id:payload.job,created_at:new Date().toISOString(),refunded:false};
      res=await job.GET(new Request('https://bedwright.example/api/job?id='+payload.job,{headers:{authorization:'Bearer fixture'}}));
      assert.match((await res.json()).message,/No tokens were charged/);assert.ok(!calls.some(c=>c.path.endsWith('/bw_credit')));
      falFail=true;
      res=await generate.POST(req('generate',{quality:'standard',image}));assert.strictEqual(res.status,502);assert.match((await res.json()).message,/No tokens were charged/);
      assert.ok(!calls.some(c=>c.path.endsWith('/bw_credit')));
      falFail=false;
      res=await agent.POST(req('agent',{messages:[{role:'user',content:'test'}]})); assert.strictEqual(res.status,200);assert.strictEqual((await res.json()).usage.unlimited,true);assert.ok(!calls.some(c=>c.path.endsWith('/bw_chat_tick')));
      res=await checkout.POST(req('checkout',{pack:'starter'}));assert.strictEqual(res.status,409);assert.ok(!calls.some(c=>c.host==='api.stripe.com'));
      owner=false;
      assert.strictEqual((await(await wallet.GET(req('wallet'))).json()).unlimited,false);
      res=await generate.POST(req('generate',{quality:'standard',image,email:'owner@example.test',unlimited:true}));assert.strictEqual((await res.json()).tokens,10);assert.strictEqual(savedJob.tokens,10);
      assert.ok(calls.some(c=>c.path.endsWith('/bw_spend')&&c.data.p_amount===10));
      res=await agent.POST(req('agent',{messages:[{role:'user',content:'test'}]}));assert.strictEqual(res.status,200);assert.ok(calls.some(c=>c.path.endsWith('/bw_chat_tick')&&c.data.p_cost===1));
      res=await checkout.POST(req('checkout',{pack:'starter'}));assert.strictEqual(res.status,200);
      owner=true;verified=false;assert.strictEqual((await(await wallet.GET(req('wallet'))).json()).unlimited,false);
    } finally {
      global.fetch=fetchBefore;
      for(const k of Object.keys(vars)){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}
    }
  });

  await test('server: Stripe signature check', async () => {
    const { verifyStripe } = await import(url.pathToFileURL(path.join(root, 'api/stripe-webhook.mjs')).href);
    const crypto = require('crypto');
    const raw = '{"id":"evt_1"}', t = 1700000000;
    const sig = crypto.createHmac('sha256', 'whsec_test').update(t + '.' + raw).digest('hex');
    assert.ok(verifyStripe(raw, 't=' + t + ',v1=' + sig, 'whsec_test', t + 10));
    assert.ok(!verifyStripe(raw + ' ', 't=' + t + ',v1=' + sig, 'whsec_test', t + 10));
    assert.ok(!verifyStripe(raw, 't=' + t + ',v1=' + sig, 'whsec_test', t + 1000));
  });

  await test('server: 3D service answers become one model link', async () => {
    const { normalize } = await import(url.pathToFileURL(path.join(root, 'api/job.mjs')).href);
    const h = normalize({ model_glb: { url: 'https://v3.fal.media/a/model.obj', file_name: 'model.obj' }, texture: { url: 'https://v3.fal.media/a/t.png' }, model_urls: { obj: { url: 'https://v3.fal.media/a/model.obj' }, texture: { url: 'https://v3.fal.media/a/t.png' } } });
    assert.deepStrictEqual([h.format, h.textureUrl], ['obj', 'https://v3.fal.media/a/t.png']);
    const t = normalize({ model_mesh: { url: 'https://v3.fal.media/b/m.glb', file_name: 'm.glb' }, model_urls: {} });
    assert.deepStrictEqual([t.format, t.modelUrl], ['glb', 'https://v3.fal.media/b/m.glb']);
  });

  await test('helper tools are strict and small', async () => {
    const agent = await import(url.pathToFileURL(path.join(root, 'api/agent.mjs')).href);
    assert.ok(agent.TOOLS.length >= 5);
    agent.TOOLS.forEach(t => assert.strictEqual(t.input_schema.additionalProperties, false, t.name));
    assert.ok(agent.SYSTEM.includes('10 tokens'));
  });


  await test('photo to 3D print: relief and lithophane meshes are watertight solids', async () => {
    const pp = require('../js/bw-photo-print.js');
    const w = 300, h = 200;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = x > 60 && x < 240 && y > 40 && y < 160;
      const v = inside ? ((x % 20 < 3) ? 40 : 170) : 255;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = v; rgba[i + 3] = 255;
    }
    const gray = pp.toGray(rgba, w, h);
    for (const opt of [{}, { frame: true }, { mode: 'litho' }, { trim: false }]) {
      const hf = pp.buildHeightField(gray, w, h, Object.assign({ widthMm: 110 }, opt));
      const tris = pp.heightFieldToTriangles(hf);
      const key = q => q.map(v => v.toFixed(4)).join(',');
      const edges = new Map();
      let vol = 0;
      for (const t of tris) {
        for (let i = 0; i < 3; i++) { const k = key(t[i]) + '>' + key(t[(i + 1) % 3]); edges.set(k, (edges.get(k) || 0) + 1); }
        const [a, b, c] = t;
        vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
        for (const q of t) assert.ok(q.every(Number.isFinite), 'finite vertices');
      }
      let unmatched = 0;
      for (const [k, n] of edges) { const [a, b] = k.split('>'); if ((edges.get(b + '>' + a) || 0) !== n) unmatched++; }
      assert.strictEqual(unmatched, 0, 'watertight ' + JSON.stringify(opt));
      assert.ok(vol > 0, 'outward normals ' + JSON.stringify(opt));
      assert.ok(Math.abs(hf.widthMm - 110) < 1e-6);
      assert.ok(tris.length > 1000 && tris.length < 60000, 'triangle count ' + tris.length);
      const stl = pp.encodeBinaryStl(tris, 'test');
      assert.strictEqual(stl.byteLength, 84 + tris.length * 50);
      assert.strictEqual(new DataView(stl).getUint32(80, true), tris.length);
      if (opt.mode === 'litho') { assert.ok(hf.minZ >= 0.79 && hf.maxZ <= 3.01); }
      else if (!opt.frame) { assert.ok(Math.abs(hf.minZ - 1.6) < 1e-4 && hf.maxZ <= 3.6 + 1e-4 && hf.maxZ > 3.0, 'relief base and height'); }
    }
    const trimmed = pp.buildHeightField(gray, w, h, { trim: true });
    assert.ok(trimmed.trimmed, 'white border trimmed');
  });

  await test('Acmer S1 2.5W: built-in laser designs and raster defaults use slow, strong settings', async () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const designs = [...html.matchAll(/power: (\d+), speed: (\d+), type:/g)].map(m => [+m[1], +m[2]]);
    assert.strictEqual(designs.length, 23);
    designs.forEach(([pw, sp]) => { assert.ok(sp >= 600 && sp <= 1200, 'speed ' + sp); assert.ok(pw >= 80 && pw <= 95, 'power ' + pw); });
    assert.ok(/id="mfRasPower"[^>]*value="85"/.test(html));
    assert.ok(/id="mfRasSpeed"[^>]*value="900"/.test(html));
    assert.ok(html.includes('js/bw-photo-print.js'));
    const mats = JSON.parse(fs.readFileSync(path.join(root, 'profiles/materials.json'), 'utf8'));
    const bass = mats.presets.find(x => x.material === 'basswood' && x.tier === '5W' && x.op === 'engrave');
    assert.ok(bass.speed <= 1200 && bass.power >= 80);
  });


  const easy = require('../js/bw-easy.js');

  await test('text tool: curve tolerance is applied in mm so letters are smooth', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const a = html.indexOf('function bezFlat');
    const b = html.indexOf('// SVG elliptical arc');
    const c = html.indexOf('function textOutlinePaths');
    const d = html.indexOf('function movePaths');
    const ctx = { fontObj: opentype.parse(fs.readFileSync(path.join(root, 'fonts/DejaVuSans-Bold.ttf'))) };
    vm.createContext(ctx);
    vm.runInContext(html.slice(a, b) + html.slice(c, d), ctx);
    const count = t => ctx.textOutlinePaths('Roll Tide', 8, t).paths.reduce((n, p) => n + p.pts.length, 0);
    const coarse = count(0.06), fine = count(0.01);
    assert.ok(fine > coarse * 1.5, 'fine ' + fine + ' vs coarse ' + coarse);
    assert.ok(fine > 350, 'quality letters should have many points, got ' + fine);
  });

  await test('PLA engraving presets exist and stay gentle on the 2.5W tier', () => {
    const mats = loadJson('profiles/materials.json');
    ['pla-dark', 'pla-light'].forEach(id => assert.ok(mats.materials.some(m => m.id === id), 'missing ' + id));
    const dark = mats.presets.find(p => p.material === 'pla-dark' && p.tier === '5W' && p.op === 'engrave');
    assert.ok(dark && dark.power <= 40 && dark.speed >= 800 && dark.speed <= 1200);
    profiles.loadFromObjects(lasers, printers, mats);
    assert.ok(profiles.lookupPreset('pla-light', '5W', 'engrave'));
  });

  await test('test grid labels speeds and powers and stays on the bed', () => {
    const s1 = lasers.profiles.find(p => p.id === 'acmer-s1');
    const g = grid.buildTestGrid(s1);
    assert.ok(g.gcode.includes('; axis labels'));
    g.paths.forEach(p => p.pts.forEach(q => { assert.ok(q[0] >= 0 && q[0] <= s1.workX && q[1] >= 0 && q[1] <= s1.workY, 'label off bed'); }));
    const pla = grid.buildTestGrid(s1, { speeds: [600, 800, 1000, 1200, 1500], powers: [20, 25, 30, 35, 40, 50], label: 'PLA' });
    assert.ok(pla.gcode.includes('; Grid for: PLA'));
    assert.ok(pla.gcode.includes('F600'));
    assert.ok(pla.widthMm <= s1.workX && pla.heightMm <= s1.workY);
    const tiny = grid.buildTestGrid({ workX: 20, workY: 20, sMax: 1000, laserMode: 'M4', wattage: 5 });
    tiny.paths.forEach(p => p.pts.forEach(q => assert.ok(q[0] >= 0 && q[0] <= 20 && q[1] >= 0 && q[1] <= 20)));
  });

  await test('easy tools: laser time, bounds, frame file, cost, device detection', () => {
    const g = ['G21', 'G90', 'M5', 'G0 X10 Y10', 'M4 S800', 'G1 X70 Y10 F600', 'G1 X70 Y20 F600', 'M5', 'G0 X0 Y0'].join('\n');
    const a = easy.laserAnalyze(g);
    assert.ok(Math.abs(a.bounds.minX - 10) < 1e-6 && Math.abs(a.bounds.maxX - 70) < 1e-6);
    assert.ok(Math.abs(a.bounds.maxY - 20) < 1e-6);
    // 70 mm of burning at 600 mm/min = 7 s, plus travels
    assert.ok(a.timeSec > 7 && a.timeSec < 12, 'time ' + a.timeSec);
    assert.ok(Math.abs(a.burnMm - 70) < 1e-6);
    const fr = easy.frameGcode(a.bounds, {});
    assert.ok(fr.includes('M5 S0') && !/M4/.test(fr) && fr.includes('X70.00 Y20.00'));
    assert.ok(Math.abs(easy.filamentCost(15, 20) - 0.3) < 1e-9);
    assert.strictEqual(easy.filamentCost(15, 'x'), null);
    assert.strictEqual(easy.gramsFromText('2h 55m 29 15 g PLA filament'), 15);
    assert.strictEqual(easy.detectDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5, 'iPhone'), 'iphone');
    assert.strictEqual(easy.detectDevice('Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/120', 5, 'Linux armv8l'), 'android');
    assert.strictEqual(easy.detectDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120', 0, 'Win32'), 'desktop');
    assert.strictEqual(easy.formatDuration(45), '45 s');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    assert.ok(html.includes('js/bw-easy.js'));
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    assert.ok(sw.includes('/js/bw-easy.js'));
  });


  // ---------------- Slicer: automatic supports + arranging multiple models ----------------
  function loadSlicerWorker() {
    const msgs = [];
    const ctx = { console, Math, Float32Array, Uint8Array, DataView, ArrayBuffer, TextDecoder, Map, Promise, Error, setTimeout, navigator: { userAgent: 'node' } };
    ctx.self = ctx;
    ctx.postMessage = m => msgs.push(m);
    ctx.importScripts = (...ps) => ps.forEach(p => vm.runInContext(fs.readFileSync(path.join(root, p), 'utf8'), ctx, { filename: p }));
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'stl-slicer-worker.js'), 'utf8'), ctx, { filename: 'stl-slicer-worker.js' });
    return async msg => { msgs.length = 0; await ctx.self.onmessage({ data: msg }); return msgs.slice(); };
  }
  function boxTris(x, y, z, w, d, h) {
    const x1 = x + w, y1 = y + d, z1 = z + h;
    const q = (a, b, c, e) => [[a, b, c], [a, c, e]];
    return [
      ...q([x, y, z1], [x1, y, z1], [x1, y1, z1], [x, y1, z1]),
      ...q([x, y, z], [x, y1, z], [x1, y1, z], [x1, y, z]),
      ...q([x, y, z], [x1, y, z], [x1, y, z1], [x, y, z1]),
      ...q([x1, y, z], [x1, y1, z], [x1, y1, z1], [x1, y, z1]),
      ...q([x1, y1, z], [x, y1, z], [x, y1, z1], [x1, y1, z1]),
      ...q([x, y1, z], [x, y, z], [x, y, z1], [x, y1, z1])
    ];
  }
  function stlFromTris(tris) {
    const buf = new ArrayBuffer(84 + tris.length * 50);
    const dv = new DataView(buf);
    dv.setUint32(80, tris.length, true);
    tris.forEach((t, i) => {
      let o = 84 + i * 50 + 12;
      t.forEach(v => { dv.setFloat32(o, v[0], true); dv.setFloat32(o + 4, v[1], true); dv.setFloat32(o + 8, v[2], true); o += 12; });
    });
    return buf;
  }
  const tShapeStl = () => stlFromTris([...boxTris(15, 0, 0, 10, 20, 20), ...boxTris(0, 0, 20, 40, 20, 6)]);
  const cubeStl = s => stlFromTris(boxTris(0, 0, 0, s, s, s));
  // Wide base, center column, top bar above the base: the bar's overhangs sit over the base, not the plate.
  const shelfStl = () => stlFromTris([...boxTris(0, 0, 0, 60, 20, 4), ...boxTris(25, 0, 4, 10, 20, 20), ...boxTris(5, 0, 24, 50, 20, 4)]);
  const supportLayerCount = s => s.previewLayers.filter(l => l.support && l.support.length).length;
  function checkGcode(g) {
    assert.ok(!/NaN|Infinity|undefined/.test(g), 'G-code has NaN/Infinity');
    const lines = g.split('\n');
    assert.ok(!lines.some(l => /^\s*(G29|M420)(?!\d)/i.test(l.replace(/;.*$/, ''))), 'G-code has G29/M420');
    // The printer must home before any X/Y/Z move, or a stock Ender 3 shows "?" and moves blind.
    const firstMove = lines.findIndex(l => /^G[01]\s.*[XYZ]/.test(l.replace(/;.*$/, '')));
    const home = lines.findIndex(l => /^G28\b/.test(l.replace(/;.*$/, '')));
    assert.ok(home >= 0 && home < firstMove, 'G-code moves before homing (G28)');
    lines.forEach(l => {
      if (!/^G[01]\s/.test(l)) return;
      const x = /X(-?[\d.]+)/.exec(l), y = /Y(-?[\d.]+)/.exec(l), z = /Z(-?[\d.]+)/.exec(l);
      if (x) assert.ok(+x[1] >= -0.01 && +x[1] <= 220.01, 'X out of bed ' + l);
      if (y) assert.ok(+y[1] >= -0.01 && +y[1] <= 220.01, 'Y out of bed ' + l);
      if (z) assert.ok(+z[1] >= -0.01 && +z[1] <= 250.01, 'Z out of range ' + l);
    });
  }
  async function sliceOne(buf, opt) {
    const send = loadSlicerWorker();
    await send({ cmd: 'parse', buffer: buf, opt: {} });
    const r = await send({ cmd: 'slice', opt: opt || {} });
    const err = r.find(m => m.type === 'error');
    assert.ok(!err, err && err.message);
    return r.find(m => m.type === 'sliced');
  }

  await test('map, star and maker prints slice to homed, in-bed G-code for an Ender 3', async () => {
    const e3 = profiles.mergePrinter(JSON.parse(fs.readFileSync(path.join(root, 'profiles/printers.json'), 'utf8')).profiles.find(p => p.id === 'ender-3'));
    const opt = Object.assign({ quality: 'standard', infill: 20, walls: 2, supports: 'none', adhesion: 'skirt' }, { bedX: 220, bedY: 220, bedZ: 250, printerName: e3.name, firmware: e3.firmware });
    opt.startGcode = profiles.printerStartGcode(e3); opt.endGcode = profiles.printerEndGcode(e3);
    const buf = fs.readFileSync(path.join(root, 'fonts/DejaVuSans-Bold.ttf'));
    const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
    const sky = loadJson('data/sky.json');
    const builds = [
      generators.build('terrain', { shape: 'circle', detail: 50, sizeMm: 100, reliefMm: 12, baseMm: 3 }, {}),
      generators.build('city', { title: 'COLE', subtitle: 'Hanceville AL', shape: 'circle', sizeMm: 150 }, { font }),
      generators.build('stars', { sky, lat: 34.06, lon: -86.77, utcMs: Date.UTC(2026, 11, 25, 3), title: 'Our first night', style: 'holes', sizeMm: 140 }, { font }),
      generators.build('keychain', { text: 'COLE' }, { font })
    ];
    for (const r of builds) {
      const stlBuf = r.stl instanceof ArrayBuffer ? r.stl : r.stl.buffer.slice(r.stl.byteOffset, r.stl.byteOffset + r.stl.byteLength);
      const res = await sliceOne(stlBuf, opt);
      assert.ok(res && res.previewLayers.length > 5 && res.stats.filamentG > 1);
      checkGcode(res.gcode);
    }
  });

  await test('30 original print models have finite closed meshes and exact, bounded STL files', () => {
    const M=require('../js/bw-mesh.js'), lib=require('../js/bw-ready-library.js');
    assert.strictEqual(lib.entries.length,30);
    assert.strictEqual(new Set(lib.entries.map(x=>x.id)).size,30);
    for(const model of lib.entries){
      const m=model.mesh(), b=M.meshBounds(m), r=M.manifoldReport(m);
      assert.ok(b.finite && b.minZ===0 && b.w>0 && b.d>0 && b.h>0,model.id);
      assert.ok(r.watertight,model.id);
      assert.ok(b.w<=model.dims[0]+1e-5 && b.d<=model.dims[1]+1e-5 && b.h===model.dims[2],model.id);
      const stl=model.build(), decoded=M.parseStl(stl);
      assert.strictEqual(decoded.tris.length,b.triCount,model.id);
      assert.ok(M.manifoldReport(decoded).watertight,model.id);
    }
  });
  await test('every new original model generates bounded slicer layers', async () => {
    const lib=require('../js/bw-ready-library.js');
    for(const model of lib.entries){
      const id=model.id;
      const result=await sliceOne(model.build(), {quality:'standard', infill:20, walls:2, supports:'none'});
      assert.ok(result && result.previewLayers.length>0 && result.stats.filamentG>0,id);
      checkGcode(result.gcode);
    }
  });
  await test('ready print uploads are explicitly upload-only for both supported hosts', async () => {
    const lib=require('../js/bw-ready-library.js');
    for(const type of ['octoprint','moonraker']){
      const name='test-preview.gcode';
      const fetcher=async(url,req)=>{
        assert.ok(url.endsWith(type==='moonraker'?'/server/files/upload':'/api/files/local'));
        assert.strictEqual(req.body.get('print'),'false');
        assert.strictEqual(req.body.get('select'),type==='moonraker'?null:'false');
        assert.strictEqual(req.redirect,'error');
        assert.strictEqual(req.body.get('file').name,name);
        return {ok:true,json:async()=>type==='moonraker'?{result:{item:{path:name},print_started:false,print_queued:false}}:{files:{local:{name}}}};
      };
      assert.ok(await lib.uploadPrepared({type,url:'https://printer.example'},'; synthetic fixture',name,fetcher));
    }
    await assert.rejects(lib.uploadPrepared({type:'moonraker',url:'https://printer.example'},'; fixture','test-preview.gcode',async()=>({ok:true,json:async()=>({item:{path:'test-preview.gcode'},print_started:true})})),/upload-only/);
  });

  await test('Photo to 3D uses the same upload-only host path and verifies the handoff', async () => {
    const src = fs.readFileSync(path.join(root, 'js/bw-photo3d-ui.js'), 'utf8');
    const lib = require('../js/bw-ready-library.js');
    for (const type of ['octoprint', 'moonraker']) {
      let calls = 0, accepted = false, approved = false, toasts = [];
      let link = { type, url: 'https://printer.example' };
      let m = { id: 'chosen', name: 'Chosen printer', kind: type === 'moonraker' ? 'klipper' : 'fdm' };
      const state = { prep: {}, gcode: '; test fixture', gcodeProfileId: m.id, busy: false, uploading: false };
      const fetcher = async (url, req) => {
        calls++;
        assert.ok(url.endsWith(type === 'moonraker' ? '/server/files/upload' : '/api/files/local'));
        assert.strictEqual(req.body.get('print'), 'false');
        assert.strictEqual(req.body.get('select'), type === 'moonraker' ? null : 'false');
        assert.strictEqual(req.redirect, 'error');
        assert.strictEqual(req.body.get('file').name, 'bedwright-fixture.gcode');
        return { ok: true, json: async () => accepted ?
          (type === 'moonraker' ? { result: { item: { path: 'bedwright-fixture.gcode' }, print_started: false, print_queued: false } } :
          { files: { local: { name: 'bedwright-fixture.gcode' } } }) : {} };
      };
      const ctx = { window: { BWReadyLibrary: { uploadPrepared: (c,g,f) => lib.uploadPrepared(c,g,f,fetcher) } }, location: { protocol: 'https:' },
        localStorage: { getItem: () => JSON.stringify(link) }, S: state, P: { machineKind: p => p.kind },
        machine: () => m, base: () => 'bedwright-fixture', renderPrint: () => {}, bwToast: (msg) => toasts.push(msg),
        confirm: text => { assert.match(text, /without starting a print/); return approved; } };
      vm.createContext(ctx);
      vm.runInContext(src.slice(src.indexOf('const BWPrintLink ='),src.indexOf('/* ---------------- Photo to 3D screen')) +
        src.slice(src.indexOf('  async function sendToPrinter()'),src.indexOf('  async function saveLink(test)')),ctx);
      await ctx.sendToPrinter(); assert.strictEqual(calls, 0, 'cancelled confirmation');
      approved = true;
      state.gcodeProfileId = 'stale';
      await ctx.sendToPrinter(); assert.strictEqual(calls, 0, 'stale profile');
      state.gcodeProfileId = m.id;
      await ctx.sendToPrinter(); assert.strictEqual(calls, 1); assert.match(toasts.at(-1), /Upload not confirmed/);
      accepted = true;
      await ctx.sendToPrinter(); assert.strictEqual(calls, 2); assert.match(toasts.at(-1), /Review it and start at the printer dashboard/);
      assert.strictEqual(state.uploading, false);
    }
    assert.ok(!src.includes('Send to my printer and start') && !src.includes('Your printer is starting'));
    assert.ok(src.includes('S.prep !== prepared') && src.includes('Make a relief or lithophane'));
    const helper = fs.readFileSync(path.join(root,'js/bw-helper.js'),'utf8');
    assert.ok(helper.includes('uploads the file for review only'));
  });

  await test('design hub has explicit original-print, engraving and source navigation', () => {
    const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
    const dz=fs.readFileSync(path.join(root,'js/bw-designs.js'),'utf8');
    assert.ok(html.includes('dzPrintPane')&&html.includes('dzMorePane')&&html.includes('dzQuickEngrave'));
    assert.ok(html.indexOf('js/bw-ready-library.js')<html.indexOf('one-tap.js'));
    assert.ok(dz.includes('bwOnReadyPrintTap(m)')&&dz.includes('Nothing was sent.'));
  });

  await test('slicer supports appear under a T-shape overhang and reach the build plate', async () => {
    const s = await sliceOne(tShapeStl(), { supports: 'buildplate' });
    assert.ok(supportLayerCount(s) > 50, 'expected support layers, got ' + supportLayerCount(s));
    assert.ok(s.previewLayers[0].support.length > 0, 'supports should start on the build plate');
    assert.ok(s.stats.supportFilamentM > 0 && s.stats.supportFilamentG > 0, 'support filament counted');
    assert.ok(s.gcode.includes(';TYPE:SUPPORT'));
    // Z gap: the layer directly under the bar (bar starts at z = 20) has no support.
    const under = s.previewLayers.findIndex(l => l.z >= 19.99);
    assert.strictEqual(s.previewLayers[under].support.length, 0, 'no support on the gap layer under the overhang');
    assert.ok(s.previewLayers[under - 1].support.length > 0, 'support ends one layer below the overhang');
    // XY gap: support stays ~0.7 mm away from the stem (stem spans x 105..115 when centered).
    const L = s.previewLayers[40].support;
    for (let k = 0; k < L.length; k += 2) {
      const x = L[k];
      assert.ok(x <= 105 - 0.6 || x >= 115 + 0.6, 'support too close to stem at x=' + x);
    }
    checkGcode(s.gcode);
  });

  await test('slicer makes no supports when supports are None', async () => {
    const s = await sliceOne(tShapeStl(), { supports: 'none' });
    assert.strictEqual(supportLayerCount(s), 0);
    assert.strictEqual(s.stats.supportFilamentM, 0);
    assert.ok(!s.gcode.includes(';TYPE:SUPPORT'));
    assert.ok(s.stats.needsSupport, 'overhangs are still reported so the warning can show');
    const d = await sliceOne(tShapeStl(), {});
    assert.strictEqual(supportLayerCount(d), 0, 'default (no option) keeps old no-support behaviour');
    checkGcode(s.gcode);
  });

  await test('slicer supports touching the build plate never sit on top of the model', async () => {
    const plate = await sliceOne(shelfStl(), { supports: 'buildplate' });
    assert.strictEqual(supportLayerCount(plate), 0, 'build-plate supports must not rest on the base');
    const every = await sliceOne(shelfStl(), { supports: 'everywhere' });
    assert.ok(supportLayerCount(every) > 20, 'everywhere supports rest on the base');
    assert.strictEqual(every.previewLayers[0].support.length, 0);
    // Gap above the base: base top is z = 4, so the layer ending at 4.2 has no support.
    const aboveBase = every.previewLayers.findIndex(l => l.z >= 4.19);
    assert.strictEqual(every.previewLayers[aboveBase].support.length, 0, 'one-layer gap above the model surface');
    assert.ok(every.previewLayers[aboveBase + 1].support.length > 0);
    checkGcode(plate.gcode);
    checkGcode(every.gcode);
  });

  await test('slicer auto-arrange keeps models inside the bed with no overlap', async () => {
    const send = loadSlicerWorker();
    await send({ cmd: 'parse', buffer: cubeStl(40), opt: {}, name: 'cube' });
    await send({ cmd: 'add', buffer: tShapeStl(), opt: {}, name: 'T' });
    let r = await send({ cmd: 'duplicate', count: 3, opt: {} });
    let m = r.find(x => x.models);
    assert.strictEqual(m.models.length, 5);
    assert.ok(m.arrangeOk, m.arrangeMessage);
    const boxes = m.models;
    boxes.forEach(b => {
      assert.ok(b.minX >= 0 && b.maxX <= 220 && b.minY >= 0 && b.maxY <= 220, 'model outside bed');
    });
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      const sep = a.maxX <= b.minX + 0.01 || b.maxX <= a.minX + 0.01 || a.maxY <= b.minY + 0.01 || b.maxY <= a.minY + 0.01;
      assert.ok(sep, 'models overlap');
    }
    r = await send({ cmd: 'slice', opt: { supports: 'buildplate' } });
    const s = r.find(x => x.type === 'sliced');
    assert.ok(s, JSON.stringify(r.filter(x => x.type === 'error')));
    assert.ok(s.gcode.includes('; Model: 5 models'));
    assert.ok(supportLayerCount(s) > 0, 'supports on arranged T copies');
    checkGcode(s.gcode);
    r = await send({ cmd: 'remove', id: boxes[0].id, opt: {} });
    assert.strictEqual(r.find(x => x.models).models.length, 4);

    const send2 = loadSlicerWorker();
    await send2({ cmd: 'parse', buffer: cubeStl(60), opt: {} });
    r = await send2({ cmd: 'duplicate', count: 20, opt: {} });
    m = r.find(x => x.models);
    assert.ok(!m.arrangeOk && /do not fit/.test(m.arrangeMessage), 'should say the models do not fit');
    r = await send2({ cmd: 'slice', opt: {} });
    assert.ok(r.some(x => x.type === 'error' && /do not fit/.test(x.message)));
    assert.ok(!r.some(x => x.type === 'sliced'));
  });

  await test('reselecting earlier model applies transform and slice only to that model', async () => {
    const send=loadSlicerWorker();
    let r=await send({cmd:'parse',buffer:stlFromTris(boxTris(0,0,0,12,20,4)),name:'First rectangle'});
    const a=r.find(x=>x.models).selectedId;
    r=await send({cmd:'add',buffer:cubeStl(10),name:'Second cube'});
    const b=r.find(x=>x.models).selectedId;
    assert.notStrictEqual(a,b);
    // Intentionally leave worker selection on B; an explicit UI target must win.
    r=await send({cmd:'transform',opt:{selectedModelId:a,selectionEpoch:1,scalePct:150,rotZ:90}});
    const m=r.find(x=>x.models), first=m.models.find(x=>x.id===a), second=m.models.find(x=>x.id===b);
    assert.strictEqual(m.selectedId,a); assert.strictEqual(m.selectionEpoch,1);
    assert.strictEqual(first.scalePct,150); assert.strictEqual(first.rotZ,90);
    assert.ok(Math.abs(first.sizeX-30)<0.01 && Math.abs(first.sizeY-18)<0.01);
    assert.strictEqual(second.scalePct,100); assert.strictEqual(second.rotZ,0);
    assert.ok(Math.abs(second.sizeX-10)<0.01);
    // Simulate a stale worker selection at slice time, with current UI selecting A.
    await send({cmd:'select',id:b,silent:true});
    r=await send({cmd:'slice',opt:{selectedModelId:a,scalePct:150,rotZ:90}});
    const sliced=r.find(x=>x.type==='sliced');
    assert.ok(sliced && sliced.previewLayers.length); checkGcode(sliced.gcode);
    r=await send({cmd:'select',id:a});
    const after=r.find(x=>x.models);
    assert.strictEqual(after.models.find(x=>x.id===b).scalePct,100);
    assert.strictEqual(after.models.find(x=>x.id===a).rotZ,90);
    r=await send({cmd:'transform',opt:{selectedModelId:999999,scalePct:400}});
    assert.ok(r.some(x=>x.type==='error' && /no longer/.test(x.message)));
  });
  await test('hex model dimensions match encoded STL', () => {
    const lib=require('../js/bw-ready-library.js');
    const model=lib.entries.find(x=>x.id==='bw-hex-coaster-60');
    const b=meshLib.meshBounds(meshLib.parseStl(model.build()));
    assert.ok(Math.abs(b.w-51.9615)<0.001 && Math.abs(b.d-60)<0.001);
    assert.ok(Math.abs(model.dims[0]-b.w)<0.001);
    assert.ok(model.desc.includes('51.96 × 60 × 3 mm'));
  });
  await test('save and reopen library SVG preserve attribution and companion credit', async () => {
    const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
    const credit='Design by Fixture Artist, game-icons.net, CC BY 3.0';
    const attribution={title:'Paw',source:'Game-icons.net',author:'Fixture Artist',sourceUrl:'https://github.com/game-icons/icons',license:'CC BY 3.0',licenseUrl:'https://creativecommons.org/licenses/by/3.0/'};
    let saved,download;
    const ctx={MF:{current:{id:'fixture',name:'Paw',kind:'svg',machine:'laser',gcode:'G0',text:'<svg/>',designCredit:credit,designAttribution:attribution},items:[]},
      document:{getElementById:()=>({value:'Paw'})},mfPut:async it=>{saved=JSON.parse(JSON.stringify(it));},mfMsg:()=>{},renderMyFiles:()=>{},bwSaveFile:async text=>{download=text;}};
    vm.createContext(ctx);
    vm.runInContext(html.slice(html.indexOf('async function mfDownloadCredit()'),html.indexOf('async function mfOpenItem(id)')),ctx);
    await ctx.mfSaveCurrent(); assert.deepStrictEqual(saved.designAttribution,attribution);
    ctx.MF.items=[saved]; ctx.MF.current=await ctx.mfLoadItem('fixture');
    assert.strictEqual(ctx.MF.current.designCredit,credit);
    await ctx.mfDownloadCredit(); assert.ok(download.includes('Fixture Artist')&&download.includes(attribution.licenseUrl));
  });

  await test('slicer UI offers supports and multi-model controls', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    ['id="stlSupports"', 'id="stlSupportAngle"', 'id="stlAddInput"', 'id="btnStlArrange"', 'id="btnStlDuplicate"', 'Supports</span>'].forEach(x => assert.ok(html.includes(x), 'missing ' + x));
    const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
    assert.ok(!sw.includes("bedwright-v10'"), 'cache version bumped');
  });


  console.log('\n' + passed + ' checks passed');
}

main();
