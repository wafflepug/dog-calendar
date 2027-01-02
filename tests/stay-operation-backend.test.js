const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'V11217EarlyCheckout.js'), 'utf8');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.js'), 'utf8');
const stayIdentity = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'StableStayIdentity.js'), 'utf8');
const operationPg = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'StayOperationsPostgres.js'), 'utf8');
const deleteSource = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'V11198ConfirmedStayDelete.js'), 'utf8');
const coreStart = code.indexOf('function processSheetAction_(data) {');
const coreEnd = code.indexOf('var WAFFLE_SPREADSHEET_CACHE_', coreStart);
assert.ok(coreStart >= 0 && coreEnd > coreStart, 'actual core operation router is present');
const dateStart = code.indexOf('function updateV108BoardingDates_(data) {');
const dateEnd = code.indexOf('function updateV108MeetGreetSchedule_(data)', dateStart);
const guestFieldsStart = code.indexOf('var GUEST_DIRECTORY_EDIT_FIELDS_');
const guestFieldsEnd = code.indexOf('function migrateBelongingsIdentityForGuest_', guestFieldsStart);
assert.ok(dateStart >= 0 && dateEnd > dateStart, 'actual date update handler is present');
const ID_A = '00000000-0000-4000-8000-0000000000a1';
const ID_B = '00000000-0000-4000-8000-0000000000b2';
const headers = ['Timestamp','Dog Name','Breed','Start Date','End Date','Owner','Phone','Likes','Dislikes','Notes','Edit Link','Booking Type','Stay ID','Last Stay Mutation ID'];

function sheet(rows, parent, maxColumns = 30) {
  const data = rows.map(row => row.slice());
  const api = {
    rows: data,
    getParent() { return parent; }, getName() { return 'Bookings'; }, getLastRow() { return data.length; },
    getLastColumn() { return Math.max(0, ...data.map(row => row.length)); }, getMaxColumns() { return maxColumns; },
    getDataRange() { const w = this.getLastColumn(); return { getValues: () => data.map(r => Array.from({ length: w }, (_, i) => r[i] ?? '')) }; },
    getRange(r, c, nr = 1, nc = 1) {
      const cell = (rr, cc) => { while (data.length < rr) data.push([]); while (data[rr - 1].length < cc) data[rr - 1].push(''); return data[rr - 1][cc - 1] ?? ''; };
      return {
        getValues: () => Array.from({ length: nr }, (_, y) => Array.from({ length: nc }, (_, x) => cell(r + y, c + x))),
        getDisplayValues() { return this.getValues().map(row => row.map(String)); }, getValue: () => cell(r, c), getDisplayValue: () => String(cell(r, c)),
        getFormulas: () => Array.from({length:nr}, () => Array(nc).fill('')),
        setNumberFormat(format) { assert.equal(format,'@'); return this; },
        setValue(v) { cell(r, c); data[r - 1][c - 1] = v; },
        setValues(values) { values.forEach((line, y) => line.forEach((v, x) => { cell(r + y, c + x); data[r + y - 1][c + x - 1] = v; })); }
      };
    },
    appendRow(row) { data.push(row.slice()); }, deleteRow(row) { data.splice(row - 1, 1); }, insertColumnsAfter(after, count) { maxColumns += count; data.forEach(r => { for (let i = 0; i < count; i++) r.splice(after, 0, ''); }); },
    setFrozenRows() {}
  };
  return api;
}

