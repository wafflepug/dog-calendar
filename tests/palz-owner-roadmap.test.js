const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const {test} = require('node:test');

const stayId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const dogId = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const booking = {dogName:'Maple',dogNumber:'#00017',species:'cat',stayId,dogId,stayKey:'maple|2026-11-24|2026-11-26',startDate:'2026-11-24',endDate:'2026-11-26'};
const sale = {channel:'direct',priceType:'fixed',rate:15000,total:15000,dueDate:'2026-11-26',expenses:500,payments:[],bookkeepingNote:'Food'};
const source = file => fs.readFileSync('apps-script/'+file,'utf8');
const digest = (_, value) => Array.from(crypto.createHash('sha256').update(value).digest(), byte => byte > 127 ? byte-256 : byte);

function fixture() {
  const tabs = new Map();
  function makeSheet() {
    const rows = [];
    return {getLastRow:()=>rows.length,getMaxRows:()=>100,getDataRange:()=>({getValues:()=>rows}),
      appendRow:row=>rows.push(row),
      getRange:(start,column,height,width)=>({
        getValues:()=>rows.slice(start-1,start-1+height).map(row=>row.slice(column-1,column-1+width)),
        clearContent:()=>rows.slice(start-1,start-1+height).forEach(row=>row.fill('',column-1,column-1+width)),
        setValues:batch=>batch.forEach((row,index)=>{rows[start-1+index]=row;})
      })};
  }
  const spreadsheet = {getSheetByName:name=>tabs.get(name),insertSheet:name=>{const sheet=makeSheet();tabs.set(name,sheet);return sheet;}};
  const key = 'owner-access-key-with-32-characters-or-more';
  const utilities = {Charset:{UTF_8:'UTF-8'},DigestAlgorithm:{SHA_256:'sha256'},computeDigest:digest,getUuid:()=>crypto.randomUUID(),
    base64EncodeWebSafe:value=>Buffer.from(value).toString('base64url'),
    formatDate:(_,__,format)=>format==='HH:mm'?'11:00':'2026-11-24'};
  const ctx = vm.createContext({
    PropertiesService:{getScriptProperties:()=>({getProperty:name=>({PALZ_SALES_ACCESS_KEY:key,PALZ_SALES_SPREADSHEET_ID:'private'})[name]})},
    Utilities:utilities, DriveApp:{Access:{PRIVATE:'private'},getFileById:()=>({getSharingAccess:()=> 'private'})},
    SpreadsheetApp:{openById:()=>spreadsheet,flush(){}}, Session:{getScriptTimeZone:()=> 'Australia/Sydney'},
    getTargetSheet_:()=>({getParent:()=>({...spreadsheet,getId:()=> 'booking'})}),
    stayOperationBookingIndexV11226_:()=>({byId:{[stayId]:booking},byKey:{[booking.stayKey]:[booking]},idCounts:{[stayId]:1}}),
    readStayOperationsV11226_:()=>[{stayId,status:'checked_in'}],
    careRoutineLogUuidValid_:value=>/^[a-f0-9-]{36}$/i.test(value),
    careRoutineLogResolveStay_:()=>({...booking,booking}),
    careRoutineLogSheetReadOnly_:()=>null,
    CARE_ROUTINE_LOG_HEADERS_:['Event ID','Stay ID','Dog ID','Stay Key','Type','Note JSON','Recorded At'],
    recordCareRoutineEvent_:event=>({result:'success',event}),
    sitterHandoverRead_:()=>({times:{dropoffTime:'09:00',pickupTime:'16:00'},revision:'r1'}),
    sitterDate_:value=>value,sitterTime_:value=>value,makeIntakeToken_:()=> 'a'.repeat(64)
  });
  vm.runInContext(['CareRecordsPostgres.js','PrivateSales.js','CareActivityPostgres.js','CareSchedulePostgres.js','CareSchedule.js','OwnerUpdateStayPhotos.js','BelongingsReturns.js','CareRecordIdentity.js','PalzOwnerStay.js'].map(source).join('\n'),ctx);
  return {ctx,tabs,key};
}

