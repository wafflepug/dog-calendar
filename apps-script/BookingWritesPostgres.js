var BOOKING_PG_STORAGE_ = 'PALZ_BOOKING_WRITES_STORAGE';

function bookingPgAction_(action) {
  return action === 'create_boarding' || action === 'update_boarding_dates';
}

function bookingPgStore_() {
  var value = PropertiesService.getScriptProperties().getProperty(BOOKING_PG_STORAGE_);
  if (!value) return {mode:'sheets'};
  var store = JSON.parse(value);
  if (!['postgres','rollback'].includes(store.mode) || !validStayIdV11225_(store.epoch)) {
    throw new Error('Booking storage settings need review.');
  }
  return store;
}

function bookingPgQuery_(sql, params) {
  var properties = PropertiesService.getScriptProperties();
  var password = properties.getProperty('PALZ_BOOKING_WRITES_PASSWORD') || '';
  var key = properties.getProperty('PALZ_BOOKING_WRITES_KEY') || '';
  if (!/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key)) throw new Error('Booking PostgreSQL is not configured.');
  try { return waffleNeonQuery_('palz_booking_writes_app',password,sql,params.concat([key])); }
  catch (_) { throw new Error('Booking PostgreSQL is unavailable. Refresh before retrying the same booking.'); }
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
      if (plan.id !== record.mutation_id || plan.stayId !== record.stay_id || !bookingPgAction_(plan.action)) {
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
  // If the transport reports a failure after an insert, recovery uses this same mutation receipt.
  var saved = bookingPgQuery_('INSERT INTO palz_booking_writes.revisions(epoch,mutation_id,stay_id,payload) ' +
    "VALUES ($1,$2,$3,public.pgp_sym_encrypt($4,$5,'cipher-algo=aes256')) RETURNING mutation_id",
    [store.epoch,id,stayId,JSON.stringify(plan)]);
  if (saved.length !== 1 || saved[0].mutation_id !== id) throw new Error('PostgreSQL booking revision did not verify.');
  return plan;
}

