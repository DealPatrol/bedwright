#!/usr/bin/env node
'use strict';
// Builds Bedwright's design library from open-licence icon sets cloned from GitHub.
//   node scripts/build-designs.js --game-icons DIR --phosphor DIR --tabler DIR --fluent DIR --states DIR
// Writes designs/<src>/*.svg, designs/index.json, the static category pages under
// designs/<slug>/ (for search engines), designs/credits/ and the sitemap.
// Only sets with a licence that allows commercial use and printing on products are read:
//   game-icons/icons     CC BY 3.0 (a few artists CC0)  attribution required
//   phosphor-icons/core  MIT
//   tabler/tabler-icons  MIT
//   coryetzkorn/state-svg-defs  MIT (US state outlines)
//   microsoft/fluentui-emoji  MIT (the one-colour "High Contrast" set only)
// Brand logos, UI-only icons (arrows, editor, system) and a few charged symbols are left out.
const fs = require('fs');
const path = require('path');
const { FEATURED, CATEGORIES, TABLER_FALLBACK, PHOSPHOR_FALLBACK, FLUENT_FALLBACK } = require('./design-taxonomy.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'designs');
const SITE = 'https://bedwright.vercel.app';
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
['game-icons', 'phosphor', 'tabler', 'fluent', 'states'].forEach(k => { if (!args[k]) { console.error('missing --' + k); process.exit(1); } });

const SOURCES = [
  { id: 'g', name: 'Game-icons.net', repo: 'https://github.com/game-icons/icons', license: 'CC BY 3.0', licenseUrl: 'https://creativecommons.org/licenses/by/3.0/', attribution: true, style: 'solid' },
  { id: 'p', name: 'Phosphor Icons', repo: 'https://github.com/phosphor-icons/core', license: 'MIT', licenseUrl: 'https://github.com/phosphor-icons/core/blob/main/LICENSE', attribution: false, style: 'solid' },
  { id: 's', name: 'Tabler Icons (filled)', repo: 'https://github.com/tabler/tabler-icons', license: 'MIT', licenseUrl: 'https://github.com/tabler/tabler-icons/blob/main/LICENSE', attribution: false, style: 'solid' },
  { id: 'u', name: 'US State outlines', repo: 'https://github.com/coryetzkorn/state-svg-defs', license: 'MIT', licenseUrl: 'https://github.com/coryetzkorn/state-svg-defs/blob/master/LICENSE', attribution: false, style: 'solid' },
  { id: 'e', name: 'Fluent Emoji (high contrast)', repo: 'https://github.com/microsoft/fluentui-emoji', license: 'MIT', licenseUrl: 'https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE', attribution: false, style: 'solid' },
  { id: 'l', name: 'Tabler Icons (line)', repo: 'https://github.com/tabler/tabler-icons', license: 'MIT', licenseUrl: 'https://github.com/tabler/tabler-icons/blob/main/LICENSE', attribution: false, style: 'line' }
];
const SRC_IDX = Object.fromEntries(SOURCES.map((s, i) => [s.id, i]));

// Charged or drug-related symbols that do not belong in a family-friendly maker library.
const BLOCK = new Set(['hammer-sickle', 'iron-cross', 'joint', 'skull-with-syringe', 'swastika', 'cannabis', 'marijuana']);
const CAT_IDX = Object.fromEntries(CATEGORIES.map((c, i) => [c.slug, i]));
const KW = CATEGORIES.map(c => new Set(c.kw.split(/\s+/)));

function tokens(name, tags) {
  const parts = name.toLowerCase().split('-');
  const out = new Set(parts);
  for (let i = 0; i < parts.length - 1; i++) out.add(parts[i] + '-' + parts[i + 1]);
  (tags || []).forEach(t => { const s = String(t).toLowerCase().trim().replace(/\s+/g, '-'); if (s) { out.add(s); s.split('-').forEach(x => out.add(x)); } });
  return out;
}
// Words that mean different things in different sets (a computer mouse, a seal stamp, a cricket bat).
const AMBIGUOUS = new Set(['mouse', 'bat', 'seal', 'bug', 'crane', 'bolt', 'mole', 'cricket', 'ram', 'jack', 'pen', 'spring', 'trunk', 'chip', 'fan', 'mint']);
// Two-word names that override their single words.
const PHRASES = {
  'baseball-bat': 'sports', 'cricket-bat': 'sports', 'bug-net': 'sports', 'butterfly-knife': 'weapons', 'bat-leth': 'weapons',
  'computer-mouse': 'tech', 'bug-droid': 'tech', 'fish-cooked': 'food', 'fried-fish': 'food', 'canned-fish': 'food', 'chicken-oven': 'food',
  'fried-shrimp': 'food', 'fish-cake': 'food', 'dog-house': 'animals', 'bird-house': 'animals', 'animal-hide': 'animals', 'seal-check': 'symbols',
  'seal-percent': 'money', 'seal-question': 'symbols', 'seal-warning': 'symbols', 'bunny-slippers': 'clothing', 'pig-money': 'money', 'horse-toy': 'games'
};
function categorize(name, tags, fallback, nameOnly) {
  const nt = tokens(name, []);
  for (const t of nt) if (t.includes('-') && PHRASES[t] && CAT_IDX[PHRASES[t]] != null) return CAT_IDX[PHRASES[t]];
  const hits = [];
  for (let i = 0; i < KW.length; i++) for (const t of nt) if (KW[i].has(t)) hits.push([i, t]);
  if (hits.length) {
    const firm = hits.find(h => !AMBIGUOUS.has(h[1]));
    if (firm) return firm[0];
    if (fallback != null && CAT_IDX[fallback] != null) return CAT_IDX[fallback];
    return hits[0][0];
  }
  if (fallback != null && CAT_IDX[fallback] != null && nameOnly) return CAT_IDX[fallback];
  const tt = tokens(name, tags);
  for (let i = 0; i < KW.length; i++) for (const t of tt) if (KW[i].has(t)) return i;
  return fallback != null && CAT_IDX[fallback] != null ? CAT_IDX[fallback] : null;
}
function title(slug) {
  const s = slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function minify(svg) {
  return svg.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?xml[^>]*>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '').replace(/\s+/g, ' ').replace(/>\s+</g, '><').replace(/\s+\/>/g, '/>').trim();
}
function write(rel, text) {
  const p = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

// Fresh output (the folder holds only generated files).
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const items = [];     // [id, name, cat, src, author, tags]
const authors = [];   // { name, license, url }
const used = new Set();
function addItem(src, slug, name, cat, svg, author, tags) {
  let id = src + '-' + slug;
  let n = 2;
  while (used.has(id)) id = src + '-' + slug + '-' + (n++);
  used.add(id);
  write(src + '/' + id.slice(2) + '.svg', svg);
  items.push([id, name, cat, SRC_IDX[src], author, (tags || []).slice(0, 8).join(' ')]);
}

// ---- US state outlines (first, so Alabama and friends lead their category).
(function states() {
  const NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'Washington DC', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
  const dir = path.join(args.states, 'SVG');
  Object.keys(NAMES).sort((a, b) => NAMES[a].localeCompare(NAMES[b])).forEach(code => {
    const f = path.join(dir, code + '.svg');
    if (!fs.existsSync(f)) return;
    const svg = minify(fs.readFileSync(f, 'utf8')).replace(/ xmlns:xlink="[^"]*"/, '').replace(/ version="1.1"/, '').replace('<svg ', '<svg fill="#000" ');
    const name = NAMES[code];
    addItem('u', code.toLowerCase() + '-' + name.toLowerCase().replace(/\s+/g, '-'), name + ' outline', CAT_IDX.states, svg, -1, ['state', 'usa', 'map', code.toLowerCase(), name.toLowerCase()]);
  });
})();

// ---- game-icons: one folder per artist; black background square + white shape.
(function gameIcons() {
  const dir = args['game-icons'];
  const lic = fs.readFileSync(path.join(dir, 'license.txt'), 'utf8');
  const named = {};
  lic.split('\n').forEach(line => {
    const m = /^- ([^,\n]+?)(?:,\s*(\S+))?(?:\s+-\s+(CC0))?\s*$/.exec(line.trim());
    if (m) named[m[1].toLowerCase().replace(/[^a-z0-9]/g, '')] = { name: m[1].trim(), url: (m[2] || '').replace(/\s+-.*$/, ''), license: m[3] ? 'CC0' : 'CC BY 3.0' };
  });
  const folders = fs.readdirSync(dir).filter(f => fs.statSync(path.join(dir, f)).isDirectory() && !f.startsWith('.'));
  folders.forEach(folder => {
    if (folder === 'badges' || folder === 'various-artists') return; // no named artist
    const key = folder.replace(/[^a-z0-9]/g, '');
    const info = named[key] || Object.values(named).find(v => key.startsWith(v.name.toLowerCase().replace(/[^a-z0-9]/g, ''))) || null;
    if (!info) { console.warn('game-icons: no licence line for', folder, '- skipped'); return; }
    let ai = authors.findIndex(a => a.name === info.name);
    if (ai < 0) { authors.push(info); ai = authors.length - 1; }
    const files = [];
    (function walk(d) { fs.readdirSync(d).forEach(f => { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.svg')) files.push(p); }); })(path.join(dir, folder));
    files.sort().forEach(p => {
      const slug = path.basename(p, '.svg');
      if (BLOCK.has(slug)) return;
      let svg = fs.readFileSync(p, 'utf8');
      svg = svg.replace('<path d="M0 0h512v512H0z"/>', '').replace(/fill="#[0-9a-fA-F]{3,6}"/g, 'fill="#000"');
      svg = minify(svg);
      if (!/<path/.test(svg)) return;
      const c0 = categorize(slug, [], null);
      const cat = c0 == null ? CAT_IDX.fantasy : c0;
      addItem('g', slug, title(slug), cat, svg, ai, []);
    });
  });
})();

// ---- Phosphor fill weight.
(function phosphor() {
  const dir = args.phosphor;
  const ts = fs.readFileSync(path.join(dir, 'src/icons.ts'), 'utf8');
  const re = /name: "([^"]+)",[\s\S]*?categories: \[([^\]]*)\],[\s\S]*?tags: \[([^\]]*)\]/g;
  let m;
  const SKIP = new Set(['SYSTEM', 'EDITOR', 'DEVELOPMENT', 'ARROWS', 'OFFICE', 'COMMUNICATION', 'BRAND']);
  while ((m = re.exec(ts))) {
    const name = m[1];
    const cats = m[2].split(',').map(s => s.trim().replace('IconCategory.', '')).filter(Boolean);
    const tags = m[3].split(',').map(s => s.trim().replace(/^"|"$/g, '')).filter(t => t && !t.startsWith('*'));
    if (cats.includes('BRAND') || /-logo$|^logo-/.test(name)) continue;
    const keep = cats.filter(c => !SKIP.has(c));
    if (!keep.length) continue;
    const file = path.join(dir, 'assets/fill', name + '-fill.svg');
    if (!fs.existsSync(file)) continue;
    let svg = minify(fs.readFileSync(file, 'utf8')).replace(/currentColor/g, '#000');
    const cat = categorize(name, tags, PHOSPHOR_FALLBACK[keep[0]], true);
    if (cat == null) continue;
    addItem('p', name, title(name), cat, svg, -1, tags);
  }
})();

// ---- Tabler: outline (line art) and filled (solid). Categories come from the outline file.
(function tabler() {
  const dir = path.join(args.tabler, 'icons');
  const meta = {};
  fs.readdirSync(path.join(dir, 'outline')).filter(f => f.endsWith('.svg')).forEach(f => {
    const raw = fs.readFileSync(path.join(dir, 'outline', f), 'utf8');
    const c = /category:\s*(.+)/.exec(raw);
    const t = /tags:\s*\[([^\]]*)\]/.exec(raw);
    meta[f.replace('.svg', '')] = { cat: c ? c[1].trim() : '', tags: t ? t[1].split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : [], raw };
  });
  const clean = raw => minify(raw).replace(/<path stroke="none" d="M0 0h24v24H0z" fill="none"\/>/g, '').replace(/currentColor/g, '#000');
  Object.keys(meta).sort().forEach(name => {
    const mt = meta[name];
    const fb = TABLER_FALLBACK[mt.cat];
    if (!fb || name.startsWith('brand-')) return;
    const nameOnly = !(mt.cat === 'Letters' || mt.cat === 'Numbers');
    const cat = nameOnly ? categorize(name, mt.tags, fb, true) : CAT_IDX.letters;
    const filled = path.join(dir, 'filled', name + '.svg');
    if (fs.existsSync(filled)) addItem('s', name, title(name), cat, clean(fs.readFileSync(filled, 'utf8')), -1, mt.tags);
    addItem('l', name, title(name) + ' (line)', cat, clean(mt.raw), -1, mt.tags);
  });
})();

// ---- Fluent Emoji, one-colour "High Contrast" drawings (no flags, keycaps or UI buttons).
(function fluent() {
  const dir = path.join(args.fluent, 'assets');
  fs.readdirSync(dir).sort().forEach(folder => {
    const base = path.join(dir, folder);
    const metaFile = path.join(base, 'metadata.json');
    if (!fs.existsSync(metaFile)) return;
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const fb = FLUENT_FALLBACK[meta.group];
    if (!fb) return;
    const slug = folder.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (/button|keycap|oclock|thirty|flag|^japanese|^input-|^regional/.test(slug) || BLOCK.has(slug)) return;
    let hc = path.join(base, 'High Contrast');
    if (!fs.existsSync(hc)) hc = path.join(base, 'Default', 'High Contrast');
    if (!fs.existsSync(hc)) return;
    const file = fs.readdirSync(hc).find(f => f.endsWith('.svg'));
    if (!file) return;
    let svg = minify(fs.readFileSync(path.join(hc, file), 'utf8')).replace(/fill="#[0-9a-fA-F]{3,6}"/g, 'fill="#000"').replace(/stroke="#[0-9a-fA-F]{3,6}"/g, 'stroke="#000"');
    const tags = (meta.keywords || []).filter(k => !/\s/.test(k) || k.length < 20);
    const cat = categorize(slug, tags, fb, true);
    addItem('e', slug, title(slug), cat, svg, -1, tags);
  });
})();

// ---- index.json used by the app.
const counts = CATEGORIES.map(() => 0);
items.forEach(it => counts[it[2]]++);
const featured = [];
FEATURED.forEach(slug => {
  const hit = items.find(it => ['g', 'p', 'u', 's', 'e'].includes(it[0][0]) && it[0].slice(2) === slug && !featured.includes(it[0]))
    || items.find(it => it[0].slice(2) === slug && !featured.includes(it[0]));
  if (hit) featured.push(hit[0]);
});
const index = {
  v: 1,
  featured,
  built: new Date().toISOString().slice(0, 10),
  sources: SOURCES,
  authors,
  cats: CATEGORIES.map((c, i) => ({ slug: c.slug, name: c.name, count: counts[i] })),
  items
};
write('index.json', JSON.stringify(index));

// ---- Static pages for search engines: one per category, a hub and credits.
const PAGE_LIMIT = 240;
function page(o) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}">
<link rel="canonical" href="${SITE}${o.path}">
<meta name="robots" content="index, follow">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Bedwright">
<meta property="og:url" content="${SITE}${o.path}">
<meta property="og:title" content="${esc(o.title)}">
<meta property="og:description" content="${esc(o.desc)}">
<meta property="og:image" content="${SITE}/img/og-image.png">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="stylesheet" href="/designs/pages.css">
${o.jsonld ? '<script type="application/ld+json">' + JSON.stringify(o.jsonld) + '</script>' : ''}
</head>
<body>
<header class="top"><a class="brand" href="/">Bedwright</a><a class="cta" href="/#designs">Open the design library</a></header>
<main>
${o.body}
</main>
<footer>Free laser and 3D print files from open-licence artwork. <a href="/designs/credits/">Credits and licences</a> · <a href="/designs/">All categories</a></footer>
</body>
</html>
`;
}
fs.writeFileSync(path.join(OUT, 'pages.css'), `@font-face{font-family:"Space Grotesk";src:url("/fonts/SpaceGrotesk-Variable.woff2") format("woff2");font-weight:300 700;font-display:swap}
*{box-sizing:border-box}html{background:#05070c;color-scheme:dark}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;background:radial-gradient(900px 520px at 8% -8%,rgba(139,108,255,.22),transparent 60%),radial-gradient(800px 480px at 100% 0%,rgba(34,228,255,.14),transparent 60%),#05070c;background-attachment:fixed;color:#eef3fb;-webkit-font-smoothing:antialiased}
a{color:#22e4ff}h1,h2,h3{font-family:"Space Grotesk",-apple-system,system-ui,sans-serif;letter-spacing:-.025em}
.top{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 16px;background:rgba(5,7,12,.75);-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border-bottom:1px solid rgba(148,170,210,.13);position:sticky;top:0;z-index:5}
.brand{color:#eef3fb;font-family:"Space Grotesk",system-ui,sans-serif;font-weight:700;font-size:20px;text-decoration:none;letter-spacing:-.03em}.brand::before{content:"";display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:9px;background:linear-gradient(120deg,#3dffc2,#22e4ff 42%,#8b6cff);box-shadow:0 0 12px rgba(34,228,255,.8);transform:rotate(45deg);vertical-align:1px}
.cta{background:linear-gradient(120deg,#3dffc2,#22e4ff 42%,#8b6cff);color:#031018;text-decoration:none;font-weight:700;padding:10px 15px;border-radius:999px;font-size:14px;white-space:nowrap}
main{max-width:1100px;margin:0 auto;padding:22px 16px 34px}h1{font-size:clamp(32px,7vw,58px);line-height:1;letter-spacing:-.04em;margin:10px 0 14px}h2{font-size:24px;margin:30px 0 12px}
.lead{font-size:17px;line-height:1.55;color:#95a1b6;max-width:720px}.lead a{color:#22e4ff}.chips{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}
.chips a{background:#131926;border:1px solid rgba(148,170,210,.24);color:#eef3fb;text-decoration:none;padding:9px 13px;border-radius:999px;font-weight:600;font-size:14px}.chips a:hover{border-color:#22e4ff}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:8px;margin-top:16px}
.grid a{background:#0d1119;border:1px solid rgba(148,170,210,.13);border-radius:16px;padding:14px 8px 9px;text-decoration:none;color:#95a1b6;font-size:12px;text-align:center}.grid a:hover{border-color:rgba(34,228,255,.5);color:#eef3fb}
.grid img{width:60px;height:60px;display:block;margin:0 auto 8px;filter:invert(1) drop-shadow(0 0 6px rgba(34,228,255,.3))}.cats{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px;margin-top:16px}
.cats a{background:#0d1119;border:1px solid rgba(148,170,210,.13);border-radius:18px;padding:16px;text-decoration:none;color:#eef3fb}.cats a:hover{border-color:rgba(34,228,255,.5)}.cats b{display:block;font-family:"Space Grotesk",system-ui,sans-serif;font-size:19px;letter-spacing:-.02em}.cats span{color:#95a1b6;font-size:14px}
.big{display:inline-block;margin-top:18px;background:linear-gradient(120deg,#3dffc2,#22e4ff 42%,#8b6cff);color:#031018;padding:15px 22px;border-radius:14px;font-weight:700;text-decoration:none;box-shadow:0 10px 30px -12px rgba(34,228,255,.8)}
footer{text-align:center;font-size:13px;color:#64708a;padding:24px 16px;line-height:1.6}footer a{color:#95a1b6}table{border-collapse:collapse;width:100%;background:#0d1119;border:1px solid rgba(148,170,210,.13);border-radius:14px;overflow:hidden}td,th{padding:10px;border-bottom:1px solid rgba(148,170,210,.13);text-align:left;font-size:14px}th{color:#95a1b6;font-weight:600}
p,li{line-height:1.6}main p,main li{color:#b8c3d8}`);

const total = items.length;
const solid = items.filter(it => SOURCES[it[3]].style === 'solid').length;
const sitemapUrls = [];
CATEGORIES.forEach((c, ci) => {
  const list = items.filter(it => it[2] === ci);
  if (!list.length) return;
  // Mix sources so the page does not open on one style only.
  const feat = list.filter(it => featured.includes(it[0]));
  const rest = list.filter(it => !featured.includes(it[0]));
  const bySrc = SOURCES.map((s, si) => rest.filter(it => it[3] === si));
  const mixed = feat.slice(0, PAGE_LIMIT);
  for (let i = 0; mixed.length < Math.min(PAGE_LIMIT, list.length); i++) bySrc.forEach(arr => { if (arr[i] && mixed.length < PAGE_LIMIT) mixed.push(arr[i]); });
  const p = '/designs/' + c.slug + '/';
  const grid = mixed.map(it => `<a href="/#design/${it[0]}"><img src="/designs/${it[0][0]}/${it[0].slice(2)}.svg" alt="${esc(it[1])} laser engraving and 3D print design" width="64" height="64" loading="lazy">${esc(it[1])}</a>`).join('\n');
  const chips = CATEGORIES.filter((o, oi) => oi !== ci && counts[oi]).map(o => `<a href="/designs/${o.slug}/">${esc(o.name)}</a>`).join('');
  const t = `${list.length.toLocaleString('en-US')} free ${c.name.toLowerCase()} designs for laser engravers and 3D printers | Bedwright`;
  const d = `${c.blurb} ${list.length.toLocaleString('en-US')} free SVG designs. Engrave on GRBL lasers, cut a stencil, or print a cookie cutter or 3D badge. No sign-up.`;
  sitemapUrls.push(p);
  write(c.slug + '/index.html', page({
    title: t, desc: d, path: p,
    jsonld: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: c.name + ' designs', url: SITE + p, description: d, isPartOf: { '@type': 'WebSite', name: 'Bedwright', url: SITE + '/' }, mainEntity: { '@type': 'ItemList', numberOfItems: list.length, itemListElement: mixed.slice(0, 30).map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it[1], url: SITE + '/#design/' + it[0] })) } },
    body: `<h1>${esc(c.name)}: ${list.length.toLocaleString('en-US')} free designs</h1>
<p class="lead">${esc(c.blurb)} Tap any design to open it in Bedwright, then engrave it with your laser, cut a matching stencil, or turn it into a cookie cutter or raised 3D badge for your printer. Everything runs on your phone.</p>
<a class="big" href="/#designs/${c.slug}">Browse all ${list.length.toLocaleString('en-US')} in the app</a>
<div class="grid">${grid}</div>
${list.length > mixed.length ? `<p class="lead">Showing ${mixed.length} of ${list.length.toLocaleString('en-US')}. <a href="/#designs/${c.slug}">See the rest in the app</a>.</p>` : ''}
<h2>More categories</h2><div class="chips">${chips}</div>`
  }));
});
write('index.html', page({
  title: `${total.toLocaleString('en-US')} free laser engraving and 3D print designs (SVG) | Bedwright`,
  desc: `Browse ${total.toLocaleString('en-US')} free SVG designs in ${CATEGORIES.filter((c, i) => counts[i]).length} categories. Engrave them on common diode lasers, or make cookie cutters and 3D badges for your printer. Commercial-use licences, no sign-up.`,
  path: '/designs/',
  jsonld: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Bedwright design library', url: SITE + '/designs/', numberOfItems: total },
  body: `<h1>${total.toLocaleString('en-US')} free designs to engrave and print</h1>
<p class="lead">${solid.toLocaleString('en-US')} solid silhouettes and ${(total - solid).toLocaleString('en-US')} line drawings from open-licence art sets that allow commercial use. Pick one, then engrave it, cut a stencil, or print a cookie cutter or 3D badge.</p>
<a class="big" href="/#designs">Open the design library</a>
<div class="cats">${CATEGORIES.map((c, i) => counts[i] ? `<a href="/designs/${c.slug}/"><b>${esc(c.name)}</b><span>${counts[i].toLocaleString('en-US')} designs · ${esc(c.blurb)}</span></a>` : '').join('')}</div>`
}));
sitemapUrls.unshift('/designs/');
const authorRows = authors.map(a => `<tr><td>${esc(a.name)}</td><td>${esc(a.license)}</td><td>${a.url ? `<a href="${esc(a.url)}" rel="nofollow">${esc(a.url)}</a>` : ''}</td><td>${items.filter(it => it[4] === authors.indexOf(a)).length}</td></tr>`).join('');
write('credits/index.html', page({
  title: 'Design credits and licences | Bedwright', desc: 'Where Bedwright\'s free designs come from, their licences, and how to credit the artists when you sell items made from them.', path: '/designs/credits/',
  body: `<h1>Credits and licences</h1>
<p class="lead">Every design in Bedwright's library comes from an open-licence art set on GitHub that allows commercial use. Bedwright removed backgrounds and recoloured the shapes black for engraving; the shapes are otherwise unchanged.</p>
<table><tr><th>Source</th><th>Licence</th><th>Designs</th><th>What you need to do</th></tr>
${SOURCES.map((s, si) => `<tr><td><a href="${s.repo}" rel="nofollow">${esc(s.name)}</a></td><td><a href="${s.licenseUrl}" rel="nofollow">${esc(s.license)}</a></td><td>${items.filter(it => it[3] === si).length.toLocaleString('en-US')}</td><td>${s.attribution ? 'Credit the artist, for example "Design by Lorc, game-icons.net, CC BY 3.0", in the listing or on a card when you sell or share items made from it.' : 'Nothing for printed or engraved items. If you share the SVG file itself, keep the MIT licence notice with it.'}</td></tr>`).join('')}
</table>
<h2>Game-icons.net artists</h2>
<table><tr><th>Artist</th><th>Licence</th><th>Link</th><th>Designs</th></tr>${authorRows}</table>
<p class="lead">Phosphor Icons: Copyright (c) 2023 Phosphor Icons, MIT licence. Tabler Icons: Copyright (c) 2020-2026 Paweł Kuna, MIT licence. Fluent Emoji: Copyright (c) Microsoft Corporation, MIT licence. US state outlines: Copyright (c) 2017 Cory Etzkorn, MIT licence. Trademarks and brand logos are not included.</p>`
}));
sitemapUrls.push('/designs/credits/');

const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${SITE}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>1.0</priority>
  </url>
${sitemapUrls.map(u => `  <url>
    <loc>${SITE}${u}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>${u === '/designs/' ? '0.9' : '0.7'}</priority>
  </url>`).join('\n')}
</urlset>
`);
console.log('designs:', total, 'solid:', solid, 'line:', total - solid);
CATEGORIES.forEach((c, i) => console.log('  ' + c.name + ': ' + counts[i]));
SOURCES.forEach((s, si) => console.log('  src ' + s.name + ': ' + items.filter(it => it[3] === si).length));