test('authenticated Care audit uses read-only row references without names or credentials', () => {
  const {ctx,tabs,key} = fixture();
  const legacyKey = 'maple|2026-12-01|2026-12-05';
  const legacyStayId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
  const linked = {rowNumber:2,stayKey:booking.stayKey,stayId,dogId,valid:true};
  const orphan = {rowNumber:3,stayKey:'old-name',stayId,dogId,valid:true};
  const legacy = {rowNumber:4,stayKey:legacyKey,stayId:'',dogId:'',valid:true};
  ctx.readCareRecordIdentityState_ = () => ({ok:true,rows:[linked,orphan,legacy],values:[['header']],
    byKey:{[linked.stayKey]:[linked],[orphan.stayKey]:[orphan],[legacyKey]:[legacy]}});
  ctx.getBelongingsSheetReadOnly_ = () => null;
  ctx.stayOperationBookingIndexV11226_ = () => ({
    byKey:{[booking.stayKey]:[booking],[legacyKey]:[{stayId:legacyStayId,dogId}]},
    idCounts:{[stayId]:1,[legacyStayId]:1}
  });
  ctx.INTAKE_HEADERS_ = Array.from({length:20},(_,index)=>'h'+index);
  ctx.LEGACY_INTAKE_HEADERS_ = Array.from({length:22},(_,index)=>'h'+index);
  const intakeRow = Array(20).fill('');
  intakeRow[4] = 'private-token';
  intakeRow[5] = booking.stayKey;
  intakeRow[18] = stayId;
  intakeRow[19] = 'cccccccc-cccc-4ccc-8ccc-000000000001';
  const intakeRows = [ctx.INTAKE_HEADERS_, intakeRow];
  tabs.set('Dog_Intake_Records',{
    getLastRow:()=>intakeRows.length,getLastColumn:()=>20,
    getRange:(row,column,height,width)=>({getValues:()=>intakeRows.slice(row-1,row-1+height).map(values=>values.slice(column-1,column-1+width))})
  });
  ctx.assertWaffleActionAllowedDuringMaintenance_ = () => {};
  ctx.jsonResponse_ = value => JSON.parse(JSON.stringify(value));
  ctx.LockService = {getScriptLock:()=>({waitLock(){},hasLock:()=>true,releaseLock(){}})};
  const audit = supplied => ctx.palzOwnerStayResponse_('palz_operator',JSON.stringify({operation:'care_identity_audit',key:supplied}));
  assert.match(audit('wrong').error,/access denied/);
  const result = audit(key);
  assert.equal(result.result,'success');
  assert.deepEqual(result.value,{linked:1,legacy:1,review:2,issues:[
    {source:'Care, belongings and photos',row:3,reason:'No booking matches this stay key'},
    {source:'Website intake',row:2,reason:'Stored IDs conflict with the booking'}
  ]});
  assert.doesNotMatch(JSON.stringify(result),/Maple|private-token|aaaaaaaa/i);
  assert.equal(tabs.size,1);
});

test('Sales ledger requires access, prevents stale writes and retains one immutable revision per change', () => {
  const {ctx,tabs,key} = fixture();
  assert.throws(()=>ctx.privateSalesAuthorize_('wrong'),/access denied/);
  assert.doesNotThrow(()=>ctx.privateSalesAuthorize_(key));
  ctx.privateSalesLedger_({operation:'read'});
  assert.equal(tabs.size,0);
  const request = {operation:'commit',changeId:crypto.randomUUID(),entries:[{stayId,expectedRevision:'',record:sale}]};
  const first = ctx.privateSalesLedger_(request).records[stayId];
  assert.equal(first.total,15000);
  ctx.privateSalesLedger_(request);
  assert.equal(tabs.get('Palz_Private_Sales').getLastRow(),2);
  assert.throws(()=>ctx.privateSalesLedger_({...request,changeId:crypto.randomUUID()}),/changed on another device/);
  const updated = {operation:'commit',changeId:crypto.randomUUID(),entries:[{stayId,expectedRevision:first.revision,record:{...sale,payments:[{method:'Cash',date:'2026-11-24',cents:10000}]}}]};
  assert.equal(ctx.privateSalesLedger_(updated).records[stayId].payments[0].cents,10000);
  assert.equal(tabs.get('Palz_Private_Sales').getLastRow(),3);
});

test('care-only setup provisions a restricted workbook without enabling Sales', () => {
  const {ctx} = fixture();
  const properties = new Map();
  ctx.PropertiesService.getScriptProperties = () => ({
    getProperty:key=>properties.get(key),setProperty:(key,value)=>properties.set(key,value)
  });
  let created = 0;
  const book = {getId:()=> 'care-only'};
  ctx.SpreadsheetApp.create = () => { created++; return book; };
  ctx.SpreadsheetApp.openById = id => {assert.equal(id,book.getId()); return book;};
  assert.equal(ctx.palzOwnerCareWorkbook_(false),null);
  assert.equal(ctx.palzOwnerCareWorkbook_(true),book);
  assert.equal(ctx.palzOwnerCareWorkbook_(true),book);
  assert.equal(created,1);
  assert.deepEqual([...properties.keys()],['PALZ_OWNER_CARE_SPREADSHEET_ID']);
  ctx.DriveApp.getFileById = () => ({getSharingAccess:()=> 'anyone'});
  assert.throws(()=>ctx.palzOwnerCareWorkbook_(false),/restricted/);
});

