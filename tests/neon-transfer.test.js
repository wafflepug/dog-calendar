const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

function sample() {
  const props = new Map(), logs = [];
  const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('base64url');
  const store = {mode:'postgres',epoch:'sample',targets:{bookings:{},operations:{}}};
  const rows = ['bookings','operations'].map((kind,index)=>{
    const id = 'grid_'+kind+'_00000000-0000-4000-8000-00000000000'+index;
    const grid = [['Sample ID','Name','Note'],...Array.from({length:index ? 57 : 143},(_,i)=>
      ['sample-'+i,'Pet '+i,'Sample care note — 🐾'])];
    return {mutation_id:id,plan:JSON.stringify({kind,id,grid,fingerprint:hash(grid)})};
  });
  const careRows = [];
  for (const [kind,count] of [['care',70],['intake',32],['legacy',12]]) {
    for (let row=2;row<count+2;row++) {
      const id = 'care_'+kind+'_'+row+'_00000000-0000-4000-8000-00000000000'+(row%10);
      const plan = {kind,id,row,cells:['sample-'+row,'Pet '+row,'Sample care note — 🐾']};
      careRows.push({mutation_id:id,seq:careRows.length+1,plan:JSON.stringify(plan)});
    }
  }
  const cache = new Map();
  const context = vm.createContext({
    CacheService:{getScriptCache:()=>({get:key=>cache.get(key),put:(key,value)=>cache.set(key,value),remove:key=>cache.delete(key)})},
    console:{log:s=>logs.push(s)},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props.get(key)||null,setProperty:(key,value)=>props.set(key,value)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}}),
      getUserLock:()=>({tryLock:()=>true,releaseLock(){}})},
    canonicalStayMutationPayloadV11225_:hash,
    getWaffleDataVersionPropertyKey_:key=>key,
    UrlFetchApp:{fetch:(_,options)=>{
      const {query,params}=JSON.parse(options.payload);
      const selected = rows.filter(row=>params[1]?.split(',').includes(row.mutation_id.split('_')[1]));
      const care = careRows.filter(row=>params[1]?.split(',').includes(row.mutation_id.split('_')[1]));
      const heads = query.startsWith('SELECT DISTINCT ON') && query.includes('OR (epoch=$3');
      let data = heads ? selected.map(({mutation_id})=>({mutation_id})) :
        query.startsWith('SELECT DISTINCT ON') ? care : selected;
      if (heads) {
        for (const kind of params[3].split(',').filter(Boolean)) {
          const last = careRows.filter(row=>row.mutation_id.split('_')[1]===kind).at(-1);
          if (last) data.push({mutation_id:last.mutation_id});
        }
      }
      if (query.includes("AS fingerprint FROM")) {
        data=selected.map(row=>{const {kind,fingerprint}=JSON.parse(row.plan);return {kind,fingerprint};});
      }
      if (query.startsWith('WITH latest AS')) {
        data=careRows.filter(row=>row.mutation_id.startsWith('care_care_') &&
          JSON.parse(params[1]).includes(JSON.parse(row.plan).cells[1]))
          .map(({mutation_id,plan})=>({mutation_id,plan}));
      }
      const bytes = Buffer.from(JSON.stringify({rows:data}));
      return {getResponseCode:()=>200,getContent:()=>bytes,getContentText:()=>bytes.toString('utf8')};
    }}
  });
  for (const file of ['TodayPostgres','BookingRecordsPostgres','CalendarPostgres','GuestsPostgres','NeonTransfer']) {
    vm.runInContext(readFileSync('apps-script/'+file+'.js','utf8'),context);
  }
  for (const name of ['GUESTS','CALENDAR']) {
    props.set('PALZ_'+name+'_POSTGRES_ENABLED','true');
    props.set('PALZ_'+name+'_POSTGRES_KEY','a'.repeat(64));
    props.set('PALZ_'+name+'_POSTGRES_PASSWORD','b'.repeat(64));
  }
  context.carePgSettings_=()=>({mode:'postgres',epoch:'care-sample',key:'sample-care',targets:{care:[],intake:[],legacy:[]}});
  context.getBelongingsHeaders_=()=>['Sample ID','Name','Note'];
  context.INTAKE_HEADERS_=context.LEGACY_INTAKE_HEADERS_=context.getBelongingsHeaders_();
  context.carePgPrefix_=(kind,row)=>'care_'+kind+'_'+row+'_';
  context.bookingRecordCalendar_=()=>({result:'success',csv:'sample',potentialStays:[]});
  context.bookingRecordGuests_=()=>({result:'success',bookings:[]});
  context.bookingRecordsStore_=()=>store;
  context.todayPostgresToday_=()=> '2026-12-30';
  context.bookingRecordViewFor_=()=>({});
  context.bookingRecordToday_=()=>({result:'success',payload:{day:context.todayPostgresToday_()}});
  context.bookingPgQuery_=(sql,args)=>context.waffleNeonQuery_('palz_booking_writes_app','sample-secret',sql,args);
  context.bookingRecordProofState_=()=>({hashes:{bookings:'sample',operations:'sample',care:'sample',intake:'sample',legacy:'sample'}});
  return {context,props,logs,rows,careRows,cache};
}

