/** Only the stay gallery is eligible for an owner message. */
function ownerUpdateStayPhotos_(data) {
  var stay = careRoutineLogResolveStay_(data, false);
  var record = getGuestBelongingsDetail_(stay.stayKey);
  var identity = record.identity || {};
  if (record.stayKey !== stay.stayKey ||
      identity.stayId && String(identity.stayId).toLowerCase() !== stay.stayId ||
      identity.dogId && String(identity.dogId).toLowerCase() !== stay.dogId) {
    throw new Error('This photo gallery no longer matches the selected stay.');
  }
  var result = {result:'success', stayKey:stay.stayKey, stayId:stay.stayId, dogId:stay.dogId};
  var photos = (record.stayPhotos || []).filter(function(photo) { return photo && photo.id; });
  if (!data.photoId) {
    result.photos = photos.map(function(photo) {
      return {id:String(photo.id), label:String(photo.label || 'Stay photo')};
    });
    return result;
  }
  var selected = photos.find(function(photo) { return photo.id === data.photoId; });
  if (!selected) throw new Error('That photo is no longer in this stay gallery.');
  var file = DriveApp.getFileById(selected.id);
  var access = file.getSharingAccess(), mimeType = file.getMimeType();
  if (file.isTrashed() || (access !== DriveApp.Access.ANYONE_WITH_LINK && access !== DriveApp.Access.ANYONE)) {
    throw new Error('This photo is unavailable for sharing.');
  }
  if (['image/jpeg','image/png','image/webp'].indexOf(mimeType) < 0 || file.getSize() > 8 * 1024 * 1024) {
    throw new Error('Choose a JPG, PNG or WebP photo up to 8 MB.');
  }
  result.photo = {id:selected.id, name:file.getName(), mimeType:mimeType, base64:Utilities.base64Encode(file.getBlob().getBytes())};
  return result;
}