function bookingPgRetryBeforeCommit_(store,receipt,bookingSheet) {
  if (!store.epoch || bookingPgEpochForReceipt_(receipt) !== store.epoch || bookingPgRead_(store,receipt.id).length) return false;
  var row = findStayRowByIdV11225_(bookingSheet,receipt.stayId);
  if (receipt.action === 'create_boarding') return row < 2;
  if (row < 2) return false;
  var before = JSON.parse(receipt.responseJson).recoveryPlan.before;
  var now = auditBookingSnapshotFromSheetRow_(bookingSheet,row);
  return ['startDate','endDate','dogName','dogId','bookingType'].every(function(key) {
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

function bookingPgCreate_(sheet,cells,stayId,id,dogId,requestSource) {
  var store = bookingPgStore_();
  if (store.mode === 'sheets') return appendStableStayRowV11225_(sheet,cells,stayId,id);
  if (store.mode !== 'postgres') throw new Error('Booking creation is paused while Sheets is restored.');
  var source = typeof normalizeWaffleRequestSource_ === 'function' ? normalizeWaffleRequestSource_(requestSource) : '';
  if (source) cells[getWaffleRequestSourceColumn_(sheet,true)-1] = source;
  return bookingPgProject_(sheet,bookingPgRecord_(store,sheet,'create_boarding',stayId,id,
    [cells[3],cells[4]],{cells:cells,dogId:dogId}));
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
    marker:String(current[cols.mutationId-1] || ''), dogName:String(current[1] || ''),type:String(current[11] || ''),
    start:beforeStart,end:beforeEnd,
    dogId:v108DogIdentityAt_(rows,row-1).dogId
  });
}

function bookingPgRestorePending_(receipt,sheet) {
  if (!bookingPgAction_(receipt.action)) return false;
  var epoch = bookingPgEpochForReceipt_(receipt);
  if (!epoch) return false;
  var store = bookingPgStore_();
  if (store.epoch !== epoch) throw new Error('This booking is pending under a different PostgreSQL checkpoint.');
  var plan = bookingPgRead_(store,receipt.id)[0];
  if (!plan || plan.digest !== receipt.digest || plan.action !== receipt.action || plan.stayId !== receipt.stayId) {
    throw new Error('No matching PostgreSQL booking revision could be verified.');
  }
  bookingPgProject_(sheet,plan,function(row) {
    if (typeof prepareStayOperationBookingEditV11226_ === 'function') {
      prepareStayOperationBookingEditV11226_(sheet,makeGuestStayKey_(plan.snapshot.dogName,plan.snapshot.start,plan.snapshot.end),row,plan.stayId);
    }
  });
  return true;
}

function bookingPgOwnerLock_(operation) {
  var effective = String(Session.getEffectiveUser().getEmail() || '');
  if (!effective || Session.getActiveUser().getEmail() !== effective) throw new Error('Owner authentication is required.');
  return reminderWithOwnerLock_(operation);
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
  if (receipt.state !== 'succeeded' || result.result !== 'success' || result.stayId !== plan.stayId ||
      normalizeDateValue_(booking.startDate) !== plan.dates[0] || normalizeDateValue_(booking.endDate) !== plan.dates[1]) {
    throw new Error('The booking journal has an unverifiable Sheets receipt.');
  }
  return true;
}

function verifyLiveBookingWritesPostgres() {
  return bookingPgOwnerLock_(function() {
    bookingPgPreflight_();
    var store = bookingPgStore_(), sheet = getTargetSheet_(), cols = stableStayHeadersV11225_(sheet,false);
    if (!cols.stayId || !cols.mutationId) throw new Error('Stable booking identity is unavailable.');
    var result = {mode:store.mode,postgresReady:true,rollbackDestinationReady:true};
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
  return bookingPgOwnerLock_(function(properties) {
    if (bookingPgStore_().mode !== 'sheets') throw new Error('Booking PostgreSQL is already enabled or restoring Sheets.');
    bookingPgPreflight_();
    var sheet = getTargetSheet_(), cols = stableStayHeadersV11225_(sheet,false);
    if (!cols.stayId || !cols.mutationId) throw new Error('Stable booking identity is unavailable.');
    stayMutationReceiptSheetV11225_();
    var store = {mode:'postgres',epoch:Utilities.getUuid()};
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(bookingPgSheetIdentity_(sheet))]);
    bookingPgVerifyEpoch_(store,sheet);
    properties.setProperty(BOOKING_PG_STORAGE_,JSON.stringify(store));
    var result = {mode:'postgres',rollbackDestinationReady:true};
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveBookingWritesToSheets() {
  return bookingPgOwnerLock_(function(properties) {
    var store = bookingPgStore_();
    if (store.mode === 'sheets') {
      var receipt = properties.getProperty('PALZ_BOOKING_WRITES_ROLLBACK_RECEIPT');
      return {mode:'sheets',alreadyOnSheets:true,receipt:receipt ? JSON.parse(receipt) : null};
    }
    store.mode = 'rollback';
    properties.setProperty(BOOKING_PG_STORAGE_,JSON.stringify(store));
    var sheet = getTargetSheet_();
    bookingPgVerifyEpoch_(store,sheet);
    var receiptSheet = stayMutationReceiptSheetV11225_(), journal = bookingPgRead_(store);
    var recovered = 0;
    journal.forEach(function(plan) {
      var receipt = bookingPgReadReceipt_(receiptSheet,plan.id);
      if (bookingPgVerifyReceipt_(receipt,plan)) return;
      if (plan.action === 'create_boarding') recoverCreatedStayMutationV11225_(receiptSheet,receipt,sheet);
      else recoverStayMutationV11225_(receiptSheet,receipt,sheet);
      if (!bookingPgVerifyReceipt_(bookingPgReadReceipt_(receiptSheet,plan.id),plan)) {
        throw new Error('A restored booking receipt did not verify. Edits remain paused.');
      }
      recovered++;
    });
    if (JSON.stringify(journal) !== JSON.stringify(bookingPgRead_(store))) {
      throw new Error('The booking journal changed during restore. Edits remain paused.');
    }
    var captured = new Set(journal.map(function(plan) {return plan.id;}));
    var last = receiptSheet.getLastRow(), cancelled = 0;
    if (last > 1) {
      receiptSheet.getRange(2,1,last-1,STAY_RECEIPT_HEADERS_V11225_.length).getValues().forEach(function(values,index) {
        if (String(values[3]) !== 'pending' || !bookingPgAction_(String(values[1]))) return;
        var receipt = getStayMutationReceiptV11225_(receiptSheet,index+2);
        if (bookingPgEpochForReceipt_(receipt) !== store.epoch || captured.has(receipt.id)) return;
        var row = findStayRowByIdV11225_(sheet,receipt.stayId);
        var cols = stableStayHeadersV11225_(sheet,false);
        if (row >= 2 && (receipt.action === 'create_boarding' ||
            String(sheet.getRange(row,cols.mutationId).getValue() || '') === receipt.id)) {
          throw new Error('A booking has a Sheets write without a matching PostgreSQL revision. Edits remain paused.');
        }
        receipt.state = 'aborted';
        writeStayMutationReceiptV11225_(receiptSheet,receipt.row,receipt);
        cancelled++;
      });
    }
    invalidateWaffleForAction_('update_boarding_dates');
    var proof = {verifiedRevisions:journal.length,recovered:recovered,cancelledBeforeCommit:cancelled,verifiedAt:new Date().toISOString()};
    properties.setProperty('PALZ_BOOKING_WRITES_ROLLBACK_RECEIPT',JSON.stringify(proof));
    properties.deleteProperty(BOOKING_PG_STORAGE_);
    var result = {mode:'sheets',receipt:proof};
    console.log(JSON.stringify(result));
    return result;
  });
}
