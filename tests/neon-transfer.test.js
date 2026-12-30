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
  const context = vm.createContext({
    console:{log:s=>logs.push(s)},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props.get(key)||null,setProperty:(key,value)=>props.set(key,value)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    canonicalStayMutationPayloadV11225_:hash,
    getWaffleDataVersionPropertyKey_:key=>key,
    UrlFetchApp:{fetch:(_,options)=>{
      const {query}=JSON.parse(options.payload);
      const data = query.startsWith('SELECT DISTINCT ON') ? rows.map(({mutation_id})=>({mutation_id})) : rows;
      const bytes = Buffer.from(JSON.stringify({rows:data}));
      return {getResponseCode:()=>200,getContent:()=>bytes,getContentText:()=>bytes.toString('utf8')};
    }}
  });
  for (const file of ['TodayPostgres','BookingRecordsPostgres','NeonTransfer']) {
    vm.runInContext(readFileSync('apps-script/'+file+'.js','utf8'),context);
  }
  context.bookingRecordsStore_=()=>store;
  context.todayPostgresToday_=()=> '2026-12-30';
  context.bookingRecordViewFor_=()=>({});
  context.bookingRecordToday_=()=>({result:'success',payload:{day:context.todayPostgresToday_()}});
  context.bookingPgQuery_=(sql,args)=>context.waffleNeonQuery_('palz_booking_writes_app','sample-secret',sql,args);
  context.bookingRecordProofState_=()=>({hashes:{bookings:'sample',operations:'sample'}});
  return {context,props,logs,rows};
}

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
  assert.ok(markerBytes<fullBytes);
  console.log('Sample Today bytes', {fullBytes,markerBytes});
  props.set('PALZ_BOOKING_RECORDS_STORAGE_PENDING','sample');
  assert.equal(read(known).source,'unavailable');
  props.delete('PALZ_BOOKING_RECORDS_STORAGE_PENDING');
  props.set('directory','changed');
  assert.ok(read(known).payload);
  assert.doesNotMatch(logs.join(' '),/sample-secret|Sample care note|Pet 1|grid_bookings/);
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
