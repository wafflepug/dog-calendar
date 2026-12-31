const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.js'), 'utf8');
const sitterPlanningSource = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'SitterPlanning.js'), 'utf8');
const dogIdA = 'dog-a-0001';
const dogIdB = 'dog-b-0002';
const stayIdA = 'stay-a-0001';
const stayIdB = 'stay-b-0002';

function sheet(name, rows, parent, max = null, stats = null) {
  let maxColumns = max === null ? Math.max(20, ...rows.map(row => row.length)) : max;
  const countRead = () => { if (stats) stats[name] = (stats[name] || 0) + 1; };
  return {
    name,
    rows,
    getName() { return name; },
    getParent() { return parent; },
    getLastRow() { return rows.length; },
    getSheetId() { return name; },
    getMaxRows() { return 1000; },
    getMaxColumns() { return maxColumns; },
    insertColumnsAfter(after, count) { maxColumns += count; rows.forEach(row => { for (let i = 0; i < count; i++) row.splice(after + i, 0, ''); }); },
    appendRow(row) { rows.push(row.slice()); },
    setFrozenRows() {},
    setColumnWidth() {},
    getDataRange() { return { getValues: () => { countRead(); return rows.map(row => row.slice()); } }; },
    getRange(row, col, height = 1, width = 1) {
      return {
        getValues: () => { countRead(); return Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => rows[row + r - 1]?.[col + c - 1] ?? '')); },
        clearContent() { for (let i=0;i<width;i++) rows[row-1][col-1+i]=''; },
        setNumberFormat(format) { assert.equal(format, '@'); return this; },
        setValue(value) { if (!rows[row - 1]) rows[row - 1] = []; rows[row - 1][col - 1] = value; },
        setValues(values) { values.forEach((line, r) => line.forEach((value, c) => { if (!rows[row + r - 1]) rows[row + r - 1] = []; rows[row + r - 1][col + c - 1] = value; })); },
        setFontWeight() { return this; }, setBackground() { return this; }, setFontColor() { return this; }
      };
    }
  };
}

function isoDate(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = name => parts.find(value => value.type === name).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function fixture({ end = '2026-11-11', bookingType = 'Confirmed Boarding', records = [], extraBookings = [], audit = [] } = {}) {
  let intakeSheet = null;
  let receiptSheet = null;
  let handoverSheet = null;
  const reads = {};
  const lockStats = { depth: 0, acquired: 0, released: 0 };
  const spreadsheet = {
    getSpreadsheetTimeZone: () => { reads.timezoneLookups = (reads.timezoneLookups || 0) + 1; return 'Australia/Sydney'; },
    getSheetByName(name) {
      if (name === 'Stay_Handover_Times') return handoverSheet;
      return name === 'Audit_Log' ? auditSheet : name === 'Dog_Intake_Records' ? intakeSheet : name === 'Intake_Submission_Receipts' ? receiptSheet : null;
    },
    insertSheet(name) {
      const added = sheet(name, [], spreadsheet, null, reads);
      if (name === 'Dog_Intake_Records') intakeSheet = added;
      if (name === 'Intake_Submission_Receipts') receiptSheet = added;
      if (name === 'Stay_Handover_Times') handoverSheet = added;
      return added;
    }
  };
  const dateCell = value => new Date(`${value}T00:00:00+11:00`);
  const bookings = sheet('Bookings', [
    ['Created At', 'Dog Name', 'Breed', 'Start Date', 'End Date', 'Owner', 'Phone', 'Likes', 'Dislikes', 'Notes', 'Edit Link', 'Booking Type', 'Dog ID', 'Dog Number', 'Stay ID'],
    [new Date(), 'Cino', 'Jack Russell', dateCell('2026-11-01'), dateCell(end), 'Owner One', '0400000000', '', '', '', '', bookingType, dogIdA, '00062', stayIdA],
    ...extraBookings
  ], spreadsheet, null, reads);
  const auditSheet = sheet('Audit_Log', [['Timestamp', 'Event ID', 'Category', 'Action', 'Dog Name', 'Booking Type', 'Reference', 'Summary', 'Changed Fields', 'Before JSON', 'After JSON', 'Source', 'Actor'], ...audit], spreadsheet, null, reads);
  const properties = new Map();
  const context = {
    console,
    Date,
    JSON,
    Object,
    Array,
    String,
    Number,
    RegExp,
    isNaN,
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF-8' },
      computeDigest: (_, value) => [...crypto.createHash('sha256').update(value, 'utf8').digest()],
      base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url'),
      base64Decode: value => [...Buffer.from(value, 'base64')],
      newBlob: (bytes, contentType, name) => ({ bytes, contentType, name }),
      formatDate: (date, timezone) => isoDate(date, timezone)
    },
    LockService: { getScriptLock: () => ({ tryLock() { lockStats.depth++; lockStats.acquired++; return true; }, waitLock() {}, releaseLock() { lockStats.depth--; lockStats.released++; } }) },
    SpreadsheetApp: { flush() {} },
    Session: { getScriptTimeZone: () => 'UTC' },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) || null,
      setProperty: (key,value) => properties.set(key,value),
      deleteProperty: key => properties.delete(key),
      getProperties: () => Object.fromEntries(properties)
    }) },
    AUDIT_LOG_HEADERS_: Array(13).fill(''),
    getTargetSheet_: () => bookings,
    normalizeDateValue_: value => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10),
    makeGuestStayKey_: (name, start, until) => `${String(name || '').trim().toLowerCase()}|${start}|${until}`,
    v108DogIdentityAt_: (rows, index) => ({ dogId: String(rows[index]?.[12] || '') }),
    auditBookingSnapshotFromSheetRow_: (target, row) => {
      const value = target.rows[row - 1];
      return {
        dogName: String(value?.[1] || ''), breed: String(value?.[2] || ''),
        startDate: context.normalizeIntakeDateValue_(value?.[3]), endDate: context.normalizeIntakeDateValue_(value?.[4]),
        ownerName: String(value?.[5] || ''), phone: String(value?.[6] || ''), bookingType: String(value?.[11] || ''),
        stayId: String(value?.[14] || '')
      };
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('apps-script/BookingRecordsPostgres.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('apps-script/CareRecordsPostgres.js', 'utf8'), context);
  vm.runInContext(source, context, { filename: 'Code.js' });
  const sourceAuditBookingSnapshotFromValues = context.auditBookingSnapshotFromValues_;
  context.getTargetSheet_ = () => bookings;
  context.normalizeDateValue_ = value => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10);
  context.makeGuestStayKey_ = (name, start, until) => `${String(name || '').trim().toLowerCase()}|${start}|${until}`;
  context.v108DogIdentityAt_ = (rows, index) => ({ dogId: String(rows[index]?.[12] || '') });
  context.auditBookingSnapshotFromValues_ = value => ({
    dogName: String(value?.[1] || ''), breed: String(value?.[2] || ''),
    startDate: context.normalizeIntakeDateValue_(value?.[3]), endDate: context.normalizeIntakeDateValue_(value?.[4]),
    ownerName: String(value?.[5] || ''), phone: String(value?.[6] || ''), bookingType: String(value?.[11] || '')
  });
  context.auditBookingSnapshotFromSheetRow_ = (target, row) => {
    const value = target.rows[row - 1];
    return {
      dogName: String(value?.[1] || ''), breed: String(value?.[2] || ''),
      startDate: context.normalizeIntakeDateValue_(value?.[3]), endDate: context.normalizeIntakeDateValue_(value?.[4]),
      ownerName: String(value?.[5] || ''), phone: String(value?.[6] || ''), bookingType: String(value?.[11] || ''),
      stayId: String(value?.[14] || '')
    };
  };
  return { context, bookings, auditSheet, reads, lockStats, sourceAuditBookingSnapshotFromValues, setIntakeSheet(value) { intakeSheet = value; }, setReceiptSheet(value) { receiptSheet = value; }, get receiptSheet() { return receiptSheet; } };
}

function record({ stayKey, start = '2026-11-01', end = '2026-11-11', stayId = '', dogId = '', bookingRow = 2, dogName = 'Cino', bookingType = 'Potential Stay' } = {}) {
  return { stayKey: stayKey || `cino|${start}|${end}`, startDate: start, endDate: end, stayId, dogId, bookingRow, dogName, bookingType };
}

function movedAudit({ oldEnd = '2026-11-10', newEnd = '2026-11-11', row = 2, stayId = stayIdA, action = 'Booking Dates Moved' } = {}) {
  return [new Date(), 'event-date-move', 'Boarding', action, 'Cino', 'Confirmed Boarding', `Bookings!A${row}`, 'Cino moved dates', 'End Date',
    JSON.stringify({ dogName: 'Cino', startDate: '2026-11-01', endDate: oldEnd, stayId }),
    JSON.stringify({ dogName: 'Cino', startDate: '2026-11-01', endDate: newEnd, stayId }), 'Calendar Drag', 'Owner'];
}

