/* Bedwright Photo to 3D screen, account and tokens.
   Flow: add a photo -> Bedwright makes the model -> it is set up for the printer on its own -> pick machine -> print. */
'use strict';

/* ---------------- Account: sign-in, tokens, buying ---------------- */
// In the iPhone app the pages are bundled, so server calls go to the live site.
const BW_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const BW_API = BW_NATIVE ? 'https://bedwright.vercel.app' : '';
const BW_APP_SCHEME = 'app.bedwright.ios://auth-callback';

const BWAccount = (function () {
  const KEY = 'bw-session';
  const st = { cfg: null, session: null, wallet: null, listeners: [], authError: null };

  // A sign-in link brings the person back with the session in the #part of the address. Keep it, then tidy the address.
  function takeTokens(h) {
    if (/access_token=/.test(h)) {
      const p = new URLSearchParams(h.replace(/^[^#]*#/, ''));
      const s = { access_token: p.get('access_token'), refresh_token: p.get('refresh_token'), expires_at: Math.floor(Date.now() / 1000) + (+p.get('expires_in') || 3600) };
      try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) {}
      st.session = s;
      return true;
    }
    if (/error_description=/.test(h)) st.authError = new URLSearchParams(h.replace(/^[^#]*#/, '')).get('error_description');
    return false;
  }
  (function capture() {
    const h = location.hash || '';
    if (/access_token=|error_description=/.test(h)) {
      takeTokens(h);
      history.replaceState(null, '', location.pathname + location.search + '#photo');
    }
    try { st.session = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { st.session = null; }
    // iPhone app: sign-in finishes in Safari and comes back through the app's own link.
    const App = BW_NATIVE && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (App && App.addListener) App.addListener('appUrlOpen', ev => {
      if (!ev || !ev.url || ev.url.indexOf(BW_APP_SCHEME) !== 0) return;
      const B = window.Capacitor.Plugins.Browser;
      if (B && B.close) B.close().catch(() => {});
      if (takeTokens(ev.url)) { refreshWallet(); bwToast('Signed in.'); }
      else if (st.authError) bwToast('Sign-in did not finish: ' + st.authError, true);
    });
  })();
  function openExternal(url) {
    const B = BW_NATIVE && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
    if (B && B.open) B.open({ url }); else location.href = url;
  }

  function emit() { st.listeners.forEach(fn => { try { fn(st); } catch (_) {} }); }
  function onChange(fn) { st.listeners.push(fn); }

  async function config() {
    if (st.cfg) return st.cfg;
    try {
      const r = await fetch(BW_API + '/api/config', { cache: 'no-store' });
      if (!r.ok) throw new Error('no config');
      st.cfg = await r.json();
    } catch (_) {
      st.cfg = { features: { auth: false, ai3d: false, agent: false, pay: false }, demo: true, pricing: BWPhoto3D.PRICING, offline: true };
    }
    return st.cfg;
  }

  async function token() {
    const s = st.session;
    if (!s || !s.access_token) return null;
    if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
    const cfg = await config();
    if (!cfg.supabaseUrl || !s.refresh_token) return null;
    const r = await fetch(cfg.supabaseUrl + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token })
    });
    if (!r.ok) { signOut(); return null; }
    const j = await r.json();
    st.session = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600) };
    try { localStorage.setItem(KEY, JSON.stringify(st.session)); } catch (_) {}
    return st.session.access_token;
  }

  async function api(path, opts) {
    opts = Object.assign({}, opts || {});
    opts.headers = Object.assign({}, opts.headers || {});
    const t = await token();
    if (t) opts.headers.authorization = 'Bearer ' + t;
    if (opts.json !== undefined) { opts.body = JSON.stringify(opts.json); opts.headers['content-type'] = 'application/json'; delete opts.json; }
    const r = await fetch(BW_API + path, opts);
    let body = null;
    try { body = await r.json(); } catch (_) {}
    if (!r.ok) {
      const e = new Error((body && body.message) || ('Request failed (' + r.status + ')'));
      e.status = r.status; e.code = body && body.error;
      if (r.status === 401 && st.session) { signOut(); }
      throw e;
    }
    return body;
  }

  async function refreshWallet() {
    const cfg = await config();
    if (!cfg.features.auth || !st.session) { st.wallet = null; emit(); return null; }
    try { st.wallet = await api('/api/wallet'); } catch (_) { st.wallet = null; }
    emit();
    return st.wallet;
  }

  function redirectTo() { return BW_NATIVE ? BW_APP_SCHEME : location.origin + '/'; }

  async function signInGoogle() {
    const cfg = await config();
    if (!cfg.features.auth) { bwToast('Accounts are not switched on for this site yet.', true); return; }
    openExternal(cfg.supabaseUrl + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(redirectTo()));
  }

  async function signInEmail(email) {
    const cfg = await config();
    if (!cfg.features.auth) { bwToast('Accounts are not switched on for this site yet.', true); return false; }
    const r = await fetch(cfg.supabaseUrl + '/auth/v1/otp?redirect_to=' + encodeURIComponent(redirectTo()), {
      method: 'POST', headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json' },
      body: JSON.stringify({ email, create_user: true })
    });
    if (!r.ok) { bwToast('Could not send the sign-in email. Check the address and try again.', true); return false; }
    return true;
  }

  function signOut() {
    st.session = null; st.wallet = null;
    try { localStorage.removeItem(KEY); } catch (_) {}
    emit();
  }

  async function buy(packId) {
    const cfg = await config();
    const native = BW_NATIVE;
    if (!st.session) { openSheet(); bwToast('Sign in first, then pick a pack.'); return; }
    if (st.wallet?.unlimited === true) { bwToast('Your owner account has unlimited tokens.'); return; }
    if (native) {
      const wallet = await refreshWallet();
      if (!wallet) { bwToast('Could not verify your account. Try again.', true); return; }
      if (wallet.unlimited === true) { bwToast('Your owner account has unlimited tokens.'); return; }
      return buyApple(packId);
    }
    if (!cfg.features.pay) { bwToast('Buying tokens is not switched on for this site yet.', true); return; }
    try {
      const r = await api('/api/checkout', { method: 'POST', json: { pack: packId } });
      openExternal(r.url);
    } catch (e) { bwToast(e.message, true); }
  }

  // iPhone app: Apple in-app purchase through RevenueCat (the plugin is added in the iOS project).
  async function buyApple(packId) {
    const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Purchases;
    const pack = (st.cfg.pricing.packs || []).find(p => p.id === packId);
    if (!P || !pack) { bwToast('In-app purchase is not ready in this build yet.', true); return; }
    try {
      const user = st.wallet && st.wallet.userId;
      if (user) await P.logIn({ appUserID: user });
      const prods = await P.getProducts({ productIdentifiers: ['bedwright_tokens_' + pack.tokens], type: 'NON_SUBSCRIPTION' });
      const prod = prods && prods.products && prods.products[0];
      if (!prod) throw new Error('This pack is not in the App Store yet.');
      await P.purchaseStoreProduct({ product: prod });
      bwToast('Thanks! Your tokens will show in a moment.');
      setTimeout(refreshWallet, 4000);
    } catch (e) { if (!e || !/cancel/i.test(e.message || '')) bwToast((e && e.message) || 'The purchase did not go through.', true); }
  }

  async function deleteAccount() {
    if (!confirm('Delete your Bedwright account, its tokens and its photo models? This cannot be undone. Files saved on this device stay.')) return;
    try { await api('/api/account', { method: 'DELETE' }); signOut(); closeSheet(); bwToast('Your account is deleted.'); }
    catch (e) { bwToast(e.message, true); }
  }

  /* ----- header pill and sheet ----- */
  function pillHtml() {
    const cfg = st.cfg;
    if (st.wallet?.unlimited === true) return '<span class="p3-coin"></span><b>Unlimited</b>';
    if (st.wallet) return '<span class="p3-coin"></span><b>' + st.wallet.tokens + '</b> tokens';
    if (st.session) return '<span class="p3-coin"></span> Tokens';
    return cfg && cfg.features.auth ? 'Sign in' : '<span class="p3-coin"></span> Tokens';
  }
  function renderPill() {
    const el = document.getElementById('p3Pill');
    if (el) el.innerHTML = pillHtml();
  }

  function money(c) { return '$' + (c / 100).toFixed(2); }

  function sheetHtml() {
    const cfg = st.cfg || { features: {}, pricing: BWPhoto3D.PRICING };
    const pr = cfg.pricing || BWPhoto3D.PRICING;
    const packs = (BWPhoto3D.PRICING.packs).map(p => {
      const per = p.tokens / BWPhoto3D.PRICING.quality.standard.tokens;
      return '<button type="button" class="p3-pack' + (p.best ? ' best' : '') + '" onclick="BWAccount.buy(\'' + p.id + '\')"><span><span class="t">' + p.tokens + ' tokens</span><br><span class="n">' + p.label + ' · about ' + per + ' photo models' + (p.best ? ' · most popular' : '') + '</span></span><span class="pr">' + money(p.cents) + '</span></button>';
    }).join('');
    let top = '';
    if (!cfg.features.auth) {
      top = '<div class="p3-demo">Accounts and token buying are not switched on for this site yet. Everything else in Bedwright works, and Photo to 3D runs as a demo.</div>';
    } else if (!st.session) {
      top = '<p class="p3-lead">Sign in to get <b>' + pr.welcomeTokens + ' free tokens</b> (one photo model) and keep your models on every device.</p>' +
        '<button type="button" class="p3-google" onclick="BWAccount.signInGoogle()"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.8l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z"/></svg>Continue with Google</button>' +
        '<div class="row" style="margin-top:8px"><div><input type="email" id="p3Email" placeholder="you@email.com" autocomplete="email" inputmode="email"></div></div>' +
        '<button type="button" class="p3-btn-light" onclick="BWAccount._email()">Email me a sign-in link</button>';
    } else {
      const w = st.wallet;
      if (w?.unlimited === true) {
        top = '<div class="p3-balance"><span class="p3-coin"></span>Unlimited</div><p class="p3-mini">Verified owner access. Photo models and helper messages do not deduct Bedwright tokens. Upstream AI provider costs and service limits still apply.</p>';
      } else top = '<div class="p3-balance"><span class="p3-coin"></span>' + (w ? w.tokens : '…') + '<span style="font-size:16px;font-weight:600;color:var(--muted)">tokens</span></div>' +
        '<p class="p3-mini">' + (w && w.email ? 'Signed in as ' + bwEsc(w.email) + '. ' : '') + 'A photo model is ' + pr.quality.standard.tokens + ' tokens (Detailed ' + pr.quality.detailed.tokens + '). Sizing, repair, colours and slicing are free. The helper is free for ' + pr.freeChatPerDay + ' messages a day. If a model fails, the tokens come back.</p>';
    }
    let hist = '';
    if (st.wallet && st.wallet.history && st.wallet.history.length) {
      const names = { welcome: 'Welcome gift', refund: 'Refund', helper_chat: 'Helper message' };
      hist = '<details class="p3-tips"><summary>Token history</summary><ul class="p3-hist">' + st.wallet.history.map(h => '<li><span>' + bwEsc(names[h.reason] || h.reason.replace(/_/g, ' ')) + '</span><span>' + (h.delta > 0 ? '+' : '') + h.delta + '</span></li>').join('') + '</ul></details>';
    }
    const native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    return '<button type="button" class="x" onclick="BWAccount.closeSheet()">Close</button><h2>Tokens</h2>' + top +
      (st.wallet?.unlimited === true ? '' : '<h3 style="margin:16px 0 0;font-size:16px">Buy tokens</h3><p class="p3-mini">One-time packs, no subscription. Tokens never expire.</p><div class="p3-packs">' + packs + '</div>') +
      '<div class="p3-compare"><div><b>No subscription</b>Pay only when you make a model.</div><div><b>Free print setup</b>Repair, sizing, colours and slicing cost nothing.</div><div><b>Money-back tokens</b>A failed model refunds itself.</div></div>' +
      hist +
      (st.session ? '<div class="p3-row2" style="margin-top:12px"><button type="button" class="p3-btn-light" onclick="BWAccount.signOut();BWAccount.closeSheet()">Sign out</button><button type="button" class="p3-btn-light" onclick="BWAccount.deleteAccount()">Delete account</button></div>' : '') +
      '<p class="p3-mini" style="margin-top:12px">' + (native ? 'Purchases are made with your Apple ID. ' : 'Payments are handled by Stripe. ') + '<a href="/terms/">Terms</a> · <a href="/privacy/">Privacy</a></p>';
  }

  function openSheet() {
    let bg = document.getElementById('p3SheetBg');
    if (!bg) {
      bg = document.createElement('div');
      bg.id = 'p3SheetBg'; bg.className = 'p3-sheet-bg';
      bg.innerHTML = '<div class="p3-sheet" role="dialog" aria-modal="true" aria-label="Tokens" id="p3Sheet"></div>';
      bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
      document.body.appendChild(bg);
    }
    document.getElementById('p3Sheet').innerHTML = sheetHtml();
    bg.classList.add('open');
    if (st.session) refreshWallet();
  }
  function closeSheet() { const bg = document.getElementById('p3SheetBg'); if (bg) bg.classList.remove('open'); }
  async function _email() {
    const el = document.getElementById('p3Email');
    const email = (el && el.value || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { bwToast('Type your email address first.', true); return; }
    if (await signInEmail(email)) bwToast('Check your email for the sign-in link.');
  }

  onChange(() => {
    renderPill();
    const bg = document.getElementById('p3SheetBg');
    if (bg && bg.classList.contains('open')) document.getElementById('p3Sheet').innerHTML = sheetHtml();
  });

  async function init() {
    const hero = document.querySelector('header.hero');
    if (hero && !document.getElementById('p3Pill')) {
      const b = document.createElement('button');
      b.type = 'button'; b.id = 'p3Pill'; b.className = 'p3-pill'; b.onclick = openSheet;
      b.setAttribute('aria-label', 'Tokens and account');
      hero.insertBefore(b, hero.firstChild.nextSibling);
    }
    await config();
    renderPill();
    if (st.authError) bwToast('Sign-in did not finish: ' + st.authError, true);
    if (st.session) {
      await refreshWallet();
      const paid = new URLSearchParams(location.search).get('paid');
      if (paid) {
        history.replaceState(null, '', location.pathname + location.hash);
        bwToast('Payment received. Your tokens are being added.');
        setTimeout(refreshWallet, 3000); setTimeout(refreshWallet, 9000);
      }
    }
  }

  return { st, config, api, token, refreshWallet, signInGoogle, signInEmail, signOut, buy, deleteAccount, openSheet, closeSheet, onChange, init, _email };
})();

function bwEsc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }

/* ---------------- Printing over Wi-Fi (OctoPrint, Klipper/Moonraker) ---------------- */
const BWPrintLink = (function () {
  const KEY = 'bw-printlink';
  function get() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } }
  function set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (_) {} }
  function base(c) { let u = (c.url || '').trim().replace(/\/+$/, ''); if (u && !/^https?:\/\//i.test(u)) u = 'http://' + u; return u; }
  function blocked(c) {
    const native = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    return !native && location.protocol === 'https:' && /^http:/i.test(base(c));
  }
  async function test(c) {
    const u = base(c);
    const path = c.type === 'moonraker' ? '/server/info' : '/api/version';
    const r = await fetch(u + path, { headers: c.key ? { 'X-Api-Key': c.key } : {} });
    if (!r.ok) throw new Error('The printer answered with error ' + r.status + (r.status === 403 || r.status === 401 ? '. Check the API key.' : '.'));
    return r.json();
  }
  // Share the gallery's validated upload-only path. Never select or start a job.
  async function send(c, gcode, fileName) {
    if (!window.BWReadyLibrary) throw new Error('The upload tool is not loaded. Download G-code instead.');
    return window.BWReadyLibrary.uploadPrepared(c, gcode, fileName);
  }
  return { get, set, test, send, blocked, base };
})();

