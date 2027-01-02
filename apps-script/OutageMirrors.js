// The original migration checkpoints remain protected. These separate tabs hold
// the latest verified state and a durable, ordered list of not-yet-projected edits.
var OUTAGE_MIRRORS_ = ['schedule','activity','reminders','tasks'];

function outageStore_(kind) {
  if (kind === 'schedule') return careScheduleStore_();
  if (kind === 'activity') return careActivityStore_();
  return kind === 'tasks' ? organiserTaskStore_() : {mode:reminderStoreMode_()};
}

function outageKey_(kind) {
  return 'PALZ_MIRROR_'+kind;
}

function outageHash_(data) {
  return careActivityDigest_(data);
}

function outageSheet_(kind, proof) {
  var book = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')), name = 'Palz_Mirror_'+kind;
  var sheet = book.getSheetByName(name);
  if (!sheet && !proof) {
    sheet = book.insertSheet(name);
    var fence = sheet.protect().setDescription(name);
    var owner = Session.getEffectiveUser();
    fence.addEditor(owner);
    var others = fence.getEditors().filter(function(editor){return editor.getEmail() !== owner.getEmail();});
    if (others.length) fence.removeEditors(others);
    if (fence.canDomainEdit()) fence.setDomainEdit(false);
    fence.setWarningOnly(false);
    sheet.hideSheet();
  }
  if (!sheet || (proof && (proof.book !== book.getId() || proof.sheet !== sheet.getSheetId())) ||
      !sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).some(function(fence) {
        return fence.getDescription() === name && !fence.isWarningOnly() && !fence.getUnprotectedRanges().length;
      })) throw Error('Verified Sheets mirror missing or unprotected.');
  return sheet;
}

function outageReadSlot_(sheet, proof) {
  var range = sheet.getRange(1,proof.slot,proof.count,1);
  var cells = range.getValues();
  if (range.getFormulas().some(function(row){return row[0];}) ||
      cells.some(function(row){return typeof row[0] !== 'string' || row[0][0] !== '|';})) {
    throw Error('Unexpected Sheets mirror cells.');
  }
  var data = JSON.parse(cells.map(function(row){return row[0].slice(1);}).join(''));
  if (outageHash_(data) !== proof.hash) throw Error('Sheets mirror checksum mismatch.');
  return data;
}

function outageMirror_(kind) {
  var props = PropertiesService.getScriptProperties(), raw = props.getProperty(outageKey_(kind));
  if (!raw) return null;
  var proof = JSON.parse(raw), store = outageStore_(kind);
  if (![1,2].includes(proof.slot) || !Number.isInteger(proof.count) || proof.count < 1 || proof.count > 230) {
    throw Error('Invalid Sheets mirror generation.');
  }
  if (store.mode !== 'postgres' || (store.epoch && store.epoch !== proof.epoch)) {
    throw Error('Sheets mirror storage changed.');
  }
  var sheet = outageSheet_(kind,proof), data = outageReadSlot_(sheet,proof);
  if (props.getProperty(outageKey_(kind)) !== raw || data.epoch !== proof.epoch) {
    throw Error('Sheets mirror changed during the read.');
  }
  return {kind:kind,proof:proof,raw:raw,sheet:sheet,data:data};
}

// Publish only after reading back the inactive column. A partial write cannot
// invalidate the active generation or make an unverified edit visible.
function outagePublish_(mirror) {
  var props = PropertiesService.getScriptProperties(), key = outageKey_(mirror.kind);
  if (props.getProperty(key) !== mirror.raw) throw Error('Competing Sheets mirror edit.');
  var sheet = mirror.sheet, json = JSON.stringify(mirror.data), rows = [];
  if (json.length > 8000000) throw Error('Sheets mirror storage limit reached.');
  for (var i = 0; i < json.length;) {
    var end = Math.min(json.length,i+35000);
    if (end < json.length && /[\uD800-\uDBFF]/.test(json[end-1])) end--;
    rows.push(['|'+json.slice(i,end)]);
    i = end;
  }
  var proof = {book:sheet.getParent().getId(),sheet:sheet.getSheetId(),epoch:mirror.data.epoch,
    slot:mirror.proof && mirror.proof.slot === 1 ? 2 : 1,count:rows.length,hash:outageHash_(mirror.data),
    pending:mirror.data.queue.length, uncertain:!!mirror.data.uncertain,
    verifiedAt:mirror.data.queue.length ? (mirror.proof && mirror.proof.verifiedAt || null) : Date.now()};
  if (rows.length > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(),rows.length-sheet.getMaxRows());
  sheet.getRange(1,proof.slot,rows.length,1).setValues(rows);
  SpreadsheetApp.flush();
  outageReadSlot_(sheet,proof);
  if (props.getProperty(key) !== mirror.raw) throw Error('Competing Sheets mirror edit.');
  props.setProperty(key,JSON.stringify(proof));
  mirror.raw = JSON.stringify(proof);
  mirror.proof = proof;
}

