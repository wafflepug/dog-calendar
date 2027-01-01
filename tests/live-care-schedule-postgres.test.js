const assert = require('node:assert/strict');
const {createHash, randomUUID} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const {createContext, runInContext} = require('node:vm');

const source = ['CareActivityPostgres.js','CareRoutineLog.js','CareSchedulePostgres.js','CareSchedule.js']
  .map(file => readFileSync('apps-script/'+file,'utf8')).join('\n');
const headers = ['Stay ID','Dog ID','Revision','Schedule JSON'];
const first = {stayId:'a0000000-0000-4000-8000-000000000001',dogId:'b0000000-0000-4000-8000-000000000001',stayKey:'sample-a'};
const second = {stayId:'a0000000-0000-4000-8000-000000000002',dogId:'b0000000-0000-4000-8000-000000000002',stayKey:'sample-b'};
const revision = 'c0000000-0000-4000-8000-000000000001';
const feed = {type:'feeding',time:'07:00'}, walk = {type:'walk',time:'15:00'}, medicine = {type:'medication',time:'18:00'};
const seed = [first.stayId,first.dogId,revision,JSON.stringify([feed,walk])];
const copy = value => JSON.parse(JSON.stringify(value));

function fixture(cells = [headers,seed]) {
  const state = {cells:copy(cells),revisions:[],properties:{},sheetId:42,writes:0,locked:false,fenced:false};
  const props = {getProperty:key=>state.properties[key],setProperty:(key,value)=>{state.properties[key]=value;}};
  const fence = {
    getDescription:()=> 'Palz Stay Care Schedule PostgreSQL rollback fence', setDescription(){return this;},
    addEditor(){},getEditors:()=>[],canDomainEdit:()=>false,setUnprotectedRanges(){},setWarningOnly(){},
    isWarningOnly:()=>false,remove(){state.fenced=false;}
  };
  const sheet = {
    getSheetId:()=>state.sheetId,getParent:()=>({getId:()=> 'sample-workbook'}),getMaxRows:()=>100,
    getLastRow:()=>state.cells.length,getLastColumn:()=>state.cells[0]?.length || 0,
    getProtections:()=>state.fenced?[fence]:[],protect(){state.fenced=true;return fence;},
    getRange(start,column,count,width) {
      assert.equal(column,1);
      assert.equal(width,4);
      return {getValues:()=>copy(state.cells.slice(start-1,start-1+count)),
        getFormulas:()=>Array.from({length:count},()=>Array(width).fill(state.formula?'=1':'')),
        setNumberFormat(){return this;},
        setValues(rows) {
          state.writes++;
          state.beforeWrite?.();
          rows.forEach((row,i)=>{state.cells[start-1+i]=copy(row);});
          if (state.corrupt) state.cells.at(-1)[3]='[]';
        }};
    }
  };
  const booking = {...first,dogName:'Sample pet',startDate:'2026-12-21',endDate:'2026-12-23'};
  const context = createContext({
    console:{log(){}},
    PropertiesService:{getScriptProperties:()=>props},
    Session:{getEffectiveUser:()=>({getEmail:()=> 'fixture@example.test'}),getScriptTimeZone:()=> 'Australia/Sydney'},
    SpreadsheetApp:{ProtectionType:{SHEET:'sheet'},flush(){}},
    Utilities:{getUuid:randomUUID,DigestAlgorithm:{SHA_256:'SHA-256'},
      computeDigest:(_,value)=>[...createHash('sha256').update(value).digest()],
      formatDate:(_,__,format)=>format==='HH:mm'?'08:00':'2026-12-22'},
    stayOperationBookingIndexV11226_:()=>({byId:{[first.stayId]:booking,[second.stayId]:second},
      byKey:{[first.stayKey]:[booking],[second.stayKey]:[second]},idCounts:{[first.stayId]:1,[second.stayId]:1}}),
    readStayOperationsV11226_:()=>[{stayId:first.stayId,status:'checked_in'}],
    sitterTime_:time=>time
  });
  runInContext(source,context);
  context.careScheduleSheet_=()=>sheet;
  context.reminderWithOwnerLock_=fn=>{
    if (state.locked) throw Error('Another Waffle House update is running.');
    state.locked=true;
    try {return fn(props);} finally {state.locked=false;}
  };
  state.properties.PALZ_CARE_SCHEDULE_POSTGRES_PASSWORD='a'.repeat(64);
  state.properties.PALZ_CARE_SCHEDULE_POSTGRES_KEY='b'.repeat(64);
  function makeRevision(row,predecessor,baseline) {
    return {stay_id:row[0],revision:row[2],predecessor,baseline,cells:JSON.stringify(row)};
  }
  context.waffleNeonQuery_=(role,password,sql,params)=>{
    assert.equal(role,'palz_care_schedule_app');
    assert.equal(params.at(-1),'b'.repeat(64));
    if (sql.includes('care-schedule-preflight')) return [{proof:'care-schedule-preflight',allowed:'t'}];
    if (sql.startsWith('WITH checkpoint')) {
      state.proof=params[1];
      state.revisions=JSON.parse(params[2]).map(row=>makeRevision(row,'',1));
      return state.revisions;
    }
    if (sql.includes(' AS proof FROM')) return [{proof:state.proof}];
    if (sql.includes('baseline::int')) return state.revisions;
    if (sql.includes('DISTINCT ON')) return [...new Map(state.revisions.map(entry=>[entry.stay_id,entry])).values()]
      .filter(entry=>!params[1]||params[1]===entry.stay_id||sql.includes('stay_id=ANY')&&JSON.parse(params[1]).includes(entry.stay_id)).sort((a,b)=>a.stay_id.localeCompare(b.stay_id));
    if (sql.startsWith('INSERT INTO')) {
      const prior=state.revisions.filter(entry=>entry.stay_id===params[1]).at(-1);
      if ((prior?.revision||'')!==params[3]) return [];
      const record=makeRevision(JSON.parse(params[4]),params[3],0);
      state.revisions.push(record);
      return [record];
    }
    throw Error('Unknown SQL');
  };
  return {ctx:context,state};
}

