/* ============================================================
   WAFFLE HOUSE V11.0 — OPERATIONS + MASTER PROFILES + MEDIA
   ============================================================ */

const V110_VERSION='11.0';
const v110BaseRenderOperationsHome=renderV10OperationsHome;
const v110BaseApplyDirectoryResponse=applyGuestDirectoryResponse;
let v110OperationsMap={};
let v110OperationsById={};
let v110OperationIdentityConflicts={};
let v110AuthoritativeCheckouts={};
let v110OperationRecords=[];
let v110LatestCalendarEvents=[];
let v110MediaCache={};
let v110MasterCache={};
let v110MasterCacheSavedAt={};
let v110CheckoutCollisionMap={};
const v110ActiveMasterSaves=new Set();

function v110ErrorCanRetry(error){
  const message=String(error?.message||error||'');
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return false;
  if(/conflict|collision|duplicate|ambiguous|several .*match|multiple .*match|operation rows match|invalid stay|changed|reload|does not match|did not confirm|review .*booking|already being saved|cannot be queued|offline/i.test(message))return false;
  return error instanceof TypeError||/network|timed? ?out|fetch failed|connection (?:was )?(?:lost|interrupted|failed)|temporarily unavailable|http 5\d\d|server error/i.test(message);
}
function v110ShowActionFeedback(container,message,retry){
  if(!container)return;
  let region=container.querySelector(':scope > .v110-action-feedback');
  if(!region){region=document.createElement('div');region.className='v110-action-feedback';container.appendChild(region);}
  const keepRetryFocus=region.contains(document.activeElement)&&document.activeElement.matches('button');
  region.classList.remove('is-success');
  region.setAttribute('role','alert');region.setAttribute('aria-live','assertive');region.replaceChildren();
  const text=document.createElement('span');text.textContent=String(message||'The action could not be completed.');region.appendChild(text);
  if(typeof retry==='function'){const button=document.createElement('button');button.type='button';button.textContent='Retry';let running=false;button.addEventListener('click',()=>{if(running)return;const restoreFocus=document.activeElement===button;running=true;button.setAttribute('aria-disabled','true');region.setAttribute('aria-busy','true');Promise.resolve().then(retry).catch(()=>{}).finally(()=>{running=false;region.removeAttribute('aria-busy');if(button.isConnected)button.removeAttribute('aria-disabled');const nextRetry=region.querySelector('button');if(restoreFocus&&nextRetry)nextRetry.focus();});},{once:true});region.appendChild(button);if(keepRetryFocus)button.focus();}
}
function v110ClearActionFeedback(container,message){
  if(!container)return;let region=container.querySelector(':scope > .v110-action-feedback');
  if(!region){if(!message)return;region=document.createElement('div');region.className='v110-action-feedback';container.appendChild(region);}
  region.classList.add('is-success');
  region.setAttribute('role','status');region.setAttribute('aria-live','polite');region.replaceChildren();
  if(message){const text=document.createElement('span');text.textContent=message;region.appendChild(text);}
}
function v110ActionErrorMessage(label,error){
  const message=String(error?.message||error||'Unknown error');
  const structural=/conflict|collision|duplicate|ambiguous|several .*match|multiple .*match|operation rows match|invalid stay|changed|reload|does not match|did not confirm|review .*booking/i.test(message);
  return `${label} could not be saved. ${message}${structural?' Review the booking identity and refresh Care before taking action.':''}`;
}

function v110Escape(v){return escapeDashboardHtml(v==null?'':String(v));}
function v110NormaliseStayDate(value){
  const text=String(value||'').trim();
  if(!text)return'';
  const iso=text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(iso)return`${iso[1]}-${iso[2]}-${iso[3]}`;
  const au=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if(au)return`${au[3]}-${String(au[2]).padStart(2,'0')}-${String(au[1]).padStart(2,'0')}`;
  const parsed=new Date(text);
  if(Number.isNaN(parsed.getTime()))return text.slice(0,10);
  const local=new Date(parsed.getTime()-parsed.getTimezoneOffset()*60000);
  return local.toISOString().slice(0,10);
}

function v110MakeStayKey(dogName,startDate,endDate){
  const start=v110NormaliseStayDate(startDate);
  const end=v110NormaliseStayDate(endDate||startDate);
  return[
    String(dogName||'').trim().toLowerCase(),
    start,
    end
  ].join('|');
}