/* ---------------- Photo to 3D screen ---------------- */
const BWPhotoUI = (function () {
  const P = window.BWPhoto3D;
  const S = {
    photo: null, photoName: 'photo', quality: 'standard', job: null, status: '', progress: 0,
    model: null, triCols: null, prep: null, quant: null, check: null, overhang: 0, source: null,
    opts: { heightMm: null, colors: null, stand: 'auto', flatBase: true, rotX: 0, rotY: 0, rotZ: 0 },
    gcode: null, gcodeProfileId: null, stats: null, busy: false, uploading: false, view: { yaw: 0.7, pitch: 0.45 }, preview: null, startedAt: 0
  };
  const EMBER = { id: 'ember', brand: 'Autodesk', model: 'Ember', name: 'Autodesk Ember (resin)', bedX: 64, bedY: 40, bedZ: 134, colors: 1 };

  function $(id) { return document.getElementById(id); }

  /* ----- machine ----- */
  function machines() {
    const list = (window.BWProfiles && BWProfiles.state.printers && BWProfiles.state.printers.profiles) || [];
    return list.concat([EMBER]);
  }
  function machine() {
    let id = null;
    try { id = localStorage.getItem('bw-p3-machine'); } catch (_) {}
    if (id === 'ember') return EMBER;
    return (typeof bwPrinterProfile === 'function') ? bwPrinterProfile() : machines()[0];
  }
  function setMachine(id) {
    try { localStorage.setItem('bw-p3-machine', id); } catch (_) {}
    if (id !== 'ember' && window.BWProfiles) {
      BWProfiles.setPrinterId(id);
      const sel = $('printerProfileSelect');
      if (sel && sel.value !== id) { sel.value = id; sel.dispatchEvent(new Event('change')); }
    }
    S.opts.colors = null; S.opts.heightMm = null;
    S.gcode = null;
    if (S.model) rebuild(); else render();
  }
  function bed() { const m = machine(); return { x: m.bedX || 220, y: m.bedY || 220, z: m.bedZ || 250 }; }

  /* ----- layout ----- */
  function html() {
    const pr = P.PRICING.quality;
    return '' +
      '<div class="p3-hero"><div class="p3-kicker">New · Photo to 3D print</div>' +
      '<h2 class="p3-title">Snap a photo.<br><span>Print the real thing.</span></h2>' +
      '<p class="p3-sub">When cloud AI is connected, Bedwright can make a freestanding 3D model, size it for your printer and split the colours. Preview the result, then start on your printer.</p>' +
      '<ol class="p3-flow" id="p3Flow"><li>1 Photo</li><li>2 Model</li><li>3 Machine</li><li>4 Print</li></ol></div>' +
      '<div id="p3Demo"></div>' +
      '<section class="p3-card"><h3>Make a real photo print for free</h3><p class="p3-lead">Turn your own photo into a relief plaque or backlit lithophane on this device. No account, AI tokens or cloud upload. This makes a flat-based print, not a freestanding AI model.</p><a class="p3-btn-light" href="#photo-print">Make a relief or lithophane</a></section>' +
      // step 1
      '<section class="p3-card" id="p3Step1"><h3><span class="p3-num">1</span>Add a photo</h3>' +
      '<p class="p3-lead">One object, filling most of the picture, on a plain background.</p>' +
      '<p class="p3-mini">Cloud AI model generation sends your chosen photo to Bedwright and fal.ai when you request it. Local picture plaques and the free relief/lithophane tool do not upload your photo. <a href="/privacy/">Privacy details</a>.</p>' +
      '<label class="p3-drop" id="p3Drop" for="p3File"><span class="big">Take or choose a photo</span><span class="small">JPG, PNG or WEBP. Pets, toys, figures, vases and gifts work best.</span></label>' +
      '<input type="file" id="p3File" accept="image/*" style="display:none">' +
      '<div class="p3-seg" role="group" aria-label="Model quality">' +
      '<button type="button" id="p3QStd" class="on" onclick="BWPhotoUI.setQuality(\'standard\')">Standard<small>' + pr.standard.tokens + ' tokens</small></button>' +
      '<button type="button" id="p3QDet" onclick="BWPhotoUI.setQuality(\'detailed\')">Detailed<small>' + pr.detailed.tokens + ' tokens</small></button></div>' +
      '<p class="p3-mini" id="p3QNote">' + pr.standard.note + '</p>' +
      '<button type="button" class="p3-btn-gold" id="p3Make" onclick="BWPhotoUI.make()" disabled>Make my 3D model</button>' +
      '<button type="button" class="p3-btn-light" id="p3Plaque" onclick="BWPhotoUI.makePlaque()" style="display:none">Make a colour picture plaque (free)</button>' +
      '<p class="p3-mini" id="p3PlaqueNote" style="display:none">Works great for drawings, logos and pet portraits: the background is removed and the picture becomes a raised, 4-colour plaque. Made on your phone in seconds.</p>' +
      '<details class="p3-tips"><summary>Tips for a great model</summary><ul>' +
      '<li>Shoot from the front at the object\'s height, with the whole object in view.</li>' +
      '<li>Good light, no strong shadows, nothing else touching the object.</li>' +
      '<li>Parts thinner than 1 mm (whiskers, antennae) may break when printed.</li>' +
      '<li>Exact mechanical parts are better made in CAD than from a photo.</li></ul></details>' +
      '<button type="button" class="p3-link" onclick="document.getElementById(\'p3Own\').click()">Already have a 3D model? Open an STL, OBJ or GLB (free)</button>' +
      '<input type="file" id="p3Own" accept=".stl,.obj,.glb,model/stl,model/obj,model/gltf-binary" style="display:none">' +
      '</section>' +
      // step 2
      '<section class="p3-card off" id="p3Step2"><h3><span class="p3-num">2</span>Your model</h3>' +
      '<div id="p3Working" style="display:none"><div class="p3-progress"><i id="p3Bar"></i></div><div class="p3-status" id="p3Status">Starting…</div>' +
      '<p class="p3-mini">You can leave this screen. The model keeps going and shows here when it is ready.</p></div>' +
      '<div id="p3Ready" style="display:none">' +
      '<div class="p3-view"><canvas id="p3Canvas" width="800" height="600" aria-label="3D preview of your model. Drag to turn it."></canvas><span class="hint">Drag to turn</span></div>' +
      '<div class="p3-chips" id="p3Chips"></div><div class="p3-swatches" id="p3Swatches"></div>' +
      '<details class="p3-edit" id="p3Edit"><summary>Change size, colours or base</summary>' +
      '<div class="p3-grid2"><div><label for="p3H" id="p3HLabel">Height (mm)</label><input type="number" id="p3H" min="10" max="300" step="5" inputmode="numeric"></div>' +
      '<div><label for="p3C">Colours</label><select id="p3C"><option value="1">1 colour</option><option value="2">2 colours</option><option value="3">3 colours</option><option value="4">4 colours</option></select></div>' +
      '<div id="p3StandBox"><label for="p3Stand">Stand</label><select id="p3Stand"><option value="auto">Add if it would tip</option><option value="on">Always add</option><option value="off">No stand</option></select></div>' +
      '<div id="p3FlatBox"><label for="p3Flat">Bottom</label><select id="p3Flat"><option value="1">Flatten the bottom</option><option value="0">Leave as it is</option></select></div></div>' +
      '<div class="p3-rot" id="p3RotBox"><button type="button" onclick="BWPhotoUI.rotate(\'x\',90)">Tip forward</button><button type="button" onclick="BWPhotoUI.rotate(\'x\',-90)">Tip back</button><button type="button" onclick="BWPhotoUI.rotate(\'y\',90)">Roll</button><button type="button" onclick="BWPhotoUI.rotate(\'z\',90)">Turn</button></div>' +
      '<button type="button" class="p3-link" onclick="BWPhotoUI.resetOptions()">Back to the automatic setup</button></details>' +
      '</div></section>' +
      // step 3
      '<section class="p3-card off" id="p3Step3"><h3><span class="p3-num">3</span>Your machine</h3>' +
      '<select id="p3Machine" aria-label="Your printer"></select><p class="p3-machine-note" id="p3MachineNote"></p>' +
      '<details class="p3-edit" id="p3LinkBox"><summary>Print over Wi-Fi (upload only, OctoPrint or Klipper)</summary>' +
      '<div class="p3-grid2"><div><label for="p3LinkType">Printer software</label><select id="p3LinkType"><option value="octoprint">OctoPrint</option><option value="moonraker">Klipper (Moonraker, Mainsail, Fluidd)</option></select></div>' +
      '<div><label for="p3LinkUrl">Printer address</label><input id="p3LinkUrl" placeholder="192.168.1.50" autocapitalize="off" autocorrect="off"></div></div>' +
      '<label for="p3LinkKey" style="margin-top:10px">API key (OctoPrint: Settings, API)</label><input id="p3LinkKey" autocapitalize="off" autocorrect="off">' +
      '<div class="p3-row2"><button type="button" class="p3-btn-light" onclick="BWPhotoUI.saveLink(true)">Test connection</button><button type="button" class="p3-btn-light" onclick="BWPhotoUI.saveLink(false)">Save</button></div>' +
      '<p class="p3-mini" id="p3LinkNote"></p></details></section>' +
      // step 4
      '<section class="p3-card off" id="p3Step4"><h3><span class="p3-num">4</span>Print</h3><div id="p3Print"></div></section>';
  }

  // Keep unchanged subtrees (and their focus/controls) when reopening the tab.
  // Cache the source string rather than comparing browser-normalized innerHTML.
  const renderedHtml = new WeakMap();
  function updateHtml(el, html) {
    if (renderedHtml.get(el) === html) return;
    el.innerHTML = html;
    renderedHtml.set(el, html);
  }

  function updateText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  function render() {
    const cfg = BWAccount.st.cfg;
    const demo = $('p3Demo');
    if (demo) updateHtml(demo, cfg && cfg.demo ? '<div class="p3-demo"><b>Demo mode.</b> The AI model service is not switched on for this site yet, so "Make my 3D model" shows a sample snowman so you can try the rest of the steps. Opening your own STL, OBJ or GLB works fully.</div>' : '');
    if (demo) demo.innerHTML = cfg && cfg.demo ? '<div class="p3-demo"><b>Demo mode.</b> The AI model service is not switched on for this site yet, so "Make my 3D model" shows a sample snowman so you can try the rest of the steps. Opening your own STL, OBJ or GLB and making free local photo reliefs still work.</div>' : '';
    const has = !!S.prep;
    const working = !!S.job && !has;
    $('p3Step2').classList.toggle('off', !working && !has);
    $('p3Step3').classList.toggle('off', !has);
    $('p3Step4').classList.toggle('off', !has);
    const flow = $('p3Flow').children;
    const stage = has ? 3 : (working ? 1 : 0);
    for (let i = 0; i < 4; i++) flow[i].className = i < stage ? 'done' : (i === stage ? 'on' : '');
    if (has) { flow[2].className = 'on'; flow[3].className = 'on'; }
    const demoMode = !!(cfg && cfg.demo);
    $('p3Make').disabled = (!S.photo && !demoMode) || working;
    const unlimited = BWAccount.st.wallet?.unlimited === true;
    const cost = unlimited ? 0 : P.PRICING.quality[S.quality].tokens;
    updateText($('p3Make'), working ? 'Making your model…' : (demoMode ? (S.photo ? 'Make my 3D model (demo)' : 'Try it with the sample model') : unlimited ? 'Make my 3D model · unlimited' : 'Make my 3D model · ' + cost + ' tokens'));
    $('p3Plaque').style.display = S.photo && !working ? 'block' : 'none';
    $('p3PlaqueNote').style.display = S.photo && !working ? 'block' : 'none';
    for (const [id, key] of [['p3QStd','standard'],['p3QDet','detailed']]) {
      const note = $(id)?.querySelector('small');
      if (note) updateText(note, unlimited ? 'Owner access' : P.PRICING.quality[key].tokens + ' tokens');
    }
    $('p3QStd').className = S.quality === 'standard' ? 'on' : '';
    $('p3QDet').className = S.quality === 'detailed' ? 'on' : '';
    updateText($('p3QNote'), P.PRICING.quality[S.quality].note);
    $('p3Working').style.display = working ? 'block' : 'none';
    $('p3Ready').style.display = has ? 'block' : 'none';
    renderMachine();
    if (has) { renderSummary(); renderPrint(); draw(); }
  }

  function renderMachine() {
    const sel = $('p3Machine');
    const cur = machine();
    if (!sel.options.length || sel.options.length !== machines().length) {
      sel.innerHTML = machines().map(m => '<option value="' + bwEsc(m.id) + '">' + bwEsc(m.name) + '</option>').join('');
    }
    sel.value = cur.id;
    const kind = P.machineKind(cur);
    const notes = {
      bambu: 'You get a multi-colour 3MF. Open it in Bambu Studio or Bambu Handy, match the filaments to your AMS, and press Print.',
      resin: 'You get an STL and a job card. Slice it in Print Studio or at emberprinter.com, then send it to the Ember.',
      klipper: 'Bedwright slices it here. Upload the file to Klipper for review, or download G-code. Start only at your printer dashboard.',
      fdm: 'Bedwright slices it here. Upload the file to OctoPrint for review, or download G-code for a USB stick or SD card. Start at your printer.'
    };
    updateText($('p3MachineNote'), cur.bedX + ' × ' + cur.bedY + ' × ' + cur.bedZ + ' mm. ' + notes[kind]);
    $('p3LinkBox').style.display = (kind === 'fdm' || kind === 'klipper') ? 'block' : 'none';
    const link = BWPrintLink.get();
    if (link && !$('p3LinkUrl').value) { $('p3LinkType').value = link.type; $('p3LinkUrl').value = link.url; $('p3LinkKey').value = link.key || ''; }
  }

  function renderSummary() {
    const p = S.prep, m = machine();
    const chips = [];
    if (p.plaque) {
      chips.push('<span class="p3-chip ok">' + Math.round(p.size.x) + ' × ' + Math.round(p.size.y) + ' mm plaque · fits your ' + bwEsc(m.model || m.name) + '</span>');
      chips.push('<span class="p3-chip">Background removed</span><span class="p3-chip">Flat back</span>');
    } else {
      chips.push('<span class="p3-chip ok">' + Math.round(p.size.z) + ' mm tall · fits your ' + bwEsc(m.model || m.name) + '</span>');
      if (p.flat) chips.push('<span class="p3-chip">Flat bottom</span>');
    }
    if (p.stand) chips.push('<span class="p3-chip">Round stand</span>');
    chips.push('<span class="p3-chip">' + S.quant.k + (S.quant.k === 1 ? ' colour' : ' colours') + '</span>');
    if (S.check && S.check.watertight) chips.push('<span class="p3-chip ok">Solid and ready to print</span>');
    else if (S.check && S.check.watertight === false) chips.push('<span class="p3-chip warn">' + S.check.openEdges + ' small gaps (slicers close these)</span>');
    if (S.overhang > 0.12) chips.push('<span class="p3-chip warn">Needs supports</span>');
    p.notes.forEach(n => { if (/smaller/.test(n)) chips.push('<span class="p3-chip warn">' + bwEsc(n) + '</span>'); });
    updateHtml($('p3Chips'), chips.join(''));
    updateHtml($('p3Swatches'), S.quant.k > 1 ? S.quant.palette.map((c, i) => '<span class="p3-sw"><i style="background:' + c + '"></i>Filament ' + (i + 1) + '</span>').join('') : '');
    $('p3H').value = Math.round(p.plaque ? Math.max(p.size.x, p.size.y) : p.size.z);
    updateText($('p3HLabel'), p.plaque ? 'Width (mm)' : 'Height (mm)');
    ['p3StandBox', 'p3FlatBox', 'p3RotBox'].forEach(id => { $(id).style.display = p.plaque ? 'none' : ''; });
    $('p3C').value = String(S.quant.k);
    $('p3Stand').value = S.opts.stand;
    $('p3Flat').value = S.opts.flatBase ? '1' : '0';
  }

  function renderPrint() {
    const m = machine(), kind = P.machineKind(m);
    const name = bwEsc(S.photoName);
    let h = '';
    if (kind === 'bambu') {
      h += '<button type="button" class="p3-btn-gold" onclick="BWPhotoUI.download3mf()">Download for Bambu Studio (3MF)</button>' +
        '<div class="p3-result"><b>Then:</b> open the file in Bambu Studio or Bambu Handy, set ' + (S.quant.k > 1 ? 'filaments 1 to ' + S.quant.k + ' to the colours shown above' : 'your filament') + ', turn on supports if it says so, and press Print.</div>' +
        '<div class="p3-row2"><button type="button" class="p3-btn-light" onclick="BWPhotoUI.downloadStl()">Download STL</button><button type="button" class="p3-btn-light" onclick="BWPhotoUI.saveToFiles()">Save to My files</button></div>';
    } else if (kind === 'resin') {
      h += '<button type="button" class="p3-btn-gold" onclick="BWPhotoUI.downloadStl()">Download STL for Print Studio</button>' +
        '<div class="p3-row2"><button type="button" class="p3-btn-light" onclick="BWPhotoUI.emberCard()">Ember job card</button><button type="button" class="p3-btn-light" onclick="BWPhotoUI.saveToFiles()">Save to My files</button></div>' +
        '<div class="p3-result">Resin tip: hollow large models in Print Studio and add supports. Wear gloves and work with good airflow.</div>';
    } else {
      const supports = S.overhang > 0.12;
      if (supports) {
        h += '<div class="p3-result"><b>This model needs supports.</b> Bedwright\'s slicer does not add supports yet, so open the 3MF in your printer\'s slicer (PrusaSlicer, Cura, OrcaSlicer or Creality Print) and turn supports on.</div>' +
          '<button type="button" class="p3-btn-gold" onclick="BWPhotoUI.download3mf()">Download 3MF for my slicer</button>' +
          '<button type="button" class="p3-btn-light" onclick="BWPhotoUI.slice()">Slice here anyway (no supports)</button>';
      } else {
        h += '<button type="button" class="p3-btn-gold" id="p3SliceBtn" onclick="BWPhotoUI.slice()">' + (S.gcode ? 'Slice again' : 'Slice for my ' + bwEsc(m.model || m.name)) + '</button>';
      }
      if (S.busy) h += '<div class="p3-progress"><i id="p3SliceBar" style="width:' + S.progress + '%"></i></div><div class="p3-status" id="p3SliceStatus">' + bwEsc(S.status) + '</div>';
      if (S.gcode) {
        const st = S.stats || {};
        const time = st.timeSec ? (typeof formatDuration === 'function' ? formatDuration(st.timeSec) : Math.round(st.timeSec / 60) + ' min') : '';
        const link = BWPrintLink.get();
        h += '<div class="p3-result"><b>Ready to print.</b> ' + (time ? 'About ' + time + '. ' : '') + (st.filamentM ? (+st.filamentM).toFixed(1) + ' m of filament. ' : '') + 'PLA at ' + (m.nozzleTemp || 200) + '°C, bed ' + (m.bedTemp || 60) + '°C.</div>';
        if (link && link.url) h += '<button type="button" class="p3-btn-gold" onclick="BWPhotoUI.sendToPrinter()"' + (S.uploading ? ' disabled' : '') + '>Upload to my printer (do not start)</button><p class="p3-mini">Review the file and start the print yourself at the printer dashboard.</p>';
        h += '<div class="p3-row2"><button type="button" class="p3-btn-light" onclick="BWPhotoUI.downloadGcode()">Download G-code</button><button type="button" class="p3-btn-light" onclick="BWPhotoUI.openInSlicer()">More slicer settings</button></div>';
        if (!link || !link.url) h += '<p class="p3-mini">To print without a USB stick, set up "Print over Wi-Fi" in step 3. USB from a phone: see the 3D Print tab for the Octo4a steps.</p>';
      }
      h += '<div class="p3-row2"><button type="button" class="p3-btn-light" onclick="BWPhotoUI.download3mf()">Download 3MF</button><button type="button" class="p3-btn-light" onclick="BWPhotoUI.saveToFiles()">Save to My files</button></div>';
    }
    updateHtml($('p3Print'), h + '<p class="p3-mini" style="margin-top:10px">' + name + ' · ' + S.prep.count.toLocaleString() + ' triangles. Check the first layer, and stay near the printer for the first few minutes.</p>');
  }

  /* ----- step 1: photo ----- */
  function setQuality(q) { S.quality = q === 'detailed' ? 'detailed' : 'standard'; render(); }

  function loadPhoto(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { bwToast('Pick a photo (JPG, PNG or WEBP).', true); return; }
    S.photoName = (file.name || 'photo').replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || 'photo';
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1024, sc = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      S.photo = c.toDataURL('image/jpeg', 0.9);
      URL.revokeObjectURL(url);
      const d = $('p3Drop');
      d.classList.add('has');
      d.innerHTML = '<img src="' + S.photo + '" alt="Your photo"><span class="small">Tap to pick another photo</span>';
      render();
      $('p3Make').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    img.onerror = () => bwToast('This photo could not be opened. Try a JPG or PNG.', true);
    img.src = url;
  }

  /* ----- step 2: make the model ----- */
  async function make() {
    const cfg = await BWAccount.config();
    if (!S.photo && !cfg.demo) { $('p3File').click(); return; }
    S.prep = null; S.gcode = null; S.model = null;
    S.startedAt = Date.now();
    if (cfg.demo) {
      S.job = { demo: true };
      render();
      setProgress(8, 'Reading your photo…');
      await wait(700); setProgress(35, 'Building the shape…');
      await wait(900); setProgress(70, 'Painting the colours…');
      await wait(700);
      return loadResult({ modelUrl: '/demo/snowman.obj', format: 'obj', textureUrl: '/demo/snowman.png' }, 'Demo snowman');
    }
    if (!BWAccount.st.session) { BWAccount.openSheet(); bwToast('Sign in to make your model. New accounts get free tokens.'); return; }
    try {
      S.job = { id: null };
      render();
      setProgress(3, 'Sending your photo…');
      const r = await BWAccount.api('/api/generate', { method: 'POST', json: { image: S.photo, quality: S.quality, name: S.photoName } });
      S.job = { id: r.job, quality: S.quality };
      try { localStorage.setItem('bw-p3-job', JSON.stringify({ id: r.job, name: S.photoName, at: Date.now(), quality: S.quality })); } catch (_) {}
      BWAccount.refreshWallet();
      poll();
    } catch (e) {
      S.job = null; render();
      if (e.code === 'not_enough_tokens') { BWAccount.openSheet(); bwToast(e.message, true); }
      else bwToast(e.message, true);
    }
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
  function setProgress(pct, text) {
    S.progress = pct; S.status = text;
    const b = $('p3Bar'), s = $('p3Status');
    if (b) b.style.width = pct + '%';
    if (s) s.textContent = text;
  }

  async function poll() {
    if (!S.job || !S.job.id) return;
    const expect = S.job.quality === 'detailed' ? 180 : 100;
    try {
      const r = await BWAccount.api('/api/job?id=' + encodeURIComponent(S.job.id));
      if (r.status === 'done') {
        try { localStorage.removeItem('bw-p3-job'); } catch (_) {}
        return loadResult(r.result, S.photoName, S.job.id);
      }
      if (r.status === 'failed') {
        try { localStorage.removeItem('bw-p3-job'); } catch (_) {}
        S.job = null; render(); bwToast(r.message, true); BWAccount.refreshWallet();
        return;
      }
      const secs = (Date.now() - S.startedAt) / 1000;
      const pct = Math.min(92, 6 + 86 * (1 - Math.exp(-secs / expect)));
      setProgress(pct, r.status === 'queued' ? (r.position ? 'Waiting in line (' + r.position + ' ahead)…' : 'Waiting in line…') : 'Building your model… about ' + Math.max(1, Math.round((expect - secs) / 60)) + ' min left');
    } catch (e) {
      setProgress(S.progress, 'Checking again… (' + e.message + ')');
    }
    setTimeout(poll, 3500);
  }

  async function fetchBytes(url, jobId, part) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (!jobId) throw e;
      const t = await BWAccount.token();
      const r = await fetch(BW_API + '/api/model-file?id=' + encodeURIComponent(jobId) + '&part=' + part, { headers: t ? { authorization: 'Bearer ' + t } : {} });
      if (!r.ok) throw new Error('Could not download the model (' + r.status + ').');
      return new Uint8Array(await r.arrayBuffer());
    }
  }

  async function samplerFrom(blob) {
    const bmp = await createImageBitmap(blob);
    const max = 1024, sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * sc)), h = Math.max(1, Math.round(bmp.height * sc));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    return (u, v) => {
      let x = Math.floor((u - Math.floor(u)) * w), y = Math.floor(Math.min(0.9999, Math.max(0, v)) * h);
      if (x >= w) x = w - 1;
      const o = (y * w + x) * 4;
      return [d[o], d[o + 1], d[o + 2]];
    };
  }

  async function loadResult(res, name, jobId) {
    try {
      setProgress(94, 'Downloading your model…');
      const bytes = await fetchBytes(res.modelUrl, jobId, 'model');
      setProgress(97, 'Setting it up for your printer…');
      const model = P.parseAny(bytes, res.modelUrl);
      let sampler = null;
      if (model.textureBytes) sampler = await samplerFrom(new Blob([model.textureBytes], { type: model.textureMime }));
      else if (res.textureUrl && model.uv) sampler = await samplerFrom(new Blob([await fetchBytes(res.textureUrl, jobId, 'texture')]));
      useModel(model, sampler, name);
      if (res.demo !== false && !jobId) bwToast('Demo model loaded. Try changing the printer or colours.');
    } catch (e) {
      S.job = null; render();
      bwToast('Could not open the model: ' + e.message, true);
    }
  }

  function useModel(model, sampler, name) {
    S.model = model;
    S.triCols = P.triColors(model, sampler);
    S.photoName = name || S.photoName;
    S.opts = { heightMm: null, colors: null, stand: 'auto', flatBase: true, rotX: 0, rotY: 0, rotZ: 0 };
    S.gcode = null;
    S.job = null;
    rebuild();
    $('p3Step2').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function openOwn(file) {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const model = P.parseAny(bytes, file.name);
      let sampler = null;
      if (model.textureBytes) sampler = await samplerFrom(new Blob([model.textureBytes], { type: model.textureMime }));
      useModel(model, sampler, file.name.replace(/\.[a-z0-9]+$/i, ''));
    } catch (e) { bwToast('Could not open this model: ' + e.message, true); }
  }

  function makePlaque() {
    if (!S.photo) { $('p3File').click(); return; }
    const img = new Image();
    img.onload = () => {
      const w = Math.min(180, img.width), h = Math.max(8, Math.round(img.height * w / img.width));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
      try {
        const model = P.buildPlaque(g.getImageData(0, 0, w, h).data, w, h, { widthMm: 150 });
        useModel(model, null, S.photoName + ' plaque');
        bwToast('Picture plaque ready. Pick your printer below.');
      } catch (e) { bwToast(e.message, true); }
    };
    img.src = S.photo;
  }

  /* ----- automatic print setup ----- */
  function rebuild() {
    if (!S.model) return;
    const m = machine(), b = bed();
    const heightMm = S.opts.heightMm || P.defaultHeight(b);
    const widthMm = S.opts.heightMm || Math.min(150, Math.round(Math.min(b.x, b.y) * 0.85 / 5) * 5);
    const colors = S.opts.colors || P.defaultColors(m);
    try {
      S.prep = P.prepare(S.model, S.triCols, { heightMm, widthMm, bed: b, stand: S.opts.stand, flatBase: S.opts.flatBase, rotX: S.opts.rotX, rotY: S.opts.rotY, rotZ: S.opts.rotZ });
      S.quant = P.quantize(S.prep, colors);
      S.check = P.printCheck(S.prep);
      S.overhang = overhangShare(S.prep);
      S.preview = P.previewData(S.prep, S.quant, 50000);
      S.gcode = null;
    } catch (e) {
      S.prep = null;
      bwToast('Could not set up this model: ' + e.message, true);
    }
    render();
  }

  // Share of the surface that faces steeply down while above the bed: those parts need supports.
  function overhangShare(prep) {
    const pos = prep.pos; let down = 0, all = 0;
    for (let t = 0; t < prep.count; t++) {
      const o = t * 9;
      const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2];
      const vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const a = Math.hypot(nx, ny, nz);
      all += a;
      const minZ = Math.min(pos[o + 2], pos[o + 5], pos[o + 8]);
      if (a > 0 && nz / a < -0.7 && minZ > 1) down += a;
    }
    return all ? down / all : 0;
  }

  function readEdits() {
    const h = parseFloat($('p3H').value);
    S.opts.heightMm = isFinite(h) && h >= 10 ? Math.min(300, h) : S.opts.heightMm;
    S.opts.colors = +$('p3C').value || 1;
    S.opts.stand = $('p3Stand').value;
    S.opts.flatBase = $('p3Flat').value === '1';
    rebuild();
  }
  function rotate(axis, deg) {
    const k = 'rot' + axis.toUpperCase();
    S.opts[k] = ((S.opts[k] || 0) + deg) % 360;
    rebuild();
  }
  function resetOptions() { S.opts = { heightMm: null, colors: null, stand: 'auto', flatBase: true, rotX: 0, rotY: 0, rotZ: 0 }; rebuild(); }
  function setOptions(o) {
    if (o.height_mm != null) S.opts.heightMm = Math.max(10, Math.min(300, +o.height_mm));
    if (o.colors != null) S.opts.colors = Math.max(1, Math.min(4, o.colors | 0));
    if (o.stand) S.opts.stand = o.stand;
    if (o.flat_base != null) S.opts.flatBase = !!o.flat_base;
    if (o.quality) S.quality = o.quality === 'detailed' ? 'detailed' : 'standard';
    if (o.rotate) { const m = /^([xyz])(-?90)$/.exec(o.rotate); if (m) S.opts['rot' + m[1].toUpperCase()] = ((S.opts['rot' + m[1].toUpperCase()] || 0) + +m[2]) % 360; }
    if (S.model) rebuild(); else render();
  }

  /* ----- preview ----- */
  let raf = 0, paintedFrame = null;
  // The model is below the photo picker. A requestAnimationFrame still runs
  // before the next paint, so drawing an off-screen mesh there delays tab UI.
  let previewVisible = !('IntersectionObserver' in window);
  function draw() {
    if (raf || !previewVisible) return;
    raf = requestAnimationFrame(() => { raf = 0; paint(); });
  }
  function paint() {
    const cv = $('p3Canvas'), pv = S.preview;
    if (!previewVisible || !cv || !pv || !cv.offsetWidth) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(cv.offsetWidth * dpr), H = Math.round(cv.offsetHeight * dpr);
    // Hiding a canvas preserves its bitmap. Do not reproject, sort and paint
    // every triangle just because the user returns to an unchanged model.
    if (paintedFrame && paintedFrame.preview === pv && paintedFrame.prep === S.prep &&
        paintedFrame.yaw === S.view.yaw && paintedFrame.pitch === S.view.pitch &&
        cv.width === W && cv.height === H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    const size = S.prep.size;
    const cy = Math.cos(S.view.yaw), sy = Math.sin(S.view.yaw), cp = Math.cos(S.view.pitch), sp = Math.sin(S.view.pitch);
    const sc = Math.min(W, H) * 0.78 / Math.max(size.x, size.y, size.z);
    const zc = size.z / 2;
    const n = pv.count, pos = pv.pos;
    const proj = new Float32Array(n * 6), depth = new Float32Array(n), shade = new Float32Array(n);
    const L = [0.35, -0.55, 0.76];
    for (let t = 0; t < n; t++) {
      const o = t * 9; let dsum = 0;
      for (let k = 0; k < 3; k++) {
        const x = pos[o + k * 3], y = pos[o + k * 3 + 1], z = pos[o + k * 3 + 2] - zc;
        const rx = x * cy - y * sy, ry = x * sy + y * cy;
        const vy = ry * cp - z * sp, vz = ry * sp + z * cp;
        proj[t * 6 + k * 2] = W / 2 + rx * sc;
        proj[t * 6 + k * 2 + 1] = H / 2 - vz * sc;
        dsum += vy;
      }
      depth[t] = dsum;
      const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2];
      const wx = pos[o + 6] - pos[o], wy = pos[o + 7] - pos[o + 1], wz = pos[o + 8] - pos[o + 2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const rnx = nx * cy - ny * sy, rny = nx * sy + ny * cy;
      const vny = rny * cp - nz * sp, vnz = rny * sp + nz * cp;
      shade[t] = vny > 0.02 ? -1 : 0.38 + 0.62 * Math.max(0, rnx * L[0] + vny * L[1] + vnz * L[2]);
    }
    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((a, b) => depth[b] - depth[a]);
    // bed shadow
    g.fillStyle = 'rgba(34,228,255,0.12)';
    g.beginPath(); g.ellipse(W / 2, H / 2 + zc * sc * cp, size.x * sc * 0.55, size.y * sc * 0.55 * sp + 2, 0, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < n; i++) {
      const t = order[i];
      if (shade[t] < 0) continue;
      const s = shade[t], c = pv.col;
      g.fillStyle = 'rgb(' + (c[t * 3] * s | 0) + ',' + (c[t * 3 + 1] * s | 0) + ',' + (c[t * 3 + 2] * s | 0) + ')';
      g.beginPath();
      g.moveTo(proj[t * 6], proj[t * 6 + 1]); g.lineTo(proj[t * 6 + 2], proj[t * 6 + 3]); g.lineTo(proj[t * 6 + 4], proj[t * 6 + 5]);
      g.closePath(); g.fill();
    }
    paintedFrame = { preview: pv, prep: S.prep, yaw: S.view.yaw, pitch: S.view.pitch };
  }
  function bindView() {
    const cv = $('p3Canvas');
    if ('IntersectionObserver' in window) {
      new window.IntersectionObserver(entries => {
        previewVisible = entries.some(entry => entry.isIntersecting);
        // Render the latest state, not the state at the time it was hidden.
        if (previewVisible) draw();
      }, { rootMargin: '100px' }).observe(cv);
    }
    let drag = null;
    cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, yaw: S.view.yaw, pitch: S.view.pitch }; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => {
      if (!drag) return;
      S.view.yaw = drag.yaw - (e.clientX - drag.x) * 0.01;
      S.view.pitch = Math.max(-0.2, Math.min(1.45, drag.pitch + (e.clientY - drag.y) * 0.01));
      draw();
    });
    const end = () => { drag = null; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    window.addEventListener('resize', draw);
  }

  /* ----- step 4: outputs ----- */
  function base() { return 'bedwright-' + (S.photoName || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bedwright-model'; }
  async function save(blob, name) {
    if (typeof bwSaveFile === 'function') return bwSaveFile(blob, name);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function download3mf() { if (!S.prep) return; save(new Blob([P.to3mf(S.prep, S.quant, S.photoName)], { type: 'model/3mf' }), base() + '.3mf'); }
  function downloadStl() { if (!S.prep) return; save(new Blob([P.toStl(S.prep, S.photoName)], { type: 'model/stl' }), base() + '.stl'); }
  function downloadGcode() { if (S.gcode) save(new Blob([S.gcode], { type: 'text/plain' }), base() + '.gcode'); }
  function emberCard() {
    const s = S.prep.size;
    const card = 'Bedwright Ember Job\nModel: ' + S.photoName + '\nSize: ' + s.x.toFixed(1) + ' x ' + s.y.toFixed(1) + ' x ' + s.z.toFixed(1) + ' mm\nLayer: 50 µm\nExposure: 2.5 s (standard clear resin)\nBurn-in: 4 layers\n\nNext steps:\n1. Open ' + base() + '.stl in Print Studio\n2. Hollow if taller than 30 mm, add supports\n3. Slice and send to the Ember\n';
    save(new Blob([card], { type: 'text/plain' }), 'ember-' + base() + '.txt');
  }
  async function saveToFiles() {
    if (!S.prep || typeof mfPut !== 'function') { bwToast('My files is not available here.', true); return; }
    const item = { id: mfId(), name: S.photoName, fileName: base() + '.stl', kind: 'stl', machine: 'ender', created: Date.now(), blob: new Blob([P.toStl(S.prep, S.photoName)], { type: 'model/stl' }) };
    await mfPut(item);
    bwToast('Saved to My files on this device.');
  }
  function openInSlicer() {
    if (!S.prep) return;
    const blob = new Blob([P.toStl(S.prep, S.photoName)], { type: 'model/stl' });
    if (typeof BW_GEN !== 'undefined' && typeof bwGenSendSlicer === 'function') {
      BW_GEN.result = { stl: P.toStl(S.prep, S.photoName) };
      BW_GEN.id = 'photo';
      return bwGenSendSlicer();
    }
    save(blob, base() + '.stl');
  }

  let worker = null;
  function slice() {
    if (!S.prep || S.busy) return;
    const m = machine(), prepared = S.prep;
    if (typeof bwSliceOpt !== 'function') { bwToast('The slicer is not loaded.', true); return; }
    S.gcode = null; S.gcodeProfileId = null; S.busy = true; S.progress = 2; S.status = 'Starting the slicer…'; renderPrint();
    if (worker) { try { worker.terminate(); } catch (_) {} }
    worker = new Worker('stl-slicer-worker.js');
    const small = S.prep.footprint && S.prep.footprint < 400 && !S.prep.stand;
    const opt = bwSliceOpt({ name: S.photoName, scalePct: 100, rotX: 0, rotY: 0, rotZ: 0, quality: 'standard', infill: 15, walls: 3, adhesion: small ? 'brim' : 'skirt' });
    const stl = P.toStl(S.prep, S.photoName);
    worker.onmessage = ev => {
      const d = ev.data || {};
      if (S.prep !== prepared || machine().id !== m.id) {
        S.busy = false; S.gcode = null; S.gcodeProfileId = null;
        if (worker) { worker.terminate(); worker = null; }
        if (S.prep) renderPrint();
        bwToast('Model or printer changed. Slice again before uploading.', true);
        return;
      }
      if (d.type === 'parsed') worker.postMessage({ cmd: 'slice', opt });
      else if (d.type === 'progress') { S.progress = d.pct; S.status = d.stage; const b = $('p3SliceBar'), s = $('p3SliceStatus'); if (b) b.style.width = d.pct + '%'; if (s) s.textContent = d.stage; }
      else if (d.type === 'sliced') { S.busy = false; S.gcode = d.gcode; S.gcodeProfileId = m.id; S.stats = d.stats; renderPrint(); bwToast('Sliced for your ' + (m.model || m.name) + '.'); }
      else if (d.type === 'error') { S.busy = false; renderPrint(); bwToast('Slicing stopped: ' + d.message, true); }
    };
    worker.onerror = () => { S.busy = false; renderPrint(); bwToast('The slicer stopped. The model may be too large for this phone. Download the 3MF instead.', true); };
    worker.postMessage({ cmd: 'parse', buffer: stl.buffer, opt }, [stl.buffer]);
  }

  async function sendToPrinter() {
    const link = BWPrintLink.get();
    if (S.uploading || S.busy || !S.gcode || !link?.url) return;
    const m = machine(), kind = P.machineKind(m);
    if (S.gcodeProfileId !== m.id || (kind !== 'fdm' && kind !== 'klipper') ||
        (link.type === 'moonraker' && kind !== 'klipper') || !['octoprint', 'moonraker'].includes(link.type)) {
      bwToast('Select a matching printer and host, then slice again before uploading.', true);
      return;
    }
    if (BWPrintLink.blocked(link)) {
      bwToast('Your browser blocks this local HTTP connection. Download the G-code and upload it on your printer dashboard.', true);
      return;
    }
    const filename = base() + '.gcode';
    if (!confirm('Upload ' + filename + ' to your configured ' + link.type + ' host for ' + (m.name || m.model) + '? Verify the profile and host first. This uploads only, without starting a print.')) return;
    S.uploading = true;
    renderPrint();
    try {
      bwToast('Uploading the file only…');
      await BWPrintLink.send(link, S.gcode, filename);
      bwToast('Host accepted the file. Review it and start at the printer dashboard.');
    } catch (e) {
      bwToast('Upload not confirmed: ' + e.message + ' Check the printer dashboard before retrying.', true);
    } finally {
      S.uploading = false;
      if (S.prep) renderPrint();
    }
  }

  async function saveLink(test) {
    const c = { type: $('p3LinkType').value, url: $('p3LinkUrl').value.trim(), key: $('p3LinkKey').value.trim() };
    if (!c.url) { bwToast('Type the printer address first.', true); return; }
    BWPrintLink.set(c);
    const note = $('p3LinkNote');
    if (BWPrintLink.blocked(c)) {
      note.textContent = 'Saved. Browsers block a secure site from talking to a printer at home, so on the web Bedwright downloads the G-code for you to upload on the printer page (' + BWPrintLink.base(c) + '). The Bedwright app can upload it without starting the print.';
      if (S.prep) renderPrint();
      return;
    }
    if (!test) { note.textContent = 'Saved.'; if (S.prep) renderPrint(); return; }
    note.textContent = 'Testing…';
    try { await BWPrintLink.test(c); note.textContent = 'Connected. Bedwright can upload files for you to review and start at the printer.'; }
    catch (e) { note.textContent = 'Could not connect: ' + e.message + ' Check the address and that the phone is on the same Wi-Fi. OctoPrint also needs CORS allowed in its API settings.'; }
    if (S.prep) renderPrint();
  }

  /* ----- for the helper ----- */
  function state() {
    const m = machine();
    return {
      photo_added: !!S.photo,
      model: S.prep ? { ready: true, height_mm: Math.round(S.prep.size.z), width_mm: Math.round(S.prep.size.x), colors: S.quant.k, stand: !!S.prep.stand, flat_base: S.prep.flat, needs_supports: S.overhang > 0.12, watertight: S.check && S.check.watertight, sliced: !!S.gcode } : (S.job ? { ready: false, status: 'making' } : null),
      quality: S.quality,
      printer: { id: m.id, name: m.name, kind: P.machineKind(m), bed_mm: [m.bedX, m.bedY, m.bedZ] },
      printers: machines().map(p => ({ id: p.id, name: p.name })),
      wifi_printer: !!(BWPrintLink.get() && BWPrintLink.get().url)
    };
  }
  function printNow() {
    if (!S.prep) { show(); bwToast('Add a photo first.'); return; }
    const kind = P.machineKind(machine());
    if (kind === 'bambu') return download3mf();
    if (kind === 'resin') return downloadStl();
    if (S.gcode) { const l = BWPrintLink.get(); return l && l.url ? sendToPrinter() : downloadGcode(); }
    return slice();
  }
  function addPhoto() { show(); $('p3File').click(); }

  /* ----- tab ----- */
  function show() {
    ['laserSection', 'printSection', 'generatorsSection', 'filesSection', 'designsSection', 'laserSafety'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
    // Update while still hidden so tab entry reveals only the final state.
    render();
    $('photoSection').style.display = 'block';
    if (typeof bwSyncTabs === 'function') bwSyncTabs('photo');
    draw();
  }

  function resume() {
    let j = null;
    try { j = JSON.parse(localStorage.getItem('bw-p3-job') || 'null'); } catch (_) {}
    if (j && j.id && Date.now() - j.at < 30 * 60 * 1000 && BWAccount.st.session) {
      S.job = { id: j.id, quality: j.quality }; S.photoName = j.name || 'photo'; S.startedAt = j.at;
      render(); poll();
    }
  }

  function init() {
    const sec = $('photoSection');
    if (!sec) return;
    sec.innerHTML = html();
    $('p3File').addEventListener('change', e => { loadPhoto(e.target.files[0]); e.target.value = ''; });
    $('p3Own').addEventListener('change', e => { openOwn(e.target.files[0]); e.target.value = ''; });
    const drop = $('p3Drop');
    drop.addEventListener('dragover', e => { e.preventDefault(); });
    drop.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) (/^image\//.test(f.type) ? loadPhoto(f) : openOwn(f)); });
    ['p3H', 'p3C', 'p3Stand', 'p3Flat'].forEach(id => $(id).addEventListener('change', readEdits));
    $('p3Machine').addEventListener('change', e => setMachine(e.target.value));
    bindView();
    BWAccount.onChange(() => { if (sec.style.display !== 'none') render(); });
    BWAccount.config().then(() => { render(); resume(); });
    // printer profiles load after this screen; refresh the machine list when they arrive
    let tries = 0;
    const waitProfiles = setInterval(() => { tries++; if (machines().length > 2 || tries > 40) { clearInterval(waitProfiles); renderMachine(); if (S.model) rebuild(); } }, 250);
  }

  return { init, show, render, setQuality, make, makePlaque, slice, download3mf, downloadStl, downloadGcode, emberCard, saveToFiles, openInSlicer, sendToPrinter, saveLink, rotate, resetOptions, setOptions, setMachine, state, printNow, addPhoto, _S: S, useModel, rebuild };
})();

/* ---------------- Hook into the tab switcher ---------------- */
(function () {
  const prev = setMode;
  setMode = function (m) {
    const ps = document.getElementById('photoSection');
    if (m === 'photo') { BWPhotoUI.show(); try { localStorage.setItem('bw-mode', 'photo'); } catch (_) {} if (location.hash !== '#photo' && history.replaceState) history.replaceState(null, '', '#photo'); return; }
    if (ps) ps.style.display = 'none';
    prev(m);
  };
  const prevFiles = setModeFiles;
  setModeFiles = function () { const ps = document.getElementById('photoSection'); if (ps) ps.style.display = 'none'; prevFiles(); };
  if (typeof setModeGenerators === 'function') {
    const prevGen = setModeGenerators;
    setModeGenerators = function () { const ps = document.getElementById('photoSection'); if (ps) ps.style.display = 'none'; prevGen(); };
  }
  BWPhotoUI.init();
  BWAccount.init();
})();
