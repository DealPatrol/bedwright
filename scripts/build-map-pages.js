#!/usr/bin/env node
/* Writes the search-engine landing pages for the premium map makers and adds them to sitemap.xml.
 * node scripts/build-map-pages.js   (run after build-designs.js, which rewrites the sitemap) */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SITE = 'https://bedwright.vercel.app';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const PAGES = [
  {
    slug: 'photo-to-3d-print', app: '/#photo',
    offers: { '@type': 'AggregateOffer', lowPrice: '0', highPrice: '29.99', priceCurrency: 'USD', offerCount: 4 },
    footer: 'Free tools need no sign-up and build every file on your device. Photo to 3D uses tokens, with free tokens for new accounts.',
    title: 'Photo to 3D Print: Turn Any Photo Into a Printable 3D Model | Bedwright',
    desc: 'Add one photo and Bedwright makes a 3D model, sizes it for your printer, flattens the base, adds a stand and splits up to 4 filament colours. Slice on your phone, send to OctoPrint or Klipper, or open in Bambu Studio. No subscription.',
    h1: 'Turn a photo into a 3D print',
    lead: 'Snap your pet, a toy or a gift idea. Bedwright builds the 3D model, then does the fiddly part for you: the right size for your printer, a flat bottom, a stand if it would tip, and colours matched to your filament slots.',
    cta: 'Make a model from a photo',
    bullets: [
      ['One photo is enough', 'Take it with your phone camera or pick one from your library. No modelling skills needed.'],
      ['Set up for your printer', 'Bedwright reads your printer\'s bed size, scales the model to fit, flattens the base and checks that it is a closed solid.'],
      ['Up to 4 colours', 'For Bambu Lab printers with an AMS, the 3MF comes with each part painted to filament 1 to 4. It also opens in PrusaSlicer and OrcaSlicer.'],
      ['Print from your phone', 'Slice for Creality, Prusa, Elegoo, Anycubic or Voron printers and send over Wi-Fi to OctoPrint or Klipper. Resin users get an STL and an Ember job card.'],
      ['A helper you can ask', 'The built-in helper changes the size or colours for you, picks settings for your printer and fixes common print problems.'],
      ['No subscription', 'Pay only for the models you make with tokens that never expire. Sizing, repair, colours and slicing are free, and a failed model refunds its tokens.']
    ],
    steps: ['Add a photo of one object on a plain background.', 'Wait a minute or two while the 3D model is made.', 'Check the preview. Change the size or colours if you like.', 'Pick your printer and press print, or download the 3MF.'],
    faq: [
      ['What photos work best?', 'One object that fills most of the picture, on a plain background with good light, seen from the front. Pets, toys, figurines, vases and keepsakes work best.'],
      ['How much does it cost?', 'A Standard model is 10 tokens and a Detailed model is 15. New accounts get 10 free tokens. Packs start at 50 tokens for $4.99, with no subscription.'],
      ['Which printers does it work with?', 'Any FDM printer that takes G-code, including Creality Ender, Prusa, Elegoo Neptune, Anycubic Kobra and Voron, Bambu Lab printers through Bambu Studio or Bambu Handy, and the Autodesk Ember resin printer.'],
      ['Can it print in more than one colour?', 'Yes. On a printer with an AMS or another multi-material unit, Bedwright groups the model\'s colours into up to 4 filaments and paints them in the 3MF.'],
      ['Will it need supports?', 'Models with parts that hang in the air do. Bedwright tells you when, and the 3MF opens in your slicer with supports one click away.']
    ]
  },
  {
    slug: '3d-terrain-map', gen: 'terrain',
    title: 'Free 3D Terrain Map STL Generator for Any Place or US State | Bedwright',
    desc: 'Turn any mountain, lake, national park or US state into a 3D-printable relief map. Real elevation data, circle, hexagon, heart or state shape, and a 4-colour filament swap guide. Free STL, no sign-up.',
    h1: '3D terrain maps of any place, ready to print',
    lead: 'Search a mountain, lake, park or your hometown, or pick a whole US state. Bedwright pulls real elevation data and builds a watertight STL on your phone, sized to your printer.',
    cta: 'Make a terrain map',
    bullets: [
      ['Any place on Earth', 'From a 3 km hiking loop to a 320 km mountain range, from public elevation data (USGS 3DEP, SRTM and others).'],
      ['Shapes that sell', 'Rectangle, circle, hexagon, heart, or cut to the exact outline of any of the 50 states.'],
      ['Multicolour without an AMS', 'Bedwright lists the layer heights for blue water, green lowlands, brown hills and white peaks. Add the filament changes in your slicer.'],
      ['Printer-ready', 'Size, relief height, base and detail are yours to set. It checks the model against your printer bed.']
    ],
    steps: ['Search a place or choose a US state.', 'Pick a shape, size and relief height.', 'Download the STL or send it to the built-in slicer.', 'Print, changing filament at the listed heights for a 4-colour map.'],
    faq: [
      ['Is the elevation data real?', 'Yes. It comes from AWS Terrain Tiles, which combine USGS 3DEP, SRTM, GMTED2010 and other public elevation sources.'],
      ['Can I sell prints of terrain maps?', 'The elevation sources are public data. Bedwright credits them on the generator; keep a credit line such as "Elevation data courtesy of the U.S. Geological Survey" with prints you sell.'],
      ['How do I print it in four colours on one spool?', 'Bedwright shows the Z heights where water, lowlands, hills and peaks begin. Add a filament change (M600) or a pause at each height in your slicer.'],
      ['What size should I print?', '150 mm with 20 mm of relief prints in a few hours on most printers. Larger maps and more detail look better on a 0.4 mm nozzle at 0.12 to 0.2 mm layers.']
    ]
  },
  {
    slug: '3d-city-map', gen: 'city',
    title: 'Free 3D City Map Generator: Street Map STL, 3MF and Laser SVG | Bedwright',
    desc: 'Make a 3D-printable or laser-engraved street map of any town from OpenStreetMap. Water, parks, buildings, a title plate and a multicolour 3MF for AMS printers. Free, no sign-up.',
    h1: 'Street maps of any town, in 3D or on the laser',
    lead: 'Type a town, campus or address. Bedwright loads every street from OpenStreetMap and builds a raised map with water, parks and a name plate, plus a matching laser engrave file.',
    cta: 'Make a city map',
    bullets: [
      ['Every street', 'Main roads, all streets, or streets and footpaths, with widths that print cleanly on a 0.4 mm nozzle.'],
      ['Multicolour 3MF', 'Base, water, parks, buildings and streets come as separate parts, so an AMS or MMU prints each in its own colour.'],
      ['Laser too', 'Download SVG or DXF with a cut outline and filled streets for wood engraving.'],
      ['Gift-ready', 'Circle, square, hexagon or heart, with a title and coordinates on a raised plate.']
    ],
    steps: ['Search a town or address.', 'Choose the radius, shape and which layers to show.', 'Edit the title and second line.', 'Download the 3MF, STL, SVG or DXF.'],
    faq: [
      ['Where does the map data come from?', 'OpenStreetMap, the free map built by volunteers. Its licence (ODbL) asks you to credit "© OpenStreetMap contributors" with maps you share or sell.'],
      ['Can I print it in colour on a single-nozzle printer?', 'Yes. The layers are stacked at different heights, so you can change filament at the heights Bedwright lists.'],
      ['How large an area can I map?', 'From a 0.5 km neighbourhood to a 5 km town centre. Buildings work best up to about 2 km.'],
      ['Does it work offline?', 'The app works offline, but loading streets needs a connection the first time.']
    ]
  },
  {
    slug: 'star-map', gen: 'stars',
    title: 'Custom Star Map Night Light STL and Laser File, Free | Bedwright',
    desc: 'Print the real night sky over any place on any date: a backlit star map plaque with star holes, constellation lines and your message. STL, 3MF, SVG and DXF. Free, no sign-up.',
    h1: 'The night sky on the night that mattered',
    lead: 'Pick a place, a date and a time. Bedwright works out which stars were overhead and builds a plaque with a hole for every star, so it glows when you put a light behind it.',
    cta: 'Make a star map',
    bullets: [
      ['Real sky positions', 'Thousands of stars from the Hipparcos-based XHIP catalogue, placed for the exact place, date and time.'],
      ['Night light or raised stars', 'Star holes that glow with an LED behind them, or raised stars for a two-colour print.'],
      ['Your words', 'A message and a second line for the place and date, on a raised plate.'],
      ['Laser version', 'Engrave the same sky on wood or slate with the SVG or DXF.']
    ],
    steps: ['Search the place and set the date, time and time zone.', 'Write your message.', 'Choose night light or raised stars, and how many stars.', 'Download and print in dark filament, or engrave it.'],
    faq: [
      ['Is it the real sky for that date?', 'Yes. Bedwright calculates where each star sat in the sky at that place and moment. Planets and the Moon are not shown.'],
      ['What makes it a night light?', 'Each star is a small hole through the plate. Print it in dark PLA and put an LED puck or string light behind it.'],
      ['What time zone should I pick?', 'The local time zone at that place on that date, including daylight saving time if it applied.'],
      ['Can I sell star maps I make?', 'Yes. The star positions are scientific data; the catalogue files are BSD-licensed and credited on the generator.']
    ]
  }
];

