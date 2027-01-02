// Full, encrypted booking, pet and operations records. The append-only booking
// role is reused. The care journal supplies the current intake and media rows.
var BOOKING_RECORDS_KEY_ = 'PALZ_BOOKING_RECORDS_STORAGE';
var bookingRecordView_ = null;
var bookingRecordFinishingReceipt_ = false;

function bookingRecordsStore_() {
  var props = PropertiesService.getScriptProperties(), raw = props.getProperty(BOOKING_RECORDS_KEY_);
  if (!raw) return null;
  var store = JSON.parse(raw);
  if (!validStayIdV11225_(store.epoch) || !['postgres','rollback'].includes(store.mode)) {
    throw new Error('Booking record settings need review.');
  }
  return store;
}

function bookingRecordTables_() {
  var bookings = getTargetSheet_(), book = bookings.getParent(), props = PropertiesService.getScriptProperties();
  var pets = book.getSheetByName((props.getProperty('DOG_MASTER_SHEET_NAME') || 'Dog_Master_Profiles').trim());
  var ops = book.getSheetByName((props.getProperty('STAY_OPERATIONS_SHEET_NAME') || 'Stay_Operations').trim());
  if (!pets || !ops || !bookings.getLastRow() || !pets.getLastRow() || !ops.getLastRow()) {
    throw new Error('The booking, pet or operations worksheet is missing.');
  }
  return {bookings:bookings,pets:pets,operations:ops};
}

function bookingRecordGrid_(sheet) {
  var range = sheet.getRange(1,1,sheet.getLastRow(),sheet.getLastColumn());
  var formulas = range.getFormulas();
  return range.getValues().map(function(row,index) {
    return carePgCells_(row).map(function(value,col) {
      return formulas[index][col] ? {formula:formulas[index][col],calculated:value} : value;
    });
  });
}

function bookingRecordValidate_(kind,grid) {
  var header = grid[0].map(function(value){return String(value).trim().toLowerCase();});
  var key = kind === 'bookings' ? header.indexOf('stay id') : kind === 'pets' ? header.indexOf('master key') : -1;
  if (kind === 'bookings' && (header[1] !== 'dog name' || header[3] !== 'start date' || header[11] !== 'booking type' ||
      header.indexOf('dog id') < 0 || header.indexOf('last stay mutation id') < 0)) throw new Error('Booking layout needs review.');
  if (kind === 'pets' && JSON.stringify(grid[0]) !== JSON.stringify(getDogMasterHeaders_())) throw new Error('Pet layout needs review.');
  if (kind === 'operations' && header.indexOf('stay key') < 0) throw new Error('Operation layout needs review.');
  if (kind !== 'operations' && (key < 0 || header.indexOf(header[key]) !== header.lastIndexOf(header[key]))) {
    throw new Error('Booking or pet key is ambiguous.');
  }
  var seen = new Set();
  grid.slice(1).forEach(function(row) {
    if (row.length !== header.length) throw new Error('Record width changed.');
    if (key < 0) return;
    var value = String(row[key] || '').trim().toLowerCase();
    if (kind === 'bookings' && !value) return; // Legacy appointments without a Stay ID.
    if (!value || seen.has(value) || (kind === 'bookings' && !validStayIdV11225_(value))) {
      throw new Error('Check duplicate or invalid '+kind+' identities.');
    }
    seen.add(value);
  });
}

function bookingRecordProof_(grids) {
  var result = {};
  Object.keys(grids).forEach(function(kind){
    var grid = grids[kind];
    bookingRecordValidate_(kind,grid);
    var formulas = {};
    grid.forEach(function(row) {
      row.forEach(function(cell,index) {
        if (cell && cell.formula) formulas[index+1] = (formulas[index+1] || 0)+1;
      });
    });
    result[kind] = {rows:grid.length-1,formulas:formulas,fingerprint:canonicalStayMutationPayloadV11225_(grid)};
  });
  return result;
}

function bookingRecordSource_(tables) {
  var grids = {};
  Object.keys(tables).forEach(function(kind){grids[kind] = bookingRecordGrid_(tables[kind]);});
  return grids;
}

// A failed transport may use a verified backup. A malformed or inconsistent
// journal must fail closed even if an older backup is available.
function bookingRecordQuery_(sql,params,metadataOnly) {
  try { return bookingPgQuery_(sql,params,metadataOnly); }
  catch (_) {
    var error = new Error('PostgreSQL record read unavailable.');
    error.backupEligible = true;
    throw error;
  }
}

// Read only the requested heads and their bounded chains. Existing full
// checkpoints remain valid, including those written before delta support.
function bookingRecordLatest_(store,kind) {
  var names = kind ? [].concat(kind) : Object.keys(store.targets);
  var entries = bookingRecordQuery_(
    "WITH RECURSIVE heads AS (SELECT DISTINCT ON (split_part(mutation_id,'_',2)) mutation_id,payload,seq "+
    "FROM palz_booking_writes.revisions WHERE epoch=$1 AND split_part(mutation_id,'_',2)=ANY(string_to_array($2,',')) "+
    "ORDER BY split_part(mutation_id,'_',2),seq DESC), "+
    "chain AS (SELECT mutation_id,seq,public.pgp_sym_decrypt(payload,$3)::json AS doc,0 AS depth FROM heads "+
    "UNION ALL SELECT r.mutation_id,r.seq,public.pgp_sym_decrypt(r.payload,$3)::json,c.depth+1 "+
    "FROM chain c JOIN palz_booking_writes.revisions r ON r.epoch=$1 AND r.mutation_id=c.doc->'operation'->>'prior' "+
    "WHERE c.doc->'grid' IS NULL AND c.depth<24 AND r.seq<c.seq) "+
    "SELECT mutation_id,doc::text AS plan FROM chain ORDER BY seq", [store.epoch,names.join(',')]);
  var latest = {};
  entries.forEach(function(entry) {
    var data = JSON.parse(entry.plan), prior = latest[data.kind];
    if (!names.includes(data.kind) || !store.targets[data.kind] || data.id !== entry.mutation_id ||
        data.id.indexOf('grid_'+data.kind+'_') !== 0) throw new Error('Invalid PostgreSQL record identity.');
    if (!Array.isArray(data.grid)) {
      var op = data.operation;
      if (!prior || !op || op.prior !== prior.id || op.before !== prior.fingerprint ||
          data.depth !== (prior.depth || 0)+1 || data.depth > 24 ||
          !Number.isInteger(op.row) || op.row < 2 || op.row > prior.grid.length+1 ||
          !['append','edit','delete'].includes(op.type) ||
          (op.type === 'append') !== (op.row === prior.grid.length+1) ||
          (op.type !== 'delete' && (!Array.isArray(data.cells) || data.cells.length !== prior.grid[0].length))) {
        throw new Error('The PostgreSQL record chain is incomplete or inconsistent.');
      }
      data.grid = prior.grid;
      if (op.type === 'delete') data.grid.splice(op.row-1,1);
      else data.grid[op.row-1] = data.cells;
    }
    if (data.fingerprint !== canonicalStayMutationPayloadV11225_(data.grid)) {
      throw new Error('Could not verify the PostgreSQL record revision.');
    }
    latest[data.kind] = data;
  });
  names.forEach(function(name) {
    if (!latest[name]) throw new Error('Missing PostgreSQL record checkpoint.');
  });
  return latest;
}

function bookingRecordCommit_(store,kind,grid,operation,props,deltaDepth) {
  var id = 'grid_'+kind+'_'+Utilities.getUuid();
  var data = {id:id,kind:kind,grid:grid,operation:operation,fingerprint:canonicalStayMutationPayloadV11225_(grid)};
  var stored = data;
  if (deltaDepth > 0 && deltaDepth <= 24) {
    data.depth = deltaDepth;
    stored = {id:id,kind:kind,operation:operation,fingerprint:data.fingerprint,depth:deltaDepth};
    if (operation.type !== 'delete') stored.cells = grid[operation.row-1];
  }
  if (props) {
    props.setProperty(BOOKING_RECORDS_KEY_+'_PENDING',JSON.stringify({
      epoch:store.epoch,kind:kind,prior:operation.prior,id:id,before:operation.before,
      fingerprint:data.fingerprint,mutationId:operation.mutationId,
      receipt:kind === 'bookings' && !!operation.mutationId &&
        typeof WAFFLE_V11225_RECEIPT_LOCK_HELD_ !== 'undefined' && WAFFLE_V11225_RECEIPT_LOCK_HELD_ === true
    }));
    props.setProperty(BOOKING_RECORDS_KEY_+'_REVISION',id);
  }
  var result = bookingPgQuery_(
    "INSERT INTO palz_booking_writes.revisions(epoch,mutation_id,stay_id,payload) "+
    "VALUES ($1,$2,$1,public.pgp_sym_encrypt($3,$4,'cipher-algo=aes256,compress-algo=1')) RETURNING mutation_id",
    [store.epoch,id,JSON.stringify(stored)]);
  if (result.length !== 1 || result[0].mutation_id !== id) throw new Error('Booking record commit did not verify.');
  return data;
}