test('a migrated legacy token follows a verified date extension and potential-to-confirm conversion', () => {
  const legacy = record({ end: '2026-11-10', stayKey: 'cino|2026-11-01|2026-11-11', bookingRow: 2 });
  const h = fixture({ end: '2026-11-11', bookingType: 'Confirmed Boarding', audit: [movedAudit()] });
  const resolved = h.context.resolveIntakeBookingForRecord_(h.bookings, h.bookings.getDataRange().getValues(), legacy);
  assert.equal(resolved.method, 'audited-date-change');
  assert.equal(resolved.booking.startDate, '2026-11-01');
  assert.equal(resolved.booking.endDate, '2026-11-11');
  assert.equal(resolved.booking.bookingType, 'Confirmed Boarding');
  assert.equal(resolved.booking.stayId, stayIdA);
});

test('an old-key Potential Updated audit can recover a link after the same stay is confirmed', () => {
  const legacy = record({ end: '2026-11-10', stayKey: 'cino|2026-11-01|2026-11-10', bookingRow: 2 });
  const h = fixture({ end: '2026-11-11', bookingType: 'Confirmed Boarding', audit: [movedAudit({ action: 'Potential Updated' })] });
  const resolved = h.context.resolveIntakeBookingForRecord_(h.bookings, h.bookings.getDataRange().getValues(), legacy);
  assert.equal(resolved.method, 'audited-date-change');
  assert.equal(resolved.booking.endDate, '2026-11-11');
  assert.equal(resolved.booking.bookingType, 'Confirmed Boarding');
});

test('owner prefill returns numeric lookup diagnostics and performs only the existing booking and audit reads', () => {
  const h = fixture({ end: '2026-11-11', audit: [movedAudit()] });
  const intakeRow = Array(h.context.INTAKE_HEADERS_.length).fill('');
  intakeRow[3] = 'Awaiting Owner';
  intakeRow[4] = 'owner-token-fixture';
  intakeRow[5] = 'cino|2026-11-01|2026-11-10';
  intakeRow[7] = 'Cino';
  intakeRow[9] = '2026-11-01';
  intakeRow[10] = '2026-11-10';
  intakeRow[17] = 2;
  const intakeSheet = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_, intakeRow], h.bookings.getParent(), null, h.reads);
  h.setIntakeSheet(intakeSheet);

  const result = h.context.getIntakePrefill_('owner-token-fixture');
  const diagnostics = result.diagnostics;
  assert.equal(result.booking.endDate, '2026-11-11');
  assert.equal(diagnostics.bookingSheetReadCount, 1);
  assert.equal(diagnostics.bookingResolutionCount, 1);
  assert.equal(diagnostics.auditReadCount, 1);
  assert.equal(diagnostics.auditVerificationCount, 1);
  assert.equal(diagnostics.timezoneLookupCount, 1);
  assert.equal(h.reads.Bookings, 1, 'the existing booking snapshot is read once');
  assert.equal(h.reads.Audit_Log, 1, 'the existing audit proof is read once');
  for (const value of Object.values(diagnostics)) assert.ok(Number.isFinite(value) && value >= 0);
});

test('owner prefill diagnostics report no audit verification when stable identity resolves directly', () => {
  const h = fixture();
  const intakeRow = Array(h.context.INTAKE_HEADERS_.length).fill('');
  intakeRow[3] = 'Awaiting Owner';
  intakeRow[4] = 'stable-owner-token';
  intakeRow[5] = 'cino|2026-11-01|2026-11-11';
  intakeRow[7] = 'Cino';
  intakeRow[18] = stayIdA;
  intakeRow[19] = dogIdA;
  h.setIntakeSheet(sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_, intakeRow], h.bookings.getParent(), null, h.reads));

  const result = h.context.getIntakePrefill_('stable-owner-token');
  assert.equal(result.diagnostics.bookingSheetReadCount, 1);
  assert.equal(result.diagnostics.auditReadCount, 0);
  assert.equal(result.diagnostics.auditVerificationCount, 0);
  assert.equal(h.reads.Audit_Log || 0, 0);
  assert.equal(h.reads.Bookings, 1);
});

test('preparing a replacement link reuses the uniquely audited old token and preserves owner answers', () => {
  const h = fixture({ end: '2026-11-11', audit: [movedAudit()] });
  const intakeRows = [
    ['Created At', 'Updated At', 'Submitted At', 'Status', 'Token', 'Stay Key', 'Booking Type', 'Dog Name', 'Breed', 'Start Date', 'End Date', 'Owner Name', 'Mobile', 'Intake JSON', 'PDF File ID', 'PDF URL', 'Signature File ID', 'Booking Row', 'Stay ID', 'Dog ID'],
    [new Date(), new Date(), '', 'Awaiting Owner', 'owner-token-123', 'cino|2026-11-01|2026-11-11', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000', JSON.stringify({ additionalInstructions: 'Please keep the blue harness on.' }), '', '', '', 2, '', '']
  ];
  const intake = sheet('Dog_Intake_Records', intakeRows, h.bookings.getParent());
  const existing = h.context.findIntakeRecordForBooking_(intake, h.bookings, stayIdA, dogIdA);
  assert.equal(existing.token, 'owner-token-123');
  assert.equal(existing.answers.additionalInstructions, 'Please keep the blue harness on.');
});

test('booking link lookup handles complete, partial and conflicting persisted identities safely', () => {
  const h = fixture();
  const headers = h.context.INTAKE_HEADERS_.slice();
  const saved = (stayId, dogId, name = 'Cino', end = '2026-11-11', row = 2) => [new Date(), new Date(), '', 'Awaiting Owner', `token-${stayId || 'partial'}`, `cino|2026-11-01|${end}`, 'Confirmed Boarding', name, 'Jack Russell', '2026-11-01', end, 'Owner One', '0400000000', '{}', '', '', '', row, stayId, dogId];

  let intake = sheet('Dog_Intake_Records', [headers, saved(stayIdA, dogIdA)], h.bookings.getParent());
  assert.equal(h.context.findIntakeRecordForBooking_(intake, h.bookings, stayIdA, dogIdA).dogId, dogIdA);

  intake = sheet('Dog_Intake_Records', [headers, saved(stayIdA, dogIdB)], h.bookings.getParent());
  assert.throws(() => h.context.findIntakeRecordForBooking_(intake, h.bookings, stayIdA, dogIdA), /different Dog ID/);

  intake = sheet('Dog_Intake_Records', [headers, saved(stayIdA, '')], h.bookings.getParent());
  assert.equal(h.context.findIntakeRecordForBooking_(intake, h.bookings, stayIdA, dogIdA).stayId, stayIdA);

  intake = sheet('Dog_Intake_Records', [headers, saved(stayIdA, '', 'Another Dog')], h.bookings.getParent());
  assert.equal(h.context.findIntakeRecordForBooking_(intake, h.bookings, stayIdA, dogIdA), null);
});

test('createIntakeLinkForBooking_ repairs the verified old token and keeps submitted owner answers', () => {
  const h = fixture({ end: '2026-11-11', audit: [movedAudit()] });
  const headers = h.context.INTAKE_HEADERS_.slice();
  const answers = { additionalInstructions: 'Keep the blue harness on.' };
  const old = [new Date(), new Date(), '', 'Awaiting Owner', 'cino-existing-owner-token', 'cino|2026-11-01|2026-11-10', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000', JSON.stringify(answers), '', '', '', 2, '', ''];
  const intake = sheet('Dog_Intake_Records', [headers, old], h.bookings.getParent());
  h.context.getIntakeSheet_ = () => intake;
  h.context.getHostedIntakeBaseUrl_ = () => 'https://script.google.com/macros/s/test/exec';
  h.context.makeIntakeToken_ = () => 'new-token-should-not-be-used';
  h.context.logAuditEvent_ = () => {};

  const result = h.context.createIntakeLinkForBooking_(h.bookings, h.bookings.getDataRange().getValues(), {
    dogName: 'Cino', startDate: '2026-11-01', endDate: '2026-11-11', stayId: stayIdA, dogId: dogIdA
  });
  assert.equal(result.token, 'cino-existing-owner-token');
  assert.equal(result.endDate, '2026-11-11');
  assert.equal(intake.rows[1][10], '2026-11-11');
  assert.equal(intake.rows[1][18], stayIdA);
  assert.equal(intake.rows[1][19], dogIdA);
  assert.deepEqual(JSON.parse(intake.rows[1][13]), answers);
});

test('potential intake copy enrolls the exact saved request and reuses its token', () => {
  const h = fixture({end:'2026-11-11', bookingType:'Potential Stay'});
  const intake = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_.slice()], h.bookings.getParent());
  h.context.getIntakeSheet_ = () => intake;
  h.context.getHostedIntakeBaseUrl_ = () => 'https://script.google.com/macros/s/test/exec';
  h.context.makeIntakeToken_ = () => 'potential-owner-token';
  h.context.logAuditEvent_ = () => {};
  h.bookings.rows[1][12] = '';
  h.context.findStayRowByIdV11225_ = (_, id) => id === stayIdA ? 2 : -1;
  h.context.ensureStableStayIdV11225_ = () => stayIdA;
  let assignments = 0;
  h.context.assignV108DogIdentity_ = (target, row) => {
    assignments++;
    target.rows[row - 1][12] = dogIdA;
  };
  const payload = {potentialStay:true, dogName:'Cino', startDate:'2026-11-01', endDate:'2026-11-11', stayId:stayIdA};
  const create = data => h.context.createIntakeLinkForBooking_(h.bookings, h.bookings.getDataRange().getValues(), data);
  assert.throws(() => create({...payload, endDate:'2026-11-10'}), /potential stay changed/i);
  assert.equal(assignments, 0);
  assert.equal(create(payload).token, 'potential-owner-token');
  assert.equal(create(payload).token, 'potential-owner-token');
  assert.equal(assignments, 1);
  assert.equal(intake.rows.length, 2);
  assert.equal(intake.rows[1][19], dogIdA);
});

