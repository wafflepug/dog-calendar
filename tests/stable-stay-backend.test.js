const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const helperSource = fs.readFileSync(path.join(root, 'apps-script', 'StableStayIdentity.js'), 'utf8');
const code = fs.readFileSync(path.join(root, 'apps-script', 'Code.js'), 'utf8');
const deleteSource = fs.readFileSync(path.join(root, 'apps-script', 'V11198ConfirmedStayDelete.js'), 'utf8');
const wrapperStart = code.indexOf('function processSheetActionWithV108Receipt_(data) {');
const wrapperEnd = code.indexOf('function ensureBelongingsRecordForPhoto_(', wrapperStart);
const createStart = code.indexOf('function createV108Boarding_(data) {');
const inheritanceStart = code.indexOf('function validateReviewedCareInheritanceV11225_(review, dogId) {');
const createEnd = code.indexOf('function updateV108BoardingDates_(data)', createStart);
const updateStart = createEnd;
const updateEnd = code.indexOf('function updateV108MeetGreetSchedule_(data)', updateStart);
const updateLookupStart = code.indexOf('function findV108BoardingRowForUpdate_(rows, data) {');
const updateLookupEnd = code.indexOf('function getV108DogHistory_(data)', updateLookupStart);
const deleteStart = deleteSource.indexOf('function deleteConfirmedStayV11198Unlocked_(data) {');
const deleteEnd = deleteSource.indexOf('function deleteConfirmedStayV11198_(data)', deleteStart);
const deleteWrapperStart = deleteEnd;
const deleteWrapperEnd = deleteSource.indexOf('processSheetAction_ = function(data)', deleteWrapperStart);
const coreStart = code.indexOf('function processSheetAction_(data) {');
const coreEnd = code.indexOf('var WAFFLE_SPREADSHEET_CACHE_', coreStart);
const currentReadStart = code.indexOf('function getGuestDirectoryPayload_(');
const currentReadEnd = code.indexOf('function getPastGuestDirectoryPayload_(data)', currentReadStart);
const potentialReadStart = code.indexOf('function potentialWaitlistColumn_(sheet, create) {');
const potentialReadEnd = code.indexOf('function verifyWaffleHousePotentialStaySync()', potentialReadStart);
assert.ok(wrapperStart >= 0 && wrapperEnd > wrapperStart);
assert.ok(createStart >= 0 && createEnd > createStart && updateEnd > updateStart && updateLookupStart >= 0 && updateLookupEnd > updateLookupStart);
assert.ok(deleteStart >= 0 && deleteEnd > deleteStart && deleteWrapperEnd > deleteWrapperStart);
assert.ok(coreStart >= 0 && coreEnd > coreStart);
assert.ok(currentReadStart >= 0 && currentReadEnd > currentReadStart && potentialReadStart >= 0 && potentialReadEnd > potentialReadStart);

const header = ['Timestamp', 'Dog Name', 'Breed', 'Start Date', 'End Date', 'Owner', 'Phone', 'Likes', 'Dislikes', 'Notes', 'Edit Link', 'Booking Type', 'Dog ID', 'Dog Number'];
const stayA = '00000000-0000-4000-8000-0000000000a1';
const stayB = '00000000-0000-4000-8000-0000000000b2';

function makeSheet(name, initialRows, parent, initialMaxColumns = 30) {
  const rows = initialRows.map(row => row.slice());
  const formulas = new Map();
  let maxColumns = initialMaxColumns;
  const sheet = {
    name,
    rows,
    getName() { return name; },
    getParent() { return parent; },
    getLastRow() { return rows.length; },
    getLastColumn() { return Math.max(0, ...rows.map(row => row.length)); },
    getMaxColumns() { return maxColumns; },
    getDataRange() {
      const width = this.getLastColumn();
      return {
        getValues: () => rows.map(row => Array.from({ length: width }, (_, i) => row[i] ?? '')),
        getDisplayValues: () => rows.map(row => Array.from({ length: width }, (_, i) => String(row[i] ?? '')))
      };
    },
    getRange(row, col, numRows = 1, numCols = 1) {
      function cell(r, c) { while (rows.length < r) rows.push([]); while (rows[r - 1].length < c) rows[r - 1].push(''); return rows[r - 1][c - 1]; }
      return {
        getValues() { return Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => cell(row + r, col + c) ?? '')); },
        getDisplayValues() { return this.getValues().map(line => line.map(value => String(value ?? ''))); },
        getValue() { return cell(row, col) ?? ''; },
        getDisplayValue() { return String(cell(row, col) ?? ''); },
        getFormulas() { return Array.from({ length: numRows }, (_, r) => Array.from({ length: numCols }, (_, c) => formulas.get(`${row + r}:${col + c}`) || '')); },
        setNumberFormat(format) { assert.equal(format, '@'); return this; },
        setValue(value) { cell(row, col); rows[row - 1][col - 1] = value; },
        setValues(values) { values.forEach((line, r) => line.forEach((value, c) => { cell(row + r, col + c); rows[row + r - 1][col + c - 1] = value; })); }
      };
    },
    appendRow(row) { rows.push(row.slice()); },
    deleteRow(row) { rows.splice(row - 1, 1); },
    insertColumnsAfter(after, count) {
      maxColumns += count;
      rows.forEach(row => { for (let i = 0; i < count; i++) row.splice(after, 0, ''); });
    },
    setFrozenRows() {},
    _formula(row, col, text) { formulas.set(`${row}:${col}`, text); }
  };
  return sheet;
}

function makeHarness(options = {}) {
  const ss = {
    sheets: new Map(),
    getSheetByName(name) { return this.sheets.get(name) || null; },
    insertSheet(name) { const sheet = makeSheet(name, [], this); this.sheets.set(name, sheet); return sheet; },
    getSpreadsheetTimeZone() { return 'Australia/Sydney'; }
  };
  const bookingRows = options.rows || [header.slice()];
  const bookings = makeSheet('Bookings', bookingRows, ss, options.maxColumns || 30);
  ss.sheets.set('Bookings', bookings);
  let uuidN = 900;
  let lockHeld = false;
  let lockAttempts = 0;
  const props = new Map(options.properties || []);
  let failIntake = Boolean(options.failIntake);
  let failMigration = Boolean(options.failMigration);
  const belongingsMigrationCalls = [];
  const sandbox = {
    console,
    Date,
    JSON,
    Object,
    Math,
    Array,
    String,
    Number,
    RegExp,
    isNaN,
    Utilities: {
      getUuid() { uuidN++; return `00000000-0000-4000-8000-${String(uuidN).padStart(12, '0')}`; },
      DigestAlgorithm: { SHA_256: 'SHA-256' }, Charset: { UTF_8: 'UTF-8' },
      computeDigest(_alg, value) { return [...crypto.createHash('sha256').update(String(value)).digest()]; },
      base64EncodeWebSafe(value) { return Buffer.from(value).toString('base64url'); },
      formatDate(value) { return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10); }
    },
    LockService: { getScriptLock: () => ({ tryLock() { lockAttempts++; if (lockHeld) return false; lockHeld = true; return true; }, releaseLock() { lockHeld = false; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => props.get(key) || null, setProperty: (key, value) => props.set(key, String(value)) }) },
    SpreadsheetApp: { flush() {} },
    Session: { getScriptTimeZone: () => 'Australia/Sydney' },
    getTargetSheet_: () => bookings,
    normalizeV108Identity_: value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim(),
    normalizeDateValue_: value => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10),
    makeGuestStayKey_: (name, start, end) => `${String(name || '').toLowerCase()}|${start}|${end}`,
    isReadOnlySheetAction_: () => false,
    assertWaffleActionAllowedDuringMaintenance_() {},
    getV108MutationReceipts_() { try { return JSON.parse(props.get('WAFFLE_V108_MUTATION_RECEIPTS') || '{}'); } catch { return {}; } },
    saveV108MutationReceipt_(id) { const value = sandbox.getV108MutationReceipts_(); value[id] = Date.now(); props.set('WAFFLE_V108_MUTATION_RECEIPTS', JSON.stringify(value)); },
    v108DogIdentityAt_(rows, rowIndex) {
      const ids = rows[0].map(value => String(value || '').toLowerCase());
      return { dogId: String((rows[rowIndex] || [])[ids.indexOf('dog id')] || ''), dogNumber: String((rows[rowIndex] || [])[ids.indexOf('dog number')] || '') };
    },
    ensureV108DogIdColumn_() { return { id: 12, number: 13 }; },
    newV108DogId_() { return '00000000-0000-4000-8000-000000000123'; },
    findV108BoardingRow_() { return -1; },
    resolveV108DogRows_() { return { rows: [] }; },
    assertV108DogNameMatchesId_() {},
    validateV108DogProfileCopy_() {},
    validatePotentialPayload_(data) { if (!data.dogName || !data.startDate || !data.endDate) throw new Error('missing potential fields'); },
    assignV108DogIdentity_(sheet, row, id) {
      sheet.getRange(row, 13).setValue(id);
      sheet.getRange(row, 14).setValue('#00001');
      return { dogId: id, dogNumber: '#00001' };
    },
    copyV108PreviousProfile_() { return { copied: false }; },
    createIntakeLinkForBooking_() { if (failIntake) throw new Error('simulated intake failure after booking append'); return { url: 'https://example.test/intake' }; },
    auditBookingSnapshotFromSheetRow_(sheet, row) {
      const values = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getValues()[0];
      const cols = values.map((_, i) => i);
      const headerValues = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
      const stableIndex = headerValues.map(value => String(value || '').toLowerCase()).indexOf('stay id');
      return { dogName: values[1], breed: values[2], startDate: sandbox.normalizeDateValue_(values[3]), endDate: sandbox.normalizeDateValue_(values[4]), ownerName: values[5], phone: values[6], notes:values[9], bookingType: values[11], dogId: values[12] || '', dogNumber: values[13] || '', stayId: stableIndex < 0 ? '' : values[stableIndex] };
    },
    auditObjectChangedFields_() { return []; },
    auditBookingFieldLabels_() { return {}; },
    logAuditEvent_(event) { if (options.onAudit) options.onAudit(event); },
    touchWaffleDataVersion_() {},
    migrateBelongingsIdentityForGuest_(...args) { belongingsMigrationCalls.push(args); if (failMigration) { failMigration = false; throw new Error('simulated media-key migration failure'); } return true; },
    migrateIntakeIdentitiesForGuest_() { return { digital: 0, legacy: 0 }; },
    syncIntakeRecordForBooking_() {},
    getBelongingsSheet_() { return makeSheet('Belongings', [['header']], ss); },
    getBelongingsSheetReadOnly_() { return makeSheet('Belongings', [['header']], ss); },
    readBelongingsRecords_() { return []; },
    readBelongingsSummaryRecords_() { return []; },
    getIntakeStatusRecords_() { return []; },
    getLegacyIntakeStatusRecords_() { return []; },
    readStayOperations_() { return []; },
    normalizeV108DogPhotoGallery_: value => value || [],
    createIntakeLinkForBooking_: function() { if (failIntake) throw new Error('simulated intake failure after booking append'); return { url: 'https://example.test/intake' }; },
    v108DogIdentityAt: null
  };
  if (!options.actualCore) sandbox.processSheetAction_ = function(data) {
      if (data.action === 'create_boarding') return sandbox.createV108Boarding_(data);
      if (data.action === 'update_boarding_dates') return sandbox.updateV108BoardingDates_(data);
      throw new Error(`Unexpected fixture action ${data.action}`);
    };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('apps-script/BookingRecordsPostgres.js','utf8'),sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'SitterPlanning.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync('apps-script/CareRecordsPostgres.js', 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'BookingWritesPostgres.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'MasterPetsPostgres.js'), 'utf8'), sandbox);
  const loaded = `${helperSource}\n${code.slice(wrapperStart, wrapperEnd)}\n${code.slice(createStart, createEnd)}\n${code.slice(updateLookupStart, updateLookupEnd)}\n${code.slice(updateStart, updateEnd)}\n` +
    (options.actualCore ? `${code.slice(coreStart, coreEnd)}\n${deleteSource}\n` : '') +
  `${code.slice(inheritanceStart, createStart)}\n${code.slice(currentReadStart, currentReadEnd)}\n${code.slice(potentialReadStart, potentialReadEnd)}\n` +
    'this.createV108Boarding_ = createV108Boarding_; this.updateV108BoardingDates_ = updateV108BoardingDates_;';
  vm.runInContext(code.slice(code.lastIndexOf('function phoneTextCell_')) + '\n' + loaded, sandbox);
  return { sandbox, bookings, ss, props, belongingsMigrationCalls, get lockHeld() { return lockHeld; }, get lockAttempts() { return lockAttempts; } };
}

function request(id, stayId, values = {}) {
  return { action: 'create_boarding', clientMutationId: id, stayIdentityVersion: 1, stayId,
    dogName: 'Milo', breed: 'Cavoodle', ownerName: 'Ari', phone: '0412345678',
    startDate: '2026-11-04', endDate: '2026-11-06', ...values };
}

function potentialRequest(action, id, stayId, values = {}) {
  return { action, clientMutationId: id, stayIdentityVersion: 1, stayId,
    dogName: 'Nori', breed: 'Poodle', ownerName: 'Bea', phone: '0400000001',
    startDate: '2026-12-01', endDate: '2026-12-03', notes: 'quiet room', ...values };
}

// Explicit care inheritance is validated before the booking append so an
// invalid or stale review cannot leave a new booking behind.
{
  const h = makeHarness();
  assert.throws(() => h.sandbox.createV108Boarding_(request('unused', stayA, {
    inheritCareReview: { confirmed: true, sourceStayId: 'stale', sourceStayKey: 'milo|2026-10-01|2026-10-02',
      sourceEndDate: '2026-10-02', profile: {}, riskFlags: {} }
  })), /source stay identity is incomplete/i);
  assert.equal(h.bookings.getLastRow(), 1, 'failed review validation leaves no booking row');
}

// Real receipt wrapper + real create handler: a crash after atomic append is
// recovered by the row UUID/marker and does not append a second stay.
{
  const h = makeHarness({ failIntake: true });
  const payload = request('mutation-create-a', stayA);
  const recovered = h.sandbox.processSheetActionWithV108Receipt_(payload);
  assert.equal(recovered.recovered, true, 'first response after a committed create must not invite a fresh-ID duplicate');
  assert.equal(h.bookings.getLastRow(), 2);
  const firstRow = h.bookings.rows[1];
  assert.equal(firstRow[14], stayA);
  assert.equal(firstRow[15], payload.clientMutationId);
  assert.equal(firstRow[12], '00000000-0000-4000-8000-000000000123', 'Dog ID is included in the same append as the stay UUID');
  assert.equal(recovered.stayId, stayA);
  assert.equal(recovered.recovered, true);
  assert.equal(recovered.followUpNeeded, true, 'intake/audit/profile follow-up is not falsely claimed complete');
  assert.equal(h.bookings.getLastRow(), 2);
  const replay = h.sandbox.processSheetActionWithV108Receipt_(payload);
  assert.equal(replay.stayId, stayA);
  assert.equal(replay.duplicate, true);
  assert.equal(h.bookings.getLastRow(), 2);
  assert.equal(h.lockHeld, false);
  assert.throws(() => h.sandbox.processSheetActionWithV108Receipt_({ ...payload, dogName: 'Other' }), /different booking details/);
}

