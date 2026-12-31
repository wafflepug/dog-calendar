// Private Sales uses its own credentials and epoch, separate from booking data.
// All callers hold the same script lock as the original Sheets ledger.
var SALES_PG_STORE_ = 'PALZ_PRIVATE_SALES_STORAGE';

function salesPgQuery_(sql, params) {
  var props = PropertiesService.getScriptProperties();
  var password = props.getProperty('PALZ_PRIVATE_SALES_PASSWORD');
  var key = props.getProperty('PALZ_PRIVATE_SALES_KEY');
  if (!/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key) || password === key) {
    throw Error('Private Sales PostgreSQL needs separate credentials.');
  }
  try {
    return waffleNeonQuery_('palz_private_sales_app', password, sql, params.concat([key]));
  } catch (_) {
    throw Error('Private Sales database unavailable. Retry the same change after recovery.');
  }
}

function salesPgHash_(rows) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, JSON.stringify(rows), Utilities.Charset.UTF_8));
}

function salesPgVerify_(rows) {
  var summary = {revisions:rows.length, payments:0, refunds:0};
  var revisions = {};
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  rows.forEach(function(row) {
    if (row.length !== 5 || !careRoutineLogUuidValid_(row[0]) || !careRoutineLogUuidValid_(row[1]) ||
        !careRoutineLogUuidValid_(row[2]) || revisions[row[1]] || !row[3] || !Number.isFinite(row[3].date) ||
        typeof row[4] !== 'string') throw Error('Invalid private Sales revision.');
    revisions[row[1]] = true;
    var sale;
    try { sale = JSON.parse(row[4]); }
    catch (_) { throw Error('Invalid private Sales record.'); }
    if (JSON.stringify(privateSalesRecord_(sale,sale,today,false)) !== row[4]) {
      throw Error('Private Sales payment or refund needs review.');
    }
    sale.payments.forEach(function(payment) {
      if (payment.kind === 'refund') summary.refunds++;
      else summary.payments++;
    });
  });
  var records = privateSalesApply_({operation:'read'},[PRIVATE_SALES_HEADERS_].concat(rows)).records;
  summary.stays = Object.keys(records).length;
  return summary;
}

function salesPgSheetRows_(sheet) {
  if (!sheet || !sheet.getLastRow()) return [];
  var range = sheet.getDataRange(), grid = range.getValues();
  if (JSON.stringify(grid[0]) !== JSON.stringify(PRIVATE_SALES_HEADERS_) ||
      range.getFormulas().some(function(row){return row.some(Boolean);})) {
    throw Error('Private Sales headers or formulas need review.');
  }
  return grid.slice(1).map(carePgCells_);
}

function salesPgRead_(store) {
  var data = salesPgQuery_("SELECT position,public.pgp_sym_decrypt(payload,$2) AS row_data "+
    "FROM palz_private_sales.revisions WHERE epoch=$1 ORDER BY position",[store.epoch]);
  return data.map(function(record,index) {
    if (Number(record.position) !== index+1) throw Error('Private Sales revision gap.');
    return JSON.parse(record.row_data);
  });
}

function salesPgInsert_(epoch, offset, rows) {
  if (!rows.length) return;
  var saved = salesPgQuery_("INSERT INTO palz_private_sales.revisions(epoch,position,payload) "+
    "SELECT $1, $2::integer + item.n, public.pgp_sym_encrypt(item.value::text,$4,'cipher-algo=aes256') "+
    "FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS item(value,n) RETURNING position",
    [epoch,offset,JSON.stringify(rows)]);
  if (saved.length !== rows.length) throw Error('Private Sales commit needs verification.');
}

function salesPgState_(book,sheet) {
  var store = JSON.parse(PropertiesService.getScriptProperties().getProperty(SALES_PG_STORE_));
  if (!store || !careRoutineLogUuidValid_(store.epoch) || !sheet || book.getId() !== store.bookId ||
      sheet.getSheetId() !== store.sheetId || !['postgres','rollback'].includes(store.mode) ||
      !Number.isSafeInteger(store.count) || store.count < 0 || !store.hash) {
    throw Error('Private Sales storage identity needs review.');
  }
  return store;
}

