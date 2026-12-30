const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const source = fs.readFileSync('apps-script/RemindersPostgres.js','utf8');
const core = fs.readFileSync('apps-script/Code.js','utf8');
const rowMapper = core.slice(core.indexOf('function reminderNoteRowToObject_('),core.indexOf('function findReminderNoteById_('));
const clone = value => JSON.parse(JSON.stringify(value));
const headers = ['Created At','Updated At','Note ID','Status','Reminder Date','Reminder Time','Dog Name','Note','Author','Completed At'];
const now='2027-01-07T03:30:00.000Z';
const starting = [[{date:now},{date:now},'note_first','Open','','','Bubbles','[Sample] Before','Pilot','']];
const add = {action:'save_reminder_note',clientMutationId:'sample-create-001',note:'[Sample] New',author:'Pilot'};
const edit = {action:'save_reminder_note',clientMutationId:'sample-edit-001',noteId:'note_first',note:'[Sample] Edited',expectedUpdatedAt:now};
const complete = {action:'set_reminder_note_done',clientMutationId:'sample-edit-002',noteId:'note_first',isDone:true};
const del = {action:'delete_reminder_note',clientMutationId:'sample-del-0001',noteId:'note_first'};

function harness() {
  const h = {mode:'sheets',rows:clone(starting),db:null,revision:0,fenced:false,writes:0,locked:false,
    sheetProperties:{}, effects:[],failReadback:false};
  const props={getProperty:key=>key==='PALZ_REMINDERS_STORE_MODE'?h.mode:h.sheetProperties[key],
    setProperty(key,value) {if(key==='PALZ_REMINDERS_STORE_MODE')h.mode=value;else h.sheetProperties[key]=value;}};
  const context=vm.createContext({
    Date, REMINDERS_NOTES_HEADERS_:headers, PropertiesService:{getScriptProperties:()=>props}, Utilities:{getUuid:()=> 'sample-uuid'},
    SpreadsheetApp:{flush(){}},
    LockService:{getScriptLock:()=>({tryLock(){if(h.locked)return false;h.locked=true;return true},releaseLock(){h.locked=false}})},
    console:{log(){}}, normalization: {}, normalizeDateValue_: value=>String(value||''), normalizeReminderTime_: value=>String(value||''),
    sortReminderNoteRecords_: items=>items, touchWaffleDataVersion_: scope=>h.effects.push(scope),
    logAuditEvent_: entry=>h.effects.push(entry.action), reminderAuditSnapshot_: entry=>entry,
    safeSendPushToCategory_: category=>h.effects.push(category+'-push'), getV108MutationReceipts_:()=>({'other-operation':1})
  });
  vm.runInContext(rowMapper+'\n'+source,context);
  context.getReminderPg_=(sql,params)=>{
    const action=sql.split(' ')[0];
    if(sql.startsWith('WITH current_rows'))return {total:h.db.rows.length,rows:JSON.stringify(h.db.rows.slice(-params[0]))};
    if(action==='INSERT'){h.db=JSON.parse(params[0]);return {revision:h.revision};}
    if(action==='UPDATE'){
      if(Number(params[0])!==h.revision)return undefined;
      h.db=JSON.parse(params[1]);h.revision+=params[2] || 1;return {revision:h.revision};
    }
    return h.db ? {revision:h.revision,state:JSON.stringify(h.db)} : undefined;
  };
  context.reminderExistingSheet_=()=>({getSheetId:()=>20,getParent:()=>({getId:()=> 'sample'})});
  context.reminderReadSheetCells_=()=>h.rows;
  context.reminderFenceSheet_=()=>{h.fenced=true};
  context.reminderReleaseFence_=()=>{h.fenced=false};
  context.reminderSheetWriteRows_=(_sheet,rows)=>{h.rows=clone(rows);h.writes++;if(h.failReadback)h.rows[0][7]='[Sample] Wrong';};
  return {h,c:context};
}

test('cutover keeps Sheets intact and verifies the encrypted store checkpoint before enabling',()=>{
  const {h,c}=harness();
  assert.equal(c.processReminderPgMutation_(add),null);
  assert.deepEqual(clone(c.cutoverLiveRemindersPostgres()),{mode:'postgres',verified:true,rows:1,revision:0});
  assert.deepEqual(h.rows,starting);
  assert.equal(h.fenced,true);
});

