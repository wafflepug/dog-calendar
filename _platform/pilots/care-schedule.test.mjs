import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleHeaders, startCareSchedulePilot } from './care-schedule.mjs';

const { PGlite } = createRequire(import.meta.url)('@electric-sql/pglite');
const careScheduleSource = readFileSync(new URL('../../apps-script/CareSchedule.js', import.meta.url), 'utf8');
const sourceStays = [
  {stayId: 'sample-stay-01', dogId: 'sample-dog-01'},
  {stayId: 'sample-stay-02', dogId: 'sample-dog-02'}
];
const [waffle, bubbles] = sourceStays;
const feeding = {type: 'feeding', time: '08:00'};
const walk = {type: 'walk', time: '15:00'};
const medication = {type: 'medication', time: '18:00'};
const firstRevision = '353939ed-0f99-469d-89ec-fd9dbc6c3744';
const originalRows = [scheduleHeaders, [waffle.stayId, waffle.dogId, firstRevision, JSON.stringify([feeding, walk])]];

function sampleSheet() {
  const rows = structuredClone(originalRows);
  return {
    async readRows() { return structuredClone(rows); },
    async writeRow(index, row) { rows[index - 1] = [...row]; },
    getLastRow() { return rows.length; },
    getRange(first, column, count, width) {
      assert.equal(column, 1);
      assert.equal(width, 4);
      return { getValues: () => structuredClone(rows.slice(first - 1, first - 1 + count)) };
    }
  };
}

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  const sheet = sampleSheet();
  return {sheet, pilot: await startCareSchedulePilot(db, sheet, sourceStays)};
}

function todayContext(sheet, careEvents = []) {
  const date = '2026-12-22';
  const bookings = sourceStays.map((stay, index) => ({
    ...stay, dogName: ['Sample Waffle', 'Sample Bubbles'][index], species: ['dog', 'cat'][index],
    stayKey: stay.stayId, startDate: '2026-12-20', endDate: '2026-12-24'
  }));
  const context = {
    getTargetSheet_: () => ({getParent: () => ({getSheetByName: name => {
      assert.equal(name, 'Stay_Care_Schedule');
      return sheet;
    }})}),
    Session: {getScriptTimeZone: () => 'Australia/Sydney'},
    Utilities: {
      formatDate: (_now, _zone, format) => format === 'HH:mm' ? '13:00' : date,
      DigestAlgorithm: {SHA_256: 'sha256'},
      computeDigest: (algorithm, input) => [...createHash(algorithm).update(input).digest()],
      getUuid: randomUUID
    },
    // This pilot uses allowlisted sample IDs in place of production UUIDs.
    careRoutineLogUuidValid_: id => sourceStays.some(stay => stay.stayId === id),
    careRoutineLogResolveStay_: data => {
      const stay = sourceStays.find(stay => stay.stayId === data.stayId && stay.dogId === data.dogId);
      if (!stay) throw Error('Unknown sample stay');
      return stay;
    },
    careActivityStore_: () => ({mode: 'postgres'}),
    careScheduleStore_: () => ({mode: 'sheets'}),
    careActivityRowsForSchedule_: () => careEvents,
    stayOperationBookingIndexV11226_: () => ({
      byId: Object.fromEntries(bookings.map(booking => [booking.stayId, booking])),
      byKey: Object.fromEntries(bookings.map(booking => [booking.stayKey, [booking]])),
      idCounts: Object.fromEntries(bookings.map(booking => [booking.stayId, 1]))
    }),
    readStayOperationsV11226_: ({stayIds}) => stayIds.map(stayId => ({stayId, status: 'checked_in'}))
  };
  runInNewContext(careScheduleSource, context);
  return context;
}

