/* Design library: 10,000+ open-licence SVG designs, searchable by name and category.
   The index (designs/index.json) loads the first time the Designs tab opens; each
   thumbnail is its own small SVG, loaded lazily. A picked design can go to the laser
   workspace, the 3D badge generator, the cookie cutter generator, or be downloaded. */
'use strict';

const BW_DZ = {
  index: null,
  loading: null,
  cat: 'all',
  style: 'all',
  query: '',
  page: 1,
  perPage: 60,
  list: [],
  current: null,
  featured: null,
  kind: 'art',
  renderedArt: null,
  renderedPrint: null,
  renderedCats: null
};

function bwDzFile(id) { return 'designs/' + id[0] + '/' + id.slice(2) + '.svg'; }
function bwDzEsc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

function bwDzLoad() {
  if (BW_DZ.index) return Promise.resolve(BW_DZ.index);
  if (BW_DZ.loading) return BW_DZ.loading;
  BW_DZ.loading = fetch('designs/index.json')
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(ix => {
      // Pre-lowercase the searchable text once.
      ix.items.forEach(it => { it.push((it[1] + ' ' + (it[5] || '') + ' ' + ix.cats[it[2]].name).toLowerCase()); });
      BW_DZ.index = ix;
      BW_DZ.featured = bwDzFeatured(ix);
      return ix;
    })
    .catch(e => { BW_DZ.loading = null; throw e; });
  return BW_DZ.loading;
}

// Round-robin across categories (and sources inside each) so the first screen shows variety.
function bwDzFeatured(ix) {
  const buckets = ix.cats.map(() => ix.sources.map(() => []));
  ix.items.forEach(it => buckets[it[2]][it[3]].push(it));
  const perCat = buckets.map(srcs => {
    const out = [];
    for (let i = 0; srcs.some(a => a[i]); i++) srcs.forEach(a => { if (a[i]) out.push(a[i]); });
    return out;
  });
  const byId = new Map(ix.items.map(it => [it[0], it]));
  const res = (ix.featured || []).map(id => byId.get(id)).filter(Boolean);
  const seen = new Set(res);
  for (let i = 0; perCat.some(a => a[i]); i++) perCat.forEach(a => { if (a[i] && !seen.has(a[i])) res.push(a[i]); });
  return res;
}

function bwDzStyleOf(it) { return BW_DZ.index.sources[it[3]].style; }

function bwDzFilter() {
  const ix = BW_DZ.index;
  if (!ix) return [];
  const catIdx = BW_DZ.cat === 'all' ? -1 : ix.cats.findIndex(c => c.slug === BW_DZ.cat);
  const words = BW_DZ.query.toLowerCase().split(/\s+/).filter(Boolean);
  // Without a search, show popular designs first and mix the art sets, in every category.
  let base = !words.length ? BW_DZ.featured : ix.items;
  let list = base.filter(it => (catIdx < 0 || it[2] === catIdx) && (BW_DZ.style === 'all' || bwDzStyleOf(it) === BW_DZ.style));
  if (words.length) {
    const scored = [];
    list.forEach(it => {
      const name = it[1].toLowerCase();
      let score = 0;
      for (const w of words) {
        if (!it[6].includes(w)) return;
        if (new RegExp('(^|[ (-])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[ )s-])').test(name)) score += 3;
        else if (name.includes(w)) score += 2;
        else score += 1;
      }
      scored.push([score, name.length, it]);
    });
    scored.sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    list = scored.map(s => s[2]);
  }
  return list;
}

