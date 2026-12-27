import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleReaders, startAuditPilot } from './audit-history.mjs';

const id = suffix => '00000000-0000-4000-8000-0000000000' + suffix;
const [first, second] = ['a','b'].map(key => ({stayId:id(key+'1'),dogId:id(key+'2')}));
const dogName = 'Sample Milo';
const startDate = '2026-11-01';
const before = {...first, dogName, startDate, endDate:'2026-11-10'};
const after = {...before, endDate:'2026-11-11'};
const bookings = [
  ['Created','Dog Name','Breed','Start Date','End Date','Owner','Phone','Likes','Dislikes','Notes','Edit Link','Booking Type','Dog ID','Dog Number','Stay ID'],
  ['',dogName,'Pug',startDate,after.endDate,'','','','','','','Boarding',first.dogId,'',first.stayId],
  ['',dogName,'Pug','2026-12-01','2026-12-10','','','','','','','Boarding',second.dogId,'',second.stayId]
];
const legacy = {dogName, startDate, endDate:before.endDate, bookingRow:2, stayKey:'sample milo|2026-11-01|2026-11-10'};
const moved = ['2026-10-15T09:00:00Z','sample-move','Boarding','Booking Dates Moved',dogName,'Boarding','Bookings!A2',
  'Extended one day','End Date',JSON.stringify(before),JSON.stringify(after),'Sample','Sample sitter'];
function review(identity, key, from, to) {
  return ['2026-10-15T09:01:00Z','sample-'+key,'Stay changes','Care details',dogName,'',
    identity.stayId+'|'+identity.dogId,'','Feeding','',
    JSON.stringify({changes:[{label:'Feeding',before:from,after:to}]}),'Sample','Sample sitter'];
}
const early = review(first,'early','7am','8am');
const other = review(second,'other','9am','10am');
const latest = review(first,'latest','8am','6pm');
const headers = sampleReaders([], []).headers;
function sheet() {
  const rows = structuredClone([headers,moved,early]);
  return {
    rows,
    async readRows() { return structuredClone(rows); },
    async writeRow(index, row) { rows[index-1] = [...row]; }
  };
}

test('PostgreSQL keeps audit order and resolves older intakes across an interrupted rollback', async t => {
  const target = sheet();
  const pilot = await startAuditPilot(target,[first,second]);
  t.after(() => pilot.close());
  await pilot.append(other);
  await pilot.append(latest);
  await assert.rejects(pilot.append(latest), /unique|duplicate/i);
  await assert.rejects(pilot.append(review({...first,dogId:second.dogId},'wrong','5pm','6pm')), /identity/);
  const snapshot = await pilot.snapshot();
  assert.deepEqual(snapshot,[headers,moved,early,other,latest]);
  assert.deepEqual(await pilot.history(first),[latest,early]);
  assert.deepEqual(await pilot.history(second),[other]);
  await assert.rejects(pilot.history({...first,dogId:second.dogId}),/identity/);
  const readers = sampleReaders(snapshot,bookings);
  assert.equal(readers.resolve(legacy).method,'audited-date-change');
  assert.equal(readers.resolve(legacy).booking.stayId,first.stayId);
  assert.equal(readers.resolve({...legacy,...second}).booking.stayId,second.stayId);
  assert.throws(() => readers.resolve({...legacy,stayId:first.stayId,dogId:second.dogId}),/same booking/);
  assert.deepEqual(Array.from(readers.changes(first),r=>r.changes[0].after),['6pm','8am']);
  assert.deepEqual(Array.from(readers.changes(second),r=>r.changes[0].after),['10am']);
  assert.equal(readers.changes({...first,dogId:second.dogId}).length,0);
  const write = target.writeRow;
  target.writeRow = async (index,row) => {
    await assert.rejects(pilot.append(latest),/paused/);
    await write(index,row);
    throw Error('Interrupted');
  };
  await assert.rejects(pilot.rollbackToSheets(),/Interrupted/);
  target.writeRow = write;
  target.rows[1][7] = 'Competing edit';
  await assert.rejects(pilot.rollbackToSheets(),/Competing/);
  assert.equal(target.rows[1][7],'Competing edit');
  target.rows[1][7] = moved[7];
  assert.deepEqual(await pilot.rollbackToSheets(),{rowsVerified:4,cellsVerified:65});
  assert.deepEqual(await pilot.rollbackToSheets(),{rowsVerified:4,cellsVerified:65});
  assert.deepEqual(target.rows,snapshot);
  const restored = sampleReaders(target.rows,bookings);
  assert.deepEqual(structuredClone(restored.audit()),structuredClone(readers.audit()));
  assert.deepEqual(structuredClone(restored.changes(first)),structuredClone(readers.changes(first)));
  assert.deepEqual(structuredClone(restored.resolve(legacy)),structuredClone(readers.resolve(legacy)));
  await assert.rejects(pilot.append(latest),/closed/);
  if (process.env.PALZ_SAMPLE_EXPORT === '1') console.log(JSON.stringify(snapshot));
});

test('missing, duplicated, conflicting or unrelated evidence never attaches a legacy intake', () => {
  const wrong = [...moved];
  wrong[10] = JSON.stringify({...after,...second});
  for (const evidence of [[],[moved,moved],[wrong]]) {
    assert.throws(() => sampleReaders([headers,...evidence],bookings).resolve(legacy),/could not be found|outdated/);
  }
  const collision = structuredClone(bookings);
  collision[2][3] = startDate;
  collision[2][4] = before.endDate;
  assert.throws(() => sampleReaders([headers,moved],collision).resolve(legacy),/more than one/);
});
