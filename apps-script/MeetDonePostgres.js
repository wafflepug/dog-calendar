var MEET_DONE_STORAGE_ = 'PALZ_MEET_DONE_STORAGE';
var MEET_DONE_ROLLBACK_ = 'PALZ_MEET_DONE_ROLLBACK_RECEIPT';
var MEET_DONE_ACTION_ = 'mark_meet_greet_done';
var MEET_DONE_HEADER_ = ['Appointment key','Date','Stay ID','Mutation ID','Completed at'];

function meetDoneSheet_(create) {
  var book = getTargetSheet_().getParent();
  var sheet = book.getSheetByName('Meet_Greet_Completions');
  if (!sheet && create) {
    sheet = book.insertSheet('Meet_Greet_Completions');
    sheet.appendRow(MEET_DONE_HEADER_);
    sheet.setFrozenRows(1);
  }
  if (!sheet || JSON.stringify(bookingPgHeader_(sheet)) !== JSON.stringify(MEET_DONE_HEADER_)) {
    throw new Error('Meet & Greet completion sheet is unavailable or has changed.');
  }
  return sheet;
}

function meetDoneRows_(sheet) {
  var rows = sheet.getDataRange().getValues().slice(1);
  var keys = new Set(), ids = new Set();
  rows.forEach(function(row) {
    if (!row[0] || !row[3] || keys.has(row[0]) || ids.has(row[3])) {
      throw new Error('Duplicate or incomplete Meet & Greet acknowledgement.');
    }
    keys.add(row[0]);
    ids.add(row[3]);
  });
  return rows;
}

function meetDoneEnabled_() {
  var props = PropertiesService.getScriptProperties();
  return !!(props.getProperty(MEET_DONE_STORAGE_) || props.getProperty(MEET_DONE_ROLLBACK_));
}

function readMeetDoneToday_() {
  if (!meetDoneEnabled_()) return {mode:'local'};
  var day = todayPostgresToday_();
  var rows = meetDoneRows_(meetDoneSheet_(false));
  return {mode:bookingPgStore_(MEET_DONE_ACTION_).mode,day:day,
    keys:rows.filter(function(row) {return row[1] === day;}).map(function(row) {return row[0];})};
}

function meetDoneKey_(date,stayId,name) {
  return JSON.stringify([date,stayId ? 'id:'+stayId.toLowerCase() : 'name:'+name.trim().toLowerCase()]);
}

function meetDoneProject_(sheet,plan) {
  bookingPgAssertTarget_(sheet,plan);
  var expected = plan.snapshot.row;
  if (plan.action !== MEET_DONE_ACTION_ || expected[3] !== plan.id || expected[2] !== plan.stayId ||
      expected[1] !== plan.dates[0] || !validStayIdV11225_(plan.stayId)) {
    throw new Error('The completion journal has conflicting identity.');
  }
  var rows = meetDoneRows_(sheet);
  var index = rows.findIndex(function(row) {return row[0] === expected[0] || row[3] === plan.id;});
  if (index < 0) {
    index = rows.length;
    var target = sheet.getRange(index+2,1,1,MEET_DONE_HEADER_.length);
    target.setNumberFormat('@').setValues([expected]);
    SpreadsheetApp.flush();
  }
  var range = sheet.getRange(index+2,1,1,MEET_DONE_HEADER_.length);
  if (JSON.stringify(range.getValues()[0]) !== JSON.stringify(expected) || range.getFormulas()[0].some(Boolean)) {
    throw new Error('The saved completion differs from PostgreSQL. The competing row was kept.');
  }
  return {result:'success',action:MEET_DONE_ACTION_,completed:true,key:expected[0],date:expected[1],
    clientMutationId:plan.id,completedAt:expected[4]};
}

