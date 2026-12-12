/* Segmented views for the active Care profile. Existing controls and content
   stay in place so the profile, booking and records handlers keep their nodes. */
(() => {
  'use strict';

  const segments = ['overview', 'activity', 'records', 'tools'];
  const labels = { overview: 'Overview', activity: 'Activity', records: 'Records', tools: 'Belongings' };
  const mounted = new WeakMap();
  let photoOutsideHandlerInstalled = false;
  let rosterPhotoOutsideHandlerInstalled = false;

  function isDirectory() {
    return window.WAFFLE_PAGE === 'directory' || document.body?.dataset?.wafflePage === 'directory';
  }

  function identity(card) {
    return [card.dataset.directoryStayId, card.dataset.directoryDogId, card.dataset.directoryStayKey].join('\u001f');
  }

  function mark(node, segment) {
    if (node && node.dataset.careProfileSegment !== segment) node.dataset.careProfileSegment = segment;
  }

  function unmark(node) {
    if (node?.hasAttribute('data-care-profile-segment')) node.removeAttribute('data-care-profile-segment');
  }

  function controlsFor(card) {
    return [...card.querySelectorAll('.care-profile-segment-button')];
  }

  function closePhotoMenu(card, returnFocus = false) {
    const details = card?.querySelector('[data-care-photo-options]');
    if (!details?.open) return;
    details.open = false;
    if (returnFocus) details.querySelector(':scope > summary')?.focus();
  }

  function ensureHeaderTools(header) {
    if (!header) return null;
    let tools = header.querySelector('[data-care-header-tools]');
    if (!tools) {
      tools = document.createElement('div');
      tools.className = 'care-header-tools';
      tools.dataset.careHeaderTools = '';
      header.append(tools);
    }
    return tools;
  }

  const hostAgainByDog = new Map();
  const hostAgainPending = new Map();
  const hostAgainSaving = new Set();
  const dogIdFor = card => String(card.dataset.directoryDogId || '').trim().toLowerCase();
  const validHostAgainId = id => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);

  function renderHostAgainIndicators() {
    const missing = new Set();
    let badgesChanged = false;
    document.querySelectorAll('.directory-card[data-directory-dog-id]').forEach(card => {
      const id = dogIdFor(card);
      const heart = card.querySelector('[data-care-host-again]');
      if (heart?.dataset.careHostAgain === id) {
        const pressed = String(hostAgainByDog.get(id) === true);
        if (heart.getAttribute('aria-pressed') !== pressed) heart.setAttribute('aria-pressed', pressed);
      }
      const tile = card.querySelector('.directory-guest-tile-open');
      const name = tile?.querySelector('.directory-guest-tile-name');
      if (!name || !validHostAgainId(id)) return;
      const badge = tile.querySelector('[data-roster-host-again]');
      if (!hostAgainByDog.has(id) && !hostAgainPending.has(id)) missing.add(id);
      if (!hostAgainByDog.get(id)) {
        if (badge) { badge.remove(); badgesChanged = true; }
        return;
      }
      if (badge) return;
      const indicator = document.createElement('span');
      indicator.dataset.rosterHostAgain = '';
      indicator.title = 'Would host again';
      indicator.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 21 3 12a5.5 5.5 0 0 1 9-7 5.5 5.5 0 0 1 9 7z"/></svg><span class="care-host-again-status">Would host again</span>';
      name.after(indicator);
      badgesChanged = true;
    });
    if (badgesChanged) window.dispatchEvent(new Event('waffle:host-again-updated'));
    if (typeof window.queryAppsScript !== 'function') return;
    const ids = [...missing];
    for (let offset = 0; offset < ids.length; offset += 40) {
      const dogIds = ids.slice(offset, offset + 40);
      const request = window.queryAppsScript({ action: 'get_dog_host_again', dogIds }, { maxAttempts: 1, timeoutMs: 12000 })
        .then(response => {
          if (response?.result !== 'success' || !Array.isArray(response.likedDogIds)) return;
          dogIds.forEach(id => {
            if (!hostAgainByDog.has(id)) hostAgainByDog.set(id, response.likedDogIds.includes(id));
          });
          renderHostAgainIndicators();
        })
        .catch(() => {})
        .finally(() => dogIds.forEach(id => hostAgainPending.delete(id)));
      dogIds.forEach(id => hostAgainPending.set(id, request));
    }
  }

  function mountHostAgain(card) {
    const dogId = String(card.dataset.directoryDogId || '').trim().toLowerCase();
    const header = card.querySelector('.directory-card-header');
    if (!header) return;
    let button = header.querySelector('[data-care-host-again]');
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(dogId)) {
      button?.remove();
      return;
    }
    if (button?.dataset.careHostAgain === dogId) return;
    button?.remove();
    const tools = ensureHeaderTools(header);
    button = document.createElement('button');
    button.type = 'button';
    button.dataset.careHostAgain = dogId;
    button.setAttribute('aria-label', 'Would host again');
    button.title = 'Would host again';
    button.setAttribute('aria-pressed', String(hostAgainByDog.get(dogId) === true));
    button.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 21 3 12a5.5 5.5 0 0 1 9-7 5.5 5.5 0 0 1 9 7z"/></svg>';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    status.className = 'care-host-again-status';
    tools.prepend(button, status);
    button.onclick = async () => {
      if (hostAgainSaving.has(dogId)) return;
      hostAgainSaving.add(dogId);
      button.setAttribute('aria-busy', 'true');
      status.textContent = '';
      let previous = hostAgainByDog.get(dogId);
      try {
        if (previous === undefined) {
          await hostAgainPending.get(dogId);
          previous = hostAgainByDog.get(dogId);
          if (previous === undefined) {
            const data = await window.queryAppsScript({ action: 'get_dog_host_again', dogId }, { maxAttempts: 1, timeoutMs: 12000 });
            if (data?.result !== 'success' || data.dogId !== dogId || typeof data.liked !== 'boolean') throw Error();
            previous = data.liked;
          }
        }
        const liked = !previous;
        hostAgainByDog.set(dogId, liked);
        renderHostAgainIndicators();
        const data = await window.queryAppsScript({ action: 'save_dog_host_again', dogId, liked }, { maxAttempts: 1, timeoutMs: 12000 });
        if (data?.result !== 'success' || data.dogId !== dogId || data.liked !== liked) throw Error();
        status.textContent = liked ? 'Marked as would host again.' : 'Would host again cleared.';
      } catch (_) {
        if (previous !== undefined) hostAgainByDog.set(dogId, previous);
        renderHostAgainIndicators();
        status.textContent = 'Could not update preference. Try again.';
      } finally {
        hostAgainSaving.delete(dogId);
        button.removeAttribute('aria-busy');
      }
    };
  }

  function mountPhotoMenu(card) {
    const header = card.querySelector('.directory-card-header');
    const upload = card.querySelector('.directory-care-photo-tools [data-upload-dog-photo]');
    if (!header || !upload || !upload.isConnected) {
      card.removeAttribute('data-care-photo-options-mounted');
      card.querySelector('[data-care-photo-options]')?.remove();
      return false;
    }
    let details = header.querySelector('[data-care-photo-options]');
    if (!details) {
      details = document.createElement('details');
      details.className = 'care-photo-options';
      details.dataset.carePhotoOptions = '';
      details.innerHTML = '<summary aria-label="Photo options"><svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M4 7h3l1.5-2h7L17 7h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg><span aria-hidden="true" class="care-photo-options-chevron"></span></summary><div class="care-photo-options-panel"><button type="button" data-care-change-profile-photo>Change profile photo</button><button type="button" data-care-upload-belongings-photo data-care-brief-action="belongings-photo">Upload belongings photos</button><button type="button" data-care-view-photos>View photo gallery</button><button type="button" data-care-view-stay-photos>View stay photos</button></div>';
      header.append(details);
      details.addEventListener('click', event => {
        const button = event.target.closest('[data-care-change-profile-photo], [data-care-upload-belongings-photo], [data-care-view-photos], [data-care-view-stay-photos]');
        if (!button || !details.contains(button)) return;
        const belongings = button.hasAttribute('data-care-upload-belongings-photo');
        if (button.matches('[data-care-view-photos], [data-care-view-stay-photos]')) {
          closePhotoMenu(card, true);
          if (!card.isConnected || !card.classList.contains('is-profile-active')) return;
          if (button.hasAttribute('data-care-view-stay-photos')) select(card, 'tools', false, 'media');
          else card.querySelector('[data-v108-gallery]')?.click();
          return;
        }
        if (belongings) {
          details.open=false;
          if(!card.isConnected || !card.classList.contains('is-profile-active')){event.stopPropagation();return;}
          if(belongings && card.dataset.v1082PastStay==='true'){event.stopPropagation();return;}
          select(card,'tools');
          return; // Existing delegated Care action owns navigation and lazy loading.
        }
        const currentUpload = card.querySelector('.directory-care-photo-tools [data-upload-dog-photo]');
        if (!card.isConnected || !card.classList.contains('is-profile-active') || !currentUpload?.isConnected) {
          details.open = false;
          return;
        }
        details.open = false;
        details.querySelector(':scope > summary')?.focus();
        currentUpload.click();
      });
      details.addEventListener('keydown', event => {
        if (event.key === 'Escape' && details.open) {
          event.preventDefault();
          event.stopPropagation();
          closePhotoMenu(card, true);
        }
      });
      details.addEventListener('toggle', () => {
        if (details.open && (!card.isConnected || !card.classList.contains('is-profile-active'))) details.open = false;
      });
      if (!photoOutsideHandlerInstalled) {
        photoOutsideHandlerInstalled = true;
        document.addEventListener('click', event => {
          document.querySelectorAll('[data-care-photo-options][open]').forEach(openMenu => {
            if (!openMenu.contains(event.target)) openMenu.open = false;
          });
        });
      }
    }
    const belongingsAction=details.querySelector('[data-care-upload-belongings-photo]');
    if(belongingsAction)belongingsAction.hidden=card.dataset.v1082PastStay==='true';
    if (details.parentElement !== header) header.append(details);
    if (card.dataset.carePhotoOptionsMounted !== 'true') card.dataset.carePhotoOptionsMounted = 'true';
    return true;
  }

  function select(card, requested, focus = false, panel = requested === 'tools' ? 'belongings' : 'profile') {
    if (!segments.includes(requested)) return;
    const brief = card.querySelector('[data-directory-care-brief]');
    if (!brief) return;
    const state = mounted.get(brief);
    if (!state) return;
    state.active = requested;
    if (card.dataset.careProfileSegmentActive !== requested) card.dataset.careProfileSegmentActive = requested;
    if (brief.dataset.careProfileSegmentActive !== requested) brief.dataset.careProfileSegmentActive = requested;
    controlsFor(card).forEach(button => {
      const active = button.dataset.careProfileSegmentButton === requested;
      if (button.getAttribute('aria-pressed') !== String(active)) button.setAttribute('aria-pressed', String(active));
      const tabIndex = active ? '0' : '-1';
      if (button.getAttribute('tabindex') !== tabIndex) button.setAttribute('tabindex', tabIndex);
      if (focus && active) button.focus();
    });

    const routine = card.querySelector('[data-care-routine-log]');
    const routineDetails = routine?.querySelector('details');
    const summary = routineDetails?.querySelector(':scope > summary');
    if (routineDetails && requested === 'activity') {
      if (!routineDetails.open) routineDetails.open = true;
      if (summary) {
        if (summary.getAttribute('role') !== 'heading') summary.setAttribute('role', 'heading');
        if (summary.getAttribute('aria-level') !== '3') summary.setAttribute('aria-level', '3');
        if (summary.getAttribute('tabindex') !== '-1') summary.setAttribute('tabindex', '-1');
      }
    } else if (summary) {
      if (summary.getAttribute('role') === 'heading') summary.removeAttribute('role');
      if (summary.getAttribute('aria-level') === '3') summary.removeAttribute('aria-level');
      if (summary.getAttribute('tabindex') === '-1') summary.removeAttribute('tabindex');
    }

    if (requested !== 'activity' && card.dataset.v11160ActiveTab !== panel) {
      card.querySelector(`[data-v11160-tab="${panel}"]`)?.click();
    }

    if (requested === 'records' || requested === 'tools') {
      card.querySelectorAll(`[data-care-profile-segment="${requested}"]`).forEach(details => {
        if (details.tagName === 'DETAILS' && details.hasAttribute('data-care-segment-flat') && !details.open) details.open = true;
      });
    }
    if (requested === 'records') window.WAFFLE_LOAD_CARE_DOG_RECORDS?.(card);
  }

  function mount(card) {
    if (!card?.classList.contains('is-profile-active')) {
      closePhotoMenu(card);
      if (card?.hasAttribute('data-care-photo-options-mounted')) {
        card.removeAttribute('data-care-photo-options-mounted');
        card.querySelector('[data-care-photo-options]')?.remove();
      }
      return;
    }
    mountPhotoMenu(card);
    mountHostAgain(card);
    card.querySelectorAll('[data-care-brief-action="belongings-photo"], [data-care-brief-action="belongings-camera"]').forEach(button=>{button.hidden=card.dataset.v1082PastStay==='true';});
    const brief = card.querySelector('[data-directory-care-brief]');
    if (!brief) return;
    const key = identity(card);
    let state = mounted.get(brief);
    if (state && state.key !== key) {
      state.key = key;
      state.active = 'overview';
      if (card.dataset.careProfileSegmentActive !== 'overview') card.dataset.careProfileSegmentActive = 'overview';
      if (brief.dataset.careProfileSegmentActive !== 'overview') brief.dataset.careProfileSegmentActive = 'overview';
      controlsFor(card).forEach(button => {
        const selected = button.dataset.careProfileSegmentButton === 'overview';
        button.setAttribute('aria-pressed', String(selected));
        button.tabIndex = selected ? 0 : -1;
      });
    }
    if (state) return;

    state = { key, active: 'overview' };
    mounted.set(brief, state);
    card.dataset.careProfileSegmentActive = 'overview';
    if (!brief.id) brief.id = `care-profile-${Math.random().toString(36).slice(2, 10)}`;
    brief.dataset.careProfileSegmentActive = 'overview';

    const nav = document.createElement('div');
    nav.className = 'care-profile-segments';
    nav.dataset.careProfileSegments = '';
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', 'Care profile sections');
    nav.innerHTML = segments.map((segment, index) => `<button type="button" class="care-profile-segment-button" data-care-profile-segment-button="${segment}" aria-controls="${brief.id}" aria-pressed="${index === 0}" tabindex="${index === 0 ? '0' : '-1'}">${labels[segment]}</button>`).join('');

    const heading = brief.querySelector('.directory-care-brief-heading');
    if (heading) heading.before(nav);
    else brief.prepend(nav);

    mark(brief.querySelector('.directory-care-brief-heading'), 'overview');
    mark(brief.querySelector('.directory-care-brief-grid'), 'overview');
    mark(card.querySelector('[data-care-routine-log]'), 'activity');

    const assign = () => {
      card.querySelectorAll('.v1115-profile-danger, .directory-care-danger-disclosure, [data-directory-main-panel="belongings"], [data-v110-panel="media"]').forEach(node => mark(node, 'tools'));
      card.querySelectorAll('[data-directory-main-panel="history"], [data-v110-panel="master"]').forEach(node => mark(node, 'records'));
      mark(card.querySelector('[data-directory-detail="profile"]'), 'overview');
      mark(card.querySelector('.directory-profile-save-bar'), 'overview');
      const records = card.querySelector('.directory-care-records-disclosure');
      const readiness = card.querySelector('.directory-care-readiness, .directory-care-readiness-disclosure');
      if (records?.closest('.directory-main-profile-panel')) brief.append(records);
      mark(records, 'records');
      mark(readiness, 'records');
      mark(card.querySelector('.p4-directory-actions'), 'records');
      // The owner form action is part of Records, including while the form
      // is rendered asynchronously by the directory profile.
      card.querySelectorAll('.directory-owner-care-action-group, [data-care-owner-link-group]').forEach(node => mark(node, 'records'));
      card.querySelectorAll('[data-p4-dir="owner"]').forEach(node => mark(node, 'records'));
      card.querySelectorAll('.directory-care-more-actions-list > *').forEach(node => {
        if (node === readiness || node.matches('.p4-directory-actions')) return;
        if (node.matches('[data-directory-stay-contact]')) {
          mark(node, 'overview');
          return;
        }
        if (node === records || (records && node.contains(records))) {
          if (node.dataset.careProfileSegment === 'tools') unmark(node);
          return;
        }
        mark(node, 'tools');
      });
      // These are section headings in the segmented view, not another navigation layer.
      card.querySelectorAll('.directory-care-records-disclosure').forEach(details => {
        if (!details.hasAttribute('data-care-segment-flat')) details.dataset.careSegmentFlat = '';
        const summary = details.querySelector(':scope > summary');
        if (summary && summary.getAttribute('tabindex') !== '-1') summary.setAttribute('tabindex', '-1');
        if (summary && summary.getAttribute('role') !== 'heading') summary.setAttribute('role', 'heading');
        if (summary && summary.getAttribute('aria-level') !== '3') summary.setAttribute('aria-level', '3');
      });
      // A section may be relocated into the tools list after this script mounts.
      if (records?.dataset.careProfileSegment === 'tools') mark(records, 'records');
    };
    assign();

    card.addEventListener('click', event => {
      const panelButton = event.target.closest('[data-care-open-panel]');
      if (panelButton && card.contains(panelButton)) {
        const panel = panelButton.dataset.careOpenPanel;
        select(card, panel === 'belongings' ? 'tools' : 'records', false, panel);
        return;
      }
      const summary = event.target.closest('[data-care-segment-flat] > summary');
      if (summary && card.contains(summary)) event.preventDefault();
      // An already-open details node emits no new toggle when an existing
      // shortcut targets it. Reveal the section before that handler focuses it.
      const shortcut = event.target.closest('[data-care-brief-action], [data-care-readiness-action]');
      const action = shortcut?.dataset.careReadinessAction || shortcut?.dataset.careBriefAction;
      if (action === 'intake') select(card, 'records');
      else if (action === 'belongings') select(card, 'tools');
      else if (['handover', 'full-profile', 'edit', 'edit-routine', 'feeding', 'medication', 'arrival-medication', 'emergency-contact', 'safety'].includes(action)) select(card, 'overview');
    }, true);

    nav.addEventListener('click', event => {
      const button = event.target.closest('[data-care-profile-segment-button]');
      if (!button || !nav.contains(button)) return;
      select(card, button.dataset.careProfileSegmentButton);
    });
    nav.addEventListener('keydown', event => {
      const button = event.target.closest('[data-care-profile-segment-button]');
      if (!button || !nav.contains(button)) return;
      const current = segments.indexOf(button.dataset.careProfileSegmentButton);
      let next = current;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % segments.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (current - 1 + segments.length) % segments.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = segments.length - 1;
      else return;
      event.preventDefault();
      select(card, segments[next], true);
    });

    const observer = new MutationObserver(records => {
      if (identity(card) !== state.key) {
        state.key = identity(card);
        select(card, 'overview');
      }
      if (records.some(record => record.type === 'childList')) assign();
      for (const record of records) {
        if (record.type !== 'attributes' || record.attributeName !== 'open' || !record.target.open) continue;
        const targetSegment = record.target.closest('[data-care-profile-segment]')?.dataset.careProfileSegment;
        if (targetSegment && targetSegment !== state.active && targetSegment !== 'overview') select(card, targetSegment);
      }
      mark(card.querySelector('[data-care-routine-log]'), 'activity');
    });
    observer.observe(card, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'data-directory-stay-id', 'data-directory-dog-id', 'data-directory-stay-key'] });
  }

  function mountRosterPhotoMenu(card) {
    if(card.classList.contains('is-profile-active'))return;
    let menu=card.querySelector('[data-care-roster-photo-menu]');
    if(menu)return;
    menu=document.createElement('details');menu.className='care-roster-photo-options';menu.dataset.careRosterPhotoMenu='';
    menu.innerHTML='<summary aria-label="Photo options for '+String(card.dataset.directoryDogName||'guest').replace(/[&<>"']/g,'')+'"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h3l1.5-2h7L17 7h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg></summary><div class="care-roster-photo-panel"><button type="button" data-roster-photo-action="profile">Change profile photo</button><button type="button" data-roster-photo-action="upload">Upload belongings photos</button><button type="button" data-roster-photo-action="view">View gallery</button><p data-roster-photo-status role="status"></p></div>';
    card.append(menu);
    if(!rosterPhotoOutsideHandlerInstalled){rosterPhotoOutsideHandlerInstalled=true;document.addEventListener('click',event=>document.querySelectorAll('[data-care-roster-photo-menu][open]').forEach(openMenu=>{if(!openMenu.contains(event.target))openMenu.open=false;}));}
    menu.querySelector('[data-roster-photo-action="upload"]').hidden=card.dataset.v1082PastStay==='true';
    menu.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();menu.open=false;menu.querySelector('summary').focus();}});
    menu.addEventListener('click',async event=>{
      const action=event.target.closest('[data-roster-photo-action]');if(!action)return;
      event.preventDefault();event.stopPropagation();
      if(action.disabled||!card.isConnected)return;
      const key=identity(card),kind=action.dataset.rosterPhotoAction;
      if(kind==='upload'&&card.dataset.v1082PastStay==='true')return;
      const open=card.querySelector('[data-open-directory-profile]');if(!open)return;
      action.disabled=true;
      try{
        open.click();
        const active=await new Promise((resolve,reject)=>{
          let observer,timer;
          const check=()=>{
            const matches=[...document.querySelectorAll('.directory-card.is-profile-active')].filter(item=>identity(item)===key);
            if(matches.length===1&&matches[0].querySelector('[data-care-photo-options]')){clearTimeout(timer);observer?.disconnect();resolve(matches[0]);}
          };
          observer=new MutationObserver(check);observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
          timer=setTimeout(()=>{observer.disconnect();reject(new Error('Open this guest profile to access photo tools.'));},8000);check();
        });
        menu.open=false;
        const selector=kind==='profile'?'[data-care-change-profile-photo]':kind==='upload'?'[data-care-upload-belongings-photo]':'[data-care-view-photos]';
        const target=active.querySelector(selector);if(!target||target.hidden)throw new Error('This photo action is not available for this stay.');
        target.click();
      }catch(error){const status=menu.querySelector('[data-roster-photo-status]');if(status)status.textContent=error.message;}
      finally{if(action.isConnected)action.disabled=false;}
    });
    menu.addEventListener('toggle',()=>{if(menu.open)document.querySelectorAll('[data-care-roster-photo-menu][open]').forEach(other=>{if(other!==menu)other.open=false;});});
  }

  function scan() {
    if (isDirectory()) {
      document.querySelectorAll('.directory-card[data-care-photo-options-mounted]:not(.is-profile-active)').forEach(mount);
      document.querySelectorAll('.directory-card.is-profile-active').forEach(mount);
      document.querySelectorAll('.directory-card:not(.is-profile-active)').forEach(mountRosterPhotoMenu);
      renderHostAgainIndicators();
    }
  }

  if (isDirectory()) {
    const observer = new MutationObserver(scan);
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-directory-stay-id', 'data-directory-dog-id', 'data-directory-stay-key'] });
    scan();
  }
})();

