var REMINDER_MODE_ = 'PALZ_REMINDERS_STORE_MODE';
var REMINDER_FENCE_ = 'Palz Stay PostgreSQL reminders rollback fence';

function reminderStoreMode_() {
  var mode = PropertiesService.getScriptProperties().getProperty(REMINDER_MODE_) || 'sheets';
  if (['sheets','postgres','rollback'].indexOf(mode) < 0) throw new Error('Reminder storage setting is invalid.');
  return mode;
}

function getReminderPg_(sql,params) {
  var props = PropertiesService.getScriptProperties();
  var password = props.getProperty('PALZ_REMINDERS_POSTGRES_PASSWORD') || '';
  var key = props.getProperty('PALZ_REMINDERS_POSTGRES_KEY') || '';
  if (!/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key)) throw new Error('PostgreSQL reminders credentials are not configured.');
  try {
    return waffleNeonQuery_('palz_reminders_app',password,sql,params.concat([key]))[0];
  } catch (_) {
    var error = new Error('Reminders database is temporarily unavailable. No change was sent to Sheets.');
    error.code = 'REMINDERS_UNAVAILABLE';
    throw error;
  }
}

function reminderReadPg_() {
  var row = getReminderPg_('SELECT revision,public.pgp_sym_decrypt(payload,$1) AS state FROM palz_reminders.store_v1 WHERE slot',[]);
  if (!row) throw new Error('Reminders database has no verified checkpoint.');
  var state = JSON.parse(row.state);
  if (!Array.isArray(state.rows) || !Array.isArray(state.baseline) || !Array.isArray(state.journal) ||
      !Number.isSafeInteger(Number(row.revision))) throw new Error('Invalid reminders checkpoint.');
  return {revision:Number(row.revision),state:state};
}

function reminderEncodeCells_(rows) {
  return rows.map(function(row) {
    return row.map(function(value) {
      return value instanceof Date ? {date:value.toISOString()} : value;
    });
  });
}

function reminderDecodeCell_(value) {
  return value && typeof value === 'object' ? new Date(value.date) : value;
}

