/* ============================================================
   WAFFLE HOUSE — AUTHORITATIVE RUNTIME BOOTSTRAP
   Build 2026.08.28.01 · Care Clarity & Sync
   ------------------------------------------------------------
   This is the only local JavaScript entry point app HTML should load.
   Privacy-preserving diagnostics load first, followed by the approved
   compatibility base. Canonical feature modules remain page-aware behind
   waffle-v11.0.5.js. Phase 4 loads before additive product/UI feature layers.
   ============================================================ */
(function () {
  'use strict';
  if (window.WAFFLE_RUNTIME_BOOTSTRAP) return;

  const BUILD = '2026.08.28.01';
  // Increment with coordinated shell releases so entry pages and SW stay aligned.
  const ASSET_REVISION = '2026.12.21.01';
  window.WAFFLE_ASSET_REVISION = ASSET_REVISION;
  const ENDPOINT = 'https://script.google.com/macros/s/AKfycbwn4HL49K9c3AZbXJRUjPw3UYWxJt8DmqXwMnTytyqdSstj3ZIJwWdDEC2IsBjetOf3pw/exec';
  const RUNTIME = [
      "waffle-diagnostics.js",
      "waffle-firebase-config.js",
      "system-status-sync.js",
      "waffle-csv.js",
      "care-profile-performance.js",
      "care-startup-priority.js",
      "waffle-app.js",
      "owner-handoff.js",
      "waffle-v10.8.js",
      "waffle-v10.8.2.js",
      "waffle-v10.8.3.js",
      "waffle-v10.8.5.js",
      "waffle-v10.8.6.js",
      "waffle-v10.8.8.js",
      "waffle-v10.8.9.js",
      "waffle-v11.0.js",
      "waffle-v11.0.4.js",
      "waffle-v11.0.5.js",
      "phase4.js",
      "floorplan.js",
      "floorplan-area-labels.js",
      "floorplan-first-drag-fix.js",
      "floorplan-outdoors-dark.js",
      "waffle-v11.1.95.js",
      "waffle-v11.1.96.js",
      "waffle-v11.1.97.js",
      "waffle-v11.2.00.js",
      "waffle-v11.1.98.js",
      "waffle-v11.1.99.js",
      "waffle-v11.1.94.js",
      "waffle-v11.2.01.js",
      "waffle-v11.2.14.js",
      "waffle-v11.2.17.js",
      "waffle-v11.2.18.js",
      "waffle-v11.2.19.js",
      "care-intake-status.js",
      "care-arrival-ready.js",
      "care-roster-focus.js",
      "care-departure-message.js",
      "waffle-responsive-layout.js",
      "waffle-sitter-navigation.js",
      "desktop-home-sidebar.js",
      "desktop-home-layout.js",
      "quick-add-touch-scroll.js"
  ];
  // This Care-only action does not add a script request to Today or Calendar.
  if (document.body?.dataset?.wafflePage === 'directory') RUNTIME.push('care-sitter-summary.js', 'care-routine-log.js', 'care-profile-segments.js');
  const isCalendarPage = document.body?.dataset?.wafflePage === 'calendar';
  if (isCalendarPage) RUNTIME.splice(RUNTIME.indexOf('waffle-app.js') + 1, 0, 'care-schedule.js');
  RUNTIME.push('sitter-planning.js', 'palz-icons.js', 'palz-sales.js');
  if (!isCalendarPage) RUNTIME.push('care-schedule.js');
  RUNTIME.push('palz-owner-tools.js');
  const maintenanceUrl = new URL('maintenance.html', window.location.href);
  let buildBanner = null;
  let firstPaintSettled = false;
  let firstPaintObserver = null;
  let firstPaintTimer = 0;

  window.WAFFLE_BUILD = BUILD;
  window.WAFFLE_RUNTIME_BOOTSTRAP = Object.freeze({
    build: BUILD,
    phase: 'phase-4-sitter-workflow-expansion',
    runtime: RUNTIME.slice()
  });

  function tagged(file) {
    return file + '?build=' + encodeURIComponent(BUILD) + '&rev=' + encodeURIComponent(ASSET_REVISION);
  }

  function isMobileViewport() {
    try { return !!window.matchMedia && window.matchMedia('(max-width: 820px)').matches; }
    catch (_) { return false; }
  }

  function mobileShellReady() {
    if (!isMobileViewport()) return true;
    if (!document.body) return false;

    const bottomNav = document.getElementById('wh75MobileBottomNav');
    const menuButton = document.getElementById('wh75MenuButton');
    const topbar = document.getElementById('wh75MobileTopbar');
    if (!bottomNav || !menuButton || !topbar?.contains(menuButton) ||
        !topbar.querySelector('[data-wh-sitter-calendar-notifications]')) return false;

    const page = String(window.WAFFLE_PAGE || document.body.dataset?.wafflePage || '');
    if (page === 'directory' && !window.WAFFLE_CARE_CANONICAL) return false;
    if (page === 'calendar') {
      const view = String(document.body.dataset?.wh75MobileView || '');
      if (!view) return false;
      if (view === 'calendar' && document.documentElement.dataset.wh65CalendarReady !== 'true') return false;
    }

    return true;
  }

  function revealCanonicalUi(reason) {
    if (firstPaintSettled) return;
    firstPaintSettled = true;
    if (firstPaintObserver) firstPaintObserver.disconnect();
    if (firstPaintTimer) clearTimeout(firstPaintTimer);

    const reveal = () => {
      document.documentElement.setAttribute('data-waffle-ui-ready', 'true');
      document.documentElement.setAttribute('data-waffle-ui-ready-reason', reason || 'canonical-shell');
      try {
        window.dispatchEvent(new CustomEvent('waffle:first-paint-ready', {
          detail: { reason: reason || 'canonical-shell', build: BUILD }
        }));
      } catch (_) {}
    };

    requestAnimationFrame(() => requestAnimationFrame(reveal));
  }

  function checkFirstPaintReady() {
    if (firstPaintSettled) return;
    if (mobileShellReady()) revealCanonicalUi('canonical-shell');
  }

  function startFirstPaintGate() {
    if (!isMobileViewport()) {
      revealCanonicalUi('desktop');
      return;
    }

    document.documentElement.removeAttribute('data-waffle-ui-ready');
    checkFirstPaintReady();
    if (firstPaintSettled) return;

    firstPaintObserver = new MutationObserver(checkFirstPaintReady);
    firstPaintObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-wh75-mobile-view', 'data-waffle-page', 'data-wh65-calendar-ready']
    });

    firstPaintTimer = window.setTimeout(() => {
      console.warn('Canonical mobile shell readiness timed out; releasing first-paint gate.');
      revealCanonicalUi('timeout-fallback');
    }, 6000);
  }

  function startMaintenanceGate() {
    if (/\/maintenance\.html$/i.test(window.location.pathname)) return;
    if (window.WAFFLE_MAINTENANCE_GATE) return;

    const style = document.createElement('style');
    style.id = 'waffleMaintenanceGateStyle';
    style.textContent = 'html[data-waffle-maintenance-check="pending"] body{pointer-events:none!important;user-select:none!important;}';
    (document.head || document.documentElement).appendChild(style);
    document.documentElement.setAttribute('data-waffle-maintenance-check', 'pending');

    let settled = false;
    let timer = 0;
    const callbackName = '__waffleBootstrapMaintenance' + Date.now() + Math.floor(Math.random() * 10000);
    const script = document.createElement('script');

    function clean() {
      if (timer) clearTimeout(timer);
      // Keep a harmless callback alive for the lifetime of this page. WebKit can
      // still execute a queued JSONP response after the script element has been
      // removed; deleting the callback here turns that benign late response into
      // an uncaught ReferenceError.
      window[callbackName] = () => {};
      script.remove();
    }

    function redirect(reason) {
      if (settled) return;
      settled = true;
      clean();
      const from = window.location.pathname + window.location.search + window.location.hash;
      maintenanceUrl.searchParams.set('from', from);
      if (reason) maintenanceUrl.searchParams.set('reason', reason);
      window.location.replace(maintenanceUrl.href);
    }

    function unlock(reason) {
      if (settled) return;
      settled = true;
      clean();
      document.documentElement.removeAttribute('data-waffle-maintenance-check');
      style.remove();
      if (reason) {
        document.documentElement.setAttribute('data-waffle-maintenance-warning', reason);
        console.warn('Waffle maintenance status could not be confirmed; allowing the app to load because only an explicit enabled=true response may enter maintenance mode.', reason);
        try {
          window.dispatchEvent(new CustomEvent('waffle:maintenance-status-warning', {
            detail: { reason, endpoint: ENDPOINT, failOpen: true }
          }));
        } catch (_) {}
      } else {
        document.documentElement.removeAttribute('data-waffle-maintenance-warning');
      }
      window.dispatchEvent(new CustomEvent('waffle:maintenance-clear', {
        detail: { reason: reason || 'confirmed-off', failOpen: !!reason }
      }));
    }

    window[callbackName] = status => {
      // Maintenance is entered only when the live endpoint explicitly confirms it.
      // A malformed/unavailable/slow status check must not strand an otherwise
      // healthy sitter dashboard on the maintenance page. Server-side mutation
      // guards remain authoritative while maintenance is genuinely enabled.
      if (status && status.result === 'success' && status.enabled === true) {
        return redirect('maintenance');
      }
      if (status && status.result === 'success' && status.enabled === false) {
        return unlock();
      }
      unlock('status-unconfirmed');
    };

    script.onerror = () => unlock('status-unavailable');
    script.src = ENDPOINT + '?action=maintenance_status&callback=' + encodeURIComponent(callbackName) + '&_=' + Date.now();
    (document.head || document.documentElement).appendChild(script);
    timer = setTimeout(() => unlock('status-timeout'), 6500);

    window.WAFFLE_MAINTENANCE_GATE = Object.freeze({
      version: BUILD,
      revision: ASSET_REVISION,
      endpoint: ENDPOINT,
      policy: 'redirect-only-on-explicit-enabled'
    });
  }

  function parserLoadRuntime() {
    const markup = RUNTIME.map(file =>
      '<script src="' + tagged(file) + '" data-waffle-runtime-build="' + BUILD + '"><\/script>'
    ).join('');
    document.write(markup);
  }

  async function dynamicLoadRuntime() {
    for (const file of RUNTIME) {
      if (Array.from(document.scripts).some(node => String(node.src || '').includes('/' + file))) continue;
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = tagged(file);
        script.async = false;
        script.dataset.waffleRuntimeBuild = BUILD;
        script.addEventListener('load', resolve, { once:true });
        script.addEventListener('error', () => reject(new Error('Could not load ' + file)), { once:true });
        document.head.appendChild(script);
      });
    }
  }

  function showBuildUpdate(remoteBuild) {
    if (buildBanner || !document.body) return;
    buildBanner = document.createElement('div');
    buildBanner.id = 'waffleBuildUpdate';
    buildBanner.setAttribute('role', 'status');
    buildBanner.style.cssText = [
      'position:fixed','left:50%','bottom:18px','z-index:2147483000','transform:translateX(-50%)',
      'display:flex','align-items:center','gap:10px','max-width:calc(100vw - 24px)','padding:10px 12px',
      'border:1px solid rgba(124,58,237,.35)','border-radius:14px','background:#172033','color:#fff',
      'box-shadow:0 12px 35px rgba(15,23,42,.32)','font:700 12px/1.35 system-ui,sans-serif'
    ].join(';');
    const copy = document.createElement('span');
    copy.textContent = 'A newer Waffle House is ready.';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Refresh';
    button.style.cssText = 'border:0;border-radius:9px;padding:7px 10px;background:#8b5cf6;color:#fff;font:800 11px system-ui;cursor:pointer';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const regs = await navigator.serviceWorker?.getRegistrations?.();
        await Promise.all((regs || []).map(reg => reg.update().catch(() => null)));
      } catch (_) {}
      const url = new URL(window.location.href);
      url.searchParams.set('__waffleBuild', String(remoteBuild || Date.now()));
      window.location.replace(url.href);
    });
    buildBanner.append(copy, button);
    document.body.appendChild(buildBanner);
  }

  let buildCheckPromise = null;
  let buildCheckHasRun = false;
  let documentWasHidden = document.visibilityState === 'hidden';

  function checkBuild() {
    if (buildCheckPromise) return buildCheckPromise;
    buildCheckHasRun = true;
    buildCheckPromise = (async () => {
      try {
        const response = await fetch('waffle-build.json?_=' + Date.now(), { cache:'no-store' });
        if (!response.ok) return;
        const manifest = await response.json();
        const remote = String(manifest && manifest.build || '').trim();
        if (remote && remote !== BUILD) showBuildUpdate(remote);
      } catch (_) {}
    })().finally(() => {
      buildCheckPromise = null;
    });
    return buildCheckPromise;
  }

  startMaintenanceGate();
  startFirstPaintGate();

  if (document.readyState === 'loading') {
    parserLoadRuntime();
    document.addEventListener('DOMContentLoaded', checkBuild, { once:true });
  } else {
    dynamicLoadRuntime()
      .then(checkFirstPaintReady)
      .catch(error => console.error('Waffle runtime bootstrap failed:', error));
    checkBuild();
  }

  window.addEventListener('waffle:care-canonical-ready', checkFirstPaintReady, { once:true });
  document.addEventListener('DOMContentLoaded', checkFirstPaintReady, { once:true });
  window.addEventListener('pageshow', event => {
    // The initial pageshow follows DOMContentLoaded, so checking again here
    // can leave a second fetch in flight while the next page is navigating.
    // A persisted pageshow is a real bfcache restore and needs a fresh check.
    if (event.persisted || !buildCheckHasRun) checkBuild();
    checkFirstPaintReady();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (documentWasHidden) checkBuild();
      checkFirstPaintReady();
    }
    documentWasHidden = document.visibilityState === 'hidden';
  });
  setInterval(() => {
    if (document.visibilityState !== 'hidden') checkBuild();
  }, 5 * 60 * 1000);
})();
