/* Isolated browser contract: executes the actual canonical selector and Home
   component against explicit fixtures. Never contacts production or writes stays. */
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const ui = read('waffle-ui.js').split('/* ---- source: waffle-v11.1.75.js ---- */')[0];
const app = read('waffle-app.js');
const source = read('waffle-v11.1.js');
const selector = source.slice(source.indexOf('function v111CurrentDogEvents('), source.indexOf('function v111EnsureQuickPhotoModal()'));
const operations = read('waffle-v11.0.js');
// Load the complete operations module so its identity indexes and cache state
// have the same lifetime as production rather than manually seeding internals.
const identity = operations;
const sections = read('index.html').match(/<section class="wh-home-guests"[\s\S]*?<\/section>/g);
const html = sections[0];
const css = read('waffle-runtime.css').split('/* Sitter Home:')[1];
const today = '2026-09-08';
test('checked-out timestamp keeps the shortened calendar date when fresh data omits early-checkout fields', async ({ page }) => {
  await page.setContent('<body></body>');
  await page.evaluate(() => {
    window.WAFFLE_PAGE = 'calendar';
    window.renderV10OperationsHome = () => {};
    window.applyGuestDirectoryResponse = () => {};
    window.v10EventRawDates = event => ({ start:event.extendedProps.rawStartDate, end:event.extendedProps.rawEndDate });
    window.globalCalendar = { getEvents: () => [] };
  });
  await page.addScriptTag({ content: read('waffle-v11.0.js') });
  const result = await page.evaluate(() => {
    v110IndexOperations([{
      stayKey:'coco|2026-09-10|2026-09-20', status:'checked_out',
      checkedOutAt:'2026-09-14T01:30:00.000Z'
    }]);
    window.checkoutFixtureEvent = {
      title:'Coco',
      extendedProps: { dogName:'Coco', rawStartDate:'2026-09-10', rawEndDate:'2026-09-20' }
    };
    v110ApplyEffectiveCheckoutDates([checkoutFixtureEvent]);
    return {
      displayEnd:checkoutFixtureEvent.end,
      rawEndDate:checkoutFixtureEvent.extendedProps.rawEndDate,
      bookedEndDate:checkoutFixtureEvent.extendedProps.bookedEndDate,
      effectiveCheckoutDate:checkoutFixtureEvent.extendedProps.effectiveCheckoutDate
    };
  });
  expect(result).toEqual({
    displayEnd:'2026-09-15', rawEndDate:'2026-09-20', bookedEndDate:'2026-09-20', effectiveCheckoutDate:'2026-09-14'
  });
});
test('custom month renderer prefers effective checkout over the original booking end', async ({ page }) => {
  const calendarSource = read('calendar.js');
  const start = calendarSource.indexOf('function eventDates(event)');
  const end = calendarSource.indexOf('function formatTime(value)', start);
  const eventDatesSource = calendarSource.slice(start, end).trim().replace(/^function eventDates/, 'function');
  await page.evaluate(sourceText => {
    window.isoDate = value => String(value || '').slice(0, 10);
    window.shiftIso = value => value;
    window.rendererEventDates = (0, eval)(`(${sourceText})`);
  }, eventDatesSource);
  const dates = await page.evaluate(() => rendererEventDates({
    extendedProps: {
      rawStartDate:'2026-09-05',
      rawEndDate:'2026-09-20',
      effectiveCheckoutDate:'2026-09-14'
    }
  }));
  expect(dates).toEqual({ start:'2026-09-05', end:'2026-09-14' });
});
test('mobile header settles without a self-triggering DOM loop and repairs reordered actions', async ({ page }) => {
  test.skip(page.viewportSize().width > 820, 'Mobile header only');
  await page.route('https://home.test/**', route => route.fulfill({ body: '' }));
  await page.setContent('<base href="https://home.test/"><body data-waffle-page="calendar"><button>Notifications</button><button>Search</button><span id="waffleConnectionStatus">Live</span></body>');
  const header = read('waffle-ui.js').split('/* ---- source: waffle-v11.1.80.js ---- */')[1].split('/* ---- source: waffle-v11.1.89.js ---- */')[0];
  await page.addScriptTag({ content: header });
  await expect(page.locator('#wh80MobileHeaderRail > *')).toHaveCount(3);
  const mutations = await page.evaluate(async () => {
    const rail = document.getElementById('wh80MobileHeaderRail');
    let count = 0;
    const observer = new MutationObserver(records => { count += records.length; });
    observer.observe(rail, { childList: true });
    await new Promise(resolve => setTimeout(resolve, 400));
    observer.disconnect();
    return count;
  });
  expect(mutations).toBe(0);
  await page.evaluate(() => {
    const rail = document.getElementById('wh80MobileHeaderRail');
    rail.prepend(rail.lastElementChild);
  });
  await expect.poll(() => page.locator('#wh80MobileHeaderRail > *').evaluateAll(nodes => nodes.map(node => node.dataset.wh80Role))).toEqual(['notification', 'search', 'status']);
});
function event(name, start = '2026-09-01', end = '2026-09-10', props = {}) {
  return { title: name, extendedProps: { dogName: name, rawStartDate: start, rawEndDate: end, ...props } };
}
const guests = [event('Coco'), event('Leo - Maltese Cross'), event('Ralph', '2026-09-01', today), event('Waffle')];
async function setup(page, options = {}) {
  await page.route('https://drive.google.com/**', route => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><rect width="180" height="180" fill="#987"/></svg>' }));
  await page.route('http://home.test/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/photo.svg') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#987"/></svg>' });
    if (url.pathname === '/broken.jpg') return route.fulfill({ status: 404, body: '' });
    if (url.pathname === '/directory.html') return route.fulfill({ body: '<h1>Care destination</h1>' });
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><style>body{font-family:system-ui;margin:20px;--v10-card:#fff;--v10-border:#ddd;--wh75-text:#172033;--wh75-muted:#526174;}@media(prefers-color-scheme:dark){body{background:#111827;--v10-card:#192236;--v10-border:#38435a;--wh75-text:#edf2ff;--wh75-muted:#b9c5db;--wh75-accent-ink:#d9c9ff;--wh75-accent-soft:#36254e;}}/* Sitter Home:${css}</style></head><body>${options.includeArrivals ? sections.join('') : html}</body></html>` });
  });
  await page.goto('http://home.test/');
  await page.evaluate(({ events, loaded, failure, localToday, operations, fallback, progressive, cachedPhoto }) => {
    window.fixtureEvents = events;
    window.fixtureFailure = failure;
    window.fixtureCalls = [];
    window.globalCalendar = { getEvents: () => window.fixtureEvents };
    window.v110LatestCalendarEvents = [];
    window.v110OperationsMap = operations || {};
    window.WAFFLE_PAGE = 'home';
    window.renderV10OperationsHome = () => {};
    window.applyGuestDirectoryResponse = () => {};
    window.getLocalTodayDateString = () => localToday;
    window.v10EventRawDates = e => ({ start: e.extendedProps.rawStartDate, end: e.extendedProps.rawEndDate });
    if (cachedPhoto) window.getWaffleCachedResponse = async key => cachedPhoto.key === key ? { payload: cachedPhoto } : null;
    window.queryAppsScript = async payload => {
      window.fixtureCalls.push(payload);
      if (cachedPhoto && payload.action === 'get_belongings') {
        return new Promise(resolve => {
          window.releaseFreshPortrait = () => resolve({ records: payload.stayKeys.map(stayKey => ({
            stayKey, dogPhoto: { url: 'http://home.test/photo.svg' }
          })) });
        });
      }
      if (window.fixtureFailure) throw new Error('fixture unavailable');
      if (progressive && payload.action === 'get_guest_profile') {
        return await new Promise(resolve => {
          window.releaseDelayedHomePhoto = () => resolve({ record: { dogPhotoGallery: [{ url: 'http://home.test/photo.svg' }] } });
        });
      }
      if (payload.action === 'get_guest_profile') return { record: fallback && payload.stayKey.startsWith('gallery|') ? { dogPhotoGallery: [{url:'http://home.test/photo.svg'}] } : {} };
      if (payload.action === 'get_dog_master_profile') return { record: fallback && ['Master','Broken'].includes(payload.dogName) ? { primaryPhoto:{url:payload.dogName === 'Broken' ? 'http://home.test/broken.jpg' : 'http://home.test/photo.svg'} } : {} };
      return { records: payload.stayKeys.map((stayKey, i) => ({ stayKey, dogPhoto: progressive && i === 0 ? { previewUrl: 'https://drive.google.com/thumbnail?id=fixture-photo&sz=w1600' } : fallback ? null : i === 0 ? { previewUrl: 'http://home.test/photo.svg' } : i === 2 ? { previewUrl: 'http://home.test/broken.jpg' } : null })) };
    };
    if (loaded) localStorage.setItem('boardingDataCache', 'fixture');
  }, { events: options.events || guests, loaded: options.loaded !== false, failure: !!options.failure, localToday: options.today || today, operations: options.operations, fallback: !!options.fallback, progressive: !!options.progressive, cachedPhoto: options.cachedPhoto });
  await page.addScriptTag({ content: identity + '\n' + selector });
  await page.evaluate(records => v110IndexOperations(Object.entries(records || {}).map(([stayKey, record]) => ({ stayKey, ...record }))), options.operations);
  if (options.checkedOut) await page.evaluate(key => { v110OperationsMap[key] = { status: 'checked_out' }; }, options.checkedOut);
  await page.addScriptTag({ content: ui });
}

