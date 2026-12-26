var HOST_PREF_ACTION_ = 'save_dog_host_again';
var HOST_PREF_HEADER_ = ['Dog ID','Would Host Again'];
var HOST_PREF_SHEETS_ = 'PALZ_HOST_PREF_SHEETS';

function hostPrefSheet_(create) {
  var book = getTargetSheet_().getParent();
  var sheet = book.getSheetByName('Would_Host_Again');
  if (!sheet && create) {
    sheet = book.insertSheet('Would_Host_Again');
    sheet.appendRow(HOST_PREF_HEADER_);
    sheet.setFrozenRows(1);
  }
  if (!sheet || JSON.stringify(bookingPgHeader_(sheet)) !== JSON.stringify(HOST_PREF_HEADER_)) {
    throw new Error('The Would Host Again worksheet is unavailable or has changed.');
  }
  return sheet;
}

function hostPrefGrid_(choices) {
  return [HOST_PREF_HEADER_].concat(Array.from(choices.keys()).sort().map(function(id) {
    return [id,choices.get(id) ? 'Yes' : 'No'];
  }));
}

function hostPrefSheetChoices_(sheet) {
  var choices = new Map(), range = sheet.getRange(1,1,sheet.getLastRow(),2);
  if (range.getFormulas().some(function(row) {return row.some(Boolean);})) throw new Error('Unexpected preference formula.');
  range.getValues().slice(1).forEach(function(row) {
    if (!validStayIdV11225_(row[0]) || row[0] !== row[0].toLowerCase() || choices.has(row[0]) ||
        !['Yes','No'].includes(row[1])) throw new Error('Invalid or duplicate Dog ID in preference sheet.');
    choices.set(row[0],row[1] === 'Yes');
  });
  return choices;
}

function hostPrefLegacy_(properties) {
  var stored = properties.getProperties(), choices = new Map(), prefix = 'PALZ_HOST_AGAIN_';
  Object.keys(stored).forEach(function(key) {
    if (key.indexOf(prefix) !== 0) return;
    var id = key.slice(prefix.length);
    if (!validStayIdV11225_(id) || id !== id.toLowerCase() || stored[key] !== 'true') {
      throw new Error('A saved host preference needs review.');
    }
    choices.set(id,true);
  });
  return choices;
}

function hostPrefSource_(properties) {
  return properties.getProperty(HOST_PREF_SHEETS_) ? hostPrefSheetChoices_(hostPrefSheet_(false)) : hostPrefLegacy_(properties);
}

function hostPrefState_(store) {
  var journal = bookingPgRead_(store), choices = new Map(), seen = new Set();
  var baseline = journal[0];
  if (!baseline || baseline.id !== store.epoch || baseline.stayId !== store.epoch ||
      !Array.isArray(baseline.snapshot.initial)) throw new Error('Missing preference checkpoint.');
  baseline.snapshot.initial.forEach(function(pair) {
    if (!validStayIdV11225_(pair[0]) || choices.has(pair[0]) || typeof pair[1] !== 'boolean') {
      throw new Error('Invalid preference checkpoint.');
    }
    choices.set(pair[0],pair[1]);
  });
  var initial = hostPrefGrid_(choices);
  journal.forEach(function(plan,index) {
    if (seen.has(plan.id) || JSON.stringify(plan.target) !== JSON.stringify(baseline.target) ||
        JSON.stringify(plan.header) !== JSON.stringify(HOST_PREF_HEADER_)) throw new Error('Preference journal conflict.');
    seen.add(plan.id);
    if (!index) return;
    var id = plan.stayId, change = plan.snapshot;
    if (!validStayIdV11225_(id) || id !== change.dogId || change.before !== (choices.get(id) === true) ||
        typeof change.liked !== 'boolean') throw new Error('Preference journal has an invalid Dog ID or prior value.');
    choices.set(id,change.liked);
  });
  return {initial:initial,choices:choices,journal:journal};
}

function hostPrefWriteSheet_(sheet,choices) {
  var grid = hostPrefGrid_(choices);
  sheet.getRange(1,1,grid.length,2).setNumberFormat('@').setValues(grid);
  SpreadsheetApp.flush();
  if (JSON.stringify(hostPrefGrid_(hostPrefSheetChoices_(sheet))) !== JSON.stringify(grid)) {
    throw new Error('Preference readback failed. Review before retrying.');
  }
}

function hostedDogPreference_(data,write,store) {
  if (write && store.mode === 'rollback') throw new Error('Host preferences are paused during rollback.');
  var state = store.epoch ? hostPrefState_(store) : null;
  var sheet = state ? null : hostPrefSheet_(false);
  var choices = state ? state.choices : hostPrefSheetChoices_(sheet);
  if (!write && Array.isArray(data.dogIds)) {
    return {result:'success',likedDogIds:data.dogIds.slice(0,40).map(function(id) {
      return String(id).toLowerCase();
    }).filter(function(id) {return choices.get(id) === true;})};
  }
  var id = String(data.dogId || '').trim().toLowerCase();
  if (!validStayIdV11225_(id)) throw new Error('A valid Dog ID is required.');
  if (write) {
    if (typeof data.liked !== 'boolean') throw new Error('Choose whether you would host this pet again.');
    resolveV108DogRows_(getTargetSheet_().getDataRange().getValues(),{dogId:id},'saving host preference');
    var op = String(data.clientMutationId || Utilities.getUuid());
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(op)) throw new Error('Invalid preference save ID.');
    var prior = state && state.journal.find(function(plan) {return plan.id === op;});
    if (prior && (prior.stayId !== id || prior.snapshot.liked !== data.liked)) throw new Error('Preference save ID reused.');
    if (!prior && (choices.get(id) === true) !== data.liked) {
      if (state) {
        var plan = {id:op,action:HOST_PREF_ACTION_,stayId:id,target:state.journal[0].target,header:HOST_PREF_HEADER_,
          snapshot:{dogId:id,before:choices.get(id) === true,liked:data.liked}};
        bookingPgInsert_(store,plan);
        choices = hostPrefState_(store).choices;
      } else {
        choices.set(id,data.liked);
        hostPrefWriteSheet_(sheet,choices);
      }
      if (choices.get(id) !== data.liked) throw new Error('The saved host preference did not verify.');
    }
  }
  return {result:'success',dogId:id,liked:choices.get(id) === true};
}

