/* ============================================================
   WAFFLE HOUSE V11.1.13 — PROFILE DATES + PRIORITY/RECOVERY POLISH
   ============================================================ */

(function () {
  'use strict';

  const VERSION = '11.1.13';
  let pendingStayDateCard = null;
  let pendingExtension = null;
  let recoveryRecords = [];

  function pageName() {
    return String(window.WAFFLE_PAGE || document.body?.dataset?.wafflePage || 'calendar');
  }

  function esc(value) {
    if (typeof window.escapeDashboardHtml === 'function') {
      return window.escapeDashboardHtml(value == null ? '' : String(value));
    }
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showFeedback(title, body, kind) {
    if (typeof window.v1118ShowToast === 'function') {
      try {
        window.v1118ShowToast(title, body || '', { kind: kind || 'success', duration: 2600 });
        return;
      } catch (_) {}
    }
    if (body) console.info(title + ': ' + body);
  }

  function profileCardFromElement(element) {
    return element?.closest?.('.directory-card') || null;
  }

  function decorateStayDateLabels(root = document) {
    if (pageName() !== 'directory') return;
    root.querySelectorAll?.('.directory-card .directory-stay-dates').forEach(label => {
      const card = profileCardFromElement(label);
      if (!card?.dataset?.directoryStartDate || !card?.dataset?.directoryEndDate) return;
      label.classList.add('v11113-editable-stay-dates');
      label.setAttribute('role', 'button');
      label.setAttribute('tabindex', '0');
      label.setAttribute('title', 'Edit stay dates');
      label.setAttribute('aria-label', 'Edit stay dates');
    });
  }

  function ensureStayDatesModal() {
    let modal = document.getElementById('v11113StayDatesModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'v11113StayDatesModal';
    modal.className = 'v108-modal v11113-stay-dates-modal';
    modal.hidden = true;
    modal.innerHTML = `
      <div class="v108-modal-card v11113-stay-dates-card" role="dialog" aria-modal="true" aria-labelledby="v11113StayDatesTitle">
        <div class="care-stay-dialog-body">
          <div class="v108-modal-head v11113-sticky-head">
            <div>
              <small>STAY DATES</small>
              <h3 id="v11113StayDatesTitle">📅 Edit Stay Dates</h3>
              <p data-v11113-stay-dates-copy>Update this boarding stay.</p>
            </div>
            <button type="button" data-v11113-stay-dates-close aria-label="Close">×</button>
          </div>
          <div class="palz-booking-original" data-original-booking>
            <strong>Original booking</strong>
            <span data-original-booking-details></span>
            <span data-booking-date-changes role="status"></span>
          </div>
          <div class="v11113-stay-dates-fields">
            <label><span>Check-in date</span><input type="date" data-v11113-start-date></label>
            <label><span>Check-out date</span><input type="date" data-v11113-end-date></label>
          </div>
          <div class="v11113-stay-dates-fields" data-v11113-extension hidden>
            <label><span>Additional days</span><input type="number" min="1" step="1" inputmode="numeric" data-v11113-extra-days></label>
            <p data-v11113-extension-preview aria-live="polite"></p>
          </div>
          <section data-v11113-extension-price hidden>
            <h4>Price and balance</h4>
            <p data-extension-price-source></p>
            <details data-extension-shared>
              <summary>Use shared Sales</summary>
              <label>Owner access key <input type="password" autocomplete="current-password" data-extension-sales-key></label>
              <button type="button" data-extension-sales-load>Review shared price</button>
              <button type="button" data-extension-sales-local>Use browser Sales</button>
            </details>
            <label data-extension-fixed hidden>Fixed price
              <select data-extension-fixed-choice>
                <option value="">Choose how to handle the fixed price</option>
                <option value="keep">Keep the current total</option>
                <option value="change">Set a new fixed total</option>
              </select>
            </label>
            <label data-extension-new-total hidden>New total (AUD) <input type="number" min="0" step="0.01" inputmode="decimal"></label>
            <p data-extension-balance aria-live="polite"></p>
            <button type="button" data-extension-dates-only hidden>Continue with dates only</button>
          </section>
          <p class="palz-booking-overlap" data-booking-overlap role="status" hidden></p><div class="v11113-stay-dates-status" data-v11113-stay-dates-status aria-live="polite"></div>
        </div>
        <div class="v11113-stay-dates-actions">
          <button type="button" data-v11113-stay-dates-close>Cancel</button>
          <button type="button" class="is-primary" data-v11113-stay-dates-save>Save Dates</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', event => {
      if (event.target === modal || event.target.closest('[data-v11113-stay-dates-close]')) closeStayDatesModal();
    });
    modal.querySelector('[data-v11113-stay-dates-save]')?.addEventListener('click', saveStayDates);
    modal.querySelector('[data-v11113-extra-days]').addEventListener('input', () => updateExtensionPreview(modal));
    // WebKit may leave the bottom of a focused date field under the footer.
    const body = modal.querySelector('.care-stay-dialog-body');
    body.addEventListener('focusin', event => {
      const field = event.target;
      if (!field.matches('input')) return;
      const bottom = body.getBoundingClientRect().bottom;
      const overlap = field.getBoundingClientRect().bottom - bottom;
      if (overlap > 0) body.scrollTop += overlap + 8;
    });
    modal.addEventListener('input', event => {
      if (event.target.matches('[data-v11113-start-date], [data-v11113-end-date], [data-v11113-extra-days]')) updateOriginalBookingChanges(modal);
    });
    const price = modal.querySelector('[data-v11113-extension-price]');
    price.querySelector('[data-extension-sales-load]').onclick = () => {
      const key = price.querySelector('[data-extension-sales-key]');
      if (!key.value.trim()) { key.focus(); return; }
      const value = key.value.trim();
      key.value = '';
      void loadExtensionPrice(modal, value);
    };
    price.querySelector('[data-extension-sales-local]').onclick = () => loadExtensionPrice(modal);
    price.querySelector('[data-extension-dates-only]').onclick = () => {
      pendingExtension.price = {state:'ready',sale:null,key:''};
      updateExtensionPrice(modal, modal.querySelector('[data-v11113-end-date]').value);
    };
    price.addEventListener('input', event => {
      if (event.target.matches('[data-extension-fixed-choice], [data-extension-new-total] input')) {
        updateExtensionPrice(modal, modal.querySelector('[data-v11113-end-date]').value);
      }
    });
    modal.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeStayDatesModal();
      if (event.key === 'Enter' && event.target.matches('[data-v11113-extra-days]')) {
        event.preventDefault();
        saveStayDates();
      }
    });
    return modal;
  }

  function updateExtensionPreview(modal) {
    const days = Number(modal.querySelector('[data-v11113-extra-days]').value);
    let date = '';
    if (pendingExtension && Number.isSafeInteger(days) && days > 0) {
      const end = new Date(pendingExtension.endDate + 'T00:00:00Z');
      end.setUTCDate(end.getUTCDate() + days);
      if (Number.isFinite(end.getTime()) && end.getUTCFullYear() <= 9999) date = end.toISOString().slice(0, 10);
    }
    modal.querySelector('[data-v11113-end-date]').value = date;
    const preview = modal.querySelector('[data-v11113-extension-preview]');
    preview.textContent = date ? 'New check-out date · ' + new Intl.DateTimeFormat('en-AU', {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'
    }).format(new Date(date + 'T00:00:00Z')) : '';
    const core = window.WAFFLE_PHASE4_CORE;
    const firstAddedDate = pendingExtension && core?.addDays(pendingExtension.endDate, 1);
    core?.renderBookingOverlap?.(firstAddedDate, date, pendingExtension?.dogName,
      modal.querySelector('[data-booking-overlap]'), pendingExtension?.stayId);
    updateExtensionPrice(modal, date);
    return date;
  }

  async function loadExtensionPrice(modal, key = '') {
    const extension = pendingExtension, price = {key,state:'loading'};
    if (!extension || extension.saved) return;
    extension.price = price;
    const endDate = () => modal.querySelector('[data-v11113-end-date]').value;
    modal.querySelector('[data-extension-fixed-choice]').value = '';
    modal.querySelector('[data-extension-new-total] input').value = '';
    updateExtensionPrice(modal,endDate());
    try {
      price.sale = await window.PALZ_SALES.readExtensionSale(extension.stayId,key);
      price.state = 'ready';
    } catch (error) {
      price.state = 'error';
      price.error = window.PALZ_SALES ? error.message : 'Sales is unavailable.';
    }
    if (pendingExtension === extension && extension.price === price) updateExtensionPrice(modal,endDate());
  }

  function updateExtensionPrice(modal, date) {
    const extension = pendingExtension, price = extension?.price;
    if (!price || extension.saved) return null;
    const host = modal.querySelector('[data-v11113-extension-price]');
    const choice = host.querySelector('[data-extension-fixed-choice]').value;
    const fixed = price.sale?.priceType === 'fixed';
    const amount = host.querySelector('[data-extension-new-total]');
    const summary = host.querySelector('[data-extension-balance]');
    const save = modal.querySelector('[data-v11113-stay-dates-save]');
    const source = host.querySelector('[data-extension-price-source]');
    source.textContent = price.key ? 'Shared Sales' : 'Browser Sales';
    host.querySelector('[data-extension-fixed]').hidden = !fixed;
    amount.hidden = !fixed || choice !== 'change';
    host.querySelector('[data-extension-dates-only]').hidden = price.state !== 'error';
    const waiting = price.state === 'loading';
    host.querySelectorAll('[data-extension-sales-load], [data-extension-sales-local]').forEach(button => { button.disabled = waiting; });
    let quote = null;
    let message = waiting ? 'Loading price…' : price.error || '';
    if (price.state === 'ready') {
      if (!price.sale) message = 'The extension will save the new dates only.';
      else if (!date) message = 'Enter the additional days to review the price.';
      else {
        try {
          quote = window.PALZ_SALES.quoteExtension(extension,date,price.sale,
            fixed && choice === 'change' ? amount.querySelector('input').value : undefined);
          message = `${quote.currentTotal} → ${quote.total} total · ${quote.currentBalance} → ${quote.balance} balance`;
        } catch (error) { message = error.message; }
      }
    }
    summary.textContent = message;
    save.disabled = !date || waiting || price.state !== 'ready' || !!price.sale && (!quote || fixed && !choice);
    return quote;
  }

  async function finishExtensionPrice(modal) {
    const extension = pendingExtension;
    if (!extension?.saved || !extension.quote) return true;
    try {
      await window.PALZ_SALES.saveExtensionSale(extension.stayId,extension.price.sale,extension.quote,extension.price.key,extension.changeId);
      extension.quote = null;
      return true;
    } catch (error) {
      const status = modal.querySelector('[data-v11113-stay-dates-status]');
      status.textContent = `Stay extended. Sales still needs attention. ${error.message}`;
      status.className = 'v11113-stay-dates-status is-error';
      const button = modal.querySelector('[data-v11113-stay-dates-save]');
      button.disabled = false;
      button.textContent = 'Retry price update';
      extension.saving = false;
      const done = modal.querySelector('.v11113-stay-dates-actions [data-v11113-stay-dates-close]');
      done.textContent = 'Done';
      done.focus();
      return false;
    }
  }

  function shortBookingDate(date) {
    return new Intl.DateTimeFormat('en-AU', {day:'numeric', month:'short', year:'numeric', timeZone:'UTC'})
      .format(new Date(date + 'T00:00:00Z'));
  }

  function updateOriginalBookingChanges(modal) {
    const original = modal.querySelector('[data-original-booking]');
    const changes = [];
    for (const [field, label, value] of [
      ['start', 'Check-in', original.dataset.start],
      ['end', 'Check-out', original.dataset.end]
    ]) {
      const input = modal.querySelector('[data-v11113-' + field + '-date]');
      const changed = Boolean(input.value && input.value !== value);
      input.classList.toggle('palz-booking-date-changed', changed);
      if (changed) changes.push(label + ': ' + shortBookingDate(value) + ' → ' + shortBookingDate(input.value));
    }
    modal.querySelector('[data-booking-date-changes]').textContent = changes.join(' · ');
  }

  function openStayDatesModal(card, trigger) {
    const fromRoster = Boolean(trigger?.matches('[data-v11113-roster-extend]'));
    if (!card || card.dataset.v1082PastStay === 'true' || trigger?.disabled) return;
    if (fromRoster ? window.v110OperationDisplayState?.(card)?.code !== 'checked_in' : !card.classList.contains('is-profile-active')) return;
    const startDate = String(card.dataset.directoryStartDate || card.dataset.startDate || '').trim();
    const endDate = String(card.dataset.directoryEndDate || card.dataset.endDate || startDate).trim();
    if (!Number.isFinite(Date.parse(startDate + 'T00:00:00Z')) || !Number.isFinite(Date.parse(endDate + 'T00:00:00Z'))) return;
    pendingStayDateCard = card;
    pendingExtension = trigger?.matches('[data-v11113-extend-stay]')
      ? { startDate, endDate, dogName: card.dataset.directoryDogName || card.dataset.dogName || '', trigger, fromRoster, stayId: card.dataset.directoryStayId, dogId: card.dataset.directoryDogId, stayKey: card.dataset.directoryStayKey }
      : null;
    const modal = ensureStayDatesModal();
    const dogName = String(card.dataset.directoryDogName || card.dataset.dogName || 'this dog').trim();
    modal.querySelector('#v11113StayDatesTitle').textContent = pendingExtension ? 'Extend stay' : 'Edit Stay Dates';
    modal.querySelector('[data-v11113-extension]').hidden = !pendingExtension;
    const price = modal.querySelector('[data-v11113-extension-price]');
    price.hidden = !pendingExtension;
    price.querySelector('details').open = false;
    price.querySelector('[data-extension-sales-key]').value = '';
    price.inert = false;
    modal.querySelector('[data-v11113-extra-days]').disabled = false;
    modal.querySelector('[data-v11113-start-date]').closest('.v11113-stay-dates-fields').hidden = Boolean(pendingExtension);
    modal.querySelector('[data-v11113-stay-dates-copy]').textContent = pendingExtension
      ? `Add days to ${dogName}'s scheduled check-out.`
      : `Update ${dogName}'s boarding dates. Linked Care and intake records will follow the new stay dates.`;
    modal.querySelector('[data-v11113-start-date]').value = startDate;
    modal.querySelector('[data-v11113-end-date]').value = endDate;
    const original = modal.querySelector('[data-original-booking]');
    original.dataset.start = startDate;
    original.dataset.end = endDate;
    original.querySelector('[data-original-booking-details]').textContent =
      [dogName, card.dataset.v1088OwnerName, shortBookingDate(startDate) + ' – ' + shortBookingDate(endDate)].filter(Boolean).join(' · ');
    modal.querySelector('[data-v11113-stay-dates-status]').textContent = '';
    modal.querySelector('[data-booking-overlap]').hidden = true;
    modal.querySelector('.v11113-stay-dates-actions [data-v11113-stay-dates-close]').textContent = 'Cancel';
    if (pendingExtension) {
      modal.querySelector('[data-v11113-extra-days]').value = '1';
      updateExtensionPreview(modal);
    }
    updateOriginalBookingChanges(modal);
    const saveButton = modal.querySelector('[data-v11113-stay-dates-save]');
    saveButton.disabled = false;
    saveButton.textContent = pendingExtension ? 'Extend stay' : 'Save Dates';
    modal.hidden = false;
    if (pendingExtension) void loadExtensionPrice(modal);
    setTimeout(() => modal.querySelector(pendingExtension ? '[data-v11113-extra-days]' : '[data-v11113-start-date]')?.focus(), 40);
  }

  function closeStayDatesModal() {
    const modal = document.getElementById('v11113StayDatesModal');
    if (pendingExtension ? pendingExtension.saving : modal?.querySelector('[data-v11113-stay-dates-save]').disabled) return;
    if (modal) modal.hidden = true;
    if (pendingExtension?.saved) {
      window.location.href = pendingExtension.saved;
      return;
    }
    pendingExtension?.trigger.focus();
    pendingExtension = null;
    pendingStayDateCard = null;
  }

  async function saveStayDates() {
    const card = pendingStayDateCard;
    const modal = ensureStayDatesModal();
    const saveButton = modal.querySelector('[data-v11113-stay-dates-save]');
    if (saveButton.disabled) return;
    if (pendingExtension?.saved) {
      pendingExtension.saving = true;
      saveButton.disabled = true;
      if (await finishExtensionPrice(modal)) window.location.href = pendingExtension.saved;
      return;
    }
    if (!card || typeof window.sendPayloadToAppsScript !== 'function') return;
    const startDate = String(modal.querySelector('[data-v11113-start-date]')?.value || '').trim();
    const endDate = pendingExtension ? updateExtensionPreview(modal) : String(modal.querySelector('[data-v11113-end-date]')?.value || '').trim();
    const status = modal.querySelector('[data-v11113-stay-dates-status]');
    const dogName = String(card.dataset.directoryDogName || card.dataset.dogName || '').trim();
    const originalStartDate = String(card.dataset.directoryStartDate || card.dataset.startDate || '').trim();
    const originalEndDate = String(card.dataset.directoryEndDate || card.dataset.endDate || originalStartDate).trim();
    const sourceRow = Number(card.dataset.directorySourceRow || 0);
    const stayId = String(card.dataset.directoryStayId || '').trim();
    const dogId = String(card.dataset.directoryDogId || '').trim();
    const breed = String(
      card.dataset.v1088Breed ||
      card.querySelector('.directory-primary-breed')?.textContent ||
      ''
    ).trim();
    const ownerName = String(
      card.dataset.v1088OwnerName ||
      card.querySelector('[data-directory-edit-field="ownerName"]')?.dataset?.directoryCurrentValue ||
      ''
    ).trim();
    const phone = String(
      card.dataset.v1088Phone ||
      card.querySelector('[data-directory-edit-field="phone"]')?.dataset?.directoryCurrentValue ||
      ''
    ).trim();

    if (saveButton.disabled) return;
    if (pendingExtension) {
      const extension = pendingExtension;
      const sameStay = originalStartDate === extension.startDate && originalEndDate === extension.endDate &&
        card.dataset.directoryStayId === extension.stayId && card.dataset.directoryDogId === extension.dogId &&
        card.dataset.directoryStayKey === extension.stayKey;
      const stillCheckedIn = !extension.fromRoster || window.v110OperationDisplayState?.(card)?.code === 'checked_in';
      // The roster may rebuild its action buttons while the same stay remains selected.
      const currentTrigger = extension.fromRoster ? card.querySelector('[data-v11113-roster-extend]') : extension.trigger;
      if (!currentTrigger?.isConnected || currentTrigger.disabled || card.dataset.v1082PastStay === 'true' || !sameStay || !stillCheckedIn) {
        status.textContent = 'This stay changed. Close this window and review the stay before trying again.';
        status.className = 'v11113-stay-dates-status is-error';
        return;
      }
    }
    if (!startDate || !endDate) {
      status.textContent = pendingExtension ? 'Enter a valid whole number of additional days.' : 'Choose both dates.';
      status.className = 'v11113-stay-dates-status is-error';
      return;
    }
    if (endDate < startDate) {
      status.textContent = 'Check-out date cannot be before check-in date.';
      status.className = 'v11113-stay-dates-status is-error';
      return;
    }

    if (pendingExtension) {
      pendingExtension.quote = updateExtensionPrice(modal,endDate);
      if (saveButton.disabled) return;
      pendingExtension.changeId = crypto.randomUUID();
      pendingExtension.saving = true;
      modal.querySelector('[data-v11113-extension-price]').inert = true;
      modal.querySelector('[data-v11113-extra-days]').disabled = true;
    }

    saveButton.disabled = true;
    saveButton.textContent = 'Saving…';
    status.textContent = 'Updating the stay and linked Care records…';
    status.className = 'v11113-stay-dates-status is-saving';

    try {
      const response = await window.sendPayloadToAppsScript({
        action: 'update_boarding_dates',
        stayId,
        stayIdentityVersion: 1,
        dogId,
        dogName,
        originalDogName: dogName,
        originalStartDate,
        originalEndDate,
        sourceRow: sourceRow >= 2 ? sourceRow : '',
        stayKey: String(card.dataset.directoryStayKey || card.dataset.stayKey || '').trim(),
        breed,
        ownerName,
        phone,
        startDate,
        endDate,
        source: pendingExtension ? 'Extend stay' : 'Dog Profile'
      });
      if (!response || response.result !== 'success') throw new Error(response?.error || 'Stay dates could not be updated.');
      const savedStayId = String(response?.stayId || response?.booking?.stayId || stayId).trim();
      if (savedStayId) {
        const displayEnd = new Date(`${endDate}T00:00:00`);
        displayEnd.setDate(displayEnd.getDate() + 1);
        const displayEndDate = `${displayEnd.getFullYear()}-${String(displayEnd.getMonth() + 1).padStart(2, '0')}-${String(displayEnd.getDate()).padStart(2, '0')}`;
        const overlay = {
          id: `stable_${savedStayId}`, title: dogName, start: startDate, end: displayEndDate, allDay: true,
          extendedProps: { isPotential: false, isMeetGreet: false, stayId: savedStayId, dogId, dogName, breed, owner: ownerName, ownerName, phone, rawStartDate: startDate, rawEndDate: endDate, pendingOriginalStartDate: originalStartDate, pendingOriginalEndDate: originalEndDate, bookingType: 'Confirmed Boarding', dateUpdatePending: true }
        };
        try {
          const local = JSON.parse(localStorage.getItem('temporaryConfirmedStays') || '[]');
          const retained = (Array.isArray(local) ? local : []).filter(event => String(event?.extendedProps?.stayId || '').trim().toLowerCase() !== savedStayId.toLowerCase());
          retained.push(overlay);
          localStorage.setItem('temporaryConfirmedStays', JSON.stringify(retained));
        } catch (_) {}
      }
      if (typeof window.invalidateWaffleClientCaches === 'function') {
        try { await window.invalidateWaffleClientCaches(['directory', 'audit']); }
        catch (error) { console.warn('Stay saved. The Care cache could not be refreshed.', error); }
      }
      let nextStayKey = '';
      if (response?.booking?.stayKey) nextStayKey = String(response.booking.stayKey);
      if (!nextStayKey && typeof window.v110MakeStayKey === 'function') {
        try { nextStayKey = window.v110MakeStayKey(dogName, startDate, endDate); } catch (_) {}
      }
      const nextStayId = String(response?.stayId || response?.booking?.stayId || stayId).trim();
      const fromRoster = pendingExtension?.fromRoster;
      const destination = fromRoster ? 'directory.html' : nextStayId
        ? `directory.html?stayId=${encodeURIComponent(nextStayId)}&stayKey=${encodeURIComponent(nextStayKey)}`
        : nextStayKey ? `directory.html?stayKey=${encodeURIComponent(nextStayKey)}` : 'directory.html';
      if (pendingExtension) {
        pendingExtension.saved = destination;
        if (pendingExtension.quote) status.textContent = 'Stay dates saved. Updating Sales…';
        if (!await finishExtensionPrice(modal)) return;
      }
      status.textContent = 'Saved ✓';
      status.className = 'v11113-stay-dates-status is-success';
      showFeedback('Saved ✓', 'Stay dates updated.', 'success');
      setTimeout(() => { window.location.href = destination; }, 550);
    } catch (error) {
      status.textContent = error?.message || String(error);
      status.className = 'v11113-stay-dates-status is-error';
      saveButton.disabled = false;
      saveButton.textContent = pendingExtension ? 'Extend stay' : 'Save Dates';
      if (pendingExtension) {
        pendingExtension.saving = false;
        modal.querySelector('[data-v11113-extension-price]').inert = false;
        modal.querySelector('[data-v11113-extra-days]').disabled = false;
        updateExtensionPrice(modal,endDate);
      }
    }
  }

  function movePriorityIntoNotifications() {
    if (pageName() !== 'calendar') return;
    const panel = document.getElementById('v1118AttentionPanel');
    if (!panel) return;
    let modal = document.getElementById('waffleNotificationModal');
    if (!modal && typeof window.ensureWaffleNotificationModal === 'function') {
      try { modal = window.ensureWaffleNotificationModal(); } catch (_) {}
    }
    const feed = modal?.querySelector('[data-notification-feed]');
    if (!feed?.parentElement) return;
    panel.classList.add('v11113-notification-priority');
    if (panel.parentElement !== feed.parentElement || panel.nextElementSibling !== feed) {
      feed.parentElement.insertBefore(panel, feed);
    }
  }

  function wrapNotificationOpen() {
    const base = window.openWaffleNotificationCentre;
    if (typeof base !== 'function' || base.v11113Wrapped) return;
    const wrapped = function () {
      const result = base.apply(this, arguments);
      setTimeout(movePriorityIntoNotifications, 0);
      setTimeout(movePriorityIntoNotifications, 120);
      return result;
    };
    wrapped.v11113Wrapped = true;
    window.openWaffleNotificationCentre = wrapped;
  }

  function wrapOperationsRender() {
    const base = window.renderV10OperationsHome;
    if (typeof base !== 'function' || base.v11113PriorityWrapped) return;
    const wrapped = function () {
      const result = base.apply(this, arguments);
      setTimeout(movePriorityIntoNotifications, 35);
      setTimeout(movePriorityIntoNotifications, 180);
      return result;
    };
    wrapped.v11113PriorityWrapped = true;
    wrapped.v11111MeetResilienceWrapped = base.v11111MeetResilienceWrapped;
    wrapped.v11110MeetPriorityWrapped = base.v11110MeetPriorityWrapped;
    wrapped.v1118Wrapped = base.v1118Wrapped;
    window.renderV10OperationsHome = wrapped;
  }

  function moveSyncIntoCalendarToolbar() {
    if (pageName() !== 'calendar') return;
    const button = document.getElementById('manualRefreshBtn');
    if (!button) return;
    const toolbar = document.querySelector('#calendar .fc-header-toolbar');
    const slot = toolbar?.querySelector('.fc-toolbar-chunk:last-child');
    if (!slot) return;
    button.classList.add('v11113-calendar-sync-button');
    button.removeAttribute('style');
    if (button.parentElement !== slot) slot.appendChild(button);
    const legacy = document.querySelector('#calendarTabPanel > .search-container');
    if (legacy) {
      legacy.hidden = true;
      legacy.style.display = 'none';
      legacy.setAttribute('aria-hidden', 'true');
    }
  }

  // Compatibility hook: date-specific Care status labels now wrap without shortening.
  function shortenArrivingBadges() {}

  function wrapDirectoryRender() {
    const base = window.applyGuestDirectoryResponse;
    if (typeof base !== 'function' || base.v11113Wrapped) return;
    const wrapped = function () {
      const result = base.apply(this, arguments);
      setTimeout(() => {
        decorateStayDateLabels();
        shortenArrivingBadges();
      }, 35);
      return result;
    };
    wrapped.v11113Wrapped = true;
    wrapped.v11112RequestSourceWrapped = base.v11112RequestSourceWrapped;
    wrapped.v11111PhoneWrapped = base.v11111PhoneWrapped;
    wrapped.v1119PastCheckoutWrapped = base.v1119PastCheckoutWrapped;
    wrapped.v1118Wrapped = base.v1118Wrapped;
    window.applyGuestDirectoryResponse = wrapped;
  }

  function formatRecoveryDate(value) {
    const date = new Date(value || '');
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('en-AU', {
      day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
    });
  }

  function hideLegacyRecoveryPanel() {
    if (pageName() !== 'audit') return;
    document.querySelectorAll('[data-v1115-recovery-panel]').forEach(panel => {
      panel.hidden = true;
      panel.classList.add('v11113-inline-recovery-hidden');
    });
  }

  function ensureRecoveryButton() {
    if (pageName() !== 'audit') return null;
    const refresh = document.getElementById('refreshAuditBtn');
    if (!refresh) return null;
    let actions = refresh.closest('.v11113-audit-header-actions');
    if (!actions) {
      actions = document.createElement('div');
      actions.className = 'v11113-audit-header-actions';
      refresh.parentElement.insertBefore(actions, refresh);
      actions.appendChild(refresh);
    }
    let button = document.getElementById('v11113RecoveryButton');
    if (!button) {
      button = document.createElement('button');
      button.id = 'v11113RecoveryButton';
      button.type = 'button';
      button.className = 'audit-refresh-btn v11113-recovery-button';
      button.innerHTML = '🗑️ Recovery <span data-v11113-recovery-count hidden></span>';
      button.addEventListener('click', openRecoveryModal);
      actions.appendChild(button);
    }
    return button;
  }

  function ensureRecoveryModal() {
    let modal = document.getElementById('v11113RecoveryModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'v11113RecoveryModal';
    modal.className = 'v108-modal v11113-recovery-modal';
    modal.hidden = true;
    modal.innerHTML = `
      <div class="v108-modal-card v11113-recovery-card" role="dialog" aria-modal="true" aria-labelledby="v11113RecoveryTitle">
        <div class="v108-modal-head v11113-sticky-head">
          <div>
            <small>RECOVERY</small>
            <h3 id="v11113RecoveryTitle">🗑️ Deleted Dog Profiles</h3>
            <p>Recover a deleted dog profile and its linked owner data. Recovery creates a new Audit Log entry.</p>
          </div>
          <button type="button" data-v11113-recovery-close aria-label="Close">×</button>
        </div>
        <div class="v11113-recovery-list" data-v11113-recovery-list>
          <div class="v11113-recovery-loading">Loading deleted profiles…</div>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener('click', event => {
      if (event.target === modal || event.target.closest('[data-v11113-recovery-close]')) {
        modal.hidden = true;
        return;
      }
      const recover = event.target.closest('[data-v11113-recover-profile]');
      if (recover) recoverProfile(recover).catch(error => console.error(error));
    });
    return modal;
  }

  function renderRecoveryModal() {
    const modal = ensureRecoveryModal();
    const host = modal.querySelector('[data-v11113-recovery-list]');
    const button = ensureRecoveryButton();
    const badge = button?.querySelector('[data-v11113-recovery-count]');
    if (badge) {
      badge.hidden = recoveryRecords.length === 0;
      badge.textContent = String(recoveryRecords.length);
    }
    if (!recoveryRecords.length) {
      host.innerHTML = `
        <div class="v11113-recovery-empty">
          <span>✓</span><strong>No deleted dog profiles</strong><small>Recoverable deletions will appear here.</small>
        </div>`;
      return;
    }
    host.innerHTML = recoveryRecords.map(record => `
      <article class="v11113-recovery-item">
        <div>
          <strong>🐾 ${esc(record.dogName || 'Deleted dog')}</strong>
          <span>${esc(record.deletedBreed || '')}${record.deletedOwnerName ? `${record.deletedBreed ? ' · ' : ''}Owner: ${esc(record.deletedOwnerName)}` : ''}</span>
          <small>Deleted ${esc(formatRecoveryDate(record.deletedAt || record.timestamp))}</small>
        </div>
        <button type="button" data-v11113-recover-profile="${esc(record.deletionId || record.reference || '')}" data-v11113-recover-dog="${esc(record.dogName || '')}">↩ Recover</button>
      </article>`).join('');
  }

  async function loadRecoveryRecords(force = false) {
    if (pageName() !== 'audit' || typeof window.queryAppsScript !== 'function') return;
    if (recoveryRecords.length && !force) {
      renderRecoveryModal();
      return;
    }
    try {
      const response = await window.queryAppsScript({ action: 'get_audit_log', limit: 500 }, {
        maxAttempts: 2, timeoutMs: 30000, dedupe: false
      });
      recoveryRecords = Array.isArray(response?.records)
        ? response.records.filter(record => record && record.recoverable === true && (record.deletionId || record.reference))
        : [];
      renderRecoveryModal();
    } catch (error) {
      const host = ensureRecoveryModal().querySelector('[data-v11113-recovery-list]');
      host.innerHTML = `<div class="v11113-recovery-error">${esc(error?.message || 'Recovery list could not be loaded.')}</div>`;
    }
  }

  function openRecoveryModal() {
    const modal = ensureRecoveryModal();
    modal.hidden = false;
    loadRecoveryRecords(true).catch(error => console.error(error));
  }

  async function recoverProfile(button) {
    if (!button || typeof window.sendPayloadToAppsScript !== 'function') return;
    const deletionId = String(button.dataset.v11113RecoverProfile || '').trim();
    const dogName = String(button.dataset.v11113RecoverDog || 'this dog').trim();
    if (!deletionId) return;
    if (!window.confirm(`Recover ${dogName}'s deleted profile and linked owner data?`)) return;

    button.disabled = true;
    button.textContent = 'Recovering…';
    try {
      const result = await window.sendPayloadToAppsScript({
        action: 'restore_dog_profile',
        deletionId,
        actor: 'Web App User'
      });
      if (!result || result.result !== 'success') throw new Error(result?.error || 'Recovery failed.');
      if (typeof window.invalidateWaffleClientCaches === 'function') {
        await window.invalidateWaffleClientCaches(['directory', 'audit', 'reminders']);
      }
      showFeedback('Recovered ✓', `${result.dogName || dogName} has been restored.`, 'success');
      await loadRecoveryRecords(true);
      if (typeof window.loadAuditLog === 'function') {
        try { await window.loadAuditLog({ force: true }); } catch (_) {}
      }
    } catch (error) {
      button.disabled = false;
      button.textContent = '↩ Recover';
      window.alert('Dog profile could not be recovered.\n\n' + (error?.message || String(error)));
    }
  }

  function wireAuditRefresh() {
    const refresh = document.getElementById('refreshAuditBtn');
    if (!refresh || refresh.dataset.v11113RecoveryRefresh === 'true') return;
    refresh.dataset.v11113RecoveryRefresh = 'true';
    refresh.addEventListener('click', () => {
      setTimeout(() => loadRecoveryRecords(true).catch(() => {}), 250);
      setTimeout(hideLegacyRecoveryPanel, 500);
    });
  }

  function wireClicks() {
    if (window.v11113ClicksWired) return;
    window.v11113ClicksWired = true;
    document.addEventListener('click', event => {
      const dates = event.target.closest('.v11113-editable-stay-dates, [data-v11113-extend-stay]');
      if (!dates) return;
      const card = profileCardFromElement(dates);
      if (!card) return;
      event.preventDefault();
      event.stopPropagation();
      openStayDatesModal(card, dates);
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const dates = event.target.closest?.('.v11113-editable-stay-dates');
      if (!dates) return;
      const card = profileCardFromElement(dates);
      if (!card?.classList.contains('is-profile-active')) return;
      event.preventDefault();
      openStayDatesModal(card);
    });
  }

  function reconcile() {
    const page = pageName();
    if (page === 'calendar') {
      wrapOperationsRender();
      wrapNotificationOpen();
      movePriorityIntoNotifications();
      moveSyncIntoCalendarToolbar();
    }
    if (page === 'directory') {
      wrapDirectoryRender();
      decorateStayDateLabels();
      shortenArrivingBadges();
    }
    if (page === 'audit') {
      hideLegacyRecoveryPanel();
      ensureRecoveryButton();
      ensureRecoveryModal();
      wireAuditRefresh();
    }
  }

  function start() {
    wireClicks();
    ensureStayDatesModal();
    reconcile();
    [250, 700, 1400, 2600].forEach(delay => setTimeout(reconcile, delay));
    if (pageName() === 'audit') {
      [450, 1250].forEach(delay => setTimeout(() => {
        hideLegacyRecoveryPanel();
        loadRecoveryRecords(false).catch(() => {});
      }, delay));
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) setTimeout(reconcile, 30);
    });
    window.addEventListener('pageshow', () => setTimeout(reconcile, 30));

    window.WAFFLE_V11113 = {
      version: VERSION,
      movePriorityIntoNotifications,
      moveSyncIntoCalendarToolbar,
      shortenArrivingBadges,
      loadRecoveryRecords
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
