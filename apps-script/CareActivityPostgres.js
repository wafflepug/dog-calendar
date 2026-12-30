var CARE_ACTIVITY_STORAGE_PROPERTY_ = 'PALZ_CARE_ACTIVITY_STORAGE';
var CARE_ACTIVITY_ROLLBACK_FENCE_ = 'Palz Stay Care Activity PostgreSQL rollback fence';

function careActivityStore_() {
  var raw = PropertiesService.getScriptProperties().getProperty(CARE_ACTIVITY_STORAGE_PROPERTY_);
  var state = raw ? JSON.parse(raw) : {mode:'sheets'};
  if (state.mode !== 'sheets' && (!['postgres','rollback'].includes(state.mode) || !careRoutineLogUuidValid_(state.epoch))) {
    throw new Error('The Care Activity storage setting is invalid.');
  }
  return state;
}

function careActivityQuery_(sql,params) {
  var properties = PropertiesService.getScriptProperties();
  var password = properties.getProperty('PALZ_CARE_ACTIVITY_POSTGRES_PASSWORD') || '';
  var key = properties.getProperty('PALZ_CARE_ACTIVITY_POSTGRES_KEY') || '';
  if (!/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key)) throw new Error('Care Activity database credentials are missing.');
  try {
    return waffleNeonQuery_('palz_care_activity_app',password,sql,params.concat([key]));
  } catch (_) {
    var error = new Error('Care Activity PostgreSQL is unavailable. Retry the same activity after refreshing.');
    error.outage = true;
    throw error;
  }
}

function careActivityReadSheetRows_(verifyHeaders) {
  var sheet = careRoutineLogSheetReadOnly_();
  if (!sheet || !sheet.getLastRow()) return [];
  var width = CARE_ROUTINE_LOG_HEADERS_.length;
  if (verifyHeaders && JSON.stringify(sheet.getRange(1,1,1,width).getValues()[0]) !== JSON.stringify(CARE_ROUTINE_LOG_HEADERS_)) {
    throw new Error('Care routine log schema is invalid.');
  }
  return sheet.getLastRow() > 1 ? sheet.getRange(2,1,sheet.getLastRow()-1,width).getValues() : [];
}

function careActivityRowsForSchedule_(store,stayIds,eventIds) {
  if (store.mode === 'sheets') return careActivityReadSheetRows_(false);
  if (!stayIds.length || !eventIds.length) return [];
  var read = function(){
    var records = careActivityQuery_(
      "WITH relevant AS (SELECT seq,event_id,public.pgp_sym_decrypt(payload,$4)::json AS doc "+
      "FROM palz_care_activity.events WHERE epoch=$1 AND stay_id=ANY(ARRAY(SELECT jsonb_array_elements_text($2::jsonb)::uuid))), "+
      "ranked AS (SELECT *,row_number() OVER (PARTITION BY doc->>1,doc->>2,doc->>4 ORDER BY (doc->>6)::timestamptz DESC,seq DESC) AS position FROM relevant) "+
      "SELECT doc::text AS row FROM ranked WHERE position=1 OR event_id=ANY(ARRAY(SELECT jsonb_array_elements_text($3::jsonb)::uuid)) ORDER BY seq",
      [store.epoch,JSON.stringify(stayIds),JSON.stringify(eventIds)]);
    return {rows:records.map(function(item){return JSON.parse(item.row);})};
  };
  var state = typeof outageRead_ === 'function' && store.mode === 'postgres' ? outageRead_('activity',read) : read();
  return state.rows.filter(function(row){return stayIds.includes(row[1]);}).map(decodeCareActivityRow_);
}

function encodeCareActivityRow_(row) {
  return row.map(function(value) {return value instanceof Date ? {date:value.toISOString()} : value;});
}

function decodeCareActivityRow_(row) {
  return row.map(function(value) {return value && typeof value === 'object' ? new Date(value.date) : value;});
}

function readCareActivityPgRows_(store,stayIds) {
  var ids = Array.from(new Set(stayIds.map(function(id){return String(id || '').trim().toLowerCase();})
    .filter(careRoutineLogUuidValid_)));
  if (!ids.length) return [];
  if (typeof outageRead_ === 'function' && store.mode === 'postgres') {
    return outageRead_('activity',function(){return {rows:readActivityRowsDirect_(store,ids)};}).rows
      .filter(function(row){return ids.includes(row[1]);}).map(decodeCareActivityRow_);
  }
  return readActivityRowsDirect_(store,ids);
}

