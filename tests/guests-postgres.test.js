const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const backend = fs.readFileSync('apps-script/GuestsPostgres.js', 'utf8');
const frontend = fs.readFileSync('waffle-app.js', 'utf8');
const requestSourceWrapper = fs.readFileSync('apps-script/V1117RequestSourceProfile.js', 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const active = {bookings: [{stayId: 'current'}], laterArrivals: [{stayId: 'later'}],
  summaries: [], digitalIntakes: [], legacyIntakes: [], operations: []};
const past = {bookings: [{stayId: 'past'}], summaries: [], rosterOnly: true, totalPastStays: 1};
const fallback = {result: 'success', source: 'sheets'};

function harness({enabled = true, mode = 'hit'} = {}) {
  let version = '7:8';
  const day = '2026-12-21';
  const calls = [];
  const context = vm.createContext({
    PropertiesService: {getScriptProperties: () => ({getProperty: name => ({
      PALZ_GUESTS_POSTGRES_ENABLED: String(enabled),
      PALZ_GUESTS_POSTGRES_PASSWORD: 'a'.repeat(64),
      PALZ_GUESTS_POSTGRES_KEY: 'b'.repeat(64)
    })[name]})},
    todayPostgresToday_: () => day,
    todayPostgresVersions_: () => version,
    LockService: {getScriptLock: () => ({tryLock: () => true, releaseLock() {}})},
    CacheService: {getScriptCache: () => ({get: () => null, put() {}})},
    getGuestDirectoryPayload_: later => {
      assert.equal(later, true);
      calls.push('build active');
      if (mode === 'version change') version = '7:9';
      return active;
    },
    getPastGuestDirectoryPayload_: options => {
      assert.equal(options.rosterOnly, true);
      calls.push('build past');
      return past;
    },
    waffleNeonQuery_: (role, password, query, params) => {
      assert.equal(role, 'palz_guests_cache');
      assert.equal(password, 'a'.repeat(64));
      assert.match(query, /palz_guests\.snapshot_v1/);
      const [roster, requestDay, requestVersion] = params;
      assert.equal(requestDay, day);
      assert.equal(requestVersion, '7:8');
      if (query.startsWith('SELECT')) {
        calls.push('SELECT ' + roster);
        assert.match(query, /pgp_sym_decrypt/);
        assert.equal(params[3], 'b'.repeat(64));
        if (mode === 'down') throw new Error('Neon unavailable');
        if (mode === 'hit' || mode === 'stale' || mode === 'corrupt') return [{
          snapshot: mode === 'corrupt' ? '{' : JSON.stringify({
            day, version, roster,
            capturedAt: Date.now() - (mode === 'stale' ? 61000 : 0),
            payload: roster === 'past' ? past : active
          })
        }];
        return [];
      }
      calls.push('INSERT ' + roster);
      assert.match(query, /pgp_sym_encrypt/);
      assert.equal(params[5], 'b'.repeat(64));
      return [{snapshot: params[4]}];
    }
  });
  vm.runInContext(backend, context);
  return {calls, read: roster => plain(context.getGuestsPostgres_({roster}))};
}

test('the production Request From wrapper keeps the later-arrival projection', () => {
  const context = vm.createContext({getGuestDirectoryPayload_: enabled => enabled ? active : {bookings: active.bookings}});
  vm.runInContext(requestSourceWrapper.slice(
    requestSourceWrapper.indexOf('var v1117BaseGetGuestDirectoryPayload_'),
    requestSourceWrapper.indexOf('/* Past Care directory')
  ), context);
  context.v1117EnrichDirectoryRequestSources_ = payload => payload;
  assert.equal(context.getGuestDirectoryPayload_(true).laterArrivals[0].stayId, 'later');
  assert.equal(context.getGuestDirectoryPayload_().laterArrivals, undefined);
});

test('Guests uses both PostgreSQL roster snapshots without reading Sheets on a warm hit', () => {
  const h = harness();
  assert.equal(h.read('active').laterArrivals[0].stayId, 'later');
  assert.equal(h.read('past').source, 'postgres');
  assert.deepEqual(h.calls, ['SELECT active', 'SELECT past']);
});

test('Guests populates the cache through the existing Sheets builders only when needed', () => {
  const h = harness({mode: 'miss'});
  assert.equal(h.read('active').source, 'postgres');
  assert.equal(h.read('past').bookings[0].stayId, 'past');
  assert.deepEqual(h.calls, ['SELECT active','build active','INSERT active','SELECT past','build past','INSERT past']);
});

test('Guests falls back when disabled, unavailable, stale, corrupted, or superseded by a Sheet write', () => {
  for (const config of [{enabled: false}, {mode: 'down'}, {mode: 'stale'}, {mode: 'corrupt'}, {mode: 'version change'}]) {
    const h = harness(config);
    assert.deepEqual(h.read('active'), fallback);
    assert.ok(!h.calls.includes('INSERT active'));
  }
  const h = harness();
  assert.deepEqual(h.read('anything else'), fallback);
  assert.deepEqual(h.calls, []);
});

test('the browser retries the original Sheets read when the PostgreSQL request cannot be used', async () => {
  const calls = [];
  let response;
  const context = vm.createContext({
    queryAppsScript: async (payload, options) => {
      calls.push(plain(payload));
      if (payload.action === 'get_guest_roster_postgres') {
        assert.equal(options.maxAttempts, 1);
        if (!response) throw new Error('blocked');
        return response;
      }
      return {result: 'success', bookings: [], responseTag: 'sheets-tag'};
    }
  });
  vm.runInContext(frontend.slice(frontend.indexOf('async function readGuestRosterWithFallback('),
    frontend.indexOf('async function queryAppsScriptSWR(')), context);
  const request = {action: 'get_past_guest_directory', rosterOnly: true, limit: 250, knownVersion: 'saved'};
  const read = () => context.readGuestRosterWithFallback(request, {maxAttempts: 2});
  for (response of [null, fallback, {...past, result:'success', source:'postgres', capturedAt: 0}]) {
    assert.equal((await read()).source, 'sheets');
    assert.deepEqual(calls.splice(0), [{action: 'get_guest_roster_postgres', roster: 'past'}, request]);
  }
  response = {...past, result:'success', source:'postgres', capturedAt: Date.now()};
  assert.equal((await read()).source, 'postgres');
  assert.deepEqual(calls, [{action: 'get_guest_roster_postgres', roster: 'past'}]);
});
