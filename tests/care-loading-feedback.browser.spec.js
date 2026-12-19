const {openGuestProfile} = require('./fixtures/open-guest-profile');
const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { resolveLocalBackendAction } = require('../scripts/local-network-policy');

const fullCalendar = fs.readFileSync(path.join(__dirname, 'fixtures', 'fullcalendar.global.min.js'), 'utf8');
const bookings = [
  { timestamp: '2026-09-18', dogName: 'Milo', breed: 'Border Collie', startDate: '2026-09-17', endDate: '2026-09-22', ownerName: 'Alex Owner', phone: '0400000001', notes: 'Saved Milo care note', bookingType: 'Boarding' },
  { timestamp: '2026-09-18', dogName: 'Nala', breed: 'Labrador', startDate: '2026-09-17', endDate: '2026-09-22', ownerName: 'Bea Owner', phone: '0400000002', notes: 'Saved Nala care note', bookingType: 'Boarding' }
];

const verifiedIntakeBooking = {...bookings[0],
  stayId:'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', dogId:'bbbbbbbb-bbbb-4bbb-8bbb-000000000001'};
const stayKey = booking => `${booking.dogName.toLowerCase()}|${booking.startDate}|${booking.endDate}`;
const csv = () => [
  'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type',
  ...bookings.map(b => [b.timestamp, b.dogName, b.breed, '17/09/2026', '22/09/2026', b.ownerName, b.phone, '', '', b.notes, '', b.bookingType].join(','))
].join('\n');

function profileRecord(key, label = 'Saved') {
  return { stayKey: key, intakeAttributes: { medicationInstructions: `${label} medication` }, intakeAttributesSource: 'Saved profile', riskFlags: {} };
}

function installReadOnlyRuntimeFixture(page, options = {}) {
  const profileCalls = new Map();
  const gates = new Map();
  const released = new Set();
  const release = (key, call = 1) => {
    const id = `${key}:${call}`;
    released.add(id);
    gates.get(id)?.();
  };
  const handler = async route => {
    const request = route.request();
    const url = request.url();
    if (!['GET', 'HEAD'].includes(request.method())) return route.fulfill({ status: 405, body: 'Read-only fixture blocked mutation' });
    if (url.startsWith('http://127.0.0.1:14474/')) return route.continue();
    if (url.includes('docs.google.com/spreadsheets') && url.includes('output=csv')) return route.fulfill({ status: 200, contentType: 'text/csv', body: csv() });
    if (url.includes('cdn.jsdelivr.net') && url.includes('fullcalendar')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: fullCalendar });
    if (url.includes('script.google.com')) {
      const params = new URL(url).searchParams;
      const callback = params.get('callback');
      let payload = {};
      try { payload = JSON.parse(params.get('payload') || '{}'); } catch (_) {}
      const resolved = resolveLocalBackendAction({ method: request.method(), url });
      const action = String(resolved.action || payload.action || params.get('action') || '');
      if (!resolved.policy.allowed) return route.fulfill({ status: 403, body: `Unapproved backend action blocked: ${resolved.policy.reason}` });
      let response;
      if (action === 'get_guest_directory') {
        response = {
          result: 'success',
          bookings: options.digitalIntakes?.some(record => record.stayId) ? [verifiedIntakeBooking, ...bookings.slice(1)] : bookings,
          summaries: options.summaryRecords || bookings.map(b => ({
            stayKey: stayKey(b),
            riskFlags: options.summaryRiskFlags?.(b) || {}
          })),
          digitalIntakes: options.digitalIntakes || [],
          legacyIntakes: options.legacyIntakes || []
        };
      } else if (action === 'get_guest_profile') {
        const key = String(payload.stayKey || '');
        const call = (profileCalls.get(key) || 0) + 1;
        profileCalls.set(key, call);
        const behavior = options.profileBehavior?.(key, call) || { kind: 'success', delay: 0 };
        if (behavior.kind === 'error') {
          const errorResponse = { result: 'error', error: behavior.message || 'fixture profile failure' };
          if (behavior.delay) await new Promise(resolve => setTimeout(resolve, behavior.delay));
          return route.fulfill({ status: 200, contentType: 'application/javascript', body: `${callback}(${JSON.stringify(errorResponse)});` });
        }
        const record = behavior.record || profileRecord(key, behavior.label || 'Fresh');
        if (options.digitalIntakes?.some(intake => intake.stayId && intake.stayKey === key)) {
          record.identity = { stayKey:key, stayId:verifiedIntakeBooking.stayId, dogId:verifiedIntakeBooking.dogId };
          record.resolution = { status:'resolved', method:'stable-identifiers' };
        }
        response = { result:'success', record };
        if ((options.holdProfile || behavior.hold) && behavior.kind === 'success' && !released.has(`${key}:${call}`)) {
          await new Promise(resolve => gates.set(`${key}:${call}`, resolve));
        }
        if (behavior.delay) await new Promise(resolve => setTimeout(resolve, behavior.delay));
      } else if (action === 'get_belongings') {
        response = {
          result: 'success',
          records: typeof options.belongingsRecords === 'function'
            ? options.belongingsRecords(payload)
            : (options.belongingsRecords || [])
        };
      }
      if (!response) response = { result: 'success', records: [], enabled: false };
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: `${callback}(${JSON.stringify(response)});` });
    }
    if (/^https?:/.test(url)) return route.fulfill({ status: 200, contentType: url.match(/\.css(?:\?|$)/) ? 'text/css' : 'image/svg+xml', body: url.match(/\.css(?:\?|$)/) ? '' : '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="#ddd"/></svg>' });
    return route.continue();
  };
  return { profileCalls, handler, release };
}

