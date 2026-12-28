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
  catch (_) { throw new Error('Check-in and check-out storage is temporarily unavailable. Refresh before retrying.'); }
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
  var saved = stayOpPgQuery_('INSERT INTO palz_stay_operations.revisions(epoch,revision,stay_id,payload) ' +
    "VALUES ($1,$2,$3,public.pgp_sym_encrypt($4,$5,'cipher-algo=aes256')) RETURNING revision",
    [store.epoch,plan.revision,plan.stayId,JSON.stringify(plan)]);
  if (saved.length !== 1 || saved[0].revision !== plan.revision) throw new Error('PostgreSQL did not verify the stay operation.');
  return stayOpPgProject_(store,sheet,schema,rowNumber,target.booking,plan);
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