test('care rounds reuse only the portrait for the requested stay and pet', async ({page}) => {
  await setup(page, {events:[]});
  const portraits = await page.evaluate(async () => {
    const first = {stayKey:'milo|first',dogName:'Milo',stayId:'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',dogId:'bbbbbbbb-bbbb-4bbb-8bbb-000000000001'};
    const second = {...first,stayKey:'milo|second',stayId:'aaaaaaaa-aaaa-4aaa-8aaa-000000000002',dogId:'bbbbbbbb-bbbb-4bbb-8bbb-000000000002'};
    const calls = [];
    const photo = dog => ({url:'https://home.test/'+dog.dogId+'.jpg'});
    window.queryAppsScript = async payload => {
      calls.push(payload.action);
      if (payload.action === 'get_belongings') return {records:[{...first,stayKey:payload.stayKeys[0],dogPhoto:photo(first)}]};
      if (payload.action === 'get_guest_profile') return {record:{identity:first,dogPhoto:photo(first)}};
      return {record:{dogId:second.dogId,primaryPhoto:photo(second)}};
    };
    const seen = [];
    const display = url => { if (url) seen.push(url); };
    for (const pet of [first,second,second]) await window.WAFFLE_HOME_GUESTS.loadStayPortrait(pet,display);
    return {seen,calls,first:photo(first).url,second:photo(second).url};
  });
  expect(portraits.seen).toEqual([portraits.first,portraits.second,portraits.second]);
  expect(portraits.calls).toEqual(['get_belongings','get_belongings','get_guest_profile','get_dog_master_profile']);
});