// A real date-update primary write and receipt marker survive a follow-up key
// migration failure; retry completes migration and keeps the booking UUID.
{
  const existing = ['', 'Pip', 'Kelpie', '2026-10-01', '2026-10-03', 'Sam', '0400000000', '', '', '', '', 'Confirmed Boarding', '00000000-0000-4000-8000-000000000888', '#00002', stayB, ''];
  const h = makeHarness({ rows: [header.concat(['Stay ID', 'Last Stay Mutation ID']), existing], failMigration: true });
  const payload = { action: 'update_boarding_dates', clientMutationId: 'mutation-date-b', stayId: stayB,
    originalDogName: 'Pip', originalStartDate: '2026-10-01', originalEndDate: '2026-10-03',
    dogName: 'Pip', startDate: '2026-10-01', endDate: '2026-10-05' };
  const recovered = h.sandbox.processSheetActionWithV108Receipt_(payload);
  assert.equal(recovered.recovered, true, 'the receipt wrapper completes a retryable key migration before returning success');
  assert.equal(h.bookings.rows[1][4], '2026-10-05');
  assert.equal(h.bookings.rows[1][14], stayB);
  assert.equal(h.bookings.rows[1][15], payload.clientMutationId);
  assert.equal(recovered.stayId, stayB);
  assert.equal(h.belongingsMigrationCalls.at(-1)[4], stayB, 'receipt recovery passes its verified stable Stay ID to legacy Care carry-forward');
  assert.equal(h.bookings.getLastRow(), 2);
  const exactReplay = h.sandbox.processSheetActionWithV108Receipt_(payload);
  assert.equal(exactReplay.booking.endDate, '2026-10-05');
  assert.equal(exactReplay.duplicate, true);
}

// A second device cannot extend from a stale checkout date or after checkout.
{
  const dogId = '00000000-0000-4000-8000-000000000888';
  const row = ['', 'Pip', 'Kelpie', '2026-10-01', '2026-10-03', 'Sam', '0400000000', '', '', '', '', 'Confirmed Boarding', dogId, '#00002', stayB, ''];
  const h = makeHarness({ rows: [header.concat(['Stay ID', 'Last Stay Mutation ID']), row] });
  let status = 'checked_in';
  h.sandbox.readStayOperationsV11226_ = ({ stayIds }) => {
    assert.equal(stayIds[0], stayB);
    assert.equal(h.lockHeld, true);
    return [{ status }];
  };
  const extension = { action: 'update_boarding_dates', source: 'Extend stay', clientMutationId: 'extension-one',
    dogName: 'Pip', dogId, stayId: stayB, originalStartDate: '2026-10-01', originalEndDate: '2026-10-03',
    startDate: '2026-10-01', endDate: '2026-10-05' };
  const save = h.sandbox.processSheetActionWithV108Receipt_;
  assert.equal(save(extension).booking.endDate, '2026-10-05');
  assert.throws(() => save({ ...extension, clientMutationId: 'extension-stale', endDate: '2026-10-04' }), /stay dates changed/);
  status = 'checked_out';
  assert.throws(() => save({ ...extension, clientMutationId: 'extension-checked-out', originalEndDate: '2026-10-05', endDate: '2026-10-06' }), /no longer available/);
  assert.equal(h.bookings.rows[1][4], '2026-10-05');
  assert.equal(save(extension).duplicate, true, 'a previously confirmed extension still has a recoverable receipt');
}

// Pending with no matching primary marker is explicitly unresolved, never
// blindly dispatched; retry payload changes and old timestamp-only IDs fail.
{
  const h = makeHarness();
  const receipt = h.sandbox.stayMutationReceiptSheetV11225_();
  const pending = { action: 'update_boarding_dates', clientMutationId: 'pending-unknown', stayId: stayB,
    originalDogName: 'Pip', originalStartDate: '2026-10-01', startDate: '2026-10-02', endDate: '2026-10-03' };
  receipt.appendRow(['pending-unknown', 'update_boarding_dates', h.sandbox.canonicalStayMutationPayloadV11225_(pending), 'pending', stayB, '', new Date(), new Date()]);
  assert.throws(() => h.sandbox.processSheetActionWithV108Receipt_(pending), /pending but cannot be verified/);
  assert.equal(h.bookings.getLastRow(), 1);
  const legacy = makeHarness({ properties: [['WAFFLE_V108_MUTATION_RECEIPTS', JSON.stringify({ 'old-receipt': Date.now() })]] });
  assert.throws(() => legacy.sandbox.processSheetActionWithV108Receipt_(request('old-receipt', stayA)), /older booking receipt/);
  assert.equal(legacy.bookings.getLastRow(), 1);
}

// Stable IDs cannot be reused even after deletion/pending receipts; duplicate
// IDs and case-fold collisions are treated as corruption, not first-match wins.
{
  const h = makeHarness();
  const receipt = h.sandbox.stayMutationReceiptSheetV11225_();
  receipt.appendRow(['old-delete', 'delete_confirmed_stay', 'digest', 'succeeded', stayA, '{}', new Date(), new Date()]);
  assert.throws(() => h.sandbox.processSheetActionWithV108Receipt_(request('new-create', stayA)), /already has a mutation receipt/);
  const rows = [header.concat(['Stay ID', 'Last Stay Mutation ID']),
    ['', 'Pip', 'Kelpie', '2026-10-01', '2026-10-03', 'Sam', '0400000000', '', '', '', '', 'Confirmed Boarding', '', '', stayA.toUpperCase(), ''],
    ['', 'Pip', 'Kelpie', '2026-10-01', '2026-10-03', 'Sam', '0400000000', '', '', '', '', 'Confirmed Boarding', '', '', stayA, '']];
  const dup = makeHarness({ rows });
  assert.throws(() => dup.sandbox.findStayRowByIdV11225_(dup.bookings, stayA), /collision detected/);
}

// Missing headers are appended after existing data; explicit backfill is
// repeatable and detects malformed/colliding IDs before assigning anything.
{
  const oldHeader = header.concat(['Existing Data Column']);
  const oldRows = [oldHeader,
    ['', 'Pip', 'Kelpie', '2026-10-01', '2026-10-03', 'Sam', '0400000000', '', '', '', '', 'Confirmed Boarding', '', '', 'keep'],
    ['', 'Pip', 'Kelpie', '2026-10-04', '2026-10-05', 'Sam', '0400000000', '', '', '', '', 'Potential Stay', '', '', 'also keep']];
  const h = makeHarness({ rows: oldRows, maxColumns: 15 });
  const beforeRead = h.bookings.rows.map(row => row.slice());
  assert.equal(h.sandbox.stableStayIdAtV11225_(h.bookings.getDataRange().getValues(), 1), '');
  h.sandbox.getGuestDirectoryPayload_();
  assert.deepEqual(h.bookings.rows, beforeRead, 'read helper does not trigger backfill');
  const result = h.sandbox.backfillStableStayIdsV11225_();
  assert.equal(result.assigned, 2);
  assert.equal(h.bookings.rows[0][14], 'Existing Data Column');
  assert.equal(h.bookings.rows[0][15], 'Stay ID');
  assert.equal(h.bookings.rows[0][16], 'Last Stay Mutation ID');
  const ids = [h.bookings.rows[1][15], h.bookings.rows[2][15]];
  assert.ok(ids.every(id => /^[0-9a-f-]{36}$/.test(id)));
  assert.equal(h.sandbox.backfillStableStayIdsV11225_().assigned, 0);
  h.bookings.rows[2][15] = ids[0].toUpperCase();
  assert.throws(() => h.sandbox.backfillStableStayIdsV11225_(), /duplicated/);
}

// The shipped current/past/potential read builders expose the same immutable
// UUID while leaving the legacy media key intact.
{
  const columns = header.concat(['Stay ID', 'Last Stay Mutation ID']);
  const current = ['', 'Milo', 'Cavoodle', '2026-10-05', '2026-10-06', 'Ari', '0412345678', '', '', '', '', 'Confirmed Boarding', '', '', stayA, ''];
  const potential = ['', 'Nori', 'Poodle', '2026-10-06', '2026-10-07', 'Bea', '0400000001', '', '', '', '', 'Potential Stay', '', '', stayB, ''];
  const later = ['', 'Bubbles', 'British Shorthair', '2026-11-10', '2026-11-12', 'Ari', '', '', '', '', '', 'Confirmed Boarding', '', '', '', '', 'Facebook', 'sample-booking-id'];
  const h = makeHarness({ rows: [columns.concat(['Request Source','Booking ID']), current, potential, later] });
  h.sandbox.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-10-06T12:00:00Z'])); }
  };
  const currentResult = h.sandbox.getGuestDirectoryPayload_();
  assert.equal(currentResult.bookings[0].stayId, stayA);
  assert.equal(currentResult.bookings[0].stayKey, 'milo|2026-10-05|2026-10-06');
  assert.equal(currentResult.laterArrivals, undefined, 'legacy callers keep the seven-day roster contract');
  const expandedRoster = h.sandbox.getGuestDirectoryPayload_(true);
  assert.deepEqual(expandedRoster.bookings, currentResult.bookings);
  assert.equal(expandedRoster.laterArrivals.length, 1);
  assert.equal(expandedRoster.laterArrivals[0].dogName, 'Bubbles');
  assert.equal(expandedRoster.laterArrivals[0].requestSource, 'Facebook');
  assert.equal(expandedRoster.laterArrivals[0].bookingId, 'sample-booking-id');
  const potentialResult = h.sandbox.readPotentialStayRecords_();
  assert.equal(potentialResult[0].stayId, stayB);
  assert.equal(potentialResult[0].id, 'sheet_pot_3', 'legacy UI row identity remains separate');
}

// Formula cells outside the edited columns remain formulas while the explicit
// date changes and mutation marker are written in one range operation.
{
  const h = makeHarness({ rows: [header.concat(['Stay ID', 'Last Stay Mutation ID']),
    ['', 'Pip', 'Kelpie', '2026-10-01', '2026-10-03', 'Sam', '0400000000', '', '', '', '', 'Confirmed Boarding', '', '', stayB, '']] });
  h.bookings._formula(2, 11, '=HYPERLINK("url","edit")');
  h.bookings._formula(2, 4, '=DATE(2026,10,1)');
  h.sandbox.updateStableStayRowV11225_(h.bookings, 2, { 4: '2026-10-02', 5: '2026-10-05' }, 'formula-test');
  assert.equal(h.bookings.rows[1][3], '2026-10-02');
  assert.equal(h.bookings.rows[1][10], '=HYPERLINK("url","edit")');
  assert.equal(h.bookings.rows[1][15], 'formula-test');
}

// Actual core dispatcher and receipt wrapper: potential creation then
// confirmation uses one row/UUID; the core must not attempt a nested lock.
{
  const h = makeHarness({ actualCore: true });
  const before = h.lockAttempts;
  const createPayload = potentialRequest('create_potential', 'mutation-potential-c', stayA);
  const saveId = createPayload.clientMutationId;
  assert.equal(h.sandbox.bookingSaveStatus_({ saveId, stayId: stayA }).saveStatus, 'unconfirmed');
  assert.equal(h.ss.sheets.size, 1, 'checking status never creates a receipt sheet');
  const created = h.sandbox.processSheetActionWithV108Receipt_({ ...createPayload, waitlisted: true });
  assert.equal(created.stayId, stayA);
  assert.equal(h.sandbox.bookingSaveStatus_({ saveId, stayId: stayA }).saveStatus, 'saved');
  assert.equal(h.sandbox.bookingSaveStatus_({ saveId, stayId: stayB }).saveStatus, 'unconfirmed');
  assert.equal(h.sandbox.readPotentialStayRecords_()[0].waitlisted, true);
  const details = {originalDogName:'Nori', originalStartDate:'2026-12-01', originalEndDate:'2026-12-03'};
  h.sandbox.processSheetActionWithV108Receipt_(potentialRequest('update_potential', 'waitlist-off', stayA, {...details,waitlisted:false}));
  assert.equal(h.sandbox.readPotentialStayRecords_()[0].waitlisted, false);
  h.sandbox.processSheetActionWithV108Receipt_(potentialRequest('update_potential', 'waitlist-on', stayA, {...details,waitlisted:true}));
  assert.equal(h.bookings.getLastRow(), 2);
  assert.equal(h.bookings.rows[1][11], 'Potential Stay');
  assert.equal(h.lockAttempts, before + 3, 'each of the three mutations acquires only the outer receipt lock');

  const confirmPayload = potentialRequest('confirm_potential', 'mutation-confirm-c', stayA, {
    originalDogName: 'Nori', originalStartDate: '2026-12-01', originalEndDate: '2026-12-03'
  });
  const confirmed = h.sandbox.processSheetActionWithV108Receipt_(confirmPayload);
  assert.equal(confirmed.stayId, stayA);
  assert.equal(h.bookings.getLastRow(), 2);
  assert.equal(h.bookings.rows[1][11], 'Confirmed Boarding');
  const retry = h.sandbox.processSheetActionWithV108Receipt_(confirmPayload);
  assert.equal(retry.stayId, stayA);
  assert.equal(retry.duplicate, true);
  assert.equal(h.bookings.getLastRow(), 2);
  const ledger = h.sandbox.stayMutationReceiptSheetV11225_();
  for (let i = 0; i < 110; i++) ledger.appendRow([`later-confirm-${i}`, 'update_potential', 'digest', 'succeeded', `00000000-0000-4000-8000-${String(i + 2000).padStart(12, '0')}`, '{}', new Date(), new Date()]);
  const afterRetentionWindow = h.sandbox.processSheetActionWithV108Receipt_(confirmPayload);
  assert.equal(afterRetentionWindow.stayId, stayA, 'the original receipt remains replayable after more than 100 later rows');
  assert.equal(afterRetentionWindow.duplicate, true);
  assert.equal(h.bookings.getLastRow(), 2);
  assert.equal(h.lockHeld, false);
}

// Deletion by stable UUID keeps a same-name/date peer and the durable receipt
// prevents delayed retries from resurrecting the deleted UUID.
{
  const first = ['', 'Nori', 'Poodle', '2026-12-01', '2026-12-03', 'Bea', '0400000001', '', '', '', '', 'Confirmed Boarding', '', '', stayA, ''];
  const second = ['', 'Nori', 'Poodle', '2026-12-01', '2026-12-03', 'Cal', '0400000002', '', '', '', '', 'Confirmed Boarding', '', '', stayB, ''];
  const h = makeHarness({ actualCore: true, rows: [header.concat(['Stay ID', 'Last Stay Mutation ID']), first, second] });
  const deleted = h.sandbox.processSheetActionWithV108Receipt_({ action: 'delete_confirmed_stay', clientMutationId: 'mutation-delete-a',
    stayIdentityVersion: 1, stayId: stayA, dogName: 'Nori', startDate: '2026-12-01', endDate: '2026-12-03' });
  assert.equal(deleted.stayId, stayA);
  assert.equal(h.bookings.getLastRow(), 2);
  assert.equal(h.bookings.rows[1][5], 'Cal');
  const delayed = h.sandbox.processSheetActionWithV108Receipt_({ action: 'delete_confirmed_stay', clientMutationId: 'mutation-delete-a',
    stayIdentityVersion: 1, stayId: stayA, dogName: 'Nori', startDate: '2026-12-01', endDate: '2026-12-03' });
  assert.equal(delayed.stayId, stayA);
  assert.equal(delayed.duplicate, true);
  assert.equal(h.bookings.getLastRow(), 2);
  assert.throws(() => h.sandbox.processSheetActionWithV108Receipt_(request('create-reuse-delete', stayA)), /already has a mutation receipt/);
}

