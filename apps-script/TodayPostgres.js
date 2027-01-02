var TODAY_POSTGRES_HOST_ = 'ep-odd-snow-bkbtwzq4.c-2.ap-southeast-2.aws.neon.tech';
var TODAY_POSTGRES_FRESH_MS_ = 60000;
var TODAY_POSTGRES_SELECT_ = ['Dog Name', 'Breed', 'Start Date', 'End Date', 'Booking Type',
  'Request Source', 'Dog ID', 'Dog Number', 'Stay ID', 'Species', 'Waitlisted'];

function todayPostgresQuery_(password, query, params) {
  return waffleNeonQuery_('palz_today_cache', password, query, params);
}

function waffleNeonQuery_(role, password, query, params) {
  var connection = 'postgresql://' + role + ':' + password + '@' + TODAY_POSTGRES_HOST_ + '/neondb?sslmode=require';
  if (typeof neonPauseActive_ === 'function' && neonPauseActive_()) throw Error('Background database refresh paused.');
  if (typeof waffleReserveFetch_ === 'function' && !waffleReserveFetch_()) throw Error('Background database refresh paused.');
  var result, success = false, status = 0;
  try {
    result = UrlFetchApp.fetch('https://' + TODAY_POSTGRES_HOST_ + '/sql', {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({query:query, params:params}),
      headers: {'Neon-Connection-String':connection, 'Neon-Raw-Text-Output':'true', 'Neon-Array-Mode':'false'},
      followRedirects: false,
      muteHttpExceptions: true
    });
    status = result.getResponseCode();
    if (status !== 200) throw new Error('PostgreSQL read unavailable');
    var data = JSON.parse(result.getContentText());
    if (!Array.isArray(data.rows)) throw new Error('Invalid PostgreSQL response');
    success = true;
    return data.rows;
  } catch (error) {
    // Keep diagnostics free of URLs, credentials, SQL and record contents.
    var message = String(error && error.message || '');
    var failure = status ? 'HTTP_'+status : /bandwidth/i.test(message) ? 'bandwidth' :
      /too many times|limit exceeded/i.test(message) ?
        (/one day|daily/i.test(message) ? 'daily-limit' : /short time|per second/i.test(message) ? 'rate-limit' :
          /urlfetch|url fetch/i.test(message) ? 'urlfetch-limit' : 'service-limit') : /quota/i.test(message) ? 'quota' :
      /timed out|timeout/i.test(message) ? 'timeout' : /dns|host not found/i.test(message) ? 'dns' :
      /ssl|certificate/i.test(message) ? 'tls' : /permission|authoriz/i.test(message) ? 'permission' : 'transport';
    if (typeof console !== 'undefined' && console.warn) console.warn('Neon connection failure: '+failure);
    // Only connectivity and service availability qualify for offline writes.
    if (status === 402 || status === 429 || status >= 500 ||
        (!status && /^(transport|timeout|dns|bandwidth|quota|.*-limit)$/.test(failure))) {
      var unavailable = new Error('Neon unavailable.');
      unavailable.outage = true;
      throw unavailable;
    }
    throw error;
  } finally {
    if (typeof neonUpdatePause_ === 'function') neonUpdatePause_(success ? 200 : status || 0, failure);
    if (typeof neonTransferRecord_ === 'function') {
      try { neonTransferRecord_(role,result,success); } catch (_) { /* Best effort. */ }
    }
  }
}

// Owner-only, read-only probe using the exact transport and role used by Care.
function verifyNeonConnection() {
  var owner = String(Session.getEffectiveUser().getEmail() || '');
  if (!owner || Session.getActiveUser().getEmail() !== owner) throw Error('Owner authentication required.');
  var started = Date.now();
  var result = {connected:false,careReadable:false};
  try {
    var rows = bookingPgQuery_('SELECT 1 AS ready',[],true);
    result.connected = rows.length === 1 && Number(rows[0].ready) === 1;
    if (result.connected) {
      var care = carePgSettings_('records');
      if (care.mode === 'postgres') {
        var journal = bookingPgQuery_('SELECT EXISTS (SELECT 1 FROM palz_booking_writes.revisions WHERE epoch=$1) AS present',[care.epoch],true);
        result.careReadable = journal.length === 1;
        result.careHasRows = result.careReadable && ['t','true'].indexOf(String(journal[0].present)) !== -1;
      }
    }
  } catch (_) { /* The transport logs only its sanitised failure category. */ }
  result.elapsedMs = Date.now()-started;
  console.log(JSON.stringify(result));
  return result;
}

