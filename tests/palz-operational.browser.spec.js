const fs = require('node:fs');
const { test, expect } = require('@playwright/test');

const read = name => fs.readFileSync(name, 'utf8');
const section = (name, first, last) => {
  const source = read(name);
  const start = source.indexOf(first);
  const end = source.indexOf(last, start + first.length);
  if (start < 0 || end < 0) throw new Error('Could not find fixture entry points');
  return source.slice(start, end);
};

test.use({ viewport: { width: 360, height: 740 }, colorScheme: 'dark' });

test('Care rounds isolate same-name stays and require explicit medication confirmation', async ({ page }) => {
  await page.setContent('<body data-waffle-page="calendar"><div id="v10TodayAgenda"></div></body>');
  await page.addStyleTag({ content: section('waffle-runtime.css', '.palz-care-schedule {', '.palz-care-slot {') });
  await page.evaluate(() => {
    window.getLocalTodayDateString = () => '2026-12-10';
    window.getWaffleCachedResponse = async () => null;
    const tasks = [
      { eventId:'walk-a', stayId:'stay-a', dogId:'dog-a', stayKey:'milo|a', dogName:'Milo', type:'walk', date:'2026-12-10', time:'08:00', overdue:true },
      { eventId:'med-b', stayId:'stay-b', dogId:'dog-b', stayKey:'milo|b', dogName:'Milo', type:'medication', date:'2026-12-10', time:'10:00' },
      { eventId:'late', stayId:'stay-c', dogId:'dog-c', stayKey:'c', dogName:'Luna', type:'feeding', date:'2026-12-10', time:'10:01' }
    ];
    window.queryAppsScript = async ({action}) => action === 'get_today_care_schedule'
      ? {result:'success',time:'08:00',date:'2026-12-10',tasks:structuredClone(tasks)} : {result:'success',checks:[]};
    window.writes = [];
    window.sendPayloadToAppsScript = async payload => {
      window.writes.push(payload);
      const task = tasks.find(task => task.eventId === payload.eventId);
      task.completedAt = '2026-12-10T02:00:00Z';
      if (task.type === 'medication') throw Error('Connection dropped after write');
      return {result:'success',event:{...task,recordedAt:task.completedAt}};
    };
  });
  await page.addScriptTag({ path: 'care-schedule.js' });
  await page.getByText('Care rounds · 3 remaining').click();
  await page.getByRole('button', { name:'Start care round' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect((await dialog.boundingBox()).width).toBeLessThan(360);
  await expect(dialog.getByRole('link', {name:'View care instructions'})).toHaveAttribute('href', /stayId=stay-a/);
  await dialog.getByRole('button', {name:/Done for Milo/}).click();
  await expect(dialog.getByRole('link', {name:'View care instructions'})).toHaveAttribute('href', /stayId=stay-b/);
  await dialog.getByRole('button', {name:/Review medication/}).click();
  expect(await page.evaluate(() => window.writes.length)).toBe(1);
  await dialog.getByRole('button', {name:/Confirm given/}).click();
  await expect(dialog.getByRole('status')).toContainText('Save could not be confirmed');
  await dialog.getByRole('button', {name:/Check save status/}).click();
  await expect(dialog.getByRole('heading', {name:'Nothing due in the next two hours'})).toBeVisible();
  await expect(dialog).toContainText('Next up at 10:01 · Luna · Feeding');
  await dialog.getByRole('button', {name:'Full day'}).click();
  await expect(dialog.getByRole('link', {name:'View care instructions'})).toHaveAttribute('href', /stayId=stay-c/);
  expect(await page.evaluate(() => window.writes.map(({eventId,stayId,medicationConfirmed}) => [eventId,stayId,medicationConfirmed])))
    .toEqual([['walk-a','stay-a',false],['med-b','stay-b',true]]);
});

test('checking queued booking status reads the original receipt and never resubmits', async ({ page }) => {
  await page.setContent('<div><button type="button" id="save">Queued</button></div>');
  await page.evaluate(() => {
    window.requests = [];
    window.saved = false;
    window.v108QueueAll = async () => [{id:'mutation-a',status:'queued'}];
    window.queryAppsScript = async payload => {
      window.requests.push(payload);
      return {result:'success',saveStatus:window.saved ? 'saved' : 'unconfirmed'};
    };
  });
  await page.addScriptTag({ content: section('waffle-v10.8.js', 'function showBookingSaveCheck', 'async function v108SaveBoarding') });
  await page.evaluate(() => showBookingSaveCheck(document.getElementById('save'), {clientMutationId:'mutation-a',clientStayId:'stay-a'}));
  await page.getByRole('button', {name:'Check save status'}).click();
  await expect(page.getByRole('status')).toHaveText('Queued. Waiting for sync.');
  await page.evaluate(() => { window.saved = true; });
  await page.getByRole('button', {name:'Check save status'}).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  const request = {action:'get_booking_save_status', saveId:'mutation-a', stayId:'stay-a'};
  expect(await page.evaluate(() => window.requests)).toEqual([request,request]);
});

test('search distinguishes same-name stays with separate portraits and exact IDs', async ({ page }) => {
  await page.setContent('<header class="calendar-header-branding"></header>');
  await page.evaluate(() => {
    window.v10HomeThumbnailUrl = value => value;
    window.queryAppsScript = async ({action}) => {
      if (action !== 'get_guest_directory') return {bookings:[],summaries:[]};
      const bookings = [
        {stayId:'stay-a',dogId:'dog-a',dogNumber:'12',owner:'Alex',breed:'Kelpie'},
        {stayId:'stay-b',dogId:'dog-b',dogNumber:'#00013',owner:'Kai',breed:'Poodle'}
      ].map(row => ({...row,dogName:'Milo',stayKey:'milo|same-dates',startDate:'2026-12-10',endDate:'2026-12-11'}));
      return {bookings,summaries:bookings.map(row => ({stayId:row.stayId,stayKey:row.stayKey,dogPhoto:{previewUrl:'data:image/png,' + row.dogId}}))};
    };
  });
  await page.addScriptTag({ path:'waffle-v11.1.8.js' });
  await page.evaluate(() => window.WAFFLE_V1118.openSearch());
  const search = page.getByRole('searchbox', {name:'Search pets'});
  await search.fill('Milo');
  const rows = page.locator('[data-v1118-search-results] .v1118-search-result');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({hasText:'#00012'})).toContainText('Alex');
  await expect(rows.filter({hasText:'#00013'})).toContainText('10 Dec 2026 – 11 Dec 2026');
  await search.fill('#00013');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-stay-id', 'stay-b');
  await expect(rows.locator('img')).toHaveAttribute('src', 'data:image/png,dog-b');
});

test('a waitlisted request moves to the top when capacity opens', async ({ page }) => {
  await page.setContent('<p id="whHomePotentialsStatus"></p><div id="whHomePotentials"></div>');
  await page.evaluate(() => {
    window.escapeDashboardHtml = String;
    window.v10FormatDateLabel = String;
    window.v10EventRawDates = event => event.dates;
    window.getLocalTodayDateString = () => '2026-12-10';
    window.available = false;
    window.WAFFLE_PHASE4_CORE = {capacity:() => ({band:window.available ? 'green' : 'red'})};
    window.makePotentialKey = name => name;
    window.events = ['Nori','Pip'].map(dogName => ({
      extendedProps:{isPotential:true, dogName, stayId:dogName, waitlisted:dogName === 'Pip'},
      dates:{start:'2026-12-11',end:'2026-12-13'}
    }));
  });
  await page.addScriptTag({ content: section('waffle-app.js','function v10PotentialKeyFromEvent','function setV10MeetGreetMode') });
  await page.evaluate(() => renderV10PotentialPipeline(window.events));
  await expect(page.getByText('Waitlisted',{exact:true})).toBeVisible();
  await page.evaluate(() => { window.available = true; renderV10PotentialPipeline(window.events); });
  await expect(page.locator('#whHomePotentials article').first()).toContainText('Pip');
  await expect(page.getByText('Dates may be available',{exact:true})).toBeVisible();
});

test('return checklist loads on demand and a second sitter sees the saved items and photos', async ({browser}) => {
  const record = {result:'success',stayId:'stay-1',dogId:'dog-1',stayKey:'milo|1',photos:[{label:'Blue bed',previewUrl:'https://example.test/blue-bed.jpg'}],
    items:[{key:'beds',label:'Beds',description:'Blue bed',present:true,returned:false,revision:'',signature:'one'},
      {key:'leads',label:'Lead',description:'',present:true,returned:false,revision:'',signature:'two'}]};
  let reads = 0;
  async function sitter() {
    const page = await browser.newPage({viewport:{width:320,height:640}});
    await page.setContent('<main></main>');
    await page.exposeFunction('queryAppsScript', () => { reads++; return record; });
    await page.exposeFunction('sendPayloadToAppsScript', change => {
      expect(change).toMatchObject({action:'set_belonging_returned',itemKey:'beds',stayId:'stay-1',expectedRevision:'',returned:true});
      record.items[0].returned = true;
      record.items[0].revision = 'r1';
      return record;
    });
    await page.route('https://example.test/**', route => route.abort());
    await page.addScriptTag({content:section('waffle-app.js','function mountBelongingsReturns','async function openTodayActionPhotos')});
    await page.evaluate(() => {
      window.v110PhotoThumbnailUrl = p => p.previewUrl;
      mountBelongingsReturns(document.querySelector('main'),{stayId:'stay-1',dogId:'dog-1',stayKey:'milo|1'});
    });
    return page;
  }
  const first = await sitter(), second = await sitter();
  expect(reads).toBe(0);
  await first.getByText('Return checklist').click();
  await expect(first.locator('label').first().getByRole('img')).toHaveAttribute('alt','Blue bed');
  await first.getByRole('checkbox',{name:/Beds/}).check();
  await expect(first.locator('summary')).toContainText('1 of 2 returned');
  await second.getByText('Return checklist').click();
  await expect(second.getByRole('checkbox',{name:/Beds/})).toBeChecked();
  await expect(second.getByRole('checkbox',{name:'Lead'})).not.toBeChecked();
  await first.close();
  await second.close();
});

test('returning care shows dated previous and latest answers on a narrow screen', async ({page}) => {
  await page.setViewportSize({width:320,height:640});
  await page.setContent('<main></main>');
  await page.addStyleTag({content:section('waffle-runtime.css','.palz-care-changes {','.palz-belongings-returns {')});
  await page.addScriptTag({content:section('phase4-booking.js','function returningCareChanges','function returningCareSummary')});
  await page.evaluate(() => {
    window.C = () => ({fmt:value=>value,esc:value=>String(value).replace(/</g,'&lt;')});
    document.querySelector('main').innerHTML = returningCareChanges({sourceEndDate:'2026-11-20',
      careComparison:{previousEndDate:'2026-10-02',changes:[{label:'Medication',previous:'',current:'After breakfast'},
        {label:'Food amount',previous:'One cup',current:'Half a cup <per meal>'}]}});
  });
  const rows = page.getByRole('table').getByRole('row');
  await expect(rows.nth(0)).toContainText('2026-11-20');
  await expect(rows.nth(1).getByRole('cell').first()).toHaveText('Not recorded');
  await expect(rows.nth(2).getByRole('cell').last()).toHaveText('Half a cup <per meal>');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
