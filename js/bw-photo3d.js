/* Bedwright Photo to 3D: turns an AI-made model (OBJ or GLB) into a print-ready file.
   Everything here runs on the device: orient, size to the printer, flat base, optional stand,
   colour groups for multi-colour printers, STL and painted 3MF. Works in the browser and in Node tests. */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const MeshLib = isNode ? require('./bw-mesh.js') : root.BWMesh;
  const ThreeMF = isNode ? require('./bw-3mf.js') : root.BW3MF;

  /* ---------- Token prices shown in the app (the server has the same table) ---------- */
  const PRICING = {
    quality: {
      standard: { tokens: 10, label: 'Standard', note: 'Good for most figures, pets and gifts. About 1 to 2 minutes.' },
      detailed: { tokens: 15, label: 'Detailed', note: 'Sharper edges and finer detail. About 2 to 4 minutes.' }
    },
    welcomeTokens: 10,
    freeChatPerDay: 20,
    chatTokens: 1,
    packs: [
      { id: 'starter', tokens: 50, cents: 499, label: 'Starter', note: '5 photo models' },
      { id: 'maker', tokens: 150, cents: 1299, label: 'Maker', note: '15 photo models', best: true },
      { id: 'studio', tokens: 400, cents: 2999, label: 'Studio', note: '40 photo models' }
    ]
  };

  /* ---------- Model readers ---------- */
  // A model is a triangle soup: pos has 9 floats per triangle, uv 6 floats (or null), col 3 bytes (or null).
  function makeModel(pos, uv, col) {
    return { pos, uv: uv || null, col: col || null, count: pos.length / 9 };
  }

  function parseObj(text) {
    const v = [], vt = [], vc = [];
    const pos = [], uv = [], col = [];
    let hasUv = false, hasCol = false, mtllib = null;
    const lines = String(text).split(/\r?\n/);
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (!line || line.charCodeAt(0) === 35) continue;
      const c0 = line.charCodeAt(0), c1 = line.charCodeAt(1);
      if (c0 === 118 && c1 === 32) { // "v "
        const p = line.trim().split(/\s+/);
        v.push(+p[1], +p[2], +p[3]);
        if (p.length >= 7) { hasCol = true; const s = (+p[4] > 1 || +p[5] > 1 || +p[6] > 1) ? 1 : 255; vc.push(+p[4] * s, +p[5] * s, +p[6] * s); } else vc.push(200, 200, 200);
      } else if (c0 === 118 && c1 === 116) { // "vt"
        const p = line.trim().split(/\s+/);
        vt.push(+p[1], +p[2]);
      } else if (c0 === 102 && c1 === 32) { // "f "
        const p = line.trim().split(/\s+/).slice(1);
        const vi = [], ti = [];
        for (let k = 0; k < p.length; k++) {
          const s = p[k].split('/');
          let a = parseInt(s[0], 10);
          a = a < 0 ? v.length / 3 + a : a - 1;
          vi.push(a);
          if (s[1]) { let b = parseInt(s[1], 10); b = b < 0 ? vt.length / 2 + b : b - 1; ti.push(b); } else ti.push(-1);
        }
        for (let k = 1; k + 1 < vi.length; k++) {
          const tri = [0, k, k + 1];
          for (let q = 0; q < 3; q++) {
            const a = vi[tri[q]], b = ti[tri[q]];
            pos.push(v[a * 3], v[a * 3 + 1], v[a * 3 + 2]);
            if (b >= 0) { hasUv = true; uv.push(vt[b * 2], vt[b * 2 + 1]); } else uv.push(0, 0);
            col.push(vc[a * 3], vc[a * 3 + 1], vc[a * 3 + 2]);
          }
        }
      } else if (line.startsWith('mtllib ')) {
        mtllib = line.slice(7).trim();
      }
    }
    if (!pos.length) throw new Error('This model file has no triangles.');
    if (pos.some(n => !isFinite(n))) throw new Error('This model file has broken numbers in it.');
    const m = makeModel(new Float32Array(pos), hasUv ? new Float32Array(uv) : null, hasCol ? perTriColor(new Uint8Array(col)) : null);
    m.mtllib = mtllib;
    return m;
  }

  // per-vertex colour (3 bytes each, 3 per tri) to per-tri colour
  function perTriColor(vcol) {
    const n = vcol.length / 9, out = new Uint8Array(n * 3);
    for (let t = 0; t < n; t++) for (let c = 0; c < 3; c++) out[t * 3 + c] = (vcol[t * 9 + c] + vcol[t * 9 + 3 + c] + vcol[t * 9 + 6 + c]) / 3;
    return out;
  }

  function mat4Mul(a, b) {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }
  function nodeMatrix(n) {
    if (n.matrix) return n.matrix.slice();
    const t = n.translation || [0, 0, 0], s = n.scale || [1, 1, 1], q = n.rotation || [0, 0, 0, 1];
    const [x, y, z, w] = q;
    const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    return [
      (1 - 2 * (yy + zz)) * s[0], 2 * (xy + wz) * s[0], 2 * (xz - wy) * s[0], 0,
      2 * (xy - wz) * s[1], (1 - 2 * (xx + zz)) * s[1], 2 * (yz + wx) * s[1], 0,
      2 * (xz + wy) * s[2], 2 * (yz - wx) * s[2], (1 - 2 * (xx + yy)) * s[2], 0,
      t[0], t[1], t[2], 1
    ];
  }

  function parseGlb(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8.length < 20 || dv.getUint32(0, true) !== 0x46546C67) throw new Error('This is not a GLB model file.');
    let off = 12, json = null, bin = null;
    while (off + 8 <= u8.length) {
      const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
      const chunk = u8.subarray(off + 8, off + 8 + len);
      if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(chunk));
      else if (type === 0x004E4942) bin = chunk;
      off += 8 + len;
    }
    if (!json) throw new Error('This GLB file has no scene data.');
    const ext = (json.extensionsRequired || []).concat(json.extensionsUsed || []);
    if (ext.includes('KHR_draco_mesh_compression') || ext.includes('EXT_meshopt_compression')) {
      throw new Error('This GLB is compressed in a way Bedwright cannot read yet. Export it as OBJ or plain GLB.');
    }
    const views = json.bufferViews || [], accs = json.accessors || [];
    const COMP = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
    const NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
    function read(ai) {
      const a = accs[ai];
      if (!a) return null;
      const bv = views[a.bufferView];
      const n = NUM[a.type], cs = COMP[a.componentType];
      const stride = (bv && bv.byteStride) || n * cs;
      const base = (bv ? bv.byteOffset || 0 : 0) + (a.byteOffset || 0);
      const out = new Float64Array(a.count * n);
      const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < n; k++) {
        const o = base + i * stride + k * cs;
        let val;
        switch (a.componentType) {
          case 5126: val = bdv.getFloat32(o, true); break;
          case 5125: val = bdv.getUint32(o, true); break;
          case 5123: val = bdv.getUint16(o, true); if (a.normalized) val /= 65535; break;
          case 5121: val = bdv.getUint8(o); if (a.normalized) val /= 255; break;
          case 5122: val = bdv.getInt16(o, true); if (a.normalized) val = Math.max(val / 32767, -1); break;
          default: val = bdv.getInt8(o); if (a.normalized) val = Math.max(val / 127, -1);
        }
        out[i * n + k] = val;
      }
      return { data: out, n };
    }
    const pos = [], uv = [], col = [];
    let hasUv = false, hasCol = false, texIndex = null;
    function addMesh(mi, m) {
      const mesh = json.meshes[mi];
      (mesh.primitives || []).forEach(pr => {
        if (pr.mode != null && pr.mode !== 4) return;
        const P = read(pr.attributes.POSITION);
        if (!P) return;
        const T = pr.attributes.TEXCOORD_0 != null ? read(pr.attributes.TEXCOORD_0) : null;
        const C = pr.attributes.COLOR_0 != null ? read(pr.attributes.COLOR_0) : null;
        const I = pr.indices != null ? read(pr.indices) : null;
        const count = I ? I.data.length : P.data.length / 3;
        const mat = pr.material != null && json.materials ? json.materials[pr.material] : null;
        const bct = mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorTexture;
        if (bct && texIndex == null) texIndex = bct.index;
        const bcf = mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorFactor;
        for (let i = 0; i + 2 < count; i += 3) {
          for (let q = 0; q < 3; q++) {
            const vi = I ? I.data[i + q] : i + q;
            const x = P.data[vi * 3], y = P.data[vi * 3 + 1], z = P.data[vi * 3 + 2];
            pos.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]);
            if (T) { hasUv = true; uv.push(T.data[vi * 2], T.data[vi * 2 + 1]); } else uv.push(0, 0);
            if (C) { hasCol = true; col.push(C.data[vi * C.n] * 255, C.data[vi * C.n + 1] * 255, C.data[vi * C.n + 2] * 255); }
            else if (bcf) { hasCol = true; col.push(bcf[0] * 255, bcf[1] * 255, bcf[2] * 255); }
            else col.push(200, 200, 200);
          }
        }
      });
    }
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    function walk(ni, parent) {
      const n = json.nodes[ni];
      const m = mat4Mul(parent, nodeMatrix(n));
      if (n.mesh != null) addMesh(n.mesh, m);
      (n.children || []).forEach(c => walk(c, m));
    }
    const scene = json.scenes && json.scenes[json.scene || 0];
    if (scene && scene.nodes) scene.nodes.forEach(ni => walk(ni, identity));
    else (json.meshes || []).forEach((_, mi) => addMesh(mi, identity));
    if (!pos.length) throw new Error('This GLB file has no triangles.');
    // glTF UVs already count v from the top of the image; OBJ UVs count from the bottom.
    const model = makeModel(new Float32Array(pos), hasUv ? new Float32Array(uv) : null, hasCol ? perTriColor(new Uint8Array(col)) : null);
    model.uvTopDown = true;
    if (texIndex != null && json.textures && json.textures[texIndex]) {
      const img = json.images && json.images[json.textures[texIndex].source];
      if (img && img.bufferView != null) {
        const bv = views[img.bufferView];
        model.textureBytes = bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
        model.textureMime = img.mimeType || 'image/png';
      }
    }
    return model;
  }

  function parseAny(buf, nameHint) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length >= 4 && u8[0] === 0x67 && u8[1] === 0x6C && u8[2] === 0x54 && u8[3] === 0x46) return parseGlb(u8);
    if (u8.length >= 2 && u8[0] === 0x50 && u8[1] === 0x4B) throw new Error('This looks like a 3MF or ZIP file. Open it in the 3D Print tab instead.');
    const head = new TextDecoder().decode(u8.subarray(0, Math.min(u8.length, 400)));
    if (/^\s*solid\b/.test(head) || /\.stl$/i.test(nameHint || '')) {
      const tris = MeshLib.parseStl(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
      const pos = new Float32Array(tris.length * 9);
      tris.forEach((t, i) => t.forEach((p, k) => { pos[i * 9 + k * 3] = p[0]; pos[i * 9 + k * 3 + 1] = p[1]; pos[i * 9 + k * 3 + 2] = p[2]; }));
      const m = makeModel(pos); m.zUp = true; return m;
    }
    return parseObj(new TextDecoder().decode(u8));
  }


  /* ---------- Colour picture plaque (free, no AI) ---------- */
  // Turns a picture into a raised, painted plaque: the background is dropped, each pixel becomes a
  // little column (taller where the picture is darker), and the colours are painted for AMS printers.
  // rgba: Uint8ClampedArray (w*h*4). Returns a z-up model in millimetres, sized to widthMm.
  function buildPlaque(rgba, w, h, opts) {
    opts = opts || {};
    const widthMm = opts.widthMm || 120;
    const baseMm = opts.baseMm == null ? 2 : opts.baseMm;
    const reliefMm = opts.reliefMm == null ? 1.2 : opts.reliefMm;
    const cell = widthMm / w;
    const lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) lum[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
    // background: flood fill from the border through pixels close to the border colour or near white
    const keep = new Uint8Array(w * h).fill(1);
    if (opts.removeBg !== false) {
      const corners = [0, w - 1, (h - 1) * w, h * w - 1].map(i => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
      const bgLike = i => {
        const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2], a = rgba[i * 4 + 3];
        if (a < 40) return true;
        if (lum[i] > 0.9 && Math.max(r, g, b) - Math.min(r, g, b) < 28) return true;
        return corners.some(c => Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b) < 36);
      };
      const stack = [];
      for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
      for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
      while (stack.length) {
        const i = stack.pop();
        if (!keep[i] || !bgLike(i)) continue;
        keep[i] = 0;
        const x = i % w, y = (i / w) | 0;
        if (x > 0) stack.push(i - 1);
        if (x < w - 1) stack.push(i + 1);
        if (y > 0) stack.push(i - w);
        if (y < h - 1) stack.push(i + w);
      }
      // drop specks: keep only pieces with at least 1% of the kept area
      const label = new Int32Array(w * h).fill(-1), sizes = [];
      for (let i = 0; i < w * h; i++) {
        if (!keep[i] || label[i] >= 0) continue;
        const id = sizes.length; let n = 0; const st = [i]; label[i] = id;
        while (st.length) {
          const j = st.pop(); n++;
          const x = j % w, y = (j / w) | 0;
          const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
          nb.forEach(k => { if (k >= 0 && keep[k] && label[k] < 0) { label[k] = id; st.push(k); } });
        }
        sizes.push(n);
      }
      const total = sizes.reduce((a, b) => a + b, 0);
      for (let i = 0; i < w * h; i++) if (keep[i] && sizes[label[i]] < total * 0.01) keep[i] = 0;
    }
    // height per pixel, lightly smoothed so the surface is not noisy
    const hgt = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!keep[i]) continue;
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || !keep[yy * w + xx]) continue;
        s += lum[yy * w + xx]; n++;
      }
      hgt[i] = baseMm + reliefMm * (1 - s / n);
    }
    // one continuous surface: corner heights are the average of the kept pixels around them, so the
    // plaque is a single closed solid (flat back, walls around the outline)
    const cw = w + 1;
    const ch = new Float32Array(cw * (h + 1));
    for (let y = 0; y <= h; y++) for (let x = 0; x <= w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 0; dy++) for (let dx = -1; dx <= 0; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h || !keep[yy * w + xx]) continue;
        s += hgt[yy * w + xx]; n++;
      }
      ch[y * cw + x] = n ? s / n : baseMm;
    }
    const top = [], topC = [], rest = [], restC = [];
    const X = x => x * cell, Y = y => (h - y) * cell;
    const P3 = (x, y) => [X(x), Y(y), ch[y * cw + x]];
    const B3 = (x, y) => [X(x), Y(y), 0];
    const col = i => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]];
    const tri = (arr, carr, a, b, c, cc) => { arr.push(...a, ...b, ...c); carr.push(...cc); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!keep[i]) continue;
      const c = col(i);
      // image row y runs downwards; model y runs upwards, so (x, y+1) is the lower-left corner
      const ll = P3(x, y + 1), lr = P3(x + 1, y + 1), ur = P3(x + 1, y), ul = P3(x, y);
      tri(top, topC, ll, lr, ur, c); tri(top, topC, ll, ur, ul, c);
      const bll = B3(x, y + 1), blr = B3(x + 1, y + 1), bur = B3(x + 1, y), bul = B3(x, y);
      tri(rest, restC, bll, bur, blr, c); tri(rest, restC, bll, bul, bur, c);
      const open = (nx, ny) => nx < 0 || ny < 0 || nx >= w || ny >= h || !keep[ny * w + nx];
      if (open(x - 1, y)) { tri(rest, restC, bll, ll, ul, c); tri(rest, restC, bll, ul, bul, c); }
      if (open(x + 1, y)) { tri(rest, restC, blr, bur, ur, c); tri(rest, restC, blr, ur, lr, c); }
      if (open(x, y + 1)) { tri(rest, restC, bll, blr, lr, c); tri(rest, restC, bll, lr, ll, c); }
      if (open(x, y - 1)) { tri(rest, restC, bul, ul, ur, c); tri(rest, restC, bul, ur, bur, c); }
    }
    if (!top.length) throw new Error('Nothing was left after removing the background. Try a photo with a plainer background.');
    const pos = new Float32Array(top.length + rest.length); pos.set(top); pos.set(rest, top.length);
    const cc = new Uint8Array(topC.length + restC.length); cc.set(topC); cc.set(restC, topC.length);
    const m = makeModel(pos, null, cc);
    m.zUp = true; m.plaque = true; m.topTris = top.length / 9;
    m.kept = keep.reduce((a, b) => a + b, 0) / (w * h);
    return m;
  }

  /* ---------- Colour per triangle ---------- */
  // sampler(u, v) -> [r, g, b] with v measured from the top of the texture image.
  function triColors(model, sampler) {
    const n = model.count, out = new Uint8Array(n * 3);
    if (model.uv && sampler) {
      const uv = model.uv, flip = !model.uvTopDown;
      for (let t = 0; t < n; t++) {
        const o = t * 6;
        let r = 0, g = 0, b = 0;
        const pts = [[uv[o], uv[o + 1]], [uv[o + 2], uv[o + 3]], [uv[o + 4], uv[o + 5]],
          [(uv[o] + uv[o + 2] + uv[o + 4]) / 3, (uv[o + 1] + uv[o + 3] + uv[o + 5]) / 3]];
        for (let k = 0; k < 4; k++) {
          const w = k === 3 ? 2 : 1;
          const c = sampler(pts[k][0], flip ? 1 - pts[k][1] : pts[k][1]);
          r += c[0] * w; g += c[1] * w; b += c[2] * w;
        }
        out[t * 3] = r / 5; out[t * 3 + 1] = g / 5; out[t * 3 + 2] = b / 5;
      }
      return out;
    }
    if (model.col) return model.col.slice();
    out.fill(205);
    return out;
  }

  /* ---------- Geometry helpers ---------- */
  function bounds(pos) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3) {
      for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
    }
    return { minX: b[0], minY: b[1], minZ: b[2], maxX: b[3], maxY: b[4], maxZ: b[5], x: b[3] - b[0], y: b[4] - b[1], z: b[5] - b[2] };
  }

  function rotate(pos, axis, deg) {
    if (!deg) return;
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      if (axis === 'x') { pos[i + 1] = y * c - z * s; pos[i + 2] = y * s + z * c; }
      else if (axis === 'y') { pos[i] = x * c + z * s; pos[i + 2] = -x * s + z * c; }
      else { pos[i] = x * c - y * s; pos[i + 1] = x * s + y * c; }
    }
  }

  // Cut everything below z = cz, keep the rest, and close the cut with a flat floor at z = cz.
  function cutBelow(pos, col, cz) {
    const outP = [], outC = [], segs = [];
    const n = pos.length / 9;
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, cz];
    for (let t = 0; t < n; t++) {
      const o = t * 9;
      const v = [[pos[o], pos[o + 1], pos[o + 2]], [pos[o + 3], pos[o + 4], pos[o + 5]], [pos[o + 6], pos[o + 7], pos[o + 8]]];
      const up = v.map(p => p[2] >= cz);
      const cnt = up[0] + up[1] + up[2];
      const cr = col[t * 3], cg = col[t * 3 + 1], cb = col[t * 3 + 2];
      const emit = (a, b, c) => { outP.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); outC.push(cr, cg, cb); };
      if (cnt === 3) { emit(v[0], v[1], v[2]); continue; }
      if (cnt === 0) continue;
      // rotate so the odd vertex is first, keeping winding
      let k = 0;
      if (cnt === 1) k = up.indexOf(true); else k = up.indexOf(false);
      const A = v[k], B = v[(k + 1) % 3], C = v[(k + 2) % 3];
      const ab = lerp(A, B, (cz - A[2]) / (B[2] - A[2]));
      const ac = lerp(A, C, (cz - A[2]) / (C[2] - A[2]));
      if (cnt === 1) { emit(A, ab, ac); segs.push([ac, ab]); }
      else { emit(ab, B, C); emit(ab, C, ac); segs.push([ab, ac]); }
    }
    return { pos: outP, col: outC, segs };
  }

  function stitch(segs) {
    const key = p => Math.round(p[0] * 1e3) + ',' + Math.round(p[1] * 1e3);
    const starts = new Map();
    segs.forEach((s, i) => {
      const k = key(s[0]);
      if (!starts.has(k)) starts.set(k, []);
      starts.get(k).push(i);
    });
    const used = new Uint8Array(segs.length);
    const loops = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const loop = [segs[i][0], segs[i][1]];
      const startKey = key(segs[i][0]);
      let cur = segs[i][1], guard = 0;
      while (guard++ < segs.length + 2) {
        const k = key(cur);
        if (k === startKey) { loop.pop(); break; }
        const cand = (starts.get(k) || []).find(j => !used[j]);
        if (cand == null) break;
        used[cand] = 1;
        cur = segs[cand][1];
        loop.push(cur);
      }
      if (loop.length >= 3) loops.push(loop.map(p => [p[0], p[1]]));
    }
    return loops;
  }

  function capFaces(loops, z) {
    const out = [];
    let area = 0;
    MeshLib.groupContours(loops).forEach(g => {
      area += Math.abs(MeshLib.signedArea(g.outer));
      g.holes.forEach(h => { area -= Math.abs(MeshLib.signedArea(h)); });
      MeshLib.triangulate(g.outer, g.holes).forEach(f => {
        const cross = (f[1][0] - f[0][0]) * (f[2][1] - f[0][1]) - (f[1][1] - f[0][1]) * (f[2][0] - f[0][0]);
        const tri = cross > 0 ? [f[0], f[2], f[1]] : f; // floor faces point down
        out.push(tri[0][0], tri[0][1], z, tri[1][0], tri[1][1], z, tri[2][0], tri[2][1], z);
      });
    });
    return { faces: out, area: Math.max(0, area) };
  }

  function standFaces(bx, margin, h, maxX, maxY) {
    const rx = Math.min(Math.max(bx.x / 2 + margin, 8), maxX / 2), ry = Math.min(Math.max(bx.y / 2 + margin, 8), maxY / 2);
    const r = Math.max(rx, ry);
    const ring = MeshLib.circle(0, 0, 1, 72).map(p => [p[0] * rx, p[1] * ry]);
    const m = new MeshLib.Mesh();
    MeshLib.extrude(m, ring, [], 0, h);
    const out = [];
    m.tris.forEach(t => t.forEach(p => out.push(p[0], p[1], p[2])));
    return { faces: out, rx, ry, r };
  }

  /* ---------- Print setup ---------- */
  // opts: heightMm, bed {x,y,z}, upAxis 'y'|'z', rotX/rotY/rotZ (deg), flatBase (bool), stand 'auto'|'on'|'off'
  function prepare(model, colors, opts) {
    opts = opts || {};
    const bed = opts.bed || { x: 220, y: 220, z: 250 };
    const pos = new Float32Array(model.pos);
    const upAxis = opts.upAxis || (model.zUp ? 'z' : 'y');
    if (upAxis === 'y') { for (let i = 0; i < pos.length; i += 3) { const y = pos[i + 1], z = pos[i + 2]; pos[i + 1] = -z; pos[i + 2] = y; } }
    rotate(pos, 'x', opts.rotX); rotate(pos, 'y', opts.rotY); rotate(pos, 'z', opts.rotZ);
    let b = bounds(pos);
    if (!(b.z > 0) && !(b.x > 0)) throw new Error('This model is flat or empty.');
    const notes = [];
    let scale, zScale;
    if (model.plaque) {
      // a plaque keeps its thickness; only its width changes
      scale = Math.max(10, opts.widthMm || 120) / Math.max(b.x, b.y);
      const fitP = Math.min((bed.x * 0.92) / (b.x * scale), (bed.y * 0.92) / (b.y * scale));
      if (fitP < 1) { scale *= fitP; notes.push('Made smaller to fit your printer.'); }
      zScale = 1;
    } else {
      const wantH = Math.max(5, opts.heightMm || 80);
      scale = wantH / (b.z || b.x);
      const fit = Math.min((bed.x * 0.9) / (b.x * scale || 1), (bed.y * 0.9) / (b.y * scale || 1), (bed.z * 0.95) / (b.z * scale || 1));
      if (fit < 1) { scale *= fit; notes.push('Made smaller to fit your printer.'); }
      zScale = scale;
    }
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    for (let i = 0; i < pos.length; i += 3) { pos[i] = (pos[i] - cx) * scale; pos[i + 1] = (pos[i + 1] - cy) * scale; pos[i + 2] = (pos[i + 2] - b.minZ) * zScale; }
    b = bounds(pos);
    let P = pos, C = colors;
    let footprint = 0, flat = false;
    if (opts.flatBase !== false && !model.plaque) {
      const cz = Math.max(0.4, Math.min(b.z * 0.025, 3));
      const cut = cutBelow(pos, colors, cz);
      const loops = stitch(cut.segs);
      const cap = capFaces(loops, cz);
      if (cap.faces.length) {
        flat = true;
        footprint = cap.area;
        const capColor = dominantColor(colors);
        const nCap = cap.faces.length / 9;
        P = new Float32Array(cut.pos.length + cap.faces.length);
        P.set(cut.pos); P.set(cap.faces, cut.pos.length);
        C = new Uint8Array(cut.col.length + nCap * 3);
        C.set(cut.col);
        for (let t = 0; t < nCap; t++) C.set(capColor, cut.col.length + t * 3);
        for (let i = 2; i < P.length; i += 3) P[i] -= cz;
        notes.push('Flattened the bottom so it sits on the bed.');
      } else {
        notes.push('Could not flatten the bottom of this model, so it prints as it is.');
      }
    }
    b = bounds(P);
    const boxArea = Math.max(1, b.x * b.y);
    const standMode = model.plaque ? 'off' : (opts.stand || 'auto');
    const needStand = standMode === 'on' || (standMode === 'auto' && (!flat || footprint < boxArea * 0.18) && b.z > 25);
    let stand = null;
    if (needStand) {
      const h = Math.max(2, Math.min(4, b.z * 0.05));
      const s = standFaces(b, 4, h, bed.x * 0.95, bed.y * 0.95);
      for (let i = 2; i < P.length; i += 3) P[i] += h;
      const nS = s.faces.length / 9;
      const P2 = new Float32Array(P.length + s.faces.length); P2.set(P); P2.set(s.faces, P.length);
      const C2 = new Uint8Array(C.length + nS * 3); C2.set(C);
      const sc = dominantColor(C);
      for (let t = 0; t < nS; t++) C2.set(sc, C.length + t * 3);
      stand = { height: h, tris: nS };
      P = P2; C = C2;
      notes.push(standMode === 'auto' ? 'Added a round stand so it will not tip over.' : 'Added a round stand.');
    }
    const fb = bounds(P);
    if (model.plaque) { flat = true; notes.push('Flat back, background removed, raised where the picture is darker.'); }
    return {
      pos: P, colors: C, count: P.length / 9, scale, plaque: !!model.plaque, topTris: model.plaque ? model.topTris : 0,
      size: { x: fb.x, y: fb.y, z: fb.z }, stand, flat, footprint, notes, bed
    };
  }

  function dominantColor(col) {
    // most common colour in a coarse 4-bit-per-channel histogram
    const hist = new Map();
    for (let i = 0; i < col.length; i += 3) {
      const k = (col[i] >> 4) << 8 | (col[i + 1] >> 4) << 4 | (col[i + 2] >> 4);
      hist.set(k, (hist.get(k) || 0) + 1);
    }
    let best = 0, bk = 0;
    hist.forEach((v, k) => { if (v > best) { best = v; bk = k; } });
    return [((bk >> 8) & 15) * 17, ((bk >> 4) & 15) * 17, (bk & 15) * 17];
  }

  function triArea(pos, t) {
    const o = t * 9;
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2];
    const vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    return Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
  }

  // Group triangle colours into k filament colours (k-means, biggest area first).
  function quantize(prep, k) {
    const n = prep.count, col = prep.colors;
    k = Math.max(1, Math.min(4, k | 0 || 1));
    const idx = new Uint8Array(n);
    const area = new Float32Array(n);
    for (let t = 0; t < n; t++) area[t] = triArea(prep.pos, t);
    if (k === 1) {
      const c = dominantColor(col);
      return { index: idx, palette: [hex(c)], k: 1 };
    }
    const lab = toLab(col);
    const step = Math.max(1, Math.floor(n / 30000));
    const sample = [];
    for (let t = 0; t < n; t += step) sample.push(t);
    const dom = dominantColor(col);
    let start = 0, best = Infinity;
    sample.forEach(t => { const d = dist2(col, t, dom); if (d < best) { best = d; start = t; } });
    const centers = [[lab[start * 3], lab[start * 3 + 1], lab[start * 3 + 2]]];
    while (centers.length < k) {
      let far = -1, fd = -1;
      sample.forEach(t => {
        let d = Infinity;
        centers.forEach(c => { d = Math.min(d, dist2(lab, t, c)); });
        d *= Math.sqrt(area[t] + 1e-6);
        if (d > fd) { fd = d; far = t; }
      });
      if (far < 0 || fd <= 0) break;
      centers.push([lab[far * 3], lab[far * 3 + 1], lab[far * 3 + 2]]);
    }
    for (let it = 0; it < 12; it++) {
      const sum = centers.map(() => [0, 0, 0, 0]);
      sample.forEach(t => {
        const c = nearest(centers, lab, t);
        const w = area[t] + 1e-6;
        sum[c][0] += lab[t * 3] * w; sum[c][1] += lab[t * 3 + 1] * w; sum[c][2] += lab[t * 3 + 2] * w; sum[c][3] += w;
      });
      sum.forEach((s2, i) => { if (s2[3] > 0) centers[i] = [s2[0] / s2[3], s2[1] / s2[3], s2[2] / s2[3]]; });
    }
    const totals = centers.map(() => 0), rgbSum = centers.map(() => [0, 0, 0, 0]);
    for (let t = 0; t < n; t++) {
      const c = nearest(centers, lab, t); idx[t] = c; totals[c] += area[t];
      const w = area[t] + 1e-6;
      rgbSum[c][0] += col[t * 3] * w; rgbSum[c][1] += col[t * 3 + 1] * w; rgbSum[c][2] += col[t * 3 + 2] * w; rgbSum[c][3] += w;
    }
    const rgbCenters = rgbSum.map(s2 => s2[3] ? [s2[0] / s2[3], s2[1] / s2[3], s2[2] / s2[3]] : [200, 200, 200]);
    // drop empty groups and order by area so filament 1 is the main colour
    const order = centers.map((c, i) => i).filter(i => totals[i] > 0).sort((a, b) => totals[b] - totals[a]);
    const remap = new Uint8Array(centers.length);
    order.forEach((ci, r) => { remap[ci] = r; });
    for (let t = 0; t < n; t++) idx[t] = remap[idx[t]];
    smoothSpecks(prep, idx);
    return { index: idx, palette: order.map(i => hex(rgbCenters[i])), k: order.length };
  }

  // Tiny islands of one colour are hard to print; give lone triangles their neighbours' colour.
  function smoothSpecks(prep, idx) {
    const n = prep.count, pos = prep.pos;
    if (n > 600000) return;
    const key = (o) => Math.round(pos[o] * 200) + ',' + Math.round(pos[o + 1] * 200) + ',' + Math.round(pos[o + 2] * 200);
    const edgeTris = new Map();
    for (let t = 0; t < n; t++) {
      const ks = [key(t * 9), key(t * 9 + 3), key(t * 9 + 6)];
      for (let e = 0; e < 3; e++) {
        const a = ks[e], b = ks[(e + 1) % 3];
        const ek = a < b ? a + '|' + b : b + '|' + a;
        const l = edgeTris.get(ek);
        if (l) l.push(t); else edgeTris.set(ek, [t]);
      }
    }
    const nb = Array.from({ length: n }, () => []);
    edgeTris.forEach(l => { if (l.length === 2) { nb[l[0]].push(l[1]); nb[l[1]].push(l[0]); } });
    for (let pass = 0; pass < 2; pass++) {
      for (let t = 0; t < n; t++) {
        const ns = nb[t];
        if (ns.length < 2) continue;
        if (ns.every(j => idx[j] !== idx[t])) {
          const votes = [0, 0, 0, 0];
          ns.forEach(j => { votes[idx[j]]++; });
          idx[t] = votes.indexOf(Math.max.apply(null, votes));
        }
      }
    }
  }

  function dist2(col, t, c) { const r = col[t * 3] - c[0], g = col[t * 3 + 1] - c[1], b = col[t * 3 + 2] - c[2]; return r * r + g * g + b * b; }
  // OKLab, scaled so differences in hue count about as much as differences in lightness
  function toLab(col) {
    const n = col.length / 3, out = new Float32Array(col.length);
    const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    for (let t = 0; t < n; t++) {
      const r = lin(col[t * 3]), g = lin(col[t * 3 + 1]), b = lin(col[t * 3 + 2]);
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      out[t * 3] = (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s) * 255;
      out[t * 3 + 1] = (1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s) * 255 * 2;
      out[t * 3 + 2] = (0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s) * 255 * 2;
    }
    return out;
  }
  function nearest(centers, col, t) { let bi = 0, bd = Infinity; centers.forEach((c, i) => { const d = dist2(col, t, c); if (d < bd) { bd = d; bi = i; } }); return bi; }
  function hex(c) { return '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }

  /* ---------- Checks ---------- */
  function printCheck(prep) {
    const n = prep.count, pos = prep.pos;
    const res = { triangles: n, openEdges: 0, watertight: null };
    if (n <= 800000) {
      const key = (o) => Math.round(pos[o] * 1000) + ',' + Math.round(pos[o + 1] * 1000) + ',' + Math.round(pos[o + 2] * 1000);
      const edges = new Map();
      for (let t = 0; t < n; t++) {
        const ks = [key(t * 9), key(t * 9 + 3), key(t * 9 + 6)];
        for (let e = 0; e < 3; e++) { const k = ks[e] + '>' + ks[(e + 1) % 3]; edges.set(k, (edges.get(k) || 0) + 1); }
      }
      let open = 0;
      edges.forEach((c, k) => { const p = k.split('>'); if ((edges.get(p[1] + '>' + p[0]) || 0) !== c) open++; });
      res.openEdges = open;
      res.watertight = open === 0;
    }
    return res;
  }

  /* ---------- Writers ---------- */
  function toStl(prep, name) {
    const n = prep.count, pos = prep.pos;
    const buf = new ArrayBuffer(84 + n * 50);
    const dv = new DataView(buf);
    const title = ('Bedwright ' + (name || 'photo model')).slice(0, 79);
    for (let i = 0; i < title.length; i++) dv.setUint8(i, title.charCodeAt(i) & 127);
    dv.setUint32(80, n, true);
    let o = 84;
    for (let t = 0; t < n; t++) {
      const p = t * 9;
      const ux = pos[p + 3] - pos[p], uy = pos[p + 4] - pos[p + 1], uz = pos[p + 5] - pos[p + 2];
      const vx = pos[p + 6] - pos[p], vy = pos[p + 7] - pos[p + 1], vz = pos[p + 8] - pos[p + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
      for (let k = 0; k < 9; k++) dv.setFloat32(o + 12 + k * 4, pos[p + k], true);
      o += 50;
    }
    return new Uint8Array(buf);
  }

  // Filament codes used by Bambu Studio (paint_color) and PrusaSlicer (mmu_segmentation) for a whole triangle.
  const PAINT = ['4', '8', '0C', '1C'];

  // One object, one closed mesh, each triangle painted with its filament. Opens in Bambu Studio,
  // OrcaSlicer and PrusaSlicer as a multi-colour model; other slicers see one plain model.
  function to3mf(prep, quant, title) {
    const esc = s => String(s).replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
    const n = prep.count, pos = prep.pos;
    const map = new Map(), verts = [];
    const vid = o => {
      const k = Math.round(pos[o] * 1e4) + ',' + Math.round(pos[o + 1] * 1e4) + ',' + Math.round(pos[o + 2] * 1e4);
      let i = map.get(k);
      if (i === undefined) { i = verts.length / 3; map.set(k, i); verts.push(pos[o], pos[o + 1], pos[o + 2]); }
      return i;
    };
    const tri = [];
    for (let t = 0; t < n; t++) {
      const a = vid(t * 9), b = vid(t * 9 + 3), c = vid(t * 9 + 6);
      if (a !== b && b !== c && a !== c) tri.push(a, b, c, quant ? quant.index[t] : 0);
    }
    const multi = quant && quant.k > 1;
    const chunks = [];
    chunks.push('<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n');
    chunks.push(' <metadata name="Title">' + esc(title || 'Bedwright photo model') + '</metadata>\n <metadata name="Application">Bedwright</metadata>\n <resources>\n');
    const pal = (quant && quant.palette) || ['#c8c8c8'];
    chunks.push('  <basematerials id="1">' + pal.map((c, i) => '<base name="Filament ' + (i + 1) + '" displaycolor="' + c.toUpperCase() + 'FF"/>').join('') + '</basematerials>\n');
    chunks.push('  <object id="2" name="' + esc(title || 'Bedwright photo model') + '" type="model" pid="1" pindex="0"><mesh><vertices>');
    let vs = '';
    for (let i = 0; i < verts.length; i += 3) {
      vs += '<vertex x="' + +verts[i].toFixed(4) + '" y="' + +verts[i + 1].toFixed(4) + '" z="' + +verts[i + 2].toFixed(4) + '"/>';
      if (vs.length > 65536) { chunks.push(vs); vs = ''; }
    }
    chunks.push(vs + '</vertices><triangles>');
    let ts = '';
    for (let i = 0; i < tri.length; i += 4) {
      const f = tri[i + 3];
      ts += '<triangle v1="' + tri[i] + '" v2="' + tri[i + 1] + '" v3="' + tri[i + 2] + '"' +
        (multi ? ' pid="1" p1="' + f + '" paint_color="' + PAINT[f] + '" slic3rpe:mmu_segmentation="' + PAINT[f] + '"' : '') + '/>';
      if (ts.length > 65536) { chunks.push(ts); ts = ''; }
    }
    chunks.push(ts + '</triangles></mesh></object>\n </resources>\n <build><item objectid="2"/></build>\n</model>\n');
    return ThreeMF.zipStore({
      '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
      '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
      '3D/3dmodel.model': chunks.join('')
    });
  }

  // A lighter copy for the on-screen preview.
  function previewData(prep, quant, maxTris) {
    maxTris = maxTris || 60000;
    const limit = prep.topTris || prep.count;
    const step = Math.max(1, Math.ceil(limit / maxTris));
    const n = Math.ceil(limit / step);
    const pos = new Float32Array(n * 9), col = new Uint8Array(n * 3);
    const pal = quant ? quant.palette.map(h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]) : null;
    let j = 0;
    for (let t = 0; t < limit && j < n; t += step, j++) {
      pos.set(prep.pos.subarray(t * 9, t * 9 + 9), j * 9);
      const c = pal ? pal[quant.index[t]] : [prep.colors[t * 3], prep.colors[t * 3 + 1], prep.colors[t * 3 + 2]];
      col[j * 3] = c[0]; col[j * 3 + 1] = c[1]; col[j * 3 + 2] = c[2];
    }
    return { pos: pos.subarray(0, j * 9), col: col.subarray(0, j * 3), count: j };
  }

  /* ---------- Machine helpers ---------- */
  function machineKind(profile) {
    if (!profile) return 'fdm';
    if (profile.id === 'ember' || /ember/i.test(profile.name || '')) return 'resin';
    if (/bambu/i.test(profile.brand || profile.name || '')) return 'bambu';
    if (/klipper/i.test(profile.firmware || '') || /voron|k1/i.test(profile.id || '')) return 'klipper';
    return 'fdm';
  }
  function defaultColors(profile) {
    if (!profile) return 1;
    if (profile.colors) return profile.colors;
    return machineKind(profile) === 'bambu' ? 4 : 1;
  }
  function defaultHeight(bed) {
    const h = Math.min(80, (bed.z || 250) * 0.6, Math.min(bed.x, bed.y) * 0.7);
    return Math.max(20, Math.round(h / 5) * 5);
  }

  const api = {
    PRICING, parseObj, parseGlb, parseAny, buildPlaque, triColors, prepare, quantize, printCheck, toStl, to3mf, previewData,
    machineKind, defaultColors, defaultHeight, bounds, cutBelow, stitch, PAINT
  };
  if (isNode) module.exports = api;
  root.BWPhoto3D = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
