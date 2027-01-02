var BOOKING_PG_STORAGE_ = 'PALZ_BOOKING_WRITES_STORAGE';
var POTENTIAL_PG_STORAGE_ = 'PALZ_POTENTIAL_CONFIRMATION_STORAGE';

var POTENTIAL_LIFECYCLE_STORAGE_ = 'PALZ_POTENTIAL_LIFECYCLE_STORAGE';

function potentialLifecycleAction_(action) {
  return ['create_potential','update_potential','delete_potential'].includes(action);
}

var MEET_PG_STORAGE_ = 'PALZ_MEET_GREET_STORAGE';

function meetPgAction_(action) {
  return ['create','update','delete','update_meet_greet_schedule'].includes(action);
}

function masterPgAction_(action) {
  return ['save_dog_master_profile','link_stay_to_dog','link_returning_potential'].includes(action);
}

function bookingPgAction_(action) {
  if (action === 'delete_confirmed_stay') return true;
  if (action === 'save_dog_host_again') return true;
  return masterPgAction_(action) || action === 'update_guest_detail' || action === 'mark_meet_greet_done' || meetPgAction_(action) || potentialLifecycleAction_(action) || action === 'create_boarding' || action === 'update_boarding_dates' || action === 'confirm_potential';
}

function bookingPgProperty_(action) {
  if (action === 'delete_confirmed_stay') return 'PALZ_CONFIRMED_REMOVAL_STORAGE';
  if (action === 'save_dog_host_again') return 'PALZ_HOST_PREF_STORAGE';
  if (masterPgAction_(action)) return 'PALZ_MASTER_PETS_STORAGE';
  if (action === 'update_guest_detail') return 'PALZ_GUEST_DETAIL_STORAGE';
  if (action === 'mark_meet_greet_done') return MEET_DONE_STORAGE_;
  if (meetPgAction_(action)) return MEET_PG_STORAGE_;
  if (potentialLifecycleAction_(action)) return POTENTIAL_LIFECYCLE_STORAGE_;
  return action === 'confirm_potential' ? POTENTIAL_PG_STORAGE_ : BOOKING_PG_STORAGE_;
}

function bookingPgStore_(action) {
  var property = bookingPgProperty_(action);
  var value = PropertiesService.getScriptProperties().getProperty(property);
  if (!value) return {mode:'sheets'};
  var store = JSON.parse(value);
  if (!['postgres','rollback'].includes(store.mode) || !validStayIdV11225_(store.epoch)) {
    throw new Error('Booking storage settings need review.');
  }
  store.property = property;
  return store;
}

function bookingPgQuery_(sql, params, metadataOnly) {
  var properties = PropertiesService.getScriptProperties();
  var password = properties.getProperty('PALZ_BOOKING_WRITES_PASSWORD') || '';
  var key = properties.getProperty('PALZ_BOOKING_WRITES_KEY') || '';
  if (!/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key)) throw new Error('Booking PostgreSQL is not configured.');
  try { return waffleNeonQuery_('palz_booking_writes_app',password,sql,metadataOnly ? params : params.concat([key])); }
  catch (cause) {
    var error = new Error('Booking PostgreSQL is unavailable. Refresh before retrying the same booking.');
    error.outage = cause.outage === true;
    throw error;
  }
}

function bookingPgSheetIdentity_(sheet) {
  return {bookId:sheet.getParent().getId(),sheetId:sheet.getSheetId()};
}

function bookingPgHeader_(sheet) {
  return sheet.getRange(1,1,1,sheet.getLastColumn()).getValues()[0];
}

function bookingPgRead_(store,mutationId) {
  return bookingPgQuery_('SELECT mutation_id,stay_id,public.pgp_sym_decrypt(payload,$3) AS plan ' +
    'FROM palz_booking_writes.revisions WHERE epoch=$1 AND ($2::text IS NULL OR mutation_id=$2) ORDER BY seq',
    [store.epoch,mutationId || null]).map(function(record) {
      var plan = JSON.parse(record.plan);
      if (plan.id !== record.mutation_id || plan.stayId !== record.stay_id || !bookingPgAction_(plan.action) ||
          store.property !== bookingPgProperty_(plan.action)) {
        throw new Error('A PostgreSQL booking revision has conflicting identity.');
      }
      return plan;
    });
}

function bookingPgReadReceipt_(sheet, id) {
  return getStayMutationReceiptV11225_(sheet,findStayMutationReceiptV11225_(sheet,id));
}

function bookingPgEpochForReceipt_(receipt) {
  return (JSON.parse(receipt.responseJson || '{}').recoveryPlan || {}).bookingPgEpoch || '';
}

function bookingPgRecord_(store, sheet, action, stayId, id, dates, snapshot) {
  var receipt = bookingPgReadReceipt_(stayMutationReceiptSheetV11225_(),id);
  if (!receipt || receipt.state !== 'pending' || receipt.action !== action || receipt.stayId !== stayId ||
      bookingPgEpochForReceipt_(receipt) !== store.epoch) throw new Error('A current booking receipt is required. Refresh and retry.');
  var plan = {id:id,stayId:stayId,action:action,digest:receipt.digest,target:bookingPgSheetIdentity_(sheet),
    header:bookingPgHeader_(sheet),dates:dates,snapshot:snapshot};
  return bookingPgInsert_(store,plan);
}

function bookingPgInsert_(store,plan) {
  var id = plan.id, stayId = plan.stayId;
  var saved = bookingPgQuery_('INSERT INTO palz_booking_writes.revisions(epoch,mutation_id,stay_id,payload) ' +
    "VALUES ($1,$2,$3,public.pgp_sym_encrypt($4,$5,'cipher-algo=aes256')) RETURNING mutation_id",
    [store.epoch,id,stayId,JSON.stringify(plan)]);
  if (saved.length !== 1 || saved[0].mutation_id !== id) throw new Error('PostgreSQL booking revision did not verify.');
  return plan;
}

function bookingPgRetryBeforeCommit_(store,receipt,bookingSheet) {
  if (!store.epoch || bookingPgEpochForReceipt_(receipt) !== store.epoch || bookingPgRead_(store,receipt.id).length) return false;
  var row = findStayRowByIdV11225_(bookingSheet,receipt.stayId);
  if (receipt.action === 'create_boarding' || receipt.action === 'create_potential') return row < 2;
  if (row < 2) return false;
  if (receipt.action === 'delete_confirmed_stay') {
    return confirmedRemovalSnapshot_(bookingSheet,row).target === JSON.parse(receipt.responseJson).recoveryPlan.target;
  }
  var before = JSON.parse(receipt.responseJson).recoveryPlan.before;
  var now = auditBookingSnapshotFromSheetRow_(bookingSheet,row);
  var fields = ['startDate','endDate','dogName','dogId','bookingType'];
  if (receipt.action === 'update_guest_detail' || receipt.action === 'confirm_potential' || potentialLifecycleAction_(receipt.action)) fields = fields.concat(['breed','ownerName','phone','notes']);
  return fields.every(function(key) {
    return String(before[key] || '') === String(now[key] || '');
  });
}

