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

test('A failed care schedule read cannot look like an empty round', async ({ page }) => {
  await page.setContent('<body data-waffle-page="calendar"><div id="v10TodayAgenda"></div></body>');
  await page.evaluate(() => {
    window.getLocalTodayDateString = () => '2026-12-10';
    window.getWaffleCachedResponse = async () => null;
    window.queryAppsScript = async () => ({result:'error',error:'Storage unavailable'});
  });
  await page.addScriptTag({ path: 'care-schedule.js' });
  const care = page.locator('.palz-care-schedule:not(.palz-before-arrival)');
  await expect(care.locator('summary')).toHaveText('Care rounds unavailable');
  await expect(care).toHaveAttribute('data-palz-today-work', '0');
  await expect(care).toHaveAttribute('data-palz-care-unavailable', 'true');
  await care.locator('summary').click();
  await expect(care.getByRole('status')).toContainText('could not be verified');
  await expect(care.getByRole('button')).toBeDisabled();
});

test('Care rounds isolate same-name stays and require explicit medication confirmation', async ({ page }) => {
  await page.setContent('<body data-waffle-page="calendar"><div id="v10TodayAgenda"></div></body>');
  await page.addStyleTag({ content: section('waffle-runtime.css', '.wh-home-portrait {', '.wh-home-guest:hover') });
  await page.evaluate(() => {
    window.getLocalTodayDateString = () => '2026-12-10';
    window.getWaffleCachedResponse = async () => null;
    window.WAFFLE_HOME_GUESTS = {loadStayPortrait:(task,display)=>{
      const url='data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E#'+task.dogId;
      if (task.dogId === 'dog-a') window.delayedPortrait=()=>display(url);
      else display(url);
    }};
    const tasks = [
      { eventId:'walk-a', stayId:'stay-a', dogId:'dog-a', dogNumber:'#00001',stayKey:'milo|a', dogName:'Milo', type:'walk', date:'2026-12-10', time:'08:00', overdue:true, lastActivity:{eventId:'old-a',recordedAt:'2026-12-09T22:20:00Z',note:'Quiet walk by the creek. '.repeat(40).trim()} },
      { eventId:'med-b', stayId:'stay-b', dogId:'dog-b', dogNumber:'2',stayKey:'milo|b', dogName:'Milo', type:'medication', date:'2026-12-10', time:'10:00' },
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
  await expect(dialog.locator('[data-round-number]')).toHaveText('Dog ID #00001');
  await expect(dialog.locator('.palz-round-identity')).toHaveCSS('position','sticky');
  await dialog.getByText(/Last walk recorded/).click();
  await expect(dialog.getByText(/^Quiet walk by the creek/)).toBeVisible();
  await page.setViewportSize({width:360,height:400});
  const stickyOffset = await dialog.evaluate(element => {
    element.scrollTop = 230;
    const heading = element.querySelector('.palz-round-identity');
    return {scroll:element.scrollTop,offset:heading.getBoundingClientRect().top-element.getBoundingClientRect().top};
  });
  expect(stickyOffset.scroll).toBeGreaterThan(150);
  expect(stickyOffset.offset).toBeGreaterThanOrEqual(0);
  expect(stickyOffset.offset).toBeLessThan(20);
  await dialog.evaluate(element => { element.scrollTop = 0; });
  expect(await page.evaluate(() => window.writes.length)).toBe(0);
  await dialog.getByRole('button', {name:/Done for Milo/}).click();
  await expect(dialog.getByText(/^Quiet walk by the creek/)).toHaveCount(0);
  await page.evaluate(() => delayedPortrait());
  await expect(dialog.locator('[data-round-number]')).toHaveText('Dog ID #00002');
  await expect(dialog.locator('[data-round-portrait] img')).toHaveAttribute('src',/#dog-b$/);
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

test('handover advice follows date edits, ignores the same stay and includes a nearby midnight pickup', async ({page}) => {
  await page.setContent('<label>Drop-off<input type="time" id="p4DropoffTime"></label><input type="date" id="p4Start"><button>Save</button>');
  await page.evaluate(() => {
    window.$ = selector => document.querySelector(selector);
    window.read = async ({date}) => ({date,entries:date === '2026-12-11' ? [
      {stayId:'other',dogName:'Milo',type:'Pickup',time:'23:55'}] : []});
  });
  await page.addScriptTag({content:section('sitter-planning.js','const handoverDays =','function bindTouchTime')});
  await page.locator('#p4DropoffTime').fill('00:10');
  await page.locator('#p4Start').fill('2026-12-12');
  await expect(page.locator('.sitter-handover-hint')).toContainText('Milo · Pick-up 23:55 the previous day');
  await expect(page.getByRole('button',{name:'Save'})).toBeEnabled();
  await page.evaluate(() => nearbyHandovers(document.querySelector('#p4DropoffTime'),()=>'2026-12-12','other'));
  await expect(page.locator('.sitter-handover-hint')).toBeHidden();
  await page.locator('#p4Start').fill('2026-12-13');
  await expect(page.locator('.sitter-handover-hint')).toBeHidden();
  await page.locator('#p4Start').fill('2026-12-12');
  await page.locator('#p4DropoffTime').fill('00:11');
  await expect(page.locator('.sitter-handover-hint')).toBeHidden();
});

test('owner photo picker mixes device and stay files, preserves edited text and discards late photos on a stay change', async ({page}) => {
  await page.setContent('<main></main>');
  await page.route('https://drive.google.com/**', route=>route.abort());
  await page.addScriptTag({content:section('phase4-booking.js','function ownerHtml()', "document.addEventListener('click', async event =>")});
  await page.evaluate(() => {
    window.$ = id=>document.getElementById(id);
    document.querySelector('main').innerHTML=ownerHtml();
    const row = {dogName:'Maple',dogId:'dog-a',stayId:'stay-a',stayKey:'key-a',startDate:'2026-12-10',endDate:'2026-12-14'};
    window.C=()=>({rows:()=>[row]});
    Object.assign(window,{ownerSourceDogId:row.dogId,ownerSourceStayId:row.stayId,ownerSourceOwner:'Alex',ownerSourceIdentityProvenance:'current-row'});
    window.ownerValues=()=>({dogName:$('p4OwnerDog').value});
    window.validBookingIdentityId=value=>Boolean(value);
    window.currentStayRowsAgree=(values,stayId,dogId)=>values.dogName===row.dogName && stayId===row.stayId && dogId===row.dogId;
    $('p4OwnerDog').value=row.dogName;
    window.queryAppsScript=async ({photoId,...stay})=>{
      if(photoId==='second') await new Promise(resolve=>window.finishPhoto=resolve);
      return {result:'success',...stay,...(photoId ? {photo:{id:photoId,base64:'AQID',mimeType:'image/jpeg',name:'park.jpg'}} :
        {photos:[{id:'first',label:'Park'},{id:'second',label:'Nap'}]})};
    };
    Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{
      window.shared={message:data.text,files:data.files?.map(f=>[f.name,f.type,f.size])};
    }});
    Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
    wireOwnerUpdates();
  });
  await page.locator('#p4OwnerPurpose').selectOption('update');
  await page.locator('#p4OwnerUpdatePreview').fill('Maple loved the park today.');
  await page.locator('#p4OwnerUpdatePhotos').setInputFiles({name:'device.png',mimeType:'image/png',buffer:Buffer.from([4,5])});
  await page.getByRole('button',{name:'Choose from this stay'}).click();
  await page.getByRole('button',{name:'Park 1'}).click();
  await expect(page.locator('#p4OwnerPhotoPreview img')).toHaveCount(2);
  await page.getByRole('button',{name:'Share update'}).click();
  expect(await page.evaluate(()=>window.shared)).toEqual({message:'Maple loved the park today.',files:[['device.png','image/png',2],['park.jpg','image/jpeg',3]]});
  await expect(page.locator('#p4OwnerPhotoCount')).toHaveText('2 of 4 photos');
  const open = page.getByRole('button',{name:'Preview photo 2, park.jpg'});
  await open.click();
  const viewer=page.getByRole('dialog',{name:'Photo preview'});
  await expect(viewer.locator('img')).toHaveAttribute('src',/^blob:/);
  await expect(viewer.getByRole('link',{name:'Save photo'})).toHaveAttribute('download','park.jpg');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(open).toBeFocused();
  await page.getByRole('button',{name:'Remove photo 2, park.jpg'}).click();
  await expect(page.getByRole('button',{name:'Park 1'})).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('#p4OwnerPhotoCount')).toHaveText('1 of 4 photos');
  await page.getByRole('button',{name:'Share update'}).click();
  expect(await page.evaluate(()=>window.shared)).toEqual({message:'Maple loved the park today.',files:[['device.png','image/png',2]]});
  await page.getByRole('button',{name:'Nap 2'}).click();
  await expect(page.getByRole('button',{name:'Share update'})).toBeDisabled();
  await page.evaluate(()=>{ownerSourceStayId='stay-b';renderOwnerUpdate();finishPhoto();});
  await expect(page.locator('#p4OwnerPhotoPreview img')).toHaveCount(0);
  await expect(page.locator('#p4StayPhotoGallery')).toBeHidden();
});

test('selecting a guest previews the exact stay on desktop and mobile and restores the roster', async ({page}) => {
  await page.setContent('<body data-waffle-page="directory"><div style="height:900px"></div><div id="directory-grid"></div><div id="past-directory-grid"></div><div style="height:900px"></div></body>');
  await page.addStyleTag({content:read('waffle-runtime.css').slice(read('waffle-runtime.css').indexOf('.palz-guest-preview {'))});
  await page.evaluate(() => {
    for (const [index,grid] of ['directory-grid','directory-grid','past-directory-grid'].entries()) {
      const card = document.createElement('article');
      card.className = 'directory-card';
      Object.assign(card.dataset,{directoryDogName:'Coco',directoryStayId:'stay-'+index,directoryDogId:'dog-'+index,directoryStayKey:'key-'+index,
        directoryStartDate:'2026-12-14',directoryEndDate:'2026-12-17',guestHandover:'pickupTime'});
      card.innerHTML = '<button data-open-directory-profile><span>Coco</span><small class="directory-dog-id">Dog ID #0000'+index+'</small></button>';
      card.querySelector('button').onclick = () => { window.openedStay = card.dataset.directoryStayId; };
      document.getElementById(grid).append(card);
    }
    window.queryAppsScript = async ({stayId,dogId}) => ({result:'success',record:{stayId,dogId,times:{pickupTime:'17:30'}}});
  });
  await page.addScriptTag({content:section('waffle-app.js','function displayHandoverTime','function todayQueueIdentity')});
  await page.addScriptTag({path:'care-profile-segments.js'});
  const tile = page.locator('[data-directory-stay-id="stay-1"] > button');
  for (const width of [1160,360]) {
    await page.setViewportSize({width,height:700});
    await tile.scrollIntoViewIfNeeded();
    const offset = await page.evaluate(()=>scrollY);
    await tile.click();
    const panel = page.getByRole('dialog',{name:'Coco'});
    await expect(panel).toContainText('Dog ID #00001');
    await expect(panel).toContainText('Pick-up · 5:30 pm');
    if (width === 1160) {
      await tile.evaluate(button => {
        const avatar = document.createElement('span');
        avatar.className = 'directory-roster-avatar';
        const photo = document.createElement('img');
        photo.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>';
        avatar.append(photo);
        button.prepend(avatar);
      });
    }
    await expect(panel.locator('.wh-home-portrait img')).toBeVisible();
    const box = await panel.boundingBox();
    if (width > 640) expect(box.x).toBeGreaterThan(400);
    else expect(Math.abs(box.y+box.height-700)).toBeLessThan(2);
    await page.keyboard.press('Escape');
    await expect(tile).toBeFocused();
    expect(await page.evaluate(()=>scrollY)).toBe(offset);
    expect(await page.evaluate(()=>window.openedStay)).toBeUndefined();
  }
  await tile.click();
  await page.getByRole('button',{name:'View profile'}).click();
  await expect.poll(()=>page.evaluate(()=>window.openedStay)).toBe('stay-1');
  await page.locator('#past-directory-grid [data-open-directory-profile]').click();
  await expect(page.getByRole('dialog')).toContainText('Dog ID #00002');
  await expect(page.getByRole('dialog')).not.toContainText('Next handover');
});

test('Today reviews and accepts only the selected owner request and updates after confirmation',async ({page}) => {
  await page.setContent('<body data-waffle-page="calendar"><section id="v10TodayAgenda"></section></body>');
  await page.evaluate(() => {
    const pending = {stayId:'stay-2',dogId:'dog-2',stayKey:'bobo|1',dogName:'Bobo',startDate:'2026-12-13',endDate:'2026-12-15',
      times:{pickupTime:'16:00'},request:{id:'request-2',times:{pickupTime:'17:30'}},canApprove:true};
    window.WAFFLE_MAINTENANCE_GATE = {endpoint:'https://example.test/review'};
    let saved = false;
    window.decisions = [];
    window.fetch = async (_,options) => {
      const request = JSON.parse(options.body.get('payloadJson'));
      if (request.key !== 'fixture') throw Error('Access denied');
      if (request.operation === 'handover_pending') return {ok:true,json:async()=>({result:'success',value:{requests:saved?[]:[pending]}})};
      window.decisions.push(request);
      await new Promise(resolve=>{window.confirmApproval=resolve;});
      saved = true;
      return {ok:true,json:async()=>({result:'success',value:{request:{id:'request-2',status:'approved'}}})};
    };
    window.addEventListener('waffle:handover-approved',e=>{window.accepted=e.detail;});
  });
  await page.addScriptTag({content:section('waffle-app.js','function displayHandoverTime','function todayQueueIdentity')});
  await page.addScriptTag({path:'palz-owner-tools.js'});
  await page.getByText('Owner time requests').click();
  await page.getByLabel('Owner access key').fill('fixture');
  await page.getByRole('button',{name:'Show requests'}).click();
  const row = page.getByRole('listitem');
  await expect(row).toContainText('Pick-up 4:00 pm → 5:30 pm');
  await row.getByRole('button',{name:'Review'}).click();
  await expect(row).toContainText('Check-out 2026-12-15');
  await row.getByRole('button',{name:'Accept'}).click();
  await expect(row).toContainText('4:00 pm');
  expect(await page.evaluate(()=>window.accepted)).toBeUndefined();
  expect(await page.evaluate(()=>window.decisions.map(({operation,stayId,requestId})=>[operation,stayId,requestId]))).toEqual([['handover_approve','stay-2','request-2']]);
  await page.evaluate(()=>window.confirmApproval());
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Bobo · Handover times updated.');
  expect(await page.evaluate(()=>window.accepted.stayId)).toBe('stay-2');
  await page.getByRole('button',{name:'Lock',exact:true}).click();
  await expect(page.getByLabel('Owner access key')).toHaveValue('');
});

test('photo-only stays show the saved photo count on Today and the return checklist',async ({page}) => {
  await page.setContent('<div id="v10TodayAgenda"><div class="v10-agenda-row" data-today-photo-stay-key="key"><a data-today-stay-id="s" data-today-dog-id="d"><strong>Coco</strong></a><button data-today-view-photos>View belongings</button></div></div><main></main>');
  await page.addScriptTag({content:section('waffle-app.js','function mountBelongingsReturns','async function openTodayActionPhotos')});
  await page.evaluate(() => {
    const id = {stayId:'s',dogId:'d',stayKey:'key'};
    window.queryAppsScript = async()=>({...id,result:'success',items:[],photos:Array(8).fill({label:'Photo'})});
    hydrateTodayPacking(document.getElementById('v10TodayAgenda'));
    mountBelongingsReturns(document.querySelector('main'),id,false,true);
  });
  await expect(page.locator('[data-today-view-photos]')).toHaveText('View 8 photos');
  await expect(page.locator('summary')).toHaveText('View 8 photos');
  expect(await page.evaluate(()=>[packingSummary([],[]),packingSummary([], [{}]),packingSummary([])]))
    .toEqual(['No belongings recorded','View 1 photo','View belongings']);
});

test('packing counts follow verified return marks on the open checklist and the Today row',async ({page}) => {
  await page.route('https://example.test/bed.jpg',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44"><rect width="44" height="44" fill="red"/></svg>'}));
  await page.setContent('<div id="v10TodayAgenda"><div class="v10-agenda-row" data-today-photo-stay-key="key"><a data-today-stay-id="s" data-today-dog-id="d"><strong>Waffle</strong></a><button data-today-view-photos>View belongings</button></div></div><main></main>');
  await page.addScriptTag({content:section('waffle-app.js','function mountBelongingsReturns','async function openTodayActionPhotos')});
  await page.evaluate(() => {
    const id = {stayId:'s',dogId:'d',stayKey:'key'};
    const record = {...id,result:'success',items:[
      {key:'bed',label:'Bedding',description:'Red blanket',present:true,returned:false,revision:'',signature:'one'},
      {key:'lead',label:'Lead',present:true,returned:false,revision:'',signature:'two'}],photos:[{label:'Red blanket',previewUrl:'https://example.test/bed.jpg'}]};
    window.v110PhotoThumbnailUrl = photo=>photo.previewUrl;
    window.queryAppsScript = async()=>structuredClone(record);
    window.sendPayloadToAppsScript = async change=>{
      await new Promise(resolve=>{window.finishPacking=resolve;});
      record.items.find(item=>item.key===change.itemKey).returned = change.returned;
      return structuredClone(record);
    };
    hydrateTodayPacking(document.getElementById('v10TodayAgenda'));
    document.querySelector('[data-today-view-photos]').onclick = () => mountBelongingsReturns(document.querySelector('main'),id,false,true);
  });
  const today = page.locator('[data-today-view-photos]');
  await expect(today).toHaveText('2 items left · Red blanket, Lead');
  await today.click();
  const summary = page.locator('summary');
  await expect(summary).toHaveText('2 items left · Red blanket, Lead');
  await summary.click();
  await expect(page.getByRole('img',{name:'Red blanket'})).toBeVisible();
  await page.getByRole('checkbox',{name:/Bedding/}).click();
  await expect(summary).toHaveText('2 items left · Red blanket, Lead');
  await page.evaluate(()=>window.finishPacking());
  await expect(today).toHaveText('1 item left · Lead');
  await expect(summary).toHaveText('1 item left · Lead');
  await page.getByRole('checkbox',{name:'Lead'}).click();
  await page.evaluate(()=>window.finishPacking());
  await expect(today).toHaveText('All belongings returned');
  await expect(summary).toHaveText('All belongings returned');
});


test('mobile edit actions stay visible and Meet & Greet validation identifies the field', async ({page}) => {
  const modal = section('index.html', '<div id="customBookingModal"', '<!-- Modal: Add / Manage Potential Stay -->');
  await page.setContent('<body class="dark-theme">'+modal+'</body>');
  const css = read('waffle-runtime.css');
  const layout = css.slice(css.lastIndexOf(':root', css.indexOf('--waffle-quick-add-modal-z:')), css.indexOf('/* Sitter Home:'));
  await page.addStyleTag({content:layout+css.slice(css.indexOf('/* Shared stay indicators and quiet refresh feedback. */'))});
  await page.addScriptTag({content:section('waffle-app.js', 'function clearMeetFieldError(', 'function setMeetGreetStayChoices(')});
  await page.evaluate(() => {
    const modal = document.getElementById('customBookingModal');
    modal.style.display = 'block';
    modal.style.position = 'fixed';
    modal.style.inset = '0';
    modal.dataset.meetGreetMode = 'edit';
    const fields = modal.querySelector('.meet-greet-fields');
    fields.style.minHeight = '1000px';
    modal.addEventListener('input', event => clearMeetFieldError(event.target));
    modal.querySelector('#saveModalBtn').onclick = () => reportMeetFieldError('modalDogName', 'Enter the pet name.');
  });
  const save = page.getByRole('button', {name:'Save', exact:true});
  await expect(save).toBeInViewport();
  await expect(page.getByRole('button', {name:'Cancel', exact:true})).toBeInViewport();
  await save.click();
  const name = page.locator('#modalDogName');
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription('Enter the pet name.');
  await name.fill('Coco');
  await expect(name).not.toHaveAttribute('aria-invalid');
  await expect(save).toBeInViewport();
});

test('stay status icons expose the same labels and announce the intake receipt', async ({page}) => {
  await page.setContent('<main></main>');
  await page.addScriptTag({path:'palz-icons.js'});
  await page.evaluate(() => {
    document.querySelector('main').innerHTML = ['arriving','staying','checked-out','intake-received']
      .map(PALZ_ICONS.status).join('');
  });
  for (const [name, icon] of [['Arriving', 'checkin'], ['Staying', 'home'], ['Checked out', 'checkout'], ['Form received', 'tasks']]) {
    await expect(page.getByRole('img', {name,exact:true}).locator('svg')).toHaveAttribute('data-palz-icon', icon);
  }
});


test('guest refresh keeps the visible roster and reports failures inline', async ({page}) => {
  await page.setContent('<div class="directory-dashboard-fused" data-directory-roster-load-state="success"><button id="refreshGuestDirectoryBtn" aria-label="Refresh guests">Refresh</button><span data-guest-refresh-feedback role="status"></span><div id="directory-grid"><article class="directory-card">Coco</article></div></div>');
  await page.addScriptTag({content:section('waffle-app.js', 'async function loadGuestDirectoryConsolidated(', 'function getDirectoryProfileCard(')});
  await page.evaluate(() => {
    window.WAFFLE_PAGE = 'directory';
    window.directoryConsolidatedLoadInProgress = false;
    window.directoryConsolidatedLastFetch = 0;
    window.updateDirectoryEmptyState = () => {};
    window.queryAppsScriptSWR = () => new Promise((resolve, reject) => {
      window.failRefresh = () => reject(new Error('Network unavailable'));
    });
    window.refresh = loadGuestDirectoryConsolidated({force:true, quiet:true}).catch(() => {});
  });
  const button = page.getByRole('button', {name:'Refresh guests'});
  await expect(button).toHaveAttribute('aria-busy','true');
  await expect(page.getByText('Coco')).toBeVisible();
  await page.evaluate(() => { window.failRefresh(); return window.refresh; });
  await expect(button).toBeEnabled();
  await expect(page.getByRole('status')).toHaveText('Refresh failed. Showing saved guests.');
  await expect(page.getByText('Coco')).toBeVisible();
});