function reminderSame_(a,b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function reminderId_(row) {
  return String(row[2] || '').trim();
}

function reminderValidateRows_(rows) {
  var seen = Object.create(null);
  rows.forEach(function(row) {
    var id = reminderId_(row);
    if (!id || seen[id] || row.length !== REMINDERS_NOTES_HEADERS_.length) throw new Error('Reminder IDs must be present and unique.');
    seen[id] = true;
  });
}

function reminderReadSheetCells_(sheet) {
  var count = sheet.getLastRow();
  var width = REMINDERS_NOTES_HEADERS_.length;
  if (!count || sheet.getLastColumn() > width) throw new Error('Unexpected reminders tab layout.');
  var range = sheet.getRange(1,1,count,width);
  var cells = range.getValues();
  if (!reminderSame_(cells[0],REMINDERS_NOTES_HEADERS_) ||
      range.getFormulas().some(function(row) {return row.some(Boolean);})) throw new Error('Unexpected reminders columns or formulas.');
  var rows = reminderEncodeCells_(cells.slice(1));
  reminderValidateRows_(rows);
  return rows;
}

function reminderNoteInput_(data) {
  var note = String(data.note || '').trim().substring(0,3000);
  if (!note) throw new Error('Reminder / note is required.');
  var date = String(data.reminderDate || '').trim();
  if (date) {
    date = normalizeDateValue_(date);
    if (!date) throw new Error('Reminder date is invalid.');
  }
  var time = normalizeReminderTime_(data.reminderTime);
  if (time && !date) throw new Error('Choose a reminder date when adding an expected time.');
  return [date,time,String(data.dogName || '').trim().substring(0,100),note,
    String(data.author || '').trim().substring(0,80) || 'Team member'];
}

function reminderMutation_(checked,data,now,makeId) {
  var state = checked.state;
  var key = String(data.clientMutationId || '').trim();
  if (!/^[A-Za-z0-9_-]{12,128}$/.test(key)) throw new Error('Refresh Palz Stay before saving this reminder.');
  var action = data.action;
  var id = String(data.noteId || '').trim();
  var input = action === 'save_reminder_note' ? reminderNoteInput_(data)
    : action === 'set_reminder_note_done' ? String(data.isDone).toLowerCase() === 'true' : null;
  var request = JSON.stringify([action,id,input]);
  var prior = state.journal.find(function(entry) {return entry.key === key;});
  if (prior) {
    if (prior.request !== request) throw new Error('This retry belongs to a different reminder change.');
    return {result:{result:'success',action:action,record:prior.record,duplicate:true}};
  }
  var at = state.rows.findIndex(function(row) {return reminderId_(row) === id;});
  var before = at >= 0 ? state.rows[at] : null;
  var creating = !id && action === 'save_reminder_note';
  if (!before && !creating) throw new Error('The reminder could not be found. Refresh the tab and try again.');
  if (before && data.expectedUpdatedAt != null) {
    var existingUpdatedAt = reminderNoteRowToObject_(before.map(reminderDecodeCell_),at+2).updatedAt;
    if (String(data.expectedUpdatedAt) !== existingUpdatedAt) throw new Error('This reminder changed. Refresh before editing it again.');
  }
  var timestamp = {date:now};
  if (creating) {
    id = makeId();
    at = state.rows.length;
    if (!id || state.rows.some(function(row) {return reminderId_(row) === id;})) throw new Error('The new reminder ID conflicts.');
  }
  var after = before ? before.slice() : [timestamp,timestamp,id,'Open','','','','','',''];
  after[1] = timestamp;
  if (action === 'save_reminder_note') after.splice(4,5,...input);
  if (action === 'set_reminder_note_done') {
    after[3] = input ? 'Done' : 'Open';
    after[9] = input ? timestamp : '';
  }
  if (action === 'delete_reminder_note') after = null;
  var rows = state.rows.slice();
  rows.splice(at, before ? 1 : 0, ...(after ? [after] : []));
  var record = after
    ? reminderNoteRowToObject_(after.map(reminderDecodeCell_),at+2)
    : {noteId:id,deleted:true};
  var journal = state.journal.concat([{key:key,request:request,index:at,before:before,after:after,record:record}]);
  return {state:Object.assign({},state,{rows:rows,journal:journal}),result:{result:'success',action:action,record:record},
    before:before && reminderNoteRowToObject_(before.map(reminderDecodeCell_),at+2),creating:creating};
}

function reminderValidateJournal_(state) {
  reminderValidateRows_(state.baseline);
  var rows = state.baseline.slice();
  var keys = Object.create(null);
  state.journal.forEach(function(entry) {
    if (!entry.key || keys[entry.key] || !Number.isInteger(entry.index) || entry.index < 0 || entry.index > rows.length ||
        !reminderSame_(entry.before, entry.before ? rows[entry.index] : null) ||
        (!entry.before && (entry.index !== rows.length || !entry.after))) throw new Error('Reminders journal did not match its checkpoint.');
    keys[entry.key] = true;
    rows.splice(entry.index,entry.before ? 1 : 0,...(entry.after ? [entry.after] : []));
  });
  reminderValidateRows_(rows);
  if (!reminderSame_(rows,state.rows)) throw new Error('Reminders journal did not match the PostgreSQL rows.');
  return rows;
}

function reminderReadPgRecords_(limit) {
  var requested = Math.min(Math.max(Math.floor(Number(limit) || 500),1),1000);
  function read() {
    var result = getReminderPg_(
      "WITH current_rows AS (SELECT public.pgp_sym_decrypt(payload,$2)::jsonb->'rows' AS data FROM palz_reminders.store_v1 WHERE slot) "+
      "SELECT jsonb_array_length(data) AS total,(SELECT jsonb_agg(entry ORDER BY position) FROM "+
      "(SELECT entry,position FROM jsonb_array_elements(data) WITH ORDINALITY AS r(entry,position) "+
      "ORDER BY position DESC LIMIT $1) AS recent)::text AS rows FROM current_rows",[requested]);
    if (!result || !Number.isSafeInteger(Number(result.total))) throw Error('Reminder records unavailable.');
    var rows = JSON.parse(result.rows || '[]');
    if (rows.length !== Math.min(Number(result.total),requested)) throw Error('Incomplete reminder records.');
    reminderValidateRows_(rows);
    return {rows:rows,total:Number(result.total)};
  }
  var state = typeof outageRead_ === 'function' && reminderStoreMode_() === 'postgres'
    ? outageRead_('reminders',read) : read();
  var rows = state.rows;
  return sortReminderNoteRecords_(rows.slice(-requested).map(function(row,index) {
    return reminderNoteRowToObject_(row.map(reminderDecodeCell_),Math.max(0,(state.total || rows.length)-requested)+index+2);
  }));
}

// Called only inside the shared ScriptLock, including the Sheets path.
function processReminderMutation_(data) {
  var id = String(data.clientMutationId || '').trim();
  if (id && (id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id))) throw new Error('The reminder retry ID is invalid.');
  var mode = reminderStoreMode_();
  if (mode === 'rollback') return processReminderPgMutation_(data);
  var properties = PropertiesService.getScriptProperties();
  var receipts = JSON.parse(properties.getProperty('PALZ_REMINDERS_RETAINED_IDS') || '[]');
  if (id && (receipts.indexOf(id) !== -1 || Object.prototype.hasOwnProperty.call(getV108MutationReceipts_(),id))) {
    return {result:'success',action:data.action,duplicate:true,clientMutationId:id};
  }
  if (mode === 'postgres') return processReminderPgMutation_(data);

  var record;
  switch (data.action) {
    case 'save_reminder_note': record = saveReminderNote_(data); break;
    case 'set_reminder_note_done': record = setReminderNoteDone_(data); break;
    case 'delete_reminder_note': record = deleteReminderNote_(data); break;
    default: throw new Error('Unknown reminder action.');
  }
  if (id) saveReminderRetainedIds_(properties,[id].concat(receipts));
  if (data.action === 'save_reminder_note' && !String(data.noteId || '').trim()) {
    safeSendPushToCategory_('reminders',{
      title:'📌 New Waffle House Note' + (data.dogName ? ' — '+String(data.dogName) : ''),
      body:String(data.note || 'A new shared note was added.').slice(0,180),
      link:'reminders.html',tag:'new-note-'+record.noteId,ttlSeconds:3600
    });
  }
  return {result:'success',action:data.action,record:record,clientMutationId:id};
}

