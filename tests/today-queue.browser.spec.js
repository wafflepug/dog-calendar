const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'waffle-app.js'), 'utf8');
const appCss = fs.readFileSync(path.join(root, 'waffle-app.css'), 'utf8');
const operations = fs.readFileSync(path.join(root, 'waffle-v11.0.js'), 'utf8');
// Include the base selectors too: they previously forced action text to 9px.
const queueCss = appCss;
const queueSource = app.slice(
  app.indexOf('function todayQueueIdentity('),
  app.indexOf('function renderV10CapacityStrip()')
);

const departureScript = path.join(root, "waffle-v11.2.17.js");

async function loadQueue(page) {
  await page.setContent(`<base href="https://today.test/"><body data-waffle-page="calendar">
    <span id="v10TodayDateLabel"></span><span id="v10TodayStatus" role="img"></span>
    <span id="v10AtHomeCount"></span><span id="v10ArrivalCount"></span>
    <span id="v10DepartureCount"></span><span id="v10MeetCount"></span>
    <div id="v10TodayAgenda">
      <div class="v101-skeleton-stack" aria-label="Loading today's schedule">
        <div class="v101-skeleton-line wide"></div>
      </div>
    </div>
  </body>`);
  await page.addScriptTag({ content: `
    window.WAFFLE_PAGE = 'calendar';
    window.getLocalTodayDateString = () => '2026-10-16';
    window.v10EventRawDates = event => ({ start: event.extendedProps.start, end: event.extendedProps.end });
    window.v110StayKeyForEvent = event => event.extendedProps.stayKey;
    window.v110EventUniqueKey = (event, key) => event.extendedProps.stableId || key;
    window.v110ValidStayId = value => /^[a-z0-9-]+$/i.test(value);
    window.escapeDashboardHtml = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    window.meetGreetTimeToMinutes = () => 0;
    window.renderV10CapacityStrip = () => {};
    window.renderV10PotentialPipeline = () => {};
    ${queueSource}
  ` });
  await page.addScriptTag({ path: departureScript });
}

test('Today queue deduplicates stable event identity and opens the exact stay profile', async ({ page }) => {
  await loadQueue(page);
  await page.evaluate(() => {
    const sameVisit = { title: 'Milo', extendedProps: { dogName: 'Milo', stayKey: 'milo|2026-10-16|2026-10-20', stayId: 'stay-1', stableId: 'visit-1', start: '2026-10-16', end: '2026-10-20' } };
    const sameNameOtherVisit = { title: 'Milo', extendedProps: { dogName: 'Milo', stayKey: 'milo|2026-10-16|2026-10-22', stayId: 'stay-2', stableId: 'visit-2', start: '2026-10-16', end: '2026-10-22' } };
    const departsToday = { title: 'Luna', extendedProps: { dogName: 'Luna', stayKey: 'luna|2026-10-12|2026-10-16', stayId: 'stay-3', stableId: 'visit-3', start: '2026-10-12', end: '2026-10-16' } };
    renderV10OperationsHome([sameVisit, sameVisit, sameNameOtherVisit, departsToday]);
  });
  await expect(page.locator('#v10TodayAgenda .v101-skeleton-stack')).toHaveCount(0);
  const links = page.locator('#v10TodayAgenda .v10-agenda-row a.v10-agenda-item');
  await expect(links).toHaveCount(3);
  await expect(page.locator('#v10ArrivalCount')).toHaveText('2');
  await expect(page.locator('#v10DepartureCount')).toHaveText('1');
  const commaSeparators = await page.locator('#v10TodayAgenda').evaluate(host =>
    Array.from(host.childNodes).filter(node => node.nodeType === Node.TEXT_NODE && node.textContent.includes(',')).length
  );
  expect(commaSeparators).toBe(0);
  await expect(links.nth(0)).toHaveAttribute('href', /stayKey=milo%7C2026-10-16%7C2026-10-20&stayId=stay-1/);
  await expect(links.nth(1)).toHaveAttribute('href', /stayKey=milo%7C2026-10-16%7C2026-10-22&stayId=stay-2/);
  await expect(links.nth(0)).toHaveAccessibleName(/Open Milo care profile/);
  await expect(links.nth(0)).not.toContainText('Open profile');
  await expect(page.locator('.v10-agenda-care-link')).toHaveCount(0);
  await expect(page.locator('#v10TodayAgenda')).not.toContainText('Medication due');
});

