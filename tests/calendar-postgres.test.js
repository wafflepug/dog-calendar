const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const WaffleCsv = require('../waffle-csv');

const backend = fs.readFileSync('apps-script/CalendarPostgres.js', 'utf8');
const frontend = fs.readFileSync('waffle-app.js', 'utf8');
const csv = 'Timestamp,Dog Name,Breed,Start Date,End Date,Owner,Phone,Likes,Dislikes,Notes,Edit Link,Booking Type\r\n' +
  '2026-12-01,Waffle,Pug,2026-12-21,2026-12-22,,,,,"Bring a blanket, please\nThanks!",,Boarding\r\n';
const potentialStays = [{dogName: 'Bubbles', row: 3, waitlisted: true}];
const fallback = {result: 'success', source: 'sheets'};
const plain = value => JSON.parse(JSON.stringify(value));

function server({mode = 'hit', enabled = true} = {}) {
  const calls = [];
  let version = '5:7';
  const ctx = vm.createContext({
    PropertiesService: {getScriptProperties: () => ({getProperty: name => ({
      PALZ_CALENDAR_POSTGRES_ENABLED: String(enabled), PALZ_CALENDAR_POSTGRES_PASSWORD: 'a'.repeat(64),
      PALZ_CALENDAR_POSTGRES_KEY: 'b'.repeat(64)
    })[name]})},
    todayPostgresVersions_: () => version,
    LockService: {getScriptLock: () => ({tryLock: () => true, releaseLock() {}})},
    CacheService: {getScriptCache: () => ({get: () => null, put() {}})},
    UrlFetchApp: {fetch(url) {
      assert.match(url, /^https:\/\/docs\.google\.com\/spreadsheets\/.+[?&]output=csv/);
      calls.push('published feed');
      if (mode === 'changed') version = '6:7';
      return {getResponseCode: () => 200, getContentText: () => mode === 'bad csv' ? '<html>error</html>' : csv};
    }},
    Utilities: {parseCsv: value => WaffleCsv.parse(value).records.map(row => row.cells)},
    readPotentialStayRecords_: () => { calls.push('potential reader'); return potentialStays; },
    waffleNeonQuery_: (role, password, sql, params) => {
      assert.equal(role, 'palz_calendar_cache');
      assert.equal(password, 'a'.repeat(64));
      assert.match(sql, /palz_calendar\.snapshot_v1/);
      assert.equal(params[0], '5:7');
      if (sql.startsWith('SELECT')) {
        calls.push('SELECT');
        assert.match(sql, /pgp_sym_decrypt/);
        assert.equal(params[1], 'b'.repeat(64));
        if (mode === 'down') throw new Error('unavailable');
        if (mode === 'hit' || mode === 'stale') {
          return [{snapshot: JSON.stringify({version, capturedAt: Date.now() - (mode === 'stale' ? 91000 : 0), csv, potentialStays})}];
        }
        return [];
      }
      calls.push('INSERT');
      assert.match(sql, /pgp_sym_encrypt/);
      assert.equal(params[3], 'b'.repeat(64));
      return [{snapshot: params[2]}];
    }
  });
  vm.runInContext(backend, ctx);
  return {calls, read: () => plain(ctx.getCalendarPostgres_())};
}

test('Calendar serves an unchanged CSV and the authoritative potential list on warm PostgreSQL reads', () => {
  const h = server();
  const result = h.read();
  assert.equal(result.source, 'postgres');
  assert.equal(result.csv, csv);
  assert.deepEqual(result.potentialStays, potentialStays);
  assert.deepEqual(h.calls, ['SELECT']);
});

test('a cold refresh mirrors the exact CSV and existing scheduled request records before returning PostgreSQL', () => {
  const h = server({mode: 'miss'});
  assert.equal(h.read().csv, csv);
  assert.deepEqual(h.calls, ['SELECT','published feed','potential reader','INSERT']);
});

test('disabled, stale, broken, incomplete, or raced reads fall back without publishing stale data', () => {
  for (const config of [{enabled:false}, {mode:'down'}, {mode:'stale'}, {mode:'bad csv'}, {mode:'changed'}]) {
    const h = server(config);
    assert.deepEqual(h.read(), fallback);
    assert.equal(h.calls.includes('INSERT'), false);
  }
});

test('Calendar browser uses the exact Sheets readers when the primary is unavailable or invalid', async () => {
  const calls = [];
  let response;
  const slice = frontend.slice(frontend.indexOf('    async function readCalendarSnapshot()'),frontend.indexOf('    let calendarRefreshCount'));
  const ctx = vm.createContext({
    window:{WaffleCsv}, fetchSpreadsheetCsv: async () => { calls.push('published csv'); return csv; },
    queryAppsScript: async (payload, options) => {
      calls.push(payload.action);
      if (payload.action === 'get_calendar_postgres') {
        assert.equal(options.maxAttempts, 1);
        if (!response) throw new Error('blocked');
        return response;
      }
      return {result:'success', records: potentialStays};
    }
  });
  vm.runInContext(slice, ctx);
  const input = {action:'get_potential_stays'};
  for (response of [null, fallback, {source:'postgres', capturedAt: Date.now(), csv: 'wrong,header', potentialStays}]) {
    assert.equal((await ctx.readCalendarBookingCsv()).source, 'sheets');
    assert.equal((await ctx.readCalendarPotentialWithFallback(input, {})).source, 'sheets');
    assert.deepEqual(calls.splice(0), ['get_calendar_postgres', 'published csv', 'get_calendar_postgres', 'get_potential_stays']);
  }
  response = {source:'postgres', capturedAt: Date.now(), csv, potentialStays};
  assert.equal((await ctx.readCalendarBookingCsv()).csv, csv);
  assert.deepEqual(plain(await ctx.readCalendarPotentialWithFallback(input, {})),
    {result:'success', source:'postgres', records:potentialStays});
  assert.deepEqual(calls, ['get_calendar_postgres', 'get_calendar_postgres']);
});