function page(p) {
  const url = SITE + '/' + p.slug + '/';
  const app = p.app || '/#make/' + p.gen;
  const jsonld = [
    { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Bedwright ' + p.h1, url, applicationCategory: 'DesignApplication', operatingSystem: 'Any (web browser)', offers: p.offers || { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, description: p.desc },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: p.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }
  ];
  const others = PAGES.filter(o => o !== p).map(o => '<a href="/' + o.slug + '/">' + esc(o.cta) + '</a>').join('');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.desc)}">
<link rel="canonical" href="${url}">
<meta name="robots" content="index, follow">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Bedwright">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.desc)}">
<meta property="og:image" content="${SITE}/img/og-image.png">
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="stylesheet" href="/designs/pages.css">
<style>.hero-cta{display:inline-block;background:linear-gradient(120deg,#3dffc2,#22e4ff 42%,#8b6cff);color:#031018;font-weight:700;font-size:18px;padding:16px 24px;border-radius:999px;text-decoration:none;margin:8px 0 18px;box-shadow:0 12px 34px -12px rgba(34,228,255,.85)}.feat{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px;margin:10px 0 24px}.feat div{background:#0d1119;border:1px solid rgba(148,170,210,.13);border-radius:18px;padding:16px;color:#95a1b6;line-height:1.5}.feat b{display:block;font-family:"Space Grotesk",system-ui,sans-serif;font-size:18px;letter-spacing:-.02em;margin-bottom:6px;color:#eef3fb}.steps{padding-left:22px}.steps li{margin:8px 0;font-size:16px}.steps li::marker{color:#22e4ff;font-weight:700}.faq h3{margin:20px 0 4px;font-size:18px}.faq p{margin:0;color:#95a1b6;line-height:1.55}</style>
<script type="application/ld+json">${JSON.stringify(jsonld)}</script>
</head>
<body>
<header class="top"><a class="brand" href="/">Bedwright</a><a class="cta" href="${app}">${esc(p.cta)}</a></header>
<main>
<h1>${esc(p.h1)}</h1>
<p class="lead">${esc(p.lead)}</p>
<a class="hero-cta" href="${app}">${esc(p.cta)}${p.offers ? '' : ', free'}</a>
<div class="feat">${p.bullets.map(([b, t]) => '<div><b>' + esc(b) + '</b>' + esc(t) + '</div>').join('')}</div>
<h2>How it works</h2>
<ol class="steps">${p.steps.map(s => '<li>' + esc(s) + '</li>').join('')}</ol>
<h2>Questions</h2>
<div class="faq">${p.faq.map(([q, a]) => '<h3>' + esc(q) + '</h3><p>' + esc(a) + '</p>').join('')}</div>
<div class="chips">${others}<a href="/designs/">10,000+ free designs</a></div>
</main>
<footer>${esc(p.footer || 'Bedwright is free, needs no sign-up, and builds every file on your device.')} <a href="/">Open the app</a> · <a href="/privacy/">Privacy</a> · <a href="/terms/">Terms</a></footer>
</body>
</html>
`;
}

PAGES.forEach(p => {
  fs.mkdirSync(path.join(ROOT, p.slug), { recursive: true });
  fs.writeFileSync(path.join(ROOT, p.slug, 'index.html'), page(p));
});
const smPath = path.join(ROOT, 'sitemap.xml');
let sm = fs.readFileSync(smPath, 'utf8');
const today = new Date().toISOString().slice(0, 10);
PAGES.forEach(p => {
  const loc = SITE + '/' + p.slug + '/';
  if (sm.includes('<loc>' + loc + '</loc>')) return;
  sm = sm.replace('</urlset>', `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.9</priority>\n  </url>\n</urlset>`);
});
fs.writeFileSync(smPath, sm);
console.log('map pages', PAGES.length);