function v110StayKeyForEvent(event){
  const p=event?.extendedProps||{};
  const d=v10EventRawDates(event);
  const dogName=String(p.dogName||event?.title||'')
    .replace(/^.*Meet & Greet:\s*/i,'')
    .trim();
  return v110MakeStayKey(dogName,d.start,d.end);
}
function v110ValidStayId(value){return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||'').trim());}
function v110OperationForStay(stay,maybeStayId){
  const object=stay&&typeof stay==='object'?stay:null;
  const props=object?.extendedProps||{},dataset=object?.dataset||{};
  if (Object.hasOwn(props, 'todayPostgresOperation')) return props.todayPostgresOperation;
  const key=String(object?.stayKey||props.stayKey||dataset.directoryStayKey||dataset.stayKey||(object?v110StayKeyForEvent(object):stay)||'');
  const id=String(object?.stayId||props.stayId||dataset.directoryStayId||maybeStayId||'').trim().toLowerCase();
  let operation;
  if(id){
    if(!v110ValidStayId(id)||v110OperationIdentityConflicts[id])return null;
    operation=v110OperationsById[id]||null;
  }else{
    if(v110IsCheckoutCollision(key)||v110OperationIdentityConflicts[`key:${key}`])return null;
    operation=v110OperationsMap[key]||null;
  }
  const dog=String(object?.dogName||props.dogName||dataset.directoryDogName||dataset.dogName||'').trim().toLowerCase();
  if(dog&&operation?.dogName&&dog!==String(operation.dogName).trim().toLowerCase())return null;
  return operation;
}
function v110EventUniqueKey(event,legacyKey){const p=event?.extendedProps||{},id=String(p.stayId||'').trim().toLowerCase();if(!id)return legacyKey;const dates=v10EventRawDates(event);return`id:${id}:${JSON.stringify([p.dogId||'',p.dogName||event?.title||'',dates.start||'',dates.end||'',p.ownerName||p.owner||'',p.phone||''])}`;}
function v110IdentityPart(value){
  const text=String(value==null?'':value).trim().replace(/\s+/g,' ').toLowerCase();
  return /^(?:n\/a|na|none|null|unknown|database synced|-|—)$/.test(text)?'':text;
}
function v110CheckoutIdentity(event){
  const p=event?.extendedProps||{};
  const breed=v110IdentityPart(p.breed);
  const consistent=(...values)=>{
    const parts=values.map(v110IdentityPart).filter(Boolean);
    return parts.length&&parts.every(value=>value===parts[0])?parts[0]:'';
  };
  const owner=consistent(p.ownerName,p.owner);
  const phone=consistent(p.phone,p.contact,p.ownerPhone);
  return owner&&phone?JSON.stringify([breed,owner,phone]):'';
}
function v110IndexCheckoutEvidence(events,options={}){
  if(!Array.isArray(events)||!events.length)return;
  const groups={},idEvidence={};
  (Array.isArray(events)?events:[]).forEach(event=>{
    const p=event?.extendedProps||{};
    if(p.isPotential===true||p.isMeetGreet===true)return;
    const bookingType=String(p.bookingType||'').trim().toLowerCase();
    if(bookingType&&!['boarding','confirmed boarding'].includes(bookingType))return;
    const key=v110StayKeyForEvent(event); if(!key)return;
    const identity=v110CheckoutIdentity(event);
    const stayId=String(p.stayId||'').trim().toLowerCase();
    if(v110ValidStayId(stayId)){(idEvidence[stayId]||(idEvidence[stayId]=new Set())).add(JSON.stringify([key,p.dogId||'',identity]));}
    (groups[key]||(groups[key]={known:new Set(),dogIds:new Set(),stayIds:new Set(),incomplete:false}));
    if(v110ValidStayId(stayId))groups[key].stayIds.add(stayId);
    if(identity)groups[key].known.add(identity); else groups[key].incomplete=true;
    const dogId=String(p.dogId||'').trim().toLowerCase();
    if(dogId)groups[key].dogIds.add(dogId);
  });
  const next={};
  Object.keys(idEvidence).forEach(id=>{if(idEvidence[id].size>1)v110OperationIdentityConflicts[id]='duplicate_booking_stay_id';});
  Object.keys(groups).forEach(key=>{
    const group=groups[key];
    if(group.known.size>1||group.dogIds.size>1||group.stayIds.size>1)next[key]={state:'collision',count:Math.max(group.known.size,group.dogIds.size,group.stayIds.size)};
    else if(group.known.size===1&&group.incomplete)next[key]={state:'incomplete'};
  });
  if(options.replace===true){v110CheckoutCollisionMap=next;return;}
  Object.keys(next).forEach(key=>{
    if(next[key].state==='collision'||!v110CheckoutCollisionMap[key])v110CheckoutCollisionMap[key]=next[key];
  });
}
function v110CheckoutGuard(payload){
  const key=String(payload?.stayKey||'');
  const id=String(payload?.stayId||'').trim();
  if(id&&!v110ValidStayId(id))throw new Error('Checkout is paused: this booking has an invalid Stay ID. Reload the current booking before checkout.');
  if(id&&v110OperationIdentityConflicts[id.toLowerCase()])throw new Error('Checkout is paused: this Stay ID has conflicting operation or booking records. Review the stay records before trying again.');
  if(id)return true;
  const evidence=v110CheckoutCollisionMap[key];
  if(evidence?.state==='collision')throw new Error('Checkout is paused: conflicting confirmed bookings share these dates. Review duplicate bookings, correct the booking records, then reload the page before checking out.');
  return true;
}
function v110IsCheckoutCollision(key){return v110CheckoutCollisionMap[String(key||'')]?.state==='collision';}
function v110CheckoutDisplayEnd(checkoutDate){
  const date=new Date(`${checkoutDate}T00:00:00`);
  if(Number.isNaN(date.getTime()))return'';
  date.setDate(date.getDate()+1);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
function v110EventDisplayEnd(event){
  return v110NormaliseStayDate(event?.endStr||event?.end);
}
function v110ApplyEffectiveCheckoutDates(events){
  (Array.isArray(events)?events:[]).forEach(event=>{
    const booked=v10EventRawDates(event);
    const operation=v110OperationForStay(event);
    const checkoutDate=operation?.status==='checked_out'?v110NormaliseStayDate(operation.actualCheckoutDate||operation.checkedOutAt):'';
    if(!checkoutDate||!booked.end||checkoutDate>=booked.end){
      const props=event.extendedProps||(event.extendedProps={});
      const hadEffective=props.effectiveCheckoutDate!=null||props.bookedEndDate!=null;
      if(typeof event.setExtendedProp==='function'&&hadEffective){
        event.setExtendedProp('effectiveCheckoutDate',null);
        event.setExtendedProp('bookedEndDate',null);
      }else if(hadEffective){
        delete props.effectiveCheckoutDate;
        delete props.bookedEndDate;
      }
      const displayEnd=v110CheckoutDisplayEnd(booked.end);
      if(hadEffective&&displayEnd&&v110EventDisplayEnd(event)!==displayEnd){
        if(typeof event.setEnd==='function')event.setEnd(displayEnd);else event.end=displayEnd;
      }
      return;
    }
    const props=event.extendedProps||(event.extendedProps={});
    if(props.effectiveCheckoutDate===checkoutDate)return;
    if(typeof event.setExtendedProp==='function'){
      event.setExtendedProp('effectiveCheckoutDate',checkoutDate);
      event.setExtendedProp('bookedEndDate',booked.end);
    }else{
      props.effectiveCheckoutDate=checkoutDate;
      props.bookedEndDate=booked.end;
    }
    const displayEnd=v110CheckoutDisplayEnd(checkoutDate);
    if(typeof event.setEnd==='function')event.setEnd(displayEnd);
    else event.end=displayEnd;
  });
}
function v110IndexOperations(records,options={}){
  v110OperationRecords=Array.isArray(records)?records.slice():[];
  v110OperationsMap={};v110OperationsById={};v110OperationIdentityConflicts={};
  const byKey={},byId={};
  (Array.isArray(records)?records:[]).forEach(r=>{
    if(!r||typeof r!=='object')return;
    const key=String(r.stayKey||'');const id=String(r.stayId||r.identityStayId||r.sourceStayId||'').trim().toLowerCase();
    if(r.identityConflict===true){if(id)v110OperationIdentityConflicts[id]=String(r.identityConflictReason||'conflict');if(key)v110OperationIdentityConflicts[`key:${key}`]=String(r.identityConflictReason||'conflict');return;}
    if(id){if(!v110ValidStayId(id)){v110OperationIdentityConflicts[id]='invalid_stay_id';return;}(byId[id]||(byId[id]=[])).push(r);}
    if(key)(byKey[key]||(byKey[key]=[])).push(r);
  });
  Object.keys(byId).forEach(id=>{if(byId[id].length===1)v110OperationsById[id]=byId[id][0];else v110OperationIdentityConflicts[id]='duplicate_stay_id';});
  Object.keys(byId).forEach(id=>{
    if(byId[id].length!==1||byId[id][0].status!=='checked_out')return;
    const incoming=byId[id][0],saved=v110AuthoritativeCheckouts[id];
    if(!saved||Date.parse(incoming.updatedAt||'')>Date.parse(saved.updatedAt||''))v110AuthoritativeCheckouts[id]=incoming;
  });
  if(options.authoritative===true)Object.keys(byId).forEach(id=>{
    if(byId[id].length!==1)return;
    const incoming=byId[id][0],saved=v110AuthoritativeCheckouts[id];
    const incomingTime=Date.parse(incoming.updatedAt||''),savedTime=Date.parse(saved?.updatedAt||'');
    if(saved&&(!Number.isFinite(incomingTime)||(Number.isFinite(savedTime)&&incomingTime<savedTime)))return;
    if(incoming.status==='checked_out')v110AuthoritativeCheckouts[id]=incoming;else delete v110AuthoritativeCheckouts[id];
  });
  Object.keys(byKey).forEach(key=>{const rows=byKey[key];if(rows.length===1&&!v110OperationIdentityConflicts[`key:${key}`])v110OperationsMap[key]=rows[0];else if(rows.length>1&&!rows.every(row=>v110ValidStayId(row.stayId)))v110OperationIdentityConflicts[`key:${key}`]='conflicting_operation_rows';});
  Object.keys(v110AuthoritativeCheckouts).forEach(id=>{if(!v110OperationIdentityConflicts[id])v110OperationsById[id]=v110AuthoritativeCheckouts[id];});
  Object.keys(v110OperationsMap).forEach(key=>{
    const id=String(v110OperationsMap[key].stayId||'').toLowerCase();
    if(id&&v110OperationsById[id]&&!v110OperationIdentityConflicts[id])v110OperationsMap[key]=v110OperationsById[id];
  });
  const events=globalCalendar?.getEvents?.()?.slice()||v110LatestCalendarEvents;
  v110IndexCheckoutEvidence(events);
  if(WAFFLE_PAGE==='calendar')v110ApplyEffectiveCheckoutDates(events);
}
function v110MergeOperationRead(records){
  const incoming=Array.isArray(records)?records:[];
  const identity=row=>String(row?.stayId||row?.identityStayId||row?.sourceStayId||'').trim().toLowerCase();
  const ids=new Set(incoming.map(identity).filter(Boolean));
  const keys=new Set(incoming.filter(row=>!identity(row)).map(row=>String(row?.stayKey||'')).filter(Boolean));
  const prior=v110OperationRecords.filter(row=>identity(row)?!ids.has(identity(row)):!keys.has(String(row?.stayKey||'')));
  v110IndexOperations([...prior,...incoming]);
}
function v110IsCheckedOutEvent(event){return v110OperationForStay(event)?.status==='checked_out';}
function v110FormatTime(v){if(!v)return'';const d=new Date(v);return Number.isNaN(d.getTime())?'':d.toLocaleTimeString('en-AU',{hour:'numeric',minute:'2-digit'});}

async function v110LoadOperations(options={}){
  try{
    const r=await queryAppsScriptSWR({action:'get_stay_operations'},{cacheKey:'directory:stay-operations',maxStaleMs:2*60*60*1000,maxAttempts:2,timeoutMs:30000,onCached:c=>v110IndexOperations(c.records)});
    if(r?.data?.result==='success'&&Array.isArray(r.data.records))v110IndexOperations(r.data.records,{authoritative:r.offlineFallback!==true});
    if(WAFFLE_PAGE==='calendar'&&!options.noRender)renderV10OperationsHome(globalCalendar?.getEvents()?.slice()||v110LatestCalendarEvents);
    if(WAFFLE_PAGE==='directory'){
      v110EnhanceAllCareCards();
      window.WAFFLE_V1118?.decorateAllCareCards?.();
    }
  }catch(e){console.warn('Stay Operations unavailable:',e);}
}

// Reuse only a successful schema-capability check, never stay status or identity.
let v110OperationCapabilityProof=null;
let v110OperationCapabilityPending=null;
function v110OperationCapabilityKey(){
  return String(typeof APPS_SCRIPT_WEBAPP_URL!=='undefined'?APPS_SCRIPT_WEBAPP_URL:'')+'|'+String(window.WAFFLE_ASSET_REVISION||'');
}
async function v110EnsureOperationCapability(){
  const key=v110OperationCapabilityKey(),now=Date.now();
  if(v110OperationCapabilityProof?.key===key&&now-v110OperationCapabilityProof.at>=0&&now-v110OperationCapabilityProof.at<60000)return v110OperationCapabilityProof.response;
  if(v110OperationCapabilityPending?.key===key)return v110OperationCapabilityPending.promise;
  const pending={key,promise:null};
  pending.promise=Promise.resolve().then(async()=>{
    try{
      const response=await queryAppsScript({action:'get_data_versions'},{maxAttempts:1,timeoutMs:20000});
      if(v110OperationCapabilityKey()!==key)throw new Error('The data service changed. Reload before changing stay status.');
      if(response?.result!=='success'||Number(response?.versions?.stayOperationIdentityVersion||0)<1)throw new Error('This server does not support Stay ID operations yet. No status change was sent.');
      const proof={result:'success',versions:{stayOperationIdentityVersion:Number(response.versions.stayOperationIdentityVersion)}};
      v110OperationCapabilityProof={key,at:Date.now(),response:proof};return proof;
    }catch(error){if(v110OperationCapabilityProof?.key===key)v110OperationCapabilityProof=null;throw error;}
    finally{if(v110OperationCapabilityPending===pending)v110OperationCapabilityPending=null;}
  });
  v110OperationCapabilityPending=pending;return pending.promise;
}

async function v110SaveOperationalStatus(payload,status,target,onConfirming){
  if(!['checked_in','checked_out'].includes(status))throw new Error('Unsupported stay operational status.');
  v110CollectCareCheckoutEvidence();
  v110CheckoutGuard(payload);
  if(typeof navigator!=='undefined'&&navigator.onLine===false)throw new Error('Check-in and check-out require a live connection. Nothing was queued.');
  const capability=await v110EnsureOperationCapability();
  if(capability?.result!=='success'||Number(capability?.versions?.stayOperationIdentityVersion||0)<1)throw new Error('This server does not support Stay ID operations yet. No status change was sent.');
  if(payload?.stayId&&!v110ValidStayId(payload.stayId))throw new Error('This stay has an invalid Stay ID. Reload the current booking before changing its operational status.');
  const action=status==='checked_out'?(payload.action==='early_checkout_stay'?'early_checkout_stay':'checkout_stay'):'checkin_stay';
  let r;
  try { r=await sendPayloadToAppsScript({...payload,action,source:'V11 Operations'}); }
  catch(error) {
    // A lost acknowledgement can arrive while Sheets is still committing the write.
    // Only reconcile the requested identity. Never replay the mutation automatically.
    if(!payload.stayId||!/did not respond|could not reach|timeout|timed out|network|failed to fetch/i.test(String(error?.message||error)))throw error;
    onConfirming?.();
    for (const delay of [0, 800, 1800]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      try {
        const verified = await queryAppsScript({
          action:'get_stay_operations', stayIds:[payload.stayId], stayKeys:[payload.stayKey], verifySavedStatus:true
        }, {maxAttempts:1,timeoutMs:10000,dedupe:false});
        const matches = verified?.result === 'success' && Array.isArray(verified.records)
          ? verified.records.filter(record => String(record.stayId || '').toLowerCase() === String(payload.stayId).toLowerCase()) : [];
        if (matches.length > 1 || matches.some(record => record.identityConflict)) break;
        if (matches.length === 1 && matches[0].status === status && matches[0].stayKey === payload.stayKey) {
          r = {result:'success', record:matches[0], recovered:true};
          break;
        }
      } catch (_) { /* Retry the status read within the bounded recovery window. */ }
    }
    if (!r) throw new Error('The saved status could not be verified after several checks. Refresh Today or Care before trying again.');
  }
  if(r?.queued)throw new Error('Stay operations cannot be queued offline. Nothing was saved.');
  const record=r?.record,requested=String(payload.stayId||'').toLowerCase(),returned=String(record?.stayId||'').toLowerCase();
  if(r?.result!=='success'||!record||!v110ValidStayId(returned)||(requested&&requested!==returned)||String(record.stayKey||'')!==String(payload.stayKey||'')||String(record.status||'')!==status)throw new Error('The server did not confirm the selected stay operation. Reload before continuing.');
  if(record.startDate&&v110NormaliseStayDate(record.startDate)!==v110NormaliseStayDate(payload.startDate)||record.endDate&&v110NormaliseStayDate(record.endDate)!==v110NormaliseStayDate(payload.endDate))throw new Error('The server response does not match the selected booking dates. Reload before continuing.');
  if(String(record.dogName||'').trim().toLowerCase()!==String(payload.dogName||'').trim().toLowerCase())throw new Error('The server response does not match the selected dog. Reload before continuing.');
  payload.stayId=returned;
  let targetMatches=false;
  if(target?.dataset){
    const currentTarget=v110OperationalPayloadFromCard(target);
    targetMatches=currentTarget.stayKey===payload.stayKey&&currentTarget.dogId===payload.dogId&&currentTarget.dogName===payload.dogName&&currentTarget.startDate===payload.startDate&&currentTarget.endDate===payload.endDate;
  }else if(target?.extendedProps){
    const props=target.extendedProps,dates=v10EventRawDates(target);
    targetMatches=(!requested||String(props.stayId||'').toLowerCase()===requested)&&String(props.dogId||'')===String(payload.dogId||'')&&v110StayKeyForEvent(target)===payload.stayKey&&String(props.dogName||target.title||'').trim().toLowerCase()===String(payload.dogName||'').trim().toLowerCase()&&v110NormaliseStayDate(dates.start)===v110NormaliseStayDate(payload.startDate)&&v110NormaliseStayDate(dates.end)===v110NormaliseStayDate(payload.endDate);
  }
  if(target?.dataset&&!requested&&targetMatches)target.dataset.directoryStayId=returned;
  if(target?.extendedProps&&!requested&&targetMatches)target.extendedProps.stayId=returned;
  if(status==='checked_out')v110AuthoritativeCheckouts[returned]=record;else delete v110AuthoritativeCheckouts[returned];
  if(record.stayKey){const rest=v110OperationRecords.filter(old=>{const id=String(old.stayId||old.identityStayId||old.sourceStayId||'').toLowerCase();return id?id!==returned:old.identityConflict===true||old.stayKey!==record.stayKey;});v110IndexOperations([...rest,record]);}
  try{await invalidateWaffleClientCaches(['directory','audit']);}catch(_){ }
  window.dispatchEvent(new Event('waffle:stay-operation-updated'));
  try { localStorage.setItem('waffle:stay-operation-updated', String(Date.now())); } catch (_) { /* Storage can be disabled. */ }
  return r;
}

function v110OperationalPayloadFromCard(card){
  return {stayId:String(card?.dataset?.directoryStayId||''),stayKey:String(card?.dataset?.directoryStayKey||card?.dataset?.stayKey||''),dogId:String(card?.dataset?.directoryDogId||''),dogName:String(card?.dataset?.directoryDogName||card?.dataset?.dogName||''),startDate:String(card?.dataset?.directoryStartDate||card?.dataset?.startDate||''),endDate:String(card?.dataset?.directoryEndDate||card?.dataset?.endDate||''),breed:String(card?.querySelector('.directory-primary-breed')?.textContent||card?.dataset?.v1088Breed||'').trim(),ownerName:String(card?.querySelector('[data-directory-edit-field="ownerName"]')?.dataset?.directoryCurrentValue||card?.dataset?.v1088OwnerName||''),phone:String(card?.querySelector('[data-directory-edit-field="phone"]')?.dataset?.directoryCurrentValue||card?.dataset?.v1088Phone||'')};
}
function v110CollectCareCheckoutEvidence(){
  if(typeof document==='undefined')return;
  const events=Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).map(card=>{
    const p=v110OperationalPayloadFromCard(card);
    return {title:p.dogName,start:p.startDate,end:p.endDate,extendedProps:{stayId:p.stayId,dogName:p.dogName,dogId:p.dogId,breed:p.breed,ownerName:p.ownerName,phone:p.phone,rawStartDate:p.startDate,rawEndDate:p.endDate,bookingType:'Confirmed Boarding'}};
  });
  if(events.length)v110IndexCheckoutEvidence(events);
}

