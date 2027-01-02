const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync('apps-script/Code.js', 'utf8');
test('generated hosted uploader script parses after HTML string assembly', () => {
  let html;
  const output = { addMetaTag() { return this; }, setXFrameOptionsMode() { return this; } };
  const context = vm.createContext({ HtmlService: {
    createHtmlOutput(value) { html = value; return output; }, XFrameOptionsMode: { ALLOWALL: 1 }
  } });
  const start = source.indexOf('function buildBelongingsPhotoUploaderHtml_(');
  const end = source.indexOf('function uploadBelongingsPhotoFromHtml(', start);
  vm.runInContext(source.slice(start, end), context);
  context.buildBelongingsPhotoUploaderHtml_({ stayKey: 'stay-a', dogName: 'Milo' });
  const script = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(script, 'hosted script present');
  assert.doesNotThrow(() => new vm.Script(script[1]));
  context.buildBelongingsPhotoUploaderHtml_({ stayKey: 'stay-a', dogName: 'Milo', photoType: 'dogProfile', editProfilePhoto: true });
  const editScript = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.doesNotThrow(() => new vm.Script(editScript[1]));
  assert.match(editScript[1], /getStoredDogProfilePhotoForEdit/);
  assert.match(html, /Retry loading saved photo/);
  assert.match(html, /Choose a different photo/);
  assert.match(editScript[1], /no uncropped original/);
  assert.match(editScript[1], /sourcePhotoData: exportDogSource\(\)/);
});
const {extract,uploadHarness,verifiedOfflineUploadHarness} = require('./fixtures/photo-upload');

function harness() {
  const values = {};
  const props = {
    getProperty: key => values[key] || null,
    setProperty: (key, value) => { values[key] = value; },
    getProperties: () => ({ ...values })
  };
  const context = { PropertiesService: { getScriptProperties: () => props }, Date, JSON, Object, String, Error };
  vm.createContext(context);
  vm.runInContext([
    extract('getPhotoUploadReceiptKey_'), extract('getPhotoUploadReceiptRecord_'),
    extract('setPhotoUploadReceipt_'), extract('getBelongingsPhotoUploadReceipt')
  ].join('\n'), context);
  return { context, values };
}

test('receipt lookup is read-only for unknown uploads and returns saved metadata by matching identity', () => {
  const { context, values } = harness();
  const id = `${Date.now().toString(36)}_1234567890abcdef`;
  assert.equal(context.getBelongingsPhotoUploadReceipt({ clientUploadId: id, stayKey: 'stay-a', photoType: 'belongings' }).state, 'unknown');
  assert.equal(Object.keys(values).length, 0);
  context.setPhotoUploadReceipt_(id, { state: 'saved', stayKey: 'stay-a', photoType: 'belongings', photo: { id: 'drive-1' } });
  assert.deepEqual(JSON.parse(JSON.stringify(context.getBelongingsPhotoUploadReceipt({ clientUploadId: id, stayKey: 'stay-a', photoType: 'belongings' }))), { state: 'saved', photo: { id: 'drive-1' } });
  assert.equal(context.getBelongingsPhotoUploadReceipt({ clientUploadId: id, stayKey: 'stay-b', photoType: 'belongings' }).state, 'identity_mismatch');
});

test('expired receipt is read-only and an old timestamped client ID stays expired after receipt cleanup', () => {
  const { context, values } = harness();
  const id = `${(Date.now() - 25 * 60 * 60 * 1000).toString(36)}_1234567890abcdef`;
  values[`photo_upload_receipt_${id}`] = JSON.stringify({ state: 'saved', stayKey: 'stay-a', photoType: 'belongings', photo: { id: 'drive-1' }, createdAt: Date.now() - 25 * 60 * 60 * 1000 });
  assert.equal(context.getBelongingsPhotoUploadReceipt({ clientUploadId: id, stayKey: 'stay-a', photoType: 'belongings' }).state, 'expired');
  assert.equal(JSON.parse(values[`photo_upload_receipt_${id}`]).state, 'saved');
  assert.equal(context.getPhotoUploadReceiptRecord_(id).state, 'expired');
  delete values[`photo_upload_receipt_${id}`];
  assert.equal(context.getBelongingsPhotoUploadReceipt({ clientUploadId: id, stayKey: 'stay-a', photoType: 'belongings' }).state, 'expired');
});

