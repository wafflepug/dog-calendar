const {test,expect} = require('@playwright/test');
const fs = require('node:fs/promises');
const {parse} = require('../waffle-csv');

const stayId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const csv = 'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type,Source,Dog ID,Stay ID,Dog Number\n'+
  '2026-11-20,Maple,Poodle,24/11/2026,26/11/2026,Fixture,0400000000,,,,,Boarding,Other,bbbbbbbb-bbbb-4bbb-8bbb-000000000001,'+stayId+',00001';
const encode = rows => rows.map(row=>row.map(cell=>'"'+String(cell).replaceAll('"','""')+'"').join(',')).join('\r\n');

test('desktop and phone see the same shared balance and skip duplicate browser entries', async ({page,browser,baseURL}) => {
  const mobile = await browser.newContext({ viewport:{width:390,height:760}, hasTouch:true });
  const phone = await mobile.newPage();
  const initial = {dogName:'Maple',startDate:'2026-11-24',endDate:'2026-11-26',dueDate:'2026-11-26',
    channel:'direct',priceType:'fixed',rate:12500,total:12500,expenses:0,payments:[],bookkeepingNote:''};
  let records = {[stayId]:{...initial,revision:'r1'}}, saves = 0;
  let interruptedId;
  const key = 'a-fixture-owner-access-key-32-characters';
  try {
    await page.addInitScript(({id,entry}) => localStorage.setItem('palz-stay:sales:v1',JSON.stringify({[id]:entry})),
      {id:stayId,entry:{...initial,rate:9900,total:9900}});
    for (const device of [page,phone]) {
      await device.route('https://docs.google.com/**',route=>route.fulfill({body:csv,contentType:'text/csv'}));
      await device.route('https://script.google.com/**',async route=>{
        const body = new URLSearchParams(route.request().postData() || '');
        if (body.get('action') !== 'private_sales') return route.abort();
        const payload = JSON.parse(body.get('payloadJson'));
        expect(payload.key).toBe(key);
        if (payload.operation === 'commit') {
          if (!interruptedId) {
            interruptedId = payload.changeId;
            return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{result:'error',error:'Sample offline'}});
          }
          expect(payload.changeId).toBe(interruptedId);
          const [entry] = payload.entries;
          expect(entry.expectedRevision).toBe(records[stayId].revision);
          records = {[entry.stayId]:{...entry.record,revision:'r2'}};
          saves++;
        }
        await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{result:'success',records}});
      });
      await device.goto(baseURL+'/sales-master.html');
      await device.getByRole('rowheader',{name:/Maple/}).waitFor();
      await device.getByText('Shared Sales',{exact:true}).click();
      await device.getByLabel('Owner access key').fill(key);
      await device.getByRole('button',{name:'Unlock'}).click();
      await expect(device.getByRole('row',{name:/Maple/})).toContainText('$125.00');
      await device.getByLabel('Payment view').selectOption('outstanding');
      await expect(device.getByRole('row',{name:/Maple/})).toContainText('Due 26 Nov');
    }
    await page.getByRole('button',{name:'Review browser entries'}).click();
    await expect(page.locator('[data-sales-share-status]')).toContainText('1 already in Shared Sales');
    expect(saves).toBe(0);
    await page.getByRole('button',{name:'Edit Maple'}).click();
    const editor = page.getByRole('dialog',{name:'Manage a stay'});
    await editor.getByLabel('Price (AUD)',{exact:true}).fill('135.50');
    await editor.getByRole('button',{name:'Save price'}).click();
    await expect(editor).toContainText('Sample offline');
    await editor.getByRole('button',{name:'Save price'}).click();
    await expect.poll(()=>saves).toBe(1);
    await phone.getByRole('button',{name:'Refresh ledger'}).click();
    await expect(phone.getByRole('row',{name:/Maple/})).toContainText('$135.50');
    await expect(page.getByRole('row',{name:/Maple/})).toContainText('$135.50');
  } finally { await mobile.close(); }
});