function harness(bookings, operations) {
  const ss = { getSheetByName(name) { return name === 'Stay_Operations' ? ops : null; }, insertSheet() { return ops; } };
  const bookingSheet = sheet(bookings, ss), ops = sheet(operations, ss);
  let held = false, tries = 0;
  const sandbox = {
    console, processSheetAction_() {}, WAFFLE_V11225_RECEIPT_LOCK_HELD_: false, isReadOnlySheetAction_() { return false; }, getStayOperationsHeaders_() { return headers.slice(0, 15); },
    SpreadsheetApp: { flush() {} },
    getStayOperationsSheet_() { return ops; }, getTargetSheet_() { return bookingSheet; },
    PropertiesService: { getScriptProperties() { return { getProperty(key) { return key === 'STAY_OPERATIONS_SHEET_NAME' ? 'Stay_Operations' : null; } }; } },
    LockService: { getScriptLock() { return { tryLock() { tries++; if (held) return false; held = true; return true; }, releaseLock() { held = false; } }; } },
    Utilities: { formatDate() { return '2026-10-05'; }, getUuid() { return '00000000-0000-4000-8000-0000000000c3'; } }, Session: { getScriptTimeZone() { return 'Australia/Sydney'; } },
    normalizeDateValue_(v) { if (v instanceof Date) return v.toISOString().slice(0, 10); return String(v || '').slice(0, 10); },
    makeGuestStayKey_(name, start, end) { return [String(name).toLowerCase(), start, end].join('|'); },
    normalizeV108Identity_(v) { return String(v || '').toLowerCase().trim(); },
    v108DogIdentityAt_() { return { dogId: '' }; },
    findV108BoardingRowForUpdate_() { return 2; },
    auditBookingSnapshotFromSheetRow_(sh, row) { const r = sh.getRange(row, 1, 1, 14).getValues()[0]; return { dogName: r[1], startDate: String(r[3]), endDate: String(r[4]), bookingType: r[11], stayId: r[12] }; },
    updateStableStayRowV11225_(sh, row, changes) { Object.keys(changes).forEach(k => sh.getRange(row, Number(k)).setValue(changes[k])); },
    migrateBelongingsIdentityForGuest_() {}, migrateIntakeIdentitiesForGuest_() { return { digital: 0, legacy: 0 }; },
    syncCoreBookingFieldsToIntakeAttributes_() {}, auditObjectChangedFields_() { return []; }, auditBookingFieldLabels_() { return {}; },
    touchWaffleDataVersion_() {}, logAuditEvent_() {}, syncDogMasterProfileFromStay_() {},
    normalizeDateValue: null,
    _held(value) { held = value; }, _tries() { return tries; }, _bookings: bookingSheet, _ops: ops
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('apps-script/BookingRecordsPostgres.js','utf8'),sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'SitterPlanning.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'BookingWritesPostgres.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'RemindersPostgres.js'), 'utf8'), sandbox);
  vm.runInContext(stayIdentity, sandbox);
  vm.runInContext(code.slice(coreStart, coreEnd), sandbox);
  vm.runInContext(code.slice(code.indexOf('function recordStayReviewChange_'), code.indexOf('function logAuditEvent_')), sandbox);
  vm.runInContext(code.slice(dateStart, dateEnd), sandbox);
  vm.runInContext(code.slice(guestFieldsStart, guestFieldsEnd), sandbox);
  vm.runInContext(deleteSource, sandbox);
  vm.runInContext(source, sandbox);
  vm.runInContext(operationPg, sandbox);
  return sandbox;
}

function booking(id, owner, start = '2026-10-04', end = '2026-10-09') {
  return ['2026-10-01','Ralph','Staffy',start,end,owner,'','','','','','Confirmed Boarding',id,''];
}
const opHeaders = ['Updated At','Stay Key','Dog Name','Start Date','End Date','Status','Checked In At','Checked Out At','Operational Note','Checkout Type','Checkout Reason Code','Checkout Reason','Original End Date','Actual Checkout Date','Checkout Requested By'];
function op(id, key, status = 'expected') { return [new Date('2026-10-04T00:00:00Z'),key,'Ralph','2026-10-04','2026-10-09',status,'','','','','','','','','',id]; }

const key = 'ralph|2026-10-04|2026-10-09';
const api = harness([headers, booking(ID_A, 'Ada'), booking(ID_B, 'Lee')], [opHeaders.concat(['Stay ID','Unknown']), op(ID_A, key, 'checked_in').concat(['keep-a']), op(ID_B, key, 'checked_out').concat(['keep-b'])]);
let records = api.readStayOperations_({ stayKeys: [key], stayIds: [ID_A, ID_B] });
assert.equal(records[0].stayId, ID_A);
assert.equal(records[1].stayId, ID_B);
assert.equal(records[0].identityConflict, undefined);
assert.equal(api._ops.rows[0][15], 'Stay ID', 'read must not alter the Stay ID header');