function readActivityRowsDirect_(store,ids) {
  return careActivityQuery_('SELECT public.pgp_sym_decrypt(payload,$3) AS row FROM palz_care_activity.events ' +
    'WHERE epoch=$1 AND stay_id=ANY(ARRAY(SELECT jsonb_array_elements_text($2::jsonb)::uuid)) ORDER BY seq',
    [store.epoch,JSON.stringify(ids)]).map(function(item) {return decodeCareActivityRow_(JSON.parse(item.row));});
}

function readCareActivityPgEvent_(store,eventId) {
  if (typeof outageRead_ === 'function' && store.mode === 'postgres') {
    var state = outageRead_('activity',function(){
      var row = readActivityEventDirect_(store,eventId);
      return {rows:row ? [row] : []};
    });
    var match = state.rows.find(function(row){return row[0] === eventId;});
    return match ? decodeCareActivityRow_(match) : null;
  }
  return readActivityEventDirect_(store,eventId);
}

function readActivityEventDirect_(store,eventId) {
  var items = careActivityQuery_('SELECT public.pgp_sym_decrypt(payload,$3) AS row FROM palz_care_activity.events WHERE epoch=$1 AND event_id=$2',
    [store.epoch,eventId]);
  return items.length ? decodeCareActivityRow_(JSON.parse(items[0].row)) : null;
}

function appendCareActivityPgEvent_(store,row) {
  var saved = careActivityQuery_('INSERT INTO palz_care_activity.events(epoch,event_id,stay_id,baseline,payload) ' +
    "VALUES ($1,$2,$3,false,public.pgp_sym_encrypt($4,$5,'cipher-algo=aes256')) " +
    'ON CONFLICT(epoch,event_id) DO NOTHING RETURNING seq',
    [store.epoch,row[0],row[1],JSON.stringify(row)]);
  if (saved.length !== 1) throw new Error('This activity was just saved. Refresh to see the saved record.');
}

function careActivitySame_(left,right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function careActivityDigest_(rows) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(rows)).map(function(byte) {
    return (byte & 255).toString(16).padStart(2,'0');
  }).join('');
}

function validateCareActivityRows_(rows) {
  var events = new Set();
  rows.forEach(function(row) {
    var parsed = careRoutineLogRecordFromRow_(decodeCareActivityRow_(row));
    if (row.length !== CARE_ROUTINE_LOG_HEADERS_.length || !careRoutineLogUuidValid_(parsed.eventId) ||
        !careRoutineLogUuidValid_(parsed.stayId) || !careRoutineLogUuidValid_(parsed.dogId) ||
        typeof row[3] !== 'string' || !parsed.stayKey || !['feeding','walk','medication'].includes(parsed.type) ||
        !parsed.recordedAt || !Number.isFinite(new Date(parsed.recordedAt).getTime()) || parsed.note.length > 500 ||
        events.has(parsed.eventId)) throw new Error('Care Activity has an invalid or duplicate event. No rows were changed.');
    events.add(parsed.eventId);
  });
}

function readVerifiedCareActivitySheet_(sheet) {
  if (!sheet || !sheet.getLastRow()) return [];
  var width = CARE_ROUTINE_LOG_HEADERS_.length;
  if (sheet.getLastColumn() !== width) throw new Error('Unexpected Care Activity tab layout.');
  var range = sheet.getRange(1,1,sheet.getLastRow(),width);
  var cells = range.getValues();
  if (!careActivitySame_(cells[0],CARE_ROUTINE_LOG_HEADERS_) ||
      range.getFormulas().some(function(row) {return row.some(Boolean);})) throw new Error('Unexpected Care Activity headings or formulas.');
  var rows = cells.slice(1).map(encodeCareActivityRow_);
  validateCareActivityRows_(rows);
  return rows;
}

function readCareActivityCheckpoint_(store) {
  var metadata = careActivityQuery_('SELECT public.pgp_sym_decrypt(payload,$2) AS metadata FROM palz_care_activity.checkpoints WHERE epoch=$1',
    [store.epoch])[0];
  if (!metadata) throw new Error('Care Activity has no verified PostgreSQL checkpoint.');
  var proof = JSON.parse(metadata.metadata);
  var rows = [], baseline = [];
  careActivityQuery_('SELECT event_id,stay_id,baseline::int AS baseline,public.pgp_sym_decrypt(payload,$2) AS row ' +
    'FROM palz_care_activity.events WHERE epoch=$1 ORDER BY seq',[store.epoch]).forEach(function(item) {
    var row = JSON.parse(item.row);
    if (String(row[0]).toLowerCase() !== item.event_id || String(row[1]).toLowerCase() !== item.stay_id) {
      throw new Error('Care Activity PostgreSQL row does not match its event identity.');
    }
    if (Number(item.baseline) === 1) {
      if (rows.length !== baseline.length) throw new Error('Care Activity checkpoint order is invalid.');
      baseline.push(row);
    }
    rows.push(row);
  });
  validateCareActivityRows_(rows);
  if (baseline.length !== proof.count || careActivityDigest_(baseline) !== proof.digest) throw new Error('Care Activity checkpoint verification failed.');
  return {proof:proof,baseline:baseline,rows:rows};
}