test('creates, updates and clears sample schedules, preserving existing Today completions', async t => {
  const {sheet, pilot} = await fixture(t);
  const today = todayContext(sheet);
  const [originalFeeding] = today.careScheduleToday_().tasks;
  const doneAt = '2026-12-21T21:05:00.000Z';
  const activity = [[originalFeeding.eventId, waffle.stayId, waffle.dogId, '', 'feeding', JSON.stringify('Scheduled 08:00'), doneAt]];
  const edited = await pilot.save({...waffle, expectedRevision: firstRevision, slots: [feeding, medication], medicationConfirmed: true});
  const created = await pilot.save({...bubbles, slots: [walk]});
  const cleared = await pilot.save({...bubbles, expectedRevision: created.revision, slots: []});

  assert.notEqual(edited.revision, firstRevision);
  assert.deepEqual(cleared.slots, []);
  assert.deepEqual(await sheet.readRows(), originalRows);
  const preview = todayContext(sheet, activity);
  const postgresPlans = await pilot.list();
  preview.careScheduleRows_ = () => postgresPlans;
  const previewTasks = preview.careScheduleToday_().tasks;
  assert.deepEqual(Array.from(previewTasks, task => task.type), ['feeding', 'medication']);
  assert.equal(previewTasks[0].eventId, originalFeeding.eventId);
  assert.equal(previewTasks[0].completedAt, doneAt);
  assert.equal(previewTasks[1].completedAt, '');

  assert.deepEqual(await pilot.rollbackToSheets(), {rowsVerified: 2});
  const restored = todayContext(sheet, activity);
  assert.equal(JSON.stringify(restored.careScheduleGet_(waffle).schedule.slots), JSON.stringify(edited.slots));
  assert.equal(restored.careScheduleGet_(waffle).schedule.revision, edited.revision);
  assert.equal(restored.careScheduleGet_(bubbles).schedule.revision, cleared.revision);
  assert.equal(JSON.stringify(restored.careScheduleToday_().tasks), JSON.stringify(previewTasks));
  assert.equal((await sheet.readRows()).length, 3);
});

test('rejects stale concurrent edits, another pet identity and invalid slots', async t => {
  const {pilot} = await fixture(t);
  await assert.rejects(pilot.save({...waffle, dogId: bubbles.dogId, slots: [walk]}), /valid sample stay/);
  await assert.rejects(pilot.save({...waffle, slots: [medication]}), /Confirm/);
  await assert.rejects(pilot.save({...waffle, slots: [walk, walk]}), /duplicates/);
  await assert.rejects(pilot.save({...waffle, slots: [{type: 'walk', time: '24:00'}]}), /time/);
  const results = await Promise.allSettled([feeding, walk].map(slot =>
    pilot.save({...waffle, expectedRevision: firstRevision, slots: [slot]})));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /schedule changed/);
});

test('blocks competing edits during rollback and resumes after an interrupted Sheets write', async t => {
  const {sheet, pilot} = await fixture(t);
  await pilot.save({...waffle, expectedRevision: firstRevision, slots: [feeding]});
  await pilot.save({...bubbles, slots: [walk]});
  const write = sheet.writeRow;
  sheet.writeRow = async (index, row) => {
    if (index === 2) return write(index, row);
    await assert.rejects(pilot.save({...bubbles, slots: []}), /paused/);
    await assert.rejects(pilot.rollbackToSheets(), /already running/);
    throw Error('Sample write interrupted');
  };
  await assert.rejects(pilot.rollbackToSheets(), /interrupted/);
  sheet.writeRow = write;
  assert.deepEqual(await pilot.rollbackToSheets(), {rowsVerified: 2});
  assert.deepEqual(await pilot.rollbackToSheets(), {rowsVerified: 2});
  assert.equal((await sheet.readRows()).length, 3);
  await assert.rejects(pilot.save({...bubbles, slots: []}), /closed/);
  await sheet.writeRow(2, originalRows[1]);
  await assert.rejects(pilot.rollbackToSheets(), /Sheets has newer data/);
  assert.deepEqual((await sheet.readRows())[1], originalRows[1]);
});

test('leaves writes paused when the restored cells fail verification', async t => {
  const {sheet, pilot} = await fixture(t);
  await pilot.save({...waffle, expectedRevision: firstRevision, slots: [feeding]});
  const write = sheet.writeRow;
  sheet.writeRow = async (index, row) => write(index, [...row.slice(0, 3), '[]']);
  await assert.rejects(pilot.rollbackToSheets(), /did not verify/);
  await assert.rejects(pilot.save({...bubbles, slots: [walk]}), /paused/);
  sheet.writeRow = write;
  await assert.rejects(pilot.rollbackToSheets(), /changed unexpectedly/);
  await write(2, originalRows[1]);
  assert.deepEqual(await pilot.rollbackToSheets(), {rowsVerified: 1});
});