// Replay the encrypted journal, with the original checkpoint and workbook
// identity checked before first publication and again after an outage.
function outageRemote_(kind) {
  var store = outageStore_(kind), sheet, plan, baseline, state, target, revision;
  if (store.mode !== 'postgres') throw Error('PostgreSQL mirror is inactive.');
  if (kind === 'schedule') {
    sheet = careScheduleSheet_(false);
    plan = readCareScheduleRollbackPlan_(store);
    baseline = readCareScheduleSheetVerified_(sheet);
    target = plan.proof;
    state = {rows:plan.expected};
    revision = plan.revisions;
  } else if (kind === 'activity') {
    sheet = careRoutineLogSheetReadOnly_();
    plan = readCareActivityCheckpoint_(store);
    baseline = readVerifiedCareActivitySheet_(sheet);
    target = plan.proof;
    state = {rows:plan.rows};
    revision = plan.rows.length;
  } else {
    var db = kind === 'tasks' ? readOrganiserTaskPg_() : reminderReadPg_();
    state = db.state;
    revision = db.revision;
    target = state;
    if (kind === 'tasks') {
      sheet = organiserExistingSheet_();
      verifyOrganiserTaskJournal_(state);
      baseline = readOrganiserTaskSheet_(sheet).tasks.map(function(entry){return entry.row;});
    } else {
      sheet = reminderExistingSheet_();
      reminderValidateJournal_(state);
      baseline = reminderReadSheetCells_(sheet);
    }
  }
  if (!sheet || sheet.getSheetId() !== target.sheetId || sheet.getParent().getId() !== target.bookId ||
      JSON.stringify(baseline) !== JSON.stringify(plan ? plan.checkpoint || plan.baseline : state.baseline)) {
    throw Error('The original Sheets checkpoint did not verify.');
  }
  return {epoch:store.epoch || state.epoch,revision:revision,state:state,queue:[]};
}

function outageVersion_(data) {
  return outageHash_([data.epoch,data.revision,data.state]);
}

function outageCommit_(kind, data, entry) {
  var store = outageStore_(kind);
  if (kind === 'activity') return appendCareActivityPgEvent_(store,entry.row);
  if (kind === 'schedule') return appendCareSchedulePg_(store,entry.row,entry.previous);
  var sql = 'UPDATE palz_'+(kind === 'tasks' ? 'organiser_tasks' : 'reminders')+
    ".store_v1 SET revision=revision+$3::bigint,payload=public.pgp_sym_encrypt($2,$4,'cipher-algo=aes256,compress-algo=1') "+
    'WHERE slot AND revision=$1 RETURNING revision';
  var params = [entry.revision,JSON.stringify(data.state),data.revision-entry.revision];
  var saved = kind === 'tasks' ? organiserTaskQuery_(sql,params)[0] : getReminderPg_(sql,params);
  if (!saved || Number(saved.revision) !== data.revision) throw Error('Concurrent database edit.');
}

function outageProbe_(kind) {
  var query = kind === 'schedule' ? careScheduleQuery_ : kind === 'activity' ? careActivityQuery_ :
    kind === 'tasks' ? organiserTaskQuery_ : getReminderPg_;
  var result = query('SELECT length($1::text) AS ready',[]);
  if (Array.isArray(result)) result = result[0];
  if (!result || Number(result.ready) !== 64) throw Error('Database readiness could not be verified.');
}