// The guest tile previews its stay. Explicit profile links and existing quick actions still open directly.
(() => {
  if (document.body.dataset.wafflePage !== 'directory') return;
  window.addEventListener('click', event => {
    const tile = event.target.closest?.(':is(#directory-grid,#past-directory-grid) .directory-card > [data-open-directory-profile]');
    if (!tile || !event.isTrusted || tile.closest('.is-profile-active,.is-profile-mode')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.WAFFLE_DIRECTORY_PROFILE_NAV?.invalidate();
    const card = tile.closest('.directory-card');
    const id = {stayId:card.dataset.directoryStayId, dogId:card.dataset.directoryDogId, stayKey:card.dataset.directoryStayKey};
    const name = card.dataset.directoryDogName || tile.querySelector('.directory-guest-tile-name')?.textContent || 'Guest';
    const gridId = card.closest(':is(#directory-grid,#past-directory-grid)').id;
    const exactCard = () => {
      const matches = [...document.getElementById(gridId).querySelectorAll('.directory-card')].filter(node =>
        node.dataset.directoryStayKey === id.stayKey && node.dataset.directoryStayId === id.stayId && node.dataset.directoryDogId === id.dogId);
      return matches.length === 1 ? matches[0] : null;
    };
    const panel = document.createElement('dialog');
    panel.className = 'palz-guest-preview';
    panel.setAttribute('aria-labelledby','palzGuestPreviewTitle');
    panel.innerHTML = '<header><span class="wh-home-portrait" aria-hidden="true"></span><div><h2 id="palzGuestPreviewTitle"></h2><small></small></div><button type="button" data-close aria-label="Close guest preview" autofocus>×</button></header><dl></dl><button type="button" data-view>View profile</button><p role="status"></p>';
    panel.querySelector('h2').textContent = name;
    panel.querySelector('small').textContent = tile.querySelector('.directory-dog-id')?.textContent || '';
    const portrait = panel.querySelector('.wh-home-portrait');
    portrait.dataset.petSpecies = card.dataset.petSpecies || 'dog';
    function showPhoto(url) {
      if (!panel.open || !url || portrait.firstChild?.src === url) return;
      const img = document.createElement('img');
      img.alt = ''; img.src = url;
      img.onerror = () => img.remove();
      portrait.replaceChildren(img);
    }
    const list = panel.querySelector('dl');
    function detail(label,value) {
      const term = document.createElement('dt'), definition = document.createElement('dd');
      term.textContent = label; definition.textContent = value; list.append(term,definition);
      return definition;
    }
    const dates = tile.querySelectorAll('.directory-roster-dates strong');
    detail('Check-in', dates[0]?.textContent || card.dataset.directoryStartDate || 'To confirm');
    detail('Check-out', dates[1]?.textContent || card.dataset.directoryEndDate || 'To confirm');
    let viewProfile = false;
    panel.querySelector('[data-view]').onclick = () => {
      if (!exactCard()) { panel.querySelector('[role=status]').textContent = 'This stay changed. Close the preview and select it again.'; return; }
      viewProfile = true; panel.close();
    };
    panel.querySelector('[data-close]').onclick = () => panel.close();
    panel.addEventListener('close', () => {
      photoObserver.disconnect();
      panel.remove();
      const opener = exactCard()?.querySelector('[data-open-directory-profile]');
      opener?.focus({preventScroll:true});
      if (viewProfile) opener?.click();
    },{once:true});
    document.body.append(panel);
    panel.showModal();
    const syncTilePhoto = () => {
      const photo = exactCard()?.querySelector('[data-directory-tile-photo] img,.directory-roster-avatar img');
      if (photo) showPhoto(photo.currentSrc || photo.src);
    };
    const photoObserver = new MutationObserver(syncTilePhoto);
    photoObserver.observe(card, {childList:true, subtree:true, attributes:true, attributeFilter:['src','srcset']});
    syncTilePhoto();
    if (gridId === 'past-directory-grid' || !card.dataset.guestHandover) return;
    const state = window.v110OperationDisplayState?.(card)?.code;
    if (['collision','checked_out','completed'].includes(state)) return;
    let kind = card.dataset.guestHandover;
    if (state === 'checked_in') kind = 'pickupTime';
    else if (state === 'expected' || (state === 'date_active' && card.dataset.directoryStartDate === window.getLocalTodayDateString?.())) kind = 'dropoffTime';
    const label = kind === 'pickupTime' ? 'Pick-up' : 'Drop-off';
    const next = detail('Next handover', label+' · Time to confirm');
    if (!id.stayId || !id.dogId || !id.stayKey) return;
    next.textContent = label+' · Checking time…';
    window.queryAppsScript({action:'get_sitter_handover',...id},{maxAttempts:1}).then(result => {
      const saved = result?.record;
      if (result?.result !== 'success' || saved?.stayId !== id.stayId || saved?.dogId !== id.dogId) throw Error();
      const time = saved.times?.[kind];
      next.textContent = label+' · '+(time ? displayHandoverTime(time) : 'Time to confirm');
    }).catch(() => { next.textContent = label+' · Time unavailable'; });
  }, true);
})();
