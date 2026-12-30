var CARE_SCHEDULE_STORAGE_PROPERTY_ = 'PALZ_CARE_SCHEDULE_STORAGE';
var CARE_SCHEDULE_ROLLBACK_RECEIPT_ = 'PALZ_CARE_SCHEDULE_ROLLBACK_RECEIPT';
var CARE_SCHEDULE_ROLLBACK_FENCE_ = 'Palz Stay Care Schedule PostgreSQL rollback fence';

function careScheduleStore_() {
  var raw = PropertiesService.getScriptProperties().getProperty(CARE_SCHEDULE_STORAGE_PROPERTY_);
  if (!raw) return {mode:'sheets'};
  var store = JSON.parse(raw);
  if (store.mode !== 'sheets' && (!['postgres','rollback'].includes(store.mode) || !careRoutineLogUuidValid_(store.epoch))) {
    throw new Error('Care schedule storage settings need review.');
  }
  return store;
}

function careScheduleQuery_(sql, params) {
  var properties = PropertiesService.getScriptProperties();
  var password = properties.getProperty('PALZ_CARE_SCHEDULE_POSTGRES_PASSWORD') || '';
  var key = properties.getProperty('PALZ_CARE_SCHEDULE_POSTGRES_KEY') || '';
  if (!/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key)) throw new Error('Care schedule database credentials are missing.');
  try {
    return waffleNeonQuery_('palz_care_schedule_app',password,sql,params.concat([key]));
  } catch (_) {
    var error = new Error('Care schedule storage is unavailable. Refresh before retrying.');
    error.outage = true;
    throw error;
  }
}

function validateCareScheduleCells_(cells) {
  if (!Array.isArray(cells) || cells.length !== CARE_SCHEDULE_HEADERS_.length ||
      cells.slice(0,3).some(function(id) {
        return typeof id !== 'string' || id !== id.toLowerCase() || !careRoutineLogUuidValid_(id);
      }) || typeof cells[3] !== 'string') throw new Error('A care schedule row has invalid identity or fields.');
  var slots = JSON.parse(cells[3]), seen = new Set();
  if (!Array.isArray(slots) || slots.length > 18) throw new Error('A care schedule row has invalid slots.');
  slots.forEach(function(slot) {
    var key = slot && slot.type + ':' + slot.time;
    if (!slot || !CARE_SCHEDULE_TYPES_.includes(slot.type) || typeof slot.time !== 'string' ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time) || seen.has(key)) throw new Error('A care schedule row has invalid slots.');
    seen.add(key);
  });
  return cells;
}

function decodeCareSchedulePg_(record) {
  var cells = validateCareScheduleCells_(JSON.parse(record.cells));
  if (cells[0] !== record.stay_id || cells[2] !== record.revision) throw new Error('A PostgreSQL care schedule identity does not match its record.');
  return cells;
}

function readCurrentCareSchedulePg_(store, stayId) {
  if (Array.isArray(stayId)) {
    return careScheduleQuery_('SELECT DISTINCT ON (stay_id) stay_id,revision,public.pgp_sym_decrypt(payload,$3) AS cells ' +
      'FROM palz_care_schedule.revisions WHERE epoch=$1 AND stay_id=ANY(ARRAY(SELECT jsonb_array_elements_text($2::jsonb)::uuid)) ' +
      'ORDER BY stay_id,seq DESC',[store.epoch,JSON.stringify(stayId)]).map(decodeCareSchedulePg_);
  }
  return careScheduleQuery_('SELECT DISTINCT ON (stay_id) stay_id,revision,public.pgp_sym_decrypt(payload,$3) AS cells ' +
    'FROM palz_care_schedule.revisions WHERE epoch=$1 AND ($2::uuid IS NULL OR stay_id=$2::uuid) ORDER BY stay_id,seq DESC',
    [store.epoch,stayId || null]).map(decodeCareSchedulePg_);
}