test('cuts over and reads only the current schedule while retaining occurrence identity',()=>{
  const {ctx,state}=fixture();
  const taskId=ctx.careScheduleEventId_(first.stayId,'2026-12-22',feed);
  ctx.careActivityRowsForSchedule_=()=>[[taskId,first.stayId,first.dogId,'sample-a','feeding','null','2026-12-21T20:00:00Z']];
  assert.equal(ctx.verifyLiveCareSchedulePostgres().mode,'sheets');
  assert.deepEqual(copy(ctx.cutoverLiveCareSchedulePostgres()),{mode:'postgres',rows:1,verified:true});
  assert.equal(ctx.verifyLiveCareSchedulePostgres().postgresMatchesJournal,true);
  assert.equal(state.fenced,true);
  assert.throws(()=>ctx.careScheduleSave_({...first,expectedRevision:revision,slots:[medicine]}),/Confirm/);
  ctx.careScheduleSave_({...first,expectedRevision:revision,slots:[feed,medicine],medicationConfirmed:true});
  assert.throws(()=>ctx.careScheduleSave_({...first,expectedRevision:revision,slots:[feed]}),/Reload/);
  const created=ctx.careScheduleSave_({...second,slots:[walk]}).schedule;
  ctx.careScheduleSave_({...second,expectedRevision:created.revision,slots:[]});
  assert.equal(state.writes,0);
  assert.deepEqual(copy(ctx.careScheduleGet_(second).schedule.slots),[]);
  const tasks=ctx.careScheduleToday_().tasks;
  assert.equal(tasks[0].eventId,taskId);
  assert.equal(tasks[0].completedAt,'2026-12-21T20:00:00.000Z');
  assert.equal(tasks[1].type,'medication');
});

test('restores the exact current rows, pauses competing saves and never overwrites a later Sheets edit',()=>{
  const {ctx,state}=fixture();
  ctx.cutoverLiveCareSchedulePostgres();
  ctx.careScheduleSave_({...first,expectedRevision:revision,slots:[feed]});
  ctx.careScheduleSave_({...second,slots:[walk]});
  const expected=copy(ctx.readCareScheduleRollbackPlan_(ctx.careScheduleStore_()).expected);
  state.beforeWrite=()=>{
    assert.equal(state.locked,true);
    assert.throws(()=>ctx.careScheduleSave_({...first,slots:[]}),/paused/);
  };
  assert.equal(ctx.rollbackLiveCareScheduleToSheets().receipt.rows,2);
  assert.deepEqual(state.cells,[headers,...expected]);
  assert.equal(state.fenced,false);
  delete state.beforeWrite;
  ctx.careScheduleSave_({...second,expectedRevision:expected[1][2],slots:[]});
  assert.equal(ctx.rollbackLiveCareScheduleToSheets().alreadyOnSheets,true);
  assert.equal(state.cells[2][3],'[]');
});

test('refuses a replaced tab, checkpoint edits, formulas and failed readback',()=>{
  for (const mutate of [state=>{state.sheetId=43;},state=>{state.cells[1][3]='[]';},state=>{state.formula=true;},state=>{state.corrupt=true;}]) {
    const {ctx,state}=fixture();
    ctx.cutoverLiveCareSchedulePostgres();
    ctx.careScheduleSave_({...first,expectedRevision:revision,slots:[feed]});
    mutate(state);
    assert.throws(()=>ctx.rollbackLiveCareScheduleToSheets(),/tab changed|checkpoint changed|formulas|did not verify/);
    assert.equal(ctx.careScheduleStore_().mode,'rollback');
    assert.throws(()=>ctx.careScheduleSave_({...first,slots:[]}),/paused/);
  }
});