// A failed probe precedes any SQL mutation. A lost write acknowledgement
// stays fenced until the checker verifies which revision actually committed.
function outageSave_(mirror, entry, nextState) {
  var data = mirror.data, kind = mirror.kind;
  if (data.uncertain) throw Error('Previous save awaiting verification. Refresh before editing.');
  var offline = data.queue.length > 0;
  if (!offline) {
    try { outageProbe_(kind); }
    catch (error) {
      if (!error.outage && error.code !== 'REMINDERS_UNAVAILABLE') throw error;
      offline = true;
    }
  }
  if (!data.queue.length) data.base = outageVersion_(data);
  entry.revision = data.revision;
  data.state = nextState;
  data.revision++;
  entry.after = outageVersion_(data);
  data.queue.push(entry);
  data.uncertain = !offline;
  outagePublish_(mirror);
  if (offline) return;
  outageCommit_(kind,data,entry);
  outageClear_(mirror);
}

function outageClear_(mirror) {
  mirror.data.queue = [];
  delete mirror.data.base;
  delete mirror.data.uncertain;
  outagePublish_(mirror);
}

function outageRecover_(mirror) {
  var data = mirror.data, kind = mirror.kind, remote = outageRemote_(kind);
  var actual = outageVersion_(remote);
  if (actual === outageVersion_(data)) return outageClear_(mirror);
  var start = actual === data.base ? 0 : data.queue.findIndex(function(entry){return entry.after === actual;})+1;
  if (!start && actual !== data.base) throw Error('Database and Sheets revisions diverged.');
  if (kind === 'tasks' || kind === 'reminders') {
    if (start || data.revision !== remote.revision + data.queue.length) throw Error('List revision mismatch.');
    outageCommit_(kind,data,{revision:remote.revision});
  } else {
    data.queue.slice(start).forEach(function(entry){outageCommit_(kind,data,entry);});
  }
  if (outageVersion_(outageRemote_(kind)) !== outageVersion_(data)) throw Error('Reconciliation readback failed.');
  outageClear_(mirror);
}

function outageRead_(kind, read) {
  var mirror = outageMirror_(kind);
  if (!mirror) return read();
  if (mirror.data.uncertain) throw Error('A previous save is awaiting verification.');
  // All writers publish a verified generation under the script lock before
  // committing to Neon. A pending, ambiguous write stays fenced above.
  // Read only the requested records from this generation, not a second copy
  // of the entire journal on every user refresh.
  return mirror.data.state;
}

function outageSaveCare_(kind, row, previous) {
  var mirror = outageMirror_(kind);
  if (!mirror) return false;
  var rows = mirror.data.state.rows.slice();
  if (kind === 'schedule') {
    var index = rows.findIndex(function(item){return item[0] === row[0];});
    if ((index < 0 ? '' : rows[index][2]) !== previous || (index >= 0 && rows[index][1] !== row[1])) {
      throw Error('The care schedule changed. Reload before saving.');
    }
    rows[index < 0 ? rows.length : index] = row;
  } else {
    rows.push(row);
    validateCareActivityRows_(rows);
  }
  outageSave_(mirror,{row:row,previous:previous},{rows:rows});
  return true;
}

function outageSaveList_(kind, db, state) {
  var mirror = outageMirror_(kind);
  if (!mirror) return false;
  if (mirror.data.revision !== db.revision || mirror.data.epoch !== state.epoch ||
      mirror.data.state.journal.length+1 !== state.journal.length) throw Error('The list changed. Refresh before saving.');
  outageSave_(mirror,{},state);
  return true;
}

function outageList_(kind, read) {
  var mirror = outageMirror_(kind);
  if (!mirror) return read();
  if (mirror.data.uncertain) throw Error('A previous save is awaiting verification.');
  return {revision:mirror.data.revision,state:mirror.data.state};
}

function outageRequireSynced_(kind) {
  var mirror = outageMirror_(kind);
  if (mirror && mirror.data.queue.length) throw Error('Reconcile queued changes before rollback.');
}