function setupIntakeSubmissionHarness(options = {}) {
  const h = fixture({ end: '2026-11-11', bookingType: 'Confirmed Boarding' });
  const token = 'cino-migrated-owner-token';
  const intake = h.bookings.getParent().insertSheet('Dog_Intake_Records');
  intake.rows.push(h.context.INTAKE_HEADERS_.slice(), [new Date(), new Date(), '', 'Awaiting Owner', token,
    'cino|2026-11-01|2026-11-11', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000',
    JSON.stringify({ additionalInstructions: 'Blue harness.' }), '', '', '', 2, stayIdA, dogIdA]);
  h.context.getIntakeSheet_ = () => intake;
  let staging;
  const ownerBook = {
    getId:()=> 'sample-private',
    getSheetByName:name=>name==='Palz_Intake_Recovery' ? staging : null,
    insertSheet:name=>{staging=sheet(name,[],ownerBook);return staging;}
  };
  h.context.palzOwnerCareWorkbook_=()=>options.legacy ? null : ownerBook;
  const counts = { flags: 0, profiles: 0, pdf: 0, audit: 0, touch: 0, push: 0 };
  Object.assign(h.context, {
    ensureStableStayIdV11225_: () => { assert.equal(h.lockStats.depth, 0, 'stable-ID helper runs outside the submission lock'); if (options.onStable) options.onStable(); return stayIdA; },
    prepareStayOperationBookingEditV11226_(bookingSheet, stayKey, row, stayId) {
      assert.equal(h.lockStats.depth, 1, 'the old stay key is bound under the booking lock');
      assert.equal(bookingSheet.rows[row - 1][1], 'Cino', 'the stay still has its old name when bound');
      assert.equal(stayKey, 'cino|2026-11-01|2026-11-11');
      assert.equal(stayId, stayIdA);
    },
    syncStayOperationBookingDetailsV11226_(_, operation) { assert.ok(!operation); },
    ensureIntakeBelongingsFlags_() { counts.flags++; if (options.failAt === 'flags') throw new Error('injected flags interruption'); },
    saveIntakeAttributesForStay_() { counts.profiles++; if (options.failAt === 'profile') throw new Error('injected profile interruption'); },
    auditObjectChangedFields_: () => [],
    logAuditEvent_() { counts.audit++; },
    touchWaffleDataVersion_() { counts.touch++; },
    notifyPushIntakeCompleted_() { counts.push++; if (options.failAt === 'push') throw new Error('injected push interruption'); },
    buildIntakePdf_() {
      counts.pdf++;
      if (options.failAt === 'pdf') throw new Error('injected PDF interruption');
      if (options.changeDateDuringPdf) h.bookings.rows[1][4] = new Date('2026-11-12T00:00:00+11:00');
      const id = `synthetic-pdf-${counts.pdf}`;
      return { pdfFile: { getId: () => id, getUrl: () => `https://example.invalid/${id}` }, signatureFile: { getId: () => `synthetic-signature-${counts.pdf}` } };
    }
  });
  return { h, intake, token, counts, options };
}

const validSignaturePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/T5cAAAAASUVORK5CYII=';
function intakeSubmissionPayload(token, submissionId, dogName = 'Cino') {
  return {
    token, submissionId,
    answers: { signatureName: 'Owner One', termsAccepted: true, dogName, breed: 'Jack Russell', ownerName: 'Owner One', mobile: '0400000000' },
    signatureData: validSignaturePng
  };
}

test('owner photo is bound to the verified stay and replayed without another write', () => {
  const { h, token } = setupIntakeSubmissionHarness();
  const payload = { ...intakeSubmissionPayload(token, 'photo-submission-0001'), profilePhotoData: 'data:image/jpeg;base64,/9j/2Q==' };
  const calls = [];
  h.context.saveIntakeProfilePhoto_ = (...args) => calls.push(args);
  assert.throws(() => h.context.processIntakeSubmission_({ ...payload, profilePhotoData: validSignaturePng }), /valid profile photo/);
  assert.throws(() => h.context.processIntakeSubmission_({ ...payload, token: 'wrong-token' }), /invalid or has expired/);
  assert.equal(calls.length, 0);
  assert.equal(h.context.processIntakeSubmission_(payload).profilePhotoStatus, 'saved');
  assert.equal(h.context.processIntakeSubmission_(payload).profilePhotoStatus, 'saved');
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, payload.submissionId).profilePhotoStatus, 'saved');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].dogId, dogIdA);
  assert.equal(calls[0][0].stayId, stayIdA);
});

test('owner times are available on the exact stay when the intake receipt completes', () => {
  const { h, token } = setupIntakeSubmissionHarness();
  const { context, lockStats } = h;
  vm.runInContext(sitterPlanningSource, context, { filename: 'SitterPlanning.js' });
  context.Utilities.getUuid = () => {
    assert.equal(lockStats.depth, 1);
    return 'owner-time-revision';
  };
  const handovers = context.sitterHandoverSheet_(true);
  handovers.appendRow([stayIdA, dogIdA, '{"dropoffTime":"09:30","pickupTime":"16:30"}', 'sitter-time-revision']);
  handovers.appendRow([stayIdB, dogIdA, '{"dropoffTime":"10:00","pickupTime":"17:00"}', 'another-stay-revision']);
  const payload = intakeSubmissionPayload(token, 'time-submission-0001');
  Object.assign(payload.answers, { dropOffTime: '08:45', pickUpTime: '' });

  assert.equal(context.processIntakeSubmission_(payload).result, 'success');
  const { times, revision } = context.sitterHandoverRead_({ stayId: stayIdA, dogId: dogIdA });
  assert.equal(times.dropoffTime, '08:45');
  assert.equal(times.pickupTime, '16:30');
  assert.equal(revision, 'owner-time-revision');
  assert.equal(context.sitterHandoverRead_({ stayId: stayIdB, dogId: dogIdA }).times.dropoffTime, '10:00');
  context.Utilities.getUuid = () => assert.fail('A replay must not write handover times again');
  assert.equal(context.processIntakeSubmission_(payload).result, 'success');
});

test('Detailed Care fills only missing enhanced answers from the exact signed intake', () => {
  const { h, intake } = setupIntakeSubmissionHarness();
  Object.assign(intake.rows[1], {
    2: new Date(), 3: 'Complete', 14: 'signed-pdf',
    13: JSON.stringify({
      enhancedIntakeVersion: '2026-11-12', handlingTips: 'Approach slowly',
      walkingEquipment: ['Harness', 'Double lead'], preferredWalkTiming: 'Afternoons', insuranceNumber: '00AB-42'
    })
  });
  const enrich = (dogId, fields) => h.context.enrichGuestProfileFromIntake_(
    h.bookings.getParent(), h.context.PropertiesService.getScriptProperties(), { stayId: stayIdA, dogId }, fields
  );
  const fields = { handlingTips: '', preferredWalkTiming: 'Mornings' };
  assert.equal(enrich(dogIdA, fields).walkingEquipment, 'Harness, Double lead');
  assert.equal(fields.handlingTips, '', 'an explicit clear stays cleared');
  assert.equal(fields.preferredWalkTiming, 'Mornings', 'a sitter edit takes precedence');
  assert.equal(fields.insuranceNumber, '00AB-42');
  assert.deepEqual(enrich(dogIdB, {}), {});
  intake.rows[1][3] = 'Awaiting Owner';
  assert.deepEqual(enrich(dogIdA, {}), {});
});