function todayPostgresVersions_(properties) {
  return ['calendar', 'directory'].map(function(scope) {
    return properties.getProperty(getWaffleDataVersionPropertyKey_(scope)) || '1';
  }).join(':');
}

function todayPostgresToday_() {
  return Utilities.formatDate(new Date(), 'Australia/Sydney', 'yyyy-MM-dd');
}

function projectPostgresToday_(values, operations, day, startedAt) {
  var header = (values[0] || []).map(function(value) {return String(value).toLowerCase().trim();});
  var required = TODAY_POSTGRES_SELECT_.slice(0, 5).concat(['Dog ID', 'Stay ID']);
  if (required.some(function(label) {
    var name = label.toLowerCase();
    return header.indexOf(name) < 0 || header.indexOf(name) !== header.lastIndexOf(name);
  })) throw new Error('Today booking fields unavailable');
  var index = {};
  TODAY_POSTGRES_SELECT_.concat(['Notes']).forEach(function(label) {index[label] = header.indexOf(label.toLowerCase());});
  var fortyDays = new Date(Date.parse(day + 'T00:00:00Z') + 40 * 86400000).toISOString().slice(0,10);
  var keys = Object.create(null);
  var bookings = values.slice(1).filter(function(row) {
    var name = String(row[index['Dog Name']] || '').trim();
    var start = normalizeDateValue_(row[index['Start Date']]);
    var end = normalizeDateValue_(row[index['End Date']]) || start;
    var type = String(row[index['Booking Type']] || '').trim().toLowerCase();
    if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
        end < start || (type && ['boarding','confirmed boarding','potential stay','meet & greet'].indexOf(type) < 0)) return false;
    return type === 'potential stay' || (end >= day && start <= fortyDays);
  }).map(function(row) {
    var name = String(row[index['Dog Name']] || '').trim();
    var start = normalizeDateValue_(row[index['Start Date']]);
    var end = normalizeDateValue_(row[index['End Date']]) || start;
    var type = String(row[index['Booking Type']] || '').trim().toLowerCase() || 'boarding';
    var stayId = String(row[index['Stay ID']] || '').trim().toLowerCase();
    var stayKey = makeGuestStayKey_(name, start, end);
    if (type === 'boarding' || type === 'confirmed boarding') keys[stayId ? 'id:' + stayId : 'key:' + stayKey] = true;
    var meetTime = type === 'meet & greet' ?
      (String(row[index.Notes] || '').match(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:AM|PM)\b)?/i) || [''])[0] : '';
    return {name:name, start:start, end:end, type:type, stayId:stayId, stayKey:stayKey,
      dogId:String(row[index['Dog ID']] || '').trim(), dogNumber:String(row[index['Dog Number']] || '').trim(),
      breed:String(row[index.Breed] || '').trim(), species:String(row[index.Species] || '').trim().toLowerCase(),
      requestSource:String(row[index['Request Source']] || '').trim(),
      waitlisted:String(row[index.Waitlisted] || '').toLowerCase() === 'true', meetTime:meetTime};
  });
  var projectedOperations = operations.filter(function(record) {
    var id = String(record.stayId || '').toLowerCase();
    return keys[id ? 'id:' + id : 'key:' + record.stayKey] ||
      record.identityConflict && keys['id:' + String(record.identityStayId || '').toLowerCase()];
  }).map(function(record) {
    return {stayId:record.stayId, stayKey:record.stayKey, dogName:record.dogName,
      status:record.status, updatedAt:record.updatedAt, actualCheckoutDate:record.actualCheckoutDate,
      checkedInAt:record.checkedInAt, checkedOutAt:record.checkedOutAt, identityConflict:!!record.identityConflict,
      identityStayId:record.identityStayId};
  });
  return {day:day, capturedAt:startedAt, bookings:bookings, operations:projectedOperations};
}

