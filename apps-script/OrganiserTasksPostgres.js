var ORGANISER_TASK_MODE_ = 'PALZ_ORGANISER_TASKS_MODE';
var ORGANISER_TASK_FENCE_ = 'Palz Stay Organiser task rollback fence';

function organiserTaskStore_() {
  var mode = PropertiesService.getScriptProperties().getProperty(ORGANISER_TASK_MODE_) || 'sheets';
  if (!['sheets','postgres','rollback'].includes(mode)) throw new Error('Organiser task storage is invalid.');
  return {mode:mode};
}

function organiserTaskQuery_(sql,params) {
  var props = PropertiesService.getScriptProperties();
  var password = props.getProperty('PALZ_ORGANISER_TASKS_POSTGRES_PASSWORD') || '';
  var key = props.getProperty('PALZ_ORGANISER_TASKS_POSTGRES_KEY') || '';
  if (!/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key)) throw new Error('Organiser PostgreSQL credentials are missing.');
  try {
    return waffleNeonQuery_('palz_organiser_tasks_app',password,sql,params.concat([key]));
  } catch (_) {
    var error = new Error('Organiser task storage is temporarily unavailable. Refresh and retry the same task.');
    error.outage = true;
    throw error;
  }
}

function readOrganiserTaskPg_() {
  var row = organiserTaskQuery_('SELECT revision,public.pgp_sym_decrypt(payload,$1) AS state FROM palz_organiser_tasks.store_v1 WHERE slot',[])[0];
  if (!row) throw new Error('Organiser PostgreSQL has no verified checkpoint.');
  var state = JSON.parse(row.state), revision = Number(row.revision);
  if (!state.epoch || !Array.isArray(state.rows) || !Array.isArray(state.baseline) || !Array.isArray(state.journal) ||
      !Number.isSafeInteger(revision)) throw new Error('Organiser PostgreSQL checkpoint is invalid.');
  return {revision:revision,state:state};
}

function readOrganiserTaskView_() {
  var row = organiserTaskQuery_(
    "WITH current_tasks AS (SELECT public.pgp_sym_decrypt(payload,$1)::json AS doc FROM palz_organiser_tasks.store_v1 WHERE slot) "+
    "SELECT doc->>'epoch' AS epoch, (doc->'rows')::text AS rows FROM current_tasks",[])[0];
  if (!row || !row.epoch) throw Error('Organiser tasks unavailable.');
  var rows = JSON.parse(row.rows);
  if (!Array.isArray(rows)) throw Error('Invalid Organiser tasks.');
  rows.forEach(function(entry) {
    checkOrganiserTaskRow_(entry.row);
    if (!Number.isSafeInteger(entry.revision) || entry.revision < 1) throw Error('Invalid task revision.');
  });
  return {epoch:row.epoch,rows:rows};
}