// Delete overrides that bypass the core still acquire the ScriptLock for a
// direct legacy invocation; calls routed under the receipt lock do not nest it.
{
  const only = ['', 'Solo', 'Mix', '2026-12-01', '2026-12-03', 'Owner', '0400000000', '', '', '', '', 'Confirmed Boarding', '', '', stayA, ''];
  const h = makeHarness({ actualCore: true, rows: [header.concat(['Stay ID', 'Last Stay Mutation ID']), only] });
  const before = h.lockAttempts;
  h.sandbox.processSheetAction_({ action: 'delete_confirmed_stay', stayId: stayA, dogName: 'Solo' });
  assert.equal(h.lockAttempts, before + 1);
  assert.equal(h.bookings.getLastRow(), 1);
  h.bookings.appendRow(only);
  const beforeReceipt = h.lockAttempts;
  h.sandbox.processSheetActionWithV108Receipt_({ action: 'delete_confirmed_stay', clientMutationId: 'mutation-delete-legacy-route',
    stayIdentityVersion: 1, stayId: stayA, dogName: 'Solo', startDate: '2026-12-01', endDate: '2026-12-03' });
  assert.equal(h.lockAttempts, beforeReceipt + 1, 'delete route reuses the held outer lock');
  assert.equal(h.lockHeld, false);
}

// A second mutation entering during an outer locked handler fails tryLock and
// cannot append its row; the original mutation then completes and releases.
{
  let competingError = null;
  let submitted = false;
  let activeHarness;
  activeHarness = makeHarness({ actualCore: true, onAudit() {
    if (submitted) return;
    submitted = true;
    try {
      activeHarness.sandbox.processSheetActionWithV108Receipt_(potentialRequest('create_potential', 'mutation-concurrent-b', stayB));
    } catch (error) { competingError = error; }
  } });
  const result = activeHarness.sandbox.processSheetActionWithV108Receipt_(potentialRequest('create_potential', 'mutation-concurrent-a', stayA));
  assert.equal(result.stayId, stayA);
  assert.match(String(competingError && competingError.message), /Another Waffle House update/);
  assert.equal(activeHarness.bookings.getLastRow(), 2);
  assert.equal(activeHarness.bookings.rows[1][14], stayA);
  assert.equal(activeHarness.lockHeld, false);
}

// Durable receipts do not prune the first retry when many later mutations are
// appended (unlike the historical 100-entry ScriptProperties cache).
{
  const h = makeHarness();
  const sheet = h.sandbox.stayMutationReceiptSheetV11225_();
  sheet.appendRow(['oldest-durable', 'create_potential', 'digest', 'succeeded', stayA, JSON.stringify({ result: 'success', stayId: stayA }), new Date(), new Date()]);
  for (let i = 0; i < 110; i++) sheet.appendRow([`later-${i}`, 'update_potential', 'digest', 'succeeded', `00000000-0000-4000-8000-${String(i + 1000).padStart(12, '0')}`, '{}', new Date(), new Date()]);
  assert.notEqual(h.sandbox.findStayMutationReceiptV11225_(sheet, 'oldest-durable'), -1);
}

// A row changed by an old client cannot become a reconstructed success just
// because its UUID and old mutation marker still match a pending create.
{
  const h = makeHarness();
  const payload = request('pending-create-changed', stayA);
  const ledger = h.sandbox.stayMutationReceiptSheetV11225_();
  const receipt = { id: payload.clientMutationId, action: payload.action,
    digest: h.sandbox.canonicalStayMutationPayloadV11225_(payload), stayId: stayA };
  h.sandbox.reserveStayMutationV11225_(ledger, receipt, -1, payload);
  h.sandbox.createV108Boarding_(payload);
  h.bookings.rows[1][5] = 'Another owner';
  assert.throws(() => h.sandbox.processSheetActionWithV108Receipt_(payload), /no longer matches/);
  assert.equal(h.bookings.getLastRow(), 2);
}

// Legacy requests require their supplied original dates and a boarding type.
{
  const row = ['', 'Pip', 'Kelpie', '2026-10-01', '2026-10-03', 'Sam', '0400000000', '', '', '', '', 'Confirmed Boarding', '', '', stayB, ''];
  const h = makeHarness({ rows: [header.concat(['Stay ID', 'Last Stay Mutation ID']), row] });
  const data = { dogName: 'Pip', originalStartDate: '2026-10-01', originalEndDate: '2026-10-04' };
  assert.equal(h.sandbox.safeLegacyStayRowV11225_(h.bookings.rows, 'update_boarding_dates', data), -1);
  h.bookings.rows[1][11] = 'Unrecognised';
  assert.throws(() => h.sandbox.assertStayRowActionCompatibleV11225_(h.bookings, 2, 'delete_confirmed_stay', {}), /requested type/);
}

// Legacy confirmed rows with an empty type resolve as Boarding, matching the
// guest directory. Exact dates and supplied Dog ID remain mandatory identity.
{
  const dogId = '00000000-0000-4000-8000-000000000321';
  const otherDogId = '00000000-0000-4000-8000-000000000322';
  const blankTypeRow = (id, end = '2026-10-11') => ['', 'Coco', 'Poodle', '2026-09-25', end, 'Owner', '0412345678', '', '', '', '', '', id, '#00001', '', ''];
  const rows = [header.concat(['Stay ID', 'Last Stay Mutation ID']), blankTypeRow(dogId)];
  const exactData = { action: 'update_boarding_dates', dogName: 'Coco', dogId,
    originalStartDate: '2026-09-25', originalEndDate: '2026-10-11' };
  const exact = makeHarness({ rows });
  assert.equal(exact.sandbox.safeLegacyStayRowV11225_(exact.bookings.getDataRange().getValues(), exactData.action, exactData), 2,
    'a blank confirmed type resolves when exact dates and Dog ID match');  const whitespaceType = makeHarness({ rows: [rows[0], blankTypeRow(dogId)] });
  whitespaceType.bookings.rows[1][11] = '   ';
  assert.equal(whitespaceType.sandbox.safeLegacyStayRowV11225_(whitespaceType.bookings.getDataRange().getValues(), exactData.action, exactData), 2,
    'a whitespace-only confirmed type is treated like a blank type');

  const ambiguous = makeHarness({ rows: [rows[0], blankTypeRow(dogId), blankTypeRow(otherDogId)] });
  assert.throws(() => ambiguous.sandbox.safeLegacyStayRowV11225_(ambiguous.bookings.getDataRange().getValues(), exactData.action,
    { ...exactData, dogId: '' }), /Several bookings match/, 'multiple matching blank-type rows stay ambiguous');
  assert.equal(exact.sandbox.safeLegacyStayRowV11225_(exact.bookings.getDataRange().getValues(), exactData.action,
    { ...exactData, dogId: otherDogId }), -1, 'a conflicting Dog ID cannot select the row');
  assert.equal(exact.sandbox.safeLegacyStayRowV11225_(exact.bookings.getDataRange().getValues(), exactData.action,
    { ...exactData, originalEndDate: '2026-10-12' }), -1, 'an incorrect original end date cannot select the row');

  assert.equal(exact.sandbox.safeLegacyStayRowV11225_(exact.bookings.getDataRange().getValues(), exactData.action,
    { ...exactData, phone: '0499999999' }), -1, 'a conflicting phone cannot select the row');

  const updateHarness = makeHarness({ rows: [rows[0], blankTypeRow(dogId)] });
  const updatePayload = { action: 'update_boarding_dates', clientMutationId: 'mutation-blank-type-coco', stayId: '',
    dogName: 'Coco', originalDogName: 'Coco', dogId, breed: 'Poodle', ownerName: 'Owner', phone: '0412345678',
    originalStartDate: '2026-09-25', originalEndDate: '2026-10-11', startDate: '2026-09-25', endDate: '2026-10-13' };
  const updated = updateHarness.sandbox.processSheetActionWithV108Receipt_(updatePayload);
  assert.equal(updated.result, 'success', 'the full receipt wrapper updates a unique blank-type legacy booking');
  assert.equal(updateHarness.bookings.rows[1][4], '2026-10-13');
  assert.equal(updateHarness.bookings.rows[1][11], '', 'normalizing blank type does not rewrite the booking-type column');
  assert.equal(updateHarness.bookings.rows[1][12], dogId, 'the existing Dog ID remains unchanged');
  const replay = updateHarness.sandbox.processSheetActionWithV108Receipt_({
    action: 'update_boarding_dates', clientMutationId: updatePayload.clientMutationId, stayId: '',
    dogName: 'Coco', originalDogName: 'Coco', dogId, breed: 'Poodle', ownerName: 'Owner', phone: '0412345678',
    originalStartDate: '2026-09-25', originalEndDate: '2026-10-11', startDate: '2026-09-25', endDate: '2026-10-13'
  });
  assert.equal(replay.duplicate, true, 'the same blank-type date mutation replays its receipt');
  assert.equal(updateHarness.bookings.getLastRow(), 2, 'receipt replay does not duplicate the stay');
  const stableRow = blankTypeRow(dogId);
  stableRow[14] = stayA;
  const stable = makeHarness({ rows: [rows[0], stableRow] });
  assert.doesNotThrow(() => stable.sandbox.assertStayRowActionCompatibleV11225_(stable.bookings, 2,
    'update_boarding_dates', { dogName: 'Coco', dogId }), 'a stable-ID confirmed row with blank type remains compatible');
  for (const type of ['Meet & Greet', 'Potential Stay', 'Unrecognised']) {
    stable.bookings.rows[1][11] = type;
    assert.throws(() => stable.sandbox.assertStayRowActionCompatibleV11225_(stable.bookings, 2,
      'update_boarding_dates', { dogName: 'Coco', dogId }), /requested type/, `stable IDs do not make ${type} compatible`);

    const typedLegacy = makeHarness({ rows: [rows[0], blankTypeRow(dogId)] });
    typedLegacy.bookings.rows[1][11] = type;
    assert.equal(typedLegacy.sandbox.safeLegacyStayRowV11225_(typedLegacy.bookings.getDataRange().getValues(), exactData.action, exactData), -1,
      `${type} rows remain excluded from confirmed legacy updates`);
  }
}
console.log('Stable stay backend identity and receipt tests passed.');

// Historic boarding rows can be enrolled without assigning IDs to enquiries.
{
  const legacy = ['', 'Fern', 'Pug', '2026-07-01', '2026-07-03', 'Sam', '', '', '', '', '', '', '', ''];
  const potential = ['', 'Pip', 'Kelpie', '2026-10-04', '2026-10-05', 'Sam', '', '', '', '', '', 'Potential Stay', '', ''];
  const h = makeHarness({ rows: [header, legacy, potential] });
  assert.equal(h.sandbox.backfillStableStayIdsV11225_({includeLegacyBoarding: true}).assigned, 1);
  const rows = h.bookings.getDataRange().getValues();
  assert.match(h.sandbox.stableStayIdAtV11225_(rows, 1), /^[0-9a-f-]{36}$/);
  assert.equal(h.sandbox.stableStayIdAtV11225_(rows, 2), '');
  assert.equal(h.sandbox.backfillStableStayIdsV11225_({includeLegacyBoarding: true}).assigned, 0);
}

for (const timing of ['normal','before projection','after projection']) {
  const first = ['', 'Nori', 'Poodle', '2026-12-01', '2026-12-03', 'Bea', '0400000001', '', '', '', '', 'Confirmed Boarding', '', '', stayA, ''];
  const second = first.slice();
  second[14] = stayB;
  second[5] = 'Cal';
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness({actualCore:true,
    rows:[header.concat(['Stay ID','Last Stay Mutation ID']),first,second]});
  const remove = {action:'delete_confirmed_stay',clientMutationId:'remove-a',
    stayId:stayA,dogName:'Nori',startDate:first[3],endDate:first[4]};
  const baseline = ctx.verifyLiveConfirmedRemovalsPostgres().removals;
  assert.equal(ctx.cutoverLiveConfirmedRemovalsPostgres().removals.fingerprint,baseline.fingerprint);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_({...remove,stayId:''}),/stable Stay ID/);
  assert.throws(()=>ctx.processSheetAction_(remove),/save receipt/);
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_({...remove,dogId:stayB}),/Dog ID/);
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_({...remove,clientMutationId:'stale',endDate:'2026-12-04'}),/dates changed/);
  assert.equal(journal.length,0);
  assert.equal(bookings.getLastRow(),3);
  const project = ctx.bookingPgProject_;
  if (timing !== 'normal') {
    ctx.bookingPgProject_ = (...args)=>{
      if (timing === 'after projection') project(...args);
      throw Error('interrupted');
    };
    assert.throws(()=>ctx.processSheetActionWithV108Receipt_(remove),/pending/);
    ctx.bookingPgProject_ = project;
    assert.equal(ctx.verifyLiveConfirmedRemovalsPostgres().pending,1);
    if (timing === 'before projection') {
      bookings.rows[2][9] = 'Competing note';
      assert.throws(()=>ctx.rollbackLiveConfirmedRemovalsToSheets(),/Competing edits/);
      assert.equal(bookings.rows[2][9],'Competing note');
      assert.throws(()=>ctx.processSheetActionWithV108Receipt_(remove),/paused/);
      bookings.rows[2][9] = '';
    }
  } else {
    assert.equal(ctx.processSheetActionWithV108Receipt_(remove).result,'success');
    assert.equal(ctx.verifyLiveConfirmedRemovalsPostgres().pending,0);
  }
  assert.equal(journal.length,1);
  const proof = ctx.rollbackLiveConfirmedRemovalsToSheets().receipt.removals;
  assert.equal(proof.absent,1);
  assert.equal(proof.rows,1);
  assert.deepEqual(bookings.rows.slice(1),[second]);
  assert.equal(ctx.processSheetActionWithV108Receipt_(remove).duplicate,true);
  bookings.appendRow(first);
  assert.throws(()=>ctx.verifyLiveConfirmedRemovalsPostgres(),/absent/);
}