function bookingPgAssertTarget_(sheet,plan) {
  if (JSON.stringify(bookingPgSheetIdentity_(sheet)) !== JSON.stringify(plan.target) ||
      JSON.stringify(bookingPgHeader_(sheet)) !== JSON.stringify(plan.header)) {
    throw new Error('The booking worksheet layout changed. No pending booking was projected.');
  }
}

function bookingPgProject_(sheet,plan,beforeDateEdit) {
  bookingPgAssertTarget_(sheet,plan);
  var row = findStayRowByIdV11225_(sheet,plan.stayId);
  var cols = stableStayHeadersV11225_(sheet,false);
  if (plan.action === 'delete_confirmed_stay') return projectConfirmedRemoval_(sheet,plan,row);
  if (meetPgAction_(plan.action) || potentialLifecycleAction_(plan.action)) return projectBookingLifecycle_(sheet,plan,row,cols);
  if (plan.action === 'confirm_potential') return bookingPgProjectConfirmation_(sheet,plan,row,cols);
  var value = row >= 2 ? sheet.getRange(row,1,1,cols.width).getValues()[0] : null;
  var marker = value ? String(value[cols.mutationId-1] || '') : '';
  if (marker !== plan.id) {
    if (plan.action === 'create_boarding') {
      if (value) throw new Error('A different record already uses the reserved Stay ID.');
      var created = plan.snapshot.cells.slice();
      created[0] = new Date(created[0]);
      row = appendStableStayRowV11225_(sheet,created,plan.stayId,plan.id).row;
    } else {
      var prior = plan.snapshot;
      if (!value || marker !== prior.marker || String(value[1] || '') !== prior.dogName ||
          String(value[11] || '') !== prior.type || normalizeDateValue_(value[3]) !== prior.start ||
          normalizeDateValue_(value[4] || value[3]) !== prior.end ||
          v108DogIdentityAt_(sheet.getDataRange().getValues(),row-1).dogId !== prior.dogId) {
        throw new Error('Booking dates or identity changed before projection. The competing record was kept.');
      }
      if (beforeDateEdit) beforeDateEdit(row);
      updateStableStayRowV11225_(sheet,row,{4:plan.dates[0],5:plan.dates[1]},plan.id);
    }
    SpreadsheetApp.flush();
  }
  var result = sheet.getRange(row,1,1,cols.width).getValues()[0];
  var createChanged = plan.action === 'create_boarding' && [1,2,5,6,9,11].some(function(index) {
    return String(result[index] || '') !== String(plan.snapshot.cells[index] || '');
  });
  if (createChanged || String(result[cols.mutationId-1] || '') !== plan.id ||
      normalizeDateValue_(result[3]) !== plan.dates[0] || normalizeDateValue_(result[4] || result[3]) !== plan.dates[1] ||
      v108DogIdentityAt_(sheet.getDataRange().getValues(),row-1).dogId !== plan.snapshot.dogId) {
    throw new Error('The Sheets booking projection did not verify.');
  }
  return {row:row,stayId:plan.stayId};
}

function bookingPgConfirmationCells_(row) {
  return [1,2,3,4,5,6,9,11].map(function(index) {
    if (index === 3 || index === 4) return normalizeDateValue_(row[index] || row[3]);
    return String(row[index] || '');
  });
}

function bookingPgProjectConfirmation_(sheet,plan,row,cols) {
  if (row < 2) throw new Error('The potential stay is missing. No confirmation was projected.');
  var snapshot = plan.snapshot;
  var values = sheet.getRange(row,1,1,cols.width).getValues()[0];
  var marker = String(values[cols.mutationId-1] || '');
  var dogId = v108DogIdentityAt_(sheet.getDataRange().getValues(),row-1).dogId || '';
  if (marker !== plan.id) {
    if (marker !== snapshot.marker || dogId !== snapshot.priorDogId ||
        JSON.stringify(bookingPgConfirmationCells_(values)) !== JSON.stringify(snapshot.before)) {
      throw new Error('The potential stay changed before projection. The competing record was kept.');
    }
    updateStableStayRowV11225_(sheet,row,snapshot.changes,plan.id);
    SpreadsheetApp.flush();
  }
  var rows = sheet.getDataRange().getValues(), saved = rows[row-1];
  if (String(saved[cols.mutationId-1] || '') !== plan.id ||
      v108DogIdentityAt_(rows,row-1).dogId !== snapshot.dogId ||
      JSON.stringify(bookingPgConfirmationCells_(saved)) !== JSON.stringify(snapshot.after)) {
    throw new Error('The Sheets confirmation projection did not verify.');
  }
  return {row:row,stayId:plan.stayId};
}

function bookingPgConfirm_(store,sheet,row,stayId,data,changes) {
  if (store.mode !== 'postgres') throw new Error('Potential Stay confirmations are paused while Sheets is restored.');
  var dogCol = ensureV108DogIdColumn_(sheet).id + 1;
  var cols = stableStayHeadersV11225_(sheet,false), rows = sheet.getDataRange().getValues();
  var before = rows[row-1], after = before.slice();
  var priorDogId = v108DogIdentityAt_(rows,row-1).dogId || '';
  var dogId = priorDogId || newV108DogId_();
  var dates = [normalizeDateValue_(changes[4]),normalizeDateValue_(changes[5])];
  changes = Object.assign({},changes,{4:dates[0],5:dates[1]});
  changes[dogCol] = dogId;
  Object.keys(changes).forEach(function(col) {after[Number(col)-1] = changes[col];});
  var expectedCells = bookingPgConfirmationCells_(after);
  Object.keys(changes).forEach(function(col) {
    if (String(changes[col] || '').charAt(0) === '=') changes[col] = "'" + changes[col];
  });
  var plan = bookingPgRecord_(store,sheet,'confirm_potential',stayId,String(data.clientMutationId || ''),dates,{
    marker:String(before[cols.mutationId-1] || ''),priorDogId:priorDogId,dogId:dogId,
    intakeProof:bookingPgIntakeProof_(sheet,row),
    before:bookingPgConfirmationCells_(before),after:expectedCells,changes:changes
  });
  bookingPgProject_(sheet,plan);
  return dogId;
}

function bookingPgCreate_(sheet,cells,stayId,id,dogId,requestSource) {
  var store = bookingPgStore_();
  if (store.mode === 'sheets') return appendStableStayRowV11225_(sheet,cells,stayId,id);
  if (store.mode !== 'postgres') throw new Error('Booking creation is paused while Sheets is restored.');
  var source = typeof normalizeWaffleRequestSource_ === 'function' ? normalizeWaffleRequestSource_(requestSource) : '';
  if (source) cells[getWaffleRequestSourceColumn_(sheet,true)-1] = source;
  return bookingPgProject_(sheet,bookingPgRecord_(store,sheet,'create_boarding',stayId,id,
    [cells[3],cells[4]],{cells:cells,dogId:dogId}));
}

function bookingPgIntakeProof_(sheet,row) {
  var name = PropertiesService.getScriptProperties().getProperty('INTAKE_SHEET_NAME') || 'Dog_Intake_Records';
  var intake = sheet.getParent().getSheetByName(name.trim());
  return intake && intake.getLastRow() ? guestPgCheckLinks_(sheet,auditBookingSnapshotFromSheetRow_(sheet,row)) : '';
}

