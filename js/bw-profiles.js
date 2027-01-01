/* Bedwright machine profiles: JSON presets plus localStorage selection and custom overrides. */
(function (root) {
  'use strict';

  const LASER_KEY = 'bw-laser-id';
  const PRINTER_KEY = 'bw-printer-id';
  const LASER_CUSTOM_KEY = 'bw-laser-custom';
  const PRINTER_CUSTOM_KEY = 'bw-printer-custom';
  const USER_MAT_KEY = 'bw-user-materials';

  const FALLBACK_LASERS = {
    version: 1,
    defaultId: 'acmer-s1',
    profiles: [{
      id: 'acmer-s1', brand: 'Acmer', model: 'S1', name: 'Acmer S1', controller: 'grbl',
      workX: 130, workY: 130, sMax: 1000, laserMode: 'M4', baud: 115200, wattage: 6,
      wattageTier: '5W', usb: true, exportOnly: false, notes: ''
    }]
  };
  const FALLBACK_PRINTERS = {
    version: 1,
    defaultId: 'ender-3',
    profiles: [{
      id: 'ender-3', brand: 'Creality', model: 'Ender 3', name: 'Creality Ender 3', firmware: 'marlin',
      bedX: 220, bedY: 220, bedZ: 250, nozzle: 0.4, filament: 1.75, nozzleTemp: 200, bedTemp: 60,
      retract: 5, retractSpeed: 45, extruder: 'bowden', notes: ''
    }]
  };

  const state = {
    lasers: FALLBACK_LASERS,
    printers: FALLBACK_PRINTERS,
    materials: { materials: [], tiers: ['5W', '10W', '20W', '40W+'], presets: [], note: '' },
    laserId: 'acmer-s1',
    printerId: 'ender-3',
    laserCustom: {},
    printerCustom: {},
    userMaterials: []
  };

  function storageGet(key) {
    try { return root.localStorage ? root.localStorage.getItem(key) : null; } catch (_) { return null; }
  }
  function storageSet(key, val) {
    try { if (root.localStorage) root.localStorage.setItem(key, val); } catch (_) {}
  }
  function parseJson(s, fallback) {
    if (!s) return fallback;
    try { return JSON.parse(s); } catch (_) { return fallback; }
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function num(v, def) { const n = parseFloat(v); return isFinite(n) ? n : def; }

  function wattageTier(w) {
    const n = num(w, 10);
    if (n <= 7) return '5W';
    if (n <= 14) return '10W';
    if (n <= 29) return '20W';
    return '40W+';
  }

  function findProfile(list, id, fallbackId) {
    const profiles = (list && list.profiles) || [];
    return profiles.find(p => p.id === id) || profiles.find(p => p.id === fallbackId) || profiles[0] || null;
  }

  function mergeLaser(base, custom) {
    const p = Object.assign({}, base, custom || {});
    p.workX = Math.max(20, num(p.workX, 130));
    p.workY = Math.max(20, num(p.workY, 130));
    p.sMax = Math.max(1, Math.round(num(p.sMax, 1000)));
    p.wattage = Math.max(0.1, num(p.wattage, 10));
    p.baud = Math.max(9600, Math.round(num(p.baud, 115200)));
    p.laserMode = (p.laserMode === 'M3') ? 'M3' : 'M4';
    if (custom && custom.wattage != null && Number(custom.wattage) !== Number(base.wattage)) p.wattageTier = wattageTier(p.wattage);
    else p.wattageTier = (custom && custom.wattageTier) || base.wattageTier || wattageTier(p.wattage);
    p.exportOnly = !!p.exportOnly || p.controller === 'ruida';
    p.usb = p.exportOnly ? false : p.usb !== false;
    p.name = p.name || ((p.brand || '') + ' ' + (p.model || '')).trim() || 'Laser';
    return p;
  }

  function mergePrinter(base, custom) {
    const p = Object.assign({}, base, custom || {});
    p.bedX = Math.max(50, num(p.bedX, 220));
    p.bedY = Math.max(50, num(p.bedY, 220));
    p.bedZ = Math.max(50, num(p.bedZ, 250));
    p.nozzle = Math.max(0.1, num(p.nozzle, 0.4));
    p.filament = Math.max(1, num(p.filament, 1.75));
    p.nozzleTemp = Math.max(160, Math.min(300, Math.round(num(p.nozzleTemp, 200))));
    p.bedTemp = Math.max(0, Math.min(130, Math.round(num(p.bedTemp, 60))));
    p.retract = Math.max(0, num(p.retract, 5));
    p.retractSpeed = Math.max(10, num(p.retractSpeed, 45));
    const fw = String(p.firmware || 'marlin').toLowerCase();
    p.firmware = (fw === 'klipper' || fw === 'bambu') ? fw : 'marlin';
    p.name = p.name || ((p.brand || '') + ' ' + (p.model || '')).trim() || 'Printer';
    return p;
  }

  function laserStartGcode(p) {
    return [
      '; Bedwright laser profile: ' + p.name,
      '; Work area ' + p.workX + ' x ' + p.workY + ' mm, S0-' + p.sMax + ', ' + p.laserMode + ', ' + p.wattage + ' W',
      'G21',
      'G90',
      'M5'
    ];
  }

  function printerStartGcode(p) {
    const lines = [
      '; Bedwright printer profile: ' + p.name,
      '; Firmware: ' + p.firmware + ', bed ' + p.bedX + ' x ' + p.bedY + ' x ' + p.bedZ + ' mm',
      '; Nozzle ' + p.nozzle + ' mm, filament ' + p.filament + ' mm',
      'G21 ; millimeters',
      'G90 ; absolute positioning',
      'M82 ; absolute extrusion'
    ];
    if (p.firmware === 'klipper') {
      lines.push(
        'M140 S' + p.bedTemp + ' ; start heating bed',
        'M104 S' + p.nozzleTemp + ' ; start heating nozzle',
        'G28 ; home all axes',
        'M190 S' + p.bedTemp + ' ; wait for bed',
        'M109 S' + p.nozzleTemp + ' ; wait for nozzle',
        'G92 E0 ; reset extruder'
      );
    } else if (p.firmware === 'bambu') {
      lines.push(
        '; Bambu Lab printers usually print from Bambu Studio. This G-code is a local starting point.',
        'M140 S' + p.bedTemp,
        'M104 S' + p.nozzleTemp,
        'G28',
        'M190 S' + p.bedTemp,
        'M109 S' + p.nozzleTemp,
        'G92 E0'
      );
    } else {
      lines.push(
        'M106 S0 ; fan off for first layer',
        'M140 S' + p.bedTemp + ' ; start heating bed',
        'M104 S' + p.nozzleTemp + ' ; start heating nozzle',
        // Home while the heaters warm up, so the printer moves at once and shows real X/Y/Z instead of "?".
        'M117 Homing...',
        'G28 ; home all axes',
        'G1 Z10 F3000 ; lift the nozzle off the bed while it heats',
        'M117 Heating bed...',
        'M190 S' + p.bedTemp + ' ; wait for bed',
        'M117 Heating nozzle...',
        'M109 S' + p.nozzleTemp + ' ; wait for nozzle',
        'M117 Printing...',
        'G92 E0 ; reset extruder',
        'G1 Z2.0 F3000 ; lift Z',
        'G1 X0.1 Y20.0 Z0.3 F5000 ; move to purge line start',
        'G1 X0.1 Y' + Math.max(40, p.bedY - 20).toFixed(1) + ' Z0.3 F1500 E15 ; first purge line',
        'G1 X0.4 Y' + Math.max(40, p.bedY - 20).toFixed(1) + ' Z0.3 F5000 ; step over',
        'G1 X0.4 Y20.0 Z0.3 F1500 E30 ; second purge line',
        'G92 E0 ; reset extruder for print',
        'G1 Z2.0 F3000 ; lift Z'
      );
    }
    return lines;
  }

  // Old Bedwright files (saved before Jan 1, 2027) heated fully before homing, so a stock Ender 3 sat
  // on "?" for X/Y/Z for minutes. Rewrite such a file's start so it homes first, then waits for heat.
  // Only files Bedwright made are changed; other slicers' files are left exactly as they are.
  function upgradeStart(gcode) {
    if (typeof gcode !== 'string' || !/^\s*; Bedwright/.test(gcode)) return gcode;
    const lines = gcode.split('\n');
    const cmd = l => l.replace(/;.*$/, '').trim().split(/\s+/)[0].toUpperCase();
    const home = lines.findIndex(l => cmd(l) === 'G28');
    if (home < 0) return gcode;
    const firstMove = lines.findIndex(l => /^G[01]\b/i.test(l.replace(/;.*$/, '').trim()) && /[XYZ]/i.test(l.replace(/;.*$/, '')));
    const waits = [];
    for (let i = 0; i < home; i++) if (cmd(lines[i]) === 'M190' || cmd(lines[i]) === 'M109') waits.push(i);
    if (!waits.length && (firstMove < 0 || firstMove > home)) return gcode;
    const moved = waits.map(i => lines[i].replace(/;.*$/, '').trim());
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      if (waits.includes(i)) {
        // Start the heater without waiting; the wait moves to after homing.
        out.push(moved[waits.indexOf(i)].replace(/^M190/i, 'M140').replace(/^M109/i, 'M104') + ' ; start heating');
        continue;
      }
      if (i === home) {
        out.push('M117 Homing...', lines[i], 'G1 Z10 F3000 ; lift the nozzle off the bed while it heats');
        moved.sort((a, b) => (/^M190/i.test(a) ? 0 : 1) - (/^M190/i.test(b) ? 0 : 1)).forEach(w => {
          out.push(/^M190/i.test(w) ? 'M117 Heating bed...' : 'M117 Heating nozzle...', w + ' ; wait');
        });
        out.push('M117 Printing...');
        continue;
      }
      out.push(lines[i]);
    }
    return out.join('\n');
  }

  function printerEndGcode(p) {
    const yPark = Math.max(10, p.bedY - 5);
    if (p.firmware === 'klipper' || p.firmware === 'bambu') {
      return [
        '; End G-code',
        'G91 ; relative positioning',
        'G1 E-' + p.retract + ' F' + Math.round(p.retractSpeed * 60) + ' ; retract',
        'G1 Z10 F600 ; lift nozzle',
        'G90 ; absolute positioning',
        'G1 X0 Y' + yPark.toFixed(1) + ' F3000 ; present print',
        'M106 S0 ; fan off',
        'M104 S0 ; hotend off',
        'M140 S0 ; bed off',
        'M84 ; disable steppers'
      ];
    }
    return [
      '; End G-code',
      'G91 ; relative positioning',
      'G1 E-' + p.retract + ' F' + Math.round(p.retractSpeed * 60) + ' ; retract',
      'G1 Z10 F600 ; lift nozzle',
      'G90 ; absolute positioning',
      'G1 X0 Y' + yPark.toFixed(1) + ' F3000 ; present print forward',
      'M106 S0 ; fan off',
      'M104 S0 ; hotend off',
      'M140 S0 ; bed off',
      'M84 ; disable steppers'
    ];
  }

  function currentLaser() {
    const base = findProfile(state.lasers, state.laserId, state.lasers.defaultId);
    return mergeLaser(base || FALLBACK_LASERS.profiles[0], state.laserCustom);
  }
  function currentPrinter() {
    const base = findProfile(state.printers, state.printerId, state.printers.defaultId);
    return mergePrinter(base || FALLBACK_PRINTERS.profiles[0], state.printerCustom);
  }

  function persist() {
    storageSet(LASER_KEY, state.laserId);
    storageSet(PRINTER_KEY, state.printerId);
    storageSet(LASER_CUSTOM_KEY, JSON.stringify(state.laserCustom || {}));
    storageSet(PRINTER_CUSTOM_KEY, JSON.stringify(state.printerCustom || {}));
    storageSet(USER_MAT_KEY, JSON.stringify(state.userMaterials || []));
  }

  function restore() {
    state.laserId = storageGet(LASER_KEY) || state.lasers.defaultId || 'acmer-s1';
    state.printerId = storageGet(PRINTER_KEY) || state.printers.defaultId || 'ender-3';
    state.laserCustom = parseJson(storageGet(LASER_CUSTOM_KEY), {}) || {};
    state.printerCustom = parseJson(storageGet(PRINTER_CUSTOM_KEY), {}) || {};
    state.userMaterials = parseJson(storageGet(USER_MAT_KEY), []) || [];
    if (!Array.isArray(state.userMaterials)) state.userMaterials = [];
  }

  function setLaserId(id) {
    state.laserId = id;
    state.laserCustom = {};
    persist();
    return currentLaser();
  }
  function setPrinterId(id) {
    state.printerId = id;
    state.printerCustom = {};
    persist();
    return currentPrinter();
  }
  function saveLaserCustom(fields) {
    state.laserCustom = Object.assign({}, state.laserCustom, fields || {});
    persist();
    return currentLaser();
  }
  function savePrinterCustom(fields) {
    state.printerCustom = Object.assign({}, state.printerCustom, fields || {});
    persist();
    return currentPrinter();
  }

  function lookupPreset(material, tier, op) {
    const user = (state.userMaterials || []).find(p => p.material === material && p.tier === tier && p.op === op);
    if (user) return Object.assign({ source: 'saved' }, user);
    const hit = (state.materials.presets || []).find(p => p.material === material && p.tier === tier && p.op === op);
    return hit ? Object.assign({ source: 'library' }, hit) : null;
  }

  function saveUserPreset(preset) {
    const rec = {
      material: preset.material,
      tier: preset.tier,
      op: preset.op,
      power: Math.max(1, Math.min(100, num(preset.power, 50))),
      speed: Math.max(10, num(preset.speed, 3000)),
      passes: Math.max(1, Math.round(num(preset.passes, 1))),
      savedAt: Date.now()
    };
    state.userMaterials = (state.userMaterials || []).filter(p => !(p.material === rec.material && p.tier === rec.tier && p.op === rec.op));
    state.userMaterials.push(rec);
    persist();
    return rec;
  }

  async function loadJson(url, fallback) {
    if (typeof fetch !== 'function') return fallback;
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) return fallback;
      return await r.json();
    } catch (_) {
      return fallback;
    }
  }

  async function loadAll(base) {
    base = base || '';
    const [lasers, printers, materials] = await Promise.all([
      loadJson(base + 'profiles/lasers.json', FALLBACK_LASERS),
      loadJson(base + 'profiles/printers.json', FALLBACK_PRINTERS),
      loadJson(base + 'profiles/materials.json', state.materials)
    ]);
    if (lasers && lasers.profiles) state.lasers = lasers;
    if (printers && printers.profiles) state.printers = printers;
    if (materials && materials.presets) state.materials = materials;
    restore();
    return api;
  }

  function loadFromObjects(lasers, printers, materials) {
    if (lasers) state.lasers = lasers;
    if (printers) state.printers = printers;
    if (materials) state.materials = materials;
    restore();
    return api;
  }

  const api = {
    state,
    wattageTier,
    currentLaser,
    currentPrinter,
    setLaserId,
    setPrinterId,
    saveLaserCustom,
    savePrinterCustom,
    lookupPreset,
    saveUserPreset,
    laserStartGcode,
    printerStartGcode,
    printerEndGcode,
    upgradeStart,
    loadAll,
    loadFromObjects,
    persist,
    restore,
    mergeLaser,
    mergePrinter
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWProfiles = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
