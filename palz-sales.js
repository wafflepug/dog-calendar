(() => {
  'use strict';
  const storageKey = 'palz-stay:sales:v1';
  const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
  const dates = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date());
  const validId = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value || '');
  const money = cents => currency.format(cents / 100);
  const paymentAmount = item => item.kind === 'refund' ? -item.cents : item.cents;
  const paid = record => record?.payments.reduce((sum, item) => sum + paymentAmount(item), 0) || 0;
  const stayNights = stay => Math.max(1, Math.round((Date.parse(stay.endDate) - Date.parse(stay.startDate)) / 86400000));
  const stayDates = stay => dates.format(new Date(stay.startDate)) + ' – ' + dates.format(new Date(stay.endDate));
  const cents = value => /^\d{1,6}(?:\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : 0;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const paymentMethods = ['Bank transfer', 'Cash', 'Other', 'Marketplace payout'];
  const recent = new Map();
  const masterPage = document.querySelector('[data-sales-master-page]');
  const portraits = new Map();
  let dialog, editorPopup, opener, chosenId = '', month = today().slice(0, 7), mode = 'price';
  let paymentEdit = null;
  let editorRevision = '';
  let showing = 'due', calendarMonth = '', isMaster = false, masterCsv;
  let sharedRecords = null, sharedKey = '', committing = false;
  let failedCommit = null;

  function readLocal() {
    const records = JSON.parse(localStorage.getItem(storageKey) || '{}');
    if (!records || typeof records !== 'object' || Array.isArray(records)) throw Error('Sales records could not be read.');
    return records;
  }

  function read() { return sharedRecords || readLocal(); }

  async function sharedRequest(operation, extra = {}, key = sharedKey) {
    const endpoint = masterPage?.dataset.photoEndpoint || window.WAFFLE_MAINTENANCE_GATE?.endpoint;
    if (!endpoint) throw Error('Shared Sales is unavailable on this page.');
    const response = await fetch(endpoint, {method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',
      body:new URLSearchParams({action:'private_sales',payloadJson:JSON.stringify({operation,key,...extra})})});
    const result = await response.json();
    if (!response.ok || result.result !== 'success' || !result.records) throw Error(result.error || 'Shared Sales is unavailable.');
    return result.records;
  }

  const revisionFor = record => record?.revision || (record ? 'browser' : '');

  async function commitSales(entries) {
    if (committing) throw Error('A Sales update is already saving.');
    committing = true;
    try {
      const sameChange = sharedRecords && failedCommit && failedCommit.entries === JSON.stringify(entries);
      const changeId = sameChange ? failedCommit.changeId : crypto.randomUUID();
      if (sharedRecords) {
        // Keep the original ID only in memory while the user retries this edit.
        failedCommit = {entries:JSON.stringify(entries), changeId};
        sharedRecords = await sharedRequest('commit', {entries, changeId});
        failedCommit = null;
      } else {
        const write = () => {
          const records = readLocal();
          for (const entry of entries) {
            if (revisionFor(records[entry.stayId]) !== entry.expectedRevision) throw Error('Sales changed in another tab. Review the entries again.');
            records[entry.stayId] = {...entry.record,revision:changeId};
          }
          localStorage.setItem(storageKey, JSON.stringify(records));
        };
        if (navigator.locks) await navigator.locks.request(storageKey, write);
        else write();
      }
      updateLinks();
    } finally { committing = false; }
  }

  const csvColumns = ['Stay ID','Revision','Pet','Check-in','Check-out','Payment source','Price type','Price (AUD)','Due date','Expenses (AUD)','Bookkeeping note'];
  const reportColumns = ['Total (AUD)','Received (AUD)','Balance (AUD)'];
  const dollars = value => ((value || 0) / 100).toFixed(2);

  function spreadsheetDate(value) {
    const local = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
    const iso = local ? local[3]+'-'+local[2].padStart(2,'0')+'-'+local[1].padStart(2,'0') : value;
    const stamp = new Date(iso+'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(+stamp) || stamp.toISOString().slice(0,10) !== iso) throw Error('Enter dates as YYYY-MM-DD or DD/MM/YYYY.');
    return iso;
  }

  function downloadSalesCsv(template) {
    const from = dialog.querySelector('[data-sales-from]').value, to = dialog.querySelector('[data-sales-to]').value;
    if (from && to && from > to) throw Error('Choose a valid check-in date range.');
    const records = read();
    const heading = template ? csvColumns : [...csvColumns,...reportColumns];
    const rows = [...stays().values()].filter(stay => (!from || stay.startDate >= from) && (!to || stay.startDate <= to));
    const escapeCell = value => {
      const text = String(value ?? '');
      return '"' + (/^[\s\uFEFF]*[=+\-@]|^['\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"';
    };
    const data = rows.map(stay => {
      const record = records[stay.stayId];
      const values = [stay.stayId,revisionFor(record),stay.dogName,stay.startDate,stay.endDate,record?.channel || 'direct',
        record?.priceType || 'fixed',record ? dollars(record.rate) : '',record?.dueDate || stay.endDate,record ? dollars(record.expenses) : '',record?.bookkeepingNote || ''];
      return template ? values : [...values,record ? dollars(record.total) : '',record ? dollars(paid(record)) : '',record ? dollars(record.total-paid(record)) : ''];
    });
    const csv = '\uFEFF' + [heading,...data].map(row => row.map(escapeCell).join(',')).join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = template ? 'palz-stay-sales-import-template.csv' : 'palz-stay-sales.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function parseSalesCsv(contents) {
    const result = window.WaffleCsv.parse(contents);
    if (!result.ok || !result.records.length) throw Error('Choose a valid Palz Stay CSV file.');
    const [header,...rows] = result.records.map(row => row.cells);
    if (csvColumns.some((label,index) => header[index] !== label)) throw Error('Use the Palz Stay import template and keep the column headers.');
    const records = read(), bookings = stays(), seen = new Set(), entries = [];
    const amount = value => {
      if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) throw Error('Use AUD amounts such as 125.50.');
      return cents(value);
    };
    rows.forEach((row,index) => {
      if (!row.some(Boolean)) return;
      try {
        if (row.length !== header.length) throw Error('The column count does not match the template.');
        const [id,revision,,start,end,channel,priceType,price,due,expenses,rawNote] = row;
        const previous = records[id], stay = bookings.get(id);
        if (!price && !expenses && !rawNote && !previous) return;
        if (!stay || seen.has(id)) throw Error('The Stay ID is missing, unknown or duplicated.');
        seen.add(id);
        if (revision !== revisionFor(previous)) throw Error('This entry changed. Download a fresh template.');
        if (spreadsheetDate(start) !== stay.startDate || spreadsheetDate(end) !== stay.endDate) throw Error('The stay dates have changed.');
        if (!['direct','marketplace'].includes(channel) || !['fixed','nightly'].includes(priceType)) throw Error('Choose direct or marketplace and fixed or nightly.');
        const rate = price ? amount(price) : previous?.rate || 0;
        const total = previous && rate === previous.rate && priceType === previous.priceType ? previous.total : rate * (priceType === 'nightly' ? stayNights(stay) : 1);
        if (total < paid(previous)) throw Error('The price is below recorded payments.');
        const bookkeepingNote = rawNote.replace(/^'(?=[\s\uFEFF]*[=+\-@]|['\t\r\n])/, '');
        if (bookkeepingNote.length > 240) throw Error('Keep notes to 240 characters.');
        const record = {dogName:stay.dogName,startDate:stay.startDate,endDate:stay.endDate,channel,priceType,rate,total,
          dueDate:spreadsheetDate(due),expenses:expenses ? amount(expenses) : 0,payments:previous?.payments || [],bookkeepingNote};
        const fields = ['channel','priceType','rate','total','dueDate','expenses','bookkeepingNote'];
        if (!previous || fields.some(field => record[field] !== (previous[field] ?? (field === 'expenses' ? 0 : '')))) {
          entries.push({stayId:id,expectedRevision:revision,record});
        }
      } catch (error) { throw Error('Row '+(index+2)+'. '+error.message); }
    });
    if (entries.length > 200) throw Error('Import up to 200 changed stays at a time.');
    return entries;
  }

  function showSalesImport(host, entries, message, onConfirm) {
    host.replaceChildren();
    host.hidden = !entries.length;
    if (!entries.length) return;
    const heading = document.createElement('p');
    heading.textContent = message;
    const list = document.createElement('ul');
    for (const {record} of entries) {
      const row = document.createElement('li');
      row.textContent = record.dogName+' · '+stayDates(record)+' · '+money(record.total)+' · Expenses '+money(record.expenses);
      list.append(row);
    }
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.textContent = 'Apply '+entries.length+(entries.length === 1 ? ' entry' : ' entries');
    apply.onclick = async () => {
      apply.disabled = true;
      try { await commitSales(entries); host.hidden = true; render(); onConfirm('Sales entries saved.'); }
      catch (error) { onConfirm(error.message); }
      finally { apply.disabled = false; }
    };
    host.append(heading,list,apply);
  }

  function wireLedgerTools() {
    const find = selector => dialog.querySelector(selector);
    const unlock = find('[data-sales-unlock]'), actions = find('[data-sales-shared-actions]');
    const shareStatus = find('[data-sales-share-status]');
    const localPreview = find('[data-sales-local-preview]');
    function syncMode() {
      const shared = Boolean(sharedRecords);
      unlock.hidden = shared;
      actions.hidden = !shared;
      localPreview.hidden = true;
      const csvPreview = find('[data-sales-import-preview]');
      if (csvPreview) csvPreview.hidden = true;
      find('[data-sales-storage]').textContent = shared ? 'Using the shared Sales ledger.' : 'Sales records are saved in this browser.';
      render();
      updateLinks();
    }
    unlock.onsubmit = async event => {
      event.preventDefault();
      const button = unlock.querySelector('button'), key = unlock.elements.key.value.trim();
      button.disabled = true;
      try { sharedRecords = await sharedRequest('read', {}, key); sharedKey = key; unlock.reset(); syncMode(); shareStatus.textContent = ''; }
      catch (error) { shareStatus.textContent = error.message; }
      finally { button.disabled = false; }
    };
    find('[data-sales-lock]').onclick = () => {
      if (committing) return;
      sharedRecords = null;
      sharedKey = '';
      failedCommit = null;
      shareStatus.textContent = '';
      syncMode();
    };
    find('[data-sales-refresh]').onclick = async event => {
      if (committing) return;
      const button = event.currentTarget, key = sharedKey;
      button.disabled = true;
      try {
        const records = await sharedRequest('read');
        if (sharedKey !== key || committing) return;
        sharedRecords = records;
        syncMode();
        shareStatus.textContent = 'Ledger refreshed.';
      } catch (error) { shareStatus.textContent = error.message; }
      finally { button.disabled = false; }
    };
    find('[data-sales-copy-local]').onclick = () => {
      const local = Object.entries(readLocal()), bookings = stays();
      const matched = local.filter(([id]) => bookings.has(id));
      const entries = matched.filter(([id]) => !sharedRecords[id]).map(([stayId,record]) => ({stayId,expectedRevision:'',record,importLocal:true}));
      const unmatched = local.length - matched.length;
      const duplicates = matched.length - entries.length;
      const messages = [];
      if (duplicates) messages.push(`${duplicates} already in Shared Sales`);
      if (unmatched) messages.push(`${unmatched} without a matching stay`);
      shareStatus.textContent = messages.length ? messages.join(' · ') + '. These entries remain in this browser.' : '';
      showSalesImport(localPreview, entries, 'Copy these entries to the shared ledger?', message => { shareStatus.textContent = message; });
      if (!entries.length && !messages.length) shareStatus.textContent = 'No browser entries to copy.';
    };
    const file = find('[data-sales-file]');
    if (!file) return;
    const fileStatus = find('[data-sales-file-status]'), preview = find('[data-sales-import-preview]');
    const download = template => {
      try { downloadSalesCsv(template); fileStatus.textContent = ''; }
      catch (error) { fileStatus.textContent = error.message; }
    };
    find('[data-sales-export]').onclick = () => download(false);
    find('[data-sales-template]').onclick = () => download(true);
    find('[data-sales-file-open]').onclick = () => file.click();
    file.onchange = async () => {
      const selected = file.files[0];
      file.value = '';
      preview.hidden = true;
      if (!selected) return;
      try {
        if (selected.size > 1000000) throw Error('Choose a CSV smaller than 1 MB.');
        const entries = parseSalesCsv(await selected.text());
        fileStatus.textContent = entries.length ? '' : 'No Sales changes found.';
        showSalesImport(preview,entries,'Review prices and expenses before importing.',message => { fileStatus.textContent = message; });
      } catch (error) { fileStatus.textContent = error.message; }
    };
  }

  function confirmedRows() {
    const core = window.WAFFLE_PHASE4_CORE;
    return (core?.rows(isMaster ? masterCsv : undefined) || []).filter(row => {
      // Older confirmed boarding rows predate the Booking Type field.
      const boarding = !row.bookingType || core.confirmed(row);
      return boarding && Number.isFinite(Date.parse(row.startDate)) && Number.isFinite(Date.parse(row.endDate));
    });
  }

  function stays() {
    const rows = confirmedRows().filter(row => validId(row.stayId));
    const counts = new Map();
    rows.forEach(row => {
      const id = row.stayId.toLowerCase();
      counts.set(id, (counts.get(id) || 0) + 1);
    });
    const result = new Map(recent);
    rows.forEach(row => {
      const id = row.stayId.toLowerCase();
      if (counts.get(id) !== 1) { result.delete(id); return; }
      result.set(id, {...row, stayId: id});
    });
    return result;
  }

  function mount() {
    if (dialog) return;
    dialog = masterPage || document.createElement('dialog');
    dialog.className = 'palz-sales';
    dialog.setAttribute('aria-labelledby', 'palz-sales-title');
    if (!masterPage) dialog.setAttribute('aria-modal', 'true');
    dialog.innerHTML = '<header><h1 id="palz-sales-title">Sales</h1>' + (masterPage ? '<a href="index.html?view=today">Back to Palz Stay</a>' : '<button type="button" data-sales-close aria-label="Close Sales">×</button>') + '</header>' +
      '<div class="palz-sales-body"><p class="palz-sales-local" data-sales-storage>Sales records are saved in this browser.</p>' +
      (masterPage ? '<details class="palz-sales-spreadsheet"><summary>Spreadsheet tools</summary><div class="palz-sales-fields"><label>Check-in from<input type="date" data-sales-from></label><label>Check-in to<input type="date" data-sales-to></label></div><div class="palz-sales-file-actions"><button type="button" data-sales-export>Export CSV</button><button type="button" data-sales-template>Download import template</button><button type="button" data-sales-file-open>Import CSV</button><input type="file" accept=".csv,text/csv" data-sales-file hidden></div><p data-sales-file-status role="status"></p><div data-sales-import-preview hidden></div></details>' : '') +
      '<details class="palz-sales-spreadsheet"><summary>Shared Sales</summary><form data-sales-unlock><label>Owner access key<input type="password" name="key" autocomplete="current-password" required></label><button type="submit">Unlock</button></form><div data-sales-shared-actions hidden><button type="button" data-sales-refresh>Refresh ledger</button><button type="button" data-sales-copy-local>Review browser entries</button><button type="button" data-sales-lock>Lock</button></div><p data-sales-share-status role="status"></p><div data-sales-local-preview hidden></div></details>' +
      '<label class="palz-sales-month">Reporting month <input type="month" aria-label="Reporting month"></label>' +
      '<div data-sales-totals class="palz-sales-totals"></div>' +
      '<div class="palz-sales-list-head"><h2>Stays</h2><button type="button" data-sales-filter>Sales history</button></div>' +
      '<div data-sales-master-filters class="palz-sales-fields" hidden><label>Find a stay<input type="search" data-sales-master-search placeholder="Pet, owner or Pet ID"></label><label>Stay period<select data-sales-master-period><option value="">All stays</option><option>Past</option><option>Current</option><option>Future</option></select></label><label>Payment view<select data-sales-master-payment><option value="">All payments</option><option value="outstanding">Outstanding</option></select></label></div>' +
      '<p data-sales-master-status role="status" hidden></p><div data-sales-list></div><div data-sales-master-totals class="palz-sales-totals" role="group" aria-label="Totals for displayed stays" hidden></div>' +
      '<form data-sales-form><h2>Manage a stay</h2><label>Confirmed stay<select name="stay"></select></label>' +
      '<details data-sales-calendar hidden><summary>Stay calendar</summary><div data-sales-calendar-content></div></details><div data-sales-editor></div><p data-sales-status role="status"></p></form></div>';
    if (masterPage) {
      const form = dialog.querySelector('[data-sales-form]');
      editorPopup = document.createElement('dialog');
      editorPopup.className = 'palz-sales palz-sales-editor-popup';
      editorPopup.setAttribute('aria-labelledby', 'palz-sales-editor-title');
      editorPopup.innerHTML = '<header><h2 id="palz-sales-editor-title">Manage a stay</h2><button type="button" aria-label="Close editor">×</button></header><div class="palz-sales-body"></div>';
      form.querySelector('h2').remove();
      editorPopup.querySelector('.palz-sales-body').append(form);
      dialog.append(editorPopup);
      editorPopup.querySelector('header button').onclick = () => editorPopup.close();
      editorPopup.addEventListener('close', () => {
        const replacement = [...dialog.querySelectorAll('[data-sales-select]')]
          .find(button => button.dataset.salesSelect === chosenId);
        (replacement || dialog.querySelector('[data-sales-master-search]'))?.focus();
      });
    } else {
      document.body.append(dialog);
      dialog.querySelector('[data-sales-close]').onclick = () => dialog.close();
    }
    dialog.addEventListener('close', () => opener?.focus());
    wireLedgerTools();
    dialog.querySelector('input[type=month]').addEventListener('change', event => { month = event.target.value || today().slice(0, 7); render(); });
    dialog.querySelector('[data-sales-master-search]').oninput = () => renderMaster(read());
    dialog.querySelector('[data-sales-master-period]').onchange = () => renderMaster(read());
    dialog.querySelector('[data-sales-master-payment]').onchange = () => renderMaster(read());
    dialog.querySelector('[data-sales-filter]').onclick = () => { showing = showing === 'due' ? 'all' : 'due'; render(); };
    dialog.querySelector('[name=stay]').onchange = event => {
      paymentEdit = null;
      chosenId = event.target.value;
      calendarMonth = '';
      mode = 'price';
      renderEditor();
    };
    dialog.addEventListener('click', event => {
      const step = event.target.closest('[data-sales-calendar-step]');
      if (step) {
        const [year, currentMonth] = calendarMonth.split('-').map(Number);
        calendarMonth = new Date(Date.UTC(year, currentMonth - 1 + Number(step.dataset.salesCalendarStep), 1)).toISOString().slice(0, 7);
        renderStayCalendar(stays().get(chosenId) || read()[chosenId]);
        const sameDirection = dialog.querySelector('[data-sales-calendar-step="' + step.dataset.salesCalendarStep + '"]');
        (sameDirection.disabled ? dialog.querySelector('[data-sales-calendar-step]:enabled') : sameDirection)?.focus();
        return;
      }
      const clear = event.target.closest('[data-sales-clear-price]');
      if (clear) {
        const form = clear.form;
        form.elements.amount.value = '0.00';
        form.elements.markPaid.checked = false;
        form.requestSubmit();
        return;
      }
      const action = event.target.closest('[data-sales-select], [data-sales-mode], [data-sales-reminder], [data-sales-edit-payment]');
      if (!action) return;
      if (action.hasAttribute('data-sales-reminder')) { void copyReminder(action.dataset.salesReminder); return; }
      if (action.dataset.salesSelect) {
        if (chosenId !== action.dataset.salesSelect) calendarMonth = '';
        chosenId = action.dataset.salesSelect;
        dialog.querySelector('[name=stay]').value = chosenId;
      }
      paymentEdit = null;
      if (action.hasAttribute('data-sales-edit-payment')) {
        const index = Number(action.dataset.salesEditPayment);
        const item = read()[chosenId]?.payments[index];
        if (!item) { renderEditor(); status('This payment changed. Select it again.'); return; }
        paymentEdit = { index, snapshot: JSON.stringify(item) };
      }
      mode = paymentEdit ? 'payment' : action.dataset.salesMode || 'payment';
      renderEditor();
      if (editorPopup && !editorPopup.open && action.hasAttribute('data-sales-select')) editorPopup.showModal();
      if (action.hasAttribute('data-sales-show-calendar')) {
        const calendar = dialog.querySelector('[data-sales-calendar]');
        calendar.open = true;
        calendar.querySelector('summary').focus();
      } else {
        dialog.querySelector('[data-sales-editor] input')?.focus();
      }
    });
    dialog.addEventListener('error', event => {
      if (event.target.matches?.('.palz-sales-portrait img')) event.target.remove();
    }, true);
    dialog.querySelector('[data-sales-form]').addEventListener('submit', save);
  }

  function renderHistory(entries, bookings) {
    if (!entries.length) return '<p class="palz-sales-empty">No priced stays yet.</p>';
    const rows = entries.map(([id, record]) => ({id, record, stay: bookings.get(id) || record}))
      .sort((a, b) => b.stay.startDate.localeCompare(a.stay.startDate) || a.stay.dogName.localeCompare(b.stay.dogName));
    return '<div class="palz-sales-table" role="region" aria-label="Sales history table" tabindex="0"><table>' +
      '<thead><tr><th scope="col">Stay</th><th scope="col">Total</th><th scope="col">Received</th><th scope="col">Balance</th><th scope="col">Actions</th></tr></thead><tbody>' +
      rows.map(({id, record, stay}) => {
        const received = paid(record);
        return '<tr><th scope="row">'+esc(stay.dogName)+'<small>'+esc(stayDates(stay))+'</small></th>' +
          '<td>'+money(record.total)+'</td><td>'+money(received)+'</td><td>'+money(record.total - received)+'</td><td>' +
          '<button type="button" data-sales-select="'+esc(id)+'" data-sales-mode="price" aria-label="Edit sale for '+esc(stay.dogName)+'">Edit</button> ' +
          '<button type="button" data-sales-select="'+esc(id)+'" data-sales-show-calendar aria-label="View stay calendar for '+esc(stay.dogName)+'">Calendar</button></td></tr>';
      }).join('')+'</tbody></table></div>';
  }

  function renderStayCalendar(stay) {
    const host = dialog.querySelector('[data-sales-calendar]');
    host.hidden = !stay;
    if (!stay) { host.open = false; return; }
    const first = stay.startDate.slice(0, 7), last = stay.endDate.slice(0, 7);
    if (!calendarMonth || calendarMonth < first || calendarMonth > last) calendarMonth = first;
    const [year, monthNumber] = calendarMonth.split('-').map(Number);
    const date = new Date(Date.UTC(year, monthNumber - 1, 1));
    const caption = new Intl.DateTimeFormat('en-AU', {month:'long', year:'numeric', timeZone:'UTC'}).format(date);
    const leading = (date.getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const cells = Array.from({length: leading + days}, (_, index) => {
      const day = index - leading + 1;
      if (day < 1) return '<span aria-hidden="true"></span>';
      const key = calendarMonth + '-' + String(day).padStart(2, '0');
      const start = key === stay.startDate, end = key === stay.endDate;
      const label = start && end ? 'Check-in and check-out' : start ? 'Check-in' : end ? 'Check-out' : '';
      const inStay = key >= stay.startDate && key <= stay.endDate;
      return '<time datetime="'+key+'"'+(inStay ? ' class="is-stay'+(label ? ' is-endpoint' : '')+'"' : '')+
        (label ? ' aria-label="'+label+' '+dates.format(new Date(key))+'"' : '')+'>'+day+'</time>';
    }).join('');
    host.querySelector('[data-sales-calendar-content]').innerHTML =
      '<div class="palz-sales-calendar-nav"><button type="button" data-sales-calendar-step="-1" aria-label="Previous stay month"'+(calendarMonth === first ? ' disabled' : '')+'>‹</button>' +
      '<strong aria-live="polite">'+caption+'</strong><button type="button" data-sales-calendar-step="1" aria-label="Next stay month"'+(calendarMonth === last ? ' disabled' : '')+'>›</button></div>' +
      '<div class="palz-sales-calendar-days" aria-label="'+caption+'">'+['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=>'<span class="palz-sales-weekday">'+day+'</span>').join('')+cells+'</div>' +
      '<small>Check-in '+dates.format(new Date(stay.startDate))+' · Check-out '+dates.format(new Date(stay.endDate))+'</small>';
  }

  function salesStayKey(stay) {
    return [stay.dogName.trim().toLowerCase(), stay.startDate, stay.endDate].join('|');
  }

  function masterPortrait(stay) {
    const key = salesStayKey(stay);
    const url = portraits.get(key);
    return '<span class="palz-sales-portrait" data-sales-portrait="'+esc(key)+'" aria-hidden="true">'+
      (url ? '<img src="'+esc(url)+'" alt="" loading="lazy" decoding="async">' : '')+'</span>';
  }

  async function loadMasterPortraits() {
    const rows = confirmedRows();
    const counts = new Map();
    rows.forEach(stay => {
      const key = salesStayKey(stay);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    const keys = [...counts].filter(([, count]) => count === 1).map(([key]) => key);
    for (let index = 0; index < keys.length; index += 35) {
      const endpoint = new URL(masterPage.dataset.photoEndpoint);
      endpoint.searchParams.set('payload', JSON.stringify({action:'get_belongings', stayKeys:keys.slice(index,index+35)}));
      try {
        const response = await fetch(endpoint, {credentials:'omit'});
        const data = await response.json();
        for (const record of data.records || []) {
          const source = record.dogPhoto?.previewUrl;
          if (!source) continue;
          const url = new URL(source);
          if (url.protocol !== 'https:') continue;
          if (url.hostname === 'drive.google.com' && url.pathname === '/thumbnail') url.searchParams.set('sz','w96');
          portraits.set(record.stayKey, url.href);
        }
      } catch (_) { /* The default portrait stays visible. */ }
    }
    renderMaster(read());
  }

  function renderMaster(records) {
    const query = dialog.querySelector('[data-sales-master-search]').value.trim().toLowerCase();
    const filter = dialog.querySelector('[data-sales-master-period]').value;
    const outstanding = dialog.querySelector('[data-sales-master-payment]').value === 'outstanding';
    const now = today();
    const rows = confirmedRows().map(stay => {
      const id = String(stay.stayId || '').toLowerCase();
      const period = stay.endDate < now ? 'Past' : stay.startDate > now ? 'Future' : 'Current';
      return {stay, id, period, record: records[id]};
    }).filter(({stay, period, record}) => (!filter || period === filter) &&
      (!outstanding || (record && record.total > paid(record))) &&
      [stay.dogName, stay.ownerName, stay.dogNumber].some(value => String(value || '').toLowerCase().includes(query)));
    const editable = stays();
    const totals = rows.reduce((sum, {id, record}) => {
      if (record && editable.has(id)) {
        sum.expenses += record.expenses || 0;
        sum.received += paid(record);
        sum.balance += record.total - paid(record);
      }
      return sum;
    }, {expenses:0, received:0, balance:0});
    const summary = dialog.querySelector('[data-sales-master-totals]');
    summary.hidden = !rows.length;
    summary.innerHTML = [['Total expenses', totals.expenses], ['Total received', totals.received], ['Total balance', totals.balance]].map(([label, amount]) => '<div><span>'+label+'</span><strong>'+money(amount)+'</strong></div>').join('');
    const output = dialog.querySelector('[data-sales-list]');
    if (!rows.length) {
      output.innerHTML = '<p class="palz-sales-empty">' + (outstanding ? 'No outstanding balances match these filters.' : 'No matching confirmed stays.') + '</p>';
      return;
    }
    rows.sort((a, b) => (outstanding ? (a.record.dueDate || '9999').localeCompare(b.record.dueDate || '9999') : 0) ||
      b.stay.startDate.localeCompare(a.stay.startDate));
    output.innerHTML = '<div class="palz-sales-table" role="region" aria-label="Sales Master Table" tabindex="0"><table>' +
      '<thead><tr><th scope="col">Stay</th><th scope="col">Action</th><th scope="col">Period</th><th scope="col">Price</th><th scope="col">Expenses</th><th scope="col">Received</th><th scope="col">Balance</th></tr></thead><tbody>' +
      rows.map(({stay, id, period, record}) => {
        const received = paid(record);
        const due = outstanding && record.dueDate ? new Date(record.dueDate) : null;
        const dueText = due && Number.isFinite(due.getTime())
          ? 'Due <time datetime="'+esc(record.dueDate)+'">'+esc(dates.format(due))+'</time>' : 'Due date not set';
        return '<tr><th scope="row"><div class="palz-sales-pet">'+masterPortrait(stay)+'<div>'+esc(stay.dogName)+'<small>'+esc(stayDates(stay))+(stay.ownerName ? ' · '+esc(stay.ownerName) : '')+'</small></div></div></th>' +
          '<td>'+(editable.has(id) ? '<button type="button" data-sales-select="'+esc(id)+'" data-sales-mode="price" aria-label="Edit '+esc(stay.dogName)+'">Edit</button>' : '<small>Stay ID required</small>')+'</td>' +
          '<td>'+period+'</td><td>'+(record ? money(record.total) : 'Unpriced')+'</td><td>'+(record ? money(record.expenses || 0) : '—')+'</td><td>'+(record ? money(received) : '—')+'</td><td>'+(record ? money(record.total - received) : '—')+(outstanding ? '<small class="palz-sales-due">'+dueText+'</small>' : '')+'</td></tr>';
      }).join('')+'</tbody></table></div>';
  }

  async function refreshMaster() {
    const notice = dialog.querySelector('[data-sales-master-status]');
    notice.textContent = 'Refreshing confirmed stays…';
    try {
      const response = await fetch(masterPage.dataset.bookingsUrl, {cache:'no-store'});
      if (!response.ok) throw Error('Booking list unavailable');
      const csv = await response.text();
      if (!window.WaffleCsv.parse(csv).ok || !csv.includes(',')) throw Error('Booking list unavailable');
      masterCsv = csv;
      if (isMaster) {
        if (chosenId) renderMaster(read());
        else render();
      }
      notice.textContent = '';
      void loadMasterPortraits().catch(() => {});
    } catch (_) {
      notice.textContent = 'Could not refresh stays. Showing the saved booking list.';
    }
  }

  function render() {
    const records = read();
    const bookings = stays();
    const entries = Object.entries(records);
    const booked = entries.filter(([id, record]) => (bookings.get(id)?.startDate || record.startDate).startsWith(month)).reduce((sum, [, record]) => sum + record.total, 0);
    const received = entries.flatMap(([, record]) => record.payments).filter(item => item.date.startsWith(month)).reduce((sum, item) => sum + paymentAmount(item), 0);
    const outstanding = entries.reduce((sum, [, record]) => sum + record.total - paid(record), 0);
    dialog.querySelector('input[type=month]').value = month;
    dialog.querySelector('[data-sales-totals]').innerHTML = [
      ['Confirmed sales', booked], ['Payments received', received], ['Outstanding · all stays', outstanding]
    ].map(([label, amount]) => '<div><span>'+label+'</span><strong>'+money(amount)+'</strong></div>').join('');
    dialog.querySelector('[data-sales-filter]').textContent = showing === 'due' ? 'Sales history' : 'Back to balances';
    dialog.querySelector('.palz-sales-list-head h2').textContent = showing === 'due' ? 'Balances due' : 'Sales history';
    if (isMaster) renderMaster(records);
    const list = entries.filter(([, record]) => record.total > paid(record))
      .sort(([, a], [, b]) => a.dueDate.localeCompare(b.dueDate));
    if (!isMaster) dialog.querySelector('[data-sales-list]').innerHTML = showing === 'all' ? renderHistory(entries.filter(([, record]) => record.total > 0), bookings) : list.length ? list.map(([id, record]) => {
      const stay = bookings.get(id) || record;
      const balance = record.total - paid(record);
      const status = !balance ? 'Paid' : record.channel === 'marketplace' ? 'Payout pending' : record.dueDate < today() ? 'Overdue' : paid(record) ? 'Part paid' : 'Payment due';
      return '<article class="palz-sales-row"><div><strong>'+esc(stay.dogName)+'</strong><small>'+esc(stayDates(stay))+'</small></div><div><strong>'+money(balance)+'</strong><small>'+status+'</small></div><div class="palz-sales-row-actions"><button type="button" data-sales-select="'+esc(id)+'" data-sales-mode="'+(balance ? 'payment' : 'price')+'">'+(balance ? record.channel === 'marketplace' ? 'Record payout' : 'Record payment' : 'View')+'</button>' +
        (balance && record.channel === 'direct' ? '<button type="button" data-sales-reminder="'+esc(id)+'">Copy reminder</button>' : '')+'</div></article>';
    }).join('') : '<p class="palz-sales-empty">No outstanding balances.</p>';
    const choices = new Map([...entries.map(([id, record]) => [id, record]), ...bookings]);
    dialog.querySelector('[name=stay]').innerHTML = '<option value="">Choose a stay</option>' +
      [...choices].sort(([, a], [, b]) => b.startDate.localeCompare(a.startDate)).map(([id, stay]) =>
        '<option value="'+esc(id)+'">'+esc(stay.dogName)+' · '+esc(stayDates(stay))+'</option>').join('');
    dialog.querySelector('[name=stay]').value = chosenId;
    renderEditor();
  }

  function renderEditor() {
    const host = dialog.querySelector('[data-sales-editor]');
    host.oninput = null;
    const record = read()[chosenId];
    editorRevision = revisionFor(record);
    const stay = stays().get(chosenId) || record;
    dialog.querySelector('[data-sales-status]').textContent = '';
    renderStayCalendar(stay);
    if (!stay) { host.innerHTML = ''; return; }
    const summary = record ? '<p><strong>'+money(record.total - paid(record))+' outstanding</strong> · '+money(paid(record))+' received</p>' : '';
    const history = record?.payments.length ? '<details'+(paymentEdit ? ' open' : '')+'><summary>Payment history</summary><ul class="palz-sales-payments">'+record.payments.map((item, index) =>
      '<li><span>'+(item.kind === 'refund' ? 'Refund · ' : '')+money(paymentAmount(item))+' · '+esc(item.method)+' · '+esc(item.date)+'</span><button type="button" data-sales-edit-payment="'+index+'" aria-label="Edit payment '+(index + 1)+'">Edit</button></li>'
    ).join('')+'</ul>'+(paid(record) > 0 ? '<button type="button" data-sales-mode="refund">Record refund</button>' : '')+'</details>' : '';
    const editing = paymentEdit ? JSON.parse(paymentEdit.snapshot) : null;
    const refund = mode === 'refund' || editing?.kind === 'refund';
    if (record && (mode === 'refund' && paid(record) > 0 || mode === 'payment' && (editing || record.total > paid(record)))) {
      const payout = record.channel === 'marketplace';
      const methods = editing ? [...new Set([...paymentMethods, editing.method].filter(Boolean))] : payout ? ['Marketplace payout'] : paymentMethods.slice(0, 3);
      const amount = editing?.cents ?? (refund ? 0 : record.total - paid(record));
      host.innerHTML = summary +
        '<div class="palz-sales-fields"><label>Amount (AUD)<input name="amount" inputmode="decimal" required value="'+(amount / 100).toFixed(2)+'"></label>'+
        '<label>'+(refund ? 'Refund date' : 'Payment date')+'<input name="date" type="date" required max="'+today()+'" value="'+esc(editing?.date || today())+'"></label>'+
        '<label>Method<select name="method">'+methods.map(method => '<option'+(method === editing?.method ? ' selected' : '')+'>'+esc(method)+'</option>').join('')+'</select></label></div>'+
        '<div class="palz-sales-actions"><button type="submit" class="palz-sales-primary">'+(editing ? 'Save payment changes' : refund ? 'Save refund' : payout ? 'Save payout' : 'Save payment')+'</button>'+
        '<button type="button" data-sales-mode="'+(editing ? 'payment' : 'price')+'">'+(editing ? 'Cancel edit' : 'Edit price')+'</button></div>'+history;
      return;
    }
    mode = 'price';
    host.innerHTML = summary + '<div class="palz-sales-fields"><label>Payment source<select name="channel"><option value="direct">Direct from owner</option><option value="marketplace"'+(record?.channel === 'marketplace' ? ' selected' : '')+'>Marketplace payout</option></select></label><label>Price type<select name="priceType"><option value="fixed">Fixed total</option><option value="nightly"'+(record?.priceType === 'nightly' ? ' selected' : '')+'>Nightly rate</option></select></label><label>Price (AUD)<input name="amount" inputmode="decimal" required value="'+(record ? (record.rate/100).toFixed(2) : '')+'"></label><label>Due date<input name="date" type="date" required value="'+esc(record?.dueDate || stay.endDate)+'"></label></div><p data-sales-preview></p><label class="palz-sales-paid"><input type="checkbox" name="markPaid"> Paid <small data-sales-paid-hint></small></label><div data-sales-expenses></div><div class="palz-sales-actions"><button type="submit" class="palz-sales-primary">Save price</button>'+(record?.total > 0 && !paid(record) ? '<button type="button" data-sales-clear-price>Clear price</button>' : '')+(record && record.total > paid(record) ? '<button type="button" data-sales-mode="payment">Record '+(record.channel === 'marketplace' ? 'payout' : 'payment')+'</button>' : '')+'</div>'+history;
    if (isMaster) {
      host.querySelector('[name=amount]').required = false;
      host.querySelector('[data-sales-expenses]').innerHTML = '<div class="palz-sales-fields"><label>Stay expenses (AUD)<input name="expenses" inputmode="decimal" value="'+(record?.expenses ? (record.expenses/100).toFixed(2) : '')+'"></label><label>Bookkeeping note<input name="bookkeepingNote" maxlength="240" value="'+esc(record?.bookkeepingNote || '')+'"></label></div>';
    }
    const form = dialog.querySelector('[data-sales-form]');
    const preview = () => {
      const count = form.elements.priceType.value === 'nightly' ? stayNights(stay) : 1;
      const total = cents(form.elements.amount.value.trim()) * count;
      const balance = Math.max(0, total - paid(record));
      host.querySelector('[data-sales-preview]').textContent = 'Total '+money(total)+(count > 1 ? ' · '+count+' nights' : '');
      const checkbox = form.elements.markPaid;
      if (checkbox.disabled || !balance) checkbox.checked = !balance && total > 0 && total === paid(record);
      checkbox.disabled = !balance;
      host.querySelector('[data-sales-paid-hint]').textContent = balance ? 'Record '+money(balance)+' received today' : '';
    };
    host.oninput = preview;
    preview();
  }

  function status(message) { dialog.querySelector('[data-sales-status]').textContent = message; }

  async function save(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const id = chosenId, action = mode, amount = cents(String(values.get('amount') || '').trim()), date = String(values.get('date') || '');
    const submit = event.submitter;
    const edit = paymentEdit;
    const markPaid = values.has('markPaid');
    const expenseInput = values.get('expenses');
    const expenseText = String(expenseInput || '').trim();
    if (expenseText && !/^\d{1,6}(?:\.\d{1,2})?$/.test(expenseText)) { status('Enter a valid expense amount in AUD.'); return; }
    const priceText = String(values.get('amount') || '').trim();
    const expensesOnly = isMaster && action === 'price' && !priceText && cents(expenseText) > 0;
    const zeroPrice = action === 'price' && /^0{1,6}(?:\.0{1,2})?$/.test(priceText);
    const reversePayment = action === 'payment' && edit && /^0{1,6}(?:\.0{1,2})?$/.test(priceText);
    if (!validId(id) || (!amount && !expensesOnly && !zeroPrice && !reversePayment)) { status('Enter a valid amount and date.'); return; }
    try { spreadsheetDate(date); } catch (_) { status('Enter a valid amount and date.'); return; }
    if (submit) submit.disabled = true;
    const prepare = () => {
      const records = read();
      const current = records[id];
      if (revisionFor(current) !== editorRevision) throw Error('Sales changed. Reopen the editor to review the latest figures.');
      const previous = current ? structuredClone(current) : null;
      const stay = stays().get(id) || previous;
      if (!stay) throw Error('This confirmed stay could not be found.');
      if (action === 'payment' || action === 'refund') {
        const existing = edit ? previous?.payments[edit.index] : null;
        if (edit && JSON.stringify(existing) !== edit.snapshot) throw Error('This payment changed. Cancel the edit and select it again.');
        if (!previous || date > today()) throw Error('Check the payment date.');
        const payment = {cents: amount, date, method: String(values.get('method'))};
        if (action === 'refund' || existing?.kind === 'refund') payment.kind = 'refund';
        if (edit) previous.payments[edit.index] = payment;
        else previous.payments.push(payment);
        let net = 0;
        const ordered = [...previous.payments].sort((a,b) => a.date.localeCompare(b.date) || Number(a.kind === 'refund') - Number(b.kind === 'refund'));
        if (ordered.some(item => (net += paymentAmount(item)) < 0) || net > previous.total) throw Error('Check the payment date, refund amount and outstanding balance.');
        return previous;
      } else {
        const priceType = values.get('priceType') === 'nightly' ? 'nightly' : 'fixed';
        const total = amount * (priceType === 'nightly' ? stayNights(stay) : 1);
        if (total < paid(previous)) throw Error('The total cannot be below payments already recorded.');
        const channel = values.get('channel') === 'marketplace' ? 'marketplace' : 'direct';
        const payments = previous?.payments || [];
        const balance = total - paid(previous);
        if (markPaid && balance > 0) payments.push({ cents: balance, date: today(), method: channel === 'marketplace' ? 'Marketplace payout' : 'Other' });
        return {dogName: stay.dogName, startDate: stay.startDate, endDate: stay.endDate,
          channel, priceType, rate: amount, total, dueDate: date, payments,
          expenses: expenseInput === null ? previous?.expenses || 0 : cents(expenseText),
          bookkeepingNote: values.has('bookkeepingNote') ? String(values.get('bookkeepingNote')).trim().slice(0, 240) : previous?.bookkeepingNote || ''};
      }
    };
    try {
      await commitSales([{stayId:id,expectedRevision:editorRevision,record:prepare()}]);
      paymentEdit = null;
      render();
      status(action === 'refund' ? 'Refund recorded.' : action === 'payment' ? (edit ? 'Payment updated.' : 'Payment recorded.') : markPaid ? 'Price saved and payment recorded.' : expensesOnly ? 'Expenses saved.' : zeroPrice ? 'Price reset to $0.00.' : 'Price saved.');
      updateLinks();
    } catch (error) { status('Retry · ' + (error.message || 'Sales record could not be saved.')); }
    finally { if (submit) submit.disabled = false; }
  }

  async function copyReminder(id) {
    const record = read()[id];
    if (!record) return;
    const stay = stays().get(id) || record;
    const text = 'Hi, a quick reminder that '+money(record.total-paid(record))+' is outstanding for '+stay.dogName+'’s stay ('+stayDates(stay)+'). Thank you!';
    try { await navigator.clipboard.writeText(text); status('Reminder copied.'); }
    catch (_) { status(text); }
  }

  function open(stay, trigger, master = false) {
    mount();
    isMaster = master;
    dialog.dataset.salesView = master ? 'master' : 'standard';
    dialog.querySelector('#palz-sales-title').textContent = master ? 'Sales Master Table' : 'Sales';
    dialog.querySelector('[data-sales-master-filters]').hidden = !master;
    dialog.querySelector('[data-sales-master-status]').hidden = !master;
    opener = trigger;
    if (stay && validId(stay.stayId) && stay.dogName && stay.startDate && stay.endDate) {
      recent.set(stay.stayId.toLowerCase(), {...stay, stayId: stay.stayId.toLowerCase()});
    }
    chosenId = String(stay?.stayId || '').toLowerCase();
    calendarMonth = '';
    dialog.querySelector('[data-sales-calendar]').open = false;
    mode = 'payment';
    paymentEdit = null;
    try { render(); } catch (_) { status('Sales records could not be read in this browser.'); }
    if (!masterPage && !dialog.open) dialog.showModal();
    if (master) void refreshMaster();
  }

  function updateLinks() {
    let records;
    try { records = read(); } catch (_) { return; }
    document.querySelectorAll('.directory-card.is-profile-active[data-directory-stay-id] [data-v110-operation-bar], .v10-agenda-checkout-controls').forEach(host => {
      const card = host.closest('.directory-card');
      const checkout = host.querySelector('[data-today-action="checkout"]');
      const id = String(card?.dataset.directoryStayId || checkout?.dataset.todayStayId || '').toLowerCase();
      if (!validId(id)) return;
      const record = records[id];
      if (!record?.total) {
        host.querySelector('[data-sales-stay]')?.remove();
        return;
      }
      const label = record?.total ? record.total === paid(record) ? 'Paid' : money(record.total-paid(record))+(record.channel === 'marketplace' ? ' payout pending' : ' due') : 'Set price';
      let button = host.querySelector('[data-sales-stay]');
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'palz-sales-link';
        button.dataset.salesStay = id;
        host.append(button);
      }
      if (button.dataset.salesStay !== id) button.dataset.salesStay = id;
      if (button.textContent !== label) button.textContent = label;
    });
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('a[href="#sales"], [data-sales-stay]');
    if (!button) return;
    event.preventDefault();
    const id = button.dataset.salesStay;
    if (!id) { open(null, button); return; }
    const card = button.closest('.directory-card');
    open(stays().get(id) || (card ? { stayId:id, dogName:card.dataset.directoryDogName, startDate:card.dataset.directoryStartDate, endDate:card.dataset.directoryEndDate } : { stayId:id }), button);
  });
  let scheduled = false;
  new MutationObserver(records => {
    const relevant = '.directory-card, #v10TodayAgenda';
    if (scheduled || !records.some(record =>
      !record.target.closest?.('[data-sales-stay]') && (
        record.target.closest?.(relevant) ||
        Array.from(record.addedNodes).some(node => node.matches?.(relevant) || node.querySelector?.(relevant))
      )
    )) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; updateLinks(); });
  }).observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:['class']});
  window.addEventListener('storage', event => { if (event.key === storageKey) { updateLinks(); if (dialog?.open) status('Sales changed in another tab. Reopen Sales to refresh.'); } });
  function attachPrice(host, booking, result) {
    const id = result?.stayId || result?.booking?.stayId;
    if (!host || result?.queued || result?.result !== 'success' || !validId(id)) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'palz-sales-link';
    button.textContent = 'Set stay price';
    button.onclick = () => open({stayId:id, dogName:booking.dogName, startDate:booking.startDate, endDate:booking.endDate}, button);
    host.append(button);
  }

  async function readExtensionSale(stayId, key = '') {
    if (!validId(stayId)) throw Error('This stay needs a verified Stay ID to review its price.');
    const records = key ? await sharedRequest('read', {stayId}, key) : readLocal();
    return records[stayId] || null;
  }

  function quoteExtension(stay, endDate, sale, fixedPrice) {
    if (!sale) return null;
    const payments = paid(sale);
    const rate = sale.priceType === 'fixed' && fixedPrice !== undefined ? cents(fixedPrice) : sale.rate;
    if (fixedPrice !== undefined && !/^\d{1,6}(?:\.\d{1,2})?$/.test(fixedPrice)) throw Error('Enter a fixed total in AUD.');
    const total = sale.priceType === 'nightly' ? rate * stayNights({...stay,endDate}) : fixedPrice === undefined ? sale.total : rate;
    if (!Number.isSafeInteger(total) || total < payments || total > 99999999999) throw Error('The new total must cover the payments already recorded and fit the Sales limit.');
    return {
      currentTotal:money(sale.total),
      total:money(total),
      currentBalance:money(sale.total-payments),
      balance:money(total-payments),
      record:{...sale,rate,total,startDate:stay.startDate,endDate,dogName:stay.dogName}
    };
  }

  async function saveExtensionSale(stayId, previous, quote, key, changeId) {
    const entry = {stayId,expectedRevision:revisionFor(previous),record:quote.record,extension:true};
    if (key) {
      const records = await sharedRequest('commit', {entries:[entry],changeId}, key);
      if (!records[stayId]) throw Error('Sales did not confirm the new price.');
    } else {
      await commitSales([entry]);
    }
  }

  window.PALZ_SALES = Object.freeze({attachPrice,readExtensionSale,quoteExtension,saveExtensionSale});
  if (masterPage) {
    try { document.documentElement.dataset.theme = localStorage.getItem('theme') || 'light'; } catch (_) {}
    open(null, null, true);
  } else updateLinks();
})();
