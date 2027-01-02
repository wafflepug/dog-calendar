var STAY_OP_PG_STORAGE_ = 'PALZ_STAY_OPERATIONS_STORAGE';
var STAY_OP_PG_RECEIPT_ = 'PALZ_STAY_OPERATIONS_ROLLBACK_RECEIPT';

function stayOpPgStore_() {
  var value = PropertiesService.getScriptProperties().getProperty(STAY_OP_PG_STORAGE_);
  if (!value) return {mode:'sheets'};
  var store = JSON.parse(value);
  if (!store || !['postgres','rollback'].includes(store.mode) || !validStayIdV11225_(store.epoch)) {
    throw new Error('Stay operation storage settings need review.');
  }
  return store;
}

function stayOpPgQuery_(sql,params) {
  try { return bookingPgQuery_(sql,params); }
  catch (_) {
    var error = new Error('Check-in and check-out storage is temporarily unavailable. Refresh before retrying.');
    error.outage = true;
    throw error;
  }
}

function stayOpPgLayout_(sheet,schema) {
  var columns = STAY_OPERATION_HEADERS_V11226_.map(function(name) {return schema.map[name.toLowerCase()];});
  if (!schema.stayId || columns.some(function(column) {return !column;})) {
    throw new Error('The Stay_Operations worksheet is missing required columns.');
  }
  return {target:bookingPgSheetIdentity_(sheet),columns:columns.concat([schema.stayId])};
}

function stayOpPgCells_(values) {
  return values.map(function(value,index) {
    if ([0,6,7].includes(index)) {
      // Sheets can store these as dates or text depending on the age of the record.
      var time = value ? new Date(value) : null;
      return time && !isNaN(time.getTime()) ? time.toISOString() : String(value || '');
    }
    if ([3,4,12,13].includes(index)) return normalizeDateValue_(value) || '';
    return String(value === undefined || value === null ? '' : value);
  });
}

function stayOpPgReadRow_(sheet,rowNumber,layout) {
  if (rowNumber < 2) return null;
  var range = sheet.getRange(rowNumber,1,1,sheet.getLastColumn());
  var values = range.getValues()[0], formulas = range.getFormulas()[0];
  if (layout.columns.some(function(column) {return formulas[column-1];})) {
    throw new Error('An operation field contains a formula. Review Stay_Operations before retrying.');
  }
  return stayOpPgCells_(layout.columns.map(function(column) {return values[column-1];}));
}

function stayOpPgPending_(store,stayId) {
  return stayOpPgQuery_('SELECT r.revision,r.stay_id,public.pgp_sym_decrypt(r.payload,$3) AS plan ' +
    'FROM palz_stay_operations.revisions r LEFT JOIN palz_stay_operations.projections p USING (epoch,revision) ' +
    'WHERE r.epoch=$1 AND ($2::uuid IS NULL OR r.stay_id=$2::uuid) AND p.revision IS NULL ORDER BY r.seq',
    [store.epoch,stayId || null]).map(function(row) {
      var plan = JSON.parse(row.plan);
      if (plan.revision !== row.revision || plan.stayId !== row.stay_id || !Array.isArray(plan.after) ||
          plan.after.length !== STAY_OPERATION_HEADERS_V11226_.length + 1 ||
          plan.after[15] !== plan.stayId || !['checked_in','checked_out'].includes(plan.after[5])) {
        throw new Error('An unverified PostgreSQL stay operation has conflicting identity.');
      }
      return plan;
    });
}

function stayOpPgEqual_(first,second,ignoreBookingDetails) {
  if (!first || !second) return first === second;
  return first.length === second.length && first.every(function(value,index) {
    // Date changes and renames may legitimately update the mirrored booking fields.
    return ignoreBookingDetails && index >= 1 && index <= 4 || value === second[index];
  });
}