function saveReminderRetainedIds_(properties,ids) {
  properties.setProperty('PALZ_REMINDERS_RETAINED_IDS',JSON.stringify(Array.from(new Set(ids)).slice(0,60)));
}

function processReminderPgMutation_(data) {
  var mode = reminderStoreMode_();
  if (mode === 'sheets') return null;
  if (mode !== 'postgres') throw new Error('Reminder edits are paused during rollback. Try again when it finishes.');
  var checked = typeof outageList_ === 'function' ? outageList_('reminders',reminderReadPg_) : reminderReadPg_();
  var operation = reminderMutation_(checked,data,new Date().toISOString(),function() {
    return 'note_' + Utilities.getUuid().replace(/-/g,'');
  });
  if (!operation.state) return operation.result;
  var body = JSON.stringify(operation.state);
  if (body.length > 4 * 1024 * 1024) throw new Error('Reminders storage has reached its configured limit.');
  var saved = (typeof outageSaveList_ === 'function' && outageSaveList_('reminders',checked,operation.state)) ||
    getReminderPg_('UPDATE palz_reminders.store_v1 SET revision=revision+1,' +
    "payload=public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256,compress-algo=1') WHERE slot AND revision=$1 RETURNING revision",
    [checked.revision,body]);
  if (!saved) throw new Error('The reminders changed. Refresh and try again.');
  var result = operation.result;
  try { touchWaffleDataVersion_('reminders'); } catch (_) { /* Reminder reads bypass the old Sheets response cache. */ }
  var record = result.record;
  try { logAuditEvent_({category:'Reminders & Notes',
    action:operation.creating ? 'Reminder Added' : data.action === 'save_reminder_note' ? 'Reminder Updated'
      : data.action === 'delete_reminder_note' ? 'Reminder Deleted' : record.status === 'Done' ? 'Reminder Completed' : 'Reminder Reopened',
    dogName:record.dogName || operation.before?.dogName || '',reference:record.noteId,
    before:operation.before ? reminderAuditSnapshot_(operation.before) : null,
    after:record.deleted ? null : reminderAuditSnapshot_(record),source:'Reminders & Notes'});
  } catch (_) { result.warning = 'Reminder saved. Audit follow-up unavailable.'; }
  if (operation.creating) {
    safeSendPushToCategory_('reminders',{title:'📌 New Waffle House Note' + (record.dogName ? ' — '+record.dogName : ''),
      body:record.note.slice(0,180),link:'reminders.html',tag:'new-note-'+record.noteId,ttlSeconds:3600});
  }
  return result;
}