test('An offline owner intake creates no pending receipt or PDF and the same submission can retry',()=>{
  const {h,token,counts}=setupIntakeSubmissionHarness();
  const ctx=h.context;
  const payload=intakeSubmissionPayload(token,'submission-offline-01');
  const before=JSON.stringify(h.bookings.rows);
  const original=ctx.bookingRecordsStore_;
  ctx.bookingRecordsStore_=()=>({mode:'postgres'});
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  assert.throws(()=>ctx.processIntakeSubmission_(payload),/could not start.*retry/);
  assert.equal(JSON.stringify(h.bookings.rows),before);
  assert.equal(h.receiptSheet.getLastRow(),1);
  assert.equal(counts.pdf,0);
  assert.equal(counts.profiles,0);
  ctx.bookingRecordsStore_=original;
  assert.equal(ctx.processIntakeSubmission_(payload).result,'success');
  assert.equal(ctx.processIntakeSubmission_(payload).result,'success');
  assert.equal(counts.pdf,1);
});

test('prefill and local submission resolve an already-migrated token to current confirmed dates', () => {
  const { h, intake, token, counts } = setupIntakeSubmissionHarness();
  h.context.getIntakeSheet_ = () => intake;
  const prefill = h.context.getIntakePrefill_(token);
  assert.equal(prefill.identityResolution, 'stable-identifiers');
  assert.equal(prefill.booking.startDate, '2026-11-01');
  assert.equal(prefill.booking.endDate, '2026-11-11');
  assert.equal(prefill.booking.bookingType, 'Confirmed Boarding');
  assert.equal(prefill.savedAnswers.additionalInstructions, 'Blue harness.');
  assert.equal(prefill.diagnostics.intakeSheetSetupCount, 1);
  assert.equal(prefill.diagnostics.intakeTokenLookupCount, 1);
  assert.equal(prefill.diagnostics.bookingSheetReadCount, 1);
  assert.equal(prefill.diagnostics.bookingResolutionCount, 1);
  assert.ok(prefill.diagnostics.totalServerInclusiveMs >= 0);
  assert.ok(prefill.diagnostics.intakeSheetSetupInclusiveMs >= 0);
  assert.ok(prefill.diagnostics.intakeTokenLookupInclusiveMs >= 0);
  assert.equal(h.reads.Dog_Intake_Records, 1, 'prefill reads the intake range once');
  assert.equal(h.reads.Bookings, 1, 'stable identity lookup reuses the already-loaded booking rows');
  assert.equal(h.reads.Audit_Log || 0, 0, 'stable identity resolution does not read the audit log');
  assert.equal(h.reads.timezoneLookups, 1, 'booking dates share one spreadsheet timezone lookup');

  const original = intakeSubmissionPayload(token, 'submission-id-0001');
  const first = h.context.processIntakeSubmission_(original);
  assert.equal(first.result, 'success');
  assert.equal(first.dogName, 'Cino');
  assert.equal(first.stayKey, 'cino|2026-11-01|2026-11-11');
  assert.equal(intake.rows[1][3], 'Complete');
  assert.equal(intake.rows[1][10], '2026-11-11');
  assert.equal(intake.rows[1][18], stayIdA);
  assert.equal(intake.rows[1][19], dogIdA);
  assert.deepEqual(counts, { flags: 1, profiles: 1, pdf: 1, audit: 1, touch: 1, push: 1 });

  const snapshot = JSON.stringify(h.bookings.rows);
  const replay = h.context.processIntakeSubmission_(original);
  assert.equal(replay.pdfFileId, first.pdfFileId);
  assert.equal(JSON.stringify(h.bookings.rows), snapshot);
  assert.deepEqual(counts, { flags: 1, profiles: 1, pdf: 1, audit: 1, touch: 1, push: 1 }, 'receipt replay has no side effects');
  assert.throws(() => h.context.processIntakeSubmission_(intakeSubmissionPayload(token, 'submission-id-0001', 'Changed Answers')), /different answers or signature/);

  const correction = h.context.processIntakeSubmission_(intakeSubmissionPayload(token, 'submission-id-0002', 'Cino Updated'));
  assert.equal(correction.dogName, 'Cino Updated');
  assert.equal(counts.pdf, 2);
  assert.equal(counts.push, 2);
  const afterCorrection = JSON.stringify(h.bookings.rows);
  const originalAfterCorrection = h.context.processIntakeSubmission_(original);
  assert.equal(originalAfterCorrection.dogName, 'Cino', 'an old receipt remains tied to its original signed payload');
  assert.equal(JSON.stringify(h.bookings.rows), afterCorrection);
  assert.deepEqual(counts, { flags: 2, profiles: 2, pdf: 2, audit: 2, touch: 2, push: 2 }, 'old receipt replay after correction is read-only');
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, 'submission-id-0001').state, 'complete');
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, 'submission-id-0002').state, 'complete');
  assert.equal(h.lockStats.depth, 0);
  assert.equal(h.lockStats.acquired, h.lockStats.released, 'every short script lock is released');
  const ledgerJson = JSON.stringify(h.bookings.getParent().getSheetByName('Intake_Submission_Receipts').rows);
  assert.equal(ledgerJson.includes(token), false, 'the receipt ledger stores only a token hash');
  assert.equal(ledgerJson.includes(validSignaturePng), false, 'the receipt ledger never stores the signature image');
  assert.equal(ledgerJson.includes('additionalInstructions'), false, 'the receipt ledger never stores answers');
  const receipts = h.bookings.getParent().getSheetByName('Intake_Submission_Receipts');
  receipts.appendRow(receipts.rows[1]);
  assert.throws(() => h.context.processIntakeSubmission_(original), /Duplicate intake submission receipts/);
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, 'submission-id-0001').state, 'identity-conflict');
});

test('signature PNG is fully preflighted before intake or booking writes', () => {
  const { h, token } = setupIntakeSubmissionHarness();
  const before = JSON.stringify(h.bookings.rows);
  let intakeLookups = 0;
  h.context.getIntakeSheet_ = () => { intakeLookups++; throw new Error('must not reach mutation setup'); };
  const bad = intakeSubmissionPayload(token, 'submission-id-invalid');
  bad.signatureData = 'data:image/png;base64,iVBORw0KGgo=';
  assert.throws(() => h.context.processIntakeSubmission_(bad), /could not be decoded/);
  assert.equal(intakeLookups, 0);
  assert.equal(JSON.stringify(h.bookings.rows), before);
  assert.equal(h.bookings.getParent().getSheetByName('Intake_Submission_Receipts'), null);
});

test('interrupted profile/PDF work remains pending and cannot be retried as a new intent', () => {
  const { h, token, counts } = setupIntakeSubmissionHarness({ failAt: 'pdf' });
  const payload = intakeSubmissionPayload(token, 'submission-id-pending');
  assert.throws(() => h.context.processIntakeSubmission_(payload), /injected PDF interruption/);
  assert.deepEqual(counts, { flags: 1, profiles: 1, pdf: 1, audit: 0, touch: 0, push: 0 });
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, payload.submissionId).state, 'pending');
  const beforeRetry = JSON.stringify(h.bookings.rows);
  assert.equal(h.context.processIntakeSubmission_(payload).result, 'pending');
  assert.equal(JSON.stringify(h.bookings.rows), beforeRetry);
  assert.deepEqual(counts, { flags: 1, profiles: 1, pdf: 1, audit: 0, touch: 0, push: 0 }, 'uncertain work is never automatically replayed');
  assert.throws(() => h.context.processIntakeSubmission_(intakeSubmissionPayload(token, 'submission-id-another')), /still unconfirmed/);
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, 'submission-id-another').state, 'pending-other');
});

test('a concurrent duplicate intent observes Pending and creates no second set of side effects', () => {
  const harness = setupIntakeSubmissionHarness();
  const payload = intakeSubmissionPayload(harness.token, 'submission-id-concurrent');
  let concurrentResult = null;
  harness.options.onStable = () => { concurrentResult = harness.h.context.processIntakeSubmission_(payload); };
  const result = harness.h.context.processIntakeSubmission_(payload);
  assert.equal(result.result, 'success');
  assert.equal(concurrentResult.result, 'pending');
  assert.deepEqual(harness.counts, { flags: 1, profiles: 1, pdf: 1, audit: 1, touch: 1, push: 1 });
  assert.equal(harness.h.lockStats.depth, 0);
  assert.equal(harness.h.lockStats.acquired, harness.h.lockStats.released);
});