function markMeetDone_(data) {
  var id = String(data.clientMutationId || '').trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || !meetDoneEnabled_()) throw new Error('Refresh Today before marking this appointment done.');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('Another appointment is being saved. Try again shortly.');
  try {
    var store = bookingPgStore_(MEET_DONE_ACTION_);
    if (store.mode === 'rollback') throw new Error('Acknowledgements are paused during rollback.');
    var sheet = meetDoneSheet_(false), rows = meetDoneRows_(sheet);
    var day = String(data.originalStartDate || ''), name = String(data.originalDogName || '').trim();
    var stayId = String(data.stayId || '').trim().toLowerCase();
    var key = meetDoneKey_(day,stayId,name);
    var digest = canonicalStayMutationPayloadV11225_(data);
    if (store.epoch) {
      var journal = bookingPgRead_(store);
      var existing = journal.find(function(plan) {return plan.id === id;});
      if (existing) {
        if (existing.digest !== digest) throw new Error('Save ID reused with different appointment details.');
        return meetDoneProject_(sheet,existing);
      }
      journal.forEach(function(plan) {
        if (!rows.some(function(row) {return JSON.stringify(row) === JSON.stringify(plan.snapshot.row);})) {
          throw new Error('A completion is awaiting recovery. Retry the original acknowledgement.');
        }
      });
    }
    if (day !== todayPostgresToday_() || !name) throw new Error('Only today’s Meet & Greets can be marked done.');
    var bookings = getTargetSheet_(), values = bookings.getDataRange().getValues();
    var index = findMeetGreetForEdit_(bookings,values,data);
    var actualId = stableStayIdAtV11225_(values,index-1).toLowerCase();
    if (actualId !== stayId) throw new Error('The appointment changed. Refresh Today.');
    if (!stayId && values.slice(1).filter(function(row) {
      return String(row[11]).trim().toLowerCase() === 'meet & greet' &&
        normalizeDateValue_(row[3]) === day && String(row[1]).trim().toLowerCase() === name.toLowerCase();
    }).length !== 1) throw new Error('This appointment is ambiguous. Refresh Today.');
    var prior = rows.find(function(row) {return row[0] === key || row[3] === id;});
    if (prior) {
      if (prior[0] !== key) throw new Error('Save ID reused with a different appointment.');
      return {result:'success',action:MEET_DONE_ACTION_,completed:true,key:key,date:day,
        clientMutationId:id,completedAt:prior[4],duplicate:true};
    }
    var identity = stayId || Utilities.getUuid();
    var plan = {id:id,stayId:identity,action:MEET_DONE_ACTION_,digest:digest,target:bookingPgSheetIdentity_(sheet),
      header:MEET_DONE_HEADER_,dates:[day,day],snapshot:{row:[key,day,identity,id,new Date().toISOString()]}};
    if (store.epoch) bookingPgInsert_(store,plan);
    return meetDoneProject_(sheet,plan);
  } finally {lock.releaseLock();}
}

function verifyLiveMeetDonePostgres() {
  return bookingPgOwnerLock_(function() {
    bookingPgPreflight_();
    var store = bookingPgStore_(MEET_DONE_ACTION_);
    var result = {mode:store.mode,postgresReady:true,rollbackDestinationReady:true};
    if (store.epoch) {
      var sheet = meetDoneSheet_(false);
      bookingPgVerifyEpoch_(store,sheet);
      var rows = meetDoneRows_(sheet), journal = bookingPgRead_(store);
      result.revisions = journal.length;
      result.pending = journal.filter(function(plan) {
        return !rows.some(function(row) {return JSON.stringify(row) === JSON.stringify(plan.snapshot.row);});
      }).length;
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveMeetDonePostgres() {
  return bookingPgOwnerLock_(function(props) {
    if (bookingPgStore_(MEET_DONE_ACTION_).mode !== 'sheets') throw new Error('Meet & Greet completion storage is already active.');
    bookingPgPreflight_();
    var sheet = meetDoneSheet_(true);
    meetDoneRows_(sheet);
    var store = {mode:'postgres',epoch:Utilities.getUuid()};
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(bookingPgSheetIdentity_(sheet))]);
    bookingPgVerifyEpoch_(store,sheet);
    props.setProperty(MEET_DONE_STORAGE_,JSON.stringify(store));
    var result = {mode:'postgres',rollbackDestinationReady:true};
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveMeetDoneToSheets() {
  return bookingPgOwnerLock_(function(props) {
    var store = bookingPgStore_(MEET_DONE_ACTION_);
    if (!store.epoch) return {mode:'sheets',alreadyOnSheets:true};
    store.mode = 'rollback';
    props.setProperty(MEET_DONE_STORAGE_,JSON.stringify(store));
    var sheet = meetDoneSheet_(false);
    bookingPgVerifyEpoch_(store,sheet);
    var journal = bookingPgRead_(store);
    journal.forEach(function(plan) {meetDoneProject_(sheet,plan);});
    if (JSON.stringify(journal) !== JSON.stringify(bookingPgRead_(store))) throw new Error('Journal changed during restore.');
    var proof = {verifiedRevisions:journal.length,verifiedAt:new Date().toISOString()};
    props.setProperty(MEET_DONE_ROLLBACK_,JSON.stringify(proof));
    props.deleteProperty(MEET_DONE_STORAGE_);
    return {mode:'sheets',receipt:proof};
  });
}
