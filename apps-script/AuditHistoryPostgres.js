// An independent encrypted epoch for the append-only audit log. The live
// Sheets copy is kept current for recovery, even while PostgreSQL serves reads.
var AUDIT_PG_KEY_ = 'PALZ_AUDIT_HISTORY_STORAGE';

function auditPgStore_() {
  var raw = PropertiesService.getScriptProperties().getProperty(AUDIT_PG_KEY_);
  if (!raw) return null;
  var store = JSON.parse(raw);
  if (!validStayIdV11225_(store.epoch) || !['postgres','rollback'].includes(store.mode)) {
    throw Error('Audit storage needs review.');
  }
  return store;
}

function auditPgSheet_(main,store) {
  var name = store ? store.name : (PropertiesService.getScriptProperties().getProperty('AUDIT_SHEET_NAME') || 'Audit_Log').trim();
  var sheet = main.getParent().getSheetByName(name);
  if (store && (!sheet || sheet.getSheetId() !== store.sheetId || main.getParent().getId() !== store.bookId)) {
    throw Error('Audit worksheet identity changed.');
  }
  return sheet;
}

function auditPgGrid_(sheet) {
  var range = sheet.getDataRange();
  var values = range.getValues();
  if (JSON.stringify(values[0]) !== JSON.stringify(AUDIT_LOG_HEADERS_) ||
      range.getFormulas().some(function(row){return row.some(Boolean);})) {
    throw Error('Review the audit headers or formulas before migration.');
  }
  return values.slice(1).map(carePgCells_);
}

// Bounded history reads can reuse immutable entries. Always ask PostgreSQL
// which revisions belong in the window, including after a new append.
function auditPgWindow_(store,limit,reference) {
  var prefix = 'PALZ_AUDIT_'+store.epoch+'_';
  var cache;
  try {
    cache = CacheService.getScriptCache();
    if (!cache.get(prefix+'ready')) return null;
  } catch (_) { return null; }
  var ids = bookingPgQuery_(
    "SELECT mutation_id FROM palz_booking_writes.revisions "+
    "WHERE epoch=$1 AND ($2::text IS NULL OR split_part(mutation_id,'_',3)=$2) "+
    "ORDER BY seq DESC LIMIT $3",[store.epoch,reference,limit],true
  ).map(function(row){return row.mutation_id;});
  if (!ids.length) return [];
  if (ids.some(function(id){return typeof id !== 'string' || !/^audit_\d+_[\w-]+_[\w-]+$/.test(id);})) {
    throw Error('Audit journal integrity check failed.');
  }
  var found;
  try { found = cache.getAll(ids.map(function(id){return prefix+id;})); }
  catch (_) { return null; }
  var missing = ids.filter(function(id){return !found[prefix+id];});
  if (missing.length) {
    var rows = bookingPgQuery_(
      "SELECT mutation_id,public.pgp_sym_decrypt(payload,$3) AS plan FROM palz_booking_writes.revisions "+
      "WHERE epoch=$1 AND mutation_id IN (SELECT jsonb_array_elements_text($2::jsonb))",
      [store.epoch,JSON.stringify(missing)]);
    rows.forEach(function(row){found[prefix+row.mutation_id] = row.plan;});
  }
  return ids.map(function(id){return {mutation_id:id,plan:found[prefix+id],cached:!missing.includes(id)};});
}

function auditPgPlans_(store,limit,reference) {
  var sql = "SELECT mutation_id,public.pgp_sym_decrypt(payload,$4) AS plan FROM palz_booking_writes.revisions "+
    "WHERE epoch=$1 AND ($2::text IS NULL OR split_part(mutation_id,'_',3)=$2) "+
    "ORDER BY seq DESC LIMIT $3";
  var ref = reference ? auditPgHash_(reference) : null;
  var cacheable = limit > 1 && limit <= 500;
  var rows = (cacheable && auditPgWindow_(store,limit,ref)) || bookingPgQuery_(sql,[store.epoch,ref,limit || null]);
  var plans = rows.reverse().map(function(row,index) {
    var plan = JSON.parse(row.plan);
    if (plan.id !== row.mutation_id || plan.kind !== 'audit' || !Array.isArray(plan.cells) ||
        plan.cells.length !== AUDIT_LOG_HEADERS_.length || plan.id !== auditPgId_(plan.row,plan.cells) ||
        (!limit && plan.row !== index+2) || (reference && plan.cells[6] !== reference)) {
      throw Error('Audit journal integrity check failed.');
    }
    return plan;
  });
  if (cacheable && rows.some(function(row){return !row.cached;})) {
    try {
      var prefix = 'PALZ_AUDIT_'+store.epoch+'_';
      var entries = {};
      rows.forEach(function(row){if (!row.cached) entries[prefix+row.mutation_id] = row.plan;});
      entries[prefix+'ready'] = '1';
      CacheService.getScriptCache().putAll(entries,120);
    } catch (_) { /* Cache eviction or size limits only affect transfer. */ }
  }
  return plans;
}