test('failure immediately after booking mutation stays pending without replaying the booking write', () => {
  const { h, intake, token, counts } = setupIntakeSubmissionHarness({ failAt: 'flags' });
  const payload = intakeSubmissionPayload(token, 'submission-id-after-mutation');
  assert.throws(() => h.context.processIntakeSubmission_(payload), /injected flags interruption/);
  assert.equal(h.bookings.rows[1][1], 'Cino');
  assert.equal(intake.rows[1][3], 'Awaiting Owner');
  const afterMutation = JSON.stringify(h.bookings.rows);
  assert.equal(h.context.processIntakeSubmission_(payload).result, 'pending');
  assert.equal(JSON.stringify(h.bookings.rows), afterMutation);
  assert.deepEqual(counts, { flags: 1, profiles: 0, pdf: 0, audit: 0, touch: 0, push: 0 });
});

test('booking date changes during PDF work leave the receipt pending without stale canonical dates', () => {
  const { h, intake, token, counts } = setupIntakeSubmissionHarness({ changeDateDuringPdf: true });
  const payload = intakeSubmissionPayload(token, 'submission-id-date-race');
  assert.throws(() => h.context.processIntakeSubmission_(payload), /booking details changed/);
  assert.equal(intake.rows[1][3], 'Awaiting Owner', 'the canonical intake row is not committed using stale dates');
  assert.equal(intake.rows[1][10], '2026-11-10');
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, payload.submissionId).state, 'pending');
  assert.deepEqual(counts, { flags: 1, profiles: 1, pdf: 1, audit: 0, touch: 0, push: 0 });
});

test('Maintenance restores a missing intake row from the private copy without resubmission',()=>{
  const {h,token,counts,intake}=setupIntakeSubmissionHarness();
  const ctx=h.context;
  vm.runInContext(fs.readFileSync('apps-script/OutageMirrors.js','utf8'),ctx);
  ctx.OUTAGE_MIRRORS_=[];
  ctx.STAY_OP_OUTAGE_='sample-outage';
  const payload=intakeSubmissionPayload(token,'submission-auto-recovery');
  const write=ctx.carePgWrite_;
  ctx.carePgWrite_=(kind,...args)=>{
    if (kind==='intake') throw Error('Interrupted form row');
    return write(kind,...args);
  };
  assert.throws(()=>ctx.processIntakeSubmission_(payload),/Interrupted form row/);
  ctx.carePgWrite_=write;
  const staged=ctx.palzOwnerCareWorkbook_().getSheetByName('Palz_Intake_Recovery');
  const answers=staged.rows[1][1];
  const properties=ctx.PropertiesService.getScriptProperties();
  assert.ok(!JSON.stringify(properties.getProperties()).includes('Owner One'));
  assert.ok(!answers.includes(token));
  assert.ok(!answers.includes(payload.signatureData));
  staged.rows[1][1]='{}';
  ctx.outageMaintenance_();
  assert.equal(h.receiptSheet.rows[1][5],'Pending');
  staged.rows[1][1]=answers;
  const original=intake.rows[1][13];
  intake.rows[1][13]='competing changes';
  ctx.outageMaintenance_();
  assert.equal(intake.rows[1][13],'competing changes');
  assert.equal(h.receiptSheet.rows[1][5],'Pending');
  intake.rows[1][13]=original;
  ctx.outageMaintenance_();
  ctx.outageMaintenance_();
  assert.equal(intake.rows[1][3],'Complete');
  assert.equal(intake.rows[1][13],answers);
  assert.equal(intake.rows[1][18],stayIdA);
  assert.equal(intake.rows[1][19],dogIdA);
  assert.equal(h.receiptSheet.rows[1][5],'Complete');
  assert.equal(h.receiptSheet.rows[1][11],intake.rows[1][14]);
  assert.equal(h.receiptSheet.rows[1][13],intake.rows[1][16]);
  assert.equal(counts.pdf,1);
  assert.equal(h.receiptSheet.rows.length,2);
  assert.deepEqual(staged.rows[1],['','']);
  assert.equal(Object.keys(properties.getProperties()).filter(key=>key.startsWith('intake_recovery_')).length,0);
});

test('An older checkpoint can still finish on an identical signed retry',()=>{
  const {h,token,counts,intake}=setupIntakeSubmissionHarness({legacy:true});
  const ctx=h.context;
  const payload=intakeSubmissionPayload(token,'submission-id-form-retry');
  const write=ctx.carePgWrite_;
  ctx.carePgWrite_=(kind,...args)=>{
    if (kind==='intake') throw Error('Interrupted form row');
    return write(kind,...args);
  };
  assert.throws(()=>ctx.processIntakeSubmission_(payload),/Interrupted form row/);
  ctx.carePgWrite_=write;
  ctx.recoverPendingMedia_();
  assert.equal(h.receiptSheet.rows[1][5],'Pending');
  assert.throws(()=>ctx.processIntakeSubmission_({...payload,answers:{...payload.answers,breed:'Other'}}),/different answers/);
  assert.equal(ctx.processIntakeSubmission_(payload).result,'success');
  assert.equal(intake.rows[1][3],'Complete');
  assert.equal(intake.rows[1][18],stayIdA);
  assert.equal(intake.rows[1][19],dogIdA);
  assert.equal(counts.pdf,1);
  assert.equal(h.receiptSheet.rows.length,2);
});

test('Maintenance completes a signed intake once after a lost receipt write and rejects mismatched identity',()=>{
  const {h,token,counts,intake}=setupIntakeSubmissionHarness();
  const ctx=h.context;
  const payload=intakeSubmissionPayload(token,'submission-id-recover');
  const write=ctx.writeIntakeSubmissionReceipt_;
  ctx.writeIntakeSubmissionReceipt_=(sheet,receipt)=>{
    if (receipt.state==='Complete') throw Error('Interrupted receipt');
    return write(sheet,receipt);
  };
  assert.throws(()=>ctx.processIntakeSubmission_(payload),/Interrupted receipt/);
  ctx.writeIntakeSubmissionReceipt_=write;
  assert.equal(intake.rows[1][3],'Complete');
  const signed=intake.rows[1].slice();
  for (const column of [12,14]) {
    const prior=h.bookings.rows[1][column];
    h.bookings.rows[1][column]='wrong-id';
    ctx.recoverPendingMedia_();
    assert.equal(h.receiptSheet.rows[1][5],'Pending');
    h.bookings.rows[1][column]=prior;
  }
  intake.rows[1][14]='wrong-file';
  ctx.recoverPendingMedia_();
  assert.equal(h.receiptSheet.rows[1][5],'Pending');
  intake.rows[1]=signed;
  ctx.recoverPendingMedia_();
  ctx.recoverPendingMedia_();
  assert.equal(ctx.getIntakeSubmissionStatusForHtml(token,payload.submissionId).state,'complete');
  assert.equal(ctx.processIntakeSubmission_(payload).result,'success');
  assert.equal(counts.pdf,1);
  assert.equal(h.receiptSheet.rows.length,2);
  assert.equal(h.receiptSheet.rows[1][11],signed[14]);
  assert.equal(h.receiptSheet.rows[1][13],signed[16]);
});

test('lost response after receipt commit replays complete without repeating push or document work', () => {
  const { h, token, counts } = setupIntakeSubmissionHarness({ failAt: 'push' });
  const payload = intakeSubmissionPayload(token, 'submission-id-push');
  assert.throws(() => h.context.processIntakeSubmission_(payload), /injected push interruption/);
  assert.deepEqual(counts, { flags: 1, profiles: 1, pdf: 1, audit: 1, touch: 1, push: 1 });
  assert.equal(h.context.getIntakeSubmissionStatusForHtml(token, payload.submissionId).state, 'complete');
  assert.equal(h.context.processIntakeSubmission_(payload).result, 'success');
  assert.deepEqual(counts, { flags: 1, profiles: 1, pdf: 1, audit: 1, touch: 1, push: 1 }, 'complete replay does not send a duplicate push or PDF');
});

test('submission status fails closed when a Complete receipt lacks its saved file references', () => {
  const harness = setupIntakeSubmissionHarness();
  const payload = intakeSubmissionPayload(harness.token, 'submission-id-corrupt-receipt');
  harness.h.context.processIntakeSubmission_(payload);
  const ledger = harness.h.bookings.getParent().getSheetByName('Intake_Submission_Receipts');
  ledger.rows[1][13] = '';
  assert.equal(harness.h.context.getIntakeSubmissionStatusForHtml(harness.token, payload.submissionId).state, 'identity-conflict');
  assert.throws(() => harness.h.context.processIntakeSubmission_(payload), /unknown state/);
  ledger.rows[1][13] = 'synthetic-signature-1';
  ledger.rows[1][14] = '';
  assert.equal(harness.h.context.getIntakeSubmissionStatusForHtml(harness.token, payload.submissionId).state, 'identity-conflict');
  assert.deepEqual(harness.counts, { flags: 1, profiles: 1, pdf: 1, audit: 1, touch: 1, push: 1 });
});

