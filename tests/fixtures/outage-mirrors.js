const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {runInContext} = require('node:vm');

module.exports = function install(ctx, kind) {
  const props = ctx.PropertiesService.getScriptProperties();
  ctx.PropertiesService.getScriptProperties=()=>props;
  const original = props.getProperty;
  props.getProperty = key => original(key) ?? null;
  const cells = [];
  const fence = {
    setDescription(name){this.name=name;return this;},getDescription(){return this.name;},
    addEditor(){},getEditors(){return [];},canDomainEdit(){return false;},
    setWarningOnly(){},isWarningOnly(){return false;},getUnprotectedRanges(){return [];}
  };
  const book = {
    getId:()=> 'sample-book', getSheetByName:()=>book.sheet,
    insertSheet(){
      return book.sheet = {getSheetId:()=>80,getParent:()=>book,protect:()=>fence,
        getProtections:()=>[fence],hideSheet(){},getMaxRows:()=>1000,
        getRange(start,column,count){
          return {getValues:()=>cells[column].slice(0,count).map(value=>[value]),
            getFormulas:()=>Array.from({length:count},()=>['']),
            setValues(rows){cells[column]=rows.map(row=>row[0]);}};
        }};
    }
  };
  ctx.SpreadsheetApp.openById=()=>book;
  ctx.SpreadsheetApp.ProtectionType={SHEET:'sheet'};
  ctx.Session ||= {getEffectiveUser:()=>({getEmail:()=> 'example@test.invalid'})};
  ctx.Utilities.DigestAlgorithm={SHA_256:'SHA-256'};
  ctx.Utilities.computeDigest=(_,s)=>[...createHash('sha256').update(s).digest()];
  ctx.console={log(){},warn(){}};
  ctx.STAY_OP_OUTAGE_='outage';
  ctx.careActivityDigest_=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  runInContext(readFileSync('apps-script/OutageMirrors.js','utf8'),ctx);
  ctx.OUTAGE_MIRRORS_=[kind];
  const control={cells,offline:false,loseReply:false};
  const fn=kind==='reminders'?'getReminderPg_':'waffleNeonQuery_';
  const query=ctx[fn];
  ctx[fn]=(...args)=>{
    const sql=args[fn==='getReminderPg_'?0:2];
    if (control.offline) throw Object.assign(Error('Sample unavailable'),{code:'REMINDERS_UNAVAILABLE'});
    if (sql.startsWith('SELECT length')) return kind==='reminders'?{ready:64}:[{ready:64}];
    const result=query(...args);
    if (control.loseReply && /^(INSERT|UPDATE)/.test(sql)) {
      control.loseReply=false;
      throw Error('Reply lost');
    }
    return result;
  };
  ctx.outageMaintenance_();
  if (!ctx.outageMirror_(kind)) throw Error('Sample mirror failed to initialise');
  return control;
};