function postgresBookingHarness(options = {}) {
  const h = makeHarness(options), ctx = h.sandbox, journal = [], epochs = new Map();
  const properties = ctx.PropertiesService.getScriptProperties();
  properties.deleteProperty = key => h.props.delete(key);
  ctx.PropertiesService.getScriptProperties = () => properties;
  h.props.set('PALZ_BOOKING_WRITES_PASSWORD','a'.repeat(64));
  h.props.set('PALZ_BOOKING_WRITES_KEY','b'.repeat(64));
  h.ss.getId = () => 'sample-book';
  h.bookings.getSheetId = () => 5;
  ctx.Session.getEffectiveUser = ctx.Session.getActiveUser = () => ({getEmail:()=> 'fixture@example.test'});
  ctx.reminderWithOwnerLock_ = fn => {
    const lock = ctx.LockService.getScriptLock();
    assert.equal(lock.tryLock(),true);
    try {return fn(properties);} finally {lock.releaseLock();}
  };
  ctx.invalidateWaffleForAction_ = () => {};
  ctx.waffleNeonQuery_ = (role,password,sql,args) => {
    assert.equal(role,'palz_booking_writes_app');
    assert.equal(password,'a'.repeat(64));
    if (sql.startsWith('SELECT DISTINCT ON') && sql.includes('OR (epoch=$3')) assert.equal(args.length,4);
    else assert.equal(args.at(-1),'b'.repeat(64));
    if (sql.includes('booking-preflight')) return [{proof:'booking-preflight',allowed:'t'}];
    if (sql.startsWith('INSERT INTO palz_booking_writes.epochs')) {
      epochs.set(args[0],args[1]); return [{epoch:args[0]}];
    }
    if (sql.includes(' AS target FROM')) {
      return epochs.has(args[0]) ? [{target:epochs.get(args[0])}] : [];
    }
    if (sql.startsWith('INSERT INTO palz_booking_writes.revisions')) {
      assert.equal(h.lockHeld,true);
      if (sql.includes('jsonb_to_recordset')) {
        return JSON.parse(args[1]).map(entry=>{
          assert.ok(!journal.some(item=>item.epoch===args[0] && item.mutation_id===entry.id));
          journal.push({epoch:args[0],mutation_id:entry.id,stay_id:entry.stay,plan:entry.payload});
          return {mutation_id:entry.id};
        });
      }
      assert.ok(!journal.some(item=>item.epoch===args[0] && item.mutation_id===args[1]));
      journal.push({epoch:args[0],mutation_id:args[1],stay_id:args[2],plan:sql.includes('VALUES ($1,$2,$1,') ? args[2] : args[3]});
      return [{mutation_id:args[1]}];
    }
    if (sql.includes('WITH RECURSIVE heads')) {
      const revisions = journal.filter(row=>row.epoch===args[0]);
      const chain = [];
      for (const kind of args[1].split(',')) {
        let row = revisions.filter(item=>item.mutation_id.startsWith('grid_'+kind+'_')).at(-1);
        while (row) {
          chain.unshift(row);
          const plan = JSON.parse(row.plan);
          if (plan.grid) break;
          row = revisions.find(item=>item.mutation_id===plan.operation.prior);
        }
      }
      return chain;
    }
    if (sql.startsWith('SELECT DISTINCT ON') && sql.includes('OR (epoch=$3')) {
      const heads = [];
      for (const offset of [0,2]) {
        for (const kind of args[offset+1].split(',').filter(Boolean)) {
          const row = journal.filter(item=>item.epoch===args[offset] && item.mutation_id.split('_')[1]===kind).at(-1);
          if (row) heads.push({mutation_id:row.mutation_id});
        }
      }
      return heads;
    }
    if (sql.includes('DISTINCT ON')) {
      const latest = new Map();
      for (const row of journal.filter(row=>row.epoch===args[0])) {
        const [,kind,index] = row.mutation_id.split('_');
        if (sql.includes('$2::text')) {
          if (!args[1] || args[1]===kind) latest.set(kind,row);
        } else if (['care','intake','legacy'].includes(kind) && (!args[1] || args[1].split(',').includes(kind))) latest.set(kind+index,row);
      }
      return [...latest.values()].map(row=>({...row,seq:journal.indexOf(row)+1}));
    }
    if (sql.includes('left(mutation_id')) {
      const rows = journal.filter(row=>row.epoch===args[0] && (!args[1] || row.mutation_id.startsWith(args[1])));
      return args[1] ? rows.slice(-1) : rows;
    }
    if (sql.includes(' AS plan FROM')) return journal.filter(row=>row.epoch===args[0] && (!args[1]||row.mutation_id===args[1]));
    throw Error('Unexpected PostgreSQL query');
  };
  // The live sheet already has stable identity columns before booking cutover.
  ctx.stableStayHeadersV11225_(h.bookings,true);
  return {...h,journal};
}

