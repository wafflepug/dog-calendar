/* Waffle House Phase 4A/4B/4D/4E · build 2026.08.28.01 */
(function(){
'use strict';
if(window.WAFFLE_PHASE4_BOOKING)return;
function C(){return window.WAFFLE_PHASE4_CORE}
function $ (id){return document.getElementById(id)}
const SOURCES=['MadPaws','Pawshake','Facebook','Other'];
function normalizeRequestSource(value){const source=String(value||'').trim().toLowerCase();if(source==='madpaws'||source==='mad paws')return'MadPaws';if(source==='pawshake')return'Pawshake';if(source==='facebook')return'Facebook';if(source==='other')return'Other';return''}
let datesOnlyBooking = null;
let bookingSourceOwner='',bookingSourceDogNumber='',bookingRebookingContext=false,shotUrl='',observer=null,dogIdentities=[],identityListLoaded=false,identityLoadInProgress=false,identityLoadGeneration=0,identityResolveInProgress=false,identityResolvePromise=null,identityResolveGeneration=0,identityLoadFailed=false,identityLoadPromise=null,bookingActionGeneration=0,bookingExpectedDogId='',bookingIdentityGate='none',ownerSourceDogId='',ownerSourceStayId='',ownerSourceBreed='',ownerSourceSpecies='',ownerSourceOwner='',ownerSourceDogName='',ownerSourceDogNumber='',ownerSourceRequestSource='',ownerSourceIdentityProvenance='',bookingPlan=null,singleSaveInProgress=false,planStage=0,planFieldHomes=[],planModeVisibility=null,focusDatesAfterIdentity=false,ownerRequestGeneration=0,ownerLinkPromise=null,ownerLinkCache=null,ownerLinkSnapshot='',ownerHistoryRequest=null,ownerValidationAttempted=false,bookingOwnerShareGeneration=0,bookingOwnerSharePromise=null,bookingOwnerShareCache=null,bookingOwnerShareSnapshotKey='',bookingOwnerShareStayId='',bookingOwnerShareDogId='',bookingOwnerShareReceipt=null,editingPlanDogKey='',planDogEditFormBackup=null,careReviewGeneration=0,careReviewDogId='',careReviewHistory=null,careReviewPromise=null,planShareSelectionKey='',planShareManualCopyKey='',planRecoveryCheckInFlight=false,bookingIntakeHome=null,guestDetailsUserChanged=false;
function bookingHtml(){return `<div class="p4-section"><h3>Fast Booking Intake</h3><p>Paste an enquiry or attach a booking screenshot. Waffle prepares the details for review before anything is saved.</p><details id="p4EnquiryTools"><summary>Paste an enquiry or attach a screenshot</summary><div class="p4-enquiry-tools"><label class="p4-field"><span>Marketplace message</span><textarea id="p4Paste" placeholder="Paste the owner’s message here…"></textarea></label><div class="p4-screenshot"><label class="p4-field"><span>Booking screenshot</span><input id="p4Screenshot" type="file" accept="image/*"></label><img id="p4ScreenshotPreview" alt="Booking screenshot preview" hidden><small>Automatic screenshot text extraction uses your browser’s on-device text detector when available. Otherwise attach the screenshot for reference and paste the message text.</small></div><div class="p4-actions"><button class="primary" id="p4ParseBooking" type="button">✨ Parse Booking</button></div></div></details></div><div class="p4-section"><div class="p4-grid"><label class="p4-field"><span>Pet name</span><input id="p4Dog" aria-describedby="p4DogError"><small id="p4DogEditIdentityNote" hidden></small><small id="p4DogError" class="p4-validation-error" hidden></small></label><label class="p4-field"><span>Species</span><select id="p4Species"><option value="dog">Dog</option><option value="cat">Cat</option></select></label><div id="p4BookingContext" class="p4-booking-context wide" hidden></div><label class="p4-field"><span>Start</span><input id="p4Start" type="date" aria-describedby="p4StartError"><small id="p4StartError" class="p4-validation-error" hidden></small></label><label class="p4-field"><span>End</span><input id="p4End" type="date" aria-describedby="p4EndError"><small id="p4EndError" class="p4-validation-error" hidden></small></label><p id="p4BookingOverlap" class="palz-booking-overlap" role="status" hidden></p><label class="p4-field"><span>Drop-off time (optional)</span><input id="p4DropoffTime" type="time"></label><label class="p4-field"><span>Pickup time (optional)</span><input id="p4PickupTime" type="time"></label><details id="p4IdentityBrowser" class="p4-identity-browser wide" open><summary id="p4IdentityBrowserSummary">Choose a pet identity</summary><div class="p4-identity-browser-body"><label class="p4-field"><span>Dog identity for confirmed bookings</span><select id="p4DogIdentity"><option value="">New pet (create a new identity)</option></select></label><label class="p4-field"><span>Search existing dogs</span><input id="p4IdentitySearch" type="search" placeholder="Search name, Dog ID, breed or owner" aria-label="Search existing dogs by name, Dog ID, breed or owner"></label><div class="p4-actions"><button id="p4LoadDogIdentities" type="button">Load existing dogs</button><button id="p4IdentityClearSearch" type="button" hidden>Clear search</button></div><div id="p4IdentityCards" class="p4-identity-picker" aria-label="Choose an existing dog identity"></div><div id="p4DogIdentityStatus" role="status" aria-live="polite"></div><div id="p4IdentityResultCount" role="status" aria-live="polite" aria-atomic="true"></div></div></details><details id="p4GuestDetails" class="p4-plan p4-guest-details wide"><summary>Guest details</summary><div class="p4-grid"><label class="p4-field"><span>Booking source</span><select id="p4Source" data-native-source aria-describedby="p4SourceError"><option value="">Choose a source…</option>${SOURCES.map(x=>`<option value="${x}">${x}</option>`).join('')}</select><small id="p4SourceError" class="p4-validation-error" hidden></small></label><label class="p4-field"><span>Breed</span><input id="p4Breed"></label><label class="p4-field"><span>Owner</span><input id="p4Owner" aria-describedby="p4OwnerError"><small id="p4OwnerError" class="p4-validation-error" hidden></small></label><label class="p4-field"><span>Phone</span><input id="p4Phone" inputmode="tel" aria-describedby="p4PhoneError"><small id="p4PhoneError" class="p4-validation-error" hidden></small></label><label class="p4-field wide"><span>Booking notes for this dog</span><textarea id="p4Notes"></textarea></label></div></details></div><div id="p4Duplicate" class="p4-warning" hidden></div><div id="p4ReturningMini"></div><div id="p4BookingLinkResult"></div><div id="p4BookingDecision"></div><p id="p4SaveStatus" role="status"></p><details id="p4PlanDisclosure" class="p4-plan"><summary tabindex="0">Plan multiple visits</summary><div class="p4-plan-body"><p>Each visit saves separately. Keep this page open to resume unfinished saves.</p><div class="p4-grid"><label class="p4-field"><span>Shared owner for every dog</span><small>One contact is shared across this plan.</small><input id="p4PlanOwner" autocomplete="name"></label><label class="p4-field"><span>Shared phone for every dog</span><input id="p4PlanPhone" inputmode="tel" autocomplete="tel"></label><label class="p4-field"><span>Visit type</span><select id="p4PlanMode"><option value="stay">Stay</option><option value="same-day">Same-day visit</option></select></label><label class="p4-field"><span>Start date</span><input id="p4PlanStart" type="date"></label><label class="p4-field p4-plan-end"><span>End date</span><input id="p4PlanEnd" type="date"></label><label class="p4-field p4-plan-weekly"><span>Repeat weekly through</span><input id="p4PlanUntil" type="date"></label></div><div class="p4-actions"><button type="button" id="p4PlanAddDog">Add current dog</button><button type="button" id="p4PlanDogUpdate" hidden>Update dog</button><button type="button" id="p4PlanDogCancel" hidden>Cancel edit</button><button type="button" id="p4PlanDogOmitCare" hidden>Use no saved care</button><button type="button" id="p4PlanAddVisit">Add dates</button><button type="button" id="p4PlanWeekly">Add weekly dates</button></div><div id="p4PlanDogs" class="p4-plan-list"></div><div id="p4PlanVisits" class="p4-plan-list"></div><div id="p4PlanRows" class="p4-plan-list"></div><div class="p4-actions"><button type="button" class="primary" id="p4PlanReview">Review plan</button><button type="button" id="p4PlanSave" disabled>Confirm planned visits</button><button type="button" id="p4PlanClear" disabled>Clear plan</button></div><div id="p4PlanPreview" aria-live="polite"></div><label id="p4PlanAckLabel" class="p4-care-confirm" hidden><input id="p4PlanCapacityAck" type="checkbox"> I have reviewed the capacity and overlap warnings.</label><div id="p4PlanStatus" role="status" aria-live="polite"></div></div></details><div class="p4-actions"><button id="p4SavePotential" type="button">❓ Save Potential</button><button class="primary" id="p4SaveConfirmed" type="button">🏡 Create Confirmed Stay</button></div></div>`}
function capacityHtml(){const s=C().settings();return `<div class="p4-section"><h3>Can I take this dog?</h3><p>Advisory check using confirmed boardings only. Potential stays and Meet &amp; Greets do not consume capacity.</p><div class="p4-grid"><label class="p4-field"><span>Dog / label</span><input id="p4CapDog"></label><label class="p4-field"><span>Dogs in request</span><input id="p4CapCount" type="number" min="1" value="1"></label><label class="p4-field"><span>Start</span><input id="p4CapStart" type="date"></label><label class="p4-field"><span>End</span><input id="p4CapEnd" type="date"></label><label class="p4-field"><span>Preferred maximum</span><input id="p4Pref" type="number" min="1" value="${s.preferred}"></label><label class="p4-field"><span>Absolute maximum</span><input id="p4Abs" type="number" min="1" value="${s.absolute}"></label></div><div class="p4-actions"><button class="primary" id="p4CapCheck" type="button">Check Capacity</button></div><div id="p4CapResult"></div></div>`}
function ownerHtml(){return `<div class="p4-section"><h3>Owner sharing</h3><div id="p4OwnerBookingContext" class="p4-booking-context" hidden></div><label class="p4-field p4-owner-purpose"><span>Share</span><select id="p4OwnerPurpose"><option value="form">Care form</option><option value="update">Owner update</option></select></label><div id="p4OwnerFormMode"><details id="p4OwnerDetails" class="p4-plan p4-owner-options"><summary>Review stay details</summary><div class="p4-grid"><label class="p4-field"><span>Dog</span><input id="p4OwnerDog" aria-describedby="p4OwnerDogError"><small id="p4OwnerDogError" hidden></small></label><label class="p4-field"><span>Owner phone (optional match)</span><input id="p4OwnerPhone" inputmode="tel"></label><label class="p4-field"><span>Stay start</span><input id="p4OwnerStart" type="date" aria-describedby="p4OwnerStartError"><small id="p4OwnerStartError" hidden></small></label><label class="p4-field"><span>Stay end</span><input id="p4OwnerEnd" type="date" aria-describedby="p4OwnerEndError"><small id="p4OwnerEndError" hidden></small></label></div></details><div class="p4-actions" id="p4OwnerPrepare"><button class="primary" id="p4OwnerLink" type="button">Prepare owner message</button></div><div id="p4OwnerStatus" role="status" aria-live="polite"></div><div id="p4LinkResult"></div></div><section id="p4OwnerUpdateMode" class="p4-owner-update" hidden><label class="p4-field"><span>Template</span><select id="p4OwnerUpdateTemplate"><option value="arrival">Arrival</option><option value="daily">Daily check-in</option><option value="pickup">Pickup</option></select></label><p class="p4-owner-update-note">Review and add only confirmed details before copying or sharing.</p><div class="p4-actions"><button type="button" id="p4OwnerUseCareActivity">Use saved activity for this stay</button></div><label class="p4-field"><span>Message preview (editable; nothing is sent automatically)</span><textarea id="p4OwnerUpdatePreview" rows="4"></textarea></label><label class="p4-field"><span>Photos for this update (optional)</span><input id="p4OwnerUpdatePhotos" type="file" accept="image/jpeg,image/png,image/webp" multiple></label><button type="button" id="p4StayPhotoChoose" aria-controls="p4StayPhotoGallery" aria-expanded="false">Choose from this stay</button><div id="p4StayPhotoGallery" class="sitter-photo-preview" hidden></div><small id="p4StayPhotoStatus" role="status"></small><p id="p4OwnerPhotoNote">Choose saved stay photos or photos from your device. They are attached only when you use Share; copying includes text only.</p><small id="p4OwnerPhotoCount" role="status">0 of 4 photos</small><div id="p4OwnerPhotoPreview" class="sitter-photo-preview"></div><button type="button" id="p4OwnerClearPhotos" hidden>Clear photos</button><div class="p4-actions"><button type="button" id="p4OwnerUpdateCopy">Copy update</button><button type="button" id="p4OwnerUpdateShare">Share update</button></div><div id="p4OwnerUpdateStatus" role="status" aria-live="polite"></div><details class="p4-plan p4-owner-options"><summary>Customise saved templates on this device</summary><p>These template texts are stored in this browser. Stay specific drafts are not saved.</p><label class="p4-field"><span>Arrival template</span><textarea id="p4OwnerTemplateArrival" rows="2"></textarea></label><label class="p4-field"><span>Daily check-in template</span><textarea id="p4OwnerTemplateDaily" rows="2"></textarea></label><label class="p4-field"><span>Pickup template</span><textarea id="p4OwnerTemplatePickup" rows="2"></textarea></label><button type="button" id="p4OwnerTemplateSave">Save templates on this device</button><span id="p4OwnerTemplateStatus" role="status" aria-live="polite"></span></details></section><details id="p4OwnerOtherOptions" class="p4-plan p4-owner-options"><summary>Other options</summary><div class="p4-actions"><button id="p4CheckReturn" type="button">Check Guest History</button><button id="p4BookAgain" type="button">Book Again</button></div><p><a href="docs/pet-onboarding-owner-link-guide.html" target="_blank" rel="noopener">Step-by-step guide</a></p><div id="p4Returning"></div></details></div>`}
const ownerUpdateDefaults={arrival:'Hi {owner}, {dog}’s stay is scheduled from {start} to {end}. Is there anything you’d like us to know for arrival?',daily:'Hi {owner}, here’s {dog}’s daily check-in: [add a verified observation or activity before sending].',pickup:'Hi {owner}, {dog}’s stay ends {end}. What pickup time works for you?'};
const ownerUpdateStorageKey='waffle.owner-update-templates.v1';const ownerPhotoUrls=new Map();let ownerUpdatePhotos=[],ownerUpdateTemplates=null,ownerUpdateSignature='',ownerUpdateDirty=false,ownerUpdateDrafts={},ownerUpdateLastTemplate='arrival';
function loadOwnerUpdateTemplates(){if(ownerUpdateTemplates)return ownerUpdateTemplates;ownerUpdateTemplates={...ownerUpdateDefaults};try{const saved=JSON.parse(localStorage.getItem(ownerUpdateStorageKey)||'{}');for(const key of Object.keys(ownerUpdateDefaults))if(typeof saved[key]==='string'&&saved[key].trim())ownerUpdateTemplates[key]=saved[key]}catch(_){}return ownerUpdateTemplates}
function ownerUpdateIdentity(){return JSON.stringify([ownerSourceDogId,ownerSourceStayId,ownerSourceOwner.trim(),$('p4OwnerDog')?.value||'', $('p4OwnerStart')?.value||'', $('p4OwnerEnd')?.value||''])}
function ownerUpdateMessage(){const values={dog:$('p4OwnerDog')?.value.trim()||'your dog',owner:ownerSourceOwner.trim()||'there',start:$('p4OwnerStart')?.value||'the planned start date',end:$('p4OwnerEnd')?.value||'the planned end date'};return loadOwnerUpdateTemplates()[$('p4OwnerUpdateTemplate')?.value||'arrival'].replace(/\{(dog|owner|start|end)\}/g,(_,key)=>values[key])}
function renderOwnerUpdate(){const preview=$('p4OwnerUpdatePreview');if(!preview)return;const signature=ownerUpdateIdentity();if(signature!==ownerUpdateSignature){ownerUpdateSignature=signature;clearOwnerUpdatePhotos();ownerUpdateDirty=false;ownerUpdateDrafts={};if($('p4OwnerUpdateStatus'))$('p4OwnerUpdateStatus').textContent='';ownerUpdateLastTemplate='arrival';$('p4OwnerUpdateTemplate').value='arrival'}if($('p4StayPhotoChoose'))$('p4StayPhotoChoose').disabled=!ownerPhotoStay();if(!ownerUpdateDirty)preview.value=ownerUpdateDrafts[ownerUpdateLastTemplate]??ownerUpdateMessage()}
const savedPhotoFiles = new Map();
let ownerPhotoGeneration = 0, pendingSavedPhoto = false;
function ownerPhotoStay() {
  const receipt = ownerSourceIdentityProvenance;
  const values = ownerValues();
  if (receipt?.kind === 'selected-care-card') {
    const proof = verifiedSelectedCareCardReceipt(receipt, values);
    return proof ? {stayId:proof.stayId.toLowerCase(),dogId:proof.dogId.toLowerCase(),stayKey:selectedCareCardIdentityFields(receipt.card).stayKey} : null;
  }
  if (!validBookingIdentityId(ownerSourceStayId) || !validBookingIdentityId(ownerSourceDogId) ||
      !currentStayRowsAgree(values,ownerSourceStayId,ownerSourceDogId)) return null;
  const row = C().rows().find(item => String(item.stayId).toLowerCase() === ownerSourceStayId.toLowerCase());
  if (!row) return null;
  const stayKey = row.stayKey || [row.dogName.trim().toLowerCase(),row.startDate,row.endDate].join('|');
  return {stayId:ownerSourceStayId.toLowerCase(),dogId:ownerSourceDogId.toLowerCase(),stayKey};
}
function samePhotoStay(a,b) {
  return Boolean(a && b && a.stayId === b.stayId && a.dogId === b.dogId && a.stayKey === b.stayKey);
}
function clearOwnerUpdatePhotos() {
  $('p4PhotoDialog')?.close();
  ownerPhotoGeneration++;
  pendingSavedPhoto = false;
  savedPhotoFiles.clear();
  ownerUpdatePhotos = [];
  if ($('p4OwnerUpdatePhotos')) $('p4OwnerUpdatePhotos').value = '';
  if ($('p4StayPhotoGallery')) {
    $('p4StayPhotoGallery').hidden = true;
    $('p4StayPhotoGallery').replaceChildren();
    $('p4StayPhotoChoose').setAttribute('aria-expanded','false');
    $('p4StayPhotoStatus').textContent = '';
    $('p4OwnerUpdateShare').disabled = false;
  }
  renderSelectedPhotos();
}
function previewOwnerPhoto(file, opener) {
  const url = ownerPhotoUrls.get(file);
  if (!url || $('p4PhotoDialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'p4PhotoDialog';
  dialog.setAttribute('role','dialog');
  dialog.setAttribute('aria-modal','true');
  dialog.setAttribute('aria-labelledby','p4PhotoTitle');
  dialog.innerHTML = '<header><h3 id="p4PhotoTitle">Photo preview</h3><button type="button" aria-label="Close photo preview" autofocus>×</button></header><img><a>Save photo</a>';
  const image = dialog.querySelector('img'), link = dialog.querySelector('a');
  image.src = url;
  image.alt = file.name;
  link.href = url;
  link.download = file.name;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (opener.isConnected && !opener.closest('[hidden]')) opener.focus({preventScroll:true});
  },{once:true});
  document.body.append(dialog);
  dialog.showModal();
}
function removeOwnerPhoto(file) {
  ownerUpdatePhotos = ownerUpdatePhotos.filter(selected => selected !== file);
  for (const [id,entry] of savedPhotoFiles) {
    if (entry.file !== file) continue;
    savedPhotoFiles.delete(id);
    for (const button of $('p4StayPhotoGallery').querySelectorAll('[data-photo-id]')) {
      if (button.dataset.photoId === id) button.setAttribute('aria-pressed','false');
    }
  }
  $('p4StayPhotoStatus').textContent = '';
  renderSelectedPhotos();
}
function renderSelectedPhotos() {
  const preview = $('p4OwnerPhotoPreview');
  for (const [file,url] of ownerPhotoUrls) {
    if (ownerUpdatePhotos.includes(file)) continue;
    URL.revokeObjectURL(url);
    ownerPhotoUrls.delete(file);
  }
  if (!preview) return;
  const count = ownerUpdatePhotos.length+' of 4 photos';
  if ($('p4OwnerPhotoCount').textContent !== count) $('p4OwnerPhotoCount').textContent = count;
  preview.replaceChildren();
  ownerUpdatePhotos.forEach((file,index) => {
    if (!ownerPhotoUrls.has(file)) ownerPhotoUrls.set(file,URL.createObjectURL(file));
    const tile = document.createElement('div'), open = document.createElement('button'), remove = document.createElement('button');
    const image = document.createElement('img');
    open.type = remove.type = 'button';
    open.setAttribute('aria-label','Preview photo '+(index+1)+', '+file.name);
    open.setAttribute('aria-haspopup','dialog');
    open.onclick = () => previewOwnerPhoto(file,open);
    image.src = ownerPhotoUrls.get(file); image.alt = '';
    open.append(image);
    remove.className = 'p4-remove-photo';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label','Remove photo '+(index+1)+', '+file.name);
    remove.onclick = () => {
      removeOwnerPhoto(file);
      (preview.children[Math.min(index,preview.children.length-1)]?.querySelector('.p4-remove-photo') || $('p4OwnerUpdatePhotos')).focus({preventScroll:true});
    };
    tile.append(open,remove); preview.append(tile);
  });
  $('p4OwnerClearPhotos').hidden = ownerUpdatePhotos.length < 2;
}
function addOwnerUpdatePhotos(files) {
  if (ownerUpdatePhotos.length + files.length > 4 ||
      files.some(file => !['image/jpeg','image/png','image/webp'].includes(file.type) || !file.size || file.size > 8*1024*1024)) {
    throw Error('Choose up to 4 JPG, PNG or WebP photos, each 8 MB or smaller.');
  }
  ownerUpdatePhotos.push(...files);
  renderSelectedPhotos();
}
async function readOwnerPhotos(stay,photoId) {
  const result = await window.queryAppsScript({action:'get_owner_update_stay_photos',...stay,...(photoId ? {photoId} : {})},{maxAttempts:1,timeoutMs:45000});
  if (result?.result !== 'success' || !samePhotoStay(stay,result)) throw Error('Photos could not be verified for this stay.');
  return result;
}
async function chooseStayPhotos() {
  const gallery = $('p4StayPhotoGallery'), toggle = $('p4StayPhotoChoose'), status = $('p4StayPhotoStatus');
  if (!gallery.hidden) {
    gallery.hidden = true;
    ownerPhotoGeneration++;
    pendingSavedPhoto = false;
    $('p4OwnerUpdateShare').disabled = false;
    toggle.setAttribute('aria-expanded','false');
    status.textContent = '';
    return;
  }
  const stay = ownerPhotoStay();
  if (!stay) return;
  const generation = ++ownerPhotoGeneration;
  const current = () => generation === ownerPhotoGeneration && $('p4OwnerPurpose')?.value === 'update' && samePhotoStay(stay,ownerPhotoStay());
  toggle.setAttribute('aria-expanded','true');
  gallery.hidden = false;
  gallery.replaceChildren();
  status.textContent = 'Loading stay photos…';
  try {
    const {photos} = await readOwnerPhotos(stay);
    if (!current()) return;
    if (!Array.isArray(photos)) throw Error('Stay photos could not be loaded.');
    status.textContent = photos.length ? '' : 'No photos saved for this stay yet.';
    photos.forEach((photo,index) => {
      const button = document.createElement('button'), img = document.createElement('img');
      button.type = 'button';
      button.setAttribute('aria-label',(photo.label || 'Stay photo')+' '+(index+1));
      button.dataset.photoId = photo.id;
      button.setAttribute('aria-pressed',String(savedPhotoFiles.has(photo.id)));
      img.alt = ''; img.loading = 'lazy';
      img.src = 'https://drive.google.com/thumbnail?sz=w200&id='+encodeURIComponent(photo.id);
      button.append(img); gallery.append(button);
      button.onclick = async () => {
        if (!current() || pendingSavedPhoto) return;
        const selected = savedPhotoFiles.get(photo.id);
        if (selected) {
          removeOwnerPhoto(selected.file);
          return;
        }
        if (ownerUpdatePhotos.length >= 4) { status.textContent = 'Four photos selected. Remove one to choose another.'; return; }
        pendingSavedPhoto = true;
        $('p4OwnerUpdateShare').disabled = true;
        status.textContent = 'Preparing photo…';
        try {
          const {photo:source} = await readOwnerPhotos(stay,photo.id);
          if (!current()) return;
          if (source?.id !== photo.id || typeof source.base64 !== 'string' || source.base64.length > 11184812) throw Error('Invalid saved photo.');
          const bytes = Uint8Array.from(atob(source.base64),c => c.charCodeAt(0));
          const file = new File([bytes],source.name || 'stay-photo',{type:source.mimeType});
          addOwnerUpdatePhotos([file]);
          savedPhotoFiles.set(photo.id,{file,stay});
          button.setAttribute('aria-pressed','true');
          status.textContent = '';
        } catch (error) { if (current()) status.textContent = error.message || 'Photo unavailable. Try again.'; }
        finally {
          if (generation === ownerPhotoGeneration) { pendingSavedPhoto = false; $('p4OwnerUpdateShare').disabled = false; }
        }
      };
    });
  } catch (error) { if (current()) status.textContent = error.message || 'Photos unavailable. Close and reopen to retry.'; }
}
function wireOwnerUpdates(){const purpose=$('p4OwnerPurpose'),form=$('p4OwnerFormMode'),updates=$('p4OwnerUpdateMode');if(!purpose||purpose.dataset.wired)return;purpose.dataset.wired='1';const shareButton=$('p4OwnerUpdateShare');if(shareButton&&!navigator.share)shareButton.hidden=true;const photos=$('p4OwnerUpdatePhotos');if(!navigator.share)$('p4OwnerPhotoNote').textContent='Copy the text and attach the photos manually in the owner chat. This browser does not offer native sharing.';$('p4OwnerClearPhotos').onclick=()=>clearOwnerUpdatePhotos();$('p4StayPhotoChoose').onclick=chooseStayPhotos;
photos.addEventListener('change',()=>{
  const chosen=[...photos.files],status=$('p4StayPhotoStatus');
  try {
    addOwnerUpdatePhotos(chosen);
    status.textContent='';
  } catch(error){status.textContent=error.message;}
  photos.value='';
});
purpose.addEventListener('change',()=>{const isUpdate=purpose.value==='update';form.hidden=isUpdate;updates.hidden=!isUpdate;if($('p4OwnerOtherOptions'))$('p4OwnerOtherOptions').hidden=isUpdate;if(isUpdate)renderOwnerUpdate();else clearOwnerUpdatePhotos()});const template=$('p4OwnerUpdateTemplate'),preview=$('p4OwnerUpdatePreview'),templates=loadOwnerUpdateTemplates();for(const key of Object.keys(ownerUpdateDefaults))$(`p4OwnerTemplate${key[0].toUpperCase()}${key.slice(1)}`).value=templates[key];template.addEventListener('change',()=>{if(ownerUpdateDirty)ownerUpdateDrafts[ownerUpdateLastTemplate]=preview.value;ownerUpdateLastTemplate=template.value;ownerUpdateDirty=false;$('p4OwnerUpdateStatus').textContent='';renderOwnerUpdate()});preview.addEventListener('input',()=>{ownerUpdateDirty=true;$('p4OwnerUpdateStatus').textContent=''});for(const id of ['p4OwnerDog','p4OwnerStart','p4OwnerEnd'])for(const type of ['input','change'])$(id).addEventListener(type,()=>{if(ownerUpdateIdentity()!==ownerUpdateSignature)renderOwnerUpdate()});$('p4OwnerTemplateSave').addEventListener('click',()=>{const next={};for(const key of Object.keys(ownerUpdateDefaults)){const value=$(`p4OwnerTemplate${key[0].toUpperCase()}${key.slice(1)}`).value.trim();if(!value){$('p4OwnerTemplateStatus').textContent='Each template needs message text.';return}next[key]=value}try{localStorage.setItem(ownerUpdateStorageKey,JSON.stringify(next));ownerUpdateTemplates=next;$('p4OwnerTemplateStatus').textContent=ownerUpdateDirty?'Templates saved. This edited draft stays unchanged.':'Templates saved in this browser.';renderOwnerUpdate()}catch(_){$('p4OwnerTemplateStatus').textContent='Could not save templates in this browser.'}});$('p4OwnerUpdateCopy').addEventListener('click',async event=>{const snapshot=ownerUpdateIdentity();if(snapshot!==ownerUpdateSignature)return;const button=event.currentTarget,status=$('p4OwnerUpdateStatus'),message=preview.value;if(!message.trim()){status.textContent='Add message text before copying.';return}try{if(!navigator.clipboard?.writeText)throw Error('unavailable');await navigator.clipboard.writeText(message);if(snapshot!==ownerUpdateIdentity()||preview.value!==message)return;status.textContent=ownerUpdatePhotos.length?'Text copied. Photos are not included; use Share for attachments, or attach them in the owner’s chat.':'Update copied. Review it in the owner’s usual chat before sending.'}catch(_){if(snapshot!==ownerUpdateIdentity()||preview.value!==message)return;preview.focus();preview.select();status.textContent='Copy was blocked. The message is selected; use your device’s copy command.'}});$('p4OwnerUpdateShare').addEventListener('click',async()=>{const snapshot=ownerUpdateIdentity(),message=preview.value,status=$('p4OwnerUpdateStatus');if(snapshot!==ownerUpdateSignature)return;if(!message.trim()){status.textContent='Add message text before sharing.';return}try{if(!navigator.share)throw Error('unavailable');if(pendingSavedPhoto)return;if([...savedPhotoFiles.values()].some(entry=>!samePhotoStay(entry.stay,ownerPhotoStay()))){status.textContent='Choose the stay again before sharing saved photos.';return}const files=ownerUpdatePhotos.slice();const shareData={title:`Update for ${$('p4OwnerDog').value||'your dog'}`,text:message,...(files.length?{files}:{})};if(files.length&&(!navigator.canShare||!navigator.canShare({files})))throw Error('Photo sharing is unavailable. Copy the text and attach these photos in the owner’s chat.');await navigator.share(shareData);if(snapshot!==ownerUpdateIdentity()||preview.value!==message)return;status.textContent='Share sheet opened. Review the update before sending.'}catch(error){if(snapshot!==ownerUpdateIdentity()||preview.value!==message)return;status.textContent=error?.name==='AbortError'?'Share cancelled. The draft remains here.':(error?.message==='Photo sharing is unavailable. Copy the text and attach these photos in the owner’s chat.'?error.message:'Sharing is unavailable on this device. Copy the update instead.')}});renderOwnerUpdate()}
document.addEventListener('click', async event => {
  const button = event.target.closest('#p4OwnerUseCareActivity');
  if (!button || button.disabled) return;
  const status = $('p4OwnerUpdateStatus'), preview = $('p4OwnerUpdatePreview');
  const snapshot = ownerUpdateIdentity(), templateName = $('p4OwnerUpdateTemplate')?.value || '';
  const isCurrent = () => snapshot === ownerUpdateIdentity() && $('p4OwnerPurpose')?.value === 'update' && $('p4OwnerUpdateTemplate')?.value === templateName;
  const v = ownerValues(), receipt = ownerSourceIdentityProvenance, proof = verifiedSelectedCareCardReceipt(receipt, v);
  if (!proof || proof.stayId.toLowerCase() !== String(ownerSourceStayId).toLowerCase() || proof.dogId.toLowerCase() !== String(ownerSourceDogId).toLowerCase()) {
    status.textContent = 'Choose an exact current stay from Care before using saved activity.';
    return;
  }
  const fields = selectedCareCardIdentityFields(receipt.card), identity = { stayId: proof.stayId, dogId: proof.dogId, stayKey: fields.stayKey };
  button.disabled = true;
  status.textContent = 'Checking saved activity for this stay…';
  try {
    const api = window.WAFFLE_CARE_ROUTINE_LOG;
    if (!api?.getSavedSummaryForIdentity) throw new Error('Saved care activity is not available yet.');
    const result = await api.getSavedSummaryForIdentity(identity);
    if (!isCurrent()) return;
    if (!result || String(result.identity?.stayId || '').toLowerCase() !== identity.stayId.toLowerCase() || String(result.identity?.dogId || '').toLowerCase() !== identity.dogId.toLowerCase() || result.identity?.stayKey !== identity.stayKey || !result.text) {
      throw new Error('No verified saved activity was found for this stay.');
    }
    const addition = `Completed activity:\n${result.text}`;
    const before = preview.value.trim();
    if (before.includes(addition)) {
      status.textContent = 'These saved activities are already in the editable draft.';
      return;
    }
    const untouchedDailyPrompt = templateName === 'daily' && !ownerUpdateDirty && preview.value === ownerUpdateMessage() && preview.value.includes('[add a verified observation or activity before sending]');
    const base = untouchedDailyPrompt ? before.replace('[add a verified observation or activity before sending].', '').trim() : before;
    const next = base ? `${base}\n\n${addition}` : addition;
    preview.value = next;
    ownerUpdateDirty = true;
    ownerUpdateDrafts[templateName] = next;
    status.textContent = 'Saved activity added to this editable draft. Review it before copying or sharing.';
  } catch (error) {
    if (isCurrent()) status.textContent = error?.message || String(error);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
});
function selectedIdentity(){const id=$('p4DogIdentity')?.value||'';return id?dogIdentities.find(item=>String(item.dogId)===id)||null:null}
function identityListBusy(){return identityLoadInProgress&&identityLoadGeneration===bookingActionGeneration}
function identityResolveBusy(){return identityResolveInProgress&&identityResolveGeneration===bookingActionGeneration}
function displayDogNumber(value){const raw=String(value||'').trim();return /^#?\d{1,5}$/.test(raw)?`#${raw.replace('#','').padStart(5,'0')}`:''}
function identityLabel(item){const short=String(item.dogId||'').replace(/[^a-z0-9]/gi,'').slice(0,8)||'unavailable',number=displayDogNumber(item.dogNumber),name=String(item.dogName||'Unnamed dog'),breed=String(item.breed||'Breed unknown'),owner=String(item.ownerName||'Owner unknown'),tail=item.maskedPhoneTail?` · phone …${String(item.maskedPhoneTail).replace(/\D/g,'').slice(-4)}`:'';return `${name} · ${number?`Dog ID ${number}`:`record ${short}`} · ${breed} · ${owner}${tail}`}
function renderIdentityCards(){const select=$('p4DogIdentity'),host=$('p4IdentityCards');if(!select||!host)return;const search=$('p4IdentitySearch'),q=String(search?.value||'').trim().toLocaleLowerCase(),all=dogIdentities.filter(x=>{const haystack=[x.dogName||'',displayDogNumber(x.dogNumber),x.dogId||'',identityLabel(x),x.breed||'',x.ownerName||''].join(' ').toLocaleLowerCase();return !q||haystack.includes(q)}),limit=Number(host.dataset.limit||12),visible=all.slice(0,limit),priorActive=host.contains(document.activeElement)?document.activeElement:null,activeId=priorActive?.dataset?.p4Identity||'',existing=new Map([...host.querySelectorAll('[data-p4-identity]')].map(node=>[node.dataset.p4Identity,node]));if(visible.length)host.querySelector('[data-p4-identity-empty]')?.remove();for(const item of visible){const id=String(item.dogId),photo=String(item.photoUrl||item.photoURL||item.dogPhotoUrl||item.profilePhotoUrl||item.photo||'');let button=existing.get(id);if(!button){button=document.createElement('button');button.type='button';button.className='p4-identity-card';button.dataset.p4Identity=id;button.innerHTML='<span><strong></strong><small data-id></small><small data-owner></small></span>';existing.set(id,button)}const pressed=String(select.value)===id?'true':'false';if(button.getAttribute('aria-pressed')!==pressed)button.setAttribute('aria-pressed',pressed);const disabled=identityListBusy()||identityResolveBusy()||!!bookingPlan?.locked||singleSaveInProgress||!!editingPlanDogKey||planStarted()||dogIdentities.filter(row=>String(row.dogId).toLowerCase()===id.toLowerCase()).length!==1;if(button.disabled!==disabled)button.disabled=disabled;let img=button.querySelector('img');if(photo&&!img){img=document.createElement('img');img.alt='';img.loading='lazy';button.prepend(img)}if(img){if(photo&&img.getAttribute('src')!==photo)img.src=photo;else if(!photo)img.remove()}const name=item.dogName||'Unnamed dog',idText=`Dog ID ${displayDogNumber(item.dogNumber)||String(item.dogId)} · ${item.breed||'Breed unknown'}`,owner=item.ownerName||'Owner unknown';if(button.querySelector('strong').textContent!==name)button.querySelector('strong').textContent=name;if(button.querySelector('[data-id]').textContent!==idText)button.querySelector('[data-id]').textContent=idText;if(button.querySelector('[data-owner]').textContent!==owner)button.querySelector('[data-owner]').textContent=owner;button.onclick=()=>{select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));focusMissingBookingDateIfIdentityControl();renderIdentityCards()};const current=host.children[visible.indexOf(item)];if(current!==button)host.insertBefore(button,current||null);existing.delete(id)}let removedFocused=false;for(const node of existing.values()){if(node===priorActive)removedFocused=true;node.remove()}let more=$('p4IdentityShowMore');if(!more){more=document.createElement('button');more.id='p4IdentityShowMore';more.type='button';more.textContent='Show more dogs';host.insertAdjacentElement('afterend',more);more.onclick=()=>{host.dataset.limit=String(Number(host.dataset.limit||12)+12);renderIdentityCards()}}const moreHidden=all.length<=visible.length;if(more.hidden!==moreHidden)more.hidden=moreHidden;if(more.disabled!==(identityListBusy()||identityResolveBusy()||!!bookingPlan?.locked||singleSaveInProgress||!!editingPlanDogKey||planStarted()))more.disabled=identityListBusy()||identityResolveBusy()||!!bookingPlan?.locked||singleSaveInProgress||!!editingPlanDogKey||planStarted();if(!visible.length){let empty=host.querySelector('[data-p4-identity-empty]');if(!empty){empty=document.createElement('p');empty.dataset.p4IdentityEmpty='';empty.className='p4-empty';host.appendChild(empty)}const message=identityListLoaded?(q?'No matching dogs.':'No existing Dog IDs are available.'):'Load existing dogs to browse and select an exact Dog ID.';if(empty.textContent!==message)empty.textContent=message}else host.querySelector('[data-p4-identity-empty]')?.remove();const clear=$('p4IdentityClearSearch');if(clear){const hidden=!String(search?.value||'').length;if(clear.hidden!==hidden)clear.hidden=hidden}const count=$('p4IdentityResultCount');if(count){const message=identityListBusy()||identityResolveBusy()?'Checking existing dog identities…':!identityListLoaded?(identityLoadFailed?'Dog identity list unavailable. Retry to see matching dogs.':'Existing dog count is unknown until identities load.'):q?`${all.length} matching ${all.length===1?'dog':'dogs'}${all.length<dogIdentities.length?` of ${dogIdentities.length} loaded`:''}${visible.length<all.length?`; showing ${visible.length}`:''}.`: `${dogIdentities.length} ${dogIdentities.length===1?'dog':'dogs'} loaded${visible.length<all.length?`; showing ${visible.length}`:''}.`;if(count.textContent!==message)count.textContent=message}if(removedFocused||priorActive?.disabled&&(document.activeElement===priorActive||document.activeElement===document.body)){(search||select)?.focus()}syncIdentityBrowserState()}
function installIdentityPicker(){const search=$('p4IdentitySearch'),host=$('p4IdentityCards'),browser=$('p4IdentityBrowser');if(!search||!host||!browser)return;host.dataset.limit='12';search.addEventListener('input',()=>{host.dataset.limit='12';renderIdentityCards()});$('p4IdentityClearSearch')?.addEventListener('click',()=>{search.value='';host.dataset.limit='12';renderIdentityCards();search.focus()});browser.addEventListener('toggle',syncIdentityBrowserState);browser.addEventListener('input',()=>{if(browser.open)browser.dataset.userOpened='true'});browser.addEventListener('change',()=>{if(browser.open)browser.dataset.userOpened='true'});browser.querySelector('summary')?.addEventListener('click',event=>{event.preventDefault();if(planModeVisibility&&!visitPlanLayout&&browser.open){browser.dataset.userOpened='true';return}const nextOpen=!browser.open;if(nextOpen)browser.dataset.userOpened='true';else delete browser.dataset.userOpened;browser.open=nextOpen;if(visitPlanLayout&&nextOpen&&!identityListLoaded&&!identityListBusy()&&bookingIdentityGate==='none')void loadDogIdentities();syncIdentityBrowserState()});renderIdentityCards();syncIdentityBrowserState()}
function syncIdentityBrowserState(){const browser=$('p4IdentityBrowser'),summary=$('p4IdentityBrowserSummary'),load=$('p4LoadDogIdentities');if(!browser)return;const locked=!!bookingPlan?.locked||singleSaveInProgress||!!editingPlanDogKey||planStarted(),unresolved=bookingIdentityGate==='pending'||bookingIdentityGate==='review'||bookingIdentityGate==='failed'||identityLoadFailed;if((unresolved||planModeVisibility&&!visitPlanLayout)&&!browser.open)browser.open=true;const selected=selectedIdentity(),verified=bookingIdentityGate==='ready'&&!!selected&&dogIdentities.filter(item=>String(item.dogId).toLowerCase()===String(selected.dogId).toLowerCase()).length===1;if(verified&&!$('p4PlanDisclosure')?.open&&!planModeVisibility&&!browser.contains(document.activeElement)&&browser.dataset.userOpened!=='true'&&!identityListBusy()&&!identityResolveBusy()&&!!$('p4BookingContext')&&!$('p4BookingContext').hidden&&!!$('p4BookingContext').querySelector('[data-p4-context-number]')&&browser.open)browser.open=false;if(summary){const label=verified&&!browser.open?'Change dog':'Choose a pet identity';if(summary.textContent!==label)summary.textContent=label}if(load){const busy=identityListBusy()||identityResolveBusy(),disabled=locked||busy,label=busy?(identityListLoaded?'Refreshing dogs…':'Loading dogs…'):identityLoadFailed?'Retry loading dogs':identityListLoaded?'Refresh dog list':'Load existing dogs';if(load.disabled!==disabled)load.disabled=disabled;if(load.getAttribute('aria-busy')!==(busy?'true':'false'))load.setAttribute('aria-busy',busy?'true':'false');if(load.textContent!==label)load.textContent=label}const busy=identityListBusy()||identityResolveBusy();if(browser.getAttribute('aria-busy')!==(busy?'true':'false'))browser.setAttribute('aria-busy',busy?'true':'false')}
async function loadDogIdentities(force=false){const requestGeneration=bookingActionGeneration;if(!force&&(editingPlanDogKey||bookingPlan?.locked||singleSaveInProgress||planStarted()))return dogIdentities;if(identityLoadInProgress&&identityLoadGeneration===requestGeneration)return identityLoadPromise;if(identityResolveInProgress&&identityResolveGeneration===requestGeneration)return identityResolvePromise;if(identityListLoaded&&!force){renderIdentitySuggestions();renderIdentityCards();return dogIdentities}const select=$('p4DogIdentity'),status=$('p4DogIdentityStatus'),selectedBefore=select?.value||'',gateBefore=bookingIdentityGate;identityLoadGeneration=requestGeneration;identityLoadInProgress=true;identityLoadFailed=false;syncIdentityBrowserState();renderIdentityCards();const request=(async()=>{try{const response=await Promise.resolve().then(()=>C().read({action:'list_dog_identities'},{maxAttempts:1,timeoutMs:20000}));if(requestGeneration!==bookingActionGeneration)return dogIdentities;identityListLoaded=true;identityLoadFailed=false;dogIdentities=Array.isArray(response?.identities)?response.identities.filter(x=>x&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x.dogId||''))):[];if(select){const keep=select.value;select.innerHTML=identityOptions(gateBefore==='pending'||gateBefore==='review'||gateBefore==='failed');if(dogIdentities.some(x=>String(x.dogId)===keep))select.value=keep}if(gateBefore==='ready'&&selectedBefore&&!dogIdentities.some(x=>String(x.dogId)===selectedBefore)){bookingIdentityGate='review';if(select){select.innerHTML=identityOptions(true);select.value='__review__'}if(status)status.textContent='The selected Dog ID is no longer available. Retry or explicitly choose New dog or another exact Dog ID.';updateDecision()}else if(gateBefore==='ready'&&(!selectedIdentity()||dogIdentities.filter(item=>String(item.dogId).toLowerCase()===String(selectedBefore).toLowerCase()).length!==1)){bookingIdentityGate='review';if(select){select.innerHTML=identityOptions(true);select.value='__review__'}if(status)status.textContent='The selected Dog ID could not be confirmed. Retry or explicitly choose an identity.';updateDecision()}else if(status)status.textContent=dogIdentities.length?'Choose an exact Dog ID only after confirming it is the same dog. Names can appear more than once.':'No existing Dog IDs are available. Explicitly choose New dog to create a new identity.';renderIdentitySuggestions();renderIdentityCards();return dogIdentities}catch(_){if(requestGeneration!==bookingActionGeneration)return dogIdentities;identityListLoaded=false;identityLoadFailed=true;dogIdentities=[];bookingIdentityGate='failed';if(select){select.innerHTML=identityOptions(true);select.value='__review__'}if(status)status.textContent='Dog IDs could not be loaded. Retry, or explicitly choose New dog or another exact Dog ID.';updateDecision();renderIdentityCards();return []}finally{if(identityLoadPromise===request&&identityLoadGeneration===requestGeneration){identityLoadInProgress=false;identityLoadPromise=null;syncIdentityBrowserState();renderIdentityCards()}}})();identityLoadPromise=request;return request}
function bookingContext(v={},mode='booking'){const host=$(mode==='owner'?'p4OwnerBookingContext':'p4BookingContext');if(!host)return;const dog=String(v.dogName||'').trim(),raw=String(v.dogNumber??'').trim(),number=/^#?\d{1,5}$/.test(raw)&&Number(raw.replace(/^#/,''))>0?`#${raw.replace(/^#/,'').padStart(5,'0')}`:'',owner=String(v.ownerName||'').trim(),dates=mode==='owner'&&v.startDate&&v.endDate?`<span data-p4-context-stay> · Stay ${C().esc(v.startDate)}–${C().esc(v.endDate)}</span>`:mode==='rebooking'?'<span data-p4-context-new-dates> · Choose new stay dates</span>':'';host.innerHTML=`<strong>${C().esc(mode==='owner'?'Selected guest':'Source guest')}:</strong> <span data-p4-context-dog>${C().esc(dog||'Guest not selected')}</span>${owner?`<span data-p4-context-owner> · ${C().esc(owner)}</span>`:''}${number?`<span data-p4-context-number> · Dog ID ${C().esc(number)}</span>`:''}${dates}${mode==='rebooking'?`<button type="button" class="p4-context-plan" data-p4-open-plan>Plan multiple visits</button>`:''}`;host.hidden=!dog;if(mode!=='owner'&&dog)updateBookingContextReview(host)}
function captureBookingFields(){return ['p4Dog','p4Breed','p4Owner'].map(id=>$(id)?.value||'').join('\u0000')}
function updateBookingContextReview(host=$('p4BookingContext')){if(!host||host.hidden||datesOnlyBooking)return;let review=host.querySelector('[data-p4-context-review]');if(!review){review=document.createElement('span');review.dataset.p4ContextReview='';host.appendChild(review)}const owner=String($('p4Owner')?$('p4Owner').value:bookingSourceOwner||'').trim()||'not confirmed',source=normalizeRequestSource($('p4Source')?.value)||'not selected',returning=!!bookingExpectedDogId,mini=$('p4ReturningMini'),approved=!!mini?.querySelector('#p4CareConfirm')?.checked,available=mini?.dataset.profileAvailable==='true';const care=approved?'reviewed care approved':available?'saved care available; not copied':returning?'no saved care selected':'no saved care copied';review.textContent=bookingRebookingContext?`Pet details carried over. Owner: ${owner} · Source: ${source}. Confirm medication and pickup instructions for this visit.`:`Review before saving · Owner: ${owner} · Source: ${source} · ${care}`}
function identityOptions(pending=false){return (pending?'<option value="__review__" disabled selected>Choose identity to continue…</option>':'')+'<option value="">New pet (create a new identity)</option>'+dogIdentities.filter((x,index,all)=>all.findIndex(row=>String(row.dogId).toLowerCase()===String(x.dogId).toLowerCase())===index).map(x=>'<option value="'+C().esc(x.dogId)+'">'+C().esc(identityLabel(x))+'</option>').join('')}
async function resolveBookingIdentity(expectedDogId,generation,snapshot){if(identityResolvePromise&&identityResolveGeneration===generation)return identityResolvePromise;identityResolveGeneration=generation;identityResolveInProgress=true;syncIdentityBrowserState();renderIdentityCards();const select=$('p4DogIdentity'),status=$('p4DogIdentityStatus'),identityRequired=bookingIdentityGate==='pending';const request=(async()=>{try{const response=await Promise.resolve().then(()=>C().read({action:'list_dog_identities'},{maxAttempts:1,timeoutMs:20000}));if(generation!==bookingActionGeneration)return;const list=Array.isArray(response?.identities)?response.identities.filter(x=>x&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x.dogId||''))):[];dogIdentities=list;identityListLoaded=true;identityLoadFailed=false;if(!select)return;select.innerHTML=identityOptions(true);if(captureBookingFields()!==snapshot){focusDatesAfterIdentity=false;bookingIdentityGate=identityRequired?'review':'none';select.value=identityRequired?'__review__':'';if(status)status.textContent=identityRequired?'Guest name, breed, or owner changed while checking. Review the Dog ID or explicitly choose New dog.':'Guest details changed; select identity if needed.';updateDecision();return}const exact=list.filter(x=>String(x.dogId).toLowerCase()===String(expectedDogId||'').toLowerCase());if(expectedDogId&&exact.length===1){bookingIdentityGate='ready';select.value=exact[0].dogId;bookingContext({dogName:$('p4Dog')?.value,ownerName:bookingSourceOwner||exact[0].ownerName,dogNumber:exact[0].dogNumber},bookingRebookingContext?'rebooking':'booking');if(status)status.textContent='Exact Dog ID confirmed for this source guest. Review the booking before saving.';compactVerifiedGuestDetails();if(focusDatesAfterIdentity){focusDatesAfterIdentity=false;$('p4Start')?.focus()}void chooseIdentity(exact[0].dogId,true)}else if(expectedDogId){focusDatesAfterIdentity=false;bookingIdentityGate='review';select.value='__review__';if(status)status.textContent='Source Dog ID could not be confirmed. Retry or explicitly choose New dog or another exact Dog ID.';const host=$('p4ReturningMini');if(host){host.innerHTML='<div class="p4-empty">No exact Dog ID was confirmed. Name alone is not used to select a dog.</div>';syncReturningVisibility()}}else if(identityRequired){focusDatesAfterIdentity=false;bookingIdentityGate='review';select.value='__review__';if(status)status.textContent='No source Dog ID was available. Choose an exact Dog ID or explicitly choose New dog.'}else{bookingIdentityGate='none';select.value='';if(status)status.textContent='Choose an exact Dog ID if this guest already has one, or keep New dog.'}updateDecision()}catch(_){if(generation!==bookingActionGeneration)return;focusDatesAfterIdentity=false;identityLoadFailed=true;identityListLoaded=false;dogIdentities=[];bookingIdentityGate='failed';if(select)select.innerHTML=identityOptions(true);if(status)status.textContent='Dog ID lookup failed. Retry, or explicitly choose New dog or another exact Dog ID.';const host=$('p4ReturningMini');if(host&&expectedDogId){host.innerHTML='<div class="p4-empty">Dog IDs are unavailable. The source identity still needs review.</div>';syncReturningVisibility()}updateDecision()}finally{if(identityResolvePromise===request){identityResolveInProgress=false;identityResolvePromise=null;syncIdentityBrowserState();renderIdentityCards()}}})();identityResolvePromise=request;return request}
function retryBookingIdentity(){if(editingPlanDogKey||bookingPlan?.locked||singleSaveInProgress||planStarted())return;if(identityResolveBusy())return identityResolvePromise;if(identityListBusy())return identityLoadPromise;const generation=++bookingActionGeneration,snapshot=captureBookingFields();bookingIdentityGate='pending';$('p4DogIdentity').innerHTML=identityOptions(true);updateDecision();const status=$('p4DogIdentityStatus');if(status)status.textContent='Checking Dog IDs…';return resolveBookingIdentity(bookingExpectedDogId,generation,snapshot)}
function matchScore(item,v){const n=s=>C().norm(s||''),phone=s=>String(s||'').replace(/\D/g,'').slice(-4);let score=0,evidence=[];if(n(v.dogName)&&n(item.dogName)===n(v.dogName)){score+=4;evidence.push('name')}if(n(v.breed)&&n(item.breed)===n(v.breed)){score+=2;evidence.push('breed')}if(n(v.ownerName)&&n(item.ownerName)===n(v.ownerName)){score+=3;evidence.push('owner')}const tail=phone(v.phone);if(tail&&item.maskedPhoneTail&&phone(item.maskedPhoneTail)===tail){score+=4;evidence.push('phone')}return{score,evidence}}
function renderIdentitySuggestions(){const host=$('p4ReturningMini');if(!host||datesOnlyBooking||!identityListLoaded)return;const v=values();if(selectedIdentity())return;const ranked=dogIdentities.map(item=>({item,...matchScore(item,v)})).filter(x=>x.score>=6&&x.evidence.includes('name')&&x.evidence.length>1).sort((a,b)=>b.score-a.score);if(!ranked.length){host.innerHTML=v.dogName?'<div class="p4-empty">No strong returning-dog match yet. Name alone is not enough to identify a dog. You can choose an exact Dog ID from the list or keep this as a new identity.</div>':'';syncReturningVisibility();return}const best=ranked[0].score,ties=ranked.filter(x=>x.score===best).length;host.innerHTML=`<div class="p4-return"><strong>${ranked.length===1?'Possible returning dog':'Possible returning dogs'} · choose an exact Dog ID</strong><span>${ties>1?'Several candidates have equal evidence. Review each record before choosing.':'Suggestions require dog name plus breed, owner or contact evidence; none is selected automatically.'}</span>${ranked.slice(0,8).map(x=>`<button type="button" data-p4-suggest="${C().esc(x.item.dogId)}">${C().esc(identityLabel(x.item))}<small>Match evidence: ${C().esc(x.evidence.join(', '))}</small></button>`).join('')}</div>`;host.querySelectorAll('[data-p4-suggest]').forEach(button=>{button.onclick=()=>{focusDatesAfterIdentity=false;bookingActionGeneration++;bookingExpectedDogId=button.getAttribute('data-p4-suggest')||'';bookingIdentityGate='ready';void chooseIdentity(bookingExpectedDogId);focusMissingBookingDateIfIdentityControl()}})}
function returningCareChanges(profile) {
  const comparison = profile.careComparison;
  if (!comparison) {
    return profile.changedFields?.length
      ? '<small>Changed since the prior saved stay · '+C().esc(profile.changedFields.join(', '))+'</small>'
      : '<small>A second completed stay with saved care is needed for comparison.</small>';
  }
  if (!comparison.changes?.length) return '<small>No changes in the compared care details.</small>';
  const date = value => C().esc(C().fmt(value, true));
  const rows = comparison.changes.map(change => '<tr><th scope="row">'+C().esc(change.label)+'</th><td>'+
    C().esc(change.previous || 'Not recorded')+'</td><td>'+C().esc(change.current || 'Not recorded')+'</td></tr>').join('');
  return '<table class="palz-care-changes"><caption>Since the previous completed stay</caption><thead><tr><th scope="col">Care detail</th>'+
    '<th scope="col">Previous<br>'+date(comparison.previousEndDate)+'</th><th scope="col">Latest<br>'+date(profile.sourceCompletedDate || profile.sourceEndDate)+
    '</th></tr></thead><tbody>'+rows+'</tbody></table>';
}
function returningCareSummary(profile, attributes, activeAlerts) {
  const saved = new Date(profile.updatedAt || NaN);
  const savedDate = Number.isNaN(saved.getTime()) ? 'Save date unavailable' :
    'Last saved ' + new Intl.DateTimeFormat('en-AU', { day:'numeric', month:'short', year:'numeric' }).format(saved);
  const text = (key) => String(attributes[key] ?? '').trim();
  const rows = [
    ['Meals', [text('feedingTimes'), text('foodAmount'), text('foodBrandType')].filter(Boolean).join(' · ')],
    ['Walks', [text('walksPerDay') && text('walksPerDay') + ' per day', text('walkDuration')].filter(Boolean).join(' · ')],
    ['Medication', text('medicationInstructions')],
    ['Safety alerts', activeAlerts.join(', ') || 'No active alerts recorded in saved care']
  ];
  return `<div class="palz-returning-care-summary"><strong>Saved care</strong><small>${C().esc(savedDate)}</small>
    <dl>${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${C().esc(value || 'Not recorded')}</dd></div>`).join('')}</dl></div>`;
}
function renderCareReview(identity,history){const host=$('p4ReturningMini');if(!host)return;host.dataset.reviewDogId=String(identity.dogId||'');const allStays=Array.isArray(history?.previousStays)?history.previousStays:[],profile=history?.latestCompletedProfile||null,sourceKey=String(profile?.sourceStayKey||''),sourceDate=String(profile?.sourceEndDate||''),sourceId=String(profile?.sourceStayId||'');const sourceStay=sourceKey&&String(profile?.sourceDogId||identity.dogId)===identity.dogId?allStays.find(stay=>stay.stayKey===sourceKey&&String(stay.endDate||'')===sourceDate&&(!sourceId||String(stay.stayId||'')===sourceId)&&((stay.checkedOutAt||stay.checkedOut||stay.status==='checked_out'||(stay.actualCheckoutDate&&String(stay.actualCheckoutDate).slice(0,10)<=C().today()))||String(stay.endDate||'')<C().today())):null,attributes=profile?.intakeAttributes&&typeof profile.intakeAttributes==='object'?profile.intakeAttributes:{},risks=profile?.riskFlags&&typeof profile.riskFlags==='object'?profile.riskFlags:{},fields=[['emergencyContact','Emergency Contact','contact'],['emergencyPhone','Emergency Phone','contact'],['age','Age','health'],['weight','Weight','health'],['sex','Sex','health','select'],['desexed','Desexed','health','yesno'],['vaccinated','Vaccinated','health','yesno'],['microchipped','Microchipped','health','yesno'],['weightManagement','Weight Management','health','yesno'],['friendlyDogs','Friendly with Dogs','behaviour','yesno'],['friendlyCats','Friendly with Cats','behaviour','yesno'],['friendlyChildren','Friendly with Children','behaviour','yesno'],['friendlyStrangers','Friendly with Strangers','behaviour','yesno'],['separationAnxiety','Separation Anxiety','behaviour','yesno'],['aggression','Aggression','behaviour','yesno'],['foodAggression','Food Aggression','behaviour','yesno'],['escapeAttempts','Escape Attempts','behaviour','yesno'],['indoorAccidents','Indoor Accidents','behaviour','yesno'],['chewingFurniture','Chewing Furniture','behaviour','yesno'],['triggersFears','Triggers or Fears','behaviour','area'],['foodBrandType','Food Brand / Type','food'],['feedingTimes','Feeding Times','food','area'],['foodAmount','Food Amount','food'],['allowedTreats','Allowed Treats','food','yesno'],['foodAllergies','Food Allergies','food','area'],['walksPerDay','Walks per Day','food'],['walkDuration','Walk Duration','food'],['offLeashAllowed','Off-Leash Allowed','food','yesno'],['pullsOnLeash','Pulls on Leash','food','yesno'],['medicalConditions','Medical Conditions','health','area'],['medicationInstructions','Medication Instructions','health','area'],['regularVetClinic','Regular Vet Clinic','contact'],['vetPhone','Vet Phone','contact'],['sleepLocation','Where Dog Sleeps','routine','area'],['crateTrained','Crate Trained','routine','yesno'],['canBeLeftAlone','Can Be Left Alone','routine','yesno'],['aloneDuration','If Yes, How Long?','routine']];const showValue=value=>typeof value==='boolean'?(value?'Yes':'No'):String(value??'');const profileFields=fields.filter(([key])=>Object.prototype.hasOwnProperty.call(attributes,key)&&showValue(attributes[key]).trim());const flagLabels={escapeRisk:'Escape Risk',foodAllergy:'Food Allergy',medicated:'Medication',separationAnxiety:'Separation Anxiety',weightManagement:'Weight Management'},flagFields=Object.keys(flagLabels).filter(key=>Object.prototype.hasOwnProperty.call(risks,key)&&typeof risks[key]==='boolean');const editable=(key,label,type,value)=>{const v=C().esc(showValue(value));if(type==='yesno')return `<label class="p4-field"><span>${label}</span><select data-p4-care-profile="${key}"><option value="">Not recorded</option><option value="Yes" ${v.toLowerCase()==='yes'?'selected':''}>Yes</option><option value="No" ${v.toLowerCase()==='no'?'selected':''}>No</option></select></label>`;if(type==='select')return `<label class="p4-field"><span>${label}</span><select data-p4-care-profile="${key}"><option value="">Not recorded</option>${['Male','Female','Other'].map(x=>`<option ${v.toLowerCase()===x.toLowerCase()?'selected':''}>${x}</option>`).join('')}</select></label>`;return `<label class="p4-field"><span>${label}</span>${type==='area'?`<textarea data-p4-care-profile="${key}" rows="2">${v}</textarea>`:`<input data-p4-care-profile="${key}" value="${v}">`}</label>`};const groupTitles={health:'Health & safety',food:'Food & walks',behaviour:'Behaviour',routine:'Routine',contact:'Contacts'},groupOrder=['health','food','behaviour','routine','contact'],grouped=groupOrder.map(group=>({group,items:profileFields.filter(([,,category])=>category===group)})).filter(section=>section.items.length),hasCare=profileFields.length||flagFields.length,date=sourceStay?(String(sourceStay.actualCheckoutDate||'').slice(0,10)||String(sourceStay.checkedOutAt||'').slice(0,10)||sourceStay.endDate):sourceDate,dogNumber=displayDogNumber(identity.dogNumber)||String(identity.dogId||'Unassigned');const groupsHtml=grouped.map(section=>`<section class="p4-care-group"><h4>${groupTitles[section.group]}</h4><div class="p4-grid">${section.items.map(([key,label,,type])=>editable(key,label,type,attributes[key])).join('')}</div></section>`).join(''),flagsHtml=flagFields.length?`<section class="p4-care-group p4-care-alerts"><h4>Saved alerts</h4><div class="p4-grid">${flagFields.map(key=>`<label class="p4-field"><span>${flagLabels[key]}</span><select data-p4-care-risk="${key}"><option value="">Not recorded</option><option value="true" ${risks[key]===true?'selected':''}>Yes</option><option value="false" ${risks[key]===false?'selected':''}>No</option></select></label>`).join('')}</div></section>`:'';host.innerHTML=`<div class="p4-return">${sourceStay?`<div class="p4-care-source"><strong>${C().esc(identity.dogName||'Dog')}</strong><span>Dog ID ${C().esc(dogNumber)}</span><span>From stay ending ${C().esc(C().fmt(date,true))}</span></div>${hasCare?`${datesOnlyBooking ? returningCareSummary(profile, attributes, flagFields.filter(key=>risks[key]===true).map(key=>flagLabels[key])) : ''}${returningCareChanges(profile)}<details class="p4-care-disclosure"><summary>Review saved care</summary><div class="p4-care-body">${groupsHtml}${flagsHtml}<label class="p4-care-confirm"><input id="p4CareConfirm" type="checkbox"> I reviewed these dated care details and want to apply them to the new stay.</label></div></details><div class="p4-care-decision" role="status" aria-live="polite" data-p4-care-decision>Saved care not selected for copying.</div>`:`<span>No care details were saved for this completed earlier stay. Missing information remains unknown.</span><small>There is no care information to inherit. Nothing will be marked clear.</small>`}`:`<strong>${C().esc(identity.dogName||'Dog')} · Dog ID ${C().esc(dogNumber)}</strong><span>${profile?'No completed prior stay could be verified for these saved care details.':'No completed earlier stay with saved care details is available.'}</span><small>Nothing will be marked clear or copied.</small>`}</div>`;host.dataset.sourceDogId=String(profile?.sourceDogId||identity.dogId);host.dataset.sourceStayId=sourceStay?.stayId||sourceId;host.dataset.sourceStayKey=sourceStay?.stayKey||sourceKey;host.dataset.sourceEndDate=sourceStay?.endDate||sourceDate;host.dataset.sourceCompletedDate=date;host.dataset.profileAvailable=sourceStay&&hasCare?'true':'false';syncReturningVisibility()}
function focusMissingBookingDateIfIdentityControl(){if(visitPlanLayout)return;const active=document.activeElement,select=$('p4DogIdentity'),card=active?.matches?.('[data-p4-identity], [data-p4-suggest]');if(active!==select&&!card)return;const start=$('p4Start'),end=$('p4End');if(start&&!start.value)start.focus();else if(end&&!end.value)end.focus()}
function clearCareReviewEvidence(host){if(host)['sourceDogId','sourceStayId','sourceStayKey','sourceEndDate','sourceCompletedDate','profileAvailable','reviewDogId'].forEach(key=>delete host.dataset[key])}
function invalidateCareReview(){careReviewGeneration++;careReviewDogId='';careReviewHistory=null;careReviewPromise=null;const host=$('p4ReturningMini'),button=host?.querySelector('[data-p4-load-saved-care]');if(button&&button.disabled){button.disabled=false;button.textContent='Review saved care';const status=host.querySelector('[data-p4-care-load-status]');if(status)status.textContent=''}}
async function loadSelectedCare() {
  const identity = datesOnlyBooking || selectedIdentity(), host = $('p4ReturningMini');
  if (!identity || !host) return;
  const rebooking = datesOnlyBooking;
  const dogId = String(identity.dogId);
  const applyHistory = history => {
    renderCareReview(identity, history);
    const disclosure = host.querySelector('.p4-care-disclosure');
    if (disclosure && !rebooking) disclosure.open = true;
  };
  if (careReviewDogId === dogId && careReviewHistory) {
    if (host.dataset.reviewDogId !== dogId || !host.querySelector('.p4-care-disclosure')) applyHistory(careReviewHistory);
    return;
  }
  if (careReviewPromise && careReviewDogId === dogId) return careReviewPromise;
  const generation = careReviewGeneration;
  const isCurrent = () => generation === careReviewGeneration && datesOnlyBooking === rebooking &&
    String((datesOnlyBooking || selectedIdentity())?.dogId || '') === dogId;
  careReviewDogId = dogId;
  const button = host.querySelector('[data-p4-load-saved-care]');
  const status = host.querySelector('[data-p4-care-load-status]');
  if (button) { button.disabled = true; button.textContent = 'Loading saved care…'; }
  if (status) status.textContent = 'Loading saved care…';
  careReviewPromise = (async () => {
    try {
      const response = await C().read({action:'get_dog_history', dogName:identity.dogName, dogId}, {maxAttempts:1,timeoutMs:25000});
      if (!isCurrent()) return;
      const history = response?.history;
      if (!history || (history.dogId && String(history.dogId).toLowerCase() !== dogId.toLowerCase())) throw Error('Saved care could not be verified.');
      careReviewHistory = history;
      applyHistory(history);
    } catch (_) {
      if (!isCurrent()) return;
      if (status) status.textContent = 'Saved care could not be loaded. You can retry or book without reusing it.';
      if (button) { button.hidden = false; button.disabled = false; button.textContent = 'Retry saved care review'; }
    } finally {
      if (isCurrent()) careReviewPromise = null;
    }
  })();
  return careReviewPromise;
}
async function chooseIdentity(id,preserveFields=false){if(editingPlanDogKey)return;const select=$('p4DogIdentity');if(!select)return;if(id&&dogIdentities.filter(item=>String(item.dogId).toLowerCase()===String(id).toLowerCase()).length!==1){bookingIdentityGate='review';select.innerHTML=identityOptions(true);select.value='__review__';$('p4DogIdentityStatus').textContent='This Dog ID is ambiguous in the loaded list. Retry or explicitly choose another exact Dog ID.';invalidateCareReview();const host=$('p4ReturningMini');clearCareReviewEvidence(host);if(host)host.innerHTML='<div class="p4-empty">Select an unambiguous Dog ID before reviewing saved care.</div>';updateDecision();return}select.value=id&&dogIdentities.some(x=>String(x.dogId)===String(id))?String(id):'';const identity=selectedIdentity();if(careReviewDogId&&String(careReviewDogId)!==String(identity?.dogId||''))invalidateCareReview();if(identity){if(!preserveFields){bookingSourceOwner=String(identity.ownerName||'');bookingSourceDogNumber=String(identity.dogNumber||'');focusMissingBookingDateIfIdentityControl();}if($('p4BookingContext')&&!$('p4BookingContext').hidden)bookingContext({dogName:identity.dogName,ownerName:preserveFields?bookingSourceOwner||identity.ownerName:identity.ownerName,dogNumber:identity.dogNumber},bookingRebookingContext?'rebooking':'booking');if(!preserveFields){if($('p4Dog'))$('p4Dog').value=identity.dogName||'';if($('p4Breed'))$('p4Breed').value=identity.breed||'';if($('p4Owner'))$('p4Owner').value=identity.ownerName||'';if(visitPlanLayout)void prefillVisitOwner(identity);}const host=$('p4ReturningMini');if(host){const sameLoadedContext=String(host.dataset.reviewDogId||host.dataset.sourceDogId||'')===String(identity.dogId)&&!!(host.querySelector('.p4-care-disclosure')||/No care details were saved|No completed earlier stay|No completed prior stay/.test(host.textContent));const samePendingContext=!!careReviewPromise&&careReviewDogId===identity.dogId&&!!host.querySelector('[data-p4-load-saved-care]');if(sameLoadedContext||samePendingContext){/* Keep the active review DOM and its current request state. */}else if(careReviewDogId===identity.dogId&&careReviewHistory){renderCareReview(identity,careReviewHistory)}else{clearCareReviewEvidence(host);const context=$('p4BookingContext'),contextDog=context?.querySelector('[data-p4-context-dog]')?.textContent||'',contextNumber=context?.querySelector('[data-p4-context-number]')?.textContent||'',hasVisibleSourceContext=!context?.hidden&&C().norm(contextDog)===C().norm(identity.dogName)&&!!contextNumber;host.innerHTML=hasVisibleSourceContext?`<div class="p4-return"><button type="button" data-p4-load-saved-care>Review saved care</button><span data-p4-care-load-status role="status" aria-live="polite"></span></div>`:`<div class="p4-return"><strong>${C().esc(identity.dogName||'Dog')} · Dog ID ${C().esc(displayDogNumber(identity.dogNumber)||String(identity.dogId))}</strong><span>Exact saved identity selected. Review booking dates to continue.</span><div><button type="button" data-p4-load-saved-care>Review saved care</button><span data-p4-care-load-status role="status" aria-live="polite"></span></div></div>`}syncReturningVisibility()}}else{bookingSourceOwner='';bookingSourceDogNumber='';bookingRebookingContext=false;const context=$('p4BookingContext');if(context&&!context.hidden)bookingContext({dogName:$('p4Dog')?.value},'booking');if($('p4ReturningMini')){invalidateCareReview();clearCareReviewEvidence($('p4ReturningMini'));$('p4ReturningMini').innerHTML='<div class="p4-empty">New dog selected. The booking will receive a new Dog ID.</div>';syncReturningVisibility()}}syncReturningVisibility();updateDecision();if(visitPlanLayout)updateVisitDateFeedback()}
function values(){return{source:normalizeRequestSource($('p4Source')?.value),dogName:$('p4Dog')?.value.trim()||'',dogId:datesOnlyBooking?.dogId||selectedIdentity()?.dogId||'',species:selectedIdentity()?.species||$('p4Species')?.value||'dog',breed:$('p4Breed')?.value.trim()||'',ownerName:$('p4Owner')?.value.trim()||'',phone:$('p4Phone')?.value.trim()||'',startDate:$('p4Start')?.value||'',endDate:$('p4End')?.value||'',dropoffTime:$('p4DropoffTime')?.value||'',pickupTime:$('p4PickupTime')?.value||'',notes:$('p4Notes')?.value.trim()||''}}
function syncEndMin(){const start=$('p4Start')?.value||'',end=$('p4End');if(!end)return;const date=new Date(`${start}T00:00:00Z`),valid=/^\d{4}-\d{2}-\d{2}$/.test(start)&&Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===start;if(valid)end.min=start;else end.removeAttribute('min')}

function fill(v={}){if(editingPlanDogKey){C().toast('Update or cancel the current dog edit first.','info');return false}if(bookingPlan?.locked||singleSaveInProgress){C().toast('A booking save is in progress. Finish it before replacing the booking details.','error');return false}setDatesOnlyBooking(null);if($('p4SaveStatus'))$('p4SaveStatus').textContent='';clearBookingValidation();guestDetailsUserChanged=false;const identityBrowser=$('p4IdentityBrowser');if(identityBrowser){delete identityBrowser.dataset.userOpened;identityBrowser.open=true}setBookingDisclosureContext(false);invalidateBookingOwnerShare();invalidatePlanReview();invalidateCareReview();focusDatesAfterIdentity=false;bookingActionGeneration++;bookingExpectedDogId='';bookingIdentityGate='none';bookingSourceOwner='';bookingSourceDogNumber='';bookingRebookingContext=false;for(const [id,key] of [['p4Source','source'],['p4Dog','dogName'],['p4Breed','breed'],['p4Owner','ownerName'],['p4Phone','phone'],['p4Start','startDate'],['p4End','endDate'],['p4Species','species'],['p4DropoffTime','dropoffTime'],['p4PickupTime','pickupTime'],['p4Notes','notes']])if($(id))$(id).value=key==='source'?normalizeRequestSource(v[key]):key==='species'?(v[key]==='cat'?'cat':'dog'):v[key]??'';for(const id of ['p4DropoffTime','p4PickupTime'])$(id)?.dispatchEvent(new Event('change',{bubbles:true}));if($('p4DogIdentity'))$('p4DogIdentity').value='';const host=$('p4ReturningMini');clearCareReviewEvidence(host);if(host)host.innerHTML=v.dogName?'<div class="p4-empty">Confirm the exact Dog ID before reusing a care profile.</div>':'';if(v.startDate||v.endDate)bookingContext({dogName:v.dogName},'booking');else{$('p4BookingContext').hidden=true}updateDecision();if(v.dogId&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v.dogId))){bookingExpectedDogId=String(v.dogId);bookingIdentityGate='pending';$('p4DogIdentity').innerHTML=identityOptions(true);updateDecision();const generation=bookingActionGeneration,snapshot=captureBookingFields();void resolveBookingIdentity(bookingExpectedDogId,generation,snapshot)}return true}
function validationIssues(v,potential=false,requireSource=true){const issues={};if(!v.dogName)issues.dogName='Dog name is required.';if(!v.startDate)issues.startDate='Start date is required.';if(datesOnlyBooking&&v.startDate&&v.startDate<C().addDays(C().today(),1))issues.startDate='Choose a future check-in date.';if(!v.endDate)issues.endDate='End date is required.';if(v.startDate&&v.endDate&&v.endDate<v.startDate)issues.endDate='End date cannot be before start date.';if(requireSource&&!v.source)issues.source='Choose where the Boarding request came from.';if(potential&&!v.ownerName)issues.ownerName='Owner name is required for a Potential Stay.';if(potential&&!v.phone)issues.phone='Contact number is required for a Potential Stay.';return issues}
function validate(v,potential=false,requireSource=true){const issues=validationIssues(v,potential,requireSource);if(Object.keys(issues).length)throw Error(Object.values(issues)[0])}
let bookingValidationAttempted=false;
function renderBookingValidation(v=values(),potential=$('p4SavePotential')?.dataset.validationKind==='potential'){const issues=bookingValidationAttempted?validationIssues(v,potential):{};const mapping={dogName:['p4Dog','p4DogError'],startDate:['p4Start','p4StartError'],endDate:['p4End','p4EndError'],source:['p4Source','p4SourceError'],ownerName:['p4Owner','p4OwnerError'],phone:['p4Phone','p4PhoneError']};for(const [key,[fieldId,errorId]] of Object.entries(mapping)){const field=$(fieldId),error=$(errorId),message=issues[key]||'';if(field){if(message)field.setAttribute('aria-invalid','true');else field.removeAttribute('aria-invalid')}if(error){error.textContent=message;error.hidden=!message}}return issues}
function clearBookingValidation(){bookingValidationAttempted=false;if($('p4SavePotential'))delete $('p4SavePotential').dataset.validationKind;renderBookingValidation()}
function setBookingDisclosureContext(returningContext,verified=false){if(visitPlanLayout)return;const tools=$('p4EnquiryTools'),details=$('p4GuestDetails'),section=tools?.closest('.p4-section'),plan=$('p4PlanDisclosure');if(tools)tools.open=!returningContext;section?.querySelectorAll(':scope > h3, :scope > p').forEach(node=>node.hidden=returningContext);if(section&&plan){if(!bookingIntakeHome)bookingIntakeHome={parent:section.parentNode,next:section.nextSibling};if(returningContext&&section.parentNode===bookingIntakeHome.parent)plan.parentNode.insertBefore(section,plan);else if(!returningContext&&section.parentNode!==bookingIntakeHome.parent)bookingIntakeHome.parent.insertBefore(section,bookingIntakeHome.next?.parentNode===bookingIntakeHome.parent?bookingIntakeHome.next:null)}if(details){if(returningContext){guestDetailsUserChanged=false;details.open=!verified}else details.open=true}}
function compactVerifiedGuestDetails(){const details=$('p4GuestDetails');if(details&&!guestDetailsUserChanged&&!details.contains(document.activeElement)&&!details.querySelector('[aria-invalid="true"]')&&!$('p4PlanDisclosure')?.open)details.open=false}
function validateForSave(kind){bookingValidationAttempted=true;$('p4SavePotential').dataset.validationKind=kind;const issues=renderBookingValidation(values(),kind==='potential');const first=Object.keys(issues)[0];if(!first)return true;const fieldId={dogName:'p4Dog',startDate:'p4Start',endDate:'p4End',source:'p4Source',ownerName:'p4Owner',phone:'p4Phone'}[first],field=$(fieldId);if(first==='source'||first==='ownerName'||first==='phone')$('p4GuestDetails').open=true;field?.scrollIntoView?.({block:'nearest'});field?.focus();return false}
async function returning(dog,phone,hostId='p4Returning',dogId='',isCurrent=()=>true){const host=$(hostId);if(!host)return null;if(!dogId){host.innerHTML='<div class="p4-empty">Name and phone matches can include another dog. Choose the exact Dog ID in Booking before reviewing care history.</div>';return null}host.innerHTML='<div class="p4-empty">Checking this Dog ID…</div>';try{const response=await C().read({action:'get_dog_history',dogName:dog,dogId},{maxAttempts:1,timeoutMs:25000}),history=response?.history||{},stays=Array.isArray(history.previousStays)?history.previousStays:[],count=Number(history.stayCount||stays.length),number=displayDogNumber(history.dogNumber||dogIdentities.find(item=>item.dogId===dogId)?.dogNumber);if(!isCurrent())return null;host.innerHTML=`<div class="p4-return"><strong>🐾 ${number?`Dog ID ${C().esc(number)}`:'Selected dog'} · ${count} stay${count===1?'':'s'}</strong><span>${stays[0]?.endDate?`Last stay ended ${C().esc(C().fmt(stays[0].endDate,true))}`:'Exact Dog ID history'}</span></div>`;return{matched:count>0,stayCount:count,history}}catch(_){if(isCurrent())host.innerHTML='<div class="p4-empty">Exact Dog ID history is unavailable. Name-based results are hidden to avoid mixing dogs.</div>';return null}}
function updateDecision(){const speciesField=$('p4Species'),chosen=selectedIdentity();if(speciesField){speciesField.disabled=!!chosen;if(chosen)speciesField.value=chosen.species||'dog';}syncEndMin();const rebooking=!!$('p4BookingContext')&&!$('p4BookingContext').hidden&&!!$('p4BookingContext').querySelector('[data-p4-context-new-dates]');const sl=$('p4Start')?.closest('label')?.querySelector('span'),el=$('p4End')?.closest('label')?.querySelector('span');if(sl)sl.textContent=rebooking?'New check-in':'Check-in';if(el)el.textContent=rebooking?'New check-out':'Check-out';renderIdentitySuggestions();const saveButton=$('p4SaveConfirmed'),locked=!!bookingPlan?.locked||singleSaveInProgress;if(saveButton)saveButton.disabled=locked||bookingIdentityGate!=='none'&&bookingIdentityGate!=='ready';if($('p4SavePotential'))$('p4SavePotential').disabled=locked;syncIdentityBrowserState();renderIdentityCards();const v=values(),dup=v.dogName&&v.startDate&&v.endDate?C().duplicate(v.dogName,v.startDate,v.endDate):null,w=$('p4Duplicate');const dateHint=$('p4BookingContext')?.querySelector('[data-p4-context-new-dates]');if(dateHint){const parse=x=>{const d=new Date(`${x}T00:00:00Z`);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x?d:null},start=parse(v.startDate),end=parse(v.endDate);dateHint.hidden=false;dateHint.textContent=start&&end&&end>=start?` · New stay ${start.getTime()===end.getTime()?`${new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(start)} (Same-day stay)`:`${new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(start)}–${new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(end)}`}`:' · Review new dates'}if(w){w.hidden=!dup;w.textContent=dup?`⚠️ Possible duplicate: ${dup.dogName} already has ${dup.bookingType} for ${C().fmt(dup.startDate)}–${C().fmt(dup.endDate)}.`:''}C().renderBookingOverlap?.(v.startDate,v.endDate,v.dogName,$('p4BookingOverlap'))}
async function parseShot(file){if(!file||!String(file.type||'').startsWith('image/'))throw Error('Choose a screenshot image first.');if(shotUrl)URL.revokeObjectURL(shotUrl);shotUrl=URL.createObjectURL(file);const img=$('p4ScreenshotPreview');img.src=shotUrl;img.hidden=false;if(typeof window.TextDetector!=='function'){C().toast('Screenshot attached. This browser cannot extract image text on-device; paste the message text below.','info');return''}const bitmap=await createImageBitmap(file);try{const blocks=await new window.TextDetector().detect(bitmap),text=(blocks||[]).map(b=>b.rawValue||b.text||'').filter(Boolean).join('\n');if(!text)throw Error('No readable text was detected.');return text}finally{bitmap.close?.()}}
const pendingBookingIntents=new Map();
const verifiedBookingReceipts=new WeakMap();
function uuid(){if(window.crypto?.randomUUID)return window.crypto.randomUUID();if(!window.crypto?.getRandomValues)throw Error('Secure booking identity is unavailable in this browser.');const bytes=new Uint8Array(16);window.crypto.getRandomValues(bytes);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=[...bytes].map(x=>x.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`}
async function writeBookingIntent(payload){const key=JSON.stringify(payload);if(!pendingBookingIntents.has(key)){const intent={...payload,stayIdentityVersion:1,stayId:uuid(),clientMutationId:uuid()};if(intent.action==='create_potential'&&!intent.id)intent.id=uuid();pendingBookingIntents.set(key,intent)}const intent=pendingBookingIntents.get(key),response=await C().write({...intent});if(response?.result==='success'&&!response?.queued){pendingBookingIntents.delete(key);const dogId=String(response.dogId||response.booking?.dogId||''),stayId=String(response.stayId||response.booking?.stayId||'');if(intent.action==='create_boarding'&&validBookingIdentityId(dogId)&&validBookingIdentityId(stayId)&&stayId===String(intent.stayId)&&(!intent.dogId||String(intent.dogId).toLowerCase()===dogId.toLowerCase()))verifiedBookingReceipts.set(response,{action:intent.action,intent:{...intent},dogId,stayId})}else if(response?.result==='conflict'||response?.status==='conflict')pendingBookingIntents.delete(key);return response}
function reviewedCarePayload(v){const review=$('p4ReturningMini');if(!$('p4CareConfirm')?.checked)return null;if(review?.dataset.profileAvailable!=='true'||String(review.dataset.sourceDogId||'').toLowerCase()!==String(v.dogId||'').toLowerCase()||!review.dataset.sourceStayKey||!review.dataset.sourceEndDate)throw Error('The reviewed stay no longer has a usable care source. Review it again before saving.');if(v.startDate&&(review.dataset.sourceCompletedDate||review.dataset.sourceEndDate)>=v.startDate)throw Error('Care can only be inherited from a completed stay that ended before this booking starts.');const profile={},riskFlags={};review.querySelectorAll('[data-p4-care-profile]').forEach(control=>{const value=String(control.value||'').trim();if(value)profile[control.dataset.p4CareProfile]=value});review.querySelectorAll('[data-p4-care-risk]').forEach(control=>{if(control.value==='true')riskFlags[control.dataset.p4CareRisk]=true;else if(control.value==='false')riskFlags[control.dataset.p4CareRisk]=false});if(!Object.keys(profile).length&&!Object.keys(riskFlags).length)throw Error('No saved care values remain to apply. Missing information stays unknown.');return{sourceDogId:review.dataset.sourceDogId,sourceStayId:review.dataset.sourceStayId||'',sourceStayKey:review.dataset.sourceStayKey,sourceEndDate:review.dataset.sourceEndDate,sourceCompletedDate:review.dataset.sourceCompletedDate||review.dataset.sourceEndDate,confirmed:true,profile,riskFlags}}
function capturePlanCare(){const review=$('p4ReturningMini'),draft={profile:{},riskFlags:{}};review?.querySelectorAll('[data-p4-care-profile]').forEach(control=>draft.profile[control.dataset.p4CareProfile]=String(control.value??''));review?.querySelectorAll('[data-p4-care-risk]').forEach(control=>draft.riskFlags[control.dataset.p4CareRisk]=String(control.value??''));const source={},selectedId=selectedIdentity()?.dogId||'';['sourceDogId','sourceStayId','sourceStayKey','sourceEndDate','sourceCompletedDate','profileAvailable'].forEach(key=>source[key]=selectedId&&selectedId===String(review?.dataset?.sourceDogId||'')?String(review?.dataset?.[key]||''):'');return{draft,source,html:review?.innerHTML||'',approved:!!$('p4CareConfirm')?.checked,disclosureOpen:!!review?.querySelector('.p4-care-disclosure')?.open}}
function planCareSourceDisplay(d){const date=d.careSource?.sourceCompletedDate;return`${d.inheritCareReview?'Saved care selected':'No care copied'}${date?` · Source completed ${C().esc(C().fmt(date,true))}`:''}`}
function planDogLabel(d){const id=displayDogNumber(d.dogNumber)||String(d.dogId||'').slice(0,8);return d.dogId?`${d.dogName} · Dog ID ${id}`:`${d.dogName} · New dog`}
function restorePlanDogForm(d){$('p4Species').value=d.species==='cat'?'cat':'dog';invalidateCareReview();bookingActionGeneration++;focusDatesAfterIdentity=false;bookingExpectedDogId=d.dogId||'';bookingIdentityGate=d.dogId?'ready':'none';const dog=$('p4Dog');dog.value=d.dogName||'';dog.readOnly=!!d.readOnly;dog.title=d.dogNameTitle||'';dog.setAttribute('aria-label',d.dogNameAriaLabel||'Dog');const editNote=$('p4DogEditIdentityNote');if(editNote){editNote.hidden=!d.readOnly;editNote.textContent=d.dogNameEditNote||''}$('p4Breed').value=d.breed||'';$('p4Notes').value=d.notes||'';$('p4Source').value=normalizeRequestSource(d.source);const select=$('p4DogIdentity');select.innerHTML=identityOptions(false);if(d.dogId&&!Array.from(select.options).some(option=>option.value===d.dogId)){const option=document.createElement('option');option.value=d.dogId;option.textContent=`Exact saved Dog ID ${d.dogId}`;select.appendChild(option)}select.value=d.dogId||'';const review=$('p4ReturningMini');['sourceDogId','sourceStayId','sourceStayKey','sourceEndDate','sourceCompletedDate','profileAvailable','reviewDogId'].forEach(key=>delete review.dataset[key]);review.innerHTML=d.careReviewHtml||'';if(d.careSource?.profileAvailable!=='true'&&(review.textContent.includes('Loading this Dog ID')||review.textContent.includes('Loading saved care')))review.innerHTML=`<div class="p4-return"><strong>${C().esc(d.dogName||'Dog')} · Dog ID ${C().esc(displayDogNumber(d.dogNumber)||String(d.dogId||''))}</strong><span>Saved care review was interrupted. Retry when ready.</span><div><button type="button" data-p4-load-saved-care>Review saved care</button><span data-p4-care-load-status role="status" aria-live="polite"></span></div></div>`;const retryButton=review.querySelector('[data-p4-load-saved-care]');if(retryButton){retryButton.disabled=false;retryButton.textContent='Review saved care'}if(d.dogId)review.dataset.reviewDogId=String(d.dogId);Object.entries(d.careSource||{}).forEach(([key,value])=>review.dataset[key]=value);const careDisclosure=review.querySelector('.p4-care-disclosure');if(careDisclosure)careDisclosure.open=!!d.careDisclosureOpen;Object.entries(d.careDraft?.profile||{}).forEach(([key,value])=>{const control=review.querySelector(`[data-p4-care-profile="${CSS.escape(key)}"]`);if(control)control.value=value});Object.entries(d.careDraft?.riskFlags||{}).forEach(([key,value])=>{const control=review.querySelector(`[data-p4-care-risk="${CSS.escape(key)}"]`);if(control)control.value=value});const confirm=$('p4CareConfirm'),hasValues=[...review.querySelectorAll('[data-p4-care-profile], [data-p4-care-risk]')].some(control=>String(control.value||'').trim()!=='');if(confirm){confirm.disabled=!hasValues;confirm.checked=hasValues&&!!d.careApproved}const decision=review.querySelector('[data-p4-care-decision]');if(decision)decision.textContent=confirm?.checked?'Reviewed care selected for copying.':hasValues?'Saved care not selected for copying.':'No saved values selected to copy.';const status=$('p4DogIdentityStatus');if(status)status.textContent=d.dogId?'Exact Dog ID selected. Review the details before saving.':'New dog selected. A new Dog ID will be created.';renderIdentityCards();syncReturningVisibility();updateDecision();}
function cancelPlanDogEdit(){if(!editingPlanDogKey||planStarted())return;const targetKey=editingPlanDogKey;if(planDogEditFormBackup)restorePlanDogForm(planDogEditFormBackup);else{const dog=bookingPlan?.dogs?.find(item=>item.key===targetKey);if(dog)restorePlanDogForm(dog)}planDogEditFormBackup=null;editingPlanDogKey='';$('p4PlanAddDog').hidden=false;$('p4PlanDogUpdate').hidden=true;$('p4PlanDogCancel').hidden=true;$('p4PlanDogOmitCare').hidden=true;$('p4DogIdentity').disabled=false;$('p4PlanStatus').textContent='';renderPlan();$('p4PlanDogs').querySelector(`[data-p4-plan-edit-dog="${CSS.escape(targetKey)}"]`)?.focus();}
function editPlanDog(key){if(planStarted()||editingPlanDogKey)return;const dog=bookingPlan?.dogs?.find(item=>item.key===key);if(!dog)return;const care=capturePlanCare(),v=values(),field=$('p4Dog');planDogEditFormBackup={...v,notes:$('p4Notes').value.trim(),readOnly:field.readOnly,dogNameTitle:field.title,dogNameAriaLabel:field.getAttribute('aria-label')||'Dog',dogNameEditNote:$('p4DogEditIdentityNote').textContent,dogNumber:selectedIdentity()?.dogNumber||'',careDraft:JSON.parse(JSON.stringify(care.draft)),careSource:JSON.parse(JSON.stringify(care.source)),careReviewHtml:care.html,careApproved:care.approved,careDisclosureOpen:care.disclosureOpen};editingPlanDogKey=dog.key;restorePlanDogForm(dog);if(dog.dogId){field.readOnly=true;field.title='This dog name stays tied to the selected exact Dog ID while you edit the plan.';field.setAttribute('aria-label',`Dog name for Dog ID ${displayDogNumber(dog.dogNumber)||String(dog.dogId).slice(0,8)}`);$('p4DogEditIdentityNote').textContent='This name stays linked to the selected Dog ID while editing the plan.';$('p4DogEditIdentityNote').hidden=false}$('p4DogIdentity').disabled=true;$('p4PlanAddDog').hidden=true;$('p4PlanDogUpdate').hidden=false;$('p4PlanDogCancel').hidden=false;$('p4PlanDogOmitCare').hidden=!(dog.inheritCareReview||dog.careSource?.profileAvailable==='true');renderPlan();$('p4Dog').focus();}
function updatePlanDog(omitCare=false){
  if(planStarted()||!editingPlanDogKey)return;
  const current=bookingPlan?.dogs?.find(item=>item.key===editingPlanDogKey);if(!current)return;
  const targetKey=current.key;
  const name=$('p4Dog').value.trim(),breed=$('p4Breed').value.trim();
  if(!name)throw Error('Enter the dog name first.');if(!breed)throw Error('Enter the dog’s breed before updating it.');
  if(current.dogId&&name!==current.dogName)throw Error(`This name belongs to exact Dog ID ${current.dogId} and cannot be changed while editing the plan.`);
  if(bookingPlan.dogs.some(item=>item.key!==current.key&&C().norm(item.dogName)===C().norm(name)))throw Error('Dogs with the same name cannot be distinguished safely across these planned dates. Use one dog per plan.');
  if(current.dogId&&(selectedIdentity()?.dogId!==current.dogId||bookingIdentityGate!=='ready'))throw Error('The selected exact Dog ID changed. Cancel and choose the intended identity before editing this plan dog.');if(!current.dogId&&selectedIdentity()?.dogId)throw Error('This captured new dog cannot be changed to an existing Dog ID while editing. Cancel and add the intended identity as a new plan dog.');
  const currentCare=capturePlanCare(),careChanged=JSON.stringify(currentCare.draft)!==JSON.stringify(current.careDraft||{profile:{},riskFlags:{}}),approved=!!$('p4CareConfirm')?.checked,source=current.careSource||{};
  let carePayload=current.inheritCareReview;
  const buildCarePayload=()=>{if(source.profileAvailable!=='true'||!source.sourceStayKey||!source.sourceEndDate)throw Error('The captured care source is unavailable. Cancel this edit and review the source again.');if(bookingPlan.visits.some(visit=>String(source.sourceCompletedDate||source.sourceEndDate)>=visit.startDate))throw Error('Care can only be inherited from a completed stay that ended before every planned visit.');const profile={},riskFlags={};Object.entries(currentCare.draft.profile).forEach(([key,value])=>{if(String(value).trim())profile[key]=String(value).trim()});Object.entries(currentCare.draft.riskFlags).forEach(([key,value])=>{if(value==='true')riskFlags[key]=true;else if(value==='false')riskFlags[key]=false});if(!Object.keys(profile).length&&!Object.keys(riskFlags).length)throw Error('No saved care values remain to apply. Choose “Use no saved care” to leave care unknown.');return{sourceDogId:source.sourceDogId,sourceStayId:source.sourceStayId||'',sourceStayKey:source.sourceStayKey,sourceEndDate:source.sourceEndDate,sourceCompletedDate:source.sourceCompletedDate||source.sourceEndDate,confirmed:true,profile,riskFlags}};
  if(omitCare){carePayload=undefined;const approval=$('p4CareConfirm');if(approval)approval.checked=false;const decision=$('p4ReturningMini')?.querySelector('[data-p4-care-decision]');if(decision)decision.textContent='Saved care not selected for copying.';}
  else if(careChanged){if(!approved)throw Error('Saved care changed. Review and confirm care, or choose “Use no saved care” before updating this dog.');carePayload=buildCarePayload()}
  else if(!approved)carePayload=undefined;
  else if(!carePayload)carePayload=buildCarePayload();
  Object.assign(current,{dogName:name,species:selectedIdentity()?.species||$('p4Species').value,breed,notes:$('p4Notes').value.trim(),source:$('p4Source').value||current.source,careDraft:JSON.parse(JSON.stringify(currentCare.draft)),careSource:JSON.parse(JSON.stringify(current.careSource||{})),careReviewHtml:current.careReviewHtml,careDisclosureOpen:currentCare.disclosureOpen,careApproved:!!carePayload,inheritCareReview:carePayload});
  $('p4Dog').readOnly=false;$('p4Dog').title='';$('p4Dog').setAttribute('aria-label','Dog');$('p4DogEditIdentityNote').hidden=true;planDogEditFormBackup=null;editingPlanDogKey='';$('p4PlanAddDog').hidden=false;$('p4PlanDogUpdate').hidden=true;$('p4PlanDogCancel').hidden=true;$('p4PlanDogOmitCare').hidden=true;$('p4DogIdentity').disabled=false;clearPlanDraftMessage();rebuildPlanRows();renderPlan();$('p4PlanDogs').querySelector(`[data-p4-plan-edit-dog="${CSS.escape(targetKey)}"]`)?.focus();
}
function planEngine(){const api=window.WAFFLE_BOOKING_PLAN;if(!api)throw Error('Multiple visit planning is unavailable right now.');return api}
function installPlanWizard(){const body=$('p4PlanDisclosure')?.querySelector('.p4-plan-body');if(!body||$('p4PlanStepNav'))return;const nav=document.createElement('div');nav.id='p4PlanStepNav';nav.className='p4-plan-steps';nav.setAttribute('role','group');nav.setAttribute('aria-label','Visit plan progress');nav.innerHTML=['Owner','Dogs','Dates','Review'].map((name,i)=>`<button type="button" data-p4-plan-step="${i}" aria-current="${i===0?'step':'false'}">${name}</button>`).join('');const label=document.createElement('p');label.id='p4PlanStepLabel';label.className='p4-plan-step-label';label.setAttribute('aria-live','polite');const heading=document.createElement('h4');heading.id='p4PlanStageHeading';heading.tabIndex=-1;body.insertBefore(nav,body.firstChild);body.insertBefore(label,nav.nextSibling);body.insertBefore(heading,label.nextSibling);const panels=document.createElement('div');panels.id='p4PlanWizardFields';panels.innerHTML='<section id="p4PlanOwnerFields"></section><section id="p4PlanDogFields"></section>';body.insertBefore(panels,body.children[3]);const actions=document.createElement('div');actions.id='p4PlanStepActions';actions.className='p4-actions';actions.innerHTML='<button type="button" id="p4PlanBack">Back</button><button type="button" class="primary" id="p4PlanNext">Next</button>';body.appendChild(actions);$('p4PlanBack').onclick=()=>{setPlanStage(planStage-1);$('p4PlanStageHeading')?.focus()};$('p4PlanNext').onclick=()=>{try{if(editingPlanDogKey)throw Error('Update or cancel the current dog edit before moving to another step.');if(planStage===0){const source=$('p4Source'),message='Choose where the Boarding request came from.';if(!normalizeRequestSource(source?.value)){const details=$('p4GuestDetails'),error=$('p4SourceError');if(details)details.open=true;if(source)source.setAttribute('aria-invalid','true');if(error){error.textContent=message;error.hidden=false} $('p4PlanStatus').textContent=message;source?.scrollIntoView?.({block:'nearest'});source?.focus();return}const p=ensurePlan();p.ownerName=$('p4PlanOwner').value.trim();p.phone=$('p4PlanPhone').value.trim();if(!p.ownerName)throw Error('Enter the shared owner name first.')}if(planStage===1&&!bookingPlan?.dogs?.length)throw Error('Add at least one dog first.');if(planStage===2&&!bookingPlan?.visits?.length)throw Error('Add at least one date set first.');if(planStage===2){reviewPlan();if(!bookingPlan?.reviewed)return}setPlanStage(planStage+1);$('p4PlanStageHeading')?.focus()}catch(e){$('p4PlanStatus').textContent=e.message||String(e)}};nav.querySelectorAll('button').forEach(b=>b.onclick=()=>{const stage=Number(b.dataset.p4PlanStep);if(stage<=planStage){setPlanStage(stage);$('p4PlanStageHeading')?.focus()}else $('p4PlanNext').click()});const style=document.createElement('style');style.id='p4WizardStyles';style.textContent='.p4-plan-steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:.5rem 0;border-bottom:1px solid var(--wh-border,#d5dee9)}#p4PlanStepNav>button{min-width:0;min-height:44px;padding:.4rem .15rem;border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;color:var(--wh-text-muted,#526174);box-shadow:none;font-size:.875rem;cursor:pointer}#p4PlanStepNav>button[aria-current="step"]{border-bottom-color:var(--wh75-accent,#7c3aed);color:var(--wh75-accent-ink,#4c1d95);font-weight:800}#p4PlanStepNav>button:focus-visible{outline:2px solid var(--wh75-accent-ink,#4c1d95);outline-offset:-2px}.p4-plan-step-label{margin:.35rem 0 .75rem;font-weight:700}#p4PlanStageHeading{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}.p4-identity-picker{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:.5rem;margin:.5rem 0}.p4-identity-card{display:flex;align-items:center;text-align:left;gap:.65rem;padding:.7rem;min-height:72px;border:1px solid var(--wh-border,#aaa);border-radius:.65rem;background:var(--wh-surface,#fff);color:inherit;cursor:pointer;min-width:0}.p4-identity-card[aria-pressed="true"]{outline:2px solid var(--wh-accent,#b45309)}.p4-identity-card img{width:48px;height:48px;object-fit:cover;border-radius:50%;flex:none}.p4-identity-card span{display:grid;gap:.2rem;min-width:0;overflow-wrap:anywhere}.p4-identity-card small{font-size:.8rem;line-height:1.35}.p4-plan-result-group{display:grid;gap:.35rem;border:1px solid var(--wh-border,#aaa);border-radius:.65rem;padding:.7rem}.p4-plan-result-dates{display:flex;flex-wrap:wrap;gap:.35rem}.p4-plan-result-dates>span{color:var(--wh-text,#1f2937);border:1px solid var(--wh-border,#aaa);border-radius:999px;padding:.25rem .55rem;overflow-wrap:anywhere}.p4-plan [hidden],[data-p4-panel="booking"] [hidden]{display:none!important}body.dark-theme .p4-plan-step-label,body.dark-theme .p4-identity-card small,body.dark-theme .p4-plan-result-group,body.dark-theme .p4-plan-result-dates>span,body.dark-theme #p4PlanStatus{color:#e2e8f0}body.dark-theme .p4-identity-card small{color:#cbd5e1}';document.head.appendChild(style);setPlanStage(0)}
function mountPlanFields(){if(planFieldHomes.length)return;const owner=$('p4PlanOwnerFields'),dogs=$('p4PlanDogFields');for(const [id,target] of [['p4PlanOwner',owner],['p4PlanPhone',owner],['p4Source',owner],['p4Dog',dogs],['p4Breed',dogs],['p4Notes',dogs]]){const field=$(id)?.closest('label');if(!field||!target)continue;const marker=document.createComment(`home:${id}`);field.parentNode.insertBefore(marker,field);planFieldHomes.push({field,marker});target.appendChild(field)}for(const [id,target] of [['p4IdentityBrowser',dogs],['p4BookingContext',dogs],['p4ReturningMini',dogs]]){const field=$(id);if(!field||!target)continue;const marker=document.createComment(`home:${id}`);field.parentNode.insertBefore(marker,field);planFieldHomes.push({field,marker});target.appendChild(field)}}
function restorePlanFields(){for(const {field,marker} of planFieldHomes.splice(0)){marker.parentNode?.insertBefore(field,marker);marker.remove()}}
function setPlanWizardMode(active){const section=$('p4PlanDisclosure')?.closest('.p4-section'),intake=$('p4Paste')?.closest('.p4-section'),disclosure=$('p4PlanDisclosure');if(active){if(!planModeVisibility){planModeVisibility={intake:intake?.hidden,guestDetailsOpen:$('p4GuestDetails')?.open,identityBrowserOpen:$('p4IdentityBrowser')?.open,identityBrowserHidden:$('p4IdentityBrowser')?.hidden,identityBrowserUserOpened:$('p4IdentityBrowser')?.dataset.userOpened,children:section?Array.from(section.children).filter(child=>child!==disclosure).map(child=>[child,child.hidden]):[]};}if(intake)intake.hidden=true;if(section)Array.from(section.children).forEach(child=>{if(child!==disclosure)child.hidden=true});mountPlanFields();if($('p4GuestDetails'))$('p4GuestDetails').open=true;const identityBrowser=$('p4IdentityBrowser');if(identityBrowser&&!identityBrowser.open)identityBrowser.open=true}else{restorePlanFields();if(planModeVisibility){if($('p4GuestDetails'))$('p4GuestDetails').open=!!planModeVisibility.guestDetailsOpen;const identityBrowser=$('p4IdentityBrowser');if(identityBrowser){identityBrowser.open=!!planModeVisibility.identityBrowserOpen;identityBrowser.hidden=!!planModeVisibility.identityBrowserHidden;if(planModeVisibility.identityBrowserUserOpened===undefined){if(planModeVisibility.identityBrowserOpen)identityBrowser.dataset.userOpened='true';else delete identityBrowser.dataset.userOpened}else identityBrowser.dataset.userOpened=planModeVisibility.identityBrowserUserOpened}if(intake)intake.hidden=!!planModeVisibility.intake;planModeVisibility.children.forEach(([child,hidden])=>child.hidden=hidden);planModeVisibility=null}}}
function syncPlanReviewVisibility(){const reviewStage=planStage===3,attempted=planStarted();$('p4PlanRows').hidden=!reviewStage||!attempted;$('p4PlanPreview').hidden=!reviewStage;const details=$('p4PlanPreview')?.querySelector('.p4-plan-review-dogs');if(details)details.hidden=attempted}
function syncReturningVisibility(){const host=$('p4ReturningMini');if(!host)return;const hasContext=!!String(host.textContent||'').trim(),disclosure=$('p4PlanDisclosure');host.hidden=!hasContext||!visitPlanLayout&&!!disclosure?.open&&planStage!==1;updateBookingContextReview()}
function setPlanStage(stage){if(visitPlanLayout){syncVisitPlanModal();return}if(editingPlanDogKey){const editor=$('p4PlanDisclosure');if(editor&&!editor.open)editor.open=true;if(Number(stage)!==1){$('p4PlanStatus').textContent='Update or cancel the current dog edit before moving to another step.';return}}planStage=Math.max(0,Math.min(3,stage));clearPlanDraftMessage();const disclosure=$('p4PlanDisclosure'),body=disclosure?.querySelector('.p4-plan-body');if(!body)return;setPlanWizardMode(disclosure.open);const stepNames=['Owner','Dogs','Dates','Review'];body.querySelectorAll('#p4PlanStepNav button').forEach(b=>b.setAttribute('aria-current',Number(b.dataset.p4PlanStep)===planStage?'step':'false'));$('p4PlanStepLabel').textContent=`Step ${planStage+1} of 4 · ${stepNames[planStage]}`;const heading=$('p4PlanStageHeading');if(heading)heading.textContent=stepNames[planStage];const ownerFields=[$('p4PlanOwner')?.closest('label'),$('p4PlanPhone')?.closest('label'),$('p4Source')?.closest('label')],dogFields=['p4Dog','p4Breed','p4Notes'].map(id=>$(id)?.closest('label')).filter(Boolean),identityBrowser=$('p4IdentityBrowser'),dateFields=['p4PlanMode','p4PlanStart','p4PlanEnd','p4PlanUntil'].map(id=>$(id)?.closest('label')).filter(Boolean),search=$('p4IdentitySearch'),cards=$('p4IdentityCards');if(!disclosure.open){[...ownerFields,...dogFields,...dateFields].filter(Boolean).forEach(el=>el.hidden=false);if($('p4DogIdentity'))$('p4DogIdentity').disabled=!!(bookingPlan?.locked||singleSaveInProgress);syncIdentityBrowserState();syncReturningVisibility();return}ownerFields.forEach(el=>{if(el)el.hidden=planStage!==0});dogFields.forEach(el=>{el.hidden=planStage!==1});dateFields.forEach(el=>{el.hidden=planStage!==2||el.classList.contains('p4-plan-end')&&$('p4PlanMode').value==='same-day'||el.classList.contains('p4-plan-weekly')&&$('p4PlanMode').value!=='same-day'});if(identityBrowser){const hidden=planStage!==1;if(identityBrowser.hidden!==hidden)identityBrowser.hidden=hidden;if(!identityBrowser.open)identityBrowser.open=true}if($('p4DogIdentity'))$('p4DogIdentity').disabled=planStarted()||planStage!==1||!!editingPlanDogKey;$('p4PlanDogs').hidden=planStage!==1;$('p4PlanVisits').hidden=planStage!==2;syncPlanReviewVisibility();$('p4PlanAckLabel').hidden=planStage!==3||!bookingPlan?.reviewWarnings?.length;const context=$('p4BookingContext'),returningMini=$('p4ReturningMini');if(context)context.hidden=planStage!==1||!context.textContent.trim();if(returningMini)returningMini.hidden=planStage!==1||!returningMini.textContent.trim();syncIdentityBrowserState();const addDog=$('p4PlanAddDog'),addVisit=$('p4PlanAddVisit'),weekly=$('p4PlanWeekly');if(addDog)addDog.hidden=planStage!==1||!!editingPlanDogKey;$("p4PlanDogUpdate").hidden=planStage!==1||!editingPlanDogKey;$("p4PlanDogCancel").hidden=planStage!==1||!editingPlanDogKey;const editingDog=bookingPlan?.dogs?.find(dog=>dog.key===editingPlanDogKey);$("p4PlanDogOmitCare").hidden=planStage!==1||!editingPlanDogKey||!(editingDog?.inheritCareReview||editingDog?.careSource?.profileAvailable==='true');if(addVisit)addVisit.hidden=planStage!==2;if(weekly)weekly.hidden=planStage!==2||$('p4PlanMode').value!=='same-day';$('p4PlanReview').hidden=planStage!==3;$('p4PlanSave').hidden=planStage!==3;$('p4PlanClear').hidden=planStage!==3;$('p4PlanBack').hidden=planStage===0;$('p4PlanNext').hidden=planStage===3;syncReturningVisibility()}
function planStarted(){return !!(bookingPlan?.attempted||bookingPlan?.locked||bookingPlan?.rows?.some(r=>r.attempted))}
function clearPlanDraftMessage(){if(!planStarted()&&$('p4PlanStatus'))$('p4PlanStatus').textContent=''}
function planSetLocked(locked){
  const batchLocked=!!(locked||bookingPlan?.locked),planFrozen=batchLocked||planStarted();
  ['p4PlanOwner','p4PlanPhone','p4PlanMode','p4PlanStart','p4PlanEnd','p4PlanUntil','p4PlanAddDog','p4PlanDogUpdate','p4PlanDogCancel','p4PlanDogOmitCare','p4PlanAddVisit','p4PlanWeekly','p4PlanReview'].forEach(id=>{if($(id))$(id).disabled=planFrozen});
  ['p4DogIdentity','p4LoadDogIdentities','p4Dog','p4Breed','p4Owner','p4Phone','p4Start','p4End','p4Notes','p4Source','p4ParseBooking','p4Screenshot','p4SavePotential'].forEach(id=>{if($(id))$(id).disabled=batchLocked||singleSaveInProgress});
  if($('p4SaveConfirmed'))$('p4SaveConfirmed').disabled=batchLocked||singleSaveInProgress||bookingIdentityGate!=='none'&&bookingIdentityGate!=='ready';
  if($('p4PlanCapacityAck'))$('p4PlanCapacityAck').disabled=planFrozen;
  if($('p4PlanSave'))$('p4PlanSave').disabled=batchLocked||!!bookingPlan?.locked||!bookingPlan?.reviewed||!!bookingPlan?.reviewWarnings?.length&&!$('p4PlanCapacityAck')?.checked||bookingPlan?.rows?.length>0&&bookingPlan.rows.every(r=>r.status==='saved');
  if($('p4PlanClear'))$('p4PlanClear').disabled=!bookingPlan||bookingPlan.locked||planStarted()&&(!bookingPlan.rows.length||!bookingPlan.rows.every(r=>r.status==='saved'));
}
function invalidatePlanReview(){if(!bookingPlan||planStarted())return;bookingPlan.reviewed=false;bookingPlan.reviewSnapshot='';$('p4PlanPreview').innerHTML='';$('p4PlanSave').disabled=true;$('p4PlanAckLabel').hidden=true;$('p4PlanCapacityAck').checked=false}
function safePlanIntakeLink(value){try{const url=new URL(String(value||''));return url.protocol==='https:'&&!url.username&&!url.password?url.href:''}catch(_){return ''}}
function validBookingIdentityId(value){return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value||''))}
function planResultStatusLabel(row){if(row?.status==='saved')return 'Saved';if(row?.status==='queued')return 'Pending Sync · not confirmed';if(row?.status==='saving')return 'Saving';if(row?.error||row?.status==='error')return 'Needs attention';if(row?.status==='pending')return row.attempted?'Not confirmed':'Not saved';return 'Not confirmed'}
function planProgressAnnouncement(plan){const rows=plan?.rows||[],saved=rows.filter(row=>row.status==='saved').length,queued=rows.filter(row=>row.status==='queued').length,attention=rows.some(row=>row.status==='error'||row.status==='pending'&&row.error);if(plan?.locked)return'Saving planned visits. Check each visit for progress.';if(attention)return'Some visits need attention. Review each visit before resuming.';if(queued)return'Waiting for sync confirmation';if(rows.length&&saved===rows.length)return'All planned visits saved.';if(saved)return'Some visits saved. Review each visit to continue.';return'No visits saved yet.'}
function planOwnerCareIdentity(row,dog){const payload=row?.payload||{},dogId=String(payload.dogId||dog?.dogId||'').trim(),stayId=String(payload.stayId||'').trim(),dogNumber=String(row?.dogNumber||dog?.dogNumber||'');if(row?.status!=='saved'||!validBookingIdentityId(dogId)||!validBookingIdentityId(stayId)||!displayDogNumber(dogNumber)||!String(payload.dogName||dog?.dogName||'').trim()||!payload.startDate||!payload.endDate)return null;return{dogName:String(payload.dogName||dog?.dogName||''),dogId,stayId,startDate:String(payload.startDate),endDate:String(payload.endDate),dogNumber,ownerName:String(payload.ownerName||bookingPlan?.ownerName||''),phone:String(payload.phone||bookingPlan?.phone||'')}}
function createPlanOwnerCareReceipt(row,dog,identity){return{kind:'saved-plan-row',plan:bookingPlan,row,payloadSnapshot:JSON.stringify(row.payload||{}),dogKey:row.dogKey,dogId:identity.dogId,stayId:identity.stayId,fingerprint:ownerSnapshot(identity)}}
function verifiedPlanOwnerCareReceipt(receipt,v){if(!receipt||receipt.kind!=='saved-plan-row'||receipt.plan!==bookingPlan||bookingPlan?.locked||singleSaveInProgress||!(bookingPlan?.rows||[]).includes(receipt.row)||receipt.row?.status!=='saved'||receipt.row.dogKey!==receipt.dogKey||JSON.stringify(receipt.row.payload||{})!==receipt.payloadSnapshot||receipt.fingerprint!==ownerSnapshot(v))return null;const dog=(bookingPlan?.dogs||[]).find(item=>item.key===receipt.dogKey),identity=planOwnerCareIdentity(receipt.row,dog);if(!identity||identity.dogId.toLowerCase()!==String(receipt.dogId).toLowerCase()||identity.stayId.toLowerCase()!==String(receipt.stayId).toLowerCase()||!currentStayRowsAgree(v,identity.stayId,identity.dogId,true))return null;return{stayId:identity.stayId,dogId:identity.dogId}}
function storePreparedPlanCareLink(receipt,v,link){const safeLink=safePlanIntakeLink(link),identity=verifiedPlanOwnerCareReceipt(receipt,v);if(!safeLink||!identity||receipt.row.status!=='saved')return false;receipt.row.intakeLink=safeLink;renderPlan();return true}
function openPlanRowOwnerCareLink(key,trigger){if(bookingPlan?.locked||singleSaveInProgress)return;const row=(bookingPlan?.rows||[]).find(item=>item.key===key),dog=(bookingPlan?.dogs||[]).find(item=>item.key===row?.dogKey),identity=planOwnerCareIdentity(row,dog);if(!identity||safePlanIntakeLink(row.intakeLink))return;fillOwner(identity,createPlanOwnerCareReceipt(row,dog,identity));if(visitPlanLayout){const opener=visitPlanOpener;closeVisitPlan();C().open('owner',opener)}else C().open('owner',trigger)}
function installPlanShareStyles(){if($('p4PlanShareStyles'))return;const style=document.createElement('style');style.id='p4PlanShareStyles';style.textContent='.p4-plan-next-action,.p4-plan-share-card,.p4-plan-result-group{overflow-wrap:anywhere;min-width:0}.p4-plan-result-dates{display:grid;gap:.45rem;min-width:0}.p4-plan-result-row{display:grid;gap:.3rem;min-width:0;padding:.5rem;border:1px solid var(--wh-border,#d8d8d8);border-radius:.55rem;overflow-wrap:anywhere}.p4-plan-result-row button{justify-self:start;min-height:44px;max-width:100%;font:inherit;overflow-wrap:anywhere}.p4-plan-result-error{min-width:0}.p4-plan-result-error summary{min-height:44px;display:list-item;padding:.35rem 0;cursor:pointer}.p4-plan-result-error p{margin:.25rem 0;overflow-wrap:anywhere;white-space:pre-wrap}.p4-plan-result-link-state{font-weight:600}.p4-plan-queue-review{display:block;min-height:44px;margin:.5rem 0;padding:.45rem .75rem;border:1px solid var(--wh-border,#aaa);border-radius:.55rem;background:var(--wh-surface,#fff);color:inherit;font:inherit;font-weight:700;max-width:100%;overflow-wrap:anywhere}.p4-plan-share{margin:.75rem 0;border:1px solid var(--wh-border,#d8d8d8);border-radius:.65rem;padding:.65rem;min-width:0}.p4-plan-share summary{min-height:44px;display:list-item;padding:.4rem 0;font-weight:700;cursor:pointer}.p4-plan-share-body{display:grid;gap:.65rem;min-width:0}.p4-plan-share-choice{display:grid;gap:.3rem;min-width:0;font-weight:700}.p4-plan-share-choice select{box-sizing:border-box;width:100%;max-width:100%;min-width:0;min-height:44px;font:inherit}.p4-plan-share-card{border:1px solid var(--wh-border,#d8d8d8);border-radius:.6rem;padding:.7rem;min-width:0}.p4-plan-share-card p{overflow-wrap:anywhere}.p4-plan-share-link{display:grid;gap:.3rem;min-width:0}.p4-plan-share-link textarea{box-sizing:border-box;width:100%;max-width:100%;min-width:0;overflow-wrap:anywhere}.p4-plan-share-card .p4-actions{margin:.5rem 0}.p4-plan-share-card button{min-height:44px;max-width:100%;overflow-wrap:anywhere}.p4-plan-share :focus-visible,.p4-plan-queue-review:focus-visible{outline:2px solid var(--wh-accent,#b45309);outline-offset:2px}body.dark-theme .p4-plan-next-action,body.dark-theme .p4-plan-share-card,body.dark-theme .p4-plan-result-row{color:#e2e8f0}@media(max-width:420px){.p4-plan-share{padding:.5rem}.p4-plan-share-card{padding:.55rem}.p4-plan-share-card .p4-actions button{width:100%}.p4-plan-result-row button{width:100%}}';document.head.appendChild(style)}
function planShareRows(){return(bookingPlan?.rows||[]).filter(row=>row.status==='saved'&&safePlanIntakeLink(row.intakeLink))}
function planResumeRows(){const rows=bookingPlan?.rows||[],dogs=bookingPlan?.dogs||[],queuedWithoutDogId=new Set(rows.filter(row=>row.status==='queued'&&!String(row.payload?.dogId||dogs.find(dog=>dog.key===row.dogKey)?.dogId||'').trim()).map(row=>row.dogKey));return rows.filter(row=>row.status!=='saved'&&row.status!=='queued'&&!(queuedWithoutDogId.has(row.dogKey)&&!String(row.payload?.dogId||'').trim()))}
async function reconcileQueuedPlanRows(trigger=null){const plan=bookingPlan,queued=(plan?.rows||[]).filter(row=>row.status==='queued'),status=$('p4PlanStatus'),saveButton=$('p4PlanSave'),modal=visitPlanLayout?$('p4VisitModal'):C().modal(),focusTarget=trigger&&typeof trigger.focus==='function'?trigger:document.activeElement===saveButton?saveButton:null;let focusMoved=false,pageBlurred=false;const trackFocus=event=>{if(event.target!==focusTarget&&event.target!==document.body&&event.target!==document.documentElement)focusMoved=true},trackBlur=()=>{pageBlurred=true};if(!queued.length||plan?.locked||planRecoveryCheckInFlight)return;planRecoveryCheckInFlight=true;plan.locked=true;planSetLocked(true);$('p4PlanRows')?.querySelectorAll('[data-p4-plan-queue-review],[data-p4-plan-check-saved]').forEach(button=>button.disabled=true);document.addEventListener('focusin',trackFocus,true);window.addEventListener('blur',trackBlur);if(status)status.textContent='Checking the exact Dog ID and stay dates with Waffle…';let matched=0,message='No queued visit matched an exact Dog ID, Stay ID and date result. Queued visits remain unconfirmed; open Pending Sync and check again.';try{let identities=null;const histories=new Map();for(const row of queued){if(bookingPlan!==plan)break;const dog=plan.dogs.find(item=>item.key===row.dogKey),payload=row.payload||{};let dogId=String(payload.dogId||dog?.dogId||'').trim();if(!dogId){if(!identities){const response=await Promise.resolve().then(()=>C().read({action:'list_dog_identities'},{maxAttempts:1,timeoutMs:20000}));if(bookingPlan!==plan)break;if(response?.result!=='success'||!Array.isArray(response.identities))throw Error('Dog identities could not be confirmed.');identities=response.identities}const name=String(payload.dogName||dog?.dogName||'').trim().toLocaleLowerCase(),sameName=identities.filter(item=>String(item?.dogName||'').trim().toLocaleLowerCase()===name&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(item?.dogId||'')));if(sameName.length!==1)continue;dogId=String(sameName[0].dogId)}if(!dogId)continue;let history=histories.get(dogId.toLowerCase());if(!history){const response=await C().read({action:'get_dog_history',dogName:String(payload.dogName||dog?.dogName||''),dogId},{maxAttempts:1,timeoutMs:25000});if(bookingPlan!==plan)break;if(response?.result!=='success'||String(response.history?.dogId||'').toLowerCase()!==dogId.toLowerCase())continue;history=response.history;histories.set(dogId.toLowerCase(),history)}if(bookingPlan!==plan)break;const exact=(history.previousStays||[]).filter(stay=>String(stay.stayId||'').toLowerCase()===String(payload.stayId||'').toLowerCase()&&String(stay.dogId||'').toLowerCase()===dogId.toLowerCase()&&String(stay.startDate||'')===String(payload.startDate||'')&&String(stay.endDate||'')===String(payload.endDate||'')&&['boarding','confirmed boarding'].includes(String(stay.bookingType||'').trim().toLowerCase()));if(exact.length!==1)continue;row.status='saved';row.error='';row.dogNumber=String(history.dogNumber||'');if(dog){dog.dogId=dogId;if(row.dogNumber)dog.dogNumber=row.dogNumber}for(const sibling of plan.rows){if(sibling.dogKey!==row.dogKey||sibling===row||sibling.status!=='pending'||sibling.attempted||String(sibling.payload?.dogId||''))continue;sibling.payload.dogId=dogId;sibling.payload.inheritDogPhoto=true}matched++}if(matched)message=`${matched} queued ${matched===1?'visit is':'visits are'} confirmed in bookings by Dog ID, Stay ID and dates. No care link was returned; prepare it later in Owner Care Link in Care.`;if(matched)window.dispatchEvent(new CustomEvent('waffle:phase4-data-changed'))}catch(_){message='Bookings could not confirm the queued visit. Its result remains queued; open Pending Sync and check again.'}finally{document.removeEventListener('focusin',trackFocus,true);window.removeEventListener('blur',trackBlur);planRecoveryCheckInFlight=false;if(bookingPlan===plan){plan.locked=false;planSetLocked(false);renderPlan();const mayRestoreFocus=focusTarget&&!focusMoved&&!pageBlurred&&document.visibilityState==='visible'&&modal&&(modal.tagName==='DIALOG'?modal.open:!modal.hidden);if(mayRestoreFocus){const currentSaveButton=$('p4PlanSave'),target=focusTarget.isConnected&&modal.contains(focusTarget)&&!focusTarget.disabled?focusTarget:currentSaveButton&&!currentSaveButton.disabled?currentSaveButton:$('p4PlanRows')?.querySelector('[data-p4-plan-share-focus="next-action"]');target?.focus()}if(status)status.textContent=message}}}
function planNextAction(counts,rows,locked){const savedRows=rows.filter(row=>row.status==='saved'),missingLinkRows=savedRows.filter(row=>!safePlanIntakeLink(row.intakeLink)),missingLink=missingLinkRows.length>0,unfinished=rows.some(row=>row.status!=='saved');if(locked||rows.some(row=>row.status==='saving'))return 'Visits are still saving. Wait for the current save to finish.';if(counts.queued&&counts.attention)return 'A visit is waiting in Pending Sync and another needs attention. Check saved visits, then resume the other visits.';if(counts.queued)return 'A visit is waiting in Pending Sync and is not confirmed saved. Check saved visits; if it is not listed yet, open Pending Sync.';if(counts.attention)return 'Review the visit that needs attention, then resume the remaining visits.';if(unfinished&&counts.saved)return 'Some visits are saved and others are unfinished. Resume planned visits to continue.';if(unfinished)return 'Some planned visits are unfinished. Resume planned visits to continue.';if(rows.length&&missingLink){const ready=missingLinkRows.filter(row=>planOwnerCareIdentity(row,bookingPlan?.dogs?.find(dog=>dog.key===row.dogKey))).length,unavailable=missingLinkRows.length-ready;if(ready&&unavailable)return 'Some care forms were not returned. Use the per-stay Prepare care form actions below where available; verify other stays in Care after confirming a readable Dog ID.';if(ready)return 'All visits are saved. Choose a stay marked Care form not returned above and prepare its care form.';return 'All visits are saved, but no care form was returned. Verify each stay in Care after confirming its readable Dog ID.'}if(rows.length)return 'All planned visits are saved. Choose a saved stay below when you are ready to copy its care form.';return 'Review the visit results before taking another action.'}
function renderPlanSharing(rows,oldFocus='',wasOpen=false){installPlanShareStyles();const shareable=planShareRows(),selected=shareable.find(row=>row.key===planShareSelectionKey),host=$('p4PlanRows');if(!shareable.some(row=>row.key===planShareSelectionKey)){planShareSelectionKey='';planShareManualCopyKey=''}const dogFor=row=>(bookingPlan?.dogs||[]).find(dog=>dog.key===row.dogKey),dogIdFor=(dog,row)=>displayDogNumber(row.dogNumber||dog?.dogNumber)||'not returned',attentionRows=rows.filter(row=>row.status!=='saved'&&row.status!=='queued'&&(row.error||row.status==='error'));const counts={saved:rows.filter(row=>row.status==='saved').length,queued:rows.filter(row=>row.status==='queued').length,attention:attentionRows.length};let markup=`<p class="p4-plan-next-action" tabindex="-1" data-p4-plan-share-focus="next-action">${C().esc(planNextAction(counts,rows,bookingPlan?.locked))}</p>`;if(counts.queued){markup+=`<button type="button" class="p4-plan-queue-review" data-p4-plan-queue-review data-p4-plan-share-focus="queue-review">Open Pending Sync</button>`;if(planResumeRows().length)markup+=`<button type="button" class="p4-plan-queue-review" data-p4-plan-check-saved data-p4-plan-share-focus="check-saved">Check saved visits</button>`;}if(shareable.length){markup+=`<details class="p4-plan-share" id="p4PlanShare"><summary data-p4-plan-share-focus="share-summary">Share a saved stay’s care form</summary><div class="p4-plan-share-body"><label class="p4-plan-share-choice"><span>Saved stay</span><select id="p4PlanShareStay" data-p4-plan-share-focus="share-select"><option value="">Choose a saved stay…</option>${shareable.map(row=>{const dog=dogFor(row),id=dogIdFor(dog,row),visit=planVisitLabel(row.payload||{},bookingPlan?.visitMode);return `<option value="${C().esc(row.key)}">${C().esc(dog?.dogName||'Dog')} · Dog ID ${C().esc(id)} · ${C().esc(visit)}</option>`}).join('')}</select></label><div id="p4PlanShareCard" aria-live="polite"></div></div></details>`}host.insertAdjacentHTML('beforeend',markup);host.querySelector('[data-p4-plan-queue-review]')?.addEventListener('click',()=>{const control=document.querySelector('[data-wh-sitter-sync-review]:not([hidden])')||$('v108SyncQueueBadge');if(control){if(visitPlanLayout)closeVisitPlan();control.click()}else $('p4PlanStatus').textContent='Open Pending Sync from the app navigation to review this visit.'});host.querySelector('[data-p4-plan-check-saved]')?.addEventListener('click',event=>{void reconcileQueuedPlanRows(event.currentTarget)});const disclosure=$('p4PlanShare'),select=$('p4PlanShareStay');if(disclosure)disclosure.open=wasOpen;if(select){select.value=selected?selected.key:'';select.addEventListener('change',()=>{if(select.value!==planShareSelectionKey)planShareManualCopyKey='';planShareSelectionKey=select.value;renderPlan()});if(selected){const dog=dogFor(selected),readableId=displayDogNumber(selected.dogNumber||dog?.dogNumber),dogId=dogIdFor(dog,selected),visit=planVisitLabel(selected.payload||{},bookingPlan?.visitMode),link=safePlanIntakeLink(selected.intakeLink),manualCopy=planShareManualCopyKey===selected.key,card=$('p4PlanShareCard');card.innerHTML=`<section class="p4-plan-share-card"><strong>${C().esc(dog?.dogName||'Dog')} · Dog ID ${C().esc(dogId)}</strong><p>${C().esc(visit)}</p><p>Copy this stay’s care form and paste it into the owner’s usual chat. Waffle has not sent it.</p><label class="p4-plan-share-link" ${manualCopy?'':'hidden'}><span>Owner care form link</span><textarea readonly rows="2" aria-label="Owner care form link" data-p4-plan-share-focus="link-field">${C().esc(link)}</textarea></label><div class="p4-actions"><button type="button" class="primary" data-p4-plan-copy="${C().esc(selected.key)}" data-p4-plan-share-focus="copy" ${readableId?'':'disabled'}>Copy care form link</button></div><p class="p4-plan-share-status" role="status" aria-live="polite" data-p4-plan-share-focus="share-status">${readableId?'Check the Dog ID and stay dates above before copying.':'A readable Dog ID was not returned, so this link cannot be copied here. Open Owner Care Link in Care for this stay.'}</p></section>`;card.querySelector('[data-p4-plan-copy]')?.addEventListener('click',async event=>{const button=event.currentTarget,rowKey=button.dataset.p4PlanCopy,current=(bookingPlan?.rows||[]).find(item=>item.key===rowKey),currentLink=safePlanIntakeLink(current?.intakeLink),status=card.querySelector('.p4-plan-share-status'),field=card.querySelector('textarea'),label=card.querySelector('.p4-plan-share-link');if(!current||current.status!=='saved'||!currentLink||currentLink!==link||select.value!==rowKey||!displayDogNumber(current.dogNumber||dogFor(current)?.dogNumber)){status.textContent='This saved stay changed or its readable Dog ID is unavailable. Choose it again from the current results before copying.';return}try{if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');await navigator.clipboard.writeText(currentLink);if(!button.isConnected||select.value!==rowKey||safePlanIntakeLink((bookingPlan?.rows||[]).find(item=>item.key===rowKey)?.intakeLink)!==currentLink)return;planShareManualCopyKey='';status.textContent='Care form link copied. Paste it into the owner’s usual chat and send.'}catch(_){if(!button.isConnected||select.value!==rowKey)return;planShareManualCopyKey=rowKey;label.hidden=false;field.focus();field.select();status.textContent='Copy was blocked. The link is selected: press and hold to copy, then paste it into the owner’s chat.'}})}}}
function renderPlan(){
  const dogs=$('p4PlanDogs'),dates=$('p4PlanVisits'),rows=$('p4PlanRows'),shareFocus=rows?.contains(document.activeElement)?document.activeElement.dataset?.p4PlanShareFocus||'':'',shareWasOpen=!!rows?.querySelector('#p4PlanShare')?.open;
  if(!dogs||!dates||!rows)return;
  const frozen=planStarted()||bookingPlan?.locked;
  dogs.innerHTML=(bookingPlan?.dogs||[]).map(d=>{const label=planDogLabel(d);return `<div class="p4-plan-item" data-p4-plan-dog="${C().esc(d.key)}" data-p4-dog-id="${C().esc(d.dogId||'')}"><span><strong>${C().esc(label)}</strong><small class="p4-plan-dog-care">${planCareSourceDisplay(d)}</small></span><div class="p4-plan-dog-actions"><button type="button" data-p4-plan-edit-dog="${C().esc(d.key)}" aria-label="Edit ${C().esc(label)}" ${frozen||editingPlanDogKey?'disabled':''}>Edit</button><button type="button" data-p4-plan-remove-dog="${C().esc(d.key)}" aria-label="Remove ${C().esc(label)}" ${frozen||editingPlanDogKey?'disabled':''}>Remove</button></div></div>`}).join('')||'<div class="p4-empty">No dogs added yet.</div>';
  const dogContext=(bookingPlan?.dogs||[]).map(d=>`<div class="p4-plan-dates-dog" data-p4-dates-dog="${C().esc(d.key)}" data-p4-dog-id="${C().esc(d.dogId||'')}"><strong>${C().esc(planDogLabel(d))}</strong><span>${planCareSourceDisplay(d)}</span></div>`).join('');
  dates.innerHTML=`${bookingPlan?.visits?.length?`<p class="p4-plan-date-overview" data-p4-plan-date-overview>Review ${C().esc(planDateOverview(bookingPlan.visits))}</p>`:''}${dogContext?`<div class="p4-plan-dates-context" aria-label="Dogs and saved care in this plan">${dogContext}</div>`:''}`+((bookingPlan?.visits||[]).map((v,i)=>{const label=planVisitLabel(v,bookingPlan?.visitMode);return `<div class="p4-plan-item"><span>${C().esc(label)}</span><button type="button" data-p4-plan-remove-visit="${i}" aria-label="Remove ${C().esc(label)}" ${frozen?'disabled':''}>Remove date</button></div>`}).join('')||'<div class="p4-empty">No visit dates added yet.</div>');
  const counts={saved:0,queued:0,attention:0};(bookingPlan?.rows||[]).forEach(r=>{if(r.status==='saved')counts.saved++;else if(r.status==='queued')counts.queued++;else if(r.error||r.status==='error')counts.attention++});
  const rowsForRender=bookingPlan?.rows||[];rows.innerHTML=`<div class="p4-plan-item" role="status"><strong>Saved ${counts.saved} · Queued ${counts.queued} · Needs attention ${counts.attention}</strong></div>`+(bookingPlan?.dogs||[]).map(d=>{const records=rowsForRender.filter(r=>r.dogKey===d.key);if(!records.length)return '';return `<section class="p4-plan-result-group" data-p4-result-dog="${C().esc(d.key)}"><strong>${C().esc(d.dogName)}${displayDogNumber(d.dogNumber)?` · Dog ID ${C().esc(displayDogNumber(d.dogNumber))}`:' · Dog ID not returned'}</strong><div class="p4-plan-result-dates">${records.map(r=>{const v=r.payload||{},s=r.status==='pending'&&r.error?'needs-attention':r.status||'queued',visit=planVisitLabel(v,bookingPlan?.visitMode),identity=planOwnerCareIdentity(r,d),linkReady=!!safePlanIntakeLink(r.intakeLink);return `<div class="p4-plan-result-row" data-p4-result-row="${C().esc(r.key)}"><span data-p4-result-status="${C().esc(s)}">${C().esc(visit)} · ${C().esc(planResultStatusLabel(r))}</span>${r.error?`<details class="p4-plan-result-error"><summary>Save details</summary><p>${C().esc(r.error)}</p></details>`:''}${r.status==='saved'?`<small class="p4-plan-result-link-state" data-p4-result-link-state="${linkReady?'ready':'missing'}">${linkReady?'Care form ready':'Care form not returned'}</small>${!linkReady?(identity?`<button type="button" data-p4-plan-prepare-care="${C().esc(r.key)}" aria-label="Prepare care form for ${C().esc(d.dogName)} · ${C().esc(visit)}" ${bookingPlan?.locked||singleSaveInProgress?'disabled':''}>Prepare care form</button>`:!displayDogNumber(r.dogNumber||d.dogNumber)?'<small class="p4-plan-result-link-guidance">A readable Dog ID was not returned. Use Owner Care Link in Care after it is available.</small>':''):''}`:''}</div>`}).join('')}</div></section>`}).join('');
  renderPlanSharing(rowsForRender,shareFocus,shareWasOpen);
  rows.querySelectorAll('[data-p4-plan-prepare-care]').forEach(button=>button.addEventListener('click',()=>openPlanRowOwnerCareLink(button.dataset.p4PlanPrepareCare,button)));
  if(!bookingPlan?.rows?.length)rows.innerHTML='<div class="p4-empty">Add a dog and dates to create visit rows.</div>';
  if($('p4PlanSave')&&planStarted()){const queued=(bookingPlan?.rows||[]).some(row=>row.status==='queued'),canResume=planResumeRows().length>0;$('p4PlanSave').textContent=counts.saved===(bookingPlan?.rows?.length||0)?'All visits saved':queued&&!canResume?'Check saved visits':queued?'Resume other visits':'Resume planned visits';}
  dogs.querySelectorAll('[data-p4-plan-edit-dog]').forEach(b=>b.onclick=()=>editPlanDog(b.dataset.p4PlanEditDog));
  dogs.querySelectorAll('[data-p4-plan-remove-dog]').forEach(b=>b.onclick=()=>{if(planStarted()||editingPlanDogKey)return;const before=bookingPlan.dogs,at=before.findIndex(d=>d.key===b.dataset.p4PlanRemoveDog),next=before[at+1]||before[at-1];bookingPlan.dogs=before.filter(d=>d.key!==b.dataset.p4PlanRemoveDog);clearPlanDraftMessage();rebuildPlanRows();renderPlan();(next?dogs.querySelector(`[data-p4-plan-edit-dog="${CSS.escape(next.key)}"]`):$('p4PlanAddDog'))?.focus()});
  dates.querySelectorAll('[data-p4-plan-remove-visit]').forEach(b=>b.onclick=()=>{if(planStarted())return;bookingPlan.visits.splice(Number(b.dataset.p4PlanRemoveVisit),1);clearPlanDraftMessage();rebuildPlanRows();renderPlan()});
  syncPlanReviewVisibility();
  planSetLocked(!!bookingPlan?.locked);
  setPlanStage(planStage);
  if(shareFocus){const target=rows.querySelector(`[data-p4-plan-share-focus="${CSS.escape(shareFocus)}"]`)||rows.querySelector('[data-p4-plan-share-focus="share-select"]')||rows.querySelector('[data-p4-plan-share-focus="share-summary"]')||rows.querySelector('[data-p4-plan-share-focus="next-action"]');target?.focus();if(target?.dataset?.p4PlanShareFocus==='link-field')target.select()}
}
function clearPlan(){
  if(!bookingPlan)return;
  if(editingPlanDogKey)cancelPlanDogEdit();
  const canClear=!planStarted()||bookingPlan.rows.length>0&&bookingPlan.rows.every(row=>row.status==='saved');
  if(!canClear)return;
  $('p4PlanStatus').textContent='';
  $('p4PlanPreview').innerHTML='';
  $('p4PlanAckLabel').hidden=true;
  $('p4PlanCapacityAck').checked=false;
  $('p4PlanOwner').value='';
  $('p4PlanPhone').value='';
  $('p4PlanUntil').value='';
  planShareSelectionKey='';
  planShareManualCopyKey='';
  bookingPlan=null;
  $('p4PlanSave').textContent='Confirm planned visits';
  renderPlan();
  planSetLocked(false);
}
function ensurePlan(){
  if(bookingPlan)return bookingPlan;
  const v=values();
  bookingPlan={dogs:[],visits:[],rows:[],ownerName:v.ownerName,phone:v.phone,source:v.source,visitMode:'stay',locked:false,reviewed:false};
  $('p4PlanOwner').value=v.ownerName;
  $('p4PlanPhone').value=v.phone;
  $('p4PlanStart').value=v.startDate;
  $('p4PlanEnd').value=v.endDate;
  planSetLocked(false);
  return bookingPlan;
}
const syncCareApproval=event=>{const host=$('p4ReturningMini'),confirm=$('p4CareConfirm'),status=host?.querySelector('[data-p4-care-decision]');if(!host||!confirm||!status)return;const hasValues=[...host.querySelectorAll('[data-p4-care-profile], [data-p4-care-risk]')].some(control=>String(control.value||'').trim()!=='');confirm.disabled=!hasValues;if(event.target===confirm){status.textContent=confirm.checked?'Reviewed care selected for copying.':hasValues?'Saved care not selected for copying.':'No saved values selected to copy.';return}if(event.target.matches?.('[data-p4-care-profile], [data-p4-care-risk]')){const wasChecked=confirm.checked;if(wasChecked)confirm.checked=false;status.textContent=!hasValues?'No saved values selected to copy.':wasChecked?'Edits kept. Review and confirm to copy.':'Saved care not selected for copying.'}};
let visitPlanLayout = null;
let visitPlanOpener = null;
let restoreVisitPlanLabels = null;

function movePlanControl(node, target, homes) {
  const marker = document.createComment(node.id || 'visit plan control');
  node.before(marker);
  homes.push({field:node, marker});
  target.appendChild(node);
}

function resetPlanPet() {
  const current=values();
  fill({source:current.source,ownerName:current.ownerName,phone:current.phone,startDate:current.startDate,endDate:current.endDate});
  $('p4IdentityBrowser').open=false;
}

function addVisitPlanDraft(weekly=false) {
  (weekly?addWeeklyPlanVisits:addPlanVisit)();
  for(const id of ['p4PlanStart','p4PlanEnd','p4PlanUntil']) $(id).value='';
  updateVisitDateFeedback();
  $('p4PlanStart').focus();
}

function reviewVisitModal() {
  try {
    if(editingPlanDogKey) throw Error('Save or cancel the pet edit before reviewing.');
    if(!$('p4PlanOwner').value.trim()) {
      $('p4PlanOwner').focus();
      throw Error('Enter the owner name.');
    }
    if(!$('p4PlanPhone').value.trim()) {
      $('p4PlanPhone').focus();
      throw Error('Enter the contact number.');
    }
    if(!values().source) {
      $('p4Source').focus();
      throw Error('Choose a booking source.');
    }
    if($('p4Dog').value.trim()||$('p4Breed').value.trim()||$('p4Notes').value.trim()||bookingIdentityGate!=='none') {
      addPlanDog();
      resetPlanPet();
    }
    if($('p4PlanStart').value||$('p4PlanEnd').value||$('p4PlanUntil').value) {
      addVisitPlanDraft($('p4PlanMode').value==='same-day'&&!!$('p4PlanUntil').value);
    }
    reviewPlan();
    if(bookingPlan.reviewed) $('p4VisitReviewTitle').focus();
    else $('p4PlanPreview').focus();
  } catch(error) {
    $('p4PlanStatus').textContent=error.message;
  }
}

async function prefillVisitOwner(identity) {
  const layout=visitPlanLayout;
  const owner=$('p4PlanOwner'), phone=$('p4PlanPhone');
  const apply=record=>{
    const name=String(record?.ownerName||'').trim();
    if(!owner.value.trim()&&name) owner.value=name;
    if(!phone.value.trim()&&record?.phone&&(!owner.value.trim()||name&&C().norm(owner.value)===C().norm(name))) {
      phone.value=record.phone;
    }
    invalidatePlanReview();
  };
  if(owner.value.trim()&&phone.value.trim()) return;
  const row=C().latest?.(identity.dogName,identity.dogId);
  apply(row||identity);
  if(phone.value.trim()||row?.phone) return;
  try {
    const result=await C().read({action:'get_returning_guest_prefill',dogId:identity.dogId},{maxAttempts:1});
    const record=result?.prefill?.suggested;
    if(visitPlanLayout===layout&&selectedIdentity()?.dogId===identity.dogId&&record?.dogId===identity.dogId&&!bookingPlan?.reviewed&&!planStarted()) {
      apply(record);
    }
  } catch(_) {
    // The owner details can still be entered manually.
  }
}

function planReviewInput(plan, dogs=plan.dogs, visits=plan.visits) {
  return {
    dogs:dogs.map(({key,dogId,dogName,species,breed,notes,inheritCareReview})=>({key,...(dogId?{dogId}:{}),dogName,species,breed,notes,inheritCareReview})),
    visits,
    ownerName:$('p4PlanOwner').value.trim(),
    phone:$('p4PlanPhone').value.trim(),
    source:values().source,
    visitMode:$('p4PlanMode').value
  };
}

function updateVisitDateFeedback() {
  const status=$('p4VisitDateFeedback');
  if(!status||!bookingPlan||bookingPlan.reviewed||planStarted()) return;
  const visits=[...bookingPlan.visits], dogs=[...bookingPlan.dogs];
  const draft=values();
  if(draft.dogName&&!dogs.some(dog=>dog.key===editingPlanDogKey||C().norm(dog.dogName)===C().norm(draft.dogName))) {
    dogs.push({...draft,key:draft.dogId||'draft'});
  }
  let message='';
  const start=$('p4PlanStart').value, sameDay=$('p4PlanMode').value==='same-day';
  const end=sameDay?start:$('p4PlanEnd').value, until=sameDay?$('p4PlanUntil').value:'';
  if(start&&end) {
    try { visits.push(...(until?planEngine().weeklyVisits(start,until):[{startDate:start,endDate:end}])); }
    catch(error) { message=error.message; }
  }
  const result=visits.length?planEngine().validatePlan(planReviewInput(bookingPlan,dogs,visits),C().rows(),C().settings()):null;
  const warnings=dogs.length?result?.warnings||[]:[];
  const notes=[message,...(result?.dateIssues||[]),...warnings].filter(Boolean);
  if(warnings.some(warning=>warning.startsWith('Capacity'))) notes.push(`Planned pets: ${dogs.map(dog=>dog.dogName).join(', ')}.`);
  const text=notes.join(' ');
  if(status.textContent!==text) status.textContent=text;
  status.hidden=!text;
}

function syncVisitPlanModal() {
  const review=!!bookingPlan?.reviewed||planStarted();
  const sameDay=$('p4PlanMode').value==='same-day';
  $('p4VisitForm').hidden=review;
  $('p4PlanDogs').hidden=false;
  $('p4PlanVisits').hidden=false;
  for(const id of ['p4PlanOwner','p4PlanPhone','p4Source','p4Dog','p4Breed','p4Notes','p4PlanMode','p4PlanStart']) $(id).closest('label').hidden=false;
  $('p4IdentityBrowser').hidden=false;
  $('p4PlanAddDog').hidden=!!editingPlanDogKey;
  $('p4PlanAddVisit').hidden=false;
  $('p4VisitReviewTitle').hidden=!review;
  $('p4VisitEdit').hidden=!review||planStarted();
  $('p4PlanReview').hidden=review;
  $('p4PlanSave').hidden=!review;
  $('p4PlanClear').hidden=!bookingPlan?.rows?.length||!review||!bookingPlan.rows.every(row=>row.status==='saved');
  $('p4PlanRows').hidden=!planStarted();
  $('p4PlanPreview').hidden=planStarted();
  $('p4PlanAckLabel').hidden=!review||!bookingPlan?.reviewWarnings?.length||planStarted();
  $('p4PlanStart').closest('label').querySelector('span').textContent=sameDay?'Visit date':'Check-in';
  $('p4PlanEnd').closest('label').hidden=sameDay;
  $('p4PlanUntil').closest('label').hidden=!sameDay;
  $('p4PlanWeekly').hidden=!sameDay;
  $('p4DogIdentity').disabled=!!editingPlanDogKey||planStarted();
  updateVisitDateFeedback();
  syncIdentityBrowserState();
  syncReturningVisibility();
}

function closeVisitPlan() {
  const dialog=$('p4VisitModal');
  if(!dialog?.open) return;
  for(const {field,marker} of visitPlanLayout.reverse()) marker.replaceWith(field);
  visitPlanLayout=null;
  restoreVisitPlanLabels();
  restoreVisitPlanLabels=null;
  $('p4PlanDisclosure').open=false;
  setPlanStage(editingPlanDogKey?1:planStarted()?3:0);
  dialog.close();
  visitPlanOpener?.focus({preventScroll:true});
  visitPlanOpener=null;
}

function visitPlanDialog() {
  if($('p4VisitModal')) return $('p4VisitModal');
  const dialog=document.createElement('dialog');
  dialog.id='p4VisitModal';
  dialog.className='p4-card';
  dialog.setAttribute('aria-labelledby','p4VisitTitle');
  dialog.innerHTML=`
    <header class="p4-head">
      <h2 id="p4VisitTitle">Multiple visits</h2>
      <button type="button" class="p4-close" aria-label="Close multiple visits">×</button>
    </header>
    <div class="p4-body" id="p4VisitBody"></div>`;
  dialog.querySelector('.p4-close').onclick=closeVisitPlan;
  dialog.addEventListener('cancel',event=>{event.preventDefault();closeVisitPlan()});
  dialog.addEventListener('click',event=>{
    if(event.target.closest('[data-p4-load-saved-care]')) void loadSelectedCare();
  });
  dialog.addEventListener('input',syncCareApproval);
  dialog.addEventListener('input',event=>{
    if(['p4PlanStart','p4PlanEnd','p4PlanUntil'].includes(event.target.id)) updateVisitDateFeedback();
  });
  dialog.addEventListener('change',event=>{
    if(['p4Dog','p4DogIdentity','p4PlanMode','p4PlanStart','p4PlanEnd','p4PlanUntil'].includes(event.target.id)) updateVisitDateFeedback();
  });
  dialog.addEventListener('change',syncCareApproval);
  document.body.appendChild(dialog);
  return dialog;
}

function openPlan(trigger) {
  if(bookingPlan?.locked||singleSaveInProgress) {
    C().toast('Finish the current save before opening Multiple visits.','error');
    return false;
  }
  const dialog=visitPlanDialog();
  if(dialog.open) return true;
  const mobileAdd=document.querySelector('#wh75MobileBottomNav [data-wh78-quick-add]');
  const addOpener=mobileAdd?.getClientRects().length?mobileAdd:$('v10QuickAddButton');
  visitPlanOpener=trigger?.matches?.('[data-v10-quick-action]')?(addOpener||trigger):trigger;
  const sheet=$('v10QuickAddSheet');
  if(sheet) sheet.hidden=true;
  document.body.classList.remove('v10-quick-add-open','quick-add-open');

  const disclosure=$('p4PlanDisclosure');
  const body=disclosure.querySelector('.p4-plan-body');
  disclosure.open=true;
  ensurePlan();
  mountPlanFields();
  visitPlanLayout=[];
  movePlanControl(disclosure,$('p4VisitBody'),visitPlanLayout);
  const layout=document.createElement('div');
  layout.id='p4VisitLayout';
  layout.innerHTML=`
    <div id="p4VisitForm">
      <section class="p4-visit-section" aria-labelledby="p4VisitOwnerTitle">
        <h3 id="p4VisitOwnerTitle">Owner details</h3>
      </section>
      <section class="p4-visit-section" aria-labelledby="p4VisitPetsTitle">
        <h3 id="p4VisitPetsTitle">Pets</h3>
        <div class="p4-actions" id="p4VisitPetActions"></div>
      </section>
      <section class="p4-visit-section" aria-labelledby="p4VisitDatesTitle">
        <h3 id="p4VisitDatesTitle">Visit dates</h3>
        <p>These dates apply to every pet in this booking.</p>
        <div class="p4-warning" id="p4VisitDateFeedback" role="status" hidden></div>
        <div class="p4-actions" id="p4VisitDateActions"></div>
      </section>
    </div>
    <h3 id="p4VisitReviewTitle" tabindex="-1">Review visits</h3>
    <div id="p4VisitResult"></div>
    <div class="p4-actions p4-visit-footer" id="p4VisitActions">
      <button type="button" id="p4VisitEdit">Edit details</button>
    </div>`;
  body.prepend(layout);
  const owner=$('p4VisitOwnerTitle').parentNode;
  const pets=$('p4VisitPetsTitle').parentNode;
  const dates=$('p4VisitDatesTitle').parentNode;
  const move=(id,target)=>movePlanControl($(id),target,visitPlanLayout);
  move('p4PlanOwnerFields',owner);
  move('p4PlanDogFields',pets);
  const petFields=$('p4PlanDogFields');
  movePlanControl($('p4Species').closest('label'),petFields,visitPlanLayout);
  $('p4Dog').closest('label').after($('p4Species').closest('label'));
  petFields.prepend($('p4IdentityBrowser'));
  petFields.append($('p4Notes').closest('label'));
  for(const id of ['p4PlanAddDog','p4PlanDogUpdate','p4PlanDogCancel','p4PlanDogOmitCare']) move(id,$('p4VisitPetActions'));
  pets.append($('p4VisitPetActions'));
  move('p4PlanDogs',pets);
  movePlanControl($('p4PlanMode').closest('.p4-grid'),dates,visitPlanLayout);
  for(const id of ['p4PlanAddVisit','p4PlanWeekly']) move(id,$('p4VisitDateActions'));
  dates.append($('p4VisitDateFeedback'),$('p4VisitDateActions'));
  move('p4PlanVisits',dates);
  for(const id of ['p4PlanPreview','p4PlanAckLabel','p4PlanRows','p4PlanStatus']) move(id,$('p4VisitResult'));
  for(const id of ['p4PlanReview','p4PlanSave','p4PlanClear']) move(id,$('p4VisitActions'));
  const owners=$('p4PlanOwnerFields');
  const originalLabels=new Map();
  for(const [id,label] of [['p4PlanOwner','Owner name'],['p4PlanPhone','Contact number'],['p4Source','Booking source'],['p4Notes','Booking notes (optional)'],['p4PlanEnd','Check-out'],['p4PlanStart','Check-in']]) {
    const span=$(id).closest('label').querySelector('span');
    originalLabels.set(span,span.textContent);
    span.textContent=label;
  }
  $('p4PlanPreview').tabIndex=-1;
  $('p4VisitEdit').onclick=()=>{invalidatePlanReview();syncVisitPlanModal();$('p4PlanOwner').focus()};
  $('p4PlanAddDog').textContent='Add pet';
  $('p4PlanReview').textContent='Review visits';
  $('p4PlanDisclosure').querySelector('summary').hidden=true;
  if(!editingPlanDogKey) $('p4IdentityBrowser').open=false;
  restoreVisitPlanLabels=()=>{
    layout.remove();
    for(const [span,label] of originalLabels) span.textContent=label;
    $('p4PlanDisclosure').querySelector('summary').hidden=false;
    $('p4PlanAddDog').textContent='Add current dog';
    $('p4PlanReview').textContent='Review plan';
    $('p4PlanPreview').removeAttribute('tabindex');
  };
  syncVisitPlanModal();
  dialog.showModal();
  (bookingPlan?.reviewed||planStarted()?$('p4VisitReviewTitle'):owners.querySelector('input')).focus();
  return true;
}
function addPlanDog(){
  if(singleSaveInProgress)throw Error('Wait for the current booking save to finish.');
  const p=ensurePlan(),v=values();
  if(planStarted()||editingPlanDogKey)return;
  if(bookingIdentityGate!=='none'&&bookingIdentityGate!=='ready')throw Error('Choose New dog explicitly or confirm this dog’s exact Dog ID first.');
  if(!v.dogName)throw Error('Enter the dog name first.');
  if(!v.breed)throw Error('Enter the dog’s breed before adding it to the plan.');
  const care=reviewedCarePayload(v),id=v.dogId||'',careSnapshot=capturePlanCare();
  if(p.dogs.some(d=>C().norm(d.dogName)===C().norm(v.dogName)))throw Error('Dogs with the same name cannot be distinguished safely across these planned dates. Use one dog per plan.');
  p.ownerName=$('p4PlanOwner').value.trim();
  p.phone=$('p4PlanPhone').value.trim();
  p.dogs.push({key:id||uuid(),...(id?{dogId:id}:{}),dogName:v.dogName,species:v.species,breed:v.breed,notes:v.notes,source:v.source,inheritCareReview:care||undefined,dogNumber:id?selectedIdentity()?.dogNumber||'':'',careDraft:careSnapshot.draft,careSource:careSnapshot.source,careReviewHtml:careSnapshot.html,careApproved:careSnapshot.approved,careDisclosureOpen:careSnapshot.disclosureOpen});
  clearPlanDraftMessage();
  rebuildPlanRows();
  renderPlan();
}
function planVisitDates(){
  const sameDay=$('p4PlanMode').value==='same-day';
  const startDate=$('p4PlanStart').value,endDate=sameDay?startDate:$('p4PlanEnd').value;
  if(!startDate||!endDate)throw Error('Enter the visit dates first.');
  if(endDate<startDate)throw Error('End date cannot be before start date.');
  return{startDate,endDate};
}
function rebuildPlanRows(){
  const p=bookingPlan;
  if(!p)return;
  p.rows=[];
  for(const dog of p.dogs)for(const visit of p.visits){
    p.rows.push({key:`${dog.key}:${visit.startDate}:${visit.endDate}`,dogKey:dog.key,payload:{...visit},status:'pending'});
  }
  invalidatePlanReview();
}
function addPlanVisit(){
  if(singleSaveInProgress)throw Error('Wait for the current booking save to finish.');
  const p=ensurePlan(),visit=planVisitDates();
  if(planStarted())return;
  if(p.visits.some(item=>item.startDate===visit.startDate&&item.endDate===visit.endDate))throw Error('Those dates are already in the plan.');
  p.visits.push(visit);
  clearPlanDraftMessage();
  rebuildPlanRows();
  renderPlan();
}
function addWeeklyPlanVisits(){
  if(singleSaveInProgress)throw Error('Wait for the current booking save to finish.');
  const p=ensurePlan();
  if(planStarted())return;
  const start=$('p4PlanStart').value,until=$('p4PlanUntil').value;
  if(!start||!until)throw Error('Choose a start date and weekly end date.');
  const visits=planEngine().weeklyVisits(start,until);
  if(!Array.isArray(visits)||!visits.length)throw Error('No weekly visit dates fall within that range.');
  p.visits.push(...visits.filter(visit=>!p.visits.some(item=>item.startDate===visit.startDate&&item.endDate===visit.endDate)));
  clearPlanDraftMessage();
  rebuildPlanRows();
  renderPlan();
}
function planDateLabel(value){
  const [year,month,day]=String(value||'').split('-').map(Number);
  if(!year||!month||!day)return String(value||'');
  return new Intl.DateTimeFormat('en-AU',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(year,month-1,day)));
}
function planVisitLabel(visit){
  const sameDay=visit.startDate===visit.endDate;
  return sameDay?`Same-day visit · ${planDateLabel(visit.startDate)}`:`Overnight stay · ${planDateLabel(visit.startDate)} – ${planDateLabel(visit.endDate)}`;
}
function planDateOverview(visits){const ordered=(visits||[]).slice();if(!ordered.length)return '';const earliest=ordered.map(visit=>visit.startDate).sort()[0],latest=ordered.map(visit=>visit.endDate).sort().at(-1);return `${ordered.length} ${ordered.length===1?'visit':'visits'} · ${planDateLabel(earliest)}${earliest===latest?'':` – ${planDateLabel(latest)}`}`;}
function reviewPlan(){
  if(singleSaveInProgress)throw Error('Wait for the current booking save to finish.');
  const p=ensurePlan(),v=values();
  if(!p.dogs.length)throw Error('Add at least one dog to the plan.');
  if(!p.visits.length)throw Error('Add at least one visit date.');
  p.ownerName=$('p4PlanOwner').value.trim();
  p.phone=$('p4PlanPhone').value.trim();
  p.source=v.source;
  p.visitMode=$('p4PlanMode').value;
  const input=planReviewInput(p);
  const result=planEngine().validatePlan(input,C().rows(),C().settings()),preview=$('p4PlanPreview');
  if(result.issues?.length){
    p.reviewed=false;p.reviewSnapshot='';
    $('p4PlanAckLabel').hidden=true;$('p4PlanCapacityAck').checked=false;$('p4PlanSave').disabled=true;
    preview.innerHTML=`<div class="p4-warning">${result.issues.map(issue=>`<div>${C().esc(typeof issue==='string'?issue:issue.message||JSON.stringify(issue))}</div>`).join('')}</div>`;
    return;
  }
  const warnings=result.warnings||[];
  const dateCount=p.visits.length,totalStays=p.dogs.length*p.visits.length;
  const petLabel=visitPlanLayout?'pet':'dog';
  const dogReviews=p.dogs.map(dog=>`<section class="p4-plan-review-dog" data-p4-review-dog="${C().esc(dog.key)}"><strong>${C().esc(dog.dogName)} · Dog ${C().esc(displayDogNumber(dog.dogNumber)||'number not assigned')} · ${C().esc(dog.breed||'Breed unknown')}</strong><ul>${p.visits.slice().sort((a,b)=>a.startDate.localeCompare(b.startDate)||a.endDate.localeCompare(b.endDate)).map(visit=>`<li data-p4-review-visit>${C().esc(planVisitLabel(visit,p.visitMode))}</li>`).join('')}</ul></section>`).join('');
  preview.innerHTML=`<div class="p4-return p4-plan-review"><strong class="p4-plan-review-count" data-p4-review-count>${p.dogs.length} ${petLabel}${p.dogs.length===1?'':'s'} · ${dateCount} date${dateCount===1?'':'s'} · ${totalStays} total stay${totalStays===1?'':'s'}</strong><span class="p4-plan-review-contact">Shared owner: ${C().esc(p.ownerName||'Not provided')} · Phone: ${C().esc(p.phone||'Not provided')} · Source: ${C().esc(p.source)}</span><span>Peak capacity: ${C().esc(String(result.peak??'not available'))}</span><div class="p4-plan-review-dogs">${dogReviews}</div>${warnings.map(warning=>`<span>⚠ ${C().esc(typeof warning==='string'?warning:warning.message||JSON.stringify(warning))}</span>`).join('')}</div>`;
  $('p4PlanAckLabel').hidden=!warnings.length;
  $('p4PlanCapacityAck').checked=false;
  const planned=planEngine().createPlan(input,uuid);
  planned.dogs.forEach(d=>{const source=p.dogs.find(original=>original.key===d.key);if(source){['dogNumber','careDraft','careSource','careReviewHtml','careApproved','careDisclosureOpen'].forEach(key=>{if(source[key]!==undefined)d[key]=['careDraft','careSource'].includes(key)?JSON.parse(JSON.stringify(source[key])):source[key]})}});
  planned.input=input;planned.visits=JSON.parse(JSON.stringify(p.visits));
  planned.ownerName=p.ownerName;planned.phone=p.phone;planned.source=p.source;planned.visitMode=p.visitMode;
  planned.reviewed=true;planned.locked=false;planned.reviewSnapshot=JSON.stringify({input,warnings,peak:result.peak});planned.reviewWarnings=warnings;
  bookingPlan=planned;
  $('p4PlanSave').disabled=!!warnings.length;
  clearPlanDraftMessage();
  planSetLocked(false);
  renderPlan();
}async function savePlan(trigger=null){
  if(bookingPlan?.locked)throw Error('The planned visits are still being saved.');
  if(singleSaveInProgress)throw Error('Wait for the current booking save to finish.');
  const p=bookingPlan;
  if(!p?.reviewed)throw Error('Review the complete plan before confirming.');
  if((()=>{const reviewed=JSON.parse(p.reviewSnapshot);return JSON.stringify({input:p.input,warnings:p.reviewWarnings,peak:reviewed.peak})!==p.reviewSnapshot})())throw Error('The reviewed plan changed. Review it again before saving.');
  if(p.reviewWarnings?.length&&!$('p4PlanCapacityAck').checked)throw Error('Acknowledge the capacity warnings before saving.');
  if(!p.rows.some(row=>row.attempted)){
    const fresh=planEngine().validatePlan(p.input,C().rows(),C().settings());
    const reviewed=JSON.parse(p.reviewSnapshot);
    if(fresh.issues?.length||JSON.stringify({input:p.input,warnings:fresh.warnings||[],peak:fresh.peak})!==JSON.stringify({input:reviewed.input,warnings:reviewed.warnings||[],peak:reviewed.peak})){
      p.reviewed=false;p.reviewSnapshot='';$('p4PlanCapacityAck').checked=false;$('p4PlanAckLabel').hidden=true;$('p4PlanSave').disabled=true;
      $('p4PlanPreview').innerHTML=`<div class="p4-warning">${C().esc((fresh.issues||[]).join(' ')||'Capacity or existing bookings changed. Review the plan again before saving.')}</div>`;
      throw Error('The plan needs a fresh review before saving.');
    }
  }
  const retryRows=planResumeRows();if(!retryRows.length){void reconcileQueuedPlanRows(trigger);return}
  p.locked=true;
  planSetLocked(true);
  const status=$('p4PlanStatus'),button=$('p4PlanSave'),savedBefore=p.rows.filter(row=>row.status==='saved').length;
  button.disabled=true;
  button.textContent='Saving visits…';
  try{
    await planEngine().savePlan({...p,locked:false,rows:retryRows},{
      write:payload=>C().write(payload),
      onChange:()=>{
        renderPlan();
        status.textContent=planProgressAnnouncement(p);
      }
    });
  }catch(error){
    status.textContent=planProgressAnnouncement(p);
  }finally{
    const savedAfter=p.rows.filter(row=>row.status==='saved').length;
    if(savedAfter>savedBefore)window.dispatchEvent(new CustomEvent('waffle:phase4-data-changed'));
    const done=p.rows.length>0&&p.rows.every(row=>row.status==='saved');
    button.textContent=done?'Confirm planned visits':'Resume planned visits';
    button.disabled=done;
    p.locked=false;
    planSetLocked(false);
    renderPlan();
    if(done)status.textContent=`All ${savedAfter} planned visits are confirmed saved. You can clear this completed plan when ready.`;
    else status.textContent=planProgressAnnouncement(p);
  }
}async function save(kind){if(editingPlanDogKey){C().toast('Update or cancel the current dog edit first.','info');return}if(singleSaveInProgress||bookingPlan?.locked){C().toast('A save is already in progress.','error');return}const v=values(), rebooking=datesOnlyBooking;if(rebooking&&kind!=='confirmed')return;if(!rebooking&&kind==='confirmed'&&bookingIdentityGate==='ready'&&!selectedIdentity()){bookingIdentityGate='review';$('p4DogIdentity').innerHTML=identityOptions(true);$('p4DogIdentityStatus').textContent='The selected Dog ID is missing. Retry or explicitly choose an identity before saving.';updateDecision();C().toast('Confirm the exact Dog ID or explicitly choose New dog before saving this confirmed stay.','error');return}if(!rebooking&&kind==='confirmed'&&bookingIdentityGate!=='none'&&bookingIdentityGate!=='ready'){C().toast('Confirm the exact Dog ID or explicitly choose New dog before saving this confirmed stay.','error');return}if(!validateForSave(kind))return;const dup=C().duplicate(v.dogName,v.startDate,v.endDate);if(dup&&!confirm(`A matching ${dup.bookingType} already exists. Save another record anyway?`))return;const cap=C().capacity(v.startDate,v.endDate,v.dogName);if(cap?.band==='red'&&!confirm('This would exceed your absolute capacity setting. Continue anyway?'))return;singleSaveInProgress=true;const btn=$(kind==='potential'?'p4SavePotential':'p4SaveConfirmed'),old=btn.textContent;btn.disabled=true;btn.textContent='Saving…';const status=$('p4SaveStatus');if(status)status.textContent='Saving…';let saved=false;try{const notes=[v.notes,v.source!=='Other'?`Source: ${v.source}`:''].filter(Boolean).join('\n');let r;if(kind==='potential'){const payload={action:'create_potential',requestSource:v.source,dogName:v.dogName,species:v.species,breed:v.breed||'N/A',startDate:v.startDate,endDate:v.endDate,ownerName:v.ownerName,phone:v.phone,notes,bookingType:'Potential Stay'};r=await writeBookingIntent(payload)}else{const payload={action:'create_boarding',requestSource:v.source,dogName:v.dogName,species:v.species,breed:v.breed,startDate:v.startDate,endDate:v.endDate,ownerName:v.ownerName,phone:v.phone,notes,dropoffTime:v.dropoffTime,pickupTime:v.pickupTime,stayIdentityVersion:1};if(v.dogId){payload.dogId=v.dogId;payload.inheritDogPhoto=true}const care=reviewedCarePayload(v);if(care)payload.inheritCareReview=care;r=await writeBookingIntent(payload)}if (r?.queued || r?.result==='queued') {if(status)status.textContent='Queued · awaiting sync';return;}if(rebooking&&r?.result!=='success')throw Error(r?.error||'The stay could not be confirmed. Try again.');saved=true;if(status)status.textContent='Saved';C().toast(kind==='potential'?`✅ Potential stay saved for ${v.dogName}.`:`✅ ${v.dogName} confirmed${displayDogNumber(r?.dogNumber)?` · Dog ID ${displayDogNumber(r.dogNumber)}`:''}.`,'success');if(!rebooking&&kind==='confirmed'){renderBookingOwnerShare(v,r,verifiedBookingReceipts.get(r));window.PALZ_SALES?.attachPrice($('p4BookingLinkResult'),v,r);}window.dispatchEvent(new CustomEvent('waffle:phase4-data-changed'));if(kind==='confirmed')loadDogIdentities(true)}catch(e){if(status)status.textContent='Retry · '+(e.message||e);C().toast('❌ '+(e.message||e),'error')}finally{singleSaveInProgress=false;btn.disabled=false;btn.textContent=old;updateDecision();if(rebooking&&datesOnlyBooking!==rebooking)fill();else if(rebooking&&saved)C().close()}}
function ownerValues(){return{dogName:$('p4OwnerDog')?.value.trim()||'',phone:$('p4OwnerPhone')?.value.trim()||'',startDate:$('p4OwnerStart')?.value||'',endDate:$('p4OwnerEnd')?.value||''}}
function ownerDateIsValid(value){const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));if(!match)return false;const date=new Date(Date.UTC(Number(match[1]),Number(match[2])-1,Number(match[3])));return date.getUTCFullYear()===Number(match[1])&&date.getUTCMonth()===Number(match[2])-1&&date.getUTCDate()===Number(match[3])}
function ownerValidationErrors(v=ownerValues()){const errors={};if(!v.dogName)errors.p4OwnerDog='Enter the dog’s name.';if(!v.startDate)errors.p4OwnerStart='Choose the stay start date.';else if(!ownerDateIsValid(v.startDate))errors.p4OwnerStart='Enter a valid stay start date.';if(!v.endDate)errors.p4OwnerEnd='Choose the stay end date.';else if(!ownerDateIsValid(v.endDate))errors.p4OwnerEnd='Enter a valid stay end date.';if(!errors.p4OwnerStart&&!errors.p4OwnerEnd&&v.endDate<v.startDate)errors.p4OwnerEnd='Stay end date must be the same as or after the start date.';return errors}
function renderOwnerValidation(errors={}){for(const [field,errorId] of [['p4OwnerDog','p4OwnerDogError'],['p4OwnerStart','p4OwnerStartError'],['p4OwnerEnd','p4OwnerEndError']]){const input=$(field),message=$(errorId);if(!input||!message)continue;const error=errors[field]||'';message.textContent=error;message.hidden=!error;message.classList.toggle('p4-owner-error',!!error);if(error)input.setAttribute('aria-invalid','true');else input.removeAttribute('aria-invalid');const described=(input.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean).filter(id=>id!==errorId);if(error)described.push(errorId);if(described.length)input.setAttribute('aria-describedby',[...new Set(described)].join(' '));else input.removeAttribute('aria-describedby')}}
function clearOwnerValidation(){ownerValidationAttempted=false;renderOwnerValidation({})}
function validateOwnerPreparation(){const errors=ownerValidationErrors();ownerValidationAttempted=true;renderOwnerValidation(errors);const first=Object.keys(errors)[0];if(first){const details=$('p4OwnerDetails');if(details)details.open=true;$('p4OwnerStatus').textContent='Review the highlighted stay details before preparing the owner message.';$(first)?.focus();return false}if($('p4OwnerStatus'))$('p4OwnerStatus').textContent='';return true}
function refreshOwnerValidation(){if(ownerValidationAttempted)renderOwnerValidation(ownerValidationErrors())}
function showLink(intake,dog,hostId='p4LinkResult',startDate='',endDate=''){const host=$(hostId);if(!host)return;const link=String(intake?.link||'');const helper=window.WAFFLE_OWNER_HANDOFF;if(helper&&typeof helper.render==='function'){const card=helper.render(host,{link,dogName:dog||'',startDate,endDate},{compact:hostId==='p4LinkResult'});card?.querySelector('h4')?.focus();card?.scrollIntoView({block:'nearest',behavior:'instant'});return}host.innerHTML=`<div class="p4-owner-card"><strong>✅ Owner care link ready for ${C().esc(dog||'guest')}</strong><span>For returning dogs, ask the owner to confirm what changed since the last stay.</span><input readonly value="${C().esc(link)}"><button type="button" data-p4-copy="${C().esc(link)}">Copy Link</button></div>`;host.querySelector('[data-p4-copy]')?.addEventListener('click',async e=>{const t=e.currentTarget.dataset.p4Copy;try{await navigator.clipboard.writeText(t);C().toast('Owner care link copied.','success')}catch(_){prompt('Copy owner care link:',t)}})}
function ownerSnapshot(v=ownerValues()){return JSON.stringify([v.dogName,v.phone,v.startDate,v.endDate])}
function exactCareFormIdentity(v,preferredStayId='',preferredDogId=''){const stayId=String(preferredStayId||'').trim(),dogId=String(preferredDogId||'').trim(),rows=C().rows(),wanted=C().norm(v.dogName);if(stayId||dogId){if(!stayId||!dogId||!validBookingIdentityId(stayId)||!validBookingIdentityId(dogId))throw Error('The selected stay has an incomplete or invalid Dog ID and Stay ID. Refresh the booking and try again.');const sameStay=rows.filter(row=>String(row.stayId||'').toLowerCase()===stayId.toLowerCase());if(sameStay.length!==1)throw Error(sameStay.length?'The selected Stay ID is duplicated or conflicting. Refresh the booking list before preparing a care form.':'The selected Stay ID is no longer in the current booking list. Refresh and try again.');const row=sameStay[0];if(String(row.dogId||'').toLowerCase()!==dogId.toLowerCase()||C().norm(row.dogName)!==wanted||String(row.startDate||'')!==String(v.startDate||'')||String(row.endDate||'')!==String(v.endDate||''))throw Error('The selected Dog ID, Stay ID, dog name or dates no longer match this booking. Refresh and select the exact stay again.');return{stayId,dogId}}const matching=rows.filter(row=>C().norm(row.dogName)===wanted&&String(row.startDate||'')===String(v.startDate||'')&&String(row.endDate||'')===String(v.endDate||''));if(matching.length!==1)throw Error(matching.length?'Several bookings share these dog and stay details. Select the exact saved stay before preparing a care form.':'No exact saved booking matches these dog and stay dates. Refresh the booking list and try again.');const row=matching[0],resolvedStayId=String(row.stayId||''),resolvedDogId=String(row.dogId||'');if(!validBookingIdentityId(resolvedStayId)||!validBookingIdentityId(resolvedDogId))throw Error('This saved booking has no complete Stay ID and Dog ID. Refresh the booking list or ask Waffle Boarding House to review it.');if(rows.filter(item=>String(item.stayId||'').toLowerCase()===resolvedStayId.toLowerCase()).length!==1)throw Error('The selected Stay ID is duplicated or conflicting. Refresh the booking list before preparing a care form.');return{stayId:resolvedStayId,dogId:resolvedDogId}}
function currentStayRowsAgree(v,stayId,dogId,allowMissing=false){const sameStay=C().rows().filter(row=>String(row.stayId||'').toLowerCase()===String(stayId||'').toLowerCase());if(sameStay.length>1)return false;if(!sameStay.length)return allowMissing;const row=sameStay[0];return String(row.dogId||'').toLowerCase()===String(dogId||'').toLowerCase()&&C().norm(row.dogName)===C().norm(v?.dogName)&&String(row.startDate||'')===String(v?.startDate||'')&&String(row.endDate||'')===String(v?.endDate||'')}
let ownerSelectionGeneration=0;
const selectedCareCardReceipts=new WeakMap();
function selectedCareCardIdentityFields(card){const data=cardData(card);return{stayKey:String(card?.dataset?.directoryStayKey||''),dogId:String(data.dogId||''),stayId:String(data.stayId||''),dogNumber:String(data.dogNumber||''),dogName:String(data.dogName||''),startDate:String(data.startDate||''),endDate:String(data.endDate||'')}}
function selectedCareOwnerIdentitySnapshot(v){return JSON.stringify([String(v?.dogName||'').trim(),String(v?.startDate||''),String(v?.endDate||'')])}
function createSelectedCareCardReceipt(card){const receipt={kind:'selected-care-card',card};selectedCareCardReceipts.set(receipt,{fieldsSnapshot:JSON.stringify(selectedCareCardIdentityFields(card)),selectionGeneration:null,ownerIdentitySnapshot:''});return receipt}
function verifiedSelectedCareCardReceipt(receipt,v){const proof=receipt&&selectedCareCardReceipts.get(receipt),card=receipt?.card;if(!proof||receipt.kind!=='selected-care-card'||!card?.isConnected||!card.matches('.directory-card[data-directory-stay-key]')||proof.fieldsSnapshot!==JSON.stringify(selectedCareCardIdentityFields(card))||proof.selectionGeneration!==ownerSelectionGeneration||proof.ownerIdentitySnapshot!==selectedCareOwnerIdentitySnapshot(v))return null;const fields=selectedCareCardIdentityFields(card);if(!fields.stayKey||!validBookingIdentityId(fields.dogId)||!validBookingIdentityId(fields.stayId)||!displayDogNumber(fields.dogNumber)||!fields.dogName||!fields.startDate||!fields.endDate||String(ownerSourceDogId).toLowerCase()!==fields.dogId.toLowerCase()||String(ownerSourceStayId).toLowerCase()!==fields.stayId.toLowerCase()||C().norm(fields.dogName)!==C().norm(v?.dogName)||fields.startDate!==String(v?.startDate||'')||fields.endDate!==String(v?.endDate||''))return null;const sameStayCards=[...document.querySelectorAll('.directory-card[data-directory-stay-key]')].filter(item=>String(item.dataset.directoryStayId||'').toLowerCase()===fields.stayId.toLowerCase());if(sameStayCards.length!==1||sameStayCards[0]!==card||!currentStayRowsAgree(v,fields.stayId,fields.dogId,true))return null;return{stayId:fields.stayId,dogId:fields.dogId}}
function tryCurrentCareFormIdentity(v){const rows=C().rows(),matches=rows.filter(row=>C().norm(row.dogName)===C().norm(v.dogName)&&String(row.startDate||'')===String(v.startDate||'')&&String(row.endDate||'')===String(v.endDate||''));if(matches.length!==1)return null;return exactCareFormIdentity(v,matches[0].stayId,matches[0].dogId)}
function verifiedCreateBoardingReceipt(receipt,response,v){if(!receipt||receipt.action!=='create_boarding'||!receipt.intent||!response)return null;const intent=receipt.intent,dogName=String(v?.dogName||'').trim(),startDate=String(v?.startDate||''),endDate=String(v?.endDate||'');if(C().norm(intent.dogName)!==C().norm(dogName)||String(intent.startDate||'')!==startDate||String(intent.endDate||'')!==endDate)return null;if(receipt.stayId!==String(response.stayId||response.booking?.stayId||'')||receipt.dogId!==String(response.dogId||response.booking?.dogId||'')||!validBookingIdentityId(receipt.stayId)||!validBookingIdentityId(receipt.dogId))return null;if(intent.dogId&&String(intent.dogId).toLowerCase()!==receipt.dogId.toLowerCase())return null;if(!currentStayRowsAgree(v,receipt.stayId,receipt.dogId,true))return null;return{stayId:receipt.stayId,dogId:receipt.dogId}}
async function resolveCareFormIdentity(v,{stayId='',dogId='',receipt=null,receiptFingerprint='',cardReceipt=null}={}){if(cardReceipt){const identity=verifiedSelectedCareCardReceipt(cardReceipt,v);if(!identity)throw Error('The selected Care stay changed or is no longer unique. Refresh Care and select the exact stay again.');return identity}if(receipt&&receiptFingerprint===bookingOwnerFingerprint(v)){if(!validBookingIdentityId(receipt.stayId)||!validBookingIdentityId(receipt.dogId))throw Error('The saved booking did not return a valid exact Dog ID and Stay ID. Refresh the booking before preparing a care form.');if(!currentStayRowsAgree(v,receipt.stayId,receipt.dogId,true))throw Error('The saved Stay ID now conflicts with current booking rows. Refresh and select the exact stay before preparing a care form.');return{stayId:receipt.stayId,dogId:receipt.dogId}}if(stayId||dogId)return exactCareFormIdentity(v,stayId,dogId);const current=tryCurrentCareFormIdentity(v);if(current)return current;if(!identityListLoaded)await loadDogIdentities();const sameName=dogIdentities.filter(item=>C().norm(item.dogName)===C().norm(v.dogName)),sameNameRows=C().rows().filter(row=>C().norm(row.dogName)===C().norm(v.dogName)),rowIds=new Set(sameNameRows.map(row=>row.dogId).filter(Boolean));if(sameName.length>1)throw Error('This name belongs to more than one Dog ID. Select the exact saved stay before preparing a care form.');if(rowIds.size>1||(!identityListLoaded&&sameNameRows.length>1)||sameNameRows.some(row=>!row.dogId)&&sameNameRows.length>1)throw Error('Several bookings share this dog name and cannot be safely matched to the name/date owner-link action. Refresh and select the exact saved stay.');return exactCareFormIdentity(v)}
function setOwnerPrepareVisible(visible){const host=$('p4OwnerPrepare');if(host&&host.hidden===visible)host.hidden=!visible}
function invalidateOwnerLink(){setOwnerPrepareVisible(true);ownerRequestGeneration++;ownerLinkCache=null;ownerLinkSnapshot='';if(ownerHistoryRequest){const button=$('p4CheckReturn');if(button){button.disabled=false;button.textContent='Check Guest History'}ownerHistoryRequest=null}for(const id of ['p4LinkResult','p4Returning'])if($(id))$(id).replaceChildren();if($('p4OwnerStatus'))$('p4OwnerStatus').textContent='';const v=ownerValues();bookingContext(v,'owner');refreshOwnerValidation()}
function notifyPreparedOwnerLink(v,link){window.dispatchEvent(new CustomEvent('waffle:owner-care-link-ready',{detail:{dogName:v.dogName,startDate:v.startDate,endDate:v.endDate,dogId:ownerSourceDogId,stayId:ownerSourceStayId,link}}))}
function safeBookingOwnerCareLink(value){try{const url=new URL(String(value||''));return /^https?:$/.test(url.protocol)&&!url.username&&!url.password?url.href:''}catch(_){return ''}}
function bookingOwnerFingerprint(v){return JSON.stringify([String(v?.dogName||'').trim(),String(v?.phone||'').trim(),String(v?.startDate||''),String(v?.endDate||'')])}
function currentBookingOwnerShareSnapshot(){return bookingOwnerFingerprint(values())}
function invalidateBookingOwnerShare(){bookingOwnerShareGeneration++;bookingOwnerSharePromise=null;bookingOwnerShareCache=null;bookingOwnerShareSnapshotKey='';bookingOwnerShareStayId='';bookingOwnerShareDogId='';bookingOwnerShareReceipt=null;const host=$('p4BookingLinkResult');if(host)host.replaceChildren()}
function notifyPreparedBookingOwnerLink(v,link){window.dispatchEvent(new CustomEvent('waffle:owner-care-link-ready',{detail:{dogName:v.dogName,startDate:v.startDate,endDate:v.endDate,dogId:bookingOwnerShareDogId||String(v.dogId||''),stayId:bookingOwnerShareStayId,link}}))}
function renderBookingOwnerShare(v,response,verifiedReceipt){const host=$('p4BookingLinkResult');if(!host)return;const snapshot=bookingOwnerFingerprint(v),link=safeBookingOwnerCareLink(response?.intake?.link);bookingOwnerShareStayId=String(response?.stayId||response?.booking?.stayId||'');bookingOwnerShareDogId=String(response?.dogId||response?.booking?.dogId||v.dogId||'');const exactReceipt=verifiedCreateBoardingReceipt(verifiedReceipt,response,v);bookingOwnerShareReceipt=exactReceipt?{...exactReceipt,fingerprint:snapshot}:null;host.replaceChildren();if(link){bookingOwnerShareCache={intake:{...(response.intake||{}),link}};bookingOwnerShareSnapshotKey=snapshot;renderBookingOwnerLinkCard(host,v,link);return}bookingOwnerShareCache=null;bookingOwnerShareSnapshotKey='';renderBookingOwnerPrepareCard(host,v)}
function renderBookingOwnerPrepareCard(host,v){host.replaceChildren();host.hidden=false;const card=document.createElement('section');card.className='owner-handoff';const heading=document.createElement('h4');heading.textContent='Stay saved';heading.tabIndex=-1;const hint=document.createElement('p');hint.textContent='Prepare the secure owner care link when you are ready to copy it into the owner’s usual chat. Waffle will not send it.';const actions=document.createElement('div');actions.className='owner-handoff-actions';const button=document.createElement('button');button.type='button';button.className='primary';button.textContent='Prepare owner care link';const status=document.createElement('p');status.className='owner-handoff-status';status.id='p4BookingOwnerStatus';status.setAttribute('role','status');status.setAttribute('aria-live','polite');button.addEventListener('click',()=>{void prepareBookingOwnerCareLink(v,button)});actions.appendChild(button);card.append(heading,hint,actions,status);host.appendChild(card)}
function renderBookingOwnerLinkCard(host,v,link){
  host.replaceChildren();host.hidden=false;
  const helper=window.WAFFLE_OWNER_HANDOFF;
  if(helper&&typeof helper.render==='function'){
    const card=helper.render(host,{link,dogName:v.dogName||'',startDate:v.startDate||'',endDate:v.endDate||''},{compact:true});
    if(card){card.querySelector('h4')?.focus();card.scrollIntoView?.({block:'nearest',behavior:'instant'});return}
  }
  const card=document.createElement('section');card.className='owner-handoff owner-handoff-compact';
  const heading=document.createElement('h4');heading.textContent='Owner care link ready';heading.tabIndex=-1;
  const hint=document.createElement('p');hint.textContent='Copy the owner care link and paste it into their usual chat. Waffle has not sent it.';
  const label=document.createElement('label');label.className='owner-handoff-message';label.hidden=true;
  const caption=document.createElement('span');caption.textContent='Owner care link';
  const field=document.createElement('textarea');field.setAttribute('aria-label','Owner care link');field.readOnly=true;field.rows=2;field.value=link;label.append(caption,field);
  const actions=document.createElement('div');actions.className='owner-handoff-actions';
  const button=document.createElement('button');button.type='button';button.className='primary';button.textContent='Copy owner care link';
  const status=document.createElement('p');status.className='owner-handoff-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  button.addEventListener('click',async()=>{try{if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');await navigator.clipboard.writeText(link);status.textContent='Owner care link copied. Paste it into the owner’s usual chat and send.'}catch(_){label.hidden=false;field.focus();field.select();status.textContent='Copy was blocked. The link is selected: press and hold to copy, then paste it into the owner’s chat.'}});
  actions.appendChild(button);card.append(heading,hint,label,actions,status);host.appendChild(card);heading.focus();card.scrollIntoView?.({block:'nearest',behavior:'instant'});
}
async function prepareBookingOwnerCareLink(v,button){if(bookingOwnerSharePromise)return bookingOwnerSharePromise;const host=$('p4BookingLinkResult'),snapshot=bookingOwnerFingerprint(v),generation=bookingOwnerShareGeneration,status=host?.querySelector('#p4BookingOwnerStatus'),oldText=button.textContent;if(bookingOwnerShareCache&&bookingOwnerShareSnapshotKey===snapshot){renderBookingOwnerLinkCard(host,v,bookingOwnerShareCache.intake.link);return}button.disabled=true;button.textContent='Preparing…';const isCurrent=()=>generation===bookingOwnerShareGeneration&&snapshot===currentBookingOwnerShareSnapshot();const task=Promise.resolve().then(async()=>{try{validate({...v,ownerName:'',breed:''},false,false);const receipt=bookingOwnerShareReceipt&&bookingOwnerShareReceipt.fingerprint===snapshot?bookingOwnerShareReceipt:null;const exactIdentity=await resolveCareFormIdentity(v,{stayId:receipt?'':bookingOwnerShareStayId,dogId:receipt?'':bookingOwnerShareDogId||v.dogId,receipt,receiptFingerprint:receipt?.fingerprint||''});if(!isCurrent())return;const result=await C().write({action:'create_intake_link',dogName:v.dogName,startDate:v.startDate,endDate:v.endDate,stayId:exactIdentity.stayId,dogId:exactIdentity.dogId});if(!isCurrent())return;const link=safeBookingOwnerCareLink(result?.intake?.link);if(!link)throw Error('The owner care link was not returned.');bookingOwnerShareCache={intake:{...(result.intake||{}),link}};bookingOwnerShareSnapshotKey=snapshot;notifyPreparedBookingOwnerLink(v,link);renderBookingOwnerLinkCard(host,v,link);C().toast('Owner care link is ready to copy.','success')}catch(error){if(isCurrent()){const message=error?.message||String(error);if(status)status.textContent=message;C().toast(message,'error')}}finally{if(button.isConnected){button.disabled=false;button.textContent=oldText}}});bookingOwnerSharePromise=task;try{return await task}finally{if(bookingOwnerSharePromise===task)bookingOwnerSharePromise=null}}
async function createLink(){if(ownerLinkPromise)return ownerLinkPromise;if(!validateOwnerPreparation())return;const v=ownerValues(),snapshot=ownerSnapshot(v),generation=ownerRequestGeneration,b=$('p4OwnerLink'),old=b.textContent;if(ownerLinkCache&&ownerLinkSnapshot===snapshot){setOwnerPrepareVisible(false);showLink(ownerLinkCache.intake,v.dogName,'p4LinkResult',v.startDate,v.endDate);storePreparedPlanCareLink(ownerSourceIdentityProvenance,v,ownerLinkCache.intake.link);notifyPreparedOwnerLink(v,ownerLinkCache.intake.link);C().toast('Owner message is ready to share.','success');return}b.disabled=true;b.textContent='Preparing…';ownerLinkPromise=Promise.resolve().then(async()=>{try{validate({...v,ownerName:'',breed:''},false,false);const receipt=verifiedPlanOwnerCareReceipt(ownerSourceIdentityProvenance,v),cardReceipt=ownerSourceIdentityProvenance?.kind==='selected-care-card'?ownerSourceIdentityProvenance:null;const exactIdentity=await resolveCareFormIdentity(v,{stayId:receipt||cardReceipt?'':ownerSourceStayId,dogId:receipt||cardReceipt?'':ownerSourceDogId,receipt,receiptFingerprint:receipt?snapshot:'',cardReceipt});if(generation!==ownerRequestGeneration||snapshot!==ownerSnapshot())return;const r=await C().write({action:'create_intake_link',dogName:v.dogName,startDate:v.startDate,endDate:v.endDate,stayId:exactIdentity.stayId,dogId:exactIdentity.dogId});if(generation!==ownerRequestGeneration||snapshot!==ownerSnapshot())return;if(!safeBookingOwnerCareLink(r?.intake?.link))throw Error('The owner care link was not returned.');ownerLinkCache=r;ownerLinkSnapshot=snapshot;setOwnerPrepareVisible(false);showLink(r.intake,v.dogName,'p4LinkResult',v.startDate,v.endDate);storePreparedPlanCareLink(ownerSourceIdentityProvenance,v,r.intake.link);notifyPreparedOwnerLink(v,r.intake.link);C().toast('Owner message is ready to share.','success')}catch(e){if(generation===ownerRequestGeneration){if($('p4OwnerStatus'))$('p4OwnerStatus').textContent=e.message||String(e);C().toast(e.message||String(e),'error')}}finally{b.disabled=false;b.textContent=old;ownerLinkPromise=null}});return ownerLinkPromise}
function fillOwner(row={},identityProvenance='current-row'){setOwnerPrepareVisible(true);$('p4OwnerDog').value=row.dogName||'';$('p4OwnerPhone').value=row.phone||'';$('p4OwnerStart').value=row.startDate||'';$('p4OwnerEnd').value=row.endDate||'';clearOwnerValidation();if(ownerHistoryRequest){const oldButton=$('p4CheckReturn');if(oldButton)oldButton.disabled=false;ownerHistoryRequest=null}focusDatesAfterIdentity=false;bookingActionGeneration++;ownerRequestGeneration++;ownerSelectionGeneration++;clearOwnerUpdatePhotos();ownerLinkCache=null;ownerLinkSnapshot='';if($('p4LinkResult'))$('p4LinkResult').replaceChildren();if($('p4Returning'))$('p4Returning').replaceChildren();if($('p4OwnerOtherOptions'))$('p4OwnerOtherOptions').open=false;if($('p4OwnerStatus'))$('p4OwnerStatus').textContent='';if($('p4OwnerLink')){$('p4OwnerLink').disabled=false;$('p4OwnerLink').textContent='Prepare owner message'}ownerSourceDogId=String(row.dogId||'');ownerSourceStayId=String(row.stayId||'');ownerSourceDogName=String(row.dogName||'');ownerSourceDogNumber=String(row.dogNumber||'');ownerSourceBreed=String(row.breed||'');ownerSourceSpecies=String(row.species||'');ownerSourceOwner=String(row.ownerName||'');ownerSourceRequestSource=normalizeRequestSource(row.requestSource);ownerSourceIdentityProvenance=identityProvenance;const selectedCardProof=identityProvenance&&selectedCareCardReceipts.get(identityProvenance);if(selectedCardProof){selectedCardProof.selectionGeneration=ownerSelectionGeneration;selectedCardProof.ownerIdentitySnapshot=selectedCareOwnerIdentitySnapshot(ownerValues())}bookingContext({dogName:row.dogName,dogNumber:row.dogNumber,startDate:row.startDate,endDate:row.endDate},'owner');const details=$('p4OwnerDetails');if(details)details.open=!row.dogName;if($('p4OwnerPurpose')){$('p4OwnerPurpose').value='form';$('p4OwnerFormMode').hidden=false;$('p4OwnerUpdateMode').hidden=true;$('p4OwnerOtherOptions').hidden=false}renderOwnerUpdate()}
async function checkOwnerHistory(){if(ownerHistoryRequest)return ownerHistoryRequest;const v=ownerValues(),id=ownerSourceDogId&&C().norm(v.dogName)===C().norm(ownerSourceDogName)?ownerSourceDogId:'';const host=$('p4Returning'),button=$('p4CheckReturn');if(!id){host.innerHTML='<div class="p4-empty">Choose a guest with one exact Dog ID to review stay history. Name alone is not used to identify a dog.</div>';return}const request={generation:ownerRequestGeneration,snapshot:ownerSnapshot(v),button};ownerHistoryRequest=request;button.disabled=true;button.textContent='Checking…';const isCurrent=()=>ownerHistoryRequest===request&&request.generation===ownerRequestGeneration&&ownerSnapshot()===request.snapshot&&ownerSourceDogId===id;try{const result=await returning(v.dogName,v.phone,'p4Returning',id,isCurrent);if(result===null&&isCurrent()){host.innerHTML='<div class="p4-empty">Guest history could not be loaded.</div><button type="button" data-p4-history-retry>Retry Guest History</button>';host.querySelector('[data-p4-history-retry]')?.addEventListener('click',()=>void checkOwnerHistory())}}finally{if(isCurrent()){button.disabled=false;button.textContent='Check Guest History';ownerHistoryRequest=null}}}
function setDatesOnlyBooking(record) {
  datesOnlyBooking = record;
  const modal = $('p4Modal');
  modal?.toggleAttribute('data-p4-dates-only', Boolean(record));
  const title = $('p4Title');
  if (title) title.textContent = record ? 'Book Again for ' + record.dogName : '🧰 Sitter Tools';
  const start = $('p4Start');
  if (record && start) start.min = C().addDays(C().today(), 1);
  else start?.removeAttribute('min');
}