test('Arrivals reuses only the same verified booking and operations revisions',()=>{
  const {context:ctx,rows}=sample();
  ctx.waffleReadVariant_=(_,data)=>JSON.stringify(data.stayIds || []);
  const read=data=>ctx.neonTransferMeasure_('get_stay_operations',()=>ctx.bookingRecordRoute_(
    {action:'get_stay_operations',...data},()=>({result:'success',records:[]})));
  const bytes=()=>ctx.getNeonTransferReport().workflows.arrivals.bytes;
  const first=read({});
  const known={knownVersion:first.version,knownVariant:first.variant,knownResponseTag:first.responseTag};
  const cold=bytes();
  assert.equal(read(known).unchanged,true);
  const warm=bytes()-cold;
  console.log('Arrivals sample bytes', {cold,warm});
  assert.ok(warm<cold/10);
  assert.ok(read({...known,stayIds:['sample-1']}).records);
  assert.ok(read({...known,knownResponseTag:'old'}).records);
  for (const row of rows) {
    const current=read({});
    const plan=JSON.parse(row.plan);
    plan.id=row.mutation_id=row.mutation_id.replace(/.$/,'9');
    row.plan=JSON.stringify(plan);
    assert.ok(read({...known,knownVersion:current.version,knownResponseTag:current.responseTag}).records);
  }
});

test('Audit checks membership, transfers only missing revisions and validates cached rows',()=>{
  const {context:ctx,cache}=sample();
  vm.runInContext(readFileSync('apps-script/AuditHistoryPostgres.js','utf8'),ctx);
  ctx.AUDIT_LOG_HEADERS_=Array(13).fill('');
  const journal=[];
  function append() {
    const cells=Array(13).fill('Sample update');
    cells[9]=JSON.stringify({note:'Sample care entry '.repeat(12)});
    const plan=ctx.auditPgPlan_(journal.length+2,cells);
    journal.push({mutation_id:plan.id,plan:JSON.stringify(plan)});
  }
  for(let i=0;i<500;i++) append();
  ctx.CacheService.getScriptCache=()=>({
    get:key=>cache.get(key),put:(key,val)=>cache.set(key,val),
    getAll:keys=>Object.fromEntries(keys.map(key=>[key,cache.get(key)])),
    putAll:entries=>Object.entries(entries).forEach(([key,val])=>cache.set(key,val))
  });
  ctx.UrlFetchApp.fetch=(_,options)=>{
    const {query,params}=JSON.parse(options.payload);
    const rows=query.includes(' IN (') ? journal.filter(row=>JSON.parse(params[1]).includes(row.mutation_id))
      : journal.slice(-params[2]).reverse();
    const bytes=Buffer.from(JSON.stringify({rows:query.startsWith('SELECT mutation_id FROM')
      ? rows.map(({mutation_id})=>({mutation_id})) : rows}));
    return {getResponseCode:()=>200,getContent:()=>bytes,getContentText:()=>bytes.toString()};
  };
  const read=()=>ctx.neonTransferMeasure_('get_audit_log',()=>ctx.auditPgPlans_({epoch:'sample'},500));
  const bytes=()=>ctx.getNeonTransferReport().workflows.audit.bytes;
  const first=read();
  const cold=bytes();
  assert.deepEqual(read(),first);
  const warm=bytes()-cold;
  append();
  assert.equal(read().at(-1).row,502);
  const changed=bytes()-cold-warm;
  console.log('Audit sample bytes',{cold,warm,changed});
  assert.ok(changed<cold/3);
  const key='PALZ_AUDIT_sample_'+journal.at(-1).mutation_id;
  cache.delete(key);
  assert.equal(read().at(-1).row,502);
  cache.set(key,journal[0].plan);
  assert.throws(read,/integrity/);
});