{
  const {sandbox:ctx,ss,props,journal} = postgresBookingHarness({actualCore:true});
  const read = name=>fs.readFileSync('apps-script/'+name+'.js','utf8');
  vm.runInContext(['PalzOwnerStay','BelongingsReturns','CareRecordIdentity'].map(read).join('\n'),ctx);
  vm.runInContext(code.slice(code.indexOf('var INTAKE_HEADERS_'),code.indexOf('function getIntakeSubmissionReceiptsSheet_'))+
    code.slice(code.indexOf('var LEGACY_INTAKE_HEADERS_'),code.indexOf('var GEMINI_LEGACY_INTAKE_MODEL_DEFAULT_'))+
    code.slice(code.indexOf('var BELONGINGS_ITEM_CONFIG_'),code.indexOf('var INTAKE_ATTRIBUTE_CONFIG_'))+
    code.slice(code.indexOf('function getBelongingsHeaders_'),code.indexOf('function getBelongingsSheet_')),ctx);
  ctx.palzOwnerCareWorkbook_ = ()=>ss;
  const add = (name,header)=> {
    const sheet=ss.insertSheet(name);
    sheet.getSheetId=()=>name;
    sheet.getMaxRows=()=>100;
    sheet.appendRow(header);
    return sheet;
  };
  const times = add('Stay_Handover_Times',['Stay ID','Dog ID','Times JSON','Revision']);
  const requests=add('Owner_Handover_Requests',['Stay ID','Dog ID','Request JSON']);
  const dogId='00000000-0000-4000-8000-000000000555';
  const booking={stayId:stayA,dogId,stayKey:'sample',startDate:'2027-01-01',endDate:'2027-01-02'};
  const id={...booking,booking};
  ctx.careRoutineLogResolveStay_=()=>id;
  ctx.recordStayReviewChange_=()=>{};
  ctx.palzOwnerHandoverState_=()=>({canEdit:true,canEditDropoff:true});
  times.appendRow([stayA,dogId,'{"dropoffTime":"08:00","pickupTime":"15:00"}','r1']);
  times.appendRow([stayB,dogId,'{"dropoffTime":"09:00","pickupTime":"16:00"}','r2']);
  const other=times.rows[2].slice();
  ctx.cutoverLiveHandoverPostgres();
  ctx.saveSitterHandover_({...id,expectedRevision:'r1',dropoffTime:'10:00',pickupTime:'15:00'});
  ctx.saveIntakeHandoverTimes_(id,{dropOffTime:'11:00'},'r1');
  assert.equal(ctx.sitterHandoverRead_(id).times.dropoffTime,'10:00');
  const request=ctx.palzOwnerHandoverRequest_(id);
  assert.equal(request.status,'pending');
  assert.equal(ctx.palzOwnerHandoverReview_({operation:'handover_approve',requestId:request.id},id).times.dropoffTime,'11:00');
  assert.equal(ctx.verifyLiveHandoverPostgres().matches,true);
  assert.deepEqual(times.rows[2],other);
  assert.equal(JSON.parse(requests.rows[1][2]).status,'approved');
  const projectHandover=ctx.carePgProjection_;
  ctx.carePgProjection_=()=>{throw Error('Interrupted handover');};
  assert.throws(()=>ctx.carePgWrite_('times',times,2,{4:'r3'}),/Interrupted handover/);
  ctx.carePgProjection_=projectHandover;
  const handoverCount=journal.length;
  assert.equal(ctx.carePgRecoverPending_('handover'),true);
  assert.equal(times.rows[1][3],'r3');
  assert.deepEqual(times.rows[2],other);
  assert.equal(journal.length,handoverCount);
  assert.equal(ctx.verifyLiveHandoverPostgres().rollbackReady,true);
  const intake=add('Dog_Intake_Records',ctx.INTAKE_HEADERS_);
  const legacy=add('Legacy_Intake_Documents',ctx.LEGACY_INTAKE_HEADERS_);
  const care=add('Pet_Belongings',ctx.getBelongingsHeaders_());
  const returns=add('Stay_Belongings_Returns',ctx.BELONGINGS_RETURN_HEADERS_);
  const receipts=add('Intake_Submission_Receipts',ctx.INTAKE_SUBMISSION_RECEIPT_HEADERS_);
  const links=add('Owner_Stay_Links',ctx.PALZ_OWNER_STAY_HEADERS_);
  const cells=Array(20).fill('');
  cells[4]='sample-intake-token'; cells[18]=stayA; cells[19]=dogId;
  intake.appendRow(cells);
  ctx.cutoverLiveCareRecordsPostgres();
  ctx.carePgWrite_('intake',intake,2,{4:'Complete',14:'{"food":"sample"}',15:'pdf-ref',17:'signature-ref'});
  ctx.carePgWrite_('receipts',receipts,0,[new Date(),new Date(),'hash','submission','digest','Complete',stayA,dogId]);
  ctx.carePgWrite_('legacy',legacy,0,[new Date(),new Date(),'document','sample']);
  ctx.carePgWrite_('links',links,0,[stayA,dogId,'sample-hash',123,'""','sample-intake-token']);
  ctx.carePgWrite_('returns',returns,0,[stayA,dogId,'{"blanket":true}']);
  ctx.carePgWrite_('care',care,2,{2:'sample',6:true,7:'blue',25:true,31:'{"feedingTimes":"8am"}'});
  ctx.carePgWrite_('care',care,2,{24:'["bag"]',30:'"primary"',33:'["primary","other"]',34:'["stay"]'});
  assert.equal(ctx.verifyLiveCareRecordsPostgres().matches,true);
  assert.equal(intake.rows[1][4],cells[4]);
  assert.equal(care.rows[1][30],'{"feedingTimes":"8am"}');
  const pets=add('Dog_Master_Profiles',['Updated At','Master Key','Dog Name']);
  const operations=add('Stay_Operations',['Stay Key','Status']);
  ctx.getDogMasterHeaders_=()=>pets.rows[0];
  ss.getSpreadsheetTimeZone=()=>'Australia/Brisbane';
  ctx.todayPostgresVersions_=()=>'sample';
  ctx.bookingRecordVerifyReaders_=store=>ctx.bookingRecordRead_(store,true,()=>{
    const view=ctx.bookingRecordView_;
    assert.equal(view.getSheetByName('Dog_Intake_Records').getRange(2,5).getValue(),cells[4]);
    assert.equal(view.getSheetByName('Pet_Belongings').getRange(2,30).getValue(),'"primary"');
    return {};
  });
  const sheet=ctx.getTargetSheet_();
  sheet.appendRow(['','Milo','Pug','2027-01-01','2027-01-02','','','','','','','Boarding',dogId,'',stayA,'']);
  sheet._formula(2,8,'=1+1');
  sheet.rows[1][7]=2;
  const sheetRange=sheet.getRange;
  sheet.getRange=(...args)=>{
    const range=sheetRange(...args);
    const set=range.setValues;
    range.setValues=rows=>set(rows.map(row=>row.map(value=>value==='=1+1'?2:value)));
    return range;
  };
  ctx.cutoverLiveBookingRecordsPostgres();
  assert.throws(()=>ctx.bookingRecordWrite_('bookings',sheet,2,{8:'Wrong'}),/overwrite a formula/);
  ctx.bookingRecordWrite_('bookings',sheet,2,{10:'Sample note'});
  ctx.bookingRecordWrite_('pets',pets,0,['','sample-key','Milo']);
  ctx.bookingRecordWrite_('operations',operations,0,['sample','Checked In']);
  const view=ctx.bookingRecordViewFor_(ctx.bookingRecordsStore_(),true);
  assert.equal(view.getSheetById(5).getRange(2,8).getValue(),2);
  assert.equal(view.getSheetById(5).getRange(2,10).getValue(),'Sample note');
  assert.equal(view.getSheetByName('Dog_Master_Profiles').getRange(2,3).getValue(),'Milo');
  const sampleQuery=ctx.waffleNeonQuery_;
  for (const name of ['Today','Guests','Calendar']) {
    vm.runInContext(read(name+'Postgres'),ctx);
    const prefix='PALZ_'+name.toUpperCase()+'_POSTGRES_';
    props.set(prefix+'ENABLED','true');
    props.set(prefix+'PASSWORD','a'.repeat(64));
    props.set(prefix+'KEY','b'.repeat(64));
  }
  ctx.todayPostgresVersions_=()=>'sample';
  ctx.waffleNeonQuery_=sampleQuery;
  ctx.todayPostgresToday_=()=>'2027-01-01';
  ctx.getTargetSheet_=()=>ctx.bookingRecordView_ ? ctx.bookingRecordView_.getSheetById(5) : sheet;
  ctx.readStayOperations_=()=>[];
  ctx.getGuestDirectoryPayload_=()=>({bookings:ctx.getTargetSheet_().getDataRange().getValues().slice(1)});
  ctx.readPotentialStayRecords_=()=>[];
  const readers=[()=>ctx.getTodayPostgres_(),()=>ctx.getGuestsPostgres_({roster:'active'}),()=>ctx.getCalendarPostgres_()];
  // Upgrade while Neon is down. Older releases sealed the exact scope and
  // version together, before per-table proofs were introduced.
  const store = ctx.bookingRecordsStore_();
  const legacyScopes = [
    {records:['bookings','operations'],care:[]},
    {records:['bookings','operations'],care:['care','intake','legacy']},
    {records:['bookings'],care:[]},
    {records:['bookings'],care:['care']}
  ];
  const legacyKeys = legacyScopes.map(scope => {
    const key = 'PALZ_BOOKING_RECORDS_STORAGE_PROOF_'+scope.records.concat(scope.care).join('_');
    const baseline = JSON.stringify([props.get('PALZ_BOOKING_RECORDS_STORAGE'),
      props.get('PALZ_BOOKING_RECORDS_STORAGE_REVISION'),
      scope.care.length && props.get('PALZ_CARE_RECORDS_STORAGE'),
      scope.care.length && props.get('PALZ_CARE_RECORDS_STORAGE_REVISION'),'sample']);
    const snapshot = ctx.bookingRecordSnapshot_(store,scope,false);
    props.set(key,ctx.canonicalStayMutationPayloadV11225_([baseline,snapshot]));
    return key;
  });
  props.delete('PALZ_BOOKING_RECORDS_STORAGE_TABLE_PROOFS');
  props.delete('PALZ_CARE_RECORDS_STORAGE_TABLE_PROOFS');
  const onlineRead = ctx.bookingPgQuery_;
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  for (const read of readers) assert.equal(read().source,'sheets');
  const profile = () => ctx.bookingRecordRoute_({action:'get_guest_profile'},()=>({result:'success'}));
  assert.equal(profile().source,'sheets');
  const originalCare = care.rows[1][30];
  care.rows[1][30] = '{"feedingTimes":"Unverified"}';
  const limitedRead = readers[1]();
  assert.equal(limitedRead.source,'sheets-review');
  assert.equal(limitedRead.bookingVerified,true);
  assert.equal(limitedRead.verified,false);
  const tableKey = 'PALZ_BOOKING_RECORDS_STORAGE_TABLE_PROOFS';
  const proof = ctx.bookingRecordProofState_(ctx.PropertiesService.getScriptProperties(), 'PALZ_BOOKING_RECORDS_STORAGE', store.epoch);
  proof.hashes.bookings = ctx.canonicalStayMutationPayloadV11225_(ctx.bookingRecordGrid_(sheet));
  props.set(tableKey,JSON.stringify(proof));
  assert.equal(readers[1]().source,'sheets-review');
  proof.hashes.operations = 'mismatch';
  props.set(tableKey,JSON.stringify(proof));
  assert.equal(readers[1]().source,'unavailable');
  props.delete(tableKey);
  vm.runInContext(code.slice(code.indexOf('function normalizeV108Identity_'),updateLookupEnd),ctx);
  vm.runInContext(code.slice(updateLookupEnd,code.indexOf('function getV108ReturningGuestPrefill_',updateLookupEnd)),ctx);
  const history = ctx.bookingRecordRoute_({action:'get_dog_history',dogId},()=>assert.fail('Unverified care'));
  assert.equal(history.source,'sheets-review');
  assert.equal(history.history.dogId,dogId);
  assert.equal(history.history.latestProfile,null);
  assert.equal(history.history.latestCompletedProfile,null);
  assert.ok(history.history.previousStays.some(stay=>stay.stayId===stayA));
  const oldProfile = ctx.getGuestProfileDetail_;
  ctx.getGuestProfileDetail_ = () => ({identity:{stayId:stayA,dogId},resolution:{status:'resolved'},
    dogPhoto:{url:'https://example.test/photo'},intakeAttributes:{feedingTimes:'Unverified'}});
  const limitedProfile = profile();
  assert.equal(limitedProfile.record.dogPhoto.url,'https://example.test/photo');
  assert.equal(limitedProfile.record.intakeAttributes.feedingTimes,undefined);
  assert.equal(limitedProfile.careVerified,false);
  ctx.getGuestProfileDetail_ = oldProfile;
  care.rows[1][30] = originalCare;
  props.set('PALZ_BOOKING_RECORDS_STORAGE_PENDING','sample');
  assert.equal(readers[2]().source,'unavailable');
  props.delete('PALZ_BOOKING_RECORDS_STORAGE_PENDING');
  ctx.todayPostgresVersions_=()=>'changed';
  assert.equal(readers[2]().source,'unavailable');
  ctx.todayPostgresVersions_=()=>'sample';
  const cell = sheet.getRange(2,2);
  const previous = cell.getValue();
  cell.setValue('Unverified change');
  assert.equal(readers[2]().source,'unavailable');
  cell.setValue(previous);
  ctx.bookingPgQuery_=onlineRead;
  legacyKeys.forEach(key=>props.delete(key));
  // First save after the deployment, with no post-save PostgreSQL read.
  props.delete('PALZ_BOOKING_RECORDS_STORAGE_TABLE_PROOFS');
  props.delete('PALZ_CARE_RECORDS_STORAGE_TABLE_PROOFS');
  const online = ctx.bookingPgQuery_;
  function offlineAfterSave() {
    ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
    const responses = readers.map(read=>read());
    for (const response of responses) {
      assert.equal(response.source,'sheets');
      assert.equal(response.verified,true);
    }
    assert.equal(responses[0].payload.bookings[0].name,'Milo');
    assert.equal(responses[1].bookings[0][9],'Sample note');
    assert.match(responses[2].csv,/Sample note/);
    ctx.bookingPgQuery_=online;
  }
  ctx.bookingRecordWrite_('bookings',sheet,2,{10:'Sample note edited'});
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  const saved = readers.map(read=>read());
  assert.equal(saved[0].source,'sheets');
  assert.equal(saved[1].bookings[0][9],'Sample note edited');
  assert.match(saved[2].csv,/Sample note edited/);
  ctx.bookingPgQuery_=online;
  ctx.bookingRecordWrite_('bookings',sheet,2,{10:'Sample note'});
  offlineAfterSave();
  ctx.carePgWrite_('care',care,2,{7:'green'});
  offlineAfterSave();
  ctx.carePgWrite_('links',links,2,{5:'"sample link change"'});
  offlineAfterSave();
  ctx.Utilities.parseDate = day => new Date(day+'T00:00:00Z');
  ctx.bookingRecordWrite_('bookings',sheet,2,{5:'2027-01-03'});
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  const extended = readers.map(read=>read());
  assert.equal(extended[0].source,'sheets');
  assert.equal(extended[1].bookings[0][4].toISOString().slice(0,10),'2027-01-03');
  assert.match(extended[2].csv,/2027-01-03/);
  ctx.bookingPgQuery_=online;
  ctx.bookingRecordWrite_('operations',operations,2,{2:'Checked Out'});
  offlineAfterSave();
  ctx.bookingRecordWrite_('operations',operations,2,{2:'Checked In'});
  offlineAfterSave();
  ctx.getPastGuestDirectoryPayload_=()=>({rosterOnly:true,bookings:[]});
  const calendar=ctx.getCalendarPostgres_();
  const active=ctx.getGuestsPostgres_({roster:'active'});
  const past=ctx.getGuestsPostgres_({roster:'past'});
  const knownCalendar={knownRecordVersion:calendar.recordVersion};
  const knownActive={roster:'active',knownRecordVersion:active.recordVersion};
  const knownPast={roster:'past',knownRecordVersion:past.recordVersion};
  assert.equal(ctx.getCalendarPostgres_(knownCalendar).unchanged,true);
  assert.equal(ctx.getGuestsPostgres_(knownActive).unchanged,true);
  assert.equal(ctx.getGuestsPostgres_(knownPast).unchanged,true);
  assert.notEqual(active.recordVersion,past.recordVersion);
  assert.ok(ctx.getGuestsPostgres_({...knownPast,roster:'active'}).bookings);
  assert.ok(ctx.getCalendarPostgres_({knownRecordVersion:past.recordVersion}).csv);
  ctx.carePgWrite_('intake',intake,2,{4:'Complete',14:'{"food":"new sample"}'});
  assert.ok(ctx.getGuestsPostgres_(knownActive).bookings);
  assert.equal(ctx.getGuestsPostgres_(knownPast).unchanged,true);
  assert.equal(ctx.getCalendarPostgres_(knownCalendar).unchanged,true);
  ctx.carePgWrite_('care',care,2,{7:'purple'});
  assert.ok(ctx.getGuestsPostgres_(knownPast).bookings);
  assert.equal(ctx.getCalendarPostgres_(knownCalendar).unchanged,true);
  ctx.carePgWrite_('care',care,2,{7:'green'});
  const firstToday=ctx.getTodayPostgres_();
  const known={knownTodayVersion:firstToday.todayVersion};
  assert.match(known.knownTodayVersion,/^[A-Za-z0-9_-]{43}$/);
  const originalQuery=ctx.bookingPgQuery_;
  const queries=[];
  ctx.bookingPgQuery_=(sql,args,metadataOnly)=>{
    queries.push({sql,metadataOnly});
    return originalQuery(sql,args,metadataOnly);
  };
  const unchanged=ctx.getTodayPostgres_(known);
  assert.equal(unchanged.unchanged,true);
  assert.equal(unchanged.payload,undefined);
  assert.equal(queries.length,1);
  assert.equal(queries[0].metadataOnly,true);
  assert.doesNotMatch(queries[0].sql,/payload|decrypt/);
  ctx.bookingPgQuery_=originalQuery;
  ctx.bookingRecordWrite_('operations',operations,2,{2:'Checked Out'});
  assert.notEqual(ctx.getTodayPostgres_(known).todayVersion,known.knownTodayVersion);
  assert.ok(ctx.getGuestsPostgres_(knownActive).bookings);
  assert.ok(ctx.getGuestsPostgres_(knownPast).bookings);
  ctx.bookingRecordWrite_('operations',operations,2,{2:'Checked In'});
  const current={knownTodayVersion:ctx.getTodayPostgres_().todayVersion};
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  const beforeOfflineEdit=JSON.stringify(sheet.rows);
  assert.throws(()=>ctx.bookingRecordWrite_('bookings',sheet,2,{5:'2027-01-05'}),/offline|unavailable/);
  assert.equal(JSON.stringify(sheet.rows),beforeOfflineEdit);
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_PENDING'),false);
  const fallbackToday=ctx.getTodayPostgres_(current);
  assert.equal(fallbackToday.source,'sheets');
  assert.equal(fallbackToday.verified,true);
  assert.ok(fallbackToday.payload);
  ctx.bookingPgQuery_=originalQuery;
  ctx.todayPostgresToday_=()=>'2027-01-02';
  assert.equal(ctx.getTodayPostgres_(current).payload.day,'2027-01-02');
  ctx.todayPostgresToday_=()=>'2027-01-01';
  const scopes=[];
  const readQuery=ctx.bookingPgQuery_;
  ctx.bookingPgQuery_=(sql,args)=>{
    scopes.push(args[1]);
    return readQuery(sql,args);
  };
  for (const reader of readers) assert.equal(reader().source,'postgres');
  assert.deepEqual(scopes,['bookings,operations','bookings,operations','care,intake,legacy','bookings']);
  scopes.length=0;
  ctx.bookingRecordRoute_({action:'get_guest_profile'},()=>({result:'success'}));
  assert.deepEqual(scopes,['bookings','care']);
  const query=ctx.bookingPgQuery_;
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  for (const reader of readers) {
    const response=reader();
    assert.equal(response.source,'sheets');
    assert.equal(response.verified,true);
  }
  const proofKey='PALZ_CARE_RECORDS_STORAGE_TABLE_PROOFS';
  const careProof=props.get(proofKey);
  props.delete(proofKey);
  const partial=readers[1]();
  assert.equal(partial.source,'sheets-review');
  assert.equal(partial.bookingVerified,true);
  assert.equal(partial.careVerified,false);
  assert.equal(partial.bookings[0][9],'Sample note');
  props.set(proofKey,careProof);
  const fallback=ctx.bookingRecordRoute_({action:'get_guest_profile'},()=>({result:'success'}));
  assert.equal(fallback.source,'sheets');
  sheet.rows[1][9]='Changed outside PostgreSQL';
  for (const reader of readers) assert.equal(reader().source,'unavailable');
  sheet.rows[1][9]='Sample note';
  care.rows[1][30]='Changed care';
  const limitedRoster = readers[1]();
  assert.equal(limitedRoster.source,'sheets-review');
  assert.equal(limitedRoster.careVerified,false);
  assert.equal(limitedRoster.bookingVerified,true);
  assert.equal(limitedRoster.bookings[0][9],'Sample note');
  assert.doesNotMatch(JSON.stringify(limitedRoster),/Changed care/);
  assert.equal(readers[0]().source,'sheets');
  care.rows[1][30]='{"feedingTimes":"8am"}';
  props.set('PALZ_BOOKING_RECORDS_STORAGE_PENDING','sample');
  for (const reader of readers) assert.equal(reader().source,'unavailable');
  props.delete('PALZ_BOOKING_RECORDS_STORAGE_PENDING');
  props.set('PALZ_BOOKING_RECORDS_STORAGE_REVISION','newer-commit');
  for (const reader of readers) assert.equal(reader().source,'unavailable');
  ctx.bookingPgQuery_=query;
  for (const reader of readers) assert.equal(reader().source,'postgres');
  ctx.bookingPgQuery_=(sql,args)=>query(sql,args).map(row=>({...row,plan:'{}'}));
  for (const reader of readers) assert.equal(reader().source,'unavailable');
  ctx.bookingPgQuery_=query;
  ctx.getTargetSheet_=()=>sheet;
  vm.runInContext(read('OutageMirrors'),ctx);
  ctx.OUTAGE_MIRRORS_=[];
  ctx.STAY_OP_OUTAGE_='sample-outage';
  const projectCare=ctx.carePgProjection_;
  ctx.carePgProjection_=()=>{throw Error('Interrupted after commit');};
  assert.throws(()=>ctx.carePgWrite_('care',care,2,{7:'blue'}),/Interrupted/);
  ctx.carePgProjection_=projectCare;
  const count=journal.length;
  care.rows[1][6]='Competing';
  assert.throws(()=>ctx.carePgRecoverPending_('records'),/competing/);
  assert.equal(care.rows[1][6],'Competing');
  assert.ok(props.has('PALZ_CARE_RECORDS_STORAGE_PENDING'));
  care.rows[1][6]='green';
  ctx.outageMaintenance_();
  assert.equal(props.has('PALZ_CARE_RECORDS_STORAGE_PENDING'),false);
  assert.equal(ctx.carePgRecoverPending_('records'),false);
  assert.equal(care.rows[1][6],'blue');
  assert.equal(journal.length,count);
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  assert.equal(readers[1]().source,'sheets');
  ctx.bookingPgQuery_=query;
  ctx.carePgWrite_('care',care,2,{7:'green'});
  // Offline media uses only the verified Care grid, with no payload in the queue.
  vm.runInContext(read('StayOperationsPostgres'),ctx);
  props.set('PALZ_STAY_OPERATIONS_STORAGE',JSON.stringify({mode:'postgres',epoch:stayB}));
  ctx.Utilities.newBlob=value=>({getBytes:()=>Buffer.from(value)});
  ctx.makeGuestStayKey_=(name,start,end)=>[name.toLowerCase(),ctx.normalizeDateValue_(start),ctx.normalizeDateValue_(end)].join('|');
  const media={stayId:stayA,dogId,stayKey:'milo|2027-01-01|2027-01-03'};
  care.getMaxColumns=()=>36;
  const sampleRow=Array(34).fill('');
  sampleRow[1]=media.stayKey;
  sampleRow[2]='Milo';
  const outage=()=>{throw Object.assign(new Error('Sample offline'),{outage:true});};
  const queue='PALZ_CARE_MEDIA_OUTAGE';
  ctx.bookingPgQuery_=()=>{throw Error('Invalid journal');};
  assert.throws(()=>ctx.carePgWrite_('care',care,0,sampleRow,media),/Invalid journal/);
  assert.equal(props.has(queue),false);
  ctx.bookingPgQuery_=outage;
  ctx.carePgCheckSubmission_(false,{sheet:care,identity:media});
  ctx.carePgWrite_('care',care,0,sampleRow,media);
  ctx.carePgWrite_('care',care,3,{7:'Sample collar',30:'{"id":"sample-photo"}'},media);
  assert.doesNotMatch(props.get(queue),/Sample collar|sample-photo|Milo/);
  const mediaProfile=()=>ctx.bookingRecordRoute_({action:'get_guest_profile',...media},()=>({
    result:'success',record:{identity:media}
  }));
  assert.equal(mediaProfile().record.mediaSync,'pending');
  assert.equal(ctx.careMediaStatus_({...media,stayId:stayB},props.get(queue)),'');
  assert.throws(()=>ctx.carePgWrite_('care',care,3,{7:'Other'}, {...media,dogId:stayB}),/identity/);
  assert.throws(()=>ctx.carePgWrite_('care',care,3,{7:'Other'}),/awaiting/);
  assert.throws(()=>ctx.carePgCheckSubmission_(true),/verification/);
  assert.throws(()=>ctx.rollbackLiveCareRecordsToSheets(),/Reconcile/);
  const localRead=()=>ctx.bookingRecordRoute_({action:'get_belongings',stayKeys:[media.stayKey]},()=>({
    result:'success',photo:ctx.bookingRecordView_.getSheetByName('Pet_Belongings').getRange(3,30).getValue()
  }));
  assert.equal(localRead().source,'sheets');
  assert.equal(localRead().photo,'{"id":"sample-photo"}');
  const projectOffline=ctx.carePgProjection_;
  ctx.carePgProjection_=(...args)=>{projectOffline(...args);throw Error('Interrupted after projection');};
  assert.throws(()=>ctx.carePgWrite_('care',care,3,{24:'["sample-bag"]'},media),/Interrupted/);
  ctx.carePgProjection_=projectOffline;
  assert.equal(localRead().source,'unavailable');
  ctx.outageMaintenance_();
  assert.equal(localRead().source,'sheets');
  ctx.bookingPgQuery_=query;
  care.rows[1][6]='Competing';
  assert.throws(()=>ctx.reconcileCareMedia_(),/backup has changed/);
  care.rows[1][6]='green';
  const beforeMedia=journal.length;
  const competing=ctx.carePgPlan_({kind:'care',row:3,cells:sampleRow},null);
  ctx.bookingPgOwnerLock_(()=>ctx.carePgInsert_(ctx.carePgSettings_('records'),[competing]));
  assert.throws(()=>ctx.reconcileCareMedia_(),/Competing Care edit/);
  assert.equal(mediaProfile().record.mediaSync,'review');
  assert.equal(care.rows[2][6],'Sample collar');
  journal.pop();
  ctx.bookingPgQuery_=(sql,args,metadataOnly)=>{
    const result=query(sql,args,metadataOnly);
    if (sql.startsWith('INSERT INTO palz_booking_writes.revisions')) throw Error('Lost response');
    return result;
  };
  ctx.outageMaintenance_();
  assert.ok(props.has(queue));
  assert.equal(journal.length,beforeMedia+1);
  ctx.bookingPgQuery_=query;
  ctx.outageMaintenance_();
  assert.equal(props.has(queue),false);
  assert.equal(mediaProfile().record.mediaSync,undefined);
  assert.equal(journal.length,beforeMedia+1);
  assert.equal(ctx.verifyLiveCareRecordsPostgres().matches,true);
  assert.equal(localRead().source,'postgres');
  assert.equal(care.rows[2][23],'["sample-bag"]');
  assert.equal(care.rows[2][6],'Sample collar');
  const projectBooking=ctx.bookingRecordProject_;
  ctx.bookingRecordProject_=()=>{throw Error('Interrupted projection');};
  assert.throws(()=>ctx.bookingRecordWrite_('bookings',sheet,2,{10:'Recovered'}),/Interrupted/);
  ctx.bookingRecordProject_=projectBooking;
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  for (const reader of readers) assert.equal(reader().source,'unavailable');
  ctx.bookingPgQuery_=query;
  sheet.rows[1][9]='Competing';
  assert.throws(()=>ctx.bookingRecordWrite_('bookings',sheet,2,{10:'Another change'}),/competing/);
  assert.equal(sheet.rows[1][9],'Competing');
  assert.throws(()=>ctx.rollbackLiveBookingRecordsToSheets(),/competing/);
  sheet.rows[1][9]='Sample note';
  assert.equal(ctx.rollbackLiveBookingRecordsToSheets().mode,'sheets');
  assert.equal(sheet.rows[1][9],'Recovered');
  assert.equal(ctx.bookingRecordsStore_(),null);
  const project=ctx.carePgProjection_;
  ctx.carePgProjection_=()=>{throw Error('Interrupted after commit');};
  assert.throws(()=>ctx.carePgWrite_('care',care,2,{30:'"other"',33:'["other","primary"]'}),/Interrupted/);
  ctx.carePgProjection_=project;
  assert.throws(()=>ctx.carePgWrite_('care',care,2,{7:'red'}),/paused/);
  care.rows[1][6]='competing';
  assert.throws(()=>ctx.rollbackLiveCareRecordsToSheets(),/competing/);
  assert.equal(care.rows[1][6],'competing');
  care.rows[1][6]='green';
  assert.equal(ctx.rollbackLiveCareRecordsToSheets().mode,'sheets');
  assert.equal(care.rows[1][29],'"other"');
  assert.equal(care.rows[1][24],true);
  assert.equal(care.rows[1][23],'["bag"]');
  assert.equal(ctx.verifyLiveHandoverPostgres().mode,'postgres');
  assert.equal(ctx.rollbackLiveHandoverToSheets().mode,'sheets');
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
  assert.equal(props.has('PALZ_CARE_RECORDS_STORAGE_PENDING'),false);
  assert.ok(journal.length>10);
}