function hostPrefProof_(choices) {
  var ids = Array.from(choices.keys()).filter(function(id) {return choices.get(id);}).sort();
  var rows = getTargetSheet_().getDataRange().getValues();
  var known = new Set();
  rows.forEach(function(row,index) {
    if (index && isConfirmedStayBookingTypeV11225_(row[11])) {
      var id = v108DogIdentityAt_(rows,index).dogId;
      if (id) known.add(id.toLowerCase());
    }
  });
  return {liked:ids.length,knownDogIds:known.size,unmatched:ids.filter(function(id) {return !known.has(id);}).length,
    fingerprint:canonicalStayMutationPayloadV11225_(ids)};
}

function verifyLiveHostAgainPostgres() {
  return bookingPgOwnerLock_(function(properties) {
    bookingPgPreflight_();
    var store = bookingPgStore_(HOST_PREF_ACTION_);
    var source = hostPrefProof_(hostPrefSource_(properties));
    var result = {mode:store.epoch ? store.mode : properties.getProperty(HOST_PREF_SHEETS_) ? 'sheets' : 'properties',
      postgresReady:true,preferences:source};
    if (store.epoch) {
      var sheet = hostPrefSheet_(false), state = hostPrefState_(store);
      bookingPgVerifyEpoch_(store,sheet);
      bookingPgAssertTarget_(sheet,state.journal[0]);
      result.preferences = hostPrefProof_(state.choices);
      result.matchesSource = result.preferences.fingerprint === source.fingerprint;
      result.revisions = state.journal.length-1;
      result.rollbackDestinationReady = JSON.stringify(hostPrefGrid_(hostPrefSheetChoices_(sheet))) === JSON.stringify(state.initial);
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveHostAgainPostgres() {
  return bookingPgOwnerLock_(function(properties) {
    if (bookingPgStore_(HOST_PREF_ACTION_).epoch) throw new Error('Host preference storage already active.');
    bookingPgPreflight_();
    var choices = hostPrefSource_(properties), sheet = hostPrefSheet_(true);
    var existing = hostPrefSheetChoices_(sheet);
    if (existing.size && JSON.stringify(hostPrefGrid_(existing)) !== JSON.stringify(hostPrefGrid_(choices))) {
      throw new Error('The preference worksheet contains a competing checkpoint.');
    }
    hostPrefWriteSheet_(sheet,choices);
    var store = {mode:'postgres',epoch:Utilities.getUuid(),property:bookingPgProperty_(HOST_PREF_ACTION_)};
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(bookingPgSheetIdentity_(sheet))]);
    bookingPgVerifyEpoch_(store,sheet);
    bookingPgInsert_(store,{id:store.epoch,stayId:store.epoch,action:HOST_PREF_ACTION_,target:bookingPgSheetIdentity_(sheet),
      header:HOST_PREF_HEADER_,snapshot:{initial:Array.from(choices.entries())}});
    var state = hostPrefState_(store);
    if (state.journal.length !== 1 || JSON.stringify(state.initial) !== JSON.stringify(hostPrefGrid_(hostPrefSource_(properties))) ||
        JSON.stringify(state.initial) !== JSON.stringify(hostPrefGrid_(hostPrefSheetChoices_(sheet)))) {
      throw new Error('Host preferences changed during cutover.');
    }
    properties.setProperty(store.property,JSON.stringify(store));
    var result = {mode:'postgres',rollbackDestinationReady:true,preferences:hostPrefProof_(state.choices)};
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveHostAgainToSheets() {
  return bookingPgOwnerLock_(function(properties) {
    var store = bookingPgStore_(HOST_PREF_ACTION_);
    if (!store.epoch) return {mode:properties.getProperty(HOST_PREF_SHEETS_) ? 'sheets' : 'properties'};
    store.mode = 'rollback';
    properties.setProperty(store.property,JSON.stringify(store));
    var sheet = hostPrefSheet_(false), state = hostPrefState_(store);
    bookingPgVerifyEpoch_(store,sheet);
    bookingPgAssertTarget_(sheet,state.journal[0]);
    var current = JSON.stringify(hostPrefGrid_(hostPrefSheetChoices_(sheet)));
    if (current !== JSON.stringify(state.initial) && current !== JSON.stringify(hostPrefGrid_(state.choices))) {
      throw new Error('The preference sheet changed. Competing edits were kept and writes remain paused.');
    }
    hostPrefWriteSheet_(sheet,state.choices);
    if (JSON.stringify(hostPrefState_(store).journal) !== JSON.stringify(state.journal)) throw new Error('Preference journal changed.');
    properties.setProperty(HOST_PREF_SHEETS_,'true');
    properties.deleteProperty(store.property);
    return {mode:'sheets',preferences:hostPrefProof_(state.choices),verifiedRows:state.choices.size};
  });
}