test('Home requests 180px thumbnails and paints available photos before a delayed fallback settles', async ({ page }) => {
  const requests = [];
  page.on('request', request => { if (request.url().includes('drive.google.com/thumbnail')) requests.push(request.url()); });
  await setup(page, { progressive: true, events: [event('Available'), event('Delayed')] });
  const available = page.locator('[data-home-stay^="available|"] img');
  await expect(available).toHaveAttribute('src', /drive\.google\.com\/thumbnail\?id=fixture-photo&sz=w180/);
  await expect(available).toHaveAttribute('loading', 'eager');
  await expect(available).toHaveAttribute('decoding', 'async');
  await expect.poll(() => requests).toContain('https://drive.google.com/thumbnail?id=fixture-photo&sz=w180');
  expect(await page.evaluate(() => typeof window.releaseDelayedHomePhoto)).toBe('function');
  await expect(page.locator('[data-home-stay^="delayed|"] img')).toHaveCount(0);
  await page.evaluate(() => window.releaseDelayedHomePhoto());
  await expect(page.locator('[data-home-stay^="delayed|"] img')).toHaveAttribute('src', 'http://home.test/photo.svg');
});

test('Home restores a portrait for the exact stay while fresh photos are still loading', async ({ page }) => {
  const stayId = '11111111-1111-4111-8111-111111111111';
  const dogId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const cachedPhoto = { key: `home:portrait:${stayId}:${dogId}`, url: 'https://drive.google.com/thumbnail?id=cached&sz=w180' };
  await setup(page, { events: [event('Coco', '2026-09-01', '2026-09-10', { stayId, dogId }),
    event('Coco', '2026-09-02', '2026-09-10', { stayId:'22222222-2222-4222-8222-222222222222', dogId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })], cachedPhoto });
  const portrait = page.locator(`[data-home-stay-id="${stayId}"] img`);
  await expect(portrait).toHaveAttribute('src', cachedPhoto.url);
  await expect(page.locator('.wh-home-portrait img')).toHaveCount(1);
  await page.evaluate(() => window.releaseFreshPortrait());
  await expect(portrait).toHaveAttribute('src', 'http://home.test/photo.svg');
  await expect(page.locator('.wh-home-portrait img')).toHaveCount(2);
});

test('Potential Home photos use the same bounded Google thumbnail request and lazy decoding', async ({ page }) => {
  const helper = app.slice(app.indexOf('function v10HomeThumbnailUrl'), app.indexOf('function renderV10PotentialPipeline'));
  await page.setContent('<!doctype html><title>Potential thumbnail contract</title>');
  await page.addScriptTag({ content: helper });
  expect(await page.evaluate(() => [
    v10HomeThumbnailUrl('https://drive.google.com/thumbnail?id=potential-photo&sz=w1600'),
    v10HomeThumbnailUrl('https://lh3.googleusercontent.com/d/potential-photo=w1600')
  ])).toEqual([
    'https://drive.google.com/thumbnail?id=potential-photo&sz=w180',
    'https://lh3.googleusercontent.com/d/potential-photo=w180'
  ]);
  const potentialRenderer = app.slice(app.indexOf('function renderV10PotentialPipeline'), app.indexOf('function findV10PotentialEvent'));
  expect(potentialRenderer).toContain('loading="lazy" decoding="async"');
});