test('request-local date formatting matches the existing booking snapshot for Date and string cells', () => {
  const h = fixture();
  h.context.auditBookingSnapshotFromValues_ = h.sourceAuditBookingSnapshotFromValues;
  const rows = h.bookings.rows.map(row => row.slice());
  const resolutionContext = { mainSheet: h.bookings };
  const legacyDateSnapshot = h.context.intakeBookingSnapshotFromValues_(rows, 1);
  const requestDateSnapshot = h.context.intakeBookingSnapshotFromValues_(rows, 1, resolutionContext);
  assert.deepEqual(JSON.parse(JSON.stringify(requestDateSnapshot)), JSON.parse(JSON.stringify(legacyDateSnapshot)));
  assert.equal(h.reads.timezoneLookups, 3, 'two existing Date normalizations and one request-local lookup produce the same values');

  rows[1][3] = '2026-11-01';
  rows[1][4] = '2026-11-11';
  const legacyStringSnapshot = h.context.intakeBookingSnapshotFromValues_(rows, 1);
  const requestStringSnapshot = h.context.intakeBookingSnapshotFromValues_(rows, 1, { mainSheet: h.bookings });
  assert.deepEqual(JSON.parse(JSON.stringify(requestStringSnapshot)), JSON.parse(JSON.stringify(legacyStringSnapshot)));
  assert.equal(h.reads.timezoneLookups, 3, 'ISO string dates do not request spreadsheet timezone data');
});

test('consecutive prefill requests reload booking rows and observe later date changes', () => {
  const h = fixture();
  const token = 'cino-request-local-owner-token';
  const intake = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_.slice(), [new Date(), new Date(), '', 'Awaiting Owner', token,
    'cino|2026-11-01|2026-11-11', 'Confirmed Boarding', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-11', 'Owner One', '0400000000',
    '{}', '', '', '', 2, stayIdA, dogIdA]], h.bookings.getParent(), null, h.reads);
  h.context.getIntakeSheet_ = () => intake;

  assert.equal(h.context.getIntakePrefill_(token).booking.endDate, '2026-11-11');
  h.bookings.rows[1][4] = new Date('2026-11-12T00:00:00+11:00');
  assert.equal(h.context.getIntakePrefill_(token).booking.endDate, '2026-11-12');
  assert.equal(h.reads.Bookings, 2, 'each prefill uses its own booking-row snapshot');
  assert.equal(h.reads.Dog_Intake_Records, 2, 'each prefill reads the saved token afresh');
  assert.equal(h.reads.Audit_Log || 0, 0, 'stable identity remains on the audit-free path');
  assert.equal(h.reads.timezoneLookups, 2, 'each request owns its timezone lookup');
});

test('legacy date-change prefill reads audit evidence once and reuses the matched proof', () => {
  const h = fixture({ end: '2026-11-11', audit: [movedAudit()] });
  const token = 'cino-legacy-owner-token';
  const intake = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_.slice(), [new Date(), new Date(), '', 'Awaiting Owner', token,
    'cino|2026-11-01|2026-11-10', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000',
    JSON.stringify({ additionalInstructions: 'Blue harness.' }), '', '', '', 2, '', '']], h.bookings.getParent(), null, h.reads);
  h.context.getIntakeSheet_ = () => intake;

  const prefill = h.context.getIntakePrefill_(token);
  assert.equal(prefill.identityResolution, 'audited-date-change');
  assert.equal(prefill.booking.endDate, '2026-11-11');
  assert.equal(prefill.savedAnswers.additionalInstructions, 'Blue harness.');
  assert.equal(h.reads.Dog_Intake_Records, 1, 'token lookup uses one intake range read');
  assert.equal(h.reads.Bookings, 1, 'legacy resolution uses one booking range read');
  assert.equal(h.reads.Audit_Log, 1, 'date migration proof loads audit evidence once');
  assert.equal(h.reads.timezoneLookups, 1, 'repeated booking snapshots reuse the spreadsheet timezone');
});

test('legacy prefill rejects missing and duplicate migration evidence while loading audit data once', () => {
  const token = 'cino-legacy-owner-token';
  const makeLegacyPrefill = audit => {
    const h = fixture({ end: '2026-11-11', audit });
    const intake = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_.slice(), [new Date(), new Date(), '', 'Awaiting Owner', token,
      'cino|2026-11-01|2026-11-11', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000',
      '{}', '', '', '', 2, '', '']], h.bookings.getParent(), null, h.reads);
    h.context.getIntakeSheet_ = () => intake;
    return h;
  };

  const missing = makeLegacyPrefill([]);
  assert.throws(() => missing.context.getIntakePrefill_(token), /outdated/);
  assert.equal(missing.reads.Audit_Log || 0, 0, 'an empty audit sheet needs no range read');

  const collision = makeLegacyPrefill([movedAudit(), movedAudit()]);
  assert.throws(() => collision.context.getIntakePrefill_(token), /outdated|could refer/);
  assert.equal(collision.reads.Audit_Log, 1, 'duplicate audit evidence is rejected from one audit read');
});

test('legacy prefill keeps same-name different-dog ambiguity fail-closed', () => {
  const duplicateDog = [new Date(), 'Cino', 'Jack Russell', new Date('2026-11-01T00:00:00+11:00'), new Date('2026-11-10T00:00:00+11:00'), 'Owner Two', '0411111111', '', '', '', '', 'Potential Stay', dogIdB, '00063', stayIdB];
  const h = fixture({ end: '2026-11-11', extraBookings: [duplicateDog], audit: [movedAudit()] });
  const token = 'cino-ambiguous-owner-token';
  const intake = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_.slice(), [new Date(), new Date(), '', 'Awaiting Owner', token,
    'cino|2026-11-01|2026-11-10', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000',
    '{}', '', '', '', 2, '', '']], h.bookings.getParent(), null, h.reads);
  h.context.getIntakeSheet_ = () => intake;

  assert.throws(() => h.context.getIntakePrefill_(token), /could refer to more than one booking/);
  assert.equal(h.reads.Bookings, 1, 'ambiguous legacy prefill still reads booking rows once');
  assert.equal(h.reads.Audit_Log, 1, 'ambiguous legacy prefill still loads audit evidence once');
});

