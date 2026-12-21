/* Client-side 3MF reader: ZIP + 3D/3dmodel.model XML -> triangle soup for the in-browser slicer. */
(function (root) {
  'use strict';

  function u16(dv, o) { return dv.getUint16(o, true); }
  function u32(dv, o) { return dv.getUint32(o, true); }

  function findEocd(u8) {
    const min = Math.max(0, u8.length - 22 - 65535);
    for (let i = u8.length - 22; i >= min; i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4b && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) return i;
    }
    return -1;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('This browser cannot unpack compressed 3MF files. Try a current Chrome, Edge, Firefox or Safari.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function unzip(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 22) throw new Error('This 3MF file is too small to be a ZIP archive.');
    if (!(u8[0] === 0x50 && u8[1] === 0x4b)) throw new Error('This file is not a 3MF archive (missing ZIP header).');
    const eocd = findEocd(u8);
    if (eocd < 0) throw new Error('This 3MF archive is truncated or corrupted (no ZIP directory).');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const count = u16(dv, eocd + 10);
    let cd = u32(dv, eocd + 16);
    const files = {};
    for (let i = 0; i < count; i++) {
      if (cd + 46 > u8.length || u32(dv, cd) !== 0x02014b50) throw new Error('This 3MF archive has a damaged directory.');
      const method = u16(dv, cd + 10);
      const comp = u32(dv, cd + 20);
      const uncomp = u32(dv, cd + 24);
      const nameLen = u16(dv, cd + 28);
      const extraLen = u16(dv, cd + 30);
      const commentLen = u16(dv, cd + 32);
      const localOff = u32(dv, cd + 42);
      const name = new TextDecoder('utf-8').decode(u8.subarray(cd + 46, cd + 46 + nameLen));
      if (localOff + 30 > u8.length || u32(dv, localOff) !== 0x04034b50) throw new Error('This 3MF archive has a damaged file header.');
      const locNameLen = u16(dv, localOff + 26);
      const locExtra = u16(dv, localOff + 28);
      const dataStart = localOff + 30 + locNameLen + locExtra;
      const data = u8.subarray(dataStart, dataStart + comp);
      let out;
      if (method === 0) out = data.slice();
      else if (method === 8) out = await inflateRaw(data);
      else throw new Error('This 3MF uses unsupported ZIP compression (' + method + ').');
      if (uncomp && out.length !== uncomp && method === 0) {
        // stored size mismatch is treated as corruption
        throw new Error('This 3MF archive is corrupted (size mismatch in ' + name + ').');
      }
      files[name.replace(/\\/g, '/')] = out;
      cd += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }

  function decodeXml(bytes) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  function attr(tag, name) {
    const re = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i');
    const m = re.exec(tag);
    if (m) return m[1];
    const re2 = new RegExp("\\b" + name + "\\s*=\\s*'([^']*)'", 'i');
    const m2 = re2.exec(tag);
    return m2 ? m2[1] : null;
  }

  function unitScale(unit) {
    const u = String(unit || 'millimeter').toLowerCase();
    if (u === 'micron') return 0.001;
    if (u === 'millimeter' || u === 'millimetre') return 1;
    if (u === 'centimeter' || u === 'centimetre') return 10;
    if (u === 'inch') return 25.4;
    if (u === 'foot') return 304.8;
    if (u === 'meter' || u === 'metre') return 1000;
    return 1;
  }

  function parseTransform(s) {
    if (!s) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const n = s.trim().split(/[\s,]+/).map(Number);
    if (n.length !== 12 || n.some(v => !isFinite(v))) return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    return n;
  }

  function applyT(t, x, y, z) {
    return [
      t[0] * x + t[3] * y + t[6] * z + t[9],
      t[1] * x + t[4] * y + t[7] * z + t[10],
      t[2] * x + t[5] * y + t[8] * z + t[11]
    ];
  }

  function mul43(a, b) {
    return [
      a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
      a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
      a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
      a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
      a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
      a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
      a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
      a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
      a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
      a[9] * b[0] + a[10] * b[3] + a[11] * b[6] + b[9],
      a[9] * b[1] + a[10] * b[4] + a[11] * b[7] + b[10],
      a[9] * b[2] + a[10] * b[5] + a[11] * b[8] + b[11]
    ];
  }

  function parseModelObjects(xml) {
    if (!xml || !/<model[\s>]/i.test(xml)) throw new Error('This 3MF has no 3D model XML.');
    const modelTag = /<model\b[^>]*>/i.exec(xml);
    const scale = unitScale(modelTag ? attr(modelTag[0], 'unit') : 'millimeter');
    const objects = {};
    const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/gi;
    let om;
    while ((om = objRe.exec(xml))) {
      const id = attr(om[1], 'id');
      const body = om[2];
      const mesh = /<mesh\b[^>]*>([\s\S]*?)<\/mesh>/i.exec(body);
      const comps = [];
      const cRe = /<component\b([^>]*)\/?>/gi;
      let cm;
      while ((cm = cRe.exec(body))) {
        comps.push({ objectid: attr(cm[1], 'objectid'), path: attr(cm[1], 'path') || attr(cm[1], 'p:path'), transform: parseTransform(attr(cm[1], 'transform')) });
      }
      const verts = [];
      const tris = [];
      if (mesh) {
        const vRe = /<vertex\b([^>]*)\/?>/gi;
        let vm;
        while ((vm = vRe.exec(mesh[1]))) {
          verts.push([parseFloat(attr(vm[1], 'x')), parseFloat(attr(vm[1], 'y')), parseFloat(attr(vm[1], 'z'))]);
        }
        const tRe = /<triangle\b([^>]*)\/?>/gi;
        let tm;
        while ((tm = tRe.exec(mesh[1]))) {
          tris.push([parseInt(attr(tm[1], 'v1'), 10), parseInt(attr(tm[1], 'v2'), 10), parseInt(attr(tm[1], 'v3'), 10)]);
        }
      }
      objects[id] = { verts, tris, comps };
    }
    const items = [];
    const iRe = /<item\b([^>]*)\/?>/gi;
    let im;
    while ((im = iRe.exec(xml))) items.push({ objectid: attr(im[1], 'objectid'), path: attr(im[1], 'path') || attr(im[1], 'p:path'), transform: parseTransform(attr(im[1], 'transform')) });
    return { objects, items, scale };
  }

  function meshFromXml(xml, extraModels) {
    const models = extraModels || {};
    const root = parseModelObjects(xml);
    if (!Object.keys(root.objects).length && !Object.keys(models).length) throw new Error('This 3MF contains no mesh objects.');
    const items = root.items.length ? root.items : Object.keys(root.objects).map(id => ({ objectid: id, transform: parseTransform(null) }));
    const nums = [];
    function tableFor(path, current) {
      if (!path) return current || root;
      const key = String(path).replace(/^\//, '');
      const xmlPart = models[key] || models['3D/' + key] || models[key.replace(/^3D\//, '')];
      if (!xmlPart) throw new Error('This 3MF refers to a missing model part (' + path + ').');
      return parseModelObjects(xmlPart);
    }
    function emitObject(table, id, t, depth) {
      if (depth > 12) throw new Error('This 3MF has component nesting that is too deep.');
      const obj = table.objects[id];
      if (!obj) throw new Error('This 3MF refers to a missing object (' + id + ').');
      obj.comps.forEach(c => emitObject(tableFor(c.path, table), c.objectid, mul43(t, c.transform), depth + 1));
      obj.tris.forEach(tri => {
        const a = obj.verts[tri[0]], b = obj.verts[tri[1]], c = obj.verts[tri[2]];
        if (!a || !b || !c) throw new Error('This 3MF has a triangle that points at a missing vertex.');
        if (![a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]].every(isFinite)) throw new Error('This 3MF has a triangle with invalid coordinates.');
        const A = applyT(t, a[0] * table.scale, a[1] * table.scale, a[2] * table.scale);
        const B = applyT(t, b[0] * table.scale, b[1] * table.scale, b[2] * table.scale);
        const C = applyT(t, c[0] * table.scale, c[1] * table.scale, c[2] * table.scale);
        nums.push(A[0], A[1], A[2], B[0], B[1], B[2], C[0], C[1], C[2]);
      });
    }
    items.forEach(it => emitObject(tableFor(it.path, root), it.objectid, it.transform, 0));
    if (nums.length < 9) throw new Error('This 3MF has no printable triangles.');
    return { verts: new Float32Array(nums), format: '3mf', triCount: nums.length / 9, unitScale: root.scale };
  }

  function findModelFile(files) {
    const names = Object.keys(files);
    const hit = names.find(n => /(^|\/)3dmodel\.model$/i.test(n)) || names.find(n => /\.model$/i.test(n));
    if (!hit) throw new Error('This 3MF archive has no 3D model file.');
    return hit;
  }

  async function parse3mf(buf) {
    const files = await unzip(buf);
    const name = findModelFile(files);
    const xml = decodeXml(files[name]);
    const models = {};
    Object.keys(files).forEach(n => { if (/\.model$/i.test(n)) models[n.replace(/^\//, '')] = decodeXml(files[n]); });
    return meshFromXml(xml, models);
  }

  function is3mfBuffer(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    return u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b;
  }

  // Minimal ZIP writer (stored) so tests can build a 3MF without extra libraries.
  function crc32(u8) {
    let c = ~0;
    for (let i = 0; i < u8.length; i++) {
      c ^= u8[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  }
  function concat(parts) {
    const n = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(n);
    let o = 0;
    parts.forEach(p => { out.set(p, o); o += p.length; });
    return out;
  }
  function zipStore(files) {
    const enc = new TextEncoder();
    const locals = [];
    const centrals = [];
    let offset = 0;
    Object.keys(files).forEach(name => {
      const data = typeof files[name] === 'string' ? enc.encode(files[name]) : files[name];
      const nameBytes = enc.encode(name);
      const crc = crc32(data);
      const local = new Uint8Array(30 + nameBytes.length);
      const ld = new DataView(local.buffer);
      ld.setUint32(0, 0x04034b50, true);
      ld.setUint16(4, 20, true);
      ld.setUint16(8, 0, true);
      ld.setUint32(14, crc, true);
      ld.setUint32(18, data.length, true);
      ld.setUint32(22, data.length, true);
      ld.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);
      locals.push(local, data);
      const cen = new Uint8Array(46 + nameBytes.length);
      const cd = new DataView(cen.buffer);
      cd.setUint32(0, 0x02014b50, true);
      cd.setUint16(4, 20, true);
      cd.setUint16(6, 20, true);
      cd.setUint32(16, crc, true);
      cd.setUint32(20, data.length, true);
      cd.setUint32(24, data.length, true);
      cd.setUint16(28, nameBytes.length, true);
      cd.setUint32(42, offset, true);
      cen.set(nameBytes, 46);
      centrals.push(cen);
      offset += local.length + data.length;
    });
    const cdStart = offset;
    const cdSize = centrals.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const ed = new DataView(eocd.buffer);
    ed.setUint32(0, 0x06054b50, true);
    ed.setUint16(8, centrals.length, true);
    ed.setUint16(10, centrals.length, true);
    ed.setUint32(12, cdSize, true);
    ed.setUint32(16, cdStart, true);
    return concat(locals.concat(centrals, [eocd]));
  }

  function cube3mfXml(size) {
    const s = size || 10;
    const v = [
      [0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0],
      [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]
    ];
    const t = [
      [0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6],
      [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2],
      [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0]
    ];
    return '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n' +
      ' <resources><object id="1" type="model"><mesh><vertices>' +
      v.map(p => '<vertex x="' + p[0] + '" y="' + p[1] + '" z="' + p[2] + '"/>').join('') +
      '</vertices><triangles>' +
      t.map(p => '<triangle v1="' + p[0] + '" v2="' + p[1] + '" v3="' + p[2] + '"/>').join('') +
      '</triangles></mesh></object></resources>\n' +
      ' <build><item objectid="1"/></build>\n</model>\n';
  }

  function makeCube3mf(size) {
    return zipStore({
      '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
      '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
      '3D/3dmodel.model': cube3mfXml(size)
    });
  }

  const api = { unzip, parse3mf, meshFromXml, is3mfBuffer, zipStore, makeCube3mf, cube3mfXml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BW3MF = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
