/* Shared planning settings and stay-specific handover times. Mutations use the router lock. */
var SITTER_PLANNING_KEY_ = 'PALZ_SITTER_PLANNING_V1';
function sitterDate_(value) {
  var s = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s + 'T12:00:00Z')) || new Date(s + 'T12:00:00Z').toISOString().slice(0,10) !== s) throw new Error('Choose a valid date.');
  return s;
}
function sitterTime_(value) {
  var s = String(value || '');
  if (s && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) throw new Error('Choose a valid handover time.');
  return s;
}
function sitterPlanningRules_() {
  var raw = PropertiesService.getScriptProperties().getProperty(SITTER_PLANNING_KEY_);
  return raw ? JSON.parse(raw) : {version:1, revision:'', maxDogs:null, blocked:[], arrivalFrom:'', arrivalTo:'', pickupFrom:'', pickupTo:''};
}
function saveSitterPlanningRules_(data) {
  var previous = sitterPlanningRules_();
  if (String(data.expectedRevision || '') !== previous.revision) throw new Error('Availability changed on another device. Reload before saving.');
  var rules = typeof data.rules === 'string' ? JSON.parse(data.rules) : data.rules;
  if (!rules || typeof rules !== 'object') throw new Error('Availability settings are required.');
  var max = rules.maxDogs === '' || rules.maxDogs === null ? null : Number(rules.maxDogs);
  if (max !== null && (!Number.isInteger(max) || max < 1 || max > 100)) throw new Error('Maximum dogs must be 1–100, or blank for no limit.');
  if (!Array.isArray(rules.blocked) || rules.blocked.length > 30) throw new Error('Use at most 30 time-off periods.');
  var next = {version:1, revision:Utilities.getUuid(), maxDogs:max, blocked:rules.blocked.map(function(b) {
    var start = sitterDate_(b.start), end = sitterDate_(b.end);
    if (end < start) throw new Error('Time off must end on or after its start.');
    return {start:start, end:end};
  })};
  ['arrivalFrom','arrivalTo','pickupFrom','pickupTo'].forEach(function(k) {next[k] = sitterTime_(rules[k]);});
  ['arrival','pickup'].forEach(function(k) {if (!!next[k+'From'] !== !!next[k+'To'] || next[k+'From'] > next[k+'To']) throw new Error('Choose both ends of a same-day handover window.');});
  PropertiesService.getScriptProperties().setProperty(SITTER_PLANNING_KEY_, JSON.stringify(next));
  return {result:'success', rules:next};
}
function sitterPlanningAssert_(rows, start, end, name, excludeRow) {
  var rules = sitterPlanningRules_();
  if (!rules.maxDogs && !rules.blocked.length) return;
  start = sitterDate_(start); end = sitterDate_(end);
  if (end < start || (Date.parse(end)-Date.parse(start))/86400000 > 730) throw new Error('Booking dates must span no more than 730 days.');
  if (rules.blocked.some(function(b) {return start <= b.end && end >= b.start;})) throw new Error('These dates overlap your saved time off. Change the dates or update Availability in Settings.');
  if (!rules.maxDogs) return;
  var count = function(n) {return Math.max(1, String(n || '').split(/&|\s+and\s+/i).filter(function(x){return x.trim();}).length);};
  var bookings = rows.slice(1).map(function(r,i) {return {row:i+2, name:r[1], start:normalizeDateValue_(r[3]), end:normalizeDateValue_(r[4] || r[3]), type:String(r[11] || '').toLowerCase()};}).filter(function(b) {return b.row !== excludeRow && ['boarding','confirmed boarding'].indexOf(b.type) >= 0 && b.start <= end && b.end >= start;});
  for (var stamp=Date.parse(start+'T12:00:00Z'); stamp<=Date.parse(end+'T12:00:00Z'); stamp+=86400000) {
    var date=new Date(stamp).toISOString().slice(0,10), total=count(name);
    bookings.forEach(function(b){if(b.start<=date && b.end>=date) total+=count(b.name);});
    if (total > rules.maxDogs) throw new Error('Maximum '+rules.maxDogs+' dogs would be exceeded on '+date+'. Update Availability or choose other dates.');
  }
}
function sitterHandoverValidate_(data, start, end, previous) {
  var dropoff=sitterTime_(data.dropoffTime), pickup=sitterTime_(data.pickupTime);
  if (start===end && dropoff && pickup && pickup<dropoff) throw new Error('Same-day pickup cannot be before drop-off.');
  var r=sitterPlanningRules_();
  if (dropoff && (!previous || dropoff !== previous.dropoffTime) && r.arrivalFrom && (dropoff<r.arrivalFrom || dropoff>r.arrivalTo)) throw new Error('Drop-off must be within the saved arrival window '+r.arrivalFrom+'–'+r.arrivalTo+'.');
  if (pickup && (!previous || pickup !== previous.pickupTime) && r.pickupFrom && (pickup<r.pickupFrom || pickup>r.pickupTo)) throw new Error('Pickup must be within the saved pickup window '+r.pickupFrom+'–'+r.pickupTo+'.');
  return {dropoffTime:dropoff,pickupTime:pickup};
}
function sitterHandoverSheet_(write) {
  var book=getTargetSheet_().getParent(), sheet=book.getSheetByName('Stay_Handover_Times');
  if(!sheet && write) {sheet=book.insertSheet('Stay_Handover_Times');sheet.appendRow(['Stay ID','Dog ID','Times JSON','Revision']);sheet.setFrozenRows(1);}
  if(sheet && JSON.stringify(sheet.getRange(1,1,1,4).getValues()[0])!==JSON.stringify(['Stay ID','Dog ID','Times JSON','Revision'])) throw new Error('Handover times schema needs review.');
  return sheet;
}
function sitterHandoverRows_() {
  var sheet = sitterHandoverSheet_(false);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2,1,sheet.getLastRow()-1,4).getValues().map(function(row,index) {
    return {row:index+2,stayId:String(row[0]),dogId:String(row[1]),times:JSON.parse(String(row[2])),revision:String(row[3])};
  });
}
function sitterHandoverRead_(identity, rows) {
  var matches = (rows || sitterHandoverRows_()).filter(function(row){return row.stayId === identity.stayId;});
  if(matches.length>1 || matches.some(function(r){return r.dogId!==identity.dogId;})) throw new Error('Handover identity is ambiguous.');
  return matches[0] || {stayId:identity.stayId,dogId:identity.dogId,times:{dropoffTime:'',pickupTime:''},revision:''};
}
function getSitterHandover_(data) {
  var id=careRoutineLogResolveStay_(data,false);
  return {result:'success',record:sitterHandoverRead_(id)};
}
function saveSitterHandover_(data) {
  var id=careRoutineLogResolveStay_(data,false), old=sitterHandoverRead_(id), times=sitterHandoverValidate_(data,id.booking.startDate,id.booking.endDate,old.times);
  if (sitterHandoverTimesMatch_(old.times, times)) return {result:'success',record:old};
  if(String(data.expectedRevision || '')!==old.revision) {
    throw new Error('Handover times changed on another device. Reload before saving.');
  }
  return {result:'success',record:writeSitterHandover_(id, old, times)};
}

