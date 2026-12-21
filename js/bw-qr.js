/* Client-side QR encoder (byte mode, ECC M, versions 1-10). No network. */
(function (root) {
  'use strict';

  // ECC M: [total codewords, ec per block, group1 blocks, group1 data, group2 blocks, group2 data]
  const ECC_M = {
    1: [26, 10, 1, 16, 0, 0],
    2: [44, 16, 1, 28, 0, 0],
    3: [70, 26, 1, 44, 0, 0],
    4: [100, 18, 2, 32, 0, 0],
    5: [134, 24, 2, 43, 0, 0],
    6: [172, 16, 4, 27, 0, 0],
    7: [196, 18, 4, 31, 0, 0],
    8: [242, 22, 2, 38, 2, 39],
    9: [292, 22, 3, 36, 2, 37],
    10: [346, 26, 4, 43, 1, 44]
  };
  const ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]
  };

  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGf() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  function gfMul(a, b) { return (!a || !b) ? 0 : EXP[LOG[a] + LOG[b]]; }

  function rsGenerator(ecLen) {
    let poly = [1];
    for (let i = 0; i < ecLen; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }
  function rsEncode(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const res = data.slice();
    for (let i = 0; i < ecLen; i++) res.push(0);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (!coef) continue;
      for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], coef);
    }
    return res.slice(data.length);
  }

  function dataCapacity(ver) {
    const t = ECC_M[ver];
    return t[2] * t[3] + t[4] * t[5];
  }
  function chooseVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
      const countBits = v < 10 ? 8 : 16;
      const need = 4 + countBits + byteLen * 8;
      if (need <= dataCapacity(v) * 8) return v;
    }
    throw new Error('That text is too long for this QR generator. Shorten the URL or Wi-Fi details.');
  }

  function encodeBytes(text) {
    const utf8 = unescape(encodeURIComponent(String(text)));
    const bytes = [];
    for (let i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i) & 255);
    return bytes;
  }

  function bitsToBytes(bits, capBytes) {
    while (bits.length % 8) bits.push(0);
    const out = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let k = 0; k < 8; k++) v = (v << 1) | bits[i + k];
      out.push(v);
    }
    const pad = [0xec, 0x11];
    let p = 0;
    while (out.length < capBytes) out.push(pad[p++ % 2]);
    return out.slice(0, capBytes);
  }

  function buildData(text, ver) {
    const bytes = encodeBytes(text);
    const bits = [];
    const push = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    push(0b0100, 4);
    push(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach(b => push(b, 8));
    const cap = dataCapacity(ver);
    const maxBits = cap * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    return bitsToBytes(bits, cap);
  }

  function interleave(data, ver) {
    const t = ECC_M[ver];
    const ecLen = t[1];
    const blocks = [];
    let o = 0;
    for (let i = 0; i < t[2]; i++) { const d = data.slice(o, o + t[3]); o += t[3]; blocks.push({ data: d, ec: rsEncode(d, ecLen) }); }
    for (let i = 0; i < t[4]; i++) { const d = data.slice(o, o + t[5]); o += t[5]; blocks.push({ data: d, ec: rsEncode(d, ecLen) }); }
    const out = [];
    const maxD = Math.max(t[3], t[5] || 0);
    for (let i = 0; i < maxD; i++) blocks.forEach(b => { if (i < b.data.length) out.push(b.data[i]); });
    for (let i = 0; i < ecLen; i++) blocks.forEach(b => out.push(b.ec[i]));
    return out;
  }

  function sizeOf(ver) { return 21 + 4 * (ver - 1); }

  function blank(n) {
    const m = [];
    for (let y = 0; y < n; y++) { m[y] = []; for (let x = 0; x < n; x++) m[y][x] = null; }
    return m;
  }
  function reservedBlank(n) {
    const m = [];
    for (let y = 0; y < n; y++) { m[y] = []; for (let x = 0; x < n; x++) m[y][x] = false; }
    return m;
  }

  function placeFinder(mod, res, x0, y0) {
    for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) {
      const xx = x0 + x, yy = y0 + y;
      if (yy < 0 || xx < 0 || yy >= mod.length || xx >= mod.length) continue;
      const on = x >= 0 && x <= 6 && y >= 0 && y <= 6 && (x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4));
      mod[yy][xx] = on ? 1 : 0;
      res[yy][xx] = true;
    }
  }
  function placeAlign(mod, res, cx, cy) {
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
      const xx = cx + x, yy = cy + y;
      if (res[yy][xx]) continue;
      const on = Math.max(Math.abs(x), Math.abs(y)) !== 1;
      mod[yy][xx] = on ? 1 : 0;
      res[yy][xx] = true;
    }
  }
  function placeFunction(mod, res, ver) {
    const n = mod.length;
    placeFinder(mod, res, 0, 0);
    placeFinder(mod, res, n - 7, 0);
    placeFinder(mod, res, 0, n - 7);
    for (let i = 8; i < n - 8; i++) {
      mod[6][i] = i % 2 === 0 ? 1 : 0; res[6][i] = true;
      mod[i][6] = i % 2 === 0 ? 1 : 0; res[i][6] = true;
    }
    const aligns = ALIGN[ver];
    for (let i = 0; i < aligns.length; i++) for (let j = 0; j < aligns.length; j++) {
      const x = aligns[i], y = aligns[j];
      if ((x === 6 && y === 6) || (x === 6 && y === n - 7) || (x === n - 7 && y === 6)) continue;
      placeAlign(mod, res, x, y);
    }
    mod[n - 8][8] = 1; res[n - 8][8] = true;
    for (let i = 0; i < 9; i++) { res[8][i] = true; res[i][8] = true; }
    for (let i = 0; i < 8; i++) { res[8][n - 1 - i] = true; res[n - 1 - i][8] = true; }
    if (ver >= 7) {
      for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
        res[i][n - 11 + j] = true;
        res[n - 11 + j][i] = true;
      }
    }
  }

  function maskFn(id, x, y) {
    switch (id) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
      case 5: return (x * y) % 2 + (x * y) % 3 === 0;
      case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
      default: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    }
  }

  function placeData(mod, res, data, mask) {
    const n = mod.length;
    const bits = [];
    data.forEach(b => { for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1); });
    let bi = 0, dir = -1, y = n - 1;
    for (let x = n - 1; x > 0; x -= 2) {
      if (x === 6) x--;
      for (;;) {
        for (let dx = 0; dx < 2; dx++) {
          const xx = x - dx;
          if (res[y][xx]) continue;
          let bit = bi < bits.length ? bits[bi++] : 0;
          if (maskFn(mask, xx, y)) bit ^= 1;
          mod[y][xx] = bit;
        }
        y += dir;
        if (y < 0 || y >= n) { y -= dir; dir = -dir; break; }
      }
    }
  }

  function bchFormat(data) {
    let d = data << 10;
    for (let i = 14; i >= 10; i--) if ((d >> i) & 1) d ^= 0x537 << (i - 10);
    return ((data << 10) | d) ^ 0x5412;
  }
  function bchVersion(ver) {
    let d = ver << 12;
    for (let i = 17; i >= 12; i--) if ((d >> i) & 1) d ^= 0x1f25 << (i - 12);
    return (ver << 12) | d;
  }
  function placeFormat(mod, mask) {
    const n = mod.length;
    const bits = bchFormat((0b00 << 3) | mask); // ECC M = 00
    const put = (x, y, i) => { mod[y][x] = (bits >> i) & 1; };
    for (let i = 0; i <= 5; i++) put(8, i, i);
    put(8, 7, 6); put(8, 8, 7); put(7, 8, 8);
    for (let i = 9; i < 15; i++) put(14 - i, 8, i);
    for (let i = 0; i < 8; i++) put(n - 1 - i, 8, i);
    for (let i = 8; i < 15; i++) put(8, n - 15 + i, i);
  }
  function placeVersion(mod, ver) {
    if (ver < 7) return;
    const n = mod.length;
    const bits = bchVersion(ver);
    for (let i = 0; i < 18; i++) {
      const bit = (bits >> i) & 1;
      const a = Math.floor(i / 3), b = i % 3;
      mod[a][n - 11 + b] = bit;
      mod[n - 11 + b][a] = bit;
    }
  }

  function penalty(mod) {
    const n = mod.length;
    let score = 0;
    const runScore = line => {
      let run = 1;
      for (let i = 1; i < n; i++) {
        if (line[i] === line[i - 1]) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    };
    for (let y = 0; y < n; y++) runScore(mod[y]);
    for (let x = 0; x < n; x++) { const col = []; for (let y = 0; y < n; y++) col.push(mod[y][x]); runScore(col); }
    for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
      const v = mod[y][x];
      if (v === mod[y][x + 1] && v === mod[y + 1][x] && v === mod[y + 1][x + 1]) score += 3;
    }
    const finder = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const finder2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    const match = (line, pat, i) => pat.every((v, k) => line[i + k] === v);
    for (let y = 0; y < n; y++) for (let x = 0; x <= n - 11; x++) {
      if (match(mod[y], finder, x) || match(mod[y], finder2, x)) score += 40;
    }
    for (let x = 0; x < n; x++) {
      const col = []; for (let y = 0; y < n; y++) col.push(mod[y][x]);
      for (let y = 0; y <= n - 11; y++) if (match(col, finder, y) || match(col, finder2, y)) score += 40;
    }
    let dark = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (mod[y][x]) dark++;
    const pct = dark * 100 / (n * n);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function cloneMod(mod) { return mod.map(row => row.slice()); }

  function encode(text, opt) {
    const o = opt || {};
    const payload = String(text == null ? '' : text);
    if (!payload) throw new Error('Enter a URL, text, or Wi-Fi details for the QR code.');
    const ver = o.version || chooseVersion(encodeBytes(payload).length);
    const data = interleave(buildData(payload, ver), ver);
    const n = sizeOf(ver);
    let best = null, bestScore = Infinity, bestMask = 0;
    for (let mask = 0; mask < 8; mask++) {
      const mod = blank(n);
      const res = reservedBlank(n);
      placeFunction(mod, res, ver);
      placeData(mod, res, data, mask);
      placeFormat(mod, mask);
      placeVersion(mod, ver);
      const sc = penalty(mod);
      if (sc < bestScore) { bestScore = sc; best = cloneMod(mod); bestMask = mask; }
    }
    return { modules: best, size: n, version: ver, mask: bestMask, text: payload };
  }

  function wifiPayload(ssid, password, auth) {
    const t = auth || (password ? 'WPA' : 'nopass');
    const esc = s => String(s || '').replace(/([\\;,:"])/g, '\\$1');
    return 'WIFI:T:' + t + ';S:' + esc(ssid) + ';P:' + esc(password || '') + ';;';
  }

  function finderOk(qr) {
    const m = qr.modules, n = qr.size;
    const check = (x0, y0) => {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        const on = x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4);
        if (!!m[y0 + y][x0 + x] !== on) return false;
      }
      return true;
    };
    return check(0, 0) && check(n - 7, 0) && check(0, n - 7);
  }

  const api = { encode, wifiPayload, finderOk, chooseVersion, sizeOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BWQR = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
