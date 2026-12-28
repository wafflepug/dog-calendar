const {test, expect} = require('@playwright/test');
const {resolveLocalBackendAction} = require('../scripts/local-network-policy');

const today = '2026-12-21';
const captureTime = new Date(today + 'T12:00:00').getTime();
const csv = [
  'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type,Request Source,Dog ID,Dog Number,Stay ID',
  '2026-12-01,Waffle,Pug,2026-12-21,2026-12-24,Sample owner,0400000000,,,,,Boarding,Facebook,11111111-1111-4111-8111-111111111111,1,22222222-2222-4222-8222-222222222221',
  '2026-12-01,Scout,Collie,2026-12-21,2026-12-21,Sample owner,0400000000,,,Meet & Greet scheduled at 10:30,,Meet & Greet,Facebook,11111111-1111-4111-8111-111111111112,2,22222222-2222-4222-8222-222222222222'
].join('\n');
const potentials = [{id:'sheet_pot_4', dogName:'Bubbles', breed:'British Shorthair', species:'cat',
  startDate:'2026-12-23', endDate:'2026-12-24', stayId:'22222222-2222-4222-8222-222222222223'}];

async function fixture(page, blocked) {
  const reads = [];
  const writes = [];
  await page.clock.install({time:new Date(captureTime)});
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1') return route.continue();
    if (!['GET','HEAD'].includes(request.method())) return route.abort();
    if (url.hostname === 'docs.google.com' && url.searchParams.get('output') === 'csv') {
      reads.push('published-sheet');
      return route.fulfill({contentType:'text/csv', body:csv});
    }
    if (url.hostname !== 'script.google.com') return route.abort();
    const {action, policy} = resolveLocalBackendAction({method:request.method(),url:url.href});
    const requestData = JSON.parse(url.searchParams.get('payload') || '{}');
    if (!policy.allowed && action !== 'update') return route.abort();
    const response = {result:'success', records:[]};
    if (action === 'get_calendar_postgres') {
      reads.push(action);
      Object.assign(response,{source:blocked ? 'sheets' : 'postgres', verified:true, capturedAt:captureTime, csv, potentialStays:potentials});
    }
    if (action === 'get_potential_stays') {
      reads.push(action);
      response.records = potentials;
    }
    if (action === 'update') {
      writes.push(requestData);
      response.previousBooking = {...requestData, notes:'Meet & Greet scheduled at 10:30'};
      response.booking = {...requestData, notes:'Meet & Greet scheduled at ' + requestData.time};
    }
    const callback = url.searchParams.get('callback');
    return route.fulfill(callback
      ? {contentType:'application/javascript', body:`${callback}(${JSON.stringify(response)});`}
      : {json:response});
  });
  return {reads, writes};
}

for (const blocked of [false,true]) {
  const source = blocked ? 'sheets' : 'postgres';
  test(`Calendar uses ${source} and keeps the existing appointment edit route`, async ({page}, info) => {
    await page.setViewportSize({width:blocked ? 390 : 1440,height:900});
    const {reads,writes} = await fixture(page,blocked);
    await page.goto('/index.html?view=calendar');
    await expect(page.locator('body')).toHaveAttribute('data-calendar-read-source',source);
    await expect(page.locator('body')).toHaveAttribute('data-calendar-potential-source',source);
    const calendar = page.locator('.wh65-calendar');
    const events = calendar.locator('[data-wh65-event]');
    await expect(events.filter({hasText:'Waffle'}).first()).toBeVisible();
    await expect(events.filter({hasText:'Bubbles'}).first()).toBeVisible();
    await page.screenshot({path:info.outputPath('calendar.png')});
    await calendar.getByRole('button',{name:/Meet & Greet.*Scout/}).first().click();
    await expect(page.locator('#customBookingModal')).toBeVisible();
    await page.locator('[data-meet-edit]').click();
    await page.locator('#modalBookingTime').fill('11:00');
    await page.locator('#saveModalBtn').click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({action:'update', dogName:'Scout', time:'11:00', stayId:'22222222-2222-4222-8222-222222222222'});
    await expect(page.locator('#customBookingModal')).toBeHidden();
    await expect(calendar.getByRole('button',{name:/Meet & Greet.*11:00.*Scout/}).first()).toBeVisible();
    expect(reads[0]).toBe('get_calendar_postgres');
    expect(reads).not.toContain('published-sheet');
    expect(reads).not.toContain('get_potential_stays');
    if (blocked) await expect(page.locator('#booking-source-notice')).toContainText('Verified Google Sheets backup');
  });
}