window.addEventListener('waffle:phase4-close', () => {
  clearOwnerUpdatePhotos();
  if (!datesOnlyBooking) return;
  setDatesOnlyBooking(null);
  if (!singleSaveInProgress) fill();
});

function openBookAgain(record, button) {
  if (editingPlanDogKey || bookingPlan?.locked || singleSaveInProgress) {
    C().toast('Finish or resume the planned visits before opening another booking.', 'error');
    return;
  }
  if (!validBookingIdentityId(record.dogId)) {
    C().toast('This pet’s saved ID could not be verified. Refresh their Care profile and try again.', 'error');
    return;
  }
  if (!record.dogName || !record.breed || !record.ownerName || !record.phone) {
    C().toast('The saved profile needs a pet name, breed, owner and phone before you can book again.', 'error');
    return;
  }
  fill({ ...record, dogId: '', source: normalizeRequestSource(record.requestSource) || 'Other', startDate: '', endDate: '', notes: '' });
  setDatesOnlyBooking(record);
  const summary = $('p4BookingContext');
  summary.hidden = false;
  summary.innerHTML = `<strong>Returning pet</strong><span>Owner: ${C().esc(record.ownerName)} · ${C().esc(record.phone)}</span>`;
  const care = $('p4ReturningMini');
  care.innerHTML = `<div class="p4-return"><span role="status" data-p4-care-load-status></span>
    <button type="button" data-p4-load-saved-care hidden>Retry saved care review</button></div>`;
  care.hidden = false;
  C().open('booking', button);
  $('p4Start')?.focus();
  void loadSelectedCare();
}