function sitterHandoverTimesMatch_(first, second) {
  return first.dropoffTime === second.dropoffTime && first.pickupTime === second.pickupTime;
}

function writeSitterHandover_(identity, previous, times, actor) {
  var sheet = sitterHandoverSheet_(true);
  var revision = Utilities.getUuid();
  carePgWrite_('times',sheet,previous.row || sheet.getLastRow()+1,
    [identity.stayId, identity.dogId, JSON.stringify(times), revision]);
  recordStayReviewChange_(identity.stayId, identity.dogId, identity.booking?.dogName, "Handover times", previous.times, times, {dropoffTime:"Drop-off time",pickupTime:"Pick-up time"}, actor ? "Owner intake" : "Handover", actor);
  return {stayId:identity.stayId, dogId:identity.dogId, times:times, revision:revision};
}

// Called while the intake receipt holds the script lock for the verified stay.
function saveIntakeHandoverTimes_(identity, answers, expectedRevision) {
  var dropoff = sitterTime_(answers.dropOffTime);
  var pickup = sitterTime_(answers.pickUpTime);
  if (!dropoff && !pickup) return;
  var previous = sitterHandoverRead_(identity);
  // Owner estimates can fall outside the sitter's usual booking windows.
  var times = {
    dropoffTime: dropoff || previous.times.dropoffTime,
    pickupTime: pickup || previous.times.pickupTime
  };
  if (!sitterHandoverTimesMatch_(previous.times, times)) {
    if (expectedRevision !== undefined && previous.revision !== expectedRevision) {
      // Preserve a sitter edit made while the PDF was being generated.
      var request = palzOwnerHandoverRequest_(identity);
      if (!request || request.status !== 'pending') {
        palzOwnerHandoverRequest_(identity,{id:Utilities.getUuid(),status:'pending',
          baseRevision:previous.revision,startDate:identity.booking.startDate,
          endDate:identity.booking.endDate,times:times});
      }
      return;
    }
    writeSitterHandover_(identity, previous, times, "Owner");
  }
}

