/* Lazy shared availability and handovers; no request is made for unopened settings. */
(() => {
  'use strict';
  const $ = s => document.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const idFor = card => ({stayId:card.dataset.directoryStayId || '',dogId:card.dataset.directoryDogId || '',stayKey:card.dataset.directoryStayKey || ''});
  const key = id => JSON.stringify([id.stayId,id.dogId,id.stayKey]);
  let todayHandoversDate = '', todayHandovers = null, todayHandoversRequestedFor = '';
  const current = (card,id) => card.isConnected && card.classList.contains('is-profile-active') && key(idFor(card))===key(id);
  async function read(payload) {if(navigator.onLine===false)throw Error('You are offline. Reconnect and retry.');const r=await window.queryAppsScript(payload,{maxAttempts:1,timeoutMs:25000});if(r?.result!=='success')throw Error(r?.error || 'Planning service unavailable. Retry once connected.');return r;}
  async function write(payload) {if(navigator.onLine===false)throw Error('You are offline. Nothing was saved.');const r=await window.sendPayloadToAppsScript(payload);if(r?.result!=='success' || r.queued)throw Error(r?.error || 'Save was not confirmed. Reload to check before retrying.');return r;}
  const css=document.createElement('style');css.textContent=`
  .sitter-handover-hint {display:block; margin-block:4px; font-size:.82rem; line-height:1.4; font-weight:500; text-transform:none; color:var(--v10-text,currentColor); overflow-wrap:anywhere}
  .sitter-handover-hint[hidden]{display:none}
  .sitter-planning{color:var(--wh-text,#172033);font-size:14px;line-height:1.5;box-sizing:border-box}.sitter-planning *{box-sizing:border-box}.sitter-planning button,.sitter-planning input{font:inherit;color:inherit}.sitter-planning button{min-height:44px;padding:9px 12px;border:1px solid var(--wh-border,#d6deeb);border-radius:10px;background:var(--wh-surface-soft,#f5f3ff);cursor:pointer}.sitter-planning button:focus-visible,.sitter-planning input:focus-visible{outline:3px solid var(--wh75-accent,#7c3aed);outline-offset:2px}.sitter-planning button:disabled{opacity:.6;cursor:wait}.sitter-planning label{display:grid;gap:5px;min-width:0;font-weight:700}.sitter-planning input{width:100%;min-width:0;min-height:44px;padding:8px;border:1px solid var(--wh-border,#d6deeb);border-radius:9px;background:var(--wh-surface,#fff)}.sitter-planning-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.sitter-planning-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}.sitter-planning [role=status]{margin:8px 0;overflow-wrap:anywhere}.sitter-planning h3{margin:0 0 8px;font-size:18px}.sitter-planning h4{margin:16px 0 8px}.sitter-planning p{margin:6px 0 12px}.sitter-planning-block{display:grid;grid-template-columns:1fr 1fr auto;gap:8px;align-items:end;margin-bottom:10px}.sitter-planning-dialog{width:min(560px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;border:1px solid var(--wh-border,#d6deeb);border-radius:16px;padding:20px;background:var(--wh-surface,#fff);color:var(--wh-text,#172033);z-index:2147483000}.sitter-planning-dialog::backdrop{background:#0f172a99}.sitter-planning-head{display:flex;justify-content:space-between;gap:12px;align-items:start}.sitter-compose{margin:12px 0}.sitter-photo-preview{display:flex;gap:8px;flex-wrap:wrap}.sitter-photo-preview img{width:64px;height:64px;object-fit:cover;border-radius:10px}.sitter-planning [hidden]{display:none!important}@media(max-width:520px){.sitter-planning-block{grid-template-columns:1fr 1fr}.sitter-planning-block button{grid-column:1/-1}.sitter-planning-dialog{padding:14px}}
  .sitter-handover { margin: 8px 0 12px; }
  .sitter-handover > form { max-width: 340px; margin-inline: auto; }
  .sitter-handover .sitter-planning-grid { gap: 8px; }
  .sitter-handover .sitter-planning-grid:has(> [hidden]) { grid-template-columns: minmax(0, 1fr); max-width: 166px; margin-inline: auto; }
  .sitter-handover label { gap: 3px; font-size: 11px; font-weight: 800; letter-spacing: .02em; text-transform: uppercase; }
  .sitter-handover input { font-size: 14px; font-weight: 700; }
  .sitter-handover .sitter-planning-actions { display: grid; justify-items: center; margin-top: 6px; }
  .sitter-handover [role=status] { margin: 0; font-size: 13px; text-align: center; }
  .sitter-handover [role=status]:empty { display: none; }
  .sitter-planning .sitter-touch-time { display:none; }
  @media (pointer:coarse) {
    .sitter-time-field input { display:none; }
    .sitter-planning .sitter-touch-time { display:block; width:100%; margin-top:3px; text-align:start; }
  }
  .sitter-time-dialog { width:min(360px,calc(100vw - 24px)); }
  .sitter-time-dialog .sitter-time-options { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; }
  .sitter-time-dialog select {
    width:100%; min-width:0; min-height:44px; padding:6px;
    border:1px solid var(--wh-border,#d6deeb); border-radius:9px;
    background:var(--wh-surface-soft,#f5f3ff); color:inherit; font:inherit;
  }
  .sitter-time-dialog .sitter-planning-actions { justify-content:flex-end; }
  .sitter-time-dialog .sitter-planning-actions button { flex:1 1 auto; }
  :is(.sitter-handover, .sitter-time-dialog) button[type=submit] {
    border-color:var(--wh75-accent,#7562db); background:var(--wh75-accent-soft,#ede9fe);
    color:var(--wh75-accent-ink,#4338ca); font-weight:750;
  }
  `;document.head.append(css);
  let dialog, returnFocus, busy=false;
  function blockRow(start='',end='') {const row=document.createElement('div');row.className='sitter-planning-block';row.innerHTML=`<label>From<input type="date" data-sitter-block-start required value="${esc(start)}"></label><label>Through<input type="date" data-sitter-block-end required value="${esc(end)}"></label><button type="button" aria-label="Remove time-off period">Remove</button>`;row.querySelector('button').onclick=()=>row.remove();return row;}
  async function loadRules() {
    const status=dialog.querySelector('[data-sitter-rules-status]'), form=dialog.querySelector('form');form.querySelector('button[type=submit]').disabled=true;status.textContent='Loading shared availability…';
    try {const {rules}=await read({action:'get_sitter_planning'});dialog.dataset.revision=rules.revision;$('#sitterMaxDogs').value=rules.maxDogs ?? '';for(const name of ['arrivalFrom','arrivalTo','pickupFrom','pickupTo'])form.elements[name].value=rules[name] || '';const host=dialog.querySelector('[data-sitter-blocks]');host.replaceChildren(...rules.blocked.map(b=>blockRow(b.start,b.end)));status.textContent='Applies to new confirmations and date changes. Existing stays are kept.';form.querySelector('button[type=submit]').disabled=false;}catch(e){status.textContent=e.message;}
  }
  function openSettings() {
    returnFocus=document.activeElement;
    if(!dialog){dialog=document.createElement('dialog');dialog.id='sitterPlanningDialog';dialog.className='sitter-planning sitter-planning-dialog';dialog.setAttribute('aria-labelledby','sitterPlanningTitle');dialog.innerHTML=`<div class="sitter-planning-head"><h3 id="sitterPlanningTitle">Availability & handovers</h3><button type="button" data-sitter-close aria-label="Close availability">Close</button></div><form data-sitter-rules-form><label>Maximum dogs at once<input id="sitterMaxDogs" type="number" min="1" max="100" step="1" placeholder="No limit"></label><p>Includes arrival and departure days. Leave blank to keep capacity advisory.</p><h4>Time off</h4><p>New confirmed stays cannot overlap these dates.</p><div data-sitter-blocks></div><button type="button" data-sitter-add-block>Add time off</button><h4>Usual handover windows</h4><p>Optional, local sitter time. Leave each pair blank for flexible times.</p><div class="sitter-planning-grid">${[['arrivalFrom','Drop-off from'],['arrivalTo','Drop-off until'],['pickupFrom','Pickup from'],['pickupTo','Pickup until']].map(([n,l])=>`<label>${l}<input type="time" name="${n}"></label>`).join('')}</div><div class="sitter-planning-actions"><button type="submit" disabled>Save availability</button><button type="button" data-sitter-reload>Reload shared settings</button></div><p role="status" data-sitter-rules-status></p></form>`;document.body.append(dialog);
      dialog.querySelector('[data-sitter-add-block]').onclick=()=>{const host=dialog.querySelector('[data-sitter-blocks]');if(host.children.length<30){const row=blockRow();host.append(row);row.querySelector('input').focus();}};
      dialog.querySelector('[data-sitter-close]').onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>returnFocus?.isConnected && returnFocus.focus());dialog.querySelector('[data-sitter-reload]').onclick=()=>loadRules();
      dialog.querySelector('form').onsubmit=async e=>{e.preventDefault();if(busy)return;const form=e.currentTarget,status=dialog.querySelector('[data-sitter-rules-status]'),rules={maxDogs:$('#sitterMaxDogs').value,blocked:[...dialog.querySelectorAll('.sitter-planning-block')].map(row=>({start:row.querySelector('[data-sitter-block-start]').value,end:row.querySelector('[data-sitter-block-end]').value}))};for(const name of ['arrivalFrom','arrivalTo','pickupFrom','pickupTo'])rules[name]=form.elements[name].value;busy=true;form.querySelectorAll('button,input').forEach(n=>n.disabled=true);status.textContent='Saving…';try{const r=await write({action:'save_sitter_planning',expectedRevision:dialog.dataset.revision,rules});dialog.dataset.revision=r.rules.revision;status.textContent='Availability saved for all devices.';}catch(e){status.textContent=e.message;}finally{busy=false;form.querySelectorAll('button,input').forEach(n=>n.disabled=false);}};
    }
    if(!dialog.open){dialog.showModal();void loadRules();}
  }
  const handoverSections = new WeakMap();
  let openHandoverSections = new Set();

  const handoverDays = new Map();
  const warningFor = new WeakMap();
  function handoversOn(date) {
    const cached = handoverDays.get(date);
    if (cached && Date.now() < cached.expires) return cached.request;
    const request = read({action:'get_sitter_day_handovers',date}).then(result => {
      if (result.date !== date || !Array.isArray(result.entries)) throw Error('Unexpected handover date');
      return result.entries;
    }).catch(error => {
      if (handoverDays.get(date)?.request === request) handoverDays.delete(date);
      throw error;
    });
    handoverDays.set(date, {request,expires:Date.now()+30000});
    return request;
  }
  function nearbyHandovers(input, getDate, stayId = '') {
    let hint = warningFor.get(input);
    if (!hint) {
      hint = document.createElement('small');
      hint.className = 'sitter-handover-hint';
      hint.setAttribute('aria-live','polite');
      hint.hidden = true;
      const actions = input.closest('[data-sitter-handover]')?.querySelector('.sitter-planning-actions');
      if (actions) actions.after(hint);
      else (input.closest('.sitter-time-field') || input.closest('label')).append(hint);
      warningFor.set(input,hint);
    }
    const date = getDate(), time = input.value;
    const draft = [date,time,stayId].join('|');
    if (hint.draft === draft) return;
    hint.draft = draft;
    const sequence = (hint.sequence || 0) + 1;
    hint.sequence = sequence;
    hint.hidden = true;
    hint.textContent = '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return;
    const minutes = value => Number(value.slice(0,2))*60 + Number(value.slice(3,5));
    const proposed = minutes(time), offsets = [0];
    if (proposed <= 14) offsets.push(-1);
    if (proposed >= 1425) offsets.push(1);
    const midnight = Date.parse(date+'T00:00:00Z');
    if (!Number.isFinite(midnight)) return;
    const current = () => input.isConnected && hint.sequence === sequence && input.value === time && getDate() === date;
    Promise.all(offsets.map(async offset => {
      const day = new Date(midnight + offset*86400000).toISOString().slice(0,10);
      return (await handoversOn(day)).filter(row => row.stayId && row.stayId !== stayId && /^\d{2}:\d{2}$/.test(row.time))
        .map(row => ({row,offset,distance:Math.abs(minutes(row.time)+offset*1440-proposed)}))
        .filter(match => match.distance <= 15);
    })).then(days => {
      if (!current()) return;
      const matches = days.flat().sort((a,b) => a.distance-b.distance);
      if (!matches.length) return;
      const {row,offset} = matches[0];
      const when = offset < 0 ? ' the previous day' : offset > 0 ? ' the next day' : '';
      hint.textContent = 'Nearby handover · ' + row.dogName + ' · ' + (row.type === 'Pickup' ? 'Pick-up' : 'Drop-off') + ' ' + row.time + when +
        (matches.length > 1 ? ' (+' + (matches.length-1) + ' more)' : '') + '. You can keep this time.';
      hint.hidden = false;
    }).catch(() => {
      if (current()) { hint.textContent = 'Nearby handovers could not be checked. You can still save.'; hint.hidden = false; }
    });
  }
  function watchHandoverTime(input, date, stayId) {
    const check = () => nearbyHandovers(input,date,stayId);
    input.addEventListener('input',check);
    input.addEventListener('change',check);
  }
  function checkBookingHandover(event) {
    const dropoff = ['p4Start','p4DropoffTime'].includes(event.target.id);
    if (!dropoff && !['p4End','p4PickupTime'].includes(event.target.id)) return;
    const input = $(dropoff ? '#p4DropoffTime' : '#p4PickupTime');
    if (input && (input.value || warningFor.has(input))) nearbyHandovers(input, () => $(dropoff ? '#p4Start' : '#p4End')?.value || '');
  }
  document.addEventListener('input',checkBookingHandover);
  document.addEventListener('change',checkBookingHandover);

  function bindTouchTime(input, label, isCurrent) {
    const field = document.createElement('div');
    field.className = 'sitter-time-field';
    const nativeLabel = input.closest('label');
    nativeLabel.before(field);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sitter-touch-time';
    button.setAttribute('aria-haspopup','dialog');
    field.append(nativeLabel,button);

    function sync() {
      const [hours,minutes] = input.value.split(':');
      const time = hours ? `${Number(hours) % 12 || 12}:${minutes} ${Number(hours) < 12 ? 'AM' : 'PM'}` : 'Set time';
      button.disabled = input.disabled;
      button.textContent = time;
      button.setAttribute('aria-label', `${label}: ${time}`);
    }
    button.onclick = () => {
      if (input.disabled || !isCurrent()) return;
      const picker = document.createElement('dialog');
      picker.className = 'sitter-planning sitter-planning-dialog sitter-time-dialog';
      picker.setAttribute('aria-label', label);
      picker.innerHTML = `<h3>${esc(label)}</h3><form>
        <div class="sitter-time-options care-stay-dialog-body">
          <label>Hour<select name="hour" autofocus></select></label>
          <label>Minute<select name="minute"></select></label>
          <label>AM / PM<select name="period"><option>AM</option><option>PM</option></select></label>
        </div>
        <div class="sitter-planning-actions">
          <button type="button" data-time-clear>Clear</button>
          <button type="button" data-time-cancel>Cancel</button>
          <button type="submit">Set</button>
        </div>
      </form>`;
      const form = picker.querySelector('form');
      const {hour,minute,period} = form.elements;
      const [hours,minutes] = (input.value || '12:00').split(':');
      const pad = value => String(value).padStart(2,'0');
      for (let value = 1; value <= 12; value++) hour.add(new Option(value,value));
      for (let value = 0; value < 60; value++) minute.add(new Option(pad(value),pad(value)));
      hour.value = String(Number(hours) % 12 || 12);
      minute.value = minutes;
      period.value = Number(hours) < 12 ? 'AM' : 'PM';
      function apply(value) {
        if (input.isConnected && !input.disabled && !field.hidden && isCurrent()) {
          input.value = value;
          input.dispatchEvent(new Event('input',{bubbles:true}));
          sync();
        }
        picker.close();
      }
      form.onsubmit = event => {
        event.preventDefault();
        apply(pad(Number(hour.value) % 12 + (period.value === 'PM' ? 12 : 0)) + ':' + minute.value);
      };
      picker.querySelector('[data-time-clear]').onclick = () => apply('');
      picker.querySelector('[data-time-cancel]').onclick = () => picker.close();
      picker.addEventListener('close', () => {
        picker.remove();
        if (button.isConnected && isCurrent()) button.focus({preventScroll:true});
      });
      document.body.append(picker);
      picker.showModal();
    };
    sync();
    return {field, sync, focus: () => (button.getClientRects().length ? button : input).focus()};
  }

  function mountHandover(card, brief, id) {
    const section = document.createElement('section');
    section.className = 'sitter-planning sitter-handover';
    section.dataset.sitterHandover = '';
    section.dataset.identity = key(id);
    section.innerHTML = `
      <form>
        <div class="sitter-planning-grid">
          <label>Drop-off<input type="time" name="dropoffTime" disabled></label>
          <label>Pick-up<input type="time" name="pickupTime" disabled></label>
        </div>
        <div class="sitter-planning-actions" hidden>
          <button type="submit" hidden>Save times</button>
          <button type="button" data-sitter-times-reload hidden>Reload times</button>
          <span role="status"></span>
        </div>
      </form>`;
    const header = card.querySelector('.directory-card-header');
    if (header) header.after(section);
    else brief.prepend(section);

    const form = section.querySelector('form');
    const actions = section.querySelector('.sitter-planning-actions');
    const status = section.querySelector('[role=status]');
    const save = form.querySelector('[type=submit]');
    const reload = form.querySelector('[data-sitter-times-reload]');
    const fields = ['dropoffTime', 'pickupTime'].map(name => form.elements[name]);
    const dropoff = form.elements.dropoffTime;
    const matchesStay = response => response?.stayId === id.stayId && response?.dogId === id.dogId;
    const isOpen = () => section.isConnected && current(card, id);
    const timeControls = [bindTouchTime(dropoff,'Drop-off time',isOpen), bindTouchTime(form.elements.pickupTime,'Pick-up time',isOpen)];
    const dropoffLabel = timeControls[0].field;
    watchHandoverTime(dropoff, () => isOpen() && !dropoffLabel.hidden ? card.dataset.directoryStartDate || card.dataset.startDate : '', id.stayId);
    watchHandoverTime(form.elements.pickupTime, () => isOpen() ? card.dataset.directoryEndDate || card.dataset.endDate : '', id.stayId);
    let record, loading, saving = false, needsReload = false;
    const editValue = field => field === dropoff && dropoffLabel.hidden
      ? record.times.dropoffTime || ''
      : field.value;
    const isDirty = () => record && fields.some(field => editValue(field) !== (record.times[field.name] || ''));
    const updateControls = () => {
      fields.forEach((field,index) => {
        field.disabled = !record || Boolean(loading) || saving;
        timeControls[index].sync();
      });
      save.hidden = !isDirty();
      save.disabled = Boolean(loading) || saving;
      reload.hidden = !needsReload;
      reload.disabled = Boolean(loading) || saving;
      actions.hidden = save.hidden && reload.hidden && !status.textContent;
    };
    const syncOperation = () => {
      const checkedIn = Boolean(card.querySelector('[data-v110-operation-bar][data-state="checked_in"]'));
      if (dropoffLabel.hidden === checkedIn) return;
      dropoffLabel.hidden = checkedIn;
      if (checkedIn && record) dropoff.value = record.times.dropoffTime || '';
      updateControls();
    };
    const applyRecord = (next, preserveDraft = false) => {
      for (const field of fields) {
        if (!preserveDraft || field.value === (record?.times[field.name] || '')) {
          field.value = next.times[field.name] || '';
          const hint = warningFor.get(field);
          if (hint) { hint.sequence++; hint.draft = ''; hint.hidden = true; hint.textContent = ''; }
        }
      }
      record = next;
      pickupTimes.set(key(id), record.times.pickupTime);
    };
    function load(force = false) {
      if (loading || saving || (!force && isDirty())) return loading;
      if (!record) status.textContent = 'Loading times…';
      loading = read({action:'get_sitter_handover', ...id}).then(({record: next}) => {
        if (!isOpen()) return;
        if (!matchesStay(next)) throw Error('Stay identity changed. Reopen the profile.');
        applyRecord(next, isDirty());
        status.textContent = '';
        needsReload = false;
      }).catch(error => {
        if (!isOpen()) return;
        status.textContent = error.message;
        needsReload = true;
      }).finally(() => {
        loading = null;
        updateControls();
      });
      updateControls();
      return loading;
    }
    reload.onclick = () => { void load(true); };
    form.oninput = updateControls;
    form.onsubmit = async event => {
      event.preventDefault();
      if (saving || loading || !isDirty() || !isOpen()) return;
      saving = true;
      const times = Object.fromEntries(fields.map(field => [field.name, editValue(field)]));
      status.textContent = 'Saving…';
      updateControls();
      try {
        const {record: next} = await write({
          action:'save_sitter_handover', ...id, ...times, expectedRevision:record.revision
        });
        if (!isOpen()) return;
        if (!matchesStay(next) || fields.some(field => next.times[field.name] !== times[field.name])) {
          throw Error('Save confirmation did not match this stay. Reload to check.');
        }
        applyRecord(next);
        window.dispatchEvent(new Event('waffle:handover-saved'));
        needsReload = false;
        status.textContent = 'Times saved.';
      } catch (error) {
        if (isOpen()) {
          status.textContent = error.message;
          needsReload = true;
        }
      } finally {
        saving = false;
        updateControls();
      }
    };
    handoverSections.set(section, {load, syncOperation, stayKey:id.stayKey});
    return section;
  }

  function mountCard(card, activeSections) {
    if (card.dataset.v1082PastStay === 'true') return;
    const brief = card.querySelector('[data-directory-care-brief]');
    if (!brief) return;
    const id = idFor(card);
    if (!id.stayId || !id.dogId || !id.stayKey) return;
    let section = card.querySelector('[data-sitter-handover]');
    if (section && section.dataset.identity !== key(id)) {
      section.remove();
      section = null;
    }
    section ||= mountHandover(card, brief, id);
    const handover = handoverSections.get(section);
    handover.syncOperation();
    activeSections.add(section);
    if (!openHandoverSections.has(section)) void handover.load();
    const oldComposer=card.querySelector('.sitter-compose');if(oldComposer && oldComposer.dataset.identity!==key(id))oldComposer.remove();
    if(!card.querySelector('[data-sitter-compose]')){const host=document.createElement('div');host.className='sitter-planning sitter-compose';host.dataset.identity=key(id);host.dataset.careProfileSegment='activity';const button=document.createElement('button');button.type='button';button.dataset.sitterCompose='';button.textContent='Prepare owner update';button.onclick=()=>{if(!current(card,id))return;if(!window.WAFFLE_INTAKE_STATUS?.openSharingOptions(card))return;const purpose=$('#p4OwnerPurpose');if(purpose){purpose.value='update';purpose.dispatchEvent(new Event('change',{bubbles:true}));const template=$('#p4OwnerUpdateTemplate');template.value='daily';template.dispatchEvent(new Event('change',{bubbles:true}));$('#p4OwnerUpdatePreview')?.focus();}};host.append(button);brief.append(host);}
  }
  const pickupTimes = new Map();
  let requestedRosterPickups = false;

  function refreshCheckoutButtons() {
    const buttons = document.querySelectorAll('[data-roster-checkout-estimate]');
    if (buttons.length && !requestedRosterPickups) {
      requestedRosterPickups = true;
      read({action:'get_sitter_roster_pickups'}).then(result => {
        for (const entry of result.pickups) {
          const stay = key(entry);
          if (!pickupTimes.has(stay)) pickupTimes.set(stay, entry.time);
        }
        refreshCheckoutButtons();
      }).catch(() => {});
    }
    for (const button of buttons) {
      const card = button.closest('.directory-card');
      const time = pickupTimes.get(key(idFor(card)));
      const label = time ? 'Check-out: ' + time : 'Set check-out time';
      if (button.textContent !== label) button.textContent = label;
    }
  }

  async function editCheckoutTime(button) {
    if (document.querySelector('[data-roster-checkout-dialog]')) return;
    const card = button.closest('.directory-card');
    const identity = idFor(card);
    const isCurrent = () => button.isConnected && key(idFor(card)) === key(identity);
    const editor = document.createElement('dialog');
    editor.className = 'sitter-planning sitter-planning-dialog';
    editor.dataset.rosterCheckoutDialog = '';
    editor.setAttribute('aria-labelledby', 'rosterCheckoutTitle');
    editor.innerHTML = `<h3 id="rosterCheckoutTitle">Estimated check-out time</h3>
      <p data-checkout-dog></p><form>
        <div class="care-stay-dialog-body">
          <label>Pickup time<input type="time" name="pickupTime" disabled></label>
          <p>Use local time on the scheduled checkout day. Leave blank to clear the estimate.</p>
          <p role="status"></p>
        </div>
        <div class="sitter-planning-actions"><button type="button">Cancel</button><button type="submit" disabled>Save time</button></div>
      </form>`;
    editor.querySelector('[data-checkout-dog]').textContent = card.dataset.directoryDogName || 'Guest';
    const form = editor.querySelector('form');
    const input = form.elements.pickupTime;
    const save = form.querySelector('[type=submit]');
    const cancel = form.querySelector('[type=button]');
    const status = form.querySelector('[role=status]');
    const timeControl = bindTouchTime(input,'Pick-up time',() => editor.open && isCurrent());
    watchHandoverTime(input, () => editor.open && isCurrent() ? card.dataset.directoryEndDate || card.dataset.endDate : '', identity.stayId);
    let record;
    let saving = false;
    cancel.onclick = () => editor.close();
    editor.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
    editor.addEventListener('close', () => {
      editor.remove();
      if (isCurrent()) button.focus();
    });
    document.body.append(editor);
    editor.showModal();
    status.textContent = 'Loading saved time...';
    try {
      const result = await read({action:'get_sitter_handover', ...identity});
      if (!editor.open) return;
      if (!isCurrent() || result.record.stayId !== identity.stayId || result.record.dogId !== identity.dogId) {
        throw Error('This stay changed. Close this window and try again.');
      }
      record = result.record;
      input.value = record.times.pickupTime || '';
      pickupTimes.set(key(identity), input.value);
      refreshCheckoutButtons();
      input.disabled = save.disabled = false;
      timeControl.sync();
      timeControl.focus();
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
    }
    form.onsubmit = async event => {
      event.preventDefault();
      if (!record || saving) return;
      if (!isCurrent()) {
        status.textContent = 'This stay changed. Close this window and try again.';
        return;
      }
      saving = true;
      const time = input.value;
      input.disabled = save.disabled = cancel.disabled = true;
      timeControl.sync();
      status.textContent = 'Saving…';
      try {
        const result = await write({action:'save_sitter_handover', ...identity,
          dropoffTime:record.times.dropoffTime, pickupTime:time, expectedRevision:record.revision});
        const saved = result.record;
        if (saved.stayId !== identity.stayId || saved.dogId !== identity.dogId || saved.times.pickupTime !== time) {
          throw Error('Save confirmation did not match this stay. Reopen to check.');
        }
        pickupTimes.set(key(identity), time);
        window.dispatchEvent(new Event('waffle:handover-saved'));
        refreshCheckoutButtons();
        editor.close();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        saving = false;
        input.disabled = save.disabled = cancel.disabled = false;
        timeControl.sync();
      }
    };
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('[data-roster-checkout-estimate]');
    if (button) void editCheckoutTime(button);
  });

  function mountToday() {
    const agenda = $('#v10TodayAgenda');
    if (!agenda) return;
    const today = typeof getLocalTodayDateString === 'function'
      ? getLocalTodayDateString()
      : new Date().toISOString().slice(0, 10);
    if (todayHandoversDate && todayHandoversDate !== today) {
      agenda.querySelectorAll('[data-today-meta]').forEach(meta => {
        meta.textContent = meta.textContent.replace(/ @ \d{2}:\d{2}(?:am|pm)$/, '');
        const link = meta.closest('a[data-today-identity]');
        if (link) link.setAttribute('aria-label', 'Open ' + (link.querySelector('strong')?.textContent || 'Guest') + ' care profile, ' + meta.textContent.trim());
      });
      todayHandoversDate = '';
      todayHandovers = null;
    }
    const formatTime = value => {
      const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
      if (!match) return '';
      const hour = Number(match[1]), minute = Number(match[2]);
      if (hour > 23 || minute > 59) return '';
      return String(hour % 12 || 12).padStart(2, '0') + ':' + match[2] + (hour < 12 ? 'am' : 'pm');
    };
    const apply = entries => {
      const groups = new Map();
      (entries || []).forEach(entry => {
        const id = String(entry.stayId || '').toLowerCase() + '|' + String(entry.dogId || '').toLowerCase();
        if (!id || id === '|') return;
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(entry);
      });
      agenda.querySelectorAll('a[data-today-identity]').forEach(link => {
        const meta = link.querySelector('[data-today-meta]');
        if (!meta) return;
        const label = meta.dataset.todayBaseLabel || meta.textContent.trim();
        const sameDayCare = meta.hasAttribute('data-today-same-day-care');
        const row = link.closest('.v10-agenda-row');
        const type = link.matches('.type-arrival') ? 'Drop-off' : link.matches('.type-departure') ? 'Pickup' : '';
        if (!type) return;
        const id = String(link.dataset.todayStayId || '').toLowerCase() + '|' + String(link.dataset.todayDogId || '').toLowerCase();
        const items = groups.get(id) || [];
        const matches = items.filter(entry => entry.type === type);
        const time = matches.length === 1 ? formatTime(matches[0].time) : '';
        row.dataset.handoverTime = time ? matches[0].time : '';
        row.dataset.handoverKnown = String(matches.length === 1);
        const pickups = items.filter(entry => entry.type === 'Pickup');
        const pickup = pickups.length === 1 ? formatTime(pickups[0].time) : '';
        const caption = sameDayCare
          ? label + (type === 'Drop-off' && time ? ' · Check-in ' + time : '') +
            (pickup ? ' · Check-out ' + pickup : pickups.length === 1 ? ' · Check-out time not set' : '')
          : (time ? label + ' @ ' + time : label);
        if (meta.textContent !== caption) meta.textContent = caption;
        const accessibleLabel = 'Open ' + (link.querySelector('strong')?.textContent || 'Guest') + ' care profile, ' + caption;
        if (link.getAttribute('aria-label') !== accessibleLabel) link.setAttribute('aria-label', accessibleLabel);
      });
      window.orderTodayHandovers?.(agenda);
    };
    if (todayHandoversDate === today && Array.isArray(todayHandovers)) {
      apply(todayHandovers);
      return;
    }
    if (todayHandoversRequestedFor === today) return;
    if (!agenda.querySelector('.type-arrival [data-today-meta], .type-departure [data-today-meta]')) return;
    todayHandoversRequestedFor = today;
    void read({ action: 'get_sitter_day_handovers' }).then(result => {
      const currentToday = typeof getLocalTodayDateString === 'function'
        ? getLocalTodayDateString()
        : new Date().toISOString().slice(0, 10);
      if (String(result.date || '') !== today || currentToday !== today) return;
      todayHandoversDate = today;
      todayHandovers = Array.isArray(result.entries) ? result.entries : [];
      if (agenda.isConnected) apply(todayHandovers);
    }).catch(() => {});
  }
  const businessNameCache = 'palz.business-name.v1';
  let businessName = 'Waffle House';
  let businessTagline = 'Dog sitting, organised.';
  let businessIcon = '';
  let businessNameChanged = false;
  try {
    businessName = localStorage.getItem(businessNameCache) || businessName;
    const saved = JSON.parse(localStorage.getItem('palz.business-brand.v1') || '{}');
    if (typeof saved.tagline === 'string') businessTagline = saved.tagline;
    businessIcon = saved.icon || '';
  } catch (_) {}

  function showBusinessName() {
    const drawerName = $('.wh75-drawer-brand strong');
    const drawerTagline = $('.wh75-drawer-brand span');
    const drawerIcon = $('.wh75-drawer-logo');
    if (drawerName && drawerName.textContent !== businessName) drawerName.textContent = businessName;
    if (drawerTagline && drawerTagline.textContent !== businessTagline) drawerTagline.textContent = businessTagline;
    if (drawerTagline) drawerTagline.hidden = !businessTagline;
    const imageSource = businessIcon || 'waffle-logo.png';
    if (drawerIcon && drawerIcon.getAttribute('src') !== imageSource) drawerIcon.setAttribute('src', imageSource);
    if (drawerIcon && drawerIcon.alt !== businessName) drawerIcon.alt = businessName;

    const sidebar = $('.wh-sitter-sidebar-brand small');
    if (sidebar && sidebar.textContent !== businessName) sidebar.textContent = businessName;
    const todayTitle = $('#v10OperationsTitle');
    if (todayTitle && todayTitle.textContent !== 'Today at ' + businessName) todayTitle.textContent = 'Today at ' + businessName;
    for (const branding of document.querySelectorAll('#whPalzStayMobileShellBrand, #whPalzStayMobileBrand')) {
      let label = branding.querySelector('[data-palz-business-name]');
      if (!label) {
        label = document.createElement('small');
        label.dataset.palzBusinessName = '';
        branding.append(label);
      }
      if (label.textContent !== businessName) label.textContent = businessName;
    }
  }

  async function prepareBusinessIcon(file, payload) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
      throw Error('Choose a PNG, JPG or WebP image up to 8 MB.');
    }
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      for (const size of [64, 48, 40, 32]) {
        canvas.width = canvas.height = size;
        const context = canvas.getContext('2d');
        const scale = size / Math.max(image.naturalWidth, image.naturalHeight);
        const width = image.naturalWidth * scale;
        const height = image.naturalHeight * scale;
        context.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
        for (const quality of [0.85, 0.65, 0.45]) {
          let icon = canvas.toDataURL('image/webp', quality);
          if (!icon.startsWith('data:image/webp;')) icon = canvas.toDataURL('image/jpeg', quality);
          if (/^data:image\/(webp|jpeg);/.test(icon) && icon.length <= 1350 &&
              encodeURIComponent(JSON.stringify({...payload, icon})).length <= 1660) return icon;
        }
      }
      throw Error('This icon could not be compressed enough. Try a simpler image.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function mountBusinessSettings() {
    const panel = $('#wh75SettingsPanel');
    if (!panel || panel.querySelector('[data-palz-business-settings]')) return;
    const form = document.createElement('form');
    form.dataset.palzBusinessSettings = '';
    form.className = 'wh75-settings-section sitter-planning';
    form.innerHTML = `<label>Business name<input name="businessName" type="text" maxlength="60" required></label>
      <label>Business tagline<input name="tagline" type="text" maxlength="80"></label>
      <label>Upload business icon<input name="icon" type="file" accept="image/png,image/jpeg,image/webp"></label>
      <div class="sitter-planning-actions"><button type="button" data-reset-business-icon>Use default icon</button><button type="submit">Save business branding</button></div>
      <p role="status"></p>`;
    const input = form.elements.businessName;
    const tagline = form.elements.tagline;
    const file = form.elements.icon;
    const button = form.querySelector('[type=submit]');
    const reset = form.querySelector('[data-reset-business-icon]');
    const status = form.querySelector('[role=status]');
    let resetIcon = false;
    input.value = businessName;
    tagline.value = businessTagline;
    reset.onclick = () => {
      resetIcon = true;
      file.value = '';
      status.textContent = 'Save to use the default icon.';
    };
    file.onchange = () => { resetIcon = false; status.textContent = ''; };
    form.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled) return;
      const name = input.value.trim();
      if (!name) { status.textContent = 'Enter a business name.'; return; }
      const controls = [button, input, tagline, file, reset];
      controls.forEach(control => { control.disabled = true; });
      status.textContent = 'Saving...';
      try {
        const payload = {action:'save_business_name', name, tagline:tagline.value.trim()};
        if (file.files[0]) payload.icon = await prepareBusinessIcon(file.files[0], payload);
        else if (resetIcon) payload.icon = '';
        const result = await write(payload);
        if (result.name !== name || result.tagline !== payload.tagline ||
            (payload.icon !== undefined && result.icon !== payload.icon)) {
          throw Error('Business branding could not be confirmed.');
        }
        businessNameChanged = true;
        applyBusinessName(result);
        input.value = result.name;
        tagline.value = result.tagline;
        file.value = '';
        resetIcon = false;
        status.textContent = 'Business branding saved.';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        controls.forEach(control => { control.disabled = false; });
      }
    };
    panel.querySelector('.wh75-settings-head')?.after(form);
    if (!form.isConnected) panel.prepend(form);
    if (!panel.querySelector('[data-palz-crm-link]')) {
      const section = document.createElement('section');
      section.className = 'wh75-settings-section sitter-planning';
      section.innerHTML = '<h3>Customer records</h3><a data-palz-crm-link href="crm.html">Open CRM</a><h3>Bookkeeping</h3><a href="sales-master.html">Sales Master Table</a>';
      form.after(section);
    }
  }

  function applyBusinessName(brand) {
    const form = $('[data-palz-business-settings]');
    if (form?.elements.businessName.value === businessName) form.elements.businessName.value = brand.name;
    if (typeof brand.tagline === 'string') {
      if (form?.elements.tagline.value === businessTagline) form.elements.tagline.value = brand.tagline;
      businessTagline = brand.tagline;
    }
    if (typeof brand.icon === 'string') businessIcon = brand.icon;
    businessName = brand.name;
    try {
      localStorage.setItem(businessNameCache, businessName);
      localStorage.setItem('palz.business-brand.v1', JSON.stringify({tagline:businessTagline, icon:businessIcon}));
    } catch (_) {}
    showBusinessName();
  }

  if (typeof window.queryAppsScript === 'function') {
    void read({action:'get_business_name'}).then(result => {
      if (!businessNameChanged && typeof result.name === 'string' && result.name) applyBusinessName(result);
    }).catch(() => {});
  }

  function scan(){showBusinessName();mountBusinessSettings();refreshCheckoutButtons();mountToday();const panel=$('#wh75SettingsPanel');if(panel && !panel.querySelector('[data-sitter-planning-settings]')){const section=document.createElement('section');section.className='wh75-settings-section sitter-planning';section.innerHTML='<h3>Availability</h3><button type="button" data-sitter-planning-settings>Availability & handover windows</button>';section.querySelector('button').onclick=openSettings;panel.append(section);}const activeSections = new Set();document.querySelectorAll('.directory-card.is-profile-active').forEach(card => mountCard(card, activeSections));openHandoverSections = activeSections;}
  window.addEventListener('waffle:intake-status-updated', ({detail}) => {
    if (detail?.code !== 'complete') return;
    openHandoverSections.forEach(section => {
      const handover = handoverSections.get(section);
      if (handover.stayKey === detail.stayKey) void handover.load();
    });
  });
  window.addEventListener('waffle:handover-approved', ({detail}) => {
    window.dispatchEvent(new Event('waffle:handover-saved'));
    openHandoverSections.forEach(section => {
      const handover = handoverSections.get(section);
      if (handover.stayKey === detail?.stayKey) void handover.load();
    });
  });
  window.addEventListener('waffle:handover-saved', () => {
    handoverDays.clear();
    todayHandoversRequestedFor = todayHandoversDate = '';
    todayHandovers = null;
    mountToday();
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){mountToday();openHandoverSections.forEach(section => void handoverSections.get(section).load());}});
  let queued=false;new MutationObserver(()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;scan();});}}).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['class','data-directory-stay-id','data-directory-dog-id','data-directory-stay-key']});scan();
  async function pickupTimeForStay(identity) {
    if (!identity?.stayId || !identity.dogId || !identity.stayKey) throw Error('Stay details unavailable');
    const cacheKey = key(identity);
    if (pickupTimes.has(cacheKey)) return pickupTimes.get(cacheKey);
    const { record } = await read({action:'get_sitter_handover', ...identity});
    if (record?.stayId !== identity.stayId || record.dogId !== identity.dogId || !record.times) {
      throw Error('Pick-up time could not be verified');
    }
    return pickupTimes.get(cacheKey) ?? record.times.pickupTime ?? '';
  }
  window.PALZ_SITTER_PLANNING=Object.freeze({openSettings,pickupTimeForStay});
})();
