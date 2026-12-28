const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {createHash,randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');

test('audit cutover preserves older intake matches and interrupted rollback blocks competing edits', () => {
  const read = name => readFileSync('apps-script/'+name+'.js','utf8');
  const props = new Map(), journal = [], sheets = new Map();
  const property = {getProperty:key=>props.get(key),setProperty:(key,value)=>props.set(key,value),
    deleteProperty:key=>props.delete(key)};
  const book = {getId:()=>'sample', getSheetByName:name=>sheets.get(name)};
  function sheet(name,rows) {
    const target = {getParent:()=>book,getName:()=>name,getSheetId:()=>name,getLastRow:()=>rows.length,
      getDataRange:()=>target.getRange(1,1,rows.length,rows[0].length),
      getRange:(first,column,count,width)=>({
        getValues:()=>Array.from({length:count},(_,i)=>rows[first+i-1]?.slice() || Array(width).fill('')),
        getFormulas:()=>Array.from({length:count},()=>Array(width).fill('')),
        setValues:values=>{rows[first-1]=values[0];}
      })};
    sheets.set(name,target);
    return target;
  }
  const ctx = {Date,console,PropertiesService:{getScriptProperties:()=>property},SpreadsheetApp:{flush(){}},
    Utilities:{getUuid:randomUUID,computeDigest:(_,value)=>createHash('sha256').update(value).digest(),
      base64EncodeWebSafe:bytes=>bytes.toString('base64url'),DigestAlgorithm:{SHA_256:1},Charset:{UTF_8:1}},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})}};
  runInNewContext(['Code','CareRoutineLog','StableStayIdentity','CareRecordsPostgres','BookingRecordsPostgres','AuditHistoryPostgres'].map(read).join('\n'),ctx);
  ctx.bookingPgOwnerLock_=fn=>fn(property);
  ctx.bookingPgPreflight_=()=>{};
  ctx.touchWaffleDataVersion_=()=>{};
  ctx.bookingPgQuery_=(sql,args)=>{
    if (sql.startsWith('INSERT INTO palz_booking_writes.epochs')) return [{epoch:args[0]}];
    if (sql.startsWith('INSERT')) return JSON.parse(args[1]).map(({id,payload})=>{
      journal.push({mutation_id:id,plan:payload});
      return {mutation_id:id};
    });
    return journal.filter(r=>!args[1] || r.mutation_id.split('_')[2]===args[1]).reverse().slice(0,args[2]||undefined);
  };
  const rows = [
    [
      "2026-10-15T09:00:00Z",
      "sample-move",
      "Boarding",
      "Booking Dates Moved",
      "Sample Milo",
      "Boarding",
      "Bookings!A2",
      "Extended one day",
      "End Date",
      "{\"stayId\":\"00000000-0000-4000-8000-0000000000a1\",\"dogId\":\"00000000-0000-4000-8000-0000000000a2\",\"dogName\":\"Sample Milo\",\"startDate\":\"2026-11-01\",\"endDate\":\"2026-11-10\"}",
      "{\"stayId\":\"00000000-0000-4000-8000-0000000000a1\",\"dogId\":\"00000000-0000-4000-8000-0000000000a2\",\"dogName\":\"Sample Milo\",\"startDate\":\"2026-11-01\",\"endDate\":\"2026-11-11\"}",
      "Sample",
      "Sample sitter"
    ],
    [
      "2026-10-15T09:01:00Z",
      "sample-early",
      "Stay changes",
      "Care details",
      "Sample Milo",
      "",
      "00000000-0000-4000-8000-0000000000a1|00000000-0000-4000-8000-0000000000a2",
      "",
      "Feeding",
      "",
      "{\"changes\":[{\"label\":\"Feeding\",\"before\":\"7am\",\"after\":\"8am\"}]}",
      "Sample",
      "Sample sitter"
    ],
    [
      "2026-10-15T09:01:00Z",
      "sample-other",
      "Stay changes",
      "Care details",
      "Sample Milo",
      "",
      "00000000-0000-4000-8000-0000000000b1|00000000-0000-4000-8000-0000000000b2",
      "",
      "Feeding",
      "",
      "{\"changes\":[{\"label\":\"Feeding\",\"before\":\"9am\",\"after\":\"10am\"}]}",
      "Sample",
      "Sample sitter"
    ],
    [
      "2026-10-15T09:01:00Z",
      "sample-latest",
      "Stay changes",
      "Care details",
      "Sample Milo",
      "",
      "00000000-0000-4000-8000-0000000000a1|00000000-0000-4000-8000-0000000000a2",
      "",
      "Feeding",
      "",
      "{\"changes\":[{\"label\":\"Feeding\",\"before\":\"8am\",\"after\":\"6pm\"}]}",
      "Sample",
      "Sample sitter"
    ]
  ];
  const before=JSON.parse(rows[0][9]), after=JSON.parse(rows[0][10]);
  const main=sheet('Bookings',[
    ['Timestamp','Dog Name','Breed','Start Date','End Date','Owner','Phone','Likes','Dislikes','Notes','Edit Link','Booking Type','Dog ID','Dog Number','Stay ID'],
    ['',after.dogName,'Pug',after.startDate,after.endDate,'','','','','','','Boarding',after.dogId,'',after.stayId]
  ]);
  ctx.getTargetSheet_=()=>main;
  const intake=Array(20).fill('');
  intake[5]='sample milo|2026-11-01|2026-11-10';
  intake[7]=before.dogName;
  intake[9]=before.startDate;
  intake[10]=before.endDate;
  intake[17]=2;
  sheet('Dog_Intake_Records',[ctx.INTAKE_HEADERS_,intake]);
  const grid=[ctx.AUDIT_LOG_HEADERS_,...rows.slice(0,2)];
  const audit=sheet('Audit_Log',grid);
  const result=ctx.cutoverLiveAuditHistoryPostgres();
  assert.equal(result.intakes.moved,1);
  assert.equal(ctx.readStayReviewChanges_(after).length,1);
  assert.equal(ctx.readAuditLogRecords_(1)[0].eventId,'sample-early');
  ctx.auditPgAppend_(rows[2]);
  const project=ctx.carePgProjection_;
  ctx.carePgProjection_=()=>{throw Error('interrupted');};
  assert.throws(()=>ctx.auditPgAppend_(rows[3]),/interrupted/);
  ctx.carePgProjection_=project;
  assert.throws(()=>ctx.auditPgAppend_(rows[3]),/paused/);
  grid[1][7]='Competing';
  assert.throws(()=>ctx.rollbackLiveAuditHistoryToSheets(),/Competing/);
  grid[1][7]='Extended one day';
  assert.equal(ctx.rollbackLiveAuditHistoryToSheets().intakes.moved,1);
  assert.equal(audit.getLastRow(),5);
  assert.deepEqual(structuredClone(grid.slice(1)),rows);
  assert.equal(ctx.readStayReviewChanges_(after).length,2);
  assert.equal(ctx.auditPgStore_(),null);
});