function bookingRecordCheckTarget_(store,kind,sheet) {
  var target = store.targets[kind];
  if (!target || target.name !== sheet.getName() || target.sheetId !== sheet.getSheetId() ||
      store.bookId !== sheet.getParent().getId()) throw new Error('The record worksheet changed.');
}

function bookingRecordRestoreCells_(cells) {
  return cells.map(function(cell){
    if (cell && cell.formula) cell = cell.calculated;
    return cell && typeof cell === 'object' ? new Date(cell.date) : cell;
  });
}

// Encode calendar days before committing the grid. Preserve unchanged legacy
// cells and timestamps, and use the spreadsheet timezone for new dates.
function bookingRecordDateCell_(value,previous,timezone) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (previous === value) return previous;
  if (previous && typeof previous.date === 'number' &&
      Utilities.formatDate(new Date(previous.date),timezone,'yyyy-MM-dd') === value) return previous;
  var date = Utilities.parseDate(value,timezone,'yyyy-MM-dd');
  if (Utilities.formatDate(date,timezone,'yyyy-MM-dd') !== value) throw new Error('Invalid booking date.');
  return date;
}

function bookingOperationDateColumn_(header) {
  return ['start date','end date','original end date','actual checkout date'].includes(String(header).trim().toLowerCase());
}