test('Today clears the startup loader on an empty result and keeps the empty state on refresh', async ({ page }) => {
  await loadQueue(page);
  const loader = page.locator('#v10TodayAgenda .v101-skeleton-stack');
  await expect(loader).toHaveCount(1);
  await page.evaluate(() => renderV10OperationsHome([]));
  await expect(loader).toHaveCount(0);
  const allClear = page.locator('#v10TodayAgenda .v10-all-clear');
  await expect(allClear).toBeVisible();
  const previous = await allClear.elementHandle();
  await page.evaluate(() => renderV10OperationsHome([]));
  await expect(loader).toHaveCount(0);
  expect(await allClear.evaluate((node, original) => node === original, previous)).toBe(true);
});

test('Today shows actions before optional reads and reuses unchanged rows on refresh', async ({ page }) => {
  await loadQueue(page);
  const result = await page.evaluate(() => {
    const makeVisit = (name, id, start, end) => ({
      title:name, extendedProps:{ dogName:name, dogId:'dog-' + id, stayId:'stay-' + id, stableId:'visit-' + id,
        start, end, stayKey:name.toLowerCase() + '|' + start + '|' + end, bookingType:'Boarding' }
    });
    const first = makeVisit('Milo', '1', '2026-10-16', '2026-10-20');
    const second = makeVisit('Coco', '2', '2026-10-10', '2026-10-16');
    window.secondaryCalls = [];
    window.queryAppsScriptSWR = request => {
      window.secondaryCalls.push(request.action);
      return Promise.resolve({data:{records:[]}});
    };
    window.queryAppsScript = request => {
      window.secondaryCalls.push(request.action);
      return Promise.resolve({result:'success', ...request, items:[]});
    };
    const host = document.getElementById('v10TodayAgenda');
    renderV10OperationsHome([first, second]);
    const firstRow = host.querySelector('[data-today-row="visit-1"]');
    const unchangedButton = firstRow.querySelector('[data-today-action]');
    const secondRow = host.querySelector('[data-today-row="visit-2"]');
    const actionsReady = [...host.querySelectorAll('[data-today-action]')].every(button => !button.disabled);
    const initialReads = window.secondaryCalls.length;
    unchangedButton.focus();
    renderV10OperationsHome([first, second]);
    const reusedRows = Number(firstRow === host.querySelector('[data-today-row="visit-1"]')) +
      Number(secondRow === host.querySelector('[data-today-row="visit-2"]'));
    const focusKept = document.activeElement === unchangedButton;
    const renamed = {...second, title:'Coco Junior', extendedProps:{...second.extendedProps, dogName:'Coco Junior'}};
    renderV10OperationsHome([first, renamed]);
    return { actionsReady, initialReads, reusedRows, focusKept,
      changedOnly: firstRow === host.querySelector('[data-today-row="visit-1"]') &&
        secondRow !== host.querySelector('[data-today-row="visit-2"]') };
  });
  expect(result).toEqual({actionsReady:true, initialReads:0, reusedRows:2, focusKept:true, changedOnly:true});
  await expect.poll(() => page.evaluate(() => window.secondaryCalls)).toEqual(['get_belongings','get_belongings_returns','get_dog_master_profile']);
});

