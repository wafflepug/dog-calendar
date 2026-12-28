const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { resolveLocalBackendAction } = require('../scripts/local-network-policy');

const FULLCALENDAR_BUNDLE = fs.readFileSync(path.join(__dirname, 'fixtures', 'fullcalendar.global.min.js'), 'utf8');

const PAGES = [
  ['index.html', 'calendar', 'Calendar / Today'],
  ['directory.html', 'directory', 'Care'],
  ['reminders.html', 'reminders', 'Organiser / Reminders'],
  ['audit.html', 'audit', 'Logs / Audit']
];

const LOCAL_BUILD = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/i.test(
  String(process.env.WAFFLE_BASE_URL || '')
);

test.beforeEach(async ({ page }) => {
  if (!LOCAL_BUILD) return;
  page.__waffleBuildProbe = createBuildProbe();
  const isBuildProbeRequest = request => /\/waffle-build\.json(?:\?|$)/i.test(request.url());
  page.on('request', request => {
    if (!isBuildProbeRequest(request)) return;
    const state = page.__waffleBuildProbe;
    state.seen = true;
    state.activity += 1;
    state.inFlight.add(request);
    state.resolveObserved();
  });
  const settleRequest = request => {
    if (!isBuildProbeRequest(request)) return;
    const state = page.__waffleBuildProbe;
    state.inFlight.delete(request);
    if (state.seen && state.inFlight.size === 0) state.resolveSettled();
  };
  page.on('requestfinished', settleRequest);
  page.on('requestfailed', settleRequest);
  await page.route(/^https:\/\/script\.google(?:usercontent)?\.com\//, route => {
    const url = new URL(route.request().url());
    const resolved = resolveLocalBackendAction({
      method: route.request().method(),
      url: route.request().url()
    });
    if (!resolved.policy.allowed) {
      return route.fulfill({ status: 403, contentType: 'text/plain', body: `Blocked local UI backend request: ${resolved.policy.reason}` });
    }
    if (resolved.action !== 'maintenance_status') return route.continue();

    const callback = String(url.searchParams.get('callback') || '');
    if (!/^[A-Za-z_$][\w$]*$/.test(callback)) {
      return route.fulfill({ status: 400, body: 'Invalid JSONP callback' });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `${callback}({"result":"success","enabled":false});`
    });
  });
  await page.route('**/cdn.jsdelivr.net/npm/fullcalendar@6.1.8/index.global.min.js', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: FULLCALENDAR_BUNDLE
  }));
  await page.route('**/cdn.jsdelivr.net/npm/fullcalendar@6.1.8/index.global.min.css', route => route.fulfill({
    status: 200, contentType: 'text/css', body: ''
  }));
  await page.route('**/waffle-build.json*', route => route.fulfill({
    status: 200, contentType: 'application/json', body: '{"build":""}'
  }));
});

function createBuildProbe() {
  let resolveObserved;
  let resolveSettled;
  return {
    seen: false,
    activity: 0,
    inFlight: new Set(),
    observed: new Promise(resolve => { resolveObserved = resolve; }),
    settled: new Promise(resolve => { resolveSettled = resolve; }),
    resolveObserved: () => resolveObserved(),
    resolveSettled: () => resolveSettled()
  };
}