function getSitterDayHandovers_(data) {
  data = data || {};
  var today = data.date ? sitterDate_(data.date) : Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var index=stayOperationBookingIndexV11226_(), sheet=sitterHandoverSheet_(false), times={};
  if(sheet && sheet.getLastRow()>1) sheet.getRange(2,1,sheet.getLastRow()-1,4).getValues().forEach(function(r){var id=String(r[0]);if(times[id])times[id]={conflict:true};else times[id]={dogId:String(r[1]),times:JSON.parse(String(r[2]))};});
  var entries=[];
  if (Array.isArray(data.stayIds)) {
    var asked = data.stayIds.slice(0, 150).map(function(id) { return String(id).toLowerCase(); });
    var statuses = Array.from(new Set(asked)).map(function(id) {
      var booking = index.byId[id], saved = times[id];
      if (!booking || index.idCounts[id] !== 1 || !booking.dogId ||
          saved && (saved.conflict || saved.dogId !== booking.dogId)) return null;
      return {stayId: booking.stayId, dogId: booking.dogId, stayKey: booking.stayKey,
        dropoff: Boolean(saved && saved.times.dropoffTime), pickup: Boolean(saved && saved.times.pickupTime)};
    }).filter(Boolean);
    return {result:'success', statuses: statuses};
  }
  Object.keys(index.byKey).forEach(function(k){var list=index.byKey[k];if(list.length!==1)return;var b=list[0], t=times[b.stayId], valid=index.idCounts[b.stayId]===1 && (!t || !t.conflict && t.dogId===b.dogId);if(!valid)return;
    if(b.startDate===today)entries.push({stayId:b.stayId,dogId:b.dogId,dogName:b.dogName,type:'Drop-off',time:t ? t.times.dropoffTime : ''});
    if(b.endDate===today)entries.push({stayId:b.stayId,dogId:b.dogId,dogName:b.dogName,type:'Pickup',time:t ? t.times.pickupTime : ''});
  });
  entries.sort(function(a,b){return (a.time || '99:99').localeCompare(b.time || '99:99') || a.dogName.localeCompare(b.dogName);});
  return {result:'success',date:today,entries:entries};
}