function sameOrganiserTask_(a,b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function encodeOrganiserTaskRow_(row) {
  return row.map(function(cell) { return cell instanceof Date ? {date:cell.toISOString()} : cell; });
}

function decodeOrganiserTaskRow_(row) {
  return row.map(function(cell) { return cell && typeof cell === 'object' ? new Date(cell.date) : cell; });
}

function organiserTaskKey_(row) {
  return String(row[0] || '').trim();
}

function checkOrganiserTaskRow_(row) {
  var item = v11115OrganiserItemFromRow_(decodeOrganiserTaskRow_(row));
  if (row.length !== V11115_ORGANISER_HEADERS_.length || !item.id || item.id.length > 260 || item.type.toLowerCase() !== 'task' ||
      !Number.isFinite(Date.parse(item.updatedAt)) || typeof row[5] !== 'string' || row[5].length > 40000 ||
      !JSON.parse(row[5]) || typeof JSON.parse(row[5]) !== 'object') throw new Error('An Organiser task row has invalid stored values.');
}

function verifyOrganiserTaskJournal_(state) {
  var tasks = new Map(), used = new Set();
  state.baseline.forEach(function(row) {
    checkOrganiserTaskRow_(row);
    var key = organiserTaskKey_(row);
    if (tasks.has(key)) throw new Error('Organiser task IDs must be unique.');
    tasks.set(key,{row:row,revision:1});
  });
  state.journal.forEach(function(entry) {
    if (typeof entry.key !== 'string' || used.has(entry.key) ||
        !sameOrganiserTask_(tasks.get(entry.id) || null,entry.before)) throw new Error('The Organiser task journal does not match its checkpoint.');
    used.add(entry.key);
    if (!entry.after) {
      if (!entry.before) throw new Error('The Organiser task journal contains an invalid deletion.');
      tasks.delete(entry.id);
      return;
    }
    checkOrganiserTaskRow_(entry.after.row);
    if (organiserTaskKey_(entry.after.row) !== entry.id || entry.after.revision !== (entry.before ? entry.before.revision+1 : 1)) {
      throw new Error('The Organiser task journal contains an invalid revision.');
    }
    tasks.set(entry.id,entry.after);
  });
  var verified = Array.from(tasks.values());
  if (!sameOrganiserTask_(verified,state.rows)) throw new Error('The Organiser task replay differs from PostgreSQL.');
  return verified.map(function(entry) {return entry.row;});
}

function saveOrganiserTaskPg_(data,row) {
  return processOrganiserTaskPgMutation_(data,organiserTaskKey_(row),row);
}

function deleteOrganiserTaskPg_(data,id) {
  return processOrganiserTaskPgMutation_(data,id,null);
}

function processOrganiserTaskPgMutation_(data,id,row) {
  // Organiser saves and the owner rollback use the same ScriptLock.
  var mode = organiserTaskStore_().mode;
  if (mode === 'sheets' && data.taskStorage !== 'postgres') return null;
  if (mode === 'rollback') throw new Error('Task updates are paused while restoring Google Sheets.');
  var previousStorage = data.taskStorage === 'postgres';
  if (mode !== 'postgres' || !previousStorage) throw new Error('Organiser task storage changed. Refresh before saving.');
  var key = String(data.taskMutationId || ''), expected = data.taskRevision;
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(key) || typeof expected !== 'string') throw new Error('Refresh Organiser to get the current task revision.');
  if (row) checkOrganiserTaskRow_(row);
  var db = typeof outageList_ === 'function' ? outageList_('tasks',readOrganiserTaskPg_) : readOrganiserTaskPg_();
  var state = db.state;
  var fingerprint = JSON.stringify([id,expected,row ? row.slice(0,6) : null]);
  var duplicate = state.journal.find(function(entry) {return entry.key === key;});
  if (duplicate) {
    if (duplicate.request !== fingerprint) throw new Error('This task retry ID was used for a different request.');
    return organiserTaskReceipt_(state.epoch,id,duplicate.after,true);
  }
  var index = state.rows.findIndex(function(entry) {return organiserTaskKey_(entry.row) === id;});
  var before = index < 0 ? null : state.rows[index];
  if ((!before && !row) || expected !== (before ? state.epoch+':'+before.revision : '')) throw new Error('This task changed. Refresh before saving.');
  if (!before && state.journal.some(function(entry) {return entry.id === id && !entry.after;})) throw new Error('This task was removed. Refresh before adding it again.');
  var after = row ? {row:row,revision:before ? before.revision+1 : 1} : null;
  if (!after) state.rows.splice(index,1);
  else if (before) state.rows[index] = after;
  else state.rows.push(after);
  state.journal.push({key:key,id:id,request:fingerprint,before:before,after:after});
  var payload = JSON.stringify(state);
  if (payload.length > 4*1024*1024) throw new Error('The Organiser task journal has reached its storage limit.');
  if (typeof outageSaveList_ === 'function' && outageSaveList_('tasks',db,state)) {
    return organiserTaskReceipt_(state.epoch,id,after,false);
  }
  if (!organiserTaskQuery_('UPDATE palz_organiser_tasks.store_v1 SET revision=revision+1,' +
    "payload=public.pgp_sym_encrypt($2,$3,'cipher-algo=aes256,compress-algo=1') WHERE slot AND revision=$1 RETURNING revision",
    [db.revision,payload]).length) throw new Error('This task changed. Refresh before saving.');
  return organiserTaskReceipt_(state.epoch,id,after,false);
}