function v110OperationDisplayState(card){
  const p=v110OperationalPayloadFromCard(card),op=v110OperationForStay(p),today=getLocalTodayDateString();
  if((!p.stayId&&v110IsCheckoutCollision(p.stayKey))||v110OperationIdentityConflicts[p.stayId.toLowerCase()]||(!p.stayId&&v110OperationIdentityConflicts[`key:${p.stayKey}`]))return{code:'collision',label:'Check-out paused',icon:'⚠️',meta:'Conflicting operation records need review before changing status.'};
  if(op?.status==='checked_out')return{code:'checked_out',label:'Checked Out',icon:'✅',meta:op.checkedOutAt?`Completed ${v110FormatTime(op.checkedOutAt)}`:'Stay completed'};
  if(op?.status==='checked_in')return{code:'checked_in',label:'Checked In',icon:'🏡',meta:op.checkedInAt?`Arrived ${v110FormatTime(op.checkedInAt)}`:'Currently at home'};
  if(p.startDate>today)return{code:'expected',label:'Expected',icon:'🛬',meta:`Arriving ${formatStayDateShort(p.startDate)}`};
  if(p.endDate<today)return{code:'completed',label:'Completed',icon:'🕘',meta:'Historical stay'};
  return{code:'date_active',label:'No check-in recorded',icon:'🏡',meta:''};
}

function v110EnsureCareOperationBar(card){
  if(!card||card.dataset.v1082PastStay==='true')return;
  const profile=card.querySelector('.directory-profile-content');if(!profile)return;

  let bar=card.querySelector('[data-v110-operation-bar]');

  if(!bar){
    bar=document.createElement('section');
    bar.className='v110-operation-bar';
    bar.dataset.v110OperationBar='';
  }

  const identityHeader=profile.querySelector('.directory-card-header');
  if(identityHeader&&bar.previousElementSibling!==identityHeader){
    identityHeader.insertAdjacentElement('afterend',bar);
  }

  const state=v110OperationDisplayState(card);
  const p=v110OperationalPayloadFromCard(card);
  const today=getLocalTodayDateString();
  const canCheckout=state.code!=='collision'&&(
    state.code==='checked_in'||
    (state.code==='date_active'&&p.endDate<=today));
  const canExtend=canCheckout && Boolean(p.endDate);
  const canCheckIn=
    !['checked_in','checked_out','completed','collision'].includes(state.code);

  /*
   * V11.0.2 Care crash fix:
   * the Care grids have a subtree MutationObserver. In V11.0 the observer
   * called v110EnhanceAllCareCards(), which called this function, which
   * unconditionally replaced bar.innerHTML. That replacement triggered the
   * same MutationObserver again, producing an endless DOM mutation loop.
   *
   * Make the operation bar idempotent. If its meaningful render state has not
   * changed, do not touch the DOM.
   */
  const signature=JSON.stringify([
    p.stayId,
    p.stayKey,
    state.code,
    state.label,
    state.meta,
    canCheckIn,
    canCheckout,
    canExtend
  ]);

  if(bar.dataset.v110RenderSignature===signature){
    return;
  }

  /*
   * Set the signature before changing innerHTML. MutationObserver callbacks
   * run after the current DOM task, so the observer's next enhancement pass
   * immediately sees this signature and becomes a no-op.
   */
  bar.dataset.v110RenderSignature=signature;
  bar.dataset.state=state.code;

  bar.innerHTML=`<div class="v110-operation-state"><span class="v110-operation-icon" aria-hidden="true">${state.icon}</span><div><strong>${v110Escape(state.label)}</strong>${state.meta?`<span>${v110Escape(state.meta)}</span>`:''}</div></div><div class="v110-operation-actions">${canCheckIn?'<button type="button" class="v110-checkin-button" data-v110-checkin>🛬 Check-in</button>':''}${canCheckout?'<button type="button" class="v110-checkout-button" data-v110-checkout>Review departure</button>':''}${canExtend?'<button type="button" class="v11113-extend-stay-button" data-v11113-extend-stay>Extend stay</button>':''}</div>`;
}