function stayOpPgProject_(store,sheet,schema,rowNumber,booking,plan) {
  var layout = stayOpPgLayout_(sheet,schema);
  if (JSON.stringify(layout) !== JSON.stringify(plan.layout)) throw new Error('The stay operation worksheet layout changed.');
  var expected = plan.after.slice();
  expected.splice(1,4,booking.stayKey,booking.dogName,booking.startDate,booking.endDate);
  var current = stayOpPgReadRow_(sheet,rowNumber,layout);
  if (!stayOpPgEqual_(current,expected,false)) {
    if (!stayOpPgEqual_(current,plan.before,true) && !stayOpPgEqual_(current,expected,true)) {
      throw new Error('A competing stay operation changed the worksheet. Review the pending PostgreSQL operation before retrying.');
    }
    var width = sheet.getLastColumn();
    var range = rowNumber > 0 ? sheet.getRange(rowNumber,1,1,width) : null;
    var row = range ? range.getValues()[0] : Array(width).fill('');
    if (range) range.getFormulas()[0].forEach(function(formula,index) {if (formula) row[index] = formula;});
    layout.columns.forEach(function(column,index) {
      var value = expected[index];
      if ([0,6,7].includes(index) && value && !isNaN(new Date(value).getTime())) value = new Date(value);
      else if (value.charAt(0) === '=') value = "'" + value;
      row[column-1] = value;
    });
    bookingRecordWrite_('operations',sheet,rowNumber > 0 ? rowNumber : 0,row,false,plan.revision);
    if (rowNumber < 2) rowNumber = sheet.getLastRow();
    SpreadsheetApp.flush();
  }
  if (!stayOpPgEqual_(stayOpPgReadRow_(sheet,rowNumber,layout),expected,false)) {
    throw new Error('Stay operation Sheet readback did not verify. Retrying will check the original PostgreSQL revision.');
  }
  var ack = stayOpPgQuery_('INSERT INTO palz_stay_operations.projections(epoch,revision) ' +
    'SELECT $1::uuid,$2::uuid WHERE $3::text IS NOT NULL RETURNING revision',
    [store.epoch,plan.revision]);
  if (ack.length !== 1 || ack[0].revision !== plan.revision) throw new Error('Stay operation projection receipt did not verify.');
  return expected;
}

function stayOpPgSave_(store,sheet,schema,target,rowNumber,values) {
  var layout = stayOpPgLayout_(sheet,schema);
  var plan = {revision:Utilities.getUuid(),stayId:target.stayId.toLowerCase(),layout:layout,
    before:stayOpPgReadRow_(sheet,rowNumber,layout),after:stayOpPgCells_(values.concat([target.stayId.toLowerCase()]))};
  var props = PropertiesService.getScriptProperties();
  props.setProperty(STAY_OP_IN_FLIGHT_,plan.revision);
  var saved = stayOpPgQuery_('INSERT INTO palz_stay_operations.revisions(epoch,revision,stay_id,payload) ' +
    "VALUES ($1,$2,$3,public.pgp_sym_encrypt($4,$5,'cipher-algo=aes256')) RETURNING revision",
    [store.epoch,plan.revision,plan.stayId,JSON.stringify(plan)]);
  if (saved.length !== 1 || saved[0].revision !== plan.revision) throw new Error('PostgreSQL did not verify the stay operation.');
  var result = stayOpPgProject_(store,sheet,schema,rowNumber,target.booking,plan);
  props.deleteProperty(STAY_OP_IN_FLIGHT_);
  return result;
}

function stayOpPgEpoch_(store,sheet,schema) {
  var layout = stayOpPgLayout_(sheet,schema);
  var value = stayOpPgQuery_('SELECT public.pgp_sym_decrypt(target,$2) AS layout FROM palz_stay_operations.epochs WHERE epoch=$1',
    [store.epoch])[0];
  if (!value || JSON.stringify(layout) !== JSON.stringify(JSON.parse(value.layout))) {
    throw new Error('The Stay_Operations rollback destination changed.');
  }
}

function stayOpPgPreflight_() {
  var proof = stayOpPgQuery_("SELECT public.pgp_sym_decrypt(public.pgp_sym_encrypt('stay-operations',$1),$1) AS proof," +
    "bool_and(has_table_privilege(current_user,'palz_stay_operations.'||name,'SELECT') AND " +
    "has_table_privilege(current_user,'palz_stay_operations.'||name,'INSERT') AND NOT " +
    "has_table_privilege(current_user,'palz_stay_operations.'||name,'UPDATE,DELETE,TRUNCATE')) AS allowed " +
    "FROM (VALUES ('epochs'),('revisions'),('projections')) AS tables(name)",[])[0];
  if (!proof || proof.proof !== 'stay-operations' || !['t','true'].includes(String(proof.allowed))) {
    throw new Error('Stay operation PostgreSQL preflight failed.');
  }
}