function salesPgSaveState_(store) {
  PropertiesService.getScriptProperties().setProperty(SALES_PG_STORE_,JSON.stringify(store));
}

// A private, temporary copy survives a closed tab. Only the verified ledger
// is visible to readers. The script lock serialises staging and recovery.
function salesPgStage_(book,changes) {
  var name = 'Palz_Private_Sales_Pending';
  var sheet = book.getSheetByName(name) || book.insertSheet(name);
  if (sheet.getLastRow()) sheet.getRange(1,1,sheet.getLastRow(),1).clearContent();
  sheet.getRange(1,1,changes.length,1).setValues(changes.map(function(row){return [JSON.stringify(row)];}));
  SpreadsheetApp.flush();
}

function salesPgStagedRows_(book,rows,pending) {
  var sheet = book.getSheetByName('Palz_Private_Sales_Pending');
  var count = pending.count - rows.length;
  if (!sheet || count < 1 || count > 200 || sheet.getLastRow() !== count) {
    throw Error('Private Sales recovery copy is missing. Writes remain paused.');
  }
  var changes = sheet.getRange(1,1,count,1).getValues().map(function(cell){return JSON.parse(cell[0]);});
  var expected = rows.concat(changes);
  if (salesPgHash_(expected) !== pending.hash) throw Error('Private Sales recovery copy changed. Writes remain paused.');
  salesPgVerify_(expected);
  return changes;
}

function salesPgReconcile_(store,book,sheet,request) {
  var rows = salesPgRead_(store);
  var summary = salesPgVerify_(rows);
  var pending = store.pending;
  var committed = pending && rows.length === pending.count && salesPgHash_(rows) === pending.hash;
  // An authenticated read may resume the staged batch. A competing write
  // must wait until the previous batch has been verified.
  var recover = pending && !committed && pending.staged && request && request.operation === 'read';
  if (pending && !committed) {
    if ((!recover && (!request || request.operation !== 'commit' || !pending.retry ||
        pending.retry.digest !== salesPgHash_([request.changeId,request.entries]))) ||
        rows.length !== store.count || salesPgHash_(rows) !== store.hash) {
      throw Error('Private Sales commit is unconfirmed. Retry the original change. Other writes remain paused.');
    }
  }
  if (!pending && (rows.length !== store.count || salesPgHash_(rows) !== store.hash)) {
    throw Error('Private Sales history changed. Writes are paused.');
  }
  var projection = salesPgSheetRows_(sheet);
  if (projection.length > rows.length || projection.length < store.count ||
      salesPgHash_(projection) !== salesPgHash_(rows.slice(0,projection.length))) {
    throw Error('Competing private Sales edit. Existing rows preserved.');
  }
  if (recover) {
    var changes = salesPgStagedRows_(book,rows,pending);
    salesPgInsert_(store.epoch,rows.length,changes);
    return salesPgReconcile_(store,book,sheet);
  }
  if (projection.length < rows.length) {
    privateSalesAppend_(book,sheet,rows.slice(projection.length).map(function(row) {
      return [row[0],row[1],row[2],new Date(row[3].date),row[4]];
    }));
  }
  if (projection.length < rows.length && salesPgHash_(salesPgSheetRows_(sheet)) !== salesPgHash_(rows)) {
    throw Error('Private Sales readback failed. Writes are paused.');
  }
  if (committed) {
    if (pending.staged) {
      var staged = book.getSheetByName('Palz_Private_Sales_Pending');
      if (staged && staged.getLastRow()) {
        staged.getRange(1,1,staged.getLastRow(),1).clearContent();
        SpreadsheetApp.flush();
      }
    }
    store.count = rows.length;
    store.hash = salesPgHash_(rows);
    delete store.pending;
    salesPgSaveState_(store);
  }
  return {rows:rows,summary:summary};
}

