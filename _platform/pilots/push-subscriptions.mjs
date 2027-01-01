import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';

// Use only the production row helpers and advance receipt rules. No network or Firebase adapters.
const read = name => readFileSync(new URL('../../apps-script/' + name + '.js', import.meta.url), 'utf8');
const code = read('Code');
function section(start, end) {
  const from = code.indexOf(start);
  const to = code.indexOf(end, from);
  if (from < 0 || to < 0) throw Error('Push contract changed');
  return code.slice(from, to);
}
function loadRules() {
  const rules = {
    Date,
    Utilities: {
      Charset: { UTF_8: 'utf8' },
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (algorithm, text) => [...createHash(algorithm).update(text).digest()]
    }
  };
  runInNewContext([
    section('var PUSH_SUBSCRIPTIONS_HEADERS_', 'function getPushSubscriptionsSheet_'),
    section('function normalizePushPreferences_', 'function findPushSubscription_'),
    section('function updatePushDeliveryRecord_', 'function sendFirebaseMessageToFid_'),
    section('function readActivePushSubscriptions_', 'function sendPushToCategory_'),
    read('StayAdvancePush').split('function stayAdvancePruneReceiptsV1_')[0]
  ].join('\n'), rules);
  return rules;
}
const rules = loadRules();

const headers = Object.freeze(Array.from(rules.PUSH_SUBSCRIPTIONS_HEADERS_));
const receiptHeaders = Object.freeze(['Receipt key', 'Subscription ID', 'Attempt', 'Status', 'Message ID', 'Expires on']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sample = value => typeof value === 'string' && /^sample-[a-z0-9-]+$/.test(value);
const date = '2026-01-01';

function validate(grid) {
  if (!same(grid.devices[0], headers) || !same(grid.deliveries[0], receiptHeaders)) {
    throw Error('Unexpected sample headers');
  }
  const devices = new Set(), installations = new Set();
  for (const row of grid.devices.slice(1)) {
    if (row.length !== headers.length || !sample(row[2]) || !sample(row[3]) ||
        devices.has(row[2]) || installations.has(row[3]) || !row.slice(7,14).every(x => typeof x === 'boolean')) {
      throw Error('Invalid sample subscription');
    }
    devices.add(row[2]);
    installations.add(row[3]);
  }
  const attempts = new Map();
  for (const row of grid.deliveries.slice(1)) {
    const [key, id, attempt, status, message, expires] = row;
    if (row.length !== receiptHeaders.length) throw Error('Invalid delivery columns');
    const previous = attempts.get(key);
    if (!devices.has(id) || !key.startsWith(rules.STAY_ADVANCE_PUSH_RECEIPT_PREFIX_V1_) ||
        !['failed','delivered','uncertain'].includes(status) || attempt !== (previous?.[2] || 0) + 1 ||
        (previous && (previous[1] !== id || previous[3] !== 'failed')) ||
        (status === 'delivered' ? !sample(message) : message !== '') || !expires) {
      throw Error('Invalid delivery history');
    }
    attempts.set(key,row);
  }
}

export async function startPushPilot(devices) {
  const now = date + 'T07:00:00.000Z';
  const grid = { devices: [headers], deliveries: [receiptHeaders] };
  for (const {id, fid, preferences, enabled = true} of devices) {
    const prefs = rules.normalizePushPreferences_(preferences);
    grid.devices.push([now,now,id,fid,id,'sample','sample',enabled,...Object.values(prefs),now,'','','']);
  }
  validate(grid);
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE gate (store text NOT NULL);
    INSERT INTO gate VALUES ('postgres');
    CREATE TABLE subscriptions (id text PRIMARY KEY, fid text UNIQUE NOT NULL, cells json NOT NULL);
    CREATE TABLE deliveries (receipt text NOT NULL, attempt integer NOT NULL, device text REFERENCES subscriptions(id),
      cells json NOT NULL, PRIMARY KEY(receipt,attempt));
    CREATE UNIQUE INDEX once_delivered ON deliveries(receipt) WHERE cells->>3 IN ('delivered','uncertain');
  `);
  const sheet = {devices: [headers.slice()], deliveries: [receiptHeaders.slice()]};
  const sends = [];
  const reader = loadRules();
  let sheetReceipts = null;
  async function snapshot(tx) {
    const subscriptions = await tx.query('SELECT cells FROM subscriptions ORDER BY id');
    const deliveries = await tx.query('SELECT cells FROM deliveries ORDER BY receipt,attempt');
    return {
      devices: [headers, ...subscriptions.rows.map(r=>r.cells)],
      deliveries: [receiptHeaders, ...deliveries.rows.map(r=>r.cells)]
    };
  }
  async function save(tx, before, after) {
    validate(after);
    for (const row of after.devices.slice(1)) {
      if (before.devices.some(old=>same(old,row))) continue;
      await tx.query('INSERT INTO subscriptions VALUES ($1,$2,$3) ON CONFLICT(id) DO UPDATE SET cells=EXCLUDED.cells',
        [row[2], row[3], JSON.stringify(row)]);
    }
    for (const row of after.deliveries.slice(1)) {
      if (before.deliveries.some(old=>same(old,row))) continue;
      const result = await tx.query("INSERT INTO deliveries VALUES ($1,$2,$3,$4) "+
        "ON CONFLICT(receipt,attempt) DO UPDATE SET cells=EXCLUDED.cells "+
        "WHERE deliveries.cells->>3='uncertain' AND deliveries.device=EXCLUDED.device RETURNING receipt",
        [row[0],row[2],row[1],JSON.stringify(row)]);
      if (result.rows.length !== 1) throw Error('Delivery already finalised');
    }
  }
  await db.transaction(tx=>save(tx,{devices:[],deliveries:[]},grid));

  async function transact(work, readOnly = false) {
    return db.transaction(async tx => {
      const mode = (await tx.query('SELECT store FROM gate FOR UPDATE')).rows[0].store;
      if (mode === 'sealed' && !readOnly) throw Error('Sample push rollback is sealed');
      const onSheets = mode === 'sheets';
      const before = onSheets ? structuredClone(sheet) : await snapshot(tx);
      validate(before);
      if (readOnly) return structuredClone(before);
      const next = structuredClone(before);
      const result = work(next);
      if (onSheets) {
        validate(next);
        sheetReceipts = verifiedReceipts(next.deliveries);
        Object.assign(sheet,next);
      } else {
        await save(tx,before,next);
      }
      return structuredClone(result);
    });
  }
  function update(id, preferences, enabled) {
    return transact(data=>{
      const row = data.devices.find(r=>r[2] === id);
      if (!row || !sample(id)) throw Error('Unknown sample device');
      row.splice(7,7,enabled,...Object.values(rules.normalizePushPreferences_(preferences)));
    });
  }

  async function send(event, outcome = 'delivered') {
    if (!sample(event.identity) || !['arrival','departure'].includes(event.kind) ||
        ![1,2].includes(event.daysAhead) || event.date !== rules.stayAdvanceAddDaysV1_(date,event.daysAhead) ||
        !['failed','uncertain','delivered'].includes(outcome)) throw Error('Unexpected sample push');
    const category = event.kind === 'arrival' ? 'arrivals' : 'departures';
    // Reserve before simulating an external send. Losing the acknowledgement
    // leaves a durable uncertain receipt that must never be retried blindly.
    const reserved = await transact(data=>{
      const adapter = {
        getLastRow:()=>data.devices.length,
        getRange:(row,column,count)=>({getValues:()=>data.devices.slice(row-1,row-1+count)})
      };
      reader.getPushSubscriptionsSheet_ = ()=>adapter;
      const reservations = [];
      for (const record of reader.readActivePushSubscriptions_(category)) {
        const id = record.subscriptionId;
        const key = rules.stayAdvanceReceiptKeyV1_(event,id);
        const history = data.deliveries.filter(row=>row[0] === key);
        if (sheetReceipts && rules.stayAdvanceReceiptExistsV1_({getProperty:k=>sheetReceipts.get(k)},key,date)) continue;
        if (history.some(row=>row[3] !== 'failed')) continue;
        const attempt = history.length + 1;
        data.deliveries.push([key,id,attempt,'uncertain','',rules.stayAdvanceAddDaysV1_(event.date,7)]);
        reservations.push({id,key,attempt});
      }
      data.deliveries.sort((a,b)=>a[0].localeCompare(b[0]) || a[2]-b[2]);
      return reservations;
    });
    if (!reserved.length) return [];
    if (outcome !== 'failed') sends.push(...reserved.map(item=>item.key));
    if (outcome === 'uncertain') return reserved.map(item=>item.id);
    return transact(data=>{
      for (const {id,key,attempt} of reserved) {
        const receipt = data.deliveries.find(row=>row[0] === key && row[2] === attempt);
        if (receipt?.[3] !== 'uncertain') throw Error('Delivery reservation changed');
        const message = outcome === 'delivered' ? 'sample-message-' + key.slice(-16) : '';
        receipt[3] = outcome;
        receipt[4] = message;
        const record = {row:data.devices.findIndex(row=>row[2] === id)+1};
        const adapter = {
          getRange:(row,column)=>({
            setValue:value=>{data.devices[row-1][column-1] = value instanceof Date ? value.toISOString() : value;}
          })
        };
        rules.updatePushDeliveryRecord_(adapter,record,outcome === 'delivered',message,'Sample delivery failed');
      }
      return reserved.map(item=>item.id);
    });
  }

  // Production advance reminders use script properties for successful receipts.
  // Keep ambiguous reservations in the pilot's history and never mark them sent.
  function verifiedReceipts(deliveries) {
    const properties = new Map();
    for (const [key,,,,,expiresOn] of deliveries.slice(1).filter(row=>row[3] === 'delivered')) {
      properties.set(key,JSON.stringify({expiresOn,delivered:true}));
      if (!rules.stayAdvanceReceiptExistsV1_({getProperty:k=>properties.get(k)},key,date)) {
        throw Error('Receipt could not be restored');
      }
    }
    return properties;
  }

  async function rollback(readBack = () => structuredClone(sheet)) {
    // Commit the freeze before any external write. A failed readback must
    // leave the same generation sealed until a successful retry.
    await seal();
    return db.transaction(async tx=>{
      const state = await tx.query('SELECT store FROM gate FOR UPDATE');
      if (state.rows[0].store !== 'sealed') throw Error('Already restored');
      const source = await snapshot(tx);
      validate(source);
      for (const tab of ['devices','deliveries']) {
        if (!same(sheet[tab],source[tab].slice(0,sheet[tab].length))) throw Error('Competing sheet edit');
      }
      for (const tab of ['devices','deliveries']) {
        sheet[tab].push(...structuredClone(source[tab].slice(sheet[tab].length)));
      }
      const restored = readBack();
      validate(restored);
      if (!same(restored,source)) throw Error('Push readback failed');
      const receipts = verifiedReceipts(restored.deliveries);
      await tx.query("UPDATE gate SET store='sheets'");
      sheetReceipts = receipts;
      return {devices:source.devices.length-1, deliveries:source.deliveries.length-1, receipts:receipts.size};
    });
  }
  // Export only a committed, frozen sample. The bound Sheets script consumes
  // this snapshot without a database credential or access to a live project.
  async function seal() {
    return db.transaction(async tx=>{
      const {store} = (await tx.query('SELECT store FROM gate FOR UPDATE')).rows[0];
      if (store === 'sheets') throw Error('Already restored');
      const source = await snapshot(tx);
      validate(source);
      await tx.query("UPDATE gate SET store='sealed'");
      return structuredClone(source);
    });
  }
  return {send, update, rollback, seal, read:()=>transact(null,true), sheet, sends, close:()=>db.close()};
}