test('Shared Sales unlock recovers after a refresh and after closing the tab',async ({browser,baseURL})=>{
  const context=await browser.newContext({serviceWorkers:'block'});
  let pending, saves=0;
  let record={dogName:'Maple',startDate:'2026-11-24',endDate:'2026-11-26',dueDate:'2026-11-26',
    channel:'direct',priceType:'fixed',rate:12500,total:12500,expenses:0,payments:[],bookkeepingNote:'',revision:'r1'};
  try {
    await context.route('https://docs.google.com/**',route=>route.fulfill({body:csv,contentType:'text/csv'}));
    await context.route('https://script.google.com/**',async route=>{
      const body=new URLSearchParams(route.request().postData() || '');
      if (body.get('action') !== 'private_sales') return route.abort();
      const request=JSON.parse(body.get('payloadJson'));
      const headers={'Access-Control-Allow-Origin':'*'};
      if (request.operation==='commit') {
        pending=request.entries[0].record;
        return route.fulfill({headers,json:{result:'error',error:'Sample offline'}});
      }
      if (pending) {
        record={...pending,revision:'r'+(++saves+1)};
        pending=null;
      }
      await route.fulfill({headers,json:{result:'success',records:{[stayId]:record}}});
    });
    let page=await context.newPage();
    const unlock=async(amount)=>{
      await page.getByRole('rowheader',{name:/Maple/}).waitFor();
      await page.getByText('Shared Sales',{exact:true}).click();
      await page.getByLabel('Owner access key').fill('a-fixture-owner-access-key-32-characters');
      await page.getByRole('button',{name:'Unlock'}).click();
      await expect(page.getByRole('row',{name:/Maple/})).toContainText('$'+amount);
    };
    await page.goto(baseURL+'/sales-master.html');
    await unlock('125.00');
    for (const amount of ['135.50','145.50']) {
      await page.getByRole('button',{name:'Edit Maple'}).click();
      const editor=page.getByRole('dialog',{name:'Manage a stay'});
      await editor.getByLabel('Price (AUD)',{exact:true}).fill(amount);
      await editor.getByRole('button',{name:'Save price'}).click();
      await expect(editor).toContainText('Sample offline');
      if (amount==='135.50') await page.reload();
      else {
        await page.close();
        page=await context.newPage();
        await page.goto(baseURL+'/sales-master.html');
      }
      await unlock(amount);
    }
    expect(saves).toBe(2);
  } finally { await context.close(); }
});

test('Sales template can be edited in spreadsheet format and imported after preview', async ({page,baseURL}) => {
  await page.route('https://docs.google.com/**',route=>route.fulfill({body:csv,contentType:'text/csv'}));
  await page.route('https://script.google.com/**',route=>route.abort());
  await page.goto(baseURL+'/sales-master.html');
  await expect(page.getByRole('rowheader',{name:/Maple/})).toBeVisible();
  await page.getByText('Spreadsheet tools',{exact:true}).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:'Download import template'}).click();
  const template = await download;
  const parsed = parse(await fs.readFile(await template.path(),'utf8'));
  expect(parsed.ok).toBe(true);
  expect(parsed.records[1].cells[0]).toBe(stayId);
  const rows = parsed.records.map(row=>row.cells);
  rows[1][7] = '135.50';
  rows[1][8] = '26/11/2026';
  rows[1][9] = '12';
  rows[1][10] = 'Treats, café';
  const file = {name:'sales.csv',mimeType:'text/csv',buffer:Buffer.from(encode(rows))};
  await page.locator('[data-sales-file]').setInputFiles(file);
  await expect(page.getByText('Review prices and expenses before importing.')).toBeVisible();
  await expect(page.getByText('Unpriced',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Apply 1 entry'}).click();
  await expect(page.getByRole('row',{name:/Maple/})).toContainText('$135.50');
  await page.locator('[data-sales-file]').setInputFiles(file);
  await expect(page.locator('[data-sales-file-status]')).toContainText('Download a fresh template');
  await page.reload();
  await expect(page.getByRole('row',{name:/Maple/})).toContainText('$12.00');
  await page.getByRole('button',{name:'Edit Maple'}).click();
  const editor = page.getByRole('dialog',{name:'Manage a stay'});
  await editor.getByRole('checkbox',{name:/Paid/}).check();
  await editor.getByRole('button',{name:'Save price'}).click();
  await expect(editor.getByText(/payment recorded/i)).toBeVisible();
  await editor.getByText('Payment history',{exact:true}).click();
  await editor.getByRole('button',{name:'Record refund'}).click();
  await editor.getByLabel('Amount (AUD)').fill('20.00');
  await editor.getByRole('button',{name:'Save refund'}).click();
  await expect(editor.getByText('Refund recorded.')).toBeVisible();
  await expect(editor.getByText('$20.00 outstanding')).toBeVisible();
});