test('PostgreSQL mutations preserve identifiers, reject stale saves, and retry without duplicate effects',()=>{
  const {h,c}=harness(); c.cutoverLiveRemindersPostgres();
  const first=c.processReminderPgMutation_(add);
  assert.equal(first.record.noteId,'note_sampleuuid');
  assert.equal(c.processReminderPgMutation_(add).duplicate,true);
  assert.throws(()=>c.processReminderPgMutation_({...add,note:'[Sample] different'}),/different reminder change/);
  assert.equal(c.processReminderPgMutation_(edit).record.note,'[Sample] Edited');
  assert.throws(()=>c.processReminderPgMutation_({...edit,clientMutationId:'stale-sample-note'}),/reminder changed/);
  assert.equal(c.processReminderPgMutation_(complete).record.status,'Done');
  assert.equal(c.processReminderPgMutation_(del).record.deleted,true);
  assert.equal(h.effects.filter(e=>e==='reminders-push').length,1);
  assert.deepEqual(h.rows,starting);
  assert.equal(c.reminderReadPgRecords_(500).length,1);
});

test('automated rollback replays all changes, verifies readback, and resumes Sheets only once',()=>{
  const {h,c}=harness(); c.cutoverLiveRemindersPostgres();
  for(const operation of [add,edit,complete,del]) c.processReminderPgMutation_(operation);
  const proof=c.rollbackLiveRemindersToSheets();
  assert.equal(proof.verified,true);
  assert.equal(proof.changes,4);
  assert.equal(h.fenced,false);
  assert.deepEqual(h.rows,h.db.rows);
  assert.equal(c.rollbackLiveRemindersToSheets().alreadyOnSheets,true);
  assert.equal(h.writes,1);
  assert.ok(JSON.parse(h.sheetProperties.PALZ_REMINDERS_RETAINED_IDS).includes('sample-create-001'));
  assert.equal(c.processReminderMutation_(add).duplicate,true);
});

test('an owner edit or failed readback holds the pause and cannot reopen either write path',()=>{
  for(const failure of ['owner','readback']){
    const {h,c}=harness(); c.cutoverLiveRemindersPostgres(); c.processReminderPgMutation_(add);
    if(failure==='owner')h.rows[0][7]='[Sample] Owner change';else h.failReadback=true;
    assert.throws(()=>c.rollbackLiveRemindersToSheets(),failure==='owner'?/changed after its checkpoint/:/readback failed/);
    assert.equal(h.mode,'rollback');
    assert.equal(h.fenced,true);
    assert.throws(()=>c.processReminderPgMutation_(del),/paused during rollback/);
    if(failure==='owner')assert.equal(h.rows[0][7],'[Sample] Owner change');
  }
});

test('journal proof refuses a broken checkpoint chain',()=>{
  const {h,c}=harness(); c.cutoverLiveRemindersPostgres(); c.processReminderPgMutation_(edit);
  h.db.journal[0].before[7]='[Sample] Corrupt';
  assert.throws(()=>c.rollbackLiveRemindersToSheets(),/journal did not match/);
  assert.equal(h.writes,0);
});

test('reminder mirror keeps edits and receipts across an outage',()=>{
  const {c,h}=harness();
  c.cutoverLiveRemindersPostgres();
  const control=require('./fixtures/outage-mirrors')(c,'reminders');
  control.offline=true;
  const created=c.processReminderPgMutation_(add);
  assert.equal(c.processReminderPgMutation_(add).duplicate,true);
  const remove={action:'delete_reminder_note',clientMutationId:'sample-delete-123',noteId:created.record.noteId};
  c.processReminderPgMutation_(remove);
  assert.equal(c.outageList_('reminders',c.reminderReadPg_).state.rows.length,1);
  control.offline=false;
  c.outageMaintenance_();
  assert.equal(h.db.journal.length,2);
  assert.equal(c.verifyLiveOutageMirrors().reminders.verified,true);
});