{
  const {sandbox:ctx,bookings,journal,ss,props} = postgresBookingHarness({actualCore:true});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','apps-script','HostAgainPostgres.js'),'utf8'),ctx);
  vm.runInContext(code.slice(code.indexOf('function dogHostAgain_'),code.indexOf('function resolveV108DogRows_')),ctx);
  ctx.PropertiesService.getScriptProperties().getProperties = ()=>Object.fromEntries(props);
  const a = '00000000-0000-4000-8000-000000000111';
  const b = '00000000-0000-4000-8000-000000000222';
  for (const id of [a,a,b]) bookings.appendRow(['','Milo','','','','','','','','','','Boarding',id]);
  ctx.resolveV108DogRows_ = (rows,{dogId})=>{
    if (!rows.some(row=>row[12]===dogId)) throw Error('Unknown pet');
  };
  props.set('PALZ_HOST_AGAIN_'+a,'true');
  const source = ctx.verifyLiveHostAgainPostgres();
  const sheet = ss.insertSheet('Would_Host_Again');
  sheet.getSheetId = ()=>7;
  sheet.appendRow(ctx.HOST_PREF_HEADER_);
  ctx.cutoverLiveHostAgainPostgres();
  assert.equal(ctx.verifyLiveHostAgainPostgres().preferences.fingerprint,source.preferences.fingerprint);
  const save = (dogId,liked,id)=>ctx.processSheetActionWithV108Receipt_({action:'save_dog_host_again',dogId,liked,clientMutationId:id});
  assert.equal(save(a,false,'remove').liked,false);
  assert.equal(save(b,true,'like').liked,true);
  assert.equal(save(b,true,'like').liked,true);
  assert.equal(journal.length,3);
  assert.throws(()=>save(a,true,'like'),/reused/);
  assert.throws(()=>save(stayA,true,'unknown'),/Unknown/);
  assert.deepEqual(Array.from(ctx.dogHostAgain_({dogIds:[a,b]},false).likedDogIds),[b]);
  sheet.rows[1][1]='No';
  assert.throws(()=>ctx.rollbackLiveHostAgainToSheets(),/Competing/);
  assert.throws(()=>save(a,true,'late'),/paused/);
  sheet.rows[1][1]='Yes';
  assert.equal(ctx.rollbackLiveHostAgainToSheets().verifiedRows,2);
  assert.equal(ctx.dogHostAgain_({dogId:a},false).liked,false);
  assert.equal(ctx.dogHostAgain_({dogId:b},false).liked,true);
  assert.equal(save(b,false,'later').liked,false);
  assert.equal(ctx.rollbackLiveHostAgainToSheets().mode,'sheets');
  assert.equal(ctx.dogHostAgain_({dogId:b},false).liked,false);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
}

{
  const {sandbox:ctx,bookings,journal,ss,props} = postgresBookingHarness({actualCore:true});
  vm.runInContext(code.slice(code.indexOf('function v108DogIdentityColumns_'),code.indexOf('function assignV108DogIdentity_')) +
    code.slice(code.indexOf('function dogIdError_'),code.indexOf('function assertV108DogNameMatchesId_')) +
    code.slice(code.indexOf('function getDogMasterHeaders_'),code.indexOf('function parseJsonObjectV11_')) +
    code.slice(code.indexOf('function dogMasterKeyForIdentity_'),code.indexOf('function deriveDogMasterProfile_')) +
    code.slice(code.indexOf('function saveDogMasterProfile_'),code.indexOf('function parseStayPhotosJson_')) +
    fs.readFileSync(path.join(__dirname,'..','apps-script','ReturningPotential.js'),'utf8'),ctx);
  const dogId = '00000000-0000-4000-8000-000000000555';
  const past = '00000000-0000-4000-8000-000000000666';
  const master = ss.insertSheet('Dog_Master_Profiles');
  master.getSheetId = () => 6;
  master.appendRow(ctx.getDogMasterHeaders_());
  const row = (id,day,type,dog='',number='')=>['','Milo','Pug',day,day,'Ari','0412345678','','','Notes','',type,dog,number,id,''];
  bookings.appendRow(row(stayA,'2026-01-01','Confirmed Boarding',dogId,'#00001'));
  bookings.appendRow(row(past,'2026-01-02','Boarding'));
  bookings.appendRow(row(stayB,'2027-01-02','Potential Stay'));
  ctx.resolveCareBookingIdentity_ = (key,id)=>id ? {ok:true,identity:{stayId:id}} : {ok:false,reason:'no-booking-proves-stay-key'};
  ctx.readCareRecordIdentityState_ = ()=>({ok:true,rows:[],byKey:{}});
  ctx.deriveDogMasterProfile_ = ()=>({stayCount:1});
  ctx.getDogMasterProfile_ = ()=>({persisted:true});
  ctx.getGuestProfileDetail_ = ()=>({resolution:{status:'resolved'},intakeAttributes:{feed:'6pm'},dogPhoto:{id:'portrait'}});
  ctx.hasStoredIntakeAttributes_ = attrs=>!!attrs.feed;
  const care = {};
  ctx.readBelongingsRecords_ = (_,keys)=>care[keys[0]] ? [care[keys[0]]] : [];
  ctx.upsertBelongingsRecord_ = (_,data)=>{care[data.stayKey]=data;return 2;};
  ctx.getBelongingsSheet_ = ()=>({getRange:()=>({setValue:value=>{care['milo|2027-01-02|2027-01-02'].dogPhoto=JSON.parse(value);}})});
  ctx.v108CurrentDateKey_ = ()=>'2026-12-01';
  ctx.cutoverLiveMasterPetsPostgres();
  const save = {action:'save_dog_master_profile',clientMutationId:'profile-1',dogName:'Milo',breed:'Pug',dogId,
    stayId:stayA,stayKey:'milo|2026-01-01|2026-01-01',notes:'Short walks'};
  assert.equal(ctx.processSheetActionWithV108Receipt_(save).record.persisted,true);
  assert.equal(ctx.processSheetActionWithV108Receipt_(save).duplicate,true);
  assert.equal(master.rows[1][6],'Short walks');
  const link = {action:'link_stay_to_dog',sourceRow:3,sourceFingerprint:ctx.v108DogLinkFingerprint_(bookings.rows[2]),
    sourceStayKey:'milo|2026-01-02|2026-01-02',targetDogId:dogId,confirmLink:true,confirmTargetDogId:dogId,confirmTargetDogNumber:'#00001'};
  assert.equal(ctx.processSheetActionWithV108Receipt_(link).dogId,dogId);
  const potential = {action:'link_returning_potential',stayId:stayB,sourceStayId:stayA,dogId,expectedStayKey:'milo|2027-01-02|2027-01-02'};
  const write = ctx.updateStableStayRowV11225_;
  ctx.updateStableStayRowV11225_ = ()=>{throw Error('Interrupted projection');};
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(potential),/Interrupted/);
  assert.equal(journal.length,3);
  assert.equal(ctx.verifyLiveMasterPetsPostgres().pending,1);
  ctx.updateStableStayRowV11225_ = write;
  bookings.rows[3][9]='Competing note';
  assert.throws(()=>ctx.rollbackLiveMasterPetsToSheets(),/competing record/);
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(save),/paused/);
  bookings.rows[3][9]='Notes';
  assert.equal(ctx.rollbackLiveMasterPetsToSheets().receipt.verifiedRows,3);
  assert.equal(bookings.rows[3][12],dogId);
  assert.equal(care[potential.expectedStayKey].dogPhoto.id,'portrait');
  assert.equal(ctx.verifyLiveMasterPetsPostgres().links.withMaster,3);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
  assert.equal(props.has('PALZ_MASTER_PETS_PENDING'),false);
}

{
  const {sandbox:ctx,bookings,journal,ss} = postgresBookingHarness({actualCore:true});
  vm.runInContext(code.slice(code.indexOf('var GUEST_DIRECTORY_EDIT_FIELDS_'),code.indexOf('function makeGuestStayKey_')) +
    code.slice(code.indexOf('function migrateIntakeIdentitiesForGuest_'),code.indexOf('var INTAKE_SUBMISSION_RECEIPT_HEADERS_')) +
    code.slice(code.indexOf('function intakeSubmissionTokenHash_'),code.indexOf('function findIntakeSubmissionReceiptsForToken_')) +
    code.slice(code.indexOf('function intakeRowToObject_'),code.indexOf('function findIntakeRecordByStableStayId_')) +
    code.slice(code.indexOf('function findIntakeRecordByToken_'),code.indexOf('function findIntakeRecordByStayKey_')) +
    code.slice(code.indexOf('function intakeBookingRowByStableIds_'),code.indexOf('function findIntakeBookingRow_')),ctx);
  ctx.normalizeIntakeDateValue_ = ctx.normalizeDateValue_;
  ctx.prepareStayOperationBookingEditV11226_ = () => null;
  ctx.syncStayOperationBookingDetailsV11226_ = () => {};
  ctx.syncCoreBookingFieldsToIntakeAttributes_ = () => {};
  const initial = ctx.processSheetActionWithV108Receipt_(request('guest-start',stayA));
  const dogId = initial.dogId;
  const intake = ss.insertSheet('Dog_Intake_Records');
  intake.appendRow(ctx.INTAKE_HEADERS_);
  const linked = Array(20).fill('');
  linked[4]='sample-token'; linked[5]='milo|2026-11-04|2026-11-06'; linked[7]='Milo';
  linked[9]='2026-11-04'; linked[10]='2026-11-06'; linked[18]=stayA; linked[19]=dogId;
  intake.appendRow(linked);
  ctx.getIntakeSheet_ = () => intake;
  ctx.getLegacyIntakeSheet_ = () => ss.insertSheet('Legacy');
  assert.equal(ctx.verifyLiveGuestDetailsPostgres().intake.verified,1);
  ctx.cutoverLiveGuestDetailsPostgres();
  const edit = {action:'update_guest_detail',clientMutationId:'guest-rename',stayId:stayA,dogId,
    fieldKey:'dogName',value:'Milo Two',originalDogName:'Milo',startDate:'2026-11-04',endDate:'2026-11-06'};
  assert.equal(ctx.processSheetActionWithV108Receipt_(edit).record.dogName,'Milo Two');
  assert.equal(ctx.processSheetActionWithV108Receipt_(edit).duplicate,true);
  assert.equal(journal.length,1);
  assert.ok(!journal[0].plan.includes('sample-token'));
  assert.equal(ctx.findIntakeRecordByToken_(intake,'sample-token').stayId,stayA);
  assert.equal(ctx.findIntakeRecordByToken_(intake,'sample-token').dogName,'Milo Two');
  const phone = {...edit,originalDogName:'Milo Two',fieldKey:'phone',value:'0400000012',clientMutationId:'guest-phone'};
  const write = ctx.updateStableStayRowV11225_;
  ctx.updateStableStayRowV11225_ = () => {throw Error('Interrupted projection');};
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(phone),/pending/);
  ctx.updateStableStayRowV11225_ = write;
  intake.rows[1][4]='changed-token';
  assert.throws(()=>ctx.rollbackLiveGuestDetailsToSheets(),/competing record/);
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(phone),/paused/);
  intake.rows[1][4]='sample-token';
  assert.equal(ctx.rollbackLiveGuestDetailsToSheets().receipt.recovered,1);
  assert.equal(bookings.rows[1][6],'0400000012');
  assert.equal(ctx.processSheetActionWithV108Receipt_(phone).duplicate,true);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
}

{
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness({actualCore:true});
  ctx.cutoverLiveBookingWritesPostgres();
  ctx.cutoverLivePotentialConfirmationsPostgres();
  const original = potentialRequest('create_potential','pg-potential-source',stayA);
  ctx.processSheetActionWithV108Receipt_(original);
  assert.equal(journal.length,0,'creating a potential stay still writes only to Sheets');
  const returningDog = '00000000-0000-4000-8000-000000000555';
  bookings.getRange(2,13).setValue(returningDog);
  let intake;
  ctx.syncIntakeRecordForBooking_ = (_,row,dogId) => {intake = [row,dogId];};
  const edit = potentialRequest('confirm_potential','pg-potential-confirm',stayA,
    {originalDogName:'Nori',originalStartDate:original.startDate,originalEndDate:original.endDate,endDate:'2026-12-04'});
  const getRange = bookings.getRange;
  bookings.getRange = function(...args) {
    const range = getRange.apply(this,args), write = range.setValues;
    if (args[0] === 2 && journal.length) range.setValues = () => {throw Error('sample interrupted projection');};
    else range.setValues = write;
    return range;
  };
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(edit),/pending/);
  assert.equal(journal.length,1);
  assert.equal(bookings.rows[1][11],'Potential Stay');
  assert.equal(ctx.verifyLivePotentialConfirmationsPostgres().pending,1);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().revisions,0);
  bookings.getRange = getRange;
  const originalNote = bookings.getRange(2,10).getValue();
  bookings.getRange(2,10).setValue('Competing note');
  assert.throws(()=>ctx.rollbackLivePotentialConfirmationsToSheets(),/competing record was kept/);
  assert.equal(bookings.rows[1][9],'Competing note');
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(edit),/paused/);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'postgres');
  bookings.getRange(2,10).setValue(originalNote);
  assert.equal(ctx.rollbackLivePotentialConfirmationsToSheets().receipt.recovered,1);
  assert.equal(bookings.getLastRow(),2);
  const saved = ctx.processSheetActionWithV108Receipt_(edit);
  assert.equal(saved.duplicate,true);
  assert.equal(saved.stayId,stayA);
  assert.equal(saved.dogId,returningDog);
  assert.equal(saved.booking.endDate,'2026-12-04');
  assert.deepEqual(intake,[2,returningDog]);
}

