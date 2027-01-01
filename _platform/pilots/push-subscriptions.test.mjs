import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startPushPilot } from './push-subscriptions.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { bundle, sampleSnapshot } from './push-rollback/build-sample.mjs';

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
  await assert.rejects(pilot.update('sample-a',{},false),/sealed/);
  await assert.rejects(pilot.send(departure),/sealed/);
  assert.deepEqual(await pilot.rollback(),{devices:3,deliveries:1,receipts:1});
  assert.deepEqual(pilot.sheet,before);
  assert.deepEqual(await pilot.send(arrival),[]);
});

test('only a failed attempt retries after rollback, even with two competing senders',async t=>{
  const pilot = await startPushPilot(devices);
  t.after(pilot.close);
  const ambiguous = {...arrival,identity:'sample-stay-2'};
  await pilot.send(arrival,'failed');
  await pilot.send(ambiguous,'uncertain');
  await pilot.send(departure);
  await pilot.rollback();
  assert.deepEqual(await pilot.send(ambiguous),[]);
  assert.deepEqual(await pilot.send(departure),[]);
  const results = await Promise.all([pilot.send(arrival),pilot.send(arrival)]);
  assert.deepEqual(results.flat(),['sample-a']);
  assert.deepEqual(await pilot.send(arrival),[]);
  assert.equal(new Set(pilot.sends).size,3);
  assert.equal(pilot.sends.length,3);
  const rows = (await pilot.read()).deliveries.slice(1);
  const failed = rows.find(row=>row[3]==='failed');
  assert.deepEqual(rows.filter(row=>row[0]===failed[0]).map(row=>[row[2],row[3]]),[[1,'failed'],[2,'delivered']]);
});

test('bound Sheets restore resumes a partial write, blocks edits and verifies receipts on replay',async ()=>{
  const snapshot = await sampleSnapshot();
  const bookId = 'sample-workbook-00000001';
  const props = new Map(), tabs = new Map();
  let locked = false, interrupt = true;
  const owner = {getEmail:()=> 'sample@example.test'};
  const ctx = {
    PUSH_SAMPLE:bundle(bookId,snapshot), console:{log(){}},
    Session:{getEffectiveUser:()=>owner},
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},
      computeDigest:(algorithm,value)=>[...createHash(algorithm).update(value).digest()]},
    PropertiesService:{getDocumentProperties:()=>({getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
    LockService:{getScriptLock:()=>({tryLock:()=>{if (locked) return false; locked=true; return true;},
      releaseLock:()=>{locked=false;}})},
    SpreadsheetApp:{ProtectionType:{SHEET:'sheet'},flush(){},getActiveSpreadsheet:()=>({
      getId:()=>bookId,getName:()=> 'Palz Stay sample push rollback drill',
      getSheetByName:key=>tabs.get(key),
      insertSheet(key){
        const rows = [], id = tabs.size+1;
        const protection = {setDescription(){return this;},addEditor(){},getEditors:()=>[owner],
          removeEditors(){},canDomainEdit:()=>false,isWarningOnly:()=>false};
        const tab = {rows,getSheetId:()=>id,getLastRow:()=>rows.length,protect:()=>protection,
          getProtections:()=>[protection],getDataRange:()=>({getValues:()=>structuredClone(rows),
            getFormulas:()=>rows.map(row=>row.map(()=>''))}),
          getRange:row=>({setNumberFormats(){},setValues(tail){
            assert.equal(row,rows.length+1);
            assert.equal(ctx.tryPushEdit(),'Blocked competing edit');
            if (key==='Push_Deliveries' && interrupt) {
              interrupt=false;
              rows.push(...structuredClone(tail.slice(0,2)));
              throw Error('Interrupted sample write');
            }
            rows.push(...structuredClone(tail));
          }})};
        tabs.set(key,tab);
        return tab;
      }
    })}
  };
  runInNewContext(readFileSync(new URL('push-rollback/Code.gs',import.meta.url),'utf8'),ctx);
  assert.throws(()=>ctx.restorePushRollback(),/Interrupted/);
  assert.equal(ctx.tryPushEdit(),'Blocked by rollback state');
  assert.equal(ctx.restorePushRollback().appended,4);
  assert.deepEqual(tabs.get('Push_Subscriptions').rows,snapshot.devices);
  assert.deepEqual(tabs.get('Push_Deliveries').rows,snapshot.deliveries);
  const replay = ctx.restorePushRollback();
  assert.equal(replay.appended,0);
  assert.deepEqual([replay.delivered,replay.uncertain,replay.retryable],[2,1,1]);
  const uncertain = snapshot.deliveries.find(row=>row[3]==='uncertain');
  assert.equal(JSON.parse(props.get(uncertain[0])).delivered,false);
  tabs.get('Push_Subscriptions').rows[1][8]=false;
  assert.throws(()=>ctx.restorePushRollback(),/Competing edit/);
  assert.equal(tabs.get('Push_Subscriptions').rows[1][8],false);
});

test('sample-only restriction and unique installations', async t=>{
  await assert.rejects(startPushPilot([{id:'other',fid:'sample-a'}]),/Invalid sample/);
  await assert.rejects(startPushPilot([devices[0],{...devices[1],fid:devices[0].fid}]),/Invalid sample/);
  const pilot = await startPushPilot(devices);
  t.after(pilot.close);
  await assert.rejects(pilot.send({...arrival,identity:'other'}),/Unexpected sample/);
  assert.equal(pilot.sends.length,0);
});