function appendCareSchedulePg_(store, cells, previousRevision) {
  validateCareScheduleCells_(cells);
  var saved = careScheduleQuery_('INSERT INTO palz_care_schedule.revisions(epoch,stay_id,revision,predecessor,baseline,payload) ' +
    "SELECT $1::uuid,$2::uuid,$3::uuid,$4,false,public.pgp_sym_encrypt($5,$6,'cipher-algo=aes256') WHERE $4=COALESCE((" +
    'SELECT revision::text FROM palz_care_schedule.revisions WHERE epoch=$1 AND stay_id=$2 ORDER BY seq DESC LIMIT 1 ' +
    "), '') ON CONFLICT DO NOTHING RETURNING revision",
    [store.epoch,cells[0],cells[2],previousRevision,JSON.stringify(cells)]);
  if (saved.length !== 1 || saved[0].revision !== cells[2]) throw new Error('The care schedule changed. Reload before saving.');
}

function careScheduleSame_(first, second) {
  return JSON.stringify(first) === JSON.stringify(second);
}

function readCareScheduleSheetVerified_(sheet) {
  if (!sheet || !sheet.getLastRow()) return [];
  if (sheet.getLastColumn() !== CARE_SCHEDULE_HEADERS_.length) throw new Error('Unexpected care schedule tab layout.');
  var range = sheet.getRange(1,1,sheet.getLastRow(),CARE_SCHEDULE_HEADERS_.length), grid = range.getValues();
  if (!careScheduleSame_(grid[0],CARE_SCHEDULE_HEADERS_) ||
      range.getFormulas().some(function(row) {return row.some(Boolean);})) throw new Error('Unexpected care schedule headings or formulas.');
  var stays = new Set(), revisions = new Set();
  return grid.slice(1).map(function(row) {
    validateCareScheduleCells_(row);
    if (stays.has(row[0]) || revisions.has(row[2])) throw new Error('Duplicate care schedule stay or revision.');
    stays.add(row[0]);
    revisions.add(row[2]);
    return row;
  });
}

function readCareScheduleRollbackPlan_(store) {
  var metadata = careScheduleQuery_('SELECT public.pgp_sym_decrypt(payload,$2) AS proof FROM palz_care_schedule.checkpoints WHERE epoch=$1',
    [store.epoch])[0];
  if (!metadata) throw new Error('Care schedule has no verified PostgreSQL checkpoint.');
  var proof = JSON.parse(metadata.proof), checkpoint = [], state = new Map(), seen = new Set();
  careScheduleQuery_('SELECT stay_id,revision,predecessor,baseline::int AS baseline,public.pgp_sym_decrypt(payload,$2) AS cells ' +
    'FROM palz_care_schedule.revisions WHERE epoch=$1 ORDER BY seq',[store.epoch]).forEach(function(record) {
      var cells = decodeCareSchedulePg_(record), previous = state.get(cells[0]);
      if (seen.has(cells[2]) || record.predecessor !== (previous ? previous[2] : '') ||
          (previous && previous[1] !== cells[1])) throw new Error('Care schedule revision history has a conflict.');
      if (Number(record.baseline) === 1) {
        if (seen.size !== checkpoint.length || previous) throw new Error('Invalid care schedule checkpoint order.');
        checkpoint.push(cells);
      }
      seen.add(cells[2]);
      state.set(cells[0],cells);
    });
  if (checkpoint.length !== proof.count || careActivityDigest_(checkpoint) !== proof.digest) {
    throw new Error('Care schedule checkpoint did not verify.');
  }
  return {proof:proof,checkpoint:checkpoint,expected:Array.from(state.values()),revisions:seen.size};
}

function careScheduleFence_(sheet) {
  return sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).find(function(item) {
    return item.getDescription() === CARE_SCHEDULE_ROLLBACK_FENCE_;
  });
}

