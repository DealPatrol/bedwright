/* Bedwright easy tools: device guide, on-screen laser placement, frame file,
   laser time estimate, filament cost, share buttons, test-grid material choice.
   Own code. Works on iPhone, Android and desktop browsers. */
(function (root) {
  'use strict';

  // ---------- Device detection ----------
  function detectDevice(ua, maxTouch, platform) {
    ua = String(ua || '');
    const iPadOS = platform === 'MacIntel' && (maxTouch || 0) > 1;
    if (/iP(hone|ad|od)/.test(ua) || iPadOS) return 'iphone';
    if (/Android/i.test(ua)) return 'android';
    return 'desktop';
  }

  const GUIDES = {
    iphone: {
      title: 'iPhone / iPad',
      laser: [
        'Make or pick a design, then tap Download .gcode (or Share) and save it to Files.',
        'iPhone browsers cannot talk to a laser over USB, so the file has to reach the laser another way.',
        'Easiest: move the .gcode to your Samsung (AirDrop is not available, so use Google Drive, email to yourself, or a USB-C drive) and send it from Chrome in Bedwright, or from a computer with LaserGRBL or LightBurn.',
        'Before engraving, use "Show placement" to see where the design sits on the 130 × 130 mm bed.'
      ],
      print: [
        'Slice the model (or use Photo to 3D Print) and tap Download .gcode. On iPhone the share sheet opens; choose Save to Files.',
        'Copy the .gcode onto the Ender 3 microSD card with a Lightning or USB-C card reader.',
        'Put the card in the printer and start the print from the printer screen.'
      ]
    },
    android: {
      title: 'Android (Chrome)',
      laser: [
        'Plug the laser into the phone with a USB OTG data cable (a charge-only cable will not work).',
        'Open Bedwright in Chrome, pick a design, tap Connect laser and choose the USB device.',
        'Tap Frame to trace the outline, check placement, then confirm goggles and ventilation and tap Start.',
        'Or download the .gcode and send it with a G-code sender app.'
      ],
      print: [
        'Slice the model and tap Download .gcode.',
        'Copy the .gcode to the microSD card with a USB-C card reader.',
        'Start the print from the Ender 3 screen.'
      ]
    },
    desktop: {
      title: 'Computer',
      laser: [
        'Chrome or Edge can connect the laser over USB: pick a design, tap Connect laser, then Frame and Start.',
        'Or download the .gcode and open it in LaserGRBL (Windows) or LightBurn.',
        'Safari and Firefox cannot use USB; download the file and use a sender app.'
      ],
      print: [
        'Slice the model and download the .gcode.',
        'Copy it to the microSD card with the computer card reader.',
        'Start the print from the Ender 3 screen.'
      ]
    }
  };

  // ---------- G-code analysis (laser) ----------
  function laserAnalyze(gcode, opt) {
    const o = opt || {};
    const rapid = o.rapid || 3000;
    let x = 0, y = 0, f = 1000, abs = true, laserOn = false, power = 0;
    let time = 0, burnLen = 0, travelLen = 0;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    let sMax = o.sMax || 1000;
    String(gcode || '').split(/\r?\n/).forEach(raw => {
      const l = raw.replace(/;.*$/, '').replace(/\(.*?\)/g, '').trim().toUpperCase();
      if (!l) return;
      if (/^G90\b/.test(l)) { abs = true; return; }
      if (/^G91\b/.test(l)) { abs = false; return; }
      const words = {};
      l.replace(/([A-Z])\s*(-?\d*\.?\d+)/g, (_, k, v) => { words[k] = parseFloat(v); return ''; });
      if (words.S != null && !('G' in words && false)) power = words.S;
      if (/^M5\b/.test(l)) { laserOn = false; return; }
      if (/^M3\b/.test(l) || /^M4\b/.test(l)) { laserOn = power > 0; return; }
      if (words.G !== 0 && words.G !== 1) return;
      let nx = x, ny = y;
      if (words.X != null) nx = abs ? words.X : x + words.X;
      if (words.Y != null) ny = abs ? words.Y : y + words.Y;
      if (words.F != null && words.F > 0) f = words.F;
      const d = Math.hypot(nx - x, ny - y);
      const burning = words.G === 1 && laserOn;
      if (burning) { burnLen += d; time += d / Math.max(1, f) * 60; }
      else { travelLen += d; time += d / rapid * 60; }
      if (words.G === 1 || burning) {
        [[x, y], [nx, ny]].forEach(p => { b.minX = Math.min(b.minX, p[0]); b.maxX = Math.max(b.maxX, p[0]); b.minY = Math.min(b.minY, p[1]); b.maxY = Math.max(b.maxY, p[1]); });
      }
      x = nx; y = ny;
    });
    if (!isFinite(b.minX)) { b.minX = b.minY = b.maxX = b.maxY = 0; }
    return { timeSec: time, burnMm: burnLen, travelMm: travelLen, bounds: b, sMax };
  }

  function formatDuration(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    if (sec < 60) return sec + ' s';
    const m = Math.round(sec / 60);
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
  }

  function frameGcode(b, profile, opt) {
    const p = profile || {};
    const o = opt || {};
    const f = n => (Math.round(n * 100) / 100).toFixed(2);
    const lines = ['; Bedwright frame outline (laser off' + (o.low ? ', or S1 dot' : '') + ')', '; Box X ' + f(b.minX) + '-' + f(b.maxX) + ', Y ' + f(b.minY) + '-' + f(b.maxY), 'G21', 'G90', 'M5 S0',
      'G0 X' + f(b.minX) + ' Y' + f(b.minY)];
    if (o.low) lines.push('M3 S1');
    lines.push('G1 X' + f(b.maxX) + ' Y' + f(b.minY) + ' F3000', 'G1 X' + f(b.maxX) + ' Y' + f(b.maxY) + ' F3000',
      'G1 X' + f(b.minX) + ' Y' + f(b.maxY) + ' F3000', 'G1 X' + f(b.minX) + ' Y' + f(b.minY) + ' F3000', 'M5 S0', 'G0 X0 Y0', '; end');
    return lines.join('\n') + '\n';
  }

  function filamentCost(grams, pricePerKg) {
    const g = Number(grams), p = Number(pricePerKg);
    if (!isFinite(g) || !isFinite(p) || g < 0 || p < 0) return null;
    return g / 1000 * p;
  }

  // Pull "12.3 g" style filament weight out of slicer stats text.
  function gramsFromText(text) {
    const m = String(text || '').match(/([\d.]+)\s*g\b/);
    return m ? parseFloat(m[1]) : null;
  }

  const api = { detectDevice, GUIDES, laserAnalyze, formatDuration, frameGcode, filamentCost, gramsFromText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWEasy = api;

  // ---------- Browser UI ----------
  if (typeof document === 'undefined') return;

  function el(tag, attrs, html) {
    const e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(k => e.setAttribute(k, attrs[k]));
    if (html != null) e.innerHTML = html;
    return e;
  }
  function toast(msg, bad) { if (typeof root.bwToast === 'function') root.bwToast(msg, bad); }
  function laserProfile() {
    return (typeof root.bwLaserProfile === 'function') ? root.bwLaserProfile() : { name: 'Acmer S1', workX: 130, workY: 130, sMax: 1000 };
  }
  function save(data, name) {
    if (typeof root.bwSaveFile === 'function') return root.bwSaveFile(data, name);
    if (typeof root.bwDownload === 'function') root.bwDownload(data, name);
  }

  function currentLaserGcode() {
    try {
      if (typeof selectedLaser !== 'undefined' && selectedLaser && typeof generatePaths === 'function') {
        const text = (document.getElementById('laserText') && document.getElementById('laserText').value.trim()) || '';
        return { gcode: generatePaths(selectedLaser, text), name: selectedLaser.name || 'design' };
      }
    } catch (_) {}
    return null;
  }

  function drawPlacement(cv, a, prof) {
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    ctx.fillStyle = '#070a12'; ctx.fillRect(0, 0, W, H);
    const pad = 26;
    const bx = prof.workX || 130, by = prof.workY || 130;
    const sc = Math.min((W - pad * 2) / bx, (H - pad * 2) / by);
    const ox = (W - bx * sc) / 2, oy = (H - by * sc) / 2;
    const X = x => ox + x * sc, Y = y => oy + (by - y) * sc;
    ctx.strokeStyle = '#22e4ff'; ctx.lineWidth = 2; ctx.strokeRect(X(0), Y(by), bx * sc, by * sc);
    ctx.strokeStyle = 'rgba(148,170,210,0.16)'; ctx.lineWidth = 1;
    for (let g = 10; g < bx; g += 10) { ctx.beginPath(); ctx.moveTo(X(g), Y(0)); ctx.lineTo(X(g), Y(by)); ctx.stroke(); }
    for (let g = 10; g < by; g += 10) { ctx.beginPath(); ctx.moveTo(X(0), Y(g)); ctx.lineTo(X(bx), Y(g)); ctx.stroke(); }
    ctx.fillStyle = '#95a1b6'; ctx.font = '11px sans-serif';
    ctx.fillText('0,0', X(0) - 4, Y(0) + 14);
    ctx.fillText(bx + ' mm', X(bx) - 34, Y(0) + 14);
    const b = a.bounds;
    const inside = b.minX >= -0.01 && b.minY >= -0.01 && b.maxX <= bx + 0.01 && b.maxY <= by + 0.01;
    ctx.fillStyle = inside ? 'rgba(255,184,77,.12)' : 'rgba(255,90,106,.15)';
    ctx.fillRect(X(b.minX), Y(b.maxY), (b.maxX - b.minX) * sc, (b.maxY - b.minY) * sc);
    ctx.strokeStyle = inside ? '#ffb84d' : '#ff5a6a'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
    ctx.strokeRect(X(b.minX), Y(b.maxY), (b.maxX - b.minX) * sc, (b.maxY - b.minY) * sc);
    ctx.setLineDash([]);
    // origin marker
    ctx.fillStyle = '#3dffc2'; ctx.beginPath(); ctx.arc(X(0), Y(0), 4, 0, Math.PI * 2); ctx.fill();
    return inside;
  }

  function buildLaserCard() {
    const anchor = document.getElementById('laserSend');
    if (!anchor || document.getElementById('bwEasyLaser')) return;
    const card = el('div', { class: 'card', id: 'bwEasyLaser' });
    card.innerHTML =
      '<label>Placement, time and frame file</label>' +
      '<p class="note">Works on every device, including iPhone. Shows where the selected design will engrave on the bed and how long it takes. The frame file traces the outline with the laser off, so you can check placement from any sender.</p>' +
      '<div class="btn-row"><button type="button" id="bwEasyPlaceBtn">Show placement</button>' +
      '<button type="button" class="btn-secondary" id="bwEasyFrameBtn">Download frame .gcode</button></div>' +
      '<canvas class="preview" id="bwEasyPlaceCanvas" width="320" height="320" style="display:none; width:100%; max-width:360px; height:auto;"></canvas>' +
      '<p class="note" id="bwEasyPlaceStatus" aria-live="polite"></p>';
    anchor.parentNode.insertBefore(card, anchor);
    card.querySelector('#bwEasyPlaceBtn').onclick = () => {
      const cur = currentLaserGcode();
      const st = document.getElementById('bwEasyPlaceStatus');
      if (!cur) { st.textContent = 'Pick a laser design first.'; return; }
      const prof = laserProfile();
      const a = laserAnalyze(cur.gcode, { sMax: prof.sMax });
      const cv = document.getElementById('bwEasyPlaceCanvas');
      cv.style.display = 'block';
      const inside = drawPlacement(cv, a, prof);
      const b = a.bounds;
      st.textContent = cur.name + ': ' + (b.maxX - b.minX).toFixed(1) + ' × ' + (b.maxY - b.minY).toFixed(1) + ' mm, from X ' + b.minX.toFixed(1) + '–' + b.maxX.toFixed(1) + ', Y ' + b.minY.toFixed(1) + '–' + b.maxY.toFixed(1) +
        '. Estimated time about ' + formatDuration(a.timeSec) + '.' + (inside ? '' : ' Warning: part of it is outside the ' + prof.workX + ' × ' + prof.workY + ' mm bed.');
    };
    card.querySelector('#bwEasyFrameBtn').onclick = () => {
      const cur = currentLaserGcode();
      if (!cur) { toast('Pick a laser design first.', true); return; }
      const a = laserAnalyze(cur.gcode);
      const low = document.getElementById('laserFrameLow');
      save(frameGcode(a.bounds, laserProfile(), { low: !!(low && low.checked) }), 'bedwright-frame.gcode');
    };
  }

  function buildGuide() {
    if (document.getElementById('bwEasyGuide')) return;
    const dev = detectDevice(navigator.userAgent, navigator.maxTouchPoints, navigator.platform);
    const card = el('div', { class: 'card', id: 'bwEasyGuide' });
    const order = [dev].concat(['iphone', 'android', 'desktop'].filter(d => d !== dev));
    let html = '<label>How to run a job on your device</label><p class="note">Your device looks like: <strong>' + GUIDES[dev].title + '</strong>.</p>';
    order.forEach((d, i) => {
      const g = GUIDES[d];
      html += '<details' + (i === 0 ? ' open' : '') + ' style="margin:6px 0;"><summary style="font-weight:600; cursor:pointer;">' + g.title + (i === 0 ? ' (you)' : '') + '</summary>' +
        '<p class="note" style="margin-top:6px;"><strong>Laser engraving</strong></p><ol style="padding-left:20px; font-size:14px; line-height:1.45;">' + g.laser.map(s => '<li>' + s + '</li>').join('') + '</ol>' +
        '<p class="note"><strong>3D printing</strong></p><ol style="padding-left:20px; font-size:14px; line-height:1.45;">' + g.print.map(s => '<li>' + s + '</li>').join('') + '</ol></details>';
    });
    card.innerHTML = html;
    const faq = document.getElementById('faq');
    if (faq && faq.parentNode) faq.parentNode.insertBefore(card, faq);
    else document.body.appendChild(card);
  }

  // Test grid material choice
  const GRID_KINDS = {
    auto: null,
    low: { speeds: [400, 600, 800, 1000, 1200], powers: [50, 60, 70, 80, 90, 100], label: '2.5W wood / cardboard' },
    pla: { speeds: [600, 800, 1000, 1200, 1500], powers: [20, 25, 30, 35, 40, 50], label: 'PLA print (gentle)' },
    cardboard: { speeds: [600, 900, 1200, 1500, 2000], powers: [40, 55, 70, 85, 100], label: 'Cardboard' }
  };
  function buildGridChoice() {
    const btn = document.querySelector('button[onclick="bwMakeTestGrid()"]');
    if (!btn || document.getElementById('bwGridKind')) return;
    const wrap = el('div', {});
    wrap.innerHTML = '<span class="small-label">Grid for</span><select id="bwGridKind">' +
      '<option value="auto">Selected laser (default)</option>' +
      '<option value="low">2.5W laser on wood or cardboard</option>' +
      '<option value="cardboard">Cardboard</option>' +
      '<option value="pla">PLA 3D print (gentle, so it does not melt)</option></select>';
    btn.parentNode.insertBefore(wrap, btn);
    const orig = root.bwMakeTestGrid;
    if (typeof orig === 'function') {
      root.bwMakeTestGrid = function () {
        const kind = (document.getElementById('bwGridKind') || {}).value || 'auto';
        const k = GRID_KINDS[kind];
        if (!k || !root.BWTestGrid) return orig.apply(this, arguments);
        const laser = laserProfile();
        const grid = BWTestGrid.buildTestGrid(laser, { speeds: k.speeds, powers: k.powers, label: k.label });
        root.BW_TESTGRID = grid;
        const status = document.getElementById('testGridStatus');
        const a = laserAnalyze(grid.gcode);
        if (status) status.textContent = 'Test grid for ' + k.label + ' on ' + laser.name + ': speeds ' + k.speeds.join(', ') + ' mm/min, power ' + k.powers[0] + '–' + k.powers[k.powers.length - 1] + '%. About ' + formatDuration(a.timeSec) + '. Test on scrap.';
        const box = document.getElementById('testGridActions');
        if (box) box.style.display = 'flex';
        const cv = document.getElementById('testGridPreview');
        if (cv && typeof root.drawGcodePreview === 'function') root.drawGcodePreview(grid.gcode, cv, 'laser');
      };
    }
  }

  // Share button in My files editor
  function buildShare() {
    const dl = document.getElementById('mfDownloadBtn');
    if (!dl || document.getElementById('bwEasyShareBtn')) return;
    const b = el('button', { type: 'button', class: 'btn-secondary', id: 'bwEasyShareBtn' }, 'Share / save to Files');
    b.onclick = async () => {
      const it = (typeof MF !== 'undefined') ? MF.current : null;
      if (!it) { toast('Open a file first.', true); return; }
      const nameEl = document.getElementById('mfName');
      if (nameEl && nameEl.value.trim()) it.name = nameEl.value.trim();
      const fname = (typeof mfDownloadName === 'function') ? mfDownloadName(it) : 'bedwright.gcode';
      const data = (it.kind === 'stl' || it.kind === '3mf') ? it.blob : it.gcode;
      if (!data) { toast('Nothing to share yet.', true); return; }
      const file = new File([data], fname, { type: 'application/octet-stream' });
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
      } catch (e) { if (e && e.name === 'AbortError') return; }
      save(data, fname);
    };
    dl.parentNode.insertBefore(b, dl.nextSibling);
  }

  // Filament cost under slicer results
  function buildCost() {
    const stats = document.getElementById('stlStats');
    if (!stats || document.getElementById('bwEasyCost')) return;
    const box = el('div', { id: 'bwEasyCost', style: 'margin-top:10px;' });
    let saved = '';
    try { saved = localStorage.getItem('bw-filament-price') || ''; } catch (_) {}
    box.innerHTML = '<div class="row" style="align-items:flex-end;"><div><span class="small-label">Filament price per kg (your cost)</span><input type="number" id="bwEasyPrice" min="0" step="0.5" placeholder="e.g. 20" value="' + saved.replace(/"/g, '') + '"></div></div>' +
      '<p class="note" id="bwEasyCostOut"></p>';
    stats.parentNode.insertBefore(box, stats.nextSibling);
    const upd = () => {
      const price = document.getElementById('bwEasyPrice').value;
      try { localStorage.setItem('bw-filament-price', price); } catch (_) {}
      const g = gramsFromText(stats.textContent);
      const out = document.getElementById('bwEasyCostOut');
      if (g == null) { out.textContent = ''; return; }
      const c = price === '' ? null : filamentCost(g, price);
      out.textContent = c == null ? 'Enter your filament price to see the material cost.' : 'Material cost about ' + c.toFixed(2) + ' for ' + g + ' g (at ' + price + ' per kg).';
    };
    box.querySelector('#bwEasyPrice').oninput = upd;
    new MutationObserver(upd).observe(stats, { childList: true, subtree: true, characterData: true });
    upd();
  }

  function init() {
    try { buildLaserCard(); } catch (e) { console.warn(e); }
    try { buildGuide(); } catch (e) { console.warn(e); }
    try { buildGridChoice(); } catch (e) { console.warn(e); }
    try { buildShare(); } catch (e) { console.warn(e); }
    try { buildCost(); } catch (e) { console.warn(e); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  root.addEventListener('load', init);
})(typeof globalThis !== 'undefined' ? globalThis : this);
