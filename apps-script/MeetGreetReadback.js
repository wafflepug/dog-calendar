// Reconcile only a committed appointment edit. Never overwrite a competing row.
function reconcileMeetGreetReadback() {
  return bookingPgOwnerLock_(function(props) {
    var key = BOOKING_RECORDS_KEY_+'_PENDING';
    var pending = JSON.parse(props.getProperty(key) || 'null');
    var store = bookingRecordsStore_(), tables = bookingRecordTables_(), sheet = tables.bookings;
    var latest = bookingRecordLatest_(store,'bookings').bookings;
    var op = latest.operation;
    if (!pending || pending.kind !== 'bookings' || !op || op.type !== 'edit' || op.prior !== pending.prior) {
      throw new Error('No matching pending booking edit.');
    }
    bookingRecordCheckTarget_(store,'bookings',sheet);
    var cols = stableStayHeadersV11225_(sheet,false);
    var expected = latest.grid[op.row-1];
    var id = expected[cols.mutationId-1], receipts = stayMutationReceiptSheetV11225_();
    var receipt = bookingPgReadReceipt_(receipts,id);
    if (!receipt || receipt.state !== 'pending' || !['update','update_meet_greet_schedule'].includes(receipt.action)) {
      throw new Error('No matching appointment receipt.');
    }
    var journal = bookingPgStore_(receipt.action), plan = bookingPgRead_(journal,id)[0];
    if (!plan || journal.mode !== 'postgres' || bookingPgEpochForReceipt_(receipt) !== journal.epoch ||
        plan.stayId !== expected[cols.stayId-1] || expected[11] !== 'Meet & Greet' ||
        receipt.stayId !== plan.stayId || receipt.digest !== plan.digest ||
        findStayRowByIdV11225_(sheet,plan.stayId) !== op.row) throw new Error('Appointment identity mismatch.');
    var actual = bookingRecordGrid_(sheet), differences = [];
    if (actual.length !== latest.grid.length) throw new Error('Booking count changed.');
    actual.forEach(function(row,i) {
      if (row.length !== expected.length) throw new Error('Booking width changed.');
      row.forEach(function(cell,j) {
        var target = latest.grid[i][j];
        if (JSON.stringify(cell) === JSON.stringify(target)) return;
        differences.push({row:i+1,column:j+1,expected:typeof target,actual:typeof cell});
      });
    });
    console.log(JSON.stringify({differences:differences.slice(0,8),count:differences.length}));
    var saved = bookingLifecycleCells_(sheet,op.row,expected.length);
    if (!bookingLifecycleMatches_(saved,plan.snapshot.after,plan.snapshot) ||
        differences.some(function(diff) {
          var index = diff.column-1;
          return diff.row !== op.row || ![3,4].includes(index) ||
            typeof expected[index] !== 'string' || !actual[op.row-1][index].date ||
            normalizeDateValue_(saved[index]) !== expected[index];
        })) throw new Error('Unexpected booking difference. Writes remain paused.');
    if (differences.length) {
      bookingRecordCommit_(store,'bookings',actual,{type:'edit',row:op.row,prior:latest.id,before:latest.fingerprint});
    }
    bookingRecordCompare_(store,tables);
    var result = finishMeetPgWrite_(sheet,receipts,receipt,plan);
    if (bookingPgReadReceipt_(receipts,id).state !== 'succeeded') throw new Error('Receipt did not verify.');
    props.deleteProperty(key);
    console.log(JSON.stringify({verified:true,day:result.booking.startDate,notes:result.booking.notes}));
  });
}