test('editor setup provisions one restricted workbook and keeps the original access key on retry', () => {
  const {ctx} = fixture();
  const properties = new Map();
  const scriptProperties = {getProperty:name=>properties.get(name),setProperty:(name,value)=>properties.set(name,value)};
  ctx.PropertiesService.getScriptProperties = () => scriptProperties;
  let created = 0;
  let locked = false;
  ctx.LockService = {getScriptLock:()=>({waitLock:()=>{locked = true;},releaseLock:()=>{locked = false;}})};
  ctx.SpreadsheetApp.create = () => { assert.equal(locked,true); created++; return {getId:()=> 'private'}; };
  assert.equal(ctx.setupPalzSharedSales_(),'Shared Sales is configured.');
  const firstKey = properties.get('PALZ_SALES_ACCESS_KEY');
  assert.match(firstKey,/^[0-9a-f]{64}$/i);
  assert.equal(ctx.setupPalzSharedSales_(),'Shared Sales is configured.');
  assert.equal(properties.get('PALZ_SALES_ACCESS_KEY'),firstKey);
  assert.equal(created,1);
  assert.equal(locked,false);
  properties.set('PALZ_SALES_SPREADSHEET_ID','booking');
  assert.throws(()=>ctx.setupPalzSharedSales_(),/separate private spreadsheet/);
  assert.equal(properties.get('PALZ_SALES_ACCESS_KEY'),firstKey);
});

test('scheduled medication requires sitter confirmation and retry uses the same routine-log event', () => {
  const {ctx} = fixture();
  const data = {slots:[{type:'medication',time:'09:00'},{type:'walk',time:'16:00'}]};
  assert.throws(()=>ctx.careScheduleSave_(data),/Confirm the medication/);
  ctx.careScheduleSave_({...data,medicationConfirmed:true});
  const {tasks} = ctx.careScheduleToday_();
  assert.equal(tasks.length,2);
  assert.equal(tasks[0].overdue,true);
  assert.equal(tasks[1].overdue,false);
  assert.throws(() => ctx.careScheduleComplete_(tasks[0]), /Confirm that medication was given/);
  assert.equal(ctx.careScheduleComplete_({...tasks[0],medicationConfirmed:true}).event.eventId,tasks[0].eventId);
  assert.throws(()=>ctx.careScheduleComplete_({...tasks[0],stayId:'wrong'}),/no longer on today/);
});

test('private owner link exposes only approved stay data and stops serving it after revocation', () => {
  const {ctx} = fixture();
  const id = {...booking,booking};
  const {token} = ctx.palzOwnerStayIssue_({operation:'issue',update:'Maple settled in.',intake:''},id);
  const view = ctx.palzOwnerStayRead_({operation:'read',token});
  assert.equal(view.update,'Maple settled in.');
  assert.equal(view.canEditDropoff,false);
  assert.equal(view.times.pickupTime,'16:00');
  assert.equal('dogId' in view,false);
  ctx.palzOwnerStayIssue_({operation:'revoke'},id);
  assert.throws(()=>ctx.palzOwnerStayRead_({operation:'read',token}),/revoked/);
});

