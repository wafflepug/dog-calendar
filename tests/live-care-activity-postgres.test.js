const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync, writeFileSync} = require('node:fs');
const {createHash, randomUUID} = require('node:crypto');
const vm = require('node:vm');

const files = ['CareActivityPostgres.js','CareRoutineLog.js','CareSchedule.js'];
const source = files.map(file=>readFileSync('apps-script/'+file,'utf8')).join('\n');
const stayId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const dogId = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const stayKey = 'sample|2027-01-06|2027-01-08';
const booking = {stayId,dogId,stayKey,dogName:'Sample pet',startDate:'2027-01-06',endDate:'2027-01-08'};
const first = ['40000000-0000-4000-8000-000000000001',stayId,dogId,stayKey,'walk','"[Sample] Checkpoint"','2027-01-07T01:00:00.000Z'];
const followUp = {eventId:'40000000-0000-4000-8000-000000000004',stayId,dogId,stayKey,type:'walk',note:'[Sample] After rollback'};
const plain = value => JSON.parse(JSON.stringify(value));

function harness(rows = [first]) {
  const state = {headers:['Event ID','Stay ID','Dog ID','Stay Key','Type','Note JSON','Recorded At'],
    rows:plain(rows),events:[],metadata:null,fenced:false,audit:0,writeCount:0,properties:{},queries:[]};
  const protection = {setDescription(){return this;},getDescription:()=> 'Palz Stay Care Activity PostgreSQL rollback fence',
    addEditor(){},getEditors:()=>[],canDomainEdit:()=>false,setUnprotectedRanges(){},setWarningOnly(){},
    isWarningOnly:()=>false,remove(){state.fenced=false;}};
  const sheet = {
    getSheetId:()=>12,getParent:()=>({getId:()=> 'sample-workbook'}),
    getLastColumn:()=>7,getLastRow:()=>state.rows.length+1,getMaxRows:()=>100,
    getProtections:()=>state.fenced ? [protection] : [],
    protect(){state.fenced=true;return protection;},
    appendRow(row){state.rows.push(plain(row));},
    getRange(start,_,count,width) {
      return {getValues:()=>[state.headers,...state.rows].slice(start-1,start-1+count),
        getFormulas:()=>Array.from({length:count},()=>Array(width).fill(state.formula?'=FORMULA()':'')),
        setNumberFormat(){return this;},
        setValues(batch) {
          state.writeCount++;
          state.rows.splice(start-2,batch.length,...plain(batch));
          if(state.corrupt)state.rows.at(-1)[5]='"Altered readback"';
        }};
    }
  };
  const ctx = vm.createContext({Date,console:{log(){}},
    PropertiesService:{getScriptProperties:()=>({
      getProperty:key=>state.properties[key],setProperty:(key,value)=>{state.properties[key]=value;},
      deleteProperty:key=>{delete state.properties[key];}
    })},
    Session:{getScriptTimeZone:()=> 'Australia/Sydney',getEffectiveUser:()=>({getEmail:()=> 'sample@example.test'})},
    Utilities:{getUuid:randomUUID,DigestAlgorithm:{SHA_256:'SHA-256'},
      computeDigest:(_,value)=>[...createHash('sha256').update(value).digest()],
      formatDate:(_,__,format)=>format==='HH:mm' ? '11:00' : '2027-01-07'},
    SpreadsheetApp:{ProtectionType:{SHEET:'sheet'},flush(){}},
    stayOperationBookingIndexV11226_:()=>({byKey:{[stayKey]:[booking]},byId:{[stayId]:booking},idCounts:{[stayId]:1}}),
    readStayOperationsV11226_:()=>[{stayId,stayKey,status:'checked_in'}],
    touchWaffleDataVersion_(){},
    logAuditEvent_(){state.audit++;}
  });
  vm.runInContext(source,ctx);
  ctx.careRoutineLogSheetReadOnly_=()=>sheet;
  ctx.careRoutineLogSheetForWrite_=()=>sheet;
  ctx.careScheduleRows_=()=>[{stayId,dogId,slots:[{type:'feeding',time:'07:00'},{type:'medication',time:'10:00'}]}];
  ctx.reminderWithOwnerLock_=op=>op(ctx.PropertiesService.getScriptProperties());
  state.properties.PALZ_CARE_ACTIVITY_POSTGRES_PASSWORD='a'.repeat(64);
  state.properties.PALZ_CARE_ACTIVITY_POSTGRES_KEY='b'.repeat(64);
  function item(row,baseline) {return {event_id:row[0],stay_id:row[1],row:JSON.stringify(row),baseline};}
  ctx.waffleNeonQuery_ = (role,password,sql,params)=>{
    assert.equal(role,'palz_care_activity_app');
    assert.equal(params.at(-1),'b'.repeat(64));
    state.queries.push({sql,params:plain(params)});
    if (sql.includes('care-activity-preflight'))return [{proof:'care-activity-preflight',allowed:'t'}];
    if (sql.startsWith('WITH checkpoint')) {
      state.metadata=params[1];
      state.events=JSON.parse(params[2]).map(row=>item(row,1));
      return state.events.map((event,i)=>({seq:i+1}));
    }
    if (sql.startsWith('INSERT INTO')) {
      if(state.events.some(event=>event.event_id===params[1]))return [];
      state.events.push(item(JSON.parse(params[3]),0));
      return [{seq:state.events.length}];
    }
    if (sql.includes(' AS metadata FROM'))return state.metadata ? [{metadata:state.metadata}] : [];
    if (sql.includes('event_id=$2'))return state.events.filter(event=>event.event_id===params[1]);
    if (sql.includes('stay_id=ANY'))return state.events.filter(event=>JSON.parse(params[1]).includes(event.stay_id));
    if (sql.includes('baseline::int'))return state.events;
    throw new Error('Unrecognized sample query');
  };
  return {state,ctx,sheet};
}

