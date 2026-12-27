const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.js'), 'utf8');
const editStart = code.indexOf('    else if (data.action === "update")');
const editEnd = code.indexOf('    // 8. DELETE MEET & GREET', editStart);
const helpersStart = code.indexOf('function normalizeMeetGreetEditDate_(');
const helpersEnd = code.indexOf('function findBookingRow_(', helpersStart);
assert.ok(editStart >= 0 && editEnd > editStart && helpersStart >= 0 && helpersEnd > helpersStart);

function fixture() {
  const rows = [[], ['', 'Scout', 'Collie', '2026-10-16', '2026-10-16', '', '', '', '', 'Meet at 10:30; side gate', '', 'Meet & Greet'],
    ['', 'Scout', 'Collie', '2026-10-16', '2026-10-16', 'Other owner', '', '', '', 'Meet at 11:30', '', 'Meet & Greet']];
  const writes = [];
  const audits = [];
  const sheet = {
    getName: () => 'Bookings',
    getRange: (row, column, count, width) => {
      assert.deepEqual([column, count, width], [2, 1, 9]);
      return {
        getFormulas: () => [['','','','','','','=OTHER()','','']],
        setValues: ([values]) => {
          writes.push(row);
          rows[row - 1].splice(column - 1, width, ...values);
        }
      };
    }
  };
  const snapshot = (_sheet, row) => {
    const [,dogName,breed,startDate,endDate,ownerName,phone,,,notes,,bookingType] = rows[row - 1];
    return {dogName,breed,startDate,endDate,ownerName,phone,notes,bookingType};
  };
  const context = vm.createContext({
    sheet, rows, auditBookingSnapshotFromSheetRow_: snapshot, normalizeDateValue_: value => String(value || ''),
    normalizeWaffleRequestSource_: value => value, readWaffleRequestSource_: () => '',
    storeWaffleRequestSource_: () => {}, phoneTextCell_: () => {},
    auditBookingFieldLabels_: () => ({}), auditObjectChangedFields_: () => [],
    auditMeetGreetScheduleText_: () => 'fixture', logAuditEvent_: event => audits.push(event),
    findStayRowByIdV11225_: () => 2
  });
  context.PropertiesService = {getScriptProperties:()=>({getProperty:()=>null})};
  vm.runInContext(fs.readFileSync("apps-script/BookingRecordsPostgres.js","utf8"),context);
  vm.runInContext(code.slice(helpersStart, helpersEnd) +
    '\nfunction update(data) { const result = {result:"success"}; if (false) {}\n' +
    code.slice(editStart, editEnd) + '\nreturn result; }', context);
  return {rows, writes, audits, update:context.update};
}

const change = {action:'update', originalDogName:'Scout', originalStartDate:'2026-10-16', originalNotes:'Meet at 10:30; side gate',
  dogName:'Scout', breed:'Collie', startDate:'2026-10-19', time:'14:45'};

test('rescheduling updates both dates and the time on the exact Meet & Greet', () => {
  const f = fixture();
  const result = f.update(change);
  assert.deepEqual(f.writes, [2]);
  assert.equal(result.previousBooking.startDate, '2026-10-16');
  assert.equal(result.booking.startDate, '2026-10-19');
  assert.equal(result.booking.endDate, '2026-10-19');
  assert.equal(result.booking.notes, 'Meet at 14:45; side gate');
  assert.equal(f.rows[1][7], '=OTHER()');
  assert.equal(f.rows[2][9], 'Meet at 11:30');
  assert.equal(f.rows[2][3], '2026-10-16');
  assert.equal(f.audits.length, 1);
});

test('an invalid, stale or ambiguous schedule leaves the booking untouched', () => {
  const f = fixture();
  assert.throws(() => f.update({...change, startDate:'2026-02-30'}), /valid Meet & Greet date/);
  assert.throws(() => f.update({...change, time:'25:01'}), /valid Meet & Greet time/);
  assert.throws(() => f.update({...change, originalNotes:'Meet at 09:00'}), /changed or could not/);
  const {originalNotes, ...ambiguous} = change;
  assert.throws(() => f.update(ambiguous), /changed or could not/);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.audits, []);
});