test('repeated and concurrent requests with one ID create one Drive photo and one sheet attachment', async () => {
  const h = uploadHarness();
  const payload = { clientUploadId: `${Date.now().toString(36)}_1234567890abcdef`, stayKey: h.stayKey, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05', photoType: 'belongings', photoData: 'private-image-data' };
  const [first, concurrent] = await Promise.all([
    Promise.resolve().then(() => h.context.uploadBelongingsPhotoFromHtml(payload)),
    Promise.resolve().then(() => h.context.uploadBelongingsPhotoFromHtml(payload))
  ]);
  assert.equal(h.created, 1);
  assert.equal(JSON.parse(h.rows[24]).length, 1);
  assert.equal(first.photo.id, concurrent.photo.id);
  assert.equal(concurrent.idempotent, true);
  assert.doesNotMatch(Object.values(h.context.PropertiesService.getScriptProperties().getProperties()).join(' '), /private-image-data/);
});

test('retry reuses the deterministic Drive file after a sheet write failure', () => {
  const h = uploadHarness(true);
  const payload = { clientUploadId: `${Date.now().toString(36)}_fedcba0987654321`, stayKey: h.stayKey, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05', photoType: 'belongings', photoData: 'private-image-data' };
  assert.throws(() => h.context.uploadBelongingsPhotoFromHtml(payload), /simulated sheet write failure/);
  assert.equal(h.created, 1);
  assert.equal(JSON.parse(h.rows[24]).length, 0);
  const retry = h.context.uploadBelongingsPhotoFromHtml(payload);
  assert.equal(retry.photo.id, 'drive-1');
  assert.equal(h.created, 1);
  assert.equal(JSON.parse(h.rows[24]).length, 1);
});

test('uploader has stable per-photo IDs and uses the read-only status RPC before exposing retries', () => {
  assert.match(source, /clientUploadId: makeClientUploadId\(\)/);
  assert.match(source, /function lookupUploadReceipt\(/);
  assert.match(source, /getBelongingsPhotoUploadReceipt\(payload\)/);
  assert.match(source, /prior\.state === 'saved'.*continue/);
  assert.match(source, /savedPhotoIds: batchSaved\.map/);
  assert.match(source, /uncertainClientUploadId: uncertainClientUploadId/);
  assert.match(source, /uploadSuffix\.replace\(\/\^_upload_\//);
});

test('stored photo edit reads only the photo attached to one exact identity-verified Care row', () => {
  const key = 'milo|2026-09-01|2026-09-05';
  let requestedFileId = '';
  const photo = { id: 'crop-id', sourcePhoto: { id: 'private-source-id' }, crop: { zoom: 1.4, panX: 22, panY: -10 } };
  const sheet = { getRange(row, col) {
    return { getValues: () => [[key, 'Milo', '2026-09-01', '2026-09-05']], getValue: () => col === 30 ? JSON.stringify(photo) : '' };
  } };
  const context = vm.createContext({
    String, JSON, Math, Error,
    getBelongingsSheetReadOnly_: () => sheet,
    readCareRecordIdentityState_: () => ({ ok: true, byKey: { [key]: [{ rowNumber: 2, valid: true, stayId: '', dogId: '' }] } }),
    resolveCareBookingIdentity_: () => ({ ok: true, identity: { stayId: '', dogId: '' } }),
    getTargetSheet_: () => ({ getDataRange: () => ({ getValues: () => [[]] }) }),
    belongingsPhotoDateKey_: String,
    parseDogPhotoJson_: value => JSON.parse(value),
    DriveApp: { getFileById: id => { requestedFileId = id; return { getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [1, 2, 3] }) }; } },
    Utilities: { base64Encode: () => 'AQID' }
  });
  vm.runInContext(extract('getStoredDogProfilePhotoForEdit'), context);
  const result = context.getStoredDogProfilePhotoForEdit({ stayKey: key, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05' });
  assert.equal(requestedFileId, 'private-source-id');
  assert.equal(result.sourceAvailable, true);
  assert.equal(result.dataUrl, 'data:image/jpeg;base64,AQID');
  assert.deepEqual(JSON.parse(JSON.stringify(result.crop)), photo.crop);

  const fallbackReads = [];
  context.DriveApp.getFileById = id => {
    fallbackReads.push(id);
    if (id === 'private-source-id') throw new Error('Original unavailable');
    return { getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [1, 2, 3] }) };
  };
  const fallback = context.getStoredDogProfilePhotoForEdit({ stayKey: key, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05', fileId: 'unrelated-file' });
  assert.deepEqual(fallbackReads, ['private-source-id', 'crop-id']);
  assert.equal(fallback.sourceAvailable, false);
  assert.equal(fallback.crop, null, 'the current crop must not have the missing original crop geometry applied again');

  context.readCareRecordIdentityState_ = () => ({ ok: true, byKey: { [key]: [{ rowNumber: 2 }, { rowNumber: 3 }] } });
  assert.throws(() => context.getStoredDogProfilePhotoForEdit({ stayKey: key, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05' }), /one Care record/);
  assert.equal(requestedFileId, 'private-source-id', 'ambiguous identity must not request any Drive file');

  context.readCareRecordIdentityState_ = () => ({ ok: true, byKey: {} });
  const missing = context.getStoredDogProfilePhotoForEdit({ stayKey: key, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05' });
  assert.equal(missing.available, false, 'a new booking without a Care row can still proceed to explicit replacement');
  assert.equal(requestedFileId, 'private-source-id', 'missing Care row must not read a Drive file');
});

test('legacy profile photo falls back to its exact saved crop and reports that the original is unavailable', () => {
  const key = 'milo|2026-09-01|2026-09-05';
  let requestedFileId = '';
  const sheet = { getRange(_row, col) { return { getValues: () => [[key, 'Milo', '2026-09-01', '2026-09-05']], getValue: () => col === 30 ? JSON.stringify({ id: 'legacy-crop' }) : '' }; } };
  const context = vm.createContext({ String, JSON, Error, getBelongingsSheetReadOnly_: () => sheet,
    readCareRecordIdentityState_: () => ({ ok: true, byKey: { [key]: [{ rowNumber: 2, valid: true }] } }),
    resolveCareBookingIdentity_: () => ({ ok: true, identity: { stayId: '', dogId: '' } }),
    getTargetSheet_: () => ({ getDataRange: () => ({ getValues: () => [[]] }) }), belongingsPhotoDateKey_: String,
    parseDogPhotoJson_: value => JSON.parse(value), DriveApp: { getFileById: id => { requestedFileId = id; return { getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [] }) }; } }, Utilities: { base64Encode: () => '' } });
  vm.runInContext(extract('getStoredDogProfilePhotoForEdit'), context);
  const result = context.getStoredDogProfilePhotoForEdit({ stayKey: key, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05' });
  assert.equal(requestedFileId, 'legacy-crop');
  assert.equal(result.sourceAvailable, false);
});

test('Verified offline uploads attach photos once and reject a changed mirror before creating a file',()=>{
  const h=verifiedOfflineUploadHarness(), ctx=h.context, sheet=ctx.getBelongingsSheet_();
  for (const photoType of ['dogProfile','belongings']) {
    const data={stayKey:h.stayKey,dogName:'Milo',photoType,photoData:'sample-file',
      clientUploadId:Date.now().toString(36)+'_'+photoType+'0123456789abcdef'};
    assert.equal(ctx.uploadBelongingsPhotoFromHtml(data).result,'success');
    assert.equal(ctx.uploadBelongingsPhotoFromHtml(data).idempotent,true);
  }
  assert.equal(h.created,2);
  assert.equal(JSON.parse(sheet.getRange(2,30).getValue()).id,'drive-1');
  assert.equal(JSON.parse(sheet.getRange(2,24).getValue()).length,1);
  sheet.getRange(2,7).setValue('Competing');
  assert.throws(()=>ctx.uploadBelongingsPhotoFromHtml({stayKey:h.stayKey,dogName:'Milo',photoType:'dogProfile',
    photoData:'sample-file',clientUploadId:Date.now().toString(36)+'_new1234567890abcdef'}),/backup has changed/);
  assert.equal(h.created,2);
});

test('An unverified offline profile upload stops before creating a Drive file or claiming the upload ID',()=>{
  const h=uploadHarness();
  const ctx=h.context;
  const payload={stayKey:h.stayKey,dogName:'Milo',photoType:'dogProfile',
    clientUploadId:Date.now().toString(36)+'_1234567890abcdef',photoData:'sample-crop',sourcePhotoData:'sample-source'};
  const settings=ctx.carePgSettings_;
  ctx.carePgSettings_=()=>({mode:'postgres',key:'sample'});
  ctx.bookingPgQuery_=()=>{throw Error('Sample offline');};
  assert.throws(()=>ctx.uploadBelongingsPhotoFromHtml(payload),/could not start.*retry/);
  assert.equal(h.created,0);
  assert.equal(h.writes,0);
  assert.equal(ctx.getPhotoUploadReceiptRecord_(payload.clientUploadId),null);
  ctx.carePgSettings_=settings;
  assert.equal(ctx.uploadBelongingsPhotoFromHtml(payload).result,'success');
  assert.equal(ctx.uploadBelongingsPhotoFromHtml(payload).idempotent,true);
  assert.equal(h.created,2);
});

test('Profile recovery reuses the original files and refuses competing photos or different IDs',()=>{
  for (const committed of [false,true]) {
    const h=uploadHarness(), ctx=h.context;
    const payload={stayKey:h.stayKey,dogName:'Milo',photoType:'dogProfile',
      clientUploadId:Date.now().toString(36)+'_1234567890abcdef',photoData:'sample-crop',sourcePhotoData:'sample-source'};
    const write=ctx.carePgWrite_;
    ctx.carePgWrite_=(...args)=>{
      if (committed) write(...args);
      throw Error('Interrupted photo');
    };
    assert.throws(()=>ctx.uploadBelongingsPhotoFromHtml(payload),/Interrupted photo/);
    ctx.carePgWrite_=write;
    const receipt=()=>ctx.getPhotoUploadReceiptRecord_(payload.clientUploadId);
    assert.equal(receipt().state,'attaching');
    const sheet=ctx.getBelongingsSheet_();
    const previous=sheet.getRange(2,30).getValue();
    sheet.getRange(2,30).setValue('{"id":"competing"}');
    ctx.recoverPendingMedia_();
    assert.equal(receipt().state,'attaching');
    assert.equal(sheet.getRange(2,30).getValue(),'{"id":"competing"}');
    sheet.getRange(2,30).setValue(previous);
    const booking=ctx.getTargetSheet_().getDataRange().getValues()[1];
    for (const index of [12,13]) {
      const saved=booking[index];
      booking[index]='10000000-0000-4000-8000-000000000099';
      ctx.recoverPendingMedia_();
      assert.equal(receipt().state,'attaching');
      booking[index]=saved;
    }
    ctx.recoverPendingMedia_();
    ctx.recoverPendingMedia_();
    assert.equal(receipt().state,'saved');
    assert.equal(ctx.uploadBelongingsPhotoFromHtml(payload).idempotent,true);
    assert.equal(h.created,2);
    assert.equal(JSON.parse(h.rows[33]).length,1);
    assert.equal(JSON.parse(h.rows[30]).id,receipt().photo.id);
  }
});

test('new profile photos retain one private original; reposition replaces the current gallery item and receipts stay idempotent', () => {
  const h = uploadHarness();
  const firstId = `${Date.now().toString(36)}_1234567890abcdef`;
  const base = { stayKey: h.stayKey, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05', photoType: 'dogProfile', clientUploadId: firstId, photoData: 'crop-image', sourcePhotoData: 'source-image', crop: { zoom: 1.4, panX: 22, panY: -10 } };
  const first = h.context.uploadBelongingsPhotoFromHtml(base);
  assert.equal(h.created, 2);
  assert.equal(first.photo.sourcePhoto.privateOnly, true);
  assert.equal(first.photo.sourcePhoto.id, 'drive-2');
  assert.deepEqual(JSON.parse(JSON.stringify(first.photo.crop)), { zoom: 1.4, panX: 22, panY: -10 });
  assert.equal(JSON.parse(h.rows[33]).length, 1);

  const nextId = `${Date.now().toString(36)}_abcdef1234567890`;
  const reposition = h.context.uploadBelongingsPhotoFromHtml({ ...base, clientUploadId: nextId, photoData: 'new-crop', sourcePhotoData: '', reposition: true, expectedCurrentPhotoId: first.photo.id, crop: { zoom: 1.7, panX: 28, panY: -14 } });
  assert.equal(h.created, 3, 'reposition reuses the existing private original');
  assert.equal(reposition.photo.sourcePhoto.id, 'drive-2');
  assert.equal(JSON.parse(h.rows[33]).length, 1, 'reposition replaces the current gallery entry');
  assert.equal(JSON.parse(h.rows[30]).id, reposition.photo.id);
  assert.equal(JSON.parse(h.rows[30]).crop.zoom, 1.7);
  const retry = h.context.uploadBelongingsPhotoFromHtml({ ...base, clientUploadId: nextId, photoData: 'new-crop', sourcePhotoData: '', reposition: true, expectedCurrentPhotoId: first.photo.id, crop: { zoom: 1.7, panX: 28, panY: -14 } });
  assert.equal(retry.idempotent, true);
  assert.equal(retry.photo.id, reposition.photo.id);
  assert.equal(h.created, 3);
});

test('conflicting supplied dog identity fails before sheet preparation or file creation', () => {
  const h = uploadHarness();
  h.context.getBelongingsSheet_ = () => { throw new Error('Sheet preparation must not be reached'); };
  assert.throws(() => h.context.uploadBelongingsPhotoFromHtml({
    stayKey: h.stayKey, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05',
    dogId: '20000000-0000-4000-8000-000000000002', photoType: 'dogProfile', photoData: 'crop'
  }), /identity/i);
  assert.equal(h.created, 0);
  assert.equal(h.writes, 0);
});

test('a stale crop editor cannot overwrite a newer profile photo', () => {
  const h = uploadHarness();
  const base = { stayKey: h.stayKey, dogName: 'Milo', startDate: '2026-09-01', endDate: '2026-09-05', photoType: 'dogProfile', photoData: 'crop' };
  h.context.uploadBelongingsPhotoFromHtml({ ...base, clientUploadId: `${Date.now().toString(36)}_first1234567890abcdef` });
  const writes = h.writes, created = h.created, current = h.rows[30];
  assert.throws(() => h.context.uploadBelongingsPhotoFromHtml({ ...base, clientUploadId: `${Date.now().toString(36)}_second1234567890abc`, reposition: true, expectedCurrentPhotoId: 'older-photo' }), /photo changed/);
  assert.equal(h.created, created);
  assert.equal(h.writes, writes);
  assert.equal(h.rows[30], current);
});