// Older operation revisions recorded ISO text, which Sheets can convert to a
// date on write. Only restore the original type when the entire grid matches
// after accounting for that exact conversion. Never replace a competing edit.
function restoreOperationDateText_(sheet,plan,current) {
  var op = plan.operation, row = op.row-1;
  if (plan.kind !== 'operations' || !['append','edit'].includes(op.type) ||
      !current[row] || !plan.grid[row] || current.length !== plan.grid.length) return false;
  var zone = sheet.getParent().getSpreadsheetTimeZone();
  var fixes = [], cells = current[row].slice();
  plan.grid[row].forEach(function(value,index) {
    var actual = cells[index];
    if (!bookingOperationDateColumn_(plan.grid[0][index]) || !actual || typeof actual.date !== 'number' ||
        typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    var expected = bookingRecordDateCell_(value,null,zone);
    if (expected.getTime() !== actual.date) return;
    cells[index] = value;
    fixes.push(index);
  });
  if (!fixes.length) return false;
  var comparison = current.slice();
  comparison[row] = cells;
  if (JSON.stringify(comparison) !== JSON.stringify(plan.grid)) return false;
  fixes.forEach(function(index) {
    var cell = sheet.getRange(op.row,index+1);
    cell.setNumberFormat('@');
    cell.setValue(cells[index]);
  });
  SpreadsheetApp.flush();
  if (JSON.stringify(bookingRecordGrid_(sheet)) !== JSON.stringify(plan.grid)) {
    throw Error('Operation date readback failed. Writes remain paused.');
  }
  return true;
}

function bookingRecordProject_(sheet,plan) {
  var op = plan.operation;
  var current = bookingRecordGrid_(sheet);
  if (JSON.stringify(current) === JSON.stringify(plan.grid)) return;
  if (op && restoreOperationDateText_(sheet,plan,current)) return;
  if (!op || canonicalStayMutationPayloadV11225_(current) !== op.before) {
    throw new Error('A competing booking or pet edit was kept. Review the pending revision.');
  }
  if (op.type === 'delete') sheet.deleteRow(op.row);
  else if (op.type === 'append') sheet.appendRow(bookingRecordRestoreCells_(plan.grid[op.row-1]));
  else {
    var cells = bookingRecordRestoreCells_(plan.grid[op.row-1]);
    plan.grid[op.row-1].forEach(function(cell,index) {
      if (cell && cell.formula) cells[index] = cell.formula;
    });
    sheet.getRange(op.row,1,1,cells.length).setValues([cells]);
  }
  SpreadsheetApp.flush();
  var saved = bookingRecordGrid_(sheet);
  if (JSON.stringify(saved) !== JSON.stringify(plan.grid) && !restoreOperationDateText_(sheet,plan,saved)) {
    throw new Error('Booking record readback failed. Writes remain paused.');
  }
}

// Called under the writer lock, before looking up a row or replaying a receipt.
// A missing commit, an unapplied commit and a lost acknowledgement are distinct.
function bookingRecordRecoverPending_(props,store,scheduled) {
  var key = BOOKING_RECORDS_KEY_+'_PENDING', raw = props.getProperty(key);
  if (!raw) return null;
  var pending = JSON.parse(raw);
  if (!store || store.mode !== 'postgres' || pending.epoch !== store.epoch ||
      !store.targets[pending.kind] || !pending.id || !pending.prior || !pending.before || !pending.fingerprint) {
    throw new Error('Booking records are paused for verification. The pending revision needs review.');
  }
  var tables = bookingRecordTables_(), sheet = tables[pending.kind];
  bookingRecordCheckTarget_(store,pending.kind,sheet);
  var latest = bookingRecordLatest_(store), plan = latest[pending.kind];
  Object.keys(tables).forEach(function(kind) {
    if (kind === pending.kind) return;
    bookingRecordCheckTarget_(store,kind,tables[kind]);
    if (JSON.stringify(bookingRecordGrid_(tables[kind])) !== JSON.stringify(latest[kind].grid)) {
      throw new Error('A competing record changed. Writes remain paused.');
    }
  });
  var committed = plan.id === pending.id;
  if (committed) {
    var op = plan.operation;
    if (!op || op.prior !== pending.prior || op.before !== pending.before ||
        plan.fingerprint !== pending.fingerprint || op.mutationId !== pending.mutationId ||
        !['edit','append','delete'].includes(op.type) || !Number.isInteger(op.row) || op.row < 2 ||
        op.row > plan.grid.length + (op.type === 'delete' ? 1 : 0)) {
      throw new Error('The pending booking revision conflicts with the saved operation.');
    }
    if (pending.receipt) {
      var original = bookingRecordReceiptPlan_(pending.mutationId);
      if (original.plan.action === 'update_boarding_dates') {
        bookingRecordVerifyIntake_(sheet,original.plan,original.receipt,false,true);
      }
    }
    bookingRecordValidate_(pending.kind,plan.grid);
    bookingRecordProject_(sheet,plan);
  } else if (plan.id !== pending.prior || plan.fingerprint !== pending.before) {
    throw new Error('The pending booking revision has an unexpected predecessor.');
  }
  if (scheduled && !committed) throw Error('Booking commit is unconfirmed. Writes remain paused.');
  bookingRecordCompare_(store,tables);
  var verified = {};
  Object.keys(latest).forEach(function(kind){verified[kind] = latest[kind].grid;});
  bookingRecordPublishProofs_(props,BOOKING_RECORDS_KEY_,bookingRecordProofState_(props,BOOKING_RECORDS_KEY_,store.epoch),verified);
  touchWaffleDataVersion_('directory');
  touchWaffleDataVersion_('calendar');
  // Keep the parent save recoverable even if the process stops between the
  // grid acknowledgement and the linked intake, operation or receipt update.
  if (pending.receipt) {
    var receiptKey = BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING';
    var existing = props.getProperty(receiptKey);
    if (existing && existing !== pending.mutationId) throw new Error('A different booking receipt is pending.');
    props.setProperty(receiptKey,pending.mutationId);
  }
  props.deleteProperty(key);
  return pending.mutationId;
}

// The grid checkpoint is only one part of an appointment or stay save.
// Reuse the original journal and receipt to finish linked records exactly once.
function bookingRecordVerifyIntake_(sheet,plan,receipt,finished,beforeProjection) {
  if (!['create_boarding','update_boarding_dates','confirm_potential','update_potential'].includes(plan.action)) return;
  var row = findStayRowByIdV11225_(sheet,plan.stayId);
  if (row < 2) throw Error('The original booking is missing.');
  var current = auditBookingSnapshotFromSheetRow_(sheet,row);
  var datesMatch = normalizeDateValue_(current.startDate) === plan.dates[0] && normalizeDateValue_(current.endDate) === plan.dates[1];
  var originalDates = beforeProjection && current.startDate === plan.snapshot.start && current.endDate === plan.snapshot.end;
  if (current.stayId !== plan.stayId || String(current.dogId || '') !== plan.snapshot.dogId || (!datesMatch && !originalDates)) {
    throw Error('The original booking identity or dates changed. Writes remain paused.');
  }
  var expected = plan.snapshot.intakeProof;
  var result = JSON.parse(receipt.responseJson || '{}');
  if (finished && plan.action === 'create_boarding' && result.intake && result.intake.token) {
    expected = intakeSubmissionTokenHash_(result.intake.token);
  }
  var name = PropertiesService.getScriptProperties().getProperty('INTAKE_SHEET_NAME') || 'Dog_Intake_Records';
  var intake = sheet.getParent().getSheetByName(name.trim());
  if (!expected && (!intake || !intake.getLastRow()) && !(finished && plan.action === 'create_boarding')) return;
  var prior = !finished && result.recoveryPlan && result.recoveryPlan.before;
  var actual = guestPgCheckLinks_(sheet,current,prior);
  if ((expected !== undefined && expected !== actual) || (finished && plan.action === 'create_boarding' && !actual)) {
    throw Error('The original intake link did not verify. Writes remain paused.');
  }
}

function bookingRecordReceiptPlan_(id) {
  var receipts = stayMutationReceiptSheetV11225_();
  var receipt = bookingPgReadReceipt_(receipts,id);
  if (!receipt) throw new Error('The original booking receipt is missing. Writes remain paused.');
  var store = bookingPgStore_(receipt.action);
  if (store.mode !== 'postgres' || (receipt.state === 'pending' && bookingPgEpochForReceipt_(receipt) !== store.epoch)) {
    throw new Error('The pending booking receipt belongs to a different checkpoint.');
  }
  var plan = bookingPgRead_(store,receipt.id)[0];
  if (!plan || plan.action !== receipt.action || plan.stayId !== receipt.stayId || plan.digest !== receipt.digest) {
    throw new Error('The original booking receipt could not be verified.');
  }
  return {receipts:receipts,receipt:receipt,plan:plan};
}

function bookingRecordFinishReceipt_(props) {
  var key = BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING', id = props.getProperty(key);
  if (!id) return;
  var original = bookingRecordReceiptPlan_(id);
  var receipts = original.receipts, receipt = original.receipt, plan = original.plan, sheet = getTargetSheet_();
  bookingRecordCompare_(bookingRecordsStore_(),bookingRecordTables_());
  bookingRecordVerifyIntake_(sheet,plan,receipt,false);
  if (receipt.state === 'pending') {
    bookingRecordFinishingReceipt_ = true;
    try {
      if (meetPgAction_(receipt.action)) finishMeetPgWrite_(sheet,receipts,receipt,plan);
      else if (receipt.action === 'create_boarding' || receipt.action === 'create_potential') {
        recoverCreatedStayMutationV11225_(receipts,receipt,sheet);
      } else recoverStayMutationV11225_(receipts,receipt,sheet);
    } finally {
      bookingRecordFinishingReceipt_ = false;
    }
    SpreadsheetApp.flush();
    receipt = bookingPgReadReceipt_(receipts,id);
  }
  bookingRecordVerifyIntake_(sheet,plan,receipt,true);
  if (!bookingPgVerifyReceipt_(receipt,plan)) throw new Error('The recovered booking receipt did not verify.');
  bookingRecordCompare_(bookingRecordsStore_(),bookingRecordTables_());
  props.deleteProperty(key);
  return id;
}

function bookingRecordResumeBeforeMutation_(id) {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') &&
      !props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING')) return;
  var recoveredId = bookingRecordRecoverPending_(props,bookingRecordsStore_());
  recoveredId = bookingRecordFinishReceipt_(props) || recoveredId;
  if (!id || recoveredId !== id) {
    throw new Error('The previous save was verified. Refresh before applying a different edit.');
  }
  return true;
}

function recoverLiveBookingRecordsPostgres(scheduled) {
  return bookingPgOwnerLock_(function(props) {
    var store = bookingRecordsStore_();
    if (!store || store.mode !== 'postgres') throw new Error('PostgreSQL booking records are inactive.');
    var recovery = bookingRecordRecoverPending_(props,store,scheduled === true);
    var receipt = bookingRecordFinishReceipt_(props);
    var tables = bookingRecordTables_(), verified = bookingRecordCompare_(store,tables);
    var operation = typeof finishCommittedStayOperation_ === 'function' && finishCommittedStayOperation_(props,store,tables);
    return {mode:store.mode,recovered:recovery !== null || !!receipt || !!operation,
      verified:verified,operation:operation || null};
  });
}

// All writers use the same lock as the existing booking receipts. A failure
// between commit and projection leaves a durable fence and a replayable plan.
function bookingRecordWrite_(kind,sheet,row,changes,fromForm,mutationId) {
  var store = bookingRecordsStore_();
  if (!store) {
    if (changes === null) return sheet.deleteRow(row);
    if (!row) return sheet.appendRow(changes);
    if (Array.isArray(changes)) return sheet.getRange(row,1,1,changes.length).setValues([changes]);
    Object.keys(changes).forEach(function(col){sheet.getRange(row,col).setValue(changes[col]);});
    return;
  }
  if (!carePgLockHeld_ && !(typeof WAFFLE_V11225_RECEIPT_LOCK_HELD_ !== 'undefined' && WAFFLE_V11225_RECEIPT_LOCK_HELD_) &&
      !(typeof WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_ !== 'undefined' && WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_)) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) throw new Error('Another booking update is in progress.');
    carePgLockHeld_ = true;
    try {return bookingRecordWrite_(kind,sheet,row,changes,fromForm,mutationId);}
    finally {carePgLockHeld_ = false;lock.releaseLock();}
  }
  var props = PropertiesService.getScriptProperties(), pendingKey = BOOKING_RECORDS_KEY_+'_PENDING';
  if (props.getProperty('PALZ_STAY_OPERATIONS_OUTAGE')) throw Error('Reconcile offline operations before changing bookings.');
  if (store.mode !== 'postgres') throw new Error('Booking records are paused for verification.');
  if (!bookingRecordFinishingReceipt_ && props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING')) {
    throw new Error('Booking records are paused until the original receipt verifies.');
  }
  // A caller at this level may already have read a stale row. Recover the
  // checkpoint, but require a fresh read before preparing another operation.
  if (props.getProperty(pendingKey)) {
    bookingRecordRecoverPending_(props,store);
    throw new Error('The previous save was verified. Refresh before applying a different edit.');
  }
  bookingRecordCheckTarget_(store,kind,sheet);
  var prior = bookingRecordLatest_(store,kind)[kind], grid = prior.grid;
  var current = bookingRecordGrid_(sheet);
  var canDelta = JSON.stringify(grid) === JSON.stringify(current);
  // Sheets can add an empty optional column or receive one form response.
  var width = grid[0].length;
  if (current[0].length > width && current.slice(1).every(function(line){
    return line.slice(width).every(function(cell){return cell === '';});
  })) {
    grid[0] = grid[0].concat(current[0].slice(width));
    grid.slice(1).forEach(function(line){while (line.length < grid[0].length) line.push('');});
  }
  if (fromForm && kind === 'bookings' && row === grid.length+1 && current.length === row) {
    grid.push(current[row-1].slice());
  }
  if (JSON.stringify(grid) !== JSON.stringify(current)) throw new Error('The worksheet differs from PostgreSQL. Refresh before editing.');
  var type = changes === null ? 'delete' : !row ? 'append' : 'edit';
  row = row || grid.length+1;
  if (row < 2 || row > grid.length+1 || (type === 'delete' && row > grid.length)) throw new Error('Invalid booking row.');
  if (row === grid.length+1) type = 'append';
  if (type === 'delete') grid.splice(row-1,1);
  else {
    var values = type === 'append' ? Array(grid[0].length).fill('') : grid[row-1].slice();
    if (Array.isArray(changes)) changes.forEach(function(value,index){values[index]=value;});
    else Object.keys(changes).forEach(function(col){values[Number(col)-1]=changes[col];});
    grid[row-1] = values.map(function(value,index) {
      var previous = type === 'edit' && grid[row-1][index];
      if (previous && previous.formula) {
        if (value !== previous && value !== previous.formula &&
            JSON.stringify(carePgCells_([value])[0]) !== JSON.stringify(previous.calculated)) {
          throw new Error('A booking update would overwrite a formula.');
        }
        return previous;
      }
      if (value && value.date !== undefined) return value;
      if ((kind === 'bookings' && (index === 3 || index === 4)) ||
          (kind === 'operations' && bookingOperationDateColumn_(grid[0][index]))) {
        value = bookingRecordDateCell_(value,previous,store.timezone);
        if (value && value.date !== undefined) return value;
      }
      return carePgCells_([value])[0];
    });
  }
  bookingRecordValidate_(kind,grid);
  if (JSON.stringify(grid) === JSON.stringify(current)) return;
  var proofState = bookingRecordSeedProofs_(props,store);
  var care = carePgSettings_('records');
  if (care.mode === 'postgres') bookingRecordSeedProofs_(props,store,care);
  var plan = bookingRecordCommit_(store,kind,grid,{type:type,row:row,
    before:canonicalStayMutationPayloadV11225_(current),prior:prior.id,mutationId:String(mutationId || '')},props,
    canDelta ? (prior.depth || 0)+1 : 0);
  bookingRecordProject_(sheet,plan);
  var verified = {};
  verified[kind] = grid;
  bookingRecordPublishProofs_(props,BOOKING_RECORDS_KEY_,proofState,verified);
  props.deleteProperty(pendingKey);
}

