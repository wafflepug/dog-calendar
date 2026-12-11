// Return marks belong to a particular stay and inventory entry, independent of its intake.
var BELONGINGS_RETURN_HEADERS_ = ["Stay ID", "Dog ID", "Returned items JSON"];

function belongingsReturnState_(id) {
  var book = getTargetSheet_().getParent(), sheet = book.getSheetByName("Stay_Belongings_Returns");
  var state = {sheet:sheet, book:book, row:0, marks:{}};
  if (!sheet || !sheet.getLastRow()) return state;
  var rows = sheet.getRange(1, 1, sheet.getLastRow(), 3).getValues();
  if (JSON.stringify(rows[0]) !== JSON.stringify(BELONGINGS_RETURN_HEADERS_)) throw new Error("Belongings return records need review.");
  rows.slice(1).forEach(function(row, index) {
    if (row[0] !== id.stayId) return;
    if (state.row || row[1] !== id.dogId) throw new Error("This stay has conflicting belongings return records.");
    state.row = index + 2;
    state.marks = JSON.parse(row[2]);
  });
  return state;
}

// Mutations run inside processSheetAction_'s script lock. Recheck the specific
// item's identity and revision so staff returning different items never overwrite each other.
function belongingsReturns_(data, write) {
  var id = careRoutineLogResolveStay_(data, write);
  var record = getGuestBelongingsDetail_(id.stayKey), identity = record.identity || {};
  if ((identity.stayId && identity.stayId.toLowerCase() !== id.stayId) ||
      (identity.dogId && identity.dogId.toLowerCase() !== id.dogId)) throw new Error("Belongings do not match this stay.");
  var state = belongingsReturnState_(id);
  var items = BELONGINGS_ITEM_CONFIG_.reduce(function(list, field) {
    var saved = record.items[field.key] || {}, description = String(saved.description || "").trim();
    if (!saved.present && !description) return list;
    var signature = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      JSON.stringify([field.key, !!saved.present, description]), Utilities.Charset.UTF_8));
    var mark = state.marks[field.key];
    var current = mark && mark.signature === signature ? mark : {};
    list.push({key:field.key, label:field.label, present:!!saved.present, description:description, signature:signature,
      returned:current.returned === true, revision:current.revision || ""});
    return list;
  }, []);
  if (write) {
    var item = items.find(function(entry) { return entry.key === data.itemKey; });
    if (!item || item.signature !== data.signature || typeof data.returned !== "boolean" || typeof data.expectedRevision !== "string") {
      throw new Error("This inventory item changed. Refresh the checklist.");
    }
    if (item.returned !== data.returned) {
      if (item.revision !== data.expectedRevision) throw new Error("This item was updated by another sitter. Refresh the checklist.");
      item.returned = data.returned;
      item.revision = Utilities.getUuid();
      state.marks[item.key] = {signature:item.signature, returned:item.returned, revision:item.revision};
      var sheet = state.sheet || state.book.insertSheet("Stay_Belongings_Returns");
      if (!sheet.getLastRow()) sheet.appendRow(BELONGINGS_RETURN_HEADERS_);
      var row = [id.stayId, id.dogId, JSON.stringify(state.marks)];
      if (state.row) sheet.getRange(state.row, 1, 1, 3).setValues([row]);
      else sheet.appendRow(row);
      SpreadsheetApp.flush();
    }
  }
  return {result:"success", stayId:id.stayId, dogId:id.dogId, stayKey:id.stayKey, items:items, photos:record.photos || []};
}