test('Care recovery rejects different dog IDs and an occupied destination', () => {
  const {ctx} = fixture();
  const oldKey = 'old name|2026-11-24|2026-11-26';
  const oldValues = ['',oldKey,'Old name',booking.startDate,booking.endDate];
  const entry = {rowNumber:2,stayId,dogId,stayKey:oldKey,valid:true};
  const state = {ok:true,rows:[entry],byKey:{[oldKey]:[entry]},values:[[],oldValues]};
  ctx.getBelongingsSheetReadOnly_ = () => ({});
  ctx.getTargetSheet_ = () => ({getParent:()=>({}),getDataRange:()=>({getValues:()=>[]})});
  ctx.readCareRecordIdentityState_ = () => state;
  ctx.normalizeDateValue_ = date => date;
  ctx.resolveCareBookingIdentity_ = () => ({reason:'no-booking-proves-stay-key'});
  let writes = 0;
  ctx.migrateBelongingsIdentityForGuest_ = () => { writes++; return true; };
  ctx.migrateIntakeIdentitiesForGuest_ = () => ({digital:1,legacy:0});
  ctx.touchWaffleDataVersion_ = () => {};
  const id = {...booking,booking};
  assert.equal(ctx.palzCareRecovery_({},id).candidates[0].key,oldKey);
  state.byKey[booking.stayKey] = [entry];
  assert.throws(()=>ctx.palzCareRecovery_({previousKey:oldKey},id),/safely relinked/);
  delete state.byKey[booking.stayKey];
  assert.throws(()=>ctx.palzCareRecovery_({previousKey:oldKey},{...id,dogId:'wrong'}),/safely relinked/);
  assert.equal(writes,0);
  assert.equal(ctx.palzCareRecovery_({previousKey:oldKey},id).intake.digital,1);
  assert.equal(writes,1);

  entry.stayId = '';
  entry.dogId = '';
  ctx.INTAKE_HEADERS_ = Array(20);
  const intakeSheet = {getMaxColumns:()=>20};
  ctx.getTargetSheet_ = () => ({getParent:()=>({getSheetByName:()=>intakeSheet}),getDataRange:()=>({getValues:()=>[]})});
  const intake = {stayKey:'unrelated',dogName:'Old name',startDate:booking.startDate,endDate:booking.endDate};
  ctx.findIntakeRecordByStableStayId_ = (sheet, requestedStay, requestedDog) => {
    assert.equal(sheet,intakeSheet);
    assert.equal(requestedStay,stayId);
    assert.equal(requestedDog,dogId);
    return intake;
  };
  assert.equal(ctx.palzCareRecovery_({},id).candidates.length,0);
  assert.throws(()=>ctx.palzCareRecovery_({previousKey:oldKey},id),/safely relinked/);
  intake.stayKey = oldKey;
  assert.equal(ctx.palzCareRecovery_({},id).candidates[0].key,oldKey);
  assert.equal(ctx.palzCareRecovery_({previousKey:oldKey},id).recovered,true);
  assert.equal(writes,2);
});

test('owner proposals leave times confirmed until an authenticated sitter approves the exact request', () => {
  const {ctx,key} = fixture();
  const id = {...booking,booking};
  let handover = {times:{dropoffTime:'09:00',pickupTime:'16:00'},revision:'r1'}, writes = 0;
  ctx.sitterHandoverValidate_ = input => input;
  ctx.sitterHandoverTimesMatch_ = (a,b) => a.dropoffTime === b.dropoffTime && a.pickupTime === b.pickupTime;
  ctx.sitterHandoverRead_ = () => handover;
  ctx.sitterHandoverRows_ = () => [];
  ctx.saveSitterHandover_ = data => {
    assert.equal(data.expectedRevision,handover.revision);
    writes++;
    handover = {times:{dropoffTime:data.dropoffTime,pickupTime:data.pickupTime},revision:'r'+(writes+1)};
    return {record:handover};
  };
  ctx.assertWaffleActionAllowedDuringMaintenance_ = () => {};
  ctx.jsonResponse_ = value => JSON.parse(JSON.stringify(value));
  ctx.LockService = {getScriptLock:()=>({waitLock(){},hasLock:()=>true,releaseLock(){}})};
  const {token} = ctx.palzOwnerStayIssue_({operation:'issue'},id);
  const propose = {operation:'handover',token,startDate:booking.startDate,endDate:booking.endDate,
    revision:handover.revision,dropoffTime:'10:00',pickupTime:'16:30'};
  assert.throws(()=>ctx.palzOwnerStayRead_({...propose,endDate:'2026-11-27'}),/dates changed/);
  const request = ctx.palzOwnerStayRead_(propose).handoverRequest;
  assert.equal(ctx.palzOwnerStayRead_(propose).handoverRequest.id,request.id);
  assert.equal(request.status,'pending');
  assert.equal(request.times.dropoffTime,'09:00');
  assert.equal(handover.times.pickupTime,'16:00');
  assert.equal(writes,0);

  const review = (operation, credentials=key, requestId=request.id) => ctx.palzOwnerStayResponse_('palz_operator',
    JSON.stringify({operation,key:credentials,requestId,...booking}));
  const inbox = access => ctx.palzOwnerStayResponse_('palz_operator',JSON.stringify({key:access,operation:'handover_pending'}));
  assert.match(inbox('wrong').error,/access denied/);
  const [pending] = inbox(key).value.requests;
  assert.equal(pending.request.id,request.id);
  assert.equal(pending.times.pickupTime,'16:00');
  assert.equal(pending.request.times.pickupTime,'16:30');
  assert.equal(pending.canApprove,true);
  assert.match(review('handover_approve','wrong').error,/access denied/);
  assert.match(review('handover_approve',key,'obsolete').error,/changed/);
  assert.equal(review('handover_review').value.canApprove,true);
  assert.equal(review('handover_approve').value.request.status,'approved');
  assert.equal(review('handover_approve').value.request.status,'approved');
  assert.equal(handover.times.pickupTime,'16:30');
  assert.deepEqual(inbox(key).value.requests,[]);
  assert.equal(writes,1);

  const updated = ctx.palzOwnerStayRead_({...propose,requestId:request.id,revision:'r2',pickupTime:'17:00'}).handoverRequest;
  handover = {...handover,revision:'r3'};
  assert.equal(review('handover_review').value.canApprove,false);
  assert.equal(inbox(key).value.requests[0].canApprove,false);
  assert.match(review('handover_approve',key,updated.id).error,/confirmed times changed/);
  assert.equal(review('handover_decline',key,updated.id).value.request.status,'declined');
  assert.equal(writes,1);
});