test('current guests only, canonical identities, labels, photos and keyboard destination', async ({ page }) => {
  await setup(page, { events: [...guests, guests[0], event('Future', '2026-09-09'), event('Past', '2026-08-01', '2026-08-31'), event('Meet', undefined, undefined, { isMeetGreet: true }), event('Potential', undefined, undefined, { isPotential: true }), event('Departed')], checkedOut: 'departed|2026-09-01|2026-09-10' });
  await expect(page.locator('[data-home-stay]')).toHaveCount(4);
  await expect(page.getByRole('link', { name: 'Open Ralph stay and care details, leaves 8 sept' })).toBeVisible();
  await expect(page.locator('[data-home-stay]').nth(1)).toHaveAttribute('data-pet-species', 'dog');
  await expect(page.locator('[data-home-stay]').nth(1).locator('.wh-home-portrait')).toBeVisible();
  await expect(page.locator('.wh-home-portrait img')).toHaveCount(1);
  expect(await page.locator('.wh-home-portrait img').evaluate(img => img.complete && img.naturalWidth > 0)).toBeTruthy();
  const first = page.locator('[data-home-stay="coco|2026-09-01|2026-09-10"]');
  await expect(first).toHaveAttribute('href', 'directory.html?stayKey=coco%7C2026-09-01%7C2026-09-10&pet=Coco');
  await first.focus();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('waffle:operations-rendered')));
  await expect(first).toBeFocused();
  expect(await page.evaluate(() => fixtureCalls.every(call => ['get_belongings','get_guest_profile','get_dog_master_profile'].includes(call.action)))).toBeTruthy();
  await first.press('Enter');
  await expect(page).toHaveURL(/directory\.html\?stayKey=coco%7C2026-09-01%7C2026-09-10/);
});

test('empty, pending data, photo error and refreshed checkout remain truthful', async ({ page }) => {
  await setup(page, { events: [], loaded: false });
  await expect(page.getByRole('status')).toContainText('Waiting for guest data');
  await page.evaluate(() => { localStorage.setItem('boardingDataCache', 'fixture'); WAFFLE_HOME_GUESTS.refresh(); });
  await expect(page.getByRole('status')).toContainText('No guests staying right now.');
  await page.evaluate(events => { fixtureEvents = events; fixtureFailure = true; WAFFLE_HOME_GUESTS.refresh(); }, guests);
  await expect(page.locator('[data-home-stay]')).toHaveCount(4);
  await expect(page.getByRole('status')).toContainText('Profile photos could not load');
  await page.evaluate(() => { v110OperationsMap['coco|2026-09-01|2026-09-10'] = { status: 'checked_out' }; WAFFLE_HOME_GUESTS.refresh(); });
  await expect(page.locator('[data-home-stay]')).toHaveCount(3);
  await expect(page.getByRole('link', { name: /Open Coco/ })).toHaveCount(0);
});
test('same-name stays keep separate Home cards and Care destinations after one checkout', async ({ page }) => {
  const idA = '00000000-0000-4000-8000-000000000001';
  const idB = '00000000-0000-4000-8000-000000000002';
  await setup(page, { events: [event('Coco', '2026-09-01', '2026-09-10', { stayId: idA, ownerName: 'Ada' }), event('Coco', '2026-09-01', '2026-09-10', { stayId: idB, ownerName: 'Lee' })] });
  await expect(page.locator('#whHomeGuests [data-home-stay]')).toHaveCount(2);
  await expect(page.locator(`[data-home-stay-id="${idA}"]`)).toHaveAttribute('href', new RegExp('stayId=' + idA));
  await expect(page.locator(`[data-home-stay-id="${idB}"]`)).toHaveAttribute('href', new RegExp('stayId=' + idB));
  await page.evaluate(stayId => {
    v110IndexOperations([{ stayId, stayKey: 'coco|2026-09-01|2026-09-10', dogName: 'Coco', status: 'checked_out', actualCheckoutDate: '2026-09-08' }]);
    WAFFLE_HOME_GUESTS.refresh();
  }, idA);
  await expect(page.locator('#whHomeGuests [data-home-stay]')).toHaveCount(1);
  await expect(page.locator(`[data-home-stay-id="${idB}"]`)).toBeVisible();
});