test('cutover verifies each existing event and preserves the Sheets checkpoint including empty logs',()=>{
  for (const baseline of [[first],[]]) {
    const {state,ctx}=harness(baseline);
    assert.equal(ctx.verifyLiveCareActivityPostgres().postgresReady,true);
    assert.deepEqual(plain(ctx.cutoverLiveCareActivityPostgres()),{mode:'postgres',rows:baseline.length,verified:true});
    assert.deepEqual(state.rows,baseline);
    assert.equal(state.fenced,true);
    assert.equal(ctx.verifyLiveCareActivityPostgres().sheetMatchesPostgres,true);
  }
});

test('the same PostgreSQL event serves Today completions and profile history with medication confirmation and durable retry',()=>{
  const {ctx,state}=harness();
  ctx.cutoverLiveCareActivityPostgres();
  const [feeding,medication]=ctx.careScheduleToday_().tasks;
  assert.equal(ctx.careScheduleToday_().source,'postgres');
  assert.throws(()=>ctx.careScheduleComplete_(medication),/Confirm that medication was given/);
  const firstReply = ctx.careScheduleComplete_(feeding);
  assert.equal(firstReply.event.eventId,feeding.eventId);
  assert.equal(ctx.careScheduleComplete_(feeding).duplicate,true);
  assert.equal(ctx.careScheduleComplete_({...medication,medicationConfirmed:true}).result,'success');
  assert.throws(()=>ctx.recordCareRoutineEvent_({...firstReply.event,note:'Different note'}),/already used/);
  const history = ctx.getCareRoutineLog_(booking);
  assert.equal(history.source,'postgres');
  assert.deepEqual([...history.events.map(item=>item.type)].sort(),['feeding','medication','walk']);
  assert.equal(ctx.careScheduleToday_().tasks.every(item=>!!item.completedAt),true);
  assert.equal(state.rows.length,1);
  assert.equal(state.audit,2);
});