test('a shared Sales extension requires the new dates and can be retried without creating another revision', () => {
  const {ctx,tabs} = fixture();
  const first = ctx.privateSalesLedger_({operation:'commit',changeId:crypto.randomUUID(),entries:[
    {stayId,expectedRevision:'',record:sale}
  ]}).records[stayId];
  const extended = {...booking,endDate:'2026-11-27'};
  const request = {operation:'commit',changeId:crypto.randomUUID(),entries:[
    {stayId,extension:true,expectedRevision:first.revision,record:{...sale,...extended,rate:20000,total:20000}}
  ]};
  assert.throws(()=>ctx.privateSalesLedger_(request),/Stay dates changed/);
  ctx.stayOperationBookingIndexV11226_ = () => ({byId:{[stayId]:extended},idCounts:{[stayId]:1}});
  const updated = ctx.privateSalesLedger_(request).records[stayId];
  assert.equal(updated.total,20000);
  assert.equal(ctx.privateSalesLedger_(request).records[stayId].revision,updated.revision);
  assert.equal(ctx.privateSalesLedger_({operation:'read',stayId}).records[stayId].endDate,'2026-11-27');
  assert.equal(tabs.get('Palz_Private_Sales').getLastRow(),3);
});

test('belongings return progress merges per-item edits and survives reopening an exact stay', () => {
  const {ctx,tabs} = fixture();
  const id = {stayId,dogId,stayKey:booking.stayKey};
  ctx.BELONGINGS_ITEM_CONFIG_ = [{key:'beds',label:'Beds'}, {key:'toys',label:'Toys'}];
  const record = {identity:id, items:{beds:{present:true,description:'Blue bed'},toys:{present:true}},photos:[]};
  ctx.getGuestBelongingsDetail_ = () => record;
  const read = () => ctx.belongingsReturns_(id,false);
  const save = (entry, returned) => ctx.belongingsReturns_({...id,itemKey:entry.key,signature:entry.signature,expectedRevision:entry.revision,returned},true);
  const [bed,toy] = read().items;
  assert.equal(tabs.size,0);
  save(bed,true);
  save(toy,true);
  save(toy,true);
  assert.deepEqual(Array.from(read().items,item=>item.returned),[true,true]);
  assert.throws(()=>save(bed,false),/another sitter/);
  save(read().items[0],false);
  assert.deepEqual(Array.from(read().items,item=>item.returned),[false,true]);
  record.items.toys.description = 'A different toy';
  assert.equal(read().items[1].returned,false);
  assert.throws(()=>save(toy,true),/inventory item changed/);
  record.identity = {...id,dogId:'another-dog'};
  assert.throws(read,/do not match/);
});

