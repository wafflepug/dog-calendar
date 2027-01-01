// Keep only aggregate response sizes and counts. Never log SQL, records, IDs,
// credentials or arbitrary labels supplied by a client.
var neonTransferWorkflow_ = '';
var neonTransferBatch_ = null;
var neonBackgroundRead_ = false;
var NEON_PAUSE_KEY_ = 'PALZ_NEON_BACKGROUND_PAUSE';

function neonReadCooldown_() {
  try { return !!CacheService.getScriptCache().get('PALZ_NEON_READ_COOLDOWN'); }
  catch (_) { return false; }
}

function neonPauseActive_() {
  if (!neonBackgroundRead_) return false;
  try { return !!CacheService.getScriptCache().get(NEON_PAUSE_KEY_); }
  catch (_) { return false; }
}

function neonUpdatePause_(status, failure) {
  try {
    var cache = CacheService.getScriptCache();
    if (status === 200) {
      if (cache.get(NEON_PAUSE_KEY_)) cache.remove(NEON_PAUSE_KEY_);
      if (cache.get('PALZ_NEON_READ_COOLDOWN')) cache.remove('PALZ_NEON_READ_COOLDOWN');
    } else if (status === 402 || status === 429 || status >= 500 || status === 0) {
      var now = new Date();
      var next = Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1);
      var seconds = status === 402 ? Math.min(21600, Math.ceil((next-now)/1000)) : 300;
      cache.put(NEON_PAUSE_KEY_,'paused',Math.max(1,seconds));
      if (status === 0 || status >= 500) {
        var throttled = failure === 'quota' || failure === 'bandwidth' || /-limit$/.test(failure);
        cache.put('PALZ_NEON_READ_COOLDOWN','paused',throttled ? 300 : 30);
      }
    }
  } catch (_) { /* A cache outage must not affect a foreground request. */ }
}
var neonTransferGroups_ = {
  today: ['get_today_postgres'],
  guests: ['get_guest_directory','get_guest_roster_postgres','get_past_guest_directory'],
  calendar: ['get_calendar_postgres','get_potential_stays'],
  bookings: ['create_boarding','update_boarding_dates','delete_confirmed_stay','update_guest_detail'],
  potential: ['create_potential','update_potential','delete_potential','confirm_potential'],
  appointments: ['create','update','delete','update_meet_greet_schedule','mark_meet_greet_done'],
  arrivals: ['checkin_stay','checkout_stay','early_checkout_stay','get_stay_operations'],
  profiles: ['get_guest_profile','get_dog_history','get_dog_master_profile','save_dog_master_profile',
    'get_returning_guest_prefill','link_stay_to_dog','link_returning_potential','get_dog_host_again','save_dog_host_again'],
  intake: ['get_intake_statuses','get_legacy_intake_statuses','get_intake_prefill','save_intake','intake_submission'],
  photos: ['upload_profile_photo','upload_stay_photo'],
  belongings: ['get_guest_belongings','get_belongings','save_belongings','set_primary_dog_photo','delete_dog_photo'],
  schedule: ['get_today_care_schedule','get_care_schedule','save_care_schedule'],
  activity: ['get_care_routine_log','record_care_routine_event','complete_scheduled_care'],
  reminders: ['get_reminders_notes','save_reminder_note','set_reminder_note_done','delete_reminder_note'],
  organiser: ['get_organiser','save_organiser_item','delete_organiser_item'],
  notifications: ['get_notification_centre'],
  prearrival: ['get_prearrival_checks'],
  audit: ['get_audit_log'],
  recovery: ['outage_maintenance']
};

function neonTransferGroup_(action, role) {
  var group = Object.keys(neonTransferGroups_).find(function(key) {
    return neonTransferGroups_[key].includes(action);
  });
  if (group) return group;
  var roles = {
    palz_private_sales_app:'sales',palz_care_schedule_app:'schedule',palz_care_activity_app:'activity',
    palz_reminders_app:'reminders',palz_organiser_tasks_app:'organiser',palz_today_cache:'today',
    palz_calendar_cache:'calendar',palz_guests_cache:'guests'
  };
  return Object.prototype.hasOwnProperty.call(roles,role) ? roles[role] : 'other';
}