test('private stay shows an owner time proposal separately from confirmed times', async ({page,baseURL}) => {
  const token = 'a'.repeat(64);
  const captured = [];
  await page.route('https://script.google.com/**',async route=>{
    const body = new URLSearchParams(route.request().postData());
    const payload = JSON.parse(body.get('payloadJson'));
    captured.push(payload);
    await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{result:'success',value:{
      dogName:'Maple',startDate:'2026-11-24',endDate:'2026-11-26',update:'Maple settled in.',
      times:{dropoffTime:'09:00',pickupTime:'16:00'},canEdit:true,canEditDropoff:false,revision:'r1',
      handoverRequest:payload.operation === 'handover' ? {id:'r2',status:'pending',times:{dropoffTime:'09:00',pickupTime:payload.pickupTime}} : null
    }}});
  });
  await page.goto(baseURL+'/owner-stay.html#token='+token);
  await expect(page.getByText('Maple settled in.')).toBeVisible();
  await expect(page.getByLabel('Drop-off')).toBeDisabled();
  await page.getByLabel('Pick-up').fill('16:30');
  await page.getByRole('button',{name:'Request time change'}).click();
  await expect(page.getByRole('status')).toHaveText('Request sent for approval.');
  await expect(page.locator('[data-owner-confirmed]')).toContainText('16:00');
  await expect(page.locator('[data-owner-request]')).toContainText('Awaiting approval · Drop-off 09:00 · Pick-up 16:30');
  expect(captured).toHaveLength(2);
  expect(captured[1]).toMatchObject({operation:'handover',token,revision:'r1',startDate:'2026-11-24',endDate:'2026-11-26',pickupTime:'16:30'});
});

test('Care shows proposed and confirmed times before the sitter approves', async ({page,baseURL}) => {
  const requestId = 'pending-id';
  const dogId = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  const stayKey = 'maple|2026-11-24|2026-11-26';
  const writes = [];
  await page.route(baseURL+'/owner-test',route=>route.fulfill({contentType:'text/html',body:`<body data-waffle-page="directory">
    <article class="directory-card is-profile-active" data-directory-dog-id="${dogId}" data-directory-stay-id="${stayId}" data-directory-stay-key="${stayKey}">
      <details class="directory-care-records-disclosure" open></details>
    </article></body>`}));
  await page.route('https://script.google.com/**',async route=>{
    const payload=JSON.parse(new URLSearchParams(route.request().postData()).get('payloadJson'));
    writes.push(payload);
    const approved = payload.operation === 'handover_approve';
    await route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{result:'success',value:{
      times:{dropoffTime:'09:00',pickupTime:approved?'16:30':'16:00'},
      request:{id:requestId,status:approved?'approved':'pending',times:{dropoffTime:'09:00',pickupTime:'16:30'}},
      canApprove:!approved
    }}});
  });
  await page.goto(baseURL+'/owner-test');
  await page.evaluate(()=>{window.WAFFLE_MAINTENANCE_GATE={endpoint:'https://script.google.com/fixture'};});
  await page.addScriptTag({path:'palz-owner-tools.js'});
  await page.getByText('Owner link and record recovery').click();
  await page.getByLabel('Owner access key').fill('fixture-key');
  await page.getByRole('button',{name:'Review time request'}).click();
  const pickup = page.getByRole('row',{name:/Pick-up/});
  await expect(pickup).toContainText('16:00');
  await expect(pickup).toContainText('16:30');
  await page.getByRole('button',{name:'Approve times'}).click();
  await expect(page.getByRole('status')).toHaveText('Last time request approved.');
  expect(writes.map(({operation,requestId})=>[operation,requestId])).toEqual([
    ['handover_review',undefined],['handover_approve',requestId]
  ]);
});

