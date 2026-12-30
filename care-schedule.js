(() => {
  'use strict';
  const labels = {feeding:'Feeding',walk:'Walk',medication:'Medication'};
  const arrivalTargets = new Map([
    ['Review intake', 'intake'], ['Confirm handover times', 'handover-times'],
    ['Review vaccination record', 'vaccination']
  ]);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const identity = card => ({stayId:card.dataset.directoryStayId,dogId:card.dataset.directoryDogId,stayKey:card.dataset.directoryStayKey});
  async function request(action, values = {}, write = false, options) {
    const response = await (write ? window.sendPayloadToAppsScript : window.queryAppsScript)({action,...values}, options);
    if (response?.result !== 'success' || response.queued) throw Error(response?.error || 'Could not confirm this change. Reopen to check.');
    return response;
  }

  function mountPlan(card, log) {
    const id = identity(card);
    if (!id.stayId || !id.dogId || card.dataset.v1082PastStay === 'true' || log.querySelector('[data-care-schedule-plan]')) return;
    const details = document.createElement('details');
    details.dataset.careSchedulePlan = '';
    details.className = 'palz-care-schedule';
    details.innerHTML = '<summary>Care schedule</summary><form hidden><div data-care-slots></div><button type="button" data-care-add>Add time</button><label data-care-medication-review hidden><input type="checkbox"> Medication times reviewed by sitter</label><button type="submit">Save schedule</button></form><p role="status"></p>';
    log.append(details);
    const form = details.querySelector('form'), list = details.querySelector('[data-care-slots]');
    const review = details.querySelector('[data-care-medication-review]'), status = details.querySelector('[role=status]');
    let schedule, busy = false;
    const updateReview = () => { review.hidden = ![...list.querySelectorAll('select')].some(field => field.value === 'medication'); };
    function addSlot(slot = {}) {
      if (list.children.length >= 18) return;
      const row = document.createElement('div');
      row.className = 'palz-care-slot';
      row.innerHTML = '<select aria-label="Activity">'+Object.entries(labels).map(([key,label]) => '<option value="'+key+'">'+label+'</option>').join('')+'</select><input type="time" aria-label="Time" required><button type="button" aria-label="Remove time">×</button>';
      row.querySelector('select').value = slot.type || 'feeding';
      row.querySelector('input').value = slot.time || '';
      row.querySelector('button').onclick = () => { row.remove(); updateReview(); };
      list.append(row);
      updateReview();
    }
    details.addEventListener('toggle', async () => {
      if (!details.open || schedule || busy) return;
      busy = true;
      status.textContent = 'Loading schedule…';
      try {
        ({schedule} = await request('get_care_schedule',id));
        schedule.slots.forEach(addSlot);
        form.hidden = false;
        status.textContent = '';
      } catch (error) { status.textContent = error.message; }
      finally { busy = false; }
    });
    list.onchange = updateReview;
    form.querySelector('[data-care-add]').onclick = () => addSlot();
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || !schedule) return;
      busy = true;
      const submit = event.submitter;
      submit.disabled = true;
      const slots = [...list.children].map(row => ({type:row.querySelector('select').value,time:row.querySelector('input').value}));
      try {
        ({schedule} = await request('save_care_schedule',{...id,slots,expectedRevision:schedule.revision,
          medicationConfirmed:review.querySelector('input').checked},true));
        status.textContent = 'Schedule saved.';
      } catch (error) { status.textContent = error.message; }
      finally { busy = false; submit.disabled = false; }
    };
  }

  let scheduled = false;
  function scan() {
    scheduled = false;
    document.querySelectorAll('.directory-card.is-profile-active [data-care-routine-log]').forEach(log => mountPlan(log.closest('.directory-card'),log));
  }
  if (document.body.dataset.wafflePage === 'directory') {
    new MutationObserver(() => {
      if (!scheduled) { scheduled = true; requestAnimationFrame(scan); }
    }).observe(document.body,{childList:true,subtree:true});
    scan();
  }

  const agenda = document.querySelector('#v10TodayAgenda');
  if (!agenda || document.body.dataset.wafflePage !== 'calendar') return;
  const todayCare = document.createElement('details');
  todayCare.className = 'palz-care-schedule';
  todayCare.dataset.palzTodayWork = '0';
  todayCare.hidden = true;
  todayCare.innerHTML = '<summary>Care rounds</summary><button type="button" data-start-round>Start care round</button><p role="status"></p>';
  agenda.after(todayCare);
  const launch = todayCare.querySelector('[data-start-round]');
  const summary = todayCare.querySelector('summary');
  const status = todayCare.querySelector('[role=status]');
  const round = document.createElement('dialog');
  round.className = 'palz-care-round';
  round.setAttribute('aria-labelledby', 'palzCareRoundTitle');
  round.innerHTML = `
    <header><h2 id="palzCareRoundTitle">Care rounds</h2>
      <form method="dialog"><button type="submit" aria-label="Close care round">×</button></form>
    </header>
    <div class="palz-round-scope" role="group" aria-label="Care round time window">
      <button type="button" data-round-scope="due" aria-pressed="true">Due now</button>
      <button type="button" data-round-scope="day" aria-pressed="false">Full day</button>
    </div>
    <p data-round-progress></p>
    <div class="palz-round-identity">
      <span class="wh-home-portrait" data-round-portrait aria-hidden="true" hidden></span>
      <div><h3 data-round-pet tabindex="-1"></h3><small data-round-number hidden></small></div>
    </div>
    <div data-round-tasks></div>
    <p data-round-status role="status"></p>
    <footer><button type="button" data-round-prev>Previous pet</button>
      <button type="button" data-round-next>Next pet</button></footer>`;
  document.body.append(round);
  const petTitle = round.querySelector('[data-round-pet]');
  const list = round.querySelector('[data-round-tasks]');
  const progress = round.querySelector('[data-round-progress]');
  const roundStatus = round.querySelector('[data-round-status]');
  const previous = round.querySelector('[data-round-prev]');
  const next = round.querySelector('[data-round-next]');
  let scheduleUnavailable = false;
  let tasks = [], reading = false, saving = false, readAgain = false, selectedStay = '';
  let medicationToConfirm = '', uncertainTask = '';
  let scope = 'due', scheduleDate = '', scheduleTime = '', scheduleZone = 'Australia/Sydney';
  const remaining = () => tasks.filter(task => !task.completedAt && task.date === (scheduleDate || getLocalTodayDateString()));
  const minutes = time => {
    const [hours, mins] = time.split(':').map(Number);
    return hours * 60 + mins;
  };
  function roundTasks() {
    const all = remaining();
    if (scope === 'day') return all;
    const now = new Date();
    const current = scheduleTime ? minutes(scheduleTime) : now.getHours() * 60 + now.getMinutes();
    return all.filter(task => task.overdue || minutes(task.time) <= current + 120);
  }
  function groups() {
    const pets = new Map();
    for (const task of roundTasks()) {
      if (!pets.has(task.stayId)) pets.set(task.stayId, []);
      pets.get(task.stayId).push(task);
    }
    return [...pets.values()];
  }
  function lastActivityRow(task, expanded) {
    const last = task.lastActivity;
    if (last === undefined) return '';
    const activity = labels[task.type].toLowerCase();
    if (!last) return '<small class="palz-last-activity">No ' + esc(activity) + ' recorded for this stay</small>';
    const when = new Intl.DateTimeFormat('en-AU', {timeZone:scheduleZone,day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}).format(new Date(last.recordedAt));
    return '<details class="palz-last-activity" data-round-history="' + esc(task.eventId) + '"' +
      (expanded.has(task.eventId) ? ' open' : '') + '><summary>Last ' + esc(activity) + ' recorded · ' + esc(when) +
      '</summary><p>' + esc(last.note === null ? 'Original note unavailable.' : last.note || 'No note was added.') + '</p></details>';
  }
  const portrait = round.querySelector('[data-round-portrait]'), numberLabel = round.querySelector('[data-round-number]');
  let portraitKey = '';
  function showRoundIdentity(task) {
    const number = String(task?.dogNumber || '').replace(/^#/,'');
    numberLabel.hidden = !(task && /^\d{1,5}$/.test(number) && Number(number) > 0);
    numberLabel.textContent = numberLabel.hidden ? '' : 'Dog ID #' + number.padStart(5,'0');
    portrait.hidden = !task;
    portrait.dataset.petSpecies = task?.species === 'cat' ? 'cat' : 'dog';
    const key = task ? JSON.stringify([task.stayId,task.dogId,task.stayKey]) : '';
    if (key === portraitKey) return;
    portraitKey = key;
    portrait.replaceChildren();
    if (!task) return;
    const show = url => {
      if (!round.open || key !== portraitKey || !url || portrait.firstChild?.src === url) return;
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.onerror = () => image.remove();
      image.src = url;
      portrait.replaceChildren(image);
    };
    Promise.resolve(window.WAFFLE_HOME_GUESTS?.loadStayPortrait(task,show)).catch(() => {});
  }
  function renderRound(focus = false) {
    const pets = groups();
    const index = Math.max(0, pets.findIndex(pet => pet[0].stayId === selectedStay));
    const items = pets[index] || [];
    selectedStay = items[0]?.stayId || '';
    showRoundIdentity(items[0]);
    const taskCount = roundTasks().length;
    const later = !items.length && remaining()[0];
    progress.textContent = items.length ? 'Pet ' + (index + 1) + ' of ' + pets.length + ' · ' + taskCount + (scope === 'due' ? ' overdue or due within 2 hours' : ' remaining today') :
      later ? 'Next up at ' + later.time + ' · ' + later.dogName + ' · ' + labels[later.type] : '';
    petTitle.textContent = items[0]?.dogName || (later ? 'Nothing due in the next two hours' : 'Care round complete');
    round.querySelectorAll('[data-round-scope]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.roundScope === scope));
      button.disabled = saving;
    });
    previous.hidden = !items.length;
    next.hidden = !items.length;
    previous.disabled = saving || index === 0;
    next.disabled = saving || index >= pets.length - 1;
    const ident = items[0];
    const profileLink = ident && 'directory.html?' + new URLSearchParams({stayId:ident.stayId, dogId:ident.dogId, stayKey:ident.stayKey});
    const expanded = new Set([...list.querySelectorAll('[data-round-history][open]')].map(node => node.dataset.roundHistory));
    const focusedHistory = document.activeElement?.closest('[data-round-history]')?.dataset.roundHistory;
    list.innerHTML = items.map(task => {
      const confirming = task.eventId === medicationToConfirm;
      const checking = task.eventId === uncertainTask;
      const label = checking ? 'Check save status' : confirming ? 'Confirm given' : task.type === 'medication' ? 'Review medication' : 'Done';
      return `<div class="palz-care-slot"><span><strong>${esc(labels[task.type])}</strong>
        <small>${esc(task.time)}${task.overdue ? ' · Overdue' : ''}</small></span>
        ${confirming ? '<p class="palz-medication-confirm">Verify the medication instructions and confirm the dose was given.</p>' : ''}
        <button type="button" data-care-done="${esc(task.eventId)}" aria-label="${esc(label + ' for ' + task.dogName + ' · ' + labels[task.type] + ' ' + task.time)}" ${saving || scheduleUnavailable ? 'disabled' : ''}>${label}</button>
        ${confirming ? '<button type="button" data-cancel-medication>Cancel</button>' : ''}
        ${lastActivityRow(task, expanded)}</div>`;
    }).join('') + (profileLink ? '<a href="' + esc(profileLink) + '">View care instructions</a>' : '');
    if (!focus && focusedHistory) [...list.querySelectorAll('[data-round-history]')].find(node => node.dataset.roundHistory === focusedHistory)?.querySelector('summary')?.focus({preventScroll:true});
    if (focus) {
      const medicationButton = medicationToConfirm && [...list.querySelectorAll('[data-care-done]')].find(button => button.dataset.careDone === medicationToConfirm);
      (medicationButton || petTitle).focus();
    }
  }
  function updateScheduleSummary() {
    const count = remaining().length;
    todayCare.hidden = !count && !todayCare.open;
    todayCare.dataset.palzTodayWork = String(count);
    window.updatePalzTodayActionsAlert?.();
    const title = 'Care rounds' + (count ? ' · ' + count + ' remaining' : '');
    if (summary.textContent !== title) summary.textContent = title;
    launch.disabled = !count;
  }
  async function refresh(manual = false) {
    if (reading || saving) { readAgain = true; return false; }
    if (document.hidden) return false;
    reading = true;
    try {
      const result = await request('get_today_care_schedule', {background:manual !== true}, false, {maxAttempts:1, timeoutMs:15000, dedupe:false});
      if (!Array.isArray(result.tasks)) throw Error('Scheduled care is unavailable.');
      scheduleUnavailable = false;
      delete todayCare.dataset.palzCareUnavailable;
      tasks = result.tasks;
      scheduleDate = result.date || '';
      scheduleTime = result.time || '';
      scheduleZone = result.timeZone || 'Australia/Sydney';
      updateScheduleSummary();
      if (round.open) {
        const focused = document.activeElement?.dataset.careDone;
        if (roundStatus.textContent === status.textContent) roundStatus.textContent = '';
        renderRound();
        if (focused) ([...list.querySelectorAll('[data-care-done]')].find(button => button.dataset.careDone === focused) || petTitle).focus({preventScroll:true});
      }
      status.textContent = '';
      return true;
    } catch (error) {
      scheduleUnavailable = true;
      todayCare.hidden = false;
      todayCare.dataset.palzTodayWork = '0';
      todayCare.dataset.palzCareUnavailable = 'true';
      summary.textContent = 'Care rounds unavailable';
      launch.disabled = true;
      status.textContent = 'The latest care schedule could not be verified. Refresh before recording care.';
      window.updatePalzTodayActionsAlert?.();
      if (round.open) {
        roundStatus.textContent = status.textContent;
        list.querySelectorAll('[data-care-done]').forEach(button => { button.disabled = true; });
      }
      return false;
    } finally {
      reading = false;
      if (readAgain) { readAgain = false; void refresh(); }
    }
  }
  function move(step) {
    const pets = groups();
    const index = pets.findIndex(pet => pet[0].stayId === selectedStay);
    const target = pets[index + step];
    if (!target || saving) return;
    selectedStay = target[0].stayId;
    medicationToConfirm = '';
    roundStatus.textContent = '';
    renderRound(true);
  }
  round.querySelectorAll('[data-round-scope]').forEach(button => {
    button.onclick = () => {
      if (saving) return;
      scope = button.dataset.roundScope;
      medicationToConfirm = '';
      roundStatus.textContent = '';
      renderRound();
    };
  });
  previous.onclick = () => move(-1);
  next.onclick = () => move(1);
  launch.onclick = () => {
    scope = 'due';
    selectedStay = '';
    roundStatus.textContent = '';
    round.showModal();
    renderRound(true);
    void refresh();
  };
  round.addEventListener('close', () => { portraitKey = ''; medicationToConfirm = ''; (launch.disabled ? summary : launch).focus(); });
  list.onclick = async event => {
    if (event.target.closest('[data-cancel-medication]')) {
      medicationToConfirm = '';
      renderRound(true);
      return;
    }
    const button = event.target.closest('[data-care-done]');
    const task = remaining().find(row => row.eventId === button?.dataset.careDone);
    if (!task || saving || reading || scheduleUnavailable) return;
    if (task.eventId === uncertainTask) {
      roundStatus.textContent = 'Checking saved activity…';
      button.disabled = true;
      const loaded = await refresh();
      if (loaded) uncertainTask = '';
      roundStatus.textContent = !loaded ? 'Could not check saved activity. Try checking again.' :
        tasks.some(row => row.eventId === task.eventId && row.completedAt) ? 'Saved.' :
        'No completion was found for this activity. Review it before recording.';
      renderRound(true);
      return;
    }
    if (task.type === 'medication' && task.eventId !== medicationToConfirm) {
      medicationToConfirm = task.eventId;
      renderRound(true);
      return;
    }
    saving = true;
    roundStatus.textContent = 'Saving…';
    renderRound();
    try {
      const {event:receipt} = await request('complete_scheduled_care', {
        stayId:task.stayId, dogId:task.dogId, eventId:task.eventId, medicationConfirmed:task.type === 'medication'
      }, true);
      if (receipt?.eventId !== task.eventId || receipt?.stayId !== task.stayId || receipt?.dogId !== task.dogId || !receipt.recordedAt) {
        throw Error('Care activity could not be confirmed.');
      }
      task.completedAt = receipt.recordedAt;
      for (const other of tasks) {
        if (other.stayId === task.stayId && other.dogId === task.dogId && other.type === task.type &&
            (!other.lastActivity || other.lastActivity.recordedAt <= receipt.recordedAt)) {
          other.lastActivity = {eventId:receipt.eventId, recordedAt:receipt.recordedAt, note:receipt.note ?? null};
        }
      }
      updateScheduleSummary();
      roundStatus.textContent = 'Saved.';
    } catch (error) {
      uncertainTask = task.eventId;
      roundStatus.textContent = 'Save could not be confirmed. Check saved activity before continuing.';
    } finally {
      saving = false;
      medicationToConfirm = '';
      renderRound(round.open);
      if (readAgain) { readAgain = false; void refresh(); }
    }
  };
  window.addEventListener('waffle:manual-refresh',()=>refresh(true));
  window.addEventListener('waffle:stay-operation-updated',refresh);
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,60000);
  void refresh();

  const arrivals = document.createElement('details');
  arrivals.className = 'palz-care-schedule palz-before-arrival';
  arrivals.dataset.palzTodayWork = '0';
  arrivals.hidden = true;
  arrivals.innerHTML = `
    <summary><span>Before arrival</span><span class="palz-before-arrival-count"></span></summary>
    <ul class="palz-before-arrival-list" role="list"></ul>`;
  todayCare.after(arrivals);
  const arrivalSummary = arrivals.querySelector('summary');
  const arrivalCount = arrivals.querySelector('.palz-before-arrival-count');
  const arrivalList = arrivals.querySelector('.palz-before-arrival-list');
  const arrivalCacheKey = 'today:prearrival-checks';
  const arrivalRefreshMs = 2 * 60 * 1000;
  let arrivalsPending = false, arrivalsQueued = false, hasFreshArrivals = false, lastArrivalMarkup = '';
  function showArrivals(checks) {
    arrivals.hidden = !checks.length;
    arrivals.dataset.palzTodayWork = String(checks.length);
    window.updatePalzTodayActionsAlert?.();
    const countLabel = checks.length + ' to review';
    if (arrivalCount.textContent !== countLabel) arrivalCount.textContent = countLabel;
    const markup = checks.map(check => {
      const identity = new URLSearchParams({stayKey:check.stayKey,stayId:check.stayId,dogId:check.dogId,pet:check.dogName});
      const linkFor = target => 'directory.html?' + identity + (target ? '&prearrival=' + target : '');
      const targets = check.needs.map(need => arrivalTargets.get(need));
      const href = linkFor(targets.find(Boolean));
      const arrivalDate = window.v10FormatDateLabel(check.startDate);
      return `<li class="palz-before-arrival-row">
        <div class="palz-before-arrival-guest">
          <strong>${esc(check.dogName)}</strong>
          <time datetime="${esc(check.startDate)}">Arrives ${esc(arrivalDate)}</time>
        </div>
        <a class="wh-home-link palz-before-arrival-review" href="${esc(href)}" aria-label="Review ${esc(check.dogName)}, arriving ${esc(arrivalDate)}">Review</a>
        <ul class="palz-before-arrival-checks">${check.needs.map((need, index) => {
          const target = targets[index];
          return '<li>' + (target ? '<a href="' + esc(linkFor(target)) + '">' + esc(need) + '</a>' : esc(need)) + '</li>';
        }).join('')}</ul>
      </li>`;
    }).join('');
    if (markup !== lastArrivalMarkup) {
      const focusedLink = arrivalList.contains(document.activeElement) ? document.activeElement.href : '';
      arrivalList.innerHTML = markup;
      lastArrivalMarkup = markup;
      if (focusedLink && !arrivals.hidden) {
        const restored = [...arrivalList.querySelectorAll('a')].find(link => link.href === focusedLink);
        (restored || arrivalSummary).focus({preventScroll:true});
      }
    }
  }

  async function refreshArrivals() {
    if (arrivalsPending || document.hidden) return;
    arrivalsPending = true;
    const day = getLocalTodayDateString();
    try {
      const {checks} = await request('get_prearrival_checks', {background:true}, false, { maxAttempts: 2, timeoutMs: 15000 });
      if (!Array.isArray(checks) || arrivalsQueued || day !== getLocalTodayDateString()) return;
      hasFreshArrivals = true;
      showArrivals(checks);
      void putWaffleCachedResponse(arrivalCacheKey, {day, checks});
    } catch (_) { /* Keep the last displayed checklist if a refresh fails. */ }
    finally {
      arrivalsPending = false;
      if (arrivalsQueued) {
        arrivalsQueued = false;
        void refreshArrivals();
      }
    }
  }
  function arrivalDataChanged() {
    if (arrivalsPending) arrivalsQueued = true;
    else void refreshArrivals();
  }
  void getWaffleCachedResponse(arrivalCacheKey, arrivalRefreshMs).then(entry => {
    const saved = entry?.payload;
    if (!hasFreshArrivals && !arrivalsQueued && saved?.day === getLocalTodayDateString() && Array.isArray(saved.checks)) showArrivals(saved.checks);
  }).catch(() => {});
  window.addEventListener('waffle:stay-operation-updated',arrivalDataChanged);
  window.addEventListener('waffle:phase4-data-changed',arrivalDataChanged);
  window.addEventListener('waffle:boarding-data-updated',arrivalDataChanged);
  window.addEventListener('online',refreshArrivals);
  document.addEventListener('visibilitychange',() => { if (!document.hidden) void refreshArrivals(); });
  setInterval(refreshArrivals,arrivalRefreshMs);
  void refreshArrivals();
})();