test('an empty checkpoint can roll back and a verified interrupted restore does not write again',()=>{
  const {ctx,state}=fixture([headers]);
  ctx.cutoverLiveCareSchedulePostgres();
  ctx.careScheduleSave_({...first,slots:[feed]});
  const store=ctx.careScheduleStore_();
  const {expected}=ctx.readCareScheduleRollbackPlan_(store);
  state.cells=[headers,...copy(expected)];
  state.properties.PALZ_CARE_SCHEDULE_STORAGE=JSON.stringify({...store,mode:'rollback'});
  assert.equal(ctx.rollbackLiveCareScheduleToSheets().receipt.rows,1);
  assert.equal(state.writes,0);
});

test('A low quota pauses background rounds but permits a real sample schedule edit and read-back',()=>{
  const {ctx,state}=fixture();
  ctx.cutoverLiveCareSchedulePostgres();
  const code=readFileSync('apps-script/Code.js','utf8');
  runInContext(readFileSync('apps-script/NeonTransfer.js','utf8'),ctx);
  runInContext(code.slice(code.indexOf('var READ_ONLY_SHEET_ACTIONS_'),code.indexOf('/* ========================================================================',code.indexOf('var READ_ONLY_SHEET_ACTIONS_'))),ctx);
  runInContext(code.slice(code.indexOf('function processSheetActionWithV108Receipt_'),code.indexOf('function processSheetActionReceiptCore_')),ctx);
  const cache=new Map();
  ctx.CacheService={getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v),remove:k=>cache.delete(k)})};
  ctx.LockService={getUserLock:()=>({tryLock:()=>true,releaseLock(){}}),getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})};
  state.properties[ctx.WAFFLE_FETCH_LEDGER_]=JSON.stringify({[Math.floor(Date.now()/3600000)]:16000});
  const query=ctx.waffleNeonQuery_;
  let calls=0;
  ctx.waffleNeonQuery_=(...args)=>{
    assert.equal(ctx.waffleReserveFetch_(),true);
    calls++;
    return query(...args);
  };
  ctx.processSheetActionReceiptCore_=data=>data.action==='save_care_schedule' ? ctx.careScheduleSave_(data) : ctx.careScheduleToday_();
  const dispatch=ctx.processSheetActionWithV108Receipt_;
  assert.equal(dispatch({action:'get_today_care_schedule',background:true}).result,'error');
  assert.equal(calls,0);
  const saved=dispatch({...first,action:'save_care_schedule',background:true,expectedRevision:revision,
    slots:[feed,medicine],medicationConfirmed:true}).schedule;
  assert.ok(calls>0);
  assert.notEqual(saved.revision,revision);
  assert.equal(ctx.careScheduleGet_(first).schedule.revision,saved.revision);
  assert.equal(dispatch({action:'get_today_care_schedule',background:true}).result,'error');
});

test('mirrored schedules survive failed probes, competing revisions and a lost reply',()=>{
  const {ctx,state}=fixture();
  ctx.cutoverLiveCareSchedulePostgres();
  const control=require('./fixtures/outage-mirrors')(ctx,'schedule');
  control.offline=true;
  const initial = ctx.outageSyncStatus_()[0];
  const props = ctx.PropertiesService.getScriptProperties();
  const key = ctx.outageKey_('schedule');
  const old = JSON.parse(props.getProperty(key));
  delete old.verifiedAt;
  props.setProperty(key,JSON.stringify(old));
  assert.equal(ctx.outageSyncStatus_()[0].state,'unverified');
  control.offline=false;
  ctx.outageMaintenance_();
  control.offline=true;
  const verified = ctx.outageSyncStatus_()[0];
  assert.equal(verified.state,'ready');
  assert.equal(initial.state,'ready');
  const change={...first,expectedRevision:revision,slots:[feed,medicine],medicationConfirmed:true};
  const saved=ctx.careScheduleSave_(change).schedule;
  assert.throws(()=>ctx.careScheduleSave_(structuredClone(change)),/Reload/);
  const pending = ctx.outageSyncStatus_()[0];
  assert.equal(pending.pending,1);
  assert.equal(pending.state,'pending');
  assert.equal(pending.verifiedAt,verified.verifiedAt);
  const read=ctx.careScheduleGet_(first).schedule;
  assert.equal(read.revision,saved.revision);
  assert.deepEqual(copy(read.slots),copy(saved.slots));
  assert.throws(()=>ctx.rollbackLiveCareScheduleToSheets(),/Reconcile/);
  assert.equal(state.revisions.length,1);
  control.offline=false;
  control.loseReply=true;
  ctx.outageMaintenance_();
  assert.equal(state.revisions.length,2);
  ctx.outageMaintenance_();
  assert.equal(ctx.verifyLiveOutageMirrors().schedule.verified,true);
  assert.equal(state.revisions.length,2);
  assert.equal(ctx.outageSyncStatus_()[0].state,'ready');
  assert.equal(ctx.careScheduleGet_(first).schedule.revision,saved.revision);
  const proof=ctx.outageMirror_('schedule').proof;
  control.cells[proof.slot][0]=control.cells[proof.slot][0].replace('18:00','19:00');
  assert.throws(()=>ctx.careScheduleGet_(first),/checksum/);
});
