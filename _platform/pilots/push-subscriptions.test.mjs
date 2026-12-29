import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPushPilot } from './push-subscriptions.mjs';

const devices = [
  {id:'sample-a',fid:'sample-install-a',preferences:{departures:false,reminders:false}},
  {id:'sample-b',fid:'sample-install-b',preferences:{arrivals:false,capacity:false}},
  {id:'sample-c',fid:'sample-install-c',enabled:false}
];
const arrival = {identity:'sample-stay-1',kind:'arrival',date:'2026-01-02',daysAhead:1};
const departure = {...arrival,kind:'departure',date:'2026-01-03',daysAhead:2};

test('retry failed delivery, suppress competing sends, preserve preferences and receipts across rollback', async t=>{
  const pilot = await startPushPilot(devices);
  t.after(pilot.close);
  assert.deepEqual(await pilot.send(arrival,'failed'),['sample-a']);
  assert.match((await pilot.read()).devices[1][16],/failed/);
  assert.equal(pilot.sends.length,0);
  const replies = await Promise.all([pilot.send(arrival),pilot.send(arrival)]);
  assert.deepEqual(replies.flat(),['sample-a']);
  assert.deepEqual(await pilot.send(departure),['sample-b']);
  assert.equal(pilot.sends.length,2);
  const before = await pilot.read();
  assert.equal(before.devices[1][16],'');
  assert.match(before.devices[1][17],/^sample-message-/);
  assert.equal(before.devices[1][12],true);
  assert.equal(before.devices[2][13],false);
  assert.equal(before.devices[3][15],'');
  assert.deepEqual(before.deliveries.slice(1).map(r=>r[3]).sort(),['delivered','delivered','failed']);
  assert.deepEqual(await pilot.rollback(),{devices:3,deliveries:3,receipts:2});
  assert.deepEqual(pilot.sheet,before);
  assert.deepEqual(await pilot.send(arrival),[]);
  assert.deepEqual(await pilot.send(departure),[]);
  assert.equal(pilot.sends.length,2);
  await pilot.update('sample-b',{arrivals:true,capacity:false},true);
  assert.deepEqual(await pilot.send(arrival),['sample-b']);
  assert.equal(pilot.sends.length,3);
});

test('lost acknowledgement stays blocked after restart of the Sheets path', async t=>{
  const pilot = await startPushPilot(devices);
  t.after(pilot.close);
  await pilot.send(arrival,'uncertain');
  assert.deepEqual(await pilot.send(arrival),[]);
  assert.equal((await pilot.read()).deliveries[1][3],'uncertain');
  assert.equal((await pilot.rollback()).receipts,0);
  assert.deepEqual(await pilot.send(arrival),[]);
  assert.equal(pilot.sends.length,1);
  assert.deepEqual(await pilot.send({...arrival,identity:'sample-stay-2'}),['sample-a']);
});

test('rollback rejects changed cells and failed readback, then resumes without duplicate rows', async t=>{
  const pilot = await startPushPilot(devices);
  t.after(pilot.close);
  await pilot.send(arrival);
  const before = await pilot.read();
  pilot.sheet.devices.push(structuredClone(before.devices[1]));
  pilot.sheet.devices[1][8] = false;
  await assert.rejects(pilot.rollback(),/Competing sheet edit/);
  assert.equal(pilot.sheet.devices[1][8],false);
  assert.equal(pilot.sheet.deliveries.length,1);
  pilot.sheet.devices[1][8] = true;
  await assert.rejects(pilot.rollback(()=>{
    const copy = structuredClone(pilot.sheet);
    copy.deliveries[1][4] = 'sample-wrong-message';
    return copy;
  }),/readback failed/);
  assert.deepEqual(await pilot.read(),before);
  assert.deepEqual(await pilot.rollback(),{devices:3,deliveries:1,receipts:1});
  assert.deepEqual(pilot.sheet,before);
  assert.deepEqual(await pilot.send(arrival),[]);
});

test('sample-only restriction and unique installations', async t=>{
  await assert.rejects(startPushPilot([{id:'other',fid:'sample-a'}]),/Invalid sample/);
  await assert.rejects(startPushPilot([devices[0],{...devices[1],fid:devices[0].fid}]),/Invalid sample/);
  const pilot = await startPushPilot(devices);
  t.after(pilot.close);
  await assert.rejects(pilot.send({...arrival,identity:'other'}),/Unexpected sample/);
  assert.equal(pilot.sends.length,0);
});