function v110LeavingEvents(){const today=getLocalTodayDateString();return(Array.isArray(v110LatestCalendarEvents)?v110LatestCalendarEvents:[]).filter(e=>{const p=e?.extendedProps||{};if(p.isPotential===true||p.isMeetGreet===true)return false;return v10EventRawDates(e).end===today&&!v110IsCheckedOutEvent(e);});}
function v110EnsureLeavingModal(){let m=document.getElementById('v110LeavingModal');if(m)return m;m=document.createElement('div');m.id='v110LeavingModal';m.className='v108-modal v110-leaving-modal';m.hidden=true;m.innerHTML=`<div class="v108-modal-card v110-leaving-card"><div class="v108-modal-head"><div><small>DEPARTURES</small><h3>👋 Leaving Today</h3><p>Review each pet and check them out when collected.</p></div><button type="button" data-v110-leaving-close aria-label="Close">×</button></div><div class="v110-leaving-list" data-v110-leaving-list></div></div>`;document.body.appendChild(m);m.addEventListener('click',async e=>{if(e.target===m||e.target.closest('[data-v110-leaving-close]')){m.hidden=true;return;}const b=e.target.closest('[data-v110-leaving-checkout]');if(!b)return;const ev=v110LeavingEvents()[Number(b.dataset.v110LeavingCheckout)];if(!ev)return;const p=ev.extendedProps||{},d=v10EventRawDates(ev),dog=String(p.dogName||ev.title||'Guest'),payload={stayId:p.stayId||'',stayKey:v110StayKeyForEvent(ev),dogName:dog,breed:p.breed||'',startDate:d.start,endDate:d.end,ownerName:p.ownerName||p.owner||'',phone:p.phone||''},row=b.parentElement;const attempt=async()=>{const current=v110LeavingEvents().find(item=>String(item.extendedProps?.stayId||'').toLowerCase()===String(payload.stayId||'').toLowerCase()&&v110StayKeyForEvent(item)===payload.stayKey);if(!current){v110ShowActionFeedback(row,'This booking is no longer in the current Leaving list. Refresh before taking another action.');return;}b.disabled=true;b.textContent='⏳ Checking out…';try{await v110SaveOperationalStatus(payload,'checked_out',ev,()=>{if(b.isConnected)b.textContent='Confirming…';});await v110RenderLeavingModal();renderV10OperationsHome(globalCalendar?.getEvents()?.slice()||v110LatestCalendarEvents);}catch(err){v110ShowActionFeedback(row,v110ActionErrorMessage('Check-out',err),v110ErrorCanRetry(err)?attempt:null);}finally{if(b.isConnected){b.disabled=false;b.textContent='👋 Check-out';}}};await attempt();});return m;}
async function v110PhotoForStay(stayKey,event){
  try{
    const key=String(stayKey||'').trim();
    if(!key)return'';
    const carePage=String(window.WAFFLE_PAGE||document.body?.dataset?.wafflePage||'').toLowerCase()==='directory';
    let record=null;
    if(carePage){
      const props=event?.extendedProps||{};
      if(!event||v110StayKeyForEvent(event)!==key||!window.WAFFLE_CARE_PROFILE_READS?.read)return'';
      const cards=Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
        .filter(card=>String(card.dataset.directoryStayKey||card.dataset.stayKey||'').trim()===key)
        .filter(card=>!props.stayId||String(card.dataset.directoryStayId||'').toLowerCase()===String(props.stayId).toLowerCase())
        .filter(card=>!props.dogId||String(card.dataset.directoryDogId||'').toLowerCase()===String(props.dogId).toLowerCase())
        .filter(card=>!props.dogName||String(card.dataset.directoryDogName||card.dataset.dogName||'').trim().toLowerCase()===String(props.dogName).trim().toLowerCase());
      if(cards.length!==1)return'';
      const response=await window.WAFFLE_CARE_PROFILE_READS.read(cards[0]);
      record=response?.data?.record;
      if(!record||!window.WAFFLE_CARE_PROFILE_READS.matches(cards[0],record))return'';
    }else{
      // Home/calendar tiles have no Care card to supply stable identity; retain
      // their established legacy photo fallback while directory reads stay scoped.
      const response=await queryAppsScript({action:'get_guest_profile',stayKey:key},{maxAttempts:1,timeoutMs:20000});
      record=response?.record||null;
    }
    const photo=record?.dogPhoto||(Array.isArray(record?.dogPhotoGallery)?record.dogPhotoGallery[record.dogPhotoGallery.length-1]:null);
    return String(photo?.previewUrl||photo?.url||photo?.driveUrl||'');
  }catch(_){return'';}
}
async function v110RenderLeavingModal(){const m=v110EnsureLeavingModal(),h=m.querySelector('[data-v110-leaving-list]'),list=v110LeavingEvents();if(!list.length){h.innerHTML='<div class="v110-leaving-empty"><span>✅</span><strong>No pets are waiting to check out.</strong><small>Completed checkouts disappear from the Leaving count.</small></div>';return;}h.innerHTML=list.map((ev,i)=>{const p=ev.extendedProps||{},d=v10EventRawDates(ev),dog=String(p.dogName||ev.title||'Guest');return`<article class="v110-leaving-pet"><div class="v110-leaving-photo" data-v110-leaving-photo="${i}"><span>🐶</span></div><div class="v110-leaving-copy"><strong>${v110Escape(dog)}</strong><span>${v110Escape(p.breed||'Breed not recorded')}</span><small>${v110Escape(formatStayDateShort(d.start))} → ${v110Escape(formatStayDateShort(d.end))}</small></div><button type="button" class="v110-checkout-button" data-v110-leaving-checkout="${i}">👋 Check-out</button></article>`;}).join('');list.forEach(async(ev,i)=>{const u=await v110PhotoForStay(v110StayKeyForEvent(ev),ev);if(!u)return;const el=h.querySelector(`[data-v110-leaving-photo="${i}"]`);if(el)el.innerHTML=`<img src="${v110Escape(u)}" alt="" loading="lazy">`;});}
async function v110OpenLeavingModal(){const m=v110EnsureLeavingModal();m.hidden=false;await v110RenderLeavingModal();}

renderV10OperationsHome=function(events){
  v110LatestCalendarEvents=Array.isArray(events)?events:[];
  v110IndexCheckoutEvidence(v110LatestCalendarEvents);
  v110ApplyEffectiveCheckoutDates(v110LatestCalendarEvents);
  const source = typeof selectTodayReadEvents === 'function' ? selectTodayReadEvents(v110LatestCalendarEvents) : v110LatestCalendarEvents;
  const filtered=source.filter(e=>{const p=e?.extendedProps||{};return p.isMeetGreet===true||p.isPotential===true||!v110IsCheckedOutEvent(e);});
  v110BaseRenderOperationsHome(filtered);
};