function bookingPgDatePlan_(sheet,row,stayId,data,start,end) {
  var store = bookingPgStore_();
  if (store.mode === 'sheets') return null;
  if (store.mode !== 'postgres') throw new Error('Stay date edits are paused while Sheets is restored.');
  var cols = stableStayHeadersV11225_(sheet,false);
  var rows = sheet.getDataRange().getValues(), current = rows[row-1];
  var beforeStart = normalizeDateValue_(current[3]), beforeEnd = normalizeDateValue_(current[4] || current[3]);
  if ((data.originalStartDate && normalizeDateValue_(data.originalStartDate) !== beforeStart) ||
      (data.originalEndDate && normalizeDateValue_(data.originalEndDate) !== beforeEnd)) {
    throw new Error('The stay dates changed. Refresh before editing them.');
  }
  return bookingPgRecord_(store,sheet,'update_boarding_dates',stayId,String(data.clientMutationId || ''),[start,end],{
    intakeProof:bookingPgIntakeProof_(sheet,row),
    marker:String(current[cols.mutationId-1] || ''), dogName:String(current[1] || ''),type:String(current[11] || ''),
    start:beforeStart,end:beforeEnd,
    dogId:v108DogIdentityAt_(rows,row-1).dogId
  });
}

function bookingPgRestorePending_(receipt,sheet) {
  if (!bookingPgAction_(receipt.action)) return false;
  var epoch = bookingPgEpochForReceipt_(receipt);
  if (!epoch) return false;
  var store = bookingPgStore_(receipt.action);
  if (store.epoch !== epoch) throw new Error('This booking is pending under a different PostgreSQL checkpoint.');
  var plan = bookingPgRead_(store,receipt.id)[0];
  if (!plan || plan.digest !== receipt.digest || plan.action !== receipt.action || plan.stayId !== receipt.stayId) {
    throw new Error('No matching PostgreSQL booking revision could be verified.');
  }
  if (plan.action === 'delete_confirmed_stay') return bookingPgProject_(sheet,plan);
  bookingPgProject_(sheet,plan,function(row) {
    if (plan.action === 'update_boarding_dates' && typeof prepareStayOperationBookingEditV11226_ === 'function') {
      prepareStayOperationBookingEditV11226_(sheet,makeGuestStayKey_(plan.snapshot.dogName,plan.snapshot.start,plan.snapshot.end),row,plan.stayId);
    }
  });
  return true;
}

function bookingPgOwnerLock_(operation) {
  var effective = String(Session.getEffectiveUser().getEmail() || '');
  if (!effective || Session.getActiveUser().getEmail() !== effective) throw new Error('Owner authentication is required.');
  return reminderWithOwnerLock_(function(props) {
    var held = typeof carePgLockHeld_ !== "undefined" && carePgLockHeld_;
    carePgLockHeld_ = true;
    try { return operation(props); }
    finally { carePgLockHeld_ = held; }
  });
}

function bookingPgPreflight_() {
  var proof = bookingPgQuery_("SELECT public.pgp_sym_decrypt(public.pgp_sym_encrypt('booking-preflight',$1),$1) AS proof," +
    "has_table_privilege(current_user,'palz_booking_writes.epochs','SELECT') AND " +
    "has_table_privilege(current_user,'palz_booking_writes.epochs','INSERT') AND " +
    "has_table_privilege(current_user,'palz_booking_writes.revisions','SELECT') AND " +
    "has_table_privilege(current_user,'palz_booking_writes.revisions','INSERT') AND NOT " +
    "has_table_privilege(current_user,'palz_booking_writes.epochs','UPDATE,DELETE,TRUNCATE') AND NOT " +
    "has_table_privilege(current_user,'palz_booking_writes.revisions','UPDATE,DELETE,TRUNCATE') AS allowed",[])[0];
  if (!proof || proof.proof !== 'booking-preflight' || !['t','true'].includes(String(proof.allowed))) {
    throw new Error('Booking database preflight failed.');
  }
}

function bookingPgVerifyEpoch_(store,sheet) {
  var saved = bookingPgQuery_('SELECT public.pgp_sym_decrypt(target,$2) AS target FROM palz_booking_writes.epochs WHERE epoch=$1',[store.epoch])[0];
  if (!saved || JSON.stringify(JSON.parse(saved.target)) !== JSON.stringify(bookingPgSheetIdentity_(sheet))) {
    throw new Error('The PostgreSQL booking destination did not match the configured workbook.');
  }
}

function bookingPgVerifyReceipt_(receipt,plan) {
  if (!receipt || receipt.digest !== plan.digest || receipt.stayId !== plan.stayId || receipt.action !== plan.action) {
    throw new Error('The booking journal has a missing or mismatched Sheets receipt.');
  }
  if (receipt.state === 'pending') return false;
  var result = JSON.parse(receipt.responseJson || '{}'), booking = result.booking || {};
  if (plan.action === 'delete_confirmed_stay') {
    if (receipt.state !== 'succeeded' || result.result !== 'success' || result.action !== plan.action ||
        result.stayId !== plan.stayId || result.clientMutationId !== plan.id ||
        result.verifiedRemoval !== plan.snapshot.survivors ||
        JSON.stringify(result.deletedBooking) !== JSON.stringify(plan.snapshot.before)) {
      throw new Error('The confirmed stay removal receipt did not verify.');
    }
    return true;
  }
  if (plan.action === 'update_guest_detail') {
    if (receipt.state !== 'succeeded' || result.result !== 'success' || result.stayId !== plan.stayId ||
        result.clientMutationId !== plan.id || result.fieldKey !== plan.snapshot.field ||
        result.verifiedRow !== guestPgProof_(plan) || !guestPgMatches_(result.record,plan.snapshot.after)) {
      throw new Error('The guest edit receipt did not verify.');
    }
    return true;
  }
  if (meetPgAction_(plan.action)) {
    if (receipt.state !== 'succeeded' || result.result !== 'success' || result.stayId !== plan.stayId ||
        result.clientMutationId !== plan.id || result.action !== plan.action ||
        result.verifiedRow !== meetPgProof_(plan)) throw new Error('The Meet & Greet receipt did not verify.');
    return true;
  }
  if (plan.action === 'delete_potential') booking = result.deletedBooking || {};
  if (potentialLifecycleAction_(plan.action) && (booking.bookingType !== plan.snapshot.type ||
      String(booking.dogId || '') !== plan.snapshot.dogId)) {
    throw new Error('The potential stay receipt has conflicting identity.');
  }
  if (receipt.state !== 'succeeded' || result.result !== 'success' || result.stayId !== plan.stayId ||
      normalizeDateValue_(booking.startDate) !== plan.dates[0] || normalizeDateValue_(booking.endDate) !== plan.dates[1] ||
      (plan.action === 'confirm_potential' && (booking.bookingType !== 'Confirmed Boarding' || result.dogId !== plan.snapshot.dogId))) {
    throw new Error('The booking journal has an unverifiable Sheets receipt.');
  }
  return true;
}

function verifyLiveBookingWritesPostgres() {
  return verifyBookingPgScope_();
}