function bwDzRenderCats() {
  const ix = BW_DZ.index;
  const el = document.getElementById('dzCats');
  if (!ix || !el) return;
  // Category buttons are stable for the loaded index. Reuse their handlers
  // instead of rebuilding them and forcing scroll/layout on every tab visit.
  const previous = BW_DZ.renderedCats;
  if (previous && previous.index === ix) {
    if (previous.cat === BW_DZ.cat) return;
    el.querySelectorAll('button').forEach(b => {
      const on = b.dataset.category === BW_DZ.cat;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    BW_DZ.renderedCats = { index: ix, cat: BW_DZ.cat };
    return;
  }
  el.innerHTML = '';
  const all = [{ slug: 'all', name: 'All', count: ix.items.length }].concat(ix.cats.filter(c => c.count));
  all.forEach(c => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.category = c.slug;
    b.className = 'cat-tab' + (c.slug === BW_DZ.cat ? ' active' : '');
    b.setAttribute('aria-pressed', c.slug === BW_DZ.cat ? 'true' : 'false');
    b.innerHTML = bwDzEsc(c.name) + '<small>' + c.count.toLocaleString('en-US') + '</small>';
    b.onclick = () => { BW_DZ.cat = c.slug; BW_DZ.page = 1; bwDzRender(); bwDzSetHash(); };
    el.appendChild(b);
  });
  BW_DZ.renderedCats = { index: ix, cat: BW_DZ.cat };
}

function bwDzRender() {
  const ix = BW_DZ.index;
  if (!ix) return;
  const key = JSON.stringify([BW_DZ.cat, BW_DZ.style, BW_DZ.query, BW_DZ.page]);
  if (BW_DZ.renderedArt && BW_DZ.renderedArt.index === ix && BW_DZ.renderedArt.key === key) return;
  bwDzRenderCats();
  document.querySelectorAll('.dz-style').forEach(b => {
    const on = b.dataset.style === BW_DZ.style;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  BW_DZ.list = bwDzFilter();
  const grid = document.getElementById('dzGrid');
  grid.innerHTML = '';
  const show = BW_DZ.list.slice(0, BW_DZ.page * BW_DZ.perPage);
  const frag = document.createDocumentFragment();
  show.forEach(it => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dz-card' + (BW_DZ.current === it ? ' active' : '');
    b.title = it[1];
    b.innerHTML = '<img src="' + bwDzFile(it[0]) + '" alt="" loading="lazy" decoding="async" width="56" height="56"><span>' + bwDzEsc(it[1]) + '</span>';
    b.onclick = () => {
      const quick = document.getElementById('dzQuickEngrave')?.checked && ix.cats[it[2]].slug !== 'weapons';
      bwDzOpen(it, !quick);
      if (quick) bwDzToLaser();
    };
    frag.appendChild(b);
  });
  grid.appendChild(frag);
  const n = BW_DZ.list.length;
  const catName = BW_DZ.cat === 'all' ? '' : ' in ' + (ix.cats.find(c => c.slug === BW_DZ.cat) || {}).name;
  document.getElementById('dzCount').textContent = n
    ? n.toLocaleString('en-US') + ' design' + (n === 1 ? '' : 's') + catName + (BW_DZ.query ? ' matching "' + BW_DZ.query + '"' : '') + (show.length < n ? '. Showing ' + show.length + '.' : '.')
    : 'No designs match' + (BW_DZ.query ? ' "' + BW_DZ.query + '"' : '') + catName + '. Try a simpler word, or pick All.';
  document.getElementById('dzMore').style.display = show.length < n ? 'block' : 'none';
  BW_DZ.renderedArt = { index: ix, key };
}

function bwDzReadyRender() {
  const grid = document.getElementById('dzPrintGrid');
  if (!grid || typeof BW_READY_PRINTS === 'undefined') return;
  const prof = typeof bwPrinterProfile === 'function' ? bwPrinterProfile() : null;
  const machineNote = prof ? 'Selected filament printer: ' + prof.name : 'Select your filament printer on the Print tab.';
  const machineEl = document.getElementById('dzPrintMachine');
  if (machineEl.textContent !== machineNote) machineEl.textContent = machineNote;
  const L = BWBuildLibrary, cat = BW_DZ.readyCat || 'All', limit = BW_DZ.readyLimit || 24;
  const key = [BW_READY_PRINTS.length, BW_DZ.query, cat, limit].join('|');
  if (BW_DZ.renderedPrint === key) return;
  const count = document.getElementById('dzReadyCount');
  if (count) count.textContent = BW_READY_PRINTS.length + ' original 3D models';
  L.chips(document.getElementById('dzPrintCats'), BW_READY_PRINTS, cat, c => { BW_DZ.readyCat = c; BW_DZ.readyLimit = 24; bwDzReadyRender(); }, document);
  const models = L.filter(BW_READY_PRINTS, BW_DZ.query, cat);
  const r = L.gallery({ doc: document, grid, models, query: BW_DZ.query, limit, thumb: bwThumbSvg,
    onTap: m => { setPrinter('ender'); setMode('print'); bwOnReadyPrintTap(m); } });
  document.getElementById('dzPrintMore').style.display = r.shown < r.builds ? 'block' : 'none';
  document.getElementById('dzPrintEmpty').textContent = r.builds
    ? 'Showing ' + r.shown + ' of ' + r.builds + ' designs (' + models.length + ' sizes and styles).'
    : 'No matching original models. Browse more models or try another search.';
  BW_DZ.renderedPrint = key;
}
function bwDzSwitchKind(kind) {
  BW_DZ.kind=kind;
  document.querySelectorAll('.dz-kind').forEach(b=>{
    const on=b.dataset.kind===kind; b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));
  });
  ['Art','Print','More'].forEach(k=>document.getElementById('dz'+k+'Pane').style.display=k.toLowerCase()===kind?'block':'none');
  const search=document.getElementById('dzSearch');
  search.disabled=kind==='more';
  search.placeholder=kind==='print'?'Search model: bento, gridfinity, vase, hook…':'Search artwork: dog, deer, rose, tractor…';
  document.querySelectorAll('.dz-style').forEach(el=>el.style.display=kind==='art'?'':'none');
  if(kind==='print') bwDzReadyRender(); else if(kind==='art') bwDzRender();
}