test('care rounds show only the latest matching activity for the same stay, dog and activity type', () => {
  const {ctx} = fixture();
  ctx.careScheduleSave_({slots:[{type:'walk',time:'16:00'},{type:'feeding',time:'17:00'}]});
  const rows = [
    ['later',stayId,dogId,'before-rename','walk','"A quiet walk"','2026-11-24T06:05:00Z'],
    ['earlier',stayId,dogId,'old-key','walk','"Earlier walk"','2026-11-24T05:00:00Z'],
    ['wrong-dog',stayId,'other-dog','old-key','walk','"Other dog"','2026-11-24T07:00:00Z'],
    ['wrong-stay','other-stay',dogId,'old-key','feeding','"Other stay"','2026-11-24T07:00:00Z']
  ];
  ctx.careRoutineLogSheetReadOnly_ = () => ({getLastRow:()=>rows.length+1,getRange:()=>({getValues:()=>rows})});
  const {tasks,timeZone} = ctx.careScheduleToday_();
  assert.equal(timeZone,'Australia/Sydney');
  assert.equal(tasks[0].dogNumber,booking.dogNumber);
  assert.equal(tasks[0].species,booking.species);
  assert.equal(tasks[0].lastActivity.eventId,'later');
  assert.equal(tasks[0].lastActivity.note,'A quiet walk');
  assert.equal(tasks[1].lastActivity,null);
  assert.equal(tasks[0].completedAt,'');
});

test('owner update reads only shareable photos in the verified stay gallery', () => {
  const {ctx} = fixture();
  const record = {stayKey:booking.stayKey,identity:{stayId,dogId},photos:[{id:'bed'}],dogPhoto:{id:'portrait'},stayPhotos:[{id:'walk',label:'Park walk'}]};
  ctx.getGuestBelongingsDetail_ = () => record;
  let access = 'shared', reads = 0;
  ctx.DriveApp = {Access:{ANYONE_WITH_LINK:'shared',ANYONE:'public'},getFileById:id=>{
    assert.equal(id,'walk'); reads++;
    return {isTrashed:()=>false,getSharingAccess:()=>access,getMimeType:()=>'image/jpeg',getSize:()=>3,
      getName:()=>'walk.jpg',getBlob:()=>({getBytes:()=>[1,2,3]})};
  }};
  ctx.Utilities.base64Encode = bytes => Buffer.from(bytes).toString('base64');
  assert.deepEqual(Array.from(ctx.ownerUpdateStayPhotos_(booking).photos,p=>p.id),['walk']);
  for (const photoId of ['portrait','bed','another-stay']) assert.throws(()=>ctx.ownerUpdateStayPhotos_({...booking,photoId}),/no longer/);
  assert.equal(reads,0);
  assert.equal(ctx.ownerUpdateStayPhotos_({...booking,photoId:'walk'}).photo.base64,'AQID');
  access = 'private';
  assert.throws(()=>ctx.ownerUpdateStayPhotos_({...booking,photoId:'walk'}),/unavailable/);
  record.identity.dogId = 'another-dog';
  assert.throws(()=>ctx.ownerUpdateStayPhotos_(booking),/no longer matches/);
});

function salesMigrationFixture() {
  const {ctx} = fixture();
  vm.runInContext(source('PrivateSalesPostgres.js'),ctx);
  const props = new Map([
    ['PALZ_SALES_SPREADSHEET_ID','private'],
    ['PALZ_PRIVATE_SALES_PASSWORD','a'.repeat(64)],
    ['PALZ_PRIVATE_SALES_KEY','b'.repeat(64)]
  ]);
  const properties = {
    getProperty:name=>props.get(name) || null,
    setProperty:(name,value)=>props.set(name,value),
    deleteProperty:name=>props.delete(name)
  };
  ctx.PropertiesService.getScriptProperties = () => properties;
  ctx.bookingPgOwnerLock_ = work => work(properties);
  const book = ctx.SpreadsheetApp.openById();
  book.getId = () => 'private';
  const sheet = book.insertSheet('Palz_Private_Sales');
  sheet.getSheetId = () => 123;
  sheet.appendRow(ctx.PRIVATE_SALES_HEADERS_);
  const dataRange = sheet.getDataRange;
  sheet.getDataRange = () => ({...dataRange(),getFormulas:()=>[[]]});
  const history = [];
  ctx.waffleNeonQuery_ = (role,password,sql,params) => {
    assert.equal(role,'palz_private_sales_app');
    assert.equal(password,'a'.repeat(64));
    assert.equal(params.at(-1),'b'.repeat(64));
    if (sql.includes('has_table_privilege')) return [{proof:'sales',allowed:'t'}];
    if (sql.startsWith('SELECT position')) return history.slice();
    assert.match(sql,/INSERT INTO palz_private_sales.revisions/);
    assert.equal(params[1],history.length);
    const records = JSON.parse(params[2]).map((row,i)=>({position:params[1]+i+1,row_data:JSON.stringify(row)}));
    history.push(...records);
    return records;
  };
  const commit = (expectedRevision,payments) => ({
    operation:'commit',changeId:crypto.randomUUID(),entries:[{stayId,expectedRevision,record:{...sale,payments}}]
  });
  const pay = {cents:10000,method:'Cash',date:'2026-11-22'};
  const refund = {...pay,kind:'refund',cents:2500};
  const initial = ctx.privateSalesLedger_(commit('',[pay])).records[stayId];
  return {ctx,props,history,sheet,commit,pay,refund,initial};
}

