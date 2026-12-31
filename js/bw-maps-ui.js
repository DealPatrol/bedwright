/* Premium map makers UI: place search, elevation tiles, OpenStreetMap streets, star data,
 * colour previews, multicolour 3MF download and the filament swap guide. */
'use strict';

var BWMapsUI = window.BWMapsUI = (function () {
  const S = {
    terrain: null, terrainKey: '', osm: null, osmKey: '', sky: null, states: null,
    place: { terrain: null, city: null, stars: null }, busy: {}, stTitleEdited: false, stSubEdited: false, ctSubEdited: false, ctTitleEdited: false
  };
  const IDS = ['terrain', 'city', 'stars'];
  const TILE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  const DEFAULTS = {
    terrain: { name: 'Grand Canyon, Arizona', lat: 36.0997, lon: -112.1123 },
    city: { name: 'Birmingham, Alabama', lat: 33.5186, lon: -86.8104 },
    stars: { name: 'Birmingham, Alabama', lat: 33.5186, lon: -86.8104 }
  };
  const $ = id => document.getElementById(id);
  const val = (id, d) => { const el = $(id); if (!el) return d; return el.type === 'checkbox' ? el.checked : el.value; };
  const numv = (id, d) => { const n = parseFloat(val(id, d)); return isFinite(n) ? n : d; };

  function setNote(id, text, kind) { const el = $(id); if (el) { el.textContent = text || ''; el.className = 'map-note' + (kind ? ' ' + kind : ''); } }
  function shortName(display) {
    const parts = String(display || '').split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length <= 2) return parts.join(', ');
    const last = parts[parts.length - 1];
    const usa = /United States/i.test(last);
    const state = usa ? parts.find((p, i) => i > 0 && /^[A-Z][a-z]+( [A-Z][a-z]+)?$/.test(p) && STATE_ABBR[p]) : null;
    return parts[0] + ', ' + (state ? state : last);
  }
  const STATE_ABBR = { Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY' };
  function coordText(lat, lon) {
    return Math.abs(lat).toFixed(4) + '° ' + (lat >= 0 ? 'N' : 'S') + '  ' + Math.abs(lon).toFixed(4) + '° ' + (lon >= 0 ? 'E' : 'W');
  }

  /* ---------- Place search (OpenStreetMap Nominatim, one request per tap) ---------- */
  async function geocode(q) {
    const coord = String(q).trim().match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
    if (coord) {
      const lat = parseFloat(coord[1]), lon = parseFloat(coord[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon, name: coordText(lat, lon), bbox: null };
    }
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=' + encodeURIComponent(q);
    let res;
    try { res = await fetch(url, { headers: { Accept: 'application/json' } }); }
    catch (e) { res = null; }
    if (res && res.ok) {
      const list = await res.json();
      if (list && list[0]) {
        // "Cullman, Alabama" should mean the town, not the county of the same name.
        const wantsArea = /\b(county|parish|state|province|country|region)\b/i.test(q);
        const big = ['county', 'state', 'country', 'region', 'province', 'state_district'];
        const r = (!wantsArea && list.find(x => !big.includes(x.addresstype))) || list[0];
        const bb = r.boundingbox ? r.boundingbox.map(parseFloat) : null;
        return { lat: parseFloat(r.lat), lon: parseFloat(r.lon), name: shortName(r.display_name), full: r.display_name, bbox: bb ? { lat1: bb[0], lat2: bb[1], lon1: bb[2], lon2: bb[3] } : null };
      }
      // OpenStreetMap is missing many shops and restaurants, so use the town they are in and say so.
      const town = await townFor(q);
      if (town) return town;
      throw new Error('No place found for "' + q + '". Try a street address, or add the state or country.');
    }
    // Fallback: Photon (also OpenStreetMap data).
    const r2 = await fetch('https://photon.komoot.io/api/?limit=1&q=' + encodeURIComponent(q));
    if (!r2.ok) throw new Error('Place search is not reachable right now. Enter coordinates like 36.1, -112.1.');
    const j = await r2.json();
    const f = j.features && j.features[0];
    if (!f) throw new Error('No place found for "' + q + '".');
    const pr = f.properties || {};
    const name = [pr.name, pr.state || pr.country].filter(Boolean).join(', ');
    return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], name, bbox: null };
  }

  // "Waffle House Cullman Alabama" -> { state: 'Alabama', rest: ['Waffle', 'House', 'Cullman'] }
  function splitUsState(q) {
    const s = String(q).replace(/,/g, ' ').replace(/\s+/g, ' ').trim().replace(/ (USA|US|United States)$/i, '').replace(/ \d{5}(-\d{4})?$/, '');
    const names = Object.keys(STATE_ABBR).sort((a, b) => b.length - a.length);   // West Virginia before Virginia
    for (const n of names) for (const end of [n, STATE_ABBR[n]]) {
      if (s.toLowerCase().endsWith(' ' + end.toLowerCase())) return { state: n, rest: s.slice(0, -end.length).trim().split(' ') };
    }
    return null;
  }
  async function townFor(q) {
    const sp = splitUsState(q);
    if (!sp || sp.rest.length < 2) return null;
    // Longest town name first, so "Good Hope" is not read as "Hope". Nominatim allows one request a second.
    for (let n = Math.min(3, sp.rest.length - 1); n >= 1; n--) {
      await new Promise(r => setTimeout(r, 1100));
      const city = sp.rest.slice(-n).join(' ');
      const res = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=us&state=' + encodeURIComponent(sp.state) + '&city=' + encodeURIComponent(city), { headers: { Accept: 'application/json' } }).catch(() => null);
      if (!res || !res.ok) return null;
      const t = (await res.json()).find(x => ['city', 'town', 'village', 'hamlet', 'municipality'].includes(x.addresstype));
      if (t) return { lat: parseFloat(t.lat), lon: parseFloat(t.lon), name: shortName(t.display_name), bbox: null, missing: sp.rest.slice(0, -n).join(' ') };
    }
    return null;
  }

  async function search(id) {
    const pre = { terrain: 'genTr', city: 'genCt', stars: 'genSt' }[id];
    const q = val(pre + 'Place', '').trim();
    if (!q) { setNote(pre + 'Found', 'Type a town, landmark, park or address.', 'warn'); return; }
    setNote(pre + 'Found', 'Searching…', 'busy');
    try {
      const pl = await geocode(q);
      S.place[id] = pl;
      setNote(pre + 'Found', 'Found: ' + pl.name + ' (' + coordText(pl.lat, pl.lon) + ')');
      if (id === 'terrain') {
        const sel = $('genTrState'); if (sel) sel.value = '';
        if ($('genTrShape') && $('genTrShape').value === 'state') $('genTrShape').value = 'rect';
        await loadTerrain();
      } else if (id === 'city') {
        if (!S.ctTitleEdited && $('genCtTitle')) $('genCtTitle').value = pl.name.split(',')[0].toUpperCase();
        if (!S.ctSubEdited && $('genCtSub')) $('genCtSub').value = coordText(pl.lat, pl.lon);
        await loadCity();
      } else if (id === 'stars') {
        if ($('genStLat')) $('genStLat').value = pl.lat.toFixed(4);
        if ($('genStLon')) $('genStLon').value = pl.lon.toFixed(4);
        setStarTz();
        autoStarSubtitle();
        if (typeof bwGenRebuild === 'function') bwGenRebuild();
      }
      if (pl.missing) setNote(pre + 'Found', '"' + pl.missing + '" is not on the free map, so this uses ' + pl.name + '. ' +
        (id === 'stars' ? 'The stars look the same from anywhere in town.' : 'For the exact spot, type its street address.'), 'warn');
    } catch (e) {
      setNote(pre + 'Found', e.message || String(e), 'err');
    }
  }

  /* ---------- Elevation (AWS Terrain Tiles, Terrarium encoding) ---------- */
  function mercX(lon, z) { return (lon + 180) / 360 * 256 * Math.pow(2, z); }
  function mercY(lat, z) {
    const s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
    return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * Math.pow(2, z);
  }
  async function loadTile(z, x, y) {
    const n = Math.pow(2, z);
    x = ((x % n) + n) % n;
    if (y < 0 || y >= n) return null;
    const res = await fetch(TILE + z + '/' + x + '/' + y + '.png', { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); } catch (_) {}
    }
    return await new Promise((resolve) => {
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img); img.onerror = () => resolve(null);
      img.src = URL.createObjectURL(blob);
    });
  }
  async function fetchElevation(bb, name, maxGrid, onProgress) {
    let z = 14;
    for (; z > 2; z--) {
      const w = mercX(bb.lon2, z) - mercX(bb.lon1, z), h = mercY(bb.lat1, z) - mercY(bb.lat2, z);
      const tiles = (Math.floor(mercX(bb.lon2, z) / 256) - Math.floor(mercX(bb.lon1, z) / 256) + 1) * (Math.floor(mercY(bb.lat1, z) / 256) - Math.floor(mercY(bb.lat2, z) / 256) + 1);
      if (Math.max(w, h) <= 720 && tiles <= 30) break;
    }
    const tx0 = Math.floor(mercX(bb.lon1, z) / 256), tx1 = Math.floor(mercX(bb.lon2, z) / 256);
    const ty0 = Math.floor(mercY(bb.lat2, z) / 256), ty1 = Math.floor(mercY(bb.lat1, z) / 256);
    const cw = (tx1 - tx0 + 1) * 256, ch = (ty1 - ty0 + 1) * 256;
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const jobs = [];
    let done = 0;
    const total = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push(loadTile(z, tx, ty).then(img => {
        done++; if (onProgress) onProgress(done, total);
        if (img) ctx.drawImage(img, (tx - tx0) * 256, (ty - ty0) * 256);
        else throw new Error('Elevation tiles did not load. Check the connection and try again.');
      }));
    }
    await Promise.all(jobs);
    const px = ctx.getImageData(0, 0, cw, ch).data;
    const elevAt = (X, Y) => {
      const xi = Math.max(0, Math.min(cw - 1, X)), yi = Math.max(0, Math.min(ch - 1, Y));
      const o = (yi * cw + xi) * 4;
      return px[o] * 256 + px[o + 1] + px[o + 2] / 256 - 32768;
    };
    const latc = (bb.lat1 + bb.lat2) / 2;
    const widthM = (bb.lon2 - bb.lon1) * 111320 * Math.cos(latc * Math.PI / 180);
    const heightM = (bb.lat2 - bb.lat1) * 110540;
    const aspect = widthM / heightM;
    const gw = aspect >= 1 ? maxGrid : Math.max(24, Math.round(maxGrid * aspect));
    const gh = aspect >= 1 ? Math.max(24, Math.round(maxGrid / aspect)) : maxGrid;
    const elev = new Float32Array(gw * gh);
    const ox = tx0 * 256, oy = ty0 * 256;
    for (let j = 0; j < gh; j++) {
      const lat = bb.lat1 + (bb.lat2 - bb.lat1) * j / (gh - 1);
      const fy = mercY(lat, z) - oy - 0.5;
      for (let i = 0; i < gw; i++) {
        const lon = bb.lon1 + (bb.lon2 - bb.lon1) * i / (gw - 1);
        const fx = mercX(lon, z) - ox - 0.5;
        const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
        elev[j * gw + i] = (elevAt(x0, y0) * (1 - tx) + elevAt(x0 + 1, y0) * tx) * (1 - ty) + (elevAt(x0, y0 + 1) * (1 - tx) + elevAt(x0 + 1, y0 + 1) * tx) * ty;
      }
    }
    return { elev, gw, gh, widthM, heightM, lon1: bb.lon1, lat1: bb.lat1, lon2: bb.lon2, lat2: bb.lat2, name, zoom: z };
  }

  async function loadStates() {
    if (S.states) return S.states;
    const res = await fetch('data/us-states.json');
    if (!res.ok) throw new Error('Could not load state outlines.');
    // The 50 states, DC and Puerto Rico (Pacific territories cross the date line).
    S.states = (await res.json()).states.filter(s => !['60', '66', '69', '78'].includes(String(s.id)));
    const sel = $('genTrState');
    if (sel && sel.options.length <= 1) S.states.forEach(s => { const o = document.createElement('option'); o.value = s.name; o.textContent = s.name; sel.appendChild(o); });
    return S.states;
  }
  function stateBox(st) {
    let lon1 = Infinity, lat1 = Infinity, lon2 = -Infinity, lat2 = -Infinity;
    // Alaska crosses 180°: use only the western hemisphere part.
    st.rings.forEach(r => r.forEach(p => { if (p[0] > 0) return; lon1 = Math.min(lon1, p[0]); lon2 = Math.max(lon2, p[0]); lat1 = Math.min(lat1, p[1]); lat2 = Math.max(lat2, p[1]); }));
    const mx = (lon2 - lon1) * 0.01, my = (lat2 - lat1) * 0.01;
    return { lon1: lon1 - mx, lon2: lon2 + mx, lat1: lat1 - my, lat2: lat2 + my };
  }
  function currentState() {
    const name = val('genTrState', '');
    return name && S.states ? S.states.find(s => s.name === name) : null;
  }

  async function loadTerrain() {
    const st = currentState();
    let bb, name;
    if (st) { bb = stateBox(st); name = st.name; }
    else {
      const pl = S.place.terrain || DEFAULTS.terrain;
      const km = Math.max(1, numv('genTrArea', 20));
      const dLat = km / 2 / 110.54, dLon = km / 2 / (111.32 * Math.cos(pl.lat * Math.PI / 180));
      bb = { lat1: pl.lat - dLat, lat2: pl.lat + dLat, lon1: pl.lon - dLon, lon2: pl.lon + dLon };
      name = pl.name;
    }
    const key = [bb.lat1, bb.lon1, bb.lat2, bb.lon2].map(n => n.toFixed(4)).join(',');
    if (key === S.terrainKey && S.terrain) { if (typeof bwGenRebuild === 'function') bwGenRebuild(); return; }
    S.busy.terrain = true;
    setNote('genTrFound', 'Loading elevation for ' + name + '…', 'busy');
    if (typeof bwGenSetStatus === 'function') bwGenSetStatus('Loading real elevation data…', 'busy');
    try {
      const t = await fetchElevation(bb, name, 320, (d, n) => setNote('genTrFound', 'Loading elevation for ' + name + '… ' + d + ' of ' + n + ' tiles', 'busy'));
      S.terrain = t; S.terrainKey = key;
      setNote('genTrFound', 'Elevation loaded: ' + name);
    } catch (e) {
      setNote('genTrFound', e.message || String(e), 'err');
    }
    S.busy.terrain = false;
    if (typeof bwGenRebuild === 'function') bwGenRebuild();
  }

  async function onStateChange() {
    const name = val('genTrState', '');
    if (name) { if ($('genTrShape')) $('genTrShape').value = 'state'; }
    else if ($('genTrShape') && $('genTrShape').value === 'state') $('genTrShape').value = 'rect';
    await loadTerrain();
  }

  /* ---------- OpenStreetMap streets (Overpass API) ---------- */
  function overpassQuery(bb, buildings) {
    const b = [bb.lat1, bb.lon1, bb.lat2, bb.lon2].map(n => n.toFixed(6)).join(',');
    return '[out:json][timeout:90];(' +
      'way["highway"](' + b + ');' +
      'way["natural"="water"](' + b + ');' +
      'relation["natural"="water"](' + b + ');' +
      'way["waterway"~"^(river|stream|canal|riverbank)$"](' + b + ');' +
      'way["landuse"~"^(reservoir|basin|grass|recreation_ground|forest|cemetery)$"](' + b + ');' +
      'way["leisure"~"^(park|garden|golf_course|nature_reserve)$"](' + b + ');' +
      'way["natural"="wood"](' + b + ');' +
      (buildings ? 'way["building"](' + b + ');' : '') +
      ');out geom;';
  }
  async function fetchOverpass(q) {
    let lastErr = null;
    for (const url of OVERPASS) {
      try {
        const ac = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = ac ? setTimeout(() => ac.abort(), 30000) : null;
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ac ? ac.signal : undefined });
        if (timer) clearTimeout(timer);
        if (res.ok) return await res.json();
        lastErr = new Error('Map server answered ' + res.status);
      } catch (e) { lastErr = e; }
    }
    throw new Error('OpenStreetMap servers are busy. Wait a minute and try again.' + (lastErr ? '' : ''));
  }
  // Street data, first choice: OpenFreeMap vector tiles (OpenStreetMap data on a CDN, no key needed).
  let tileTemplate = null;
  async function fetchVectorTiles(bb, onProgress) {
    if (!tileTemplate) {
      const tj = await fetch('https://tiles.openfreemap.org/planet');
      if (!tj.ok) throw new Error('Map tiles are not reachable.');
      const j = await tj.json();
      tileTemplate = j.tiles && j.tiles[0];
      if (!tileTemplate) throw new Error('Map tiles are not reachable.');
    }
    const z = 14, n = Math.pow(2, z);
    const tx = lon => Math.floor((lon + 180) / 360 * n);
    const ty = lat => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); };
    const x0 = tx(bb.lon1), x1 = tx(bb.lon2), y0 = ty(bb.lat2), y1 = ty(bb.lat1);
    const list = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) list.push({ z, x, y });
    if (list.length > 64) throw new Error('That area is too large. Pick a smaller radius.');
    let done = 0;
    await Promise.all(list.map(t => fetch(tileTemplate.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y)).then(r => {
      if (!r.ok) throw new Error('A map tile did not load (' + r.status + ').');
      return r.arrayBuffer();
    }).then(buf => { t.data = new Uint8Array(buf); done++; if (onProgress) onProgress(done, list.length); })));
    return list;
  }
  async function loadCity() {
    const pl = S.place.city || DEFAULTS.city;
    const km = Math.max(0.3, numv('genCtRadius', 1.5));
    const buildings = !!val('genCtBuild', false);
    const r = km * 1000 * 1.05;
    const dLat = r / 110540, dLon = r / (111320 * Math.cos(pl.lat * Math.PI / 180));
    const bb = { lat1: pl.lat - dLat, lat2: pl.lat + dLat, lon1: pl.lon - dLon, lon2: pl.lon + dLon };
    const key = [pl.lat, pl.lon, km, buildings].join(',');
    if (key === S.osmKey && S.osm) { if (typeof bwGenRebuild === 'function') bwGenRebuild(); return; }
    setNote('genCtFound', 'Loading streets for ' + pl.name + '…', 'busy');
    if (typeof bwGenSetStatus === 'function') bwGenSetStatus('Loading OpenStreetMap streets…', 'busy');
    const center = { lat: pl.lat, lon: pl.lon };
    try {
      const tiles = await fetchVectorTiles(bb, (d, n) => setNote('genCtFound', 'Loading streets for ' + pl.name + '… ' + d + ' of ' + n + ' map tiles', 'busy'));
      const feats = BWMaps.mvtToFeatures(tiles, center);
      if (!buildings) feats.buildings = [];
      S.osm = { feats, center, radiusM: km * 1000, name: pl.name };
      S.osmKey = key;
      setNote('genCtFound', 'Loaded ' + feats.roads.length.toLocaleString() + ' street pieces around ' + pl.name + '.');
    } catch (e1) {
      try {
        const data = await fetchOverpass(overpassQuery(bb, buildings));
        S.osm = { elements: data.elements || [], center, radiusM: km * 1000, name: pl.name };
        S.osmKey = key;
        const nRoads = S.osm.elements.filter(e => e.tags && e.tags.highway).length;
        setNote('genCtFound', 'Loaded ' + nRoads.toLocaleString() + ' streets and paths around ' + pl.name + '.');
      } catch (e) {
        setNote('genCtFound', 'Street data could not load right now. Check the connection and tap Find again.', 'err');
      }
    }
    if (typeof bwGenRebuild === 'function') bwGenRebuild();
  }

  /* ---------- Stars ---------- */
  async function loadSky() {
    if (S.sky) return S.sky;
    const res = await fetch('data/sky.json');
    if (!res.ok) throw new Error('Could not load the star catalogue.');
    S.sky = await res.json();
    return S.sky;
  }
  function tzOptions() {
    const sel = $('genStTz');
    if (!sel || sel.options.length) return;
    for (let h = -12; h <= 14; h += 0.5) {
      if (h % 1 && ![-9.5, -3.5, 3.5, 4.5, 5.5, 6.5, 9.5, 10.5].includes(h)) continue;
      const o = document.createElement('option');
      o.value = String(h);
      const hh = Math.trunc(Math.abs(h)), mm = Math.abs(h) % 1 ? '30' : '00';
      o.textContent = 'UTC' + (h < 0 ? '−' : '+') + hh + ':' + mm;
      sel.appendChild(o);
    }
  }
  // Best guess at the local clock for a place and date: solar zone, plus US daylight saving time.
  // People can change it, since real zone lines follow borders.
  function starTzDefault() {
    const lat = numv('genStLat', DEFAULTS.stars.lat), lon = numv('genStLon', DEFAULTS.stars.lon);
    let tz = Math.round(lon / 15);
    const d = val('genStDate', '') || new Date().toISOString().slice(0, 10);
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const inUS = lat > 24 && lat < 50 && lon > -125 && lon < -66;
    if (inUS && m) {
      const y = +m[1];
      const nthSunday = (month, n) => { const first = new Date(Date.UTC(y, month, 1)).getUTCDay(); return 1 + ((7 - first) % 7) + (n - 1) * 7; };
      const day = Date.UTC(y, +m[2] - 1, +m[3]);
      const start = Date.UTC(y, 2, nthSunday(2, 2)), end = Date.UTC(y, 10, nthSunday(10, 1));
      const arizona = lat > 31 && lat < 37.1 && lon > -114.9 && lon < -109;
      if (day >= start && day < end && !arizona) tz += 1;
    }
    return Math.max(-12, Math.min(14, tz));
  }
  function setStarTz() {
    const sel = $('genStTz');
    if (sel && !sel.dataset.set) sel.value = String(starTzDefault());
  }
  function starUtcMs() {
    const d = val('genStDate', '') || new Date().toISOString().slice(0, 10);
    const t = val('genStTime', '21:00') || '21:00';
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/), tm = t.match(/^(\d{1,2}):(\d{2})/);
    if (!m || !tm) return Date.now();
    const tz = parseFloat(val('genStTz', '0')) || 0;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +tm[1], +tm[2]) - tz * 3600000;
  }
  function autoStarSubtitle() {
    if (S.stSubEdited || !$('genStSub')) return;
    const pl = S.place.stars || DEFAULTS.stars;
    const d = val('genStDate', '');
    let when = '';
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      when = months[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
    }
    $('genStSub').value = [pl.name.split(',').slice(0, 2).join(','), when].filter(Boolean).join(' · ');
  }

  /* ---------- Params for the builders ---------- */
  function handles(id) { return IDS.includes(id); }
  function params(id) {
    if (id === 'terrain') {
      const st = currentState();
      return {
        terrain: S.terrain, shape: val('genTrShape', 'rect'), stateRings: st ? st.rings.filter(r => r[0][0] < 0) : null,
        sizeMm: numv('genTrSize', 150), reliefMm: numv('genTrRelief', 20), baseMm: numv('genTrBase', 3),
        detail: numv('genTrDetail', 180), flattenWater: !!val('genTrWater', true), layerMm: numv('genTrLayer', 0.2)
      };
    }
    if (id === 'city') {
      return {
        osm: S.osm, shape: val('genCtShape', 'circle'), sizeMm: numv('genCtSize', 150), baseMm: numv('genCtBase', 2),
        roadDetail: val('genCtDetail', 'streets'), roadWeight: numv('genCtWeight', 1), water: !!val('genCtWater', true),
        parks: !!val('genCtParks', true), buildings: !!val('genCtBuild', false),
        title: val('genCtTitle', ''), subtitle: val('genCtSub', '')
      };
    }
    if (id === 'stars') {
      return {
        sky: S.sky, lat: numv('genStLat', DEFAULTS.stars.lat), lon: numv('genStLon', DEFAULTS.stars.lon), utcMs: starUtcMs(),
        sizeMm: numv('genStSize', 140), baseMm: numv('genStBase', 2.4), style: val('genStStyle', 'holes'),
        maxMag: numv('genStMag', 4.6), lines: !!val('genStLines', true), title: val('genStTitle', ''), subtitle: val('genStSub', ''),
        bottomMm: numv('genLampBottom', 250), topMm: numv('genLampTop', 180), heightMm: numv('genLampHeight', 200), wallMm: numv('genLampWall', 2),
        holeMm: numv('genLampHole', 11), dropMm: numv('genLampDrop', 25), piece: val('genLampPiece', 'all'), bedX: bwGenPrinterBed().x, bedY: bwGenPrinterBed().y, bedZ: bwGenPrinterBed().z
      };
    }
    return {};
  }

  function onOpen(id) {
    const row = $('genPartsRow');
    if (row) row.style.display = 'none';
    const guide = $('genGuide');
    if (guide) guide.style.display = 'none';
    if (id === 'terrain') {
      loadStates().catch(() => {});
      if (!S.terrain) loadTerrain();
    } else if (id === 'city') {
      if (!S.osm) {
        if ($('genCtTitle') && !$('genCtTitle').value) $('genCtTitle').value = DEFAULTS.city.name.split(',')[0].toUpperCase();
        if ($('genCtSub') && !$('genCtSub').value) $('genCtSub').value = coordText(DEFAULTS.city.lat, DEFAULTS.city.lon);
        loadCity();
      }
    } else if (id === 'stars') {
      tzOptions();
      if ($('genStDate') && !$('genStDate').value) $('genStDate').value = new Date().toISOString().slice(0, 10);
      setStarTz();
      autoStarSubtitle();
      if (!S.sky) loadSky().then(() => { if (typeof bwGenRebuild === 'function') bwGenRebuild(); }).catch(e => bwGenSetStatus(e.message, 'err'));
    }
  }

  // Swap the plaque and lampshade fields, and list the pieces this shade needs.
  function syncLamp(id, result) {
    const lamp = id === 'stars' && result && result.lamp;
    document.querySelectorAll('[data-st]').forEach(el => { el.style.display = (el.dataset.st === 'lamp') === !!lamp ? '' : 'none'; });
    if ($('genLampRow')) $('genLampRow').style.display = lamp ? 'flex' : 'none';
    if (id === 'stars') {
      if ($('genLaserActions')) $('genLaserActions').style.display = lamp ? 'none' : 'flex';
      if ($('genSendLaserBtn')) $('genSendLaserBtn').style.display = lamp ? 'none' : 'block';
    }
    const sel = $('genLampPiece');
    if (!lamp || !sel) return;
    const ids = ['all'].concat(lamp.pieces);
    if (Array.from(sel.options).map(o => o.value).join() !== ids.join()) {
      sel.innerHTML = ids.map(v => '<option value="' + v + '">' + (v === 'all' ? 'Whole lampshade (preview)' : v === 'holder' ? 'Lamp holder' : 'Panel ' + v) + '</option>').join('');
    }
    sel.value = lamp.piece;
  }

  function afterBuild(id, result) {
    syncLamp(id, result);
    const row = $('genPartsRow');
    if (row) row.style.display = result && result.parts && result.parts.length > 1 ? 'flex' : 'none';
    const guide = $('genGuide');
    if (guide) {
      if (result && result.colorSwaps && result.colorSwaps.length > 1) {
        guide.style.display = 'block';
        const lines = result.colorSwaps.map((s, k) => '<li>' + (k === 0 ? 'Start with <b>' + s.color + '</b>' : 'At <b>Z ' + s.z.toFixed(2) + ' mm</b> pause and change to <b>' + s.color + '</b>') + ' <span>(' + s.why + ')</span></li>').join('');
        guide.innerHTML = '<b>Multicolour with one spool:</b> add these filament changes (M600 or pause at height) in your slicer.' +
          (result.parts && result.parts.length > 1 ? ' With an AMS or MMU, download the .3mf instead and give each part its own colour.' : '') +
          '<ol>' + lines + '</ol>';
      } else guide.style.display = 'none';
    }
    const info = result && result.info;
    if (!info) return null;
    if (id === 'terrain') {
      const where = info.sample ? 'Sample mountain (loading real data…)' : info.name;
      return where + ': ' + info.widthKm.toFixed(1) + ' × ' + info.heightKm.toFixed(1) + ' km, elevation ' + Math.round(info.minE).toLocaleString() + ' to ' + Math.round(info.maxE).toLocaleString() + ' m, height exaggerated ' + info.exaggeration.toFixed(1) + '×.';
    }
    if (id === 'city') {
      if (info.sample) return 'Showing a sample town while the streets load.';
      return info.name + ': ' + info.roads.toLocaleString() + ' streets' + (info.buildings ? ', buildings' : '') + (info.water ? ', water' : '') + (info.parks ? ', parks' : '') + ' within ' + (info.radiusM / 1000) + ' km.';
    }
    if (result.lamp) return info.stars + ' stars. Prints as ' + info.panels + ' panels and a holder.' + (info.cut.length ? ' The ' + info.cut.join(' and ') + ' was too long and got cut short.' : '');
    if (id === 'stars') return info.stars + ' stars and ' + info.lines + ' constellation lines above the horizon at that moment.';
    return null;
  }

  async function download3mf() {
    const r = typeof BW_GEN !== 'undefined' ? BW_GEN.result : null;
    if (!r || !r.parts) { if (typeof bwToast === 'function') bwToast('Build a map first.', true); return; }
    const name = fileBase();
    const bytes = BWMaps.encode3mfParts(r.parts, name);
    await bwSaveFile(new Blob([bytes], { type: 'model/3mf' }), name + '.3mf');
  }
  function lampSteps(i) {
    const seams = i.panels, arms = i.arms;
    return ['Star map lampshade', '', 'Finished size: ' + i.bottom + ' mm bottom, ' + i.top + ' mm top, ' + i.height + ' mm tall.', '',
      'PRINT', '1. Print each panel standing up, just as the file opens. 0.2 mm layers, 3 walls, brim on. Use a dark colour. Turn supports off, even if the slicer suggests them: it is only seeing the tops of the small star holes.', '2. Print the holder flat. No supports.', '3. PETG handles bulb warmth better than PLA.', '',
      'BUILD', 'You need ' + (seams * i.boltsPerSeam) + ' M3 nuts and bolts: ' + (seams * i.boltsPerSeam - arms) + ' at 12 mm long and ' + arms + ' at 20 mm long.',
      '1. Stand the panels in number order, tabs inside, and bolt the seams loosely with the 12 mm bolts. Leave the top holes empty where the holder arms go.',
      '2. Slide the holder forks over the seam tabs and use the 20 mm bolts there.', '3. Tighten everything.', '',
      'SAFETY', 'Use an LED bulb only, 9 W or less. Keep the bulb at least 40 mm from every printed part.', 'Check for warmth or softening after the first hour. Unplug the lamp before swapping the shade.', ''].join('\r\n');
  }
  async function downloadLamp() {
    const r = typeof BW_GEN !== 'undefined' ? BW_GEN.result : null;
    if (!r || !r.lamp) return;
    if (r.lamp.tooBig.length && typeof bwToast === 'function') bwToast('Some pieces do not fit your printer. ' + r.lamp.tooBig[0], true);
    const files = {};
    r.lamp.pieces.forEach(id => { const n = id === 'holder' ? 'lamp-holder' : 'panel-' + id; files[n + '.stl'] = new Uint8Array(BWMesh.encodeStl(r.lamp.make(id), n)); });
    files['READ ME.txt'] = lampSteps(r.lamp.info);
    await bwSaveFile(new Blob([BW3MF.zipStore(files)], { type: 'application/zip' }), 'bedwright-star-lampshade.zip');
  }
  function fileBase() {
    const r = typeof BW_GEN !== 'undefined' ? BW_GEN.result : null;
    const id = (typeof BW_GEN !== 'undefined' && BW_GEN.id) || 'map';
    if (r && r.lamp) return 'bedwright-star-lampshade-' + (r.lamp.piece === 'holder' ? 'holder' : 'panel-' + r.lamp.piece);
    const nm = r && r.info && r.info.name && !r.info.sample ? r.info.name : '';
    const slug = String(nm).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    return 'bedwright-' + id + (slug ? '-' + slug : '');
  }

  /* ---------- Colour previews ---------- */
  function hexRgb(h) { const n = parseInt(String(h || '#888888').slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  const BAND = { 'Blue': '#3A7BD5', 'Dark green': '#2F6B3A', 'Green': '#4E9A4A', 'Brown': '#8B6A43', 'White': '#F2F2EE' };
  function triColors(result) {
    if (!result || !result.mesh) return null;
    const shown = result.previewMesh || result.mesh;
    if (result.parts && result.parts.length) {
      const out = [];
      result.parts.forEach(p => { const c = hexRgb(p.color); for (let k = 0; k < p.mesh.tris.length; k++) out.push(c); });
      return out.length === result.mesh.tris.length ? out : null;
    }
    if (result.colorSwaps && result.heightPreview) {
      const sw = result.colorSwaps.map(s => ({ z: s.z, c: hexRgb(BAND[s.color] || '#C9A15A') }));
      return shown.tris.map(t => {
        const z = Math.max(t[0][2], t[1][2], t[2][2]);
        let c = sw[0].c; for (const s of sw) if (z >= s.z) c = s.c;
        return c;
      });
    }
    return null;
  }
  function draw2d(cv, result) {
    if (!result) return false;
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    if (result.lamp) {
      // The shade unrolled, lit from behind.
      const u = result.lamp.unrolled, full = u.F * 2 * u.halfW(0), sc = Math.min((W - 8) / full, (H - 8) / u.H);
      ctx.fillStyle = '#070a12'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#ffe9a8';
      u.holes.forEach((list, i) => list.forEach(h => {
        ctx.beginPath(); ctx.arc((W - full * sc) / 2 + (i + 0.5) * full * sc / u.F + h.x * sc, (H + u.H * sc) / 2 - h.z * sc, Math.max(0.35, h.r * sc), 0, 7); ctx.fill();
      }));
      return true;
    }
    if (result.heightPreview) {
      const hp = result.heightPreview;
      ctx.fillStyle = '#070a12'; ctx.fillRect(0, 0, W, H);
      const sc = Math.min((W - 12) / hp.gw, (H - 12) / hp.gh);
      const img = ctx.createImageData(hp.gw, hp.gh);
      const sw = (result.colorSwaps || []).map(s => ({ z: s.z, c: hexRgb(BAND[s.color] || '#C9A15A') }));
      const inside = new Uint8Array(hp.gw * hp.gh).fill(1);
      if (hp.rings) for (let j = 0; j < hp.gh; j++) {
        const y = j * hp.dy, xs = [];
        hp.rings.forEach(r => { for (let k = 0; k < r.length; k++) { const a = r[k], b = r[(k + 1) % r.length]; if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])); } });
        xs.sort((p, q) => p - q);
        for (let i = 0; i < hp.gw; i++) { const x = i * hp.dx; let n = 0; for (let k = 0; k < xs.length && xs[k] < x; k++) n++; inside[j * hp.gw + i] = n % 2; }
      }
      for (let j = 0; j < hp.gh; j++) for (let i = 0; i < hp.gw; i++) {
        if (!inside[j * hp.gw + i]) continue;
        const z = hp.zg[j * hp.gw + i];
        const zl = hp.zg[j * hp.gw + Math.max(0, i - 1)], zu = hp.zg[Math.min(hp.gh - 1, j + 1) * hp.gw + i];
        const shade = Math.max(0.45, Math.min(1.25, 1 + ((z - zl) - (z - zu)) * 0.9));
        let c = [200, 180, 140]; for (const s of sw) if (z >= s.z) c = s.c;
        const o = ((hp.gh - 1 - j) * hp.gw + i) * 4;
        img.data[o] = Math.min(255, c[0] * shade); img.data[o + 1] = Math.min(255, c[1] * shade); img.data[o + 2] = Math.min(255, c[2] * shade); img.data[o + 3] = 255;
      }
      const tmp = document.createElement('canvas'); tmp.width = hp.gw; tmp.height = hp.gh;
      tmp.getContext('2d').putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(tmp, (W - hp.gw * sc) / 2, (H - hp.gh * sc) / 2, hp.gw * sc, hp.gh * sc);
      return true;
    }
    if (result.parts && result.parts.length && result.parts[0].groups) {
      ctx.fillStyle = '#070a12'; ctx.fillRect(0, 0, W, H);
      const b = result.bounds;
      const sc = Math.min((W - 16) / b.w, (H - 16) / b.d);
      const ox = (W - b.w * sc) / 2 - b.minX * sc, oy = (H + b.d * sc) / 2 + b.minY * sc;
      result.parts.forEach(p => {
        // part geometry was translated with the mesh; read the offset from the mesh bounds
        const pb = BWMesh.meshBounds(p.mesh);
        let gminX = Infinity, gminY = Infinity;
        p.groups.forEach(g => g.outer.forEach(q => { if (q[0] < gminX) gminX = q[0]; if (q[1] < gminY) gminY = q[1]; }));
        const dx = pb.minX - gminX, dy = pb.minY - gminY;
        ctx.beginPath();
        p.groups.forEach(g => [g.outer].concat(g.holes).forEach(r => {
          r.forEach((q, i) => { const x = ox + (q[0] + dx) * sc, y = oy - (q[1] + dy) * sc; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
          ctx.closePath();
        }));
        ctx.fillStyle = p.color; ctx.fill('evenodd');
      });
      return true;
    }
    return false;
  }

  function bind() {
    const enter = (inputId, id) => { const el = $(inputId); if (el) el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(id); } }); };
    enter('genTrPlace', 'terrain'); enter('genCtPlace', 'city'); enter('genStPlace', 'stars');
    const on = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    on('genTrArea', 'change', () => { if (!val('genTrState', '')) loadTerrain(); });
    on('genTrState', 'change', onStateChange);
    on('genCtRadius', 'change', loadCity);
    on('genCtBuild', 'change', loadCity);
    on('genCtTitle', 'input', () => { S.ctTitleEdited = true; });
    on('genCtSub', 'input', () => { S.ctSubEdited = true; });
    on('genStSub', 'input', () => { S.stSubEdited = true; });
    on('genStDate', 'change', () => { setStarTz(); autoStarSubtitle(); });
    on('genLampFit', 'change', () => { const v = val('genLampFit', ''); if (v !== 'custom' && $('genLampHole')) $('genLampHole').value = v; });
    on('genStTz', 'change', () => { $('genStTz').dataset.set = '1'; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();

  return { handles, params, onOpen, afterBuild, search, geocode, splitUsState, download3mf, downloadLamp, triColors, draw2d, fileBase, isBusy: id => !!S.busy[id], _state: S };
})();