function bookAgain() {
  const owner = ownerValues();
  const dogId = C().norm(owner.dogName) === C().norm(ownerSourceDogName) ? ownerSourceDogId : '';
  openBookAgain({ ...owner, dogId, breed: ownerSourceBreed, species: ownerSourceSpecies,
    ownerName: ownerSourceOwner, requestSource: ownerSourceRequestSource }, $('p4BookAgain'));
}
function runCap(){const s=C().saveSettings($('p4Pref').value,$('p4Abs').value);$('p4Pref').value=s.preferred;$('p4Abs').value=s.absolute;C().renderDecision(C().capacity($('p4CapStart').value,$('p4CapEnd').value,$('p4CapDog').value,$('p4CapCount').value),$('p4CapResult'))}
function cardData(card){const dog=String(card?.dataset?.directoryDogName||card?.dataset?.dogName||'').trim();const source=card?.querySelector('[data-v1117-care-source-badge]')?.getAttribute('data-v1117-care-source-badge')||card?.dataset?.v11112RequestSource||'';return{species:card?.dataset?.petSpecies||'dog',requestSource:normalizeRequestSource(source),stayId:String(card?.dataset?.directoryStayId||''),dogId:String(card?.dataset?.directoryDogId||''),dogNumber:displayDogNumber(card?.dataset?.directoryDogNumber||''),dogName:dog,breed:String(card?.querySelector('.directory-primary-breed')?.dataset?.directoryCurrentValue||card?.dataset?.v1088Breed||''),ownerName:String(card?.querySelector('[data-directory-edit-field="ownerName"]')?.dataset?.directoryCurrentValue||card?.dataset?.v1088OwnerName||''),phone:String(card?.querySelector('[data-directory-edit-field="phone"]')?.dataset?.directoryCurrentValue||card?.dataset?.v1088Phone||''),startDate:String(card?.dataset?.directoryStartDate||''),endDate:String(card?.dataset?.directoryEndDate||'')}}
function groupProfileTools(card){const list=card?.querySelector('.directory-care-more-actions-list');const records=card?.querySelector('.directory-care-records-disclosure');if(list&&records&&card.dataset.v1082PastStay!=='true'&&records.parentElement!==list)list.appendChild(records);const booking=card?.querySelector('.p4-directory-actions');if(list&&booking&&booking.parentElement!==list)list.appendChild(booking);const again=card?.querySelector('[data-p4-dir="again"]');
  const headerTools=card?.classList.contains('is-profile-active') && card.querySelector('[data-care-header-tools]');
  if(again && headerTools){
    const past = card.dataset.v1082PastStay === 'true';
    const header = headerTools.closest('.directory-card-header');
    let nextAction = card.querySelector('[data-care-past-next-action]');
    if (past && header) {
      if (!nextAction) {
        nextAction = document.createElement('div');
        nextAction.className = 'palz-profile-past-action';
        nextAction.dataset.carePastNextAction = '';
        header.insertAdjacentElement('afterend', nextAction);
      }
      if (again.parentElement !== nextAction) nextAction.append(again);
    } else {
      if (again.parentElement !== headerTools) headerTools.append(again);
      nextAction?.remove();
    }
    again.removeAttribute('data-care-profile-segment');
    if(!again.hasAttribute('data-care-header-book-again')){
      again.setAttribute('data-care-header-book-again','');
      again.title='Book Again';
    }
  }else if(list&&booking&&again){
    if(again.parentElement!==list) list.insertBefore(again,booking);
    again.removeAttribute('data-care-header-book-again');
    card.querySelector('[data-care-past-next-action]')?.remove();
  }
  if(again){if(!again.dataset.p4DirectBound){again.dataset.p4DirectBound='1';again.addEventListener('click',()=>runProfileAction(card,'again',again))}}const briefActions=card?.querySelector('.directory-care-brief-actions'),owner=booking?.querySelector('[data-p4-dir="owner"]');if(briefActions&&owner){if(!owner.classList.contains('directory-care-brief-action')||!owner.classList.contains('is-primary'))owner.classList.add('directory-care-brief-action','is-primary');const group=owner.closest('.directory-owner-care-action-group');const ownerNode=group||owner;if(ownerNode.parentElement!==briefActions)briefActions.insertBefore(ownerNode,briefActions.querySelector('.directory-care-more-actions')||null);if(!owner.dataset.p4DirectBound){owner.dataset.p4DirectBound='1';owner.addEventListener('click',()=>runProfileAction(card,'owner',owner))}}if(booking){const empty=!booking.querySelector('[data-p4-dir]');if(booking.hidden!==empty)booking.hidden=empty;if(empty){if(booking.style.getPropertyValue('display')!=='none'||booking.style.getPropertyPriority('display')!=='important')booking.style.setProperty('display','none','important')}else if(booking.style.getPropertyValue('display'))booking.style.removeProperty('display')}}
