const {test, expect} = require('@playwright/test');
const {resolveLocalBackendAction} = require('../scripts/local-network-policy');

const rosterStart = ['2026-12-19','2026-12-23','2027-01-20','2026-12-12'];
const rosterEnd = ['2026-12-24','2026-12-27','2027-01-25','2026-12-15'];
const bookings = ['Waffle', 'Bubbles', 'Milo', 'Poppy'].map((dogName, index) => ({
  row: index + 2, dogName, breed: ['Pug', 'British Shorthair', 'Cavoodle', 'Border Collie'][index],
  species: index === 1 ? 'cat' : 'dog', bookingType: 'Boarding',
  dogId: '11111111-1111-4111-8111-11111111111' + index,
  stayId: '22222222-2222-4222-8222-22222222222' + index, dogNumber: String(index + 1),
  startDate: rosterStart[index], endDate: rosterEnd[index],
  stayKey: [dogName.toLowerCase(), rosterStart[index], rosterEnd[index]].join('|')
}));
const csv = [
  'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type,Dog ID,Dog Number,Stay ID,Species',
  ...bookings.map(b => ['',b.dogName,b.breed,b.startDate,b.endDate,'','','','','','',
    b.bookingType,b.dogId,b.dogNumber,b.stayId,b.species].join(','))
].join('\n');

for (const postgresAvailable of [true, false]) {
  test(`Guests renders each roster with ${postgresAvailable ? 'PostgreSQL' : 'Sheets fallback'}`, async ({page}, testInfo) => {
    const reads = [];
    await page.setViewportSize({width: postgresAvailable ? 390 : 1440, height: 900});
    await page.clock.install({time: new Date('2026-12-21T12:00:00')});
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET' && request.method() !== 'HEAD') return route.abort();
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname === 'docs.google.com' && url.searchParams.get('output') === 'csv') {
        return route.fulfill({contentType: 'text/csv', body: csv});
      }
      if (url.hostname !== 'script.google.com') return route.abort();
      const {action, policy} = resolveLocalBackendAction({method: request.method(), url: url.href});
      if (!policy.allowed) return route.abort();
      const payload = JSON.parse(url.searchParams.get('payload') || '{}');
      const response = {result: 'success', records: [], version: 'sample'};
      if (action === 'get_guest_roster_postgres') {
        reads.push(payload.roster);
        response.source = postgresAvailable ? 'postgres' : 'sheets';
        response.verified = true;
        response.capturedAt = new Date('2026-12-21T12:00:00').getTime();
      }
      if (action === 'get_guest_directory' || action === 'get_guest_roster_postgres' && payload.roster === 'active') {
        if (action === 'get_guest_directory') reads.push('active sheets');
        Object.assign(response, {bookings: bookings.slice(0,2), summaries: [],
          digitalIntakes: [], legacyIntakes: [], operations: []});
        if (action === 'get_guest_roster_postgres' || payload.includeLaterArrivals === true) response.laterArrivals = [bookings[2]];
      }
      if (action === 'get_past_guest_directory' || action === 'get_guest_roster_postgres' && payload.roster === 'past') {
        if (action === 'get_past_guest_directory') reads.push('past sheets');
        Object.assign(response, {bookings: [{...bookings[3], checkoutDate: bookings[3].endDate}],
          summaries: [], rosterOnly: true, totalPastStays: 1});
      }
      const callback = url.searchParams.get('callback');
      return route.fulfill(callback
        ? {contentType:'application/javascript', body:`${callback}(${JSON.stringify(response)});`}
        : {json: response});
    });
    await page.goto('http://127.0.0.1:4175/directory.html', {waitUntil: 'domcontentloaded'});
    const source = postgresAvailable ? 'postgres' : 'sheets';
    const dashboard = page.locator('.directory-dashboard-fused');
    await expect(dashboard).toHaveAttribute('data-guest-roster-source',source);
    await expect(page.locator('[data-directory-dog-name="Waffle"]').first()).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('guests-staying.png')});
    await page.locator('[data-v1082-stay-tab="future"]').click();
    await expect(dashboard).toHaveAttribute('data-guest-later-arrivals-source',source);
    await expect(page.locator('[data-directory-dog-name="Bubbles"]').first()).toBeVisible();
    await page.locator('[data-v11196-expand-later]').click();
    await expect(page.locator('[data-directory-dog-name="Milo"]').first()).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('guests-arriving.png')});
    await page.locator('[data-v1082-stay-tab="past"]').click();
    await expect(page.locator('#v1082PastStayPanel')).toHaveAttribute('data-guest-roster-source',source);
    await expect(page.locator('[data-directory-dog-name="Poppy"]').first()).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('guests-past.png')});
    expect(reads).toContain('active');
    expect(reads).toContain('past');
    if (!postgresAvailable) {
      expect(reads).not.toContain('active sheets');
      expect(reads).not.toContain('past sheets');
      await expect(page.locator('#booking-source-notice')).toContainText('Verified Google Sheets backup');
    }
  });
}