// Today reads only the published metadata. Never expose row contents or make a
// database request just to draw a status indicator.
function outageSyncStatus_() {
  var props = PropertiesService.getScriptProperties();
  return OUTAGE_MIRRORS_.map(function(kind) {
    var status = {kind:kind, pending:null, verifiedAt:null, state:'unverified'};
    try {
      var mode = outageStore_(kind).mode;
      if (mode === 'sheets') return null;
      if (mode !== 'postgres') return status;
      var proof = JSON.parse(props.getProperty(outageKey_(kind)));
      if (!proof || !Number.isSafeInteger(proof.pending) || proof.pending < 0) return status;
      status.pending = proof.pending;
      status.verifiedAt = Number.isSafeInteger(proof.verifiedAt) ? proof.verifiedAt : null;
      status.state = proof.uncertain || !status.verifiedAt ? 'unverified' : proof.pending ? 'pending' : 'ready';
    } catch (_) { return status; }
    return status;
  }).filter(Boolean);
}

function outageMaintenance_() {
  if (typeof neonPauseActive_ === 'function' && neonPauseActive_()) return;
  var props = PropertiesService.getScriptProperties();
  ['records','handover'].forEach(function(scope) {
    var key = scope === 'records' ? 'PALZ_CARE_RECORDS_STORAGE' : 'PALZ_HANDOVER_STORAGE';
    if (!props.getProperty(key+'_PENDING')) return;
    try { carePgRecoverPending_(scope); }
    catch (_) { console.warn('Care recovery deferred for '+scope+'.'); }
  });
  if (props.getProperty('PALZ_BOOKING_RECORDS_STORAGE_PENDING') ||
      props.getProperty('PALZ_BOOKING_RECORDS_STORAGE_RECEIPT_PENDING')) {
    try { recoverLiveBookingRecordsPostgres(true); }
    catch (_) { console.warn('Booking recovery deferred for verification.'); }
  }
  if (props.getProperty('PALZ_CARE_MEDIA_OUTAGE')) {
    try { reconcileCareMedia_(); }
    catch (_) { console.warn('Care media reconciliation deferred.'); }
  }
  if (typeof recoverPendingMedia_ === 'function' && !props.getProperty('PALZ_CARE_RECORDS_STORAGE_PENDING') &&
      !props.getProperty('PALZ_BOOKING_RECORDS_STORAGE_PENDING') && !props.getProperty('PALZ_BOOKING_RECORDS_STORAGE_RECEIPT_PENDING')) {
    recoverPendingMedia_();
  }
  if (props.getProperty(STAY_OP_OUTAGE_)) {
    try { reconcileLiveStayOperationsOutage(); }
    catch (_) { console.warn('Stay reconciliation deferred.'); }
  }
  OUTAGE_MIRRORS_.forEach(function(kind) {
    if (typeof neonPauseActive_ === 'function' && neonPauseActive_()) return;
    try {
      var raw = props.getProperty(outageKey_(kind));
      var proof = JSON.parse(raw);
      if (proof && !proof.pending && proof.verifiedAt) return;
      if (outageStore_(kind).mode !== 'postgres') return;
      reminderWithOwnerLock_(function() {
        var mirror = outageMirror_(kind);
        if (!mirror) {
          var data = outageRemote_(kind);
          outagePublish_({kind:kind,data:data,sheet:outageSheet_(kind,null),raw:null});
        } else {
          if (mirror.data.queue.length) outageRecover_(mirror);
          else if (outageVersion_(mirror.data) === outageVersion_(outageRemote_(kind))) {
            outagePublish_(mirror);
          }
        }
      });
    } catch (_) { console.warn('Sheets mirror maintenance deferred for '+kind+'.'); }
  });
}

function verifyLiveOutageMirrors() {
  return reminderWithOwnerLock_(function() {
    var result = {};
    OUTAGE_MIRRORS_.forEach(function(kind) {
      var mirror = outageMirror_(kind);
      result[kind] = mirror ? {rows:mirror.data.state.rows.length,pending:mirror.data.queue.length,
        verified:!mirror.data.uncertain && !mirror.data.queue.length &&
          outageVersion_(mirror.data) === outageVersion_(outageRemote_(kind))} : {verified:false};
    });
    console.log(JSON.stringify(result));
    return result;
  });
}