/* Master profile */
function v110EnsureTab(card,name,icon,label){const tabs=card?.querySelector('.directory-main-profile-tabs');if(!tabs||tabs.querySelector(`[data-v110-tab="${name}"]`))return;const b=document.createElement('button');b.type='button';b.className='directory-main-profile-tab v110-profile-tab';b.role='tab';b.setAttribute('aria-selected','false');b.dataset.v110Tab=name;b.innerHTML=`<span aria-hidden="true">${icon}</span><span>${label}</span>`;tabs.appendChild(b);const panel=document.createElement('section');panel.className=`directory-main-profile-panel v110-${name}-panel`;panel.hidden=true;panel.role='tabpanel';panel.dataset.v110Panel=name;panel.innerHTML=`<div class="v110-panel-loading" data-v110-${name}-host><span class="v110-panel-spinner"></span><strong>Loading ${label.toLowerCase()}…</strong></div>`;card.querySelector('.directory-profile-content')?.appendChild(panel);}
function v110MasterRiskBadges(flags){const cfg=[['escapeRisk','🚪','Escape risk'],['foodAllergy','⚠️','Food allergy'],['medicated','💊','Medication'],['separationAnxiety','😟','Separation anxiety'],['weightManagement','⚖️','Weight management']],active=cfg.filter(([k])=>flags?.[k]===true),known=cfg.filter(([k])=>typeof flags?.[k]==='boolean').length;if(active.length)return active.map(([,i,l])=>`<span class="v110-master-risk">${i} ${v110Escape(l)}</span>`).join('');return known===cfg.length?'<span class="v110-master-clear">✓ No care alerts recorded</span>':'<span class="v110-master-unknown" role="status">Safety status incomplete — check with owner</span>';}
function v110MasterSavedAge(savedAt,now=Date.now()){const parsed=typeof savedAt==='number'?savedAt:typeof savedAt==='string'&&savedAt.trim()?Date.parse(savedAt):NaN;if(!Number.isFinite(parsed)||parsed<=0||!Number.isFinite(now)||parsed>now)return'Copy save time unavailable';const elapsed=now-parsed;if(elapsed<60000)return'Saved on this device just now';if(elapsed<3600000){const minutes=Math.floor(elapsed/60000);return`Saved on this device ${minutes} minute${minutes===1?'':'s'} ago`;}if(elapsed<86400000){const hours=Math.floor(elapsed/3600000);return`Saved on this device ${hours} hour${hours===1?'':'s'} ago`;}return`Saved on this device ${new Date(parsed).toLocaleString()}`;}
function v110MasterFreshness(opt={}){const age=opt.cached?` ${v110MasterSavedAge(opt.savedAt,opt.now)}.`:'';if(opt.refreshFailed)return`Showing saved profile data; refresh failed.${age}`;if(opt.offline)return`Showing saved profile data offline.${age}`;if(opt.refreshing)return'Refreshing dog record…';if(opt.cached)return`Showing saved profile data; it has not been refreshed.${age}`;return'Dog record checked just now.';}
function v110MasterPhotoHtml(r){const p=r?.primaryPhoto||(Array.isArray(r?.photoGallery)&&r.photoGallery.length?r.photoGallery[r.photoGallery.length-1]:null),u=String(p?.previewUrl||p?.url||p?.driveUrl||'');return u?`<img src="${v110Escape(u)}" alt="${v110Escape(r?.dogName||'Dog')} master profile photo">`:'<span>🐶</span>';}
function v110RenderMasterProfile(card,r,opt={}){const h=card.querySelector('[data-v110-master-host]');if(!h)return;const state=h.dataset||{},identityParts=[card.dataset.directoryStayId,card.dataset.directoryDogId,card.dataset.directoryStayKey].map(value=>String(value||'').toLowerCase()),identity=identityParts.some(Boolean)?identityParts.join('::'):String(card.dataset.directoryDogName||'').toLowerCase(),sameIdentity=state.v110MasterDisclosureIdentity===identity,oldDisclosure=h.querySelector('[data-v110-update-dog-record]'),wasOpen=!!(sameIdentity&&oldDisclosure?.open),focused=document.activeElement,oldSummary=oldDisclosure?.querySelector('summary'),oldSave=h.querySelector('[data-v110-save-master]'),focusKind=sameIdentity&&focused===oldSummary?'summary':sameIdentity&&focused===oldSave?'save':'',savePending=!!(sameIdentity&&oldSave?.disabled),oldFeedback=sameIdentity?h.querySelector('[data-v110-master-feedback]'):null,fields=Object.values(r?.profile||{}).filter(v=>String(v??'').trim()).length,dogNumber=String(r?.dogNumber||card.dataset.directoryDogNumber||'').trim(),notes=String(r?.notes||''),noteHtml=notes?`<details class="v110-master-note"><summary>Known notes</summary><p>${v110Escape(notes)}</p></details>`:'';if(h.dataset)h.dataset.v110MasterDisclosureIdentity=identity;h.innerHTML=`<div class="v110-master-record"><div class="v110-master-heading"><div><small>DOG RECORD</small><h4>${v110Escape(r?.dogName||card.dataset.directoryDogName||'Dog')}</h4><span>${v110Escape(r?.breed||'Breed not recorded')}</span></div><strong class="v110-master-id">Dog ID ${v110Escape(dogNumber||'Not assigned')}</strong></div><div class="v110-master-meta"><span class="${r?.persisted?'is-saved':'is-derived'}">${r?.persisted?'✓ Saved master profile':'↻ Derived from stay history'}</span><span>${Number(r?.stayCount||0)} recorded stay${Number(r?.stayCount||0)===1?'':'s'}</span><span>${fields} profile fields · ${Array.isArray(r?.photoGallery)?r.photoGallery.length:0} photos</span></div><section class="v110-master-care" aria-label="Safety alerts">${v110MasterRiskBadges(r?.riskFlags)}</section><div class="v110-master-fields"><div><small>OWNER</small><strong>${v110Escape(r?.ownerName||'Not recorded')}</strong></div><div><small>CONTACT</small><strong>${r?.phone?`<a href="tel:${v110Escape(r.phone)}">${v110Escape(r.phone)}</a>`:'Not recorded'}</strong></div></div>${noteHtml}<details class="v110-master-update" data-v110-update-dog-record${wasOpen?' open':''}><summary>Update dog record</summary><div class="v110-master-actions"><button type="button" class="v110-master-save" data-v110-save-master${savePending?' disabled':''}>${savePending?'⏳ Saving Master Profile…':'⭐ Sync This Stay to Master Profile'}</button><span>Save this stay’s details to the persistent dog record.</span></div></details><div class="v110-master-feedback" data-v110-master-feedback aria-live="polite"></div><p class="v110-master-freshness" role="status">${v110MasterFreshness(opt)}</p></div>`;const feedbackHost=h.querySelector('[data-v110-master-feedback]');if(oldFeedback&&feedbackHost)feedbackHost.replaceWith(oldFeedback);if(focusKind){const target=focusKind==='summary'?h.querySelector('[data-v110-update-dog-record] summary'):h.querySelector('[data-v110-save-master]');target?.focus({preventScroll:true});}}
async function v110LoadMasterProfile(card,opt={}){
  const dog=String(card?.dataset?.directoryDogName||card?.dataset?.dogName||''),dogId=String(card?.dataset?.directoryDogId||''),breed=String(card?.querySelector('.directory-primary-breed')?.textContent||card?.dataset?.v1088Breed||'').trim(),key=dogId?`id:${dogId}`:`${dog.toLowerCase()}|${breed.toLowerCase()}`;
  if(v110MasterCache[key]&&!opt.force){v110RenderMasterProfile(card,v110MasterCache[key],{cached:true,savedAt:v110MasterCacheSavedAt[key]});return;}
  const h=card.querySelector('[data-v110-master-host]'),identityParts=[card?.dataset?.directoryStayId,card?.dataset?.directoryDogId,card?.dataset?.directoryStayKey].map(value=>String(value||'').toLowerCase()),identity=identityParts.some(Boolean)?identityParts.join('::'):dog.toLowerCase(),isCurrent=()=>{const parts=[card?.dataset?.directoryStayId,card?.dataset?.directoryDogId,card?.dataset?.directoryStayKey].map(value=>String(value||'').toLowerCase());return (parts.some(Boolean)?parts.join('::'):String(card?.dataset?.directoryDogName||card?.dataset?.dogName||'').toLowerCase())===identity;},sameIdentity=h?.dataset?.v110MasterDisclosureIdentity===identity,hasRecord=sameIdentity&&h.querySelector('.v110-master-record');
  if(h){if(hasRecord){const status=h.querySelector('.v110-master-freshness');if(status)status.textContent='Refreshing dog record…';}else h.innerHTML='<div class="v110-panel-loading" role="status"><span class="v110-panel-spinner"></span><strong>Loading dog record…</strong></div>';}
  const showError=error=>{if(!h||!isCurrent())return;const message=v110Escape(error?.message||String(error)),renderedRecord=h.dataset?.v110MasterDisclosureIdentity===identity&&h.querySelector('.v110-master-record');if(renderedRecord){const freshness=h.querySelector('.v110-master-freshness');if(freshness)freshness.textContent=`Showing saved profile data; refresh failed. ${v110MasterSavedAge(v110MasterCacheSavedAt[key])}.`;let region=h.querySelector('[data-v110-master-load-feedback]');if(!region){region=document.createElement('div');region.dataset.v110MasterLoadFeedback='';region.className='v110-master-load-feedback';h.querySelector('.v110-master-record')?.appendChild(region);}region.innerHTML=`<strong>Dog record could not be refreshed.</strong><span>${message}</span><button type="button" data-v110-master-retry>Retry loading dog record</button>`;region.setAttribute('role','alert');}else h.innerHTML=`<div class="v110-panel-error" role="alert"><strong>Dog record could not be loaded.</strong><span>${message}</span><button type="button" data-v110-master-retry>Retry loading dog record</button></div>`;};
  try{const payload={action:'get_dog_master_profile',dogName:dog,...(dogId?{dogId}:{}),breed};const r=await queryAppsScriptSWR(payload,{cacheKey:'directory:master:'+key,maxStaleMs:6*60*60*1000,maxAttempts:2,timeoutMs:30000,onCached:(c,entry)=>{if(isCurrent()&&c?.record){v110MasterCache[key]=c.record;v110MasterCacheSavedAt[key]=entry?.savedAt;v110RenderMasterProfile(card,c.record,{cached:true,savedAt:entry?.savedAt});}}});if(!isCurrent())return;if(r?.data?.record){v110MasterCache[key]=r.data.record;const cachedFallback=!!r.offlineFallback;if(!cachedFallback)delete v110MasterCacheSavedAt[key];v110RenderMasterProfile(card,r.data.record,{offline:cachedFallback&&!r.error,cached:cachedFallback,savedAt:v110MasterCacheSavedAt[key],refreshFailed:!!r.error});}else if(r?.error)showError(r.error);}catch(e){if(isCurrent())showError(e);}
}
async function v110SaveMasterFromCard(card,b){
  const p=v110OperationalPayloadFromCard(card);p.action='save_dog_master_profile';p.notes=String(card.querySelector('[data-directory-edit-field="notes"]')?.dataset?.directoryCurrentValue||card.dataset.v1088Notes||'');
  const key=String(p.stayId||p.dogId||`${p.dogName}|${p.breed}`).toLowerCase(),host=card.querySelector('[data-v110-master-feedback]')||b.parentElement;
  if(v110ActiveMasterSaves.has(key))return;
  const original='⭐ Sync This Stay to Master Profile';let activePayload=p,activeButton=b;
  const save=async retry=>{
    if(!card?.isConnected)return;
    const current=v110OperationalPayloadFromCard(card);
    if(current.stayId!==activePayload.stayId||current.stayKey!==activePayload.stayKey||current.dogId!==activePayload.dogId||current.dogName!==activePayload.dogName){
      v110ShowActionFeedback(host,'The selected stay changed. Refresh Care and review the current booking before saving.');return;
    }
    if(v110ActiveMasterSaves.has(key))return;
    activeButton=card.querySelector('[data-v110-save-master]')||activeButton;if(!activeButton?.isConnected)return;
    v110ActiveMasterSaves.add(key);activeButton.disabled=true;activeButton.textContent='⏳ Saving Master Profile…';v110ShowActionFeedback(host,'Saving this stay to the dog record…');
    try{
      const r=await sendPayloadToAppsScript(activePayload);
      if(!r?.record||r.queued===true||r.success===false||r.error||(r.result&& !['ok','success','acknowledged'].includes(String(r.result).toLowerCase())))throw new Error('The server did not confirm the Master Profile save. Reload before continuing.');
      const k=activePayload.dogId?`id:${activePayload.dogId}`:`${activePayload.dogName.toLowerCase()}|${activePayload.breed.toLowerCase()}`;v110MasterCache[k]=r.record;delete v110MasterCacheSavedAt[k];
      const current=v110OperationalPayloadFromCard(card);
      if(current.stayId!==activePayload.stayId||current.stayKey!==activePayload.stayKey||current.dogId!==activePayload.dogId||current.dogName!==activePayload.dogName)return;
      v110RenderMasterProfile(card,r.record);
      const currentHost=card.querySelector('[data-v110-master-feedback]')||host;
      v110ClearActionFeedback(currentHost,'Master Profile saved.');
    }catch(e){
      const canRetry=v110ErrorCanRetry(e);v110ShowActionFeedback(host,v110ActionErrorMessage('Master Profile',e),canRetry?()=>save(true):null);
    }finally{v110ActiveMasterSaves.delete(key);const current=v110OperationalPayloadFromCard(card);if(current.stayId===activePayload.stayId&&current.stayKey===activePayload.stayKey&&current.dogId===activePayload.dogId&&current.dogName===activePayload.dogName){activeButton=card.querySelector('[data-v110-save-master]')||activeButton;if(activeButton?.isConnected){activeButton.disabled=false;activeButton.textContent=original;}}}
  };
  await save(false);
}

