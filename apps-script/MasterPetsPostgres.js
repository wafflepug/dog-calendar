var MASTER_PG_ACTION_ = 'save_dog_master_profile';

function masterPgEnabled_(action) {
  var mode = bookingPgStore_(action).mode;
  if (mode === 'rollback') throw new Error('Master profile and returning pet edits are paused during rollback.');
  return mode === 'postgres';
}

function masterPgSheet_(book) {
  var name = PropertiesService.getScriptProperties().getProperty('DOG_MASTER_SHEET_NAME') || 'Dog_Master_Profiles';
  var sheet = book.getSheetByName(name.trim());
  if (!sheet || JSON.stringify(bookingPgHeader_(sheet)) !== JSON.stringify(getDogMasterHeaders_())) {
    throw new Error('The master profile worksheet is missing or its layout changed.');
  }
  return sheet;
}

function masterPgLinks_(sheet) {
  var rows = sheet.getDataRange().getValues(), cols = stableStayHeadersV11225_(sheet,false);
  var dogCols = v108DogIdentityColumns_(sheet,false);
  if (!cols.stayId || !cols.mutationId || dogCols.id < 0 || dogCols.number < 0) throw new Error('Stable booking identity is unavailable.');
  var master = masterPgSheet_(sheet.getParent()), profiles = new Set(), links = [], ids = new Set(), skipped = 0;
  var numbers = new Map(), conflicts = new Set(), dogNumbers = new Map();
  master.getDataRange().getValues().slice(1).forEach(function(row) {
    var key = String(row[1] || '').trim();
    if (!key) return;
    if (profiles.has(key)) throw new Error('Duplicate master profile key.');
    profiles.add(key);
  });
  rows.forEach(function(row,index) {
    if (!index || String(row[11]).trim().toLowerCase() === 'meet & greet') return;
    var stayId = stableStayIdAtV11225_(rows,index).toLowerCase(), dog = v108DogIdentityAt_(rows,index);
    if (!validStayIdV11225_(stayId) || !dog.dogId || !dog.dogNumber) {skipped++; return;}
    if (ids.has(stayId)) throw new Error('Duplicate linked Stay ID.');
    ids.add(stayId);
    var number = dog.dogNumber.replace(/^#/,'');
    if (!/^\d+$/.test(number) || (numbers.has(number) && numbers.get(number) !== dog.dogId) ||
        (dogNumbers.has(dog.dogId) && dogNumbers.get(dog.dogId) !== number)) conflicts.add(number);
    numbers.set(number,dog.dogId);
    dogNumbers.set(dog.dogId,number);
    links.push([stayId,dog.dogId,dog.dogNumber,profiles.has('dog|'+dog.dogId)]);
  });
  return {numberedStays:links.length,withMaster:links.filter(function(link) {return link[3];}).length,
    otherRows:skipped,profiles:profiles.size,numberConflicts:conflicts.size,
    fingerprint:canonicalStayMutationPayloadV11225_(links.sort())};
}

function masterPgSave_(sheet,data,cells,dogId,stayKey) {
  var bookings = getTargetSheet_(), rows = bookings.getDataRange().getValues();
  var identity = resolveCareBookingIdentity_(stayKey,data.stayId || '',dogId,rows);
  if (!identity.ok || !validStayIdV11225_(identity.identity.stayId) || !validStayIdV11225_(dogId) ||
      cells[1] !== 'dog|'+dogId || cells.some(function(cell) {return /^=/.test(String(cell));})) {
    throw new Error('Select a verified numbered pet before saving its master profile.');
  }
  var pet = v108DogIdentityAt_(rows,findStayRowByIdV11225_(bookings,identity.identity.stayId)-1);
  if (pet.dogId !== dogId || !/^#?\d+$/.test(pet.dogNumber)) {
    throw new Error('This pet needs a Dog Number.');
  }
  if (sheet.getDataRange().getValues().filter(function(r) {return r[1] === cells[1];}).length > 1) {
    throw new Error('Duplicate master profile key.');
  }
  var row = findDogMasterRow_(sheet,cells[1]);
  var before = row < 2 ? null : sheet.getRange(row,1,1,cells.length).getValues()[0];
  masterPgCommit_(sheet,data,identity.identity.stayId,{key:cells[1],dogId:dogId,before:before,after:cells});
}

function masterPgLink_(sheet,row,data,changes,care) {
  var rows = sheet.getDataRange().getValues(), stayId = stableStayIdAtV11225_(rows,row-1);
  var dogId = data.targetDogId || data.dogId, before = auditBookingSnapshotFromSheetRow_(sheet,row);
  var identity = v108DogIdentityAt_(rows,row-1), key = makeGuestStayKey_(before.dogName,before.startDate,before.endDate);
  if (!validStayIdV11225_(stayId) || !validStayIdV11225_(dogId) || findStayRowByIdV11225_(sheet,stayId) !== row) {
    throw new Error('The returning stay needs a unique Stay ID.');
  }
  var state = readCareRecordIdentityState_(getBelongingsSheetReadOnly_());
  var intake = sheet.getParent().getSheetByName((PropertiesService.getScriptProperties().getProperty('INTAKE_SHEET_NAME') || 'Dog_Intake_Records').trim());
  if (!state.ok || (state.byKey[key] || []).length || (care && (state.byKey[care.stayKey] || []).length) ||
      state.rows.some(function(r) {return r.stayId === stayId.toLowerCase();}) ||
      (intake && intake.getDataRange().getValues().some(function(r) {
        return r[5] === key || String(r[18] || '').toLowerCase() === stayId.toLowerCase() || (care && r[5] === care.stayKey);
      }))) throw new Error('Review the linked intake or care record before changing this pet identity.');
  var source = data.sourceStayId ? findStayRowByIdV11225_(sheet,data.sourceStayId)-1 : latestV108DogRowForId_(rows,dogId);
  var sourceId = stableStayIdAtV11225_(rows,source);
  if (!validStayIdV11225_(sourceId) || sourceId === stayId || findStayRowByIdV11225_(sheet,sourceId) !== source+1 ||
      !resolveCareBookingIdentity_(key,stayId,identity.dogId,rows).ok) {
    throw new Error('The returning pet or source stay could not be verified.');
  }
  var columns = v108DogIdentityColumns_(sheet,false);
  if (columns.id < 0 || columns.number < 0 || changes[columns.id+1] !== dogId ||
      !/^#?[0-9]+$/.test(changes[columns.number+1])) throw new Error('Invalid returning pet identity.');
  var original = {};
  Object.keys(changes).forEach(function(col) {original[col] = rows[row-1][col-1];});
  masterPgCommit_(sheet,data,stayId,{dogId:dogId,number:changes[columns.number+1],sourceId:sourceId,
    before:original,after:changes,care:care,marker:rows[row-1][stableStayHeadersV11225_(sheet,false).mutationId-1],
    fingerprint:v108DogLinkFingerprint_(rows[row-1]),start:before.startDate,end:before.endDate});
}

function masterPgCommit_(sheet,data,stayId,snapshot) {
  var store = bookingPgStore_(data.action);
  if (store.mode !== 'postgres') throw new Error('The profile storage setting changed.');
  var id = String(data.clientMutationId || Utilities.getUuid());
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid profile save ID.');
  var plan = {id:id,action:data.action,stayId:stayId,target:bookingPgSheetIdentity_(sheet),header:bookingPgHeader_(sheet),
    digest:canonicalStayMutationPayloadV11225_(data),snapshot:snapshot};
  plan = JSON.parse(JSON.stringify(plan));
  var props = PropertiesService.getScriptProperties();
  props.setProperty('PALZ_MASTER_PETS_PENDING',id);
  bookingPgInsert_(store,plan);
  masterPgProject_(plan);
  props.deleteProperty('PALZ_MASTER_PETS_PENDING');
}

function masterPgRetry_(data) {
  var props = PropertiesService.getScriptProperties(), pending = props.getProperty('PALZ_MASTER_PETS_PENDING');
  if (pending && pending !== data.clientMutationId) throw new Error('A pet save is pending verification. Complete rollback before editing.');
  if (!data.clientMutationId) return null;
  var plan = bookingPgRead_(bookingPgStore_(data.action),String(data.clientMutationId))[0];
  if (!plan) return null;
  if (plan.action !== data.action || plan.digest !== canonicalStayMutationPayloadV11225_(data)) {
    throw new Error('The save ID was reused with different pet details.');
  }
  masterPgProject_(plan);
  if (pending) props.deleteProperty('PALZ_MASTER_PETS_PENDING');
  var snapshot = plan.snapshot;
  var result = {result:'success',action:plan.action,duplicate:true,stayId:plan.stayId,dogId:snapshot.dogId,
    dogNumber:snapshot.number,clientMutationId:plan.id};
  if (snapshot.key) result.record = getDogMasterProfile_({dogId:snapshot.dogId});
  if (plan.action === 'link_returning_potential') {
    var booking = getTargetSheet_();
    var saved = auditBookingSnapshotFromSheetRow_(booking,findStayRowByIdV11225_(booking,plan.stayId));
    result.stayKey = makeGuestStayKey_(saved.dogName,saved.startDate,saved.endDate);
    result.dogName = saved.dogName;
    result.bookingType = saved.bookingType;
    result.copiedCare = !!snapshot.care;
    result.hasPhoto = !!(snapshot.care && snapshot.care.primary);
  }
  return result;
}

function masterPgProject_(plan) {
  var bookings = getTargetSheet_(), snapshot = plan.snapshot;
  var sheet = snapshot.key ? masterPgSheet_(bookings.getParent()) : bookings;
  bookingPgAssertTarget_(sheet,plan);
  var row = findStayRowByIdV11225_(bookings,plan.stayId);
  if (row < 2) throw new Error('The linked stay is missing. Review before restoring.');
  var rows = bookings.getDataRange().getValues(), identity = v108DogIdentityAt_(rows,row-1);
  if (snapshot.key) {
    if (identity.dogId !== snapshot.dogId || snapshot.key !== 'dog|'+identity.dogId) throw new Error('Master profile identity changed.');
    var target = findDogMasterRow_(sheet,snapshot.key);
    var read = function() {return target < 2 ? null : sheet.getRange(target,1,1,snapshot.after.length).getValues()[0];};
    var current = read();
    if (JSON.stringify(current) !== JSON.stringify(snapshot.after)) {
      if (JSON.stringify(current) !== JSON.stringify(snapshot.before)) throw new Error('The master profile changed. The competing record was kept.');
      if (target < 2) target = sheet.getLastRow()+1;
      var values = snapshot.after.slice();
      values[0] = new Date(values[0]);
      phoneTextCell_(sheet,target,6);
      bookingRecordWrite_('pets',sheet,target,values,false,plan.id);
      SpreadsheetApp.flush();
    }
    if (JSON.stringify(read()) !== JSON.stringify(snapshot.after)) throw new Error('Master profile readback failed.');
    return;
  }
  var source = findStayRowByIdV11225_(sheet,snapshot.sourceId);
  var sourceIdentity = v108DogIdentityAt_(rows,source-1);
  if (source < 2 || !isConfirmedStayBookingTypeV11225_(rows[source-1][11]) || sourceIdentity.dogId !== snapshot.dogId ||
      sourceIdentity.dogNumber.replace(/^#/,'') !== snapshot.number.replace(/^#/,'')) {
    throw new Error('The source pet changed. The competing record was kept.');
  }
  var columns = stableStayHeadersV11225_(sheet,false);
  var marker = rows[row-1][columns.mutationId-1];
  var matches = function(values,expected) {
    return Object.keys(expected).every(function(key) {return values[key-1] === expected[key];});
  };
  if (marker !== plan.id) {
    if (marker !== snapshot.marker || !matches(rows[row-1],snapshot.before) ||
        v108DogLinkFingerprint_(rows[row-1]) !== snapshot.fingerprint) {
      throw new Error('The returning stay changed. The competing record was kept.');
    }
    updateStableStayRowV11225_(sheet,row,snapshot.after,plan.id);
    SpreadsheetApp.flush();
  }
  var saved = sheet.getDataRange().getValues();
  var linked = v108DogIdentityAt_(saved,row-1);
  if (saved[row-1][columns.mutationId-1] !== plan.id || !matches(saved[row-1],snapshot.after) ||
      linked.dogId !== snapshot.dogId || linked.dogNumber !== snapshot.number ||
      stableStayIdAtV11225_(saved,row-1) !== plan.stayId) throw new Error('Returning stay link failed verification.');
  if (snapshot.care) masterPgCare_(snapshot.care);
}

function masterPgCare_(care) {
  var sheet = getBelongingsSheet_();
  var read = function() {return readBelongingsRecords_(sheet,[care.stayKey])[0];};
  var existing = read();
  if (!existing) {
    var state = readCareRecordIdentityState_(sheet);
    if (!state.ok || (state.byKey[care.stayKey] || []).length ||
        state.rows.some(function(record) {return record.stayId === care.stayId;})) {
      throw new Error('A competing care record was kept.');
    }
    var row = upsertBelongingsRecord_(sheet,{
      stayId:care.stayId,dogId:care.dogId,stayKey:care.stayKey,dogName:care.dogName,
      startDate:care.startDate,endDate:care.endDate,intakeAttributes:care.attributes,
      intakeAttributesSource:'Copied from previous stay',riskFlags:care.risks
    });
    var media = {};
    if (care.primary) media[30] = JSON.stringify(care.primary);
    if (care.gallery.length) media[33] = JSON.stringify(care.gallery);
    if (Object.keys(media).length) carePgWrite_('care',sheet,row,media);
    SpreadsheetApp.flush();
    existing = read();
  }
  if (!existing || existing.stayId !== care.stayId || existing.dogId !== care.dogId ||
      Object.keys(care.attributes).some(function(key) {return JSON.stringify(existing.intakeAttributes[key]) !== JSON.stringify(care.attributes[key]);}) ||
      Object.keys(care.risks).some(function(key) {return care.risks[key] && !existing.riskFlags[key];}) ||
      (care.primary && (!existing.dogPhoto || existing.dogPhoto.id !== care.primary.id)) ||
      care.gallery.some(function(photo) {return !existing.dogPhotoGallery.some(function(item) {return photo.id === item.id;});})) {
    throw new Error('The returning pet care record did not verify. Review before retrying.');
  }
}

function verifyLiveMasterPetsPostgres() {
  return bookingPgOwnerLock_(function() {
    bookingPgPreflight_();
    var sheet = getTargetSheet_(), store = bookingPgStore_(MASTER_PG_ACTION_);
    var result = {mode:store.mode,postgresReady:true,rollbackDestinationReady:true,links:masterPgLinks_(sheet)};
    if (store.epoch) {
      bookingPgVerifyEpoch_(store,sheet);
      result.revisions = bookingPgRead_(store).length;
      result.pending = PropertiesService.getScriptProperties().getProperty('PALZ_MASTER_PETS_PENDING') ? 1 : 0;
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveMasterPetsPostgres() {
  return bookingPgOwnerLock_(function(properties) {
    if (bookingPgStore_(MASTER_PG_ACTION_).mode !== 'sheets') throw new Error('Master storage already active.');
    bookingPgPreflight_();
    var sheet = getTargetSheet_();
    if (masterPgLinks_(sheet).numberConflicts) throw new Error('Review duplicate Dog Numbers first.');
    var store = {mode:'postgres',epoch:Utilities.getUuid()};
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(bookingPgSheetIdentity_(sheet))]);
    bookingPgVerifyEpoch_(store,sheet);
    properties.setProperty(bookingPgProperty_(MASTER_PG_ACTION_),JSON.stringify(store));
    var result = {mode:'postgres',rollbackDestinationReady:true};
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveMasterPetsToSheets() {
  return bookingPgOwnerLock_(function(properties) {
    var store = bookingPgStore_(MASTER_PG_ACTION_);
    if (!store.epoch) return {mode:'sheets',alreadyOnSheets:true};
    store.mode = 'rollback';
    properties.setProperty(store.property,JSON.stringify(store));
    var sheet = getTargetSheet_();
    bookingPgVerifyEpoch_(store,sheet);
    var journal = bookingPgRead_(store), latest = new Map();
    journal.forEach(function(plan) {latest.set(plan.snapshot.key || plan.stayId,plan);});
    latest.forEach(masterPgProject_);
    var links = masterPgLinks_(sheet);
    if (JSON.stringify(journal) !== JSON.stringify(bookingPgRead_(store))) throw new Error('Journal changed during restore.');
    invalidateWaffleForAction_(MASTER_PG_ACTION_);
    invalidateWaffleForAction_('link_stay_to_dog');
    invalidateWaffleForAction_('link_returning_potential');
    var proof = {verifiedRevisions:journal.length,verifiedRows:latest.size,links:links,verifiedAt:new Date().toISOString()};
    properties.setProperty('PALZ_MASTER_PETS_ROLLBACK_RECEIPT',JSON.stringify(proof));
    properties.deleteProperty('PALZ_MASTER_PETS_PENDING');
    properties.deleteProperty(store.property);
    return {mode:'sheets',receipt:proof};
  });
}