function getTodayPostgres_(request) {
  var properties = PropertiesService.getScriptProperties();
  var password = properties.getProperty('PALZ_TODAY_POSTGRES_PASSWORD') || '';
  var fallback = {result:'success', source:'sheets'};
  try {
    var store = typeof bookingRecordsStore_ === 'function' && bookingRecordsStore_();
    if (store) return store.mode === 'postgres' ? bookingRecordRead_(store,{records:['bookings','operations'],care:[]},bookingRecordToday_,{action:'get_today_postgres',knownTodayVersion:request && request.knownTodayVersion}) : bookingRecordUnavailable_();
    // The full records store has its own configuration and verified fallback.
    // The retired Today cache credentials only apply to the standalone cache.
    if (properties.getProperty('PALZ_TODAY_POSTGRES_ENABLED') !== 'true' || !/^[a-f0-9]{64}$/.test(password)) return fallback;
    var versions = todayPostgresVersions_(properties);
    var day = todayPostgresToday_();
    var snapshot = todayPostgresQuery_(password,
      "SELECT payload::text AS payload FROM palz_today.snapshot WHERE slot AND local_day=$1 AND sheet_version=$2 AND captured_at > now() - interval '60 seconds'",
      [day, versions])[0];
    function publish(row) {
      var payload = JSON.parse(row.payload);
      if (properties.getProperty('PALZ_TODAY_POSTGRES_ENABLED') !== 'true' ||
          todayPostgresVersions_(properties) !== versions || todayPostgresToday_() !== day ||
          Date.now() - payload.capturedAt >= TODAY_POSTGRES_FRESH_MS_) return fallback;
      return {result:'success', source:'postgres', payload:payload};
    }
    if (snapshot) return publish(snapshot);

    // Only the cache record is written here. The Sheets workbook is read-only.
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(100)) return fallback;
    try {
      // This lock is used only to claim a short refresh lease, never during network I/O.
      var cache = CacheService.getScriptCache();
      if (cache.get('palz_today_pg_refresh')) return fallback;
      cache.put('palz_today_pg_refresh', '1', 12);
    } finally { lock.releaseLock(); }
    var startedAt = Date.now();
    var sheet = getTargetSheet_();
    var operationName = properties.getProperty('STAY_OPERATIONS_SHEET_NAME') || 'Stay_Operations';
    var operationSheet = sheet.getParent().getSheetByName(operationName.trim());
    if (!operationSheet || operationSheet.getLastRow() < 1) return fallback;
    var values = sheet.getDataRange().getDisplayValues();
    var operations = readStayOperations_(null, {sheet:sheet, rows:values});
    var projection = projectPostgresToday_(values, operations, day, startedAt);
    if (todayPostgresVersions_(properties) !== versions || todayPostgresToday_() !== day) return fallback;
    var published = todayPostgresQuery_(password,
      "INSERT INTO palz_today.snapshot(slot,local_day,sheet_version,captured_at,payload) VALUES (true,$1,$2,to_timestamp($3::double precision/1000),$4::jsonb) ON CONFLICT(slot) DO UPDATE SET local_day=excluded.local_day,sheet_version=excluded.sheet_version,captured_at=excluded.captured_at,payload=excluded.payload WHERE palz_today.snapshot.captured_at < excluded.captured_at RETURNING payload::text AS payload",
      [day, versions, startedAt, JSON.stringify(projection)])[0];
    return published ? publish(published) : fallback;
  } catch (_) { return store || properties.getProperty('PALZ_BOOKING_RECORDS_STORAGE') ? bookingRecordUnavailable_() : fallback; }
}