function auditPgHash_(value) {
  return canonicalStayMutationPayloadV11225_(value).replace(/=+$/,'');
}

function auditPgId_(row,cells) {
  var ref = cells[2] === 'Stay changes' ? cells[6] : '';
  return 'audit_'+row+'_'+auditPgHash_(ref)+'_'+auditPgHash_(cells);
}

function auditPgPlan_(row,cells) {
  return {id:auditPgId_(row,cells),kind:'audit',row:row,cells:cells,before:null};
}

function auditPgAppend_(cells) {
  var held = (typeof carePgLockHeld_ !== 'undefined' && carePgLockHeld_) ||
    (typeof WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_ !== 'undefined' && WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_) ||
    (typeof WAFFLE_V11225_RECEIPT_LOCK_HELD_ !== 'undefined' && WAFFLE_V11225_RECEIPT_LOCK_HELD_);
  var lock = held ? null : LockService.getScriptLock();
  if (lock && !lock.tryLock(5000)) throw Error('Another audit update is running.');
  try {
    var store = auditPgStore_();
    if (!store) return getAuditLogSheet_().appendRow(cells);
    var props = PropertiesService.getScriptProperties(), pending = AUDIT_PG_KEY_+'_PENDING';
    if (store.mode !== 'postgres' || props.getProperty(pending)) throw Error('Audit writes are paused for recovery.');
    var sheet = auditPgSheet_(getTargetSheet_(),store);
    var previous = auditPgPlans_(store,1)[0];
    var row = previous ? previous.row+1 : 2;
    if (sheet.getLastRow() !== row-1 || (previous && JSON.stringify(previous.cells) !==
        JSON.stringify(carePgCells_(sheet.getRange(row-1,1,1,AUDIT_LOG_HEADERS_.length).getValues()[0])))) {
      throw Error('Audit projection changed. Review before appending.');
    }
    var plan = auditPgPlan_(row,carePgCells_(cells));
    props.setProperty(pending,JSON.stringify({id:plan.id,row:row}));
    carePgInsert_(store,[plan]);
    carePgProjection_(sheet,plan);
    props.deleteProperty(pending);
  } finally {if (lock) lock.releaseLock();}
}

// Compare resolutions without logging names, tokens, contact details or IDs.
function auditPgIntakes_(auditRows) {
  var main = getTargetSheet_(), bookings = main.getDataRange().getValues();
  var intake = main.getParent().getSheetByName(
    PropertiesService.getScriptProperties().getProperty('INTAKE_SHEET_NAME') || 'Dog_Intake_Records');
  if (!intake) throw Error('Intake worksheet unavailable.');
  var records = intake.getLastRow() < 2 ? [] : intake.getRange(2,1,intake.getLastRow()-1,INTAKE_HEADERS_.length).getValues();
  var counts = {stable:0,legacy:0,moved:0,unresolved:0,conflicts:0};
  var matches = records.map(function(row,i) {
    var record = intakeRowToObject_(row,i+2), hit;
    try {
      hit = resolveIntakeBookingForRecord_(main,bookings,record,auditRows);
    } catch (_) {
      counts.unresolved++;
      return null;
    }
    var dog = v108DogIdentityAt_(bookings,hit.row-1).dogId;
    if (!dog || !hit.booking.stayId || (record.dogId && dog.toLowerCase() !== record.dogId.toLowerCase())) {
      counts.conflicts++;
      return null;
    }
    if (hit.method === 'stable-identifiers') counts.stable++;
    else if (hit.method === 'audited-date-change') counts.moved++;
    else counts.legacy++;
    return [hit.booking.stayId,dog,hit.method];
  });
  if (counts.conflicts) throw Error('Intake identity conflict.');
  return {counts:counts,proof:canonicalStayMutationPayloadV11225_(matches)};
}

