const {test, expect} = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const {resolveLocalBackendAction} = require('../scripts/local-network-policy');
const calendar = fs.readFileSync(path.join(__dirname, 'fixtures/fullcalendar.global.min.js'), 'utf8');

test('the shipped Today page keeps profile links, exposes direct confirmed-stay actions and opens its exact Meet & Greet', async ({page, baseURL}, info) => {
  test.setTimeout(90000);
  const writes = [];
  const errors = [];
  const completedMeetKeys = [];
  let arrivalReads = 0, bookingReads = 0, todayPostgresEnabled = false;
  let deferredStartup, deferredReviews;
  const arrival = {
    dogName:'Nigel with a long registered name', breed:'Poodle', bookingType:'Boarding',
    stayKey:'nigel with a long registered name|2026-10-17|2026-10-20',
    stayId:'44444444-4444-4444-8444-444444444444', dogId:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    startDate:'2026-10-17', endDate:'2026-10-20',
    needs:['Review intake','Confirm handover times','Review vaccination record']
  };
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const NativeDate = Date;
    // Freeze only business time; keep native timers and input timestamps.
    const fixedNow = NativeDate.UTC(2026, 9, 16, 2, 0, 0);
    function FixedDate(...args) {
      if (!new.target) return new NativeDate(fixedNow).toString();
      return Reflect.construct(NativeDate, args.length ? args : [fixedNow], new.target);
    }
    FixedDate.prototype = NativeDate.prototype;
    Object.setPrototypeOf(FixedDate, NativeDate);
    FixedDate.now = () => fixedNow;
    globalThis.Date = FixedDate;
  });
  const rows = [
    ['Milo','Poodle','16/10/2026','20/10/2026','Boarding','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','#00001',''],
    ['Coco','Poodle','12/10/2026','16/10/2026','Boarding','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222','#00002',''],
    ['Biscoff','Golden Retriever','16/10/2026','16/10/2026','Boarding','cccccccc-cccc-4ccc-8ccc-cccccccccccc','33333333-3333-4333-8333-333333333333','#00003',''],
    ['Scout','Collie','16/10/2026','16/10/2026','Meet & Greet','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','','','Meet at 10:30'],
    [arrival.dogName,arrival.breed,'17/10/2026','20/10/2026','Boarding',arrival.dogId,arrival.stayId,'#00004','']
  ];
  const csv = 'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type,Source,Dog ID,Stay ID,Dog Number\n' + rows.map(([dog,breed,start,end,type,dogId,stayId,number,notes]) => ['2026-10-01',dog,breed,start,end,'Fixture owner',dog === 'Coco' ? '0400123457' : '0400123456','','',notes,'',type,'Direct',dogId,stayId,number].join(',')).join('\n');
  await page.route('**/*', async route => {
    const req = route.request(), url = req.url();
    if (!['GET','HEAD'].includes(req.method())) { writes.push(req.method()); return route.fulfill({status:405,body:'Read-only fixture'}); }
    if (url.includes('docs.google.com/spreadsheets') && url.includes('output=csv')) return route.abort();
    if (new URL(url).pathname.endsWith('/palz-owner-tools.js') && deferredStartup) await deferredStartup;
    if (url.includes('cdn.jsdelivr.net') && url.includes('fullcalendar')) return route.fulfill({contentType:'application/javascript',body:calendar});
    if (/\/fixture-(coco|milo|scout)\.svg$/.test(url)) return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="teal"/></svg>'});
    if (url.includes('script.google')) {
      const resolved = resolveLocalBackendAction({method:req.method(),url});
      if (resolved.action === 'mark_meet_greet_done') {
        const payload = JSON.parse(new URL(url).searchParams.get('payload'));
        const key = JSON.stringify(['2026-10-16','name:scout']);
        expect(payload).toMatchObject({originalDogName:'Scout',originalStartDate:'2026-10-16',originalNotes:'Meet at 10:30'});
        expect(payload.clientMutationId).toBeTruthy();
        completedMeetKeys.push(key);
        const callback = new URL(url).searchParams.get('callback');
        const response = {result:'success',completed:true,clientMutationId:payload.clientMutationId,key,date:'2026-10-16'};
        return route.fulfill({contentType:'application/javascript',body:callback+'('+JSON.stringify(response)+');'});
      }
      if (!resolved.policy.allowed && !['get_business_name','get_sitter_day_handovers','get_sitter_handover','get_dog_host_again'].includes(resolved.action)) { writes.push(resolved.action); return route.fulfill({status:403,body:'Read-only fixture'}); }
      const callback = new URL(url).searchParams.get('callback');
      const response = {result:'success',bookings:[],records:[],summaries:[],identities:[],totalPastStays:0};
      if (resolved.action === 'get_calendar_postgres') {
        bookingReads++;
        Object.assign(response,{source:'postgres',capturedAt:Date.UTC(2026,9,16,2),csv,potentialStays:[]});
      }
      if (resolved.action === 'get_today_postgres') {
        response.syncStatus = [{kind:'schedule',state:todayPostgresEnabled?'pending':'ready',pending:todayPostgresEnabled?1:0,verifiedAt:Date.UTC(2026,9,16)}];
        response.meetDone = {mode:'postgres',day:'2026-10-16',keys:completedMeetKeys};
        response.source = todayPostgresEnabled ? 'postgres' : 'sheets';
        if (todayPostgresEnabled) {
          const date = value => value.split('/').reverse().join('-');
          response.payload = {day:'2026-10-16',capturedAt:Date.UTC(2026,9,16,2),
            bookings:rows.map(([name,breed,start,end,type,dogId,stayId,dogNumber,notes]) => ({
              name,breed,start:date(start),end:date(end),type:type.toLowerCase(),dogId,stayId,dogNumber,
              species:'dog',stayKey:[name.toLowerCase(),date(start),date(end)].join('|'),meetTime:notes ? '10:30' : ''
            })),
            operations:[{dogName:rows[2][0],stayId:rows[2][6],stayKey:'biscoff|2026-10-16|2026-10-16',status:'checked_in'}]
          };
        }
      }
      if (resolved.action === 'get_dog_master_profile' && JSON.parse(new URL(url).searchParams.get('payload') || '{}').dogId === rows[3][5]) {
        response.record = {dogId:rows[3][5],primaryPhoto:{previewUrl:new URL('/fixture-scout.svg',baseURL).href}};
      }
      if (resolved.action === 'get_belongings') response.records.push(
        {stayKey:'coco|2026-10-12|2026-10-16',dogPhoto:{previewUrl:new URL('/fixture-coco.svg',baseURL).href}},
        {stayKey:'milo|2026-10-16|2026-10-20',dogPhoto:{previewUrl:new URL('/fixture-milo.svg',baseURL).href}}
      );
      const [dogName, , , , , dogId, stayId] = rows[2];
      if (resolved.action === 'get_stay_operations') response.records.push({dogName, dogId, stayId, stayKey:'biscoff|2026-10-16|2026-10-16', status:'checked_in'});
      if (resolved.action === 'get_sitter_day_handovers') {
        response.date = '2026-10-16';
        response.entries = [{dogId, stayId, type:'Pickup', time:'17:30'},
          {dogId:rows[0][5],stayId:rows[0][6],type:'Drop-off',time:'09:15'},
          {dogId:rows[1][5],stayId:rows[1][6],type:'Pickup',time:''}];
        const query = JSON.parse(new URL(url).searchParams.get('payload') || '{}');
        if (query.stayIds) response.statuses = [{stayId:arrival.stayId,dogId:arrival.dogId,stayKey:arrival.stayKey,dropoff:false,pickup:true}];
      }
      if (resolved.action === 'get_prearrival_checks') {
        arrivalReads++;
        if (deferredReviews) await deferredReviews;
        response.checks = [arrival];
      }
      if (resolved.action === 'get_guest_directory') response.bookings.push(arrival);
      if (resolved.action === 'get_guest_profile') response.record = {
        stayKey:arrival.stayKey, identity:{stayKey:arrival.stayKey,stayId:arrival.stayId,dogId:arrival.dogId},
        resolution:{status:'resolved'}, intakeAttributes:{vaccinated:'Yes',vaccinationDetails:'Fixture clinic'}
      };
      if (resolved.action === 'get_sitter_handover') response.record = {
        stayId:arrival.stayId,dogId:arrival.dogId,stayKey:arrival.stayKey,times:{dropoffTime:'',pickupTime:'16:00'},revision:'fixture'
      };
      return route.fulfill({contentType:'application/javascript',body:callback?`${callback}(${JSON.stringify(response)});`:JSON.stringify(response)});
    }
    if (/^https?:/.test(url) && new URL(url).hostname !== '127.0.0.1') return route.fulfill({body:'',contentType:req.resourceType()==='script'?'application/javascript':'text/css'});
    return route.continue();
  });
  for (const width of [320,390,1440]) {
    todayPostgresEnabled = width === 320;
    await page.setViewportSize({width,height:900});
    const url = `${baseURL}/index.html?view=today&ownerWorkflowFixture=1`;
    const calendarRequests = [];
    page.on('request', request => {
      if (/fullcalendar.*\.(js|css)(\?|$)/.test(request.url())) calendarRequests.push(request.url());
    });
    // A cold Today launch should work even when the old calendar CDN is unreachable.
    await page.route('https://cdn.jsdelivr.net/npm/fullcalendar@6.1.8/**', route => route.abort());
    if (width === 320) {
      let release;
      deferredStartup = new Promise(resolve => { release = resolve; });
      try {
        await page.goto(url, {waitUntil:'commit'});
        await expect.poll(() => [bookingReads, arrivalReads]).toEqual([1, 1]);
        expect(await page.evaluate(() => document.readyState)).toBe('loading');
      } finally {
        release();
        deferredStartup = null;
      }
    } else if (width === 390) {
      let release;
      deferredReviews = new Promise(resolve => { release = resolve; });
      try {
        await page.goto(url, {waitUntil:'domcontentloaded'});
        await expect(page.locator('.palz-before-arrival')).toBeVisible();
        await expect(page.locator('.palz-before-arrival-count')).toHaveText('1 to review');
      } finally {
        release();
        deferredReviews = null;
      }
    } else {
      await page.goto(url, {waitUntil:'domcontentloaded'});
    }
    await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true');
    const sync = page.locator('#mirror-sync');
    if (todayPostgresEnabled) {
      await sync.locator('summary').click();
      await expect(sync).toContainText('Care schedules · 1 edit waiting · Last verified');
      await sync.locator('summary').click();
    } else await expect(sync).toBeHidden();
    await expect(page.locator('body')).toHaveAttribute('data-today-read-source',todayPostgresEnabled ? 'postgres' : 'sheets');
    if (width === 1440) {
      const refresh = page.locator('[data-wh69-sync]');
      await expect(refresh).toHaveAccessibleName('Refresh calendar data');
      await expect(refresh.locator('[data-palz-icon="refresh"]')).toBeVisible();
      await expect(refresh).toHaveText('');
      await expect(page.locator('#wh94LastUpdated')).toHaveText('');
    }
    const queue = page.locator('#v10TodayAgenda');
    await expect(queue.locator('.v10-agenda-item')).toHaveCount(4);
    const alert = page.getByRole('img', {name:'5 actions today'});
    await expect(alert.locator('svg')).toBeVisible();
    await expect(alert).toHaveText('');
    await expect(queue.getByRole('link', {name:/Open Biscoff care profile, Same Day Care · Checked in · Check-out 05:30pm/})).toBeVisible();
    await expect(queue.locator('.v10-agenda-item strong')).toHaveText(['Milo','Scout','Biscoff','Coco']);
    await expect(queue.getByRole('heading',{name:'Time to confirm'})).toBeVisible();
    await expect(queue.locator('[data-today-meet-dog-id]')).toHaveCount(1);
    await expect(queue.locator('[data-today-open-meet] img')).toHaveAttribute('src', /fixture-scout\.svg$/, {timeout:12000});
    await expect(queue).toBeVisible();
    await expect(queue.getByRole('button', {name:'Check-in Milo'})).toBeVisible();
    expect(calendarRequests).toEqual([new URL('/assets/vendor/fullcalendar-6.1.8.min.js', baseURL).href]);
    const arrivalPhoto = queue.getByRole('link', {name:/Open Milo care profile/}).locator('.wh-home-portrait img');
    await expect(arrivalPhoto).toHaveAttribute('src', /fixture-milo\.svg$/);
    await expect.poll(() => arrivalPhoto.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
    await expect(queue.getByRole('button', {name:'Check-out Coco'})).toBeVisible();
    const portrait = queue.getByRole('link', {name:/Open Coco care profile/}).locator('.wh-home-portrait img');
    await expect(queue.getByRole('button', {name:'Set price'})).toHaveCount(0);
    await expect(portrait).toHaveAttribute('src', /fixture-coco\.svg$/);
    await expect.poll(() => portrait.evaluate(image => image.naturalWidth)).toBeGreaterThan(0);
    const checkin = queue.getByRole('button', {name:'Check-in Milo'});
    await expect.poll(() => checkin.evaluate(button => button.isConnected ? button.getBoundingClientRect().height : 0)).toBeGreaterThanOrEqual(44);
    await expect.poll(() => checkin.evaluate(button => button.isConnected ? parseFloat(getComputedStyle(button).fontSize) : 0)).toBeGreaterThanOrEqual(13);
    const headingFonts = await page.evaluate(() => ['#today-actions-title','#whHomeGuestsTitle'].map(selector => getComputedStyle(document.querySelector(selector)).fontSize));
    expect(headingFonts[0]).toBe(headingFonts[1]);
    await expect(queue.getByRole('link', {name:/Open Milo care profile/})).toHaveAttribute('href', /stayId=11111111-1111-4111-8111-111111111111.*dogId=aaaaaaaa/);
    await page.evaluate(dark => document.body.classList.toggle('dark-theme', dark), width === 1440);

    const beforeArrival = page.locator('.palz-before-arrival');
    const review = beforeArrival.getByRole('link', {name:/Review Nigel/});
    await expect(review).toBeHidden();
    await beforeArrival.getByText('Before arrival', {exact:true}).click();
    await expect(beforeArrival.getByText('1 to review')).toBeVisible();
    await expect(beforeArrival.locator('time')).toHaveText(/Arrives Sat,? 17 Oct/);
    await expect(beforeArrival.locator('.palz-before-arrival-checks li')).toHaveText(['Review intake','Confirm handover times','Review vaccination record']);
    await expect(review).toHaveAttribute('href', /stayId=44444444-4444-4444-8444-444444444444.*dogId=dddddddd-dddd-4ddd-8ddd-dddddddddddd.*prearrival=intake$/);
    await expect(beforeArrival.getByRole('link', {name:'Confirm handover times'})).toHaveAttribute('href', /prearrival=handover-times$/);
    await expect(beforeArrival.getByRole('link', {name:'Review vaccination record'})).toHaveAttribute('href', /prearrival=vaccination$/);
    expect((await review.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(review).toHaveCSS('border-top-left-radius', '999px');
    if (width === 320) {
      await review.focus();
      const previousReads = arrivalReads;
      await page.evaluate(() => window.dispatchEvent(new Event('waffle:phase4-data-changed')));
      await expect.poll(() => arrivalReads).toBeGreaterThan(previousReads);
      await expect(review).toBeFocused();
      await expect.poll(() => page.evaluate(async () => (await getWaffleCachedResponse('today:prearrival-checks'))?.payload.checks.length)).toBe(1);
    }
    await info.attach(`before-arrival-${width}`, {
      body:await beforeArrival.screenshot({path:info.outputPath(`before-arrival-${width}.png`)}), contentType:'image/png'
    });
    await beforeArrival.getByText('Before arrival', {exact:true}).click();

    await expect.poll(() => queue.locator('[data-today-meet-done]:visible').first().evaluate(element => {
      // A scheduled render can replace a row between locator resolution and
      // evaluation. Unknown/detached colours remain below the threshold.
      const rgb = value => {
        const channels = value.match(/[\d.]+/g);
        return channels?.length >= 3 ? channels.slice(0,3).map(Number).map(value => value/255) : null;
      };
      const lum = values => values.map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4).reduce((sum,v,i) => sum+v*[.2126,.7152,.0722][i],0);
      const row = element;
      if (!element.isConnected || !row) return 0;
      const foregroundRgb = rgb(getComputedStyle(element).color);
      const backgroundRgb = rgb(getComputedStyle(row).backgroundColor);
      if (!foregroundRgb || !backgroundRgb) return 0;
      const foreground = lum(foregroundRgb);
      const background = lum(backgroundRgb);
      return (Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05);
    }), {message:'Action text retains 4.5:1 contrast after the theme transition settles'}).toBeGreaterThanOrEqual(4.5);
    await queue.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBeTruthy();
    await info.attach(`today-${width}`, {body:await page.screenshot({path:info.outputPath(`today-${width}.png`)}),contentType:'image/png'});
    if (width === 1440) {
      await page.locator('#wh65Calendar [data-calendar-day-summary="2026-10-16"]').click();
      const day = page.locator('#palzCalendarDay');
      await expect(day).toBeVisible();
      await expect(day).toContainText('09:15');
      await expect(day.getByRole('button',{name:'Add booking'})).toBeEnabled();
      await day.getByRole('button',{name:'Close'}).click();
      await page.locator('#wh65Calendar').getByRole('button', {name:/Meet & Greet · .*Scout/}).click();
    } else {
      await queue.getByRole('button', {name:/^Open Scout Meet & Greet/}).click();
    }
    const meet = page.locator('#customBookingModal');
    await expect(meet).toBeVisible();
    await expect(meet.locator('[data-meet-detail="dog"]')).toHaveText('Scout');
    await expect(meet.getByLabel('Pet name', {exact:true})).toBeHidden();
    await expect(meet.getByRole('button', {name:'Delete',exact:true})).toBeHidden();
    await meet.getByRole('button', {name:'Edit',exact:true}).click();
    await expect(page.locator('#modalTitle')).toHaveText(/Edit Meet & Greet/);
    await expect(page.locator('#modalDogName')).toHaveValue('Scout');
    await expect(page.locator('#modalBookingTime')).toHaveValue('10:30');
    await expect(page.locator('#customBookingModal').getByLabel('Pet name')).toHaveValue('Scout');
    await expect(page.locator('#customBookingModal .v1112-source-picker')).toHaveCount(1);
    await info.attach(`meet-greet-${width}`, {body:await page.locator('#customBookingModal .modal-content-panel').screenshot({path:info.outputPath(`meet-greet-${width}.png`)}),contentType:'image/png'});
  }
  await page.locator('#closeModalBtn').click();
  const done = page.getByRole('button', { name: 'Mark Scout Meet & Greet done' });
  await expect(done).toBeVisible();
  await info.attach('meet-greet-done', { body: await page.screenshot(), contentType: 'image/png' });
  await done.click();
  await expect(page.locator('#v10TodayAgenda [data-today-completed]')).toContainText(/Scout · Meet & Greet done · \d/);
  await expect(page.locator('[data-today-open-meet]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#v10TodayAgenda .v10-agenda-item')).toHaveCount(3);
  await expect(page.locator('[data-today-meet-done]')).toHaveCount(0);

  await page.setViewportSize({width:360,height:440});
  const beforeArrival = page.locator('.palz-before-arrival');
  await beforeArrival.getByText('Before arrival',{exact:true}).click();
  const reviewLinks = await beforeArrival.locator('.palz-before-arrival-checks a').evaluateAll(links => links.map(link => link.href));
  const profile = page.locator('.directory-card.is-profile-active');
  await page.goto(reviewLinks[0]);
  await expect(profile).toHaveAttribute('data-directory-stay-id',arrival.stayId);
  await expect(profile.locator('[data-care-profile-segment-button="records"]')).toHaveAttribute('aria-pressed','true');
  const intakeAction = profile.getByRole('button', {name:/^Prepare new form for Nigel/});
  await expect(intakeAction).toBeFocused();
  await expect(intakeAction).toBeInViewport();
  if (process.env.PALZ_REVIEW_SCREENSHOT && info.project.name === 'webkit') {
    await page.screenshot({path:process.env.PALZ_REVIEW_SCREENSHOT});
  }
  const recordUrl = new URL(reviewLinks[0]);
  recordUrl.searchParams.delete('prearrival');
  recordUrl.searchParams.set('section','records');
  await page.goto(recordUrl.href);
  await expect(profile.locator('[data-care-profile-segment-button="records"]')).toHaveAttribute('aria-pressed','true');
  const identityBar = page.getByRole('button',{name:/Nigel.*Back to profile header/});
  await expect.poll(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    return identityBar.isVisible();
  }).toBe(true);
  await page.getByRole('button',{name:/Nigel.*Back to profile header/}).click();
  await expect(page.getByRole('button',{name:/Nigel.*Back to profile header/})).toBeHidden();
  await page.goto(reviewLinks[1]);
  const handover = profile.locator('[data-sitter-handover]');
  await expect(handover).toBeInViewport();
  await expect(handover.getByLabel('Drop-off', {exact:true})).toBeEnabled();
  await page.setViewportSize({width:720,height:800});
  await page.goto(reviewLinks[2]);
  await expect(profile.locator('[data-profile-subtab="healthHome"]')).toHaveAttribute('aria-expanded','true');
  await expect(profile.locator('[data-intake-read-attribute="vaccinationDetails"]')).toBeInViewport();
  await page.locator('#directoryBackToGuestsBtn').click();
  await page.getByRole('tab',{name:/Arriving/}).click();
  await page.getByRole('combobox',{name:'Filter guests',exact:true}).selectOption('handover');
  await expect(page.locator('[data-palz-filter-feedback]')).toHaveText('1 matching guest');
  await page.getByRole('button',{name:'Clear filter', exact:true}).click();
  await expect(page.getByRole('combobox',{name:'Filter guests',exact:true})).toHaveValue('');
  await page.goto(baseURL + '/index.html?meetDate=2026-10-16&meetPet=Scout&meetTime=10%3A30#calendar');
  await expect(page.locator('#customBookingModal [data-meet-detail="dog"]')).toHaveText('Scout');
  expect(completedMeetKeys).toHaveLength(1);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('Meet & Greet rescheduling saves a legacy appointment and survives a stale calendar refresh', async ({page, baseURL}, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-10-16T02:00:00Z'));
  await page.setViewportSize({width:390,height:844});
  const booking = { dogName:'Scout', breed:'Collie', startDate:'2026-10-16', endDate:'2026-10-16',
    ownerName:'', phone:'', notes:'Meet at 10:30', bookingType:'Meet & Greet', stayId:'', requestSource:'Facebook' };
  let saved = booking;
  let writes = [];
  let reply;
  let acceptWrite = false;
  let published = false;
  const csv = entry => [
    'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type,Request Source',
    ['2026-10-12',entry.dogName,entry.breed,entry.startDate,entry.endDate,entry.ownerName,entry.phone,'','',entry.notes,'',entry.bookingType,entry.requestSource].join(',')
  ].join('\n');

  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === baseURL) return route.continue();
    if (url.hostname === 'docs.google.com' && url.searchParams.get('output') === 'csv') {
      return route.fulfill({ contentType:'text/csv', body:csv(published ? saved : booking) });
    }
    if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('fullcalendar')) {
      return route.fulfill({ contentType:'application/javascript', body:calendar });
    }
    if (url.hostname === 'script.google.com') {
      const payload = JSON.parse(url.searchParams.get('payload') || '{}');
      const callback = url.searchParams.get('callback');
      let result = {result:'success', records:[], bookings:[], summaries:[], checks:[]};
      if (payload.action === 'get_calendar_postgres') {
        Object.assign(result,{source:'postgres',capturedAt:Date.UTC(2026,9,16,2),csv:csv(published ? saved : booking),potentialStays:[]});
      }
      if (payload.action === 'update') {
        writes.push(payload);
        if (!acceptWrite) result = {result:'error', error:'Schedule could not be saved. Please retry.'};
        else {
          await new Promise(resolve => { reply = resolve; });
          saved = {...booking, startDate:payload.startDate, endDate:payload.endDate, notes:'Meet at ' + payload.time};
          result = {result:'success', row:2, previousBooking:booking, booking:saved};
        }
      }
      return route.fulfill({contentType:'application/javascript',body:callback ? `${callback}(${JSON.stringify(result)});` : JSON.stringify(result)});
    }
    return route.fulfill({body:'',contentType:request.resourceType()==='script'?'application/javascript':'text/css'});
  });
  await page.goto(`${baseURL}/index.html?view=today`, {waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => document.documentElement.dataset.waffleUiReady === 'true');
  const trigger = page.getByRole('button', {name:/^Open Scout Meet & Greet/});
  await trigger.click();
  const modal = page.locator('#customBookingModal');
  await modal.getByRole('button',{name:'Edit',exact:true}).click();
  await modal.locator('#modalBookingDate').fill('2026-10-19');
  await modal.locator('#modalBookingTime').fill('2:45 PM');
  const save = modal.getByRole('button',{name:'Save',exact:true});
  await save.click();
  await expect(modal.locator('[data-meet-save-error]')).toHaveText('Schedule could not be saved. Please retry.');
  await expect(modal.locator('#modalBookingDate')).toHaveValue('2026-10-19');
  expect(writes[0]).toMatchObject({originalDogName:'Scout',originalStartDate:'2026-10-16',originalNotes:'Meet at 10:30',
    startDate:'2026-10-19',endDate:'2026-10-19',time:'14:45',ownerName:'',phone:''});

  acceptWrite = true;
  await save.click();
  await expect(modal.getByRole('button',{name:'Saving…'})).toBeDisabled();
  await expect(modal).toBeVisible();
  await expect.poll(() => typeof reply).toBe('function');
  reply();
  await expect(modal).toBeHidden();
  await expect(trigger).toHaveCount(0);

  const readCalendar = () => page.evaluate(() => globalCalendar.getEvents()
    .filter(event => event.extendedProps.isMeetGreet)
    .map(event => [event.extendedProps.dogName, v10EventRawDates(event).start, event.extendedProps.time]));
  await page.evaluate(() => syncSpreadsheetData());
  await expect.poll(readCalendar).toEqual([['Scout','2026-10-19','14:45']]);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect.poll(readCalendar).toEqual([['Scout','2026-10-19','14:45']]);
  published = true;
  await page.evaluate(() => syncSpreadsheetData());
  await expect.poll(readCalendar).toEqual([['Scout','2026-10-19','14:45']]);
  expect(await page.evaluate(() => getLocalArray('savedMeetGreetEdits'))).toEqual([]);
  expect(writes).toHaveLength(2);
  if (process.env.PALZ_MEET_SCREENSHOT && testInfo.project.name === 'chromium') {
    await page.evaluate(() => openV10MeetGreetView(globalCalendar.getEvents().find(event => event.extendedProps.isMeetGreet)));
    await modal.locator('.modal-content-panel').screenshot({path:process.env.PALZ_MEET_SCREENSHOT});
  }
});