test('Today measures UTF-8 response bytes and requests only heads on an unchanged poll',()=>{
  const {context:ctx,props,logs,rows}=sample();
  const read = request=>ctx.neonTransferMeasure_('get_today_postgres',()=>ctx.getTodayPostgres_(request));
  const initial = read({});
  const known = {knownTodayVersion:initial.todayVersion};
  const fullBytes = Buffer.byteLength(JSON.stringify({rows}));
  const markerBytes = Buffer.byteLength(JSON.stringify({rows:rows.map(({mutation_id})=>({mutation_id}))}));
  assert.equal(ctx.getNeonTransferReport().workflows.today.bytes,fullBytes);
  assert.equal(read(known).unchanged,true);
  const totals=ctx.getNeonTransferReport().workflows.today;
  assert.equal(totals.bytes,fullBytes+markerBytes);
  assert.equal(totals.calls,2);
  assert.equal(totals.skippedDownloads,1);
  assert.equal(totals.matchedChecks,1);
  assert.equal(totals.estimatedSavedBytes,fullBytes-markerBytes);
  assert.equal(ctx.getNeonTransferReport().estimatedSavedBytes,fullBytes-markerBytes);
  assert.ok(markerBytes<fullBytes);
  console.log('Sample Today bytes', {fullBytes,markerBytes});
  props.set('PALZ_BOOKING_RECORDS_STORAGE_PENDING','sample');
  assert.equal(read(known).source,'unavailable');
  props.delete('PALZ_BOOKING_RECORDS_STORAGE_PENDING');
  props.set('directory','changed');
  assert.ok(read(known).payload);
  assert.doesNotMatch(logs.join(' '),/sample-secret|Sample care note|Pet 1|grid_bookings/);
});

test('Compare sample Calendar and guest roster downloads with their unchanged probes',()=>{
  for (const [label,action,roster] of [
    ['Calendar','get_calendar_postgres'],['Active guests','get_guest_roster_postgres','active'],
    ['Past guests','get_guest_roster_postgres','past']
  ]) {
    const {context:ctx}=sample();
    const read = knownRecordVersion=>ctx.neonTransferMeasure_(action,()=>roster
      ? ctx.getGuestsPostgres_({roster,knownRecordVersion}) : ctx.getCalendarPostgres_({knownRecordVersion}));
    const full = read();
    assert.equal(full.source,'postgres');
    const fullBytes = ctx.getNeonTransferReport().bytes;
    const unchanged = read(full.recordVersion);
    assert.equal(unchanged.unchanged,true);
    assert.equal(unchanged.bookings,undefined);
    assert.equal(unchanged.csv,undefined);
    const markerBytes = ctx.getNeonTransferReport().bytes - fullBytes;
    assert.ok(markerBytes > 0 && markerBytes < fullBytes);
    const usage = ctx.getNeonTransferReport().workflows[roster ? 'guests' : 'calendar'];
    assert.equal(usage.skippedDownloads,1);
    assert.equal(usage.matchedChecks,1);
    assert.equal(usage.estimatedSavedBytes,fullBytes-markerBytes);
    console.log(label,{fullBytes,markerBytes,savedPercent:((1-markerBytes/fullBytes)*100).toFixed(2)});
  }
});

test('Unmatched checks count without estimating bytes or reusing a different roster',()=>{
  const {context:ctx,cache}=sample();
  const read = (roster,knownRecordVersion)=>ctx.neonTransferMeasure_('get_guest_roster_postgres',
    ()=>ctx.getGuestsPostgres_({roster,knownRecordVersion}));
  const active = read('active');
  cache.clear();
  read('past');
  assert.equal(read('active',active.recordVersion).unchanged,true);
  const usage=ctx.getNeonTransferReport().workflows.guests;
  assert.equal(usage.skippedDownloads,1);
  assert.equal(usage.matchedChecks,0);
  assert.equal(usage.estimatedSavedBytes,0);
});

