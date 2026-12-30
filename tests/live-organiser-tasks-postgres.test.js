const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync,writeFileSync} = require('node:fs');
const {randomUUID} = require('node:crypto');
const vm = require('node:vm');

const source = ['OrganiserTasksPostgres.js','V11115Organiser.js'].map(file=>readFileSync('apps-script/'+file,'utf8')).join('\n');
const headers=['ID','Type','Title','Stay Key','Dog Name','Value JSON','Updated At'];
const stamp='2027-01-07T07:00:00.000Z';
const row=(id,type,title,value={})=>[id,type,title,'','',JSON.stringify(value),stamp];
const shelf=row('shelf-1','shelf','Sample shelf',{slots:2});
const task=row('task-a','task','Sample water bowls',{repeat:'daily',completedDates:['2027-01-06']});
const old=row('task-old','task','Sample packing task',{done:false});
const check=row('checklist-a','arrival_checklist','Sample arrival',{intake:true});
const copy=value=>JSON.parse(JSON.stringify(value));

function harness(initial=[task,shelf,old,check]) {
  const h={sheet:[headers,...copy(initial)],properties:{},db:null,revision:null,queries:[],locks:0,fences:new Set(),otherWrites:0};
  const props={getProperty:key=>h.properties[key],setProperty:(key,val)=>{h.properties[key]=val;},deleteProperty:key=>{delete h.properties[key];}};
  h.properties.PALZ_ORGANISER_TASKS_POSTGRES_PASSWORD='a'.repeat(64);
  h.properties.PALZ_ORGANISER_TASKS_POSTGRES_KEY='b'.repeat(64);
  const book={getSheetByName:()=>sheet,getId:()=> 'test-book'};
  function cells(r,c,rows,width) {
    return Array.from({length:rows},(_,i)=>Array.from({length:width},(_,j)=>h.sheet[r+i-1]?.[c+j-1] ?? ''));
  }
  const sheet={
    getSheetId:()=>17,getParent:()=>book,
    getLastRow:()=>h.sheet.findLastIndex(row=>row.some(value=>value!==''))+1,
    getLastColumn:()=>7,getMaxRows:()=>100,
    getProtections:()=>Array.from(h.fences,n=>({
      getDescription:()=> 'Palz Stay Organiser task rollback fence',isWarningOnly:()=>false,
      addEditor(){},getEditors:()=>[],canDomainEdit:()=>false,setWarningOnly(){},
      getRange:()=>({getA1Notation:()=> 'A'+n+':G'+n}),remove:()=>h.fences.delete(n)
    })),
    appendRow(row){h.sheet.push(copy(row));h.otherWrites++;},
    deleteRow(n){h.sheet.splice(n-1,1);h.otherWrites++;},
    getRange(r,c,rows,width) {
      return {getValues:()=>cells(r,c,rows,width),getDisplayValues:()=>cells(r,c,rows,width).map(row=>row.map(String)),
        getA1Notation:()=> 'A'+r+':G'+r,
        getFormulas:()=>Array.from({length:rows},(_,i)=>Array(width).fill(h.formulaRow===r+i?'=1':'')),
        protect() {h.fences.add(r);return {setDescription(){return this;},addEditor(){},getEditors:()=>[],
          canDomainEdit:()=>false,setWarningOnly(){}};},
        setValues(next){
          h.sheet[r-1]=copy(next[0]);
          if(h.fault==='readback'){h.sheet[r-1][2]='Tampered readback';h.fault=null;}
          if(h.fault==='partial'){h.fault=null;throw Error('interrupted write');}
        },
        clearContent(){h.sheet[r-1]=Array(7).fill('');}
      };
    }
  };
  const ctx=vm.createContext({Date,console:{log(){}},processSheetAction_(){},
    PropertiesService:{getScriptProperties:()=>props},
    LockService:{getScriptLock:()=>({waitLock(){h.locks++;},releaseLock(){h.locks--;}})},
    SpreadsheetApp:{ProtectionType:{RANGE:'range'},getActiveSpreadsheet:()=>book,flush(){}},
    Session:{getEffectiveUser:()=>({getEmail:()=> 'synthetic@example.test'})},Utilities:{getUuid:randomUUID},
    reminderWithOwnerLock_:operation=>operation(props)
  });
  vm.runInContext(source,ctx);
  ctx.waffleNeonQuery_=(_,__,sql,params)=>{
    h.queries.push({sql,params:copy(params)});
    if(h.offline)throw Error('offline');
    if(sql.includes('organiser-preflight'))return [{proof:'organiser-preflight',allowed:'t'}];
    if(sql.startsWith('WITH current_tasks'))return [{epoch:h.db.epoch,rows:JSON.stringify(h.db.rows)}];
    if(sql.startsWith('SELECT revision'))return h.db?[{revision:String(h.revision),state:JSON.stringify(h.db)}]:[];
    if(sql.startsWith('INSERT')){h.db=JSON.parse(params[0]);h.revision=(h.revision ?? -1)+1;return [{revision:h.revision}];}
    if(sql.startsWith('UPDATE')&&h.revision===params[0]){h.db=JSON.parse(params[1]);h.revision++;return [{revision:h.revision}];}
    return [];
  };
  return {ctx,h,props};
}