function getSitterRosterPickups_() {
  var sheet = sitterHandoverSheet_(false);
  if (!sheet || sheet.getLastRow() < 2) return {result:'success', pickups:[]};
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var index = stayOperationBookingIndexV11226_();
  var counts = Object.create(null);
  var pickups = [];
  sheet.getRange(2, 1, sheet.getLastRow()-1, 3).getValues().forEach(function(row) {
    var stayId = String(row[0]).toLowerCase(), dogId = String(row[1]);
    var booking = index.byId[stayId];
    counts[stayId] = (counts[stayId] || 0) + 1;
    if (!booking || index.idCounts[stayId] !== 1 || booking.dogId !== dogId ||
        booking.startDate > today || booking.endDate < today) return;
    var entry = {stayId:stayId, dogId:dogId, stayKey:booking.stayKey, time:JSON.parse(String(row[2])).pickupTime};
    pickups.push(entry);
  });
  return {result:'success', pickups:pickups.filter(function(entry) { return entry.time && counts[entry.stayId] === 1; })};
}

// Saved pickup-time reminders use a supplied local date window so the five-minute
// email checker can include a midnight pickup that falls on the following day.
function getSitterCheckoutReminderPickups_(startDate, endDate) {
  var sheet = sitterHandoverSheet_(false);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var start = sitterDate_(startDate), end = sitterDate_(endDate);
  if (end < start || (Date.parse(end + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400000 > 1) return [];
  var index = stayOperationBookingIndexV11226_(), counts = Object.create(null), pickups = [];
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues().forEach(function(row) {
    var stayId = String(row[0] || '').trim().toLowerCase(), dogId = String(row[1] || '').trim();
    if (!stayId) return;
    counts[stayId] = (counts[stayId] || 0) + 1;
    var booking = index.byId[stayId];
    if (!booking || index.idCounts[stayId] !== 1 || booking.dogId !== dogId ||
        booking.endDate < start || booking.endDate > end) return;
    var times;
    try { times = JSON.parse(String(row[2] || '{}')); } catch (ignore) { return; }
    var time = String(times && times.pickupTime || '');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return;
    pickups.push({stayId:stayId, dogId:dogId, dogName:booking.dogName, stayKey:booking.stayKey, date:booking.endDate, time:time});
  });
  return pickups.filter(function(pickup) { return counts[pickup.stayId] === 1; });
}

function readPalzBusinessBrand_() {
  var props = PropertiesService.getScriptProperties();
  var stored = props.getProperty('PALZ_BUSINESS_BRAND');
  if (stored) return JSON.parse(stored);
  return {name:props.getProperty('PALZ_BUSINESS_NAME') || 'Waffle House', tagline:'Dog sitting, organised.', icon:''};
}

function savePalzBusinessName_(data) {
  var name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new Error('Enter a business name between 1 and 60 characters.');
  }
  var brand = readPalzBusinessBrand_();
  if (data.tagline !== undefined) {
    if (typeof data.tagline !== 'string' || data.tagline.length > 80 || /[\x00-\x1f\x7f]/.test(data.tagline)) {
      throw new Error('Use up to 80 characters for the tagline.');
    }
    brand.tagline = data.tagline.trim();
  }
  if (data.icon !== undefined) {
    if (typeof data.icon !== 'string' || data.icon.length > 1350 ||
        (data.icon && !/^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(data.icon))) {
      throw new Error('Choose a supported business icon.');
    }
    brand.icon = data.icon;
  }
  brand.name = name;
  PropertiesService.getScriptProperties().setProperty('PALZ_BUSINESS_BRAND', JSON.stringify(brand));
  return Object.assign({result:'success'}, brand);
}

function bookingPetSpecies_(value) {
  var species = String(value || 'dog').trim().toLowerCase();
  if (species !== 'dog' && species !== 'cat') throw new Error('Choose Dog or Cat.');
  return species;
}
function setBookingPetSpecies_(sheet, row, value) {
  if (bookingPetSpecies_(value) === 'dog') return row;
  var width = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0];
  var column = headers.findIndex(function(header) {return String(header).trim().toLowerCase() === 'species';});
  if (column < 0) {
    column = width;
    if (sheet.getMaxColumns && column >= sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), 1);
    sheet.getRange(1, column + 1).setValue('Species');
  }
  while (row.length <= column) row.push('');
  row[column] = 'Cat';
  return row;
}
