import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startPushPilot } from '../push-subscriptions.mjs';

export async function sampleSnapshot() {
  const pilot = await startPushPilot([
    {id:'sample-a',fid:'sample-install-a',preferences:{departures:false,reminders:false}},
    {id:'sample-b',fid:'sample-install-b',preferences:{arrivals:false,capacity:false}},
    {id:'sample-c',fid:'sample-install-c',enabled:false}
  ]);
  const arrival = {identity:'sample-stay-1',kind:'arrival',date:'2026-01-02',daysAhead:1};
  const departure = {...arrival,kind:'departure',date:'2026-01-03',daysAhead:2};
  try {
    await pilot.send(arrival,'failed');
    const attempts = await Promise.all([pilot.send(arrival), pilot.send(arrival)]);
    assert.deepEqual(attempts.flat(),['sample-a']);
    await pilot.send(departure);
    await pilot.send({...arrival,identity:'sample-stay-2'},'uncertain');
    await pilot.send({...arrival,identity:'sample-stay-3'},'failed');
    assert.equal(pilot.sends.length,3);
    const snapshot = await pilot.seal();
    await assert.rejects(pilot.update('sample-a',{},false),/sealed/);
    await assert.rejects(pilot.send(arrival),/sealed/);
    return snapshot;
  } finally { await pilot.close(); }
}

export function bundle(bookId, snapshot) {
  assert.match(bookId,/^[a-zA-Z0-9_-]{20,100}$/);
  const payload = JSON.stringify(snapshot);
  const digest = createHash('sha256').update(payload).digest('hex');
  return {bookId,payload,digest};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [bookId, target] = process.argv.slice(2);
  assert.ok(target,'Supply a dedicated sample Apps Script directory');
  const sample = bundle(bookId,await sampleSnapshot());
  for (const file of ['Code.gs','appsscript.json']) {
    copyFileSync(new URL(file,import.meta.url),join(target,file));
  }
  writeFileSync(join(target,'Sample.gs'),'const PUSH_SAMPLE = '+JSON.stringify(sample)+';\n');
  console.log('Sealed sample PostgreSQL snapshot',sample.digest);
}
