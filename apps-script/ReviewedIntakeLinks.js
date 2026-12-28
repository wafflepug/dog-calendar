// Owner-only repair. The five reviewed source rows are fixed, and only the
// two identity columns may change. No booking or intake is created.
function verifyReviewedIntakeLinks() {
  return reviewedIntakeLinks_(false);
}

function linkReviewedIntakes() {
  return reviewedIntakeLinks_(true);
}

function reviewedIntakeLinks_(apply) {
  return bookingPgOwnerLock_(function(props) {
    var targets = [
      [2,'Waffle','#00001','2026-01-01','2026-12-31','2027-12-31',2,152],
      [3,'Appu','#00031','2026-08-13','2026-09-07','2026-09-06',32,280],
      [5,'Ralph','#00056','2026-08-22','2026-09-13','2026-09-20',34,339],
      [16,'Milo','#00051','2026-12-06','2026-12-11','2026-12-10',97,802],
      [20,'Teddy &Lucky','#00054','2026-09-25','2026-10-05','2026-10-07',101,458]
    ];
    var deleted = [6,10,11,12,17,28,35,36,40,42,48];
    var store = carePgSettings_('records'), books = bookingRecordsStore_(), audit = auditPgStore_();
    if (store.mode !== 'postgres' || !books || books.mode !== 'postgres' || !audit || audit.mode !== 'postgres' ||
        props.getProperty(store.key+'_PENDING') || props.getProperty(BOOKING_RECORDS_KEY_+'_PENDING') ||
        props.getProperty(AUDIT_PG_KEY_+'_PENDING')) throw Error('Storage must be active and fully verified.');
    var tables = carePgTables_('records'), sheet = tables.intake.sheet, main = getTargetSheet_();
    carePgCheckTables_(store,tables);
    bookingRecordCompare_(books,bookingRecordTables_());
    var bookings = main.getDataRange().getValues();
    var history = auditPgPlans_(audit).map(function(plan){return bookingRecordRestoreCells_(plan.cells);});
    function intakeRows() {
      var rows = carePgSavedRows_(store,tables).filter(function(plan){return plan.kind === 'intake';});
      var current = carePgTableRows_('intake',tables.intake);
      if (JSON.stringify(rows.map(function(p){return p.cells;})) !== JSON.stringify(current.map(function(p){return p.cells;})) ||
          rows.some(function(p,i){return p.row !== i+2;})) throw Error('Intake journal and Sheets differ.');
      return rows.map(function(p){return p.cells;});
    }
    var original = intakeRows(), expected = JSON.parse(JSON.stringify(original));
    var changes = [], result = [];
    targets.forEach(function(t) {
      var row = t[0], record = intakeRowToObject_(bookingRecordRestoreCells_(original[row-2]),row);
      var candidates = bookings.map(function(line,index) {
        if (!index || line[1] !== t[1] || String(line[14]) !== t[2]) return null;
        return {row:index+1,booking:intakeBookingSnapshotFromValues_(bookings,index,{mainSheet:main}),
          dog:v108DogIdentityAt_(bookings,index).dogId};
      }).filter(function(item){return item && item.booking.startDate === t[3] && item.booking.endDate === t[5];});
      var event = history[t[7]-2], before = JSON.parse(event[9]), after = JSON.parse(event[10]);
      var match = candidates[0], booking = match && match.booking;
      function equal(a,b){return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();}
      if (candidates.length !== 1 || !validStayIdV11225_(booking.stayId) || !validStayIdV11225_(match.dog) ||
          !isConfirmedStayBookingTypeV11225_(booking.bookingType) ||
          record.dogName !== t[1] || record.startDate !== t[3] || record.endDate !== t[4] || record.bookingRow !== t[6] ||
          !equal(record.breed,booking.breed) || !equal(record.ownerName,booking.ownerName) || !record.ownerName ||
          !record.token || original.filter(function(c){return c[4] === record.token;}).length !== 1 ||
          event[3] !== 'Booking Dates Moved' || before.dogName !== t[1] || after.dogName !== t[1] ||
          before.startDate !== t[3] || after.startDate !== t[3] || before.endDate !== t[4] || after.endDate !== t[5] ||
          (before.stayId && before.stayId !== booking.stayId) || (after.stayId && after.stayId !== booking.stayId) ||
          (before.dogId && before.dogId !== match.dog) || (after.dogId && after.dogId !== match.dog) ||
          intakeBookingRowByStableIds_(main,booking.stayId,match.dog,bookings) !== match.row ||
          original.some(function(c,i){return i !== row-2 && equal(c[18],booking.stayId);})) {
        throw Error('Review the booking or evidence for intake row '+row+'.');
      }
      var linked = record.stayId === booking.stayId && record.dogId === match.dog;
      if (!linked && (record.stayId || record.dogId)) throw Error('An existing intake identity conflicts at row '+row+'.');
      if (!linked) changes.push({row:row,stay:booking.stayId,dog:match.dog});
      expected[row-2][18] = booking.stayId;
      expected[row-2][19] = match.dog;
      result.push({row:row,pet:t[1],booking:match.row,linked:linked});
    });
    if (apply) {
      changes.forEach(function(change){
        carePgWrite_('intake',sheet,change.row,{19:change.stay,20:change.dog});
      });
      if (changes.length) touchWaffleDataVersion_('directory');
    }
    var saved = intakeRows();
    if (JSON.stringify(saved) !== JSON.stringify(apply ? expected : original)) throw Error('Unexpected changes to intake rows.');
    result.forEach(function(item){
      var record = intakeRowToObject_(bookingRecordRestoreCells_(saved[item.row-2]),item.row);
      if (!record.stayId) return;
      var linked = findIntakeRecordByStableStayId_(sheet,record.stayId,record.dogId);
      var resolved = resolveIntakeBookingForRecord_(main,bookings,linked,[]);
      var tokenRecord = findIntakeRecordByToken_(sheet,record.token);
      if (!tokenRecord || tokenRecord.row !== item.row || linked.row !== item.row ||
          resolved.row !== item.booking || resolved.method !== 'stable-identifiers') {
        throw Error('Intake link verification failed at row '+item.row+'.');
      }
      item.linked = true;
    });
    var untouched = deleted.map(function(n){return saved[n-2];});
    var report = {links:result,changed:apply ? changes.length : 0,deletedRecords:untouched.length,
      deletedProof:canonicalStayMutationPayloadV11225_(untouched),otherRowsUnchanged:true};
    console.log(JSON.stringify(report));
    return report;
  });
}
