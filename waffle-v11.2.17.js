/* ============================================================
   WAFFLE HOUSE V11.2.17 — OWNER-REQUESTED EARLY CHECKOUT
   ----------------------------------------------------------------
   Adds a dedicated Early check-out flow for an active guest whose owner asks
   to collect them before the scheduled check-out date. The booked dates remain
   untouched; Care stores and displays the actual checkout separately.
   ============================================================ */
(function () {
  'use strict';

  if (window.__WAFFLE_EARLY_CHECKOUT_V11217__) return;
  window.__WAFFLE_EARLY_CHECKOUT_V11217__ = true;

  const VERSION = '11.2.17';
  const REASON_CODE = 'owner_request';
  const REASON = 'Owner requested early checkout';
  const baseOperationDisplayState = window.v110OperationDisplayState;
  const baseEnsureCareOperationBar = window.v110EnsureCareOperationBar;
  const baseEnhanceCareCard = window.v110EnhanceCareCard;
  let activeCard = null;
  let previousFocus = null;
  let earlyCheckoutBusy = false;
  let enhanceQueued = false;
  const activeStatusSaves = new Set();

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function todayKey() {
    if (typeof window.getLocalTodayDateString === 'function') {
      return String(window.getLocalTodayDateString() || '').slice(0, 10);
    }
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function payloadForCard(card) {
    if (typeof window.v110OperationalPayloadFromCard === 'function') {
      return window.v110OperationalPayloadFromCard(card);
    }
    return {
      stayId: String(card?.dataset?.directoryStayId || ''),
      dogId: String(card?.dataset?.directoryDogId || ''),
      stayKey: String(card?.dataset?.directoryStayKey || card?.dataset?.stayKey || ''),
      dogName: String(card?.dataset?.directoryDogName || card?.dataset?.dogName || ''),
      startDate: String(card?.dataset?.directoryStartDate || card?.dataset?.startDate || ''),
      endDate: String(card?.dataset?.directoryEndDate || card?.dataset?.endDate || ''),
      ownerName: '',
      breed: '',
      phone: ''
    };
  }

  function operationForCard(card) {
    const payload = payloadForCard(card);
    if (!payload.stayKey || typeof window.v110OperationForStay !== 'function') return null;
    return window.v110OperationForStay(payload) || null;
  }

  function isEarlyOperation(operation) {
    return !!operation && (
      String(operation.checkoutType || '').toLowerCase() === 'early' ||
      String(operation.checkoutReasonCode || '').toLowerCase() === REASON_CODE ||
      operation.isEarlyCheckout === true
    );
  }

  function formatDate(value) {
    const key = String(value || '').slice(0, 10);
    if (!key) return 'Not recorded';
    if (typeof window.formatStayDateShort === 'function') {
      try { return window.formatStayDateShort(key); } catch (_) {}
    }
    const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return key;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return date.toLocaleDateString('en-AU', { day:'numeric', month:'short', year:'numeric' });
  }

  function publicDogNumberForCard(card, fallback = '') {
    const normalize = value => {
      const raw = String(value || '').trim();
      if (!/^#?\d{1,5}$/.test(raw)) return '';
      const digits = raw.replace(/^#/, '');
      return Number(digits) > 0 ? `#${digits.padStart(5, '0')}` : '';
    };
    const fromData = normalize(card?.dataset?.directoryDogNumber);
    if (fromData) return fromData;
    const rendered = String(card?.querySelector?.('#dogNumber, [data-directory-dog-number], .directory-dog-number')?.textContent || '').trim();
    const renderedMatch = rendered.match(/^(?:Dog ID\s*:?[\s\u00a0]+)?(#?\d{1,5})$/i);
    return normalize(renderedMatch?.[1]) || normalize(fallback);
  }

  function accessibleStayContext(card, payload, includeDates = false) {
    const parts = [];
    const dogNumber = publicDogNumberForCard(card, payload?.dogNumber);
    const ownerName = String(payload?.ownerName || '').trim();
    if (dogNumber) parts.push(`Dog ID ${dogNumber}`);
    if (ownerName) parts.push(`owner ${ownerName}`);
    if (includeDates && (payload?.startDate || payload?.endDate)) {
      const contextDate = value => {
        if (!value) return 'date unavailable';
        const match = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
        if (!match) return 'date unavailable';
        const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
        const date = new Date(year, month - 1, day);
        if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return 'date unavailable';
        const label = formatDate(`${match[1]}-${match[2]}-${match[3]}`);
        return /\b\d{4}\b/.test(label) ? label : `${label} ${match[1]}`;
      };
      const start = payload.startDate ? contextDate(payload.startDate) : 'start date unavailable';
      const end = payload.endDate ? contextDate(payload.endDate) : 'end date unavailable';
      parts.push(`booked ${start} to ${end}`);
    }
    return parts;
  }

  function accessibleStayActionLabel(action, card, payload) {
    const guest = String(payload?.dogName || '').trim() || 'guest';
    const context = accessibleStayContext(card, payload, true).join(', ');
    return `${action} ${guest}${context ? `, ${context}` : ''}`;
  }

  function formatDateTime(value, fallbackDate) {
    const text = String(value || '').trim();
    const date = text ? new Date(text) : null;
    if (date && !Number.isNaN(date.getTime())) {
      return date.toLocaleString('en-AU', {
        day:'numeric', month:'short', year:'numeric', hour:'numeric', minute:'2-digit'
      });
    }
    return formatDate(fallbackDate);
  }

  function ensureStyles() {
    if (document.getElementById('v11217EarlyCheckoutStyles')) return;
    const style = document.createElement('style');
    style.id = 'v11217EarlyCheckoutStyles';
    style.textContent = `
      .v11217-early-checkout-button{min-height:38px;padding:8px 12px;border:1px solid #f59e0b;border-radius:9px;background:#fffbeb;color:#92400e;font:inherit;font-size:10px;font-weight:900;cursor:pointer}
      .v11217-early-checkout-button:hover{background:#fef3c7}.v11217-early-checkout-button:focus-visible{outline:3px solid rgba(245,158,11,.32);outline-offset:2px}
      .v11217-roster-actions{display:flex;flex-wrap:wrap;gap:8px;max-width:360px;margin-left:auto;padding:0 12px 12px}.v11217-roster-actions button{flex:1;min-width:0;min-height:44px;padding:9px 12px;border:1px solid var(--v10-border,#cbd5e1);border-radius:10px;background:var(--v10-card-soft,#f8fafc);color:var(--v10-text,#172033);font:inherit;font-size:12px;font-weight:850;cursor:pointer}.v11217-roster-actions [data-v11217-roster-checkin]{border-color:#86efac;background:#f0fdf4;color:#166534}.v11217-roster-actions [data-v11217-roster-checkout]{border-color:#fda4af;background:#fff1f2;color:#9f1239}.v11217-roster-actions button:focus-visible{outline:3px solid rgba(37,99,235,.28);outline-offset:2px}.v11217-roster-actions button:disabled{opacity:.62;cursor:wait}.v11217-roster-more-actions{width:100%}.v11217-roster-more-actions>summary{cursor:pointer;min-height:44px;display:flex;align-items:center}.v11217-roster-more-actions [data-v11217-roster-owner-call]{display:flex;align-items:center;min-height:44px;padding:8px 10px;color:var(--v10-link,#1d4ed8);font-size:13px;font-weight:800}
      @media(max-width:600px){.v11217-roster-actions{max-width:none;margin-left:0}}
      body.dark-theme .v11217-roster-actions [data-v11217-roster-checkin]{border-color:#4ade80;background:#14532d;color:#dcfce7}body.dark-theme .v11217-roster-actions [data-v11217-roster-checkout]{border-color:#fb7185;background:#4c0519;color:#ffe4e6}
      body.dark-theme .v11217-early-checkout-button{border-color:#d97706;background:#451a03;color:#fde68a}
      .v11217-profile-summary{margin:0 0 12px;padding:12px;border:1px solid #f59e0b;border-radius:12px;background:color-mix(in srgb,#f59e0b 8%,var(--v10-card,#fff));color:var(--v10-text,#172033)}
      .v11217-profile-summary-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.v11217-profile-summary-head small{display:block;color:#b45309;font-size:8px;font-weight:950;letter-spacing:.07em}.v11217-profile-summary-head h4{margin:3px 0 0;font-size:14px}.v11217-profile-badge{flex:0 0 auto;padding:5px 8px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:8px;font-weight:950}
      .v11217-profile-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin-top:10px}.v11217-profile-grid>div{padding:9px;border:1px solid color-mix(in srgb,#f59e0b 30%,var(--v10-border,#e2e8f0));border-radius:9px;background:var(--v10-card-soft,#f8fafc)}.v11217-profile-grid small{display:block;color:var(--v10-muted,#64748b);font-size:7.5px;font-weight:900;letter-spacing:.04em}.v11217-profile-grid strong{display:block;margin-top:3px;font-size:10px;line-height:1.35}.v11217-profile-note{margin:8px 0 0;padding:9px;border-radius:9px;background:var(--v10-card-soft,#f8fafc);font-size:9px;line-height:1.45}.v11217-profile-note strong{font-weight:900}
      .v11217-modal{position:fixed;inset:0;z-index:4200;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(15,23,42,.66);backdrop-filter:blur(4px)}.v11217-modal[hidden]{display:none!important}.v11217-modal-card{width:min(100%,520px);max-height:min(88vh,720px);overflow:auto;border:1px solid var(--v10-border,#dbe3ed);border-radius:18px;background:var(--v10-card,#fff);color:var(--v10-text,#172033);box-shadow:0 28px 70px rgba(15,23,42,.35)}
      .v11217-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:17px 18px 12px;border-bottom:1px solid var(--v10-border,#e2e8f0)}.v11217-modal-head small{display:block;color:#b45309;font-size:8px;font-weight:950;letter-spacing:.08em}.v11217-modal-head h3{margin:3px 0 4px;font-size:20px}.v11217-modal-head p{margin:0;color:var(--v10-muted,#64748b);font-size:10px;line-height:1.45}.v11217-modal-close{flex:0 0 36px;width:36px;height:36px;border:0;border-radius:50%;background:var(--v10-card-soft,#f1f5f9);color:inherit;font-size:22px;cursor:pointer}
      .v11217-modal-body{display:grid;gap:11px;padding:16px 18px}.v11217-modal-dog{padding:11px 12px;border:1px solid #fde68a;border-radius:11px;background:#fffbeb}.v11217-modal-dog strong{display:block;font-size:14px}.v11217-modal-dog span{display:block;margin-top:2px;color:#92400e;font-size:9px;font-weight:800}.v11217-modal-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.v11217-modal-fact{padding:10px;border:1px solid var(--v10-border,#e2e8f0);border-radius:10px;background:var(--v10-card-soft,#f8fafc)}.v11217-modal-fact small{display:block;color:var(--v10-muted,#64748b);font-size:8px;font-weight:900}.v11217-modal-fact strong{display:block;margin-top:4px;font-size:10px;line-height:1.35}.v11217-modal-preserve{padding:10px;border-radius:10px;background:#eff6ff;color:#1e40af;font-size:9px;line-height:1.45;font-weight:750}.v11217-field label{display:block;margin-bottom:5px;font-size:9px;font-weight:900}.v11217-field textarea{width:100%;min-height:82px;box-sizing:border-box;resize:vertical;border:1px solid var(--v10-border,#cbd5e1);border-radius:10px;padding:10px;background:var(--v10-card,#fff);color:inherit;font:inherit;font-size:10px;line-height:1.45}.v11217-field textarea:focus{outline:3px solid rgba(245,158,11,.2);border-color:#f59e0b}
      .v11217-action-feedback{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:10px;border:1px solid #fda4af;border-radius:10px;background:#fff1f2;color:#881337;font-size:10px;line-height:1.45}.v11217-action-feedback[hidden]{display:none}.v11217-action-feedback button{min-width:88px;min-height:44px;padding:8px 12px;border:1px solid currentColor;border-radius:8px;background:transparent;color:inherit;font:inherit;font-size:13px;font-weight:850;cursor:pointer}.v11217-action-feedback button:focus-visible{outline:3px solid rgba(37,99,235,.3);outline-offset:2px}body.dark-theme .v11217-action-feedback{background:#4c0519;color:#ffe4e6;border-color:#fb7185}.v11217-modal-actions{display:flex;justify-content:flex-end;gap:8px;padding:12px 18px 18px}.v11217-modal-actions button{min-height:41px;padding:9px 13px;border-radius:10px;font:inherit;font-size:10px;font-weight:900;cursor:pointer}.v11217-cancel{border:1px solid var(--v10-border,#cbd5e1);background:var(--v10-card-soft,#f8fafc);color:inherit}.v11217-confirm{border:1px solid #d97706;background:#d97706;color:#fff}.v11217-confirm:disabled{opacity:.65;cursor:wait}
      body.dark-theme .v11217-profile-badge,body.dark-theme .v11217-modal-dog{background:#451a03;color:#fde68a;border-color:#92400e}body.dark-theme .v11217-modal-dog span{color:#fde68a}body.dark-theme .v11217-modal-preserve{background:#172554;color:#bfdbfe}
      .v11217-discard-prompt{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 18px;border-top:1px solid var(--v10-border,#cbd5e1);font-size:13px}.v11217-discard-prompt[hidden]{display:none}.v11217-discard-prompt span{flex:1 1 100%;font-weight:800}.v11217-discard-prompt button{min-height:44px;padding:9px 13px;border:1px solid var(--v10-border,#cbd5e1);border-radius:10px;background:var(--v10-card-soft,#f8fafc);color:inherit;font:inherit;font-weight:800;cursor:pointer}.v11217-discard-prompt [data-v11217-discard-confirm]{border-color:#be123c;background:#be123c;color:white}.v11217-discard-prompt button:focus-visible{outline:3px solid rgba(37,99,235,.3);outline-offset:2px}
      @media(max-width:768px){.v11217-profile-grid,.v11217-modal-facts{grid-template-columns:1fr}.v11217-early-checkout-button{width:100%}.v11217-modal{align-items:flex-end;padding:10px}.v11217-modal-card{width:100%;max-height:91vh;border-radius:18px 18px 12px 12px}.v11217-modal-actions{display:grid;grid-template-columns:1fr 1fr}.v11217-modal-actions button{width:100%}.v11217-discard-prompt button{flex:1}}
    `;
    document.head.appendChild(style);
  }

  function earlyStateForCard(card, baseState) {
    const operation = operationForCard(card);
    if (!operation || operation.status !== 'checked_out' || !isEarlyOperation(operation)) return baseState;
    return {
      code: 'checked_out',
      label: 'Early check-out',
      icon: '⏱️',
      meta: `${REASON} · ${formatDateTime(operation.checkedOutAt, operation.actualCheckoutDate)}`
    };
  }

  if (typeof baseOperationDisplayState === 'function') {
    window.v110OperationDisplayState = function(card) {
      return earlyStateForCard(card, baseOperationDisplayState(card));
    };
  }

  function earlyCheckoutEligible(card) {
    if (!card || card.dataset?.v1082PastStay === 'true') return false;
    const p = payloadForCard(card);
    const today = todayKey();
    if (!p.startDate || !p.endDate || p.startDate > today || p.endDate <= today) return false;
    const operation = operationForCard(card);
    if (operation?.status === 'checked_out') return false;
    if (operation?.status === 'checked_in') return true;
    const state = typeof window.v110OperationDisplayState === 'function'
      ? window.v110OperationDisplayState(card)
      : null;
    return state?.code === 'checked_in';
  }

  function decorateEarlyAction(card) {
    const bar = card?.querySelector?.('[data-v110-operation-bar]');
    const actions = bar?.querySelector?.('.v110-operation-actions');
    if (!actions) return;

    const eligible = earlyCheckoutEligible(card);
    const existingEarly = actions.querySelector('[data-v11217-early-checkout]');
    if (!eligible) {
      existingEarly?.remove();
      return;
    }

    /* Before the scheduled end date, the explicit early action replaces the
       generic checkout so every departure is classified correctly. */
    actions.querySelectorAll('[data-v110-checkout]').forEach(button => button.remove());
    const p = payloadForCard(card);
    if (existingEarly) {
      existingEarly.setAttribute('aria-label', accessibleStayActionLabel('Record owner-requested early checkout for', card, p));
      return;
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'v11217-early-checkout-button';
    button.dataset.v11217EarlyCheckout = '';
    button.textContent = '⏱️ Early check-out';
    button.setAttribute('aria-label', accessibleStayActionLabel('Record owner-requested early checkout for', card, p));
    actions.insertBefore(button, actions.querySelector('[data-v11113-extend-stay]'));
  }

  function decorateProfileActions(card) {
    const actions = card?.querySelector?.('[data-v110-operation-bar] .v110-operation-actions');
    if (!actions) return;

    const bar = actions.closest('[data-v110-operation-bar]');
    const checkIn = actions.querySelector('[data-v110-checkin]');
    const checkout = actions.querySelector('[data-v110-checkout]');
    const early = actions.querySelector('[data-v11217-early-checkout]');
    const extend = actions.querySelector('[data-v11113-extend-stay]');
    const profileActive = card.classList.contains('is-profile-active');
    const showActivity = profileActive && bar.dataset.state === 'checked_in' && !checkout &&
      Boolean(card.querySelector('[data-care-profile-segment-button="activity"]'));
    let activity = actions.querySelector('[data-care-profile-activity]');
    if (showActivity && !activity) {
      activity = document.createElement('button');
      activity.type = 'button';
      activity.dataset.careProfileActivity = '';
      activity.textContent = 'Care activity';
      activity.onclick = () => {
        const tab = card.querySelector('[data-care-profile-segment-button="activity"]');
        tab?.click();
        tab?.focus();
      };
      actions.prepend(activity);
    } else if (!showActivity && activity) {
      activity.remove();
      activity = null;
    }

    const primary = checkIn || checkout || activity || early;
    if (profileActive && primary && !primary.hasAttribute('data-care-primary-action')) primary.dataset.carePrimaryAction = '';
    const secondary = (profileActive ? [checkout, early, extend] : [checkout, early])
      .filter(button => button && button !== primary);
    let more = actions.querySelector(':scope > .v11217-profile-more-actions');

    if (primary && secondary.length && (profileActive || checkIn)) {
      if (!more) {
        more = document.createElement('details');
        more.className = 'v11217-profile-more-actions';
        more.innerHTML = '<summary>More actions</summary><div class="v11217-profile-more-actions-list"></div>';
        actions.appendChild(more);
      }
      const list = more.querySelector('.v11217-profile-more-actions-list');
      if (primary.parentElement === list) more.before(primary);
      secondary.forEach(button => {
        if (button.parentElement !== list) list.appendChild(button);
      });
    } else if (more) {
      const list = more.querySelector('.v11217-profile-more-actions-list');
      Array.from(list?.children || []).forEach(button => actions.appendChild(button));
      more.remove();
    }

    actions.querySelectorAll('[data-care-primary-action]').forEach(button => {
      if (!profileActive || button !== primary) button.removeAttribute('data-care-primary-action');
    });
    if (!actions.dataset.profileMoreActionsGuard) {
      actions.dataset.profileMoreActionsGuard = 'true';
      actions.addEventListener('click', event => {
        if (event.target?.closest?.('.v11217-profile-more-actions > summary')) event.stopPropagation();
      });
    }
  }

  function profileHost(card) {
    return card?.querySelector?.('[data-directory-main-panel="profile"]') ||
      card?.querySelector?.('.directory-profile-content') || null;
  }

  function renderEarlyProfile(card) {
    const host = profileHost(card);
    if (!host) return;
    const operation = operationForCard(card);
    const existing = host.querySelector('[data-v11217-early-profile]');
    if (!operation || operation.status !== 'checked_out' || !isEarlyOperation(operation)) {
      existing?.remove();
      return;
    }

    const p = payloadForCard(card);
    const signature = JSON.stringify([
      operation.checkedOutAt,
      operation.actualCheckoutDate,
      operation.originalEndDate,
      operation.checkoutRequestedBy,
      operation.checkoutReason,
      operation.note
    ]);
    if (existing?.dataset?.v11217Signature === signature) return;

    const section = existing || document.createElement('section');
    section.className = 'v11217-profile-summary';
    section.dataset.v11217EarlyProfile = '';
    section.dataset.v11217Signature = signature;
    section.setAttribute('aria-label', 'Early check-out details');
    section.innerHTML = `
      <div class="v11217-profile-summary-head">
        <div><small>STAY OUTCOME</small><h4>⏱️ Early check-out</h4></div>
        <span class="v11217-profile-badge">Owner requested</span>
      </div>
      <div class="v11217-profile-grid">
        <div><small>REASON</small><strong>${esc(operation.checkoutReason || REASON)}</strong></div>
        <div><small>ACTUAL CHECKOUT</small><strong>${esc(formatDateTime(operation.checkedOutAt, operation.actualCheckoutDate))}</strong></div>
        <div><small>ORIGINALLY SCHEDULED</small><strong>${esc(formatDate(operation.originalEndDate || p.endDate))}</strong></div>
        <div><small>REQUESTED BY</small><strong>${esc(operation.checkoutRequestedBy || p.ownerName || 'Owner')}</strong></div>
      </div>
      ${operation.note ? `<p class="v11217-profile-note"><strong>Checkout note:</strong> ${esc(operation.note)}</p>` : ''}
    `;
    if (!existing) host.prepend(section);
  }

  function decorateCard(card) {
    if (!card) return;
    decorateEarlyAction(card);
    decorateProfileActions(card);
    decorateRosterActions(card);
    renderEarlyProfile(card);
  }

  function decorateRosterActions(card) {
    const tile = card?.querySelector?.('.directory-guest-tile-open');
    if (!tile || card.classList.contains('is-profile-active')) {
      card?.querySelector?.('[data-v11217-roster-actions]')?.remove();
      return;
    }
    const p = payloadForCard(card);
    const today = todayKey();
    const isStaying = !!tile && !card.classList.contains('is-profile-active') && card.dataset?.v1082PastStay !== 'true' &&
      !!p.startDate && !!p.endDate && p.startDate <= today && p.endDate >= today;
    let actions = card?.querySelector?.('[data-v11217-roster-actions]');
    const ownerTel = p.stayId && p.stayKey && p.dogId ? safeOwnerTel(p.phone) : '';

    // Historical and future cards can show already-loaded owner contact, but
    // only current stays enter the operational eligibility/lookup path.
    const state = isStaying && typeof window.v110OperationDisplayState === 'function'
      ? window.v110OperationDisplayState(card) : null;
    const operation = isStaying ? operationForCard(card) : null;
    const colliding = state?.code === 'collision';
    const checkedOut = operation?.status === 'checked_out' || state?.code === 'checked_out';
    const checkedIn = operation?.status === 'checked_in' || state?.code === 'checked_in';
    const canSetEstimate = isStaying && checkedIn && !checkedOut && !colliding && p.stayId && p.stayKey && p.dogId;
    const early = isStaying && !checkedOut && !colliding && earlyCheckoutEligible(card);
    const canCheckIn = !checkedOut && !checkedIn && !colliding && state?.code === 'date_active';
    const canCheckout = !checkedOut && !colliding && !early &&
      (checkedIn || state?.code === 'date_active') && p.endDate <= today;
    const signature = JSON.stringify([p.stayId, p.stayKey, p.dogId, p.dogName, p.ownerName, p.phone, p.startDate, p.endDate, card.dataset.directoryDogNumber, canCheckIn, canCheckout, early, canSetEstimate, state?.code]);
    if (!actions) {
      actions = document.createElement('div');
      actions.className = 'v11217-roster-actions';
      actions.dataset.v11217RosterActions = '';
      tile.insertAdjacentElement('afterend', actions);
    }
    if (actions.dataset.renderSignature === signature) return;
    actions.dataset.renderSignature = signature;
    const icon = name => window.PALZ_ICONS?.svg(name) || '';
    const checkInMarkup = canCheckIn ? `<button type="button" class="v110-checkin-button" data-v11217-roster-checkin aria-label="${esc(accessibleStayActionLabel('Check-in', card, p))}">${icon('checkin')} Check-in</button>` : '';
    const checkOutMarkup = canCheckout ? `<button type="button" class="v110-checkout-button" data-v11217-roster-checkout aria-label="${esc(accessibleStayActionLabel('Check-out', card, p))}">${icon('checkout')} Check-out</button>` : '';
    const earlyButtonMarkup = early ? `<button type="button" class="v11217-early-checkout-button" data-v11217-early-checkout>${icon('clock')} Early check-out</button>` : '';
    const contactNumber = window.formatWaffleContactPhone ? window.formatWaffleContactPhone(p.phone) : String(p.phone || '').trim();
    const ownerCall = ownerTel ? `<a class="care-roster-direct-call" data-v11217-roster-owner-call href="tel:${esc(ownerTel)}" aria-label="Call ${esc(p.ownerName || 'owner')} about ${esc(p.dogName || 'this dog')} · ${esc(contactNumber)}"><span>Call Owner</span></a>` : '';
    const ownerDetail = ownerTel ? `<span class="care-roster-contact-detail">${esc(p.ownerName || 'Owner')} · ${esc(contactNumber)}</span>` : '';
    const estimate = canSetEstimate ? '<button type="button" class="care-roster-checkout-estimate" data-roster-checkout-estimate>Set check-out time</button>' : '';
    const extend = canSetEstimate ? `<button type="button" class="v11113-extend-stay-button" data-v11113-extend-stay data-v11113-roster-extend aria-label="${esc(accessibleStayActionLabel('Extend stay for', card, p))}">Extend stay</button>` : '';
    const checkInFirst = canCheckIn && (!canCheckout || p.startDate === today);
    const primaryAction = (checkInFirst ? checkInMarkup : checkOutMarkup) || `<button type="button" data-roster-view-stay aria-label="${esc(accessibleStayActionLabel('View stay for', card, p))}">${icon('document')} View stay</button>`;
    const secondaryActions = (checkInFirst ? checkOutMarkup : checkInMarkup) + ownerCall + estimate + earlyButtonMarkup + extend;
    actions.innerHTML = `<div class="care-roster-primary-action">${primaryAction}</div>
      ${secondaryActions ? `<div class="care-roster-handover-actions">${secondaryActions}</div>` : ''}${ownerDetail}`;
    actions.querySelector('[data-roster-view-stay]')?.addEventListener('click', () => tile.click());
    const earlyButton = actions.querySelector('[data-v11217-early-checkout]');
    if (earlyButton) earlyButton.setAttribute('aria-label', accessibleStayActionLabel('Record early checkout for', card, p));
    const ownerLink = actions.querySelector('[data-v11217-roster-owner-call]');
    if (ownerLink && !ownerLink.dataset.identityGuard) {
      ownerLink.dataset.identityGuard = 'true';
      ownerLink.addEventListener('click', event => {
        const current = payloadForCard(card);
        if (!card.isConnected || current.stayId !== p.stayId || current.stayKey !== p.stayKey || current.dogId !== p.dogId || current.ownerName !== p.ownerName || current.dogName !== p.dogName ||
            String(current.phone || '').trim() !== String(p.phone || '').trim() || safeOwnerTel(current.phone) !== ownerTel) {
          event.preventDefault();
          event.stopPropagation();
        }
      });
    }
    const saveKey = String(p.stayId || '').trim().toLowerCase() ||
      `${String(p.stayKey || '').trim()}|${String(p.dogId || '').trim().toLowerCase()}|${String(p.dogName || '').trim().toLowerCase()}`;
    const saving = activeStatusSaves.has(saveKey);
    actions.querySelectorAll('[data-v11217-roster-checkin],[data-v11217-roster-checkout],[data-v11217-early-checkout],[data-v11113-roster-extend]').forEach(control => { control.disabled = saving; });
  }

  if (typeof baseEnsureCareOperationBar === 'function') {
    window.v110EnsureCareOperationBar = function(card) {
      const result = baseEnsureCareOperationBar(card);
      decorateCard(card);
      return result;
    };
  }

  if (typeof baseEnhanceCareCard === 'function') {
    window.v110EnhanceCareCard = function(card) {
      const result = baseEnhanceCareCard(card);
      decorateCard(card);
      return result;
    };
  }

  const canonicalSave = window.v110SaveOperationalStatus;
  if (typeof canonicalSave === 'function' && !canonicalSave.__v11217RosterLock) {
    const guardedSave = async function(payload, status, target) {
      const key = String(payload?.stayId || '').trim().toLowerCase() ||
        `${String(payload?.stayKey || '').trim()}|${String(payload?.dogId || '').trim().toLowerCase()}|${String(payload?.dogName || '').trim().toLowerCase()}`;
      if (activeStatusSaves.has(key)) throw new Error('A status update is already being saved for this stay.');
      activeStatusSaves.add(key);
      const disabledStates = [];
      allCards().filter(card => {
        const candidate = payloadForCard(card);
        return key === (candidate.stayId ? candidate.stayId.trim().toLowerCase() :
          `${candidate.stayKey.trim()}|${candidate.dogId.trim().toLowerCase()}|${candidate.dogName.trim().toLowerCase()}`);
      }).forEach(card => card.querySelectorAll('[data-v110-checkin],[data-v110-checkout],[data-v11217-early-checkout],[data-v11217-roster-checkin],[data-v11217-roster-checkout],[data-v11113-extend-stay]').forEach(button => { disabledStates.push([button, button.disabled]); button.disabled = true; }));
      try { return await canonicalSave(payload, status, target); }
      finally {
        activeStatusSaves.delete(key);
        disabledStates.forEach(([button, wasDisabled]) => { if (button.isConnected) button.disabled = wasDisabled; });
        allCards().forEach(card => decorateCard(card));
      }
    };
    guardedSave.__v11217RosterLock = true;
    window.v110SaveOperationalStatus = guardedSave;
  }

  function allCards() {
    return Array.from(document.querySelectorAll('.directory-card'));
  }

  function enhanceAll() {
    enhanceQueued = false;
    allCards().forEach(card => {
      try {
        if (typeof window.v110EnsureCareOperationBar === 'function' && card.dataset?.v1082PastStay !== 'true') {
          window.v110EnsureCareOperationBar(card);
        } else {
          decorateCard(card);
        }
      } catch (error) {
        console.warn('V11.2.17 early checkout enhancement skipped:', error);
      }
    });
  }

  function scheduleEnhance() {
    if (enhanceQueued) return;
    enhanceQueued = true;
    window.setTimeout(enhanceAll, 25);
  }

  function ensureModal() {
    let modal = document.getElementById('v11217EarlyCheckoutModal');
    if (modal) return modal;
    ensureStyles();
    modal = document.createElement('div');
    modal.id = 'v11217EarlyCheckoutModal';
    modal.className = 'v11217-modal';
    modal.hidden = true;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'v11217EarlyCheckoutTitle');
    modal.innerHTML = `
      <div class="v11217-modal-card">
        <div class="v11217-modal-head">
          <div><small>OWNER REQUEST</small><h3 id="v11217EarlyCheckoutTitle">⏱️ Early check-out</h3><p>Record an actual departure before the scheduled check-out date.</p></div>
          <button type="button" class="v11217-modal-close" data-v11217-close aria-label="Close early checkout">×</button>
        </div>
        <div class="v11217-modal-body">
          <div class="v11217-modal-dog"><strong data-v11217-dog>Guest</strong><span data-v11217-stay-dates></span></div>
          <div class="v11217-modal-facts">
            <div class="v11217-modal-fact"><small>REASON</small><strong>${esc(REASON)}</strong></div>
            <div class="v11217-modal-fact"><small>ACTUAL CHECKOUT DATE</small><strong data-v11217-actual-date></strong></div>
            <div class="v11217-modal-fact"><small>ORIGINALLY SCHEDULED</small><strong data-v11217-original-date></strong></div>
            <div class="v11217-modal-fact"><small>REQUESTED BY</small><strong data-v11217-requested-by></strong></div>
          </div>
          <div class="v11217-modal-preserve">The original booking dates will be preserved. This only updates the guest's operational status and early-checkout profile.</div>
          <div data-return-checklist></div><div class="v11217-field"><label for="v11217EarlyCheckoutNote">Optional checkout note</label><textarea id="v11217EarlyCheckoutNote" data-v11217-note maxlength="1000" placeholder="Add collection details or other context…"></textarea></div>
          <div class="v11217-action-feedback" data-v11217-feedback role="status" aria-live="polite" hidden><span data-v11217-feedback-message></span><button type="button" data-v11217-retry hidden>Retry early check-out</button></div>
        </div>
        <div class="v11217-discard-prompt" data-v11217-discard-prompt role="group" aria-label="Unsaved note confirmation" hidden><span>Discard this unsaved checkout note?</span><button type="button" data-v11217-discard-keep>Keep editing</button><button type="button" data-v11217-discard-confirm>Discard note</button></div>
        <div class="v11217-modal-actions">
          <button type="button" class="v11217-cancel" data-v11217-close>Cancel</button>
          <button type="button" class="v11217-confirm" data-v11217-confirm>Confirm early check-out</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('.v11217-modal-actions').prepend(modal.querySelector('[data-v11217-discard-prompt]'));
    const note = modal.querySelector('[data-v11217-note]');
    note.style.maxHeight = '180px';
    note.style.overflowY = 'auto';
    modal.addEventListener('input', event => { if (event.target.matches('[data-v11217-note]')) sizeEarlyNote(modal); });
    return modal;
  }

  function showDiscardPrompt(modal, message) {
    const prompt = modal?.querySelector('[data-v11217-discard-prompt]');
    if (!prompt) return false;
    if (!prompt.hidden) { prompt.querySelector('[data-v11217-discard-keep]')?.focus({ preventScroll: true }); return true; }
    const question = prompt.querySelector('span');
    question.id = `${modal.id}DiscardQuestion`;
    question.textContent = message;
    prompt.querySelectorAll('button').forEach(button => button.setAttribute('aria-describedby', question.id));
    const note = modal.querySelector('[data-v11217-note], [data-v11217-guided-note]');
    if (note) {
      prompt.dataset.caretStart = String(note.selectionStart);
      prompt.dataset.caretEnd = String(note.selectionEnd);
      prompt.dataset.noteScroll = String(note.scrollTop);
    }
    prompt.hidden = false;
    const confirm = modal.querySelector('[data-v11217-confirm], [data-v11217-guided-confirm]');
    if (confirm) { prompt.dataset.confirmWasDisabled = confirm.disabled ? 'true' : 'false'; confirm.disabled = true; }
    modal.querySelectorAll('.v11217-modal-actions > button').forEach(button => { button.dataset.discardWasHidden = String(button.hidden); button.hidden = true; });
    prompt.querySelector('[data-v11217-discard-keep]')?.focus({ preventScroll: true });
    return true;
  }
  function hideDiscardPrompt(modal, focusNote = true) {
    const prompt = modal?.querySelector('[data-v11217-discard-prompt]');
    if (!prompt || prompt.hidden) return;
    prompt.hidden = true;
    const confirm = modal.querySelector('[data-v11217-confirm], [data-v11217-guided-confirm]');
    if (confirm) { confirm.disabled = prompt.dataset.confirmWasDisabled === 'true'; delete prompt.dataset.confirmWasDisabled; }
    modal.querySelectorAll('.v11217-modal-actions > button').forEach(button => { button.hidden = button.dataset.discardWasHidden === 'true'; delete button.dataset.discardWasHidden; });
    if (focusNote) {
      const note = modal.querySelector('[data-v11217-note], [data-v11217-guided-note]');
      if (note) { note.focus({ preventScroll: true }); note.setSelectionRange(Number(prompt.dataset.caretStart), Number(prompt.dataset.caretEnd)); note.scrollTop = Number(prompt.dataset.noteScroll); }
    }
  }
  function closeModal(savedSuccess = false, discardConfirmed = false) {
    savedSuccess = savedSuccess === true;
    const modal = document.getElementById('v11217EarlyCheckoutModal');
    if (!modal || modal.hidden || (earlyCheckoutBusy && !savedSuccess)) return;
    if (!savedSuccess && !discardConfirmed && String(modal.querySelector('[data-v11217-note]')?.value || '').trim()) { showDiscardPrompt(modal, 'Discard this unsaved checkout note?'); return; }
    hideDiscardPrompt(modal, false);
    const completionPayload = savedSuccess && activeCard ? { ...payloadForCard(activeCard) } : null;
    modal.hidden = true;
    modal.querySelector('[data-v11217-discard-prompt]').hidden = true;
    activeCard = null;
    const focus = previousFocus;
    previousFocus = null;
    if (completionPayload && typeof window.WAFFLE_DEPARTURE_MESSAGE?.focusCompletion === 'function' &&
        window.WAFFLE_DEPARTURE_MESSAGE.focusCompletion(completionPayload)) return;
    try { focus?.focus?.(); } catch (_) {}
  }

  function setEarlyFeedback(message, retry) {
    const modal = document.getElementById('v11217EarlyCheckoutModal');
    const region = modal?.querySelector('[data-v11217-feedback]');
    if (!region) return;
    const text = region.querySelector('[data-v11217-feedback-message]');
    const button = region.querySelector('[data-v11217-retry]');
    text.textContent = String(message || 'Early check-out could not be saved.');
    region.hidden = false;
    region.setAttribute('role', 'alert');
    region.setAttribute('aria-live', 'assertive');
    button.hidden = typeof retry !== 'function';
    button.onclick = typeof retry === 'function' ? retry : null;
  }

  function actionCanRetry(error) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    const message = String(error?.message || error || '');
    if (/conflict|collision|duplicate|ambiguous|several .*match|multiple .*match|operation rows match|invalid stay|changed|reload|does not match|did not confirm|review .*booking|cannot be queued|already being saved|offline/i.test(message)) return false;
    return error instanceof TypeError || /network|timed? ?out|fetch failed|connection (?:was )?(?:lost|interrupted|failed)|temporarily unavailable|http 5\d\d|server error/i.test(message);
  }

  function identityMatchesCard(card, payload, originalStayId) {
    if (!card?.isConnected) return false;
    const current = payloadForCard(card);
    return current.stayId === (String(originalStayId || '').trim() || String(payload.stayId || '').trim()) &&
      current.stayKey === payload.stayKey && current.dogId === payload.dogId && current.dogName === payload.dogName &&
      current.startDate === payload.startDate && current.endDate === payload.endDate;
  }

  function openModal(card, trigger) {
    const p = payloadForCard(card);
    if (!earlyCheckoutEligible(card)) return;
    const modal = ensureModal();
    hideDiscardPrompt(modal, false);
    activeCard = card;
    previousFocus = trigger || document.activeElement;
    modal.querySelector('[data-v11217-dog]').textContent = p.dogName || 'Guest';
    modal.querySelector('[data-v11217-stay-dates]').textContent = `${formatDate(p.startDate)} → ${formatDate(p.endDate)}`;
    modal.querySelector('[data-v11217-actual-date]').textContent = formatDate(todayKey());
    modal.querySelector('[data-v11217-original-date]').textContent = formatDate(p.endDate);
    modal.querySelector('[data-v11217-requested-by]').textContent = p.ownerName || 'Owner';
    modal.querySelector('[data-v11217-note]').value = '';
    modal.querySelector('[data-v11217-discard-prompt]').hidden = true;
    modal.querySelector('[data-v11217-feedback]').hidden = true;
    modal.hidden = false;
    window.mountBelongingsReturns?.(modal.querySelector('[data-return-checklist]'), p, false, true);
    sizeEarlyNote(modal);
    window.setTimeout(() => modal.querySelector('[data-v11217-note]')?.focus(), 0);
  }

  async function confirmEarlyCheckout(button) {
    if (earlyCheckoutBusy) return;
    const card = activeCard;
    if (!card || !earlyCheckoutEligible(card)) {
      closeModal();
      return;
    }
    const modal = ensureModal();
    if (!modal.querySelector('[data-v11217-discard-prompt]').hidden) return;
    const p = payloadForCard(card);
    const originalStayId = p.stayId;
    const note = String(modal.querySelector('[data-v11217-note]')?.value || '').trim();
    const actualDate = todayKey();
    const payload = {
      ...p,
      action: 'early_checkout_stay',
      earlyCheckout: true,
      checkoutType: 'early',
      checkoutReasonCode: REASON_CODE,
      checkoutReason: REASON,
      originalEndDate: p.endDate,
      actualCheckoutDate: actualDate,
      checkoutRequestedBy: p.ownerName || 'Owner',
      note,
      clientVersion: VERSION
    };

    const originalText = button.textContent;
    const retryButton = modal.querySelector('[data-v11217-retry]');
    button.disabled = true;
    if (retryButton) retryButton.disabled = true;
    button.textContent = '⏳ Recording early checkout…';
    earlyCheckoutBusy = true;
    modal.querySelector('[data-v11217-note]').readOnly = true;
    modal.querySelectorAll('[data-v11217-close]').forEach(control => { control.disabled = true; });
    modal.querySelectorAll('[data-v11217-discard-keep],[data-v11217-discard-confirm]').forEach(control => { control.disabled = true; });
    modal.setAttribute('aria-busy', 'true');
    try {
      if (typeof window.v110SaveOperationalStatus !== 'function') {
        throw new Error('Stay operations service is unavailable.');
      }
      const response = await window.v110SaveOperationalStatus(payload, 'checked_out', card);
      if (response?.queued) throw new Error('Early check-out cannot be queued offline. Nothing was saved.');
      if (!identityMatchesCard(card, payload, originalStayId)) {
        setEarlyFeedback('The selected booking changed while saving. Review its current identity and refresh Care before taking another action.');
        return;
      }
      if (response?.record?.stayId && !p.stayId && String(response.record.stayKey || '') === p.stayKey) {
        p.stayId = String(response.record.stayId);
        if (card.dataset) card.dataset.directoryStayId = p.stayId;
      }
      if (typeof window.WAFFLE_DEPARTURE_MESSAGE?.publishVerified === 'function') {
        window.WAFFLE_DEPARTURE_MESSAGE.publishVerified(p, response, card);
      }
      if (typeof window.v1086MoveCheckedOutStayToPast === 'function') window.v1086MoveCheckedOutStayToPast(card, p);
      allCards().filter(candidate => p.stayId
        ? payloadForCard(candidate).stayId.toLowerCase() === p.stayId.toLowerCase()
        : payloadForCard(candidate).stayKey === p.stayKey).forEach(decorateCard);
      if (typeof window.renderV10OperationsHome === 'function') {
        try {
          const events = window.globalCalendar?.getEvents?.() || window.v110LatestCalendarEvents || [];
          window.renderV10OperationsHome(events.slice ? events.slice() : events);
        } catch (_) {}
      }
      if (typeof window.showWaffleForegroundPush === 'function') {
        window.showWaffleForegroundPush({
          title: `⏱️ ${p.dogName} checked out early`,
          body: 'Owner-requested early checkout recorded. Original booking dates were preserved.'
        });
      }
      try {
        window.dispatchEvent(new CustomEvent('waffle:early-checkout-recorded', {
          detail: {
            version: VERSION,
            stayKey: p.stayKey,
            stayId: p.stayId,
            dogName: p.dogName,
            actualCheckoutDate: actualDate,
            originalEndDate: p.endDate,
            reasonCode: REASON_CODE
          }
        }));
      } catch (_) {}
      if (typeof window.v110ClearActionFeedback === 'function') window.v110ClearActionFeedback(card, `${p.dogName} checked out early successfully.`);
      closeModal(true);
      scheduleEnhance();
    } catch (error) {
      const message = String(error?.message || error || 'Unknown error');
      const structural = /conflict|collision|duplicate|ambiguous|several .*match|multiple .*match|operation rows match|invalid stay|changed|reload|does not match|did not confirm|review .*booking/i.test(message);
      const guidance = structural ? ' Review the booking identity and refresh Care before taking another action.' : '';
      const retry = actionCanRetry(error) && identityMatchesCard(card, payload, originalStayId);
      setEarlyFeedback(`Early check-out could not be saved. ${message}${guidance}`, retry ? () => confirmEarlyCheckout(button) : null);
    } finally {
      earlyCheckoutBusy = false;
      modal.querySelector('[data-v11217-note]').readOnly = false;
      modal.querySelectorAll('[data-v11217-close]').forEach(control => { control.disabled = false; });
      modal.querySelectorAll('[data-v11217-discard-keep],[data-v11217-discard-confirm]').forEach(control => { control.disabled = false; });
      modal.removeAttribute('aria-busy');
      button.disabled = false;
      button.textContent = originalText;
      if (retryButton) retryButton.disabled = false;
    }
  }

  async function handleGuidedRosterAction(event, profileCheckoutButton = null) {
    const checkinButton = event.target?.closest?.('[data-v11217-roster-checkin]');
    const checkoutButton = event.target?.closest?.('[data-v11217-roster-checkout]') || profileCheckoutButton;
    const button = checkinButton || checkoutButton;
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const card = button.closest('.directory-card');
    if (!card || button.disabled) return;
    const payload = payloadForCard(card);
    let continuity = null;
    if (checkinButton) { try { continuity = window.WAFFLE_CARE_ROSTER_FOCUS?.captureCheckIn?.(card, checkinButton) || null; } catch (_) {} }
    const originalStayId = payload.stayId;
    const status = checkinButton ? 'checked_in' : 'checked_out';
    const original = button.textContent;
    const actions = button.closest('[data-v11217-roster-actions]') || button.parentElement;
    const actionName = status === 'checked_in' ? 'Check-in' : 'Check-out';
    let activeButton = button;
    const attempt = async (checkoutNote = '') => {
      if (!identityMatchesCard(card, payload, originalStayId)) {
        if (status === 'checked_in' && continuity) { try { window.WAFFLE_CARE_ROSTER_FOCUS?.cancelCheckIn?.(continuity); } catch (_) {} }
        return status === 'checked_out'
          ? { message: 'This card changed while saving. The current stay was not moved; review its identity in Care.', retryable: false }
          : false;
      }
      activeButton = card.querySelector(status === 'checked_in' ? '[data-v11217-roster-checkin]' :
        profileCheckoutButton ? '[data-v110-checkout]' : '[data-v11217-roster-checkout]') || activeButton;
      if (!activeButton?.isConnected) {
        if (status === 'checked_in' && continuity) { try { window.WAFFLE_CARE_ROSTER_FOCUS?.cancelCheckIn?.(continuity); } catch (_) {} }
        if (typeof window.v110ShowActionFeedback === 'function') window.v110ShowActionFeedback(card, `${actionName} is no longer available for this stay. Refresh Care and review its current status.`);
        return;
      }
      activeButton.disabled = true;
      activeButton.textContent = status === 'checked_in' ? '⏳ Checking in…' : '⏳ Checking out…';
      try {
      const current = payloadForCard(card);
      const currentState = typeof window.v110OperationDisplayState === 'function' ? window.v110OperationDisplayState(card) : null;
      const statusStillAvailable = status === 'checked_in'
        ? currentState?.code === 'date_active'
        : ['date_active', 'checked_in'].includes(currentState?.code);
      if (!card.isConnected || card.dataset?.v1082PastStay === 'true' ||
          current.stayId !== payload.stayId || current.stayKey !== payload.stayKey || current.dogId !== payload.dogId ||
          current.startDate > todayKey() || (!profileCheckoutButton && current.endDate < todayKey()) || !statusStillAvailable || currentState?.code === 'collision') {
        throw new Error('This roster card changed. Reload the current stay before trying again.');
      }
      if (typeof window.v110SaveOperationalStatus !== 'function') throw new Error('Stay operations service is unavailable.');
      const savePayload = status === 'checked_out' && checkoutNote ? { ...payload, note: checkoutNote } : payload;
      const response = await window.v110SaveOperationalStatus(savePayload, status, card, () => {
        if (activeButton?.isConnected) activeButton.textContent = 'Confirming…';
        const checkoutConfirm = document.querySelector('#v11217GuidedCheckout:not([hidden]) [data-v11217-guided-confirm]');
        if (status === 'checked_out' && checkoutConfirm) checkoutConfirm.textContent = 'Confirming…';
      });
      if (response?.queued) throw new Error('Stay operations cannot be queued offline. Nothing was saved.');
      if (!payload.stayId && savePayload.stayId) payload.stayId = savePayload.stayId;
      if (!identityMatchesCard(card, payload, originalStayId)) return status === 'checked_out'
        ? { message: 'This card changed while saving. The current stay was not moved; review its identity in Care.', retryable: false }
        : false;
      if (status === 'checked_out' && typeof window.WAFFLE_DEPARTURE_MESSAGE?.publishVerified === 'function') {
        window.WAFFLE_DEPARTURE_MESSAGE.publishVerified(payload, response, card);
      }
      if (status === 'checked_out' && typeof window.v1086MoveCheckedOutStayToPast === 'function') {
        window.v1086MoveCheckedOutStayToPast(card, payload);
      }
      if (typeof window.v110EnsureCareOperationBar === 'function') window.v110EnsureCareOperationBar(card);
      scheduleEnhance();
      if (typeof window.showWaffleForegroundPush === 'function') window.showWaffleForegroundPush({
        title: status === 'checked_in' ? `🏡 ${payload.dogName} checked in` : `👋 ${payload.dogName} checked out`,
        body: status === 'checked_in' ? 'Operational stay tracking is now active.' : 'The stay has moved to Past.'
      });
      const feedbackHost = card;
      if (typeof window.v110ClearActionFeedback === 'function') window.v110ClearActionFeedback(feedbackHost, `${payload.dogName} ${status === 'checked_in' ? 'checked in' : 'checked out'} successfully.`);
      if (status === 'checked_in') { try { window.WAFFLE_CARE_ROSTER_FOCUS?.completeCheckIn?.(continuity, card, { ...payload, verified: true }); } catch (_) {} }
      return status === 'checked_out' ? { ok: true, payload, response } : true;
    } catch (error) {
      if (!identityMatchesCard(card, payload, originalStayId)) return status === 'checked_out'
        ? { message: 'This card changed while saving. The current stay was not moved; review its identity in Care.', retryable: false }
        : false;
      const message = String(error?.message || error || 'Unknown error');
      const structural = /conflict|collision|duplicate|ambiguous|several .*match|multiple .*match|operation rows match|invalid stay|changed|reload|does not match|did not confirm|review .*booking/i.test(message);
      const guidance = structural ? ' Review the booking identity and refresh Care before taking another action.' : '';
      const retry = actionCanRetry(error);
      if (typeof window.v110ShowActionFeedback === 'function') window.v110ShowActionFeedback(card, `${actionName} could not be saved. ${message}${guidance}`, status === 'checked_in' && retry ? attempt : null);
      return status === 'checked_out'
        ? { message: `Check-out could not be saved. ${message}${guidance}`, retryable: retry }
        : false;
    } finally {
      if (status === 'checked_in' && continuity) { try { window.WAFFLE_CARE_ROSTER_FOCUS?.cancelCheckIn?.(continuity); } catch (_) {} }
      activeButton = card.querySelector(status === 'checked_in' ? '[data-v11217-roster-checkin]' : '[data-v11217-roster-checkout]') || activeButton;
      if (activeButton?.isConnected) { activeButton.disabled = false; activeButton.textContent = original; }
    }
    };
    if (checkoutButton) {
      openGuidedCheckout(card, button, attempt, payload);
      return;
    }
    await attempt();
  }
  document.addEventListener('click', handleGuidedRosterAction);

  let guidedCheckoutAttempt = null;
  let guidedCheckoutBusy = false;
  let guidedCheckoutCard = null;
  let guidedCheckoutPayload = null;
  let guidedTodayReview = null;
  let guidedReviewPromise = null;
  let guidedReviewSequence = 0;
  function sameGuidedStay(a, b) {
    return !!a && !!b && !!a.stayId && !!a.dogId && !!a.stayKey &&
      String(a.stayId) === String(b.stayId) && String(a.dogId) === String(b.dogId) && String(a.stayKey) === String(b.stayKey);
  }
  function ensureGuidedCheckout() {
    let modal = document.getElementById('v11217GuidedCheckout');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'v11217GuidedCheckout';
    modal.className = 'v11217-modal';
    modal.hidden = true;
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'v11217GuidedCheckoutTitle');
    modal.setAttribute('aria-describedby', 'v11217GuidedCheckoutDescription');
    modal.innerHTML = `<section class="v11217-modal-card">
      <header class="v11217-modal-head"><div><small>DEPARTURE</small><h3 id="v11217GuidedCheckoutTitle" tabindex="-1">Check-out</h3><p id="v11217GuidedCheckoutDescription">Review this stay before confirming departure.</p></div><button type="button" class="v11217-modal-close" data-v11217-guided-close aria-label="Close check-out">×</button></header>
      <div class="v11217-modal-body"><div class="v11217-modal-dog"><strong data-v11217-guided-dog></strong><span data-v11217-guided-dogid></span><div class="v11217-guided-dates"><span><small>Booked stay</small><span data-v11217-guided-dates></span></span><span><small data-v11217-guided-checkout-caption>Check-out today</small><span data-v11217-guided-checkout-today></span></span></div></div>
      <section class="palz-departure-summary" aria-label="Departure summary"><div class="palz-departure-pickup"><strong>Pick-up time</strong><span data-palz-departure-pickup role="status"></span></div>
      <div class="v11217-guided-owner" data-v11217-guided-owner hidden><span data-v11217-guided-owner-name></span><a data-v11217-guided-owner-call hidden>Call owner</a></div><details class="v11217-guided-handover" data-v11217-guided-handover hidden><summary>Saved handover note<span data-v11217-guided-handover-preview hidden></span></summary><div data-v11217-guided-handover-note></div></details>
      <div class="v11217-guided-checklist"><section class="v11217-guided-evidence" data-v11217-guided-belongings-section><strong>Belongings</strong><p data-palz-belongings-preview hidden></p><details data-v11217-guided-belongings-details><summary data-v11217-guided-belongings-summary></summary><div data-v11217-guided-belongings></div></details><div class="v11217-guided-unknown" data-v11217-guided-belongings-unknown hidden>Not available in this summary</div></section><section class="v11217-guided-evidence" data-v11217-guided-medication-section><strong>Medication</strong><div data-v11217-guided-medication></div><div class="v11217-guided-unknown" data-v11217-guided-medication-unknown hidden>Not available in this summary</div></section></div>
      </section>
      <div class="v11217-guided-missing" data-v11217-guided-missing hidden><span data-v11217-guided-missing-message>Review saved care before handover.</span><button type="button" data-v11217-guided-review-care>Review missing details</button></div>
      <div data-return-checklist></div><div class="v11217-field"><label for="v11217GuidedCheckoutNote">Departure note (optional)</label><textarea id="v11217GuidedCheckoutNote" data-v11217-guided-note rows="2" maxlength="1000" placeholder="Optional handover details…"></textarea></div>
      <div class="v11217-action-feedback" data-v11217-guided-feedback role="alert" aria-live="assertive" hidden></div></div>
      <div class="v11217-discard-prompt" data-v11217-discard-prompt role="group" aria-label="Unsaved note confirmation" hidden><span>Discard this unsaved departure note?</span><button type="button" data-v11217-discard-keep>Keep editing</button><button type="button" data-v11217-discard-confirm>Discard note</button></div><footer class="v11217-modal-actions"><button type="button" class="v11217-cancel" data-v11217-guided-close>Cancel</button><button type="button" class="v11217-confirm" data-v11217-guided-confirm>Confirm check-out</button></footer>
      </section>`;
    document.body.appendChild(modal);
    modal.querySelector('.v11217-modal-actions').prepend(modal.querySelector('[data-v11217-discard-prompt]'));
    const note = modal.querySelector('[data-v11217-guided-note]');
    note.style.maxHeight = '180px';
    note.style.overflowY = 'auto';
    modal.addEventListener('click', event => {
      if (event.target.closest('[data-v11217-guided-review-care]')) { void reviewGuidedCare(); return; }
      if (event.target.closest('[data-v11217-discard-keep]')) { event.preventDefault(); if (!guidedCheckoutBusy) hideDiscardPrompt(modal); return; }
      if (event.target.closest('[data-v11217-discard-confirm]')) { event.preventDefault(); if (!guidedCheckoutBusy) closeGuidedCheckout(false, true); return; }
      if (!guidedCheckoutBusy && (event.target === modal || event.target.closest('[data-v11217-guided-close]'))) closeGuidedCheckout(false);
      if (event.target.closest('[data-v11217-guided-confirm]')) runGuidedCheckout();
    });
    modal.addEventListener('input', event => {
      if (event.target.matches('[data-v11217-guided-note]')) sizeGuidedNote(modal);
    });
    modal.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); if (!guidedCheckoutBusy) { const prompt = modal.querySelector('[data-v11217-discard-prompt]'); if (!prompt.hidden) hideDiscardPrompt(modal); else closeGuidedCheckout(false); } }
      if (event.key === 'Tab') {
        const visible = node => {
          if (!node.isConnected || node.disabled || node.closest('[hidden],[aria-hidden="true"],[inert]') || !node.getClientRects().length) return false;
          const style = getComputedStyle(node);
          return style.visibility !== 'hidden' && style.display !== 'none';
        };
        const items = [...modal.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')].filter(visible);
        const first = items[0], last = items[items.length - 1];
        const heading = modal.querySelector('#v11217GuidedCheckoutTitle');
        if (event.shiftKey && (document.activeElement === first || document.activeElement === heading)) { event.preventDefault(); (last || heading).focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        else if (!items.length) { event.preventDefault(); heading.focus(); }
      }
    });
    return modal;
  }
  function sizeGuidedNote(modal) {
    const note = modal.querySelector('[data-v11217-guided-note]');
    if (!note || modal.hidden) return;
    const border = note.offsetHeight - note.clientHeight;
    note.style.height = 'auto';
    note.style.height = `${Math.min(180, Math.max(76, note.scrollHeight + border))}px`;
  }
  function sizeEarlyNote(modal) {
    const note = modal?.querySelector('[data-v11217-note]');
    if (!note) return;
    const border = note.offsetHeight - note.clientHeight;
    note.style.height = 'auto';
    note.style.overflowY = 'auto';
    note.style.height = `${Math.min(180, Math.max(82, note.scrollHeight + border))}px`;
  }
  function safeOwnerTel(value) {
    const raw = window.formatWaffleContactPhone ? window.formatWaffleContactPhone(value) : String(value || '').trim();
    let normalized = '';
    try {
      normalized = typeof window.normalizeDirectoryPhoneForTel === 'function'
        ? String(window.normalizeDirectoryPhoneForTel(raw) || '')
        : (/^[+\d\s().-]+$/.test(raw) && (!raw.includes('+') || /^\s*\+/.test(raw)) && (raw.match(/\+/g) || []).length <= 1 ? `${raw.startsWith('+') ? '+' : ''}${raw.replace(/\D/g, '')}` : '');
    } catch (_) { return ''; }
    const digits = normalized.replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15 && /^\+?\d+$/.test(normalized) ? normalized : '';
  }
  let guidedTrigger = null;
  async function showDeparturePickup(modal, payload, attempt) {
    const pickup = modal.querySelector('[data-palz-departure-pickup]');
    const read = window.PALZ_SITTER_PLANNING?.pickupTimeForStay;
    pickup.textContent = 'Time unavailable';
    if (!read || !payload.dogId || !payload.stayId || !payload.stayKey) return;
    pickup.textContent = 'Checking saved time…';
    const isCurrent = () => !modal.hidden && guidedCheckoutAttempt === attempt && sameGuidedStay(payload, guidedCheckoutPayload);
    try {
      const time = await read({stayId:payload.stayId, dogId:payload.dogId, stayKey:payload.stayKey});
      if (!isCurrent()) return;
      const result = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
      pickup.textContent = time ? 'Time unavailable' : 'Time not set';
      if (!result) return;
      const hour = Number(result[1]);
      pickup.textContent = `${hour % 12 || 12}:${result[2]} ${hour >= 12 ? 'pm' : 'am'}`;
      if (payload.endDate !== todayKey()) pickup.textContent += ' · ' + formatDate(payload.endDate);
    } catch (_) {
      if (isCurrent()) pickup.textContent = 'Time unavailable';
    }
  }
  function openGuidedCheckout(card, trigger, attempt, payload, todayReview = null) {
    if (guidedCheckoutBusy || guidedCheckoutAttempt) return;
    const modal = ensureGuidedCheckout();
    hideDiscardPrompt(modal, false);
    guidedTrigger = trigger;
    guidedCheckoutAttempt = attempt;
    guidedCheckoutCard = card;
    guidedTodayReview = todayReview;
    guidedCheckoutPayload = { ...payload };
    guidedReviewSequence += 1;
    guidedReviewPromise = null;
    const dogName = String(payload.dogName || '').trim() || 'Guest';
    const title = modal.querySelector('#v11217GuidedCheckoutTitle');
    title.textContent = `Check-out for ${dogName}`;
    const context = accessibleStayContext(card, payload, true);
    modal.querySelector('#v11217GuidedCheckoutDescription').textContent = context.length
      ? `${context.join(' · ')}. Review this stay before confirming departure.`
      : 'Review this stay before confirming departure.';
    modal.querySelector('[data-v11217-guided-dog]').textContent = dogName;
    const owner = modal.querySelector('[data-v11217-guided-owner]');
    const ownerName = String(payload.ownerName || '').trim();
    const ownerTel = safeOwnerTel(payload.phone);
    owner.hidden = !ownerName && !ownerTel;
    modal.querySelector('[data-v11217-guided-owner-name]').textContent = ownerName ? `Owner: ${ownerName}` : (ownerTel ? 'Owner contact' : '');
    const callOwner = modal.querySelector('[data-v11217-guided-owner-call]');
    callOwner.hidden = !ownerTel;
    callOwner.textContent = ownerTel ? `Call owner · ${window.formatWaffleContactPhone ? window.formatWaffleContactPhone(payload.phone) : String(payload.phone || '').trim()}` : 'Call owner';
    if (ownerTel) callOwner.href = `tel:${ownerTel}`; else callOwner.removeAttribute('href');
    const savedNote = card?.querySelector('[data-directory-edit-field="notes"]')?.dataset?.directoryCurrentValue ?? payload.handoverNote;
    const handover = modal.querySelector('[data-v11217-guided-handover]');
    const handoverPreview = modal.querySelector('[data-v11217-guided-handover-preview]');
    const handoverText = String(savedNote || '');
    const trimmedHandover = handoverText.trim();
    const handoverLineCount = handoverText ? handoverText.split(/\r\n|[\n\r\u2028\u2029]/).length : 0;
    const meaningfulHandover = !!trimmedHandover && !/^(?:not set|no notes?(?: saved| recorded)?|no handover note(?: recorded| saved)?|not provided|none|n\/a|loading(?:\.\.\.)?|not loaded|not available|unavailable|unable to load|error loading)(?:\s*\.)?$/i.test(trimmedHandover);
    const openHandover = meaningfulHandover && Array.from(handoverText).length <= 120 && handoverLineCount <= 2;
    handover.hidden = !meaningfulHandover;
    handover.open = !!openHandover;
    handoverPreview.hidden = !meaningfulHandover || openHandover;
    handoverPreview.textContent = '';
    if (meaningfulHandover && !openHandover) {
      const excerpt = handoverText.replace(/\s+/gu, ' ').trim();
      const points = Array.from(excerpt);
      handoverPreview.textContent = ` · ${points.length > 66 ? `${points.slice(0, 66).join('').trimEnd()}…` : points.join('')}`;
    }
    modal.querySelector('[data-v11217-guided-handover-note]').textContent = meaningfulHandover ? handoverText : '';
    const dogNumber = publicDogNumberForCard(card, payload.dogNumber);
    modal.querySelector('[data-v11217-guided-dogid]').textContent = dogNumber ? `Dog ID: ${dogNumber}` : '';
    modal.querySelector('[data-v11217-guided-dates]').textContent = `${formatDate(payload.startDate)} → ${formatDate(payload.endDate)}`;
    const today = todayKey();
    modal.querySelector('[data-v11217-guided-checkout-today]').textContent = formatDate(today);
    const loadedValue = selectors => {
      for (const selector of selectors) {
        const node = card?.querySelector(selector);
        if (node && !node.matches('[aria-busy="true"],[data-pending="true"],.is-pending,[data-loading="true"]')) {
          const empty = node.querySelector('.belongings-summary-empty');
          const list = node.querySelector('.belongings-summary-list');
          const listItems = list ? [...list.children].map(item => item.textContent.trim()).filter(Boolean) : [];
          const value = String(empty?.textContent || node.dataset?.value || (list ? '' : node.textContent) || '').trim();
          if ((listItems.length || value) && !/loading|not loaded|pending|unavailable|needs identity review/i.test([value, ...listItems].join(' '))) return { value, listItems };
        }
      }
      return null;
    };
    const belongings = loadedValue(['[data-belongings-summary]']);
    const medication = loadedValue(['[data-care-brief-medication]']);
    const setEvidence = (kind, evidence) => renderGuidedEvidence(modal, kind, evidence);
    setEvidence('belongings', belongings);
    setEvidence('medication', medication);
    const exactStay = { stayId: payload.stayId, dogId: payload.dogId, stayKey: payload.stayKey };
    modal.querySelector('[data-v11217-guided-note]').value = '';
    modal.querySelector('[data-v11217-discard-prompt]').hidden = true;
    const missingEvidence = !belongings || !medication;
    const reviewCare = modal.querySelector('[data-v11217-guided-review-care]');
    const hasStableIdentity = !!exactStay.stayId && !!exactStay.dogId && !!exactStay.stayKey;
    modal.querySelector('[data-v11217-guided-missing]').hidden = !missingEvidence;
    reviewCare.hidden = !missingEvidence || !hasStableIdentity;
    reviewCare.disabled = false;
    reviewCare.textContent = 'Review missing details';
    modal.querySelector('[data-v11217-guided-missing-message]').textContent = 'Review saved care before handover.';
    modal.querySelector('[data-v11217-guided-feedback]').hidden = true;
    modal.querySelector('[data-v11217-guided-confirm]').disabled = false;
    modal.querySelector('[data-v11217-guided-confirm]').textContent = 'Confirm check-out';
    modal.querySelectorAll('[data-v11217-guided-close]').forEach(button => { button.disabled = false; });
    modal.hidden = false;
    window.mountBelongingsReturns?.(modal.querySelector('[data-return-checklist]'), exactStay, false, true);
    void showDeparturePickup(modal, payload, attempt);
    sizeGuidedNote(modal);
    title.focus();
  }
  function renderGuidedEvidence(modal, kind, evidence, { unknown: remainUnknown = false } = {}) {
    const details = modal.querySelector(`[data-v11217-guided-${kind}-details]`);
    const content = modal.querySelector(`[data-v11217-guided-${kind}]`);
    const unknown = modal.querySelector(`[data-v11217-guided-${kind}-unknown]`);
    unknown.hidden = !!evidence && !remainUnknown;
    if (details) {
      const summary = modal.querySelector(`[data-v11217-guided-${kind}-summary]`);
      const direct = !!evidence && evidence.listItems.length <= 1 && !remainUnknown;
      details.open = direct;
      summary.hidden = direct && evidence.listItems.length > 0;
      details.hidden = !evidence;
      const preview = modal.querySelector('[data-palz-belongings-preview]');
      const items = evidence?.listItems || [];
      const shortList = items.length > 1 && items.length <= 3 ? items.join(' · ') : '';
      preview.hidden = !shortList || shortList.length > 120 || remainUnknown;
      preview.textContent = preview.hidden ? '' : shortList;
      if (evidence) summary.textContent = evidence.listItems.length
        ? `${evidence.listItems.length} ${evidence.listItems.length === 1 ? 'item' : 'items'} listed · review`
        : kind === 'belongings' && /no belongings recorded/i.test(evidence.value)
          ? '0 items recorded · review'
          : 'Recorded details · review';
    }
    content.replaceChildren();
    if (!evidence) return;
    if (evidence.listItems.length) {
      const list = document.createElement('ul');
      evidence.listItems.forEach(item => { const li = document.createElement('li'); li.textContent = item; list.appendChild(li); });
      content.appendChild(list);
    } else content.textContent = evidence.value;
  }
  function openTodayDeparture(trigger, payload, isCurrent, confirm) {
    openGuidedCheckout(null, trigger, note => confirm(note, () => {
      ensureGuidedCheckout().querySelector('[data-v11217-guided-confirm]').textContent = 'Confirming…';
    }), payload, {isCurrent});
  }

  function exactGuidedCard(expected) {
    const matchingCards = [...document.querySelectorAll('.directory-card')].filter(candidate => sameGuidedStay(expected, payloadForCard(candidate)));
    return matchingCards.length === 1 && matchingCards[0] === guidedCheckoutCard && guidedCheckoutCard?.isConnected ? guidedCheckoutCard : null;
  }
  function guidedStayProofMatches(record, expected, profileApi = false, card = null) {
    if (!record) return false;
    if (profileApi && typeof window.WAFFLE_CARE_PROFILE_READS?.matches === 'function') return window.WAFFLE_CARE_PROFILE_READS.matches(card, record);
    const proof = record.identity || record.identityResolution?.identity;
    const state = record.resolution?.status || record.identityResolution?.status;
    return !!proof && ['resolved', 'not_found'].includes(state) &&
      String(proof.stayKey || '') === String(expected.stayKey) &&
      String(proof.stayId || '').toLowerCase() === String(expected.stayId).toLowerCase() &&
      String(proof.dogId || '').toLowerCase() === String(expected.dogId).toLowerCase();
  }
  function evidenceFromBelongings(record) {
    const items = record?.items && typeof record.items === 'object' ? record.items : {};
    const labels = { waterBowls: 'Water bowls', foodBowls: 'Food bowls', blankets: 'Blankets', beds: 'Beds', petCrates: 'Pet crates', toys: 'Toys', leadsHarnesses: 'Leads / harnesses', medication: 'Medication', other: 'Other' };
    const listItems = Object.entries(items).map(([key, item]) => {
      if (!item || typeof item !== 'object' || (!item.present && !String(item.description || '').trim())) return '';
      const label = labels[key] || key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
      const state = item.present ? 'Present' : '';
      const description = String(item.description || '').trim();
      return [label, state, description].filter(Boolean).join(' · ');
    }).filter(Boolean);
    return { value: listItems.length ? '' : record?.identityResolution?.status === 'not_found' ? 'No belongings record found' : 'No belongings recorded', listItems };
  }
  async function reviewGuidedCare() {
    if (guidedCheckoutBusy || !guidedCheckoutPayload || guidedReviewPromise) return guidedReviewPromise;
    const expected = { stayId: guidedCheckoutPayload.stayId, dogId: guidedCheckoutPayload.dogId, stayKey: guidedCheckoutPayload.stayKey };
    const card = exactGuidedCard(expected);
    const today = guidedTodayReview;
    const targetStillCurrent = () => today ? today.isCurrent() : !!card && exactGuidedCard(expected) === card;
    const modal = ensureGuidedCheckout();
    const button = modal.querySelector('[data-v11217-guided-review-care]');
    const confirm = modal.querySelector('[data-v11217-guided-confirm]');
    const note = modal.querySelector('[data-v11217-guided-note]');
    const feedback = modal.querySelector('[data-v11217-guided-feedback]');
    if (!targetStillCurrent() || modal.hidden || !expected.stayId || !expected.dogId || !expected.stayKey) {
      feedback.textContent = 'This selected stay changed or cannot be uniquely verified. Keep this sheet open and reload the current stay before checkout.';
      feedback.hidden = false;
      return;
    }
    const needsBelongings = modal.querySelector('[data-v11217-guided-belongings-unknown]').hidden === false;
    const needsMedication = modal.querySelector('[data-v11217-guided-medication-unknown]').hidden === false;
    if (!needsBelongings && !needsMedication) return;
    const sequence = ++guidedReviewSequence;
    const wasConfirmDisabled = confirm.disabled;
    const reviewHadFocus = document.activeElement === button;
    button.disabled = true;
    button.textContent = 'Loading care details…';
    confirm.disabled = true;
    feedback.hidden = true;
    const isCurrent = () => sequence === guidedReviewSequence && !modal.hidden && sameGuidedStay(expected, guidedCheckoutPayload) && targetStillCurrent();
    const reportChangedStay = () => {
      if (sequence !== guidedReviewSequence || modal.hidden) return;
      feedback.textContent = 'The selected stay changed while details were loading. No new details were applied; reload the current stay before checkout.';
      feedback.hidden = false;
    };
    const readOne = async (kind, api, matches) => {
      let result;
      if (today) {
        const action = kind === 'belongings' ? 'get_guest_belongings' : 'get_guest_profile';
        result = { data: await window.queryAppsScript?.({action, ...expected}, {maxAttempts:1, timeoutMs:15000}) };
      } else {
        if (typeof api?.read !== 'function') throw new Error(`${kind === 'belongings' ? 'Belongings' : 'Medication'} details cannot be loaded right now.`);
        result = await api.read(card, { force: true });
      }
      const record = result?.data?.record;
      if ((result?.data?.result && result.data.result !== 'success') || result?.superseded || result?.identityMismatch || result?.offlineFallback || result?.refreshFailed || result?.cachedOnly || !matches(record)) throw new Error(`${kind === 'belongings' ? 'Belongings' : 'Medication'} details could not be verified for this stay.`);
      return record;
    };
    const reads = [];
    if (needsBelongings) reads.push(readOne('belongings', window.WAFFLE_CARE_BELONGINGS_READS, (record) => guidedStayProofMatches(record, expected)));
    if (needsMedication) reads.push(readOne('medication', window.WAFFLE_CARE_PROFILE_READS, record => guidedStayProofMatches(record, expected, !today, card)));
    guidedReviewPromise = Promise.allSettled(reads);
    try {
      const settled = await guidedReviewPromise;
      if (!isCurrent()) { reportChangedStay(); return; }
      let readIndex = 0;
      const failures = [];
      if (needsBelongings) {
        const result = settled[readIndex++];
        if (result.status === 'fulfilled') renderGuidedEvidence(modal, 'belongings', evidenceFromBelongings(result.value), { unknown: result.value?.identityResolution?.status === 'not_found' });
        else failures.push(result.reason?.message || 'Belongings details could not be loaded.');
      }
      if (needsMedication) {
        const result = settled[readIndex++];
        if (result.status === 'fulfilled') {
          const attributes = result.value?.intakeAttributes && typeof result.value.intakeAttributes === 'object' ? result.value.intakeAttributes : {};
          const medication = String(attributes.medicationInstructions || '').trim();
          const knownStatus = result.value?.resolution?.status;
          renderGuidedEvidence(modal, 'medication', { value: medication || (knownStatus === 'not_found' ? 'No saved care record' : 'No medication instructions saved'), listItems: [] }, { unknown: knownStatus === 'not_found' });
        } else failures.push(result.reason?.message || 'Medication details could not be loaded.');
      }
      const remainsUnknown = !modal.querySelector('[data-v11217-guided-belongings-unknown]').hidden || !modal.querySelector('[data-v11217-guided-medication-unknown]').hidden;
      modal.querySelector('[data-v11217-guided-missing]').hidden = !remainsUnknown;
      if (failures.length) {
        modal.querySelector('[data-v11217-guided-missing-message]').textContent = 'Review is incomplete. Retry the missing details.';
        button.textContent = 'Retry missing details';
        feedback.textContent = `${failures.join(' ')} You can retry here. The checkout note is still here.`;
        feedback.hidden = false;
      } else {
        modal.querySelector('[data-v11217-guided-missing-message]').textContent = remainsUnknown ? 'Some care details remain unavailable or no saved record exists for this stay.' : 'Saved care details loaded for this stay.';
        button.textContent = 'Review missing details';
        button.hidden = !remainsUnknown;
        if (!remainsUnknown) feedback.hidden = true;
      }
      confirm.disabled = wasConfirmDisabled;
      if (button.hidden && reviewHadFocus && (document.activeElement === button || document.activeElement === document.body)) note.focus({ preventScroll: true });
    } catch (error) {
      if (!isCurrent()) { reportChangedStay(); return; }
      button.disabled = false;
      confirm.disabled = wasConfirmDisabled;
      button.textContent = 'Retry missing details';
      feedback.textContent = `${String(error?.message || error)} You can retry here. The checkout note is still here.`;
      feedback.hidden = false;
    } finally {
      if (sequence === guidedReviewSequence) {
        guidedReviewPromise = null;
        button.disabled = false;
        const identityStillCurrent = targetStillCurrent() && sameGuidedStay(expected, guidedCheckoutPayload);
        if (!identityStillCurrent) confirm.disabled = true;
        else if (confirm.textContent === 'Confirm check-out') confirm.disabled = false;
        const discardPrompt = modal.querySelector('[data-v11217-discard-prompt]');
        if (!discardPrompt.hidden) { discardPrompt.dataset.confirmWasDisabled = String(confirm.disabled); confirm.disabled = true; }
      }
    }
  }
  function closeGuidedCheckout(savedSuccess = false, discardConfirmed = false, completionFocus) {
    savedSuccess = savedSuccess === true;
    if (guidedCheckoutBusy && !savedSuccess) return;
    const modal = document.getElementById('v11217GuidedCheckout');
    if (!modal || modal.hidden) return;
    if (!savedSuccess && !discardConfirmed && String(modal.querySelector('[data-v11217-guided-note]')?.value || '').trim()) { showDiscardPrompt(modal, 'Discard this unsaved departure note?'); return; }
    hideDiscardPrompt(modal, false);
    const completionPayload = savedSuccess && guidedCheckoutCard ? { ...payloadForCard(guidedCheckoutCard) } : null;
    modal.hidden = true;
    modal.querySelector('[data-v11217-discard-prompt]').hidden = true;
    guidedReviewSequence += 1;
    guidedReviewPromise = null;
    guidedCheckoutAttempt = null;
    guidedCheckoutCard = null;
    guidedTodayReview = null;
    guidedCheckoutPayload = null;
    const trigger = guidedTrigger;
    guidedTrigger = null;
    if (typeof completionFocus === 'function') { completionFocus(); return; }
    if (completionPayload && typeof window.WAFFLE_DEPARTURE_MESSAGE?.focusCompletion === 'function' &&
        window.WAFFLE_DEPARTURE_MESSAGE.focusCompletion(completionPayload)) return;
    const visible = node => {
      if (!node?.isConnected || !node.getClientRects().length || node.closest('[hidden],[aria-hidden="true"]')) return false;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS' && !parent.open && !parent.querySelector(':scope > summary')?.contains(node)) return false;
      }
      return true;
    };
    if (visible(trigger)) trigger.focus();
    else {
      const target = [...document.querySelectorAll('.directory-grid .directory-guest-tile-open')].find(visible) ||
        document.querySelector('.directory-grid, .directory-dashboard-fused');
      if (target) { if (!target.matches('button,a[href],input,select,textarea,[tabindex]')) target.setAttribute('tabindex', '-1'); target.focus(); }
    }
  }
  async function runGuidedCheckout() {
    const modal = ensureGuidedCheckout();
    const confirm = modal.querySelector('[data-v11217-guided-confirm]');
    if (guidedReviewPromise || confirm.disabled || !guidedCheckoutAttempt || !modal.querySelector('[data-v11217-discard-prompt]').hidden) return;
    const attempt = guidedCheckoutAttempt;
    confirm.disabled = true;
    confirm.textContent = 'Checking out…';
    modal.querySelector('[data-v11217-guided-note]').readOnly = true;
    modal.querySelectorAll('[data-v11217-guided-close]').forEach(button => { button.disabled = true; });
    modal.querySelectorAll('[data-v11217-discard-keep],[data-v11217-discard-confirm]').forEach(button => { button.disabled = true; });
    try {
      guidedCheckoutBusy = true;
      const note = String(modal.querySelector('[data-v11217-guided-note]').value || '').trim();
      const saved = await attempt(note);
      if (saved?.ok === true || saved === true) {
        closeGuidedCheckout(true, false, saved?.focus);
      }
      else {
        const feedback = modal.querySelector('[data-v11217-guided-feedback]');
        const info = saved && typeof saved === 'object' ? saved : { message: 'Check-out was not confirmed. Review the selected stay identity.', retryable: false };
        feedback.textContent = info.message;
        feedback.hidden = false;
        confirm.textContent = info.retryable ? 'Retry check-out' : 'Check-out needs review';
        confirm.disabled = !info.retryable;
      }
    } catch (error) {
      const feedback = modal.querySelector('[data-v11217-guided-feedback]');
      feedback.textContent = String(error?.message || error || 'Check-out could not be saved.');
      feedback.hidden = false;
      confirm.textContent = 'Check-out needs review';
      confirm.disabled = true;
    } finally {
      guidedCheckoutBusy = false;
      modal.querySelector('[data-v11217-guided-note]').readOnly = false;
      modal.querySelectorAll('[data-v11217-guided-close]').forEach(button => { button.disabled = false; });
      modal.querySelectorAll('[data-v11217-discard-keep],[data-v11217-discard-confirm]').forEach(button => { button.disabled = false; });
      if (!confirm.disabled && confirm.textContent !== 'Retry check-out') confirm.textContent = 'Confirm check-out';
    }
  }

  document.addEventListener('click', event => {
    const earlyModal = event.target?.closest?.('#v11217EarlyCheckoutModal');
    if (earlyModal && event.target.closest('[data-v11217-discard-keep]')) { event.preventDefault(); if (!earlyCheckoutBusy) hideDiscardPrompt(earlyModal); return; }
    if (earlyModal && event.target.closest('[data-v11217-discard-confirm]')) { event.preventDefault(); if (!earlyCheckoutBusy) closeModal(false, true); return; }
    const earlyButton = event.target?.closest?.('[data-v11217-early-checkout]');
    if (earlyButton) {
      event.preventDefault();
      event.stopPropagation();
      openModal(earlyButton.closest('.directory-card'), earlyButton);
      return;
    }
    if (event.target?.closest?.('[data-v11217-close]')) {
      event.preventDefault();
      closeModal();
      return;
    }
    const confirmButton = event.target?.closest?.('[data-v11217-confirm]');
    if (confirmButton) {
      event.preventDefault();
      confirmEarlyCheckout(confirmButton);
      return;
    }
    const modal = event.target?.closest?.('#v11217EarlyCheckoutModal');
    if (modal && event.target === modal) closeModal();
  });

  document.addEventListener('keydown', event => {
    const modal = document.getElementById('v11217EarlyCheckoutModal');
    if (!modal || modal.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!earlyCheckoutBusy && !modal.querySelector('[data-v11217-discard-prompt]').hidden) hideDiscardPrompt(modal);
      else closeModal();
    }
    if (event.key === 'Tab') {
      const visible = node => node.isConnected && !node.disabled && !node.closest('[hidden],[aria-hidden="true"],[inert]') && node.getClientRects().length;
      const items = [...modal.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')].filter(visible);
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });

  ensureStyles();
  const observer = new MutationObserver(scheduleEnhance);
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList:true, subtree:true });
  }
  document.addEventListener('DOMContentLoaded', scheduleEnhance, { once:true });
  window.addEventListener('waffle:maintenance-clear', scheduleEnhance);
  window.addEventListener('waffle:early-checkout-recorded', scheduleEnhance);
  scheduleEnhance();

  window.WAFFLE_EARLY_CHECKOUT_V11217 = Object.freeze({
    version: VERSION,
    reasonCode: REASON_CODE,
    reason: REASON,
    preservesOriginalBookingDates: true,
    refresh: scheduleEnhance,
    reviewDeparture: handleGuidedRosterAction,
    openTodayDeparture
  });
})();