test('Private Sales rejects an offline refund and a retry after recovery commits once',()=>{
  const {ctx,props,history,sheet,commit,pay,refund,initial}=salesMigrationFixture();
  ctx.cutoverLivePrivateSalesPostgres();
  const request=commit(initial.revision,[pay,refund]);
  const query=ctx.waffleNeonQuery_;
  const previous=props.get(ctx.SALES_PG_STORE_);
  ctx.waffleNeonQuery_=()=>{throw Error('Sample offline');};
  assert.throws(()=>ctx.privateSalesLedger_(request),/Retry the same change after recovery/);
  assert.equal(history.length,1);
  assert.equal(sheet.getLastRow(),2);
  assert.equal(props.get(ctx.SALES_PG_STORE_),previous);
  ctx.waffleNeonQuery_=query;
  const saved=ctx.privateSalesLedger_(request).records[stayId];
  assert.equal(ctx.privateSalesLedger_(request).records[stayId].revision,saved.revision);
  assert.equal(history.length,2);
  assert.equal(sheet.getLastRow(),3);
  assert.deepEqual(JSON.parse(JSON.stringify(saved.payments)),[pay,refund]);
});

test('Reopening Sales recovers a pending refund without the original browser request',()=>{
  const {ctx,props,history,sheet,commit,pay,refund,initial}=salesMigrationFixture();
  ctx.cutoverLivePrivateSalesPostgres();
  const query=ctx.waffleNeonQuery_;
  ctx.waffleNeonQuery_=(...args)=>{
    if (args[2].startsWith('INSERT')) throw Error('Sample offline');
    return query(...args);
  };
  assert.throws(()=>ctx.privateSalesLedger_(commit(initial.revision,[pay,refund])),/unavailable/);
  ctx.waffleNeonQuery_=query;
  const staged=ctx.palzPrivateWorkbook_().getSheetByName('Palz_Private_Sales_Pending');
  const original=staged.getRange(1,1,1,1).getValues();
  staged.getRange(1,1,1,1).setValues([[original[0][0].replace('2500','2400')]]);
  assert.throws(()=>ctx.privateSalesLedger_({operation:'read'}),/copy changed/);
  assert.equal(history.length,1);
  staged.getRange(1,1,1,1).setValues(original);
  const reopen=()=>ctx.privateSalesLedger_({operation:'read'}).records[stayId];
  // The first recovery commits but loses its acknowledgement. The next
  // unlock must project the committed rows without issuing another insert.
  ctx.waffleNeonQuery_=(...args)=>{
    const result=query(...args);
    if (args[2].startsWith('INSERT')) throw Error('Lost response');
    return result;
  };
  assert.throws(reopen,/unavailable/);
  assert.equal(history.length,2);
  ctx.waffleNeonQuery_=query;
  const saved=reopen();
  assert.equal(reopen().revision,saved.revision);
  assert.deepEqual(JSON.parse(JSON.stringify(saved.payments)),[pay,refund]);
  assert.equal(history.length,2);
  assert.equal(sheet.getLastRow(),3);
  assert.equal(staged.getRange(1,1,1,1).getValues()[0][0],'');
  assert.equal(JSON.parse(props.get(ctx.SALES_PG_STORE_)).pending,undefined);
});