test('date migration updates only a uniquely proven intake record and keeps the form answers', () => {
  const h = fixture({ end: '2026-11-11' });
  const intakeRows = [
    Array(20).fill('header'),
    [new Date(), new Date(), '', 'Awaiting Owner', 'owner-token-123', 'cino|2026-11-01|2026-11-10', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000', JSON.stringify({ additionalInstructions: 'Blue harness.' }), '', '', '', 2, '', '']
  ];
  const intake = sheet('Dog_Intake_Records', intakeRows, h.bookings.getParent());
  h.context.getIntakeSheet_ = () => intake;
  const oldRows = h.bookings.getDataRange().getValues();
  oldRows[1][4] = new Date('2026-11-10T00:00:00+11:00');
  const before = { dogName: 'Cino', startDate: '2026-11-01', endDate: '2026-11-10', stayId: stayIdA, bookingType: 'Potential Stay' };
  const after = { dogName: 'Cino', startDate: '2026-11-01', endDate: '2026-11-11', stayId: stayIdA, bookingType: 'Confirmed Boarding' };
  const result = h.context.migrateIntakeIdentitiesForGuest_('cino|2026-11-01|2026-11-10', 'cino|2026-11-01|2026-11-11', 'Cino', {
    mainSheet: h.bookings, sourceRows: oldRows, row: 2, before, after, dogId: dogIdA
  });
  assert.equal(result.digital, 1);
  assert.equal(intakeRows[1][4], 'owner-token-123');
  assert.equal(intakeRows[1][10], '2026-11-11');
  assert.equal(intakeRows[1][6], 'Confirmed Boarding');
  assert.equal(intakeRows[1][18], stayIdA);
  assert.equal(intakeRows[1][19], dogIdA);
  assert.equal(JSON.parse(intakeRows[1][13]).additionalInstructions, 'Blue harness.');
});

test('ambiguous source bookings do not migrate an old intake record', () => {
  const duplicate = [new Date(), 'Cino', 'Jack Russell', new Date('2026-11-01T00:00:00+11:00'), new Date('2026-11-10T00:00:00+11:00'), 'Owner Two', '0411111111', '', '', '', '', 'Potential Stay', dogIdB, '00063', stayIdB];
  const h = fixture({ end: '2026-11-11', extraBookings: [duplicate] });
  const intakeRows = [Array(20).fill('header'), [new Date(), new Date(), '', 'Awaiting Owner', 'token', 'cino|2026-11-01|2026-11-10', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One', '0400000000', '{}', '', '', '', 2, '', '']];
  const intake = sheet('Dog_Intake_Records', intakeRows, h.bookings.getParent());
  h.context.getIntakeSheet_ = () => intake;
  const oldRows = h.bookings.getDataRange().getValues();
  oldRows[1][4] = new Date('2026-11-10T00:00:00+11:00');
  const before = { dogName: 'Cino', startDate: '2026-11-01', endDate: '2026-11-10', stayId: stayIdA, bookingType: 'Potential Stay' };
  const after = { dogName: 'Cino', startDate: '2026-11-01', endDate: '2026-11-11', stayId: stayIdA, bookingType: 'Confirmed Boarding' };
  const result = h.context.migrateIntakeIdentitiesForGuest_('cino|2026-11-01|2026-11-10', 'cino|2026-11-01|2026-11-11', 'Cino', {
    mainSheet: h.bookings, sourceRows: oldRows, row: 2, before, after, dogId: dogIdA
  });
  assert.equal(result.digital, 0);
  assert.equal(intakeRows[1][5], 'cino|2026-11-01|2026-11-10');
  assert.equal(intakeRows[1][10], '2026-11-10');
});

test('adding the identity columns extends an existing 18-column intake sheet without changing its records', () => {
  const h = fixture();
  const oldHeaders = h.context.INTAKE_HEADERS_.slice(0, 18);
  const existingRow = [new Date(), new Date(), '', 'Awaiting Owner', 'old-token', 'cino|2026-11-01|2026-11-11', 'Potential Stay', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-11', 'Owner One', '0400000000', JSON.stringify({ additionalInstructions: 'Preserve this.' }), '', '', '', 2];
  const intake = sheet('Dog_Intake_Records', [oldHeaders, existingRow], h.bookings.getParent(), 18);
  h.setIntakeSheet(intake);
  const expected = existingRow.slice();
  const loaded = h.context.getIntakeSheet_();
  assert.equal(loaded.getMaxColumns(), 20);
  assert.equal(Array.from(intake.rows[0].slice(18, 20)).join('|'), 'Stay ID|Dog ID');
  assert.deepEqual(Array.from(intake.rows[1].slice(0, 18)), expected);
});

test('stable identity resolves the current Sydney booking dates even when the script timezone is UTC', () => {
  const h = fixture({ end: '2026-11-11' });
  const request = { dogName: 'Cino', startDate: '2026-11-01', endDate: '2026-11-11', stayId: stayIdA, dogId: dogIdA };
  assert.equal(h.context.normalizeIntakeDateValue_(h.bookings.rows[1][3]), '2026-11-01');
  assert.equal(h.context.findIntakeBookingRow_(h.bookings.getDataRange().getValues(), request.dogName, request.startDate, request.endDate, request), 2);
});

test('the same-name same-date duplicate fails closed without IDs and stable IDs isolate each dog', () => {
  const second = [new Date(), 'Cino', 'Jack Russell', new Date('2026-11-01T00:00:00+11:00'), new Date('2026-11-11T00:00:00+11:00'), 'Owner Two', '0411111111', '', '', '', '', 'Potential Stay', dogIdB, '00063', stayIdB];
  const h = fixture({ extraBookings: [second] });
  assert.throws(() => h.context.findIntakeBookingRow_(h.bookings.getDataRange().getValues(), 'Cino', '2026-11-01', '2026-11-11'), /Several bookings match/);
  assert.equal(h.context.findIntakeBookingRow_(h.bookings.getDataRange().getValues(), 'Cino', '2026-11-01', '2026-11-11', { stayId: stayIdB, dogId: dogIdB }), 3);
  assert.throws(() => h.context.intakeBookingRowByStableIds_(h.bookings, stayIdA, dogIdB), /same booking/);
});

test('stale dates without matching audit evidence and duplicate current keys are rejected', () => {
  const old = record({ end: '2026-11-10', stayKey: 'cino|2026-11-01|2026-11-11' });
  const h = fixture({ end: '2026-11-11' });
  assert.throws(() => h.context.resolveIntakeBookingForRecord_(h.bookings, h.bookings.getDataRange().getValues(), old), /outdated/);
  const second = [new Date(), 'Cino', 'Jack Russell', new Date('2026-11-01T00:00:00+11:00'), new Date('2026-11-11T00:00:00+11:00'), 'Owner Two', '0411111111', '', '', '', '', 'Potential Stay', dogIdB, '00063', stayIdB];
  const ambiguous = fixture({ extraBookings: [second] });
  const current = record({ stayKey: 'cino|2026-11-01|2026-11-11' });
  assert.throws(() => ambiguous.context.resolveIntakeBookingForRecord_(ambiguous.bookings, ambiguous.bookings.getDataRange().getValues(), current), /more than one current booking/);
  const duplicateAudit = fixture({ end: '2026-11-11', audit: [movedAudit(), movedAudit()] });
  assert.throws(() => duplicateAudit.context.resolveIntakeBookingForRecord_(duplicateAudit.bookings, duplicateAudit.bookings.getDataRange().getValues(), old), /outdated|could refer/);
  assert.throws(() => h.context.resolveIntakeBookingForRecord_(h.bookings, h.bookings.getDataRange().getValues(), { ...record(), stayId: stayIdA }), /missing part/);
});

test('owner form drafts cannot restore stale booking identity or date fields', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Intake.html'), 'utf8');
  assert.match(html, /function isBookingIdentityField\(name\)\{return name==="bookingPeriod"\|\|name==="dogName"\|\|name==="declarationDogName"\}/);
  assert.match(html, /function isIntakeDraftExcludedField\(name\)\{return name==="termsAccepted"\|\|name==="accuracyConfirmed"\|\|name==="signatureName"\|\|name==="declarationDate"\|\|isBookingIdentityField\(name\)\}/);
  assert.match(html, /applyAnswers\(saved,true\)/);
  assert.match(html, /restorable=Object\.entries\(draft\.fields\)\.filter\(\(\[name\]\)=>!isIntakeDraftExcludedField\(name\)/);
  assert.match(html, /restorable\.forEach\(\(\[name,value\]\)=>setGroup\(name,value\)\)/);
  assert.match(html, /if\(isIntakeDraftExcludedField\(el\.name\)\)continue/);
  assert.match(html, /if\(preserveBookingIdentity&&isIntakeDraftExcludedField\(k\)\)return/);
});

test('Palz Stay intake requires each current owner answer and accepts explicit not-applicable text', () => {
  const h = fixture();
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'StableStayIdentity.js'), 'utf8'), h.context);
  const answers = Object.fromEntries(h.context.PALZ_REQUIRED_INTAKE_FIELDS_.map(key => [key, 'Not applicable']));
  Object.assign(answers, {
    enhancedIntakeVersion: '2026-11-12', accuracyConfirmed: true, intakeAdditionalRemarks: 'None',
    ownerEmail: 'owner@example.com', declarationDate: '2026-11-12',
    preferredContactMethod: ['Message'], walkingEquipment: 'None'
  });
  assert.doesNotThrow(() => h.context.assertPalzIntakeAnswers_(answers));
  assert.doesNotThrow(() => h.context.assertPalzIntakeAnswers_({ ...answers, insuranceNumber: '00AB-42' }));
  assert.throws(() => h.context.assertPalzIntakeAnswers_({ ...answers, insuranceNumber: ['00AB-42'] }), /Enter an insurance number/);
  assert.doesNotThrow(() => h.context.assertPalzIntakeAnswers_({ ...answers, dropOffTime: '', pickUpTime: '17:00' }));
  assert.throws(() => h.context.assertPalzIntakeAnswers_({ ...answers, dropOffTime: '25:00' }), /Enter valid drop-off and pick-up times/);
  for (const key of ['ownerEmail', 'emergencyPhone', 'medicationInstructions', 'preferredContactMethod', 'intakeAdditionalRemarks']) {
    const incomplete = { ...answers };
    delete incomplete[key];
    assert.throws(() => h.context.assertPalzIntakeAnswers_(incomplete), /Complete all intake fields/);
  }
  assert.throws(() => h.context.assertPalzIntakeAnswers_({ ...answers, accuracyConfirmed: false }), /confirm the declaration/);
});

test('returning intake reuses prior answers only for the verified dog and same owner', () => {
  const priorBooking = [new Date(), 'Cino', 'Jack Russell', '2026-01-01', '2026-01-02', 'Owner One', '0400000000', '', '', '', '', 'Boarding', dogIdA, '00062', stayIdB];
  const h = fixture({ extraBookings:[priorBooking] });
  const prior = Array(h.context.INTAKE_HEADERS_.length).fill('');
  Object.assign(prior, {2:'2026-01-01T02:00:00Z', 3:'Complete', 9:'2026-01-01', 10:'2026-01-02', 11:'Owner One', 12:'+61400000000',
    13:JSON.stringify({feedingTimes:'6 pm', pickupTime:'18:00', pickUpTime:'18:00', signatureName:'Owner One', termsAccepted:true, intakeAdditionalRemarks:'Use the blue bowl'}),
    14:'pdf-id', 16:'signature-id', 18:stayIdB, 19:dogIdA});
  const current = {...record({stayId:stayIdA,dogId:dogIdA}),status:'Awaiting Owner',answers:{}};
  const bookingRows = h.bookings.getDataRange().getValues();
  const resolved = h.context.resolveIntakeBookingForRecord_(h.bookings, bookingRows, current);
  const review = h.context.returningIntakeAnswers_([prior],current,bookingRows,resolved,h.bookings);
  assert.equal(review.answers.feedingTimes, '6 pm');
  assert.equal(review.answers.additionalInstructions, 'Use the blue bowl');
  assert.equal(review.answers.pickUpTime, undefined);
  assert.equal(review.answers.signatureName, undefined);
  assert.equal(review.answers.termsAccepted, undefined);
  assert.equal(h.context.returningIntakeAnswers_([prior],current,bookingRows,{...resolved,booking:{...resolved.booking,phone:'0411111111'}},h.bookings),null);
  assert.equal(h.context.returningIntakeAnswers_([prior],current,bookingRows,{...resolved,booking:{...resolved.booking,ownerName:'New Owner'}},h.bookings),null);
  assert.equal(h.context.returningIntakeAnswers_([prior,prior],current,bookingRows,resolved,h.bookings),null);
});

test('an October form on a reused row cannot supply the link or PDF for a new December pet', () => {
  const h = fixture();
  h.bookings.rows[1][3] = '2026-12-25';
  h.bookings.rows[1][4] = '2027-01-08';
  h.bookings.rows.push([
    '2026-10-01', 'Rocco fixture', 'Poodle', '2026-10-20', '2026-10-30', 'Previous owner',
    '0400000009', '', '', '', '', 'Boarding', dogIdB, '00053', stayIdB
  ]);
  h.context.stableStayIdAtV11225_ = (rows, index) => rows[index][14];
  const december = 'cino|2026-12-25|2027-01-08';
  const october = 'rocco fixture|2026-10-20|2026-10-30';
  const old = [new Date(), new Date(), new Date(), 'Complete', 'old-token', december, 'Boarding',
    'Rocco fixture', 'Poodle', '2026-10-20', '2026-10-30', 'Previous owner', '0400000009',
    '{}', 'october-pdf-id', 'https://example.test/october.pdf', 'signature-id', 2, stayIdB, dogIdB];
  const newForm = [new Date(), new Date(), '', 'Awaiting Owner', 'new-token', december, 'Boarding',
    'Cino', 'Jack Russell', '2026-12-25', '2027-01-08', 'Owner One', '0400000000',
    '{}', '', '', '', 2, stayIdA, dogIdA];
  const intake = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_, old], h.bookings.getParent());
  h.setIntakeSheet(intake);
  assert.equal(h.context.getIntakeStatusRecords_([december], []).length, 0);
  intake.appendRow(newForm);
  const restored = h.context.getIntakeStatusRecords_([december, october], []);
  const current = restored.find(item => item.stayKey === december);
  const prior = restored.find(item => item.stayKey === october);
  assert.equal(current.token, 'new-token');
  assert.equal(current.status, 'Awaiting Owner');
  assert.equal(current.dogId, dogIdA);
  assert.equal(current.pdfUrl, '');
  assert.equal(prior.token, 'old-token');
  assert.equal(prior.status, 'Complete');
  assert.equal(prior.dogId, dogIdB);
  assert.equal(prior.pdfUrl, 'https://example.test/october.pdf');
});

