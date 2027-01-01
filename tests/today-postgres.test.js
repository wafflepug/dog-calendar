const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const backend = fs.readFileSync('apps-script/TodayPostgres.js', 'utf8');
const frontend = fs.readFileSync('waffle-app.js', 'utf8');
const day = '2026-12-21';
const key = (name, start, end) => [name.toLowerCase(), start, end].join('|');
const columns = ['Dog Name','Breed','Start Date','End Date','Owner','Contact Number','Notes','Booking Type','Dog ID','Stay ID'];
const rows = [columns, ['Expected dog','Pug',day,'2026-12-22','synthetic private owner','0400000000',
  'synthetic private note','Confirmed Boarding','dog-1','stay-1']];
const plain = value => JSON.parse(JSON.stringify(value));

function makeBackend({ enabled = true, mode = 'hit' } = {}) {
  const cached = {day, capturedAt: Date.now(), bookings: [], operations: []};
  const calls = [];
  const properties = {getProperty: name => ({
    PALZ_TODAY_POSTGRES_ENABLED: String(enabled), PALZ_TODAY_POSTGRES_PASSWORD: 'a'.repeat(64)
  })[name]};
  const ctx = vm.createContext({
    PropertiesService: {getScriptProperties: () => properties},
    Utilities: {formatDate: () => day},
    getWaffleDataVersionPropertyKey_: key => key,
    normalizeDateValue_: value => value,
    makeGuestStayKey_: key,
    getTargetSheet_: () => ({
      getParent: () => ({getSheetByName: () => ({getLastRow: () => 5})}),
      getDataRange: () => ({getDisplayValues: () => rows})
    }),
    readStayOperations_: () => [{stayId:'stay-1', stayKey:key('Expected dog', day, '2026-12-22'),
      dogName:'Expected dog', status:'checked_in', note:'synthetic private note'}],
    LockService: {getScriptLock: () => ({tryLock: () => true, releaseLock() {}})},
    CacheService: {getScriptCache: () => ({get: () => null, put() {}})},
    UrlFetchApp: {
      fetch: (url, request) => {
        assert.match(url, /^https:\/\/ep-odd-snow-[\w.-]+\.neon\.tech\/sql$/);
        assert.equal(request.followRedirects, false);
        const {query, params} = JSON.parse(request.payload);
        calls.push(query.split(' ')[0]);
        if (mode === 'down') throw Error('database timeout');
        const response = query.startsWith('SELECT')
          ? (mode === 'hit' ? [{payload: JSON.stringify(cached)}] : [])
          : [{payload: params[3]}];
        return {getResponseCode: () => 200, getContentText: () => JSON.stringify({rows:response})};
      }
    }
  });
  vm.runInContext(backend, ctx);
  return {ctx, calls, read: () => plain(ctx.getTodayPostgres_())};
}

test('Today reuses only the matching snapshot and still refreshes Meet & Greet status',async()=>{
  const requests = [];
  const payload = makeBackend({mode:'miss'}).read().payload;
  const ctx = vm.createContext({
    WAFFLE_PAGE:'calendar',document:{hidden:false,getElementById:()=>({}),addEventListener(){}},
    showMirrorSyncStatus(){},
    setInterval(){},getLocalTodayDateString:()=>day,globalCalendar:{getEvents:()=>[]},
    renderV10OperationsHome(){},queryAppsScript:async request=>{
      requests.push(request);
      const result = {result:'success',verified:true,source:'postgres',todayVersion:'sample-token',capturedAt:Date.now()};
      if (requests.length===1) return {...result,payload};
      if (requests.length===2) return {...result,unchanged:true,meetDone:{mode:'postgres',day,keys:['sample']}};
      if (requests.length===3) return {...result,unchanged:true,todayVersion:'wrong-token'};
      return {result:'success',source:'sheets',verified:true,payload};
    }
  });
  vm.runInContext(frontend.slice(frontend.indexOf('const todayPostgres ='),frontend.indexOf('function todayActionPosition')),ctx);
  const poll = async()=>vm.runInContext('todayPostgres.nextRead=0;readTodayPostgres();todayPostgres.pending',ctx);
  await poll();
  await poll();
  assert.equal(requests[0].knownTodayVersion,undefined);
  assert.equal(requests[1].knownTodayVersion,'sample-token');
  assert.equal(vm.runInContext('todayPostgres.meetDone.keys[0]',ctx),'sample');
  assert.equal(vm.runInContext('todayPostgres.snapshot.bookings.length',ctx),payload.bookings.length);
  await poll();
  assert.equal(vm.runInContext('todayPostgres.snapshot',ctx),null);
  await poll();
  assert.equal(requests[3].knownTodayVersion,undefined);
  assert.equal(vm.runInContext('todayPostgres.snapshot.source',ctx),'sheets');
});