test('Measurements distinguish workflows and count failed responses without leaking details',()=>{
  const {context:ctx}=sample();
  const query=()=>ctx.waffleNeonQuery_('palz_booking_writes_app','sample-secret','SELECT sample',[]);
  ctx.neonTransferMeasure_('get_calendar_postgres',query);
  ctx.neonTransferMeasure_('get_guest_roster_postgres',query);
  ctx.UrlFetchApp.fetch=()=>({getResponseCode:()=>402,getContent:()=>Buffer.from('Paused')});
  assert.throws(()=>ctx.neonTransferMeasure_('get_today_postgres',query),/unavailable/);
  const report=ctx.getNeonTransferReport();
  assert.equal(report.workflows.calendar.calls,1);
  assert.equal(report.workflows.guests.calls,1);
  assert.equal(report.workflows.today.failed,1);
  assert.equal(report.workflows.today.bytes,6);
  ctx.LockService.getScriptLock=()=>({tryLock:()=>false});
  ctx.UrlFetchApp.fetch=()=>({getResponseCode:()=>200,getContent:()=>[],getContentText:()=>'{"rows":[]}'});
  assert.equal(query().length,0);
});

test('A paused Neon project suppresses background calls but permits manual and recovery probes',()=>{
  const {context:ctx,cache}=sample();
  let calls=0;
  const fetch=ctx.UrlFetchApp.fetch;
  ctx.UrlFetchApp.fetch=()=>{calls++;return {getResponseCode:()=>402,getContent:()=>Buffer.from('paused')};};
  const request=(action,background)=>ctx.neonTransferMeasure_(action,()=>ctx.waffleNeonQuery_('palz_booking_writes_app','sample','SELECT sample',[]),background);
  assert.throws(()=>request('get_today_postgres',true),/unavailable/);
  assert.ok(cache.has(ctx.NEON_PAUSE_KEY_));
  for (const action of ['get_calendar_postgres','get_guest_roster_postgres','get_today_care_schedule']) {
    assert.throws(()=>request(action,true),/paused/);
  }
  assert.equal(calls,1);
  assert.throws(()=>request('get_calendar_postgres',false),/unavailable/);
  assert.equal(calls,2);
  ctx.UrlFetchApp.fetch=fetch;
  request('outage_maintenance',false);
  assert.ok(!cache.has(ctx.NEON_PAUSE_KEY_));
  request('get_prearrival_checks',true);
  assert.equal(ctx.getNeonTransferReport().workflows.prearrival.calls,1);
});

test('The owner connection probe reports transport failures without credentials or SQL',()=>{
  const {context:ctx,logs}=sample();
  ctx.Session={getEffectiveUser:()=>({getEmail:()=> 'owner@example.test'}),getActiveUser:()=>({getEmail:()=> 'owner@example.test'})};
  ctx.console.warn=message=>logs.push(message);
  ctx.UrlFetchApp.fetch=()=>{throw Error('Timeout: sample-secret');};
  assert.equal(ctx.verifyNeonConnection().connected,false);
  assert.match(logs.join(' '),/timeout/);
  assert.equal(ctx.neonReadCooldown_(),true);
  ctx.neonUpdatePause_(200);
  assert.equal(ctx.neonReadCooldown_(),false);
  assert.doesNotMatch(logs.join(' '),/sample-secret|SELECT/);
  ctx.Session.getActiveUser=()=>({getEmail:()=> ''});
  assert.throws(()=>ctx.verifyNeonConnection(),/Owner authentication/);
});

test('The notification badge checks the version without reading a feed or hitting Neon',()=>{
  const {context:ctx,props}=sample();
  const code=readFileSync('apps-script/Code.js','utf8');
  vm.runInContext(code.slice(code.indexOf('function notificationBadgeVersion_'),code.indexOf('function getPushSubscriptionsSheet_')),ctx);
  ctx.waffleCacheFingerprint_=ctx.canonicalStayMutationPayloadV11225_;
  ctx.getNotificationCentreVersion_=()=> 'sample-day';
  ctx.getTargetSheet_=()=>({getParent:()=>({getSpreadsheetTimeZone:()=> 'Australia/Sydney'})});
  ctx.buildNotificationCentrePayload_=()=>assert.fail('Unexpected full feed');
  const read=knownBadgeVersion=>ctx.bookingRecordRoute_({action:'get_notification_centre',badgeOnly:true},
    ()=>ctx.getNotificationCentreResponse_({badgeOnly:true,knownBadgeVersion}));
  const marker=read().badgeVersion;
  assert.equal(read(marker).changed,false);
  props.set('PALZ_BOOKING_RECORDS_STORAGE_REVISION','changed');
  assert.equal(read(marker).changed,true);
  assert.equal(ctx.getNeonTransferReport().bytes,0);
});

