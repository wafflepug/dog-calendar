/** @OnlyCurrentDoc */
const headers = ['Stay ID','Revision','Change ID','Saved at','Sale JSON'];
const host = 'ep-jolly-recipe-bkrluxsi.c-2.ap-southeast-2.aws.neon.tech';
function runSalesRollback() { return restoreSales(); }
function check(ok) { if (!ok) throw Error('Sample Sales verification stopped'); }
function locked(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) return 'Blocked competing edit';
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    check(book.getId() === '1jcTtwanWotbZYiLMd1aM1LPhSIUwu0l3AcyK7U47BJI' && book.getName() === 'Palz Stay sample private Sales — rollback drill');
    return work(book, PropertiesService.getDocumentProperties());
  } finally { lock.releaseLock(); }
}
function source() {
  const password = PropertiesService.getScriptProperties().getProperty('SAMPLE_SALES_NEON_PASSWORD');
  check(/^[a-f0-9]{64}$/.test(password));
  const url = 'postgresql://palz_sample_sales_reader:' + password + '@' + host + '/neondb?sslmode=require';
  let result;
  try {
    result = UrlFetchApp.fetch('https://' + host + '/sql', {method:'post',contentType:'application/json',followRedirects:false,muteHttpExceptions:true,
      headers:{'Neon-Connection-String':url,'Neon-Raw-Text-Output':'true'},payload:JSON.stringify({query:'SELECT payload FROM palz_sample_sales.snapshot',params:[]})});
  } catch (_) { throw Error('Sample reader unavailable'); }
  check(result.getResponseCode() === 200);
  const rows = JSON.parse(JSON.parse(result.getContentText()).rows[0].payload);
  check(rows.length === 4);
  const id = '00000000-0000-4000-8000-0000000000';
  rows.forEach((row,i) => {
    const n = i + 1;
    const payments = [];
    if (n >= 3) payments.push({cents:10000,date:'2026-01-01',method:'Cash'});
    if (n === 4) payments.push({cents:2500,date:'2026-01-02',method:'Cash',kind:'refund'});
    const sale = {dogName:'Sample Milo',startDate:'2026-01-01',endDate:'2026-01-03',channel:'direct',priceType:'nightly',rate:5000,total:10000,dueDate:'2026-01-03',payments:payments,expenses:0,bookkeepingNote:'Sample stay'};
    check(JSON.stringify(row) === JSON.stringify([id+(n===2?'b1':'a1'),id+'c'+n,id+'d'+Math.max(n,2),'2026-01-0'+n+'T10:00:00Z',JSON.stringify(sale)]));
  });
  return [headers].concat(rows);
}
function restoreSales() {
  return locked((book,props) => {
    const grid = source();
    const tab = book.getSheetByName('Palz_Private_Sales') || book.insertSheet('Palz_Private_Sales');
    const count = tab.getLastRow();
    check(count <= grid.length && tab.getLastColumn() <= 5);
    if (count) check(JSON.stringify(tab.getRange(1,1,count,5).getValues()) === JSON.stringify(grid.slice(0,count)));
    const state = props.getProperty('salesState');
    check(state !== 'verified' || count === grid.length);
    if (state !== 'verified') props.setProperty('salesState','paused');
    if (!tab.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) {
      const protection = tab.protect().setDescription('Sample sales rollback');
      protection.setWarningOnly(false);
      if (protection.canDomainEdit()) protection.setDomainEdit(false);
    }
    if (count < grid.length) tab.getRange(count+1,1,grid.length-count,5).setNumberFormat('@').setValues(grid.slice(count));
    SpreadsheetApp.flush();
    check(tab.getLastRow() === grid.length && tab.getLastColumn() === 5);
    check(JSON.stringify(tab.getRange(1,1,grid.length,5).getValues()) === JSON.stringify(grid));
    props.setProperty('salesState','verified');
    const verdict = 'Verified 25 cells, 4 revisions, 2 stays, payment 10000 cents, refund 2500 cents, net 7500 cents. Appended '+(grid.length-count)+' rows.';
    console.log(verdict);
    return verdict;
  });
}
function trySalesEdit() {
  const result = locked((book,props) => props.getProperty('salesState') ? 'Blocked by rollback state' : 'Sample edit allowed');
  console.log(result);
  return result;
}
