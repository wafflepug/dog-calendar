const AUDIT_TAB = 'Automated audit';
const AUDIT_KEY = 'sampleAuditRollback';
const AUDIT_HOST = 'ep-jolly-recipe-bkrluxsi.c-2.ap-southeast-2.aws.neon.tech';
const AUDIT_HEADERS = ["Timestamp","Event ID","Category","Action","Dog Name","Booking Type","Reference","Summary","Changed Fields","Before JSON","After JSON","Source","Actor"];

function auditRequire_(ok, message) {
  if (!ok) throw Error(message || 'Invalid sample audit evidence');
}

function auditLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) return {status:'blocked', reason:'competing write'};
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    auditRequire_(book.getId() === '1SALiKqp7UCbtaSpB9Dz5gJhx9U3HOkBRXKFJAorLpPc' &&
      book.getName() === 'Palz Stay sample audit history — rollback drill');
    const props = PropertiesService.getDocumentProperties();
    const state = JSON.parse(props.getProperty(AUDIT_KEY) || 'null');
    return work(book, state, next => props.setProperty(AUDIT_KEY, JSON.stringify(next)));
  } finally {lock.releaseLock();}
}

function auditSource_() {
  const password = PropertiesService.getScriptProperties().getProperty('SAMPLE_AUDIT_NEON_PASSWORD');
  auditRequire_(/^[a-f0-9]{64}$/.test(password), 'Reader missing');
  const connection = 'postgresql://palz_sample_audit_reader:' + password + '@' + AUDIT_HOST + '/neondb?sslmode=require';
  let response;
  try {
    response = UrlFetchApp.fetch('https://' + AUDIT_HOST + '/sql', {
      method:'post', contentType:'application/json', followRedirects:false, muteHttpExceptions:true,
      headers:{'Neon-Connection-String':connection, 'Neon-Raw-Text-Output':'true', 'Neon-Array-Mode':'false'},
      payload:JSON.stringify({query:'SELECT payload::text AS payload FROM palz_sample_audit_history.rollback_snapshot',params:[]})
    });
  } catch (_) {throw Error('Sample reader unavailable');}
  auditRequire_(response.getResponseCode() === 200, 'Sample reader unavailable');
  const raw = JSON.parse(response.getContentText()).rows[0].payload;
  const source = JSON.parse(raw);
  auditRequire_(source.open === false && source.checkpoint.length === 2 && source.events.length === 4 &&
    JSON.stringify(source.checkpoint) === JSON.stringify(source.events.slice(0,2)));
  const grid = [AUDIT_HEADERS,...source.events];
  auditRequire_(source.events.every((r,i) => r.length === 13 && r[1] === ['sample-move','sample-early','sample-other','sample-latest'][i] &&
    r[4] === 'Sample Milo' && r.every(cell => typeof cell === 'string' && !/^[=+@-]/.test(cell))));
  return {grid, digest:Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,raw))};
}

function auditProof_(grid) {
  const id = suffix => '00000000-0000-4000-8000-0000000000' + suffix;
  const [move,...changes] = grid.slice(1);
  const before = JSON.parse(move[9]), after = JSON.parse(move[10]);
  auditRequire_(move[3] === 'Booking Dates Moved' && move[6] === 'Bookings!A2' &&
    [before,after].every(x => x.stayId === id('a1') && x.dogId === id('a2') && x.dogName === 'Sample Milo' && x.startDate === '2026-11-01') &&
    before.endDate === '2026-11-10' && after.endDate === '2026-11-11');
  const history = changes.map(r => {
    auditRequire_(r[2] === 'Stay changes');
    return [r[6],JSON.parse(r[10]).changes[0].after];
  });
  const a = id('a1')+'|'+id('a2'), b = id('b1')+'|'+id('b2');
  auditRequire_(JSON.stringify(history) === JSON.stringify([[a,'8am'],[b,'10am'],[a,'6pm']]));
  return {legacyStay:after.stayId, dog:after.dogId, history:[2,1]};
}

function auditRead_(sheet) {
  const range = sheet.getDataRange();
  auditRequire_(range.getFormulas().every(r => r.every(f => !f)), 'Unexpected formula');
  return range.getValues();
}

function prepareAuditRollback() {
  const result = auditLock_((book,state,save) => {
    const {grid,digest} = auditSource_();
    auditProof_(grid);
    let sheet = book.getSheetByName(AUDIT_TAB);
    if (!state) {
      auditRequire_(!sheet, 'Existing sheet needs review');
      sheet = book.insertSheet(AUDIT_TAB);
      const protection = sheet.protect().setDescription('Sample audit replay');
      const owner = Session.getEffectiveUser();
      protection.addEditor(owner);
      protection.removeEditors(protection.getEditors().filter(e => e.getEmail() !== owner.getEmail()));
      if (protection.canDomainEdit()) protection.setDomainEdit(false);
      sheet.getRange(1,1,3,13).setNumberFormat('@').setValues(grid.slice(0,3));
      SpreadsheetApp.flush();
      auditRequire_(JSON.stringify(auditRead_(sheet)) === JSON.stringify(grid.slice(0,3)));
      save({phase:'sealed',sheetId:sheet.getSheetId(),digest});
    }
    return {status:'prepared',rows:2};
  });
  console.log(JSON.stringify(result));
}

function replayAuditRollback() { auditReplay_(false); }
function raceAuditRollback() { auditReplay_(true); }
function auditReplay_(race) {
  const result = auditLock_((book,state,save) => {
    const sheet = book.getSheetByName(AUDIT_TAB);
    auditRequire_(state && sheet && sheet.getSheetId() === state.sheetId &&
      sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).some(p => !p.isWarningOnly()), 'Protected checkpoint missing');
    const {grid,digest} = auditSource_();
    auditRequire_(digest === state.digest, 'Neon snapshot changed');
    auditProof_(grid);
    const verified = state.phase === 'verified';
    if (!verified) save({...state,phase:'replaying'});
    if (race) Utilities.sleep(12000);
    const current = auditRead_(sheet);
    auditRequire_(current.length >= 3 && current.length <= 5 && (!verified || current.length === 5) &&
      JSON.stringify(current) === JSON.stringify(grid.slice(0,current.length)), 'Competing edit detected');
    if (current.length < 5) {
      sheet.getRange(current.length+1,1,5-current.length,13).setNumberFormat('@').setValues(grid.slice(current.length));
      SpreadsheetApp.flush();
    }
    const saved = auditRead_(sheet);
    auditRequire_(JSON.stringify(saved) === JSON.stringify(grid), 'Readback mismatch');
    const proof = auditProof_(saved);
    save({...state,phase:'verified'});
    return {status:verified?'already-verified':'verified',rows:4,cells:65,...proof};
  });
  console.log(JSON.stringify(result));
}

function tryAuditEdit() {
  const result = auditLock_((book,state) => ({status:state?.phase === 'verified'?'read-only':'blocked'}));
  console.log(JSON.stringify(result));
}
