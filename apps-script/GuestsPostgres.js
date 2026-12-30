function getGuestsPostgres_(data) {
  var fallback = {result: "success", source: "sheets"};
  var roster = data && data.roster;
  if (roster !== "active" && roster !== "past") return fallback;

  var properties = PropertiesService.getScriptProperties();
  var password = properties.getProperty("PALZ_GUESTS_POSTGRES_PASSWORD") || "";
  var encryptionKey = properties.getProperty("PALZ_GUESTS_POSTGRES_KEY") || "";
  var enabled = function() { return properties.getProperty("PALZ_GUESTS_POSTGRES_ENABLED") === "true"; };
  if (!enabled() || !/^[a-f0-9]{64}$/.test(password) || !/^[a-f0-9]{64}$/.test(encryptionKey)) return properties.getProperty('PALZ_BOOKING_RECORDS_STORAGE') ? bookingRecordUnavailable_() : fallback;

  try {
    var store = typeof bookingRecordsStore_ === 'function' && bookingRecordsStore_();
    if (store) return store.mode === 'postgres' ? bookingRecordRead_(store,{records:['bookings','operations'],care:roster === 'past' ? ['care'] : ['care','intake','legacy']},function(){return bookingRecordGuests_(roster);},{action:"get_guest_roster_postgres",roster:roster,knownRecordVersion:data.knownRecordVersion}) : bookingRecordUnavailable_();
    var day = todayPostgresToday_();
    var version = todayPostgresVersions_(properties);
    var current = function() {
      return enabled() && todayPostgresToday_() === day && todayPostgresVersions_(properties) === version;
    };
    var query = function(sql, params) {
      return waffleNeonQuery_("palz_guests_cache", password, sql, params)[0];
    };
    var publish = function(row) {
      if (!row || !current()) return fallback;
      var snapshot = JSON.parse(row.snapshot);
      var age = Date.now() - snapshot.capturedAt;
      var payload = snapshot.payload;
      if (snapshot.day !== day || snapshot.version !== version || snapshot.roster !== roster ||
          !Number.isFinite(age) || age < 0 || age >= 60000 ||
          !payload || !Array.isArray(payload.bookings) || !Array.isArray(payload.summaries) ||
          (roster === "past"
            ? payload.rosterOnly !== true || payload.totalPastStays !== payload.bookings.length
            : !Array.isArray(payload.laterArrivals) || !Array.isArray(payload.digitalIntakes) ||
              !Array.isArray(payload.legacyIntakes) || !Array.isArray(payload.operations))) return fallback;
      return Object.assign({}, payload, {result: "success", source: "postgres", capturedAt: snapshot.capturedAt});
    };
    var cached = query(
      "SELECT public.pgp_sym_decrypt(payload, $4) AS snapshot FROM palz_guests.snapshot_v1 " +
      "WHERE roster=$1 AND local_day=$2 AND sheet_version=$3 AND captured_at > now() - interval '60 seconds'",
      [roster, day, version, encryptionKey]
    );
    if (cached) return publish(cached);

    var lease = "palz_guests_pg_refresh_" + roster;
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(100)) return fallback;
    try {
      var cache = CacheService.getScriptCache();
      if (cache.get(lease)) return fallback;
      cache.put(lease, "1", 10);
    } finally { lock.releaseLock(); }

    // Normal roster builders only read Sheets. Store a replacement cache, never a booking mutation.
    var capturedAt = Date.now();
    var payload = roster === "past" ? getPastGuestDirectoryPayload_({rosterOnly: true}) : getGuestDirectoryPayload_(true);
    if (!current() || roster === "active" && !Array.isArray(payload.laterArrivals)) return fallback;
    var snapshot = JSON.stringify({day: day, version: version, roster: roster, capturedAt: capturedAt, payload: payload});
    return publish(query(
      "INSERT INTO palz_guests.snapshot_v1(roster,local_day,sheet_version,captured_at,payload) " +
      "VALUES ($1,$2,$3,to_timestamp($4::double precision/1000),public.pgp_sym_encrypt($5,$6,'cipher-algo=aes256,compress-algo=1')) " +
      "ON CONFLICT (roster) DO UPDATE SET local_day=excluded.local_day,sheet_version=excluded.sheet_version," +
      "captured_at=excluded.captured_at,payload=excluded.payload WHERE palz_guests.snapshot_v1.captured_at < excluded.captured_at " +
      "RETURNING public.pgp_sym_decrypt(payload,$6) AS snapshot",
      [roster, day, version, capturedAt, snapshot, encryptionKey]
    ));
  } catch (_) {
    return store || properties.getProperty('PALZ_BOOKING_RECORDS_STORAGE') ? bookingRecordUnavailable_() : fallback;
  }
}