api.setStayOperationalStatus_({ stayId: ID_A, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }, 'checked_out');
records = api.readStayOperations_({ stayIds: [ID_A] });
assert.equal(records.length, 1);
assert.equal(records[0].stayId, ID_A);
assert.equal(records[0].status, 'checked_out');
assert.equal(api._ops.rows[1][16], 'keep-a', 'unknown extra data remains intact');
assert.throws(() => api.setStayOperationalStatus_({ stayId: 'bad-id', stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }, 'checked_in'), /malformed/i);
assert.throws(() => api.setStayOperationalStatus_({ stayId: ID_A, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09', ownerName: 'Lee' }, 'checked_in'), /owner/i);
assert.throws(() => api.setStayOperationalStatus_({ stayId: '00000000-0000-4000-8000-000000000099', stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }, 'checked_in'), /does not identify/i);

const malformed = harness([headers, booking(ID_A, 'Ada')], [opHeaders.concat(['Stay ID']), op('not-a-uuid', key)]);
const renamedBooking = booking(ID_A, 'Ada');
renamedBooking[1] = 'Biscoff';
const renamedKey = 'biscoff|2026-10-04|2026-10-09';
const renamedRequest = { stayId: ID_A, stayKey: renamedKey, dogName: 'Biscoff', startDate: '2026-10-04', endDate: '2026-10-09' };
const checkedIn = op(ID_A, key, 'checked_in');
checkedIn[6] = '2026-10-04T01:00:00Z';
const renamed = harness([headers, renamedBooking], [opHeaders.concat(['Stay ID']), checkedIn]);
const renamedRecord = renamed.readStayOperations_({ stayKeys: [renamedKey] })[0];
assert.equal(renamedRecord.stayId, ID_A);
assert.equal(renamedRecord.dogName, 'Biscoff');
assert.equal(renamedRecord.status, 'checked_in');
assert.equal(renamed._ops.rows[1][1], key, 'reading the recovered operation preserves the stored history');
assert.equal(renamed.setStayOperationalStatus_(renamedRequest, 'checked_in').checkedInAt, checkedIn[6], 'a retry keeps the first arrival time');
const renamedCheckout = renamed.setStayOperationalStatus_(renamedRequest, 'checked_out');
assert.equal(renamedCheckout.checkedInAt, '2026-10-04T01:00:00Z');
assert.equal(renamed._ops.rows.length, 2, 'a later operation updates the original row');

const conflictingName = harness([headers, renamedBooking, booking(ID_B, 'Lee')], [opHeaders.concat(['Stay ID']), checkedIn]);
assert.equal(conflictingName.readStayOperations_({ stayIds: [ID_A] })[0].identityConflictReason, 'operation_name_mismatch');
assert.throws(() => conflictingName.setStayOperationalStatus_(renamedRequest, 'checked_in'), /conflicting ownership/);
assert.equal(conflictingName._ops.rows.length, 2);
const mismatchedKey = harness([headers, renamedBooking], [opHeaders.concat(['Stay ID']), op(ID_A, renamedKey)]);
assert.equal(mismatchedKey.readStayOperations_({ stayIds: [ID_A] })[0].identityConflictReason, 'operation_name_mismatch');
const duplicateOperations = harness([headers, renamedBooking], [opHeaders.concat(['Stay ID']), checkedIn, checkedIn]);
assert.throws(() => duplicateOperations.setStayOperationalStatus_(renamedRequest, 'checked_in'), /conflicting ownership/);

const edit = harness([headers, booking(ID_A, 'Ada'), booking(ID_B, 'Lee')], [opHeaders.concat(['Stay ID']), checkedIn, op(ID_B, key)]);
const editRequest = { action: 'update_guest_detail', stayId: ID_A, originalDogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' };
assert.throws(() => edit.processSheetAction_({ ...editRequest, stayId: '', fieldKey: 'dogName', value: 'Biscoff' }), /multiple confirmed bookings/i);
edit.processSheetAction_({ ...editRequest, fieldKey: 'dogName', value: 'Biscoff' });
edit.processSheetAction_({ ...editRequest, originalDogName: 'Biscoff', fieldKey: 'ownerName', value: 'Sam' });
edit.processSheetAction_({ action: 'update_boarding_dates', stayId: ID_A, startDate: '2026-10-04', endDate: '2026-10-12' });
const editedOperation = edit.readStayOperations_({ stayIds: [ID_A] })[0];
assert.equal(editedOperation.stayKey, 'biscoff|2026-10-04|2026-10-12');
assert.equal(editedOperation.checkedInAt, checkedIn[6]);
assert.equal(edit._ops.rows[1][1], editedOperation.stayKey, 'the saved operation uses the edited booking key');
assert.equal(edit._ops.rows[2][1], key, 'a separate booking keeps its own operation');
assert.equal(edit._bookings.rows[2][1], 'Ralph');

assert.equal(malformed.readStayOperations_()[0].identityConflictReason, 'invalid_stay_id');
const malformedBooking = harness([headers, booking('not-a-uuid', 'Ada')], [opHeaders, [new Date(), key, 'Ralph','2026-10-04','2026-10-09','checked_out']]);
assert.equal(malformedBooking.readStayOperations_()[0].identityConflictReason, 'invalid_stay_id');
const duplicate = harness([headers, booking(ID_A, 'Ada'), booking(ID_A, 'Lee')], [opHeaders.concat(['Stay ID']), op(ID_A, key)]);
assert.equal(duplicate.readStayOperations_()[0].identityConflictReason, 'duplicate_stay_id');
assert.equal(duplicate.readStayOperations_({ stayIds: [ID_A] })[0].identityConflictReason, 'duplicate_stay_id', 'filtered UUID reads retain relevant quarantine evidence');
const duplicateOtherType = booking(ID_A, 'Lee'); duplicateOtherType[11] = 'Potential Stay';
assert.equal(harness([headers, booking(ID_A, 'Ada'), duplicateOtherType], [opHeaders.concat(['Stay ID']), op(ID_A, key)]).readStayOperations_()[0].identityConflictReason, 'duplicate_stay_id', 'duplicate IDs on potential rows also quarantine an operation');
const ambiguous = harness([headers, booking(ID_A, 'Ada'), booking(ID_B, 'Lee')], [opHeaders, [new Date(), key, 'Ralph','2026-10-04','2026-10-09','checked_out']]);
assert.equal(ambiguous.readStayOperations_()[0].identityConflictReason, 'ambiguous_legacy_stay');
assert.throws(() => ambiguous.updateV108BoardingDates_({ stayId: ID_A, startDate: '2026-10-04', endDate: '2026-10-12' }), /ambiguous ownership/i);
assert.equal(ambiguous._bookings.rows[1][4], '2026-10-09', 'a date move cannot make ambiguous status look uniquely owned by the remaining dog');
assert.throws(() => ambiguous.deleteConfirmedStayV11198_({ stayId: ID_A, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }), /ambiguous ownership/i);
assert.equal(ambiguous._bookings.rows.length, 3);
assert.equal(ambiguous._ops.rows[0].includes('Stay ID'), false, 'failed ambiguous mutations do not assign an operation UUID');

const legacy = harness([headers, booking(ID_A, 'Ada')], [opHeaders, [new Date(), key, 'Ralph','2026-10-04','2026-10-09','checked_out','','2026-10-05T01:00:00Z','','early','owner_request','Owner requested early checkout','2026-10-09','2026-10-05','Ada']]);
legacy.updateV108BoardingDates_({ stayId: ID_A, startDate: '2026-10-06', endDate: '2026-10-12' });
records = legacy.readStayOperations_({ stayIds: [ID_A], stayKeys: ['ralph|2026-10-06|2026-10-12'] });
assert.equal(records[0].stayId, ID_A);
assert.equal(records[0].originalEndDate, '2026-10-09');
assert.equal(records[0].actualCheckoutDate, '2026-10-05');
assert.equal(records[0].isEarlyCheckout, true);
legacy.setStayOperationalStatus_({ stayId: ID_A, stayKey: 'ralph|2026-10-06|2026-10-12', dogName: 'Ralph', startDate: '2026-10-06', endDate: '2026-10-12' }, 'checked_out');
records = legacy.readStayOperations_({ stayIds: [ID_A] });
assert.equal(records[0].originalEndDate, '2026-10-09', 'standard checkout keeps prior early-checkout schedule');
assert.equal(records[0].actualCheckoutDate, '2026-10-05', 'checkout retry preserves the actual checkout date');

const dateMoveWithoutId = harness([headers, booking('', 'Ada')], [opHeaders, [new Date(), key, 'Ralph','2026-10-04','2026-10-09','checked_out','','2026-10-05T01:00:00Z','','early','owner_request','Owner requested early checkout','2026-10-09','2026-10-05','Ada']]);
dateMoveWithoutId.updateV108BoardingDates_({ dogName: 'Ralph', originalStartDate: '2026-10-04', originalEndDate: '2026-10-09', startDate: '2026-10-06', endDate: '2026-10-12' });
const generatedStayId = String(dateMoveWithoutId._bookings.getRange(2, 13).getValue());
assert.equal(generatedStayId, '00000000-0000-4000-8000-0000000000c3', 'actual date edit path assigns a Stay ID when needed');
records = dateMoveWithoutId.readStayOperations_({ stayIds: [generatedStayId], stayKeys: ['ralph|2026-10-06|2026-10-12'] });
assert.equal(records[0].stayId, generatedStayId, 'date edit binds a unique legacy operation to the assigned ID');
assert.equal(records[0].actualCheckoutDate, '2026-10-05');

const shortLegacy = harness([headers, booking(ID_A, 'Ada')], [opHeaders.slice(0, 9).concat(['Unrecognized Extra']), [new Date(), key, 'Ralph','2026-10-04','2026-10-09','checked_in','','','', 'preserve-me']]);
assert.equal(shortLegacy.readStayOperations_()[0].checkoutType, '', 'unknown extra headers do not become checkout metadata');
shortLegacy.setStayOperationalStatus_({ stayId: ID_A, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }, 'checked_out');
assert.equal(shortLegacy._ops.rows[1][9], 'preserve-me', 'appending missing fields preserves unknown columns');

const oneOperation = harness([headers, booking(ID_A, 'Ada'), booking(ID_B, 'Lee')], [opHeaders.concat(['Stay ID']), op(ID_A, key, 'checked_in')]);
oneOperation.setStayOperationalStatus_({ stayId: ID_B, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }, 'checked_out');
records = oneOperation.readStayOperations_({ stayIds: [ID_A, ID_B] });
assert.equal(records.length, 2, 'a second UUID-owned homonym can receive its own operation');
assert.equal(records.find(r => r.stayId === ID_A).status, 'checked_in');
assert.equal(records.find(r => r.stayId === ID_B).status, 'checked_out');

const lockTest = harness([headers, booking(ID_A, 'Ada')], [opHeaders]);
lockTest._held(true);
assert.throws(() => lockTest.setStayOperationalStatus_({ stayId: ID_A, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }, 'checked_in'), /another/i);
lockTest._held(false);
lockTest.WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_ = true;
const beforeTries = lockTest._tries();
lockTest.setStayOperationalStatus_({ stayId: ID_A, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' }, 'checked_in');
assert.equal(lockTest._tries(), beforeTries, 'nested core operation reuses its outer lock');
lockTest.WAFFLE_STAY_OPERATIONS_LOCK_HELD_V11226_ = false;
const routedBefore = lockTest._tries();
lockTest.processSheetAction_({ action: 'checkin_stay', stayId: ID_A, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' });
assert.equal(lockTest._tries(), routedBefore + 1, 'the actual core router acquires one lock and the writer reuses it');

const deletedLegacy = harness([headers, booking(ID_A, 'Ada')], [opHeaders, [new Date(), key, 'Ralph','2026-10-04','2026-10-09','checked_out']]);
deletedLegacy.deleteConfirmedStayV11198_({ stayId: ID_A, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09' });
assert.equal(deletedLegacy._bookings.rows.length, 1);
assert.equal(deletedLegacy.readStayOperations_({ stayIds: [ID_A] })[0].identityConflictReason, 'missing_booking', 'deletion retains the old operation owner instead of recycling its key');
const earlyRoute = harness([headers, booking(ID_A, 'Ada')], [opHeaders]);
earlyRoute.processSheetAction_({ action: 'early_checkout_stay', stayId: ID_A, stayKey: key, dogName: 'Ralph', startDate: '2026-10-04', endDate: '2026-10-09', actualCheckoutDate: '2026-10-05' });
assert.equal(earlyRoute._tries(), 1, 'the early-checkout override acquires its own lock once');
assert.equal(earlyRoute.readStayOperations_({ stayIds: [ID_A] })[0].checkoutType, 'early');
earlyRoute.waffleCacheFingerprint_ = value => value;
const variantStart = code.indexOf('function waffleReadVariant_(action, data)');
const variantEnd = code.indexOf('function waffleReadCacheKey_', variantStart);
vm.runInContext(code.slice(variantStart, variantEnd), earlyRoute);
assert.notEqual(earlyRoute.waffleReadVariant_('get_stay_operations', { stayIds: [ID_A] }), earlyRoute.waffleReadVariant_('get_stay_operations', { stayIds: [ID_B] }), 'server cache variants separate UUID-scoped operations');
assert.equal(JSON.parse(earlyRoute.waffleReadVariant_('get_guest_directory', {})).stayOperationIdentityVersion, 1, 'legacy directory caches cannot validate as current operation-schema reads');
assert.equal(JSON.parse(earlyRoute.waffleReadVariant_('get_guest_directory', {})).stayOperationRenameVersion, 1, 'directory caches invalidate pre-rename operation results');

function postgresFixture() {
  const h = harness([headers, booking(ID_A,'Ada')], [opHeaders.concat(['Stay ID','Unknown'])]);
  const records = [], acknowledgments = new Set(), props = new Map();
  const request = {stayId:ID_A,stayKey:key,dogName:'Ralph',startDate:'2026-10-04',endDate:'2026-10-09'};
  const defaults = h.PropertiesService.getScriptProperties();
  h.PropertiesService.getScriptProperties = () => ({
    getProperty: key => props.get(key) ?? defaults.getProperty(key),
    setProperty: (key,value) => props.set(key,value),
    deleteProperty: key => props.delete(key)
  });
  h._ops.getSheetId = () => 88;
  h._ops.getParent().getId = () => 'sample-workbook';
  h.Session.getEffectiveUser = h.Session.getActiveUser = () => ({getEmail:()=>'owner@example.test'});
  let epoch, calls = 0;
  h.Utilities.getUuid = () => '00000000-0000-4000-8000-000000000' + String(++calls).padStart(3,'0');
  h.bookingPgQuery_ = (sql,args) => {
    if (sql.includes('bool_and')) return [{proof:'stay-operations',allowed:'t'}];
    if (sql.startsWith('INSERT INTO palz_stay_operations.epochs')) {
      epoch = args[1];
      return [{epoch:args[0]}];
    }
    if (sql.startsWith('SELECT public.pgp_sym_decrypt(target')) return [{layout:epoch}];
    if (sql.startsWith('INSERT INTO palz_stay_operations.revisions')) {
      records.push({revision:args[1],stay_id:args[2],plan:args[3]});
      return [{revision:args[1]}];
    }
    if (sql.startsWith('INSERT INTO palz_stay_operations.projections')) {
      acknowledgments.add(args[1]);
      return [{revision:args[1]}];
    }
    if (sql.includes('LEFT JOIN palz_stay_operations.projections')) {
      return records.filter(row => (!args[1] || row.stay_id === args[1]) && !acknowledgments.has(row.revision));
    }
    throw Error('Unexpected PostgreSQL query');
  };
  h.console = {log() {}};
  assert.equal(h.cutoverLiveStayOperationsPostgres().mode,'postgres');
  return {h,records,acknowledgments,request};
}

{
  const {h,records,acknowledgments,request} = postgresFixture();
  const append = h._ops.appendRow;
  h._ops.appendRow = () => {
    assert.equal(records.length,1,'the PostgreSQL commit precedes the Sheet write');
    throw Error('Interrupted Sheet write');
  };
  assert.throws(() => h.processSheetAction_({...request,action:'checkin_stay'}),/Interrupted Sheet write/);
  assert.equal(h.verifyLiveStayOperationsPostgres().pending,1);
  h._ops.appendRow = append;
  const arrival = h.processSheetAction_({...request,action:'checkin_stay'}).record;
  assert.equal(arrival.checkedInAt,JSON.parse(records[0].plan).after[6]);
  assert.equal(records.length,1,'retry uses the committed revision');
  h._ops.rows[1][16] = 'Retain other data';
  const departure = h.processSheetAction_({...request,action:'early_checkout_stay',actualCheckoutDate:'2026-10-05'}).record;
  assert.equal(departure.checkedInAt,arrival.checkedInAt);
  assert.equal(departure.originalEndDate,'2026-10-09');
  assert.equal(departure.actualCheckoutDate,'2026-10-05');
  assert.equal(h._ops.rows[1][16],'Retain other data');
  assert.equal(h.processSheetAction_({...request,action:'checkout_stay'}).record.checkedOutAt,departure.checkedOutAt);
  assert.equal(records.length,2);
  assert.equal(acknowledgments.size,2);
  assert.equal(h.rollbackLiveStayOperationsToSheets().receipt.recovered,0);
}

{
  const {h,records,request} = postgresFixture();
  const append = h._ops.appendRow;
  h._ops.appendRow = () => {throw Error('Interrupted Sheet write');};
  assert.throws(() => h.setStayOperationalStatus_(request,'checked_in'),/Interrupted/);
  h._ops.appendRow = append;
  h._ops.rows.push(op(ID_A,key,'checked_out'));
  assert.throws(() => h.rollbackLiveStayOperationsToSheets(),/competing stay operation/);
  assert.equal(h._ops.rows[1][5],'checked_out');
  assert.equal(h.verifyLiveStayOperationsPostgres().mode,'rollback');
  assert.throws(() => h.setStayOperationalStatus_(request,'checked_in'),/paused/);
  h._ops.rows.pop();
  assert.equal(h.rollbackLiveStayOperationsToSheets().receipt.recovered,1);
  assert.equal(h._ops.rows[1][5],'checked_in');
  assert.equal(records.length,1);
}

console.log('Stay operation identity and PostgreSQL rollback tests passed');

{
  // Sheets inferred dates from text on an older, already committed check-in.
  const {h,request,records,acknowledgments} = postgresFixture();
  vm.runInContext(fs.readFileSync('apps-script/CareRecordsPostgres.js','utf8'),h);
  h._ops.getParent().getSpreadsheetTimeZone = ()=>'Australia/Sydney';
  h.Utilities.parseDate = text=>new Date(text+'T00:00:00+11:00');
  h.canonicalStayMutationPayloadV11225_ = value=>JSON.stringify(value);
  h.Utilities.formatDate = date=>new Date(date.getTime()+11*3600000).toISOString().slice(0,10);
  h.normalizeDateValue_ = value=>value instanceof Date ? h.Utilities.formatDate(value) : String(value||'').slice(0,10);
  const original = h._ops.appendRow;
  h._ops.appendRow = values=>{
    original(values);
    throw Error('Interrupted after Sheet write');
  };
  assert.throws(()=>h.processSheetAction_({...request,action:'checkin_stay'}),/Interrupted/);
  const sheet = h._ops, grid = h.bookingRecordGrid_(sheet);
  const saved = {kind:'operations',grid,operation:{type:'append',row:2,mutationId:records[0].revision}};
  const props = h.PropertiesService.getScriptProperties();
  const arrival = JSON.parse(records[0].plan).after[6];
  for (const col of [3,4]) sheet.rows[1][col]=h.Utilities.parseDate(grid[1][col]);
  sheet.rows[1][8]='Competing note';
  assert.throws(()=>h.bookingRecordProject_(sheet,saved),/competing/i);
  assert.equal(sheet.rows[1][8],'Competing note');
  assert.ok(sheet.rows[1][3] instanceof Date);
  sheet.rows[1][8]='';
  const date = sheet.rows[1][4];
  sheet.rows[1][4]=new Date(date.getTime()+86400000);
  assert.throws(()=>h.bookingRecordProject_(sheet,saved),/competing/i);
  sheet.rows[1][4]=date;
  h.bookingRecordProject_(sheet,saved);
  assert.equal(JSON.stringify(h.bookingRecordGrid_(sheet)),JSON.stringify(grid));
  h.bookingRecordLatest_=()=>({operations:saved});
  const result=h.finishCommittedStayOperation_(props,{}, {operations:sheet});
  assert.equal(result.status,'checked_in');
  assert.equal(h.finishCommittedStayOperation_(props,{}, {operations:sheet}),null);
  assert.equal(acknowledgments.size,1);
  assert.equal(records.length,1);
  assert.equal(h.processSheetAction_({...request,action:'checkin_stay'}).record.checkedInAt,arrival);
  assert.equal(records.length,1);
  // A subsequent edit stores new operation dates as actual calendar dates,
  // while retaining the original check-in timestamp.
  h._ops.appendRow=original;
  h.bookingRecordsStore_=()=>({mode:'postgres',timezone:'Australia/Sydney'});
  h.bookingRecordCheckTarget_=()=>{};
  h.bookingRecordSeedProofs_=()=>({});
  h.carePgSettings_=()=>({mode:'sheets'});
  h.bookingRecordCommit_=(store,kind,grid,operation)=>({kind,grid,operation});
  h.bookingRecordPublishProofs_=()=>{};
  h.carePgLockHeld_=true;
  h.bookingRecordWrite_('operations',sheet,2,{13:'2026-10-09',14:'2026-10-06'});
  assert.equal(h.Utilities.formatDate(sheet.rows[1][12]),'2026-10-09');
  assert.equal(h.Utilities.formatDate(sheet.rows[1][13]),'2026-10-06');
  assert.equal(h.stayOpPgCells_(sheet.rows[1])[6],arrival);
}

{
  const {h,request,records} = postgresFixture();
  const props = h.PropertiesService.getScriptProperties();
  const storage = {mode:'postgres',epoch:h.Utilities.getUuid(),bookId:'sample-workbook',
    targets:{bookings:{name:'Bookings',sheetId:1},operations:{name:'Stay_Operations',sheetId:88}}};
  h._ops.getName = ()=>'Stay_Operations';
  h._bookings.getSheetId = ()=>1;
  h._bookings.rows[0].push('Dog ID');
  h._bookings.rows[1].push(ID_B);
  vm.runInContext(fs.readFileSync('apps-script/CareRecordsPostgres.js','utf8'),h);
  h.bookingRecordTables_ = ()=>({bookings:h._bookings,operations:h._ops});
  h.todayPostgresVersions_ = ()=>'sample';
  h.Utilities.newBlob = text=>({getBytes:()=>Buffer.from(text)});
  h.canonicalStayMutationPayloadV11225_ = value=>require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');
  props.setProperty(h.BOOKING_RECORDS_KEY_,JSON.stringify(storage));
  const scope = {records:['bookings','operations'],care:[]};
  const snapshot = h.bookingRecordSnapshot_(storage,scope,true);
  const baseline = JSON.stringify([JSON.stringify(storage),null,0,0,'sample']);
  props.setProperty(h.BOOKING_RECORDS_KEY_+'_PROOF_bookings_operations',h.canonicalStayMutationPayloadV11225_([baseline,snapshot]));
  h.bookingPgQuery_ = ()=>{throw Error('Sample outage');};
  const arrival = ()=>h.processSheetAction_({...request,action:'checkin_stay'}).record;
  // Two independent clients share only the persisted backend. The second
  // client replays the same checkout after losing the first response.
  const mobile = structuredClone(request);
  const desktop = structuredClone(request);
  const departure = (device=mobile)=>h.processSheetAction_({...device,action:'checkout_stay'}).record;
  assert.equal(arrival().reconciliationPending,true);
  assert.equal(arrival().status,'checked_in');
  const result = h.bookingRecordRead_(storage,scope,()=>({result:'success'}));
  assert.equal(result.source,'sheets');
  assert.equal(result.verified,true);
  assert.equal(departure(mobile).status,'checked_out');
  assert.equal(departure(desktop).status,'checked_out');
  const verifyViews = source => {
    for (const action of ['get_today_postgres','get_guest_roster_postgres','get_calendar_postgres']) {
      const calendar = action === 'get_calendar_postgres';
      const view = h.bookingRecordRead_(storage,{records:calendar ? ['bookings'] : ['bookings','operations'],care:[]},()=>{
        const book = h.bookingRecordView_;
        const rows = book.getSheetByName('Bookings').getDataRange().getValues();
        const ops = book.getSheetByName('Stay_Operations');
        return {result:'success',booking:rows[1][12],status:ops && ops.getDataRange().getValues()[1][5]};
      },{action,roster:'active'});
      assert.equal(view.source,source);
      assert.equal(view.booking,request.stayId);
      if (!calendar) assert.equal(view.status,'checked_out');
    }
  };
  h.todayPostgresToday_ = ()=>'2026-10-04';
  const read = h.bookingRecordSnapshot_;
  h.bookingRecordSnapshot_ = (store,scope,backup) => {
    if (!backup) throw Object.assign(Error('Offline'),{backupEligible:true});
    return read(store,scope,true);
  };
  verifyViews('sheets');
  assert.equal(records.length,0);
  const state = JSON.parse(props.getProperty(h.STAY_OP_OUTAGE_));
  assert.equal(state.entries.length,2);
  assert.equal(state.entries[1].after[6],state.entries[0].after[6]);
  h._ops.rows[1][8] = 'Competing edit';
  assert.throws(departure,/backup has changed/);
  assert.equal(h._ops.rows[1][8],'Competing edit');
  h._ops.rows[1][8] = '';
  assert.throws(arrival,/already checked out/);
  const latest = {bookings:{grid:snapshot.grids.bookings,fingerprint:state.bookings},
    operations:{grid:snapshot.grids.operations,fingerprint:state.initial}};
  h.bookingRecordLatest_ = () => latest;
  h.stayOpPgEpoch_ = () => {};
  h.stayOpPgPending_ = () => [];
  h.bookingPgQuery_ = (sql,args) => {
    if (sql.startsWith('WITH inserted')) {
      latest.operations = JSON.parse(args[4]);
      records.push(...JSON.parse(args[1]));
      throw Error('Lost acknowledgment');
    }
    assert.match(sql,/JOIN palz_stay_operations.projections/);
    return records;
  };
  vm.runInContext(fs.readFileSync('apps-script/OutageMirrors.js','utf8'),h);
  h.OUTAGE_MIRRORS_=[];
  h.console={warn(){}};
  h.outageMaintenance_();
  assert.ok(props.getProperty(h.STAY_OP_OUTAGE_));
  h.outageMaintenance_();
  assert.equal(records.length,2);
  assert.equal(props.getProperty(h.STAY_OP_OUTAGE_),null);
  assert.equal(h.reconcileLiveStayOperationsOutage().pending,0);
  h.bookingRecordSnapshot_ = (store,scope) => {
    const result = read(store,scope,true);
    result.grids.bookings = latest.bookings.grid;
    if (result.grids.operations) result.grids.operations = latest.operations.grid;
    result.heads = {};
    return result;
  };
  const recoveryQuery = h.bookingPgQuery_;
  h.bookingPgQuery_ = (sql,args) => sql.includes('AS fingerprint FROM')
    ? [{kind:'bookings', mutation_id:'grid_bookings_sample', fingerprint:latest.bookings.fingerprint}]
    : recoveryQuery(sql,args);
  verifyViews('postgres');
}