function organiserTaskReceipt_(epoch,id,saved,duplicate) {
  if (!saved) return {result:'success',action:'delete_organiser_item',id:id,deleted:true,duplicate:duplicate};
  var item = v11115OrganiserItemFromRow_(decodeOrganiserTaskRow_(saved.row));
  item.taskRevision = epoch+':'+saved.revision;
  return {result:'success',action:'save_organiser_item',item:item,duplicate:duplicate};
}

function organiserExistingSheet_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(V11115_ORGANISER_SHEET_);
}

function readOrganiserTaskSheet_(sheet) {
  var result = {tasks:[],other:[],otherIds:new Set()};
  if (!sheet || !sheet.getLastRow()) return result;
  var width = V11115_ORGANISER_HEADERS_.length, count = sheet.getLastRow();
  var range = sheet.getRange(1,1,count,Math.max(width,sheet.getLastColumn()));
  var matrix = range.getValues(), formulas = range.getFormulas(), seen = new Set();
  if (!sameOrganiserTask_(matrix[0].slice(0,width),V11115_ORGANISER_HEADERS_) || formulas[0].slice(0,width).some(Boolean)) {
    throw new Error('The Organiser Sheet headers changed.');
  }
  matrix.slice(1).forEach(function(row,i) {
    var id = organiserTaskKey_(row), type = String(row[1] || '').trim().toLowerCase(), number = i+2;
    if (type === 'task') {
      if (formulas[i+1].some(Boolean) || row.slice(width).some(function(cell){return cell !== '';}) || seen.has(id) || result.otherIds.has(id)) {
        throw new Error('A task has a formula or duplicate ID. The Organiser Sheet was not changed.');
      }
      var encoded = encodeOrganiserTaskRow_(row.slice(0,width));
      checkOrganiserTaskRow_(encoded);
      seen.add(id);
      result.tasks.push({number:number,row:encoded});
    } else {
      if (id && seen.has(id)) throw new Error('An Organiser task shares its ID with another item.');
      if (id) result.otherIds.add(id);
      if (row.some(function(cell){return cell !== '';}) || formulas[i+1].some(Boolean)) {
        result.other.push([number,encodeOrganiserTaskRow_(row).map(function(cell,j) {return formulas[i+1][j] ? {formula:formulas[i+1][j]} : cell;})]);
      }
    }
  });
  return result;
}

function protectOrganiserTaskRange_(sheet,number) {
  var span = sheet.getRange(number,1,1,V11115_ORGANISER_HEADERS_.length);
  var protection = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).find(function(item) {
    return item.getDescription() === ORGANISER_TASK_FENCE_ && item.getRange().getA1Notation() === span.getA1Notation();
  }) || span.protect().setDescription(ORGANISER_TASK_FENCE_);
  var owner = Session.getEffectiveUser();
  protection.addEditor(owner);
  var other = protection.getEditors().filter(function(user){return user.getEmail() !== owner.getEmail();});
  if (other.length) protection.removeEditors(other);
  if (protection.canDomainEdit()) protection.setDomainEdit(false);
  protection.setWarningOnly(false);
}

function removeOrganiserTaskFences_(sheet) {
  sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function(item) {
    if (item.getDescription() === ORGANISER_TASK_FENCE_) item.remove();
  });
}