test('rollback verifies the exact suffix and preserves a subsequent Sheets event on retry',()=>{
  const {ctx,state}=harness();
  ctx.cutoverLiveCareActivityPostgres();
  const task=ctx.careScheduleToday_().tasks[0];
  ctx.careScheduleComplete_(task);
  const receipt=ctx.rollbackLiveCareActivityToSheets();
  assert.equal(receipt.verified,true);
  assert.equal(receipt.rows,2);
  assert.equal(receipt.changes,1);
  assert.equal(receipt.columns,7);
  assert.equal(state.fenced,false);
  assert.equal(ctx.careScheduleToday_().source,'sheets');
  assert.equal(ctx.careScheduleComplete_(task).duplicate,true);
  assert.equal(ctx.recordCareRoutineEvent_(followUp).result,'success');
  assert.equal(ctx.rollbackLiveCareActivityToSheets().alreadyOnSheets,true);
  assert.equal(state.rows.at(-1)[0],followUp.eventId);
  assert.equal(state.writeCount,1);
  if(process.env.PALZ_CARE_SAMPLE_SQL_CAPTURE) {
    writeFileSync(process.env.PALZ_CARE_SAMPLE_SQL_CAPTURE,JSON.stringify(state.queries));
  }
});

test('a changed or formula-bearing checkpoint preserves the pause and rejects both types of Care Activity writes',()=>{
  for (const change of [state=>{state.rows[0][5]='"Owner edit"';},state=>{state.formula=true;}]) {
    const {ctx,state}=harness();
    ctx.cutoverLiveCareActivityPostgres();
    const task=ctx.careScheduleToday_().tasks[0];
    ctx.careScheduleComplete_(task);
    change(state);
    assert.throws(()=>ctx.rollbackLiveCareActivityToSheets(),/checkpoint changed|formulas/);
    assert.equal(ctx.careActivityStore_().mode,'rollback');
    assert.throws(()=>ctx.recordCareRoutineEvent_(followUp),/paused/);
    assert.throws(()=>ctx.careScheduleComplete_(task),/paused/);
    assert.equal(state.writeCount,0);
  }
});

test('a failed readback keeps the write gate closed, and a verified interrupted restore does not append twice',()=>{
  const {ctx,state}=harness();
  ctx.cutoverLiveCareActivityPostgres();
  ctx.careScheduleComplete_(ctx.careScheduleToday_().tasks[0]);
  state.corrupt=true;
  assert.throws(()=>ctx.rollbackLiveCareActivityToSheets(),/readback failed/);
  assert.equal(ctx.careActivityStore_().mode,'rollback');
  state.rows.at(-1)[5]=JSON.parse(state.events.at(-1).row)[5];
  assert.equal(ctx.rollbackLiveCareActivityToSheets().verified,true);
  assert.equal(state.writeCount,1);
});

test('offline scheduled completions reconcile once by event ID',()=>{
  const {ctx,state}=harness();
  ctx.cutoverLiveCareActivityPostgres();
  const control=require('./fixtures/outage-mirrors')(ctx,'activity');
  control.offline=true;
  const task=ctx.careScheduleToday_().tasks.find(item=>item.type==='medication');
  assert.throws(()=>ctx.careScheduleComplete_(task),/Confirm/);
  const done=ctx.careScheduleComplete_({...task,medicationConfirmed:true});
  assert.equal(done.event.eventId,task.eventId);
  assert.equal(ctx.careScheduleComplete_({...structuredClone(task),medicationConfirmed:true}).duplicate,true);
  assert.equal(ctx.getCareRoutineLog_(task).events.length,2);
  control.offline=false;
  ctx.outageMaintenance_();
  ctx.outageMaintenance_();
  assert.equal(ctx.outageSyncStatus_()[0].state,'ready');
  assert.equal(ctx.careScheduleComplete_({...structuredClone(task),medicationConfirmed:true}).duplicate,true);
  assert.equal(ctx.verifyLiveOutageMirrors().activity.verified,true);
  assert.equal(state.events.length,2);
});
