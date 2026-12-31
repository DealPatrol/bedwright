/* Bedwright helper: a chat that answers printing questions and does things in the app for the person.
   With the AI service on, answers come from /api/agent. Without it, a built-in helper answers common questions. */
'use strict';
const BWHelper = (function () {
  const KEY = 'bw-helper-chat';
  const st = { messages: [], log: [], busy: false, open: false, demo: null };
  try { const s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (s) { st.messages = s.messages || []; st.log = s.log || []; } } catch (_) {}
  function persist() { try { sessionStorage.setItem(KEY, JSON.stringify({ messages: st.messages.slice(-60), log: st.log.slice(-80) })); } catch (_) {} }
  const $ = id => document.getElementById(id);

  const SUGGEST = ['Turn my photo into a print', 'Which settings for my printer?', 'My print won\'t stick to the bed', 'How do tokens work?'];

  function appState() {
    let section = 'photo';
    try { section = localStorage.getItem('bw-mode') || 'photo'; } catch (_) {}
    const acct = BWAccount.st;
    return Object.assign({
      section,
      signed_in: !!acct.session,
      tokens: acct.wallet ? acct.wallet.tokens : null,
      unlimited: acct.wallet?.unlimited === true,
      demo_mode: !!(acct.cfg && acct.cfg.demo)
    }, BWPhotoUI.state());
  }

  /* ----- tools (run here in the app) ----- */
  const ACTIONS = {
    add_photo: () => BWPhotoUI.addPhoto(),
    print: () => { setMode('photo'); BWPhotoUI.printNow(); },
    download_3mf: () => BWPhotoUI.download3mf(),
    download_stl: () => BWPhotoUI.downloadStl(),
    buy_tokens: () => BWAccount.openSheet(),
    sign_in: () => BWAccount.openSheet(),
    printer_wifi_setup: () => { setMode('photo'); const b = $('p3LinkBox'); if (b) { b.open = true; b.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
  };
  function runTool(name, input) {
    input = input || {};
    switch (name) {
      case 'open_section':
        if (input.section === 'files') setModeFiles(); else setMode(input.section);
        return 'Opened ' + input.section + '.';
      case 'set_printer': {
        const list = BWPhotoUI.state().printers;
        const p = list.find(x => x.id === input.printer_id);
        if (!p) return { error: 'Unknown printer_id. Use one from app_state.printers.' };
        BWPhotoUI.setMachine(p.id);
        return 'Printer set to ' + p.name + '.';
      }
      case 'set_model_options':
        BWPhotoUI.setOptions(input);
        return BWPhotoUI.state().model ? 'Updated. New model state: ' + JSON.stringify(BWPhotoUI.state().model) : 'Saved for the next model.';
      case 'open_maker':
        if (input.maker && typeof bwGenOpen === 'function') { setMode('generators'); bwGenOpen(input.maker); return 'Opened the ' + input.maker + ' maker.'; }
        return { error: 'That maker is not available.' };
      case 'search_designs':
        setMode('designs');
        setTimeout(() => { const box = $('dzSearch'); if (box) { box.value = input.query || ''; box.dispatchEvent(new Event('input')); } }, 300);
        return 'Showing designs for "' + (input.query || '') + '".';
      case 'offer_button':
        if (!ACTIONS[input.action]) return { error: 'Unknown action.' };
        addAction(input.action, input.label || 'Continue');
        return 'Button shown. Wait for the person to tap it.';
      default:
        return { error: 'Unknown tool.' };
    }
  }

  /* ----- rendering ----- */
  function addLog(kind, text) { st.log.push({ kind, text }); renderLog(); persist(); }
  function addAction(action, label) { st.log.push({ kind: 'act', action, text: label }); renderLog(); persist(); }
  function renderLog() {
    const el = $('bwhLog');
    if (!el) return;
    el.innerHTML = '';
    if (!st.log.length) {
      const hello = document.createElement('div');
      hello.className = 'bwh-msg bot';
      hello.textContent = 'Hi! I can turn a photo into a print, pick settings for your printer, and fix print problems. What are you making?';
      el.appendChild(hello);
    }
    st.log.forEach(m => {
      if (m.kind === 'act') {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'bwh-act p3-btn-gold'; b.textContent = m.text;
        b.onclick = () => { if (ACTIONS[m.action]) ACTIONS[m.action](); if (window.innerWidth < 700) toggle(false); };
        el.appendChild(b);
      } else {
        const d = document.createElement('div');
        d.className = 'bwh-msg ' + (m.kind === 'me' ? 'me' : m.kind === 'note' ? 'note' : 'bot');
        d.textContent = m.text;
        el.appendChild(d);
      }
    });
    if (st.busy) { const t = document.createElement('div'); t.className = 'bwh-typing'; t.textContent = 'Thinking…'; el.appendChild(t); }
    el.scrollTop = el.scrollHeight;
    const sg = $('bwhSugg');
    if (sg) sg.style.display = st.log.length ? 'none' : 'flex';
  }

  /* ----- talking to the AI helper ----- */
  async function callAgent() {
    const t = await BWAccount.token();
    const r = await fetch(BW_API + '/api/agent', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, t ? { authorization: 'Bearer ' + t } : {}), body: JSON.stringify({ messages: st.messages }) });
    let body = null;
    try { body = await r.json(); } catch (_) {}
    if (!r.ok) { const e = new Error((body && body.message) || 'The helper is not answering.'); e.status = r.status; e.code = body && body.error; throw e; }
    return body;
  }

  async function send(text) {
    text = String(text || '').trim();
    if (!text || st.busy) return;
    addLog('me', text);
    const cfg = await BWAccount.config();
    if (!cfg.features.agent || st.demo) { st.busy = true; renderLog(); setTimeout(() => { st.busy = false; localReply(text); }, 350); return; }
    if (st.messages.length > 50) { st.messages = []; addLog('note', 'Started a new chat to keep answers quick.'); }
    const mark = st.messages.length;
    st.messages.push({ role: 'user', content: [{ type: 'text', text: '<app_state>' + JSON.stringify(appState()) + '</app_state>' }, { type: 'text', text }] });
    st.busy = true; renderLog();
    try {
      for (let round = 0; round < 5; round++) {
        const res = await callAgent();
        st.messages.push({ role: 'assistant', content: res.content });
        res.content.forEach(b => { if (b.type === 'text' && b.text.trim()) addLog('bot', b.text.trim()); });
        if (res.usage && res.usage.tokens != null) BWAccount.refreshWallet();
        if (res.stop_reason !== 'tool_use') break;
        const results = res.content.filter(b => b.type === 'tool_use').map(b => {
          let out;
          try { out = runTool(b.name, b.input); } catch (e) { out = { error: e.message }; }
          const isErr = out && typeof out === 'object' && out.error;
          return { type: 'tool_result', tool_use_id: b.id, content: isErr ? out.error : String(out), is_error: !!isErr };
        });
        st.messages.push({ role: 'user', content: results });
      }
    } catch (e) {
      // keep the chat valid: drop this whole turn
      st.messages.length = mark;
      if (e.code === 'sign_in') { addLog('bot', 'Sign in to chat with me. New accounts get free tokens, and the first ' + BWPhoto3D.PRICING.freeChatPerDay + ' messages each day are free.'); addAction('sign_in', 'Sign in'); }
      else if (e.code === 'not_enough_tokens') { addLog('bot', e.message); addAction('buy_tokens', 'Get tokens'); }
      else if (e.code === 'demo') { st.demo = true; localReply(text); }
      else if (e.code === 'bad_chat' || e.code === 'too_long') { st.messages = []; addLog('note', e.message); }
      else addLog('bot', e.message + ' You can still use every part of the app.');
    }
    st.busy = false; renderLog(); persist();
  }

  /* ----- built-in helper (demo mode) ----- */
  function localReply(q) {
    const s = q.toLowerCase();
    const say = t => addLog('bot', t);
    const P = BWPhoto3D.PRICING;
    const state = BWPhotoUI.state();
    const printers = state.printers;
    const hit = printers.find(p => {
      const words = p.name.toLowerCase().replace(/[()]/g, '').split(/\s+/).filter(w => w.length > 1 && !/^(creality|prusa|bambu|lab|elegoo|anycubic|autodesk|generic)$/.test(w));
      return words.length && words.every(w => s.includes(w));
    });
    const num = s.match(/(\d{2,3})\s*(mm|millimet|cm)/);
    if (hit) { runTool('set_printer', { printer_id: hit.id }); say('Done: I set your printer to ' + hit.name + '. Your model is sized and set up for it.'); }
    else if (num && state.model) {
      const mm = num[2] === 'cm' ? +num[1] * 10 : +num[1];
      runTool('set_model_options', { height_mm: mm });
      say('Done: the model is now ' + BWPhotoUI.state().model.height_mm + ' mm tall.');
    } else if (/photo|picture|pic\b|image|snap|turn .* into/.test(s)) {
      say('Add one photo of the object, filling most of the frame, on a plain background with good light. I make the 3D model, size it for your printer, flatten the bottom and split the colours. A Standard model is ' + P.quality.standard.tokens + ' tokens.');
      addAction('add_photo', 'Add a photo');
    } else if (/plaque|drawing|painting|logo|portrait|picture/.test(s)) {
      say('For drawings, paintings and logos, try the free colour picture plaque: add the picture, then tap "Make a colour picture plaque". I remove the background and make a raised plaque with up to 4 colours. A full 3D figure from the same picture uses tokens.');
      addAction('add_photo', 'Add a picture');
    } else if (/stick|adhes|first layer|bed level|level/.test(s)) {
      say('Most "won\'t stick" problems are the first layer. 1) Clean the bed with dish soap or isopropyl alcohol. 2) Level the bed so a sheet of paper just drags under the nozzle. 3) Print the first layer slower and keep the bed at 60°C for PLA. A brim helps small or tall prints.');
    } else if (/string|hair|wisp/.test(s)) {
      say('Stringing usually means the nozzle is too hot or the filament is damp. Drop the nozzle 5 to 10°C, and dry the spool (about 4 hours at 50°C). Bedwright already sets retraction from your printer profile.');
    } else if (/warp|curl|lift/.test(s)) {
      say('Warping comes from corners cooling too fast. Use a brim, keep drafts away, and for PLA keep the bed at 60°C. ABS and ASA need an enclosure.');
    } else if (/support|overhang/.test(s)) {
      say('Parts that hang out in the air need supports. When a model needs them I say so on the model card, and the 3MF opens in Bambu Studio, PrusaSlicer, Cura or OrcaSlicer with supports one click away.');
    } else if (/token|price|cost|pay|buy|credit/.test(s) && BWAccount.st.wallet?.unlimited === true) {
      say('Your verified owner account has unlimited tokens, with no need to buy a pack. AI providers still have their own costs and limits.');
    } else if (/token|price|cost|pay|buy|credit/.test(s)) {
      say('A photo model is ' + P.quality.standard.tokens + ' tokens (Detailed ' + P.quality.detailed.tokens + '). New accounts get ' + P.welcomeTokens + ' free. Packs: ' + P.packs.map(p => p.tokens + ' for $' + (p.cents / 100).toFixed(2)).join(', ') + '. No subscription, tokens never expire, and sizing, repair, colours and slicing are free. If a model fails, the tokens come back.');
      addAction('buy_tokens', 'See token packs');
    } else if (/colou?r|ams|multi/.test(s)) {
      say('Bambu printers with an AMS get up to 4 colours. I group the model\'s colours into filaments 1 to 4 and you match them to your spools in Bambu Studio. Want me to change the number of colours? Tell me "use 3 colours".');
      const m = s.match(/(\d)\s*colou?r/); if (m) { runTool('set_model_options', { colors: +m[1] }); say('Done: ' + Math.min(4, +m[1]) + ' colours.'); }
    } else if (/ember|resin/.test(s)) {
      say('For the Autodesk Ember, Bedwright gives you the STL and a job card. Slice it in Print Studio, hollow big models and add supports. Wear gloves and keep the room aired out.');
    } else if (/terrain|mountain|topo/.test(s)) { runTool('open_maker', { maker: 'terrain' }); say('Opened the 3D terrain map maker. Search any place or pick a state.'); }
    else if (/city|street/.test(s)) { runTool('open_maker', { maker: 'city' }); say('Opened the city street map maker.'); }
    else if (/star|sky|night light|\blamp/.test(s)) { runTool('open_maker', { maker: 'stars' }); say('Opened the star map night light maker.'); }
    else if (/keychain|name tag/.test(s)) { runTool('open_maker', { maker: 'keychain' }); say('Opened the keychain maker.'); }
    else if (/wifi|wi-fi|octoprint|klipper|send/.test(s)) {
      say('In step 3 on the Photo to 3D screen, open "Print over Wi-Fi", choose OctoPrint or Klipper, type the printer address and save. Then "Upload to my printer" uploads the file for review only; start it yourself at the printer dashboard.');
      addAction('printer_wifi_setup', 'Set up Wi-Fi printing');
    } else if (/print/.test(s) && state.model) {
      say('Your model is ready. Tap below and I will get the right file for your ' + state.printer.name + '.');
      addAction('print', 'Print it');
    } else if (/setting|which|temp|speed/.test(s)) {
      say('For PLA on your ' + state.printer.name + ': nozzle about ' + 200 + '°C, bed 60°C, 0.2 mm layers, 15% infill, 3 walls. Bedwright fills these in when it slices. Tell me your printer model if it is not ' + state.printer.name + '.');
    } else {
      say('I can turn a photo into a print, set your printer, change the size or colours, or help with print problems like stringing and bed sticking. Try "make it 100 mm tall" or "I have a Bambu A1".');
    }
    if (BWAccount.st.cfg && BWAccount.st.cfg.demo && !st.toldDemo) { st.toldDemo = true; addLog('note', 'Built-in helper. The full AI helper turns on when the site owner switches it on.'); }
    renderLog(); persist();
  }

  /* ----- panel ----- */
  function toggle(open) {
    st.open = open == null ? !st.open : open;
    $('bwhPanel').classList.toggle('open', st.open);
    $('bwhFab').style.display = st.open ? 'none' : 'flex';
    if (st.open) { renderLog(); setTimeout(() => $('bwhInput').focus(), 50); }
  }
  function reset() { st.messages = []; st.log = []; persist(); renderLog(); }

  function init() {
    const fab = document.createElement('button');
    fab.type = 'button'; fab.id = 'bwhFab'; fab.className = 'bwh-fab';
    fab.innerHTML = '<span class="dot">?</span>Ask the helper';
    fab.onclick = () => toggle(true);
    const panel = document.createElement('div');
    panel.id = 'bwhPanel'; panel.className = 'bwh-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Bedwright helper');
    panel.innerHTML = '<div class="bwh-head"><span class="bwh-fab dot" style="position:static;box-shadow:none;padding:0;width:30px;height:30px;justify-content:center">?</span><div><b>Bedwright helper</b><small>Photo to print, settings and fixes</small></div><button type="button" onclick="BWHelper.reset()">New chat</button><button type="button" onclick="BWHelper.toggle(false)" aria-label="Close helper">Close</button></div>' +
      '<div class="bwh-log" id="bwhLog" aria-live="polite"></div>' +
      '<div class="bwh-sugg" id="bwhSugg">' + SUGGEST.map(s => '<button type="button">' + s + '</button>').join('') + '</div>' +
      '<form class="bwh-form" id="bwhForm"><input id="bwhInput" placeholder="Ask anything about your print" autocomplete="off" aria-label="Message"><button type="submit">Send</button></form>';
    document.body.appendChild(fab);
    document.body.appendChild(panel);
    $('bwhForm').addEventListener('submit', e => { e.preventDefault(); const v = $('bwhInput').value; $('bwhInput').value = ''; send(v); });
    $('bwhSugg').querySelectorAll('button').forEach(b => b.addEventListener('click', () => send(b.textContent)));
  }
  init();
  return { send, toggle, reset, runTool, st, localReply };
})();