function bwDzMore() { BW_DZ.page++; bwDzRender(); }

function bwDzCredit(it) {
  const ix = BW_DZ.index;
  const src = ix.sources[it[3]];
  if (it[4] >= 0) {
    const a = ix.authors[it[4]];
    if (a.license === 'CC0') return { text: 'Public domain (CC0) by ' + a.name + ', game-icons.net. No credit needed.', copy: '' };
    const line = 'Design by ' + a.name + ', game-icons.net, CC BY 3.0';
    return { text: 'Credit when you sell or share items: "' + line + '"', copy: line };
  }
  return { text: src.license + ' licence (' + src.name + '). No credit needed on engraved or printed items.', copy: '' };
}

function bwDzOpen(it, scroll) {
  BW_DZ.current = it;
  const ix = BW_DZ.index;
  const d = document.getElementById('dzDetail');
  d.style.display = 'block';
  document.getElementById('dzDetailImg').src = bwDzFile(it[0]);
  document.getElementById('dzDetailImg').alt = it[1];
  document.getElementById('dzDetailName').textContent = it[1];
  const style = bwDzStyleOf(it) === 'line' ? 'Line art: engraves as thin lines' : 'Solid: engraves as a filled shape';
  document.getElementById('dzDetailMeta').textContent = ix.cats[it[2]].name + ' · ' + style;
  const cr = bwDzCredit(it);
  const credit = document.getElementById('dzDetailCredit');
  credit.textContent = cr.text + ' ';
  if (cr.copy) {
    const b = document.createElement('a');
    b.href = '#';
    b.textContent = 'Copy credit';
    b.onclick = (e) => { e.preventDefault(); bwDzCopy(cr.copy); };
    credit.appendChild(b);
  }
  document.getElementById('dzStatus').textContent = '';
  document.querySelectorAll('.dz-card').forEach(c => c.classList.toggle('active', c.title === it[1] && c.querySelector('img').getAttribute('src') === bwDzFile(it[0])));
  bwDzSetHash();
  if (scroll) d.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function bwDzCloseDetail() {
  BW_DZ.current = null;
  document.getElementById('dzDetail').style.display = 'none';
  document.querySelectorAll('.dz-card.active').forEach(c => c.classList.remove('active'));
  bwDzSetHash();
}

function bwDzCopy(text) {
  const done = () => { if (typeof bwToast === 'function') bwToast('Credit copied.'); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => window.prompt('Copy this credit:', text));
  else window.prompt('Copy this credit:', text);
}

function bwDzSetHash() {
  let h = '#designs';
  if (BW_DZ.current) h = '#design/' + BW_DZ.current[0];
  else if (BW_DZ.cat !== 'all') h = '#designs/' + BW_DZ.cat;
  if (location.hash !== h && history.replaceState) history.replaceState(null, '', h);
}

function bwDzStatus(msg, err) {
  const el = document.getElementById('dzStatus');
  if (el) { el.textContent = msg; el.style.color = err ? '#ff5a6a' : ''; }
}

function bwDzText(it) {
  return fetch(bwDzFile(it[0])).then(r => { if (!r.ok) throw new Error('Could not load this design (HTTP ' + r.status + ').'); return r.text(); });
}

// Render the design black-on-white for tracing (cookie cutter, badge).
function bwDzGray(svgText, size) {
  size = size || 400;
  return new Promise((resolve, reject) => {
    const sized = svgText.replace(/<svg\b([^>]*)>/, (m, attrs) => '<svg' + attrs.replace(/\s(width|height)="[^"]*"/g, '') + ' width="' + size + '" height="' + size + '">');
    const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const pad = Math.round(size * 0.08);
      const c = document.createElement('canvas');
      c.width = size + pad * 2; c.height = size + pad * 2;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, pad, pad, size, size);
      URL.revokeObjectURL(url);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      resolve({ gray: BWTrace.imageToGray(data, c.width, c.height), w: c.width, h: c.height });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not draw this design.')); };
    img.src = url;
  });
}

function bwDzSlug(it) { return 'bedwright-' + it[0].slice(2); }

async function bwDzToLaser() {
  const it = BW_DZ.current; if (!it) return;
  bwDzStatus('Opening in the laser workspace…');
  try {
    const text = await bwDzText(it);
    if (BW_DZ.current !== it || document.getElementById('designsSection').style.display === 'none') return;
    const item = { id: typeof mfId === 'function' ? mfId() : null, name: it[1], fileName: bwDzSlug(it) + '.svg', kind: 'svg', machine: 'laser', created: Date.now(), text, designCredit: bwDzCredit(it).text, designAttribution: { title: it[1], source: BW_DZ.index.sources[it[3]].name, sourceUrl: BW_DZ.index.sources[it[3]].repo, author: it[4]>=0 ? BW_DZ.index.authors[it[4]].name : null, license: it[4]>=0 ? BW_DZ.index.authors[it[4]].license : BW_DZ.index.sources[it[3]].license, licenseUrl: it[4]>=0 && BW_DZ.index.authors[it[4]].license==='CC0' ? 'https://creativecommons.org/publicdomain/zero/1.0/' : BW_DZ.index.sources[it[3]].licenseUrl } };
    if (typeof setModeFiles === 'function') setModeFiles();
    MF.current = item;
    document.getElementById('mfEditor').style.display = 'block';
    document.getElementById('mfEditorTitle').textContent = 'Library design (laser)';
    document.getElementById('mfName').value = item.name;
    document.getElementById('mfLaserVectorOpts').style.display = 'block';
    document.getElementById('mfLaserRasterOpts').style.display = 'none';
    document.getElementById('mfStlOpts').style.display = 'none';
    document.getElementById('mfPreview').style.display = 'block';
    document.getElementById('mfDownloadBtn').textContent = 'Download';
    document.getElementById('mfSendBtn').style.display = 'block';
    const expRow = document.getElementById('mfLaserExportRow');
    if (expRow) expRow.style.display = 'flex';
    const bed = (typeof bwGenLaserBed === 'function') ? bwGenLaserBed() : { x: 130, y: 130 };
    const wEl = document.getElementById('mfVecWidth');
    if (wEl) wEl.value = String(Math.min(50, bed.x, bed.y));
    const modeEl = document.getElementById('mfVecMode');
    if (modeEl) modeEl.value = bwDzStyleOf(it) === 'line' ? 'line' : 'fill';
    if (typeof mfRebuild === 'function') mfRebuild();
    document.getElementById('mfEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (item.gcode) {
      if (typeof bwToast === 'function') bwToast('Preview prepared. Check the material, placement and power. Nothing was sent.');
    } else if (typeof bwToast === 'function') bwToast('Could not prepare this design. See the preview error.', true);
  } catch (e) { bwDzStatus(e.message || String(e), true); }
}

async function bwDzToGenerator(genId) {
  const it = BW_DZ.current; if (!it) return;
  bwDzStatus('Tracing the design…');
  try {
    const text = await bwDzText(it);
    const img = await bwDzGray(text, 400);
    if (genId === 'cookie') {
      BW_GEN.cookieImage = img;
      const ck = document.getElementById('genCkPicked');
      if (ck) { ck.style.display = 'block'; document.getElementById('genCkName').textContent = it[1]; }
    } else { BW_GEN.badgeImage = img; BW_GEN.badgeName = it[1]; }
    const nm = document.getElementById('genBdName');
    if (nm && genId === 'badge') nm.textContent = it[1];
    setMode('generators');
    bwGenOpen(genId);
    bwDzStatus('');
  } catch (e) { bwDzStatus(e.message || String(e), true); }
}
function bwDzToBadge() { return bwDzToGenerator('badge'); }
function bwDzToCookie() { return bwDzToGenerator('cookie'); }

async function bwDzDownload() {
  const it = BW_DZ.current; if (!it) return;
  try {
    const text = await bwDzText(it);
    await bwSaveFile(new Blob([text], { type: 'image/svg+xml' }), bwDzSlug(it) + '.svg');
  } catch (e) { bwDzStatus(e.message || String(e), true); }
}

function bwDzShow() {
  ['photoSection', 'laserSection', 'printSection', 'generatorsSection', 'filesSection'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
  document.getElementById('designsSection').style.display = 'block';
  if (typeof bwSyncTabs === 'function') bwSyncTabs('designs');
  return bwDzLoad().then(ix => {
    const t = document.getElementById('dzTotal');
    if (t) t.textContent = ix.items.length.toLocaleString('en-US');
    // Only populate the selected pane. The print gallery used to be built
    // even while hidden (and twice when Print was selected).
    bwDzSwitchKind(BW_DZ.kind);
    return ix;
  }).catch(() => {
    document.getElementById('dzCount').textContent = 'The design library could not load. Check your connection and open this tab again.';
  });
}

// Deep links: #designs, #designs/<category>, #design/<id>
function bwDzRoute(h) {
  return bwDzShow().then(ix => {
    if (!ix) return;
    if (h !== 'designs') {
      // A link to one category or design starts from a clean view, so the design is in the grid.
      BW_DZ.query = ''; BW_DZ.style = 'all';
      const box = document.getElementById('dzSearch');
      if (box) box.value = '';
      bwDzSwitchKind('art');
    }
    if (h.indexOf('design/') === 0) {
      const id = h.slice(7);
      const it = ix.items.find(x => x[0] === id);
      if (it) { BW_DZ.cat = ix.cats[it[2]].slug; BW_DZ.page = 1; bwDzRender(); bwDzOpen(it, false); }
    } else if (h.indexOf('designs/') === 0) {
      const slug = h.slice(8);
      if (ix.cats.some(c => c.slug === slug)) { BW_DZ.cat = slug; BW_DZ.page = 1; bwDzRender(); bwDzSetHash(); }
    }
  });
}

// Hook the Designs tab into the existing tab switcher.
(function () {
  const prev = setMode;
  setMode = function (m) {
    if (m === 'designs') { bwDzShow(); return; }
    const ds = document.getElementById('designsSection');
    if (ds) ds.style.display = 'none';
    prev(m);
  };
  const prevFiles = setModeFiles;
  setModeFiles = function () { const ds = document.getElementById('designsSection'); if (ds) ds.style.display = 'none'; prevFiles(); };
  if (typeof setModeGenerators === 'function') {
    const prevGen = setModeGenerators;
    setModeGenerators = function () { const ds = document.getElementById('designsSection'); if (ds) ds.style.display = 'none'; prevGen(); };
  }
  let t = null;
  const search = document.getElementById('dzSearch');
  if (search) search.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => { BW_DZ.query = search.value.trim(); BW_DZ.page = 1; BW_DZ.readyLimit = 24; if(BW_DZ.kind==='print') bwDzReadyRender(); else if(BW_DZ.kind==='art') bwDzRender(); }, 150);
  });
  document.querySelectorAll('.dz-kind').forEach(b=> b.addEventListener('click',()=>bwDzSwitchKind(b.dataset.kind)));
  document.getElementById('dzPrintMore')?.addEventListener('click', () => { BW_DZ.readyLimit = (BW_DZ.readyLimit || 24) + 24; bwDzReadyRender(); });
  // One search word, opened on each model site. The sites serve their own files under their own licences.
  document.getElementById('dzOutside')?.addEventListener('input', ev => {
    const q = encodeURIComponent(ev.target.value.trim());
    document.querySelectorAll('#dzMorePane a[data-search]').forEach(a => { a.href = q ? a.dataset.search.replace('{q}', q) : a.dataset.home; });
  });
  document.getElementById('dzImportModel')?.addEventListener('click',()=>{setPrinter('ender');setMode('print');openEnderStlPicker();});
  document.getElementById('dzImportArt')?.addEventListener('click',()=>document.getElementById('dzArtInput').click());
  document.getElementById('dzArtInput')?.addEventListener('change',ev=>{
    const file=ev.target.files?.[0];
    if(!file) return;
    if(!/\.(svg|png|jpe?g|webp)$/i.test(file.name)) {
      ev.target.value=''; bwToast('Choose artwork, not machine instructions.',true); return;
    }
    setModeFiles(); mfPick(ev,'laser');
  });
  document.querySelectorAll('.dz-style').forEach(b => b.addEventListener('click', () => { BW_DZ.style = b.dataset.style; BW_DZ.page = 1; bwDzRender(); }));
})();