function careActivityProtectSheet_(sheet) {
  var protection = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).find(function(item) {
    return item.getDescription() === CARE_ACTIVITY_ROLLBACK_FENCE_;
  }) || sheet.protect().setDescription(CARE_ACTIVITY_ROLLBACK_FENCE_);
  var operator = Session.getEffectiveUser();
  protection.addEditor(operator);
  var others = protection.getEditors().filter(function(editor){return editor.getEmail() !== operator.getEmail();});
  if (others.length) protection.removeEditors(others);
  if (protection.canDomainEdit()) protection.setDomainEdit(false);
  protection.setUnprotectedRanges([]);
  protection.setWarningOnly(false);
}

function releaseCareActivityFence_(sheet) {
  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function(item) {
    if (item.getDescription() === CARE_ACTIVITY_ROLLBACK_FENCE_) item.remove();
  });
}

function verifyLiveCareActivityPostgres() {
  // The editor operator runs these controls. No client or web action exposes them.
  return reminderWithOwnerLock_(function() {
    var store = careActivityStore_();
    var sheet = careRoutineLogSheetReadOnly_();
    var source = readVerifiedCareActivitySheet_(sheet);
    var proof = {mode:store.mode,sheetExists:!!sheet,sheetRows:source.length};
    if (store.mode === 'sheets') {
      var check = careActivityQuery_("SELECT public.pgp_sym_decrypt(public.pgp_sym_encrypt('care-activity-preflight',$1),$1) AS proof," +
        "has_table_privilege(current_user,'palz_care_activity.checkpoints','SELECT') AND " +
        "has_table_privilege(current_user,'palz_care_activity.checkpoints','INSERT') AND " +
        "has_table_privilege(current_user,'palz_care_activity.events','SELECT') AND " +
        "has_table_privilege(current_user,'palz_care_activity.events','INSERT') AND NOT " +
        "has_table_privilege(current_user,'palz_care_activity.events','UPDATE') AND NOT " +
        "has_table_privilege(current_user,'palz_care_activity.events','DELETE') AS allowed",[])[0];
      proof.postgresReady = check && check.proof === 'care-activity-preflight' && ['t','true'].includes(String(check.allowed));
      if (!proof.postgresReady) throw new Error('Care Activity database permissions failed preflight.');
    } else {
      var snapshot = readCareActivityCheckpoint_(store);
      proof.postgresRows = snapshot.rows.length;
      proof.sheetMatchesCheckpoint = careActivitySame_(source,snapshot.baseline);
      proof.sheetMatchesPostgres = careActivitySame_(source,snapshot.rows);
      proof.protected = !!sheet && sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).some(function(item) {
        return item.getDescription() === CARE_ACTIVITY_ROLLBACK_FENCE_ && !item.isWarningOnly();
      });
    }
    console.log(JSON.stringify(proof));
    return proof;
  });
}