test('arrival portraits use the matching dog profile and fall back to the default', async ({ page }) => {
  await loadQueue(page);
  await page.route('https://today.test/**', route => route.fulfill({
    contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>'
  }));
  await page.evaluate(() => {
    const dogId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const events = [
      {title:'Milo', extendedProps:{start:'2026-10-16', end:'2026-10-20', stayKey:'milo-stay', dogId, stayId:'stay-a'}},
      {title:'Milo', extendedProps:{start:'2026-10-16', end:'2026-10-22', stayKey:'other-milo-stay', dogId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', stayId:'stay-b'}}
    ];
    window.v10HomeThumbnailUrl = value => value;
    window.queryAppsScriptSWR = async payload => ({data: payload.action === 'get_belongings'
      ? {records:[]}
      : {record:{dogId, primaryPhoto:{previewUrl:'https://today.test/portrait.svg'}}}
    });
    renderV10OperationsHome(events);
  });
  const arrival = page.locator('[data-today-stay-id="stay-a"].type-arrival');
  await expect(arrival.locator('.wh-home-portrait img')).toHaveAttribute('src', 'https://today.test/portrait.svg');
  const other = page.locator('[data-today-stay-id="stay-b"].type-arrival');
  await expect(other.locator('.wh-home-portrait[data-pet-species="dog"]')).toHaveCount(1);
  await expect(other.locator('.wh-home-portrait img')).toHaveCount(0);
});

test('confirmed same-day arrivals expose one direct Check-in action and transition to Check-out after confirmation', async ({ page }) => {
  await loadQueue(page);
  await page.evaluate(() => {
    const stay = { title: 'Pip', extendedProps: { dogName: 'Pip', dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', stayId: '11111111-1111-4111-8111-111111111111', stayKey: 'pip|2026-10-16|2026-10-16', stableId: 'pip-visit', bookingType: 'Confirmed Boarding', start: '2026-10-16', end: '2026-10-16' } };
    window.todayStay = stay;
    window.todayWrites = [];
    window.todayOperation = null;
    window.confirm = () => { throw new Error('Use the shared departure review'); };
    window.v110OperationForStay = () => window.todayOperation;
    const { stayId, dogId, stayKey } = stay.extendedProps;
    const identity = { stayId, dogId, stayKey };
    window.queryAppsScript = async request => {
      if (request.action === 'get_stay_operations') return { result:'success', records:window.todayOperation ? [{ ...identity, status:window.todayOperation.status }] : [] };
      if (request.stayId !== stayId || request.dogId !== dogId || request.stayKey !== stayKey) throw new Error('Wrong stay read');
      if (request.action === 'get_guest_profile') return { result:'success', record:{ identity, resolution:{status:'resolved'}, intakeAttributes:{medicationInstructions:'After dinner'} } };
      if (request.action === 'get_guest_belongings') return { result:'success', record:{ identityResolution:{identity, status:'resolved'}, items:{blankets:{present:true, description:'Blue fleece'}} } };
      throw new Error('Unexpected read');
    };
    window.v110IndexOperations = () => {};
    window.v110SaveOperationalStatus = async (payload, status, target) => {
      window.todayWrites.push({ payload, status, target });
      window.todayOperation = { status };
      return { result: 'success' };
    };
    window.globalCalendar = { getEvents: () => [stay] };
    renderV10OperationsHome([stay]);
  });
  const action = page.getByRole('button', { name: 'Check-in Pip' });
  await expect(action).toHaveCount(1);
  await expect(action).toHaveAttribute('data-today-action', 'checkin');
  await expect(page.locator('[data-today-meta]')).toHaveText('Same Day Care · Arriving today');
  await action.evaluate(button => { button.click(); button.click(); });
  const receipt = page.locator('[data-today-completed]');
  await expect(receipt).toContainText(/Pip checked in · \d/);
  await page.evaluate(() => renderV10OperationsHome([window.todayStay]));
  await expect(receipt).toContainText('Pip checked in');
  await expect.poll(() => page.evaluate(() => window.todayWrites.length)).toBe(1);
  await expect(page.getByRole('button', { name: 'Check-out Pip' })).toHaveAttribute('data-today-action', 'checkout');
  await expect(page.locator('[data-today-meta]')).toHaveText('Same Day Care · Checked in');
  await page.getByRole('button', { name: 'Check-out Pip' }).click();
  const review = page.locator('#v11217GuidedCheckout');
  await expect(review).toBeVisible();
  expect(await page.evaluate(() => window.todayWrites.length)).toBe(1);
  await review.locator('[data-v11217-guided-note]').fill('Blanket returned.');
  await review.getByRole('button', { name:'Review missing details' }).click();
  await expect(review).toContainText('After dinner');
  await expect(review).toContainText('Blue fleece');
  await page.evaluate(() => renderV10OperationsHome([window.todayStay]));
  await review.getByRole('button', { name: 'Confirm check-out' }).click();
  await expect(review).toBeHidden();
  expect(await page.evaluate(() => window.todayWrites[1]?.payload.note)).toBe('Blanket returned.');
  await expect.poll(() => page.evaluate(() => window.todayWrites.length)).toBe(2);
  await expect(receipt).toContainText('Pip checked out');
  await expect(page.locator('[data-today-action]')).toHaveCount(0);
  await expect(receipt).toHaveCount(0,{timeout:6500});
  await expect(page.locator('.v10-all-clear')).toBeVisible();
  const writes = await page.evaluate(() => window.todayWrites.map(write => ({
    status: write.status,
    dogId: write.payload.dogId,
    stayId: write.payload.stayId,
    targetIsExactVisit: write.target === window.todayStay
  })));
  expect(writes).toEqual([
    { status: 'checked_in', dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', stayId: '11111111-1111-4111-8111-111111111111', targetIsExactVisit: true },
    { status: 'checked_out', dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', stayId: '11111111-1111-4111-8111-111111111111', targetIsExactVisit: true }
  ]);
});

test('Today action failures stay visible and stale event identity is rejected without a write', async ({ page }) => {
  await loadQueue(page);
  await page.evaluate(() => {
    const stay = { title: 'Milo', extendedProps: { dogName: 'Milo', dogId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', stayId: '22222222-2222-4222-8222-222222222222', stayKey: 'milo|2026-10-16|2026-10-20', stableId: 'milo-visit', bookingType: 'Boarding', start: '2026-10-16', end: '2026-10-20' } };
    window.todayStay = stay;
    window.todayWrites = 0;
    window.v110OperationForStay = () => null;
    window.queryAppsScript = async () => ({ result: 'success', records: [] });
    window.v110IndexOperations = () => {};
    window.v110SaveOperationalStatus = async () => { window.todayWrites++; throw new Error('Server did not confirm the stay.'); };
    window.globalCalendar = { getEvents: () => [stay] };
    renderV10OperationsHome([stay]);
  });
  await page.getByRole('button', { name: 'Check-in Milo' }).click();
  await expect(page.locator('[data-today-action-status]')).toContainText('could not be confirmed');
  await expect(page.locator('[data-today-completed]')).toHaveCount(0);
  await expect(page.locator('[data-today-action-status]')).toContainText('Server did not confirm the stay');
  await expect(page.getByRole('button', { name: 'Check-in Milo' })).toBeEnabled();
  await page.evaluate(() => {
    window.todayStay.extendedProps.start = '2026-10-18';
  });
  await page.getByRole('button', { name: 'Check-in Milo' }).click();
  await expect(page.locator('[data-today-action-status]')).toContainText('changed or is not eligible');
  await expect.poll(() => page.evaluate(() => window.todayWrites)).toBe(1);
});

test('potential and unconfirmed visits never expose operational actions; completed operations remain truthful', async ({ page }) => {
  await loadQueue(page);
  await page.evaluate(() => {
    const confirmed = { title: 'Coco', extendedProps: { dogName: 'Coco', dogId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', stayId: '33333333-3333-4333-8333-333333333333', stayKey: 'coco|2026-10-16|2026-10-20', stableId: 'coco-visit', bookingType: 'Boarding', start: '2026-10-16', end: '2026-10-20' } };
    const potential = { title: 'Nori', extendedProps: { dogName: 'Nori', dogId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', stayId: '44444444-4444-4444-8444-444444444444', stayKey: 'nori|2026-10-16|2026-10-20', stableId: 'nori-visit', bookingType: 'Potential Stay', isPotential: true, start: '2026-10-16', end: '2026-10-20' } };
    const unconfirmed = { title: 'Biscuit', extendedProps: { dogName: 'Biscuit', dogId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', stayId: '55555555-5555-4555-8555-555555555555', stayKey: 'biscuit|2026-10-16|2026-10-20', stableId: 'biscuit-visit', start: '2026-10-16', end: '2026-10-20' } };
    window.v110OperationForStay = event => event.extendedProps.stayId === '33333333-3333-4333-8333-333333333333' ? { status: 'checked_in' } : null;
    renderV10OperationsHome([confirmed, potential, unconfirmed]);
  });
  await expect(page.getByRole('button', { name: 'Check-in Coco' })).toHaveCount(0);
  await expect(page.locator('#v10TodayAgenda')).not.toContainText('Coco');
  await expect(page.locator('#v10TodayStatus')).toHaveAccessibleName('1 action today');
  await expect(page.locator('#v10TodayStatus')).toBeEmpty();
  await expect(page.getByRole('button', { name: /Nori|Biscuit/ })).toHaveCount(0);
  await expect(page.locator('#v10TodayAgenda .v10-agenda-operation')).toHaveCount(0);
});

test('Today queue has a clear empty state without a Care profiles footer link', async ({ page }) => {
  await loadQueue(page);
  await page.evaluate(() => renderV10OperationsHome([]));
  await expect(page.locator('#v10TodayStatus')).toBeHidden();
  await expect(page.locator('.v10-all-clear')).toContainText('You’re all caught up');
  await expect(page.locator('.v10-agenda-care-link')).toHaveCount(0);
  await expect(page.locator('#v10TodayAgenda > a.v10-agenda-item')).toHaveCount(0);
});

test('Today Meet & Greet action dispatches the exact calendar event to its existing editor', async ({ page }) => {
  await loadQueue(page);
  await page.evaluate(() => {
    const meet = { title: 'Milo', extendedProps: { dogName: 'Milo', isMeetGreet: true, stayKey: 'milo|2026-10-16|2026-10-16', stableId: 'meet-1', start: '2026-10-16', end: '2026-10-16' } };
    window.meetFixture = meet;
    window.meetActions = [];
    window.globalCalendar = {
      getEvents: () => [meet],
      getOption: name => name === 'eventClick' ? info => window.meetActions.push(info.event) : null
    };
    renderV10OperationsHome([meet]);
  });
  await page.locator('[data-today-open-meet]').click();
  const action = await page.evaluate(() => ({
    name: window.meetActions[0]?.extendedProps.dogName,
    exactEvent: window.meetActions[0] === window.meetFixture
  }));
  expect(action).toEqual({ name: 'Milo', exactEvent: true });
});

test('ambiguous Meet & Greet matches open the calendar without selecting an event to edit', async ({ page }) => {
  await page.route('https://today.test/index.html?view=calendar', route => route.fulfill({body:'<h1>Calendar destination</h1>'}));
  await loadQueue(page);
  await page.evaluate(() => {
    const meet = { title:'Milo', extendedProps:{dogName:'Milo',isMeetGreet:true,stayKey:'milo|2026-10-16|2026-10-16',start:'2026-10-16',end:'2026-10-16'} };
    window.name = '';
    window.globalCalendar = {
      getEvents: () => [meet, {...meet, extendedProps:{...meet.extendedProps}}],
      getOption: () => () => { window.name = 'unsafe event selection'; }
    };
    renderV10OperationsHome([meet]);
  });
  await page.locator('[data-today-open-meet]').click();
  await expect(page).toHaveURL('https://today.test/index.html?view=calendar');
  expect(await page.evaluate(() => window.name)).toBe('');
});

test('raw CSV and FullCalendar Meet & Greet shapes share the exact queue identity', async ({ page }) => {
  const dates = app.slice(app.indexOf('function v10EventRawDates(event)'), app.indexOf('function todayQueueIdentity(event)'));
  const keys = operations.slice(operations.indexOf('function v110NormaliseStayDate(value)'), operations.indexOf('function v110ValidStayId(value)'));
  const queue = app.slice(app.indexOf('function todayQueueIdentity(event)'), app.indexOf('function renderV10CapacityStrip()'));
  const renderer = app.slice(app.indexOf('function renderV10OperationsHome(events) {'), app.indexOf('function renderV10CapacityStrip()'));
  await page.setContent(`<body data-waffle-page="calendar">
    <span id="v10TodayDateLabel"></span><span id="v10TodayStatus"></span>
    <span id="v10AtHomeCount"></span><span id="v10ArrivalCount"></span>
    <span id="v10DepartureCount"></span><span id="v10MeetCount"></span>
    <div id="v10TodayAgenda"></div>
  </body>`);
  await page.addScriptTag({ content: `
    window.WAFFLE_PAGE = 'calendar';
    window.getLocalTodayDateString = () => '2026-10-16';
    window.escapeDashboardHtml = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    window.meetGreetTimeToMinutes = () => 630;
    window.renderV10CapacityStrip = () => {};
    window.renderV10PotentialPipeline = () => {};
    ${dates}
    ${keys}
    ${queue}
    ${renderer}
  ` });
  const result = await page.evaluate(() => {
    const props = { isMeetGreet: true, dogName: 'Milo', time: '10:30', owner: 'Owner', phone: '555' };
    const rawEvent = { title: '⏰ 10:30 - Meet & Greet: Milo', start: '2026-10-16', end: '2026-10-16', extendedProps: props };
    const calendarEvent = { title: rawEvent.title, startStr: '2026-10-16', start: new Date(2026, 9, 16), end: null, extendedProps: props };
    window.calendarEvent = calendarEvent;
    window.openedEvents = [];
    window.globalCalendar = { getEvents: () => [calendarEvent], getOption: () => info => window.openedEvents.push(info.event) };
    renderV10OperationsHome([rawEvent]);
    const rows = document.querySelectorAll('[data-today-open-meet]');
    rows[0]?.click();
    return { rows: rows.length, sameIdentity: todayQueueIdentity(rawEvent) === todayQueueIdentity(calendarEvent), openedExactCalendarEvent: window.openedEvents[0] === calendarEvent };
  });
  expect(result).toEqual({ rows: 1, sameIdentity: true, openedExactCalendarEvent: true });
});

test('directory deep links require stable IDs to match and refuse ambiguous legacy keys', async ({ page }) => {
  await page.clock.install();
  await page.route('https://today.test/**', route => route.fulfill({ body: '<body></body>' }));
  await page.goto('https://today.test/directory.html?stayKey=shared');
  const selector = app.slice(app.indexOf('function getDirectoryProfileReadIdentity('), app.indexOf('function directoryProfileRecordMatchesIdentity('))
    + app.slice(app.indexOf('function getDirectoryProfileCard(stayKey'), app.indexOf('function getDirectoryWindowScrollTop()'));
  const deepLink = app.slice(app.indexOf('window.WAFFLE_DIRECTORY_PROFILE_NAV ='), app.indexOf('let waffleDeferredInstallPrompt'));
  await page.addScriptTag({ content: `
    window.WAFFLE_PAGE = 'directory';
    ${selector}
    ${deepLink}
    window.openedCards = [];
    window.openDirectoryGuestProfile = card => { window.openedCards.push(card.dataset.directoryDogId); return Promise.resolve(); };
    document.body.innerHTML = '<p id="directory-roster-summary">2 guests</p><article class="directory-card" data-directory-stay-key="shared" data-directory-stay-id="stay-a" data-directory-dog-id="dog-a"></article><article class="directory-card" data-directory-stay-key="shared" data-directory-stay-id="stay-b" data-directory-dog-id="dog-b"></article>';
    window.legacyLookup = getDirectoryProfileCard('shared')?.dataset.directoryDogId || '';
    window.strictLegacyLookup = getDirectoryProfileCard('shared', '', '', true);
    maybeOpenDirectoryPushDeepLink();
  ` });
  await expect.poll(() => page.evaluate(() => window.openedCards)).toEqual([]);
  await page.clock.runFor(10000);
  await expect(page.locator('#directory-roster-summary [data-directory-push-link-status]')).toHaveText('The linked stay could not be opened. Find the guest by Dog ID or refresh the list.');
  await expect(page.evaluate(() => window.legacyLookup)).resolves.toBe('dog-a');
  await expect(page.evaluate(() => window.strictLegacyLookup)).resolves.toBeNull();
  await page.goto('https://today.test/directory.html?stayKey=shared&stayId=missing&dogId=dog-b');
  await page.addScriptTag({ content: `
    window.WAFFLE_PAGE = 'directory';
    ${selector}
    ${deepLink}
    window.openedCards = [];
    window.openDirectoryGuestProfile = card => { window.openedCards.push(card.dataset.directoryDogId); return Promise.resolve(); };
    document.body.innerHTML = '<p id="directory-roster-summary">2 guests</p><article class="directory-card" data-directory-stay-key="shared" data-directory-stay-id="stay-a" data-directory-dog-id="dog-a"></article><article class="directory-card" data-directory-stay-key="shared" data-directory-stay-id="stay-b" data-directory-dog-id="dog-b"></article>';
    maybeOpenDirectoryPushDeepLink();
  ` });
  await expect.poll(() => page.evaluate(() => window.openedCards)).toEqual([]);
  await page.clock.runFor(10000);
  await expect(page.locator('[data-directory-push-link-status]')).toBeVisible();
  await page.goto('https://today.test/directory.html?stayKey=shared&stayId=stay-b&dogId=dog-b');
  await page.addScriptTag({ content: `
    window.WAFFLE_PAGE = 'directory';
    ${selector}
    ${deepLink}
    window.openedCards = [];
    window.openDirectoryGuestProfile = card => { window.openedCards.push(card.dataset.directoryDogId); return Promise.resolve(); };
    document.body.innerHTML = '<p id="directory-roster-summary">2 guests <span data-directory-push-link-status role="status">The linked stay could not be opened. Find the guest by Dog ID or refresh the list.</span></p><article class="directory-card" data-directory-stay-key="shared" data-directory-stay-id="stay-a" data-directory-dog-id="dog-a"></article>';
    maybeOpenDirectoryPushDeepLink();
  ` });
  await expect.poll(() => page.evaluate(() => window.openedCards)).toEqual([]);
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<article class="directory-card" data-directory-stay-key="shared" data-directory-stay-id="stay-b" data-directory-dog-id="dog-b"></article>');
  });
  await expect.poll(() => page.evaluate(() => window.openedCards)).toEqual(['dog-b']);
  await expect(page.locator('#directory-roster-summary [data-directory-push-link-status]')).toHaveCount(0);
});

test('Today queue stays readable, touchable, and within the viewport in light and dark layouts', async ({ page }) => {
  await loadQueue(page);
  await page.addStyleTag({ content: queueCss });
  await page.evaluate(() => {
    const event = { title: 'A very long guest name that should wrap without pushing the page sideways', extendedProps: { dogName: 'A very long guest name that should wrap without pushing the page sideways', dogId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', stayKey: 'guest|2026-10-16|2026-10-20', stayId: '66666666-6666-4666-8666-666666666666', stableId: 'visit-1', bookingType: 'Boarding', start: '2026-10-16', end: '2026-10-20' } };
    renderV10OperationsHome([event]);
  });
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ['', 'dark-theme']) {
      await page.locator('body').evaluate((body, className) => { body.className = className; }, theme);
      const layout = await page.evaluate(() => {
      const link = document.querySelector('.v10-agenda-row .v10-agenda-item');
        const action = document.querySelector('.v10-agenda-action');
        const operation = document.querySelector('.v10-agenda-operation');
        return {
          bodyWidth: document.body.scrollWidth,
          viewportWidth: window.innerWidth,
          linkHeight: link.getBoundingClientRect().height,
          actionHeight: action.getBoundingClientRect().height,
          operationHeight: operation?.getBoundingClientRect().height || 0,
          operationFont: operation ? parseFloat(getComputedStyle(operation).fontSize) : 0,
          actionFont: parseFloat(getComputedStyle(action).fontSize),
          guestFont: parseFloat(getComputedStyle(document.querySelector('.v10-agenda-copy strong')).fontSize),
          queueWidth: document.querySelector('#v10TodayAgenda').getBoundingClientRect().width
        };
      });
      expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth);
      expect(layout.linkHeight).toBeGreaterThanOrEqual(44);
      if (width <= 420) expect(layout.actionHeight).toBe(0);
      else expect(layout.actionHeight).toBeGreaterThanOrEqual(44);
      expect(layout.operationHeight).toBeGreaterThanOrEqual(44);
      expect(layout.operationFont).toBeGreaterThanOrEqual(13);
      expect(layout.actionFont).toBeGreaterThanOrEqual(13);
      expect(layout.guestFont).toBeGreaterThanOrEqual(14);
      expect(layout.queueWidth).toBeLessThanOrEqual(layout.viewportWidth);
    }
  }
});

test('Today groups matching household arrivals and departures while saving only the selected stay', async ({ page }) => {
  await loadQueue(page);
  await page.evaluate(() => {
    const book = (name, phone, start, end, number) => ({
      title: name,
      extendedProps: {
        dogName: name, dogId: 'dog-' + number, stayId: 'stay-' + number, stayKey: name.toLowerCase() + '|' + start + '|' + end,
        ownerName: 'Casey Jones', phone, bookingType: 'Boarding', start, end
      }
    });
    const today = '2026-10-16', earlier = '2026-10-15', later = '2026-10-18';
    const stays = [
      book('Pip', '0400 123 456', today, later, 1),
      book('Luna', '+61 400 123 456', today, later, 2),
      book('Milo', '0400 123 457', today, later, 3),
      book('Waffle', '0400 123 456', earlier, today, 4),
      book('Bubbles', '+61 400 123 456', earlier, today, 5),
      book('Scout', '', today, later, 6)
    ];
    const operations = new Map(stays.slice(3, 5).map(stay => [stay.extendedProps.stayId, 'checked_in']));
    window.householdWrites = [];
    window.globalCalendar = { getEvents: () => stays };
    window.v110OperationForStay = target => {
      const status = operations.get(target.extendedProps.stayId);
      return status ? { status } : null;
    };
    window.queryAppsScript = async () => ({ result:'success', records:[] });
    window.v110IndexOperations = () => {};
    window.confirm = () => true;
    window.v110SaveOperationalStatus = async (payload, status) => {
      operations.set(payload.stayId, status);
      window.householdWrites.push([payload.stayId, payload.dogId, status]);
      return { result:'success' };
    };
    renderV10OperationsHome(stays);
  });
  const arrival = page.getByRole('group', { name: 'Casey Jones · Arrival' });
  const departure = page.getByRole('group', { name: 'Casey Jones · Departure' });
  await expect(arrival.locator('[data-today-action]')).toHaveCount(2);
  await expect(departure.locator('[data-today-action]')).toHaveCount(2);
  await expect(arrival.getByRole('button', { name: 'Check-in Milo' })).toHaveCount(0);
  await expect(arrival.getByRole('button', { name: 'Check-in Scout' })).toHaveCount(0);
  await arrival.getByRole('button', { name: 'Check-in Pip' }).click();
  await expect(page.getByText(/Pip checked in/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check-in Luna' })).toBeVisible();
  await departure.getByRole('button', { name: 'Check-out Bubbles' }).click();
  await page.locator('#v11217GuidedCheckout').getByRole('button', { name: 'Confirm check-out' }).click();
  await expect(page.getByText(/Bubbles checked out/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check-out Waffle' })).toBeVisible();
  expect(await page.evaluate(() => window.householdWrites)).toEqual([
    ['stay-1', 'dog-1', 'checked_in'], ['stay-5', 'dog-5', 'checked_out']
  ]);
});

test('shared Done waits for a matching receipt, retries the same ID and survives a new Today read', async ({page}) => {
  await loadQueue(page);
  await page.evaluate(() => {
    const day = '2026-10-16';
    const event = {title:'Scout',extendedProps:{isMeetGreet:true,dogName:'Scout',stayId:'stay-1',
      start:day,end:day,time:'10:30',notes:'Meet at 10:30'}};
    window.globalCalendar = {getEvents:()=>[event]};
    window.v108MutationId = () => 'sample-save';
    window.acknowledgements = [];
    todayPostgres.nextRead = Infinity;
    todayPostgres.meetDone = {mode:'postgres',day,keys:[]};
    window.sendPayloadToAppsScript = async data => {
      window.acknowledgements.push(data);
      return {completed:true,key:window.acknowledgements.length === 1 ? 'other' : todayMeetDoneKey(event),
        clientMutationId:data.clientMutationId,date:day};
    };
    renderV10OperationsHome([event]);
  });
  const done = page.locator('[data-today-meet-done]');
  await done.click();
  await expect(done).toBeEnabled();
  await done.click();
  await expect(done).toHaveCount(0);
  expect(await page.evaluate(()=>window.acknowledgements.map(item=>item.clientMutationId))).toEqual(['sample-save','sample-save']);
  await page.evaluate(()=>{
    const events = window.globalCalendar.getEvents();
    todayPostgres.meetDone = {mode:'sheets',day:'2026-10-16',keys:[todayMeetDoneKey(events[0])]};
    renderV10OperationsHome(events);
  });
  await expect(done).toHaveCount(0);
});