function verifyLiveOrganiserTasksPostgres() {
  return reminderWithOwnerLock_(function() {
    var mode = organiserTaskStore_().mode, sheet = organiserExistingSheet_();
    var source = readOrganiserTaskSheet_(sheet), baseline = source.tasks.map(function(entry){return entry.row;});
    var proof = {mode:mode,sheetExists:!!sheet,sheetTasks:baseline.length,sheetOtherRows:source.other.length};
    if (mode === 'sheets') {
      var check = organiserTaskQuery_("SELECT public.pgp_sym_decrypt(public.pgp_sym_encrypt('organiser-preflight',$1),$1) AS proof," +
        "has_table_privilege(current_user,'palz_organiser_tasks.store_v1','SELECT,INSERT,UPDATE') AND NOT " +
        "has_table_privilege(current_user,'palz_organiser_tasks.store_v1','DELETE') AS allowed",[])[0];
      proof.postgresReady = check && check.proof === 'organiser-preflight' && ['t','true'].includes(String(check.allowed));
      if (!proof.postgresReady) throw new Error('Organiser PostgreSQL permissions failed preflight.');
    } else {
      var db = readOrganiserTaskPg_(), rows = verifyOrganiserTaskJournal_(db.state);
      proof.postgresTasks = rows.length;
      proof.sheetMatchesCheckpoint = sameOrganiserTask_(baseline,db.state.baseline);
      proof.sheetMatchesPostgres = sameOrganiserTask_(baseline,rows);
      proof.changes = db.state.journal.length;
      proof.protectedTaskRanges = sheet ? sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).filter(function(item) {
        return item.getDescription() === ORGANISER_TASK_FENCE_ && !item.isWarningOnly();
      }).length : 0;
    }
    console.log(JSON.stringify(proof));
    return proof;
  });
}

function cutoverLiveOrganiserTasksPostgres() {
  return reminderWithOwnerLock_(function(properties) {
    if (organiserTaskStore_().mode !== 'sheets') throw new Error('Organiser tasks are already in PostgreSQL or rollback mode.');
    var sheet = organiserExistingSheet_(), enabled = false;
    if (!sheet || !sheet.getLastRow()) sheet = v11115OrganiserSheet_();
    try {
      var source = readOrganiserTaskSheet_(sheet);
      source.tasks.forEach(function(entry){protectOrganiserTaskRange_(sheet,entry.number);});
      SpreadsheetApp.flush();
      var rows = source.tasks.map(function(entry){return entry.row;});
      var state = {epoch:Utilities.getUuid(),bookId:sheet.getParent().getId(),sheetId:sheet.getSheetId(),baseline:rows,
        rows:rows.map(function(row){return {row:row,revision:1};}),journal:[]};
      var payload = JSON.stringify(state);
      if (payload.length > 4*1024*1024) throw new Error('Organiser task checkpoint exceeds the migration limit.');
      organiserTaskQuery_("INSERT INTO palz_organiser_tasks.store_v1(slot,revision,payload) VALUES(true,0,public.pgp_sym_encrypt($1,$2,'cipher-algo=aes256,compress-algo=1'))" +
        ' ON CONFLICT(slot) DO UPDATE SET revision=palz_organiser_tasks.store_v1.revision+1,payload=excluded.payload RETURNING revision',[payload]);
      var saved = readOrganiserTaskPg_();
      if (saved.state.epoch !== state.epoch || !sameOrganiserTask_(verifyOrganiserTaskJournal_(saved.state),rows) ||
          !sameOrganiserTask_(readOrganiserTaskSheet_(sheet).tasks,source.tasks)) throw new Error('Organiser task checkpoint failed readback.');
      properties.setProperty(ORGANISER_TASK_MODE_,'postgres');
      enabled = true;
      var proof = {mode:'postgres',taskRows:rows.length,otherRows:source.other.length,verified:true};
      console.log(JSON.stringify(proof));
      return proof;
    } finally {
      if (!enabled && organiserTaskStore_().mode === 'sheets') removeOrganiserTaskFences_(sheet);
    }
  });
}

function organiserTaskRollbackPlan_(state,expected,current,recovering) {
  var baseline = new Map(state.baseline.map(function(row){return [organiserTaskKey_(row),row];}));
  var target = new Map(expected.map(function(row){return [organiserTaskKey_(row),row];}));
  var active = new Map(current.tasks.map(function(entry){return [organiserTaskKey_(entry.row),entry];}));
  var ids = new Set([].concat(Array.from(baseline.keys()),Array.from(target.keys())));
  ids.forEach(function(id) {
    if (current.otherIds.has(id)) throw new Error('A task shares an ID with a non-task Organiser row. Writes remain paused.');
  });
  if (!recovering && !sameOrganiserTask_(current.tasks.map(function(entry){return entry.row;}),state.baseline)) {
    throw new Error('The Organiser task checkpoint changed. Writes remain paused.');
  }
  var changes = [];
  active.forEach(function(entry,id) {
    var finalRow = target.get(id) || null;
    if (sameOrganiserTask_(entry.row,finalRow)) return;
    if (!sameOrganiserTask_(entry.row,baseline.get(id))) throw new Error('The Organiser task checkpoint changed. Writes remain paused.');
    changes.push({number:entry.number,row:finalRow});
  });
  baseline.forEach(function(_,id) {
    if (!active.has(id) && target.has(id)) throw new Error('An original Organiser task row is missing. Writes remain paused.');
  });
  return {changes:changes,append:expected.filter(function(row){return !active.has(organiserTaskKey_(row));})};
}