function salesPgLedger_(request,book,sheet) {
  var store = salesPgState_(book,sheet);
  if (store.mode !== 'postgres') throw Error('Private Sales rollback is in progress.');
  var rows = salesPgReconcile_(store,book,sheet,request).rows;
  var retry = store.pending && store.pending.retry;
  return privateSalesApply_(request,[PRIVATE_SALES_HEADERS_].concat(rows),function(pending) {
    var changes = pending.map(carePgCells_);
    var expected = rows.concat(changes);
    salesPgVerify_(expected);
    var hash = salesPgHash_(expected);
    if (retry) {
      if (expected.length !== store.pending.count || hash !== store.pending.hash) {
        throw Error('Private Sales retry differs from the pending change. Review the original booking.');
      }
    } else {
      // Retain only the digest and generated metadata, never payment details.
      salesPgStage_(book,changes);
      store.pending = {count:expected.length,hash:hash,staged:true,retry:{
        digest:salesPgHash_([request.changeId,request.entries]),
        revisions:changes.map(function(row){return row[1];}),
        savedAt:changes[0][3].date
      }};
      salesPgStagedRows_(book,rows,store.pending);
      salesPgSaveState_(store);
    }
    salesPgInsert_(store.epoch,rows.length,changes);
    salesPgReconcile_(store,book,sheet);
  },retry);
}

function salesPgPreflight_() {
  var check = salesPgQuery_("SELECT public.pgp_sym_decrypt(public.pgp_sym_encrypt('sales',$1),$1) AS proof,"+
    "has_table_privilege(current_user,'palz_private_sales.revisions','SELECT') AND "+
    "has_table_privilege(current_user,'palz_private_sales.revisions','INSERT') AND NOT "+
    "has_table_privilege(current_user,'palz_private_sales.revisions','UPDATE,DELETE,TRUNCATE') AS allowed",[])[0];
  if (!check || check.proof !== 'sales' || !['t','true'].includes(String(check.allowed))) {
    throw Error('Private Sales access check failed.');
  }
}

function verifyLivePrivateSalesPostgres() {
  return bookingPgOwnerLock_(function(props) {
    var book = palzPrivateWorkbook_(), sheet = book.getSheetByName('Palz_Private_Sales');
    if (!sheet || !sheet.getLastRow()) throw Error('Private Sales ledger is missing.');
    var rows = salesPgSheetRows_(sheet);
    var summary = salesPgVerify_(rows);
    salesPgPreflight_();
    if (props.getProperty(SALES_PG_STORE_)) {
      var store = salesPgState_(book,sheet);
      if (store.pending || store.mode !== 'postgres' || rows.length !== store.count ||
          salesPgHash_(rows) !== store.hash || salesPgHash_(salesPgRead_(store)) !== store.hash) {
        throw Error('Private Sales verification failed. Review the ledger before proceeding.');
      }
      summary.storage = 'postgres';
    } else {
      summary.storage = 'sheets';
    }
    return summary;
  });
}

function cutoverLivePrivateSalesPostgres() {
  return bookingPgOwnerLock_(function(props) {
    if (props.getProperty(SALES_PG_STORE_)) throw Error('Private Sales already has an active migration.');
    salesPgPreflight_();
    var book = palzPrivateWorkbook_(), sheet = book.getSheetByName('Palz_Private_Sales');
    if (!sheet || !sheet.getLastRow()) throw Error('Private Sales ledger is missing.');
    var rows = salesPgSheetRows_(sheet), summary = salesPgVerify_(rows);
    var store = {epoch:Utilities.getUuid(),bookId:book.getId(),sheetId:sheet.getSheetId(),
      mode:'postgres',count:rows.length,hash:salesPgHash_(rows)};
    for (var i=0;i<rows.length;i+=100) salesPgInsert_(store.epoch,i,rows.slice(i,i+100));
    if (salesPgHash_(salesPgRead_(store)) !== store.hash || salesPgHash_(salesPgSheetRows_(sheet)) !== store.hash) {
      throw Error('Private Sales import mismatch. Sheets remains active.');
    }
    salesPgSaveState_(store);
    return summary;
  });
}

function rollbackLivePrivateSalesToSheets() {
  return bookingPgOwnerLock_(function(props) {
    var book = palzPrivateWorkbook_(), sheet = book.getSheetByName('Palz_Private_Sales');
    var store = salesPgState_(book,sheet);
    store.mode = 'rollback';
    salesPgSaveState_(store);
    var result = salesPgReconcile_(store,book,sheet);
    props.deleteProperty(SALES_PG_STORE_);
    return result.summary;
  });
}
