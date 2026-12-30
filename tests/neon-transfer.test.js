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
  const context = vm.createContext({
    console:{log:s=>logs.push(s)},
    PropertiesService:{getScriptProperties:()=>({getProperty:key=>props.get(key)||null,setProperty:(key,value)=>props.set(key,value)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})},
    canonicalStayMutationPayloadV11225_:hash,
    getWaffleDataVersionPropertyKey_:key=>key,
    UrlFetchApp:{fetch:(_,options)=>{
      const {query,params}=JSON.parse(options.payload);
      const selected = rows.filter(row=>params[1]?.split(',').includes(row.mutation_id.split('_')[1]));
      const care = careRows.filter(row=>params[1]?.split(',').includes(row.mutation_id.split('_')[1]));
      const heads = query.startsWith('SELECT DISTINCT ON') && query.includes('OR (epoch=$3');
      const data = heads ? selected.map(({mutation_id})=>({mutation_id})) :
        query.startsWith('SELECT DISTINCT ON') ? care : selected;
      if (heads) {
        for (const kind of params[3].split(',').filter(Boolean)) {
          const last = careRows.filter(row=>row.mutation_id.split('_')[1]===kind).at(-1);
          if (last) data.push({mutation_id:last.mutation_id});
        }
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
    console.log(label,{fullBytes,markerBytes,savedPercent:((1-markerBytes/fullBytes)*100).toFixed(2)});
  }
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