function protectCareScheduleSheet_(sheet) {
  var fence = careScheduleFence_(sheet) || sheet.protect().setDescription(CARE_SCHEDULE_ROLLBACK_FENCE_);
  var operator = Session.getEffectiveUser();
  fence.addEditor(operator);
  var others = fence.getEditors().filter(function(editor) {return editor.getEmail() !== operator.getEmail();});
  if (others.length) fence.removeEditors(others);
  if (fence.canDomainEdit()) fence.setDomainEdit(false);
  fence.setUnprotectedRanges([]);
  fence.setWarningOnly(false);
}

function careSchedulePgPreflight_() {
  var ready = careScheduleQuery_("SELECT public.pgp_sym_decrypt(public.pgp_sym_encrypt('care-schedule-preflight',$1),$1) AS proof," +
    "has_table_privilege(current_user,'palz_care_schedule.checkpoints','SELECT') AND " +
    "has_table_privilege(current_user,'palz_care_schedule.checkpoints','INSERT') AND " +
    "has_table_privilege(current_user,'palz_care_schedule.revisions','SELECT') AND " +
    "has_table_privilege(current_user,'palz_care_schedule.revisions','INSERT') AND NOT " +
    "has_table_privilege(current_user,'palz_care_schedule.checkpoints','UPDATE,DELETE,TRUNCATE') AND NOT " +
    "has_table_privilege(current_user,'palz_care_schedule.revisions','UPDATE,DELETE,TRUNCATE') AS allowed",[])[0];
  if (!ready || ready.proof !== 'care-schedule-preflight' || !['t','true'].includes(String(ready.allowed))) {
    throw new Error('Care schedule PostgreSQL permissions failed preflight.');
  }
}