async function awaitBuildProbe(page) {
  const state = page.__waffleBuildProbe;
  await Promise.race([
    state.observed,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Build manifest request was not observed for the current navigation.')), 5_000))
  ]);
  const deadline = Date.now() + 5_000;
  while (true) {
    await Promise.race([
      state.settled,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Build manifest request did not settle before navigation (in flight: ${state.inFlight.size}).`)), Math.max(1, deadline - Date.now())))
    ]);
    const activity = state.activity;
    // WebKit can deliver the fetch completion and the page lifecycle event on
    // adjacent turns. Keep the settled window long enough to cover that
    // handoff before the next canonical page navigation.
    await new Promise(resolve => setTimeout(resolve, 1000));
    if (state.inFlight.size === 0 && state.activity === activity) return;
    if (Date.now() >= deadline) throw new Error(`Build manifest request did not remain settled before navigation (in flight: ${state.inFlight.size}).`);
  }
}

function record(failures, condition, message) {
  if (!condition) failures.push(message);
}

function expectedLocalBackendError(message) {
  if (!LOCAL_BUILD) return false;
  const value = String(message || '');
  return /Apps Script returned an unknown error/i.test(value)
    || /Could not reach the Apps Script Web App/i.test(value)
    || /Failed to fetch/i.test(value) && /Apps Script/i.test(value);
}

function cleanErrors(errors) {
  return errors
    .filter(Boolean)
    .filter(error => !expectedLocalBackendError(error))
    .slice(0, 12);
}

function collectPageErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`${error.name || 'Error'}: ${error.message || String(error)}`));
  return errors;
}

async function gotoCanonical(page, path, expectedPage) {
  if (LOCAL_BUILD) {
    page.__waffleBuildProbe = createBuildProbe();
  }
  const separator = path.includes('?') ? '&' : '?';
  const response = await page.goto(`${path}${separator}uiRegression=${Date.now()}`, { waitUntil: 'domcontentloaded' });

  if (/maintenance\.html/i.test(page.url())) {
    test.skip(true, 'The tested build redirected to maintenance mode; placement assertions are intentionally skipped.');
  }

  if (!response || !response.ok()) {
    throw new Error(`Unable to load ${path}: HTTP ${response ? response.status() : 'no response'} at ${page.url()}.`);
  }

  try {
    await page.waitForFunction(
      pageName => Boolean(
        document.body
        && document.body.dataset.wafflePage === pageName
        && document.documentElement.dataset.waffleUiReady === 'true'
        && window.WAFFLE_UI_CANONICAL
        && window.WAFFLE_AI_CANONICAL
        && window.WAFFLE_SITTER_NAVIGATION
        && document.querySelector('.container')
      ),
      expectedPage,
      { timeout: 20_000 }
    );
  } catch (error) {
    const diagnostics = await page.evaluate(() => ({
      url: location.href,
      readyState: document.readyState,
      bodyPage: document.body?.dataset?.wafflePage || null,
      uiReady: document.documentElement.dataset.waffleUiReady || null,
      uiReadyReason: document.documentElement.dataset.waffleUiReadyReason || null,
      hasContainer: Boolean(document.querySelector('.container')),
      hasUiCanonical: Boolean(window.WAFFLE_UI_CANONICAL),
      hasAiCanonical: Boolean(window.WAFFLE_AI_CANONICAL),
      hasSitterNavigation: Boolean(window.WAFFLE_SITTER_NAVIGATION),
      bootstrapLoaded: Array.from(document.scripts).some(script => /waffle-bootstrap\.js/i.test(script.src)),
      loadedScripts: Array.from(document.scripts).map(script => script.src).filter(Boolean).slice(-12)
    }));
    throw new Error(`Canonical UI did not become ready for ${expectedPage}: ${JSON.stringify(diagnostics)}. ${error.message}`);
  }

  if (LOCAL_BUILD) {
    await awaitBuildProbe(page);
  }
  await page.waitForTimeout(250);
}

async function box(locator) {
  if (await locator.count() === 0) return null;
  if (!(await locator.isVisible())) return null;
  return locator.boundingBox();
}

function withinHorizontalViewport(rect, viewport, tolerance = 3) {
  return !!rect && rect.x >= -tolerance && rect.x + rect.width <= viewport.width + tolerance;
}

function withinViewport(rect, viewport, tolerance = 3) {
  return withinHorizontalViewport(rect, viewport, tolerance)
    && rect.y >= -tolerance
    && rect.y + rect.height <= viewport.height + tolerance;
}

async function horizontalOverflow(page) {
  return page.evaluate(() => ({
    html: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.body.clientWidth,
    htmlWidth: document.documentElement.scrollWidth,
    viewportWidth: document.documentElement.clientWidth
  }));
}

async function waitForDrawerOpenEndpoint(page, drawer) {
  await expect(drawer).toHaveClass(/is-open/);
  await page.waitForFunction(() => {
    const element = document.getElementById('wh75MobileDrawer');
    if (!element || !element.classList.contains('is-open')) return false;
    const rect = element.getBoundingClientRect();
    return Math.abs(rect.left) <= 4;
  }, null, { timeout: 12_000 });
}

test('canonical pages keep the primary UI inside the viewport', async ({ page }, testInfo) => {
  const failures = [];
  const errors = collectPageErrors(page);
  const viewport = page.viewportSize();
  const mobileShell = testInfo.project.metadata.mobileShell === true;

  for (const [path, expectedPage, label] of PAGES) {
    await gotoCanonical(page, path, expectedPage);

    const overflow = await horizontalOverflow(page);
    record(
      failures,
      overflow.html <= 4,
      `${label}: horizontal page overflow is ${overflow.html}px (document width ${overflow.htmlWidth}px vs viewport ${overflow.viewportWidth}px).`
    );

    const container = page.locator('.container').first();
    const containerBox = await box(container);
    record(failures, !!containerBox, `${label}: primary .container is not visible.`);
    if (containerBox) {
      record(
        failures,
        withinHorizontalViewport(containerBox, viewport, 4),
        `${label}: primary container is clipped horizontally (x=${containerBox.x.toFixed(1)}, width=${containerBox.width.toFixed(1)}, viewport=${viewport.width}).`
      );
    }

    const menu = page.locator('#wh75MenuButton');
    const nav = page.locator('#wh75MobileBottomNav');
    const sidebar = page.locator('#whSitterDesktopSidebar');
    const legacyTabs = page.locator('.app-tabs').first();

    if (mobileShell) {
      record(failures, await menu.isVisible(), `${label}: mobile menu button is not visible at ${viewport.width}x${viewport.height}.`);
      record(failures, await nav.isVisible(), `${label}: mobile bottom navigation is not visible at ${viewport.width}x${viewport.height}.`);
      record(failures, !(await sidebar.isVisible()), `${label}: desktop sidebar is incorrectly visible in the mobile layout.`);
      record(failures, !(await legacyTabs.isVisible()), `${label}: retired application tabs are incorrectly visible in the mobile layout.`);

      const menuBox = await box(menu);
      const navBox = await box(nav);
      if (menuBox) {
        record(failures, withinViewport(menuBox, viewport), `${label}: mobile menu button extends outside the viewport.`);
      }
      if (navBox) {
        record(failures, withinViewport(navBox, viewport, 4), `${label}: mobile bottom navigation extends outside the viewport.`);
      }
    } else {
      record(failures, !(await menu.isVisible()), `${label}: mobile menu button is incorrectly visible in desktop/tablet-landscape layout.`);
      record(failures, !(await nav.isVisible()), `${label}: mobile bottom navigation is incorrectly visible in desktop/tablet-landscape layout.`);
      record(failures, await sidebar.isVisible(), `${label}: canonical desktop sidebar is not visible.`);
      record(failures, !(await legacyTabs.isVisible()), `${label}: retired application tabs are visible beside the canonical desktop sidebar.`);

      const sidebarBox = await box(sidebar);
      if (sidebarBox) {
        record(failures, withinViewport(sidebarBox, viewport, 4), `${label}: desktop sidebar extends outside the viewport.`);
      }

      const activeSidebarItem = sidebar.locator('.wh-sitter-sidebar-item.is-active').first();
      record(failures, await activeSidebarItem.isVisible(), `${label}: desktop sidebar has no visible active route.`);
      const activeBox = await box(activeSidebarItem);
      if (activeBox) {
        record(failures, withinHorizontalViewport(activeBox, viewport, 4), `${label}: active desktop sidebar route is clipped horizontally.`);
      }
    }
  }

  for (const error of cleanErrors(errors)) failures.push(`Uncaught browser error: ${error}`);
  expect(failures, failures.join('\n')).toEqual([]);
});

test('desktop shell keeps header actions in the sidebar and appearance in Settings', async ({ page }, testInfo) => {
  test.skip(testInfo.project.metadata.mobileShell === true, 'Desktop shell test only applies above 820px.');

  await gotoCanonical(page, 'index.html', 'calendar');
  const tools = page.locator('#whSitterDesktopTools');
  const notification = tools.locator('#waffleNotificationButton');
  const search = tools.locator('[data-v1118-search-open]');

  await expect(notification).toBeVisible();
  await expect(search).toBeVisible();
  await expect(page.locator('.calendar-header-branding')).toBeHidden();
  await expect(page.locator('#waffleConnectionStatus')).toBeHidden();

  await page.locator('[data-wh-sitter-settings]').click();
  await expect(page.locator('#wh75SettingsPanel')).toHaveClass(/is-open/);
  await expect(page.locator('#wh75SettingsPanel .wh75-mode-grid')).toBeVisible();
  await expect(page.locator('#wh75SettingsPanel .wh75-mode-btn')).toHaveCount(2);
});

test('responsive brand uses shared Palz Stay artwork with desktop workspace context', async ({ page }, testInfo) => {
  await gotoCanonical(page, 'index.html?view=today', 'calendar');
  const mobileShell = testInfo.project.metadata.mobileShell === true;
  const palzStay = page.locator('#whPalzStayMobileBrand');
  const date = page.locator('#v10TodayDateLabel');
  const desktopBrand = page.locator('#whSitterDesktopSidebar .wh-sitter-sidebar-brand');

  if (mobileShell) {
    await expect(palzStay).toBeVisible();
    await expect(date).toBeHidden();
    await expect(page.locator('#whPalzStayMobileBrand .wh-palz-word')).toHaveCSS('background-color', /.+/);
    const menuBox = await box(page.locator('#wh75MenuButton'));
    const brandBox = await box(palzStay);
    expect(menuBox && brandBox && menuBox.x + menuBox.width <= brandBox.x).toBeTruthy();
    expect(await page.locator('.v10-ops-heading').evaluate(node => getComputedStyle(node, '::before').content)).toBe('none');
    expect(await page.locator('.v10-ops-heading').evaluate(node => getComputedStyle(node, '::after').content)).toBe('none');
    expect(await page.locator('.v10-ops-heading').evaluate(node => getComputedStyle(node).boxShadow)).not.toContain('inset');
    for (const sectionTitle of ['whHomeGuestsTitle', 'whHomeArrivalsTitle']) {
      const section = page.locator(`section[aria-labelledby="${sectionTitle}"]`);
      await expect(section.locator('.v10-card-kicker')).toBeHidden();
      const row = section.locator('.wh-home-guest-row');
      await expect(row).toHaveAttribute('data-home-state', /^(populated|empty|loading|error)$/);
      // Read state and visibility together: a photo can settle between separate awaits.
      await expect.poll(() => section.evaluate(node => {
        const row = node.querySelector('.wh-home-guest-row'), status = node.querySelector('.wh-home-muted');
        const shouldShow = row.dataset.homeState !== 'populated' || row.dataset.homePhotoError === 'true';
        const style = getComputedStyle(status), rect = status.getBoundingClientRect();
        const shown = style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        return shown === shouldShow;
      })).toBe(true);
      await expect(section.locator('.wh-home-shortcuts')).toBeHidden();
      await expect(section.locator('h2')).toBeVisible();
      await expect(section.locator('.wh-home-guest-row')).not.toHaveCSS('display', 'none');
    }
    const potentials = page.locator('section[aria-labelledby="whHomePotentialsTitle"]');
    await expect(potentials.locator('.v10-card-kicker')).toBeHidden();
    await expect(potentials.locator('#whHomeAddPotentialBtn')).toBeHidden();
    const potentialRow = potentials.locator('#whHomePotentials');
    await expect(potentialRow).toHaveAttribute('data-home-state', /^(populated|empty|loading|error)$/);
    if (await potentialRow.getAttribute('data-home-state') === 'populated') await expect(potentials.locator('#whHomePotentialsStatus')).toBeHidden();
    else await expect(potentials.locator('#whHomePotentialsStatus')).toBeVisible();
    await expect(potentials.locator('.wh-home-shortcuts')).toBeHidden();
    await expect(page.locator('.v10-capacity-card h2')).toHaveText('Capacity Tracker');
    await expect(page.locator('.v108-meet-card h2')).toHaveText('Meet & Greet Tracker');
    await expect(page.locator('.v10-capacity-card .v10-card-kicker')).toHaveCount(0);
    await expect(page.locator('.v108-meet-card .v10-card-kicker')).toHaveCount(0);
    await expect(page.locator('#v1083OutlookPopover')).toBeHidden();
    const tileHeadings = page.locator('.wh-home-guests .wh-home-section-heading h2, .v108-outlook-wrap > .v10-ops-card > .v10-card-heading h2');
    const headingStyles = await tileHeadings.evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing].join('|');
    }));
    expect(new Set(headingStyles).size).toBe(1);
    const capacityBox = await box(page.locator('.v10-capacity-card'));
    const meetBox = await box(page.locator('.v108-meet-card'));
    expect(capacityBox && meetBox && meetBox.y >= capacityBox.y + capacityBox.height + 10).toBeTruthy();

    for (const [path, expectedPage] of [['index.html?view=calendar', 'calendar'], ['directory.html', 'directory']]) {
      await gotoCanonical(page, path, expectedPage);
      const shellBrand = page.locator('#whPalzStayMobileShellBrand');
      await expect(shellBrand).toBeVisible();
      const shellMenuBox = await box(page.locator('#wh75MenuButton'));
      const shellBrandBox = await box(shellBrand);
      expect(shellMenuBox && shellBrandBox && shellMenuBox.x + shellMenuBox.width <= shellBrandBox.x).toBeTruthy();
      if (expectedPage === 'directory') {
        await expect(page.locator('.calendar-header-branding #waffleNotificationButton')).toBeHidden();
        await expect(page.locator('.calendar-header-branding [data-v1118-search-open]')).toBeHidden();
        await page.locator('#wh75MenuButton').click();
        await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
      }
    }
  } else {
    await expect(palzStay).toBeHidden();
    await expect(desktopBrand.locator('small')).toHaveText('Waffle House');
    const desktopLogo = desktopBrand.getByRole('img', { name:'Palz Stay' });
    await expect(desktopLogo).toBeVisible();
    const brandBox = await box(desktopLogo);
    const sidebarBox = await box(page.locator('#whSitterDesktopSidebar'));
    expect(brandBox && sidebarBox && brandBox.x >= sidebarBox.x && brandBox.x + brandBox.width <= sidebarBox.x + sidebarBox.width).toBeTruthy();
  }
});

test('mobile shell navigation, drawer and Add sheet are placed without clipping or overlap', async ({ page }, testInfo) => {
  const mobileShell = testInfo.project.metadata.mobileShell === true;
  test.skip(!mobileShell, 'Mobile-shell placement test only applies at widths <= 820px.');

  const failures = [];
  const errors = collectPageErrors(page);
  const viewport = page.viewportSize();
  await gotoCanonical(page, 'index.html', 'calendar');

  const nav = page.locator('#wh75MobileBottomNav');
  const navBox = await box(nav);
  record(failures, !!navBox, 'Bottom navigation is missing or hidden.');
  if (navBox) record(failures, withinViewport(navBox, viewport, 4), 'Bottom navigation is clipped by the viewport.');

  const items = nav.locator('.wh75-bottom-item');
  const itemCount = await items.count();
  record(failures, itemCount === 5, `Bottom navigation should contain 5 items but contains ${itemCount}.`);

  const itemBoxes = [];
  for (let i = 0; i < itemCount; i += 1) {
    const item = items.nth(i);
    const itemBox = await box(item);
    if (!itemBox) {
      failures.push(`Bottom navigation item ${i + 1} is not visible.`);
      continue;
    }
    itemBoxes.push(itemBox);
    if (navBox) {
      record(
        failures,
        itemBox.x >= navBox.x - 2 && itemBox.x + itemBox.width <= navBox.x + navBox.width + 2,
        `Bottom navigation item ${i + 1} extends outside its navigation container.`
      );
    }
  }
  for (let i = 1; i < itemBoxes.length; i += 1) {
    const previous = itemBoxes[i - 1];
    const current = itemBoxes[i];
    record(
      failures,
      current.x >= previous.x + previous.width - 2,
      `Bottom navigation items ${i} and ${i + 1} overlap horizontally.`
    );
  }

  const menu = page.locator('#wh75MenuButton');
  await menu.click();
  const drawer = page.locator('#wh75MobileDrawer');
  await waitForDrawerOpenEndpoint(page, drawer);
  const drawerBox = await box(drawer);
  record(failures, !!drawerBox, 'Mobile drawer did not become visible after tapping the menu button.');
  if (drawerBox) {
    record(
      failures,
      withinViewport(drawerBox, viewport, 4),
      `Open mobile drawer extends outside the viewport (x=${drawerBox.x.toFixed(1)}, y=${drawerBox.y.toFixed(1)}, width=${drawerBox.width.toFixed(1)}, height=${drawerBox.height.toFixed(1)}, viewport=${viewport.width}x${viewport.height}).`
    );
  }

  const closeDrawer = drawer.locator('.wh75-drawer-close');
  if (await closeDrawer.count()) await closeDrawer.click();

  const addButton = nav.locator('[data-wh78-quick-add], [data-wh75-quick-add]').first();
  record(failures, await addButton.count() > 0, 'Add button is missing from the mobile bottom navigation.');
  if (await addButton.count()) {
    await addButton.click();
    await page.waitForTimeout(200);
    const sheet = page.locator('#v10QuickAddSheet');
    record(failures, await sheet.isVisible(), 'Quick Add sheet did not become visible after tapping Add.');
    const sheetBox = await box(sheet);
    if (sheetBox) {
      record(failures, withinHorizontalViewport(sheetBox, viewport, 4), 'Quick Add sheet is clipped horizontally.');
    }
  }

  for (const error of cleanErrors(errors)) failures.push(`Uncaught browser error: ${error}`);
  expect(failures, failures.join('\n')).toEqual([]);
});

test('New Boarding action remains reachable above fixed mobile navigation', async ({ page }, testInfo) => {
  const mobileShell = testInfo.project.metadata.mobileShell === true;
  test.skip(!mobileShell, 'New Boarding mobile clearance test only applies at widths <= 820px.');

  const failures = [];
  const errors = collectPageErrors(page);
  const viewport = page.viewportSize();
  await gotoCanonical(page, 'index.html?action=boarding', 'calendar');

  const modal = page.locator('#v108BoardingModal');
  await expect(modal).toBeVisible({ timeout: 12_000 });
  const modalBox = await box(modal);
  record(failures, !!modalBox, 'New Boarding modal is not visible.');
  if (modalBox) {
    record(failures, withinHorizontalViewport(modalBox, viewport, 4), 'New Boarding modal extends outside the viewport horizontally.');
  }

  const panel = modal.locator(':scope > .v108-modal-card');
  const panelBox = await box(panel);
  record(failures, !!panelBox, 'New Boarding modal card is not visible.');
  if (panelBox) {
    record(failures, withinHorizontalViewport(panelBox, viewport, 4), 'New Boarding modal card is clipped horizontally.');
  }

  const spacer = panel.locator(':scope > [data-quick-add-scroll-spacer]');
  record(failures, await spacer.count() === 1, 'New Boarding modal does not contain the required post-action scroll spacer.');
  if (await spacer.count()) {
    const spacerHeight = await spacer.evaluate(el => el.getBoundingClientRect().height);
    record(failures, spacerHeight >= 180, `New Boarding scroll spacer is ${spacerHeight}px; expected at least 180px.`);
  }

  const scrollMetrics = await modal.evaluate(el => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
  if (scrollMetrics.scrollHeight > scrollMetrics.clientHeight) {
    await modal.evaluate(el => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
    await page.waitForTimeout(120);
  }

  const submit = modal.locator('[data-v108-save-board]');
  record(failures, await submit.isVisible(), 'Create Booking button is not visible at the dialog endpoint.');
  const submitBox = await box(submit);
  const navBox = await box(page.locator('#wh75MobileBottomNav'));

  if (submitBox) {
    record(failures, withinHorizontalViewport(submitBox, viewport, 4), 'Create Booking button is clipped horizontally.');
    record(failures, submitBox.y >= -2, 'Create Booking button is above the visible viewport.');
    record(failures, submitBox.y + submitBox.height <= viewport.height + 2, 'Create Booking button remains below the visible viewport at the dialog endpoint.');
  }
  if (submitBox && navBox) {
    record(
      failures,
      submitBox.y + submitBox.height <= navBox.y - 2,
      `Create Booking button overlaps fixed bottom navigation (button bottom=${(submitBox.y + submitBox.height).toFixed(1)}, nav top=${navBox.y.toFixed(1)}).`
    );
  }

  for (const error of cleanErrors(errors)) failures.push(`Uncaught browser error: ${error}`);
  expect(failures, failures.join('\n')).toEqual([]);
});

test('runtime dialog families keep their title and actions clear of mobile navigation', async ({ page }, testInfo) => {
  const mobileShell = testInfo.project.metadata.mobileShell === true;
  test.skip(!mobileShell, 'Mobile dialog clearance test only applies at widths <= 820px.');

  await gotoCanonical(page, 'index.html?action=boarding', 'calendar');
  const viewport = page.viewportSize();
  const nav = page.locator('#wh75MobileBottomNav');
  const boarding = page.locator('#v108BoardingModal');
  await expect(boarding).toBeVisible({ timeout: 12_000 });
  const boardingPanel = boarding.locator(':scope > .v108-modal-card');
  await expect(boardingPanel).toBeVisible();

  const boardingBox = await box(boarding);
  const navBox = await box(nav);
  expect(boardingBox, 'New Boarding overlay has no visible box.').toBeTruthy();
  expect(navBox, 'Mobile navigation has no visible box.').toBeTruthy();
  if (boardingBox) {
    expect(boardingBox.x).toBeGreaterThanOrEqual(-2);
    expect(boardingBox.x + boardingBox.width).toBeLessThanOrEqual(viewport.width + 2);
  }
  expect(await boarding.evaluate(element => Number(getComputedStyle(element).zIndex))).toBeGreaterThan(
    await nav.evaluate(element => Number(getComputedStyle(element).zIndex))
  );

  // Exercise the dynamically-created Quick Add sheet from waffle-app.js too.
  await boarding.locator('[data-v108-close]').first().click();
  await page.locator('#wh75MobileBottomNav [data-wh78-quick-add], #wh75MobileBottomNav [data-wh75-quick-add]').first().click();
  const quickAdd = page.locator('#v10QuickAddSheet');
  await expect(quickAdd).toBeVisible({ timeout: 12_000 });
  const quickPanel = quickAdd.locator('.v10-quick-add-panel');
  const quickBox = await box(quickAdd);
  const quickPanelBox = await box(quickPanel);
  const visualViewport = await page.evaluate(() => ({
    top: window.visualViewport?.offsetTop || 0,
    height: window.visualViewport?.height || window.innerHeight
  }));
  expect(quickBox, 'Quick Add overlay has no visible box.').toBeTruthy();
  expect(quickPanelBox, 'Quick Add panel has no visible box.').toBeTruthy();
  if (quickBox) {
    expect(quickBox.x).toBeGreaterThanOrEqual(-2);
    expect(quickBox.x + quickBox.width).toBeLessThanOrEqual(viewport.width + 2);
  }
  if (quickPanelBox) {
    expect(quickPanelBox.y).toBeGreaterThanOrEqual(visualViewport.top - 2);
    expect(quickPanelBox.y + quickPanelBox.height).toBeLessThanOrEqual(visualViewport.top + visualViewport.height + 2);
  }
  await expect(quickPanel.locator('[data-v10-quick-action="visit-plan"]')).toBeVisible();
  await expect(quickPanel.locator('[data-v10-quick-action="reminder"]')).toHaveCount(0);
  expect(await quickAdd.evaluate(element => Number(getComputedStyle(element).zIndex))).toBeGreaterThan(
    await nav.evaluate(element => Number(getComputedStyle(element).zIndex))
  );

  // Exercise a full-height runtime prompt outside the Quick Add family.
  await quickAdd.locator('button[data-v10-quick-close]').click();
  await page.waitForFunction(() => !!window.WAFFLE_PHASE4_CORE?.open, null, { timeout: 12_000 });
  await page.evaluate(() => window.WAFFLE_PHASE4_CORE.open('booking'));
  const toolsModal = page.locator('#p4Modal');
  const toolsCard = toolsModal.locator('.p4-card');
  await expect(toolsModal).toBeVisible();
  await expect(toolsCard.getByRole('heading', { name: /Sitter Tools/ })).toBeVisible();
  await expect(toolsCard.locator('[data-p4-tab="insights"]')).toBeVisible();
  const toolsBox = await box(toolsCard);
  expect(toolsBox, 'Sitter Tools panel has no visible box.').toBeTruthy();
  if (toolsBox) {
    expect(toolsBox.y).toBeGreaterThanOrEqual(visualViewport.top - 2);
    expect(toolsBox.y + toolsBox.height).toBeLessThanOrEqual(visualViewport.top + visualViewport.height + 2);
  }
  expect(await toolsModal.evaluate(element => Number(getComputedStyle(element).zIndex))).toBeGreaterThan(
    await nav.evaluate(element => Number(getComputedStyle(element).zIndex))
  );
});