function neonTransferRecord_(role, response, success) {
  var bytes = response ? response.getContent().length : 0;
  var group = neonTransferGroup_(neonTransferWorkflow_,role);
  var totals = neonTransferBatch_ || {};
  var entry = totals[group] || {calls:0,bytes:0,failed:0};
  entry.calls++;
  entry.bytes += bytes;
  if (!success) entry.failed++;
  totals[group] = entry;
  if (!neonTransferBatch_) neonTransferFlush_(totals);
}

// Only compare a successful change check against a full response for the
// identical server-generated version (including the guest roster and day).
// The cache contains only a byte count. Eviction must never affect reads.
function neonTransferView_(version, unchanged) {
  if (!neonTransferBatch_ || !/^[A-Za-z0-9_-]{43}$/.test(version)) return;
  var group = neonTransferGroup_(neonTransferWorkflow_, '');
  var entry = neonTransferBatch_[group];
  if (!entry || entry.failed || !entry.bytes) return;
  if (unchanged) entry.skippedDownloads = (entry.skippedDownloads || 0) + 1;
  try {
    var cache = CacheService.getScriptCache();
    var key = 'PALZ_NEON_SIZE_'+group+'_'+version;
    if (!unchanged) {
      cache.put(key,String(entry.bytes),21600);
      return;
    }
    var full = Number(cache.get(key));
    if (!Number.isSafeInteger(full) || full <= 0) return;
    entry.matchedChecks = (entry.matchedChecks || 0) + 1;
    entry.estimatedSavedBytes = (entry.estimatedSavedBytes || 0) + Math.max(0,full-entry.bytes);
  } catch (_) { /* An unavailable baseline leaves the check unpriced. */ }
}

function neonTransferMeasure_(action, run, background) {
  if (neonTransferBatch_) return run();
  neonTransferWorkflow_ = action;
  neonBackgroundRead_ = background === true;
  neonTransferBatch_ = {};
  try { return run(); }
  finally {
    var batch = neonTransferBatch_;
    neonTransferBatch_ = null;
    neonTransferWorkflow_ = '';
    neonBackgroundRead_ = false;
    try { neonTransferFlush_(batch); } catch (_) { /* Metrics must never prevent a save. */ }
  }
}

function neonTransferFlush_(batch) {
  var groups = Object.keys(batch);
  if (!groups.length) return;
  // The individual log remains available if a concurrent save holds the lock.
  console.log('NeonTransfer '+JSON.stringify(batch));
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25)) return;
  try {
    var props = PropertiesService.getScriptProperties();
    var key = 'PALZ_NEON_TRANSFER_'+new Date().toISOString().slice(0,7);
    var summary = JSON.parse(props.getProperty(key) || '{}');
    groups.forEach(function(group) {
      var totals = summary[group] || {calls:0,bytes:0,failed:0};
      totals.calls += batch[group].calls;
      totals.bytes += batch[group].bytes;
      totals.failed += batch[group].failed;
      ['skippedDownloads','matchedChecks','estimatedSavedBytes'].forEach(function(field) {
        totals[field] = (totals[field] || 0) + (batch[group][field] || 0);
      });
      summary[group] = totals;
    });
    props.setProperty(key,JSON.stringify(summary));
  } finally { lock.releaseLock(); }
}

// Editor-only. The monthly totals are a lower bound when a lock was busy.
// Neon also counts transfer outside these Apps Script HTTP responses.
function getNeonTransferReport() {
  var month = new Date().toISOString().slice(0,7);
  var read = PropertiesService.getScriptProperties().getProperty('PALZ_NEON_TRANSFER_'+month);
  var workflows = JSON.parse(read || '{}');
  var result = {month:month,unit:'HTTP response body bytes',workflows:workflows,
    savingsBasis:'Matched full downloads less change checks for the same version, within six hours',
    estimatedSavedBytes:Object.keys(workflows).reduce(function(sum,key){return sum+(workflows[key].estimatedSavedBytes || 0);},0),
    bytes:Object.keys(workflows).reduce(function(sum,key){return sum+workflows[key].bytes;},0)};
  console.log(JSON.stringify(result));
  return result;
}