/* Media */
function v110PhotoUrl(p){
  const candidates=[p?.url,p?.previewUrl,p?.driveUrl].map(value=>String(value||'').trim()).filter(Boolean);
  const drivePage=candidates.find(value=>/drive\.google\.com\/(?:file\/d\/|open\?|uc\?)/i.test(value));
  if(drivePage){try{const parsed=new URL(drivePage),filePath=parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/),id=parsed.searchParams.get('id')||filePath?.[1]||'';if(id)return`https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1600`;}catch(_){}}
  return candidates.find(value=>!(/drive\.google\.com\/thumbnail/i.test(value)))||candidates[0]||'';
}
function v110PhotoThumbnailUrl(p){
  const source=String(p?.previewUrl||p?.url||p?.driveUrl||'').trim();
  try{
    const parsed=new URL(source,document.baseURI);
    if(parsed.hostname==='drive.google.com'||parsed.hostname.endsWith('.drive.google.com')){
      const filePath=parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      const id=parsed.searchParams.get('id')||filePath?.[1]||'';
      if(id)return`https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w480`;
    }
  }catch(_){}
  return source;
}
function v110PhotoGrid(photos,opt={}){
  photos=Array.isArray(photos)?photos:[];
  if(!photos.length)return`<div class="v110-media-empty">${v110Escape(opt.empty||'No photos yet.')}</div>`;
  return`<div class="v110-media-grid">${photos.map((p,i)=>{
    const original=v110PhotoUrl(p),thumbnail=v110PhotoThumbnailUrl(p),label=String(p?.label||`${opt.label||'Dog photo'} ${i+1}`);
    return original?`<article class="v110-media-photo"><div class="v110-media-image-wrap"><button type="button" class="v110-media-view" data-v110-view-photo="${v110Escape(original)}" aria-label="View ${v110Escape(label)}"><img src="${v110Escape(thumbnail)}" alt="${v110Escape(label)}" loading="lazy" decoding="async"></button><div class="v110-media-image-loading" role="status">Loading preview…</div><div class="v110-media-image-error" role="status" hidden><span data-v110-photo-error-message>Preview unavailable</span><button type="button" data-v110-photo-retry aria-label="Retry preview for ${v110Escape(label)}">Retry</button></div></div><div class="v110-media-photo-meta"><span title="${v110Escape(label)}">${v110Escape(label)}</span>${opt.deletable?`<button type="button" data-v110-delete-stay-photo="${v110Escape(p?.id||'')}" aria-label="Delete ${v110Escape(label)}" title="Delete stay photo">×</button>`:''}</div></article>`:'';
  }).join('')}</div>`;
}
function v110BindPhotoPreviewStates(host){
  host.querySelectorAll('.v110-media-view img').forEach(image=>{
    const wrap=image.closest('.v110-media-image-wrap'),error=wrap?.querySelector('.v110-media-image-error'),loading=wrap?.querySelector('.v110-media-image-loading');
    const showError=()=>{const button=error?.querySelector('[data-v110-photo-retry]'),message=error?.querySelector('[data-v110-photo-error-message]');if(message)message.textContent='Preview unavailable';if(loading)loading.hidden=true;if(error)error.hidden=false;if(button)button.disabled=false;};
    const showLoaded=()=>{if(error)error.hidden=true;if(loading)loading.hidden=true;};
    image.addEventListener('error',showError);
    image.addEventListener('load',showLoaded);
    if(image.complete){if(image.naturalWidth>0)showLoaded();else showError();}
  });
  host.querySelectorAll('[data-v110-photo-retry]').forEach(button=>button.addEventListener('click',()=>{
    const wrap=button.closest('.v110-media-image-wrap'),image=wrap?.querySelector('.v110-media-view img');if(!image)return;
    button.disabled=true;const message=button.closest('.v110-media-image-error')?.querySelector('[data-v110-photo-error-message]');if(message)message.textContent='Loading preview…';
    const error=button.closest('.v110-media-image-error'),loading=wrap.querySelector('.v110-media-image-loading');if(error)error.hidden=true;if(loading){loading.hidden=false;loading.textContent='Loading preview…';}
    try{const url=new URL(image.currentSrc||image.src,document.baseURI);url.searchParams.set('_waffleRetry',String(Date.now()));image.src=url.href;}catch(_){image.src=image.src;}
  }));
}
function v110RenderMedia(card,r){const h=card.querySelector('[data-v110-media-host]');if(!h)return;const identity=h.dataset.v110StayKey||'',priorIdentity=h.dataset.v110MediaExpandedIdentity||'',active=document.activeElement,activeToggle=active?.closest?.('[data-v110-media-toggle]'),directFocusKey=identity===priorIdentity&&activeToggle&&h.contains(activeToggle)?activeToggle.dataset.v110MediaToggle:'',pendingFocusKey=h.dataset.v110MediaPendingFocusIdentity===identity?h.dataset.v110MediaPendingFocusKey:'',focusKey=directFocusKey||pendingFocusKey;let savedState={};if(identity&&identity===priorIdentity){try{savedState=JSON.parse(h.dataset.v110MediaExpanded||'{}');}catch{savedState={};}}else if(identity){delete h.dataset.v110MediaExpanded;h.dataset.v110MediaExpandedIdentity=identity;}const hostId=h.dataset.v110MediaHostId||(h.dataset.v110MediaHostId=`v110-media-host-${v110RenderMedia.controlsSequence=(Number(v110RenderMedia.controlsSequence)||0)+1}`);const gallery=Array.isArray(r?.dogPhotoGallery)?[...r.dogPhotoGallery]:[];if(r?.dogPhoto&&!gallery.some(p=>String(p?.id||'')===String(r.dogPhoto?.id||'')))gallery.push(r.dogPhoto);const groups=[['profile','🐶 Profile Photos','Persistent identity photos',gallery,'No profile photos saved. Add one from the dog’s profile.','Profile photo',false],['stay','📸 Stay Photos','Photos from this boarding stay',Array.isArray(r?.stayPhotos)?r.stayPhotos:[],'No photos saved for this visit yet.','Stay photo',true],['belongings','🧳 Belongings Photos','Arrival belongings and item records',Array.isArray(r?.photos)?r.photos:[],'No belongings photos saved for this visit.','Belongings photo',false]].map(group=>[...group.slice(0,3),group[3].filter(photo=>v110PhotoUrl(photo)),...group.slice(4)]);h.innerHTML=`<div class="v110-media-heading"><div><h4>Photos</h4><p>Profile photos follow the dog; stay and belongings photos belong to this visit.</p></div><button type="button" class="v110-add-stay-photo" data-v110-add-stay-photo>＋ Add Stay Photos</button></div>${groups.map(([key,title,desc,photos,empty,label,deletable])=>{const expanded=Object.prototype.hasOwnProperty.call(savedState,key)?savedState[key]:false,contentId=`${hostId}-${key}-content`;return `<section class="v110-media-section"><button type="button" class="v110-media-section-title" data-v110-media-toggle="${key}" aria-controls="${contentId}" aria-expanded="${expanded?'true':'false'}"><span><strong>${title}</strong><span class="v110-media-count">${photos.length}</span><small>${desc}</small></span><span class="v110-media-chevron" aria-hidden="true">⌄</span></button><div class="v110-media-group-content" id="${contentId}"${expanded?'':' hidden'}>${v110PhotoGrid(photos,{empty,label,deletable})}</div></section>`}).join('')}`;h.dataset.v110MediaExpandedIdentity=identity;h.dataset.v110RenderedMediaIdentity=identity;delete h.dataset.v110MediaPendingFocusKey;delete h.dataset.v110MediaPendingFocusIdentity;v110RememberMediaDisclosures(h);v110BindPhotoPreviewStates(h);const replacement=focusKey&&h.querySelector(`[data-v110-media-toggle="${focusKey}"]`);if(replacement&&replacement.getClientRects().length&&!h.closest('[hidden]')&&(document.activeElement===document.body||document.activeElement===document.documentElement||h.contains(document.activeElement)))replacement.focus({preventScroll:true});}
function v110RememberMediaDisclosures(host){if(!host)return;host.dataset.v110MediaExpandedIdentity=host.dataset.v110StayKey||host.dataset.v110MediaExpandedIdentity||'';host.dataset.v110MediaExpanded=JSON.stringify(Object.fromEntries([...host.querySelectorAll('[data-v110-media-toggle]')].map(button=>[button.dataset.v110MediaToggle,button.getAttribute('aria-expanded')==='true'])));}
async function v110LoadMedia(card,opt={}){
  const stayKey=String(card?.dataset?.directoryStayKey||'');
  if(!stayKey)return;
  const h=card.querySelector('[data-v110-media-host]');
  if(!h)return;
  const identityKey=`${String(card.dataset.directoryStayId||'').toLowerCase()}::${String(card.dataset.directoryDogId||'').toLowerCase()}::${stayKey}`;
  const active=document.activeElement,focusedToggle=active?.closest?.('[data-v110-media-toggle]');
  if(focusedToggle&&h.contains(focusedToggle)&&h.dataset.v110MediaExpandedIdentity===identityKey){h.dataset.v110MediaPendingFocusKey=focusedToggle.dataset.v110MediaToggle;h.dataset.v110MediaPendingFocusIdentity=identityKey;}
  else if(h.dataset.v110MediaPendingFocusIdentity!==identityKey){delete h.dataset.v110MediaPendingFocusKey;delete h.dataset.v110MediaPendingFocusIdentity;}
  if(h.dataset.v110MediaExpandedIdentity===identityKey)v110RememberMediaDisclosures(h);
  else{delete h.dataset.v110MediaExpanded;h.dataset.v110MediaExpandedIdentity=identityKey;}
  const requestId=String((Number(h.dataset.v110RequestId)||0)+1);
  h.dataset.v110RequestId=requestId;
  h.dataset.v110StayKey=identityKey;
  if(opt.force)h.querySelector?.('.v110-media-refresh-error')?.remove();
  const isCurrent=()=>h.dataset.v110RequestId===requestId&&h.dataset.v110StayKey===identityKey&&`${String(card.dataset.directoryStayId||'').toLowerCase()}::${String(card.dataset.directoryDogId||'').toLowerCase()}::${String(card.dataset.directoryStayKey||'')}`===identityKey;
  const renderRecord=record=>{
    if(!isCurrent()||!record)return;
    const previous=v110MediaCache[identityKey];
    let unchanged=false;
    if(previous){try{unchanged=JSON.stringify(previous)===JSON.stringify(record);}catch(_){unchanged=previous===record;}}
    v110MediaCache[identityKey]=record;
    if(!unchanged||h.dataset.v110RenderedMediaIdentity!==identityKey)v110RenderMedia(card,record);
    h.querySelector?.('.v110-media-refresh-error')?.remove();
  };
  const cached=v110MediaCache[identityKey];
  if(cached&&h.dataset.v110RenderedMediaIdentity!==identityKey)v110RenderMedia(card,cached);
  else if(!cached)h.innerHTML='<div class="v110-panel-loading" role="status"><span class="v110-panel-spinner"></span><strong>Loading photos…</strong></div>';
  try{
    const api=window.WAFFLE_CARE_BELONGINGS_READS;
    if(!api?.read)throw new Error('Shared belongings reader is unavailable.');
    const result=await api.read(card,{force:!!opt.force,onFresh:response=>renderRecord(response?.record)});
    if(!isCurrent())return;
    const record=result?.data?.record;
    if(record)renderRecord(record);
    else if(result?.superseded)return;
  }catch(e){
    if(!isCurrent())return;
    const currentRecord=v110MediaCache[identityKey],hasRenderedGallery=!!currentRecord&&h.dataset.v110RenderedMediaIdentity===identityKey;
    if(hasRenderedGallery){
      if(!h.querySelector?.('.v110-media-refresh-error'))h.insertAdjacentHTML?.('beforeend',`<div class="v110-media-refresh-error" role="alert">Saved photos are shown; refresh failed. ${v110Escape(e?.message||String(e))} <button type="button" data-v110-media-retry>Retry loading photos</button></div>`);
    }else h.innerHTML=`<div class="v110-panel-error" role="alert"><strong>Photos could not be loaded.</strong><span>${v110Escape(e?.message||String(e))}</span><button type="button" data-v110-media-retry>Retry loading photos</button>`;
  }
}
function v110EnsurePhotoViewer(){let v=document.getElementById('v110PhotoViewer');if(v)return v;v=document.createElement('div');v.id='v110PhotoViewer';v.className='v110-photo-viewer';v.hidden=true;v.setAttribute('role','dialog');v.setAttribute('aria-modal','true');v.innerHTML='<div class="v110-photo-viewer-panel"><button type="button" class="v110-photo-viewer-close" aria-label="Close photo">×</button><img alt=""><p class="v110-photo-viewer-caption" id="v110PhotoViewerCaption"></p><p class="v110-photo-viewer-loading" role="status">Loading photo…</p><p class="v110-photo-viewer-error" role="status" hidden>Photo unavailable. <button type="button" data-v110-photo-viewer-retry>Retry</button></p></div>';document.body.appendChild(v);v._v110Open=false;v._v110Generation=0;v._v110Attempt=0;v.addEventListener('click',e=>{if(e.target===v)v110ClosePhotoViewer(v);});v.querySelector('.v110-photo-viewer-close').addEventListener('click',()=>v110ClosePhotoViewer(v));v.querySelector('[data-v110-photo-viewer-retry]').addEventListener('click',()=>{if(!v._v110Open)return;v110SetPhotoViewerImage(v,v._v110Url,true);});v.addEventListener('keydown',e=>{if(!v._v110Open)return;if(e.key==='Escape'){e.preventDefault();v110ClosePhotoViewer(v);return;}if(e.key==='Tab'){const items=[...v.querySelectorAll('button:not([disabled])')].filter(item=>item.getClientRects().length&&getComputedStyle(item).visibility!=='hidden');if(!items.length){e.preventDefault();return;}const first=items[0],last=items[items.length-1];if(e.shiftKey&&(document.activeElement===first||!v.contains(document.activeElement))){e.preventDefault();last.focus();}else if(!e.shiftKey&&(document.activeElement===last||!v.contains(document.activeElement))){e.preventDefault();first.focus();}}});return v;}

