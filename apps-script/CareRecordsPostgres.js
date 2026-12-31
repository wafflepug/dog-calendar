// Encrypted row journal. The existing booking role has SELECT and INSERT only.
// One scope covers the shared Care grid, including its intake and media columns.
var carePgLockHeld_ = false;
function carePgSettings_(scope) {
  var properties = PropertiesService.getScriptProperties();
  var key = scope === 'handover' ? 'PALZ_HANDOVER_STORAGE' : 'PALZ_CARE_RECORDS_STORAGE';
  var raw = properties.getProperty(key);
  if (!raw) return {mode:'sheets',key:key};
  var store = JSON.parse(raw);
  if (!validStayIdV11225_(store.epoch) || !['postgres','rollback'].includes(store.mode)) {
    throw new Error('Care storage settings require review.');
  }
  store.key = key;
  return store;
}

function carePgTables_(scope) {
  var book = getTargetSheet_().getParent(), props = PropertiesService.getScriptProperties();
  function table(name,headers,privateBook) {
    var parent = privateBook ? palzOwnerCareWorkbook_(false) : book;
    return {book:parent,name:name,headers:headers,sheet:parent && parent.getSheetByName(name)};
  }
  if (scope === 'handover') return {
    times:table('Stay_Handover_Times',['Stay ID','Dog ID','Times JSON','Revision']),
    requests:table('Owner_Handover_Requests',['Stay ID','Dog ID','Request JSON'],true)
  };
  return {
    intake:table((props.getProperty('INTAKE_SHEET_NAME') || 'Dog_Intake_Records').trim(),INTAKE_HEADERS_),
    legacy:table((props.getProperty('LEGACY_INTAKE_SHEET_NAME') || 'Legacy_Intake_Documents').trim(),LEGACY_INTAKE_HEADERS_),
    receipts:table((props.getProperty('INTAKE_SUBMISSION_RECEIPTS_SHEET_NAME') || 'Intake_Submission_Receipts').trim(),INTAKE_SUBMISSION_RECEIPT_HEADERS_),
    care:table((props.getProperty('BELONGINGS_SHEET_NAME') || 'Pet_Belongings').trim(),getBelongingsHeaders_()),
    returns:table('Stay_Belongings_Returns',BELONGINGS_RETURN_HEADERS_),
    links:table('Owner_Stay_Links',PALZ_OWNER_STAY_HEADERS_,true)
  };
}