{
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness({actualCore:true});
  ctx.cutoverLivePotentialConfirmationsPostgres();
  ctx.processSheetActionWithV108Receipt_(potentialRequest('create_potential','pg-potential-new',stayB));
  const confirmation = potentialRequest('confirm_potential','pg-potential-new-confirm',stayB);
  const saved = ctx.processSheetActionWithV108Receipt_(confirmation);
  assert.equal(saved.booking.bookingType,'Confirmed Boarding');
  assert.equal(saved.dogId,JSON.parse(journal[0].plan).snapshot.dogId);
  assert.equal(bookings.getLastRow(),2);
  assert.equal(ctx.verifyLivePotentialConfirmationsPostgres().pending,0);
  assert.equal(ctx.rollbackLivePotentialConfirmationsToSheets().receipt.verifiedRevisions,1);
}

{
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness();
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
  assert.equal(ctx.cutoverLiveBookingWritesPostgres().mode,'postgres');
  const originalAppend=bookings.appendRow;
  bookings.appendRow = function(cells) {
    assert.equal(journal.length,1,'PostgreSQL must commit before the Sheets projection');
    return originalAppend.call(this,cells);
  };
  const first = ctx.processSheetActionWithV108Receipt_(request('pg-test-create',stayA));
  assert.equal(first.booking.stayId,stayA);
  assert.equal(ctx.processSheetActionWithV108Receipt_(request('pg-test-create',stayA)).duplicate,true);
  const dateEdit = {
    action:'update_boarding_dates',clientMutationId:'pg-test-update',stayId:stayA,dogId:first.dogId,
    startDate:'2027-01-10',endDate:'2027-01-12'
  };
  const before = JSON.stringify(bookings.rows);
  const online = ctx.waffleNeonQuery_;
  ctx.waffleNeonQuery_ = ()=>{throw Error('Sample offline');};
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(dateEdit),/unavailable|pending/);
  assert.equal(JSON.stringify(bookings.rows),before);
  assert.equal(journal.length,1);
  ctx.waffleNeonQuery_ = online;
  const updated = ctx.processSheetActionWithV108Receipt_(dateEdit);
  assert.equal(ctx.processSheetActionWithV108Receipt_(dateEdit).duplicate,true);
  assert.equal(updated.booking.startDate,'2027-01-10');
  assert.equal(journal.length,2);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().pending,0);
  assert.equal(ctx.rollbackLiveBookingWritesToSheets().receipt.verifiedRevisions,2);
  assert.equal(ctx.rollbackLiveBookingWritesToSheets().alreadyOnSheets,true);
}

{
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness();
  ctx.cutoverLiveBookingWritesPostgres();
  const append = bookings.appendRow;
  bookings.appendRow = () => {throw Error('sample Sheets outage');};
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(request('pg-pending-create',stayA)),/receipt is still pending/);
  assert.equal(journal.length,1);
  assert.equal(bookings.rows.length,1);
  assert.equal(ctx.verifyLiveBookingWritesPostgres().pending,1);
  bookings.appendRow = append;
  assert.equal(ctx.rollbackLiveBookingWritesToSheets().receipt.recovered,1);
  assert.equal(bookings.rows.length,2);
  assert.equal(journal.length,1);
  assert.equal(ctx.processSheetActionWithV108Receipt_(request('pg-pending-create',stayA)).intake.url,'https://example.test/intake');
}

{
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness();
  ctx.cutoverLiveBookingWritesPostgres();
  const first = ctx.processSheetActionWithV108Receipt_(request('pg-race-create',stayA));
  const getRange=bookings.getRange;
  bookings.getRange=function(...args) {
    const range=getRange.apply(this,args), write=range.setValues;
    range.setValues = function(values) {
      if (journal.length===2) throw Error('sample date projection interrupted');
      return write.call(this,values);
    };
    return range;
  };
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_({
    action:'update_boarding_dates',clientMutationId:'pg-race-date',stayId:stayA,dogId:first.dogId,
    startDate:'2027-01-10',endDate:'2027-01-12'
  }),/pending/);
  bookings.getRange=getRange;
  bookings.getRange(2,5).setValue('2027-02-01');
  assert.throws(()=>ctx.rollbackLiveBookingWritesToSheets(),/competing record was kept/);
  assert.equal(bookings.getRange(2,5).getValue(),'2027-02-01');
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(request('pg-paused-create',stayB)),/paused/);
}

{
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness();
  ctx.cutoverLiveBookingWritesPostgres();
  const originalQuery = ctx.waffleNeonQuery_;
  ctx.waffleNeonQuery_ = (...args) => {
    if (args[2].startsWith('INSERT INTO palz_booking_writes.revisions')) throw Error('sample failure before commit');
    return originalQuery(...args);
  };
  assert.throws(()=>ctx.processSheetActionWithV108Receipt_(request('pg-resume-create',stayA)),/pending/);
  assert.equal(bookings.rows.length,1);
  ctx.waffleNeonQuery_=originalQuery;
  assert.equal(ctx.processSheetActionWithV108Receipt_(request('pg-resume-create',stayA)).result,'success');
  assert.equal(journal.length,1);
  assert.equal(bookings.rows.length,2);
}

{
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness({actualCore:true});
  ctx.cutoverLivePotentialStaysPostgres();
  const apply = request => ctx.processSheetActionWithV108Receipt_(request);
  const create = potentialRequest('create_potential','pg-new',stayA,{waitlisted:true});
  apply(create);
  assert.equal(bookings.rows[1][11],'Potential Stay');
  assert.equal(bookings.rows[1][12] || '', '');
  const edit = potentialRequest('update_potential','pg-edit',stayA,{waitlisted:false,endDate:'2026-12-04'});
  apply(edit);
  assert.equal(bookings.rows[1][4],'2026-12-04');
  assert.equal(bookings.rows[1][bookings.rows[0].indexOf('Waitlisted')],false);
  const remove = potentialRequest('delete_potential','pg-remove',stayA);
  apply(remove);
  assert.equal(bookings.getLastRow(),1);
  assert.equal(journal.length,3);
  assert.equal(ctx.verifyLivePotentialStaysPostgres().pending,0);
  assert.equal(ctx.verifyLivePotentialConfirmationsPostgres().mode,'sheets');
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
  assert.equal(ctx.rollbackLivePotentialStaysToSheets().receipt.verifiedRevisions,3);
  assert.equal(apply(create).duplicate,true);
  assert.equal(bookings.getLastRow(),1);
}

for (const action of ['create_potential','update_potential','delete_potential']) {
  const {sandbox:ctx,bookings,journal} = postgresBookingHarness({actualCore:true});
  const apply = request => ctx.processSheetActionWithV108Receipt_(request);
  if (action !== 'create_potential') apply(potentialRequest('create_potential','seed',stayA));
  ctx.cutoverLivePotentialStaysPostgres();
  const request = potentialRequest(action,'pg-interrupted',stayA,{notes:'new note'});
  const project = ctx.bookingPgProject_;
  ctx.bookingPgProject_ = () => {throw Error('interrupted');};
  assert.throws(()=>apply(request),/pending/);
  assert.equal(journal.length,1);
  ctx.bookingPgProject_ = project;
  if (action !== 'create_potential') {
    bookings.getRange(2,10).setValue('concurrent change');
    assert.throws(()=>ctx.rollbackLivePotentialStaysToSheets(),/competing record/);
    assert.throws(()=>apply(request),/paused/);
    bookings.getRange(2,10).setValue('quiet room');
  }
  assert.equal(ctx.rollbackLivePotentialStaysToSheets().receipt.recovered,1);
  assert.equal(bookings.getLastRow(),action === 'delete_potential' ? 1 : 2);
  if (action !== 'delete_potential') assert.equal(bookings.rows[1][9],'new note');
  assert.equal(apply(request).duplicate,true);
}

function activateSampleBookingGrid(h) {
  const {sandbox:ctx,ss} = h;
  const pets = ss.insertSheet('Dog_Master_Profiles');
  pets.getSheetId = () => 6;
  pets.appendRow(['Updated At','Master Key','Dog Name']);
  ctx.getDogMasterHeaders_ = () => pets.rows[0];
  const ops = ss.insertSheet('Stay_Operations');
  ops.getSheetId = () => 7;
  ops.appendRow(['Stay Key','Status']);
  ctx.bookingRecordVerifyReaders_ = () => ({});
  ctx.assignV108DogIdentity_ = (sheet,row,id) => {
    ctx.bookingRecordWrite_('bookings',sheet,row,{13:id,14:'#00001'});
    return {dogId:id,dogNumber:'#00001'};
  };
  ctx.Utilities.parseDate = (day,zone,format) => {
    assert.equal(zone,'Australia/Sydney');
    assert.equal(format,'yyyy-MM-dd');
    // Sydney advances its clocks on 4 October 2026, after midnight.
    return new Date(day+'T00:00:00'+(day <= '2026-10-04' ? '+10:00' : '+11:00'));
  };
  ctx.Utilities.formatDate = (date,zone) => {
    assert.equal(zone,'Australia/Sydney');
    const offset = date < new Date('2026-10-03T16:00:00Z') ? 10 : 11;
    return new Date(date.getTime()+offset*3600000).toISOString().slice(0,10);
  };
  ctx.normalizeDateValue_ = value => value instanceof Date ? ctx.Utilities.formatDate(value,'Australia/Sydney') : String(value || '').slice(0,10);
  ctx.cutoverLiveBookingRecordsPostgres();
  return h;
}

function meetHarness() {
  const h = postgresBookingHarness({actualCore:true});
  const ctx = h.sandbox;
  vm.runInContext(code.slice(code.indexOf('function normalizeMeetGreetEditDate_'),code.indexOf('function findBookingRow_(')),ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'apps-script','V111Features.js'),'utf8').split('var v111BaseProcessSheetAction_')[0],ctx);
  ctx.auditBookingSnapshotFromValues_ = values => ({dogName:values[1],notes:values[9]});
  ctx.cutoverLiveMeetGreetsPostgres();
  return {...h,apply:request=>ctx.processSheetActionWithV108Receipt_(request)};
}

{
  const {sandbox:ctx,ss,journal} = activateSampleBookingGrid(postgresBookingHarness());
  const pets = ss.getSheetByName('Dog_Master_Profiles');
  const store = ctx.bookingRecordsStore_();
  for (let i=0;i<30;i++) ctx.bookingRecordWrite_('pets',pets,0,['','sample-'+i,'Sample dog '+i]);
  const entries = journal.filter(row=>row.mutation_id.startsWith('grid_pets_')).map(row=>JSON.parse(row.plan));
  assert.equal(entries.filter(plan=>plan.grid).length,2);
  assert.equal(entries[24].depth,24);
  assert.equal(entries[25].grid.length,26);
  const last = entries.at(-1);
  assert.equal(last.grid,undefined);
  assert.deepEqual(last.cells,pets.rows.at(-1));
  assert.ok(JSON.stringify(last).length < JSON.stringify(pets.rows).length);
  ctx.bookingRecordWrite_('pets',pets,2,{3:'Updated pet'});
  ctx.bookingRecordWrite_('pets',pets,4,null);
  assert.equal(ctx.bookingRecordLatest_(store,'pets').pets.grid.length,30);
  ctx.bookingRecordCompare_(store,ctx.bookingRecordTables_());
  const original = journal.at(-1).plan;
  const broken = JSON.parse(original);
  broken.operation.prior = 'missing';
  journal.at(-1).plan = JSON.stringify(broken);
  assert.throws(()=>ctx.bookingRecordLatest_(store,'pets'),/incomplete/);
  journal.at(-1).plan = original;
  assert.equal(ctx.rollbackLiveBookingRecordsToSheets().mode,'sheets');
  assert.equal(pets.rows[1][2],'Updated pet');
}

const meetCreate = {action:'create',clientMutationId:'meet-new',dogName:'Coco',breed:'Poodle',
  ownerName:'Sample Kim',phone:'0000000004',requestSource:'Facebook',startDate:'2027-03-15',notes:'Meet at 14:30; bring lead'};
const meetEdit = {...meetCreate,action:'update',clientMutationId:'meet-edit',originalDogName:'Coco',
  originalStartDate:meetCreate.startDate,originalNotes:meetCreate.notes,startDate:'2027-03-16',time:'15:15'};
const meetMove = {action:'update_meet_greet_schedule',clientMutationId:'meet-drag',originalDogName:'Coco',
  originalStartDate:'2027-03-16',startDate:'2027-03-17',time:'16:45'};
const meetDelete = {action:'delete',clientMutationId:'meet-delete',originalDogName:'Coco',originalStartDate:'2027-03-17'};