function writeOrganiserTaskRestoreRow_(sheet,number,row) {
  protectOrganiserTaskRange_(sheet,number);
  var range = sheet.getRange(number,1,1,V11115_ORGANISER_HEADERS_.length);
  if (!row) {
    range.clearContent();
    return;
  }
  var cells = decodeOrganiserTaskRow_(row).map(function(cell) {
    return typeof cell === 'string' && /^[=']/.test(cell) ? "'" + cell : cell;
  });
  range.setValues([cells]);
}

function rollbackLiveOrganiserTasksToSheets() {
  return reminderWithOwnerLock_(function(properties) {
    var mode = organiserTaskStore_().mode;
    if (mode === 'sheets') {
      var prior = properties.getProperty('PALZ_ORGANISER_TASKS_ROLLBACK_RECEIPT');
      var already = {mode:'sheets',alreadyOnSheets:true,receipt:prior ? JSON.parse(prior) : null};
      console.log(JSON.stringify(already));
      return already;
    }
    if (typeof outageRequireSynced_ === 'function' && mode === 'postgres') outageRequireSynced_('tasks');
    properties.setProperty(ORGANISER_TASK_MODE_,'rollback');
    var db = readOrganiserTaskPg_(), expected = verifyOrganiserTaskJournal_(db.state), sheet = organiserExistingSheet_();
    if (!sheet || sheet.getParent().getId() !== db.state.bookId || sheet.getSheetId() !== db.state.sheetId) {
      throw new Error('The Organiser rollback target identity changed. Writes remain paused.');
    }
    var current = readOrganiserTaskSheet_(sheet);
    var marker = 'PALZ_ORGANISER_TASKS_REPLAY_EPOCH';
    var plan = organiserTaskRollbackPlan_(db.state,expected,current,properties.getProperty(marker) === db.state.epoch);
    properties.setProperty(marker,db.state.epoch);
    var next = sheet.getLastRow()+1;
    var extra = next+plan.append.length-1-sheet.getMaxRows();
    if (extra > 0) sheet.insertRowsAfter(sheet.getMaxRows(),extra);
    plan.changes.forEach(function(change){writeOrganiserTaskRestoreRow_(sheet,change.number,change.row);});
    plan.append.forEach(function(row,i){writeOrganiserTaskRestoreRow_(sheet,next+i,row);});
    SpreadsheetApp.flush();
    var restored = readOrganiserTaskSheet_(sheet);
    var actual = new Map(restored.tasks.map(function(entry){return [organiserTaskKey_(entry.row),entry.row];}));
    if (actual.size !== expected.length || expected.some(function(row){return !sameOrganiserTask_(actual.get(organiserTaskKey_(row)),row);}) ||
        !sameOrganiserTask_(current.other,restored.other) || readOrganiserTaskPg_().revision !== db.revision) {
      throw new Error('Organiser task rollback failed readback. Writes remain paused.');
    }
    var proof = {mode:'sheets',verified:true,taskRows:expected.length,otherRows:restored.other.length,changes:db.state.journal.length,columns:7,
      verifiedAt:new Date().toISOString()};
    properties.setProperty('PALZ_ORGANISER_TASKS_ROLLBACK_RECEIPT',JSON.stringify(proof));
    removeOrganiserTaskFences_(sheet);
    properties.deleteProperty(ORGANISER_TASK_MODE_);
    if (typeof outageKey_ === 'function') properties.deleteProperty(outageKey_('tasks'));
    console.log(JSON.stringify(proof));
    return proof;
  });
}