// Check availability before creating a Drive file or a signed submission
// receipt. The journal still fences any interruption after this probe.
function carePgCheckSubmission_(isIntake) {
  var props = PropertiesService.getScriptProperties();
  var store = carePgSettings_('records');
  var booking = isIntake && typeof bookingRecordsStore_ === 'function' && bookingRecordsStore_();
  if (props.getProperty(store.key+'_PENDING') || store.mode === 'rollback' ||
      (booking && (booking.mode !== 'postgres' || props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') ||
        props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING') || props.getProperty('PALZ_STAY_OPERATIONS_OUTAGE')))) {
    throw Error('A previous save needs verification. Check its status before trying again.');
  }
  if (store.mode !== 'postgres' && !booking) return;
  try {
    var result = bookingPgQuery_('SELECT 1 AS ready',[],true);
    if (result.length === 1 && Number(result[0].ready) === 1) return;
  } catch (_) { /* No submission has been started. */ }
  throw Error((isIntake ? 'Intake submission' : 'Photo upload') +
    ' could not start. Keep your details and retry the same request when the connection returns.');
}

function carePgScope_(kind) {
  return kind === 'times' || kind === 'requests' ? 'handover' : 'records';
}

function carePgCells_(cells) {
  return cells.map(function(value) {
    if (Object.prototype.toString.call(value) === '[object Date]') return {date:value.getTime()};
    if (value === null || value === undefined) return '';
    if (!['string','number','boolean'].includes(typeof value) || (typeof value === 'string' && value.charAt(0) === '=')) {
      throw new Error('Unsupported care record value.');
    }
    return value;
  });
}

function carePgTableRows_(kind,table) {
  var sheet = table.sheet;
  if (!sheet || !sheet.getLastRow()) return [];
  var width = sheet.getLastColumn();
  var range = sheet.getRange(1,1,sheet.getLastRow(),width);
  var rows = range.getValues(), headers = rows.shift();
  if (JSON.stringify(headers.slice(0,table.headers.length)) !== JSON.stringify(table.headers) ||
      (width !== table.headers.length && !(kind === 'care' && width === table.headers.length+2 &&
        headers[width-2] === CARE_RECORD_STAY_ID_HEADER_ && headers[width-1] === CARE_RECORD_DOG_ID_HEADER_))) {
    throw new Error('Unexpected care worksheet layout for '+kind+'.');
  }
  if (range.getFormulas().some(function(row){return row.some(Boolean);})) throw new Error('Check formulas in '+kind+' before switching.');
  var seen = new Set();
  return rows.map(function(row,index) {
    var key = kind === 'legacy' ? row[2] : kind === 'intake' ? row[4] :
      kind === 'receipts' ? row[2]+'|'+row[3] : kind === 'care' ? row[1] : row[0];
    if (!key || seen.has(key)) throw new Error('Check missing or duplicate '+kind+' records.');
    seen.add(key);
    if (['times','requests','returns','links'].includes(kind) && (!validStayIdV11225_(row[0]) || !validStayIdV11225_(row[1]))) {
      throw new Error('Check the Stay ID and Dog ID for '+kind+'.');
    }
    return {kind:kind,row:index+2,cells:carePgCells_(row)};
  });
}

function carePgSnapshot_(tables) {
  var result = [];
  Object.keys(tables).forEach(function(kind) {
    result = result.concat(carePgTableRows_(kind,tables[kind]));
  });
  return result;
}

function carePgProof_(rows) {
  var counts = {};
  rows.forEach(function(entry){counts[entry.kind] = (counts[entry.kind] || 0)+1;});
  return {counts:counts,fingerprint:canonicalStayMutationPayloadV11225_(rows.map(function(entry){
    return [entry.kind,entry.row,entry.cells];
  }))};
}

function carePgPrefix_(kind,row) {
  return 'care_'+kind+'_'+row+'_';
}

function carePgRead_(store,prefix) {
  return bookingPgQuery_('SELECT mutation_id,public.pgp_sym_decrypt(payload,$3) AS plan FROM palz_booking_writes.revisions ' +
    'WHERE epoch=$1 AND ($2::text IS NULL OR left(mutation_id,length($2::text))=$2) ORDER BY seq'+
    (prefix ? ' DESC LIMIT 1' : ''),[store.epoch,prefix || null]).map(function(record) {
    var plan = JSON.parse(record.plan);
    if (record.mutation_id !== plan.id || plan.id.indexOf(carePgPrefix_(plan.kind,plan.row)) !== 0 ||
        !Array.isArray(plan.cells) || plan.row < 2) throw new Error('Care journal identity conflict.');
    return plan;
  });
}

function carePgInsert_(store,plans) {
  if (!plans.length) return;
  var values = plans.map(function(plan) {
    return {id:plan.id,stay:plan.stayId || store.epoch,payload:JSON.stringify(plan)};
  });
  var saved = bookingPgQuery_("INSERT INTO palz_booking_writes.revisions(epoch,mutation_id,stay_id,payload) "+
    "SELECT $1, item.id, item.stay::uuid, public.pgp_sym_encrypt(item.payload,$3,'cipher-algo=aes256') "+
    "FROM jsonb_to_recordset($2::jsonb) AS item(id text, stay text, payload text) RETURNING mutation_id",
    [store.epoch,JSON.stringify(values)]);
  if (saved.length !== plans.length || saved.some(function(record,index){return record.mutation_id !== plans[index].id;})) {
    throw new Error('Care journal commit could not be verified.');
  }
}

function carePgPlan_(entry,previous) {
  var cells = entry.cells, kind = entry.kind;
  var stay = kind === 'intake' ? cells[18] : kind === 'receipts' ? cells[6] :
    kind === 'care' ? cells[34] : kind === 'legacy' ? '' : cells[0];
  var prefix = carePgPrefix_(kind,entry.row);
  return {kind:kind,row:entry.row,cells:cells,stayId:validStayIdV11225_(stay) ? stay : '',
    id:prefix+(previous ? Number(previous.id.slice(prefix.length))+1 : 0),
    before:previous ? previous.cells : null};
}

function carePgSavedRows_(store,tables) {
  var byKey = new Map(), journal = carePgRead_(store);
  journal.forEach(function(plan) {
    var prefix = carePgPrefix_(plan.kind,plan.row), previous = byKey.get(prefix);
    if (!tables[plan.kind] || plan.id !== prefix+(previous ? Number(previous.id.slice(prefix.length))+1 : 0) ||
        (previous && JSON.stringify(previous.cells) !== JSON.stringify(plan.before)) ||
        (!previous && plan.before !== null)) throw new Error('Care history is incomplete or out of order.');
    byKey.set(prefix,plan);
  });
  return Array.from(byKey.values()).sort(function(a,b) {
    return Object.keys(tables).indexOf(a.kind)-Object.keys(tables).indexOf(b.kind) || a.row-b.row;
  });
}

function carePgTarget_(table) {
  return [table.book.getId(),table.name,table.sheet ? table.sheet.getSheetId() : null];
}

function carePgTargets_(tables) {
  var result = {};
  Object.keys(tables).forEach(function(kind){result[kind] = carePgTarget_(tables[kind]);});
  return result;
}

function carePgCheckTarget_(store,kind,sheet) {
  var target = store.targets[kind];
  if (!target || target[0] !== sheet.getParent().getId() || target[1] !== sheet.getName() ||
      (target[2] !== null && target[2] !== sheet.getSheetId())) throw new Error('Care worksheet identity changed.');
}

function carePgCheckTables_(store,tables) {
  var result = bookingPgQuery_('SELECT public.pgp_sym_decrypt(target,$2) AS target FROM palz_booking_writes.epochs WHERE epoch=$1',[store.epoch]);
  if (result.length !== 1 || result[0].target !== JSON.stringify(store.targets)) throw new Error('Care checkpoint identity changed.');
  Object.keys(tables).forEach(function(kind) {
    var table = tables[kind], target = store.targets[kind];
    if (!target || target[0] !== table.book.getId() || target[1] !== table.name ||
        (target[2] !== null && (!table.sheet || target[2] !== table.sheet.getSheetId()))) {
      throw new Error('Care worksheet identity changed.');
    }
  });
}

function carePgProjection_(sheet,plan) {
  var width = plan.cells.length;
  var range = sheet.getRange(plan.row,1,1,width);
  if (range.getFormulas()[0].some(Boolean)) throw new Error('Care record contains formulas.');
  var before = plan.before || Array(width).fill('');
  var current = carePgCells_(range.getValues()[0]);
  if (JSON.stringify(current) === JSON.stringify(plan.cells)) return;
  if (JSON.stringify(current) !== JSON.stringify(before)) throw new Error('Care edit conflict. The competing record was kept.');
  var values = plan.cells.map(function(value){return value && typeof value === 'object' ? new Date(value.date) : value;});
  range.setValues([values]);
  SpreadsheetApp.flush();
  if (JSON.stringify(carePgCells_(range.getValues()[0])) !== JSON.stringify(plan.cells)) {
    throw new Error('Care record readback failed. Edits remain paused.');
  }
}

// A full row or sparse, one-based column patch. The normal Sheets path is
// retained for rollback. Drive photos and signed documents stay in Drive.
function carePgWrite_(kind,sheet,row,changes) {
  var scope = carePgScope_(kind), store = carePgSettings_(scope);
  if (store.mode !== 'sheets' && !carePgLockHeld_ &&
      !(typeof WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_ !== 'undefined' && WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_) &&
      !(typeof WAFFLE_V11225_RECEIPT_LOCK_HELD_ !== 'undefined' && WAFFLE_V11225_RECEIPT_LOCK_HELD_)) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) throw new Error('Another care update is running. Refresh before saving.');
    carePgLockHeld_ = true;
    try {return carePgWrite_(kind,sheet,row,changes);}
    finally {carePgLockHeld_ = false; lock.releaseLock();}
  }
  if (store.mode === 'sheets') {
    if (Array.isArray(changes)) {
      if (!row) sheet.appendRow(changes);
      else sheet.getRange(row,1,1,changes.length).setValues([changes]);
    } else {
      Object.keys(changes).forEach(function(col){sheet.getRange(row,Number(col)).setValue(changes[col]);});
    }
    return;
  }
  var props = PropertiesService.getScriptProperties(), pendingKey = store.key+'_PENDING';
  if (store.mode !== 'postgres' || props.getProperty(pendingKey)) throw new Error('Care edits are paused until the pending save is verified.');
  carePgCheckTarget_(store,kind,sheet);
  row = row || sheet.getLastRow()+1;
  var width = sheet.getLastColumn();
  if (row < 2 || row > sheet.getLastRow()+1 || !width) throw new Error('Invalid care row.');
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(),1);
  var range = sheet.getRange(row,1,1,width);
  if (range.getFormulas()[0].some(Boolean)) throw new Error('Care record contains formulas.');
  var current = range.getValues()[0];
  var previous = carePgRead_(store,carePgPrefix_(kind,row))[0];
  if (previous ? JSON.stringify(previous.cells) !== JSON.stringify(carePgCells_(current)) : current.some(function(value){return value !== '';})) {
    throw new Error('Care record changed outside the journal. Refresh and review it before saving.');
  }
  var values = current.slice();
  if (Array.isArray(changes)) changes.forEach(function(value,index){values[index] = value;});
  else Object.keys(changes).forEach(function(col){values[Number(col)-1] = changes[col];});
  if (values.length !== width) throw new Error('Care worksheet width changed.');
  if (['times','requests','returns','links'].includes(kind) &&
      (!validStayIdV11225_(values[0]) || !validStayIdV11225_(values[1]) ||
       (previous && (values[0] !== current[0] || values[1] !== current[1])))) {
    throw new Error('Care record Stay ID or Dog ID changed.');
  }
  var plan = carePgPlan_({kind:kind,row:row,cells:carePgCells_(values)},previous);
  if (previous && JSON.stringify(plan.cells) === JSON.stringify(previous.cells)) return;
  var currentStore = carePgSettings_(scope);
  if (store.epoch !== currentStore.epoch || currentStore.mode !== 'postgres') {
    throw new Error('Care storage changed during this save.');
  }
  var proofState = null, verified = {};
  if (scope === 'records' && ['care','intake','legacy'].includes(kind) &&
      typeof bookingRecordsStore_ === 'function') {
    var bookingStore = bookingRecordsStore_();
    if (bookingStore && bookingStore.mode === 'postgres') {
      bookingRecordSeedProofs_(props,bookingStore);
      proofState = bookingRecordSeedProofs_(props,bookingStore,store);
      var grid = bookingRecordGrid_(sheet);
      if (canonicalStayMutationPayloadV11225_(grid) !== proofState.hashes[kind]) {
        throw new Error('The care worksheet differs from the verified PostgreSQL revision.');
      }
      grid[row-1] = plan.cells;
      verified[kind] = grid;
    }
  }
  props.setProperty(pendingKey,plan.id);
  if (scope !== 'records' || ['care','intake','legacy'].includes(kind)) {
    props.setProperty(store.key+'_REVISION',plan.id);
  }
  carePgInsert_(store,[plan]);
  carePgProjection_(sheet,plan);
  if (proofState) {
    if (JSON.stringify(bookingRecordGrid_(sheet)) !== JSON.stringify(verified[kind])) {
      throw new Error('The care backup changed during projection.');
    }
    bookingRecordPublishProofs_(props,store.key,proofState,verified);
  }
  props.deleteProperty(pendingKey);
}