test('A single profile fetches only its care row after checking booking fingerprints',()=>{
  const {context:ctx,rows}=sample();
  const original=ctx.bookingRecordSnapshot_;
  ctx.bookingRecordSnapshot_=(store,scope,backup,heads)=>{
    if (!backup) return original(store,scope,backup,heads);
    return {grids:{bookings:JSON.parse(rows[0].plan).grid},targets:{bookings:{}}};
  };
  ctx.validStayIdV11225_=()=>true;
  const read = request=>ctx.neonTransferMeasure_('get_guest_profile',()=>ctx.bookingRecordRoute_(request,()=>{
    return {result:'success'};
  }));
  const request={action:'get_guest_profile',stayKey:'Pet 2',stayId:'sample-stay',dogId:'sample-dog'};
  assert.equal(read({action:'get_guest_profile'}).source,'postgres');
  const fullBytes=ctx.getNeonTransferReport().bytes;
  assert.equal(read(request).source,'postgres');
  const scopedBytes=ctx.getNeonTransferReport().bytes-fullBytes;
  assert.ok(scopedBytes<fullBytes);
  console.log('Profile sample',{fullBytes,scopedBytes,savedPercent:((1-scopedBytes/fullBytes)*100).toFixed(2)});
  assert.equal(read({action:'get_guest_profile',stayKey:'Pet 2'}).source,'postgres');
});

test('Notification and floor plan portraits reuse verified summaries and batch missing stays',async()=>{
  const {context:ctx,rows}=sample();
  const original=ctx.bookingRecordSnapshot_;
  ctx.bookingRecordSnapshot_=(store,scope,backup,heads)=>backup
    ? {grids:{bookings:JSON.parse(rows[0].plan).grid},targets:{bookings:{}}}
    : original(store,scope,backup,heads);
  const bookings=Array.from({length:10},(_,i)=>({
    stayKey:'Pet '+(i+2),stayId:'stay-'+i,dogId:'dog-'+i,dogName:'Sample '+i
  }));
  const records=bookings.map(booking=>({...booking,dogPhoto:{url:'sample/'+booking.dogId}}));
  const directory={bookings,summaries:records.slice(0,7).map(record=>({
    stayKey:record.stayKey,identity:record,dogPhoto:record.dogPhoto
  }))};
  const calls=[];
  const read=request=>ctx.neonTransferMeasure_(request.action,()=>ctx.bookingRecordRoute_(request,()=>({
    result:'success',records:records.filter(record=>request.stayKeys?.includes(record.stayKey))
  })));
  ctx.window={queryAppsScript:async request=>{calls.push(request);return read(request);}};
  const code=readFileSync('waffle-app.js','utf8');
  vm.runInContext(code.slice(code.indexOf('async function readGuestPortraits('),code.indexOf('let notificationPortraits')),ctx);
  const bytes=()=>ctx.getNeonTransferReport().bytes;
  read({action:'get_guest_directory'});
  read({action:'get_past_guest_directory',limit:250});
  const oldGuests=bytes();
  const visible=bookings.slice(0,7);
  assert.equal((await ctx.readGuestPortraits(visible,[directory])).size,7);
  const newGuests=bytes()-oldGuests;
  assert.equal(newGuests,0);
  for (const booking of bookings) read({action:'get_guest_belongings',stayKey:booking.stayKey});
  const oldBelongings=bytes()-oldGuests;
  const portraits=await ctx.readGuestPortraits(bookings,[directory]);
  const newBelongings=bytes()-oldGuests-oldBelongings;
  assert.equal(calls.length,1);
  assert.deepEqual(Array.from(calls[0].stayKeys),['Pet 10','Pet 11','Pet 9']);
  assert.ok(newBelongings<oldBelongings);
  for (const booking of bookings) assert.equal(portraits.get(booking).photo.url,'sample/'+booking.dogId);
  console.log('Portrait sample bytes',{oldGuests,newGuests,oldBelongings,newBelongings});
  const wrong={...bookings[0],dogId:'different'};
  assert.equal((await ctx.readGuestPortraits([wrong],[directory])).size,0);
  assert.equal((await ctx.readGuestPortraits([bookings[0]],[directory,directory])).size,0);
  assert.equal((await ctx.readGuestPortraits([{dogName:'Unknown'}],[])).size,0);
  const byName={dogName:bookings[0].dogName};
  assert.equal((await ctx.readGuestPortraits([byName],[directory])).size,0);
  assert.equal((await ctx.readGuestPortraits([byName],[directory,{bookings:[]}])).size,1);
  assert.equal((await ctx.readGuestPortraits([byName],[directory,{bookings:[{...bookings[0],stayKey:'other'}]}])).size,0);
  assert.equal((await ctx.readGuestPortraits([bookings[0]],[])).size,1);
});