const v110ActiveOperationalActions=new Set();
async function v110RunOperationalAction(card,button,payload,status){
  const lock=String(payload.stayId||`${payload.stayKey}|${payload.dogId}|${payload.dogName}`).trim().toLowerCase();
  const label=status==='checked_in'?'Check-in':'Check-out';
  const original=status==='checked_in'?'🛬 Check-in':'👋 Check-out';
  const originalStayId=payload.stayId;
  const sameTarget=()=>{
    if(!card?.isConnected)return false;
    const current=v110OperationalPayloadFromCard(card);
    const expectedStayId=String(originalStayId||'').trim()||String(payload.stayId||'').trim();
    return current.stayId===expectedStayId&&current.stayKey===payload.stayKey&&current.dogId===payload.dogId&&current.dogName===payload.dogName&&current.startDate===payload.startDate&&current.endDate===payload.endDate;
  };
  let activeButton=button;
  const attempt=async()=>{
    if(!sameTarget())return;
    if(v110ActiveOperationalActions.has(lock))return;
    activeButton=card.querySelector(status==='checked_in'?'[data-v110-checkin]':'[data-v110-checkout]')||activeButton;
    if(!activeButton?.isConnected){v110ShowActionFeedback(card,`${label} is no longer available for this stay. Refresh Care and review its current status.`);return;}
    v110ActiveOperationalActions.add(lock);activeButton.disabled=true;activeButton.textContent=status==='checked_in'?'⏳ Checking in…':'⏳ Checking out…';
    try{
      await v110SaveOperationalStatus(payload,status,card,()=>{if(activeButton.isConnected)activeButton.textContent='Confirming…';});
      if(!sameTarget())return;
      if(status==='checked_out'&&typeof v1086MoveCheckedOutStayToPast==='function')v1086MoveCheckedOutStayToPast(card,payload);
      else v110EnsureCareOperationBar(card);
      const current=card.querySelector('[data-v110-operation-bar]')||card;
      v110ClearActionFeedback(current,`${payload.dogName} ${status==='checked_in'?'checked in':'checked out'} successfully.`);
      showWaffleForegroundPush({title:status==='checked_in'?`🏡 ${payload.dogName} checked in`:`👋 ${payload.dogName} checked out`,body:status==='checked_in'?'Operational stay tracking is now active.':'The stay has moved to Past.'});
    }catch(error){
      if(!sameTarget())return;
      const current=card.querySelector('[data-v110-operation-bar]')||card;
      v110ShowActionFeedback(current,v110ActionErrorMessage(label,error),v110ErrorCanRetry(error)?attempt:null);
    }finally{v110ActiveOperationalActions.delete(lock);activeButton=card.querySelector(status==='checked_in'?'[data-v110-checkin]':'[data-v110-checkout]')||activeButton;if(activeButton.isConnected){activeButton.disabled=false;activeButton.textContent=original;}}
  };
  await attempt();
}
function v110SetPhotoViewerImage(v,url,retry=false){
  clearTimeout(v._v110ImageTimer);
  const generation=++v._v110Generation,old=v.querySelector('img'),img=document.createElement('img');
  const loading=v.querySelector('.v110-photo-viewer-loading'),error=v.querySelector('.v110-photo-viewer-error');
  let settled=false;
  const finish=success=>{
    if(settled||!v._v110Open||generation!==v._v110Generation)return;
    settled=true;clearTimeout(v._v110ImageTimer);
    loading.hidden=true;error.hidden=success;
  };
  img.alt=old.alt;img.dataset.v110Generation=String(generation);
  img.addEventListener('load',()=>finish(true));img.addEventListener('error',()=>finish(false));
  old.replaceWith(img);loading.hidden=false;error.hidden=true;
  if(retry)v.querySelector('.v110-photo-viewer-close').focus({preventScroll:true});
  v._v110Attempt=retry?v._v110Attempt+1:0;
  let requestUrl=String(url);
  if(retry){try{const parsed=new URL(requestUrl,document.baseURI);parsed.searchParams.set('_waffleRetry',String(v._v110Attempt));requestUrl=parsed.href;}catch(_){}}
  v._v110ImageTimer=setTimeout(()=>{if(v._v110Open&&generation===v._v110Generation){finish(false);img.removeAttribute('src');}},15000);
  img.src=requestUrl;
}
function v110ClosePhotoViewer(v=document.getElementById('v110PhotoViewer')){if(!v||!v._v110Open)return;v._v110Open=false;v._v110Generation++;clearTimeout(v._v110ImageTimer);v.hidden=true;const img=v.querySelector('img');img.removeAttribute('src');const lock=v._v110ScrollLock;if(lock){document.documentElement.style.setProperty('overflow',lock.html.value,lock.html.priority);document.body.style.setProperty('overflow',lock.body.value,lock.body.priority);window.scrollTo(lock.x,lock.y);v._v110ScrollLock=null;}const trigger=v._v110Trigger;v._v110Trigger=null;if(trigger?.isConnected){trigger.focus({preventScroll:true});if(lock)window.scrollTo(lock.x,lock.y);}}
function v110OpenPhotoViewer(url,trigger,label){if(!url)return;const v=v110EnsurePhotoViewer(),caption=v.querySelector('.v110-photo-viewer-caption');if(v._v110Open){if(trigger?.isConnected)v._v110Trigger=trigger;}else{v._v110Trigger=trigger||document.activeElement;v._v110ScrollLock={html:{value:document.documentElement.style.getPropertyValue('overflow'),priority:document.documentElement.style.getPropertyPriority('overflow')},body:{value:document.body.style.getPropertyValue('overflow'),priority:document.body.style.getPropertyPriority('overflow')},x:window.scrollX,y:window.scrollY};document.documentElement.style.setProperty('overflow','hidden');document.body.style.setProperty('overflow','hidden');}v._v110Open=true;v._v110Url=String(url);const text=String(label||trigger?.querySelector('img')?.alt||trigger?.getAttribute('aria-label')?.replace(/^View\s+/,'')||'Dog photo');caption.textContent=text;v.setAttribute('aria-labelledby','v110PhotoViewerCaption');v.querySelector('img').alt=text;v.hidden=false;v.querySelector('.v110-photo-viewer-close').focus();v110SetPhotoViewerImage(v,String(url));}

