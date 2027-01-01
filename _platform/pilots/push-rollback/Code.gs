/** @OnlyCurrentDoc */
const PUSH_TABS = {devices:'Push_Subscriptions',deliveries:'Push_Deliveries'};
const PUSH_STATE = 'samplePushRestore';

function pushCheck_(ok, message) {
  if (!ok) throw Error(message);
}

function pushLocked_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) return 'Blocked competing edit';
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    pushCheck_(book.getId() === PUSH_SAMPLE.bookId &&
      book.getName() === 'Palz Stay sample push rollback drill','Wrong sample workbook');
    const props = PropertiesService.getDocumentProperties();
    return work(book,props);
  } finally { lock.releaseLock(); }
}

function pushSource_() {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    PUSH_SAMPLE.payload,Utilities.Charset.UTF_8).map(b=>(b & 255).toString(16).padStart(2,'0')).join('');
  pushCheck_(digest === PUSH_SAMPLE.digest,'Snapshot changed');
  const grid = JSON.parse(PUSH_SAMPLE.payload);
  const ids = new Set();
  for (const row of grid.devices.slice(1)) {
    pushCheck_(row.length === 18 && /^sample-[a-z0-9-]+$/.test(row[2]) &&
      /^sample-install-[a-z0-9-]+$/.test(row[3]) && !ids.has(row[2]) &&
      row.slice(7,14).every(x=>typeof x === 'boolean'),'Invalid sample subscription');
    ids.add(row[2]);
  }
  const history = new Map();
  for (const row of grid.deliveries.slice(1)) {
    const [key,id,attempt,status,message] = row;
    const previous = history.get(key);
    pushCheck_(row.length === 6 && ids.has(id) && /^stay_advance_push_receipt_v1_[a-f0-9]{64}$/.test(key) &&
      attempt === (previous ? previous[2]+1 : 1) && (!previous || previous[1] === id && previous[3] === 'failed') &&
      ['failed','uncertain','delivered'].includes(status) &&
      (status === 'delivered' ? /^sample-message-[a-f0-9]+$/.test(message) : message === ''),'Invalid sample delivery');
    history.set(key,row);
  }
  return grid;
}

function pushRead_(sheet) {
  if (!sheet.getLastRow()) return [];
  const range = sheet.getDataRange();
  pushCheck_(range.getFormulas().every(row=>row.every(cell=>!cell)),'Unexpected formula');
  return range.getValues();
}

function pushProtect_(sheet) {
  const protection = sheet.protect().setDescription('Sample push rollback');
  const owner = Session.getEffectiveUser();
  protection.addEditor(owner);
  protection.removeEditors(protection.getEditors().filter(editor=>editor.getEmail() !== owner.getEmail()));
  if (protection.canDomainEdit()) protection.setDomainEdit(false);
}

function restorePushRollback() {
  const result = pushLocked_((book,props)=>{
    const grid = pushSource_();
    const saved = props.getProperty(PUSH_STATE);
    const state = saved ? JSON.parse(saved) : {digest:PUSH_SAMPLE.digest,tabs:{},phase:'restoring'};
    pushCheck_(state.digest === PUSH_SAMPLE.digest,'Different snapshot');
    const plans = [];
    for (const key of Object.keys(PUSH_TABS)) {
      const sheet = book.getSheetByName(PUSH_TABS[key]);
      const rows = sheet ? pushRead_(sheet) : [];
      pushCheck_(!sheet ? !state.tabs[key] : state.tabs[key] === sheet.getSheetId() &&
        sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).some(p=>!p.isWarningOnly()),'Unrecognised or unprotected tab');
      pushCheck_(JSON.stringify(rows) === JSON.stringify(grid[key].slice(0,rows.length)) &&
        (state.phase !== 'verified' || rows.length === grid[key].length),'Competing edit or missing row');
      plans.push({key,sheet,rows});
    }
    let appended = 0;
    for (const plan of plans) {
      const {key,rows} = plan;
      if (!plan.sheet) {
        plan.sheet = book.insertSheet(PUSH_TABS[key]);
        pushProtect_(plan.sheet);
        state.tabs[key] = plan.sheet.getSheetId();
        props.setProperty(PUSH_STATE,JSON.stringify(state));
      }
      const tail = grid[key].slice(rows.length);
      if (!tail.length) continue;
      const range = plan.sheet.getRange(rows.length+1,1,tail.length,grid[key][0].length);
      range.setNumberFormats(tail.map(row=>row.map(cell=>typeof cell === 'string' ? '@' : 'General')));
      range.setValues(tail);
      appended += tail.length;
    }
    SpreadsheetApp.flush();
    const restored = {};
    for (const {key,sheet} of plans) {
      restored[key] = pushRead_(sheet);
      pushCheck_(JSON.stringify(restored[key]) === JSON.stringify(grid[key]),'Push readback failed');
    }
    const receipts = new Map();
    for (const row of restored.deliveries.slice(1)) receipts.set(row[0],row);
    const counts = {delivered:0,uncertain:0,retryable:0};
    for (const [key,row] of receipts) {
      const status = row[3];
      if (status === 'failed') { counts.retryable++; continue; }
      const expected = JSON.stringify({expiresOn:row[5],delivered:status === 'delivered',status});
      const current = props.getProperty(key);
      pushCheck_(!current || current === expected,'Conflicting receipt');
      if (!current) props.setProperty(key,expected);
      pushCheck_(props.getProperty(key) === expected,'Receipt readback failed');
      counts[status]++;
    }
    state.phase = 'verified';
    props.setProperty(PUSH_STATE,JSON.stringify(state));
    return {verified:true,devices:restored.devices.length-1,deliveries:restored.deliveries.length-1,
      appended, ...counts};
  });
  console.log(JSON.stringify(result));
  return result;
}

function tryPushEdit() {
  const result = pushLocked_((book,props)=>props.getProperty(PUSH_STATE) ? 'Blocked by rollback state' : 'No active rollback');
  console.log(result);
  return result;
}