function reminderExistingSheet_() {
  var book = getTargetSheet_().getParent();
  var name = String(PropertiesService.getScriptProperties().getProperty('REMINDERS_NOTES_SHEET_NAME') || 'Reminders_Notes').trim();
  var sheet = book.getSheetByName(name);
  if (!sheet) throw new Error('The configured reminders tab could not be found.');
  return sheet;
}

function reminderFenceSheet_(sheet) {
  var protection = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).find(function(item) {
    return item.getDescription() === REMINDER_FENCE_;
  });
  if (!protection) protection = sheet.protect().setDescription(REMINDER_FENCE_);
  var owner = Session.getEffectiveUser();
  protection.addEditor(owner);
  var others = protection.getEditors().filter(function(editor) {return editor.getEmail() !== owner.getEmail();});
  if (others.length) protection.removeEditors(others);
  if (protection.canDomainEdit()) protection.setDomainEdit(false);
  protection.setWarningOnly(false);
  protection.setUnprotectedRanges([]);
}

function reminderReleaseFence_(sheet) {
  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function(item) {
    if (item.getDescription() === REMINDER_FENCE_) item.remove();
  });
}

function reminderWithOwnerLock_(operation) {
  // These functions are invoked in the Apps Script editor. No anonymous route calls them.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('Another Waffle House update is running. Try again.');
  try { return operation(PropertiesService.getScriptProperties()); }
  finally { lock.releaseLock(); }
}

function verifyLiveRemindersPostgres() {
  return reminderWithOwnerLock_(function() {
    var sheet = reminderExistingSheet_();
    var source = reminderReadSheetCells_(sheet);
    var mode = reminderStoreMode_();
    var proof = {mode:mode,sheetRows:source.length};
    if (mode !== 'sheets') {
      var db = reminderReadPg_();
      proof.postgresRows = reminderValidateJournal_(db.state).length;
      proof.changes = db.state.journal.length;
      proof.sheetMatchesCheckpoint = reminderSame_(source,db.state.baseline);
      proof.sheetMatchesPostgres = reminderSame_(source,db.state.rows);
      proof.protected = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).some(function(item) {
        return item.getDescription() === REMINDER_FENCE_ && !item.isWarningOnly();
      });
    }
    console.log(JSON.stringify(proof));
    return proof;
  });
}

function cutoverLiveRemindersPostgres() {
  return reminderWithOwnerLock_(function(properties) {
    if (reminderStoreMode_() !== 'sheets') throw new Error('Reminders are already in cutover or rollback mode.');
    var sheet = reminderExistingSheet_();
    var committed = false;
    try {
      reminderFenceSheet_(sheet);
      SpreadsheetApp.flush();
      var rows = reminderReadSheetCells_(sheet);
      var state = {epoch:Utilities.getUuid(),bookId:sheet.getParent().getId(),sheetId:sheet.getSheetId(),
        baseline:rows,rows:rows,journal:[]};
      var payload = JSON.stringify(state);
      if (payload.length > 4 * 1024 * 1024) throw new Error('Reminders checkpoint exceeds its configured limit.');
      var saved = getReminderPg_('INSERT INTO palz_reminders.store_v1(slot,revision,payload) VALUES (true,0,' +
        "public.pgp_sym_encrypt($1,$2,'cipher-algo=aes256,compress-algo=1')) ON CONFLICT(slot) DO UPDATE " +
        'SET revision=palz_reminders.store_v1.revision+1,payload=excluded.payload RETURNING revision',[payload]);
      var verified = reminderReadPg_();
      if (!saved || verified.state.epoch !== state.epoch || !reminderSame_(reminderValidateJournal_(verified.state),rows) ||
          !reminderSame_(reminderReadSheetCells_(sheet),rows)) throw new Error('Reminder checkpoint readback failed. Writes remain on Sheets.');
      touchWaffleDataVersion_('reminders');
      properties.setProperty(REMINDER_MODE_, 'postgres');
      committed = true;
      var proof = {mode:'postgres',verified:true,rows:rows.length,revision:verified.revision};
      console.log(JSON.stringify(proof));
      return proof;
    } finally {
      if (!committed && reminderStoreMode_() === 'sheets') reminderReleaseFence_(sheet);
    }
  });
}