test('Today uses the full records store even when the old cache is disabled', () => {
  const {ctx,read,calls} = makeBackend({enabled:false});
  const store = {mode:'postgres'};
  ctx.bookingRecordsStore_ = () => store;
  ctx.bookingRecordToday_ = () => {};
  ctx.bookingRecordRead_ = (active,scope) => {
    assert.equal(active,store);
    assert.deepEqual(plain(scope),{records:['bookings','operations'],care:[]});
    return {result:'success',source:'sheets',verified:true};
  };
  assert.equal(read().verified,true);
  assert.deepEqual(calls,[]);
});

test('Today cache hits PostgreSQL and falls back when disabled or unavailable', () => {
  const hit = makeBackend();
  assert.equal(hit.read().source, 'postgres');
  assert.deepEqual(hit.calls, ['SELECT']);
  for (const config of [{enabled:false}, {mode:'down'}]) {
    const testBackend = makeBackend(config);
    assert.deepEqual(testBackend.read(), {result:'success', source:'sheets'});
  }
});

test('a missed cache reads Sheets and returns only the PostgreSQL-returned projection', () => {
  const miss = makeBackend({mode:'miss'});
  const result = miss.read();
  assert.equal(result.source, 'postgres');
  assert.deepEqual(miss.calls, ['SELECT','INSERT']);
  assert.equal(result.payload.bookings[0].name, 'Expected dog');
  assert.equal(result.payload.operations[0].status, 'checked_in');
  assert.doesNotMatch(JSON.stringify(result), /synthetic private|0400000000|aaaaaaa/);
});

test('only Today uses the validated PostgreSQL list and preserves Sheets action context', () => {
  const snapshot = makeBackend({mode:'miss'}).read().payload;
  const sheet = { id:'source-event', extendedProps:{
    stayId:'stay-1', dogId:'dog-1', dogName:'Expected dog', rawStartDate:day, rawEndDate:'2026-12-22',
    owner:'existing details', phone:'existing contact', bookingType:'Confirmed Boarding'
  }};
  const unknownSheet = { ...sheet, id:'other', extendedProps:{...sheet.extendedProps, dogName:'Sheets-only'} };
  const state = { temporary: [], rendered: [], loaded: [] };
  const ctx = vm.createContext({
    WAFFLE_PAGE:'calendar', document:{hidden:false,getElementById:()=>({}),addEventListener(){},body:{dataset:{}}},
    setInterval(){}, getLocalTodayDateString:()=>day, getLocalArray:()=>state.temporary,
    v10EventRawDates:event=>({start:event.extendedProps.rawStartDate,end:event.extendedProps.rawEndDate}),
    v110OperationForStay:()=>null, meetGreetTimeFromNotes:()=>'', queryAppsScript:()=>Promise.resolve({source:'sheets'}),
    globalCalendar:{getEvents:()=>[sheet,unknownSheet]}, v110LatestCalendarEvents:[],
    renderV10OperationsHome(){state.rendered.push('today');}
  });
  const start = frontend.indexOf('const todayPostgres =');
  const finish = frontend.indexOf('function todayActionPosition', start);
  assert.ok(start >= 0 && finish > start);
  vm.runInContext(frontend.slice(start, finish), ctx);
  ctx.snapshot = snapshot;
  ctx.sheet = sheet;
  ctx.input = [sheet, unknownSheet];
  vm.runInContext('todayPostgres.nextRead=Infinity; todayPostgres.snapshot=snapshot', ctx);
  const fromPostgres = plain(vm.runInContext('selectTodayReadEvents(input)', ctx));
  assert.equal(fromPostgres.length, 1);
  assert.equal(fromPostgres[0].extendedProps.todayPostgresOperation.status, 'checked_in');
  assert.equal(fromPostgres[0].extendedProps.owner, 'existing details');
  assert.equal(ctx.document.body.dataset.todayReadSource, 'postgres');
  assert.equal(ctx.globalCalendar.getEvents().length, 2);
  state.temporary.push({pending:true});
  assert.equal(vm.runInContext('selectTodayReadEvents(input)', ctx), ctx.input);
  assert.equal(ctx.document.body.dataset.todayReadSource, 'sheets');
  state.temporary.length = 0;
  vm.runInContext('todayPostgres.snapshot={...snapshot,capturedAt:0}', ctx);
  assert.equal(vm.runInContext('selectTodayReadEvents(input)', ctx), ctx.input);
});
