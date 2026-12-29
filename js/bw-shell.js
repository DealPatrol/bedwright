/* Bedwright app shell: the Home screen, the tab bar and small touches that make it feel like an app.
   Loaded after every tab script, so its setMode wrapper runs first and can hide Home before any tab opens. */
(function () {
  'use strict';
  const SECTIONS = ['homeSection', 'photoSection', 'designsSection', 'laserSection', 'printSection', 'generatorsSection', 'filesSection'];
  const $ = id => document.getElementById(id);

  function hideHome() { const h = $('homeSection'); if (h) h.style.display = 'none'; }

  function showHome() {
    SECTIONS.forEach(id => { const el = $(id); if (el) el.style.display = id === 'homeSection' ? 'block' : 'none'; });
    if (typeof bwSyncTabs === 'function') bwSyncTabs('home');
    // The library count is filled in once the design index loads.
    const total = $('dzTotal'), hc = $('homeDesignCount');
    if (total && hc && /\d/.test(total.textContent) && total.textContent !== '10,000+') hc.textContent = total.textContent;
  }

  // Every tab (and every deep link such as #design/<id>) reports itself through bwSyncTabs, so hide Home there too.
  if (typeof bwSyncTabs === 'function') {
    const prevSync = bwSyncTabs;
    bwSyncTabs = function (m) { if (m !== 'home') hideHome(); return prevSync(m); };
  }

  const prev = setMode;
  setMode = function (m) {
    if (m === 'home') { showHome(); return; }
    hideHome();
    prev(m);
  };
  if (typeof setModeFiles === 'function') {
    const prevFiles = setModeFiles;
    setModeFiles = function () { hideHome(); prevFiles(); };
  }
  if (typeof setModeGenerators === 'function') {
    const prevGen = setModeGenerators;
    setModeGenerators = function () { hideHome(); prevGen(); };
  }

  // The tokens pill is added to the header by the Photo to 3D script; keep it inside the centred app bar row.
  function placePill() {
    const pill = $('p3Pill'), inner = document.querySelector('.appbar-inner');
    if (pill && inner && pill.parentNode !== inner) inner.appendChild(pill);
  }
  placePill();
  document.addEventListener('DOMContentLoaded', placePill);

  // Tapping a tab or a Home tile starts at the top of the new screen, like a native app.
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('.mode-tab, .appbar-files, .brand, .launch-main, .launch-tile, .map-promo-tile');
    if (!t) return;
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  });

  // Keep the Home design count in step with the real library size.
  const total = $('dzTotal');
  if (total && window.MutationObserver) {
    new MutationObserver(() => {
      const hc = $('homeDesignCount');
      if (hc && /\d/.test(total.textContent)) hc.textContent = total.textContent;
    }).observe(total, { childList: true, characterData: true, subtree: true });
  }
})();