test('Sales retries the original batch after an interrupted insert and rejects competing edits',()=>{
  const {ctx,props,history,sheet,commit,pay,refund,initial}=salesMigrationFixture();
  ctx.cutoverLivePrivateSalesPostgres();
  const request=commit(initial.revision,[pay,refund]);
  const query=ctx.waffleNeonQuery_;
  let original;
  ctx.waffleNeonQuery_=(role,password,sql,args)=>{
    if (sql.startsWith('INSERT')) {
      original=args[2];
      throw Error('Sample connection lost before insert');
    }
    return query(role,password,sql,args);
  };
  assert.throws(()=>ctx.privateSalesLedger_(request),/unavailable/);
  ctx.waffleNeonQuery_=query;
  assert.throws(()=>ctx.privateSalesLedger_(commit(initial.revision,[pay])),/paused/);
  assert.throws(()=>ctx.privateSalesLedger_({...request,entries:commit(initial.revision,[pay]).entries}),/paused/);
  assert.equal(sheet.getLastRow(),2);
  assert.equal(history.length,1);
  const saved=ctx.privateSalesLedger_(request).records[stayId];
  assert.deepEqual(JSON.parse(original),[JSON.parse(history[1].row_data)]);
  assert.equal(ctx.privateSalesLedger_(request).records[stayId].revision,saved.revision);
  assert.equal(history.length,2);
  assert.equal(sheet.getLastRow(),3);
  assert.equal(JSON.parse(props.get(ctx.SALES_PG_STORE_)).pending,undefined);
  assert.equal(ctx.verifyLivePrivateSalesPostgres().refunds,1);
});

test('private Sales verifies each historical payment and refund, recovers an interrupted save and rolls back once', () => {
  const {ctx,props,history,sheet,commit,pay,refund,initial} = salesMigrationFixture();
  assert.equal(ctx.verifyLivePrivateSalesPostgres().storage,'sheets');
  assert.equal(ctx.cutoverLivePrivateSalesPostgres().payments,1);
  assert.equal(ctx.verifyLivePrivateSalesPostgres().storage,'postgres');
  const request = commit(initial.revision,[pay,refund]);
  const flush = ctx.SpreadsheetApp.flush;
  ctx.SpreadsheetApp.flush = () => { throw Error('interrupted'); };
  assert.throws(()=>ctx.privateSalesLedger_(request),/interrupted/);
  ctx.SpreadsheetApp.flush = flush;
  const saved = ctx.privateSalesLedger_(request).records[stayId];
  assert.deepEqual(JSON.parse(JSON.stringify(saved.payments)),[pay,refund]);
  assert.throws(()=>ctx.privateSalesLedger_(commit(initial.revision,[pay])),/another device/);
  assert.equal(history.length,2);
  assert.equal(sheet.getLastRow(),3);
  const summary = ctx.rollbackLivePrivateSalesToSheets();
  assert.equal(ctx.verifyLivePrivateSalesPostgres().storage,'sheets');
  assert.equal(summary.revisions,2);
  assert.equal(summary.refunds,1);
  assert.equal(summary.payments,2);
  assert.equal(props.has(ctx.SALES_PG_STORE_),false);
  assert.equal(ctx.privateSalesLedger_({operation:'read'}).records[stayId].revision,saved.revision);
});

test('private Sales refuses a changed historical row and keeps rollback paused', () => {
  const {ctx,props,sheet,history,commit,pay,initial} = salesMigrationFixture();
  ctx.cutoverLivePrivateSalesPostgres();
  ctx.privateSalesLedger_(commit(initial.revision,[pay]));
  const rows = sheet.getDataRange().getValues();
  rows[1][4] = rows[1][4].replace('10000','5000');
  assert.throws(()=>ctx.rollbackLivePrivateSalesToSheets(),/Competing/);
  assert.equal(JSON.parse(props.get(ctx.SALES_PG_STORE_)).mode,'rollback');
  assert.throws(()=>ctx.privateSalesLedger_({operation:'read'}),/rollback/);
  assert.equal(history.length,2);
  assert.match(rows[1][4],/5000/);
});

test('private Sales does not activate on an incomplete import or clear an ambiguous write', () => {
  const {ctx,props,history,commit,pay,initial} = salesMigrationFixture();
  const query = ctx.waffleNeonQuery_;
  ctx.waffleNeonQuery_ = (...args) => args[2].startsWith('SELECT position') ? [] : query(...args);
  assert.throws(()=>ctx.cutoverLivePrivateSalesPostgres(),/import mismatch/);
  assert.equal(props.has(ctx.SALES_PG_STORE_),false);
  history.length = 0;
  ctx.waffleNeonQuery_ = query;
  ctx.cutoverLivePrivateSalesPostgres();
  ctx.waffleNeonQuery_ = (...args) => {
    if (args[2].startsWith('INSERT')) throw Error('timeout');
    return query(...args);
  };
  assert.throws(()=>ctx.privateSalesLedger_(commit(initial.revision,[pay])),/unavailable/);
  assert.throws(()=>ctx.rollbackLivePrivateSalesToSheets(),/unconfirmed/);
  assert.equal(JSON.parse(props.get(ctx.SALES_PG_STORE_)).mode,'rollback');
});
