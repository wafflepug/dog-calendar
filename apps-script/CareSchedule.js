var CARE_SCHEDULE_HEADERS_ = ['Stay ID','Dog ID','Revision','Schedule JSON'];
var CARE_SCHEDULE_TYPES_ = ['feeding','walk','medication'];

function careScheduleSheet_(create) {
  var book = getTargetSheet_().getParent(), sheet = book.getSheetByName('Stay_Care_Schedule');
  if (!sheet && create) sheet = book.insertSheet('Stay_Care_Schedule');
  if (sheet && !sheet.getLastRow() && create) sheet.appendRow(CARE_SCHEDULE_HEADERS_);
  return sheet;
}

function careScheduleRow_(cells, index) {
  return {row:index+2,stayId:cells[0],dogId:cells[1],revision:cells[2],slots:JSON.parse(cells[3])};
}

function careScheduleRows_(store, stayId) {
  store = store || careScheduleStore_();
  if (store.mode !== 'sheets') {
    var read = function(){return {rows:readCurrentCareSchedulePg_(store,stayId)};};
    var data = typeof outageRead_ === 'function' && store.mode === 'postgres' ? outageRead_('schedule',read) : read();
    return data.rows.filter(function(row){
      return !stayId || (Array.isArray(stayId) ? stayId.includes(row[0]) : row[0] === stayId);
    }).map(careScheduleRow_);
  }
  var sheet = careScheduleSheet_(false);
  if (!sheet || !sheet.getLastRow()) return [];
  var rows = sheet.getRange(1,1,sheet.getLastRow(),4).getValues();
  if (JSON.stringify(rows[0]) !== JSON.stringify(CARE_SCHEDULE_HEADERS_)) throw new Error('Care schedule needs review.');
  return rows.slice(1).map(careScheduleRow_);
}

function careScheduleFor_(id, rows) {
  var matches = rows.filter(function(row) { return row.stayId === id.stayId; });
  if (matches.length > 1 || matches.some(function(row) { return row.dogId !== id.dogId; })) throw new Error('Care schedule identity needs review.');
  return matches[0] || {stayId:id.stayId,dogId:id.dogId,revision:'',slots:[]};
}

function careScheduleGet_(data) {
  var id = careRoutineLogResolveStay_(data,false);
  return {result:'success',schedule:careScheduleFor_(id,careScheduleRows_(null,id.stayId))};
}

function careScheduleSave_(data) {
  var store = careScheduleStore_();
  if (store.mode === 'rollback') throw new Error('Care schedule edits are paused while Sheets is restored.');
  var id = careRoutineLogResolveStay_(data,false), previous = careScheduleFor_(id,careScheduleRows_(store,id.stayId));
  if (String(data.expectedRevision || '') !== previous.revision) throw new Error('The care schedule changed. Reload before saving.');
  if (!Array.isArray(data.slots) || data.slots.length > 18) throw new Error('Add up to 18 daily care times.');
  var unique = {};
  var slots = data.slots.map(function(slot) {
    if (!slot || CARE_SCHEDULE_TYPES_.indexOf(slot.type) < 0) throw new Error('Choose a care activity.');
    var time = sitterTime_(slot.time), key = slot.type+':'+time;
    if (!time || unique[key]) throw new Error('Choose a time for each activity and remove duplicates.');
    if (slot.type === 'medication' && data.medicationConfirmed !== true) throw new Error('Confirm the medication schedule before saving.');
    unique[key] = true;
    return {type:slot.type,time:time};
  });
  var revision = Utilities.getUuid(), cells = [id.stayId,id.dogId,revision,JSON.stringify(slots)];
  if (store.mode === 'postgres') {
    if (typeof outageSaveCare_ !== 'function' || !outageSaveCare_('schedule',cells,previous.revision)) {
      appendCareSchedulePg_(store,cells,previous.revision);
    }
  } else {
    var sheet = careScheduleSheet_(true), row = previous.row || sheet.getLastRow()+1;
    if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(),1);
    sheet.getRange(row,1,1,4).setValues([cells]);
  }
  return {result:'success',schedule:{stayId:id.stayId,dogId:id.dogId,revision:revision,slots:slots}};
}

function careScheduleEventId_(stayId, date, slot) {
  var hex = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,[stayId,date,slot.type,slot.time].join('|')).slice(0,16)
    .map(function(byte) { return ((byte + 256) % 256).toString(16).padStart(2,'0'); }).join('');
  return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-8'+hex.slice(17,20)+'-'+hex.slice(20,32);
}