function auditPgCheck_(store,sheet) {
  var rows = auditPgGrid_(sheet);
  var saved = store ? auditPgPlans_(store).map(function(plan){return plan.cells;}) : rows;
  if (JSON.stringify(rows) !== JSON.stringify(saved)) throw Error('Audit projection differs from PostgreSQL.');
  var source = auditPgIntakes_(rows.map(bookingRecordRestoreCells_));
  var target = auditPgIntakes_(saved.map(bookingRecordRestoreCells_));
  if (source.proof !== target.proof) throw Error('Intake matches changed.');
  var history = rows.filter(function(row){return row[2] === 'Stay changes';});
  return {mode:store ? store.mode : 'sheets',rows:rows.length,changes:history.length,
    intakes:target.counts,rollbackReady:!!store,proof:canonicalStayMutationPayloadV11225_(rows)};
}

function verifyLiveAuditHistoryPostgres() {
  return bookingPgOwnerLock_(function(props) {
    bookingPgPreflight_();
    var store = auditPgStore_(), main = getTargetSheet_();
    var sheet = auditPgSheet_(main,store);
    if (!sheet || props.getProperty(AUDIT_PG_KEY_+'_PENDING')) throw Error('Audit history needs recovery.');
    var result = auditPgCheck_(store,sheet);
    if (store && store.mode === 'postgres') {
      var tail = auditPgRows_(main,30);
      if (tail.length !== Math.min(30,result.rows)) throw Error('Audit reader failed.');
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveAuditHistoryPostgres() {
  return bookingPgOwnerLock_(function(props) {
    if (auditPgStore_() || props.getProperty(AUDIT_PG_KEY_+'_PENDING')) throw Error('Audit storage already active or pending.');
    bookingPgPreflight_();
    var main = getTargetSheet_(), sheet = auditPgSheet_(main,null);
    if (!sheet) throw Error('Audit worksheet missing.');
    var rows = auditPgGrid_(sheet);
    var store = {mode:'postgres',epoch:Utilities.getUuid(),name:sheet.getName(),
      bookId:main.getParent().getId(),sheetId:sheet.getSheetId()};
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(store)]);
    var batch = [], size = 0;
    rows.forEach(function(cells,index) {
      var plan = auditPgPlan_(index+2,cells), length = JSON.stringify(plan).length;
      if (batch.length && (size+length > 300000 || batch.length >= 150)) {
        carePgInsert_(store,batch);
        batch = [];
        size = 0;
      }
      batch.push(plan);
      size += length;
    });
    carePgInsert_(store,batch);
    var result = auditPgCheck_(store,sheet);
    if (result.proof !== canonicalStayMutationPayloadV11225_(rows)) throw Error('Audit records changed during cutover.');
    touchWaffleDataVersion_('audit');
    props.setProperty(AUDIT_PG_KEY_,JSON.stringify(store));
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveAuditHistoryToSheets() {
  return bookingPgOwnerLock_(function(props) {
    var store = auditPgStore_();
    if (!store) return {mode:'sheets'};
    store.mode = 'rollback';
    props.setProperty(AUDIT_PG_KEY_,JSON.stringify(store));
    var sheet = auditPgSheet_(getTargetSheet_(),store);
    var pendingKey = AUDIT_PG_KEY_+'_PENDING', pending = JSON.parse(props.getProperty(pendingKey) || 'null');
    var plans = auditPgPlans_(store), current = auditPgGrid_(sheet);
    var expected = plans.map(function(plan){return plan.cells;});
    if (JSON.stringify(current) !== JSON.stringify(expected.slice(0,current.length)) ||
        (current.length !== expected.length && (!pending || current.length+1 !== expected.length ||
          plans[current.length].id !== pending.id || plans[current.length].row !== pending.row))) {
      throw Error('Competing audit edit preserved. Review before retrying.');
    }
    if (current.length < expected.length) carePgProjection_(sheet,plans[current.length]);
    var result = auditPgCheck_(store,sheet);
    touchWaffleDataVersion_('audit');
    props.deleteProperty(pendingKey);
    props.deleteProperty(AUDIT_PG_KEY_);
    result.mode = 'sheets';
    result.rollbackReady = false;
    console.log(JSON.stringify(result));
    return result;
  });
}