function verifyLiveCareSchedulePostgres() {
  return reminderWithOwnerLock_(function() {
    var store = careScheduleStore_(), sheet = careScheduleSheet_(false);
    var rows = readCareScheduleSheetVerified_(sheet);
    careSchedulePgPreflight_();
    var result = {mode:store.mode,sheetRows:rows.length,postgresReady:true};
    if (store.mode !== 'sheets') {
      var plan = readCareScheduleRollbackPlan_(store), current = readCurrentCareSchedulePg_(store);
      result.postgresRows = current.length;
      result.sheetMatchesCheckpoint = careScheduleSame_(rows,plan.checkpoint);
      result.postgresMatchesJournal = careScheduleSame_(current,plan.expected.slice().sort(function(a,b) {
        return a[0].localeCompare(b[0]);
      }));
      var fence = sheet && careScheduleFence_(sheet);
      result.protected = !!fence && !fence.isWarningOnly();
      result.rollbackTargetMatches = !!sheet && sheet.getParent().getId() === plan.proof.bookId && sheet.getSheetId() === plan.proof.sheetId;
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveCareSchedulePostgres() {
  return reminderWithOwnerLock_(function(properties) {
    if (careScheduleStore_().mode !== 'sheets') throw new Error('Care schedule already uses PostgreSQL or is restoring Sheets.');
    careSchedulePgPreflight_();
    var sheet = careScheduleSheet_(true), store = {mode:'postgres',epoch:Utilities.getUuid()};
    try {
      protectCareScheduleSheet_(sheet);
      SpreadsheetApp.flush();
      var source = readCareScheduleSheetVerified_(sheet), encoded = JSON.stringify(source);
      if (encoded.length > 4*1024*1024) throw new Error('Care schedule checkpoint is too large for this migration.');
      var proof = {bookId:sheet.getParent().getId(),sheetId:sheet.getSheetId(),count:source.length,digest:careActivityDigest_(source)};
      careScheduleQuery_('WITH checkpoint AS (INSERT INTO palz_care_schedule.checkpoints VALUES ' +
        "($1::uuid,public.pgp_sym_encrypt($2,$4,'cipher-algo=aes256')) RETURNING epoch) " +
        'INSERT INTO palz_care_schedule.revisions(epoch,stay_id,revision,predecessor,baseline,payload) ' +
        "SELECT epoch,(entry.row->>0)::uuid,(entry.row->>2)::uuid,'',true,public.pgp_sym_encrypt(entry.row::text,$4,'cipher-algo=aes256') " +
        'FROM checkpoint CROSS JOIN jsonb_array_elements($3::jsonb) WITH ORDINALITY AS entry(row,position) ORDER BY entry.position RETURNING revision',
        [store.epoch,JSON.stringify(proof),encoded]);
      var plan = readCareScheduleRollbackPlan_(store);
      if (!careScheduleSame_(source,plan.expected) || !careScheduleSame_(source,readCareScheduleSheetVerified_(sheet))) {
        throw new Error('Care schedule checkpoint differs from Sheets.');
      }
      properties.setProperty(CARE_SCHEDULE_STORAGE_PROPERTY_,JSON.stringify(store));
      var result = {mode:store.mode,rows:source.length,verified:true};
      console.log(JSON.stringify(result));
      return result;
    } finally {
      if (careScheduleStore_().mode === 'sheets') {
        var fence = careScheduleFence_(sheet);
        if (fence) fence.remove();
      }
    }
  });
}

function rollbackLiveCareScheduleToSheets() {
  return reminderWithOwnerLock_(function(properties) {
    var store = careScheduleStore_();
    if (store.mode === 'sheets') {
      var previous = properties.getProperty(CARE_SCHEDULE_ROLLBACK_RECEIPT_);
      return {mode:'sheets',alreadyOnSheets:true,receipt:previous ? JSON.parse(previous) : null};
    }
    if (typeof outageRequireSynced_ === 'function' && store.mode === 'postgres') outageRequireSynced_('schedule');
    store.mode = 'rollback';
    properties.setProperty(CARE_SCHEDULE_STORAGE_PROPERTY_,JSON.stringify(store));
    var plan = readCareScheduleRollbackPlan_(store), sheet = careScheduleSheet_(false);
    if (!sheet || sheet.getParent().getId() !== plan.proof.bookId || sheet.getSheetId() !== plan.proof.sheetId) {
      throw new Error('The care schedule rollback tab changed. Edits remain paused.');
    }
    protectCareScheduleSheet_(sheet);
    SpreadsheetApp.flush();
    var current = readCareScheduleSheetVerified_(sheet);
    if (!careScheduleSame_(current,plan.expected)) {
      if (current.length < plan.checkpoint.length || current.length > plan.expected.length ||
          current.some(function(row,index) {
            return !careScheduleSame_(row,plan.checkpoint[index]) && !careScheduleSame_(row,plan.expected[index]);
          })) throw new Error('The care schedule checkpoint changed. Edits remain paused.');
      var count = plan.expected.length+1;
      if (sheet.getMaxRows() < count) sheet.insertRowsAfter(sheet.getMaxRows(),count-sheet.getMaxRows());
      sheet.getRange(1,1,count,CARE_SCHEDULE_HEADERS_.length).setNumberFormat('@')
        .setValues([CARE_SCHEDULE_HEADERS_].concat(plan.expected));
      SpreadsheetApp.flush();
    }
    if (!careScheduleSame_(readCareScheduleSheetVerified_(sheet),plan.expected) ||
        !careScheduleSame_(readCareScheduleRollbackPlan_(store),plan)) {
      throw new Error('Care schedule restore did not verify. Edits remain paused.');
    }
    var receipt = {rows:plan.expected.length,revisions:plan.revisions,verifiedAt:new Date().toISOString()};
    properties.setProperty(CARE_SCHEDULE_ROLLBACK_RECEIPT_,JSON.stringify(receipt));
    // The router still holds the lock and the persisted pause until the fence is released.
    careScheduleFence_(sheet).remove();
    properties.setProperty(CARE_SCHEDULE_STORAGE_PROPERTY_,JSON.stringify({mode:'sheets'}));
    if (typeof outageKey_ === 'function') properties.deleteProperty(outageKey_('schedule'));
    var result = {mode:'sheets',receipt:receipt};
    console.log(JSON.stringify(result));
    return result;
  });
}