{
  const h = activateSampleBookingGrid(postgresBookingHarness({actualCore:true}));
  const {sandbox:ctx,bookings,props,journal} = h;
  ctx.cutoverLiveBookingWritesPostgres();
  ctx.cutoverLivePotentialStaysPostgres();
  ctx.cutoverLivePotentialConfirmationsPostgres();
  const save = data => ctx.processSheetActionWithV108Receipt_({...data});
  const created = save(request('date-create',stayA,{startDate:'2026-10-04',endDate:'2026-10-05'}));
  assert.ok(bookings.rows[1][3] instanceof Date);
  assert.equal(bookings.rows[1][4]-bookings.rows[1][3],23*3600000);
  const originalStart = bookings.rows[1][3].getTime();
  vm.runInContext(fs.readFileSync('apps-script/OutageMirrors.js','utf8'),ctx);
  ctx.OUTAGE_MIRRORS_=[];
  ctx.STAY_OP_OUTAGE_='sample-outage';
  ctx.console.warn=()=>{};
  vm.runInContext(code.slice(code.indexOf('var INTAKE_HEADERS_'),code.indexOf('function getIntakeSubmissionReceiptsSheet_'))+
    code.slice(code.indexOf('function migrateIntakeIdentitiesForGuest_'),code.indexOf('var INTAKE_SUBMISSION_RECEIPT_HEADERS_'))+
    code.slice(code.indexOf('function intakeSubmissionTokenHash_'),code.indexOf('function findIntakeSubmissionReceiptsForToken_'))+
    code.slice(code.indexOf('function intakeRowToObject_'),code.indexOf('function findIntakeRecordByStableStayId_'))+
    code.slice(code.indexOf('function findIntakeRecordByToken_'),code.indexOf('function findIntakeRecordByStayKey_'))+
    code.slice(code.indexOf('function intakeBookingRowByStableIds_'),code.indexOf('function findIntakeBookingRow_')),ctx);
  ctx.normalizeIntakeDateValue_=ctx.normalizeDateValue_;
  const intake=h.ss.insertSheet('Dog_Intake_Records');
  intake.appendRow(ctx.INTAKE_HEADERS_);
  const linked=Array(20).fill('');
  linked[4]='sample-original-token'; linked[5]='milo|2026-10-04|2026-10-05'; linked[7]='Milo';
  linked[9]='2026-10-04'; linked[10]='2026-10-05'; linked[18]=stayA; linked[19]=created.dogId;
  intake.appendRow(linked);
  ctx.getIntakeSheet_=()=>intake;
  ctx.getLegacyIntakeSheet_=()=>h.ss.insertSheet('Legacy');

  const extend = {action:'update_boarding_dates',clientMutationId:'date-extend',stayId:stayA,
    dogId:created.dogId,startDate:'2026-10-04',endDate:'2026-11-09'};
  const project = ctx.bookingRecordProject_;
  ctx.bookingRecordProject_ = () => {throw Error('Interrupted after commit');};
  assert.throws(()=>save(extend),/pending/);
  ctx.bookingRecordProject_ = project;
  const committedCount = journal.length;
  intake.rows[1][4]='sample-replaced-token';
  ctx.outageMaintenance_();
  assert.equal(ctx.normalizeDateValue_(bookings.rows[1][4]),'2026-10-05');
  assert.ok(props.has('PALZ_BOOKING_RECORDS_STORAGE_PENDING'));
  intake.rows[1][4]='sample-original-token';
  assert.throws(()=>save({...extend,endDate:'2026-11-10'}),/retry ID/);
  const migrate=ctx.migrateIntakeIdentitiesForGuest_;
  ctx.migrateIntakeIdentitiesForGuest_=()=>{throw Error('Interrupted intake update');};
  ctx.outageMaintenance_();
  ctx.migrateIntakeIdentitiesForGuest_=migrate;
  const pendingKey='PALZ_BOOKING_RECORDS_STORAGE_RECEIPT_PENDING';
  intake.rows[1][4]='sample-replaced-token';
  ctx.outageMaintenance_();
  assert.equal(props.get(pendingKey),extend.clientMutationId);
  assert.equal(intake.rows[1][4],'sample-replaced-token');
  intake.rows[1][4]='sample-original-token';
  ctx.outageMaintenance_();
  ctx.outageMaintenance_();
  assert.equal(props.has(pendingKey),false);
  assert.equal(intake.rows[1][4],'sample-original-token');
  assert.equal(intake.rows[1][5],'milo|2026-10-04|2026-11-09');
  assert.equal(intake.rows[1][18],stayA);
  assert.equal(intake.rows[1][19],created.dogId);
  assert.equal(save(extend).duplicate,true);
  assert.equal(bookings.rows[1][3].getTime(),originalStart);
  assert.equal(ctx.normalizeDateValue_(bookings.rows[1][4]),'2026-11-09');
  assert.equal(journal.length,committedCount);
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_PENDING'),false);
  const potential = potentialRequest('create_potential','date-potential',stayB);
  save(potential);
  save(potentialRequest('confirm_potential','date-confirm',stayB,
    {originalDogName:potential.dogName,originalStartDate:potential.startDate,originalEndDate:potential.endDate,endDate:'2026-12-05'}));
  assert.equal(bookings.rows[2][11],'Confirmed Boarding');
  assert.ok(bookings.rows[2][4] instanceof Date);
  assert.equal(ctx.normalizeDateValue_(bookings.rows[2][4]),'2026-12-05');
  ctx.bookingRecordCompare_(ctx.bookingRecordsStore_(),ctx.bookingRecordTables_());
}

{
  const {sandbox:ctx,bookings,apply,props,journal} = activateSampleBookingGrid(meetHarness());
  const project = ctx.bookingRecordProject_;
  ctx.bookingRecordProject_ = (sheet,plan) => {
    project(sheet,plan);
    throw Error('Lost acknowledgement');
  };
  assert.throws(()=>apply(meetCreate),/Lost acknowledgement/);
  ctx.bookingRecordProject_ = project;
  const total = journal.length;
  assert.equal(apply(meetCreate).duplicate,true);
  assert.equal(journal.length,total);
  assert.equal(bookings.getLastRow(),2);
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_PENDING'),false);
  ctx.bookingRecordProject_ = () => {throw Error('Interrupted before projection');};
  assert.throws(()=>apply(meetEdit),/Interrupted/);
  ctx.bookingRecordProject_ = project;
  bookings.rows[1][9]='Competing edit';
  assert.throws(()=>apply(meetEdit),/competing/);
  assert.equal(bookings.rows[1][9],'Competing edit');
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_PENDING'),true);
  bookings.rows[1][9]=meetCreate.notes;
  assert.throws(()=>apply({...meetCreate,clientMutationId:'another-save'}),/Refresh before applying/);
  assert.equal(bookings.getLastRow(),2);
  assert.equal(apply(meetEdit).duplicate,true);
  assert.equal(ctx.normalizeDateValue_(bookings.rows[1][3]),meetEdit.startDate);
  assert.equal(bookings.rows[1][9],'Meet at 15:15; bring lead');
  assert.equal(ctx.verifyLiveMeetGreetsPostgres().pending,0);
  ctx.bookingRecordCompare_(ctx.bookingRecordsStore_(),ctx.bookingRecordTables_());
  const remove = {...meetDelete,originalStartDate:meetEdit.startDate};
  ctx.bookingRecordProject_ = () => {throw Error('Interrupted removal');};
  assert.throws(()=>apply(remove),/Interrupted removal/);
  ctx.bookingRecordProject_ = project;
  const finish = ctx.finishMeetPgWrite_;
  ctx.finishMeetPgWrite_ = () => {throw Error('Interrupted receipt');};
  assert.throws(()=>ctx.recoverLiveBookingRecordsPostgres(),/Interrupted receipt/);
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_RECEIPT_PENDING'),true);
  assert.throws(()=>ctx.bookingRecordWrite_('bookings',bookings,0,['','Competing']),/paused/);
  assert.equal(bookings.getLastRow(),1);
  ctx.finishMeetPgWrite_ = finish;
  assert.equal(ctx.recoverLiveBookingRecordsPostgres().recovered,true);
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_RECEIPT_PENDING'),false);
  assert.equal(bookings.getLastRow(),1);
  assert.equal(apply(remove).duplicate,true);
}

{
  const {sandbox:ctx,ss,props} = activateSampleBookingGrid(postgresBookingHarness());
  const pets = ss.getSheetByName('Dog_Master_Profiles');
  const ops = ss.getSheetByName('Stay_Operations');
  const project = ctx.bookingRecordProject_;
  ctx.bookingRecordProject_ = () => {throw Error('Interrupted');};
  assert.throws(()=>ctx.bookingRecordWrite_('pets',pets,0,['','sample-key','Milo']),/Interrupted/);
  ctx.bookingRecordProject_ = project;
  ops.appendRow(['rival','Checked In']);
  assert.throws(()=>ctx.recoverLiveBookingRecordsPostgres(),/competing/);
  assert.equal(pets.getLastRow(),1);
  ops.deleteRow(2);
  assert.equal(ctx.recoverLiveBookingRecordsPostgres().recovered,true);
  assert.equal(pets.rows[1][2],'Milo');
  assert.equal(ctx.recoverLiveBookingRecordsPostgres().recovered,false);
  const query = ctx.bookingPgQuery_;
  ctx.bookingPgQuery_ = (sql,args) => {
    if (sql.startsWith('INSERT INTO palz_booking_writes.revisions')) throw Error('Before commit');
    return query(sql,args);
  };
  assert.throws(()=>ctx.bookingRecordWrite_('operations',ops,0,['sample','Checked In']),/Before commit/);
  ctx.bookingPgQuery_ = query;
  assert.equal(ctx.recoverLiveBookingRecordsPostgres().recovered,true);
  assert.equal(ops.getLastRow(),1);
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_PENDING'),false);
  ctx.bookingRecordWrite_('operations',ops,0,['sample','Checked In']);
  assert.equal(ops.getLastRow(),2);
  const bookings = ctx.getTargetSheet_();
  assert.throws(()=>ctx.bookingRecordWrite_('bookings',bookings,0,['','Milo','','2026-02-30']),/Invalid booking date/);
  assert.equal(bookings.getLastRow(),1);
  assert.equal(props.has('PALZ_BOOKING_RECORDS_STORAGE_PENDING'),false);
}

{
  const {sandbox:ctx,bookings,journal,apply} = meetHarness();
  const saved = apply(meetCreate);
  assert.equal(saved.booking.requestSource,'Facebook');
  assert.equal(saved.booking.phone,'0000000004');
  assert.equal(apply(meetCreate).duplicate,true);
  assert.throws(()=>apply({...meetCreate,phone:'0000000005'}),/reused/);
  const edit = {...meetEdit,clientMutationId:undefined};
  const updated = apply(edit);
  assert.equal(updated.previousBooking.notes,meetCreate.notes);
  assert.equal(updated.previousBooking.stayId,saved.stayId);
  assert.equal(updated.booking.notes,'Meet at 15:15; bring lead');
  assert.equal(apply(edit).duplicate,true);
  assert.equal(updated.clientMutationId,apply(edit).clientMutationId);
  assert.equal(apply(meetMove).booking.notes,'Meet at 16:45; bring lead');
  assert.equal(bookings.rows[1][3],'2027-03-17');
  assert.equal(bookings.rows[1][4],'2027-03-17');
  apply(meetDelete);
  assert.equal(bookings.getLastRow(),1);
  assert.equal(journal.length,4);
  assert.equal(ctx.verifyLiveMeetGreetsPostgres().pending,0);
  assert.equal(ctx.verifyLivePotentialStaysPostgres().mode,'sheets');
  assert.equal(ctx.verifyLiveBookingWritesPostgres().mode,'sheets');
  assert.equal(ctx.rollbackLiveMeetGreetsToSheets().receipt.verifiedRevisions,4);
  assert.equal(apply(meetCreate).duplicate,true);
  assert.equal(bookings.getLastRow(),1);
}

for (const request of [meetCreate,meetEdit,meetMove,meetDelete]) {
  const {sandbox:ctx,bookings,apply} = meetHarness();
  const sequence = [meetCreate,meetEdit,meetMove,meetDelete];
  for (const prior of sequence.slice(0,sequence.indexOf(request))) apply(prior);
  const project = ctx.bookingPgProject_;
  ctx.bookingPgProject_ = () => {throw Error('interrupted');};
  assert.throws(()=>apply(request),/interrupted/);
  assert.throws(()=>apply({...meetCreate,clientMutationId:'rival'}),/pending/);
  ctx.bookingPgProject_ = project;
  if (request !== meetCreate) {
    const note = bookings.rows[1][9];
    bookings.getRange(2,10).setValue('concurrent edit');
    assert.throws(()=>ctx.rollbackLiveMeetGreetsToSheets(),/competing record/);
    assert.throws(()=>apply(request),/paused/);
    bookings.getRange(2,10).setValue(note);
  }
  assert.equal(ctx.rollbackLiveMeetGreetsToSheets().receipt.recovered,1);
  assert.equal(bookings.getLastRow(),request === meetDelete ? 1 : 2);
  assert.equal(apply(request).duplicate,true);
}

{
  const {bookings,apply,journal} = meetHarness();
  const row = [new Date(),'Coco','Poodle','2027-03-15','2027-03-15','Sample Kim','0000000004','','',meetCreate.notes,'','Meet & Greet'];
  bookings.appendRow(row);
  bookings.appendRow(row);
  assert.throws(()=>apply(meetEdit),/uniquely/);
  assert.equal(journal.length,0);
  bookings.deleteRow(3);
  assert.equal(apply(meetEdit).booking.startDate,'2027-03-16');
  assert.equal(bookings.getLastRow(),2);
}

{
  const {sandbox:ctx,bookings,apply} = meetHarness();
  const lock = ctx.LockService.getScriptLock();
  assert.ok(lock.tryLock());
  assert.throws(()=>apply(meetCreate),/Another booking/);
  lock.releaseLock();
  apply(meetCreate);
  bookings.getRange(2,7).setValue('0000000009');
  assert.throws(()=>ctx.rollbackLiveMeetGreetsToSheets(),/competing record/);
  assert.equal(bookings.rows[1][6],'0000000009');
  bookings.getRange(2,7).setValue(meetCreate.phone);
  assert.equal(ctx.rollbackLiveMeetGreetsToSheets().mode,'sheets');
  ctx.processSheetAction_ = data => ({result:'success',action:data.action});
  assert.equal(apply({...meetCreate,clientMutationId:'after-rollback'}).result,'success');
}

{
  const {sandbox:ctx,bookings,ss,journal} = postgresBookingHarness({actualCore:true});
  const day = '2027-03-03';
  ctx.todayPostgresToday_ = () => day;
  vm.runInContext(code.slice(code.indexOf('function normalizeMeetGreetEditDate_'),code.indexOf('function findBookingRow_(')),ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'apps-script','MeetDonePostgres.js'),'utf8'),ctx);
  const insert = ss.insertSheet;
  ss.insertSheet = function(name) {
    const sheet = insert.call(this,name);
    sheet.getSheetId = () => 15;
    return sheet;
  };
  const apply = data => ctx.processSheetActionWithV108Receipt_(data);
  const done = {action:'mark_meet_greet_done',clientMutationId:'sample-done',originalDogName:'Waffle',originalStartDate:day,stayId:stayA,originalNotes:'Meet at 10:00'};
  const sample = ['', 'Waffle','Pug',day,day,'Sample Alex','0000000001','','',done.originalNotes,'','Meet & Greet'];
  bookings.appendRow(sample);
  bookings.getRange(2,ctx.stableStayHeadersV11225_(bookings,false).stayId).setValue(stayA);
  bookings.appendRow([...sample.slice(0,1),'Bubbles',...sample.slice(2)]);
  const initial = JSON.stringify(bookings.getDataRange().getValues());
  assert.equal(ctx.readMeetDoneToday_().mode,'local');
  assert.throws(()=>apply(done),/Refresh Today/);
  ctx.cutoverLiveMeetDonePostgres();
  assert.equal(ctx.verifyLiveMeetDonePostgres().pending,0);
  assert.throws(()=>apply({...done,originalStartDate:'2027-03-04'}),/today/);
  assert.throws(()=>apply({...done,originalNotes:'Meet at 11:00'}),/changed/);
  assert.throws(()=>apply({...done,stayId:''}),/changed/);
  const lock = ctx.LockService.getScriptLock();
  assert.ok(lock.tryLock());
  assert.throws(()=>apply(done),/Another appointment/);
  lock.releaseLock();
  const result = apply(done);
  assert.equal(result.completed,true);
  assert.equal(apply(done).key,result.key);
  assert.equal(apply({...done,clientMutationId:'sample-duplicate'}).duplicate,true);
  assert.equal(journal.length,1);
  assert.deepEqual(Array.from(ctx.readMeetDoneToday_().keys),[result.key]);
  const second = {...done,stayId:'',originalDogName:'Bubbles',clientMutationId:'sample-two'};
  const project = ctx.meetDoneProject_;
  ctx.meetDoneProject_ = () => {throw Error('interrupted');};
  assert.throws(()=>apply(second),/interrupted/);
  ctx.meetDoneProject_ = project;
  assert.equal(ctx.verifyLiveMeetDonePostgres().pending,1);
  const ledger = ss.getSheetByName('Meet_Greet_Completions');
  ledger.getRange(2,2).setValue('competing edit');
  assert.throws(()=>ctx.rollbackLiveMeetDoneToSheets(),/competing row/);
  assert.throws(()=>apply(second),/paused/);
  ledger.getRange(2,2).setValue(day);
  assert.equal(ctx.rollbackLiveMeetDoneToSheets().receipt.verifiedRevisions,2);
  assert.equal(ctx.readMeetDoneToday_().mode,'sheets');
  assert.equal(ctx.readMeetDoneToday_().keys.length,2);
  assert.equal(apply(second).duplicate,true);
  assert.equal(ledger.getLastRow(),3);
  assert.equal(JSON.stringify(bookings.getDataRange().getValues()),initial);
  assert.equal(ctx.verifyLiveMeetGreetsPostgres().mode,'sheets');
  assert.equal(ctx.verifyLivePotentialStaysPostgres().mode,'sheets');
}