test('Two devices share one profile download, scoped by identity and committed revision',()=>{
  const first=sample(), second=sample();
  const phone=first.context, desktop=second.context;
  desktop.CacheService=phone.CacheService;
  desktop.PropertiesService=phone.PropertiesService;
  desktop.LockService=phone.LockService;
  const request={action:'get_guest_profile',stayKey:'Pet 2',stayId:'sample-stay',dogId:'sample-dog'};
  for (const ctx of [phone,desktop]) {
    ctx.validStayIdV11225_=()=>true;
    const original=ctx.bookingRecordSnapshot_;
    ctx.bookingRecordSnapshot_=(store,scope,backup,heads)=>backup ?
      {grids:{bookings:JSON.parse(first.rows[0].plan).grid},targets:{bookings:{}}} : original(store,scope,backup,heads);
  }
  let downloads=0;
  const read=(ctx,data=request)=>ctx.neonTransferMeasure_(data.action,()=>ctx.bookingRecordRoute_(data,()=>{
    downloads++;
    return {result:'success',record:{dogId:data.dogId,stayId:data.stayId}};
  }));
  const fetch=phone.UrlFetchApp.fetch;
  let concurrent;
  phone.UrlFetchApp.fetch=(...args)=>{
    if (!concurrent) concurrent=read(desktop);
    return fetch(...args);
  };
  assert.equal(read(phone).source,'postgres');
  assert.equal(concurrent.source,'unavailable','unverified Sheets must not substitute during a pending download');
  const before=phone.getNeonTransferReport().workflows.profiles.calls;
  assert.equal(read(desktop).record.dogId,request.dogId);
  assert.equal(phone.getNeonTransferReport().workflows.profiles.calls,before);
  assert.equal(downloads,1);
  assert.equal(read(desktop,{...request,dogId:'another-dog'}).record.dogId,'another-dog');
  assert.equal(read(desktop,{...request,stayId:'another-stay'}).record.stayId,'another-stay');
  first.props.set('PALZ_CARE_RECORDS_STORAGE_REVISION','new-care');
  assert.equal(read(phone).source,'postgres');
  first.props.set('PALZ_BOOKING_RECORDS_STORAGE_REVISION','new-booking');
  assert.equal(read(desktop).source,'postgres');
  assert.equal(downloads,5);
  first.props.set('PALZ_CARE_RECORDS_STORAGE_PENDING','pending');
  assert.equal(read(phone).source,'unavailable');
  assert.equal(downloads,5);
});

test('Rolling quota stops background requests across devices and preserves save capacity',()=>{
  const first=sample(), phone=first.context, desktop=sample().context;
  desktop.CacheService=phone.CacheService;
  desktop.PropertiesService=phone.PropertiesService;
  desktop.LockService=phone.LockService;
  let now=Date.UTC(2027,0,2,1);
  phone.Date=desktop.Date=class extends Date {static now(){return now;}};
  const hour=now/3600000;
  first.props.set(phone.WAFFLE_FETCH_LEDGER_,JSON.stringify({[hour-24]:15999}));
  let calls=0;
  const fetch=phone.UrlFetchApp.fetch;
  phone.UrlFetchApp.fetch=desktop.UrlFetchApp.fetch=(...args)=>{calls++;return fetch(...args);};
  const query=(ctx,action,background)=>ctx.neonTransferMeasure_(action,
    ()=>ctx.waffleNeonQuery_('palz_booking_writes_app','sample','SELECT sample',[]),background);
  query(phone,'get_guest_profile',true);
  assert.equal(phone.getNeonTransferReport().fetchBudget.estimatedCalls,16000);
  assert.throws(()=>query(desktop,'get_guest_profile',true),/paused/);
  assert.equal(calls,1);
  query(desktop,'save_care_schedule',false);
  assert.equal(calls,2);
  first.cache.clear();
  assert.throws(()=>query(phone,'get_today_postgres',true),/paused/);
  now+=3600000;
  query(desktop,'get_today_postgres',true);
  assert.equal(calls,3);
});

