#!/usr/bin/env node
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = 8765;
const DEBUG = 9223;
const chrome = process.env.CHROME || '/usr/bin/google-chrome';

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(d));
    }).on('error', reject);
  });
}

async function waitJson(url, tries) {
  for (let i = 0; i < (tries || 40); i++) {
    try { return JSON.parse(await get(url)); } catch (_) { await new Promise(r => setTimeout(r, 150)); }
  }
  throw new Error('Chrome debugger did not start');
}

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) this.events.push(msg);
    });
  }
  ready() {
    return new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
  }
  send(method, params) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  close() { try { this.ws.close(); } catch (_) {} }
}

async function evaluate(cdp, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || ''));
  return r.result.value;
}

async function main() {
  const userDir = fs.mkdtempSync('/tmp/bw-chrome-');
  const proc = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-debugging-port=' + DEBUG, '--user-data-dir=' + userDir, 'about:blank'
  ], { stdio: 'ignore' });
  const errors = [];
  try {
    const version = await waitJson('http://127.0.0.1:' + DEBUG + '/json/version');
    const pages = await waitJson('http://127.0.0.1:' + DEBUG + '/json/list');
    const page = pages.find(p => p.type === 'page') || pages[0];
    const cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Console.enable');
    cdp.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push((msg.params.args || []).map(a => a.value || a.description).join(' '));
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        errors.push(msg.params.exceptionDetails.text + ' ' + ((msg.params.exceptionDetails.exception || {}).description || ''));
      }
    });
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/' });
    await new Promise(r => setTimeout(r, 1800));

    const title = await evaluate(cdp, 'document.title');
    if (!/Laser/.test(title)) throw new Error('Unexpected title: ' + title);

    const laserCount = await evaluate(cdp, 'document.getElementById("laserProfileSelect").options.length');
    if (laserCount < 12) throw new Error('Laser picker missing profiles: ' + laserCount);
    const printerCount = await evaluate(cdp, 'document.getElementById("printerProfileSelect").options.length');
    if (printerCount < 15) throw new Error('Printer picker missing profiles: ' + printerCount);

    const tab = await evaluate(cdp, 'document.getElementById("laserMode").textContent');
    if (tab.trim() !== 'Laser') throw new Error('Laser tab still branded: ' + tab);

    await evaluate(cdp, `document.querySelector('#laserPhotos .photo-card').click()`);
    await new Promise(r => setTimeout(r, 800));
    const status = await evaluate(cdp, 'document.getElementById("laserTapStatus").textContent');
    if (!/G-code for/.test(status)) throw new Error('One-tap laser prepare failed: ' + status);

    const designPower = await evaluate(cdp, `(() => {
      const shown = document.querySelector('#laserSettings .val').textContent;
      return { shown, design: laserDesigns[0].power + '%', applied: BW_MAT.applied };
    })()`);
    if (designPower.applied || designPower.shown !== designPower.design) {
      throw new Error('Default material preset overrode the design: ' + JSON.stringify(designPower));
    }

    const usb = await evaluate(cdp, `(() => {
      const sel = document.getElementById('laserProfileSelect');
      sel.value = 'co2-ruida';
      sel.onchange();
      const locked = document.getElementById('btnLaserConnect').disabled;
      sel.value = 'acmer-s1';
      sel.onchange();
      return { locked, connect: document.getElementById('btnLaserConnect').disabled, connect2: document.getElementById('btnLaserConnect2').disabled };
    })()`);
    if (!usb.locked || usb.connect || usb.connect2) throw new Error('USB controls did not recover after export-only laser: ' + JSON.stringify(usb));

    await evaluate(cdp, 'bwMakeTestGrid()');
    const gridStatus = await evaluate(cdp, 'document.getElementById("testGridStatus").textContent');
    if (!/Test grid ready/.test(gridStatus)) throw new Error('Test grid failed: ' + gridStatus);

    const exportOk = await evaluate(cdp, `(() => {
      const cur = bwCurrentLaserPaths();
      const svg = BWExport.pathsToSvg(cur.paths, { name: cur.name });
      const dxf = BWExport.pathsToDxf(cur.paths);
      return svg.includes('mm') && dxf.includes('LWPOLYLINE');
    })()`);
    if (!exportOk) throw new Error('SVG/DXF export failed');

    await evaluate(cdp, `setMode('print'); setPrinter('ender');`);
    const jobCard = await evaluate(cdp, `(() => {
      document.querySelector('#enderPhotos .photo-card').click();
      const before = document.getElementById('enderJobCard').textContent;
      const sel = document.getElementById('printerProfileSelect');
      sel.value = 'prusa-mk4';
      sel.onchange();
      const after = document.getElementById('enderJobCard').textContent;
      sel.value = 'ender-3';
      sel.onchange();
      return { before, after };
    })()`);
    if (!/Ender/.test(jobCard.before) || !/MK4|Prusa/.test(jobCard.after)) {
      throw new Error('Printer job card stayed stale: ' + JSON.stringify(jobCard));
    }
    const printerTab = await evaluate(cdp, 'document.getElementById("printerEnder").textContent');
    if (!/FDM/.test(printerTab)) throw new Error('Printer tab still Ender-only: ' + printerTab);

    const slice3mf = await evaluate(cdp, `(async () => {
      const buf = BW3MF.makeCube3mf(12);
      const mesh = await BW3MF.parse3mf(buf);
      return mesh.triCount;
    })()`);
    if (slice3mf !== 12) throw new Error('Browser 3MF parse failed');

    await evaluate(cdp, `setModeFiles()`);
    const traceUi = await evaluate(cdp, '!!document.getElementById("traceCard") && !!document.getElementById("traceThreshold")');
    if (!traceUi) throw new Error('Trace UI missing');

    // Import a generated 3MF through the slicer worker path
    const parsed = await evaluate(cdp, `(async () => {
      const bytes = BW3MF.makeCube3mf(10);
      const blob = new Blob([bytes], { type: 'model/3mf' });
      const item = { id: null, name: 'cube', fileName: 'cube.3mf', kind: '3mf', machine: 'ender', created: Date.now(), blob };
      MF.current = item;
      document.getElementById('mfEditor').style.display = 'block';
      document.getElementById('mfStlOpts').style.display = 'block';
      await stlLoadItem(item);
      await new Promise(r => setTimeout(r, 800));
      return STL_STATE.meta && STL_STATE.meta.triCount;
    })()`);
    if (parsed !== 12) throw new Error('3MF did not load into slicer, triCount=' + parsed);

    await evaluate(cdp, `setMode('generators')`);
    await new Promise(r => setTimeout(r, 400));
    const genCards = await evaluate(cdp, 'document.querySelectorAll("#genGrid .gen-card").length');
    if (genCards !== 6) throw new Error('Expected 6 generator cards, got ' + genCards);
    const genIds = ['keychain', 'qr', 'tags', 'box', 'cookie', 'litho'];
    for (const id of genIds) {
      await evaluate(cdp, `bwGenOpen(${JSON.stringify(id)})`);
      await new Promise(r => setTimeout(r, id === 'litho' || id === 'cookie' || id === 'keychain' ? 900 : 500));
      const built = await evaluate(cdp, `(() => {
        const r = BW_GEN.result;
        return r && r.triCount > 8 && r.bounds && r.bounds.finite && document.getElementById('genPreview3d').width > 0;
      })()`);
      if (!built) throw new Error('Generator failed to build: ' + id + ' ' + await evaluate(cdp, 'document.getElementById("genStatus").textContent'));
    }
    await evaluate(cdp, `bwGenSendSlicer()`);
    await new Promise(r => setTimeout(r, 700));
    const sent = await evaluate(cdp, 'MF.current && MF.current.kind === "stl" && STL_STATE.meta && STL_STATE.meta.triCount > 8');
    if (!sent) throw new Error('Generator STL did not load into the slicer');

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await evaluate(cdp, `setMode('generators'); bwGenShowGallery();`);
    const mobileCards = await evaluate(cdp, 'document.querySelectorAll("#genGrid .gen-card").length');
    if (mobileCards !== 6) throw new Error('Mobile gallery missing cards');
    for (const id of genIds) {
      await evaluate(cdp, `bwGenOpen(${JSON.stringify(id)})`);
      await new Promise(r => setTimeout(r, 700));
      const builtMobile = await evaluate(cdp, 'BW_GEN.result && BW_GEN.result.triCount > 8 && BW_GEN.result.bounds.finite');
      if (!builtMobile) throw new Error('Mobile generator failed: ' + id);
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride');

    const designs = await evaluate(cdp, 'laserDesigns.length');
    if (designs !== 23) throw new Error('Expected 23 laser designs, got ' + designs);
    const allDesigns = await evaluate(cdp, `laserDesigns.every(d => { try { return generatePaths(d, "A").includes("G1"); } catch (e) { return false; } })`);
    if (!allDesigns) throw new Error('One or more built-in laser designs failed to generate');
    const prints = await evaluate(cdp, 'BW_READY_PRINTS.length');
    if (prints !== 5) throw new Error('Expected 5 ready prints, got ' + prints);

    const sliced = await evaluate(cdp, `(async () => {
      const bytes = BW3MF.makeCube3mf(12);
      const opt = bwSliceOpt({ name: 'cube', scalePct: 100, rotX: 0, rotY: 0, rotZ: 0, quality: 'draft', infill: 15, walls: 2, adhesion: 'skirt' });
      const res = await bwSliceBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), opt);
      return res.stats.layers > 0 && /G28/.test(res.gcode);
    })()`);
    if (!sliced) throw new Error('3MF cube did not slice');

    if (errors.length) throw new Error('Console errors:\\n' + errors.join('\\n'));
    console.log('browser ok');
    console.log('title:', title);
    console.log('laser profiles:', laserCount, 'printer profiles:', printerCount);
    console.log('one-tap:', status.slice(0, 80));
    cdp.close();
  } finally {
    proc.kill('SIGKILL');
  }
}

main().catch(err => { console.error(err); process.exit(1); });