function v110OpenCustomPanel(card,name){if(!card)return;card.querySelectorAll('.directory-main-profile-tab').forEach(b=>{const a=b.dataset.v110Tab===name;b.classList.toggle('is-active',a);b.setAttribute('aria-selected',a?'true':'false');});card.querySelectorAll('.directory-main-profile-panel').forEach(p=>{const a=p.dataset.v110Panel===name;p.hidden=!a;p.classList.toggle('is-active',a);});if(name==='master')v110LoadMasterProfile(card);if(name==='media')v110LoadMedia(card);}
function v110EnhanceCareCard(card){if(!card)return;v110EnsureTab(card,'master','⭐','Master');v110EnsureTab(card,'media','📸','Media');v110EnsureCareOperationBar(card);}
let v110CareEnhanceQueued=false;

function v110EnhanceAllCareCards(){
  if(WAFFLE_PAGE!=='directory')return;
  v110CollectCareCheckoutEvidence();
  document
    .querySelectorAll('.directory-card[data-directory-stay-key]')
    .forEach(v110EnhanceCareCard);
}

function v110ScheduleCareEnhancement(){
  if(WAFFLE_PAGE!=='directory'||v110CareEnhanceQueued)return;
  v110CareEnhanceQueued=true;

  const run=()=>{
    v110CareEnhanceQueued=false;
    v110EnhanceAllCareCards();
  };

  if(typeof requestAnimationFrame==='function'){
    requestAnimationFrame(run);
  }else{
    setTimeout(run,0);
  }
}

applyGuestDirectoryResponse=function(response,options={}){
  if(Array.isArray(response?.operations))v110MergeOperationRead(response.operations);
  const r=v110BaseApplyDirectoryResponse(response,options);
  setTimeout(v110ScheduleCareEnhancement,20);
  return r;
};

document.addEventListener('click',async e=>{
  /*
   * V11.0.3 mobile/profile-tab fix:
   * The original Profile/Belongings tab controller only knows about
   * data-directory-main-panel, while V11 Master/Media use data-v110-panel.
   * When returning from Master/Media to a built-in tab, the custom panel could
   * remain visible underneath the built-in panel. On narrow screens that
   * produced stacked/wide content and severe horizontal overflow.
   */
  const builtInTab=e.target.closest('[data-directory-main-tab]');
  if(builtInTab){
    const card=builtInTab.closest('.directory-card');
    if(card){
      card.querySelectorAll('[data-v110-panel]').forEach(panel=>{
        panel.hidden=true;
        panel.classList.remove('is-active');
      });
      card.querySelectorAll('[data-v110-tab]').forEach(button=>{
        button.classList.remove('is-active');
        button.setAttribute('aria-selected','false');
      });
    }
    /* Do not preventDefault: the existing Care handler now switches the
       requested Profile/Belongings panel normally. */
  }

  const dep=e.target.closest('[data-v10-jump="departures"]');if(dep&&WAFFLE_PAGE==='calendar'){e.preventDefault();e.stopPropagation();await v110OpenLeavingModal();return;}
  const tab=e.target.closest('[data-v110-tab]');if(tab){e.preventDefault();e.stopPropagation();v110OpenCustomPanel(tab.closest('.directory-card'),tab.dataset.v110Tab);return;}
  const ci=e.target.closest('[data-v110-checkin]');if(ci){const card=ci.closest('.directory-card'),p=v110OperationalPayloadFromCard(card);await v110RunOperationalAction(card,ci,p,'checked_in');return;}
  const checkout = e.target.closest('[data-v110-checkout]');
  if (checkout) {
    const review = window.WAFFLE_EARLY_CHECKOUT_V11217?.reviewDeparture;
    if (checkout.closest('.is-profile-active')) {
      if (review) await review(e, checkout);
      else v110ShowActionFeedback(checkout.closest('.directory-card'), 'Departure review is unavailable. Refresh the pet profile before checking out.');
      return;
    }
    const card = checkout.closest('.directory-card'), payload = v110OperationalPayloadFromCard(card);
    if (confirm(`Check-out ${payload.dogName}?`)) await v110RunOperationalAction(card,checkout,payload,'checked_out');
    return;
  }
  const sm=e.target.closest('[data-v110-save-master]');if(sm){await v110SaveMasterFromCard(sm.closest('.directory-card'),sm);return;}
  const retryMaster=e.target.closest('[data-v110-master-retry]');if(retryMaster){v110LoadMasterProfile(retryMaster.closest('.directory-card'),{force:true});return;}
  const mediaToggle=e.target.closest('[data-v110-media-toggle]');if(mediaToggle){const host=mediaToggle.closest('[data-v110-media-host]');if(host?.dataset.v110FallbackRequestId)return;const expanded=mediaToggle.getAttribute('aria-expanded')==='true',content=mediaToggle.closest('.v110-media-section')?.querySelector('.v110-media-group-content');mediaToggle.setAttribute('aria-expanded',expanded?'false':'true');if(content)content.hidden=expanded;v110RememberMediaDisclosures(host);return;}
  const retryMedia=e.target.closest('[data-v110-media-retry]');if(retryMedia){v110LoadMedia(retryMedia.closest('.directory-card'),{force:true});return;}
  const add=e.target.closest('[data-v110-add-stay-photo]');if(add){const card=add.closest('.directory-card');if(card)openHostedBelongingsPhotoUploader(card,'library','stayPhoto');return;}
  const view=e.target.closest('[data-v110-view-photo]');if(view){v110OpenPhotoViewer(view.dataset.v110ViewPhoto,view,view.querySelector("img")?.alt);return;}
  const del=e.target.closest('[data-v110-delete-stay-photo]');if(del){const card=del.closest('.directory-card'),stayKey=card?.dataset?.directoryStayKey||'',photoId=del.dataset.v110DeleteStayPhoto;if(!confirm('Delete this stay photo?'))return;del.disabled=true;try{await sendPayloadToAppsScript({action:'delete_stay_photo',stayKey,photoId});window.WAFFLE_CARE_BELONGINGS_READS?.invalidate(card);await v110LoadMedia(card,{force:true});}catch(err){alert('Stay photo could not be deleted.\n\n'+(err?.message||String(err)));del.disabled=false;}return;}
},true);

window.addEventListener('message',e=>{const d=e?.data;if(d?.type!=='waffleBelongingsPhotoSaved'||d?.photoType!=='stayPhoto')return;const key=String(d.stayKey||'');setTimeout(()=>{const card=Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).find(x=>String(x.dataset.directoryStayKey||'')===key);if(card){window.WAFFLE_CARE_BELONGINGS_READS?.invalidate(card);v110LoadMedia(card,{force:true});}},900);});

document.addEventListener('DOMContentLoaded',()=>{
  v110EnsureLeavingModal();v110EnsurePhotoViewer();
  if(WAFFLE_PAGE==='calendar'){void v110LoadOperations();setInterval(()=>v110LoadOperations(),60000);}
  if(WAFFLE_PAGE==='directory'){
    setTimeout(v110ScheduleCareEnhancement,250);
    setTimeout(()=>v110LoadOperations({noRender:true}),500);

    ['directory-grid','past-directory-grid']
      .map(id=>document.getElementById(id))
      .filter(Boolean)
      .forEach(host=>
        new MutationObserver(mutations=>{
          /*
           * Coalesce a burst of card/profile DOM mutations into one pass.
           * Combined with the operation-bar render signature above, V11
           * enhancements can no longer recursively trigger themselves.
           */
          if(mutations.some(m=>m.type==='childList')){
            v110ScheduleCareEnhancement();
          }
        }).observe(host,{childList:true,subtree:true})
      );
  }
});