async function openDirectory(page, baseURL, fixture, colorScheme = 'light') {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme });
  await page.clock.setFixedTime(new Date('2026-09-18T12:00:00Z'));
  await page.addInitScript(mode => localStorage.setItem('theme', mode), colorScheme);
  await page.route('**/*', fixture.handler);
  await page.goto(`${baseURL}/directory.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true');
  await expect(page.locator('.directory-card[data-directory-stay-key]')).toHaveCount(2);
}

async function openProfile(page, dogName = 'Milo') {
  const card = page.locator(`.directory-card[data-directory-dog-name="${dogName}"]`);
  await openGuestProfile(card.locator('[data-open-directory-profile]'));
  await expect(card).toHaveClass(/is-profile-active/);
  return card;
}

async function seedProfileCache(page, key, label = 'Cached') {
  await page.evaluate(async ({ key, record }) => {
    if (typeof putWaffleCachedResponse !== 'function') throw new Error('actual Waffle cache helper is unavailable');
    await putWaffleCachedResponse(`directory:profile:${key}`, { result: 'success', record });
  }, { key, record: profileRecord(key, label) });
}

async function assertFeedbackStyles(status) {
  const actual = await status.evaluate(element => {
    const style = getComputedStyle(element);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    const luminance = color => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const rgb = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map(value => {
        value /= 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    };
    const foreground = luminance(style.color);
    const background = luminance(style.backgroundColor);
    return {
      contrast: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
      fontSize: parseFloat(getComputedStyle(element.querySelector('.directory-profile-read-status-message')).fontSize),
      busyAncestor: Boolean(element.closest('[aria-busy="true"]'))
    };
  });
  expect(actual.contrast).toBeGreaterThanOrEqual(4.5);
  expect(actual.fontSize).toBeGreaterThanOrEqual(12);
  expect(actual.busyAncestor).toBe(false);
}

for (const colorScheme of ['light', 'dark']) {
  test(`cold delayed profile success exposes loading and fresh states (${colorScheme})`, async ({ page, baseURL }) => {
    const fixture = installReadOnlyRuntimeFixture(page, { holdProfile: true, profileBehavior: () => ({ kind: 'success' }) });
    await openDirectory(page, baseURL, fixture, colorScheme);
    if (colorScheme === 'light') {
      await page.locator('[data-directory-dog-name="Milo"] [data-directory-tile-photo]').evaluate(shell => {
        const image = document.createElement('img');
        image.src = 'https://fixture.invalid/milo.svg';
        shell.appendChild(image);
      });
    }
    const loaderRoot = page.locator('html');
    await expect(loaderRoot).toHaveAttribute('data-palz-loading', 'done');
    const previousAnimation = await loaderRoot.getAttribute('data-palz-loading-animation');
    const card = await openProfile(page);
    const dashboard = page.locator('.directory-dashboard-fused');
    const loadingScreen = dashboard.locator('[data-care-profile-loading-screen]');
    await expect(loaderRoot).not.toHaveAttribute('data-palz-loading-animation', previousAnimation);
    await expect(dashboard).toHaveAttribute('data-care-profile-loading', 'true');
    await expect(loadingScreen.locator('.palz-loading-label')).toHaveText('Loading Milo’s Care Profile…');
    await expect(loadingScreen.getByRole('img', { name: 'Palz Stay' })).toBeVisible();
    await expect(loadingScreen.locator('.palz-loading-progress')).toBeVisible();
    const portrait = loadingScreen.locator('.care-profile-loading-portrait');
    await expect(portrait).toBeVisible();
    if (colorScheme === 'light') await expect(portrait.locator('img')).toHaveAttribute('src', 'https://fixture.invalid/milo.svg');
    else await expect(portrait.locator('img')).toHaveCount(0);
    if (process.env.PALZ_LOADER_SCREENSHOT && colorScheme === 'light') await loadingScreen.screenshot({path: process.env.PALZ_LOADER_SCREENSHOT});
    await expect(page.locator('.v1082-stay-panels')).toBeHidden();
    const details = card.locator('[data-directory-detail="profile"]');
    const status = details.locator('[data-directory-profile-read-status]');
    await expect(status).toHaveAttribute('data-state', 'loading');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await expect(status).toHaveAttribute('aria-atomic', 'true');
    const host = details.locator('[data-directory-intake-attributes]');
    await expect(host).toHaveAttribute('aria-busy', 'true');
    fixture.release(await card.getAttribute('data-directory-stay-key'));
    await expect(status).toHaveAttribute('data-state', 'fresh', { timeout: 2_000 });
    await expect(host).toHaveAttribute('aria-busy', 'false');
    await expect(details.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Fresh medication');
    await expect(dashboard).toHaveAttribute('data-care-profile-loading', 'false');
    await expect(page.locator('.v1082-stay-panels')).toBeVisible();
    const filters = page.getByRole('tablist', { name: 'Filter guests by stay status', includeHidden: true });
    await expect(filters).toBeHidden();
    await page.locator('#directoryProfileBackBar button').first().click();
    await expect(filters).toBeVisible();
  });
}

test('the Care profile opens with intake still pending and shares the in-flight Stay ID read', async ({ page, baseURL }) => {
  const booking = verifiedIntakeBooking;
  const intake = { ...booking, stayKey: stayKey(booking), status:'Awaiting Owner', token:'fixture-token' };
  const fixture = installReadOnlyRuntimeFixture(page, { holdProfile:true, digitalIntakes:[intake] });
  await openDirectory(page, baseURL, fixture);
  await page.evaluate(record => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    delete directoryIntakeStatusCache[directoryIntakeSlot(card)];
    const read = window.queryAppsScript;
    window.intakeRequests = [];
    window.queryAppsScript = (payload, options) => {
      if (payload.action !== 'get_intake_statuses') return read(payload, options);
      window.intakeRequests.push(payload);
      return new Promise(resolve => {
        window.finishIntake = () => resolve({result:'success', records:[record]});
      });
    };
  }, intake);

  const card = await openProfile(page);
  const dashboard = page.locator('.directory-dashboard-fused');
  await expect(dashboard).toHaveAttribute('data-care-profile-loading', 'true');
  await expect.poll(() => page.evaluate(() => window.intakeRequests.length)).toBe(1);

  await page.evaluate(() => {
    const card = document.querySelector('.directory-card.is-profile-active');
    window.repeatedIntakeRead = hydrateDirectoryIntakeStatuses({card, force:true});
  });
  fixture.release(intake.stayKey);
  await expect(dashboard).toHaveAttribute('data-care-profile-loading', 'false');
  await expect(page.locator('.v1082-stay-panels')).toBeVisible();
  expect(await page.evaluate(() => window.intakeRequests)).toEqual([
    {action:'get_intake_statuses', stayIds:[booking.stayId]}
  ]);

  await page.evaluate(() => {
    window.finishIntake();
    return window.repeatedIntakeRead;
  });
  await expect(card.locator('[data-directory-intake]')).toContainText('Awaiting owner');
});

test('Back closes the loading screen and a late profile read cannot restore the closed guest', async ({ page, baseURL }) => {
  const fixture = installReadOnlyRuntimeFixture(page, { holdProfile: true, profileBehavior: () => ({ kind: 'success' }) });
  await openDirectory(page, baseURL, fixture);
  const card = await openProfile(page);
  const key = await card.getAttribute('data-directory-stay-key');
  await expect(page.locator('.directory-dashboard-fused')).toHaveAttribute('data-care-profile-loading', 'true');
  await page.locator('#directoryBackToGuestsBtn').click();
  await expect(page.locator('.directory-dashboard-fused')).toHaveAttribute('data-care-profile-loading', 'false');
  await expect(page.locator('.directory-dashboard-fused')).not.toHaveClass(/is-profile-mode/);
  fixture.release(key);
  await expect(card.locator('[data-directory-detail="profile"] [data-directory-profile-read-status]')).toHaveAttribute('data-state', 'fresh', { timeout: 2_000 });
  await expect(page.locator('.directory-dashboard-fused')).not.toHaveClass(/is-profile-mode/);
  await expect(page.locator('[data-care-profile-loading-screen]')).toBeHidden();
});

test('saved cached profile stays visible while delayed fresh data arrives', async ({ page, baseURL }) => {
  const fixture = installReadOnlyRuntimeFixture(page, { holdProfile: true, profileBehavior: () => ({ kind: 'success', label: 'Fresh' }) });
  await openDirectory(page, baseURL, fixture);
  const card = page.locator('.directory-card[data-directory-dog-name="Milo"]');
  const key = await card.getAttribute('data-directory-stay-key');
  await seedProfileCache(page, key);
  await openGuestProfile(card.locator('[data-open-directory-profile]'));
  const details = card.locator('[data-directory-detail="profile"]');
  const status = details.locator('[data-directory-profile-read-status]');
  await expect(details.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Cached medication');
  await expect(status).toHaveAttribute('data-state', 'refreshing');
  await expect(details.locator('[data-directory-intake-attributes]')).toHaveAttribute('aria-busy', 'true');
  fixture.release(key);
  await expect(status).toHaveAttribute('data-state', 'fresh', { timeout: 2_000 });
  await expect(details.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Fresh medication');
});

test('cached profile failure preserves saved content and one retry succeeds', async ({ page, baseURL }) => {
  const fixture = installReadOnlyRuntimeFixture(page, { profileBehavior: (_key, call) => call === 1 ? { kind: 'error' } : { kind: 'success', label: 'Retried' } });
  await openDirectory(page, baseURL, fixture, 'dark');
  const card = page.locator('.directory-card[data-directory-dog-name="Milo"]');
  await seedProfileCache(page, await card.getAttribute('data-directory-stay-key'));
  await openGuestProfile(card.locator('[data-open-directory-profile]'));
  const details = card.locator('[data-directory-detail="profile"]');
  const status = details.locator('[data-directory-profile-read-status]');
  await expect(status).toHaveAttribute('data-state', 'error', { timeout: 2_000 });
  await assertFeedbackStyles(status);
  await expect(status.locator('[data-retry-directory-profile-read]')).toHaveCount(1);
  await expect(details.locator('[data-retry-directory-profile-read], [data-retry-directory-detail="profile"]')).toHaveCount(1);
  await expect(details.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Cached medication');
  await status.locator('[data-retry-directory-profile-read]').click();
  await expect(status).toHaveAttribute('data-state', 'fresh', { timeout: 2_000 });
  await expect(details.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Retried medication');
  await expect(status.locator('[data-retry-directory-profile-read]')).toHaveCount(0);
});

test('cold profile failure renders exactly one status retry and succeeds after retry', async ({ page, baseURL }) => {
  const fixture = installReadOnlyRuntimeFixture(page, { profileBehavior: (_key, call) => call === 1 ? { kind: 'error' } : { kind: 'success', label: 'Recovered' } });
  await openDirectory(page, baseURL, fixture);
  const card = await openProfile(page);
  const details = card.locator('[data-directory-detail="profile"]');
  const status = details.locator('[data-directory-profile-read-status]');
  await expect(status).toHaveAttribute('data-state', 'error', { timeout: 2_000 });
  await assertFeedbackStyles(status);
  await expect(status.locator('[data-retry-directory-profile-read]')).toHaveCount(1);
  await expect(details.locator('[data-retry-directory-profile-read], [data-retry-directory-detail="profile"]')).toHaveCount(1);
  const target = await status.locator('[data-retry-directory-profile-read]').boundingBox();
  // Layout engines can report a 44px CSS target as 43.999877px.
  expect(Math.round(target.height * 100) / 100).toBeGreaterThanOrEqual(44);
  expect(Math.round(target.width * 100) / 100).toBeGreaterThanOrEqual(44);
  await status.locator('[data-retry-directory-profile-read]').focus();
  await expect(status.locator('[data-retry-directory-profile-read]')).toBeFocused();
  await status.locator('[data-retry-directory-profile-read]').click();
  await expect(status).toHaveAttribute('data-state', 'fresh', { timeout: 2_000 });
  await expect(details.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Recovered medication');
});

test('status remains visible across care subtabs, Back stays usable, and late response cannot cross stays', async ({ page, baseURL }) => {
  const fixture = installReadOnlyRuntimeFixture(page, { profileBehavior: key => key.startsWith('milo|') ? { kind: 'success', hold: true, label: 'Late Milo' } : { kind: 'success', label: 'Nala' } });
  await openDirectory(page, baseURL, fixture);
  const miloKey = await page.locator('.directory-card[data-directory-dog-name="Milo"]').getAttribute('data-directory-stay-key');
  await seedProfileCache(page, miloKey);
  const milo = await openProfile(page, 'Milo');
  const miloStatus = milo.locator('[data-directory-profile-read-status]');
  await expect(miloStatus).toHaveAttribute('data-state', 'refreshing');
  await milo.locator('[data-profile-subtab="healthHome"]').click();
  await expect(milo.locator('[data-profile-subtab="healthHome"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(miloStatus).toBeVisible();
  await page.locator('#directoryBackToGuestsBtn').click();
  await expect(page.locator('.directory-dashboard-fused')).not.toHaveClass(/is-profile-mode/);
  const nala = await openProfile(page, 'Nala');
  await expect(nala.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Nala medication', { timeout: 2_000 });
  fixture.release(miloKey);
  await expect.poll(() => page.evaluate(key => directoryProfileDetailCache[key]?.intakeAttributes?.medicationInstructions, miloKey)).toBe('Late Milo medication');
  await expect(nala.locator('[data-intake-attribute="medicationInstructions"]')).toHaveValue('Nala medication');
  await page.locator('#directoryBackToGuestsBtn').focus();
  await expect(page.locator('#directoryBackToGuestsBtn')).toBeFocused();
  await page.locator('#directoryBackToGuestsBtn').click();
  await expect(page.locator('.directory-dashboard-fused')).not.toHaveClass(/is-profile-mode/);
});

test('Care Brief shows cached safety before the profile read and refreshes feeding and medication', async ({ page, baseURL }) => {
  const key = stayKey(bookings[0]);
  const fixture = installReadOnlyRuntimeFixture(page, {
    summaryRiskFlags: booking => booking.dogName === 'Milo' ? { foodAllergy: true } : {},
    profileBehavior: () => ({
      kind: 'success',
      record: {
        stayKey: key,
        intakeAttributes: {
          feedingTimes: '07:00 and 17:00',
          foodAmount: '1 cup',
          foodBrandType: `Sensitive formula with a gradual ten day transition from the previous food, mixed in measured portions at each meal`,
          walksPerDay: '2 walks',
          walkDuration: '30 minutes each',
          medicationInstructions: 'Give one tablet with dinner. If appetite changes, do not repeat the dose; call the owner before the next meal. Keep the medicine in its labelled pouch.'
        },
        intakeAttributesSource: 'Saved profile',
        riskFlags: { foodAllergy: true }
      }
    })
  });
  await openDirectory(page, baseURL, fixture, 'dark');
  const card = page.locator('.directory-card[data-directory-dog-name="Milo"]');
  const brief = card.locator('[data-directory-care-brief]');

  await expect(brief.locator('[data-care-brief-safety]')).toContainText('Food Allergy');
  await expect(brief.locator('[data-care-brief-feeding]')).toContainText('Loading with full profile');
  await expect(brief.locator('[data-care-brief-walks]')).toContainText('Loading with full profile');
  await expect(brief.locator('[data-care-brief-medication]')).toContainText('Loading with full profile');
  expect(fixture.profileCalls.get(key)).toBeUndefined();

  await openProfile(page);
  await expect(brief.locator('[data-care-brief-feeding] [data-care-brief-row="times"]')).toContainText('Times: 07:00 and 17:00');
  await expect(brief.locator('[data-care-brief-feeding] [data-care-brief-row="amount"]')).toContainText('Amount: 1 cup');
  const feedingRoutine = brief.locator('[data-care-brief-feeding] [data-care-routine-values]');
  const walkingRoutine = brief.locator('[data-care-brief-walks] [data-care-routine-values]');
  await expect(feedingRoutine.locator('details, summary')).toHaveCount(0);
  await expect(walkingRoutine.locator('details, summary')).toHaveCount(0);
  await expect(brief.locator('[data-care-brief-feeding]')).toBeVisible();
  await expect(brief.locator('[data-care-brief-walks]')).toBeVisible();
  await expect(brief.locator('.directory-care-owner-line')).toBeVisible();
  await expect(brief.locator('[data-care-brief-handover-note]')).toBeVisible();
  await expect(brief.locator('[data-care-brief-feeding] [data-care-brief-row="food"]')).toBeVisible();
  await expect(feedingRoutine).toContainText('Sensitive formula with a gradual ten day transition from the previous food, mixed in measured portions at each meal');
  await expect(brief.locator('[data-care-brief-walks] [data-care-brief-row="walks"]')).toContainText('Walks: 2 walks');
  await expect(brief.locator('[data-care-brief-walks] [data-care-brief-row="duration"]')).toContainText('Duration: 30 minutes each');
  await expect(brief.locator('[data-care-brief-medication]')).toHaveText('Give one tablet with dinner. If appetite changes, do not repeat the dose; call the owner before the next meal. Keep the medicine in its labelled pouch.');
  const essentialOrder = await brief.locator('.directory-care-brief-grid .directory-care-brief-item').evaluateAll(items => items.map(item => item.querySelector('h4')?.textContent?.trim()));
  expect(essentialOrder.slice(0, 3)).toEqual(['Safety', 'Medication', 'Feeding & walks']);
  await expect(brief.locator('[data-care-brief-freshness]')).toHaveAttribute('data-state', 'saved');
  await expect(brief.locator('[data-care-brief-freshness-summary]')).toHaveText('Saved · time unknown · Details');
  await expect(brief.locator('[data-care-brief-freshness-detail]')).toHaveText('Saved record · update time unknown');
  expect(fixture.profileCalls.get(key)).toBe(1);
});

test('Care overview labels saved values and keeps loading, empty, failed, and missing medication states distinct', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const miloKey = stayKey(bookings[0]);
  const nalaKey = stayKey(bookings[1]);
  let miloStage = 'populated';
  const fixture = installReadOnlyRuntimeFixture(page, {
    profileBehavior: (key, call) => {
      if (key === nalaKey) {
        return call === 1
          ? { kind: 'error', message: 'fixture cold read failure' }
          : { kind: 'success', record: { stayKey: key, identity: { stayKey: key }, resolution: { status: 'not_found' }, intakeAttributes: {} } };
      }
      if (miloStage === 'error') return { kind: 'error', message: 'fixture refresh failure' };
      return {
        kind: 'success',
        hold: call === 1,
        record: {
          stayKey: key,
          intakeAttributes: miloStage === 'populated'
            ? { feedingTimes: '7 am', foodAmount: '1 cup', medicationInstructions: 'No medications recorded' }
            : miloStage === 'partial'
              ? { feedingTimes: '7 am' }
            : {},
          intakeAttributesSource: 'Synthetic saved profile'
        }
      };
    }
  });
  await openDirectory(page, baseURL, fixture);
  const milo = await openProfile(page, 'Milo');
  const miloBrief = milo.locator('[data-directory-care-brief]');
  const miloStatus = milo.locator('[data-directory-profile-read-status]');
  await expect(miloBrief.locator('[data-care-brief-feeding]')).toHaveText('Loading with full profile…');
  await expect(miloBrief.locator('[data-care-brief-medication]')).toHaveText('Loading with full profile…');
  fixture.release(miloKey);
  await expect(miloStatus).toHaveAttribute('data-state', 'fresh');
  await expect(miloBrief.locator('[data-care-brief-feeding] [data-care-brief-row="times"]')).toContainText('Times: 7 am');
  await expect(miloBrief.locator('[data-care-brief-feeding] [data-care-brief-row="amount"]')).toContainText('Amount: 1 cup');
  await expect(miloBrief.locator('[data-care-brief-feeding] [data-care-brief-row="food"]')).toHaveCount(0);
  await expect(miloBrief.locator('[data-care-brief-walks]')).toHaveText('No walking instructions saved');
  await expect(miloBrief.locator('[data-care-brief-medication]')).toHaveText('No medications recorded');

  miloStage = 'empty';
  await page.evaluate(async () => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    await loadDirectoryProfileDetail(card, card.querySelector('[data-directory-detail="profile"]'), { force: true });
  });
  await expect(miloBrief.locator('[data-care-brief-feeding]')).toHaveText('No feeding or walking instructions saved');
  await expect(miloBrief.locator('[data-care-walks-subsection]')).toBeHidden();
  await expect(miloBrief.locator('[data-care-brief-medication]')).toHaveText('No medication instructions saved');

  miloStage = 'partial';
  await page.evaluate(async () => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    await loadDirectoryProfileDetail(card, card.querySelector('[data-directory-detail="profile"]'), { force: true });
  });
  await expect(miloBrief.locator('[data-care-brief-feeding] [data-care-brief-row="times"]')).toContainText('Times: 7 am');
  await expect(miloBrief.locator('[data-care-walks-subsection]')).toBeVisible();
  await expect(miloBrief.locator('[data-care-brief-walks]')).toHaveText('No walking instructions saved');

  miloStage = 'empty';
  await page.evaluate(async () => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    await loadDirectoryProfileDetail(card, card.querySelector('[data-directory-detail="profile"]'), { force: true });
  });

  miloStage = 'error';
  await page.evaluate(async () => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    await loadDirectoryProfileDetail(card, card.querySelector('[data-directory-detail="profile"]'), { force: true });
  });
  await expect(miloStatus).toHaveAttribute('data-state', 'error');
  await expect(miloBrief.locator('[data-care-brief-feeding]')).toHaveText('No feeding instructions saved');
  await expect(miloBrief.locator('[data-care-brief-medication]')).toHaveText('No medication instructions saved');
  await expect(miloBrief.locator('[data-care-brief-freshness]')).toContainText('Refresh failed');

  await page.locator('#directoryProfileBackBar .directory-profile-back-btn').click();
  const nala = await openProfile(page, 'Nala');
  const nalaBrief = nala.locator('[data-directory-care-brief]');
  const nalaStatus = nala.locator('[data-directory-profile-read-status]');
  await expect(nalaStatus).toHaveAttribute('data-state', 'error');
  await expect(nalaBrief.locator('[data-care-brief-feeding]')).toHaveText('Feeding details unavailable');
  await expect(nalaBrief.locator('[data-care-brief-medication]')).toHaveText('Medication details unavailable');
  await nala.locator('[data-retry-directory-profile-read]').click();
  await expect(nalaStatus).toHaveAttribute('data-state', 'not-found');
  await expect(nalaBrief.locator('[data-care-brief-feeding]')).toHaveText('No saved feeding instructions');
  await expect(nalaBrief.locator('[data-care-brief-walks]')).toHaveText('No saved walking instructions');
  await expect(nalaBrief.locator('[data-care-brief-medication]')).toHaveText('No saved medication instructions');

  await page.evaluate(() => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    const identity = getDirectoryProfileReadIdentity(card);
    directoryProfileDetailCache[identity.cacheKey] = {
      stayKey: identity.stayKey,
      intakeAttributes: {
        feedingTimes: 'Private feeding schedule',
        medicationInstructions: 'Private medication instructions'
      }
    };
    card.dataset.profileIdentityBlocked = identity.cacheKey;
    card.dataset.profileIdentityBlockedReason = 'conflict';
    card.querySelector('[data-directory-detail="profile"]').dataset.profileReadState = 'identity-conflict';
    renderDirectoryCareBrief(card);
  });
  await expect(miloBrief.locator('[data-care-brief-feeding]')).toHaveText('Care record needs identity review');
  await expect(miloBrief.locator('[data-care-brief-medication]')).toHaveText('Care record needs identity review');
  await expect(miloBrief).not.toContainText('Private feeding schedule');
  await expect(miloBrief).not.toContainText('Private medication instructions');
});

test('Records & forms shows resolved safety and document states with one primary next action', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const key = stayKey(bookings[0]);
  const fixture = installReadOnlyRuntimeFixture(page, {
    summaryRiskFlags: booking => booking.dogName === 'Milo' ? { foodAllergy: true } : {},
    digitalIntakes: [{ ...verifiedIntakeBooking, stayKey: key, status: 'Awaiting Owner', token: 'fixture-token' }],
    legacyIntakes: [{
      stayKey: key,
      count: 1,
      latest: {
        documentId: 'legacy-milo',
        dogName: 'Milo',
        uploadedAt: '2026-09-18T10:00:00Z',
        aiStatus: 'Review Required',
        conflictCount: 1,
        pdfUrl: 'https://example.test/milo.pdf'
      }
    }]
  });
  await openDirectory(page, baseURL, fixture);
  await openProfile(page, 'Milo');
  const card = page.locator('.directory-card[data-directory-dog-name="Milo"]');
  const records = card.locator('.directory-care-records-disclosure');
  await revealSecondaryTools(page);
  await records.locator('summary').click();

  const safety = records.locator('[data-directory-care]');
  const intake = records.locator('[data-directory-intake]');
  const legacy = records.locator('[data-directory-legacy]');
  await expect(safety).toContainText('Food Allergy');
  await expect(intake).toContainText('Awaiting owner');
  await expect(intake.locator('.directory-record-kicker')).toHaveText('Digital intake');
  await expect(intake.locator('[data-create-intake-link]')).toHaveAttribute('aria-label', 'Copy Milo intake link');
  await expect(legacy).toContainText('Legacy PDF on file');
  await expect(legacy.locator('.directory-record-kicker')).toHaveText('Legacy PDFs');
  await expect(legacy).toContainText(/Review/i);
  await expect(records.locator('.directory-record-next')).toHaveCount(0);
  await expect(legacy.locator('[data-care-record-upload]')).toHaveText('Upload PDF for OCR');
  await expect(legacy.locator('.is-primary')).toHaveCount(1);
  await expect(records).not.toContainText(/not uploaded|not sent/i);

  const narrowGeometry = await records.evaluate(root => {
    const body = root.querySelector('.directory-care-records-body');
    const actions = [...root.querySelectorAll('.directory-intake-action')];
    return {
      fits: body.scrollWidth <= body.clientWidth,
      targets: actions.map(item => {
        const rect = item.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      })
    };
  });
  expect(narrowGeometry.fits).toBe(true);
  expect(narrowGeometry.targets.every(rect => Math.round(rect.width * 100) / 100 >= 44 && Math.round(rect.height * 100) / 100 >= 44)).toBe(true);
});

test('missing records resolve to truthful empty states and preserve create/upload actions', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  const fixture = installReadOnlyRuntimeFixture(page);
  await openDirectory(page, baseURL, fixture);
  await openProfile(page, 'Milo');
  const card = page.locator('.directory-card[data-directory-dog-name="Milo"]');
  const records = card.locator('.directory-care-records-disclosure');
  await revealSecondaryTools(page);
  await records.locator('summary').click();
  await expect(records.locator('[data-directory-intake]')).toContainText('No digital intake on file');
  await expect(records.locator('[data-directory-intake] [data-create-intake-link]')).toHaveAttribute('aria-label', 'Create Milo intake link');
  await expect(records.locator('[data-directory-legacy]')).toContainText('No legacy PDF on file');
  await expect(records.locator('[data-directory-legacy] [data-care-record-upload]')).toHaveText('Upload PDF for OCR');
  await expect(records.locator('[aria-busy="true"]')).toHaveCount(0);
});

test('successful empty intake stays concise while the profile read is lazy and the existing edit action remains available', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const key = stayKey(bookings[0]);
  let profileStage = 'empty';
  const fixture = installReadOnlyRuntimeFixture(page, {
    profileBehavior: (requestedKey, call) => ({
      kind: 'success',
      hold: call === 1,
      record: {
        stayKey: requestedKey,
        intakeAttributes: profileStage === 'populated' ? { feedingTimes: '7 am and 5 pm' } : {},
        intakeAttributesSource: profileStage === 'populated' ? 'Synthetic saved profile' : ''
      }
    })
  });
  await openDirectory(page, baseURL, fixture);
  const card = await openProfile(page);
  const details = card.locator('[data-directory-detail="profile"]');
  const summary = details.locator('[data-intake-profile-summary]');
  const body = details.locator('[data-directory-intake-attributes]');
  const edit = details.locator('[data-toggle-profile-edit]');
  await expect(summary).toHaveText('Loading profile…');
  await expect(summary).toBeVisible();
  await expect(details.locator('[data-directory-profile-read-status]')).toHaveAttribute('data-state', 'loading');
  await expect(body).toContainText('Loading intake profile');
  await expect(body).toContainText("Only this dog's details are being requested.");
  await expect(edit).toBeVisible();
  fixture.release(key);
  await expect(details.locator('[data-directory-profile-read-status]')).toHaveAttribute('data-state', 'fresh');
  await expect(summary).toBeHidden();
  await expect(body.locator('.directory-profile-source-line')).toContainText('No intake saved yet');

  const foodTab = details.locator('[data-profile-subtab="foodWalks"]');
  for (const theme of ['light', 'dark']) {
    await page.locator('body').evaluate((element, isDark) => element.classList.toggle('dark-theme', isDark), theme === 'dark');
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
      const headingBounds = await details.locator('.directory-profile-section-heading').evaluate(element => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right };
      });
      expect(headingBounds.left).toBeGreaterThanOrEqual(-1);
      expect(headingBounds.right).toBeLessThanOrEqual(width + 1);
      await foodTab.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(edit).toBeFocused();
      const editFocus = await edit.evaluate(element => {
        const style = getComputedStyle(element);
        return { visible: element.getClientRects().length > 0, outline: style.outlineStyle, width: style.outlineWidth };
      });
      expect(editFocus.visible).toBe(true);
      expect(editFocus.outline).not.toBe('none');
      expect(parseFloat(editFocus.width)).toBeGreaterThan(0);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('body').evaluate(element => element.classList.remove('dark-theme'));

  await foodTab.click();
  await expect(foodTab).toHaveAttribute('aria-expanded', 'true');
  await edit.click();
  const draft = details.locator('[data-intake-attribute="feedingTimes"]');
  await draft.fill('Unsubmitted feeding draft');
  await foodTab.click();
  await expect(foodTab).toHaveAttribute('aria-expanded', 'false');
  await foodTab.click();
  await expect(foodTab).toHaveAttribute('aria-expanded', 'true');
  await expect(draft).toHaveValue('Unsubmitted feeding draft');

  profileStage = 'populated';
  await page.evaluate(async () => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    await loadDirectoryProfileDetail(card, card.querySelector('[data-directory-detail="profile"]'), { force: true });
  });
  expect(fixture.profileCalls.get(key)).toBeGreaterThan(1);
  await expect(summary).toBeVisible();
  await expect(summary).toHaveText('1 fields · Synthetic saved profile');
  await expect(details.locator('[data-profile-subtab="foodWalks"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(details.locator('[data-intake-attribute="feedingTimes"]')).toHaveValue('Unsubmitted feeding draft');

  profileStage = 'empty';
  await page.evaluate(async () => {
    const card = document.querySelector('.directory-card[data-directory-dog-name="Milo"]');
    await loadDirectoryProfileDetail(card, card.querySelector('[data-directory-detail="profile"]'), { force: true });
  });
  await expect(summary).toBeHidden();
  await expect(body.locator('.directory-profile-source-line')).toContainText('No intake saved yet');
  await expect(details.locator('[data-profile-subtab="foodWalks"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(details.locator('[data-intake-attribute="feedingTimes"]')).toHaveValue('Unsubmitted feeding draft');
  await expect(details.locator('[data-cancel-profile-edit]')).toBeVisible();
  expect(fixture.profileCalls.get(key)).toBeGreaterThan(1);
});

async function revealSecondaryTools(page) {
  const tools = page.locator('.directory-card.is-profile-active .directory-care-more-actions');
  await expect(tools.locator('.directory-care-more-actions-list')).toBeVisible();
}


test('simplified guest profile keeps care, records, belongings and photo actions reachable', async ({ page, baseURL }) => {
  const fixture = installReadOnlyRuntimeFixture(page);
  await openDirectory(page, baseURL, fixture);
  const card = await openProfile(page);
  const section = name => card.getByRole('button', { name, exact: true });
  await expect(card.locator('[data-directory-detail="profile"]')).toBeVisible();
  await expect(card.locator('[data-toggle-profile-edit]')).toBeVisible();
  await expect(card.locator('.v11160-desktop-tabs')).toBeHidden();
  await expect(card.locator('[data-care-brief-handover-note]')).toContainText('Saved Milo care note');
  await section('Emergency details').click();
  await expect(card.locator('[data-profile-subtab="healthHome"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('[data-directory-detail="profile"]')).toBeVisible();

  await section('Records').click();
  await expect(card.locator('.directory-care-records-disclosure')).toBeVisible();
  await expect(section('Refresh records')).toBeVisible();
  await section('Stay history').click();
  await expect(card.locator('[data-directory-main-panel="history"]')).toBeVisible();
  await section('Dog record').click();
  await expect(card.locator('[data-v110-panel="master"]')).toBeVisible();

  await section('Tools').click();
  await expect(card.locator('[data-directory-stay-contact]')).toBeVisible();
  await expect(section('Copy sitter summary')).toBeHidden();
  await card.getByText('More actions', { exact: true }).click();
  await expect(section('Copy sitter summary')).toBeVisible();
  await section('Belongings').click();
  await expect(card.locator('[data-directory-main-panel="belongings"]')).toBeVisible();
  await card.locator('[data-care-photo-options] > summary').click();
  await expect(section('View photo gallery')).toBeVisible();
  await section('View stay photos').click();
  await expect(card.locator('[data-v110-panel="media"]')).toBeVisible();
  await section('Overview').click();
  await expect(card.locator('[data-directory-detail="profile"]')).toBeVisible();
});