function cutoverLiveCareActivityPostgres() {
  return reminderWithOwnerLock_(function(properties) {
    if (careActivityStore_().mode !== 'sheets') throw new Error('Care Activity is already using PostgreSQL or restoring Sheets.');
    var sheet = careRoutineLogSheetForWrite_();
    var store = {mode:'postgres',epoch:Utilities.getUuid()};
    var committed = false;
    try {
      careActivityProtectSheet_(sheet);
      SpreadsheetApp.flush();
      var source = readVerifiedCareActivitySheet_(sheet);
      var snapshot = JSON.stringify(source);
      if (snapshot.length > 4*1024*1024) throw new Error('Care Activity checkpoint exceeds the migration limit.');
      var metadata = {bookId:sheet.getParent().getId(),sheetId:sheet.getSheetId(),count:source.length,digest:careActivityDigest_(source)};
      careActivityQuery_("WITH checkpoint AS (INSERT INTO palz_care_activity.checkpoints VALUES ($1::uuid,public.pgp_sym_encrypt($2,$4,'cipher-algo=aes256')) RETURNING epoch) " +
        'INSERT INTO palz_care_activity.events(epoch,event_id,stay_id,baseline,payload) ' +
        "SELECT checkpoint.epoch,(entry.row->>0)::uuid,(entry.row->>1)::uuid,true,public.pgp_sym_encrypt(entry.row::text,$4,'cipher-algo=aes256') " +
        'FROM checkpoint CROSS JOIN jsonb_array_elements($3::jsonb) WITH ORDINALITY AS entry(row,position) ORDER BY entry.position RETURNING seq',
        [store.epoch,JSON.stringify(metadata),snapshot]);
      var saved = readCareActivityCheckpoint_(store);
      if (!careActivitySame_(source,saved.rows) || !careActivitySame_(source,readVerifiedCareActivitySheet_(sheet))) {
        throw new Error('Care Activity checkpoint differs from its Sheets source.');
      }
      touchWaffleDataVersion_('careRoutineLog');
      properties.setProperty(CARE_ACTIVITY_STORAGE_PROPERTY_,JSON.stringify(store));
      committed = true;
      var result = {mode:'postgres',rows:source.length,verified:true};
      console.log(JSON.stringify(result));
      return result;
    } finally {
      if (!committed && careActivityStore_().mode === 'sheets') releaseCareActivityFence_(sheet);
    }
  });
}

function rollbackLiveCareActivityToSheets() {
  return reminderWithOwnerLock_(function(properties) {
    var store = careActivityStore_();
    if (store.mode === 'sheets') {
      var prior = properties.getProperty('PALZ_CARE_ACTIVITY_ROLLBACK_RECEIPT');
      var result = {mode:'sheets',alreadyOnSheets:true,receipt:prior ? JSON.parse(prior) : null};
      console.log(JSON.stringify(result));
      return result;
    }
    if (typeof outageRequireSynced_ === 'function' && store.mode === 'postgres') outageRequireSynced_('activity');
    store.mode = 'rollback';
    properties.setProperty(CARE_ACTIVITY_STORAGE_PROPERTY_,JSON.stringify(store));
    var snapshot = readCareActivityCheckpoint_(store);
    var sheet = careRoutineLogSheetReadOnly_();
    if (!sheet || sheet.getParent().getId() !== snapshot.proof.bookId || sheet.getSheetId() !== snapshot.proof.sheetId) {
      throw new Error('Care Activity rollback target identity changed. Writes remain paused.');
    }
    careActivityProtectSheet_(sheet);
    SpreadsheetApp.flush();
    var current = readVerifiedCareActivitySheet_(sheet);
    if (!careActivitySame_(current,snapshot.rows)) {
      if (!careActivitySame_(current,snapshot.baseline)) throw new Error('The Care Activity checkpoint changed. Writes remain paused.');
      var rows = snapshot.rows.slice(snapshot.baseline.length).map(decodeCareActivityRow_);
      var required = current.length+rows.length+1;
      if (sheet.getMaxRows() < required) sheet.insertRowsAfter(sheet.getMaxRows(),required-sheet.getMaxRows());
      // The restored suffix contains only app-generated strings. Escape leading Sheets literal markers in older inputs.
      rows = rows.map(function(row) {return row.map(function(cell) {
        return typeof cell === 'string' && /^[=']/.test(cell) ? "'" + cell : cell;
      });});
      var destination = sheet.getRange(current.length+2,1,rows.length,CARE_ROUTINE_LOG_HEADERS_.length);
      destination.setNumberFormat('@').setValues(rows);
      SpreadsheetApp.flush();
    }
    if (!careActivitySame_(readVerifiedCareActivitySheet_(sheet),snapshot.rows) ||
        !careActivitySame_(readCareActivityCheckpoint_(store).rows,snapshot.rows)) {
      throw new Error('Care Activity rollback readback failed. Writes remain paused.');
    }
    var receipt = {mode:'sheets',verified:true,rows:snapshot.rows.length,changes:snapshot.rows.length-snapshot.baseline.length,
      columns:CARE_ROUTINE_LOG_HEADERS_.length,verifiedAt:new Date().toISOString()};
    properties.setProperty('PALZ_CARE_ACTIVITY_ROLLBACK_RECEIPT',JSON.stringify(receipt));
    touchWaffleDataVersion_('careRoutineLog');
    properties.deleteProperty(CARE_ACTIVITY_STORAGE_PROPERTY_);
    if (typeof outageKey_ === 'function') properties.deleteProperty(outageKey_('activity'));
    releaseCareActivityFence_(sheet);
    console.log(JSON.stringify(receipt));
    return receipt;
  });
}