function edit(ctx,id,value,extra={}) {
  const existing=ctx.getOrganiserV11115_().items.find(item=>item.id===id);
  return {action:'save_organiser_item',id,type:'task',title:existing?.title || 'Sample new task',value,
    taskStorage:'postgres',taskRevision:existing?.taskRevision || '',taskMutationId:randomUUID(),...extra};
}

test('cutover seeds only task records and ordinary organiser writes keep their Sheets paths',()=>{
  const {ctx,h}=harness();
  assert.equal(ctx.verifyLiveOrganiserTasksPostgres().postgresReady,true);
  assert.equal(ctx.cutoverLiveOrganiserTasksPostgres().taskRows,2);
  assert.deepEqual(h.sheet.slice(1),[task,shelf,old,check]);
  assert.deepEqual([...h.fences],[2,4]);
  assert.equal(ctx.saveOrganiserItemV11115_({id:shelf[0],type:'shelf',title:'Changed shelf',value:{slots:3}}).result,'success');
  assert.equal(ctx.getOrganiserV11115_().items.find(item=>item.id===shelf[0]).title,'Changed shelf');
  assert.equal(ctx.deleteOrganiserItemV11115_({id:check[0]}).deleted,true);
  assert.equal(h.db.rows.length,2);
  h.offline=true;
  assert.equal(ctx.getOrganiserV11115_().tasksUnavailable,true);
  assert.equal(ctx.saveOrganiserItemV11115_({id:'floorplan-a',type:'floorplan',title:'Sample plan'}).result,'success');
});

test('creation, daily check-offs and deletion are versioned, idempotent and cannot write to Sheets on outage',()=>{
  const {ctx,h}=harness();
  ctx.cutoverLiveOrganiserTasksPostgres();
  const input=edit(ctx,'task-a',{repeat:'daily',completedDates:['2027-01-06','2027-01-07']});
  const first=ctx.saveOrganiserItemV11115_(input);
  assert.equal(ctx.saveOrganiserItemV11115_(input).duplicate,true);
  assert.equal(first.item.taskRevision,ctx.getOrganiserV11115_().items.find(item=>item.id==='task-a').taskRevision);
  assert.throws(()=>ctx.saveOrganiserItemV11115_({...input,value:{done:true}}),/different request/);
  assert.throws(()=>ctx.saveOrganiserItemV11115_({...input,taskMutationId:randomUUID()}),/task changed/);
  assert.throws(()=>ctx.saveOrganiserItemV11115_({...input,taskStorage:undefined}),/storage changed/);
  const fresh=ctx.saveOrganiserItemV11115_(edit(ctx,'task-new',{done:false})).item;
  const remove={type:'task',id:fresh.id,taskStorage:'postgres',taskRevision:fresh.taskRevision,taskMutationId:randomUUID()};
  assert.equal(ctx.deleteOrganiserItemV11115_(remove).deleted,true);
  assert.equal(ctx.deleteOrganiserItemV11115_(remove).duplicate,true);
  h.offline=true;
  assert.throws(()=>ctx.saveOrganiserItemV11115_({...input,taskMutationId:randomUUID()}),/temporarily unavailable/);
  assert.deepEqual(h.sheet.slice(1),[task,shelf,old,check]);
});