function verifyLivePotentialConfirmationsPostgres() {
  return verifyBookingPgScope_('confirm_potential');
}

function verifyBookingPgScope_(action) {
  return bookingPgOwnerLock_(function() {
    bookingPgPreflight_();
    var store = bookingPgStore_(action), sheet = getTargetSheet_(), cols = stableStayHeadersV11225_(sheet,false);
    if (!cols.stayId || !cols.mutationId) throw new Error('Stable booking identity is unavailable.');
    var result = {mode:store.mode,postgresReady:true,rollbackDestinationReady:true};
    if (action === 'delete_confirmed_stay') result.removals = confirmedRemovalProof_(sheet,stayMutationReceiptSheetV11225_());
    if (action === 'update_guest_detail') result.intake = guestPgCheckLinks_(sheet);
    if (store.epoch) {
      bookingPgVerifyEpoch_(store,sheet);
      var receiptSheet = stayMutationReceiptSheetV11225_();
      var journal = bookingPgRead_(store);
      result.revisions = journal.length;
      result.pending = journal.reduce(function(sum,plan) {
        return sum + (bookingPgVerifyReceipt_(bookingPgReadReceipt_(receiptSheet,plan.id),plan) ? 0 : 1);
      },0);
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveBookingWritesPostgres() {
  return cutoverBookingPgScope_();
}

function cutoverLivePotentialConfirmationsPostgres() {
  return cutoverBookingPgScope_('confirm_potential');
}

function cutoverBookingPgScope_(action) {
  return bookingPgOwnerLock_(function(properties) {
    if (bookingPgStore_(action).mode !== 'sheets') throw new Error('Booking PostgreSQL is already enabled or restoring Sheets.');
    bookingPgPreflight_();
    var sheet = getTargetSheet_(), cols = stableStayHeadersV11225_(sheet,false);
    if (!cols.stayId || !cols.mutationId) throw new Error('Stable booking identity is unavailable.');
    var receipts = stayMutationReceiptSheetV11225_();
    if (action === 'update_guest_detail') guestPgCheckLinks_(sheet);
    if ((action === 'delete_confirmed_stay' || action === 'update_guest_detail' || meetPgAction_(action) || potentialLifecycleAction_(action)) && receipts.getLastRow() > 1) {
      var pending = receipts.getRange(2,2,receipts.getLastRow()-1,3).getValues().some(function(values) {
        return bookingPgProperty_(values[0]) === bookingPgProperty_(action) && values[2] === 'pending';
      });
      if (pending) throw new Error('Resolve pending saves before switching.');
    }
    var baseline = action === 'delete_confirmed_stay' ? confirmedRemovalProof_(sheet,receipts) : null;
    var store = {mode:'postgres',epoch:Utilities.getUuid()};
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(bookingPgSheetIdentity_(sheet))]);
    bookingPgVerifyEpoch_(store,sheet);
    if (baseline && JSON.stringify(baseline) !== JSON.stringify(confirmedRemovalProof_(sheet,receipts))) {
      throw new Error('The booking rows changed during cutover. Removals remain on Sheets.');
    }
    properties.setProperty(bookingPgProperty_(action),JSON.stringify(store));
    var result = {mode:'postgres',rollbackDestinationReady:true};
    if (baseline) result.removals = baseline;
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveBookingWritesToSheets() {
  return rollbackBookingPgScope_();
}

function rollbackLivePotentialConfirmationsToSheets() {
  return rollbackBookingPgScope_('confirm_potential');
}

function rollbackBookingPgScope_(action) {
  return bookingPgOwnerLock_(function(properties) {
    var property = bookingPgProperty_(action), receiptKey = property.replace(/_STORAGE$/,'_ROLLBACK_RECEIPT');
    var store = bookingPgStore_(action);
    if (store.mode === 'sheets') {
      var receipt = properties.getProperty(receiptKey);
      return {mode:'sheets',alreadyOnSheets:true,receipt:receipt ? JSON.parse(receipt) : null};
    }
    store.mode = 'rollback';
    properties.setProperty(property,JSON.stringify(store));
    var sheet = getTargetSheet_();
    bookingPgVerifyEpoch_(store,sheet);
    var receiptSheet = stayMutationReceiptSheetV11225_(), journal = bookingPgRead_(store);
    var recovered = 0;
    journal.forEach(function(plan) {
      var receipt = bookingPgReadReceipt_(receiptSheet,plan.id);
      if (bookingPgVerifyReceipt_(receipt,plan)) return;
      if (meetPgAction_(plan.action)) finishMeetPgWrite_(sheet,receiptSheet,receipt,plan);
      else if (plan.action === 'create_boarding' || plan.action === 'create_potential') recoverCreatedStayMutationV11225_(receiptSheet,receipt,sheet);
      else recoverStayMutationV11225_(receiptSheet,receipt,sheet);
      if (!bookingPgVerifyReceipt_(bookingPgReadReceipt_(receiptSheet,plan.id),plan)) {
        throw new Error('A restored booking receipt did not verify. Edits remain paused.');
      }
      recovered++;
    });
    if (action === 'update_guest_detail') guestPgVerifyRestored_(sheet,journal);
    if (meetPgAction_(action)) {
      // Check only the final revision of each appointment. Never replay a superseded edit.
      var latest = new Map();
      journal.forEach(function(plan) {latest.set(plan.stayId,plan);});
      latest.forEach(function(plan) {
        bookingPgAssertTarget_(sheet,plan);
        var row = findStayRowByIdV11225_(sheet,plan.stayId);
        var actual = row < 2 ? null : bookingLifecycleCells_(sheet,row,plan.header.length);
        if (!bookingLifecycleMatches_(actual,plan.snapshot.after,plan.snapshot)) {
          throw new Error('A saved Meet & Greet changed. The competing record was kept and edits remain paused.');
        }
      });
    }
    if (JSON.stringify(journal) !== JSON.stringify(bookingPgRead_(store))) {
      throw new Error('The booking journal changed during restore. Edits remain paused.');
    }
    var captured = new Set(journal.map(function(plan) {return plan.id;}));
    var last = receiptSheet.getLastRow(), cancelled = 0;
    if (last > 1) {
      receiptSheet.getRange(2,1,last-1,STAY_RECEIPT_HEADERS_V11225_.length).getValues().forEach(function(values,index) {
        if (String(values[3]) !== 'pending' || !bookingPgAction_(String(values[1])) ||
            bookingPgProperty_(String(values[1])) !== property) return;
        var receipt = getStayMutationReceiptV11225_(receiptSheet,index+2);
        if (bookingPgEpochForReceipt_(receipt) !== store.epoch || captured.has(receipt.id)) return;
        var row = findStayRowByIdV11225_(sheet,receipt.stayId);
        var cols = stableStayHeadersV11225_(sheet,false);
        if (receipt.action === 'delete_confirmed_stay' && (row < 2 ||
            confirmedRemovalSnapshot_(sheet,row).target !== JSON.parse(receipt.responseJson).recoveryPlan.target)) {
          throw new Error('A removal without a matching revision cannot be verified. Edits remain paused.');
        }
        if (receipt.action === 'delete_potential' && row < 2) throw new Error('A removal has no matching revision. Edits remain paused.');
        if (row >= 2 && (receipt.action === 'create' || receipt.action === 'create_boarding' || receipt.action === 'create_potential' ||
            String(sheet.getRange(row,cols.mutationId).getValue() || '') === receipt.id)) {
          throw new Error('A booking has a Sheets write without a matching PostgreSQL revision. Edits remain paused.');
        }
        receipt.state = 'aborted';
        writeStayMutationReceiptV11225_(receiptSheet,receipt.row,receipt);
        cancelled++;
      });
    }
    invalidateWaffleForAction_(action || 'update_boarding_dates');
    var proof = {verifiedRevisions:journal.length,recovered:recovered,cancelledBeforeCommit:cancelled,verifiedAt:new Date().toISOString()};
    if (action === 'delete_confirmed_stay') proof.removals = confirmedRemovalProof_(sheet,receiptSheet);
    properties.setProperty(receiptKey,JSON.stringify(proof));
    properties.deleteProperty(property);
    var result = {mode:'sheets',receipt:proof};
    console.log(JSON.stringify(result));
    return result;
  });
}

function verifyLivePotentialStaysPostgres() {
  return verifyBookingPgScope_('create_potential');
}

function cutoverLivePotentialStaysPostgres() {
  return cutoverBookingPgScope_('create_potential');
}

function rollbackLivePotentialStaysToSheets() {
  return rollbackBookingPgScope_('create_potential');
}

function verifyLiveConfirmedRemovalsPostgres() {
  return verifyBookingPgScope_('delete_confirmed_stay');
}

function cutoverLiveConfirmedRemovalsPostgres() {
  return cutoverBookingPgScope_('delete_confirmed_stay');
}

function rollbackLiveConfirmedRemovalsToSheets() {
  return rollbackBookingPgScope_('delete_confirmed_stay');
}

// Compare every column, including custom fields. Use formula text rather than
// volatile results and ignore trailing blank cells after a row is removed.
function confirmedRemovalRows_(sheet) {
  var range = sheet.getRange(1,1,sheet.getLastRow(),sheet.getLastColumn());
  var formulas = range.getFormulas();
  return range.getValues().map(function(row,index) {
    var cells = row.map(function(value,col) {
      return formulas[index][col] ? {formula:formulas[index][col]} : value;
    });
    while (cells.length && cells[cells.length-1] === '') cells.pop();
    return cells;
  });
}

function confirmedRemovalSnapshot_(sheet,row) {
  var rows = confirmedRemovalRows_(sheet);
  var target = row >= 2 ? rows.splice(row-1,1)[0] : null;
  return {target:target ? canonicalStayMutationPayloadV11225_(target) : '',
    survivors:canonicalStayMutationPayloadV11225_(rows)};
}

function confirmedRemovalProof_(sheet,receipts) {
  var rows = confirmedRemovalRows_(sheet);
  var key = stableStayHeadersV11225_(sheet,false).stayId-1;
  var ids = new Set(), removed = new Set();
  rows.slice(1).forEach(function(row) {
    var id = String(row[key] || '').trim().toLowerCase();
    if (!id) return;
    if (!validStayIdV11225_(id) || ids.has(id)) throw new Error('Check the booking Stay IDs before switching.');
    ids.add(id);
  });
  if (receipts.getLastRow() > 1) {
    receipts.getRange(2,2,receipts.getLastRow()-1,4).getValues().forEach(function(values) {
      if (values[0] !== 'delete_confirmed_stay' || values[2] !== 'succeeded') return;
      var id = String(values[3] || '').trim().toLowerCase();
      if (!validStayIdV11225_(id) || ids.has(id)) throw new Error('A removed stay could not be verified as absent.');
      removed.add(id);
    });
  }
  return {rows:rows.length-1,absent:removed.size,fingerprint:canonicalStayMutationPayloadV11225_(rows)};
}

function projectConfirmedRemoval_(sheet,plan,row) {
  var snapshot = plan.snapshot, before = snapshot.before;
  if (!snapshot.target || !snapshot.survivors || String(before.stayId).toLowerCase() !== plan.stayId ||
      !isConfirmedStayBookingTypeV11225_(before.bookingType)) throw new Error('Invalid confirmed removal revision.');
  if (row >= 2) {
    assertStayRowActionCompatibleV11225_(sheet,row,plan.action,before);
    var current = confirmedRemovalSnapshot_(sheet,row);
    if (current.target !== snapshot.target || current.survivors !== snapshot.survivors) {
      throw new Error('The booking rows changed. Competing edits were kept.');
    }
    bindConfirmedRemovalOperation_(sheet,row,before,plan.stayId);
    bookingRecordWrite_('bookings',sheet,row,null,false,plan.id);
    SpreadsheetApp.flush();
  }
  if (findStayRowByIdV11225_(sheet,plan.stayId) >= 2 ||
      confirmedRemovalSnapshot_(sheet,-1).survivors !== snapshot.survivors) {
    throw new Error('The removal or the remaining rows could not be verified. The receipt stays pending.');
  }
  return snapshot.survivors;
}

// Preserve formulas and compare the entire row, including any custom columns.
function bookingLifecycleCells_(sheet,row,width) {
  var range = sheet.getRange(row,1,1,width);
  var values = range.getValues()[0], formulas = range.getFormulas()[0];
  return values.map(function(value,index) {
    return formulas[index] || value;
  });
}

function potentialLifecycleWrite_(sheet,data,row,changes) {
  var action = data.action, store = bookingPgStore_(action);
  var id = String(data.clientMutationId || ''), stayId = String(data.stayId || '').toLowerCase();
  var create = action === 'create_potential', remove = action === 'delete_potential';
  if (store.mode === 'sheets') {
    if (create) return appendStableStayRowV11225_(sheet,changes,stayId,id);
    if (remove) return bookingRecordWrite_('bookings',sheet,row,null);
    return updateStableStayRowV11225_(sheet,row,changes,id);
  }
  if (store.mode !== 'postgres') throw new Error('Potential Stay changes are paused during rollback.');
  var source = !remove && data.requestSource && normalizeWaffleRequestSource_(data.requestSource);
  var sourceCol = source ? getWaffleRequestSourceColumn_(sheet,true) : 0;
  var cols = stableStayHeadersV11225_(sheet,false), width = sheet.getLastColumn();
  var before = create ? null : bookingLifecycleCells_(sheet,row,width);
  var after = create ? changes.slice() : before.slice();
  if (create) {
    while (after.length < width) after.push('');
    after[cols.stayId-1] = stayId;
  } else {
    assertStayRowActionCompatibleV11225_(sheet,row,action,data);
    if (!remove) Object.keys(changes).forEach(function(col) {after[Number(col)-1] = changes[col];});
  }
  if (sourceCol) after[sourceCol-1] = source;
  after[cols.mutationId-1] = id;
  var target = remove ? before : after;
  var dates = [normalizeDateValue_(target[3]),normalizeDateValue_(target[4] || target[3])];
  if (before) {
    before[3] = normalizeDateValue_(before[3]);
    before[4] = normalizeDateValue_(before[4]);
  }
  var snapshot = {before:before,after:remove ? null : after,type:String(target[11]),
    dogId:create ? '' : String(auditBookingSnapshotFromSheetRow_(sheet,row).dogId || '')};
  if (action === 'update_potential') snapshot.intakeProof = bookingPgIntakeProof_(sheet,row);
  return bookingPgProject_(sheet,bookingPgRecord_(store,sheet,action,stayId,id,dates,snapshot));
}

function bookingLifecycleMatches_(actual,expected,snapshot) {
  if (!actual || !expected) return actual === expected;
  return actual.every(function(value,index) {
    if (index === 3 || index === 4) return normalizeDateValue_(value) === normalizeDateValue_(expected[index]);
    if (index === 6) return String(value) === String(expected[index]);
    if (index === 0 && !snapshot.before) return Math.abs(new Date(value)-new Date(expected[index])) < 1000;
    return JSON.stringify(value) === JSON.stringify(expected[index]);
  });
}

function projectBookingLifecycle_(sheet,plan,row,cols) {
  var snapshot = plan.snapshot, width = plan.header.length;
  var current = row < 2 ? null : bookingLifecycleCells_(sheet,row,width);
  if (snapshot.after && (snapshot.after[cols.stayId-1] !== plan.stayId ||
      snapshot.after[cols.mutationId-1] !== plan.id || snapshot.after[11] !== (meetPgAction_(plan.action) ? 'Meet & Greet' : 'Potential Stay'))) {
    throw new Error('The booking journal has invalid identity.');
  }
  if (meetPgAction_(plan.action) && snapshot.before && !snapshot.before[cols.stayId-1] && row < 2) {
    // Legacy appointments are identified by their exact original row, never a remembered row number.
    var matchesBefore = [];
    sheet.getDataRange().getValues().forEach(function(values,index) {
      if (index && values[11] === 'Meet & Greet' && !values[cols.stayId-1] &&
          bookingLifecycleMatches_(bookingLifecycleCells_(sheet,index+1,width),snapshot.before,snapshot)) matchesBefore.push(index+1);
    });
    if (matchesBefore.length > 1 || (!matchesBefore.length && snapshot.after)) {
      throw new Error('The original Meet & Greet cannot be verified. Edits remain paused.');
    }
    if (!matchesBefore.length && !snapshot.after) {
      var sameAppointment = sheet.getDataRange().getValues().some(function(values,index) {
        return index && values[11] === 'Meet & Greet' && values[1] === snapshot.before[1] &&
          normalizeDateValue_(values[3]) === snapshot.before[3];
      });
      if (sameAppointment) throw new Error('The booking changed. The competing record was kept.');
    }
    if (matchesBefore.length) {
      row = matchesBefore[0];
      current = bookingLifecycleCells_(sheet,row,width);
    }
  }
  if (!bookingLifecycleMatches_(current,snapshot.after,snapshot)) {
    if (!bookingLifecycleMatches_(current,snapshot.before,snapshot)) throw new Error('The booking changed. The competing record was kept.');
    if (!snapshot.before) {
      var cells = snapshot.after.slice();
      cells[0] = new Date(cells[0]);
      appendStableStayRowV11225_(sheet,cells,plan.stayId,plan.id);
    } else if (!snapshot.after) {
      bookingRecordWrite_('bookings',sheet,row,null,false,plan.id);
    } else {
      phoneTextCell_(sheet,row,7);
      var updated = snapshot.after.slice();
      // The journal serializes timestamps. Preserve the original typed cell on edit.
      updated[0] = current[0];
      bookingRecordWrite_('bookings',sheet,row,updated,false,plan.id);
    }
    SpreadsheetApp.flush();
  }
  row = findStayRowByIdV11225_(sheet,plan.stayId);
  var saved = row < 2 ? null : bookingLifecycleCells_(sheet,row,width);
  if (!bookingLifecycleMatches_(saved,snapshot.after,snapshot)) throw new Error('The Sheets booking projection did not verify.');
  return {row:row,stayId:plan.stayId};
}

function verifyLiveMeetGreetsPostgres() {
  return verifyBookingPgScope_('create');
}

function verifyLiveGuestDetailsPostgres() {
  return verifyBookingPgScope_('update_guest_detail');
}

function cutoverLiveGuestDetailsPostgres() {
  return cutoverBookingPgScope_('update_guest_detail');
}

function rollbackLiveGuestDetailsToSheets() {
  return rollbackBookingPgScope_('update_guest_detail');
}

function guestPgProof_(plan) {
  return canonicalStayMutationPayloadV11225_({id:plan.id,stayId:plan.stayId,snapshot:plan.snapshot});
}

function guestPgMatches_(actual,expected) {
  return actual && ['stayId','dogId','startDate','endDate','bookingType','dogName','breed','ownerName','phone','notes']
    .every(function(key) {return String(actual[key] || '') === String(expected[key] || '');});
}

// Use the same stable identity lookup as the owner form. Only a token hash enters the journal.
function guestPgCheckLinks_(sheet,booking,prior) {
  var name = PropertiesService.getScriptProperties().getProperty('INTAKE_SHEET_NAME') || 'Dog_Intake_Records';
  var intake = sheet.getParent().getSheetByName(name.trim());
  if (!intake || !intake.getLastRow()) throw new Error('The intake worksheet is unavailable.');
  var rows = intake.getRange(1,1,intake.getLastRow(),INTAKE_HEADERS_.length).getValues();
  if (JSON.stringify(rows.shift()) !== JSON.stringify(INTAKE_HEADERS_)) throw new Error('Intake layout changed.');
  var bookings = sheet.getDataRange().getValues(), identities = [], proof = '';
  var tokens = new Map(), linked = new Set();
  rows.forEach(function(row) {
    var token = String(row[4] || '').trim();
    tokens.set(token,(tokens.get(token) || 0)+1);
  });
  rows.forEach(function(row) {
    var id = String(row[18] || '').trim().toLowerCase(), dog = String(row[19] || '').trim();
    var token = String(row[4] || '').trim();
    if (booking && id !== booking.stayId.toLowerCase()) {
      if (row[5] === makeGuestStayKey_(booking.dogName,booking.startDate,booking.endDate)) {
        throw new Error('A different or unverified intake uses this booking key.');
      }
      return;
    }
    if (!id || !dog || !token) {
      if (booking) throw new Error('The intake needs a verified Stay ID and Dog ID.');
      return;
    }
    var index = intakeBookingRowByStableIds_(sheet,id,dog,bookings);
    if (index < 2 && !booking) return;
    if (index < 2 || tokens.get(token) !== 1 || linked.has(id) || (booking && dog.toLowerCase() !== booking.dogId.toLowerCase())) {
      throw new Error('The intake link is ambiguous or belongs to another stay.');
    }
    linked.add(id);
    if (booking) {
      var record = findIntakeRecordByToken_(intake,token);
      if (!record || record.stayId.toLowerCase() !== id || record.dogId.toLowerCase() !== dog.toLowerCase() ||
          ![booking,prior].some(function(state) {
            return state && record.stayKey === makeGuestStayKey_(state.dogName,state.startDate,state.endDate) &&
              record.dogName === state.dogName;
          })) throw new Error('The intake does not match this stay.');
      proof = intakeSubmissionTokenHash_(token);
    }
    else identities.push([id,dog,intakeSubmissionTokenHash_(token)]);
  });
  return booking ? proof : {verified:identities.length,otherRows:rows.length-identities.length,
    fingerprint:canonicalStayMutationPayloadV11225_(identities.sort())};
}

function guestPgPlan_(sheet,row,data) {
  var before = auditBookingSnapshotFromSheetRow_(sheet,row), field = String(data.fieldKey || '').trim();
  var value = String(data.value == null ? '' : data.value).trim();
  if (!Object.prototype.hasOwnProperty.call(GUEST_DIRECTORY_EDIT_FIELDS_,field) || /^=/.test(value) ||
      (field === 'dogName' && !value)) throw new Error('Invalid guest detail.');
  if (!before.dogId || data.dogId !== before.dogId || !data.originalDogName ||
      makeGuestStayKey_(before.dogName,before.startDate,before.endDate) !==
      makeGuestStayKey_(data.originalDogName,data.startDate,data.endDate || data.startDate)) {
    throw new Error('The guest or stay changed. Refresh before editing.');
  }
  var after = Object.assign({},before);
  after[field] = value;
  var key = makeGuestStayKey_(after.dogName,after.startDate,after.endDate);
  if (field === 'dogName' && sheet.getDataRange().getValues().some(function(r,i) {
    return i && i+1 !== row && String(r[11]).toLowerCase() !== 'meet & greet' &&
      makeGuestStayKey_(r[1],r[3],r[4] || r[3]) === key;
  })) throw new Error('Another stay already uses this name and date range.');
  var proof = guestPgCheckLinks_(sheet,before);
  if (key !== makeGuestStayKey_(before.dogName,before.startDate,before.endDate)) {
    var intake = sheet.getParent().getSheetByName((PropertiesService.getScriptProperties().getProperty('INTAKE_SHEET_NAME') || 'Dog_Intake_Records').trim());
    if (intake.getDataRange().getValues().some(function(r) {return r[5] === key && r[18] !== before.stayId;})) {
      throw new Error('Another intake uses this booking key.');
    }
  }
  var cols = stableStayHeadersV11225_(sheet,false);
  return {before:before,after:after,field:field,proof:proof,marker:String(sheet.getRange(row,cols.mutationId).getValue() || '')};
}

function finishGuestPgWrite_(sheet,plan) {
  bookingPgAssertTarget_(sheet,plan);
  var row = findStayRowByIdV11225_(sheet,plan.stayId), snapshot = plan.snapshot;
  if (row < 2) throw new Error('Guest stay missing. Edits remain pending.');
  var cols = stableStayHeadersV11225_(sheet,false), marker = String(sheet.getRange(row,cols.mutationId).getValue() || '');
  var current = auditBookingSnapshotFromSheetRow_(sheet,row), before = snapshot.before, after = snapshot.after;
  var field = snapshot.field, column = GUEST_DIRECTORY_EDIT_FIELDS_[field].column;
  if (guestPgCheckLinks_(sheet,current,marker === plan.id ? before : null) !== snapshot.proof || !guestPgMatches_(current,marker === plan.id ? after : before) ||
      (marker !== plan.id && marker !== snapshot.marker)) throw new Error('Guest details or intake changed. The competing record was kept.');
  var rows = sheet.getDataRange().getValues(), operation = null;
  var oldKey = makeGuestStayKey_(before.dogName,before.startDate,before.endDate);
  if (oldKey !== makeGuestStayKey_(after.dogName,after.startDate,after.endDate)) {
    if (marker !== plan.id) operation = prepareStayOperationBookingEditV11226_(sheet,oldKey,row,plan.stayId);
    else {
      var operations = readStayOperationsV11226_({stayIds:[plan.stayId]});
      if (operations.length > 1 || operations.some(function(op) {return op.identityConflict;})) throw new Error('Stay status needs review.');
      operation = operations[0];
      rows[row-1][1] = before.dogName;
    }
  }
  if (marker !== plan.id) {
    if (field === 'phone') phoneTextCell_(sheet,row,column);
    var changes = {};
    changes[column] = after[field];
    updateStableStayRowV11225_(sheet,row,changes,plan.id);
    SpreadsheetApp.flush();
  }
  var saved = auditBookingSnapshotFromSheetRow_(sheet,row);
  if (!guestPgMatches_(saved,after) || String(sheet.getRange(row,cols.mutationId).getValue()) !== plan.id) {
    throw new Error('Guest projection failed verification.');
  }
  var result = {result:'success',action:plan.action,stayId:plan.stayId,clientMutationId:plan.id,verifiedRow:guestPgProof_(plan)};
  finishGuestDetail_(result,sheet,rows,row,before,saved,field,operation);
  SpreadsheetApp.flush();
  if (guestPgCheckLinks_(sheet,saved) !== snapshot.proof) throw new Error('The original intake link did not verify.');
  return result;
}

function guestPgVerifyRestored_(sheet,journal) {
  var latest = new Map();
  journal.forEach(function(plan) {latest.set(plan.stayId,plan);});
  latest.forEach(function(plan) {
    bookingPgAssertTarget_(sheet,plan);
    var row = findStayRowByIdV11225_(sheet,plan.stayId);
    var saved = row >= 2 && auditBookingSnapshotFromSheetRow_(sheet,row);
    if (!guestPgMatches_(saved,plan.snapshot.after) || guestPgCheckLinks_(sheet,saved) !== plan.snapshot.proof) {
      throw new Error('Guest details or intake links changed. Edits remain paused.');
    }
  });
}

function cutoverLiveMeetGreetsPostgres() {
  return cutoverBookingPgScope_('create');
}

function rollbackLiveMeetGreetsToSheets() {
  return rollbackBookingPgScope_('create');
}

function meetPgProof_(plan) {
  return canonicalStayMutationPayloadV11225_({id:plan.id,stayId:plan.stayId,after:JSON.stringify(plan.snapshot.after)});
}

function finishMeetPgWrite_(sheet,receipts,receipt,plan) {
  if (receipt.digest !== plan.digest || receipt.stayId !== plan.stayId || receipt.action !== plan.action) {
    throw new Error('The Meet & Greet receipt conflicts with the journal.');
  }
  var projected = bookingPgProject_(sheet,plan);
  var result = {result:'success',action:plan.action,stayId:plan.stayId,clientMutationId:plan.id,
    row:projected.row,verifiedRow:meetPgProof_(plan)};
  if (projected.row >= 2) {
    result.booking = auditBookingSnapshotFromSheetRow_(sheet,projected.row);
    result.booking.requestSource = readWaffleRequestSource_(sheet,projected.row);
    if (plan.snapshot.before) {
      var previous = plan.snapshot.before;
      result.previousBooking = auditBookingSnapshotFromValues_(previous);
      var headers = plan.header.map(function(value){return String(value).trim().toLowerCase();});
      result.previousBooking.stayId = String(previous[headers.indexOf('stay id')] || '');
      result.previousBooking.requestSource = String(previous[headers.indexOf('request source')] || '');
    }
  }
  receipt.state = 'succeeded';
  receipt.responseJson = JSON.stringify(result);
  writeStayMutationReceiptV11225_(receipts,receipt.row,receipt);
  return result;
}

function meetPgMutation_(data) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('Another booking is being saved. Try again shortly.');
  var priorLock = WAFFLE_V11225_RECEIPT_LOCK_HELD_;
  WAFFLE_V11225_RECEIPT_LOCK_HELD_ = true;
  try {
    var store = bookingPgStore_(data.action);
    if (store.mode === 'rollback') throw new Error('Meet & Greet edits are paused during rollback.');
    var sheet = getTargetSheet_(), receipts = stayMutationReceiptSheetV11225_();
    var id = String(data.clientMutationId).trim(), digest = canonicalStayMutationPayloadV11225_(data);
    var receipt = bookingPgReadReceipt_(receipts,id);
    if (receipt && (receipt.digest !== digest || receipt.action !== data.action)) {
      throw new Error('Save ID reused with different details.');
    }
    if (bookingRecordResumeBeforeMutation_(id)) receipt = bookingPgReadReceipt_(receipts,id);
    if (receipt) {
      if (receipt.state === 'succeeded') return Object.assign(JSON.parse(receipt.responseJson),{duplicate:true});
      if (receipt.state !== 'pending' || store.epoch !== bookingPgEpochForReceipt_(receipt)) {
        throw new Error('This save is no longer active. Refresh before retrying.');
      }
      var committed = bookingPgRead_(store,id)[0];
      if (committed) return finishMeetPgWrite_(sheet,receipts,receipt,committed);
    } else if (getV108MutationReceipts_()[id]) {
      return {result:'success',action:data.action,duplicate:true,clientMutationId:id};
    }
    if (store.mode === 'sheets') {
      var previousLock = WAFFLE_V11225_RECEIPT_LOCK_HELD_;
      WAFFLE_V11225_RECEIPT_LOCK_HELD_ = true;
      try {
        var legacy = processSheetAction_(data);
        saveV108MutationReceipt_(id);
        legacy.clientMutationId = id;
        return legacy;
      } finally {WAFFLE_V11225_RECEIPT_LOCK_HELD_ = previousLock;}
    }
    var pending = receipts.getLastRow() > 1 && receipts.getRange(2,1,receipts.getLastRow()-1,4).getValues()
      .some(function(values) {return values[0] !== id && meetPgAction_(values[1]) && values[3] === 'pending';});
    if (pending) throw new Error('A Meet & Greet save is pending. Retry the original save first.');
    var create = data.action === 'create', remove = data.action === 'delete';
    var row = create ? -1 : findMeetGreetForEdit_(sheet,sheet.getDataRange().getValues(),data);
    var source = !remove && data.requestSource && normalizeWaffleRequestSource_(data.requestSource);
    var sourceCol = source ? getWaffleRequestSourceColumn_(sheet,true) : 0;
    var cols = stableStayHeadersV11225_(sheet,false), width = sheet.getLastColumn();
    var before = create ? null : bookingLifecycleCells_(sheet,row,width);
    if (before && before[11] !== 'Meet & Greet') throw new Error('The appointment type changed.');
    var existing = before && String(before[cols.stayId-1] || '').toLowerCase();
    var stayId = existing || (receipt ? receipt.stayId : Utilities.getUuid());
    if (!validStayIdV11225_(stayId) || (existing && findStayRowByIdV11225_(sheet,stayId) !== row) ||
        (receipt && receipt.stayId !== stayId)) throw new Error('Meet & Greet identity changed.');
    var after = remove ? null : meetPgValues_(data,before,width);
    if (after) {
      if (sourceCol) after[sourceCol-1] = source;
      after[cols.stayId-1] = stayId;
      after[cols.mutationId-1] = id;
    }
    var target = after || before;
    var dates = [normalizeDateValue_(target[3]),normalizeDateValue_(target[4] || target[3])];
    if (before) {
      before[3] = normalizeDateValue_(before[3]);
      before[4] = normalizeDateValue_(before[4]);
    }
    var snapshot = {before:before,after:after};
    var fingerprint = canonicalStayMutationPayloadV11225_({before:before,after:after && after.slice(1)});
    if (receipt) {
      if (JSON.parse(receipt.responseJson).recoveryPlan.fingerprint !== fingerprint) {
        throw new Error('The original appointment changed. Retry blocked.');
      }
    } else {
      receipt = {id:id,action:data.action,stayId:stayId,digest:digest,state:'pending',createdAt:new Date(),
        responseJson:JSON.stringify({recoveryPlan:{bookingPgEpoch:store.epoch,fingerprint:fingerprint}})};
      receipt.row = writeStayMutationReceiptV11225_(receipts,-1,receipt);
    }
    var plan = bookingPgRecord_(store,sheet,data.action,stayId,id,dates,snapshot);
    var result = finishMeetPgWrite_(sheet,receipts,receipt,plan);
    var previous = before && auditBookingSnapshotFromValues_(before);
    logAuditEvent_({category:'Meet & Greet',action:create ? 'Meet & Greet Created' : remove ? 'Meet & Greet Deleted' : 'Meet & Greet Updated',
      dogName:target[1],bookingType:'Meet & Greet',reference:sheet.getName()+'!A'+(remove ? row : result.row),
      summary:target[1]+' · '+dates[0],before:previous,after:result.booking,source:data.action === 'update_meet_greet_schedule' ? 'Calendar Drag' : 'Web App'});
    return result;
  } finally {WAFFLE_V11225_RECEIPT_LOCK_HELD_ = priorLock; lock.releaseLock();}
}

function meetPgValues_(data,before,width) {
  var values = before ? before.slice() : Array(width).fill('');
  if (!before) {
    values[0] = new Date();
    values[11] = 'Meet & Greet';
  }
  if (data.action !== 'update_meet_greet_schedule') {
    if (!String(data.dogName || '').trim()) throw new Error('Pet name is required.');
    values[1] = String(data.dogName).trim();
    values[2] = String(data.breed || '').trim();
    if (data.ownerName !== undefined) values[5] = String(data.ownerName || '').trim();
    if (data.phone !== undefined) values[6] = String(data.phone || '').trim();
  }
  if (!before || data.startDate !== undefined) values[3] = values[4] = normalizeMeetGreetEditDate_(data.startDate);
  else {
    values[3] = normalizeDateValue_(values[3]);
    values[4] = normalizeDateValue_(values[4] || values[3]);
  }
  if (data.time !== undefined) {
    var time = String(data.time).trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Enter a valid Meet & Greet time.');
    var notes = String(values[9] || '').trim(), oldTime = /\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:AM|PM)\b)?/i;
    values[9] = oldTime.test(notes) ? notes.replace(oldTime,time) :
      'Meet & Greet scheduled at '+time+(notes ? '\n'+notes : '');
  } else if (data.notes !== undefined) values[9] = String(data.notes || '');
  if ([1,2,5,6,9].some(function(index) {return String(values[index]).charAt(0) === '=';})) {
    throw new Error('Meet & Greet fields cannot start with a formula.');
  }
  return values;
}