test('the profile rejects an old cached intake that has the new key but lacks the exact booking evidence', () => {
  const browser = fs.readFileSync(path.join(__dirname, '..', 'waffle-app.js'), 'utf8');
  const start = browser.indexOf('    function directoryIntakeMatchesCard(');
  const end = browser.indexOf('    window.WAFFLE_CARE_LINKS', start);
  assert(start >= 0 && end > start);
  const card = {
    dataset: {directoryStayKey:'novel pet|2026-12-25|2027-01-08', directoryStayId:stayIdA,
      directoryDogId:dogIdA, directoryDogName:'Novel Pet', directoryStartDate:'2026-12-25', directoryEndDate:'2027-01-08'},
    matches: () => true
  };
  const stayKey = card.dataset.directoryStayKey;
  const cached = { stayKey, dogName:'October Pet', token:'old-token', status:'Complete' };
  const context = vm.createContext({ card, directoryIntakeStatusCache:{["id:"+stayIdA]:cached},
    document:{querySelectorAll:() => [card]}, buildExternalIntakeLink: token => 'form:' + token });
  vm.runInContext(browser.slice(start, end), context);
  assert.equal(context.getCurrentDirectoryOwnerCareLink(card), null);
  Object.assign(cached, {stayId:stayIdA, dogId:dogIdA, dogName:'Novel Pet',
    startDate:'2026-10-20', endDate:'2026-10-30'});
  assert.equal(context.getCurrentDirectoryOwnerCareLink(card), null);
  Object.assign(cached, {token:'new-token', startDate:'2026-12-25', endDate:'2027-01-08'});
  assert.equal(context.getCurrentDirectoryOwnerCareLink(card).link, 'form:new-token');
});

test('historical intake status accepts a legacy date change with the same proven booking', () => {
  const h = fixture({ audit:[movedAudit()] });
  h.bookings.rows[1][3] = '2026-11-01';
  h.bookings.rows[1][4] = '2026-11-11';
  h.context.stableStayIdAtV11225_ = (rows, index) => rows[index][14];
  const old = [new Date(), new Date(), new Date(), 'Complete', 'legacy-date-token', 'cino|2026-11-01|2026-11-10',
    'Confirmed Boarding', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-10', 'Owner One',
    '0400000000', '{}', 'pdf', 'https://example.test/previous.pdf', 'sig', 2, '', ''];
  h.setIntakeSheet(sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_, old], h.bookings.getParent()));
  const key = 'cino|2026-11-01|2026-11-11';
  const result = h.context.getIntakeStatusRecords_([key], []);
  assert.equal(result[0].stayId, stayIdA);
  assert.equal(result[0].token, 'legacy-date-token');
  assert.equal(result[0].endDate, '2026-11-11');
  h.auditSheet.rows.splice(1, 1);
  assert.equal(h.context.getIntakeStatusRecords_([key], []).length, 0);
  assert.equal(h.context.getIntakeStatusRecords_([], [], undefined, [stayIdA]).length, 0);
});

test('a verified form survives a duplicate display key but conflicting form identities are withheld', () => {
  const h = fixture();
  h.bookings.rows[1][3] = '2026-11-01';
  h.bookings.rows[1][4] = '2026-11-11';
  const other = h.bookings.rows[1].slice();
  other[12] = dogIdB; other[14] = stayIdB;
  h.bookings.rows.push(other);
  h.context.stableStayIdAtV11225_ = (rows, index) => rows[index][14];
  const key = 'cino|2026-11-01|2026-11-11';
  const first = [new Date(), new Date(), new Date(), 'Complete', 'first-token', key,
    'Confirmed Boarding', 'Cino', 'Jack Russell', '2026-11-01', '2026-11-11', 'Owner One',
    '0400000000', '{}', 'pdf', 'https://example.test/previous.pdf', 'sig', 2, stayIdA, dogIdA];
  const intake = sheet('Dog_Intake_Records', [h.context.INTAKE_HEADERS_, first], h.bookings.getParent());
  h.setIntakeSheet(intake);
  const [status] = h.context.getIntakeStatusRecords_([key], []);
  assert.equal(status.token, 'first-token');
  assert.equal(status.dogId, dogIdA);
  const second = first.slice();
  second[4] = 'second-token'; second[18] = stayIdB; second[19] = dogIdB;
  intake.appendRow(second);
  assert.equal(h.context.getIntakeStatusRecords_([key], []).length, 0);
  const byId = h.context.getIntakeStatusRecords_([], [], undefined, [stayIdA, stayIdB]);
  assert.equal(byId.length, 2);
  assert.equal(byId.find(record => record.stayId === stayIdA).token, 'first-token');
  assert.equal(byId.find(record => record.stayId === stayIdB).token, 'second-token');
  const onlySecond = h.context.getIntakeStatusRecords_([key], [], undefined, [stayIdB]);
  assert.equal(onlySecond.length, 1);
  assert.equal(onlySecond[0].dogId, dogIdB);
  assert.equal(onlySecond[0].token, 'second-token');
});
