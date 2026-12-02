const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { resolveLocalBackendAction } = require('../scripts/local-network-policy');
const calendar = fs.readFileSync(path.join(__dirname, 'fixtures/fullcalendar.global.min.js'), 'utf8');

test('shipped identity browser stays compact and searches every loaded dog locally', async ({ page, baseURL }, info) => {
  const writes = [], errors = [];
  await installReadOnlyRuntime(page, writes);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${baseURL}/directory.html?compactIdentityFixture=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true' && window.WAFFLE_PHASE4_BOOKING?.openReturningBooking);
  await page.evaluate(() => {
    const original = window.queryAppsScript;
    window.identityRuntimeReads = [];
    window.queryAppsScript = async (payload, options) => {
      if (['list_dog_identities', 'get_dog_history'].includes(payload.action)) window.identityRuntimeReads.push(payload.action);
      if (payload.action === 'list_dog_identities') return { result: 'success', identities: Array.from({ length: 40 }, (_, i) => ({
        dogId: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i + 1).padStart(12, '0')}`,
        dogNumber: String(i + 1).padStart(5, '0'), dogName: i === 16 ? 'Fixture Luna' : `Guest ${i + 1}`,
        breed: 'Pug', ownerName: `Synthetic owner ${i + 1}`
      })) };
      return original(payload, options);
    };
  });
  await page.evaluate(() => window.WAFFLE_PHASE4_BOOKING.openReturningBooking({ dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000017', dogName: 'Fixture Luna', breed: 'Pug', ownerName: 'Synthetic owner 17' }));
  const browser = page.locator('#p4IdentityBrowser');
  await expect(page.locator('#p4DogIdentity')).toHaveValue('aaaaaaaa-aaaa-4aaa-8aaa-000000000017');
  await expect(browser).not.toHaveAttribute('open', '');
  await expect(page.locator('#p4BookingContext')).toContainText('Dog ID #00017');
  await page.locator('#p4Start').fill('2026-12-15');
  await page.locator('#p4End').fill('2026-12-20');
  await expect(page.locator('#p4BookingContext [data-p4-context-new-dates]')).toBeVisible();
  await expect(page.locator('#p4BookingContext [data-p4-context-new-dates]')).toContainText('New stay 15 Dec 2026–20 Dec 2026');
  const before = await page.evaluate(() => window.identityRuntimeReads.slice());
  for (const width of [320, 390, 1440]) for (const dark of [false, true]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(dark => document.body.classList.toggle('dark-theme', dark), dark);
    await expect(browser).not.toHaveAttribute('open', '');
    await expect(page.locator('#p4Start')).toHaveValue('2026-12-15');
    await expect(page.locator('#p4End')).toHaveValue('2026-12-20');
    if (process.env.WAFFLE_CAPTURE_UI_EVIDENCE === '1' && info.project.name === 'chromium') {
      const folder = path.resolve(__dirname, '../output/compact-dog-picker/screenshots');
      fs.mkdirSync(folder, { recursive: true });
      await page.locator('#p4BookingContext').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(folder, `compact-identity-${width}-${dark ? 'dark' : 'light'}.png`) });
    }
    await browser.locator(':scope > summary').click();
    await expect(page.locator('#p4IdentityCards [data-p4-identity]')).toHaveCount(12);
    await expect(page.locator('#p4IdentityResultCount')).toContainText('40');
    await page.locator('#p4IdentityShowMore').click();
    await expect(page.locator('#p4IdentityCards [data-p4-identity]')).toHaveCount(24);
    await page.locator('#p4IdentitySearch').fill('#00040');
    await expect(page.locator('#p4IdentityCards [data-p4-identity]')).toHaveCount(1);
    await expect(page.locator('#p4IdentityCards [data-p4-identity]')).toHaveAttribute('data-p4-identity', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000040');
    await page.locator('#p4IdentityClearSearch').click();
    await expect(page.locator('#p4IdentitySearch')).toBeFocused();
    await expect(page.locator('#p4IdentityCards [data-p4-identity]')).toHaveCount(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const targets = await page.locator('#p4IdentityBrowser > summary, #p4IdentityShowMore, #p4LoadDogIdentities').evaluateAll(elements => elements.filter(el => el.getClientRects().length).map(el => ({ height: el.getBoundingClientRect().height, overflow: el.scrollWidth > el.clientWidth + 1 })));
    expect(targets.every(target => target.height >= 44 && !target.overflow)).toBe(true);
    await browser.locator(':scope > summary').click();
  }
  expect(await page.evaluate(() => window.identityRuntimeReads)).toEqual(before);
  expect(await page.locator('#p4DogIdentity').inputValue()).toBe('aaaaaaaa-aaaa-4aaa-8aaa-000000000017');
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('shipped rebooking keeps dates, optional tools and validation reachable without extra reads', async ({ page, baseURL }, info) => {
  const writes = [], errors = [];
  await installReadOnlyRuntime(page, writes);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${baseURL}/directory.html?simplerRebookingFixture=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true' && window.WAFFLE_PHASE4_BOOKING?.openReturningBooking);
  await page.evaluate(() => {
    const original = window.queryAppsScript;
    window.rebookingReads = [];
    window.queryAppsScript = async (payload, options) => {
      if (['list_dog_identities', 'get_dog_history', 'get_guest_profile', 'get_guest_belongings'].includes(payload.action)) window.rebookingReads.push(payload.action);
      if (payload.action === 'list_dog_identities') return { result: 'success', identities: [{ dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', dogNumber: '00017', dogName: 'Fixture Luna', breed: 'Pug', ownerName: 'Alex Example' }] };
      return original(payload, options);
    };
  });
  for (const width of [320, 390, 1440]) for (const dark of [false, true]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(dark => document.body.classList.toggle('dark-theme', dark), dark);
    await page.evaluate(() => window.WAFFLE_PHASE4_BOOKING.openReturningBooking({ dogName: 'Fixture Luna', dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ownerName: 'Alex Example', phone: '0400000000' }));
    await expect(page.locator('#p4DogIdentity')).toHaveValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    await expect(page.locator('#p4BookingContext')).toContainText('Dog ID #00017');
    const enquiry = page.locator('#p4EnquiryTools'), guest = page.locator('#p4GuestDetails');
    await expect(enquiry).not.toHaveAttribute('open', '');
    await expect(guest).not.toHaveAttribute('open', '');
    await expect(page.locator('#p4Start')).toBeVisible();
    await expect(page.locator('#p4End')).toBeVisible();
    const before = await page.evaluate(() => window.rebookingReads.slice());
    await enquiry.locator(':scope > summary').click();
    await page.locator('#p4Paste').fill('Unsaved enquiry reference');
    await enquiry.locator(':scope > summary').click();
    await enquiry.locator(':scope > summary').click();
    await expect(page.locator('#p4Paste')).toHaveValue('Unsaved enquiry reference');
    await enquiry.locator(':scope > summary').click();
    await guest.locator(':scope > summary').click();
    await expect(page.locator('#p4Phone')).toHaveValue('0400000000');
    await guest.locator(':scope > summary').click();
    expect(await page.evaluate(() => window.rebookingReads)).toEqual(before);
    await page.locator('#p4SaveConfirmed').click();
    await expect(page.locator('#p4Start')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#p4Start')).toBeFocused();
    await expect(page.locator('#p4StartError')).toBeVisible();
    await page.locator('#p4Start').fill('2026-12-15');
    await page.locator('#p4End').fill('2026-12-10');
    await page.locator('#p4SaveConfirmed').click();
    await expect(page.locator('#p4End')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#p4End')).toBeFocused();
    await page.locator('#p4End').fill('2026-12-20');
    await expect(page.locator('#p4End')).not.toHaveAttribute('aria-invalid', 'true');
    const geometry = await page.locator('#p4Modal').evaluate(modal => ({
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      controls: [...modal.querySelectorAll('#p4EnquiryTools > summary, #p4GuestDetails > summary, #p4Start, #p4End')].map(el => ({ height: el.getBoundingClientRect().height, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }))
    }));
    expect(geometry.overflow).toBe(false);
    expect(geometry.controls.every(item => item.height >= 44 && item.scrollWidth <= item.clientWidth + 1)).toBe(true);
    if (process.env.WAFFLE_CAPTURE_UI_EVIDENCE === '1' && info.project.name === 'chromium') {
      const folder = path.resolve(__dirname, '../output/simpler-rebooking/screenshots');
      fs.mkdirSync(folder, { recursive: true });
      await page.locator('#p4BookingContext').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(folder, `rebooking-${width}-${dark ? 'dark' : 'light'}.png`) });
    }
    await page.locator('#p4Modal [data-p4-close]').click();
  }
  expect(await page.evaluate(() => window.rebookingReads.filter(action => action === 'get_dog_history'))).toEqual([]);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

async function installReadOnlyRuntime(page, writes) {
  await page.route('**/*', async route => {
    const req = route.request(), url = req.url();
    if (!['GET', 'HEAD'].includes(req.method())) {
      writes.push(req.method());
      return route.fulfill({ status: 405, body: 'Read-only fixture' });
    }
    if (url.includes('docs.google.com/spreadsheets') && url.includes('output=csv')) {
      return route.fulfill({ contentType: 'text/csv', body: 'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type,Source,Dog ID,Stay ID,Dog Number\n' });
    }
    if (url.includes('cdn.jsdelivr.net') && url.includes('fullcalendar')) {
      return route.fulfill({ contentType: 'application/javascript', body: calendar });
    }
    if (url.includes('script.google')) {
      const resolved = resolveLocalBackendAction({ method: req.method(), url });
      if (!resolved.policy.allowed && resolved.action !== 'get_business_name') {
        writes.push(resolved.action);
        return route.fulfill({ status: 403, body: 'Read-only fixture' });
      }
      const callback = new URL(url).searchParams.get('callback');
      const response = { result: 'success', bookings: [], records: [], summaries: [], identities: [], totalPastStays: 0 };
      return route.fulfill({ contentType: 'application/javascript', body: callback ? `${callback}(${JSON.stringify(response)});` : JSON.stringify(response) });
    }
    if (/^https?:/.test(url) && new URL(url).hostname !== '127.0.0.1') {
      return route.fulfill({ body: '', contentType: req.resourceType() === 'script' ? 'application/javascript' : 'text/css' });
    }
    return route.continue();
  });
}

test('the shipped loader opens Multiple visits from Add and restores a reusable menu', async ({ page, baseURL }, testInfo) => {
  const writes = [];
  await installReadOnlyRuntime(page, writes);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`${baseURL}/directory.html?bookingPlanRuntime=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true' && window.WAFFLE_PHASE4_BOOKING?.openPlan && window.WAFFLE_BOOKING_PLAN?.createPlan);
    const add = width < 768 ? page.locator('#wh75MobileBottomNav [data-wh78-quick-add]') : page.locator('#v10QuickAddButton');
    await add.click();
    const sheet = page.locator('#v10QuickAddSheet');
    await expect(sheet).toBeVisible();
    await page.locator('[data-v10-quick-action="visit-plan"]').click();
    await expect(sheet).toBeHidden();
    const modal = page.getByRole('dialog', { name: 'Multiple visits' });
    await expect(modal).toBeVisible();
    await expect(page.locator('#p4PlanDisclosure')).toHaveAttribute('open', '');
    await expect(page.locator('#p4Modal')).toBeHidden();
    await page.locator('#p4Source').selectOption('MadPaws');
    await page.locator('#p4PlanOwner').fill('Fixture owner');
    const captureRuntime = process.env.WAFFLE_CAPTURE_UI_EVIDENCE === '1' && ['chromium', 'chromium-390'].includes(testInfo.project.name);
    const evidenceDir = path.resolve(__dirname, '..', 'output', 'releases', '2026.10.22.01', 'evidence');
    if (captureRuntime) {
      fs.mkdirSync(evidenceDir, { recursive: true });
      const darkOwner = width === 1440;
      await page.evaluate(dark => document.body.classList.toggle('dark-theme', dark), darkOwner);
      await page.screenshot({ path: path.join(evidenceDir, `runtime-owner-${width}-${darkOwner ? 'dark' : 'light'}.png`), fullPage: true });
    }
    await page.locator('#p4Dog').fill('Unsaved fixture guest');
    if (captureRuntime) {
      const darkDogs = width === 390;
      await page.evaluate(dark => document.body.classList.toggle('dark-theme', dark), darkDogs);
      await page.screenshot({ path: path.join(evidenceDir, `runtime-dogs-${width}-${darkDogs ? 'dark' : 'light'}.png`), fullPage: true });
      await page.evaluate(() => document.body.classList.remove('dark-theme'));
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await modal.getByRole('button', { name: 'Close multiple visits' }).click();
    await expect(modal).toBeHidden();
    await expect(add).toBeFocused();
    await add.click();
    await expect(sheet).toBeVisible();
    await expect(sheet).not.toHaveAttribute('aria-hidden', 'true');
    await page.locator('[data-v10-quick-action="visit-plan"]').click();
    await expect(page.locator('#p4Dog')).toHaveValue('Unsaved fixture guest');
    await expect(page.locator('#p4PlanOwner')).toHaveValue('Fixture owner');
    await page.locator('#p4PlanPhone').fill('0400000000');
    await page.locator('#p4Breed').fill('Pug');
    await page.locator('#p4PlanAddDog').click();
    await page.locator('#p4PlanMode').selectOption('same-day');
    await page.locator('#p4PlanStart').fill('2026-11-02');
    await page.locator('#p4PlanUntil').fill('2026-11-16');
    await page.locator('#p4PlanWeekly').click();
    await modal.getByRole('button', { name: 'Review visits' }).click();
    await expect(page.locator('[data-p4-review-count]')).toHaveText('1 pet · 3 dates · 3 total stays');
    await expect(page.locator('[data-p4-review-visit]')).toHaveCount(3);
    await expect(page.locator('#p4PlanRows')).toBeHidden();
    await expect(page.locator('.p4-plan-review-contact')).toHaveCount(1);
    if (captureRuntime) {
      await page.evaluate(dark => document.body.classList.toggle('dark-theme', dark), width === 390);
      await page.screenshot({ path: path.join(evidenceDir, `runtime-review-${width}.png`), fullPage: true });
    }
    expect(await page.locator('.p4-plan-review').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await modal.getByRole('button', { name: 'Close multiple visits' }).click();
  }
  expect(writes).toEqual([]);
});


test('the shipped booking modal keeps returning Care compact, editable and reachable', async ({ page, baseURL }, testInfo) => {
  const writes = [];
  await installReadOnlyRuntime(page, writes);
  for (const width of [320, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(baseURL + '/directory.html?returningCareRuntime=1', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true' && window.WAFFLE_PHASE4_BOOKING?.openPlan);
    await page.evaluate(() => {
      const query = window.queryAppsScript, dogId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      window.returningRuntimeReads = [];
      const readFixture = async (payload, options) => {
        if (!['list_dog_identities', 'get_dog_history'].includes(payload.action)) return query(payload, options);
        window.returningRuntimeReads.push(payload.action);
        if (payload.action === 'list_dog_identities') return { result: 'success', identities: [{ dogId, dogNumber: '00017', dogName: 'Fixture Luna', breed: 'Pug', ownerName: 'Alex Example' }] };
        return { result: 'success', history: {
          previousStays: [{ stayId: 'fixture-prior', stayKey: 'Fixture Luna|2026-10-01|2026-10-06', startDate: '2026-10-01', endDate: '2026-10-06' }],
          latestCompletedProfile: { sourceDogId: dogId, sourceStayId: 'fixture-prior', sourceStayKey: 'Fixture Luna|2026-10-01|2026-10-06', sourceStartDate: '2026-10-01', sourceEndDate: '2026-10-06', intakeAttributes: { feedingTimes: '7 am and 5 pm', foodAllergies: 'Chicken', sleepLocation: 'Own bed' }, riskFlags: { foodAllergy: true, escapeRisk: false } }
        } };
      };
      window.queryAppsScript = readFixture;
      if (window.queryAppsScript !== readFixture) throw new Error('Read-only fixture hook unavailable');
    });
    const add = width < 768 ? page.locator('#wh75MobileBottomNav [data-wh78-quick-add]') : page.locator('#v10QuickAddButton');
    await add.click();
    await page.locator('[data-v10-quick-action="visit-plan"]').click();
    const modal = page.getByRole('dialog', { name: 'Multiple visits' });
    await expect(modal).toBeVisible();
    await page.locator('#p4Source').selectOption('MadPaws');
    await page.locator('#p4PlanOwner').fill('Alex Example');
    await modal.locator('#p4IdentityBrowser > summary').click();
    await expect(page.locator('#p4DogIdentity option[value="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]')).toHaveCount(1);
    await page.locator('#p4DogIdentity').selectOption('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(await page.evaluate(() => window.returningRuntimeReads.filter(action => action === 'get_dog_history').length)).toBe(0);
    await expect(page.locator('#p4CareConfirm')).toHaveCount(0);
    const loadCare = page.locator('[data-p4-load-saved-care]');
    await loadCare.scrollIntoViewIfNeeded();
    const idleLayout = await loadCare.evaluate(node => {
      const r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { height: r.height, reachable: hit === node || node.contains(hit), overflow: document.documentElement.scrollWidth > innerWidth };
    });
    expect(idleLayout.height).toBeGreaterThanOrEqual(44);
    expect(idleLayout.reachable).toBe(true);
    expect(idleLayout.overflow).toBe(false);
    await page.screenshot({ path: testInfo.outputPath(`returning-optional-review-${width}.png`) });
    await page.locator('[data-p4-load-saved-care]').click();
    await expect(page.locator('.p4-care-disclosure')).toHaveAttribute('open', '');
    await page.locator('.p4-care-disclosure summary').click();
    const source = page.locator('.p4-care-source'), summary = page.locator('.p4-care-disclosure summary');
    await expect(source).toContainText('Dog ID #00017');
    await expect(source).toContainText('From stay ending 6 Oct 2026');
    await expect(page.locator('#p4CareConfirm')).toBeHidden();
    await source.scrollIntoViewIfNeeded();
    if (testInfo.project.name === 'chromium') {
      const dir = path.resolve(__dirname, '..', 'output', 'releases', '2026.10.22.03', 'evidence');
      fs.mkdirSync(dir, { recursive: true });
      await page.screenshot({ path: path.join(dir, 'runtime-returning-care-' + width + '.png') });
    }
    const readsBefore = await page.evaluate(() => window.returningRuntimeReads.length);
    await summary.click();
    const feeding = page.locator('[data-p4-care-profile="feedingTimes"]');
    await feeding.fill('6:30 am and 5 pm');
    await page.locator('#p4CareConfirm').check();
    await summary.click();
    await expect(page.locator('[data-p4-care-decision]')).toHaveText('Reviewed care selected for copying.');
    await summary.click();
    await expect(feeding).toHaveValue('6:30 am and 5 pm');
    await expect(page.locator('#p4CareConfirm')).toBeChecked();
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.body.classList.toggle('dark-theme', dark), dark);
      await page.locator('#p4CareConfirm').scrollIntoViewIfNeeded();
      const layout = await modal.evaluate(node => {
        const confirm = node.querySelector('#p4CareConfirm').closest('label'), box = confirm.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        const body = node.querySelector('.p4-body').getBoundingClientRect();
        return { width: innerWidth, docWidth: document.documentElement.scrollWidth, height: box.height, hit: hit === confirm || confirm.contains(hit), inBody: box.top >= body.top - 1 && box.bottom <= body.bottom + 1 };
      });
      expect(layout.docWidth).toBeLessThanOrEqual(layout.width);
      expect(layout.height).toBeGreaterThanOrEqual(44);
      expect(layout.hit && layout.inBody, JSON.stringify(layout)).toBe(true);
    }
    await page.locator('#p4PlanAddDog').click();

    await expect(page.locator('#p4ReturningMini')).toBeHidden();
    await expect(page.locator('#p4PlanDogs [data-p4-plan-dog]')).toContainText('Fixture Luna');
    await expect(page.locator('#p4PlanDogs [data-p4-plan-dog]')).toContainText('Saved care selected');
    await page.locator('[data-p4-plan-edit-dog]').click();
    await expect(source).toBeVisible();
    await expect(page.locator('#p4CareConfirm')).toBeChecked();
    expect(await page.evaluate(() => window.returningRuntimeReads.length)).toBe(readsBefore);
    await modal.getByRole('button', { name: 'Close multiple visits' }).click();
    await expect(modal).toBeHidden();
  }
  expect(writes).toEqual([]);
});


test('returning booking context, date affordances and Enter handoff stay accurate during identity lookup', async ({ page, baseURL }) => {
  const writes = [];
  await installReadOnlyRuntime(page, writes);
  await page.goto(`${baseURL}/directory.html?rebookingRefinements=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true' && window.WAFFLE_PHASE4_BOOKING?.openReturningBooking);
  await page.evaluate(() => {
    window.identityLookupResolve = null;
    window.queryAppsScript = (payload) => payload.action === 'list_dog_identities' ? new Promise(resolve => { window.identityLookupResolve = resolve; }) : Promise.resolve({ result: 'success' });
    window.WAFFLE_PHASE4_BOOKING.openReturningBooking({ dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', dogName: 'Luna', ownerName: 'Alex <Owner>', dogNumber: 41 });
  });
  const context = page.locator('#p4BookingContext');
  await expect(context).toContainText('Alex <Owner>');
  await expect(context).toContainText('Dog ID #00041');
  await expect(context).not.toContainText('aaaaaaaa-aaaa');
  await expect(page.locator('#p4Start').locator('xpath=..')).toContainText('New check-in');
  await page.locator('#p4Start').fill('2026-12-15');
  await page.locator('#p4End').fill('2026-12-12');
  await expect(page.locator('#p4End')).toHaveAttribute('min', '2026-12-15');
  await expect(page.locator('#p4End')).toHaveValue('2026-12-12');
  await page.locator('#p4Start').fill('');
  await expect(page.locator('#p4End')).not.toHaveAttribute('min');
  await expect(page.locator('#p4PlanStart')).not.toHaveAttribute('min');
  const invalidEnter = await page.locator('#p4Start').evaluate(el => { el.focus(); const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); el.dispatchEvent(e); return { prevented: e.defaultPrevented, active: document.activeElement.id }; });
  expect(invalidEnter).toEqual({ prevented: false, active: 'p4Start' });
  await page.locator('#p4Start').fill('2026-12-15');
  await expect(context.locator('[data-p4-context-new-dates]')).toContainText('Review new dates');
  await page.locator('#p4Start').focus();
  const enterResult = await page.locator('#p4Start').evaluate(el => { const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }); el.dispatchEvent(e); return { prevented: e.defaultPrevented, active: document.activeElement.id }; });
  expect(enterResult).toEqual({ prevented: true, active: 'p4End' });
  await page.evaluate(() => {
    const start = document.querySelector('#p4Start'); start.focus();
    start.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }));
    window.imeKeptStart = document.activeElement === start;
    start.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ctrlKey: true }));
    window.modifierKeptStart = document.activeElement === start;
  });
  expect(await page.evaluate(() => [window.imeKeptStart, window.modifierKeptStart])).toEqual([true, true]);
  await page.evaluate(() => {
    document.querySelector('#p4Owner').value = 'Edited owner';
    document.querySelector('#p4Owner').dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#p4Start').value = '2026-12-15';
    document.querySelector('#p4End').value = '2026-12-15';
    document.querySelector('#p4End').dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(context.locator('[data-p4-context-new-dates]')).toContainText('New stay 15 Dec 2026 (Same-day stay)');
  await page.evaluate(() => window.identityLookupResolve({ result: 'success', identities: [{ dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', dogNumber: '00041', dogName: 'Luna', ownerName: 'Alex <Owner>' }] }));
  await expect(page.locator('#p4DogIdentity')).toHaveValue('__review__');
  await expect(context).toContainText('Alex <Owner>');
  await expect(context.locator('[data-p4-context-new-dates]')).toContainText('New stay 15 Dec 2026 (Same-day stay)');
  expect(writes).toEqual([]);
  await page.evaluate(() => window.WAFFLE_PHASE4_BOOKING.fill({ dogName: 'Fresh dog' }));
  await expect(page.locator('#p4BookingContext')).toBeHidden();
  await expect(page.locator('#p4Start').locator('xpath=..')).toContainText('Check-in');
  await page.evaluate(() => window.WAFFLE_PHASE4_BOOKING.fill({ dogName: 'Fresh dog', startDate: '2026-12-15', endDate: '2026-12-20' }));
  await expect(page.locator('#p4End')).toHaveAttribute('min', '2026-12-15');
  await expect(page.locator('#p4End')).toHaveValue('2026-12-20');
  await page.evaluate(() => window.WAFFLE_PHASE4_BOOKING.openReturningBooking({ dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', dogName: 'Luna', ownerName: 'Alex <Owner>', dogNumber: 41 }));
  await page.waitForFunction(() => typeof window.identityLookupResolve === 'function');
  await page.evaluate(() => window.identityLookupResolve({ result: 'success', identities: [
    { dogId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', dogNumber: '00041', dogName: 'Luna', ownerName: 'Alex <Owner>' },
    { dogId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', dogNumber: '00042', dogName: 'Luna', ownerName: 'Different owner' }
  ] }));
  await expect(page.locator('#p4DogIdentity')).toHaveValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  await expect(context).toContainText('Alex <Owner>');
  await expect(context).toContainText('Dog ID #00041');
  await expect(context.locator('owner')).toHaveCount(0);
  await expect(context).not.toContainText('aaaaaaaa-aaaa');
});

test('Quick Add routes to Multiple visits and Meet & Greet without a Reminder shortcut', async ({ page, baseURL }) => {
  const writes = [];
  await installReadOnlyRuntime(page, writes);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${baseURL}/index.html?quickAddFixture=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true' && window.WAFFLE_PHASE4_BOOKING?.openPlan);
  await page.evaluate(() => {
    window.meetSaves = [];
    sendPayloadToAppsScript = async payload => {
      window.meetSaves.push(payload);
      return { result: 'success' };
    };
  });

  const quickAdd = page.locator('#v10QuickAddButton');
  await quickAdd.click();
  const sheet = page.locator('#v10QuickAddSheet');
  await expect(sheet.locator('[data-v10-quick-action="reminder"]')).toHaveCount(0);
  await sheet.getByRole('button', { name: /Multiple visits/ }).click();
  const plan = page.getByRole('dialog', { name: 'Multiple visits' });
  await expect(plan.getByLabel('Owner name')).toBeFocused();
  await expect(page.locator('#p4Modal')).toBeHidden();
  await plan.getByRole('button', { name: 'Close multiple visits' }).click();
  await quickAdd.click();
  await sheet.getByRole('button', { name: /Meet & Greet/ }).click();

  const meet = page.locator('#customBookingModal');
  await expect(meet.getByRole('heading', { name: /New Meet & Greet/ })).toBeVisible();
  await meet.getByLabel('Pet name').fill('Fixture Luna');
  await meet.getByLabel('Owner name').fill('Alex Example');
  await meet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(meet.getByLabel('Contact number')).toBeFocused();
  expect(await page.evaluate(() => window.meetSaves)).toEqual([]);
  await meet.getByLabel('Contact number').fill('0412 345 678');
  await meet.locator('[data-v1112-source-value="MadPaws"]').click();
  await meet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.meetSaves[0])).toMatchObject({
    action: 'create', ownerName: 'Alex Example', phone: '0412 345 678', requestSource: 'MadPaws'
  });

  await page.evaluate(() => {
    const [meet] = JSON.parse(localStorage.getItem('temporaryMeetGreets'));
    openV10MeetGreetView({ ...meet, startStr: meet.start });
  });
  await expect(meet.locator('[data-meet-detail="owner"]')).toHaveText('Alex Example');
  await expect(meet.getByRole('link', { name: 'Call owner at 0412 345 678' })).toHaveAttribute('href','tel:0412345678');
  await meet.getByRole('button', { name: 'Create stay' }).click();
  await meet.getByRole('button', { name: 'Potential stay', exact: true }).click();
  const potential = page.locator('#potentialStayModal');
  await expect(potential.locator('#potOwnerName')).toHaveValue('Alex Example');
  await expect(potential.locator('#potPhone')).toHaveValue('0412 345 678');
  await expect(potential.locator('#potRequestSource')).toHaveValue('MadPaws');
  await expect(potential.locator('#potStartDate')).toHaveValue('');
  await potential.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.evaluate(() => {
    const [meet] = JSON.parse(localStorage.getItem('temporaryMeetGreets'));
    openV10MeetGreetView({ ...meet, startStr: meet.start });
  });
  await expect(meet.locator('#meetStayChoices')).toBeHidden();
  await meet.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(meet.getByLabel('Contact number')).toHaveValue('0412 345 678');
  await meet.getByLabel('Contact number').fill('+61 412 345 679');
  await meet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.meetSaves[1])).toMatchObject({
    action: 'update', ownerName: 'Alex Example', phone: '+61 412 345 679', requestSource: 'MadPaws'
  });
  await page.evaluate(() => {
    const event = parseCSVToEvents('Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type,Request Source\n,Fixture Luna,Pug,2026-11-23,2026-11-23,Alex Example,0412 345 679,,,Meet & Greet scheduled at 10:00,,Meet & Greet,MadPaws')[0];
    openV10MeetGreetView({ ...event, startStr: event.start });
  });
  await expect(meet.locator('[data-meet-detail="source"]')).toHaveText('MadPaws');
  await meet.getByRole('button', { name: 'Create stay' }).click();
  await meet.getByRole('button', { name: 'Confirmed boarding', exact: true }).click();
  const boarding = page.locator('#v108BoardingModal');
  await expect(boarding.locator('[data-v108-board="dogName"]')).toHaveValue('Fixture Luna');
  await expect(boarding.locator('[data-v108-board="ownerName"]')).toHaveValue('Alex Example');
  await expect(boarding.locator('[data-v111-request-source="boarding"]')).toHaveValue('MadPaws');
  await expect(boarding.locator('[data-v108-board="endDate"]')).toHaveValue('');
  await boarding.locator('[data-v108-board="startDate"]').fill('2027-02-01');
  await boarding.locator('[data-v108-board="endDate"]').fill('2027-02-03');
  await boarding.getByRole('button', { name: 'Create booking' }).click();
  await expect(boarding.locator('[data-v108-board-status]')).toContainText('Stay added');
  const boardingWrites = await page.evaluate(() => window.meetSaves.filter(action => action.action === 'create_boarding'));
  expect(boardingWrites).toHaveLength(1);
  expect(boardingWrites[0]).toMatchObject({
    dogName: 'Fixture Luna', ownerName: 'Alex Example', phone: '0412 345 679',
    requestSource: 'MadPaws', startDate: '2027-02-01', endDate: '2027-02-03'
  });
  expect(writes).toEqual([]);
});