function bookingRecordCompare_(store,tables) {
  var latest = bookingRecordLatest_(store), grids = {};
  Object.keys(tables).forEach(function(kind){
    bookingRecordCheckTarget_(store,kind,tables[kind]);
    grids[kind] = latest[kind].grid;
  });
  var proof = bookingRecordProof_(bookingRecordSource_(tables));
  if (JSON.stringify(proof) !== JSON.stringify(bookingRecordProof_(grids))) {
    throw new Error('Booking and pet records differ from the Sheets projection.');
  }
  return proof;
}

// Exercise the production fallback without a network call or a write.
function verifyCareSheetsFallback() {
  var owner = String(Session.getEffectiveUser().getEmail() || '');
  if (!owner || Session.getActiveUser().getEmail() !== owner) throw Error('Owner authentication required.');
  var store = bookingRecordsStore_();
  var result = {};
  var props = PropertiesService.getScriptProperties();
  var proof = bookingRecordProofState_(props,BOOKING_RECORDS_KEY_,store.epoch);
  var records = bookingRecordSnapshot_(store,{records:['bookings','operations'],care:[]},true);
  ['bookings','operations'].forEach(function(kind) {
    result[kind] = !proof.hashes[kind] ? 'missing' :
      proof.hashes[kind] === canonicalStayMutationPayloadV11225_(records.grids[kind]) ? 'matched' : 'different';
  });
  var baseline = JSON.stringify([props.getProperty(BOOKING_RECORDS_KEY_),props.getProperty(BOOKING_RECORDS_KEY_+'_REVISION'),
    0,0,todayPostgresVersions_(props)]);
  result.exactRosterProof = props.getProperty(BOOKING_RECORDS_KEY_+'_PROOF_bookings_operations') ===
    canonicalStayMutationPayloadV11225_([baseline,records]);
  ['active','past'].forEach(function(roster) {
    var scope = {records:['bookings','operations'],care:roster === 'past' ? ['care'] : ['care','intake','legacy']};
    var request = {action:'get_guest_roster_postgres',roster:roster};
    try {
      var data = bookingRecordRead_(store,scope,function(){return bookingRecordGuests_(roster);},request,true);
      result[roster] = {source:data.source,count:data.bookings.length};
      if (roster === 'active') {
        var guest = data.bookings.find(function(row){return row.stayId && row.dogId;});
        if (!guest) return;
        var profile = {action:'get_guest_profile',stayKey:guest.stayKey,stayId:guest.stayId,dogId:guest.dogId};
        var detail = bookingRecordRead_(store,{records:['bookings'],care:['care']},function(){
          return {result:'success',record:getGuestProfileDetail_(profile)};
        },profile,true);
        result.profile = {source:detail.source,resolved:detail.record.resolution.status === 'resolved',photo:!!detail.record.dogPhoto};
      }
    } catch (error) {
      var message = String(error.message || '');
      result[roster+'Error'] = /verification|verified|proof/i.test(message) ? 'proof' :
        /pending|awaiting|changed/i.test(message) ? 'pending' : /identity/i.test(message) ? 'identity' :
        /sheet|target|backup/i.test(message) ? 'sheet' : /quota|limit|too many/i.test(message) ? 'quota' : 'reader';
    }
  });
  console.log(JSON.stringify(result));
  return result;
}

