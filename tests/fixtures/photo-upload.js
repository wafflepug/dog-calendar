const assert = require('node:assert/strict');
const fs = require('node:fs');

const vm = require('node:vm');

const source = fs.readFileSync('apps-script/Code.js', 'utf8');
const identitySource = fs.readFileSync('apps-script/CareRecordIdentity.js', 'utf8');
function extract(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`Unclosed ${name}`);
}

function uploadHarness(failFirstSheetWrite = false) {
  const receipts = {};
  const stayKey = 'milo|2026-09-01|2026-09-05';
  const careHeaders = Array.from({ length: 34 }, (_, index) => `Column ${index + 1}`);
  careHeaders[0] = 'Updated At'; careHeaders[1] = 'Stay Key'; careHeaders[2] = 'Dog Name';
  const careRow = Array(34).fill(''); careRow[1] = stayKey; careRow[2] = 'Milo'; careRow[3] = '2026-09-01'; careRow[4] = '2026-09-05'; careRow[23] = '[]';
  const careRows = [careHeaders, careRow];
  const rows = { 24: '[]' };
  let created = 0;
  let writes = 0;
  const sheet = {
    getLastRow: () => careRows.length,
    getLastColumn: () => careRows[0].length,
    getMaxColumns: () => 40,
    insertColumnsAfter() {},
    getRange(row, col, count = 1, width = 1) {
      return {
        getFormulas: () => Array.from({length:count},()=>Array(width).fill('')),
        getValues: () => careRows.slice(row - 1, row - 1 + count).map(values => values.slice(col - 1, col - 1 + width)),
        getValue: () => careRows[row - 1][col - 1] || '',
        setValue: value => {
          if (failFirstSheetWrite && col === 24) { failFirstSheetWrite = false; writes++; throw new Error('simulated sheet write failure'); }
          careRows[row - 1][col - 1] = value; rows[col] = value; writes++;
        },
        setValues: values => { values[0].forEach((value, index) => { careRows[row - 1][col - 1 + index] = value; }); }
      };
    }
  };
  const dogId = '10000000-0000-4000-8000-000000000001';
  const stayId = '00000000-0000-4000-8000-000000000001';
  const bookingHeaders = ['Timestamp','Dog Name','Breed','Start Date','End Date','Owner','Phone','x','x','Notes','x','Type','Dog ID','Stay ID'];
  const bookingRows = [bookingHeaders, ['', 'Milo', '', '2026-09-01', '2026-09-05', '', '', '', '', '', '', 'Boarding', dogId, stayId]];
  const context = {
    Date, JSON, Object, String, Error, PropertiesService: { getScriptProperties: () => ({
      getProperty: key => receipts[key] || null,
      setProperty: (key, value) => { receipts[key] = value; },
      getProperties: () => ({ ...receipts }),
      deleteProperty: key => { delete receipts[key]; }
    }) },
    LockService: { getScriptLock: () => ({ tryLock:()=>true, waitLock() {}, releaseLock() {} }) },
    getBelongingsSheet_: () => sheet,
    findBelongingsRow_: (_sheet, key) => key === stayKey ? 2 : -1,
    getBelongingsHeaders_: () => careHeaders.slice(0, 34),
    makeGuestStayKey_: (name, start, end) => `${String(name).trim().toLowerCase()}|${start}|${end}`,
    validStayIdV11225_: value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '')),
    getTargetSheet_: () => ({ getDataRange: () => ({ getValues: () => bookingRows }) }),
    assertWaffleActionAllowedDuringMaintenance_() {},
    belongingsPhotoDateKey_: value => value instanceof Date ? value.toISOString().slice(0, 10) : String(value),
    saveBelongingsPhoto_: data => {
      const prior = Object.values(context.driveFiles).find(file => file.name === data.uploadSuffix);
      if (prior) return prior;
      created++;
      const photo = { id: `drive-${created}`, name: data.uploadSuffix, label: data.photoLabel, privateOnly: !!data.privateOnly };
      context.driveFiles.push(photo);
      return photo;
    },
    intakeSubmissionTokenHash_: value => require('node:crypto').createHash('sha256').update(value).digest('hex'),
    console, driveFiles: [],
    parsePhotosJson_: value => JSON.parse(value || '[]'),
    SpreadsheetApp: { flush() {} },
    logAuditEvent_() {},
    touchWaffleDataVersion_() {}
  };
  vm.createContext(context);
  vm.runInContext([
    fs.readFileSync('apps-script/CareRecordsPostgres.js', 'utf8'), identitySource,
    extract('getPhotoUploadReceiptKey_'), extract('getPhotoUploadReceiptRecord_'), extract('setPhotoUploadReceipt_'),
    extract('parseDogPhotoJson_'), extract('parseV108DogPhotoGalleryJson_'), extract('normalizeV108DogPhotoGallery_'),
    extract('uploadBelongingsPhotoFromHtml'), extract('uploadBelongingsPhotoLocked_'),
    extract('profileGalleryForUpload_'), extract('recoverProfilePhoto_'), extract('getBelongingsPhotoUploadReceipt'),
    extract('intakeSubmissionWithScriptLock_'), extract('recoverPendingMedia_')
  ].join('\n'), context);
  return { context, rows, stayKey, stayId, dogId, get created() { return created; }, get writes() { return writes; } };
}

function verifiedOfflineUploadHarness() {
  const h=uploadHarness(), ctx=h.context, sheet=ctx.getBelongingsSheet_();
  const props=ctx.PropertiesService.getScriptProperties();
  const store={mode:'postgres',epoch:'sample',key:'PALZ_CARE_RECORDS_STORAGE',targets:{care:['book','care',1]}};
  sheet.getParent=()=>({getId:()=>'book'});
  sheet.getName=()=>'care';
  sheet.getSheetId=()=>1;
  sheet.getMaxRows=()=>100;
  ctx.Utilities={newBlob:value=>({getBytes:()=>Buffer.from(value)})};
  ctx.canonicalStayMutationPayloadV11225_=value=>ctx.intakeSubmissionTokenHash_(JSON.stringify(value));
  vm.runInContext(fs.readFileSync('apps-script/BookingRecordsPostgres.js','utf8'),ctx);
  ctx.carePgSettings_=()=>store;
  ctx.bookingRecordsStore_=()=>({mode:'postgres'});
  ctx.stayOpOutageCheck_=()=>({verified:true});
  ctx.bookingPgQuery_=()=>{throw Object.assign(new Error('Sample offline'),{outage:true});};
  ctx.bookingRecordPublishProofs_(props,store.key,{epoch:store.epoch,hashes:{}},{care:ctx.bookingRecordGrid_(sheet)});
  return h;
}

module.exports = {extract,uploadHarness,verifiedOfflineUploadHarness};