function runProfileAction(card,act,button){const d=cardData(card);if(act==='again'){openBookAgain(d,button)}else{fillOwner(d,createSelectedCareCardReceipt(card));C().open('owner',button)}}
function observeDirectoryCards() {
  const root = $('directoryTabPanel') || $('directory-grid') || document.body;
  let scheduled = false;
  observer = new MutationObserver(records => {
    if (scheduled || !records.some(record => record.type === 'childList' || record.target.matches('.directory-card'))) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      enhanceCards();
    });
  });
  observer.observe(root, { childList:true, subtree:true, attributes:true, attributeFilter:['class','data-v1082-past-stay'] });
  enhanceCards();
}

function enhanceCards(){if(C().page()!=='directory')return;document.querySelectorAll('.directory-card[data-directory-stay-key]').forEach(card=>{let a=card.querySelector('.p4-directory-actions');if(!a){const d=cardData(card),count=d.dogId?C().visits(d.dogName,d.dogId).length:0;a=document.createElement('details');a.className='p4-directory-actions';a.innerHTML=`<summary aria-label="Booking tools for ${C().esc(d.dogName)}">Booking tools</summary><div class="p4-directory-action-list"><button type="button" aria-label="Owner Care Link for ${C().esc(d.dogName)}" data-p4-dir="owner"><span>Owner Care Link</span><small>Send or copy this guest’s care link</small></button><button type="button" aria-label="Book Again for ${C().esc(d.dogName)}" data-p4-dir="again"><span>Book Again</span><small>Start a new booking for this guest</small></button>${count?`<button type="button" aria-label="Stay history for ${C().esc(d.dogName)}" data-p4-dir="history"><span>Stay history</span><small>${count} previous stay${count===1?'':'s'}</small></button>`:''}</div>`;const overview=card.querySelector('.directory-care-brief');(overview||card.querySelector('.directory-card-header'))?.insertAdjacentElement('afterend',a);a.onclick=e=>{const button=e.target.closest('[data-p4-dir]');if(button)runProfileAction(card,button.dataset.p4Dir,button)}}groupProfileTools(card)})}
async function backfillDogIds(button){if(!confirm('Assign missing Dog IDs and numbers to older bookings? Each unlinked stay receives its own number. This updates existing records.'))return;const old=button.textContent;button.disabled=true;button.textContent='⏳ Assigning IDs…';try{const result=await C().write({action:'backfill_dog_ids'}),count=Number(result?.assigned??result?.updated??result?.count??0);C().toast(`✅ Dog numbering complete${count?`: ${count} record${count===1?'':'s'} updated`:''}. Refreshing Care…`,'success');$('refreshGuestDirectoryBtn')?.click()}catch(error){C().toast('Dog ID backfill unavailable: '+(error.message||error),'error')}finally{button.disabled=false;button.textContent=old}}
function installBackfillControl(){if(C().page()!=='directory'||$('p4BackfillDogIds'))return;const toolbar=document.querySelector('.guest-directory-toolbar');if(!toolbar)return;const button=document.createElement('button');button.id='p4BackfillDogIds';button.type='button';button.className='p4-backfill';button.textContent='🆔 Assign Dog IDs & numbers';button.title='Assign IDs and display numbers to legacy booking records';button.addEventListener('click',()=>backfillDogIds(button));toolbar.insertBefore(button,toolbar.firstChild)}
function wire(){document.addEventListener('click',event=>{const contextPlan=event.target.closest('[data-p4-open-plan]');if(contextPlan){focusDatesAfterIdentity=false;event.preventDefault();$('p4PlanOwner').value=$('p4Owner').value;$('p4PlanPhone').value=$('p4Phone').value;const disclosure=$('p4PlanDisclosure');if(disclosure){disclosure.open=true;ensurePlan();$('p4PlanStageHeading')?.focus()}return}const trigger=event.target.closest('[data-v10-quick-action="visit-plan"]');if(!trigger)return;event.preventDefault();event.stopPropagation();openPlan(trigger)},true);const modal=C().modal();modal.addEventListener('keydown',event=>{if(event.key!=='Enter'||event.isComposing||event.keyCode===229||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;const target=event.target;if(!['p4OwnerDog','p4OwnerPhone','p4OwnerStart','p4OwnerEnd'].includes(target?.id)||target.tagName!=='INPUT')return;event.preventDefault();void createLink()});modal.addEventListener('input',syncCareApproval);modal.addEventListener('change',syncCareApproval);modal.addEventListener('focusin',e=>{if(focusDatesAfterIdentity&&e.target!==$('p4DogIdentity'))focusDatesAfterIdentity=false});modal.addEventListener('click',e=>{const careLoad=e.target.closest('[data-p4-load-saved-care]');if(careLoad&&modal.contains(careLoad)){e.preventDefault();void loadSelectedCare();return}if(e.target===modal||e.target.closest('[data-p4-close]')){invalidateCareReview();focusDatesAfterIdentity=false;$('p4PlanDisclosure').open=false;setPlanStage(planStage);bookingActionGeneration++;if(bookingIdentityGate==='pending'){bookingIdentityGate='review';$('p4DogIdentityStatus').textContent='Lookup paused when Booking closed. Retry to confirm this guest before saving.';updateDecision()}}});modal.addEventListener('keydown',e=>{if(e.key==='Escape'){invalidateCareReview();focusDatesAfterIdentity=false;$('p4PlanDisclosure').open=false;setPlanStage(planStage);bookingActionGeneration++;if(bookingIdentityGate==='pending'){bookingIdentityGate='review';$('p4DogIdentityStatus').textContent='Lookup paused when Booking closed. Retry to confirm this guest before saving.';updateDecision()}}},true);modal.querySelector('[data-p4-panel="booking"]').innerHTML=bookingHtml();setBookingDisclosureContext(false);modal.querySelector('[data-p4-panel="capacity"]').innerHTML=capacityHtml();modal.querySelector('[data-p4-panel="owner"]').innerHTML=ownerHtml();$('p4OwnerDetails').open=true;bookingIntakeHome={parent:$('p4EnquiryTools').closest('.p4-section').parentNode,next:$('p4EnquiryTools').closest('.p4-section').nextSibling};$('p4EnquiryTools').open=true;$('p4GuestDetails').open=true;installIdentityPicker();installPlanWizard();const planCss=document.createElement('style');planCss.id='p4PlanStyles';planCss.textContent='[data-p4-panel="booking"] #p4BookingContext .p4-context-plan{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin:.35rem .25rem;padding:.45rem .75rem;border:1px solid var(--wh-border,#aaa);border-radius:.55rem;background:var(--wh-surface,#fff);color:inherit;font:inherit;font-weight:700;cursor:pointer;max-width:100%;overflow-wrap:anywhere}[data-p4-panel="booking"] #p4BookingContext .p4-context-plan:focus-visible{outline:2px solid var(--wh-accent,#b45309);outline-offset:2px}.p4-plan{margin:1rem 0;border:1px solid var(--wh-border,#d8d8d8);border-radius:.75rem;padding:.8rem;min-width:0}.p4-plan summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:700}.p4-plan-body{min-width:0}.p4-plan .p4-grid{grid-template-columns:repeat(2,minmax(0,1fr));min-width:0}.p4-plan .p4-field{min-width:0}.p4-plan input,.p4-plan select{min-height:44px;max-width:100%;min-width:0}.p4-plan-list{display:grid;gap:.5rem;margin:.75rem 0;min-width:0}.p4-plan-item{display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap;border:1px solid var(--wh-border,#d8d8d8);border-radius:.6rem;padding:.65rem;min-width:0}.p4-plan-item span{overflow-wrap:anywhere}.p4-plan-item button{min-height:44px}.p4-plan-dog-care{display:block;margin-top:.2rem}.p4-plan-dog-actions{display:flex;gap:.4rem;flex-wrap:wrap}.p4-plan-date-overview{font-weight:750;line-height:1.45;overflow-wrap:anywhere}.p4-plan-dates-context{display:grid;gap:.35rem;padding:.6rem;border:1px solid var(--wh-border,#d8d8d8);border-radius:.6rem}.p4-plan-dates-dog{display:grid;gap:.1rem;overflow-wrap:anywhere}.p4-plan-dates-dog span{font-size:.82rem;line-height:1.4}.p4-plan button,.p4-plan input,.p4-plan select{min-height:44px;font-size:.875rem;box-sizing:border-box}.p4-plan .p4-field span,.p4-plan p,.p4-plan label,.p4-plan-item span,.p4-plan .p4-return,.p4-plan .p4-warning,#p4PlanStatus{font-size:.875rem;line-height:1.5;overflow-wrap:anywhere}.p4-plan [hidden],[data-p4-panel="booking"] [hidden]{display:none!important}body.dark-theme .p4-plan-step-label,body.dark-theme .p4-identity-card small,body.dark-theme .p4-plan-result-group,body.dark-theme .p4-plan-result-dates>span,body.dark-theme #p4PlanStatus{color:#e2e8f0}body.dark-theme .p4-identity-card small{color:#cbd5e1}@media(max-width:420px){.p4-plan{padding:.6rem}.p4-plan .p4-grid{grid-template-columns:minmax(0,1fr)}.p4-plan-item{align-items:flex-start}.p4-plan-item button{width:100%}}';planCss.textContent+='[data-p4-panel="booking"] #p4EnquiryTools,[data-p4-panel="booking"] #p4GuestDetails{margin:.65rem 0;border:1px solid var(--wh-border,#d8d8d8);border-radius:.65rem;padding:.6rem;min-width:0}[data-p4-panel="booking"] #p4EnquiryTools>summary,[data-p4-panel="booking"] #p4GuestDetails>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:700;overflow-wrap:anywhere}[data-p4-panel="booking"] #p4GuestDetails .p4-grid{margin-top:.5rem}[data-p4-panel="booking"] .p4-validation-error{display:block;color:#b42318;font-size:.875rem;line-height:1.4;overflow-wrap:anywhere}[data-p4-panel="booking"] input[aria-invalid="true"],[data-p4-panel="booking"] textarea[aria-invalid="true"]{border-color:#b42318;outline-color:#b42318}body.dark-theme [data-p4-panel="booking"] .p4-validation-error{color:#ffb4ab}[data-p4-panel="booking"] #p4EnquiryTools button,[data-p4-panel="booking"] #p4GuestDetails input,[data-p4-panel="booking"] #p4GuestDetails select,[data-p4-panel="booking"] #p4GuestDetails textarea{max-width:100%;min-width:0;box-sizing:border-box;min-height:44px}@media(max-width:420px){[data-p4-panel="booking"] #p4GuestDetails .p4-grid{grid-template-columns:minmax(0,1fr)}}';planCss.textContent+='[data-p4-panel="booking"] #p4IdentityBrowser{grid-column:1/-1;margin:.35rem 0;border:1px solid var(--wh-border,#d8d8d8);border-radius:.65rem;padding:.6rem;min-width:0}[data-p4-panel="booking"] #p4IdentityBrowser>summary{cursor:pointer;display:flex;align-items:center;min-height:44px;font-weight:700;overflow-wrap:anywhere}[data-p4-panel="booking"] .p4-identity-browser-body{display:grid;gap:.5rem;min-width:0}[data-p4-panel="booking"] #p4IdentitySearch,[data-p4-panel="booking"] #p4DogIdentity,[data-p4-panel="booking"] #p4LoadDogIdentities,[data-p4-panel="booking"] #p4IdentityClearSearch,[data-p4-panel="booking"] #p4IdentityShowMore{min-height:44px;max-width:100%;box-sizing:border-box}[data-p4-panel="booking"] #p4IdentityResultCount,[data-p4-panel="booking"] #p4DogIdentityStatus{min-height:1.4em;overflow-wrap:anywhere}.p4-identity-picker{display:grid;gap:.45rem;min-width:0}.p4-identity-card{display:flex;align-items:center;gap:.65rem;min-height:56px;max-width:100%;text-align:left;overflow-wrap:anywhere}.p4-identity-card span{min-width:0}.p4-identity-card small{display:block;overflow-wrap:anywhere}@media(max-width:420px){[data-p4-panel="booking"] #p4IdentityBrowser{padding:.45rem}}';planCss.textContent+=`
#p4VisitModal:not([open]){display:none}
#p4VisitModal{grid-template-rows:auto minmax(0,1fr);width:min(680px,calc(100% - 24px));max-height:calc(100dvh - 24px);padding:0;margin:auto}
#p4VisitModal::backdrop{background:rgba(9,14,24,.68)}
#p4VisitModal .p4-close{width:44px;height:44px;flex:none}
#p4VisitBody{padding:0;overflow-x:hidden;overscroll-behavior:contain;scroll-padding-bottom:72px}
#p4VisitModal #p4PlanDisclosure{margin:0;border:0;padding:0}
#p4VisitLayout{padding:0 clamp(12px,3vw,24px)}
#p4VisitLayout h3{margin:0 0 .65rem;font-size:1rem}
#p4VisitForm .p4-visit-section{padding:1rem 0;border-bottom:1px solid var(--wh-border,#dbe4ee);min-width:0}
#p4VisitForm .p4-visit-section>p{margin:0 0 .65rem;color:var(--wh-text-muted,#64748b)}
#p4VisitModal #p4PlanOwnerFields,#p4VisitModal #p4PlanDogFields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.65rem}
#p4VisitModal #p4PlanOwnerFields>label:last-child,#p4VisitModal #p4PlanDogFields>label:has(textarea),#p4VisitModal #p4IdentityBrowser,#p4VisitModal #p4ReturningMini{grid-column:1/-1}
#p4VisitModal #p4IdentityBrowser{margin:0}
#p4VisitModal #p4IdentityBrowser>summary{font-size:.875rem}
#p4VisitModal textarea{min-height:64px;font-size:.875rem}
#p4VisitModal #p4IdentityBrowser .p4-identity-browser-body{display:grid;gap:.5rem}
#p4VisitModal #p4BookingContext,#p4VisitModal #p4PlanWizardFields,#p4VisitModal #p4PlanStepNav,#p4VisitModal #p4PlanStepLabel,#p4VisitModal #p4PlanStepActions,#p4VisitModal .p4-plan-body>p,#p4VisitModal .p4-plan-list>.p4-empty,#p4VisitModal .p4-plan-date-overview,#p4VisitModal .p4-plan-dates-context{display:none}
#p4VisitPetActions,#p4VisitDateActions{margin-top:.65rem}
#p4VisitModal .p4-plan-list:has(>.p4-empty:only-child){margin:0}
#p4VisitModal #p4VisitReviewTitle{margin-top:1rem}
#p4VisitModal .p4-visit-footer{position:sticky;bottom:0;z-index:1;justify-content:flex-end;padding:.75rem 0;background:var(--wh-surface,#fff);border-top:1px solid var(--wh-border,#dbe4ee)}
#p4VisitModal .p4-visit-footer .primary{background:var(--wh75-accent,#7c3aed);border-color:var(--wh75-accent,#7c3aed);color:var(--palz-accent-on,#fff)}
#p4VisitModal button:focus-visible,#p4VisitModal summary:focus-visible{outline:2px solid var(--wh75-accent,#7c3aed);outline-offset:2px}
#p4VisitModal #p4PlanStatus:not(:empty){margin:.6rem 0}
@media(max-width:420px){#p4VisitModal .p4-head{padding:10px 12px}#p4VisitModal #p4PlanOwnerFields,#p4VisitModal #p4PlanDogFields{grid-template-columns:minmax(0,1fr)}#p4VisitModal .p4-plan-item button{width:auto}}
`;
document.head.appendChild(planCss);$('p4PlanMode').addEventListener('change',()=>{const p=ensurePlan(),same=$('p4PlanMode').value==='same-day';p.visitMode=$('p4PlanMode').value;document.querySelector('.p4-plan-end').hidden=same;document.querySelector('.p4-plan-weekly').hidden=!same;$('p4PlanWeekly').hidden=!same;invalidatePlanReview()});document.querySelector('.p4-plan-weekly').hidden=true;$('p4PlanWeekly').hidden=true;for(const id of ['p4PlanOwner','p4PlanPhone','p4PlanStart','p4PlanEnd','p4PlanUntil','p4Dog','p4Breed','p4Owner','p4Phone','p4Notes','p4Source','p4DogIdentity'])$(id).addEventListener('input',invalidatePlanReview);for(const id of ['p4Dog','p4Breed','p4Owner','p4Phone','p4Notes','p4Source','p4DogIdentity'])$(id).addEventListener('change',invalidatePlanReview);$('p4PlanCapacityAck').addEventListener('change',e=>{$('p4PlanSave').disabled=!!bookingPlan?.locked||!bookingPlan?.reviewed||!!bookingPlan?.reviewWarnings?.length&&!e.target.checked});$('p4PlanAddDog').onclick=()=>{try{addPlanDog();if(visitPlanLayout){resetPlanPet();$('p4Dog').focus()}}catch(e){$('p4PlanStatus').textContent=e.message||String(e)}};$('p4PlanDogUpdate').onclick=()=>{try{updatePlanDog()}catch(e){$('p4PlanStatus').textContent=e.message||String(e)}};$('p4PlanDogCancel').onclick=cancelPlanDogEdit;$('p4PlanDogOmitCare').onclick=()=>{try{updatePlanDog(true)}catch(e){$('p4PlanStatus').textContent=e.message||String(e)}};$('p4PlanAddVisit').onclick=()=>{try{if(visitPlanLayout)addVisitPlanDraft();else addPlanVisit()}catch(e){$('p4PlanStatus').textContent=e.message||String(e)}};$('p4PlanWeekly').onclick=()=>{try{if(visitPlanLayout)addVisitPlanDraft(true);else addWeeklyPlanVisits()}catch(e){$('p4PlanStatus').textContent=e.message||String(e)}};$('p4PlanReview').onclick=()=>{if(visitPlanLayout){reviewVisitModal();return}try{reviewPlan()}catch(e){if(bookingPlan){bookingPlan.reviewed=false;bookingPlan.reviewSnapshot=''}$('p4PlanCapacityAck').checked=false;$('p4PlanAckLabel').hidden=true;$('p4PlanSave').disabled=true;$('p4PlanPreview').innerHTML=`<div class="p4-warning">${C().esc(e.message||String(e))}</div>`}};$('p4PlanSave').onclick=event=>{const trigger=event?.currentTarget||$('p4PlanSave');if(bookingPlan?.rows?.some(row=>row.status==='queued')&&!planResumeRows().length){void reconcileQueuedPlanRows(trigger);return}void savePlan(trigger).catch(e=>{$('p4PlanStatus').textContent=e.message||String(e)})};$('p4PlanClear').onclick=()=>{clearPlan();if(visitPlanLayout){fill();$('p4PlanMode').value='stay';ensurePlan();syncVisitPlanModal();$('p4PlanOwner').focus()}};$('p4PlanDisclosure').addEventListener('toggle',()=>{if($('p4PlanDisclosure').open)ensurePlan();setPlanStage(planStage)});$('p4LoadDogIdentities').addEventListener('click',()=>{if(editingPlanDogKey||bookingPlan?.locked||singleSaveInProgress||planStarted())return;bookingIdentityGate!=='none'?retryBookingIdentity():loadDogIdentities(true)});$('p4DogIdentity').addEventListener('focus',()=>{if(!identityListLoaded&&bookingIdentityGate==='none')loadDogIdentities()});$('p4DogIdentity').addEventListener('change',e=>{if(editingPlanDogKey){const editingDog=bookingPlan?.dogs?.find(dog=>dog.key===editingPlanDogKey);e.target.value=editingDog?.dogId||'';return}if(e.target.value==='__review__')return;focusDatesAfterIdentity=false;bookingActionGeneration++;bookingExpectedDogId=e.target.value||'';const matchingRows=dogIdentities.filter(item=>String(item.dogId).toLowerCase()===bookingExpectedDogId.toLowerCase());if(bookingExpectedDogId&&matchingRows.length!==1){bookingIdentityGate='review';e.target.innerHTML=identityOptions(true);e.target.value='__review__';invalidateCareReview();$('p4DogIdentityStatus').textContent='This Dog ID is ambiguous in the loaded list. Retry or explicitly choose another exact Dog ID.';updateDecision();return}bookingIdentityGate=e.target.value?'ready':'none';if(!e.target.value){identityLoadFailed=false;$('p4DogIdentityStatus').textContent='New dog explicitly selected. A new Dog ID will be created.'}chooseIdentity(e.target.value);if(e.target.value)focusMissingBookingDateIfIdentityControl();updateDecision();renderIdentityCards()});$('p4Dog').addEventListener('input',e=>{if(!identityListLoaded&&bookingIdentityGate==='none')loadDogIdentities();const chosen=selectedIdentity();if(chosen&&C().norm(e.target.value)!==C().norm(chosen.dogName)){const identitySelect=$('p4DogIdentity');if(!identitySelect.querySelector('[value="__review__"]'))identitySelect.insertAdjacentHTML('afterbegin','<option value="__review__" disabled>Choose identity to continue…</option>');identitySelect.value='__review__';bookingIdentityGate='review';if(bookingExpectedDogId)$('p4DogIdentity').value='__review__';$('p4DogIdentityStatus').textContent='Dog name changed; choose the matching Dog ID again or explicitly choose New dog.';invalidateCareReview();$('p4ReturningMini').innerHTML='<div class="p4-empty">Identity selection cleared because the dog name changed.</div>'}updateDecision()});for(const id of ['p4Breed','p4Owner','p4Phone'])$(id).addEventListener('input',updateDecision);for(const id of ['p4Dog','p4Start','p4End','p4Source','p4Owner','p4Phone'])for(const type of ['input','change'])$(id).addEventListener(type,()=>{if(bookingValidationAttempted)renderBookingValidation(values(),$('p4SavePotential').dataset.validationKind==='potential');if(id==='p4Source'&&normalizeRequestSource($('p4Source').value)){const error=$('p4SourceError');$('p4Source').removeAttribute('aria-invalid');if(error){error.textContent='';error.hidden=true}}});for(const id of ['p4Start','p4End'])for(const type of ['input','change'])$(id).addEventListener(type,updateDecision);$('p4Start').addEventListener('keydown',e=>{if(e.key!=='Enter'||e.isComposing||e.keyCode===229||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.repeat||e.target.id!=='p4Start')return;const value=e.target.value,d=new Date(`${value}T00:00:00Z`);if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==value)return;const end=$('p4End');if(!end.value||end.validity.badInput||end.value<value){e.preventDefault();e.stopPropagation();end.focus()}});$('p4GuestDetails').querySelector('summary').addEventListener('click',()=>{guestDetailsUserChanged=true});$('p4GuestDetails').querySelector('summary').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')guestDetailsUserChanged=true});for(const type of ['input','change'])$('p4GuestDetails').addEventListener(type,()=>{guestDetailsUserChanged=true});$('p4DogIdentity').addEventListener('change',()=>{if(selectedIdentity())compactVerifiedGuestDetails();else $('p4GuestDetails').open=true});for(const id of ['p4Owner','p4Source'])for(const type of ['input','change'])$(id).addEventListener(type,()=>updateBookingContextReview());$('p4ReturningMini')?.addEventListener('input',()=>Promise.resolve().then(updateBookingContextReview));$('p4ReturningMini')?.addEventListener('change',()=>Promise.resolve().then(updateBookingContextReview));$('p4ParseBooking').onclick=()=>{const t=$('p4Paste').value;if(!t.trim())return C().toast('Paste an enquiry first.','info');fill(C().parseBooking(t));C().toast('Booking details prepared. Review before saving.','success')};$('p4Screenshot').onchange=async e=>{const f=e.target.files?.[0];if(!f)return;try{const t=await parseShot(f);if(t){$('p4Paste').value=t;fill(C().parseBooking(t));C().toast('Screenshot text extracted. Review before saving.','success')}}catch(err){C().toast(err.message||String(err),'error')}};for(const id of ['p4Dog','p4Breed','p4Owner','p4Phone','p4Start','p4End'])$(id).addEventListener('change',updateDecision);$('p4SavePotential').onclick=()=>save('potential');$('p4SaveConfirmed').onclick=()=>save('confirmed');$('p4CapCheck').onclick=runCap;$('p4CheckReturn').onclick=checkOwnerHistory;for(const id of ['p4OwnerDog','p4OwnerPhone','p4OwnerStart','p4OwnerEnd']){$(id).addEventListener('input',invalidateOwnerLink);$(id).addEventListener('change',invalidateOwnerLink)};for(const id of ['p4Dog','p4Breed','p4Owner','p4Phone','p4Start','p4End','p4DogIdentity'])for(const type of ['input','change'])$(id).addEventListener(type,invalidateBookingOwnerShare);wireOwnerUpdates();$('p4OwnerLink').onclick=createLink;$('p4BookAgain').onclick=bookAgain;if(C().page()==='directory'){installBackfillControl();observeDirectoryCards()}}
async function openReturningBooking(initial={}){if(editingPlanDogKey){C().open('booking');$('p4PlanDisclosure').open=true;setPlanStage(1);$('p4PlanDogUpdate')?.focus();C().toast('Update or cancel the current dog edit first.','info');return false}if(bookingPlan?.locked||singleSaveInProgress){C().toast('Finish or resume the planned visits before opening another booking.','error');return false}C().open('booking');fill({source:initial.requestSource||initial.source,species:initial.species,dogName:initial.dogName||'',breed:initial.breed||'',ownerName:initial.ownerName||'',phone:initial.phone||'',startDate:initial.startDate||'',endDate:initial.endDate||'',notes:initial.notes||''});bookingExpectedDogId=String(initial.dogId||'');bookingIdentityGate='pending';updateDecision();bookingSourceOwner=String(initial.ownerName||'');bookingSourceDogNumber=String(initial.dogNumber||'');bookingRebookingContext=!initial.startDate&&!initial.endDate;bookingContext({dogName:initial.dogName,ownerName:bookingSourceOwner,dogNumber:bookingSourceDogNumber},initial.startDate||initial.endDate?'booking':'rebooking');updateDecision();setBookingDisclosureContext(!initial.startDate&&!initial.endDate,false);$('p4DogIdentity').innerHTML=identityOptions(true);const generation=bookingActionGeneration,snapshot=captureBookingFields();$('p4DogIdentityStatus').textContent='Checking the exact Dog ID for this guest…';focusDatesAfterIdentity=false;$(bookingExpectedDogId?'p4Start':'p4DogIdentity')?.focus();void resolveBookingIdentity(bookingExpectedDogId,generation,snapshot);return true}
function start(){wire();[500,1800,4000].forEach(t=>setTimeout(enhanceCards,t))}
window.WAFFLE_PHASE4_BOOKING=Object.freeze({version:'2026.10.06.06',fill,fillOwner,returning,save,createOwnerCareLink:createLink,runCapacity:runCap,enhanceDirectory:enhanceCards,openReturningBooking,openPlan,
  openCalendarBooking(date, trigger) {
    if (editingPlanDogKey || bookingPlan?.locked || singleSaveInProgress ||
        $('p4Dog')?.value.trim() || $('p4Owner')?.value.trim() || $('p4Notes')?.value.trim()) {
      C().open('booking', trigger);
      C().toast('Your existing booking draft is open. Finish or clear it before starting another.');
      return;
    }
    C().open('booking', trigger);
    $('p4Start').value = date;
    $('p4End').value = date;
    $('p4Start').dispatchEvent(new Event('input', {bubbles:true}));
    $('p4Dog').focus();
  },
  openProfileOwnerCare(card, trigger) {
    if (card?.isConnected && card.classList.contains('is-profile-active')) runProfileAction(card, 'owner', trigger);
  }});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