test('rollback restores current tasks and leaves non-task edits and row positions alone',()=>{
  const {ctx,h}=harness();
  ctx.cutoverLiveOrganiserTasksPostgres();
  ctx.saveOrganiserItemV11115_(edit(ctx,'task-a',{done:true}));
  ctx.saveOrganiserItemV11115_(edit(ctx,'task-new',{repeat:'daily',completedDates:['2027-01-07']}));
  const removed=ctx.getOrganiserV11115_().items.find(item=>item.id===old[0]);
  ctx.deleteOrganiserItemV11115_({id:old[0],type:'task',taskStorage:'postgres',taskRevision:removed.taskRevision,taskMutationId:randomUUID()});
  ctx.saveOrganiserItemV11115_({id:shelf[0],type:'shelf',title:'Updated shelf',value:{slots:3}});
  const kept=copy(h.sheet[2]);
  const receipt=ctx.rollbackLiveOrganiserTasksToSheets();
  assert.equal(receipt.verified,true);
  assert.equal(receipt.taskRows,2);
  assert.equal(receipt.otherRows,2);
  assert.deepEqual(h.sheet[2],kept);
  assert.deepEqual(h.sheet[4],check);
  assert.equal(h.sheet[3].every(x=>x===''),true);
  assert.equal(ctx.getOrganiserV11115_().items.find(item=>item.id==='task-new').value.completedDates[0],'2027-01-07');
  ctx.saveOrganiserItemV11115_({id:'task-after',type:'task',title:'Sheets follow-up'});
  assert.equal(ctx.rollbackLiveOrganiserTasksToSheets().alreadyOnSheets,true);
  assert.equal(h.sheet.at(-1)[0],'task-after');
  assert.throws(()=>ctx.saveOrganiserItemV11115_(edit(ctx,'task-after',{})),/storage changed/);
  if(process.env.PALZ_ORGANISER_SAMPLE_SQL_CAPTURE)writeFileSync(process.env.PALZ_ORGANISER_SAMPLE_SQL_CAPTURE,JSON.stringify(h.queries));
});

test('changed task cells or formula stop rollback with competing task writes paused',()=>{
  for(const change of [h=>{h.sheet[1][2]='Owner change';},h=>{h.formulaRow=2;}]){
    const {ctx,h}=harness();
    ctx.cutoverLiveOrganiserTasksPostgres();
    const input=edit(ctx,'task-a',{done:true});
    ctx.saveOrganiserItemV11115_(input);
    change(h);
    assert.throws(()=>ctx.rollbackLiveOrganiserTasksToSheets(),/changed|formula/);
    assert.throws(()=>ctx.saveOrganiserItemV11115_(input),/paused/);
    assert.equal(ctx.organiserTaskStore_().mode,'rollback');
    assert.equal(ctx.saveOrganiserItemV11115_({id:'floorplan-after',type:'floorplan',title:'Still writable'}).result,'success');
  }
});

test('a partially applied restore can resume and altered readback keeps task writes paused',()=>{
  const {ctx,h}=harness();
  ctx.cutoverLiveOrganiserTasksPostgres();
  ctx.saveOrganiserItemV11115_(edit(ctx,'task-a',{done:true}));
  ctx.saveOrganiserItemV11115_(edit(ctx,'task-new',{done:true}));
  h.fault='partial';
  assert.throws(()=>ctx.rollbackLiveOrganiserTasksToSheets(),/interrupted/);
  assert.equal(ctx.organiserTaskStore_().mode,'rollback');
  assert.equal(ctx.rollbackLiveOrganiserTasksToSheets().verified,true);
  const corrupt=harness();
  corrupt.ctx.cutoverLiveOrganiserTasksPostgres();
  corrupt.ctx.saveOrganiserItemV11115_(edit(corrupt.ctx,'task-a',{done:true}));
  corrupt.h.fault='readback';
  assert.throws(()=>corrupt.ctx.rollbackLiveOrganiserTasksToSheets(),/failed readback/);
  assert.equal(corrupt.ctx.organiserTaskStore_().mode,'rollback');
});

test('offline Organiser changes preserve non-task rows and reject stale edits',()=>{
  const {ctx,h}=harness();
  ctx.cutoverLiveOrganiserTasksPostgres();
  const control=require('./fixtures/outage-mirrors')(ctx,'tasks');
  control.offline=true;
  const data=edit(ctx,'task-a',{done:true});
  ctx.processOrganiserTaskPgMutation_(data,'task-a',row('task-a','task','Sample water bowls',{done:true}));
  assert.throws(()=>ctx.processOrganiserTaskPgMutation_({...data,taskMutationId:randomUUID()},'task-a',null),/changed/);
  assert.equal(ctx.getOrganiserV11115_().items.find(item=>item.id==='task-a').value.done,true);
  control.offline=false;
  ctx.outageMaintenance_();
  assert.equal(ctx.verifyLiveOutageMirrors().tasks.verified,true);
  assert.equal(h.otherWrites,0);
});