function carePgVerify_(scope) {
  return bookingPgOwnerLock_(function(properties) {
    bookingPgPreflight_();
    var store = carePgSettings_(scope), tables = carePgTables_(scope);
    var proof = carePgProof_(carePgSnapshot_(tables));
    var result = {mode:store.mode,source:proof,pending:!!properties.getProperty(store.key+'_PENDING')};
    if (store.epoch) {
      carePgCheckTables_(store,tables);
      var saved = carePgProof_(carePgSavedRows_(store,tables));
      result.matches = JSON.stringify(saved) === JSON.stringify(proof);
      result.rollbackReady = result.matches && !result.pending;
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function carePgCutover_(scope) {
  return bookingPgOwnerLock_(function(properties) {
    var store = carePgSettings_(scope);
    if (store.mode !== 'sheets' || properties.getProperty(store.key+'_PENDING')) throw new Error('Care storage is already active or pending.');
    bookingPgPreflight_();
    palzOwnerCareWorkbook_(true);
    var tables = carePgTables_(scope), rows = carePgSnapshot_(tables);
    var proof = carePgProof_(rows);
    store.epoch = Utilities.getUuid();
    store.targets = carePgTargets_(tables);
    bookingPgQuery_("INSERT INTO palz_booking_writes.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(store.targets)]);
    carePgCheckTables_(store,tables);
    var batch = [], size = 0;
    rows.forEach(function(entry) {
      var plan = carePgPlan_(entry,null), length = JSON.stringify(plan).length;
      if (batch.length && (size+length > 200000 || batch.length >= 50)) {
        carePgInsert_(store,batch);
        size = 0;
        batch = [];
      }
      batch.push(plan);
      size += length;
    });
    carePgInsert_(store,batch);
    if (JSON.stringify(store.targets) !== JSON.stringify(carePgTargets_(carePgTables_(scope)))) {
      throw new Error('Care worksheets changed during cutover.');
    }
    if (JSON.stringify(proof) !== JSON.stringify(carePgProof_(carePgSavedRows_(store,tables))) ||
        JSON.stringify(proof) !== JSON.stringify(carePgProof_(carePgSnapshot_(tables)))) {
      throw new Error('Care checkpoint changed or could not be verified. Sheets remain active.');
    }
    store.mode = 'postgres';
    properties.setProperty(store.key,JSON.stringify(store));
    var result = {mode:store.mode,source:proof,rollbackReady:true};
    console.log(JSON.stringify(result));
    return result;
  });
}

// Recover only a committed row. An absent insert or a conflicting Sheet
// remains fenced for review. Healthy checks need no database traffic.
function carePgRecoverPending_(scope) {
  return bookingPgOwnerLock_(function(props) {
    var store = carePgSettings_(scope);
    var key = store.key+'_PENDING', pending = props.getProperty(key);
    if (!pending || store.mode !== 'postgres') return false;
    var tables = carePgTables_(scope);
    carePgVerifyProjection_(store,tables,pending);
    if (scope === 'records' && typeof bookingRecordsStore_ === 'function') {
      var booking = bookingRecordsStore_();
      if (booking && booking.mode === 'postgres') {
        var grids = {};
        ['care','intake','legacy'].forEach(function(kind) {
          if (tables[kind].sheet) grids[kind] = bookingRecordGrid_(tables[kind].sheet);
        });
        bookingRecordPublishProofs_(props,store.key,bookingRecordProofState_(props,store.key,store.epoch),grids);
      }
    }
    if (props.getProperty(key) !== pending) throw Error('Care recovery changed during verification.');
    props.deleteProperty(key);
    return true;
  });
}

function carePgVerifyProjection_(store,tables,pending) {
  carePgCheckTables_(store,tables);
  var saved = carePgSavedRows_(store,tables);
  var plan = saved.find(function(entry){return entry.id === pending;});
  if (plan) {
    var sheet = tables[plan.kind].sheet;
    carePgCheckTarget_(store,plan.kind,sheet);
    carePgProjection_(sheet,plan);
  } else if (pending && store.mode === 'postgres') {
    throw Error('Care commit is unconfirmed. Edits remain paused.');
  }
  var proof = carePgProof_(saved);
  if (JSON.stringify(proof) !== JSON.stringify(carePgProof_(carePgSnapshot_(tables))) ||
      JSON.stringify(proof) !== JSON.stringify(carePgProof_(carePgSavedRows_(store,tables)))) {
    throw Error('Care verification found competing edits. Writes remain paused.');
  }
  return proof;
}

function carePgRollback_(scope) {
  return bookingPgOwnerLock_(function(properties) {
    var store = carePgSettings_(scope);
    if (!store.epoch) return {mode:'sheets'};
    store.mode = 'rollback';
    properties.setProperty(store.key,JSON.stringify(store));
    var tables = carePgTables_(scope), pendingKey = store.key+'_PENDING';
    var proof = carePgVerifyProjection_(store,tables,properties.getProperty(pendingKey));
    properties.deleteProperty(pendingKey);
    properties.deleteProperty(store.key);
    var result = {mode:'sheets',verified:proof};
    console.log(JSON.stringify(result));
    return result;
  });
}

function verifyLiveHandoverPostgres() {return carePgVerify_('handover');}
function cutoverLiveHandoverPostgres() {return carePgCutover_('handover');}
function rollbackLiveHandoverToSheets() {return carePgRollback_('handover');}
function verifyLiveCareRecordsPostgres() {return carePgVerify_('records');}
function cutoverLiveCareRecordsPostgres() {return carePgCutover_('records');}
function rollbackLiveCareRecordsToSheets() {return carePgRollback_('records');}