function reminderSheetWriteRows_(sheet,rows,previousCount) {
  var size = Math.max(previousCount,rows.length);
  if (!size) return;
  if (sheet.getMaxRows() < size+1) sheet.insertRowsAfter(sheet.getMaxRows(),size+1-sheet.getMaxRows());
  var values = rows.map(function(row) {return row.map(function(value) {
    var decoded = reminderDecodeCell_(value);
    // Google Sheets interprets a leading equals sign as a formula.
    return typeof decoded === 'string' && /^[=']/.test(decoded) ? "'" + decoded : decoded;
  });});
  while (values.length < size) values.push(REMINDERS_NOTES_HEADERS_.map(function() {return '';}));
  sheet.getRange(2,1,size,REMINDERS_NOTES_HEADERS_.length).setValues(values);
  SpreadsheetApp.flush();
}

function rollbackLiveRemindersToSheets() {
  return reminderWithOwnerLock_(function(properties) {
    if (reminderStoreMode_() === 'sheets') {
      var existing = properties.getProperty('PALZ_REMINDERS_ROLLBACK_RECEIPT');
      var result = {mode:'sheets',alreadyOnSheets:true,receipt:existing ? JSON.parse(existing) : null};
      console.log(JSON.stringify(result));
      return result;
    }
    if (typeof outageRequireSynced_ === 'function' && reminderStoreMode_() === 'postgres') outageRequireSynced_('reminders');
    properties.setProperty(REMINDER_MODE_,'rollback');
    var checked = reminderReadPg_();
    var state = checked.state;
    var rows = reminderValidateJournal_(state);
    var sheet = reminderExistingSheet_();
    if (sheet.getSheetId() !== state.sheetId || sheet.getParent().getId() !== state.bookId) throw new Error('Reminder rollback workbook identity does not match.');
    reminderFenceSheet_(sheet);
    SpreadsheetApp.flush();
    var current = reminderReadSheetCells_(sheet);
    if (!reminderSame_(current,rows)) {
      if (!reminderSame_(current,state.baseline)) throw new Error('The reminders tab changed after its checkpoint. Writes remain paused.');
      reminderSheetWriteRows_(sheet,rows,current.length);
    }
    if (!reminderSame_(reminderReadSheetCells_(sheet),rows) || reminderReadPg_().revision !== checked.revision) {
      throw new Error('Reminder rollback readback failed. Writes remain paused.');
    }

    // Preserve retry IDs across the change of authority so an ambiguous save cannot be reapplied.
    var receipts = JSON.parse(properties.getProperty('PALZ_REMINDERS_RETAINED_IDS') || '[]');
    saveReminderRetainedIds_(properties,state.journal.slice(-60).reverse().map(function(entry) {return entry.key;}).concat(receipts));
    var proof = {mode:'sheets',verified:true,rows:rows.length,changes:state.journal.length,
      revision:checked.revision,verifiedAt:new Date().toISOString()};
    properties.setProperty('PALZ_REMINDERS_ROLLBACK_RECEIPT',JSON.stringify(proof));
    touchWaffleDataVersion_('reminders');
    properties.setProperty(REMINDER_MODE_,'sheets');
    if (typeof outageKey_ === 'function') properties.deleteProperty(outageKey_('reminders'));
    reminderReleaseFence_(sheet);
    console.log(JSON.stringify(proof));
    return proof;
  });
}