test('Sample list and activity views transfer only current rows and needed events',()=>{
  const {context:ctx}=sample();
  for (const file of ['CareActivityPostgres','RemindersPostgres','OrganiserTasksPostgres']) {
    vm.runInContext(readFileSync('apps-script/'+file+'.js','utf8'),ctx);
  }
  const noteRows=Array.from({length:20},(_,i)=>['','', 'note-'+i,'Open','','','','Sample reminder','Pilot','']);
  const tasks=noteRows.map((_,i)=>({row:['task-'+i,'task','Sample task','','','{}','2026-12-30T00:00:00Z'],revision:1}));
  const journal=Array.from({length:100},(_,i)=>({key:'edit-'+i,before:noteRows[0],after:noteRows[1]}));
  const activity=journal.map((_,i)=>({row:JSON.stringify(['event-'+i,'stay','dog','key','walk','"Sample walk"',new Date(i*60000).toISOString()])}));
  ctx.UrlFetchApp.fetch=(_,options)=>{
    const {query,params}=JSON.parse(options.payload);
    const records= query.startsWith('WITH current_rows') ? [{total:20,rows:JSON.stringify(noteRows.slice(-params[0]))}] :
      query.startsWith('WITH current_tasks') ? [{epoch:'sample',rows:JSON.stringify(tasks)}] :
      query.startsWith('WITH relevant') ? [activity[0],activity.at(-1)] :
      query.includes('palz_care_activity') ? activity :
      [{revision:1,state:JSON.stringify({epoch:'sample',rows:query.includes('palz_reminders')?noteRows:tasks,baseline:noteRows,journal})}];
    const response=Buffer.from(JSON.stringify({rows:records}));
    return {getResponseCode:()=>200,getContent:()=>response,getContentText:()=>response.toString()};
  };
  ctx.getReminderPg_=(sql,args)=>ctx.waffleNeonQuery_('palz_reminders_app','sample',sql,args)[0];
  ctx.organiserTaskQuery_=(sql,args)=>ctx.waffleNeonQuery_('palz_organiser_tasks_app','sample',sql,args);
  ctx.careActivityQuery_=(sql,args)=>ctx.waffleNeonQuery_('palz_care_activity_app','sample',sql,args);
  ctx.REMINDERS_NOTES_HEADERS_=noteRows[0];
  ctx.reminderNoteRowToObject_=row=>row;
  ctx.sortReminderNoteRecords_=rows=>rows;
  ctx.V11115_ORGANISER_HEADERS_=tasks[0].row;
  ctx.v11115OrganiserItemFromRow_=row=>({id:row[0],type:row[1],updatedAt:row[6]});
  const store={mode:'postgres',epoch:'sample'};
  for (const [action,old,optimised,expected] of [
    ['get_reminders_notes',()=>ctx.reminderReadPg_().state.rows,()=>ctx.reminderReadPgRecords_(20),20],
    ['get_organiser',()=>ctx.readOrganiserTaskPg_().state.rows,()=>ctx.readOrganiserTaskView_().rows,20],
    ['get_today_care_schedule',()=>ctx.readActivityRowsDirect_(store,['stay']),()=>ctx.careActivityRowsForSchedule_(store,['stay'],['event-0']),2]
  ]) {
    const before=ctx.getNeonTransferReport().bytes;
    ctx.neonTransferMeasure_(action,old);
    const fullBytes=ctx.getNeonTransferReport().bytes-before;
    assert.equal(ctx.neonTransferMeasure_(action,optimised).length,expected);
    const scopedBytes=ctx.getNeonTransferReport().bytes-before-fullBytes;
    assert.ok(scopedBytes<fullBytes);
    console.log(action,{fullBytes,scopedBytes,savedPercent:((1-scopedBytes/fullBytes)*100).toFixed(2)});
  }
});