// Owner-only, read-only check. Report field names and types, never guest data.
function inspectPendingStayProjection() {
  return bookingPgOwnerLock_(function(props) {
    var store = bookingRecordsStore_(), operations = stayOpPgStore_();
    var pending = JSON.parse(props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') || 'null');
    var plans = stayOpPgPending_(operations);
    var result = {pending:plans.length,grid:pending && pending.kind};
    if (plans.length === 1 && pending && pending.kind === 'operations') {
      var tables = bookingRecordTables_(), sheet = tables.operations;
      bookingRecordCheckTarget_(store,'operations',sheet);
      var saved = bookingRecordLatest_(store,'operations').operations;
      var plan = plans[0], row = saved.operation.row;
      var actual = bookingRecordGrid_(sheet), expected = saved.grid;
      var layout = stayOpPgLayout_(sheet,stayOperationHeaderMapV11226_(sheet,false));
      var inventory = stayOperationBookingIndexV11226_();
      var booking = inventory.byId[plan.stayId];
      result.linked = pending.id === saved.id && pending.mutationId === plan.revision &&
        props.getProperty(STAY_OP_IN_FLIGHT_) === plan.revision && inventory.idCounts[plan.stayId] === 1 &&
        !!booking && booking.stayKey === plan.after[1];
      result.status = plan.after[5];
      result.row = row;
      result.sameOperation = stayOpPgEqual_(stayOpPgReadRow_(sheet,row,layout),plan.after,false);
      result.otherRowsMatch = actual.length === expected.length && expected.every(function(line,i) {
        return i === row-1 || JSON.stringify(actual[i]) === JSON.stringify(line);
      });
      result.differences = [];
      if (actual[row-1]) expected[row-1].forEach(function(value,i) {
        var cell = actual[row-1][i];
        if (JSON.stringify(value) === JSON.stringify(cell)) return;
        var detail = {column:i+1,expected:typeof value,actual:typeof cell};
        if (value && cell && typeof value.date === 'number' && typeof cell.date === 'number') {
          detail.deltaMs = cell.date-value.date;
        }
        result.differences.push(detail);
      });
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

// Complete only an already committed operation after the full grid verifies.
// Never create a second arrival/departure or overwrite a newer operation.
function finishCommittedStayOperation_(props,store,tables) {
  var revision = props.getProperty(STAY_OP_IN_FLIGHT_);
  if (!revision) return null;
  var operations = stayOpPgStore_();
  if (operations.mode !== 'postgres') throw Error('Stay operations are paused.');
  var plans = stayOpPgPending_(operations);
  var saved = bookingRecordLatest_(store,'operations').operations;
  if (plans.length !== 1 || plans[0].revision !== revision || !saved.operation ||
      saved.operation.mutationId !== revision || props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING')) {
    throw Error('The pending stay operation needs review.');
  }
  var plan = plans[0], inventory = stayOperationBookingIndexV11226_();
  var booking = inventory.byId[plan.stayId];
  if (!booking || inventory.idCounts[plan.stayId] !== 1 || booking.stayKey !== plan.after[1] ||
      booking.dogName !== plan.after[2] || booking.startDate !== plan.after[3] || booking.endDate !== plan.after[4]) {
    throw Error('The pending stay identity needs review.');
  }
  var prior = resolveStayOperationPriorV11226_({stayId:plan.stayId,stayKey:booking.stayKey,inventory:inventory});
  var sheet = tables.operations, schema = stayOperationHeaderMapV11226_(sheet,false);
  var layout = stayOpPgLayout_(sheet,schema);
  if (!prior || prior.row !== saved.operation.row ||
      !stayOpPgEqual_(stayOpPgReadRow_(sheet,prior.row,layout),plan.after,false)) {
    throw Error('The saved stay operation differs from the original request.');
  }
  var restored = stayOpPgProject_(operations,sheet,schema,prior.row,booking,plan);
  props.deleteProperty(STAY_OP_IN_FLIGHT_);
  var record = finishStayOperationalStatusV11226_({source:'Operation recovery'},booking,restored,prior,function(){});
  return {status:record.status,followUpNeeded:!!record.followUpNeeded};
}

function verifyLiveStayOperationsPostgres() {
  return bookingPgOwnerLock_(function() {
    stayOpPgPreflight_();
    var store = stayOpPgStore_(), sheet = getStayOperationsSheet_(), schema = stayOperationHeaderMapV11226_(sheet,false);
    stayOpPgLayout_(sheet,schema);
    var result = {mode:store.mode,postgresReady:true,rollbackDestinationReady:true};
    if (store.epoch) {
      stayOpPgEpoch_(store,sheet,schema);
      result.pending = stayOpPgPending_(store).length;
    }
    console.log(JSON.stringify(result));
    return result;
  });
}

function cutoverLiveStayOperationsPostgres() {
  return bookingPgOwnerLock_(function(properties) {
    if (stayOpPgStore_().mode !== 'sheets') throw new Error('Stay operation cutover or rollback already started.');
    stayOpPgPreflight_();
    var sheet = getStayOperationsSheet_(), schema = stayOperationHeaderMapV11226_(sheet,true);
    var store = {mode:'postgres',epoch:Utilities.getUuid()};
    stayOpPgQuery_("INSERT INTO palz_stay_operations.epochs VALUES ($1,public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256')) RETURNING epoch",
      [store.epoch,JSON.stringify(stayOpPgLayout_(sheet,schema))]);
    stayOpPgEpoch_(store,sheet,schema);
    properties.setProperty(STAY_OP_PG_STORAGE_,JSON.stringify(store));
    var result = {mode:'postgres',rollbackDestinationReady:true};
    console.log(JSON.stringify(result));
    return result;
  });
}

function rollbackLiveStayOperationsToSheets() {
  return bookingPgOwnerLock_(function(properties) {
    var store = stayOpPgStore_();
    if (store.mode === 'sheets') {
      return {mode:'sheets',receipt:JSON.parse(properties.getProperty(STAY_OP_PG_RECEIPT_) || 'null')};
    }
    if (properties.getProperty(STAY_OP_OUTAGE_)) throw Error('Reconcile offline operations before rollback.');
    store.mode = 'rollback';
    properties.setProperty(STAY_OP_PG_STORAGE_,JSON.stringify(store));
    var sheet = getStayOperationsSheet_(), schema = stayOperationHeaderMapV11226_(sheet,false);
    stayOpPgEpoch_(store,sheet,schema);
    var plans = stayOpPgPending_(store);
    var inventory = stayOperationBookingIndexV11226_();
    plans.forEach(function(plan) {
      var booking = inventory.byId[plan.stayId];
      if (!booking || inventory.idCounts[plan.stayId] !== 1) throw new Error('A pending operation has no unique confirmed booking. Check-ins and check-outs remain paused.');
      var prior = resolveStayOperationPriorV11226_({stayId:plan.stayId,stayKey:booking.stayKey,inventory:inventory});
      var restored = stayOpPgProject_(store,sheet,schema,prior ? prior.row : -1,booking,plan);
      finishStayOperationalStatusV11226_({},booking,restored,prior,function() {});
    });
    if (stayOpPgPending_(store).length) throw new Error('Stay operation rollback did not verify. Check-ins and check-outs remain paused.');
    touchWaffleDataVersion_('directory');
    var receipt = {recovered:plans.length,verifiedAt:new Date().toISOString()};
    properties.setProperty(STAY_OP_PG_RECEIPT_,JSON.stringify(receipt));
    properties.deleteProperty(STAY_OP_PG_STORAGE_);
    var result = {mode:'sheets',receipt:receipt};
    console.log(JSON.stringify(result));
    return result;
  });
}

// A separate, durable queue for verified Sheets operations during an outage.
// A failed or ambiguous remote write is never retried on a different store.
var STAY_OP_OUTAGE_ = 'PALZ_STAY_OPERATIONS_OUTAGE';
var STAY_OP_IN_FLIGHT_ = 'PALZ_STAY_OPERATION_IN_FLIGHT';

function stayOpOutageState_(props) {
  var raw = props.getProperty(STAY_OP_OUTAGE_);
  if (!raw) return null;
  var state = JSON.parse(raw);
  if (state.epoch !== stayOpPgStore_().epoch || state.bookingsEpoch !== bookingRecordsStore_().epoch ||
      !Array.isArray(state.entries) || !state.entries.length || !state.bookings || !state.operations || !state.initial) {
    throw Error('Stay operation recovery needs review.');
  }
  return state;
}

function stayOpOutageCheck_(props,store) {
  var state = stayOpOutageState_(props);
  if (!store || store.mode !== 'postgres' || stayOpPgStore_().mode !== 'postgres') throw Error('Stay storage is paused.');
  if (props.getProperty(STAY_OP_IN_FLIGHT_) || props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') ||
      props.getProperty(BOOKING_RECORDS_KEY_+'_RECEIPT_PENDING') || props.getProperty('PALZ_CARE_RECORDS_STORAGE_PENDING') ||
      (state && state.pending)) throw Error('A previous save needs verification before changing stays.');
  var scope = {records:['bookings','operations'],care:[]};
  var snapshot = bookingRecordSnapshot_(store,scope,true);
  var hashes = {};
  scope.records.forEach(function(kind){hashes[kind] = canonicalStayMutationPayloadV11225_(snapshot.grids[kind]);});
  if (state) {
    if (state.bookings !== hashes.bookings || state.operations !== hashes.operations ||
        state.revision !== props.getProperty(BOOKING_RECORDS_KEY_+'_REVISION')) {
      throw Error('The verified Sheets backup has changed. Refresh before saving.');
    }
    return state;
  }
  var proofs = bookingRecordProofState_(props,BOOKING_RECORDS_KEY_,store.epoch).hashes;
  var baseline = JSON.stringify([props.getProperty(BOOKING_RECORDS_KEY_),props.getProperty(BOOKING_RECORDS_KEY_+'_REVISION'),
    0,0,todayPostgresVersions_(props)]);
  var legacy = props.getProperty(BOOKING_RECORDS_KEY_+'_PROOF_bookings_operations');
  var verified = legacy && legacy === canonicalStayMutationPayloadV11225_([baseline,snapshot]);
  if (!scope.records.every(function(kind){return proofs[kind] ? proofs[kind] === hashes[kind] : verified;})) {
    throw Error('The latest bookings and stay operations could not be verified.');
  }
  return {epoch:stayOpPgStore_().epoch,bookingsEpoch:store.epoch,revision:props.getProperty(BOOKING_RECORDS_KEY_+'_REVISION'),
    bookings:hashes.bookings,operations:hashes.operations,initial:hashes.operations,entries:[]};
}

function stayOpOutageSave_(store,sheet,schema,target,rowNumber,values) {
  var props = PropertiesService.getScriptProperties(), records = bookingRecordsStore_();
  if (!records || records.mode !== 'postgres' || !validStayIdV11225_(target.stayId)) throw Error('Verified stay required.');
  var state = stayOpOutageCheck_(props,records);
  bookingRecordCheckTarget_(records,'operations',sheet);
  var layout = stayOpPgLayout_(sheet,schema), grid = bookingRecordGrid_(sheet);
  if (canonicalStayMutationPayloadV11225_(grid) !== state.operations) throw Error('Stay operations changed.');
  var row = rowNumber > 0 ? rowNumber : grid.length+1;
  var before = stayOpPgReadRow_(sheet,rowNumber,layout);
  if (before && before[15] && before[15] !== target.stayId.toLowerCase()) throw Error('Stay identity changed.');
  var after = stayOpPgCells_(values.concat([target.stayId.toLowerCase()]));
  var plan = {revision:Utilities.getUuid(),stayId:after[15],layout:layout,before:before,after:after};
  var cells = rowNumber > 0 ? grid[row-1].slice() : Array(grid[0].length).fill('');
  if (cells.some(function(cell){return cell && cell.formula;})) throw Error('Stay operation contains a formula.');
  layout.columns.forEach(function(column,index) {
    var value = after[index];
    if (value.charAt(0) === '=') throw Error('Unsupported operation value.');
    cells[column-1] = [0,6,7].includes(index) && value ? {date:new Date(value).getTime()} : value;
  });
  grid[row-1] = cells;
  var next = canonicalStayMutationPayloadV11225_(grid);
  state.entries.push(plan);
  state.pending = next;
  var pending = JSON.stringify(state);
  if (Utilities.newBlob(pending).getBytes().length > 8500) throw Error('The offline operation queue needs reconciliation.');
  props.setProperty(STAY_OP_OUTAGE_,pending);
  bookingRecordProject_(sheet,{grid:grid,operation:{type:rowNumber > 0 ? 'edit' : 'append',row:row,before:state.operations}});
  if (!stayOpPgEqual_(stayOpPgReadRow_(sheet,row,layout),after,false)) throw Error('Stay operation readback failed.');
  if (canonicalStayMutationPayloadV11225_(bookingRecordGrid_(sheet)) !== next) throw Error('Stay operation backup changed.');
  state.operations = next;
  delete state.pending;
  props.setProperty(STAY_OP_OUTAGE_,JSON.stringify(state));
  return after;
}

// Owner-only reconciliation. The transaction records both journals and all
// projection receipts together. A lost reply is resolved by reading back the
// original revision IDs before releasing the outage queue.
function verifyLiveStayOperationsSheetsFallback() {
  return bookingPgOwnerLock_(function(props) {
    var state = stayOpOutageCheck_(props,bookingRecordsStore_());
    var sheet = getStayOperationsSheet_();
    stayOpPgLayout_(sheet,stayOperationHeaderMapV11226_(sheet,false));
    var result = {verified:true,operations:sheet.getLastRow()-1,queued:state.entries.length};
    console.log(JSON.stringify(result));
    return result;
  });
}

function reconcileLiveStayOperationsOutage() {
  return bookingPgOwnerLock_(function(props) {
    var state = stayOpOutageState_(props);
    if (!state) return {pending:0};
    var records = bookingRecordsStore_(), store = stayOpPgStore_();
    stayOpOutageCheck_(props,records);
    var sheet = getStayOperationsSheet_();
    stayOpPgEpoch_(store,sheet,stayOperationHeaderMapV11226_(sheet,false));
    if (stayOpPgPending_(store).length) throw Error('A previous PostgreSQL operation needs review.');
    var latest = bookingRecordLatest_(records,['bookings','operations']);
    if (latest.bookings.fingerprint !== state.bookings) throw Error('Booking history changed during the outage.');
    var grid = bookingRecordGrid_(sheet);
    var id = 'grid_operations_'+state.entries[0].revision;
    var document = {id:id,kind:'operations',grid:grid,fingerprint:state.operations};
    if (latest.operations.id !== id) {
      if (latest.operations.fingerprint !== state.initial) throw Error('Competing PostgreSQL operation.');
      var batch = state.entries.map(function(plan){return {revision:plan.revision,stay:plan.stayId,plan:JSON.stringify(plan)};});
      stayOpPgQuery_("WITH inserted AS (INSERT INTO palz_stay_operations.revisions(epoch,revision,stay_id,payload) "+
        "SELECT $1,entry.revision,entry.stay,public.pgp_sym_encrypt(entry.plan,$6,'cipher-algo=aes256') "+
        "FROM jsonb_to_recordset($2::jsonb) AS entry(revision uuid,stay uuid,plan text) RETURNING epoch,revision), "+
        "ack AS (INSERT INTO palz_stay_operations.projections(epoch,revision) SELECT epoch,revision FROM inserted RETURNING revision) "+
        "INSERT INTO palz_booking_writes.revisions(epoch,mutation_id,stay_id,payload) "+
        "VALUES ($3,$4,$3,public.pgp_sym_encrypt($5,$6,'cipher-algo=aes256,compress-algo=1')) RETURNING mutation_id",
        [store.epoch,JSON.stringify(batch),records.epoch,id,JSON.stringify(document)]);
    }
    var saved = bookingRecordLatest_(records,'operations').operations;
    var receipts = stayOpPgQuery_("SELECT r.revision,public.pgp_sym_decrypt(r.payload,$3) AS plan "+
      "FROM palz_stay_operations.revisions r JOIN palz_stay_operations.projections p USING(epoch,revision) "+
      "WHERE r.epoch=$1 AND r.revision=ANY(string_to_array($2,',')::uuid[]) ORDER BY r.seq",
      [store.epoch,state.entries.map(function(plan){return plan.revision;}).join(',')]);
    if (saved.id !== id || saved.fingerprint !== state.operations || receipts.length !== state.entries.length ||
        receipts.some(function(row,index){return row.plan !== JSON.stringify(state.entries[index]);})) {
      throw Error('Offline reconciliation could not be verified.');
    }
    stayOpOutageCheck_(props,records);
    var proof = bookingRecordProofState_(props,BOOKING_RECORDS_KEY_,records.epoch);
    bookingRecordPublishProofs_(props,BOOKING_RECORDS_KEY_,proof,{bookings:latest.bookings.grid,operations:grid});
    props.deleteProperty(STAY_OP_OUTAGE_);
    return {verified:true,operations:receipts.length};
  });
}