test('portraits stay circular and the row scrolls without page overflow', async ({ page }, testInfo) => {
  await setup(page);
  await expect(page.locator('[data-home-stay]')).toHaveCount(4);
  const shape = await page.locator('.wh-home-portrait').first().evaluate(el => ({ width: el.offsetWidth, height: el.offsetHeight, radius: getComputedStyle(el).borderRadius }));
  expect(shape.width).toBe(shape.height);
  expect(shape.radius).toBe('50%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  if (testInfo.project.name.startsWith('mobile')) expect(await page.locator('#whHomeGuests').evaluate(el => el.scrollWidth > el.clientWidth)).toBeTruthy();
});

test('30-day arrivals are ordered, stay-specific and exclude non-arrivals', async ({ page }) => {
  const todayExpected = event('Today Expected', today, '2026-09-12');
  const current = event('Repeat', '2026-09-01', '2026-09-12');
  const first = event('Repeat', '2026-09-10', '2026-09-13');
  const second = event('Repeat', '2026-09-20', '2026-09-23');
  await setup(page, { includeArrivals:true, fallback:true, events:[
    event('Outside', '2026-10-08', '2026-10-10'), second, current,
    event('Last Day', '2026-10-07', '2026-10-09'), first, first, todayExpected,
    event('Checked In', today, '2026-09-12'),
    event('Checked Out', '2026-09-11', '2026-09-12'),
    event('Cancelled', '2026-09-11', '2026-09-12', {status:'cancelled'}),
    event('Tentative', '2026-09-11', '2026-09-12', {bookingType:'Potential Stay'}),
    event('Reminder', '2026-09-11', '2026-09-12', {bookingType:'Reminder'}),
    event('Potential', '2026-09-11', '2026-09-12', {isPotential:true}),
    event('Meet', '2026-09-11', '2026-09-11', {isMeetGreet:true}),
    event('Past', '2026-09-01', '2026-09-02')
  ], operations:{'checked in|2026-09-08|2026-09-12':{status:'checked_in'},'checked out|2026-09-11|2026-09-12':{status:'checked_out'}} });
  const arrivals=page.locator('#whHomeArrivals');
  await expect(arrivals.locator('.wh-home-guest-name')).toHaveText(['Today Expected','Repeat','Repeat','Last Day']);
  await expect(arrivals.locator('.wh-home-guest-label').first()).toHaveText('Today');
  await expect(page.locator('#whHomeArrivalsStatus')).toBeEmpty();
  await expect(page.locator('#whHomeGuests .wh-home-guest-name')).toHaveText(['Checked In','Repeat']);
  const repeat=arrivals.locator('[data-home-stay="repeat|2026-09-10|2026-09-13"]');
  await expect(repeat).toHaveAttribute('href','directory.html?stayKey=repeat%7C2026-09-10%7C2026-09-13');
  await repeat.focus();
  await page.evaluate(()=>{v110OperationsMap['today expected|2026-09-08|2026-09-12']={status:'checked_in'};WAFFLE_HOME_GUESTS.refresh();});
  await expect(repeat).toBeFocused();
  await expect(arrivals.locator('.wh-home-guest-name')).toHaveText(['Repeat','Repeat','Last Day']);
  await expect(page.locator('#whHomeGuests .wh-home-guest-name')).toHaveText(['Checked In','Repeat','Today Expected']);
  await repeat.press('Enter');
  await expect(page).toHaveURL(/directory\.html\?stayKey=repeat%7C2026-09-10%7C2026-09-13/);
});

test('inclusive local calendar boundary handles DST, leap day and year rollover', async ({ page }) => {
  for (const [start,last,outside] of [['2026-09-08','2026-10-07','2026-10-08'],['2026-12-20','2027-01-18','2027-01-19'],['2028-02-01','2028-03-01','2028-03-02']]) {
    await setup(page,{includeArrivals:true,today:start,events:[event('Outside',outside,outside),event('Last',last,last),event('First',start,start)]});
    await expect(page.locator('#whHomeArrivals .wh-home-guest-name')).toHaveText(['First','Last']);
  }
});

test('upcoming photos use Care gallery and master fallbacks with default portraits', async ({ page }) => {
  await setup(page,{includeArrivals:true,fallback:true,events:['Gallery','Master','Missing','Broken'].map(name=>event(name,'2026-09-10','2026-09-12'))});
  const arrivals=page.locator('#whHomeArrivals');
  await expect(arrivals.locator('.wh-home-guest-name')).toHaveText(['Broken','Gallery','Master','Missing']);
  await expect(arrivals.locator('img')).toHaveCount(2);
  await expect(arrivals.locator('[data-home-stay^="missing|"] .wh-home-portrait')).toBeVisible();
  await expect(arrivals.locator('[data-home-stay^="broken|"] img')).toHaveCount(0);
  expect(await page.evaluate(()=>fixtureCalls.every(call=>['get_belongings','get_guest_profile','get_dog_master_profile'].includes(call.action)))).toBeTruthy();
});

test('upcoming loading, empty and photo failure states remain usable', async ({ page }) => {
  await setup(page,{includeArrivals:true,loaded:false,events:[]});
  await expect(page.locator('#whHomeArrivalsStatus')).toContainText('Waiting for guest data');
  await expect(page.locator('#whHomeArrivals')).toHaveAttribute('aria-busy','true');
  await page.evaluate(()=>{localStorage.setItem('boardingDataCache','fixture');WAFFLE_HOME_GUESTS.refresh();});
  await expect(page.locator('#whHomeArrivalsStatus')).toHaveText('No arrivals in the next 30 days.');
  await page.evaluate(events=>{fixtureEvents=events;fixtureFailure=true;WAFFLE_HOME_GUESTS.refresh();},[event('Expected','2026-09-10','2026-09-12')]);
  await expect(page.locator('#whHomeArrivalsStatus')).toContainText('Profile photos could not load');
  await expect(page.locator('#whHomeArrivals [data-home-stay]')).toHaveCount(1);
  await expect(page.locator('#whHomeArrivals')).toHaveAttribute('aria-busy','false');
});

test('both portrait modules match and arrival scrolling stays inside the page', async ({ page }, testInfo) => {
  await setup(page,{includeArrivals:true,events:[...guests,...Array.from({length:8},(_,i)=>event('Arrival '+i,'2026-09-10','2026-09-12'))]});
  await expect(page.locator('#whHomeArrivals [data-home-stay]')).toHaveCount(8);
  const geometry=await page.evaluate(()=>{
    const current=document.querySelector('#whHomeGuests').closest('section');
    const arrivals=document.querySelector('#whHomeArrivals').closest('section');
    const portrait=arrivals.querySelector('.wh-home-portrait');
    const row=arrivals.querySelector('.wh-home-guest-row');
    return {adjacent:current.nextElementSibling===arrivals,circular:getComputedStyle(portrait).borderRadius,width:portrait.offsetWidth,height:portrait.offsetHeight,overflow:document.documentElement.scrollWidth>innerWidth,scrolls:row.scrollWidth>row.clientWidth};
  });
  expect(geometry.adjacent).toBe(true);
  expect(geometry.circular).toBe('50%');
  expect(geometry.width).toBe(geometry.height);
  expect(geometry.overflow).toBe(false);
  if(testInfo.project.name.startsWith('mobile'))expect(geometry.scrolls).toBe(true);
});

test('departure flag and leave date cover the inclusive seven-day local window', async ({ page }) => {
  await setup(page, { events: [
    event('Today', '2026-09-01', today),
    event('Seven Days', '2026-09-01', '2026-09-15'),
    event('Eight Days', '2026-09-01', '2026-09-16'),
    event('Later', '2026-09-01', '2026-09-20')
  ] });
  const cards = page.locator('#whHomeGuests [data-home-stay]');
  await expect(cards).toHaveCount(4);
  await expect(cards.filter({ hasText: 'Today' }).locator('.wh-home-guest-label')).toHaveText('Leaves 8 Sept');
  await expect(cards.filter({ hasText: 'Seven Days' }).locator('.wh-home-guest-label')).toHaveText('Leaves 15 Sept');
  await expect(cards.filter({ hasText: 'Eight Days' }).locator('.wh-home-guest-label')).toHaveText('At home');
  await expect(cards.filter({ hasText: 'Later' }).locator('.wh-home-guest-label')).toHaveText('At home');
  await expect(cards.filter({ hasText: 'Today' }).locator('.wh-home-departure-flag')).toBeVisible();
  await expect(cards.filter({ hasText: 'Today' }).locator('.wh-home-departure-flag')).toHaveAttribute('data-tone', 'urgent');
  await expect(cards.filter({ hasText: 'Seven Days' }).locator('.wh-home-departure-flag')).toBeVisible();
  await expect(cards.filter({ hasText: 'Seven Days' }).locator('.wh-home-departure-flag')).toHaveAttribute('data-tone', 'soon');
  await expect(cards.filter({ hasText: 'Eight Days' }).locator('.wh-home-departure-flag')).toBeHidden();
  await expect(cards.filter({ hasText: 'Later' }).locator('.wh-home-departure-flag')).toBeHidden();
});

test('departure badge urgency covers day three and day four boundaries', async ({ page }) => {
  await setup(page, { events: [event('Three', '2026-09-01', '2026-09-11'), event('Four', '2026-09-01', '2026-09-12')] });
  await expect(page.locator('[data-home-stay]').filter({ hasText: 'Three' }).locator('.wh-home-departure-flag')).toHaveAttribute('data-tone', 'urgent');
  await expect(page.locator('[data-home-stay]').filter({ hasText: 'Four' }).locator('.wh-home-departure-flag')).toHaveAttribute('data-tone', 'soon');
});

test('flagged and unflagged wrapped names keep their name tops aligned', async ({ page }) => {
  await setup(page, { events: [event('A very long flagged guest name', '2026-09-01', '2026-09-11'), event('Short', '2026-09-01', '2026-09-20')] });
  const geometry = await page.evaluate(() => [...document.querySelectorAll('#whHomeGuests [data-home-stay]')].map(card => ({ nameTop: card.querySelector('.wh-home-guest-name').getBoundingClientRect().top, flag: !card.querySelector('.wh-home-departure-flag').hidden })));
  expect(geometry.every(item => item.nameTop === geometry[0].nameTop)).toBeTruthy();
  expect(geometry.map(item => item.flag)).toEqual([true, false]);
});

test('Home summary statistics remain available to the runtime but are visually suppressed', async ({ page }) => {
  await setup(page, { includeArrivals: true });
  expect(await page.evaluate(() => {
    const selectors = ['.v10-stat-grid', '#p4Home'];
    return selectors.every(selector => {
      const element = document.querySelector(selector);
      return !element || getComputedStyle(element).display === 'none';
    });
  })).toBeTruthy();
});



test('Potential stays remain directly below arrivals without a duplicate potential tile', async ({ page }) => {
  await setup(page, { includeArrivals: true });
  const layout = await page.evaluate(() => ({
    headings: [...document.querySelectorAll('.wh-home-guests h2')].map(el => el.textContent),
    adjacent: document.querySelector('#whHomeArrivals')?.closest('section')?.nextElementSibling?.querySelector('#whHomePotentials') !== null,
    legacyPotential: document.querySelector('.v10-potential-card') ? getComputedStyle(document.querySelector('.v10-potential-card')).display : 'none'
  }));
  expect(layout.headings).toEqual(['Staying with you', 'Upcoming arrivals', 'Potential stays']);
  expect(layout.adjacent).toBeTruthy();
  expect(layout.legacyPotential).toBe('none');
  await expect(page.getByRole('button', { name: /New Potential/ })).toBeVisible();
});


test('Home shows one guest for a saved date edit throughout spreadsheet refresh', async ({ page }) => {
  await setup(page, { today: '2026-10-10', events: [] });
  const core = read('waffle-v11.0.5-core.js');
  const start = core.indexOf('function v1105ConfirmedStayIdentity');
  const end = core.indexOf('v1104LoadSharedPotentialStays =', start);
  await page.evaluate(() => {
    window.v1104SharedPotentialLoaded = true;
    window.v1104SharedPotentialEvents = [];
    window.getPendingPotentialRemovals = () => [];
    window.dailyCapacityCounts = {};
    window.countDogsInName = () => 1;
    window.addLocalEventCapacity = () => {};
    window.v1105IsPotentialStayTombstoned = () => false;
    window.v1105IsStableStayTombstoned = () => false;
  });
  await page.addScriptTag({ content: core.slice(start, end) });
  const dogId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const stayId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const props = { dogId, breed: 'Poodle', ownerName: 'Fixture Owner', owner: 'Fixture Owner', phone: '0400 123 456', bookingType: 'Boarding' };
  const overlay = event('Coco', '2026-09-25', '2026-10-13', { ...props, phone: '0400123456', stayId, dateUpdatePending: true, pendingOriginalStartDate: '2026-09-25', pendingOriginalEndDate: '2026-10-11' });
  for (const sheet of [
    event('Coco', '2026-09-25', '2026-10-11', props),
    event('Coco', '2026-09-25', '2026-10-13', props),
    event('Coco', '2026-09-25', '2026-10-13', { ...props, stayId })
  ]) {
    await page.evaluate(({ sheet, overlay }) => {
      fixtureEvents = v1104ComposeCalendarEvents([sheet], [], [], [overlay]);
      WAFFLE_HOME_GUESTS.refresh();
    }, { sheet, overlay });
    const guests = page.locator('#whHomeGuests .wh-home-guest');
    await expect(guests).toHaveCount(1);
    await expect(guests.locator('.wh-home-guest-name')).toHaveText('Coco');
    await expect(guests.locator('.wh-home-guest-label')).toHaveText('Leaves 13 Oct');
    await expect(guests).toHaveAttribute('href', new RegExp('stayId=' + stayId));
  }
});

test('busy-day counts distinguish unknown, empty, populated and selector failure', async ({ page }) => {
  await setup(page, { includeArrivals:true, loaded:false, events:[] });
  const counts = page.locator('.wh-home-count');
  await expect(counts).toHaveCount(2);
  await expect(counts.first()).toBeHidden();
  await page.evaluate(() => { localStorage.setItem('boardingDataCache','fixture'); WAFFLE_HOME_GUESTS.refresh(); });
  await expect(counts.first()).toBeVisible();
  await expect(counts.first()).toHaveAccessibleName('0 current stays');
  await page.evaluate(events => { fixtureEvents = events; WAFFLE_HOME_GUESTS.refresh(); }, [event('Current'), event('Future','2026-09-10','2026-09-12')]);
  await expect(counts.first()).toHaveAccessibleName('1 current stay');
  await expect(counts.nth(1)).toHaveAccessibleName('1 upcoming stay');
  await expect(page.getByRole('heading',{ name:'Staying with you', exact:true })).toBeVisible();
  await page.evaluate(() => { v111CurrentDogEvents = () => { throw Error('fixture'); }; WAFFLE_HOME_GUESTS.refresh(); });
  await expect(counts.first()).toBeHidden();
  await expect(page.locator('#whHomeGuests')).toHaveAttribute('data-home-state','error');
});

test('near arrivals use local Today and Tomorrow across DST and year rollover', async ({ page }) => {
  for (const [date, tomorrow, later] of [['2026-10-03','2026-10-04','2026-10-05'],['2026-12-31','2027-01-01','2027-01-02']]) {
    await setup(page, { includeArrivals:true, today:date, events:[event('Today dog',date,later),event('Tomorrow dog',tomorrow,later),event('Later dog',later,later)] });
    await expect(page.locator('#whHomeArrivals .wh-home-guest-label')).toHaveText(['Today','Tomorrow', /\w{3}, \d{1,2} \w{3}/]);
  }
});

test('same-name portraits show only existing readable Dog IDs and retain distinct exact links', async ({ page }) => {
  const entries = [event('Coco','2026-09-10','2026-09-12',{dogNumber:'#00012',stayId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}),event('Coco','2026-09-14','2026-09-16',{dogNumber:'52',stayId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'}), event('Other','2026-09-17','2026-09-19',{dogNumber:'Other'}),event('Other','2026-09-20','2026-09-22',{dogId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'})];
  await setup(page, { includeArrivals:true, events:entries });
  const links = page.locator('#whHomeArrivals .wh-home-guest');
  await expect(links).toHaveCount(4);
  await expect(links.nth(0).locator('.wh-home-guest-identity')).toHaveText('Dog ID #00012');
  await expect(links.nth(1).locator('.wh-home-guest-identity')).toHaveText('Dog ID #00052');
  await expect(links.nth(2).locator('.wh-home-guest-identity')).toBeHidden();
  await expect(links.nth(3).locator('.wh-home-guest-identity')).toBeHidden();
  await expect(links.nth(0)).toHaveAttribute('href',/stayId=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/);
  await expect(links.nth(1)).toHaveAccessibleName(/Dog ID #00052/);
  await page.evaluate(() => { fixtureEvents = fixtureEvents.slice(0,1); WAFFLE_HOME_GUESTS.refresh(); });
  await expect(links.first().locator('.wh-home-guest-identity')).toBeHidden();
});

test('busy-day full names and date labels align with contained scrolling and enlarged text', async ({ page }, testInfo) => {
  await setup(page, { includeArrivals:true, events:Array.from({length:12},(_,i) => event(i === 0 ? 'A very long complete guest name with multiple words' : 'Guest '+i,'2026-09-10','2026-09-12')) });
  for (const size of ['100%', '150%']) {
    await page.evaluate(size => { document.documentElement.style.fontSize=size; document.querySelectorAll('.wh-home-guest-name,.wh-home-guest-label,.wh-home-guest-identity').forEach(node => node.style.fontSize=size === '150%' ? '21px' : ''); },size);
    const g = await page.locator('#whHomeArrivals').evaluate(row => ({width:document.documentElement.scrollWidth, viewport:innerWidth,cards:[...row.children].map(card => { const label=card.querySelector('.wh-home-guest-label'), name=card.querySelector('.wh-home-guest-name');return {nameTop:name.getBoundingClientRect().top,nameFits:name.scrollHeight<=name.clientHeight,dateTop:label.getBoundingClientRect().top,dateFits:label.scrollHeight<=label.clientHeight};})}));
    expect(g.width).toBeLessThanOrEqual(g.viewport);
    expect(g.cards.every(card=>card.nameFits && card.dateFits && Math.abs(card.nameTop-g.cards[0].nameTop)<1 && Math.abs(card.dateTop-g.cards[0].dateTop)<1)).toBeTruthy();
  }
  await page.screenshot({path:`output/home-busy-day-${testInfo.project.name}.png`,fullPage:true});
});

test('portrait keyboard navigation scrolls to exact guests and preserves focus through refresh without reads', async ({ page }) => {
  await setup(page, { includeArrivals:true, fallback:true, events:Array.from({length:12},(_,i)=>event('Guest '+String(i).padStart(2,'0'),'2026-09-10','2026-09-12')) });
  const links=page.locator('#whHomeArrivals .wh-home-guest');
  await expect(links).toHaveCount(12);
  await expect.poll(()=>page.evaluate(()=>fixtureCalls.length)).toBe(25);
  // All cached fallbacks must settle before measuring keyboard activity.
  await expect(page.locator('#whHomeArrivals')).toHaveAttribute('aria-busy','false');
  const reads=await page.evaluate(()=>fixtureCalls.length);
  await links.first().focus(); await page.keyboard.press('End'); await expect(links.last()).toBeFocused();
  const visible=await links.last().evaluate(node=>{const a=node.getBoundingClientRect(),r=node.parentElement.getBoundingClientRect();return a.left>=r.left && a.right<=r.right+1;});
  expect(visible).toBeTruthy();
  await page.keyboard.press('ArrowLeft'); await expect(links.nth(10)).toBeFocused();
  await page.evaluate(()=>WAFFLE_HOME_GUESTS.refresh()); await expect(links.nth(10)).toBeFocused();
  await page.keyboard.press('Home'); await expect(links.first()).toBeFocused();
  await page.keyboard.press('Shift+ArrowRight'); await expect(links.first()).toBeFocused();
  await page.keyboard.press('ArrowRight'); await expect(links.nth(1)).toBeFocused();
  expect(await page.evaluate(()=>fixtureCalls.length)).toBe(reads);
  await page.keyboard.press('Enter'); await expect(page).toHaveURL(/directory.html\?stayKey=guest\+01/);
});

test('broken photos keep visible guidance after other photos succeed without endless failed requests', async ({ page }) => {
  const requests=[]; page.on('request',request=>{if(request.url().endsWith('/broken.jpg')) requests.push(request.url());});
  await setup(page,{includeArrivals:true,fallback:true,events:['Broken','Gallery','Master'].map(name=>event(name,'2026-09-10','2026-09-12'))});
  await page.evaluate(()=>document.body.dataset.wafflePage='calendar');
  const row=page.locator('#whHomeArrivals'), status=page.locator('#whHomeArrivalsStatus');
  await expect(row).toHaveAttribute('data-home-photo-error','true');
  await expect(status).toBeVisible(); await expect(status).toContainText('Profile photos could not load');
  await expect(row.locator('img')).toHaveCount(2);
  for(let i=0;i<3;i++)await page.evaluate(()=>WAFFLE_HOME_GUESTS.refresh());
  await expect(row).toHaveAttribute('data-home-photo-error','true');
  expect(requests).toHaveLength(1);
  await page.evaluate(()=>{fixtureEvents=fixtureEvents.filter(e=>e.title!=='Broken');WAFFLE_HOME_GUESTS.refresh();});
  await expect(row).not.toHaveAttribute('data-home-photo-error','true');
  await expect(status).not.toContainText('Profile photos could not load');
});