function careScheduleToday_() {
  var store = careActivityStore_(), source = store.mode === 'sheets' ? 'sheets' : 'postgres';
  var now = new Date(), zone = Session.getScriptTimeZone(), date = Utilities.formatDate(now,zone,'yyyy-MM-dd');
  var time = Utilities.formatDate(now,zone,'HH:mm'), inventory = stayOperationBookingIndexV11226_();
  var ids = Object.keys(inventory.byId).filter(function(id){
    var booking = inventory.byId[id];
    return booking.startDate <= date && booking.endDate >= date && inventory.idCounts[id] === 1 &&
      inventory.byKey[booking.stayKey].length === 1 && careRoutineLogUuidValid_(id);
  });
  var operations = ids.length ? readStayOperationsV11226_({stayIds:ids},{inventory:inventory}) : [];
  var active = ids.filter(function(id){
    return operations.some(function(op){return op.stayId === id && op.status === 'checked_in' && !op.identityConflict;});
  });
  var schedules = active.length ? careScheduleRows_(null,active) : [];
  if (!schedules.length) return {result:'success',tasks:[],source:source};
  var eventIds = [];
  schedules.forEach(function(plan){
    plan.slots.forEach(function(slot){eventIds.push(careScheduleEventId_(plan.stayId,date,slot));});
  });
  var completions = {}, latest = {};
  careActivityRowsForSchedule_(store,active,eventIds).forEach(function(row) {
    var stayId = String(row[1] || '').toLowerCase(), dogId = String(row[2] || '').toLowerCase(), type = String(row[4]);
    var recorded = new Date(row[6]), eventId = String(row[0] || '').toLowerCase();
    if (!row[6] || !isFinite(recorded.getTime()) || !eventId || CARE_SCHEDULE_TYPES_.indexOf(type) < 0 ||
        !inventory.byId[stayId] || inventory.idCounts[stayId] !== 1 || String(inventory.byId[stayId].dogId).toLowerCase() !== dogId) return;
    var key = [stayId, dogId, type].join('|'), stamp = recorded.toISOString();
    completions[key+'|'+eventId] = stamp;
    if (!latest[key] || latest[key].recordedAt <= stamp) {
      var note;
      try { note = JSON.parse(row[5]); } catch (_) { note = null; }
      latest[key] = {eventId:eventId, recordedAt:stamp, note:typeof note === 'string' ? note : null};
    }
  });
  var tasks = [];
  schedules.forEach(function(plan) {
    var booking = inventory.byId[plan.stayId];
    if (!booking || inventory.idCounts[plan.stayId] !== 1 || booking.dogId.toLowerCase() !== plan.dogId ||
        booking.startDate > date || booking.endDate < date || inventory.byKey[booking.stayKey].length !== 1) return;
    if (!operations.some(function(op) { return op.stayId === plan.stayId && op.status === 'checked_in' && !op.identityConflict; })) return;
    plan.slots.forEach(function(slot) {
      var key = [plan.stayId,plan.dogId,slot.type].join('|');
      var eventId = careScheduleEventId_(plan.stayId,date,slot), completedAt = completions[key+'|'+eventId] || '';
      tasks.push({stayId:plan.stayId,dogId:plan.dogId,stayKey:booking.stayKey,dogName:booking.dogName,date:date,
        dogNumber:booking.dogNumber || '',species:booking.species || 'dog',
        type:slot.type,time:slot.time,eventId:eventId,completedAt:completedAt,lastActivity:latest[key] || null,overdue:!completedAt && slot.time < time});
    });
  });
  tasks.sort(function(a,b) { return a.time.localeCompare(b.time) || a.dogName.localeCompare(b.dogName); });
  return {result:'success',tasks:tasks,date:date,time:time,timeZone:zone,source:source};
}

function careScheduleComplete_(data) {
  var task = careScheduleToday_().tasks.find(function(row) { return row.eventId === data.eventId && row.stayId === data.stayId && row.dogId === data.dogId; });
  if (!task) throw new Error('This care activity is no longer on today’s schedule.');
  if (task.type === 'medication' && data.medicationConfirmed !== true) throw new Error('Confirm that medication was given.');
  return recordCareRoutineEvent_({stayId:task.stayId,dogId:task.dogId,stayKey:task.stayKey,eventId:task.eventId,type:task.type,note:'Scheduled '+task.time});
}