function verifyLiveBookingRecordsPostgres() {
  return bookingPgOwnerLock_(function(props) {
    bookingPgPreflight_();
    var store = bookingRecordsStore_(), tables = bookingRecordTables_();
    var result = {mode:store ? store.mode : 'sheets',pending:!!(props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') ||
      props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING')),
      source:store ? bookingRecordCompare_(store,tables) : bookingRecordProof_(bookingRecordSource_(tables))};
    var care = carePgSettings_('records'), careTables = carePgTables_('records');
    if (care.mode !== 'postgres' || props.getProperty(care.key+'_PENDING')) throw new Error('Care records need verification.');
    carePgCheckTables_(care,careTables);
    var saved = carePgProof_(carePgSavedRows_(care,careTables));
    if (JSON.stringify(saved) !== JSON.stringify(carePgProof_(carePgSnapshot_(careTables)))) throw new Error('Care projection differs.');
    result.care = saved.counts;
    if (store) {
      result.rollbackReady = !result.pending;
      result.readers = bookingRecordVerifyReaders_(store);
      if (store.mode === 'postgres' && [getTodayPostgres_(),getGuestsPostgres_({roster:'active'}),
          getGuestsPostgres_({roster:'past'}),getCalendarPostgres_()].some(function(response){return response.source !== 'postgres';})) {
        throw new Error('A live reader fell back to Sheets.');
      }
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveBookingRecordsPostgres() {
  return bookingPgOwnerLock_(function(props) {
    if (bookingRecordsStore_() || props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') ||
        props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING')) throw new Error('Booking records already active.');
    bookingPgPreflight_();
    var tables = bookingRecordTables_(), grids = bookingRecordSource_(tables), baseline = bookingRecordProof_(grids);
    var store = {mode:'postgres',epoch:Utilities.getUuid(),targets:{},bookId:tables.bookings.getParent().getId(),
      timezone:tables.bookings.getParent().getSpreadsheetTimeZone()};
    Object.keys(tables).forEach(function(kind) {
      store.targets[kind] = {name:tables[kind].getName(),sheetId:tables[kind].getSheetId()};
    });
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(store.targets)]);
    Object.keys(grids).forEach(function(kind){bookingRecordCommit_(store,kind,grids[kind],null);});
    if (JSON.stringify(baseline) !== JSON.stringify(bookingRecordCompare_(store,tables))) throw new Error('Booking records changed during cutover.');
    var readers = bookingRecordVerifyReaders_(store);
    touchWaffleDataVersion_("directory");
    touchWaffleDataVersion_("calendar");
    props.setProperty(BOOKING_RECORDS_KEY_,JSON.stringify(store));
    bookingRecordPublishProofs_(props,BOOKING_RECORDS_KEY_,bookingRecordProofState_(props,BOOKING_RECORDS_KEY_,store.epoch),grids);
    var result = {mode:'postgres',source:baseline,readers:readers,rollbackReady:true};
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveBookingRecordsToSheets() {
  return bookingPgOwnerLock_(function(props) {
    var store = bookingRecordsStore_();
    if (!store) return {mode:'sheets'};
    if (props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING')) throw new Error('Finish the pending booking receipt before rollback.');
    store.mode = 'rollback';
    props.setProperty(BOOKING_RECORDS_KEY_,JSON.stringify(store));
    var tables = bookingRecordTables_(), pendingKey = BOOKING_RECORDS_KEY_+'_PENDING';
    var pending = JSON.parse(props.getProperty(pendingKey) || 'null');
    if (pending) {
      var plan = bookingRecordLatest_(store,pending.kind)[pending.kind];
      bookingRecordCheckTarget_(store,pending.kind,tables[pending.kind]);
      if (plan.id !== pending.prior) {
        if (!plan.operation || plan.operation.prior !== pending.prior) throw new Error('Unexpected pending booking revision.');
        bookingRecordProject_(tables[pending.kind],plan);
      }
    }
    var proof = bookingRecordCompare_(store,tables);
    props.deleteProperty(pendingKey);
    props.deleteProperty(BOOKING_RECORDS_KEY_);
    touchWaffleDataVersion_('directory');
    touchWaffleDataVersion_('calendar');
    return {mode:'sheets',verified:proof};
  });
}

// Read-only data adapter for the existing roster and identity builders. No
// writes, sheet creation or cache refreshes are available inside this view.
function bookingRecordScope_(scope) {
  if (scope && typeof scope === 'object') return scope;
  return {records:['bookings','pets','operations'],care:scope ? ['care','intake','legacy'] : []};
}

// Each head identifies the last committed edit in a requested table. Care
// revisions are per row, so the latest sequence covers changes to any row.
function bookingRecordHeads_(store,scope,care) {
  var rows = bookingRecordQuery_(
    "SELECT DISTINCT ON (split_part(mutation_id,'_',2)) mutation_id FROM palz_booking_writes.revisions "+
    "WHERE (epoch=$1 AND split_part(mutation_id,'_',2)=ANY(string_to_array($2,','))) "+
    "OR (epoch=$3 AND split_part(mutation_id,'_',2)=ANY(string_to_array($4,','))) "+
    "ORDER BY split_part(mutation_id,'_',2),seq DESC",
    [store.epoch,scope.records.join(','),care ? care.epoch : store.epoch,scope.care.join(',')],true);
  var heads = {};
  rows.forEach(function(row) {
    var kind = row.mutation_id.split('_')[1];
    if (!scope.records.concat(scope.care).includes(kind) || heads[kind]) throw Error('Invalid record revision.');
    heads[kind] = row.mutation_id;
  });
  if (scope.records.some(function(kind){return !heads[kind];})) throw Error('Missing booking record revision.');
  return scope.records.concat(scope.care).map(function(kind){return heads[kind] || null;});
}

// Check current grid fingerprints against the local booking context before
// using its identity index. Only matching latest care rows leave PostgreSQL.
function scopedProfileSnapshot_(store,scope,request) {
  if (!request || scope.care.length !== 1 || scope.care[0] !== 'care') return null;
  var history = ['get_dog_history','get_dog_master_profile'].includes(request.action);
  var profile = ['get_guest_profile','get_guest_belongings'].includes(request.action);
  var photos = request.action === 'get_belongings';
  var dog = String(request.dogId || '').trim().toLowerCase();
  var stay = String(request.stayId || '').trim().toLowerCase();
  if (history && !validStayIdV11225_(dog)) return null;
  if (profile && (!request.stayKey || (stay && !validStayIdV11225_(stay)) ||
      (dog && !validStayIdV11225_(dog)))) return null;
  if (photos && (!Array.isArray(request.stayKeys) || !request.stayKeys.length || request.stayKeys.length > 100)) return null;
  if (!history && !profile && !photos) return null;
  var snapshot;
  try { snapshot = bookingRecordSnapshot_(store,{records:scope.records,care:[]},true); }
  catch (_) { return null; } // A missing backup must not prevent a verified PostgreSQL read.
  var heads = bookingRecordQuery_(
    "SELECT DISTINCT ON (split_part(mutation_id,'_',2)) split_part(mutation_id,'_',2) AS kind,"+
    "public.pgp_sym_decrypt(payload,$3)::json->>'fingerprint' AS fingerprint FROM palz_booking_writes.revisions "+
    "WHERE epoch=$1 AND split_part(mutation_id,'_',2)=ANY(string_to_array($2,',')) "+
    "ORDER BY split_part(mutation_id,'_',2),seq DESC",[store.epoch,scope.records.join(',')]);
  if (heads.length !== scope.records.length || !scope.records.every(function(kind){
    return heads.some(function(head){return head.kind === kind &&
      head.fingerprint === canonicalStayMutationPayloadV11225_(snapshot.grids[kind]);});
  })) return null;
  var keys = photos ? request.stayKeys.map(String) : [String(request.stayKey || '').trim()];
  if (history) {
    var rows = snapshot.grids.bookings.map(bookingRecordRestoreCells_);
    var identity = resolveV108DogRows_(rows,{dogId:dog},'viewing history');
    keys = identity.rows.map(function(i){
      return makeGuestStayKey_(String(rows[i][1] || ''),rows[i][3],rows[i][4] || rows[i][3]);
    });
  }
  var care = carePgSettings_('records'), target = care.targets.care;
  if (care.mode !== 'postgres') throw Error('Care records unavailable.');
  var records = bookingRecordQuery_(
    "WITH latest AS (SELECT DISTINCT ON (split_part(mutation_id,'_',3)) mutation_id,"+
    "public.pgp_sym_decrypt(payload,$5)::json AS doc FROM palz_booking_writes.revisions "+
    "WHERE epoch=$1 AND split_part(mutation_id,'_',2)='care' ORDER BY split_part(mutation_id,'_',3),seq DESC) "+
    "SELECT mutation_id,doc::text AS plan FROM latest WHERE doc->'cells'->>1 IN (SELECT jsonb_array_elements_text($2::jsonb)) "+
    "OR ($3<>'' AND lower(doc->'cells'->>34)=$3) OR ($4<>'' AND lower(doc->'cells'->>35)=$4)",
    [care.epoch,JSON.stringify(keys),profile ? stay : '',history ? dog : '']);
  var headers = getBelongingsHeaders_(), grid = [headers], seen = {};
  records.forEach(function(record){
    var plan = JSON.parse(record.plan);
    if (plan.kind !== 'care' || plan.id !== record.mutation_id || !Number.isInteger(plan.row) || plan.row < 2 ||
        seen[plan.row] || !plan.id.startsWith(carePgPrefix_('care',plan.row))) throw Error('Care record identity conflict.');
    seen[plan.row] = true;
    if (!Array.isArray(plan.cells) || (!keys.includes(String(plan.cells[1])) &&
        !(profile && stay && String(plan.cells[34]).toLowerCase() === stay) &&
        !(history && String(plan.cells[35]).toLowerCase() === dog))) throw Error('Unrelated care row.');
    if (plan.cells.length === headers.length+2) grid[0] = headers.concat([CARE_RECORD_STAY_ID_HEADER_,CARE_RECORD_DOG_ID_HEADER_]);
    grid.push(plan.cells);
  });
  if (grid.some(function(row){return row.length !== grid[0].length;})) throw Error('Inconsistent care record layout.');
  snapshot.grids.care = grid;
  snapshot.targets.care = {name:target[1],sheetId:target[2]};
  snapshot.scoped = true;
  return snapshot;
}

function bookingRecordSnapshot_(store,scope,backup,includeHeads) {
  var grids = {}, targets = {}, careHeads = {};
  var latest = backup || !scope.records.length ? null : bookingRecordLatest_(store,scope.records);
  var tables = backup ? bookingRecordTables_() : null;
  scope.records.forEach(function(kind) {
    if (backup) {
      bookingRecordCheckTarget_(store,kind,tables[kind]);
      grids[kind] = bookingRecordGrid_(tables[kind]);
      bookingRecordValidate_(kind,grids[kind]);
    } else grids[kind] = latest[kind].grid;
    targets[kind] = store.targets[kind];
  });
  if (scope.care.length) {
    var care = carePgSettings_('records');
    if (care.mode !== 'postgres') throw new Error('Care records unavailable.');
    var headers = {care:getBelongingsHeaders_(),intake:INTAKE_HEADERS_,legacy:LEGACY_INTAKE_HEADERS_};
    var careTables = backup ? carePgTables_('records') : null;
    scope.care.forEach(function(kind) {
      var target = care.targets[kind];
      targets[kind] = {name:target[1],sheetId:target[2]};
      if (backup) {
        var sheet = careTables[kind].sheet;
        if (!sheet) throw new Error('Missing care backup.');
        carePgCheckTarget_(care,kind,sheet);
        grids[kind] = bookingRecordGrid_(sheet);
      } else grids[kind] = [headers[kind]];
    });
    if (!backup) {
      var records = bookingRecordQuery_(
        "SELECT DISTINCT ON (split_part(mutation_id,'_',2),split_part(mutation_id,'_',3)) "+
        "mutation_id,seq,public.pgp_sym_decrypt(payload,$2) AS plan FROM palz_booking_writes.revisions "+
        "WHERE epoch=$1 AND split_part(mutation_id,'_',2)=ANY(string_to_array($3,',')) "+
        "ORDER BY split_part(mutation_id,'_',2),split_part(mutation_id,'_',3),seq DESC",[care.epoch,scope.care.join(',')]);
      records.forEach(function(record) {
        var plan = JSON.parse(record.plan), grid = grids[plan.kind];
        if (!scope.care.includes(plan.kind) || plan.id !== record.mutation_id || plan.row < 2 || grid[plan.row-1] ||
            plan.id.indexOf(carePgPrefix_(plan.kind,plan.row)) !== 0) throw new Error('Care record identity conflict.');
        if (includeHeads) {
          var seq = Number(record.seq);
          if (!Number.isSafeInteger(seq)) throw Error('Invalid care revision sequence.');
          if (!careHeads[plan.kind] || seq > careHeads[plan.kind].seq) {
            careHeads[plan.kind] = {seq:seq,id:record.mutation_id};
          }
        }
        if (plan.kind === 'care' && plan.cells.length === headers.care.length+2) {
          grid[0] = headers.care.concat([CARE_RECORD_STAY_ID_HEADER_,CARE_RECORD_DOG_ID_HEADER_]);
        }
        grid[plan.row-1] = plan.cells;
      });
      scope.care.forEach(function(kind) {
        var grid = grids[kind];
        for (var i=1;i<grid.length;i++) {
          if (!grid[i] || grid[i].length !== grid[0].length) throw new Error('Missing or incomplete care record.');
        }
      });
    }
  }
  var snapshot = {grids:grids,targets:targets};
  if (includeHeads && latest) {
    snapshot.heads = scope.records.map(function(kind){return latest[kind].id;})
      .concat(scope.care.map(function(kind){return careHeads[kind] ? careHeads[kind].id : null;}));
  }
  return snapshot;
}

function bookingRecordViewFor_(store,includeCare,snapshot) {
  var source = snapshot || bookingRecordSnapshot_(store,bookingRecordScope_(includeCare),false);
  var sheets = {}, byId = {};
  var book = {
    getId:function(){return store.bookId;},
    getSpreadsheetTimeZone:function(){return store.timezone;},
    getSheetByName:function(name){return sheets[name] || null;},
    getSheetById:function(id){return byId[id] || null;}
  };
  function add(name,id,grid) {
    var rows = grid.map(bookingRecordRestoreCells_);
    function range(row,col,height,width) {
      var data = rows.slice(row-1,row-1+(height || 1)).map(function(line) {
        return line.slice(col-1,col-1+(width || 1));
      });
      function display(value) {
        return value instanceof Date ? Utilities.formatDate(value,store.timezone,'yyyy-MM-dd') : String(value == null ? '' : value);
      }
      return {
        getValues:function(){return data;},
        getDisplayValues:function(){return data.map(function(line){return line.map(display);});},
        getValue:function(){return data[0][0];},
        getDisplayValue:function(){return display(data[0][0]);}
      };
    }
    var sheet = {
      getName:function(){return name;},getSheetId:function(){return id;},getParent:function(){return book;},
      getLastRow:function(){return rows.length;},getLastColumn:function(){return rows[0].length;},
      getMaxColumns:function(){return rows[0].length;},getRange:range,
      getDataRange:function(){return range(1,1,rows.length,rows[0].length);}
    };
    sheets[name] = sheet;
    if (id !== null) byId[id] = sheet;
  }
  Object.keys(source.grids).forEach(function(kind) {
    var target = source.targets[kind];
    add(target.name,target.sheetId,source.grids[kind]);
  });
  return book;
}

// Store only hashes. A proof belongs to one storage epoch and committed generation.
// Reads can seed missing proofs, but a verified write publishes its own proof
// before releasing the pending fence, even when no client has read the result.
function bookingRecordProofState_(props,key,epoch) {
  var revision = props.getProperty(key+'_REVISION');
  var raw = props.getProperty(key+'_TABLE_PROOFS');
  var state = raw && JSON.parse(raw);
  if (state && state.epoch === epoch && state.revision === revision) return state;
  return {epoch:epoch,revision:revision,hashes:{}};
}

function bookingRecordPublishProofs_(props,key,state,grids) {
  state.revision = props.getProperty(key+'_REVISION');
  Object.keys(grids).forEach(function(kind) {
    state.hashes[kind] = canonicalStayMutationPayloadV11225_(grids[kind]);
  });
  var proof = JSON.stringify(state);
  if (props.getProperty(key+'_TABLE_PROOFS') !== proof) props.setProperty(key+'_TABLE_PROOFS',proof);
}

function bookingRecordSeedProofs_(props,store,care) {
  var key = care ? care.key : BOOKING_RECORDS_KEY_;
  var state = bookingRecordProofState_(props,key,(care || store).epoch);
  var kinds = care ? ['care','intake','legacy'] : Object.keys(store.targets);
  if (kinds.some(function(kind){return !state.hashes[kind];})) {
    var scope = care ? {records:[],care:kinds} : {records:kinds,care:[]};
    var snapshot = bookingRecordSnapshot_(store,scope,false);
    bookingRecordPublishProofs_(props,key,state,snapshot.grids);
  }
  return state;
}

// Share only verified, identity-scoped reads for the same committed generation.
// A pending read can use the verified Sheets path instead of starting another
// download. Keep the lock out of both the database query and the save path.
function bookingProfileReadSlot_(request, baseline) {
  if (!request || request.verifySavedStatus || !request.dogId) return null;
  var action = request.action;
  var stayProfile = action === 'get_guest_profile' || action === 'get_guest_belongings';
  if (stayProfile ? !request.stayId || !request.stayKey :
      action !== 'get_dog_master_profile' && action !== 'get_dog_history') return null;
  var key = 'PALZ_PROFILE_'+canonicalStayMutationPayloadV11225_([baseline, todayPostgresToday_(),
    action,request.stayKey,request.stayId,request.dogId,request.dogName,request.breed,request.masterKey,request.limit]);
  try {
    var cache = CacheService.getScriptCache(), lock = LockService.getUserLock();
    if (!lock.tryLock(100)) return {pending:true};
    try {
      var value = cache.get(key);
      if (value === 'pending') return {pending:true};
      if (value) {
        var result = JSON.parse(value);
        if (result.result === 'success' && result.source === 'postgres' && result.verified === true &&
            Date.now() - result.capturedAt >= 0 && Date.now() - result.capturedAt < 30000) return {result:result};
      }
      cache.put(key,'pending',30);
      return {key:key,cache:cache};
    } finally { lock.releaseLock(); }
  } catch (_) { return null; }
}

function bookingRecordRead_(store,includeCare,build,request,sheetsOnly) {
  var props = PropertiesService.getScriptProperties(), scope = bookingRecordScope_(includeCare);
  function version() {
    if (props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') || props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING') ||
        (scope.care.length && props.getProperty('PALZ_CARE_RECORDS_STORAGE_PENDING'))) {
      throw new Error('Records are awaiting projection.');
    }
    return JSON.stringify([props.getProperty(BOOKING_RECORDS_KEY_),props.getProperty(BOOKING_RECORDS_KEY_+'_REVISION'),
      scope.care.length && props.getProperty('PALZ_CARE_RECORDS_STORAGE'),
      scope.care.length && props.getProperty('PALZ_CARE_RECORDS_STORAGE_REVISION'),todayPostgresVersions_(props),
      props.getProperty('PALZ_STAY_OPERATIONS_OUTAGE') || null,
      scope.care.length && props.getProperty('PALZ_CARE_MEDIA_OUTAGE') || null]);
  }
  var baseline = version(), previous = bookingRecordView_, backup = false;
  var outage = props.getProperty('PALZ_STAY_OPERATIONS_OUTAGE') && stayOpOutageState_(props);
  if (outage && (outage.pending || outage.revision !== props.getProperty(BOOKING_RECORDS_KEY_+'_REVISION'))) {
    throw Error('An offline operation is awaiting verification.');
  }
  var records = bookingRecordProofState_(props,BOOKING_RECORDS_KEY_,store.epoch);
  var care = scope.care.length ? carePgSettings_('records') : null;
  var details = care && bookingRecordProofState_(props,care.key,care.epoch);
  var media = care && JSON.parse(props.getProperty('PALZ_CARE_MEDIA_OUTAGE') || 'null');
  if (media) {
    if (media.pending || media.epoch !== care.epoch || media.revision !== details.revision ||
        !media.base || (media.base !== details.hashes.care && !(media.publishing && media.hash === details.hashes.care))) {
      throw Error('Offline Care is awaiting verification.');
    }
    details.hashes.care = media.hash;
  }
  var today = request && request.action === 'get_today_postgres';
  // The operations reader resolves identities against both booking and operation rows.
  var operations = request && request.action === 'get_stay_operations';
  var variant = operations && waffleReadVariant_(request.action,request);
  var conditional = today || operations || (request && ['get_calendar_postgres','get_guest_roster_postgres'].includes(request.action));
  var day = conditional && todayPostgresToday_();
  var known = conditional && (today ? request.knownTodayVersion : request.knownRecordVersion);
  if (operations) known = request.knownVariant === variant && request.knownVersion === request.knownResponseTag
    ? request.knownVersion : null;
  var field = today ? 'todayVersion' : operations ? 'version' : 'recordVersion';
  function recordVersion(heads) {
    // The full baseline still fences concurrent writes. For other views only
    // requested heads invalidate a cached payload, not unrelated table edits.
    var generation = today ? baseline : [store.epoch,care && care.epoch];
    return canonicalStayMutationPayloadV11225_([request.action,variant || request.roster || '',day,generation,heads]).replace(/=+$/,'');
  }
  var snapshot;
  // A repeated failed read can hold the UI for longer than its timeout.
  // Use the same verified backup path as a transport failure during cooldown.
  var paused = (typeof neonPauseActive_ === 'function' && neonPauseActive_()) ||
    (typeof neonReadCooldown_ === 'function' && neonReadCooldown_());
  var slot = !outage && !media && !paused && !sheetsOnly && bookingProfileReadSlot_(request,baseline);
  if (slot && slot.result) {
    if (version() !== baseline) throw Error('Records changed during the read.');
    return slot.result;
  }
  if (outage || media || paused || sheetsOnly === true || (slot && slot.pending)) {
    snapshot = bookingRecordSnapshot_(store,scope,true);
    backup = true;
  } else try {
    if (typeof known === 'string' && /^[A-Za-z0-9_-]{43}$/.test(known)) {
      var marker = recordVersion(bookingRecordHeads_(store,scope,care));
      if (baseline !== version() || day !== todayPostgresToday_()) throw Error('Records changed during verification.');
      if (marker === known) {
        var unchanged = {result:'success',source:'postgres',verified:true,unchanged:true,capturedAt:Date.now()};
        unchanged[field] = marker;
        if (operations) {
          unchanged.action = request.action;
          unchanged.variant = variant;
          unchanged.responseTag = marker;
          unchanged.serverCacheState = 'unchanged';
        }
        if (typeof neonTransferView_ === 'function') neonTransferView_(marker,true);
        return unchanged;
      }
    }
    snapshot = scopedProfileSnapshot_(store,scope,request) || bookingRecordSnapshot_(store,scope,false,conditional);
  }
  catch (error) {
    // Only the exact generation verified against PostgreSQL is eligible.
    if (!error.backupEligible) throw error;
    snapshot = bookingRecordSnapshot_(store,scope,true);
    backup = true;
  }
  var recordGrids = {}, careGrids = {};
  if (outage) {records.hashes.bookings = outage.bookings; records.hashes.operations = outage.operations;}
  var legacyVerified = false;
  if (backup) {
    // Older deployments sealed the entire requested snapshot, including its
    // targets and version. Accept only an exact match for that same scope.
    var legacyKey = BOOKING_RECORDS_KEY_+'_PROOF_'+scope.records.concat(scope.care).join('_');
    var legacyProof = props.getProperty(legacyKey);
    legacyVerified = !!legacyProof && legacyProof === canonicalStayMutationPayloadV11225_([JSON.stringify(JSON.parse(baseline).slice(0,5)),snapshot]);
  }
  var limited = false;
  Object.keys(snapshot.grids).forEach(function(kind) {
    var isCare = scope.care.includes(kind);
    var state = isCare ? details : records;
    var grid = snapshot.grids[kind];
    if (media && kind === 'care' && media.hash !== canonicalStayMutationPayloadV11225_(grid)) {
      throw Error('Offline Care backup changed.');
    }
    if (backup && !(legacyVerified && !state.hashes[kind]) &&
        state.hashes[kind] !== canonicalStayMutationPayloadV11225_(grid)) {
      // An independently verified booking can still open when a care proof
      // is missing. Never replace a mismatched current proof with an older one.
      var missingCareProof = isCare && !state.hashes[kind] && !legacyProof;
      var verifiedRoster = isCare && request && request.action === 'get_guest_roster_postgres';
      if (!request || !scope.care.length || (!legacyProof && !outage && !missingCareProof && !verifiedRoster && request.action !== 'get_dog_history')) {
        throw new Error('The Sheets backup could not be verified.');
      }
      limited = true;
    }
    (isCare ? careGrids : recordGrids)[kind] = grid;
  });
  if (limited) {
    var partial = bookingRecordLimitedRead_(store,scope,snapshot,props,baseline,request);
    if (baseline !== version()) throw new Error('Records changed during the read.');
    return partial;
  }
  try {
    bookingRecordView_ = bookingRecordViewFor_(store,scope,snapshot);
    var result = build();
    if (baseline !== version()) throw new Error('Records changed during the read.');
    // Never let a slow reader replace a newer save's proof. Once seeded,
    // only the writer advances the hashes for a committed generation.
    var missingProof = Object.keys(snapshot.grids).some(function(kind) {
      return !(scope.care.includes(kind) ? details : records).hashes[kind];
    });
    if (!backup && !snapshot.scoped && missingProof) {
      var lock = LockService.getScriptLock();
      if (lock.tryLock(1)) {
        try {
          if (baseline !== version()) throw new Error('Records changed during the read.');
          bookingRecordPublishProofs_(props,BOOKING_RECORDS_KEY_,records,recordGrids);
          if (care) bookingRecordPublishProofs_(props,care.key,details,careGrids);
        } finally {lock.releaseLock();}
      }
    }
    if (result && result.result === 'success') {
      if (conditional && !backup && day === todayPostgresToday_() && (!today || result.payload && result.payload.day === day)) {
        result[field] = recordVersion(snapshot.heads);
        if (operations) {
          result.variant = variant;
          result.responseTag = result.version;
        }
        if (typeof neonTransferView_ === 'function') neonTransferView_(result[field],false);
      }
      result.source = backup ? 'sheets' : 'postgres';
      result.verified = true;
      result.capturedAt = Date.now();
      if (media && result.record && result.record.identity) {
        result.record.mediaSync = careMediaStatus_(result.record.identity,JSON.stringify(media));
      }
      if (slot && slot.key && !backup && version() === baseline) {
        try { slot.cache.put(slot.key,JSON.stringify(result),30); }
        catch (_) { /* Oversized profiles still return normally. */ }
      }
    }
    return result;
  } finally {bookingRecordView_ = previous;}
}

function bookingRecordUnavailable_() {
  return {result:'error',source:'unavailable',verified:false,message:'Unable to verify the latest records. Refresh to retry.'};
}

function bookingRecordToday_() {
  var sheet = getTargetSheet_(), rows = sheet.getDataRange().getValues();
  var operations = readStayOperations_(null,{sheet:sheet,rows:rows});
  return {result:'success',source:'postgres',payload:projectPostgresToday_(rows,operations,todayPostgresToday_(),Date.now())};
}

function bookingRecordGuests_(roster) {
  var payload = roster === 'past' ? getPastGuestDirectoryPayload_({rosterOnly:true}) : getGuestDirectoryPayload_(true);
  return Object.assign({},payload,{result:'success',source:'postgres',capturedAt:Date.now()});
}

function bookingRecordCalendar_() {
  var rows = getTargetSheet_().getDataRange().getDisplayValues();
  var csv = rows.map(function(row) {
    return row.map(function(value){return '"'+value.replace(/"/g,'""')+'"';}).join(',');
  }).join('\r\n');
  return {result:'success',source:'postgres',capturedAt:Date.now(),csv:csv,potentialStays:readPotentialStayRecords_()};
}

function bookingRecordVerifyReaders_(store) {
  var props = PropertiesService.getScriptProperties();
  ['TODAY','GUESTS','CALENDAR'].forEach(function(name) {
    if (props.getProperty('PALZ_'+name+'_POSTGRES_ENABLED') !== 'true') throw new Error(name+' reader is disabled.');
  });
  return bookingRecordRead_(store,true,function() {
    var today = bookingRecordToday_(), active = bookingRecordGuests_('active'), past = bookingRecordGuests_('past');
    var calendar = bookingRecordCalendar_();
    if (!today.payload.bookings || !active.bookings || !past.bookings || !calendar.csv || !calendar.potentialStays) throw new Error('A record reader failed.');
    return {today:today.payload.bookings.length,active:active.bookings.length,past:past.bookings.length,
      potential:calendar.potentialStays.length,calendarRows:getTargetSheet_().getLastRow()-1};
  });
}

function bookingRecordRoute_(data,build) {
  var action = data.action;
  var roster = ['get_guest_directory','get_past_guest_directory'].includes(action);
  var details = ['get_guest_profile','get_guest_belongings','get_dog_history','get_dog_master_profile',
    'get_belongings','get_intake_statuses','get_legacy_intake_statuses','get_returning_guest_prefill'];
  if (action === 'get_notification_centre' && data.badgeOnly === true) return build();
  if ((!roster && !details.includes(action) && !['get_stay_operations','list_dog_identities','get_potential_stays','get_notification_centre'].includes(action)) ||
      data.verifySavedStatus === true) return build();
  var scope = {records:['bookings'],care:[]};
  if (roster || ['get_stay_operations','get_dog_history','get_notification_centre'].includes(action)) scope.records.push('operations');
  if (roster || (details.includes(action) && action !== 'get_returning_guest_prefill')) scope.care.push('care');
  var fullRoster = roster && !(action === 'get_past_guest_directory' && data.rosterOnly === true);
  if (fullRoster || action === 'get_intake_statuses') scope.care.push('intake');
  if (fullRoster || action === 'get_legacy_intake_statuses') scope.care.push('legacy');
  if (action === 'get_dog_master_profile') scope.records.push('pets');
  try {
    var store = bookingRecordsStore_();
    if (!store) return build();
    if (store.mode !== 'postgres') return bookingRecordUnavailable_();
    return bookingRecordRead_(store,scope,build,data);
  } catch (_) {
    var unavailable = bookingRecordUnavailable_();
    var raw = PropertiesService.getScriptProperties().getProperty('PALZ_CARE_MEDIA_OUTAGE');
    if (raw && action === 'get_guest_profile' && data.stayId && data.dogId && careMediaStatus_(data,raw)) {
      unavailable.mediaSync = 'review';
    }
    return unavailable;
  }
}
// A legacy installation may have a verified booking snapshot but no current
// care proof. Keep the booking-only view usable, quarantine care answers and
// expose only portraits matched to a unique stay in that verified snapshot.
function bookingRecordLimitedRead_(store,scope,snapshot,props,version,request) {
  var roster = request.action === 'get_guest_roster_postgres' && request.roster;
  var profile = request.action === 'get_guest_profile';
  var history = request.action === 'get_dog_history' && String(request.dogId || '').trim();
  var photos = request.action === 'get_belongings';
  if (!roster && !profile && !photos && !history) throw Error('Care verification required.');
  var outage = props.getProperty('PALZ_STAY_OPERATIONS_OUTAGE') && stayOpOutageState_(props);
  var bookingProof = bookingRecordProofState_(props,BOOKING_RECORDS_KEY_,store.epoch);
  var currentProof = scope.records.every(function(kind) {
    return bookingProof.hashes[kind] === canonicalStayMutationPayloadV11225_(snapshot.grids[kind]);
  });
  // A missing per-table proof can use the exact same-generation, booking-only
  // seal. A conflicting hash must never be bypassed by a legacy seal.
  if (!outage && !currentProof && scope.records.some(function(kind) {
    return bookingProof.hashes[kind] && bookingProof.hashes[kind] !== canonicalStayMutationPayloadV11225_(snapshot.grids[kind]);
  })) throw Error('Care verification required.');
  var records = {grids:{},targets:{}};
  scope.records.forEach(function(kind) {
    records.grids[kind] = snapshot.grids[kind];
    records.targets[kind] = snapshot.targets[kind];
  });
  var key = BOOKING_RECORDS_KEY_+'_PROOF_'+scope.records.join('_');
  var versionParts = JSON.parse(version);
  versionParts[2] = versionParts[3] = 0;
  versionParts.length = 5;
  if (outage ? scope.records.some(function(kind){return outage[kind] !== canonicalStayMutationPayloadV11225_(records.grids[kind]);}) :
      !currentProof && props.getProperty(key) !== canonicalStayMutationPayloadV11225_([JSON.stringify(versionParts),records])) {
    throw Error('The booking backup could not be verified.');
  }
  var care = snapshot.grids.care;
  var headers = getBelongingsHeaders_();
  if (JSON.stringify(care[0].slice(0,headers.length)) !== JSON.stringify(headers) ||
      care.some(function(row){return row.some(function(cell){return cell && cell.formula;});})) {
    throw Error('Invalid profile photo sheet.');
  }
  if (!roster) {
    var backup = carePgTables_('records').care.sheet;
    if (JSON.stringify(bookingRecordGrid_(backup)) !== JSON.stringify(care)) throw Error('Care changed during the read.');
  }
  var previous = bookingRecordView_;
  try {
    bookingRecordView_ = bookingRecordViewFor_(store,scope,snapshot);
    bookingRecordView_.limitedCare = true;
    var result;
    if (roster) {
      result = bookingRecordGuests_(roster);
    } else if (history) {
      var stays = getV108DogHistory_({dogId:history});
      if (stays.dogId !== history || !stays.stayCount) throw Error('History identity could not be verified.');
      result = {action:request.action,history:stays};
    } else if (profile) {
      var item = getGuestProfileDetail_(request);
      if (!item.identity || !item.identity.stayId || !item.identity.dogId ||
          item.resolution.status === 'unresolved') throw Error('Profile identity could not be verified.');
      result = {record:{identity:item.identity,stayKey:item.stayKey,requestSource:item.requestSource,
        resolution:item.resolution,dogPhoto:item.dogPhoto || null,dogPhotoGallery:[],
        intakeAttributes:{},intakeAttributesSource:'',stayPhotos:[],limitedCare:true}};
    } else {
      if (!Array.isArray(request.stayKeys) || !request.stayKeys.length) throw Error('Stay keys required.');
      var rows = getTargetSheet_().getDataRange().getValues();
      var summaries = readBelongingsSummaryRecords_(getBelongingsSheetReadOnly_(),request.stayKeys,rows);
      result = {records:summaries.filter(function(item){return item.identity.stayId && item.identity.dogId;})
        .map(function(item){return {stayKey:item.stayKey,stayId:item.identity.stayId,dogId:item.identity.dogId,
          dogPhoto:item.dogPhoto || null};})};
    }
    return Object.assign(result,{result:'success',source:'sheets-review',verified:false,
      bookingVerified:true,careVerified:false,capturedAt:Date.now()});
  } finally {bookingRecordView_ = previous;}
}