test('extension compares the balances before saving and retries Sales without extending twice', async ({page,baseURL}) => {
  const dogId = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  await page.setViewportSize({width:320,height:690});
  await page.route(baseURL+'/extension-test',route=>route.fulfill({contentType:'text/html',body:`<body data-waffle-page="directory">
    <article class="directory-card is-profile-active" data-directory-dog-name="Maple" data-directory-dog-id="${dogId}"
      data-directory-stay-id="${stayId}" data-directory-start-date="2026-11-24" data-directory-end-date="2026-11-26"
      data-directory-stay-key="maple|2026-11-24|2026-11-26">
      <button data-v11113-extend-stay>Extend stay</button>
    </article></body>`}));
  await page.route(baseURL+'/directory.html?**',route=>route.fulfill({body:'<title>Saved stay</title>',contentType:'text/html'}));
  await page.goto(baseURL+'/extension-test');
  const entry = {dogName:'Maple',startDate:'2026-11-24',endDate:'2026-11-26',dueDate:'2026-11-26',
    channel:'direct',priceType:'fixed',rate:12500,total:12500,expenses:500,payments:[{method:'Cash',date:'2026-11-24',cents:5000}],bookkeepingNote:'Food'};
  await page.evaluate(({stayId,entry})=>{
    localStorage.setItem('palz-stay:sales:v1',JSON.stringify({[stayId]:entry}));
    window.calls=0;
    window.sendPayloadToAppsScript=async payload=>{
      window.calls++;
      return {result:'success',stayId:payload.stayId};
    };
  },{stayId,entry});
  await page.addStyleTag({path:'waffle-v11.1.13.css'});
  await page.addScriptTag({path:'palz-sales.js'});
  await page.evaluate(()=>{
    const sales = window.PALZ_SALES;
    let attempts = 0;
    window.PALZ_SALES={...sales,saveExtensionSale:(...args)=>{
      if (++attempts === 1) throw Error('Fixture Sales unavailable');
      return sales.saveExtensionSale(...args);
    }};
  });
  const nightlyQuote = await page.evaluate(sale=>window.PALZ_SALES.quoteExtension(sale,'2026-11-28',
    {...sale,priceType:'nightly',rate:6250}),entry);
  expect(nightlyQuote).toMatchObject({total:'$250.00',balance:'$200.00'});
  await page.addScriptTag({path:'waffle-v11.1.13.js'});
  await page.getByRole('button',{name:'Extend stay'}).click();
  const modal = page.getByRole('dialog',{name:'Extend stay'});
  await expect(modal.locator('[data-original-booking-details]')).toContainText('Maple · 24 Nov 2026 – 26 Nov 2026');
  await expect(modal.locator('[data-booking-date-changes]')).toContainText('26 Nov 2026 → 27 Nov 2026');
  await expect(modal.locator('[data-extension-balance]')).toContainText('$125.00 → $125.00 total');
  await expect(modal.getByRole('button',{name:'Extend stay',exact:true})).toBeDisabled();
  await modal.getByLabel('Fixed price').selectOption('change');
  await modal.getByLabel('New total (AUD)').fill('45.00');
  await expect(modal.locator('[data-extension-balance]')).toContainText('cover the payments');
  await expect(modal.getByRole('button',{name:'Extend stay',exact:true})).toBeDisabled();
  await modal.getByLabel('New total (AUD)').fill('155.00');
  await expect(modal.locator('[data-extension-balance]')).toContainText('$75.00 → $105.00 balance');
  await modal.getByRole('button',{name:'Extend stay',exact:true}).click();
  await expect(modal.locator('[data-v11113-stay-dates-status]')).toContainText('Stay extended. Sales still needs attention.');
  expect(await page.evaluate(()=>window.calls)).toBe(1);
  const navigation = page.waitForNavigation();
  await modal.getByRole('button',{name:'Retry price update'}).click();
  await navigation;
  const updated = await page.evaluate(id=>JSON.parse(localStorage.getItem('palz-stay:sales:v1'))[id],stayId);
  expect(updated).toMatchObject({endDate:'2026-11-27',total:15500,expenses:500,payments:entry.payments});
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('temporaryConfirmedStays')).length)).toBe(1);
});
