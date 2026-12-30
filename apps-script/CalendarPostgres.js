var CALENDAR_SOURCE_CSV_ = "https://docs.google.com/spreadsheets/d/e/2PACX-1vT63UsPjcg3GB4lTB6cewLaTRS_yJP4kpOMSMsTTnvTw1Wbjn3CgtZc_c6li28ihjzkHnphFt0XcFTt/pub?gid=1639615540&single=true&output=csv";

function readCalendarSnapshotFromSheets_() {
  // Mirror the existing published feed, preserving physical row order and display formatting.
  var response = UrlFetchApp.fetch(CALENDAR_SOURCE_CSV_ + "&_ts=" + Date.now(), {muteHttpExceptions: true});
  if (response.getResponseCode() !== 200) throw new Error("Calendar feed unavailable");
  var csv = response.getContentText("UTF-8");
  var headings = Utilities.parseCsv(csv.split(/\r?\n/, 1)[0].replace(/^\uFEFF/, ""))[0] || [];
  if (csv.length > 1024 * 1024 || String(headings[1]).trim().toLowerCase() !== "dog name" ||
      String(headings[3]).trim().toLowerCase() !== "start date" ||
      String(headings[11]).trim().toLowerCase() !== "booking type") throw new Error("Unexpected Calendar feed");
  return {csv: csv, potentialStays: readPotentialStayRecords_()};
}

function getCalendarPostgres_(data) {
  var fallback = {result: "success", source: "sheets"};
  var properties = PropertiesService.getScriptProperties();
  var password = properties.getProperty("PALZ_CALENDAR_POSTGRES_PASSWORD") || "";
  var key = properties.getProperty("PALZ_CALENDAR_POSTGRES_KEY") || "";
  var enabled = function() { return properties.getProperty("PALZ_CALENDAR_POSTGRES_ENABLED") === "true"; };
  if (!enabled() || !/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(key)) return properties.getProperty('PALZ_BOOKING_RECORDS_STORAGE') ? bookingRecordUnavailable_() : fallback;

  try {
    var store = typeof bookingRecordsStore_ === 'function' && bookingRecordsStore_();
    if (store) return store.mode === 'postgres' ? bookingRecordRead_(store,{records:['bookings'],care:[]},bookingRecordCalendar_,{action:'get_calendar_postgres',knownRecordVersion:data && data.knownRecordVersion}) : bookingRecordUnavailable_();
    var version = todayPostgresVersions_(properties);
    var current = function() { return enabled() && todayPostgresVersions_(properties) === version; };
    var query = function(sql, params) { return waffleNeonQuery_("palz_calendar_cache", password, sql, params)[0]; };
    var publish = function(row) {
      if (!row || !current()) return fallback;
      var snapshot = JSON.parse(row.snapshot);
      var age = Date.now() - snapshot.capturedAt;
      if (snapshot.version !== version || !Number.isFinite(age) || age < 0 || age >= 90000 ||
          typeof snapshot.csv !== "string" || !Array.isArray(snapshot.potentialStays)) return fallback;
      return {result: "success", source: "postgres", capturedAt: snapshot.capturedAt,
        csv: snapshot.csv, potentialStays: snapshot.potentialStays};
    };
    var cached = query(
      "SELECT public.pgp_sym_decrypt(payload,$2) AS snapshot FROM palz_calendar.snapshot_v1 " +
      "WHERE slot AND sheet_version=$1 AND captured_at > now() - interval '90 seconds'",
      [version, key]
    );
    if (cached) return publish(cached);

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(100)) return fallback;
    try {
      var cache = CacheService.getScriptCache();
      if (cache.get("palz_calendar_pg_refresh")) return fallback;
      cache.put("palz_calendar_pg_refresh", "1", 12);
    } finally { lock.releaseLock(); }

    var capturedAt = Date.now();
    var data = readCalendarSnapshotFromSheets_();
    if (!current()) return fallback;
    var snapshot = JSON.stringify({version: version, capturedAt: capturedAt, csv: data.csv, potentialStays: data.potentialStays});
    if (snapshot.length > 1024 * 1024) return fallback;
    return publish(query(
      "INSERT INTO palz_calendar.snapshot_v1(slot,sheet_version,captured_at,payload) " +
      "VALUES (true,$1,to_timestamp($2::double precision/1000),public.pgp_sym_encrypt($3,$4,'cipher-algo=aes256,compress-algo=1')) " +
      "ON CONFLICT (slot) DO UPDATE SET sheet_version=excluded.sheet_version,captured_at=excluded.captured_at," +
      "payload=excluded.payload WHERE palz_calendar.snapshot_v1.captured_at < excluded.captured_at " +
      "RETURNING public.pgp_sym_decrypt(payload,$4) AS snapshot",
      [version, capturedAt, snapshot, key]
    ));
  } catch (_) {
    return store || properties.getProperty('PALZ_BOOKING_RECORDS_STORAGE') ? bookingRecordUnavailable_() : fallback;
  }
}
