import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { startSalesPilot } from './private-sales.mjs';

const bookings = ['a1', 'b1'].map(suffix => ({
  stayId: '00000000-0000-4000-8000-0000000000' + suffix,
  dogName: 'Sample Milo',
  startDate: '2026-01-01',
  endDate: '2026-01-03'
}));
const entry = (index, expectedRevision = '', payments = []) => ({
  stayId: bookings[index].stayId,
  expectedRevision,
  record: {
    channel: 'direct', priceType: 'nightly', rate: 5000, total: 10000,
    dueDate: '2026-01-03', payments, bookkeepingNote: 'Sample stay'
  }
});
const commit = (...entries) => ({ operation: 'commit', changeId: randomUUID(), entries });
const read = { operation: 'read' };
const cash = { cents: 10000, method: 'Cash', date: '2026-01-01' };
const refund = { ...cash, cents: 2500, kind: 'refund' };

test('private sales retry, competing devices, payments and verified rollback by Stay ID', async t => {
  const pilot = await startSalesPilot(bookings);
  t.after(pilot.close);
  const initial = commit(entry(0), entry(1));
  const saved = await pilot.apply(initial);
  assert.deepEqual(await pilot.apply(initial), saved);
  const id = bookings[0].stayId;
  const paid = commit(entry(0, saved[id].revision, [cash]));
  const competing = commit(entry(0, saved[id].revision, [cash, refund]));
  const results = await Promise.allSettled([pilot.apply(paid), pilot.apply(competing)]);
  assert.equal(results[0].status, 'fulfilled');
  assert.match(results[1].reason.message, /another device/);
  const revised = await pilot.apply(commit(entry(0, results[0].value[id].revision, [cash, refund])));
  assert.deepEqual(revised[id].payments, [cash, refund]);
  assert.deepEqual(revised[bookings[1].stayId], saved[bookings[1].stayId]);
  assert.deepEqual(pilot.sheet, []);
  await assert.rejects(pilot.rollback(() => pilot.sheet.slice(0, -1)), /readback failed/);
  assert.deepEqual(await pilot.apply(read), revised);
  assert.deepEqual(await pilot.rollback(), { revisions: 4, stays: 2 });
  assert.deepEqual(await pilot.apply(read), revised);
  assert.deepEqual(await pilot.apply(paid), revised);
  assert.equal(pilot.sheet.length, 5);
  await pilot.apply(commit(entry(0, revised[id].revision, [cash])));
  assert.equal(pilot.sheet.length, 6);
});

test('invalid batches and altered sheet prefixes cannot overwrite payments', async t => {
  const pilot = await startSalesPilot(bookings);
  t.after(pilot.close);
  await assert.rejects(pilot.apply(commit(entry(0), entry(1, '', [refund]))), /balance/);
  assert.deepEqual(await pilot.apply(read), {});
  const saved = await pilot.apply(commit(entry(0)));
  pilot.sheet.push(['unexpected update']);
  await assert.rejects(pilot.rollback(), /Competing sheet edit/);
  assert.deepEqual(pilot.sheet, [['unexpected update']]);
  assert.deepEqual(await pilot.apply(read), saved);
  await assert.rejects(startSalesPilot([{ ...bookings[0], dogName: 'Other' }]), /sample bookings/);
});
