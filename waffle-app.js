// Legacy AU mobile cells may have lost the domestic zero in Sheets.
// Presentation only: never alter international/short values or booking identity.
function formatWaffleContactPhone(value) {
    const raw=String(value == null ? '' : value).trim();
    const digits=raw.replace(/[\s().-]/g,'');
    return /^4\d{8}$/.test(digits) ? '0'+digits : raw;
}

const WAFFLE_PAGE =
    (document.body && document.body.dataset && document.body.dataset.wafflePage) ||
    'calendar';

let directoryConsolidatedLoadInProgress = false;
let directoryConsolidatedLastFetch = 0;
let directoryBookingStateSignature = '';
let directorySelectedProfileStayKey = '';
let directoryLegacyIntakePopupContexts = new Map();
let directoryLegacyIntakeRequestVersions = new Map();
let directoryLegacyIntakeReturnUntil = 0;
/* The list origin is intentionally ephemeral: it is only needed while the
 * profile shell is open and is never written to cache or persistent storage. */
let directoryProfileNavigationOrigin = null;
let directorySummaryRecordsCache = {};
const directorySafetyReadFailures = new Set();
let directoryProfileDetailCache = {};
let directoryBelongingsDetailCache = {};



/* ============================================================
   V8.3 CLIENT CACHE + REQUEST MANAGER
   ============================================================ */

const WAFFLE_CACHE_DB_NAME =
    'waffle-house-v83';

const WAFFLE_CACHE_DB_VERSION =
    1;

const WAFFLE_CACHE_STORE =
    'responses';

const WAFFLE_CACHE_MAX_STALE_MS =
    6 * 60 * 60 * 1000;

const waffleInFlightRequests =
    new Map();

let waffleCacheDbPromise =
    null;


function openWaffleCacheDb() {
    if (!('indexedDB' in window)) {
        return Promise.resolve(null);
    }

    if (waffleCacheDbPromise) {
        return waffleCacheDbPromise;
    }

    waffleCacheDbPromise =
        new Promise((resolve, reject) => {
            const request =
                indexedDB.open(
                    WAFFLE_CACHE_DB_NAME,
                    WAFFLE_CACHE_DB_VERSION
                );

            request.onupgradeneeded =
                event => {
                    const db =
                        event.target.result;

                    if (
                        !db.objectStoreNames
                            .contains(
                                WAFFLE_CACHE_STORE
                            )
                    ) {
                        db.createObjectStore(
                            WAFFLE_CACHE_STORE,
                            {
                                keyPath:
                                    'key'
                            }
                        );
                    }
                };

            request.onsuccess =
                () =>
                    resolve(
                        request.result
                    );

            request.onerror =
                () =>
                    reject(
                        request.error
                    );
        })
        .catch(error => {
            console.warn(
                'IndexedDB cache unavailable:',
                error
            );

            return null;
        });

    return waffleCacheDbPromise;
}


async function getWaffleCachedResponse(
    key,
    maxStaleMs =
        WAFFLE_CACHE_MAX_STALE_MS
) {
    const db =
        await openWaffleCacheDb();

    if (!db) return null;

    return new Promise(resolve => {
        try {
            const transaction =
                db.transaction(
                    WAFFLE_CACHE_STORE,
                    'readwrite'
                );

            const store =
                transaction.objectStore(
                    WAFFLE_CACHE_STORE
                );

            const request =
                store.get(key);

            request.onsuccess =
                () => {
                    const entry =
                        request.result ||
                        null;

                    if (!entry) {
                        resolve(null);
                        return;
                    }

                    const age =
                        Date.now() -
                        Number(
                            entry.savedAt ||
                            0
                        );

                    if (
                        !entry.savedAt ||
                        age > maxStaleMs
                    ) {
                        try {
                            store.delete(key);
                        } catch (_) {}

                        resolve(null);
                        return;
                    }

                    resolve(entry);
                };

            request.onerror =
                () =>
                    resolve(null);

        } catch (_) {
            resolve(null);
        }
    });
}


async function putWaffleCachedResponse(
    key,
    payload
) {
    if (
        !payload ||
        typeof payload !==
            'object'
    ) {
        return;
    }

    const db =
        await openWaffleCacheDb();

    if (!db) return;

    const entry = {
        key,
        savedAt:
            Date.now(),
        version:
            String(
                payload.version ||
                ''
            ),
        responseTag:
            String(payload.responseTag || ''),
        variant:
            String(
                payload.variant ||
                ''
            ),
        payload
    };

    return new Promise(resolve => {
        try {
            const transaction =
                db.transaction(
                    WAFFLE_CACHE_STORE,
                    'readwrite'
                );

            const store =
                transaction.objectStore(
                    WAFFLE_CACHE_STORE
                );

            const request =
                store.put(entry);

            request.onsuccess =
                () =>
                    resolve(true);

            request.onerror =
                () =>
                    resolve(false);

        } catch (_) {
            resolve(false);
        }
    });
}


async function removeWaffleCachedResponse(key) {
    const db =
        await openWaffleCacheDb();

    if (!db) return;

    return new Promise(resolve => {
        try {
            const transaction =
                db.transaction(
                    WAFFLE_CACHE_STORE,
                    'readwrite'
                );

            const store =
                transaction.objectStore(
                    WAFFLE_CACHE_STORE
                );

            const request =
                store.delete(key);

            request.onsuccess =
                () =>
                    resolve(true);

            request.onerror =
                () =>
                    resolve(false);

        } catch (_) {
            resolve(false);
        }
    });
}


function waffleReadRequestKey(payload) {
    const action =
        String(
            payload?.action ||
            ''
        );

    const readActions =
        new Set([
            'get_data_versions',
            'get_today_postgres',
            'get_calendar_postgres',
            'get_guest_roster_postgres',
            'get_push_device',
            'get_notification_centre',
            'get_audit_log',
            'get_guest_directory',
            'get_potential_stays',
            'get_past_guest_directory',
            'get_guest_profile',
            'get_guest_belongings',
            'get_stay_operations',
            'get_dog_master_profile',
            'get_reminders_notes',
            'get_intake_statuses',
            'get_legacy_intake_statuses',
            'get_intake_prefill',
            'get_belongings'
        ]);

    if (!readActions.has(action)) {
        return '';
    }

    const normalized = {
        action,
        roster: String(payload?.roster || ""),
        knownRecordVersion: String(payload?.knownRecordVersion || ""),
        badgeOnly: payload?.badgeOnly === true,
        knownBadgeVersion: String(payload?.knownBadgeVersion || ""),
        background: payload?.background === true,
        stayKey:
            String(
                payload?.stayKey ||
                ''
            ),
        stayKeys:
            Array.isArray(
                payload?.stayKeys
            )
                ? [...payload.stayKeys]
                    .map(String)
                    .sort()
                : [],
        stayIds:
            Array.isArray(
                payload?.stayIds
            )
                ? [...payload.stayIds]
                    .map(String)
                    .sort()
                : [],
        dogId: String(payload?.dogId || ''),
        stayId: String(payload?.stayId || ''),
        dogName: String(payload?.dogName || ''),
        breed: String(payload?.breed || ''),
        masterKey: String(payload?.masterKey || ''),
        limit:
            Number(
                payload?.limit ||
                0
            ),
        knownVersion:
            String(
                payload?.knownVersion ||
                ''
            ),
        knownVariant:
            String(
                payload?.knownVariant ||
                ''
            ),
        knownResponseTag: String(payload?.knownResponseTag || ''),
        includeLaterArrivals: payload?.includeLaterArrivals === true
    };

    return JSON.stringify(normalized);
}


async function readGuestRosterWithFallback(payload,options = {}) {
    const roster = payload.action === 'get_past_guest_directory' ? 'past' : 'active';
    return readVersionedBookingView({action:'get_guest_roster_postgres',roster,background:options.background === true}, 60_000, data => {
        const limited = data.source === 'sheets-review' && data.bookingVerified === true && data.careVerified === false &&
            ['summaries','digitalIntakes','legacyIntakes'].every(key => !data[key] || (Array.isArray(data[key]) && !data[key].length));
        return (limited || data.source === 'postgres' || (data.source === 'sheets' && data.verified === true)) &&
            Array.isArray(data.bookings) && (roster === 'past' ? data.rosterOnly === true : Array.isArray(data.laterArrivals));
    }, 'Guest data could not be verified. Refresh to retry.');
}

// Keep these snapshots in memory only. An unchanged response must match the
// exact validated view sent with the request, including active vs past.
const bookingViewSnapshots = new Map();
async function readVersionedBookingView(request, maxAge, validate, message, dedupe = true) {
    const key = request.action + ':' + (request.roster || '');
    const previous = bookingViewSnapshots.get(key);
    const options = {maxAttempts:1,timeoutMs:15000,dedupe};
    const payload = previous ? {...request,knownRecordVersion:previous.recordVersion} : request;
    const current = data => {
        const age = Date.now() - data?.capturedAt;
        return data?.result === 'success' && age >= 0 && age < maxAge;
    };
    try {
        let result = await queryAppsScript(payload,options);
        if (result?.unchanged === true) {
            if (current(result) && result.source === 'postgres' && result.verified === true &&
                previous && previous.recordVersion === result.recordVersion &&
                bookingViewSnapshots.get(key) === previous) {
                return {...JSON.parse(previous.snapshot),capturedAt:result.capturedAt};
            }
            result = await queryAppsScript(request,options);
        }
        if (!current(result) || result.unchanged || !validate(result)) throw new Error(message);
        if (bookingViewSnapshots.get(key) === previous) {
            if (result.source === 'postgres' && result.verified === true && typeof result.recordVersion === 'string' &&
                result.recordVersion) {
                bookingViewSnapshots.set(key,{recordVersion:result.recordVersion,snapshot:JSON.stringify(result)});
            } else bookingViewSnapshots.delete(key);
        }
        return result;
    } catch (error) {
        if (bookingViewSnapshots.get(key) === previous) bookingViewSnapshots.delete(key);
        throw error;
    }
}

function showMirrorSyncStatus(status) {
    const panel = document.getElementById('mirror-sync');
    if (!panel) return;
    const labels = {schedule:'Care schedules', activity:'Activity log', reminders:'Reminders & notes', tasks:'Organiser tasks'};
    const issues = Array.isArray(status) ? status.filter(item => item && Object.hasOwn(labels,item.kind) && item.state !== 'ready') : [];
    const summary = panel.querySelector('summary');
    const list = panel.querySelector('ul');
    const message = !Array.isArray(status) ? 'Sync status unavailable' :
        issues.length ? 'Sync needs attention · ' + issues.length + (issues.length === 1 ? ' area' : ' areas') : '';
    panel.hidden = !message;
    if (summary.textContent !== message) summary.textContent = message;
    if (!message) panel.querySelector('details').open = false;
    const items = issues.map(item => {
        const count = Number.isSafeInteger(item.pending) ? item.pending + (item.pending === 1 ? ' edit' : ' edits') + ' waiting' : 'Queue unknown';
        const time = item.verifiedAt ? new Date(item.verifiedAt).toLocaleString('en-AU', {dateStyle:'medium',timeStyle:'short'}) : 'Unknown';
        return labels[item.kind] + ' · ' + count + (item.state === 'pending' ? '' : ' · Verification needed') + ' · Last verified ' + time;
    });
    if (list.textContent !== items.join('')) {
        list.replaceChildren(...items.map(text => {
            const row = document.createElement('li');
            row.textContent = text;
            return row;
        }));
    }
}

const bookingReadNotices = new Map();
function showBookingReadSource(scope, source) {
    const notice = document.getElementById('booking-source-notice');
    if (!notice) return;
    const message = source === 'sheets' ? 'Verified Google Sheets backup' :
        source === 'sheets-review' ? 'Bookings verified. Photos are from Sheets. Care details and intake status could not be verified.' :
        source === 'cached' ? 'Saved data may be out of date. Refresh to retry.' :
        source === 'unavailable' ? 'Latest data could not be verified. Refresh to retry.' : '';
    if (message) bookingReadNotices.set(scope, scope + ' · ' + message);
    else bookingReadNotices.delete(scope);
    const text = [...bookingReadNotices.values()].join('  •  ');
    if (notice.textContent !== text) notice.textContent = text;
    notice.hidden = !text;
}

async function queryAppsScriptSWR(
    payload,
    options = {}
) {
    const cacheKey =
        String(
            options.cacheKey ||
            ''
        );

    const maxStaleMs =
        Number(
            options.maxStaleMs ||
            WAFFLE_CACHE_MAX_STALE_MS
        );
    const mayPersistResponse = responsePayload => {
        if (typeof options.shouldCacheResponse !== 'function') return true;
        try { return options.shouldCacheResponse(responsePayload) !== false; }
        catch (_) { return false; }
    };
    const retainedPayloadIsEligible = () => !!(cached?.payload && mayPersistResponse(cached.payload));

    const cached =
        cacheKey
            ? await getWaffleCachedResponse(
                cacheKey,
                maxStaleMs
            )
            : null;

    let cacheApplied = false;

    if (
        retainedPayloadIsEligible() &&
        typeof options.onCached ===
            'function'
    ) {
        try {
            await options.onCached(
                cached.payload,
                cached
            );

            cacheApplied = true;

        } catch (error) {
            console.warn(
                'Cached render skipped:',
                error
            );
        }
    }

    if (
        navigator.onLine === false &&
        retainedPayloadIsEligible()
    ) {
        setWaffleConnectionStatus(
            'offline'
        );

        return {
            data:
                cached.payload,
            cacheApplied,
            unchanged:
                true,
            offlineFallback:
                true
        };
    }

    if (
        navigator.onLine === false &&
        !retainedPayloadIsEligible()
    ) {
        throw new Error(
            'Offline and no saved data is available yet.'
        );
    }

    const requestPayload = {
        ...payload
    };

    // A conditional response is useful only when this exact cache slot still
    // contains a payload accepted by the consumer's identity guard.
    if (
        retainedPayloadIsEligible() &&
        String(cached?.version || '').length > 0 &&
        String(cached?.variant || '').length > 0 &&
        String(cached?.responseTag || '').length > 0
    ) {
        requestPayload.knownVersion =
            cached.version;

        requestPayload.knownVariant =
            cached.variant;
        requestPayload.knownResponseTag = cached.responseTag;
    }

    const requestStartedAt = typeof performance !== 'undefined' && performance.now
        ? performance.now() : Date.now();
    let response;
    const read = options.read || queryAppsScript;
    try {
        response = await read(requestPayload, options);
        // Older clients/backends may return an unchanged marker without a
        // payload. Never manufacture success from an absent/invalid cache.
        const unchangedMatchesRetained = () => response?.unchanged === true &&
            response?.result === 'success' &&
            retainedPayloadIsEligible() &&
            !!String(cached?.version || '') && !!String(cached?.variant || '') && !!String(cached?.responseTag || '') &&
            String(response.version || '') === String(cached.version) &&
            String(response.variant || '') === String(cached.variant) &&
            String(response.responseTag || '') === String(cached.responseTag);
        if (response?.unchanged && !unchangedMatchesRetained()) {
            const unconditionalPayload = { ...requestPayload };
            delete unconditionalPayload.knownVersion;
            delete unconditionalPayload.knownVariant;
            delete unconditionalPayload.knownResponseTag;
            response = await read(unconditionalPayload, { ...options, dedupe: false });
            if (response?.unchanged) throw new Error('Conditional refresh returned no retained data.');
        }

    const responseMetadata = {
        transportMs: Math.max(0, Math.round((typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - requestStartedAt)),
        serverMs: Number.isFinite(response?.serverElapsedMs) && response.serverElapsedMs >= 0 ? response.serverElapsedMs : null,
        serverCacheState: ['hit', 'miss', 'unchanged'].includes(response?.serverCacheState) ? response.serverCacheState : null
    };

        if (cacheKey === 'directory:stay-operations' &&
            (response?.result === 'success' || (response?.unchanged && cached?.payload?.result === 'success'))) {
            try {
                window.WaffleStatusSync?.recordAttempt(
                    'operations',
                    true,
                    { source: 'stay-operations', version: response?.version || cached?.version }
                );
            } catch (_) { /* Status metadata must never affect the read. */ }
        } else if (cacheKey === 'directory:stay-operations') {
            try {
                window.WaffleStatusSync?.recordAttempt(
                    'operations',
                    false,
                    { source: 'stay-operations' }
                );
            } catch (_) { /* Status metadata must never affect the read. */ }
        }

        if (
            response?.unchanged &&
            unchangedMatchesRetained()
        ) {
            if (mayPersistResponse(cached.payload)) {
                await putWaffleCachedResponse(
                    cacheKey,
                    cached.payload
                );
            }

            return {
                data:
                    cached.payload,
                cacheApplied,
                unchanged:
                    true,
                ...responseMetadata,
                offlineFallback:
                    false
            };
        }

        if (
            cacheKey &&
            response &&
            response.result === 'success' &&
            mayPersistResponse(response)
        ) {
            await putWaffleCachedResponse(
                cacheKey,
                response
            );
        }

        return {
            data:
                response,
            cacheApplied,
            unchanged:
                false,
            ...responseMetadata,
            offlineFallback:
                false
        };

    } catch (error) {
        if (cacheKey === 'directory:stay-operations') {
            try {
                window.WaffleStatusSync?.recordAttempt(
                    'operations',
                    false,
                    { source: 'stay-operations' }
                );
            } catch (_) { /* Status metadata must never affect the read. */ }
        }
        if (retainedPayloadIsEligible()) {
            console.warn(
                'Network refresh failed; using cached Waffle data:',
                error
            );

            return {
                data:
                    cached.payload,
                cacheApplied,
                unchanged:
                    true,
                offlineFallback: true,
                error
            };
        }

        throw error;
    }
}


async function invalidateWaffleClientCaches(scopes) {
    const wanted =
        new Set(
            Array.isArray(scopes)
                ? scopes
                : [scopes]
        );

    const keys = [];

    if (wanted.has('directory')) {
        keys.push(
            'directory:summary'
        );

        directoryConsolidatedLastFetch =
            0;
    }

    if (wanted.has('reminders')) {
        keys.push(
            'reminders:all'
        );
    }

    if (wanted.has('audit')) {
        keys.push(
            'audit:latest-500'
        );
    }

    if (
        wanted.has('directory') ||
        wanted.has('reminders') ||
        wanted.has('audit')
    ) {
        keys.push(
            'notifications:centre'
        );
    }

    await Promise.all(
        keys.map(
            key =>
                removeWaffleCachedResponse(key)
        )
    );
}










/* ============================================================
   V10.1 NOTIFICATION CENTRE + POLISH
   ============================================================ */

const WAFFLE_NOTIFICATION_SEEN_IDS_KEY =
    'waffleNotificationCentreSeenIds';

let waffleNotificationCentreItems =
    [];

let waffleNotificationUnreadOnly = false;

let waffleNotificationCentreOpener = null;
let waffleNotificationAutoReadDeadline = 0;
let waffleNotificationAutoReadTimer;

let waffleNotificationCentreLoadPromise = null;

let waffleNotificationCentreLoadState = 'idle';


function setWaffleNotificationCentreLoadState(state, message = '') {
    waffleNotificationCentreLoadState = state;
    const status = document.querySelector('[data-notification-load-status]');
    const refresh = document.querySelector('[data-notification-refresh]');
    if (status) {
        status.dataset.state = state;
        status.textContent = message;
        status.hidden = !message;
    }
    if (refresh) {
        const loading = state === 'loading';
        refresh.hidden = !state.endsWith('failure');
        refresh.disabled = loading;
        refresh.setAttribute('aria-busy', loading ? 'true' : 'false');
        refresh.textContent = loading ? 'Refreshing…' : (state.endsWith('failure') ? 'Retry' : 'Refresh');
    }

}


function retryWaffleNotificationCentre() {
    return loadWaffleNotificationCentre().catch(() => {});
}


function getWaffleSeenNotificationIds() {
    try {
        const parsed =
            JSON.parse(
                localStorage.getItem(
                    WAFFLE_NOTIFICATION_SEEN_IDS_KEY
                ) ||
                '[]'
            );

        return new Set(
            Array.isArray(parsed)
                ? parsed
                : []
        );
    } catch (_) {
        return new Set();
    }
}


function saveWaffleSeenNotificationIds(
    values
) {
    const ids =
        Array.from(
            values instanceof Set
                ? values
                : new Set(values || [])
        )
            .filter(Boolean)
            .slice(-240);

    localStorage.setItem(
        WAFFLE_NOTIFICATION_SEEN_IDS_KEY,
        JSON.stringify(ids)
    );
}


let notificationBadgeChanged = false;
let notificationFeedVersion = '';
const notificationBadgeKey = 'waffle:notification-badge-version';

function getWaffleNotificationUnreadCount() {
    const seen =
        getWaffleSeenNotificationIds();

    return waffleNotificationCentreItems
        .filter(item =>
            item &&
            item.id &&
            !seen.has(item.id)
        )
        .length;
}


function updateWaffleNotificationUnreadBadge() {
    const count = getWaffleNotificationUnreadCount() || Number(notificationBadgeChanged);
    document.querySelectorAll('[data-notification-unread-badge]').forEach(badge => {
        badge.hidden = count === 0;
        badge.parentElement?.setAttribute('aria-label', count ? 'Notifications, unread items' : 'Notifications');
    });
}


function v101SkeletonHtml(
    type,
    count = 4
) {
    const rows =
        Array.from(
            {
                length:
                    Math.max(
                        1,
                        Number(count || 1)
                    )
            },
            (_, index) => {
                if (
                    type ===
                    'directory'
                ) {
                    return `
                        <div class="v101-skeleton-tile" aria-hidden="true">
                            <div class="v101-skeleton-block"></div>
                            <div class="v101-skeleton-line ${index % 2 ? 'short' : 'medium'}"></div>
                        </div>
                    `;
                }

                if (
                    type ===
                    'audit'
                ) {
                    return `
                        <div class="v101-skeleton-activity" aria-hidden="true">
                            <div class="v101-skeleton-circle"></div>
                            <div>
                                <div class="v101-skeleton-line medium"></div>
                                <div class="v101-skeleton-line wide"></div>
                                <div class="v101-skeleton-line short"></div>
                            </div>
                        </div>
                    `;
                }

                return `
                    <div class="v101-skeleton-note" aria-hidden="true">
                        <div class="v101-skeleton-line medium"></div>
                        <div class="v101-skeleton-line wide"></div>
                        <div class="v101-skeleton-line short"></div>
                    </div>
                `;
            }
        )
        .join('');

    return `
        <div class="v101-skeleton-list v101-skeleton-${escapeDashboardHtml(type)}" aria-label="Loading">
            ${rows}
        </div>
    `;
}


const notificationTimeFormatter = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    hourCycle: 'h23', timeZone: 'Australia/Sydney'
});

function formatNotificationCentreTime(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '';
    const { day, month, hour, minute } = Object.fromEntries(
        notificationTimeFormatter.formatToParts(date).map(({ type, value }) => [type, value])
    );
    return `${day}-${month} ${hour}:${minute}`;
}


let notificationAvatarDirectories = [];
let notificationAvatarRead;

function notificationPetPortrait(item) {
    const name = String(item.dogName || '').trim().toLowerCase();
    const dogId = String(item.dogId || '').toLowerCase();
    const stayId = String(item.stayId || '').toLowerCase();
    const candidates = notificationAvatarDirectories.flatMap(({bookings, photos}) => bookings.filter(booking => {
        if (dogId) return String(booking.dogId || '').toLowerCase() === dogId;
        if (stayId) return String(booking.stayId || '').toLowerCase() === stayId;
        if (item.stayKey) return booking.stayKey === item.stayKey;
        return name && String(booking.dogName || '').trim().toLowerCase() === name;
    }).map(booking => ({ booking, photo: photos.get(booking.stayKey) })));
    const identities = new Set(candidates.map(({booking}) => String(booking.dogId || booking.stayId || booking.stayKey).toLowerCase()));
    const matches = identities.size === 1 ? candidates : [];
    const photo = matches.find(({photo}) => photo?.previewUrl || photo?.url)?.photo;
    const url = v10HomeThumbnailUrl(photo?.previewUrl || photo?.url || '');
    const species = (item.species || matches[0]?.booking.species) === 'cat' ? 'cat' : 'dog';
    return `<span class="v101-notification-icon wh-home-portrait" data-pet-species="${species}" aria-hidden="true">${url
        ? `<img src="${escapeDashboardHtml(url)}" alt="" loading="lazy" decoding="async">`
        : ''}</span>`;
}

function loadNotificationAvatars() {
    if (notificationAvatarRead || !waffleNotificationCentreItems.some(item => item.dogName || item.dogId || item.stayId || item.stayKey)) return;
    const reads = [
        [{ action: 'get_guest_directory' }, 'directory:summary'],
        [{ action: 'get_past_guest_directory', limit: 250 }, 'directory:past-stays']
    ];
    notificationAvatarRead = Promise.all(reads.map(async ([payload, cacheKey]) => {
        const {data} = await queryAppsScriptSWR(payload, {cacheKey, maxAttempts: 1, timeoutMs: 12000});
        if (!Array.isArray(data?.bookings)) throw new Error('Guest photos unavailable');
        return { bookings: data.bookings, photos: new Map((data.summaries || []).map(record => [record.stayKey, record.dogPhoto])) };
    })).then(directories => {
        notificationAvatarDirectories = directories;
        const items = new Map(waffleNotificationCentreItems.map(item => [String(item.id), item]));
        document.querySelectorAll('[data-notification-feed] [data-notification-item-id]').forEach(row => {
            const item = items.get(row.dataset.notificationItemId);
            const portrait = row.querySelector('.v101-notification-icon');
            if (item && portrait) portrait.outerHTML = notificationPetPortrait(item);
        });
    }).catch(() => {
        notificationAvatarRead = null;
    });
}

function renderWaffleNotificationCentre() {
    const host =
        document.querySelector(
            '[data-notification-feed]'
        );

    if (!host) return;

    const seen =
        getWaffleSeenNotificationIds();

    const visibleItems = waffleNotificationUnreadOnly
        ? waffleNotificationCentreItems.filter(item => item.id && !seen.has(item.id))
        : waffleNotificationCentreItems;
    const attention =
        visibleItems
            .filter(item =>
                item.kind ===
                'attention'
            );

    const activity =
        visibleItems
            .filter(item =>
                item.kind !==
                'attention'
            )
            .slice(
                0,
                40
            );

    const itemHtml =
        item => {
            const unread =
                item.id &&
                !seen.has(
                    item.id
                );

            const timestamp = formatNotificationCentreTime(item.timestamp);
            return `
                <button
                    type="button"
                    class="v101-notification-item ${unread ? 'is-unread' : ''} ${item.priority === 'urgent' ? 'is-urgent' : ''}"
                    data-notification-item-id="${escapeDashboardHtml(item.id || '')}"
                    data-notification-item-link="${escapeDashboardHtml(item.link || '')}">
                    ${notificationPetPortrait(item)}
                    <span class="v101-notification-copy">
                        <span class="v101-notification-title-row">
                            <strong>${escapeDashboardHtml(item.title || 'Palz Stay update')}</strong>
                            ${unread ? '<i class="v101-unread-dot" aria-label="Unread"></i>' : ''}
                        </span>
                        <span>${escapeDashboardHtml(item.body || '')}</span>
                        <small>
                            ${escapeDashboardHtml(item.category || 'Activity')}
                            ${timestamp ? ` · <time datetime="${escapeDashboardHtml(item.timestamp)}">${timestamp}</time>` : ''}
                        </small>
                    </span>
                </button>
            `;
        };

    let html = '';

    if (attention.length) {
        html += `
            <section class="v101-notification-section">
                <div class="v101-notification-list">
                    ${attention.map(itemHtml).join('')}
                </div>
            </section>
        `;
    }

    if (activity.length) {
        html += `
            <section class="v101-notification-section">
                <div class="v101-notification-list">
                    ${activity.map(itemHtml).join('')}
                </div>
            </section>
        `;
    }

    if (!html) {
        html = `
            <div class="v101-notification-empty">
                <span>✓</span>
                ${waffleNotificationUnreadOnly ? 'No unread notifications' : 'No notifications'}
            </div>
        `;
    }

    host.innerHTML =
        html;

    updateWaffleNotificationUnreadBadge();
}


function isWaffleNotificationFocusTargetVisible(element) {
    if (!(element instanceof HTMLElement) || !element.isConnected || element.disabled) return false;
    if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    const style = getComputedStyle(element);
    return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
}

function focusWaffleNotificationCentreOpener() {
    const candidates = [waffleNotificationCentreOpener, document.querySelector('[data-wh-sitter-calendar-notifications]'), document.getElementById('wh75MenuButton'), document.getElementById('waffleNotificationButton'), document.querySelector('#wh80MobileHeaderRail [data-wh80-role="notification"]')];
    const target = candidates.find(isWaffleNotificationFocusTargetVisible);
    if (target) { target.focus(); return; }
    if (!document.body.hasAttribute('tabindex')) document.body.setAttribute('tabindex', '-1');
    document.body.focus();
}

function closeWaffleNotificationCentre(restoreFocus = true) {
    const modal = document.getElementById('waffleNotificationModal');
    if (!modal || modal.hidden) return;
    clearTimeout(waffleNotificationAutoReadTimer);
    waffleNotificationAutoReadDeadline = 0;
    modal.hidden = true;
    waffleNotificationCentreOpener?.setAttribute("aria-expanded", "false");
    if (restoreFocus) focusWaffleNotificationCentreOpener();
}


function loadWaffleNotificationCentre(options = {}) {
    if (waffleNotificationCentreLoadPromise) return waffleNotificationCentreLoadPromise;

    const loadPromise = (async () => {
        const host = document.querySelector('[data-notification-feed]');
        const hadExistingFeed = waffleNotificationCentreItems.length > 0 || !!host?.querySelector('[data-notification-item-id]');
        const hasFeed = !!host?.querySelector('[data-notification-item-id], .v101-notification-empty');
        if (host && !waffleNotificationCentreItems.length && !hasFeed) {
            host.innerHTML = v101SkeletonHtml('audit', 5);
        }
        setWaffleNotificationCentreLoadState('loading', 'Refreshing notifications…');

        const applyResponse = response => {
            waffleNotificationCentreItems = Array.isArray(response.items) ? response.items : [];
            notificationFeedVersion = response.remindersUnavailable || response.activityUnavailable ? '' : response.badgeVersion || '';
            notificationBadgeChanged = false;
            if (waffleNotificationAutoReadDeadline && Date.now() >= waffleNotificationAutoReadDeadline) {
                markWaffleNotificationCentreRead();
            } else {
                renderWaffleNotificationCentre();
            }
        };

        try {
            let cachedRendered = false;
            const swr = await queryAppsScriptSWR(
                { action: 'get_notification_centre' },
                {
                    cacheKey: 'notifications:centre',
                    maxAttempts: options.quiet ? 1 : 2,
                    timeoutMs: 30000,
                    maxStaleMs: 2 * 60 * 60 * 1000,
                    shouldCacheResponse: response => Array.isArray(response?.items),
                    onCached: cachedResponse => {
                        cachedRendered = true;
                        applyResponse(cachedResponse);
                    }
                }
            );

            if (!swr.unchanged || !cachedRendered) applyResponse(swr.data);
            if (swr.error) {
                setWaffleNotificationCentreLoadState('cached-refresh-failure', 'Showing saved notifications. Refresh failed.');
            } else if (swr.offlineFallback) {
                setWaffleNotificationCentreLoadState('cached-refresh-failure', 'Showing saved notifications. Reconnect to refresh.');
            } else if (swr.data?.remindersUnavailable || swr.data?.activityUnavailable) {
                const missing = [swr.data.remindersUnavailable && 'reminders', swr.data.activityUnavailable && 'recent activity'].filter(Boolean);
                setWaffleNotificationCentreLoadState('cached-refresh-failure', 'Some notifications are unavailable: ' + missing.join(' and ') + '.');
            } else {
                setWaffleNotificationCentreLoadState('fresh', '');
            }
        } catch (error) {
            setWaffleNotificationCentreLoadState(
                'uncached-failure',
                hadExistingFeed
                    ? 'Refresh failed. Your current notifications are still shown. Try again.'
                    : 'Notifications could not be loaded. Try again.'
            );
            if (host && !waffleNotificationCentreItems.length && !host.querySelector('[data-notification-item-id], .v101-notification-empty')) {
                host.replaceChildren();
            }
            throw error;
        }
    })();
    waffleNotificationCentreLoadPromise = loadPromise;
    loadPromise.finally(() => {
        if (waffleNotificationCentreLoadPromise === loadPromise) waffleNotificationCentreLoadPromise = null;
    }).catch(() => {});
    return loadPromise;
}


function markWaffleNotificationCentreRead() {
    const seen =
        getWaffleSeenNotificationIds();

    waffleNotificationCentreItems
        .forEach(item => {
            if (item?.id) {
                seen.add(
                    item.id
                );
            }
        });

    saveWaffleSeenNotificationIds(
        seen
    );
    if (notificationFeedVersion) {
        try { localStorage.setItem(notificationBadgeKey, notificationFeedVersion); } catch (_) {}
    }
    notificationBadgeChanged = false;

    renderWaffleNotificationCentre();
}


function positionWaffleNotificationCentre(modal) {
    if (modal.hidden) return;
    const bounds = waffleNotificationCentreOpener?.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const width = Math.min(400, viewportWidth - 24);
    const sidebar = waffleNotificationCentreOpener?.closest('#whSitterDesktopSidebar');
    const preferredLeft = sidebar ? sidebar.getBoundingClientRect().right + 10 : (bounds?.right || viewportWidth) - width;
    const preferredTop = sidebar ? bounds.top : (bounds?.bottom || 56) + 8;
    const top = Math.max(12, Math.min(preferredTop, viewportHeight - Math.min(420, viewportHeight - 24) - 12));
    modal.style.setProperty('--notification-left', Math.max(12, Math.min(preferredLeft, viewportWidth - width - 12)) + 'px');
    modal.style.setProperty('--notification-top', top + 'px');
    modal.style.setProperty('--notification-height', Math.max(0, viewportHeight - top - 12) + 'px');
}

function openWaffleNotificationCentre(tabName = 'inbox', opener = null) {
    const triggerEvent = tabName instanceof Event ? tabName : null;
    if (triggerEvent) tabName = 'inbox';
    if (tabName === 'settings') return openWaffleNotificationSettings();
    const modal = ensureWaffleNotificationModal();
    const trigger = [opener, triggerEvent?.currentTarget, document.activeElement].find(node =>
        node instanceof HTMLElement && node !== document.body && !modal.contains(node) && isWaffleNotificationFocusTargetVisible(node)
    );
    if (!modal.hidden && (opener || triggerEvent) && tabName === 'inbox') {
        closeWaffleNotificationCentre();
        return;
    }
    waffleNotificationCentreOpener?.setAttribute('aria-expanded', 'false');
    waffleNotificationCentreOpener = trigger || null;
    trigger?.setAttribute('aria-expanded', 'true');
    trigger?.setAttribute('aria-controls', modal.id);
    if (modal.hidden) {
        const autoReadDelay = 10000;
        waffleNotificationAutoReadDeadline = Date.now() + autoReadDelay;
        waffleNotificationAutoReadTimer = setTimeout(markWaffleNotificationCentreRead, autoReadDelay);
    }
    modal.hidden = false;
    positionWaffleNotificationCentre(modal);
    loadNotificationAvatars();
    loadWaffleNotificationCentre().then(loadNotificationAvatars).catch(() => {});
    modal.querySelector('[data-notification-filter][aria-pressed="true"]')?.focus({ preventScroll: true });
}

async function refreshWaffleNotificationCentreBadge() {
    try {
        const knownBadgeVersion = localStorage.getItem(notificationBadgeKey) || '';
        const result = await queryAppsScript({action:'get_notification_centre',badgeOnly:true,knownBadgeVersion,background:true},
            {maxAttempts:1,timeoutMs:15000,dedupe:true});
        if (result?.result !== 'success' || !result.badgeVersion || waffleNotificationCentreLoadPromise ||
            knownBadgeVersion !== (localStorage.getItem(notificationBadgeKey) || '')) return;
        notificationBadgeChanged = result.changed === true && notificationFeedVersion !== result.badgeVersion;
        updateWaffleNotificationUnreadBadge();
    } catch (_) { /* Keep the previous badge until a successful refresh. */ }
}


function auditDateGroupKey(
    timestamp
) {
    const date =
        new Date(timestamp);

    if (
        Number.isNaN(
            date.getTime()
        )
    ) {
        return 'Unknown date';
    }

    const today =
        new Date();

    const yesterday =
        new Date();

    yesterday.setDate(
        yesterday.getDate() - 1
    );

    if (
        date.toDateString() ===
        today.toDateString()
    ) {
        return 'Today';
    }

    if (
        date.toDateString() ===
        yesterday.toDateString()
    ) {
        return 'Yesterday';
    }

    return date.toLocaleDateString(
        'en-AU',
        {
            weekday:
                'short',
            day:
                'numeric',
            month:
                'short',
            year:
                date.getFullYear() ===
                today.getFullYear()
                    ? undefined
                    : 'numeric'
        }
    );
}


function updateV101AuditChipCounts() {
    const totals = {
        '': auditLogRecords.length
    };

    auditLogRecords.forEach(
        record => {
            const category =
                String(
                    record.category ||
                    ''
                );

            totals[
                category
            ] =
                (
                    totals[
                        category
                    ] ||
                    0
                ) +
                1;
        }
    );

    document
        .querySelectorAll(
            '[data-audit-chip-count]'
        )
        .forEach(element => {
            const category =
                String(
                    element.dataset
                        .auditChipCount ||
                    ''
                );

            element.textContent =
                String(
                    totals[
                        category
                    ] ||
                    0
                );
        });
}


function initialiseV101AuditFilterChips() {
    document
        .querySelectorAll(
            '[data-audit-category-chip]'
        )
        .forEach(button => {
            button.addEventListener(
                'click',
                () => {
                    const category =
                        String(
                            button.dataset
                                .auditCategoryChip ||
                            ''
                        );

                    const select =
                        document.getElementById(
                            'auditCategoryFilter'
                        );

                    if (select) {
                        select.value =
                            category;

                        select.dispatchEvent(
                            new Event(
                                'change',
                                {
                                    bubbles:
                                        true
                                }
                            )
                        );
                    }

                    document
                        .querySelectorAll(
                            '[data-audit-category-chip]'
                        )
                        .forEach(other =>
                            other.classList.toggle(
                                'is-active',
                                other ===
                                    button
                            )
                        );
                }
            );
        });
}


function initialiseV101Polish() {
    initialiseV101AuditFilterChips();

    if (String(window.WAFFLE_PAGE || document.body?.dataset?.wafflePage || '') === 'directory' && window.WAFFLE_CARE_STARTUP?.schedule) {
        window.WAFFLE_CARE_STARTUP.schedule('notification-badge', refreshWaffleNotificationCentreBadge);
    } else {
        setTimeout(refreshWaffleNotificationCentreBadge, 1400);
    }
}



/* ============================================================
   V10 UI COMMAND CENTRE
   Read-first, action-first UI on top of the existing V9 data layer.
   ============================================================ */

const V10_BOARDING_FORM_URL =
    'https://docs.google.com/forms/d/e/1FAIpQLScszSqsaxw9THyebWt2g0khVTIzP9L8hPbor1mUB0fp_0KPAw/viewform?usp=dialog';


function v10FormatDateLabel(dateString) {
    const date = new Date(
        String(dateString || '') +
        'T00:00:00'
    );

    if (Number.isNaN(date.getTime())) {
        return String(dateString || '');
    }

    return date.toLocaleDateString(
        'en-AU',
        {
            weekday: 'short',
            day: 'numeric',
            month: 'short'
        }
    );
}


function v10EventRawDates(event) {
    const props = event?.extendedProps || {};
    const startValue = props.rawStartDate || event?.startStr || event?.start || '';
    const start = startValue instanceof Date && !Number.isNaN(startValue.getTime())
        ? startValue.getFullYear() + '-' + String(startValue.getMonth() + 1).padStart(2, '0') + '-' + String(startValue.getDate()).padStart(2, '0')
        : String(startValue).slice(0, 10);
    let end = props.isMeetGreet === true ? start : String(props.rawEndDate || '').slice(0, 10);
    if (!end && event?.end) {
        const endDate = new Date(event.end);
        endDate.setDate(endDate.getDate() - 1);
        end = endDate.getFullYear() + '-' + String(endDate.getMonth() + 1).padStart(2, '0') + '-' + String(endDate.getDate()).padStart(2, '0');
    }
    if (!end) end = start;
    return { start, end };
}


function displayHandoverTime(value) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || ''));
    if (!match) return 'To confirm';
    const hour = Number(match[1]);
    return (hour % 12 || 12) + ':' + match[2] + (hour < 12 ? ' am' : ' pm');
}

function todayQueueIdentity(event) {
    const props = event?.extendedProps || {};
    const dates = v10EventRawDates(event);
    const stayKey = typeof v110StayKeyForEvent === 'function' ? v110StayKeyForEvent(event) : String(props.stayKey || '');
    if (props.isMeetGreet === true) {
        return JSON.stringify(['meet', stayKey, props.stayId || '', props.dogId || '', props.dogName || event?.title || '', dates.start || '', String(props.time || ''), props.breed || '']);
    }
    if (String(props.stayId || '').trim() && typeof v110EventUniqueKey === 'function') return v110EventUniqueKey(event, stayKey);
    return JSON.stringify([event?.id || '', stayKey, props.dogId || '', props.dogName || event?.title || '', dates.start || '', dates.end || '', props.ownerName || props.owner || '', props.phone || '']);
}

const todayActionReceipts = new Map();
const todayPostgres = { snapshot: null, pending: null, nextRead: 0, events: null, meetDone: null };
const pendingMeetDone = new Map();

function todayMeetDoneKey(event) {
    const props = event.extendedProps;
    const id = String(props.stayId || '').trim().toLowerCase();
    return JSON.stringify([v10EventRawDates(event).start, id ? 'id:' + id : 'name:' + String(props.dogName || '').trim().toLowerCase()]);
}

function isTodayMeetDone(event) {
    const status = todayPostgres.meetDone;
    if (status?.mode === 'local') return todayCompletedMeetGreets().includes(todayQueueIdentity(event));
    if (!status) return false;
    return status.day === getLocalTodayDateString() && status.keys.includes(todayMeetDoneKey(event));
}

function todayPostgresIdentity(event) {
    const props = event.extendedProps || {};
    const dates = v10EventRawDates(event);
    return JSON.stringify([String(props.stayId || '').toLowerCase(), String(props.dogId || '').toLowerCase(),
        String(props.dogName || '').toLowerCase().trim(), dates.start, dates.end,
        props.isMeetGreet === true, props.isPotential === true, props.isMeetGreet ? props.time || '' : '']);
}

function todayPostgresProjection(snapshot, sheetEvents) {
    const local = new Map();
    for (const event of sheetEvents) {
        const key = todayPostgresIdentity(event);
        local.set(key, local.has(key) ? null : event);
    }
    const ids = new Map(), keys = new Map();
    const unique = (index, key, value) => { if (key) index.set(key, index.has(key) ? null : value); };
    for (const operation of snapshot.operations) {
        const id = String(operation.stayId || operation.identityStayId || '').toLowerCase();
        if (id) unique(ids, id, operation.identityConflict ? null : operation);
        unique(keys, operation.stayKey, operation.identityConflict ? null : operation);
    }
    const result = [], emitted = new Set();
    for (const row of snapshot.bookings) {
        if (!row || typeof row.name !== 'string' || !row.name || !/^\d{4}-\d{2}-\d{2}$/.test(row.start) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(row.end) || row.end < row.start ||
            !['boarding','confirmed boarding','potential stay','meet & greet'].includes(row.type)) return null;
        const meet = row.type === 'meet & greet', potential = row.type === 'potential stay';
        const time = meet ? (meetGreetTimeFromNotes(row.meetTime) || '10:00') : '';
        const attrs = { stayId: row.stayId, dogId: row.dogId, dogName: row.name, isMeetGreet: meet, isPotential: potential,
            rawStartDate: row.start, rawEndDate: row.end, time };
        const event = { title: row.name, start: row.start, extendedProps: attrs };
        const key = todayPostgresIdentity(event);
        if (emitted.has(key) || local.has(key) && !local.get(key)) return null;
        emitted.add(key);
        const sheet = local.get(key);
        const sheetProps = sheet?.extendedProps || {};
        if (!sheet && (meet || potential)) return null; // Editing still resolves the authoritative Calendar event.
        const fromPg = row.stayId ? ids.get(row.stayId) : keys.get(row.stayKey);
        const fromSheet = sheet && typeof v110OperationForStay === 'function' ? v110OperationForStay(sheet) : null;
        const operation = fromSheet && Date.parse(fromSheet.updatedAt) >= snapshot.capturedAt ? fromSheet : fromPg;
        event.id = sheet?.id;
        event.extendedProps = { ...sheetProps, ...attrs,
            bookingType: meet ? 'Meet & Greet' : potential ? 'Potential Stay' : row.type,
            dogNumber: sheetProps.dogNumber || (/^#?\d{1,5}$/.test(row.dogNumber) ? '#' + row.dogNumber.replace('#','').padStart(5,'0') : ''),
            breed: row.breed, species: row.species === 'cat' ? 'cat' : sheetProps.species || 'dog',
            requestSource: row.requestSource, waitlisted: row.waitlisted, timeUnconfirmed: meet && !row.meetTime,
            todayPostgresOperation: operation && (!operation.dogName || operation.dogName.toLowerCase().trim() === row.name.toLowerCase().trim()) ? operation : null,
            todayPostgresNeedsSheet: !sheet
        };
        result.push(event);
    }
    return result;
}

function readTodayPostgres(force = false) {
    if (WAFFLE_PAGE !== 'calendar' || document.hidden || !document.getElementById('v10TodayAgenda') ||
        todayPostgres.pending || (force !== true && Date.now() < todayPostgres.nextRead)) return;
    todayPostgres.nextRead = Date.now() + 30_000;
    const previous = todayPostgres.snapshot;
    const request = { action: 'get_today_postgres', includeMeetDone: true, background: force !== true };
    if (previous?.source === 'postgres' && previous.todayVersion && previous.day === getLocalTodayDateString()) {
        request.knownTodayVersion = previous.todayVersion;
    }
    todayPostgres.pending = queryAppsScript(request, {maxAttempts:1, timeoutMs:15000, dedupe:false})
        .then(response => {
            const value = response?.payload;
            if (response?.syncStatus || !document.getElementById('mirror-sync')?.hidden) {
                showMirrorSyncStatus(response?.syncStatus);
            }
            const status = response?.meetDone;
            if (status?.mode === 'local' || (['postgres','sheets','rollback'].includes(status?.mode) && Array.isArray(status.keys))) {
                todayPostgres.meetDone = status;
            }
            if (response?.result === 'success' && response.unchanged === true && response.verified === true &&
                response.source === 'postgres' && request.knownTodayVersion &&
                response.todayVersion === request.knownTodayVersion && previous === todayPostgres.snapshot &&
                previous.day === getLocalTodayDateString() && Number.isFinite(response.capturedAt)) {
                todayPostgres.snapshot = { ...previous, capturedAt: response.capturedAt };
                return;
            }
            todayPostgres.snapshot = (response?.source === 'postgres' || (response?.source === 'sheets' && response.verified === true)) && value &&
                Number.isFinite(value.capturedAt) && Array.isArray(value.bookings) && Array.isArray(value.operations) ? { ...value, source: response.source, todayVersion: response.todayVersion } : null;
        })
        .catch(() => {
            todayPostgres.snapshot = null;
            showMirrorSyncStatus(null);
        })
        .finally(() => {
            todayPostgres.pending = null;
            renderV10OperationsHome(globalCalendar?.getEvents?.() || v110LatestCalendarEvents);
        });
}

function selectTodayReadEvents(sheetEvents) {
    readTodayPostgres();
    const current = todayPostgres.snapshot;
    const age = current ? Date.now() - current.capturedAt : Infinity;
    const hasPendingChanges = ['temporaryMeetGreets','temporaryPotentialStays','temporaryConfirmedStays']
        .some(name => getLocalArray(name).length > 0) ||
        (typeof v110ActiveOperationalActions !== 'undefined' && v110ActiveOperationalActions.size > 0);
    let events = null;
    if (current?.day === getLocalTodayDateString() && age >= 0 && age < 60000 && !hasPendingChanges) {
        try { events = todayPostgresProjection(current, sheetEvents); } catch (_) { /* Use Sheets. */ }
    }
    todayPostgres.events = events;
    document.body.dataset.todayReadSource = events ? (current.source || 'postgres') : 'sheets';
    if (typeof showBookingReadSource === 'function' && !todayPostgres.pending) {
        showBookingReadSource('Today', events ? current.source : hasPendingChanges ? '' : 'cached');
    }
    return events ?? sheetEvents;
}

function todayReadEvents() {
    return todayPostgres.events ?? globalCalendar?.getEvents?.() ?? v110LatestCalendarEvents;
}

if (WAFFLE_PAGE === 'calendar') {
    document.addEventListener('visibilitychange', readTodayPostgres);
    setInterval(readTodayPostgres, 30_000);
}
function todayActionPosition(button) {
    const row = button.closest('.v10-agenda-row');
    const rows = [...row.closest('#v10TodayAgenda').querySelectorAll('.v10-agenda-row')];
    const index = rows.indexOf(row);
    return {index, next:rows[index+1]?.dataset.todayRow, height:row.getBoundingClientRect().height};
}
function confirmTodayAction(identity, action, message, timestamp, position) {
    const date = new Date(timestamp);
    const time = timestamp && Number.isFinite(date.getTime()) ? date.toLocaleTimeString('en-AU',{timeZone:'Australia/Sydney',hour:'numeric',minute:'2-digit'}) : '';
    const node = document.createElement('div');
    node.className = 'v10-agenda-receipt';
    node.dataset.todayCompleted = identity;
    node.setAttribute('role','status');
    node.tabIndex = -1;
    const tick = document.createElement('span');
    tick.setAttribute('aria-hidden','true');
    tick.textContent = '✓';
    node.append(tick,document.createTextNode(message + (time ? ' · '+time : '')));
    const old = todayActionReceipts.get(identity);
    if (old) { clearTimeout(old.timer); old.node.remove(); }
    const entry = {...position,action,node,date:getLocalTodayDateString()};
    todayActionReceipts.set(identity,entry);
    entry.timer = setTimeout(() => {
        todayActionReceipts.delete(identity);
        const host = node.closest('#v10TodayAgenda');
        const ownedFocus = document.activeElement === node;
        const target = node.closest('.v10-agenda-row')?.querySelector('button:not(:disabled),a[href]') ||
            node.nextElementSibling?.querySelector('a[href],button:not(:disabled)') || host?.querySelector('a[href],button:not(:disabled)');
        // Anchor the next visible action if the sitter has scrolled down the list.
        let scrollHost = host;
        while (scrollHost && !/(auto|scroll)/.test(getComputedStyle(scrollHost).overflowY)) scrollHost = scrollHost.parentElement;
        if (!scrollHost || scrollHost.scrollHeight <= scrollHost.clientHeight) scrollHost = document.scrollingElement;
        const before = target?.getBoundingClientRect().top;
        node.remove();
        if (scrollHost?.scrollTop > 0 && before >= 0 && before < innerHeight && target?.isConnected) {
            scrollHost.scrollTop += target.getBoundingClientRect().top - before;
        }
        if (ownedFocus) {
            const next = target || document.getElementById('today-actions-title');
            if (next && !target) next.tabIndex = -1;
            next?.focus({preventScroll:true});
        }
    },4000);
    return node;
}

// Require both a full contact number and matching owner name. A shared
// surname, a masked number or an unassigned booking cannot identify a household.
function todayHouseholdKey(owner, phone, action) {
    const name = String(owner || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const contact = String(phone || '').trim();
    if (!action || !name || !/^\+?[\d\s().-]+$/.test(contact)) return '';
    const digits = contact.replace(/\D/g, '').replace(/^61(?=\d{9}$)/, '0');
    return digits.length >= 8 && digits.length <= 15 ? JSON.stringify([action, name, digits]) : '';
}

const todayHouseholdRows = new WeakMap();
const todayHouseholdCards = new WeakMap();

function groupTodayHouseholds(agenda, ordered) {
    const groups = new Map();
    for (const row of ordered) {
        const key = todayHouseholdRows.get(row)?.key;
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const wrappers = new Map();
    for (const wrapper of agenda.querySelectorAll(':scope > [data-today-household-card]')) {
        wrappers.set(todayHouseholdCards.get(wrapper), wrapper);
    }
    const grouped = [];
    for (const node of ordered) {
        const key = todayHouseholdRows.get(node)?.key;
        const members = groups.get(key);
        if (!members || members.length < 2 ||
            new Set(members.map(row => row.querySelector('a[data-today-dog-id]').dataset.todayDogId.toLowerCase())).size !== members.length) {
            grouped.push(node);
            continue;
        }
        if (members[0] !== node) continue;
        let wrapper = wrappers.get(key);
        if (!wrapper) {
            wrapper = document.createElement('div');
            wrapper.className = 'v10-household-card';
            wrapper.dataset.todayHouseholdCard = '';
            todayHouseholdCards.set(wrapper, key);
            wrapper.setAttribute('role', 'group');
            wrapper.append(document.createElement('h3'));
        }
        const action = node.querySelector('[data-today-action]').dataset.todayAction;
        const label = todayHouseholdRows.get(node).owner + ' · ' + (action === 'checkin' ? 'Arrival' : 'Departure');
        if (wrapper.firstElementChild.textContent !== label) wrapper.firstElementChild.textContent = label;
        if (wrapper.getAttribute('aria-label') !== label) wrapper.setAttribute('aria-label', label);
        let after = wrapper.firstElementChild;
        for (const member of members) {
            if (after.nextElementSibling !== member) after.after(member);
            after = member;
        }
        grouped.push(wrapper);
        wrappers.delete(key);
    }
    return {nodes: grouped, unused: wrappers.values()};
}

function orderTodayHandovers(agenda) {
    const rows = Array.from(agenda.querySelectorAll('.v10-agenda-row'));
    if (!rows.length) {
        const empty = agenda.querySelector('.v10-all-clear');
        for (const {node,height,date} of todayActionReceipts.values()) {
            if (date !== getLocalTodayDateString()) continue;
            node.style.minHeight = height+'px';
            if (empty && node.parentElement !== agenda) agenda.insertBefore(node,empty);
        }
        return;
    }
    const group = row => row.dataset.handoverTime ? 0 : row.dataset.handoverKnown === 'true' ? 2 : 1;
    const ordered = rows.slice().sort((a, b) => group(a) - group(b) ||
        (a.dataset.handoverTime || '').localeCompare(b.dataset.handoverTime || '') ||
        (todayRowOrder.get(a) ?? 0) - (todayRowOrder.get(b) ?? 0));
    let heading = agenda.querySelector('[data-today-unconfirmed-heading]');
    if (!heading) {
        heading = document.createElement('h3');
        heading.dataset.todayUnconfirmedHeading = '';
        heading.textContent = 'Time to confirm';
        agenda.insertBefore(heading, agenda.querySelector('#v10TodayActionFeedback'));
    }
    for (const [identity,receipt] of todayActionReceipts) {
        if (receipt.date !== getLocalTodayDateString()) continue;
        const followOn = rows.find(row => row.dataset.todayRow === identity);
        if (followOn) {
            if (receipt.node.parentElement !== followOn) {
                receipt.node.style.minHeight = '';
                followOn.append(receipt.node);
            }
            continue;
        }
        receipt.node.style.minHeight = receipt.height+'px';
        const next = ordered.findIndex(row => row.dataset.todayRow === receipt.next);
        ordered.splice(next < 0 ? Math.min(receipt.index,ordered.length) : next,0,receipt.node);
    }
    const focused = agenda.contains(document.activeElement) && document.activeElement;
    let next = agenda.querySelector('#v10TodayActionFeedback');
    const {nodes, unused} = groupTodayHouseholds(agenda, ordered);
    const firstMissing = nodes.findIndex(node => group(node.querySelector('.v10-agenda-row') || node) === 2);
    heading.hidden = firstMissing < 0;
    nodes.splice(firstMissing < 0 ? nodes.length : firstMissing, 0, heading);
    for (const node of nodes.reverse()) {
        if (node.parentElement !== agenda || node.nextElementSibling !== next) agenda.insertBefore(node, next);
        next = node;
    }
    for (const wrapper of unused) wrapper.remove();
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({preventScroll: true});
}

function todayQueueItem(event, type, title, meta, sort) {
    const props = event?.extendedProps || {};
    const stayKey = typeof v110StayKeyForEvent === 'function' ? v110StayKeyForEvent(event) : String(props.stayKey || '');
    const dates = v10EventRawDates(event);
    const identity = todayQueueIdentity(event);
    const stayId = String(props.stayId || '').trim();
    const dogId = String(props.dogId || '').trim();
    const href = 'directory.html?stayKey=' + encodeURIComponent(stayKey)
        + (typeof v110ValidStayId === 'function' && v110ValidStayId(stayId) ? '&stayId=' + encodeURIComponent(stayId) : '')
        + (dogId ? '&dogId=' + encodeURIComponent(dogId) : '');
    const bookingType = String(props.bookingType || '').trim().toLowerCase();
    const confirmed = bookingType === 'boarding' || bookingType === 'confirmed boarding';
    const hasActionIdentity = !props.todayPostgresNeedsSheet && !!stayKey && !!dogId && typeof v110ValidStayId === 'function' && v110ValidStayId(stayId);
    const operation = confirmed && typeof v110OperationForStay === 'function' ? v110OperationForStay(event) : null;
    const operationStatus = String(operation?.status || '').toLowerCase();
    if (operationStatus === 'checked_out' || type === 'arrival' && operationStatus === 'checked_in') return null;
    const today = getLocalTodayDateString();
    const isSameDayVisit = type !== 'meet' && dates.start === today && dates.end === today;
    const actionType = isSameDayVisit && ['checked_in', 'checked_out'].includes(operationStatus) ? 'departure' : type;
    let action = '';
    let actionLabel = '';
    if (actionType === 'arrival' && confirmed && hasActionIdentity && !['checked_in', 'checked_out'].includes(operationStatus)) {
        action = 'checkin';
        actionLabel = 'Check-in';
    } else if (actionType === 'departure' && confirmed && hasActionIdentity && operationStatus !== 'checked_out') {
        action = 'checkout';
        actionLabel = 'Check-out';
    }
    if (operationStatus === 'checked_in' && (type === 'arrival' || isSameDayVisit)) meta = 'Checked in';
    const sameDayCare = isSameDayVisit && confirmed;
    if (sameDayCare) {
        meta = 'Same Day Care' + (operationStatus === 'checked_in' ? ' · Checked in' : ' · Arriving today');
    }
    const lockKey = stayId.toLowerCase();
    const activeActions = typeof v110ActiveOperationalActions !== 'undefined' ? v110ActiveOperationalActions : window.todayQueueActionLocks;
    const actionPending = !!action && !!activeActions?.has(lockKey);
    const owner = String(props.ownerName || props.owner || '').trim();
    const household = todayHouseholdKey(owner, props.phone, action);
    return { identity, href, action, actionLabel, actionPending, stayId, dogId, stayKey, type: actionType, title, meta, sort, species: props.species, isMeet: type === 'meet', sameDayCare, owner, household,
        meetTime: !props.timeUnconfirmed && /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(props.time || '') ? props.time.padStart(5, '0') : '' };
}

const todayBelongingsUploads = new Map();

function mountBelongingsReturns(host, identity, readOnly = false, packing = false) {
    if (!host) return;
    const {stayId, dogId, stayKey} = identity;
    if (!stayId || !dogId || !stayKey) { host.replaceChildren(); return; }
    const badge = document.createElement('span');
    badge.className = 'palz-media-sync';
    badge.setAttribute('role','status');
    badge.hidden = true;
    const details = document.createElement('details');
    details.className = 'palz-belongings-returns';
    details.innerHTML = '<summary>Return checklist</summary><div data-return-items></div><p role="status"></p><button type="button" data-return-reload>Refresh checklist</button>';
    host.replaceChildren(badge,details);
    const heading = details.querySelector('summary'), list = details.querySelector('[data-return-items]');
    const status = details.querySelector('[role=status]'), refresh = details.querySelector('[data-return-reload]');
    let busy = false, loaded = false, timer, lastRead;
    function showSync(state) {
        clearTimeout(timer);
        setCareMediaBadge(badge,state);
        if (!badge.hidden) timer = setTimeout(() => {
            if (!badge.isConnected || !host.getClientRects().length) return;
            if (document.hidden || busy) return showSync(state);
            void sync(null,true);
        },30000);
    }
    function render(record) {
        if (!verifiedPackingRecord(record, identity)) throw Error('Could not verify this stay.');
        loaded = true;
        list.replaceChildren();
        const items = record.items, photos = Array.isArray(record.photos) ? record.photos : [];
        heading.textContent = items.length ? 'Return checklist · ' + items.filter(item => item.returned).length + ' of ' + items.length + ' returned' : 'Return checklist';
        const summary = packingSummary(items, record.photos);
        if (packing) heading.textContent = summary;
        rememberTodayPacking(identity, summary);
        if (!items.length) list.textContent = photos.length ? 'No checklist items marked. Review the photos before check-out.' : 'No checklist items marked.';
        const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const rows = new Map();
        for (const item of (packing ? items.slice().sort((a,b) => Number(a.returned) - Number(b.returned)) : items)) {
            const row = document.createElement('label'), input = document.createElement('input'), name = document.createElement('span');
            input.type = 'checkbox';
            input.checked = item.returned;
            input.disabled = readOnly;
            input.dataset.returnKey = item.key;
            name.textContent = item.label + (item.description ? ' · ' + item.description : '') + (item.present ? '' : ' (not marked present)');
            row.append(input, name);
            list.append(row);
            rows.set(item.key, row);
            input.onchange = () => {
                const returned = input.checked;
                input.checked = item.returned;
                void sync({itemKey:item.key, signature:item.signature, expectedRevision:item.revision, returned});
            };
        }
        const gallery = document.createElement('div');
        gallery.className = 'palz-return-photos';
        for (const photo of photos) {
            const url = v110PhotoThumbnailUrl(photo);
            if (!/^https:\/\//i.test(url)) continue;
            const img = document.createElement('img');
            img.src = url;
            img.alt = photo.label || 'Belongings photo';
            img.loading = 'lazy';
            const label = normalize(photo.label);
            const matches = items.filter(item => label && [item.key, item.label, item.description].some(value => normalize(value) === label));
            (matches.length === 1 ? rows.get(matches[0].key) : gallery).append(img);
        }
        if (gallery.childElementCount) list.append(gallery);
    }
    async function sync(change,quiet = false) {
        if (busy) return;
        busy = true;
        refresh.disabled = true;
        list.querySelectorAll('input').forEach(input => { input.disabled = true; });
        if (!quiet) status.textContent = change ? 'Saving…' : 'Checking returned items…';
        try {
            const id = {stayId,dogId,stayKey};
            const record = change ? await window.sendPayloadToAppsScript({action:'set_belonging_returned', ...id, ...change}) :
                await window.queryAppsScript({action:'get_belongings_returns', ...id}, {dedupe:false,maxAttempts:1});
            if (!badge.isConnected) return;
            if (record?.mediaSync === 'review' && record.stayId === stayId && record.dogId === dogId && record.stayKey === stayKey) {
                throw Object.assign(new Error('Belongings need review.'),{mediaSync:'review'});
            }
            const snapshot = JSON.stringify(record);
            if (!quiet || snapshot !== lastRead) render(record);
            lastRead = snapshot;
            showSync(record.mediaSync);
            status.textContent = change ? 'Saved.' : '';
            if (change && details.open) [...list.querySelectorAll('input')].find(input => input.dataset.returnKey === change.itemKey)?.focus({preventScroll:true});
        } catch (error) {
            if (error.mediaSync === 'review') {
                showSync('review');
                list.replaceChildren();
                heading.textContent = 'Refresh belongings after review';
                status.textContent = 'Belongings could not be verified for this stay.';
                return;
            }
            if (quiet) { showSync(badge.dataset.state); return; }
            if (!badge.hidden) showSync(badge.dataset.state);
            if (packing && !loaded) heading.textContent = 'Packing checklist · Tap to retry';
            status.textContent = change ? 'Return status could not be confirmed. Refresh the checklist before trying again.' : 'Could not load the return checklist. Try refreshing.';
        } finally {
            busy = false;
            refresh.disabled = false;
        }
    }
    details.ontoggle = () => { if (details.open && (!packing || !loaded)) void sync(); };
    refresh.onclick = () => void sync();
    if (packing) {
        heading.textContent = 'Checking items to pack…';
        void sync();
    }
}

function setCareMediaBadge(badge,state) {
    badge.hidden = !['pending','review'].includes(state);
    badge.dataset.state = state || '';
    badge.textContent = state === 'pending' ? 'Saved to Sheets · Sync pending' : state === 'review' ? 'Needs review' : '';
}

const todayPacking = new Map();
function packingSummary(items, photos) {
    if (!items.length) {
        if (!Array.isArray(photos)) return 'View belongings';
        if (!photos.length) return 'No belongings recorded';
        return 'View ' + photos.length + (photos.length === 1 ? ' photo' : ' photos');
    }
    const left = items.filter(item => !item.returned);
    if (!left.length) return 'All belongings returned';
    const names = left.slice(0,2).map(item => {
        const description = String(item.description || '').trim();
        return description && description.length <= 38 ? description : item.label;
    });
    return left.length + (left.length === 1 ? ' item left' : ' items left') + ' · ' + names.join(', ') + (left.length > 2 ? '…' : '');
}
function verifiedPackingRecord(record, id) {
    return record?.result === 'success' && !record.queued && record.stayKey === id.stayKey && Array.isArray(record.items) &&
        String(record.stayId).toLowerCase() === id.stayId.toLowerCase() && String(record.dogId).toLowerCase() === id.dogId.toLowerCase();
}
function packingKey(id) { return JSON.stringify([id.stayId,id.dogId,id.stayKey]); }
function rememberTodayPacking(id, text) {
    const key = packingKey(id);
    todayPacking.set(key,{text,at:Date.now()});
    document.querySelectorAll('#v10TodayAgenda [data-packing-key]').forEach(button => {
        if (button.dataset.packingKey === key) {
            button.textContent = text;
            button.setAttribute('aria-label','View belongings for '+button.dataset.packingName+' · '+text);
        }
    });
}
function hydrateTodayPacking(agenda) {
    if (typeof window.queryAppsScript !== 'function') return;
    for (const button of agenda.querySelectorAll('[data-today-view-photos]')) {
        const row = button.closest('.v10-agenda-row');
        const link = row.querySelector('a[data-today-stay-id]');
        const id = {stayId:link?.dataset.todayStayId,dogId:link?.dataset.todayDogId,stayKey:row.dataset.todayPhotoStayKey};
        if (!id.stayId || !id.dogId || !id.stayKey) continue;
        const key = packingKey(id), cached = todayPacking.get(key);
        button.dataset.packingKey = key;
        button.dataset.packingName = link.querySelector('strong')?.textContent || 'guest';
        if (cached?.text) {
            button.textContent = cached.text;
            button.setAttribute('aria-label','View belongings for '+button.dataset.packingName+' · '+cached.text);
        }
        if (cached && Date.now()-cached.at < 60000) continue;
        const loading = {at:Date.now(),text:cached?.text || ''};
        todayPacking.set(key,loading);
        window.queryAppsScript({action:'get_belongings_returns',...id,background:true},{maxAttempts:1}).then(record => {
            if (todayPacking.get(key) === loading && verifiedPackingRecord(record,id)) rememberTodayPacking(id,packingSummary(record.items,record.photos));
        }).catch(() => {});
    }
}

async function openTodayActionPhotos(button) {
    const stay = button.closest('.v10-agenda-row')?.querySelector('a[data-today-stay-id]');
    if (!stay) return;
    const title = stay.querySelector('strong')?.textContent || 'Guest';
    const identity = { dataset: {
        directoryStayId: stay.dataset.todayStayId,
        directoryDogId: stay.dataset.todayDogId,
        directoryStayKey: button.closest('.v10-agenda-row').dataset.todayPhotoStayKey
    } };
    const dialog = document.createElement('dialog');
    dialog.className = 'today-photos-dialog';
    dialog.setAttribute('aria-label', title + ' belongings');
    dialog.innerHTML = '<form method="dialog"><h2></h2><button type="submit" autofocus>Close</button></form><div data-today-belongings-content>Loading belongings…</div><div class="today-belongings-upload"><button type="button" data-today-add-photo disabled>Add belongings photo</button><input type="file" accept="image/*" hidden><p role="status"></p></div>';
    dialog.querySelector('h2').textContent = title + ' belongings';
    const content = dialog.querySelector('[data-today-belongings-content]');
    const uploadButton = dialog.querySelector('[data-today-add-photo]');
    const fileInput = dialog.querySelector('input[type="file"]');
    const uploadStatus = dialog.querySelector('[role="status"]');
    const uploadKey = identity.dataset.directoryStayId;
    let photos = [];
    const renderPhotos = () => {
        content.querySelector('[data-belongings-photo-list]')?.remove();
        const list = document.createElement('div');
        list.dataset.belongingsPhotoList = '';
        for (const photo of photos) {
            const source = v110PhotoUrl(photo);
            if (!/^https:\/\//i.test(source)) continue;
            const image = document.createElement('img');
            image.src = source;
            image.alt = photo.label || 'Belongings photo';
            image.loading = 'lazy';
            list.append(image);
        }
        if (!list.childElementCount) list.textContent = 'No belongings photos saved for this stay.';
        content.append(list);
    };
    const updateUploadButton = () => {
        const pending = todayBelongingsUploads.get(uploadKey);
        uploadButton.disabled = !!pending?.busy;
        dialog.querySelector('button[type=submit]').disabled = !!pending?.busy;
        uploadButton.textContent = pending ? 'Check upload status' : 'Add belongings photo';
    };
    const savePhoto = async file => {
        let pending = todayBelongingsUploads.get(uploadKey);
        if (pending?.busy || (!pending && !file)) return;
        if (!pending) {
            pending = { token: '', busy: true };
            todayBelongingsUploads.set(uploadKey, pending);
        }
        pending.busy = true;
        updateUploadButton();
        uploadStatus.textContent = file ? 'Uploading photo…' : 'Checking upload status…';
        try {
            if (!pending.token) {
                const events = globalCalendar?.getEvents?.() || (typeof v110LatestCalendarEvents !== 'undefined' ? v110LatestCalendarEvents : []);
                const matches = events.filter(event => todayQueueIdentity(event) === stay.dataset.todayIdentity);
                const current = matches[0];
                const props = current?.extendedProps;
                if (matches.length !== 1 || props?.stayId !== uploadKey ||
                    props.dogId !== identity.dataset.directoryDogId ||
                    v110StayKeyForEvent(current) !== identity.dataset.directoryStayKey) {
                    throw new Error('This stay changed. Reopen its belongings before adding a photo.');
                }
                const photoData = await compressBelongingsPhoto(file);
                const token = makeBelongingsPhotoUploadToken();
                await queryAppsScript({ action: 'begin_belongings_photo_upload', uploadToken: token });
                await submitBelongingsPhotoViaForm({
                    action: 'upload_belongings_photo_only',
                    uploadToken: token,
                    stayId: uploadKey,
                    dogId: props.dogId,
                    stayKey: identity.dataset.directoryStayKey,
                    dogName: title,
                    startDate: v10EventRawDates(current).start,
                    endDate: v10EventRawDates(current).end,
                    photoLabel: 'Belongings photo',
                    photoData
                });
                pending.token = token;
            }
            const result = await waitForBelongingsPhotoUploadStatus(pending.token);
            todayBelongingsUploads.delete(uploadKey);
            window.WAFFLE_CARE_BELONGINGS_READS.invalidate(identity);
            if (result.photo) {
                photos = [...photos.filter(photo => !result.photo.id || photo.id !== result.photo.id), result.photo];
            } else {
                const refreshed = await window.WAFFLE_CARE_BELONGINGS_READS.read(identity, { force: true });
                photos = refreshed?.data?.record?.photos || photos;
            }
            renderPhotos();
            uploadStatus.textContent = 'Photo saved.';
        } catch (error) {
            let failed = !pending.token;
            if (pending.token) {
                const status = await queryAppsScript({ action: 'get_belongings_photo_upload_status', uploadToken: pending.token }, { maxAttempts: 1, timeoutMs: 6000, dedupe: false }).catch(() => null);
                failed = status?.uploadStatus?.state === 'error';
            }
            if (failed) todayBelongingsUploads.delete(uploadKey);
            uploadStatus.textContent = failed ? error.message : 'Upload confirmation is pending. Check its status before trying another photo.';
        } finally {
            pending.busy = false;
            fileInput.value = '';
            updateUploadButton();
        }
    };
    dialog.addEventListener('cancel', event => {
        if (todayBelongingsUploads.get(uploadKey)?.busy) event.preventDefault();
    });
    uploadButton.addEventListener('click', () => {
        if (todayBelongingsUploads.has(uploadKey)) void savePhoto();
        else fileInput.click();
    });
    fileInput.addEventListener('change', () => void savePhoto(fileInput.files[0]));
    dialog.addEventListener('close', () => {
        dialog.remove();
        if (button.isConnected) button.focus();
    }, { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
    const returns = document.createElement('div');
    content.after(returns);
    mountBelongingsReturns(returns, {stayId:identity.dataset.directoryStayId, dogId:identity.dataset.directoryDogId, stayKey:identity.dataset.directoryStayKey}, false, true);
    returns.querySelector('details').open = true;
    try {
        const response = await window.WAFFLE_CARE_BELONGINGS_READS.read(identity);
        if (!dialog.open) return;
        const record = response?.data?.record;
        if (!record) throw new Error('Photos could not be verified.');
        const items = BELONGINGS_ITEMS.filter(item =>
            record.items?.[item.key]?.present || String(record.items?.[item.key]?.description || '').trim()
        );
        content.removeAttribute('role');
        content.innerHTML = '<h3>Items</h3><p>No checklist items marked.</p><h3>Belongings photos</h3>';
        if (items.length) {
            const list = document.createElement('ul');
            for (const item of items) {
                const saved = record.items[item.key];
                const row = document.createElement('li');
                row.textContent = item.label + (saved.present ? '' : ' (not marked present)') +
                    (saved.description ? ' · ' + saved.description : '');
                list.append(row);
            }
            content.querySelector('p').replaceWith(list);
        }
        photos = Array.isArray(record.photos) ? record.photos : [];
        renderPhotos();
        updateUploadButton();
    } catch (_) {
        if (dialog.open) content.textContent = 'Belongings could not be loaded. Close this window and try again.';
    }
}

function todayCompletedMeetGreets() {
    try {
        const saved = JSON.parse(localStorage.getItem('waffle:meet-greets-done') || '{}');
        return saved?.date === getLocalTodayDateString() && Array.isArray(saved.identities) ? saved.identities : [];
    } catch (_) { return []; }
}

async function markTodayMeetGreetDone(button) {
    const identity = button.dataset.todayMeetDone;
    const events = globalCalendar?.getEvents?.() || [];
    const matches = events.filter(event => event.extendedProps?.isMeetGreet === true &&
        v10EventRawDates(event).start === getLocalTodayDateString() && todayQueueIdentity(event) === identity);
    const feedback = document.getElementById('v10TodayActionFeedback');
    if (!identity || matches.length !== 1) {
        if (feedback) feedback.textContent = 'This Meet & Greet could not be found. Refresh Today and try again.';
        return;
    }
    const status = todayPostgres.meetDone;
    if (!status || (status.mode !== 'local' && status.day !== getLocalTodayDateString())) {
        if (feedback) feedback.textContent = 'Checking today’s appointments. Try again shortly.';
        todayPostgres.nextRead = 0;
        readTodayPostgres(true);
        return;
    }
    if (status.mode === 'local') {
        try {
            localStorage.setItem('waffle:meet-greets-done', JSON.stringify({
                date: getLocalTodayDateString(), identities: [...new Set([...todayCompletedMeetGreets(), identity])]
            }));
        } catch (_) {
            if (feedback) feedback.textContent = 'Could not save the acknowledgement in this browser.';
            return;
        }
    } else {
        const event = matches[0], props = event.extendedProps, key = todayMeetDoneKey(event);
        if (button.disabled || status.keys.includes(key)) return;
        const id = pendingMeetDone.get(key) || v108MutationId();
        pendingMeetDone.set(key,id);
        button.disabled = true;
        try {
            const result = await sendPayloadToAppsScript({
                action:'mark_meet_greet_done', clientMutationId:id, stayId:props.stayId || '',
                originalDogName:props.dogName, originalStartDate:status.day, originalNotes:props.notes || ''
            });
            if (result?.completed !== true || result.key !== key || result.clientMutationId !== id || result.date !== status.day) {
                throw new Error('The completion could not be confirmed. Refresh Today and retry.');
            }
            pendingMeetDone.delete(key);
            const latest = todayPostgres.meetDone;
            if (latest?.day === status.day && !latest.keys.includes(key)) latest.keys.push(key);
            todayPostgres.nextRead = 0;
        } catch (error) {
            if (feedback) feedback.textContent = error.message || 'Could not confirm the acknowledgement. Try again.';
            return;
        } finally {
            button.disabled = false;
        }
    }
    const name = button.closest('.v10-agenda-row').querySelector('strong')?.textContent || 'Guest';
    const receipt = confirmTodayAction(identity,'meet',name+' · Meet & Greet done',Date.now(),todayActionPosition(button));
    const hadFocus = document.activeElement === button;
    renderV10OperationsHome(events);
    if (hadFocus) receipt.focus({preventScroll:true});
}

function wireTodayQueueActions() {
    if (window.todayQueueActionsWired) return;
    window.todayQueueActionsWired = true;
    document.addEventListener('click', event => {
        const doneButton = event.target.closest('[data-today-meet-done]');
        if (doneButton) {
            markTodayMeetGreetDone(doneButton);
            return;
        }
        const photosButton = event.target.closest('[data-today-view-photos]');
        if (photosButton) {
            void openTodayActionPhotos(photosButton);
            return;
        }
        const actionButton = event.target.closest('[data-today-action]');
        if (actionButton) {
            event.preventDefault();
            if (actionButton.dataset.todayAction === 'checkout') openTodayDepartureReview(actionButton);
            else void runTodayQueueStayAction(actionButton);
            return;
        }
        const button = event.target.closest('[data-today-open-meet]');
        if (!button) return;
        event.preventDefault();
        const identity = button.dataset.todayOpenMeet || '';
        const matches = (globalCalendar?.getEvents?.() || []).filter(item =>
            item.extendedProps?.isMeetGreet === true && todayQueueIdentity(item) === identity);
        const current = matches.length === 1 ? matches[0] : null;
        const handler = globalCalendar?.getOption?.('eventClick');
        if (!current || typeof handler !== 'function') { window.location.href = 'index.html?view=calendar'; return; }
        handler({ event: current, jsEvent: event, el: button, view: globalCalendar.view });
    });
}

function currentTodayDeparture(button) {
    const events = globalCalendar?.getEvents?.() || (typeof v110LatestCalendarEvents !== 'undefined' ? v110LatestCalendarEvents : []);
    const { todayIdentity, todayStayId, todayDogId, todayStayKey } = button.dataset;
    const matches = events.filter(item => todayQueueIdentity(item) === todayIdentity);
    if (matches.length !== 1) return null;
    const event = matches[0], props = event.extendedProps || {}, dates = v10EventRawDates(event);
    if (!todayStayId || !todayDogId || !todayStayKey || props.stayId !== todayStayId || props.dogId !== todayDogId ||
        v110StayKeyForEvent(event) !== todayStayKey || dates.start > getLocalTodayDateString() || dates.end !== getLocalTodayDateString() ||
        props.isPotential === true || props.isMeetGreet === true ||
        !['boarding', 'confirmed boarding'].includes(String(props.bookingType || '').trim().toLowerCase())) return null;
    return {
        stayId: todayStayId, dogId: todayDogId, stayKey: todayStayKey,
        dogName: String(props.dogName || event.title || '').trim(),
        dogNumber: props.dogNumber, ownerName: props.ownerName || props.owner, phone: props.phone,
        startDate: dates.start, endDate: dates.end, handoverNote: props.notes
    };
}

function openTodayDepartureReview(button) {
    if (button.disabled) return;
    const payload = currentTodayDeparture(button);
    const open = window.WAFFLE_EARLY_CHECKOUT_V11217?.openTodayDeparture;
    if (!payload || typeof open !== 'function') {
        const feedback = button.closest('.v10-agenda-row')?.querySelector('[data-today-action-status]');
        if (feedback) {
            feedback.textContent = 'Departure review is unavailable for this stay. Refresh Today or open the pet profile.';
            feedback.hidden = false;
        }
        return;
    }
    const isCurrent = () => {
        const current = currentTodayDeparture(button);
        return !!current && current.stayId === payload.stayId && current.dogId === payload.dogId &&
            current.stayKey === payload.stayKey && current.startDate === payload.startDate && current.endDate === payload.endDate;
    };
    open(button, payload, isCurrent, (note, progress) => {
        if (!isCurrent()) return { message:'This stay changed. Refresh Today before checking out.', retryable:false };
        const activeButton = button.isConnected ? button : [...document.querySelectorAll('[data-today-action="checkout"]')].find(candidate =>
            ['todayIdentity', 'todayStayId', 'todayDogId', 'todayStayKey'].every(key => candidate.dataset[key] === button.dataset[key]));
        if (!activeButton) return { message:'This departure is no longer listed in Today. Refresh before trying again.', retryable:true };
        return runTodayQueueStayAction(activeButton, {note, progress});
    });
}

async function runTodayQueueStayAction(button, departure = null) {
    if (!button || button.disabled) return;
    const action = String(button.dataset.todayAction || '');
    const status = action === 'checkin' ? 'checked_in' : action === 'checkout' ? 'checked_out' : '';
    const identity = String(button.dataset.todayIdentity || '');
    if (!status || !identity || (status === 'checked_out' && !departure)) return;
    const lockKey = String(button.dataset.todayStayId || identity).toLowerCase();
    window.todayQueueActionLocks ||= new Set();
    const actionLocks = typeof v110ActiveOperationalActions !== 'undefined' ? v110ActiveOperationalActions : window.todayQueueActionLocks;
    if (actionLocks.has(lockKey)) return;
    actionLocks.add(lockKey);
    const originalText = button.textContent;
    const position = todayActionPosition(button);
    const hadFocus = document.activeElement === button;
    button.disabled = true;
    button.textContent = 'Checking status…';
    let feedback = button.closest('.v10-agenda-row')?.querySelector('[data-today-action-status]');
    const showFailure = message => {
        if (!feedback?.isConnected) {
            const liveButton = Array.from(document.querySelectorAll('[data-today-action]')).find(item => item.dataset.todayIdentity === identity);
            feedback = liveButton?.closest('.v10-agenda-row')?.querySelector('[data-today-action-status]') || document.getElementById('v10TodayActionFeedback');
        }
        if (feedback) {
            feedback.textContent = message;
            feedback.hidden = false;
        }
    };
    try {
        const liveEvents = globalCalendar?.getEvents?.() || (typeof v110LatestCalendarEvents !== 'undefined' ? v110LatestCalendarEvents : []);
        const matches = liveEvents.filter(item => todayQueueIdentity(item) === identity);
        if (matches.length !== 1) throw new Error('This stay is no longer uniquely available. Refresh Today and review the booking before trying again.');
        let current = matches[0];
        let props = current.extendedProps || {};
        let dates = v10EventRawDates(current);
        const bookingType = String(props.bookingType || '').trim().toLowerCase();
        const confirmed = bookingType === 'boarding' || bookingType === 'confirmed boarding';
        const expectedStayId = String(button.dataset.todayStayId || '');
        const expectedDogId = String(button.dataset.todayDogId || '');
        const expectedStayKey = String(button.dataset.todayStayKey || '');
        if (!confirmed || !expectedStayId || !expectedDogId ||
            String(props.stayId || '') !== expectedStayId || String(props.dogId || '') !== expectedDogId ||
            v110StayKeyForEvent(current) !== expectedStayKey || dates.start > getLocalTodayDateString() || dates.end < getLocalTodayDateString() ||
            props.isPotential === true || props.isMeetGreet === true) {
            throw new Error('This confirmed stay changed or is not eligible for a Today action. Refresh Today and review the booking.');
        }
        if (typeof queryAppsScript !== 'function' || typeof v110IndexOperations !== 'function') throw new Error('The current stay status could not be refreshed. Nothing was saved.');
        const operationsRead = await queryAppsScript({ action: 'get_stay_operations' }, { maxAttempts: 1, timeoutMs: 20000, dedupe: false });
        if (operationsRead?.result !== 'success' || !Array.isArray(operationsRead.records)) throw new Error('The current stay status could not be confirmed. Nothing was saved.');
        const latestEvents = globalCalendar?.getEvents?.() || (typeof v110LatestCalendarEvents !== 'undefined' ? v110LatestCalendarEvents : []);
        const latestMatches = latestEvents.filter(item => todayQueueIdentity(item) === identity);
        if (latestMatches.length !== 1) throw new Error('This stay changed while its status was loading. Nothing was saved; refresh Today and review the booking.');
        current = latestMatches[0];
        props = current.extendedProps || {};
        dates = v10EventRawDates(current);
        const latestBookingType = String(props.bookingType || '').trim().toLowerCase();
        if (String(props.stayId || '') !== expectedStayId || String(props.dogId || '') !== expectedDogId ||
            v110StayKeyForEvent(current) !== expectedStayKey || dates.start > getLocalTodayDateString() || dates.end < getLocalTodayDateString() ||
            !['boarding', 'confirmed boarding'].includes(latestBookingType) || props.isPotential === true || props.isMeetGreet === true ||
            (status === 'checked_in' ? dates.start !== getLocalTodayDateString() : dates.end !== getLocalTodayDateString())) {
            throw new Error('This stay changed while its status was loading. Nothing was saved; refresh Today and review the booking.');
        }
        v110IndexOperations(operationsRead.records, { authoritative: true });
        const operation = typeof v110OperationForStay === 'function' ? v110OperationForStay(current) : null;
        const operationStatus = String(operation?.status || '').toLowerCase();
        const actionStillAvailable = status === 'checked_in'
            ? dates.start === getLocalTodayDateString() && !['checked_in', 'checked_out'].includes(operationStatus)
            : dates.end === getLocalTodayDateString() && operationStatus !== 'checked_out';
        if (!actionStillAvailable) {
            if (operationStatus === status && operation?.stayId && String(operation.stayId).toLowerCase() === expectedStayId.toLowerCase() && !operation.identityConflict) {
                actionLocks.delete(lockKey);
                const label = status === 'checked_in' ? 'checked in' : 'checked out';
                const stamp = status === 'checked_in' ? operation.checkedInAt : operation.checkedOutAt;
                const receipt = confirmTodayAction(identity,action,String(props.dogName || current.title || 'Guest')+' already '+label,stamp,position);
                renderV10OperationsHome(latestEvents);
                return {ok:true, focus:() => receipt.focus({preventScroll:true})};
            }
            throw new Error('This stay has already changed state or no longer matches today. Refresh Today before continuing.');
        }
        const payload = {
            stayId: expectedStayId,
            stayKey: expectedStayKey,
            dogId: expectedDogId,
            dogName: String(props.dogName || current.title || '').trim(),
            breed: String(props.breed || ''),
            startDate: dates.start,
            endDate: dates.end,
            ownerName: String(props.ownerName || props.owner || ''),
            phone: String(props.phone || '')
        };
        if (departure?.note) payload.note = departure.note;
        if (typeof v110SaveOperationalStatus !== 'function') throw new Error('Stay operations are unavailable. Open Care and review this stay before trying again.');
        button.textContent = status === 'checked_in' ? 'Checking in…' : 'Checking out…';
        if (feedback) { feedback.hidden = true; feedback.textContent = ''; }
        const response = await v110SaveOperationalStatus(payload, status, current, () => {
            button.textContent = 'Confirming…';
            departure?.progress?.();
        });
        if (response?.queued) throw new Error('Stay operations cannot be queued offline. Nothing was saved.');
        actionLocks.delete(lockKey);
        const refreshedEvents = globalCalendar?.getEvents?.() || (typeof v110LatestCalendarEvents !== 'undefined' ? v110LatestCalendarEvents : []) || liveEvents;
        const record = response?.record;
        const stamp = status === 'checked_in' ? record?.checkedInAt : record?.checkedOutAt;
        const message = payload.dogName + (status === 'checked_in' ? ' checked in' : ' checked out');
        const returnFocus = hadFocus && (document.activeElement === document.body || document.activeElement === button);
        const receipt = confirmTodayAction(identity,action,message,stamp || Date.now(),position);
        try { renderV10OperationsHome(refreshedEvents.slice ? refreshedEvents.slice() : refreshedEvents); }
        catch (renderError) { console.warn('Today queue refresh after a confirmed stay action failed:', renderError); }
        if (returnFocus) receipt.focus({preventScroll:true});
        return {ok:true, focus:() => receipt.focus({preventScroll:true})};
    } catch (error) {
        const message = String(error?.message || error || 'Unknown error');
        const failure = `${action === 'checkin' ? 'Check-in' : 'Check-out'} could not be confirmed. ${message}`;
        showFailure(failure);
        if (button.isConnected) {
            button.disabled = false;
            button.textContent = originalText;
        }
        return {message:failure, retryable:typeof v110ErrorCanRetry === 'function' && v110ErrorCanRetry(error)};
    } finally {
        actionLocks.delete(lockKey);
        const activeButton = button.isConnected ? button : Array.from(document.querySelectorAll('[data-today-action]')).find(item => item.dataset.todayIdentity === identity);
        if (activeButton?.isConnected && activeButton.disabled) {
            activeButton.disabled = false;
            activeButton.removeAttribute('aria-busy');
            activeButton.textContent = activeButton.dataset.todayAction === 'checkin' ? 'Check-in' : 'Check-out';
        }
    }
}


function hydrateTodayGuestPhotos(host) {
    const portraits = [...host.querySelectorAll('[data-today-photo-stay-key] .wh-home-portrait')];
    if (typeof queryAppsScriptSWR !== 'function') return;
    const stayKeyFor = portrait => portrait.closest('[data-today-photo-stay-key]').dataset.todayPhotoStayKey;
    const stayKeys = [...new Set(portraits.map(stayKeyFor).filter(Boolean))].sort();
    const photoUrl = photo => v10HomeThumbnailUrl(photo?.previewUrl || photo?.url || photo?.driveUrl || '');
    const applyPhoto = (portrait, url) => {
        if (!portrait.isConnected) return;
        const previous = portrait.querySelector('img');
        if (previous?.src === url) return;
        previous?.remove();
        if (!url) return;
        const image = document.createElement('img');
        image.alt = '';
        image.decoding = 'async';
        image.addEventListener('error', () => image.remove(), { once: true });
        image.src = url;
        portrait.append(image);
    };
    const applyMasterPortrait = (portrait, dogId) => {
        if (!dogId || !v110ValidStayId(dogId)) return;
        const apply = response => {
            const record = response?.record;
            if (record?.dogId?.toLowerCase() !== dogId.toLowerCase()) return;
            const url = photoUrl(record.primaryPhoto || record.photoGallery?.at(-1));
            if (!url) return;
            portrait.classList.add('wh-home-portrait');
            applyPhoto(portrait, url);
        };
        void queryAppsScriptSWR({action:'get_dog_master_profile', dogId, background:true}, {
            cacheKey:'today:dog-photo:' + dogId.toLowerCase(), maxAttempts:1, timeoutMs:12000, onCached:apply
        }).then(({data}) => apply(data)).catch(() => {});
    };
    host.querySelectorAll('[data-today-meet-dog-id]').forEach(row => {
        const portrait = row.querySelector('.v10-agenda-icon');
        if (portrait) applyMasterPortrait(portrait, row.dataset.todayMeetDogId);
    });
    if (!stayKeys.length) return;
    const applyPhotos = data => {
        if (!Array.isArray(data?.records)) return;
        const records = new Map(data.records.map(record => [record.stayKey, record]));
        for (const portrait of portraits) {
            if (!portrait.isConnected) continue;
            const {todayDogId, todayStayId} = portrait.closest('[data-today-identity]').dataset;
            const record = records.get(stayKeyFor(portrait));
            if ((record?.dogId && record.dogId.toLowerCase() !== todayDogId.toLowerCase()) ||
                (record?.stayId && record.stayId.toLowerCase() !== todayStayId.toLowerCase())) continue;
            const url = photoUrl(record?.dogPhoto || record?.dogPhotoGallery?.at(-1));
            applyPhoto(portrait, url);
        }
    };
    queryAppsScriptSWR({ action: 'get_belongings', stayKeys, background:true }, {
        cacheKey: 'today:guest-photos:' + JSON.stringify(stayKeys),
        maxAttempts: 1, timeoutMs: 12000, onCached: applyPhotos
    }).then(({data}) => applyPhotos(data)).catch(() => { /* Keep cached portraits if the stay read fails. */ }).then(() => {
        for (const portrait of portraits) {
            if (!portrait.isConnected || portrait.querySelector('img')) continue;
            const arrival = portrait.closest('.type-arrival');
            const dogId = arrival?.dataset.todayDogId;
            // Returning guests may have a profile photo at dog level only.
            applyMasterPortrait(portrait, dogId);
        }
    });
}

function updatePalzTodayActionsAlert() {
    const todayStatus = document.getElementById('v10TodayStatus');
    if (!todayStatus) return;
    const extra = [...document.querySelectorAll('[data-palz-today-work]')].reduce((total, section) => total + Number(section.dataset.palzTodayWork || 0), 0);
    const count = Number(todayStatus.dataset.queueCount || 0) + extra;
    todayStatus.setAttribute('aria-label', `${count} action${count === 1 ? '' : 's'} today`);
    todayStatus.hidden = count === 0;
    todayStatus.dataset.mode = count ? 'active' : 'clear';
    todayStatus.closest('.v10-agenda-card')?.toggleAttribute('data-extra-today-work', extra > 0 || !!document.querySelector('[data-palz-care-unavailable]'));
}

const todayRowSignatures = new WeakMap();
const todayNextMarkup = new WeakMap();
const todayRowOrder = new WeakMap();
const todayDetailPaint = new WeakMap();

function scheduleTodaySecondaryDetails(host) {
    let state = todayDetailPaint.get(host);
    if (!state) {
        state = { pending:false, lastPhotosAt:0, photoRows:[] };
        todayDetailPaint.set(host, state);
    }
    if (state.pending) return;
    state.pending = true;
    // Defer optional reads until the action list has had a chance to paint.
    const hydrate = () => {
        state.pending = false;
        if (!host.isConnected) return;
        const rows = [...host.querySelectorAll('.v10-agenda-row')];
        const previous = new Set(state.photoRows);
        if (rows.some(row => !previous.has(row)) || Date.now() - state.lastPhotosAt >= 60000) {
            state.lastPhotosAt = Date.now();
            hydrateTodayGuestPhotos(host);
        }
        state.photoRows = rows;
        hydrateTodayPacking(host);
    };
    if (document.visibilityState === 'hidden') setTimeout(hydrate, 0);
    else requestAnimationFrame(() => setTimeout(hydrate, 0));
}

function renderTodayAgendaRow(item) {
    const title = escapeDashboardHtml(item.title);
    const meta = escapeDashboardHtml(item.meta);
    const identity = escapeDashboardHtml(item.identity);
    if (item.isMeet) return `
        <div class="v10-agenda-row"><div class="v10-agenda-row-main">
            <button type="button" class="v10-agenda-item type-meet" data-today-open-meet="${identity}" aria-label="Open ${title} Meet &amp; Greet in calendar">
                <span class="v10-agenda-icon" aria-hidden="true">🤝</span>
                <span class="v10-agenda-copy"><strong>${title}</strong><span>${meta}</span></span>
                <span class="v10-agenda-action">Open event <span aria-hidden="true">↗</span></span>
            </button>
            <button type="button" class="v10-agenda-operation" data-today-meet-done="${identity}" aria-label="Mark ${title} Meet &amp; Greet done">Done</button>
        </div></div>`;

    const stayId = escapeDashboardHtml(item.stayId);
    const dogId = escapeDashboardHtml(item.dogId);
    const stayKey = escapeDashboardHtml(item.stayKey);
    const operation = item.action ? `<button type="button" class="v10-agenda-operation"
        data-today-action="${item.action}" data-today-identity="${identity}" data-today-stay-id="${stayId}" data-today-dog-id="${dogId}"
        data-today-stay-key="${stayKey}" aria-label="${item.actionLabel} ${title}"${item.actionPending ? ' disabled aria-busy="true"' : ''}>${item.actionLabel}</button>` : '';
    const actions = item.action === 'checkout' ? `<div class="v10-agenda-checkout-controls">
        ${operation}<button type="button" data-today-view-photos aria-haspopup="dialog" aria-label="View belongings for ${title}">View belongings</button>
    </div>` : operation;
    return `<div class="v10-agenda-row" data-today-photo-stay-key="${stayKey}">
        <div class="v10-agenda-row-main">
            <a class="v10-agenda-item type-${escapeDashboardHtml(item.type)}" data-today-identity="${identity}" data-today-stay-id="${stayId}"
                data-today-dog-id="${dogId}" href="${escapeDashboardHtml(item.href)}" aria-label="Open ${title} care profile, ${meta}">
                <span class="v10-agenda-icon wh-home-portrait" data-pet-species="${item.species === 'cat' ? 'cat' : 'dog'}" aria-hidden="true"></span>
                <span class="v10-agenda-copy"><strong>${title}</strong><span data-today-meta data-today-base-label="${meta}"${item.sameDayCare ? ' data-today-same-day-care' : ''}>${meta}</span></span>
                <span class="v10-agenda-action" aria-hidden="true">↗</span>
            </a>
            ${actions}
        </div>
        ${item.action ? '<span class="v10-agenda-action-status" data-today-action-status role="status" hidden></span>' : ''}
    </div>`;
}

function patchTodayAgenda(agendaHost, queue) {
    agendaHost.querySelector(':scope > .v101-skeleton-stack')?.remove();
    let actionFeedback = agendaHost.querySelector('#v10TodayActionFeedback');
    if (!actionFeedback) {
        actionFeedback = document.createElement('span');
        actionFeedback.id = 'v10TodayActionFeedback';
        actionFeedback.className = 'v10-agenda-action-feedback';
        actionFeedback.setAttribute('role', 'status');
        actionFeedback.setAttribute('aria-live', 'polite');
        agendaHost.appendChild(actionFeedback);
    }

    const stale = new Map([...agendaHost.querySelectorAll('.v10-agenda-row')].map(row => [row.dataset.todayRow, row]));
    const template = document.createElement('template');
    for (const [index, item] of queue.entries()) {
        const previous = stale.get(item.identity);
        stale.delete(item.identity);
        const signature = JSON.stringify(item.isMeet
            ? [item.title, item.meta]
            : [item.title, item.meta, item.type, item.species, item.href, item.sameDayCare,
                item.stayKey, item.stayId, item.dogId, item.action, item.actionLabel, item.actionPending]);
        let row = previous;
        if (!previous || todayRowSignatures.get(previous) !== signature) {
            template.innerHTML = renderTodayAgendaRow(item);
            row = template.content.firstElementChild;
            row.dataset.todayRow = item.identity;
            todayRowSignatures.set(row, signature);
            if (previous) previous.replaceWith(row);
            else agendaHost.insertBefore(row, actionFeedback);
        }
        todayRowOrder.set(row, index);
        if (item.household) todayHouseholdRows.set(row, {key:item.household, owner:item.owner});
        else todayHouseholdRows.delete(row);
        if (item.isMeet) {
            const dogId = item.dogId && v110ValidStayId(item.dogId) ? item.dogId : '';
            if (row.dataset.handoverTime !== item.meetTime) row.dataset.handoverTime = item.meetTime;
            if (row.dataset.handoverKnown !== 'true') row.dataset.handoverKnown = 'true';
            if (dogId && row.dataset.todayMeetDogId !== dogId) row.dataset.todayMeetDogId = dogId;
            else if (!dogId && row.dataset.todayMeetDogId) delete row.dataset.todayMeetDogId;
        }
    }
    for (const row of stale.values()) row.remove();
    const empty = agendaHost.querySelector('.v10-all-clear');
    if (queue.length) empty?.remove();
    else {
        agendaHost.querySelectorAll('[data-today-household-card], [data-today-unconfirmed-heading]').forEach(node => node.remove());
        if (!empty) actionFeedback.insertAdjacentHTML('beforebegin',
            '<div class="v10-empty v10-all-clear" role="status"><span aria-hidden="true">✓</span><div><strong>You’re all caught up</strong><small>There are no scheduled actions for today.</small></div></div>');
    }
}

function renderV10OperationsHome(events) {
    if (WAFFLE_PAGE !== 'calendar') {
        return;
    }

    events =
        Array.isArray(events)
            ? events
            : [];

    const uniqueEvents = new Map();
    events.forEach(event => {
        const identity = todayQueueIdentity(event);
        if (!uniqueEvents.has(identity)) uniqueEvents.set(identity, event);
    });
    events = Array.from(uniqueEvents.values());

    const today =
        getLocalTodayDateString();

    const dateLabel =
        document.getElementById(
            'v10TodayDateLabel'
        );

    if (dateLabel) {
        const dateText =
            new Date(
                today +
                'T12:00:00'
            ).toLocaleDateString(
                'en-AU',
                {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric'
                }
            );
        if (dateLabel.textContent !== dateText) dateLabel.textContent = dateText;
    }

    let atHome = 0;
    let arrivals = 0;
    let departures = 0;
    let meets = 0;

    const agenda = [];
    const nextUp = [];

    const nextSeven =
        new Date(
            today +
            'T12:00:00'
        );

    nextSeven.setDate(
        nextSeven.getDate() + 7
    );

    const nextSevenString =
        nextSeven.getFullYear() +
        '-' +
        String(nextSeven.getMonth() + 1).padStart(2, '0') +
        '-' +
        String(nextSeven.getDate()).padStart(2, '0');

    events.forEach(event => {
        const props =
            event?.extendedProps ||
            {};

        if (props.isPotential === true) {
            return;
        }

        const dates =
            v10EventRawDates(event);

        const dogName =
            String(
                props.dogName ||
                event?.title ||
                'Guest'
            )
                .replace(/^.*Meet & Greet:\s*/i, '')
                .replace(/^⏰\s*\d{1,2}:\d{2}\s*-\s*/i, '')
                .trim();

        if (props.isMeetGreet === true) {
            if (dates.start === today) {
                meets++;

                if (!isTodayMeetDone(event)) agenda.push(todayQueueItem(event, 'meet', dogName, ['Meet & Greet', !props.timeUnconfirmed && props.time].filter(Boolean).join(' · '), 300 + meetGreetTimeToMinutes(props.time || '')));
            }

            if (
                dates.start > today &&
                dates.start <= nextSevenString
            ) {
                nextUp.push({
                    date: dates.start,
                    icon: '🤝',
                    title: dogName,
                    meta:
                        props.time
                            ? `Meet & Greet · ${props.time}`
                            : 'Meet & Greet'
                });
            }

            return;
        }

        const bookingType =
            String(
                props.bookingType ||
                ''
            ).toLowerCase();

        if (bookingType === 'potential stay') {
            return;
        }

        if (
            dates.start <= today &&
            dates.end >= today
        ) {
            atHome++;
        }

        if (dates.start === today) {
            arrivals++;
            agenda.push(todayQueueItem(event, 'arrival', dogName, 'Arriving today', 100));
        }

        if (dates.end === today) {
            departures++;
            agenda.push(todayQueueItem(event, 'departure', dogName, 'Leaving today', 200));
        }

        if (
            dates.start > today &&
            dates.start <= nextSevenString
        ) {
            nextUp.push({
                date: dates.start,
                icon: '🏡',
                title: dogName,
                meta: 'Boarding arrival'
            });
        }
    });

    const values = {
        v10AtHomeCount: atHome,
        v10ArrivalCount: arrivals,
        v10DepartureCount: departures,
        v10MeetCount: meets
    };

    Object.entries(values)
        .forEach(([id, value]) => {
            const element =
                document.getElementById(id);

            if (element && element.textContent !== String(value)) element.textContent = String(value);
        });

    const uniqueAgenda = new Map();
    agenda.forEach(item => {
        if (!item) return;
        const existing = uniqueAgenda.get(item.identity);
        if (!existing) {
            uniqueAgenda.set(item.identity, item);
            return;
        }
        const details = new Set(existing.meta.split(' · ').concat(item.meta.split(' · ')));
        existing.meta = [...details].join(' · ');
    });
    const queue = Array.from(uniqueAgenda.values()).filter(item => {
        const receipt = todayActionReceipts.get(item.identity);
        return !receipt || receipt.date !== today || receipt.action !== (item.isMeet ? 'meet' : item.action);
    }).sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title) || a.identity.localeCompare(b.identity));

    const todayStatus =
        document.getElementById(
            'v10TodayStatus'
        );

    if (todayStatus && todayStatus.dataset.queueCount !== String(queue.length)) todayStatus.dataset.queueCount = String(queue.length);
    updatePalzTodayActionsAlert();

    const agendaHost =
        document.getElementById(
            'v10TodayAgenda'
        );

    if (agendaHost) {
        wireTodayQueueActions();
        const focusedReceipt = document.activeElement?.dataset.todayCompleted;
        patchTodayAgenda(agendaHost, queue);
        orderTodayHandovers(agendaHost);
        if (focusedReceipt) todayActionReceipts.get(focusedReceipt)?.node.focus({preventScroll:true});
        scheduleTodaySecondaryDetails(agendaHost);
    }

    const nextHost =
        document.getElementById(
            'v10NextUp'
        );

    if (nextHost) {
        nextUp.sort((a, b) =>
            a.date.localeCompare(b.date) ||
            a.title.localeCompare(b.title)
        );

        const markup =
            nextUp.length
                ? nextUp
                    .slice(0, 6)
                    .map(item => `
                        <div class="v10-next-item">
                            <span class="v10-next-date">${escapeDashboardHtml(v10FormatDateLabel(item.date))}</span>
                            <span class="v10-next-icon">${item.icon}</span>
                            <div>
                                <strong>${escapeDashboardHtml(item.title)}</strong>
                                <span>${escapeDashboardHtml(item.meta)}</span>
                            </div>
                        </div>
                    `)
                    .join('')
                : '<div class="v10-empty">Nothing scheduled in the next 7 days.</div>';
        if (todayNextMarkup.get(nextHost) !== markup) {
            todayNextMarkup.set(nextHost, markup);
            nextHost.innerHTML = markup;
        }
    }

    renderV10CapacityStrip();
    renderV10PotentialPipeline(events);
    // Shared UI consumes the completed data render, after Calendar has installed
    // its event source. This is not a second operational data renderer.
    queueMicrotask(() => window.dispatchEvent(new CustomEvent('waffle:operations-rendered')));
}


function renderV10CapacityStrip() {
    const host =
        document.getElementById(
            'v10CapacityStrip'
        );

    if (!host) return;

    const today =
        getLocalTodayDateString();

    const cells = [];

    for (let offset = 0; offset < 7; offset++) {
        const date =
            new Date(
                today +
                'T12:00:00'
            );

        date.setDate(
            date.getDate() + offset
        );

        const dateString =
            date.getFullYear() +
            '-' +
            String(date.getMonth() + 1).padStart(2, '0') +
            '-' +
            String(date.getDate()).padStart(2, '0');

        const count =
            Number(
                dailyCapacityCounts[
                    dateString
                ] ||
                0
            );

        const band =
            count >= 4
                ? 'red'
                : (
                    count === 3
                        ? 'amber'
                        : 'green'
                  );

        cells.push(`
            <div class="v10-capacity-day is-${band}">
                <span>${escapeDashboardHtml(
                    date.toLocaleDateString('en-AU',{weekday:'short'})
                )}</span>
                <strong>${count}</strong>
                <small>${date.getDate()}/${date.getMonth()+1}</small>
            </div>
        `);
    }

    host.innerHTML =
        cells.join('');
}


function v10PotentialKeyFromEvent(event) {
    const props =
        event?.extendedProps ||
        {};

    const dates =
        v10EventRawDates(event);

    return makePotentialKey(
        props.dogName ||
        event?.title ||
        '',
        dates.start,
        dates.end
    );
}


function v10HomeThumbnailUrl(value) {
    try {
        const url = new URL(String(value || ''), location.href);
        if (!value || !['https:', 'http:'].includes(url.protocol)) return '';
        const hostname = url.hostname.toLowerCase();
        if (hostname === 'drive.google.com' && url.pathname === '/thumbnail' && url.searchParams.has('id')) {
            url.searchParams.set('sz', 'w180');
        } else if (hostname === 'lh3.googleusercontent.com' || hostname.endsWith('.googleusercontent.com')) {
            if (url.searchParams.has('sz')) url.searchParams.set('sz', 'w180');
            else if (/=(?:w|s)\d+(?:-[^/]*)?$/.test(url.pathname)) url.pathname = url.pathname.replace(/=((?:w|s))\d+((?:-[^/]*)?)$/, (_, mode, suffix) => `=${mode}180${suffix}`);
            else if (hostname === 'lh3.googleusercontent.com' && /^\/d\/[^/]+$/.test(url.pathname)) url.pathname += '=w180';
        }
        return url.href;
    } catch (_) {
        return '';
    }
}


function renderV10PotentialPipeline(events) {
    const hosts = [document.getElementById('v10PotentialCards'), document.getElementById('whHomePotentials')].filter(Boolean);
    if (!hosts.length) return;
    const unique = new Map();
    (Array.isArray(events) ? events : []).filter(event => event?.extendedProps?.isPotential === true).forEach(event => {
        const key = event.extendedProps.stayId || v10PotentialKeyFromEvent(event);
        if (key) unique.set(key, event);
    });
    const potentials = Array.from(unique.values()).sort((x, y) => v10EventRawDates(x).start.localeCompare(v10EventRawDates(y).start));
    if (!potentials.length) {
        hosts.forEach(host => { host.innerHTML = '<div class="v10-empty v10-all-clear"><span>✓</span><div><strong>No Potential Stays waiting</strong><small>New requests will appear here on every device after they sync.</small></div></div>'; host.setAttribute('aria-busy','false'); });
        const status = document.getElementById('whHomePotentialsStatus');
        if (status) status.textContent = 'No Potential Stays waiting. New requests will appear here after sync.';
        return;
    }
    const today = getLocalTodayDateString();
    const capacity = window.WAFFLE_PHASE4_CORE;
    const pendingOpening = event => {
        const dates = v10EventRawDates(event);
        const days = (Date.parse(dates.end) - Date.parse(dates.start)) / 86400000;
        if (!event.extendedProps.waitlisted || dates.start < today || !(days >= 0 && days <= 366)) return false;
        const estimate = capacity?.capacity(dates.start, dates.end, event.extendedProps.dogName);
        return !!estimate && estimate.band !== 'red';
    };
    const openings = new Set(potentials.filter(pendingOpening));
    potentials.sort((first, second) => Number(openings.has(second)) - Number(openings.has(first)));
    const markup = potentials.map(event => {
        const props = event.extendedProps || {}, dates = v10EventRawDates(event), key = v10PotentialKeyFromEvent(event);
        const photo = v10HomeThumbnailUrl(props.dogPhoto?.previewUrl || props.dogPhoto?.url || props.photoUrl || '');
        const initials = String(props.dogName || 'Potential guest').trim().split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase();
        const waitlistLabel = props.waitlisted ? (openings.has(event) ? 'Dates may be available' : 'Waitlisted') : '';
        return `<article class="v10-potential-item wh-home-potential-item" data-v10-potential-key="${escapeDashboardHtml(key)}" data-potential-stay-id="${escapeDashboardHtml(props.stayId || '')}"><div class="wh-home-potential-open"><span class="wh-home-portrait" data-pet-species="${props.species === 'cat' ? 'cat' : 'dog'}">${photo ? `<img src="${escapeDashboardHtml(photo)}" alt="" loading="lazy" decoding="async">` : `<span class="wh-home-initials">${escapeDashboardHtml(initials)}</span>`}</span><span class="wh-home-potential-copy"><strong>${escapeDashboardHtml(props.dogName || 'Potential guest')}</strong><span>${escapeDashboardHtml(v10FormatDateLabel(dates.start))} → ${escapeDashboardHtml(v10FormatDateLabel(dates.end))}</span></span></div><div class="v10-potential-main"><div>${waitlistLabel ? `<small class="palz-waitlist-label">${waitlistLabel}</small>` : ''}${props.owner ? `<small>${escapeDashboardHtml(props.owner)}</small>` : ''}</div></div><div class="v10-potential-actions"><button type="button" data-v10-potential-action="edit" aria-label="Details for ${escapeDashboardHtml(props.dogName || 'Potential guest')}">Details</button></div></article>`;
    }).join('');
    hosts.forEach(host => { host.innerHTML = markup; host.setAttribute('aria-busy','false'); });
    const status = document.getElementById('whHomePotentialsStatus');
    if (status) status.textContent = openings.size
        ? `${openings.size} waitlist ${openings.size === 1 ? 'request may' : 'requests may'} fit your capacity`
        : `${potentials.length} potential ${potentials.length === 1 ? 'stay' : 'stays'} awaiting review`;
}

function findV10PotentialEvent(key, stayId) {
    if (!globalCalendar) {
        return null;
    }

    return globalCalendar
        .getEvents()
        .find(event =>
            event.extendedProps?.isPotential === true &&
            (stayId ? event.extendedProps.stayId === stayId : v10PotentialKeyFromEvent(event) === key)
        ) ||
        null;
}


function clearMeetFieldError(field) {
    if (!field.matches('input[aria-invalid="true"]')) return;
    document.getElementById(field.getAttribute('aria-describedby'))?.remove();
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
}

function reportMeetFieldError(id, message) {
    const field = document.getElementById(id);
    clearMeetFieldError(field);
    const error = document.createElement('span');
    error.id = id + 'Error';
    error.dataset.meetFieldError = '';
    error.setAttribute('role', 'alert');
    error.textContent = message;
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', error.id);
    field.after(error);
    field.focus();
}

function normalizeMeetGreetClock(value) {
    const match = /^(\d{1,2}):([0-5]\d)(?:\s*(AM|PM))?$/i.exec(String(value || '').trim());
    if (!match) return '';
    let hour = Number(match[1]);
    if (match[3]) {
        if (hour < 1 || hour > 12) return '';
        hour = hour % 12 + (match[3].toUpperCase() === 'PM' ? 12 : 0);
    } else if (hour > 23) return '';
    return String(hour).padStart(2, '0') + ':' + match[2];
}

function meetGreetTimeFromNotes(notes) {
    const clock = String(notes || '').match(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?:\s*(?:AM|PM)\b)?/i)?.[0];
    return normalizeMeetGreetClock(clock);
}

function setMeetGreetSaveError(message = '') {
    const error = document.querySelector('#customBookingModal [data-meet-save-error]');
    if (!error) return;
    error.hidden = !message;
    error.textContent = message;
}

function setV10MeetGreetMode(mode, title) {
    const modal = document.getElementById('customBookingModal');
    modal.dataset.meetGreetMode = mode;
    setMeetGreetSaveError();
    modal.querySelectorAll('input[aria-invalid="true"]').forEach(clearMeetFieldError);
    const view = modal.querySelector('[data-meet-greet-view]');
    if (view) view.hidden = mode !== 'view';
    document.getElementById('modalTitle').innerText = '🤝 ' + title;
    return modal;
}

function setMeetGreetStayChoices(modal, expanded) {
    modal.querySelector('#meetStayChoices').hidden = !expanded;
    modal.querySelector('[data-meet-create-stay]').setAttribute('aria-expanded', String(expanded));
    modal.querySelector('[data-meet-stay-status]').hidden = true;
}

function setMeetGreetRequestSource(select, value) {
    if (!select) return;
    select.value = String(value || '').trim().replace(/^mad paws$/i, 'MadPaws');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    select.nextElementSibling?.querySelectorAll('[data-v1112-source-value]').forEach(tile => {
        const selected = tile.dataset.v1112SourceValue === select.value;
        tile.classList.toggle('is-selected', selected);
        tile.setAttribute('aria-pressed', String(selected));
    });
}

function createStayFromMeetGreet(modal, kind) {
    const props = activeEditingEvent?.extendedProps;
    if (!props?.isMeetGreet) return;
    const draft = {
        dogName: props.dogName || '',
        breed: props.breed === 'N/A' ? '' : props.breed || '',
        species: props.species === 'cat' ? 'cat' : 'dog',
        ownerName: props.ownerName || props.owner || '',
        phone: props.phone === 'N/A' ? '' : props.phone || '',
        startDate: '',
        endDate: ''
    };
    const source = props.requestSource || props.source;
    if (kind === 'confirmed') {
        const boarding = v108EnsureBoardingModal();
        if (['saving', 'queued'].includes(boarding.dataset.saveState)) {
            const status = modal.querySelector('[data-meet-stay-status]');
            status.textContent = 'Finish the boarding already in progress before starting another.';
            status.hidden = false;
            return;
        }
        v108ResetBoarding(boarding, draft);
        setMeetGreetRequestSource(v111EnsureBoardingSourceField(boarding), source);
        boarding.querySelector('[data-v108-board="startDate"]').focus();
    } else {
        openNewPotentialModal();
        for (const [id, key] of [['potDogName', 'dogName'], ['potSpecies', 'species'], ['potOwnerName', 'ownerName'], ['potPhone', 'phone'], ['potStartDate', 'startDate'], ['potEndDate', 'endDate']]) {
            document.getElementById(id).value = draft[key];
        }
        v108SetBoardingBreedChoices(document.getElementById('potentialStayModal'), draft.breed);
        setMeetGreetRequestSource(v111EnsurePotentialSourceField(), source);
        document.getElementById('potStartDate').focus();
    }
    modal.style.display = 'none';
}

function openV10MeetGreetView(event) {
    const props = event.extendedProps || {};
    activeEditingEvent = event;
    selectedClickDateStr = v10EventRawDates(event).start;
    const modal = setV10MeetGreetMode('view', 'Meet & Greet');
    setMeetGreetStayChoices(modal, false);
    const details = {
        dog: props.dogName,
        owner: props.ownerName || props.owner,
        phone: props.phone === 'N/A' ? '' : props.phone,
        breed: props.breed === 'N/A' ? '' : props.breed,
        date: formatStayDateShort(selectedClickDateStr),
        time: props.time,
        source: props.requestSource || props.source
    };
    for (const [key, value] of Object.entries(details)) {
        const field = modal.querySelector(`[data-meet-detail="${key}"]`);
        if (field) field.textContent = String(value || '').trim() || '—';
    }
    const phoneDisplay = modal.querySelector('[data-meet-detail="phone"]');
    const callNumber = normalizeDirectoryPhoneForTel(details.phone);
    if (phoneDisplay && callNumber) {
        const call = document.createElement('a');
        call.href = `tel:${callNumber}`;
        call.textContent = formatWaffleContactPhone(details.phone);
        call.setAttribute('aria-label', `Call owner at ${call.textContent}`);
        phoneDisplay.replaceChildren(call);
    }
    setMeetGreetRequestSource(modal.querySelector('[data-v1112-meet-source]'), details.source);
    document.getElementById('modalDogName').value = details.dog || '';
    document.getElementById('modalMeetOwnerName').value = details.owner || '';
    document.getElementById('modalMeetPhone').value = details.phone || '';
    document.getElementById('modalBreed').value = details.breed || '';
    document.getElementById('modalBookingTime').value = details.time || '10:00';
    const date = document.getElementById('modalBookingDate');
    if (date) {
        date.value = selectedClickDateStr;
        date.disabled = false;
    }
    document.getElementById('deleteModalBtn').style.display = 'inline-block';
    modal.style.display = 'flex';
    modal.querySelector('[data-meet-view-close]')?.focus();
}

let palzCalendarSummaryRequest = 0;
let palzCalendarMeetTarget = null;

function openPalzCalendarDay(date, trigger) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let dialog = document.getElementById('palzCalendarDay');
    if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'palzCalendarDay';
        dialog.className = 'palz-calendar-day';
        dialog.setAttribute('aria-labelledby', 'palzCalendarDayTitle');
        dialog.innerHTML = '<header><h2 id="palzCalendarDayTitle"></h2><form method="dialog"><button type="submit" class="secondary">Close</button></form></header><div data-calendar-day-list></div><p data-day-time-status role="status"></p><footer><button type="button" class="primary" data-day-booking>Add booking</button><button type="button" class="secondary" data-day-meet>Add Meet &amp; Greet</button></footer>';
        document.body.append(dialog);
    }
    const request = ++palzCalendarSummaryRequest;
    const current = () => dialog.open && request === palzCalendarSummaryRequest;
    const title = dialog.querySelector('h2');
    title.textContent = v10FormatDateLabel(date);
    const host = dialog.querySelector('[data-calendar-day-list]');
    const status = dialog.querySelector('[data-day-time-status]');
    host.replaceChildren();
    status.textContent = '';
    const events = new Map();
    (globalCalendar?.getEvents?.() || []).forEach(event => {
        const props = event.extendedProps || {};
        if (props.isPotential) return;
        const dates = v10EventRawDates(event);
        const effectiveEnd = props.effectiveCheckoutDate || dates.end;
        if (dates.start <= date && effectiveEnd >= date) events.set(todayQueueIdentity(event), {event, dates, effectiveEnd});
    });
    const groups = new Map([['Check-ins', []], ['Pick-ups', []], ['Staying', []], ['Meet & Greet', []]]);
    const times = [];
    for (const {event, dates, effectiveEnd} of events.values()) {
        const props = event.extendedProps || {};
        const groupsForEvent = props.isMeetGreet ? ['Meet & Greet'] :
            [dates.start === date && 'Check-ins', effectiveEnd === date && 'Pick-ups'].filter(Boolean);
        if (!groupsForEvent.length) groupsForEvent.push('Staying');
        groupsForEvent.forEach(group => groups.get(group).push({event, props, earlyCheckout: effectiveEnd < dates.end}));
    }
    for (const [heading, items] of groups) {
        if (!items.length) continue;
        const label = document.createElement('h3');
        label.textContent = heading;
        const list = document.createElement('ul');
        items.sort((a,b) => (a.props.dogName || '').localeCompare(b.props.dogName || ''));
        for (const {event, props, earlyCheckout} of items) {
            const row = document.createElement('li');
            const action = document.createElement(props.isMeetGreet ? 'button' : 'a');
            const name = props.dogName || event.title || 'Guest';
            action.textContent = name;
            if (props.isMeetGreet) {
                action.type = 'button';
                action.onclick = () => { dialog.close(); openV10MeetGreetView(event); };
            } else {
                action.href = todayQueueItem(event, 'summary', name, '', 0).href;
            }
            if (!props.isMeetGreet) {
                const operation = window.v110OperationForStay?.(event);
                const badge = operation?.status === 'checked_out' ? 'checked-out'
                    : operation?.status === 'checked_in' ? (heading === 'Pick-ups' && date === getLocalTodayDateString() ? 'leaving' : 'staying')
                    : heading === 'Check-ins' ? 'arriving' : '';
                action.insertAdjacentHTML('afterbegin', window.PALZ_ICONS?.status?.(badge) || '');
            }
            row.append(action);
            if (heading !== 'Staying') {
                const type = props.isMeetGreet ? '' : heading === 'Check-ins' ? 'Drop-off' : 'Pickup';
                const time = document.createElement('span');
                if (props.isMeetGreet) time.textContent = (!props.timeUnconfirmed && props.time) || 'Time to confirm';
                else if (heading === 'Pick-ups' && earlyCheckout) time.textContent = 'Checked out early';
                else times.push({ time, type, stayId: props.stayId, dogId: props.dogId });
                row.append(time);
            }
            list.append(row);
        }
        host.append(label, list);
    }
    if (!host.childElementCount) host.textContent = 'No confirmed stays or Meet & Greets for this date.';
    const booking = dialog.querySelector('[data-day-booking]');
    booking.onclick = () => { dialog.close(); window.WAFFLE_PHASE4_BOOKING?.openCalendarBooking(date, trigger); };
    dialog.querySelector('[data-day-meet]').onclick = () => { dialog.close(); openV10MeetGreetModal(date); };
    if (!dialog.open) dialog.showModal();
    if (!times.length) return;
    status.textContent = 'Loading handover times…';
    void queryAppsScript({action:'get_sitter_day_handovers', date}, {maxAttempts:1}).then(data => {
        if (!current()) return;
        if (data?.date !== date || !Array.isArray(data.entries)) throw new Error('Handover times unavailable');
        for (const row of times) {
            const matches = data.entries.filter(item => item.stayId === row.stayId && item.dogId === row.dogId && item.type === row.type);
            row.time.textContent = matches.length === 1 ? matches[0].time || 'Time to confirm' : 'Time unavailable';
        }
        status.textContent = '';
    }).catch(() => { if (current()) status.textContent = 'Handover times unavailable.'; });
}

function openPalzCalendarNotificationTarget(events) {
    const target = palzCalendarMeetTarget;
    if (!target) return;
    const matches = events.filter(event => event.extendedProps?.isMeetGreet &&
        v10EventRawDates(event).start === target.date &&
        String(event.extendedProps.dogName || '').toLowerCase() === target.name.toLowerCase() &&
        (!target.time || (!event.extendedProps.timeUnconfirmed &&
            String(event.extendedProps.time || '').replace(/^0/, '') === target.time.replace(/^0/, ''))));
    if (matches.length !== 1) return;
    palzCalendarMeetTarget = null;
    openV10MeetGreetView(matches[0]);
}

function openV10MeetGreetModal(dateString = '') {
    activeEditingEvent = null;
    selectedClickDateStr =
        dateString ||
        getLocalTodayDateString();

    const modal = setV10MeetGreetMode('edit', 'New Meet & Greet');
    document.getElementById('modalMeetOwnerName').value = '';
    document.getElementById('modalMeetPhone').value = '';

    document.getElementById(
        'modalDogName'
    ).value = '';

    document.getElementById(
        'modalBreed'
    ).value = '';

    document.getElementById(
        'modalBookingTime'
    ).value = '10:00';

    const dateInput =
        document.getElementById(
            'modalBookingDate'
        );

    if (dateInput) {
        dateInput.value =
            selectedClickDateStr;
        dateInput.disabled =
            false;
    }

    document.getElementById(
        'deleteModalBtn'
    ).style.display =
        'none';

    modal.style.display = 'flex';

    document.getElementById(
        'modalDogName'
    ).focus();
}


function ensureV10QuickAdd() {
    if (
        document.getElementById(
            'v10QuickAddButton'
        )
    ) {
        return;
    }

    const button =
        document.createElement(
            'button'
        );

    button.id =
        'v10QuickAddButton';

    button.type =
        'button';

    button.className =
        'v10-quick-add-button';

    button.setAttribute(
        'aria-label',
        'Add booking, Potential Stay, Meet & Greet or Reminder'
    );

    button.innerHTML =
        '<span aria-hidden="true">＋</span>';

    const sheet =
        document.createElement(
            'div'
        );

    sheet.id =
        'v10QuickAddSheet';

    sheet.className =
        'v10-quick-add-sheet';

    sheet.hidden = true;

    sheet.innerHTML = `
        <div class="v10-quick-add-backdrop" data-v10-quick-close></div>
        <div class="v10-quick-add-panel" role="dialog" aria-modal="true" aria-labelledby="v10QuickAddTitle">
            <div class="v10-quick-add-handle"></div>
            <div class="v10-quick-add-heading">
                <div>
                    <div class="palz-loading-logo v10-quick-add-brand" role="img" aria-label="Palz Stay">
                        <span class="palz-loading-word" aria-hidden="true"></span>
                        <span class="palz-loading-word palz-loading-stay" aria-hidden="true"></span>
                    </div>
                    <h3 id="v10QuickAddTitle">Quick actions</h3>
                </div>
                <button type="button" data-v10-quick-close aria-label="Close">×</button>
            </div>
            <div class="v10-quick-actions">
                <button type="button" data-v10-quick-action="boarding"><span>🏡</span><strong>Boarding</strong><small>Confirmed booking form</small></button>
                <button type="button" data-v10-quick-action="visit-plan"><span>🗓️</span><strong>Multiple visits</strong><small>Several pets or dates</small></button>
                <button type="button" data-v10-quick-action="potential"><span>❓</span><strong>Potential</strong><small>Pending stay request</small></button>
                <button type="button" data-v10-quick-action="meet"><span>🤝</span><strong>Meet & Greet</strong><small>Schedule a visit</small></button>
            </div>
        </div>
    `;

    document.body.appendChild(
        button
    );

    document.body.appendChild(
        sheet
    );

    const close = () => {
        sheet.hidden = true;
        document.body.classList.remove(
            'v10-quick-add-open'
        );
    };

    button.addEventListener(
        'click',
        () => {
            sheet.hidden = false;
            document.body.classList.add(
                'v10-quick-add-open'
            );
        }
    );

    sheet.addEventListener(
        'click',
        event => {
            if (
                event.target.closest(
                    '[data-v10-quick-close]'
                )
            ) {
                close();
                return;
            }

            const actionButton =
                event.target.closest(
                    '[data-v10-quick-action]'
                );

            if (!actionButton) return;

            const action =
                actionButton.dataset
                    .v10QuickAction;

            close();

            if (action === 'boarding') {
                window.open(
                    V10_BOARDING_FORM_URL,
                    '_blank',
                    'noopener'
                );
                return;
            }

            if (action === 'potential') {
                if (WAFFLE_PAGE === 'calendar') {
                    openNewPotentialModal();
                } else {
                    window.location.href =
                        'index.html?action=potential';
                }
                return;
            }

            if (action === 'meet') {
                if (WAFFLE_PAGE === 'calendar') {
                    openV10MeetGreetModal();
                } else {
                    window.location.href =
                        'index.html?action=meet';
                }
                return;
            }
        }
    );
}


function handleV10ActionDeepLink() {
    const params =
        new URLSearchParams(
            window.location.search
        );

    const action =
        String(
            params.get('action') ||
            ''
        );

    const compose =
        params.get('compose') ===
        '1';

    let handled = false;

    if (
        WAFFLE_PAGE === 'calendar' &&
        action === 'potential'
    ) {
        openNewPotentialModal();
        handled = true;
    }

    if (
        WAFFLE_PAGE === 'calendar' &&
        action === 'meet'
    ) {
        openV10MeetGreetModal();
        handled = true;
    }

    if (
        WAFFLE_PAGE === 'reminders' &&
        compose
    ) {
        openReminderComposer();
        handled = true;
    }

    if (handled && window.history?.replaceState) {
        window.history.replaceState(
            {},
            document.title,
            window.location.pathname
        );
    }
}


function updateV10ReminderFilterCounts() {
    const counts = {
        open: 0,
        overdue: 0,
        today: 0,
        upcoming: 0,
        done: 0
    };

    remindersNotesRecords
        .forEach(record => {
            const state =
                getReminderState(record);

            if (state.key === 'done') {
                counts.done++;
                return;
            }

            counts.open++;

            if (
                counts[state.key] !==
                undefined
            ) {
                counts[state.key]++;
            }
        });

    Object.entries(counts)
        .forEach(([key, value]) => {
            const element =
                document.querySelector(
                    `[data-reminder-filter-count="${key}"]`
                );

            if (element) {
                element.textContent =
                    String(value);
            }
        });

    const active =
        document.getElementById(
            'remindersStatusFilter'
        )?.value ||
        'open';

    document
        .querySelectorAll(
            '[data-reminder-filter]'
        )
        .forEach(button => {
            button.classList.toggle(
                'is-active',
                button.dataset
                    .reminderFilter ===
                    active
            );
        });
}


function directoryProfileEditKey(card) {
    return String(card?.dataset?.directoryStayKey || card?.dataset?.stayKey || '').trim();
}

function directoryProfileIdentityCacheKey(card) {
    const stayKey = String(card?.dataset?.directoryStayKey || card?.dataset?.stayKey || '').trim();
    const stayId = String(card?.dataset?.directoryStayId || '').trim();
    const dogId = String(card?.dataset?.directoryDogId || '').trim();
    return stayId || dogId
        ? `stable:${stayId.toLowerCase()}::${dogId.toLowerCase()}::${stayKey}`
        : stayKey;
}

function getDirectoryProfileEditIdentity(card) {
    const currentValue = field => {
        const value = String(card?.querySelector(`[data-directory-edit-field="${field}"]`)?.dataset?.directoryCurrentValue || '').trim().toLowerCase();
        return field === 'phone' ? value.replace(/\s+/g, '') : value.replace(/\s+/g, ' ');
    };
    return {
        breed: String(card?.querySelector('.directory-primary-breed')?.textContent || card?.dataset?.v1088Breed || '').trim().replace(/\s+/g, ' ').toLowerCase(),
        ownerName: currentValue('ownerName') || String(card?.dataset?.v1088OwnerName || '').trim().replace(/\s+/g, ' ').toLowerCase(),
        phone: currentValue('phone') || String(card?.dataset?.v1088Phone || '').trim().replace(/\s+/g, '').toLowerCase()
    };
}

function directoryProfileEditIdentityConflicts(expected, actual) {
    return ['breed', 'ownerName', 'phone'].some(field => expected?.[field] && actual?.[field] && expected[field] !== actual[field]);
}

function collectDirectoryProfileEditValues(card) {
    const values = {};
    card?.querySelectorAll('[data-intake-attribute], [data-care-risk-flag]')?.forEach(control => {
        const attribute = String(control.dataset.intakeAttribute || '').trim();
        const flag = String(control.dataset.careRiskFlag || '').trim();
        if (attribute) values[`intake:${attribute}`] = String(control.value ?? '');
        if (flag) values[`risk:${flag}`] = !!control.checked;
    });
    return values;
}

function applyDirectoryProfileEditValues(card, values) {
    if (!card || !values) return;
    card.querySelectorAll('[data-intake-attribute], [data-care-risk-flag]').forEach(control => {
        const attribute = String(control.dataset.intakeAttribute || '').trim();
        const flag = String(control.dataset.careRiskFlag || '').trim();
        if (attribute && Object.prototype.hasOwnProperty.call(values, `intake:${attribute}`)) control.value = String(values[`intake:${attribute}`] ?? '');
        if (flag && Object.prototype.hasOwnProperty.call(values, `risk:${flag}`)) control.checked = !!values[`risk:${flag}`];
    });
}

function directoryProfileEditControl(card, key) {
    const separator = String(key || '').indexOf(':');
    if (separator < 0) return null;
    const kind = key.slice(0, separator);
    const name = key.slice(separator + 1);
    return Array.from(card?.querySelectorAll('[data-intake-attribute], [data-care-risk-flag]') || []).find(control =>
        kind === 'intake'
            ? String(control.dataset.intakeAttribute || '').trim() === name
            : kind === 'risk' && String(control.dataset.careRiskFlag || '').trim() === name
    ) || null;
}

function directoryProfileEditFieldLabel(control, key) {
    const label = key.startsWith('risk:')
        ? control?.closest('.care-risk-option')?.querySelector('.care-risk-label')
        : control?.closest('.intake-profile-field')?.querySelector('label');
    return String(label?.textContent || '').trim() || 'Care detail';
}

function directoryProfileEditDisplayValue(key, value, isBefore) {
    if (key.startsWith('risk:')) return value ? 'Flagged' : 'Not flagged';
    const text = String(value ?? '');
    return text.trim() ? text : isBefore ? 'Not provided' : 'Removed';
}

function updateDirectoryProfileChangeCategoryCounts(card, changedKeys, isEditing) {
    if (!card) return;
    const counts = new Map();
    if (isEditing) {
        changedKeys.forEach(key => {
            const control = directoryProfileEditControl(card, key);
            const category = String(control?.closest('[data-profile-subpanel]')?.dataset.profileSubpanel || '');
            if (category) counts.set(category, (counts.get(category) || 0) + 1);
        });
    }
    card.querySelectorAll('[data-care-change-category-count]').forEach(badge => {
        const count = counts.get(String(badge.dataset.careChangeCategoryCount || '')) || 0;
        const text = count ? `${count} changed ${count === 1 ? 'field' : 'fields'}` : '';
        if (badge.hidden !== !count) badge.hidden = !count;
        if (badge.textContent !== text) badge.textContent = text;
    });
}

function updateDirectoryProfileChangeReview(card, state) {
    if (!card || !state) return;
    const current = collectDirectoryProfileEditValues(card);
    const changedKeys = [...new Set([...Object.keys(state.initial || {}), ...Object.keys(current)])]
        .filter(key => current[key] !== state.initial[key]);
    const isEditing = card.classList.contains('is-profile-editing');
    updateDirectoryProfileChangeCategoryCounts(card, changedKeys, isEditing);
    const review = card.querySelector('[data-care-change-review]');
    const list = review?.querySelector('[data-care-change-list]');
    if (!review || !list) return;
    const hidden = !isEditing || changedKeys.length === 0;
    if (review.hidden !== hidden) review.hidden = hidden;
    if (review.hidden) {
        if (review.open) review.open = false;
        return;
    }

    const count = review.querySelector('[data-care-change-count]');
    if (count && count.textContent !== String(changedKeys.length)) count.textContent = String(changedKeys.length);
    const existingRows = new Map(Array.from(list.children || []).map(row => [row.dataset.key, row]));
    const changedSet = new Set(changedKeys);
    existingRows.forEach((row, key) => {
        if (!changedSet.has(key)) row.remove();
    });

    changedKeys.forEach(key => {
        const control = directoryProfileEditControl(card, key);
        let row = existingRows.get(key);
        if (!row) {
            row = document.createElement('li');
            row.className = 'care-change-row';
            row.dataset.key = key;
            row.dataset.careChangeKey = key;

            const jump = document.createElement('button');
            jump.type = 'button';
            jump.className = 'care-change-jump';
            jump.dataset.careChangeJump = key;

            const header = document.createElement('div');
            header.className = 'care-change-row-header';

            const values = document.createElement('div');
            values.className = 'care-change-values';
            const beforeLabel = document.createElement('span');
            beforeLabel.className = 'care-change-value-label';
            beforeLabel.textContent = 'Saved: ';
            const before = document.createElement('span');
            before.className = 'care-change-before';
            before.dataset.careChangeBefore = '';
            const afterLabel = document.createElement('span');
            afterLabel.className = 'care-change-value-label';
            afterLabel.textContent = 'Draft: ';
            const after = document.createElement('span');
            after.className = 'care-change-after';
            after.dataset.careChangeAfter = '';
            const beforeGroup = document.createElement('div');
            const afterGroup = document.createElement('div');
            beforeGroup.append(beforeLabel, before);
            afterGroup.append(afterLabel, after);
            values.append(beforeGroup, afterGroup);

            const undo = document.createElement('button');
            undo.type = 'button';
            undo.className = 'care-change-undo';
            undo.dataset.careChangeUndo = key;
            undo.textContent = 'Undo';
            header.append(jump, undo);
            row.append(header, values);
            list.appendChild(row);
        }

        const label = directoryProfileEditFieldLabel(control, key);
        const jump = row.querySelector('[data-care-change-jump]');
        const before = row.querySelector('[data-care-change-before]');
        const after = row.querySelector('[data-care-change-after]');
        const undo = row.querySelector('[data-care-change-undo]');
        if (jump) {
            if (jump.textContent !== label) jump.textContent = label;
            const accessibleName = `Go to ${label}`;
            if (jump.getAttribute('aria-label') !== accessibleName) jump.setAttribute('aria-label', accessibleName);
            const disabled = !control || !!control.disabled;
            if (jump.disabled !== disabled) jump.disabled = disabled;
        }
        const beforeValue = directoryProfileEditDisplayValue(key, state.initial[key], true);
        const afterValue = directoryProfileEditDisplayValue(key, current[key], false);
        if (before && before.textContent !== beforeValue) before.textContent = beforeValue;
        if (after && after.textContent !== afterValue) after.textContent = afterValue;
        const undoDisabled = !!(state.saving || state.conflict);
        if (undo) {
            if (undo.disabled !== undoDisabled) undo.disabled = undoDisabled;
            const undoName = `Undo change to ${label}`;
            if (undo.getAttribute('aria-label') !== undoName) undo.setAttribute('aria-label', undoName);
        }
    });
}

function jumpToDirectoryProfileEditField(card, key) {
    if (!card) return;
    const state = directoryProfileEditDrafts.get(directoryProfileEditKey(card));
    if (!state || state.saving || !card.classList.contains('is-profile-editing')) return;
    validateDirectoryProfileEditContext(card, state);
    if (state.conflict) {
        applyDirectoryProfileEditMode(card);
        updateDirectoryProfileEditFeedback(card);
    }
    const control = directoryProfileEditControl(card, key);
    if (!control || control.disabled) return;

    const optionalDetails = control.closest('.intake-profile-optional');
    if (optionalDetails && !optionalDetails.open) optionalDetails.open = true;
    const panel = control.closest('[data-profile-subpanel]');
    if (panel?.hidden) {
        const category = panel.dataset.profileSubpanel;
        if (!category || !card.querySelector(`[data-profile-subtab="${category}"]`)) return;
        switchDirectoryProfileSubTab(card, category, true);
        if (panel.hidden) return;
    }
    if (typeof control.scrollIntoView === 'function') control.scrollIntoView({ behavior: 'auto', block: 'center' });
    try { control.focus({ preventScroll: true }); }
    catch (_) { control.focus(); }
}

function undoDirectoryProfileEditField(card, key) {
    if (!card) return;
    const state = directoryProfileEditDrafts.get(directoryProfileEditKey(card));
    if (!state || state.saving || state.conflict || !card.classList.contains('is-profile-editing')) return;
    validateDirectoryProfileEditContext(card, state);
    if (state.saving || state.conflict || !Object.prototype.hasOwnProperty.call(state.initial || {}, key)) {
        updateDirectoryProfileEditFeedback(card);
        return;
    }

    const row = card.querySelector(`[data-care-change-key="${key}"]`);
    const nextJump = row?.nextElementSibling?.querySelector('[data-care-change-jump]') || null;
    const control = directoryProfileEditControl(card, key);
    if (!control) return;
    if (key.startsWith('risk:')) control.checked = !!state.initial[key];
    else control.value = String(state.initial[key] ?? '');
    state.values = collectDirectoryProfileEditValues(card);
    state.failed = false;
    state.failureMessage = '';
    updateDirectoryProfileEditFeedback(card);

    const review = card.querySelector('[data-care-change-review]');
    const fallback = review?.hidden
        ? (card.querySelector('[data-cancel-profile-edit]:not([hidden])') || card.querySelector('[data-toggle-profile-edit]'))
        : nextJump || review?.querySelector('summary');
    if (fallback && typeof fallback.focus === 'function') {
        try { fallback.focus({ preventScroll: true }); }
        catch (_) { fallback.focus(); }
    }
}

function directoryProfileEditIsDirty(card, state = directoryProfileEditDrafts.get(directoryProfileEditKey(card))) {
    return !!state && JSON.stringify(collectDirectoryProfileEditValues(card)) !== JSON.stringify(state.initial);
}

function validateDirectoryProfileEditContext(card, state) {
    const key = directoryProfileEditKey(card);
    if (card.dataset.profileIdentityBlocked === directoryProfileIdentityCacheKey(card) && card.dataset.profileIdentityBlockedReason !== 'missing') {
        state.conflict = true;
        state.conflictReason = 'This care record identity needs review. Your draft is retained; saving is blocked.';
    } else if (!key) {
        state.conflict = true;
        state.conflictReason = 'This stay is no longer available. Discard this draft before editing another stay.';
    } else if (Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).filter(candidate =>
        String(candidate.dataset.directoryStayKey || '').trim() === key
    ).length !== 1) {
        state.conflict = true;
        state.conflictReason = 'This stay is ambiguous. Discard this draft before editing another stay.';
    } else if (state.identity && directoryProfileEditIdentityConflicts(state.identity, getDirectoryProfileEditIdentity(card))) {
        state.conflict = true;
        state.conflictReason = 'This stay has different owner, contact, or breed details. Discard this draft before editing another stay.';
    }
}

function updateDirectoryProfileEditFeedback(card, message, stateName) {
    const status = card?.querySelector('[data-directory-profile-edit-status]');
    const state = directoryProfileEditDrafts.get(directoryProfileEditKey(card));
    const saveButton = card?.querySelector('[data-save-belongings]');
    if (!state) return;
    const dirty = directoryProfileEditIsDirty(card, state);
    if (status) {
        status.textContent = message || (state.conflict
            ? (state.conflictReason || 'Saved care details changed while you were editing. Discard this draft to load the latest profile.')
            : state.queued
                ? (state.queuedDraftMatches === false
                    ? `A pending update exists for this stay key. This draft was not queued. Check Pending Sync, refresh and review Care, then reload before editing.`
                    : 'Queued on this device. Shared Care is unconfirmed. Check Pending Sync, refresh and review Care, then reload before editing.')
            : state.saving
                ? 'Saving care details to the shared Care record…'
                : state.failed
                    ? (state.failureMessage || 'Save failed. Your draft is still here. Try saving again or discard it.')
                    : dirty
                        ? 'Unsaved changes.'
                        : 'No unsaved changes.');
        status.className = `directory-profile-edit-status${stateName || (state.conflict || state.failed ? ' is-error' : state.saving ? ' is-saving' : dirty ? ' is-unsaved' : ' is-clean')}`;
    }
    if (saveButton) saveButton.disabled = state.saving || state.queued || state.conflict || !dirty;
    updateDirectoryProfileChangeReview(card, state);
}

function restoreDirectoryProfileEditDraft(card, options = {}) {
    if (!card?.classList.contains('is-profile-editing')) return;
    const state = directoryProfileEditDrafts.get(directoryProfileEditKey(card));
    if (!state) return;
    const renderedValues = collectDirectoryProfileEditValues(card);
    if (!state.initialized && Object.keys(renderedValues).length) {
        state.initial = { ...renderedValues };
        state.values = { ...renderedValues };
        state.identity = getDirectoryProfileEditIdentity(card);
        state.initialized = true;
    }
    validateDirectoryProfileEditContext(card, state);
    if (options.checkConflict && Object.keys({ ...state.initial, ...renderedValues }).some(key =>
        renderedValues[key] !== state.initial[key] && renderedValues[key] !== state.values[key]
    )) state.conflict = true;
    applyDirectoryProfileEditValues(card, state.values);
    updateDirectoryProfileEditFeedback(card);
}

function handleDirectoryProfileEditInput(event) {
    const control = event.target?.closest?.('[data-intake-attribute], [data-care-risk-flag]');
    if (!control) return;
    const card = control.closest('.directory-card');
    if (!card?.classList.contains('is-profile-editing')) return;
    const state = directoryProfileEditDrafts.get(directoryProfileEditKey(card));
    if (!state || state.saving || state.queued) return;
    state.values = collectDirectoryProfileEditValues(card);
    state.failed = false;
    state.failureMessage = '';
    updateDirectoryProfileEditFeedback(card);
}

function applyDirectoryProfileEditMode(card) {
    if (!card) return;

    const editing =
        card.classList.contains(
            'is-profile-editing'
        );

    card
        .querySelectorAll(
            '[data-directory-main-panel="profile"] [data-intake-attribute], [data-directory-main-panel="profile"] [data-care-risk-flag]'
        )
        .forEach(control => {
            const state = directoryProfileEditDrafts.get(directoryProfileEditKey(card));
            const disabled = !editing || card.dataset.profileSaving === 'true' || !!state?.queued || !!state?.conflict;
            if (control.disabled !== disabled) control.disabled = disabled;
        });

    const editButton =
        card.querySelector(
            '[data-toggle-profile-edit]'
        );

    const cancelButton =
        card.querySelector(
            '[data-cancel-profile-edit]'
        );

    if (editButton) {
        editButton.hidden =
            editing;
    }

    if (cancelButton) {
        cancelButton.hidden =
            !editing;
        const queued = !!directoryProfileEditDrafts.get(directoryProfileEditKey(card))?.queued;
        const inDialog = !!cancelButton.closest?.('dialog');
        cancelButton.disabled = card.dataset.profileSaving === 'true' || (queued && !inDialog);
        if (editing) {
            cancelButton.textContent = queued ? 'Close' : 'Discard changes';
            if (inDialog) cancelButton.setAttribute('aria-label', `${queued ? 'Close detailed care for' : 'Discard detailed care changes for'} ${card.dataset.directoryDogName || 'guest'}`);
        }
    }

    const saveButton = card.querySelector('[data-save-belongings]');
    const state = directoryProfileEditDrafts.get(directoryProfileEditKey(card));
    if (saveButton && editing && card.dataset.profileSaving !== 'true') {
        saveButton.disabled = !state || state.queued || state.conflict || !directoryProfileEditIsDirty(card, state);
    }

    const changeReview = card.querySelector('[data-care-change-review]');
    if (changeReview && (!editing || !state)) {
        changeReview.hidden = true;
        changeReview.open = false;
        changeReview.querySelector('[data-care-change-list]')?.replaceChildren();
        const count = changeReview.querySelector('[data-care-change-count]');
        if (count) count.textContent = '0';
    }
    if (!editing || !state) updateDirectoryProfileChangeCategoryCounts(card, [], false);
    if (editing && state) updateDirectoryProfileChangeReview(card, state);
}


function setDirectoryProfileEditMode(
    card,
    editing
) {
    if (!card) return;
    if (editing) card.querySelector('[data-care-save-recovery]')?.remove?.();

    card.classList.toggle(
        'is-profile-editing',
        !!editing
    );

    card.dataset.profileEditing =
        editing
            ? 'true'
            : 'false';

    const editKey = directoryProfileEditKey(card);
    if (editing && editKey && !directoryProfileEditDrafts.has(editKey)) {
        const initial = collectDirectoryProfileEditValues(card);
        directoryProfileEditDrafts.set(editKey, { initial, values: { ...initial }, identity: getDirectoryProfileEditIdentity(card), initialized: Object.keys(initial).length > 0, conflict: false, failed: false, saving: false });
    }
    if (editing && directoryProfileEditDrafts.has(editKey)) validateDirectoryProfileEditContext(card, directoryProfileEditDrafts.get(editKey));

    applyDirectoryProfileEditMode(
        card
    );
    if (editing) updateDirectoryProfileEditFeedback(card);
    const dialog = card.querySelector('[data-care-edit-dialog]');
    if (dialog && editing && !dialog.open && card.isConnected) {
        const fields = card.querySelector('[data-directory-intake-attributes]');
        const saveBar = card.querySelector('[data-directory-main-panel="profile"] .directory-profile-save-bar');
        dialog.querySelector('[data-care-edit-fields]').append(fields);
        dialog.querySelector('[data-care-edit-footer]').prepend(saveBar);
        dialog.oncancel = event => {
            event.preventDefault();
            if (card.dataset.profileSaving === 'true') return;
            if (!directoryProfileEditIsDirty(card) || directoryProfileEditDrafts.get(editKey)?.queued ||
                window.confirm('Discard unsaved care changes?')) cancelDirectoryProfileEdit(card);
        };
        dialog.showModal();
    } else if (dialog?.open && !editing) {
        closeDirectoryProfileEditDialog(card);
        card.querySelector('[data-toggle-profile-edit]')?.focus({ preventScroll: true });
    }
    window.WAFFLE_CARE_SITTER_SUMMARY?.syncCard?.(card);
}

function closeDirectoryProfileEditDialog(card) {
    const dialog = card.querySelector('[data-care-edit-dialog][open]');
    if (!dialog) return;
    dialog.before(dialog.querySelector('[data-directory-intake-attributes]'));
    dialog.parentElement.after(dialog.querySelector('.directory-profile-save-bar'));
    dialog.close();
}

function cancelDirectoryProfileEdit(card) {
    if (!card) return;
    const editKey = directoryProfileEditKey(card);
    const draft = directoryProfileEditDrafts.get(editKey);
    if (card.dataset.profileSaving === 'true') return;
    if (draft?.queued) {
        if (card.querySelector('[data-care-edit-dialog][open]')) setDirectoryProfileEditMode(card, false);
        else updateDirectoryProfileEditFeedback(card);
        return;
    }
    if (draft) applyDirectoryProfileEditValues(card, draft.initial);
    directoryProfileEditDrafts.delete(editKey);

    const stayKey =
        String(
            card.dataset.stayKey ||
            ''
        );

    const cacheKey = directoryProfileIdentityCacheKey(card);
    const hasStableIds = !!(card.dataset.directoryStayId || card.dataset.directoryDogId);
    const record = directoryProfileDetailCache[cacheKey] ||
        (!hasStableIds ? directoryProfileDetailCache[stayKey] : null);

    if (record) {
        // Discard deliberately restores current saved values, even when the
        // generated markup is unchanged and normal refreshes preserve inputs.
        const host = card.querySelector('[data-directory-intake-attributes]');
        if (host) directoryIntakeRenderSnapshots.delete(host);
        renderDirectoryIntakeAttributes(
            card,
            record
        );
    }

    renderDirectoryCareProfile(
        card,
        careRiskRecordsCache[
            stayKey
        ] ||
        belongingsRecordsCache[
            stayKey
        ] ||
        {
            riskFlags: {}
        }
    );

    setDirectoryProfileEditMode(
        card,
        false
    );
    const status = card.querySelector('[data-directory-profile-edit-status]');
    if (status) {
        status.textContent = 'Draft discarded. Saved care details restored.';
        status.className = 'directory-profile-edit-status is-clean';
    }
}


/* ============================================================
   V9 PUSH NOTIFICATIONS — FIREBASE INSTALLATION ID
   ============================================================ */

const WAFFLE_FIREBASE_SDK_VERSION =
    '12.17.1';

const WAFFLE_PUSH_SUBSCRIPTION_KEY =
    'wafflePushSubscriptionId';

let waffleFirebaseMessaging =
    null;

let waffleFirebaseMessagingApi =
    null;

let waffleFirebaseApp =
    null;

let wafflePushRegistrationPromise =
    null;
let wafflePushSettingsEditGeneration = 0;
let wafflePushSettingsHydrationGeneration = 0;
let wafflePushSettingsSaving = false;
let wafflePushSettingsSaveGeneration = 0;
let wafflePushConfirmedSettings = null;
let wafflePushSettingsHasLocalEdits = false;
let wafflePushSettingsDraftSubscriptionId = null;


function getWaffleFirebaseConfig() {
    return (
        window.WAFFLE_FIREBASE_CONFIG ||
        null
    );
}


function isWaffleFirebaseConfigReady() {
    const config =
        getWaffleFirebaseConfig();

    if (
        !config ||
        typeof config !==
            'object'
    ) {
        return false;
    }

    return [
        config.apiKey,
        config.projectId,
        config.messagingSenderId,
        config.appId,
        config.vapidKey
    ].every(value => {
        const text =
            String(
                value ||
                ''
            ).trim();

        return (
            text &&
            !text.startsWith(
                'PASTE_'
            )
        );
    });
}


function getWafflePushSubscriptionId() {
    return String(
        localStorage.getItem(
            WAFFLE_PUSH_SUBSCRIPTION_KEY
        ) ||
        ''
    ).trim();
}


function setWafflePushSubscriptionId(
    value
) {
    value =
        String(
            value ||
            ''
        ).trim();

    const previousId = getWafflePushSubscriptionId();
    if (previousId !== value) {
        wafflePushSettingsHydrationGeneration += 1;
        wafflePushSettingsEditGeneration += 1;
        wafflePushSettingsHasLocalEdits = false;
        wafflePushConfirmedSettings = null;
        wafflePushSettingsDraftSubscriptionId = value;
    }

    if (value) {
        localStorage.setItem(
            WAFFLE_PUSH_SUBSCRIPTION_KEY,
            value
        );
    } else {
        localStorage.removeItem(
            WAFFLE_PUSH_SUBSCRIPTION_KEY
        );
    }
}


function defaultWafflePushPreferences() {
    return {
        arrivals: true,
        departures: true,
        meetGreets: true,
        reminders: true,
        intakeCompleted: true,
        capacity: true
    };
}


function ensureWaffleNotificationButton() {
    let button =
        document.getElementById(
            'waffleNotificationButton'
        );

    if (button) {
        return button;
    }

    button =
        document.createElement(
            'button'
        );

    button.id =
        'waffleNotificationButton';

    button.type =
        'button';

    button.className =
        'waffle-notification-button';

    button.innerHTML = `
        <span
            class="waffle-notification-button-icon"
            aria-hidden="true">🔔</span>
        <span
            class="waffle-notification-button-label">
            Notifications
        </span>
        <span
            class="waffle-notification-button-dot"
            aria-hidden="true"></span>
        <span
            class="v101-notification-unread-badge"
            data-notification-unread-badge
            aria-hidden="true" hidden></span>
    `;

    button.addEventListener(
        'click',
        openWaffleNotificationCentre
    );

    const header =
        document.querySelector(
            '.calendar-header-branding'
        );

    if (header) {
        const theme =
            document.getElementById(
                'themeToggle'
            );

        if (
            theme &&
            theme.parentNode ===
                header
        ) {
            header.insertBefore(
                button,
                theme
            );
        } else {
            header.appendChild(
                button
            );
        }
    }

    refreshWaffleNotificationButton();

    return button;
}


function refreshWaffleNotificationButton(
    state = null
) {
    const button =
        document.getElementById(
            'waffleNotificationButton'
        );

    if (!button) return;

    const registered =
        state
            ? (
                state.registered &&
                state.enabled
              )
            : !!getWafflePushSubscriptionId();

    button.classList.toggle(
        'is-enabled',
        registered
    );

    button.classList.toggle(
        'is-setup-required',
        !isWaffleFirebaseConfigReady()
    );

    button.title =
        !isWaffleFirebaseConfigReady()
            ? 'Firebase push setup is required'
            : (
                registered
                    ? 'Notifications enabled on this device'
                    : 'Set up notifications on this device'
              );
}


function ensureWaffleNotificationModal() {
    if (wafflePushSettingsDraftSubscriptionId === null) {
        wafflePushSettingsDraftSubscriptionId = getWafflePushSubscriptionId();
    }
    let modal =
        document.getElementById(
            'waffleNotificationModal'
        );

    if (modal) {
        return modal;
    }

    modal =
        document.createElement(
            'div'
        );

    modal.id =
        'waffleNotificationModal';

    modal.className =
        'waffle-notification-modal';

    modal.hidden =
        true;

    modal.innerHTML = `
        <div
            class="waffle-notification-card v101-notification-centre"
            role="dialog"
            aria-label="Notifications">
            <section class="v101-notification-panel">
                <div class="v101-notification-panel-actions">
                    <button type="button" data-notification-filter="all" aria-pressed="true">All</button>
                    <button type="button" data-notification-filter="unread" aria-pressed="false">Unread</button>
                    <button type="button" data-notification-mark-read>Mark all read</button>
                    <span data-notification-load-status role="status" aria-live="polite" hidden></span>
                    <button type="button" data-notification-refresh hidden>Retry</button>
                </div>

                <div
                    class="v101-notification-feed"
                    data-notification-feed>
                    ${v101SkeletonHtml('audit', 5)}
                </div>
            </section>

            <section
                id="waffleNotificationSettingsPanel"
                class="v101-notification-panel"
                hidden>

                <div
                    class="waffle-notification-message"
                    data-push-message
                    role="status"
                    aria-live="polite"></div>
                <button type="button" data-push-state-retry hidden>Retry device status</button>

                <div class="waffle-notification-device">
                    <label>
                        Device name
                        <input
                            type="text"
                            data-push-device-label
                            maxlength="80"
                            placeholder="e.g. My iPhone">
                    </label>

                    <label
                        class="waffle-enrollment-code-field"
                        data-push-enrollment-wrap>
                        Setup code
                        <input
                            type="password"
                            data-push-enrollment-code
                            autocomplete="one-time-code"
                            placeholder="Private setup code">
                    </label>
                </div>

                <div class="waffle-notification-options">
                    <label>
                        <input type="checkbox" data-push-pref="arrivals" checked>
                        <span>🏡 Arrivals</span>
                        <small>At 7 am: today, 1 and 2 days before arrival</small>
                    </label>

                    <label>
                        <input type="checkbox" data-push-pref="departures" checked>
                        <span>👋 Departures</span>
                        <small>At 7 am: today, 1 and 2 days before departure</small>
                    </label>

                    <label>
                        <input type="checkbox" data-push-pref="meetGreets" checked>
                        <span>🤝 Meet & Greets</span>
                        <small>Approximately 30–40 minutes before</small>
                    </label>

                    <label>
                        <input type="checkbox" data-push-pref="reminders" checked>
                        <span>📌 Reminders</span>
                        <small>Shared reminder due notifications</small>
                    </label>

                    <label>
                        <input type="checkbox" data-push-pref="intakeCompleted" checked>
                        <span>✅ Intake Complete</span>
                        <small>Digital Intake submitted by an owner</small>
                    </label>

                    <label>
                        <input type="checkbox" data-push-pref="capacity" checked>
                        <span>🔴 Capacity</span>
                        <small>Future dates reaching 4+ dogs</small>
                    </label>
                </div>

                <div class="waffle-notification-actions">
                    <button
                        type="button"
                        class="waffle-push-primary"
                        data-push-enable>
                        Enable this device
                    </button>

                    <button type="button" data-push-save hidden>
                        Save preferences
                    </button>

                    <button type="button" data-push-test hidden>
                        Send test notification
                    </button>

                    <button
                        type="button"
                        class="waffle-push-danger"
                        data-push-disable
                        hidden>
                        Disable this device
                    </button>
                </div>

                <div class="waffle-notification-footnote">
                    Notification permission is controlled by this browser/device.
                </div>
            </section>
        </div>
    `

    document.body.appendChild(
        modal
    );

    modal.querySelectorAll('[data-push-device-label], [data-push-pref]').forEach(input => {
        const markEdited = () => { wafflePushSettingsEditGeneration += 1; wafflePushSettingsHasLocalEdits = true; updateWafflePushSaveButton(); };
        input.addEventListener('input', markEdited);
        input.addEventListener('change', markEdited);
    });
    modal.querySelector('[data-push-state-retry]')?.addEventListener('click', () => hydrateWaffleNotificationSettings({ retry: true }));

    modal.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeWaffleNotificationCentre();
    });
    document.addEventListener('click', event => {
        const notificationButton = event.target instanceof Element && event.target.closest(
            '#waffleNotificationButton, [data-wh-sitter-calendar-notifications]'
        );
        if (!modal.hidden && !modal.contains(event.target) && !notificationButton && !waffleNotificationCentreOpener?.contains(event.target)) {
            closeWaffleNotificationCentre(false);
        }
    }, true);
    window.addEventListener('resize', () => positionWaffleNotificationCentre(modal));
    modal.addEventListener('error', event => {
        if (event.target.matches?.('.v101-notification-icon img')) event.target.remove();
    }, true);

    modal.querySelectorAll('[data-notification-filter]').forEach(button => {
        button.addEventListener('click', () => {
            waffleNotificationUnreadOnly = button.dataset.notificationFilter === 'unread';
            modal.querySelectorAll('[data-notification-filter]').forEach(option =>
                option.setAttribute('aria-pressed', String(option === button))
            );
            renderWaffleNotificationCentre();
        });
    });

    modal.querySelector('[data-notification-refresh]')
        ?.addEventListener('click', retryWaffleNotificationCentre);

    modal.querySelector('[data-notification-mark-read]')
        ?.addEventListener(
            'click',
            markWaffleNotificationCentreRead
        );

    modal
        .querySelector(
            '[data-notification-feed]'
        )
        ?.addEventListener(
            'click',
            event => {
                const item =
                    event.target.closest(
                        '[data-notification-item-id]'
                    );

                if (!item) return;

                const id =
                    String(
                        item.dataset
                            .notificationItemId ||
                        ''
                    );

                if (id) {
                    const seen =
                        getWaffleSeenNotificationIds();

                    seen.add(
                        id
                    );

                    saveWaffleSeenNotificationIds(
                        seen
                    );

                    updateWaffleNotificationUnreadBadge();
                }

                const link =
                    String(
                        item.dataset
                            .notificationItemLink ||
                        ''
                    );

                if (link) {
                    window.location.href =
                        link;
                }
            }
        );

    modal
        .querySelector(
            '[data-push-enable]'
        )
        ?.addEventListener(
            'click',
            enableWafflePushNotifications
        );

    modal
        .querySelector(
            '[data-push-save]'
        )
        ?.addEventListener(
            'click',
            saveWafflePushPreferences
        );

    modal
        .querySelector(
            '[data-push-test]'
        )
        ?.addEventListener(
            'click',
            sendWafflePushTest
        );

    modal
        .querySelector(
            '[data-push-disable]'
        )
        ?.addEventListener(
            'click',
            disableWafflePushNotifications
        );

    return modal;
}


function getWafflePushSettingsPanel() {
    ensureWaffleNotificationModal();
    return document.getElementById('waffleNotificationSettingsPanel');
}

function mountWaffleNotificationSettings(settings) {
    if (settings.querySelector('[data-notification-settings-section]')) return;
    const details = document.createElement('details');
    details.className = 'wh75-settings-section';
    details.dataset.notificationSettingsSection = '';
    details.innerHTML = '<summary>Notifications</summary>';
    const controls = getWafflePushSettingsPanel();
    controls.hidden = false;
    details.append(controls);
    settings.append(details);
    details.addEventListener('toggle', () => {
        if (details.open) hydrateWaffleNotificationSettings().catch(() => {});
    });
}

function setWafflePushMessage(
    text,
    mode = ''
) {
    const modal =
        getWafflePushSettingsPanel();

    const message =
        modal.querySelector(
            '[data-push-message]'
        );

    if (!message) return;

    message.textContent =
        text || '';

    message.dataset.mode =
        mode;
}


function getPushPreferencesFromModal() {
    const modal =
        getWafflePushSettingsPanel();

    const preferences =
        {};

    modal
        .querySelectorAll(
            '[data-push-pref]'
        )
        .forEach(input => {
            preferences[
                input.dataset.pushPref
            ] =
                input.checked;
        });

    return preferences;
}


function applyPushPreferencesToModal(
    preferences
) {
    const modal =
        getWafflePushSettingsPanel();

    preferences = {
        ...defaultWafflePushPreferences(),
        ...(
            preferences ||
            {}
        )
    };

    modal
        .querySelectorAll(
            '[data-push-pref]'
        )
        .forEach(input => {
            input.checked =
                preferences[
                    input.dataset.pushPref
                ] !== false;
        });
}


function updateWafflePushSaveButton() {
    const modal = document.getElementById('waffleNotificationSettingsPanel');
    const button = modal?.querySelector('[data-push-save]');
    if (!button || wafflePushSettingsSaving) return;
    const baseline = wafflePushConfirmedSettings;
    const currentLabel = String(modal.querySelector('[data-push-device-label]')?.value || getDefaultPushDeviceLabel()).trim();
    const preferences = getPushPreferencesFromModal();
    const changed = !baseline || baseline.deviceLabel !== currentLabel ||
        Object.keys(preferences).some(key => baseline.preferences?.[key] !== preferences[key]);
    button.disabled = !changed;
    button.textContent = changed ? 'Save changes' : 'No changes';
}


function getDefaultPushDeviceLabel() {
    if (
        isWaffleIosDevice()
    ) {
        return 'My iPhone / iPad';
    }

    if (
        /Android/i.test(
            navigator.userAgent ||
            ''
        )
    ) {
        return 'My Android';
    }

    return 'My browser';
}


async function loadWafflePushDeviceState() {
    const subscriptionId =
        getWafflePushSubscriptionId();

    if (!subscriptionId) {
        return {
            registered: false
        };
    }

    try {
        const response =
            await queryAppsScript(
                {
                    action:
                        'get_push_device',
                    subscriptionId
                },
                {
                    maxAttempts: 1,
                    timeoutMs: 20000
                }
            );

        if (!response || response.result !== 'success') {
            throw new Error(response?.error || 'Device status was not confirmed by the server.');
        }

        return (
            response.device ||
            {
                registered: false
            }
        );

    } catch (error) {
        console.warn(
            'Push device state could not be loaded:',
            error
        );

        return { loadFailed: true, subscriptionId };
    }
}


function getWafflePushReadiness(state) {
    const enrolled = !!(state?.registered && state?.enabled);
    const supported = typeof window.Notification === 'function';
    const permission = supported ? Notification.permission : 'unsupported';
    const configReady = isWaffleFirebaseConfigReady();
    const iosInstallReady = !isWaffleIosDevice() || isWaffleStandalone();
    const canEnable = supported && permission !== 'denied' && configReady && iosInstallReady && (!enrolled || permission !== 'granted');
    if (!supported) return { mode: 'unsupported', ready: false, canEnable: false, text: `Unsupported: this browser does not support notifications. ${enrolled ? 'Device registration is active.' : 'Device is not registered.'}` };
    if (permission === 'denied') return { mode: 'permission-blocked', ready: false, canEnable: false, text: `Permission blocked: allow notifications in browser or device settings. ${enrolled ? 'Device registration is active.' : 'Device is not registered.'}` };
    if (permission !== 'granted') return { mode: 'not-enabled', ready: false, canEnable, text: `${enrolled ? 'Not enabled: browser permission has not been granted. Device registration is active.' : 'Not enabled: device registration and browser permission are not active.'}${!configReady ? ' Notifications are not configured for this app yet.' : ''}${!iosInstallReady ? ' Install Waffle House to the iPhone/iPad Home Screen, then open the installed app.' : ''}` };
    if (!enrolled) return { mode: 'not-enabled', ready: false, canEnable, text: `Not enabled: browser permission is granted, but device registration is not active.${!configReady ? ' Notifications are not configured for this app yet.' : ''}${!iosInstallReady ? ' Install Waffle House to the iPhone/iPad Home Screen, then open the installed app.' : ''}` };
    if (!configReady) return { mode: 'not-enabled', ready: false, canEnable: false, text: 'Not enabled: notifications are not configured for this app yet.' };
    if (!iosInstallReady) return { mode: 'not-enabled', ready: false, canEnable: false, text: 'Not enabled: install Waffle House to the iPhone/iPad Home Screen, then open the installed app.' };
    return { mode: 'ready', ready: true, canEnable: false, text: 'Ready: Device registration is active and browser permission is granted. System display has not been verified.' };
}


async function hydrateWaffleNotificationSettings(options = {}) {
    const modal =
        getWafflePushSettingsPanel();
    const hydrationGeneration = ++wafflePushSettingsHydrationGeneration;
    const saveGenerationAtStart = wafflePushSettingsSaveGeneration;
    const savingAtStart = wafflePushSettingsSaving;
    const editGeneration = wafflePushSettingsEditGeneration;
    const subscriptionIdAtStart = getWafflePushSubscriptionId();
    if (wafflePushSettingsDraftSubscriptionId !== subscriptionIdAtStart) {
        wafflePushSettingsDraftSubscriptionId = subscriptionIdAtStart;
        wafflePushSettingsHasLocalEdits = false;
    }
    const preserveLocalEdits = wafflePushSettingsHasLocalEdits;

    const labelInput =
        modal.querySelector(
            '[data-push-device-label]'
        );

    if (labelInput && !labelInput.value && !getWafflePushSubscriptionId()) {
        labelInput.value =
            getDefaultPushDeviceLabel();
    }
    if (!wafflePushSettingsSaving) setWafflePushMessage('Checking this device…', 'info');
    const state =
        await loadWafflePushDeviceState();

    if (hydrationGeneration !== wafflePushSettingsHydrationGeneration || modal !== document.getElementById('waffleNotificationSettingsPanel') || subscriptionIdAtStart !== getWafflePushSubscriptionId()) return;
    if (savingAtStart || wafflePushSettingsSaving || saveGenerationAtStart !== wafflePushSettingsSaveGeneration) return;

    const retryButton = modal.querySelector('[data-push-state-retry]');
    if (state.loadFailed) {
        if (retryButton) retryButton.hidden = false;
        setWafflePushMessage('Couldn\'t check this device. Your choices are kept. Retry to check again.', 'unknown');
        return;
    }
    const retryHadFocus = !modal.hidden &&
        document.activeElement === retryButton;
    if (retryButton) retryButton.hidden = true;

    const enrolled = !!(state.registered && state.enabled);
    const readiness = getWafflePushReadiness(state);
    setWafflePushMessage(readiness.text, readiness.mode);

    const registered = enrolled;

    const enrollmentWrap =
        modal.querySelector(
            '[data-push-enrollment-wrap]'
        );

    const enableButton =
        modal.querySelector(
            '[data-push-enable]'
        );

    const saveButton =
        modal.querySelector(
            '[data-push-save]'
        );

    const testButton =
        modal.querySelector(
            '[data-push-test]'
        );

    const disableButton =
        modal.querySelector(
            '[data-push-disable]'
        );

    if (enrollmentWrap) {
        enrollmentWrap.hidden =
            !!state.registered;
    }

    if (enableButton) {
        enableButton.hidden =
            !readiness.canEnable;
        enableButton.classList.toggle('waffle-push-primary', readiness.canEnable);
    }

    if (saveButton) {
        saveButton.hidden =
            !registered;
        saveButton.classList.toggle('waffle-push-primary', registered && readiness.ready);
    }

    if (testButton) {
        testButton.hidden =
            !readiness.ready;
    }

    if (disableButton) {
        disableButton.hidden =
            !registered;
    }

    if (retryHadFocus) {
        const status = modal.querySelector('[data-push-message]');
        status?.setAttribute('tabindex', '-1');
        status?.focus();
    }

    const canHydrateControls = editGeneration === wafflePushSettingsEditGeneration && !preserveLocalEdits;
    if (canHydrateControls && state.registered && labelInput && state.deviceLabel) {
        labelInput.value =
            state.deviceLabel;
    }

    if (canHydrateControls) {
        applyPushPreferencesToModal(state.preferences);
    }
    if (!wafflePushSettingsSaving) wafflePushConfirmedSettings = state.registered ? {
        deviceLabel: String(state.deviceLabel || getDefaultPushDeviceLabel()).trim(),
        preferences: { ...defaultWafflePushPreferences(), ...(state.preferences || {}) }
    } : null;

    refreshWaffleNotificationButton(
        state
    );
    updateWafflePushSaveButton();
}



async function openWaffleNotificationSettings() {
    const panel = document.getElementById('wh75SettingsPanel');
    if (!panel) return;
    mountWaffleNotificationSettings(panel);
    if (!panel.classList.contains('is-open')) document.querySelector('[data-wh-sitter-settings], [data-wh75-settings]')?.click();
    panel.querySelector('[data-notification-settings-section]').open = true;
}


async function loadWaffleFirebaseMessaging() {
    if (waffleFirebaseMessaging) {
        return {
            messaging:
                waffleFirebaseMessaging,
            api:
                waffleFirebaseMessagingApi
        };
    }

    if (!isWaffleFirebaseConfigReady()) {
        throw new Error(
            'Firebase public configuration is not complete.'
        );
    }

    const appModule =
        await import(
            `https://www.gstatic.com/firebasejs/${WAFFLE_FIREBASE_SDK_VERSION}/firebase-app.js`
        );

    const messagingModule =
        await import(
            `https://www.gstatic.com/firebasejs/${WAFFLE_FIREBASE_SDK_VERSION}/firebase-messaging.js`
        );

    const supported =
        await messagingModule
            .isSupported();

    if (!supported) {
        throw new Error(
            'Firebase web push is not supported in this browser.'
        );
    }

    const config =
        getWaffleFirebaseConfig();

    const firebaseConfig = {
        apiKey:
            config.apiKey,
        authDomain:
            config.authDomain,
        projectId:
            config.projectId,
        messagingSenderId:
            config.messagingSenderId,
        appId:
            config.appId
    };

    waffleFirebaseApp =
        appModule.getApps()
            .length
            ? appModule.getApp()
            : appModule.initializeApp(
                firebaseConfig
            );

    waffleFirebaseMessaging =
        messagingModule.getMessaging(
            waffleFirebaseApp
        );

    waffleFirebaseMessagingApi =
        messagingModule;

    messagingModule.onMessage(
        waffleFirebaseMessaging,
        payload => {
            const data =
                payload &&
                payload.data
                    ? payload.data
                    : {};

            showWaffleForegroundPush(
                data
            );
        }
    );

    messagingModule.onUnregistered(
        waffleFirebaseMessaging,
        () => {
            const subscriptionId =
                getWafflePushSubscriptionId();

            if (subscriptionId) {
                queryAppsScript(
                    {
                        action:
                            'disable_push_device',
                        subscriptionId
                    },
                    {
                        maxAttempts: 1,
                        timeoutMs: 15000,
                        dedupe: false
                    }
                ).catch(() => {});
            }

            setWafflePushSubscriptionId(
                ''
            );

            refreshWaffleNotificationButton();
        }
    );

    return {
        messaging:
            waffleFirebaseMessaging,
        api:
            messagingModule
    };
}


function showWaffleForegroundPush(data) {
    data =
        data &&
        typeof data ===
            'object'
            ? data
            : {};

    const toast =
        document.createElement(
            'button'
        );

    toast.type =
        'button';

    toast.className =
        'waffle-push-toast';

    toast.innerHTML = `
        <strong>
            ${escapeDashboardHtml(data.title || '🐾 Waffle House')}
        </strong>
        <span>
            ${escapeDashboardHtml(data.body || 'Waffle House has an update.')}
        </span>
    `;

    const link =
        String(
            data.link ||
            ''
        );

    if (link) {
        toast.addEventListener(
            'click',
            () => {
                window.location.href =
                    link;
            }
        );
    }

    document.body.appendChild(
        toast
    );

    requestAnimationFrame(
        () =>
            toast.classList.add(
                'is-visible'
            )
    );

    setTimeout(
        refreshWaffleNotificationCentreBadge,
        600
    );

    setTimeout(
        () => {
            toast.classList.remove(
                'is-visible'
            );

            setTimeout(
                () =>
                    toast.remove(),
                250
            );
        },
        6500
    );
}


async function requestWaffleFirebaseFid() {
    if (
        wafflePushRegistrationPromise
    ) {
        return wafflePushRegistrationPromise;
    }

    wafflePushRegistrationPromise =
        (async () => {
            const {
                messaging,
                api
            } =
                await loadWaffleFirebaseMessaging();

            const permission =
                await Notification
                    .requestPermission();

            if (
                permission !==
                'granted'
            ) {
                throw new Error(
                    'Notification permission was not granted.'
                );
            }

            const registration =
                await navigator
                    .serviceWorker
                    .ready;

            return new Promise(
                (resolve, reject) => {
                    let settled =
                        false;

                    const timeout =
                        setTimeout(
                            () => {
                                if (settled) {
                                    return;
                                }

                                settled =
                                    true;

                                unsubscribe();

                                reject(
                                    new Error(
                                        'Firebase registration did not return an installation ID in time.'
                                    )
                                );
                            },
                            20000
                        );

                    const unsubscribe =
                        api.onRegistered(
                            messaging,
                            fid => {
                                if (settled) {
                                    return;
                                }

                                settled =
                                    true;

                                clearTimeout(
                                    timeout
                                );

                                unsubscribe();

                                resolve(
                                    fid
                                );
                            }
                        );

                    api.register(
                        messaging,
                        {
                            vapidKey:
                                getWaffleFirebaseConfig()
                                    .vapidKey,
                            serviceWorkerRegistration:
                                registration
                        }
                    ).catch(error => {
                        if (settled) {
                            return;
                        }

                        settled =
                            true;

                        clearTimeout(
                            timeout
                        );

                        unsubscribe();

                        reject(
                            error
                        );
                    });
                }
            );
        })();

    try {
        return await wafflePushRegistrationPromise;
    } finally {
        wafflePushRegistrationPromise =
            null;
    }
}


async function enableWafflePushNotifications() {
    const modal =
        getWafflePushSettingsPanel();

    const button =
        modal.querySelector(
            '[data-push-enable]'
        );

    if (
        !isWaffleFirebaseConfigReady()
    ) {
        setWafflePushMessage(
            'Complete waffle-firebase-config.js before enabling notifications.',
            'error'
        );
        return;
    }

    if (
        isWaffleIosDevice() &&
        !isWaffleStandalone()
    ) {
        setWafflePushMessage(
            'Install Waffle House to the iPhone/iPad Home Screen first, then enable notifications from the installed app.',
            'warning'
        );
        return;
    }

    const enrollmentCode =
        String(
            modal
                .querySelector(
                    '[data-push-enrollment-code]'
                )
                ?.value ||
            ''
        ).trim();

    const existingId =
        getWafflePushSubscriptionId();

    if (
        !existingId &&
        !enrollmentCode
    ) {
        setWafflePushMessage(
            'Enter the private notification setup code.',
            'error'
        );
        return;
    }

    if (button) {
        button.disabled =
            true;

        button.textContent =
            'Enabling…';
    }

    try {
        const fid =
            await requestWaffleFirebaseFid();

        const response =
            await queryAppsScript(
                {
                    action:
                        'register_push_device',
                    subscriptionId:
                        existingId,
                    fid,
                    enrollmentCode,
                    deviceLabel:
                        String(
                            modal
                                .querySelector(
                                    '[data-push-device-label]'
                                )
                                ?.value ||
                            getDefaultPushDeviceLabel()
                        ).trim(),
                    platform:
                        navigator.platform ||
                        '',
                    userAgent:
                        navigator.userAgent ||
                        '',
                    preferences:
                        getPushPreferencesFromModal()
                },
                {
                    maxAttempts: 2,
                    timeoutMs: 30000,
                    dedupe: false
                }
            );

        setWafflePushSubscriptionId(
            response.subscriptionId
        );

        setWafflePushMessage(
            'Notifications are enabled on this device.',
            'success'
        );

        await hydrateWaffleNotificationSettings();

    } catch (error) {
        console.error(
            'Push enable failed:',
            error
        );

        setWafflePushMessage(
            error.message ||
            String(error),
            'error'
        );

    } finally {
        if (button) {
            button.disabled =
                false;

            button.textContent =
                'Enable this device';
        }
    }
}


async function saveWafflePushPreferences() {
    const modal =
        getWafflePushSettingsPanel();

    const subscriptionId =
        getWafflePushSubscriptionId();

    if (!subscriptionId) {
        setWafflePushMessage(
            'Enable notifications on this device first.',
            'error'
        );
        return;
    }

    const labelInput = modal.querySelector('[data-push-device-label]');
    const payload = {
        action: 'update_push_preferences',
        subscriptionId,
        deviceLabel: String(labelInput?.value || getDefaultPushDeviceLabel()).trim(),
        preferences: getPushPreferencesFromModal()
    };
    const submittedSubscriptionId = subscriptionId;
    const submittedModal = modal;
    const baseline = wafflePushConfirmedSettings;
    const changed = !baseline || baseline.deviceLabel !== payload.deviceLabel ||
        Object.keys(payload.preferences).some(key => baseline.preferences?.[key] !== payload.preferences[key]);
    if (!changed) {
        setWafflePushMessage('No preference changes to save.', 'info');
        return;
    }
    if (wafflePushSettingsSaving) return;
    const saveButton = modal.querySelector('[data-push-save]');
    const generation = wafflePushSettingsEditGeneration;
    wafflePushSettingsSaveGeneration += 1;
    wafflePushSettingsSaving = true;
    if (saveButton) { saveButton.disabled = true; saveButton.setAttribute('aria-busy', 'true'); saveButton.textContent = 'Saving…'; }
    setWafflePushMessage('Saving notification preferences…', 'info');
    try {
        const response = await queryAppsScript(
            {
                ...payload
            },
            {
                maxAttempts: 2,
                timeoutMs: 25000,
                dedupe: false
            }
        );

        if (submittedModal !== document.getElementById('waffleNotificationSettingsPanel') || submittedSubscriptionId !== getWafflePushSubscriptionId()) return;
        if (response?.result !== 'success') throw new Error(response?.error || 'The server did not confirm the preference save.');
        wafflePushConfirmedSettings = { deviceLabel: payload.deviceLabel, preferences: { ...payload.preferences } };

        if (generation === wafflePushSettingsEditGeneration) {
            wafflePushSettingsHasLocalEdits = false;
            setWafflePushMessage('Notification preferences saved.', 'success');
        }
        else setWafflePushMessage('Saved the submitted preferences. Newer edits are still unsaved.', 'info');

    } catch (error) {
        if (submittedModal !== document.getElementById('waffleNotificationSettingsPanel') || submittedSubscriptionId !== getWafflePushSubscriptionId()) return;
        setWafflePushMessage(
            error.message ||
            String(error),
            'error'
        );
    } finally {
        wafflePushSettingsSaving = false;
        if (saveButton) saveButton.removeAttribute('aria-busy');
        updateWafflePushSaveButton();
    }
}


async function sendWafflePushTest() {
    const subscriptionId =
        getWafflePushSubscriptionId();

    if (!subscriptionId) {
        setWafflePushMessage(
            'Enable notifications first.',
            'error'
        );
        return;
    }

    setWafflePushMessage(
        'Sending a test notification…',
        'info'
    );

    try {
        await queryAppsScript(
            {
                action:
                    'send_test_push',
                subscriptionId
            },
            {
                maxAttempts: 1,
                timeoutMs: 30000,
                dedupe: false
            }
        );

        setWafflePushMessage(
            'The server accepted the test notification. Check this device separately to confirm system display.',
            'success'
        );

    } catch (error) {
        setWafflePushMessage(
            error.message ||
            String(error),
            'error'
        );
    }
}


async function disableWafflePushNotifications() {
    const subscriptionId =
        getWafflePushSubscriptionId();

    if (!subscriptionId) {
        return;
    }

    try {
        await queryAppsScript(
            {
                action:
                    'disable_push_device',
                subscriptionId
            },
            {
                maxAttempts: 1,
                timeoutMs: 20000,
                dedupe: false
            }
        );

        try {
            const loaded =
                await loadWaffleFirebaseMessaging();

            await loaded.api
                .unregister(
                    loaded.messaging
                );
        } catch (_) {}

        setWafflePushSubscriptionId(
            ''
        );

        setWafflePushMessage(
            'Notifications are disabled on this device.',
            'success'
        );

        await hydrateWaffleNotificationSettings();

    } catch (error) {
        setWafflePushMessage(
            error.message ||
            String(error),
            'error'
        );
    }
}


function initialiseWafflePushUi() {
    ensureWaffleNotificationButton();

    if (
        getWafflePushSubscriptionId() &&
        isWaffleFirebaseConfigReady() &&
        typeof window.Notification === 'function' &&
        Notification.permission ===
            'granted'
    ) {
        /*
         * Refresh FID registration on startup. FCM can rotate the FID;
         * register() + onRegistered() keeps our Apps Script record fresh.
         */
        requestWaffleFirebaseFid()
            .then(fid =>
                queryAppsScript(
                    {
                        action:
                            'register_push_device',
                        subscriptionId:
                            getWafflePushSubscriptionId(),
                        fid,
                        deviceLabel:
                            getDefaultPushDeviceLabel(),
                        platform:
                            navigator.platform ||
                            '',
                        userAgent:
                            navigator.userAgent ||
                            '',
                        preferences:
                            undefined
                    },
                    {
                        maxAttempts: 1,
                        timeoutMs: 20000,
                        dedupe: false
                    }
                )
            )
            .catch(error =>
                console.warn(
                    'Push registration refresh skipped:',
                    error
                )
            );
    }
}


window.WAFFLE_DIRECTORY_PROFILE_NAV = window.WAFFLE_DIRECTORY_PROFILE_NAV || { selectionVersion: 0 };
window.WAFFLE_DIRECTORY_PROFILE_NAV.startupSelectionVersion = window.WAFFLE_DIRECTORY_PROFILE_NAV.startupSelectionVersion ?? window.WAFFLE_DIRECTORY_PROFILE_NAV.selectionVersion;
const directoryProfileStartupSelectionVersion = window.WAFFLE_DIRECTORY_PROFILE_NAV.startupSelectionVersion;
window.WAFFLE_DIRECTORY_PROFILE_NAV.invalidate = function() {
    this.selectionVersion++;
    return this.selectionVersion;
};
window.WAFFLE_DIRECTORY_PROFILE_NAV.isCurrent = function(version) {
    return this.selectionVersion === version;
};
document.addEventListener('click', event => {
    if (!event.isTrusted) return;
    if (WAFFLE_PAGE === 'directory' && event.target?.closest?.('[data-open-directory-profile], [data-v1082-stay-tab], #directoryBackToGuestsBtn')) {
        window.WAFFLE_DIRECTORY_PROFILE_NAV.invalidate();
    }
}, true);

function maybeOpenDirectoryPushDeepLink() {
    if (WAFFLE_PAGE !== 'directory') return;
    const params = new URLSearchParams(window.location.search);
    const stayKey = String(params.get('stayKey') || '').trim();
    const stayId = String(params.get('stayId') || '').trim();
    const dogId = String(params.get('dogId') || '').trim();
    if (!stayKey) return;
    const selectionVersion = directoryProfileStartupSelectionVersion;
    if (stayId && dogId && window.WAFFLE_DIRECTORY_PROFILE_NAV.isCurrent(selectionVersion)) {
        // Today and notification links both carry exact IDs. Start the shared
        // profile read while the directory resolves which card to open.
        const identity = document.createElement('div');
        Object.assign(identity.dataset, { directoryStayKey: stayKey, directoryStayId: stayId, directoryDogId: dogId });
        if (getDirectoryProfileReadIdentity(identity).valid) {
            void window.WAFFLE_CARE_PROFILE_READS?.read(identity).catch(() => {});
        }
    }
    const finishNavigationLoader = () => window.dispatchEvent(new Event('waffle:pet-link-settled'));

    const clearLinkMessage = () => document.querySelector('[data-directory-push-link-status]')?.remove();
    const showLinkMessage = () => {
        const roster = document.getElementById('directory-roster-summary');
        if (!roster || roster.querySelector('[data-directory-push-link-status]')) return;
        const message = document.createElement('span');
        message.dataset.directoryPushLinkStatus = 'true';
        message.setAttribute('role', 'status');
        message.textContent = 'The linked stay could not be opened. Find the guest by Dog ID or refresh the list.';
        roster.appendChild(message);
    };
    const attemptOpen = () => {
        if (!window.WAFFLE_DIRECTORY_PROFILE_NAV.isCurrent(selectionVersion)) return false;
        const card = getDirectoryProfileCard(stayKey, stayId, dogId, true);
        if (!card) return false;
        clearLinkMessage();
        openDirectoryGuestProfile(card, { instant: true }).catch(error => console.error(error));
        return true;
    };

    if (attemptOpen()) {
        finishNavigationLoader();
        return;
    }
    const observer = new MutationObserver(() => {
        const selectionChanged = !window.WAFFLE_DIRECTORY_PROFILE_NAV.isCurrent(selectionVersion);
        if (selectionChanged || attemptOpen()) finish();
    });
    const timer = setTimeout(() => {
        finish();
        if (window.WAFFLE_DIRECTORY_PROFILE_NAV.isCurrent(selectionVersion) && !attemptOpen()) showLinkMessage();
    }, 10000);
    function finish() {
        observer.disconnect();
        clearTimeout(timer);
        finishNavigationLoader();
    }
    observer.observe(document.querySelector('.directory-dashboard-fused') || document.body, {
        childList: true, subtree: true
    });
}

let waffleDeferredInstallPrompt = null;
let waffleActiveNetworkRequests = 0;

function isWaffleStandalone() {
    return (
        window.matchMedia &&
        window
            .matchMedia(
                '(display-mode: standalone)'
            )
            .matches
    ) ||
    window.navigator.standalone === true;
}


function isWaffleIosDevice() {
    const ua =
        navigator.userAgent ||
        '';

    return (
        /iphone|ipad|ipod/i.test(ua) ||
        (
            navigator.platform ===
                'MacIntel' &&
            navigator.maxTouchPoints > 1
        )
    );
}


function ensureWaffleConnectionStatus() {
    let status =
        document.getElementById(
            'waffleConnectionStatus'
        );

    if (status) return status;

    status =
        document.createElement(
            'div'
        );

    status.id =
        'waffleConnectionStatus';

    status.className =
        'waffle-connection-status';

    status.setAttribute(
        'role',
        'status'
    );

    status.setAttribute(
        'aria-live',
        'polite'
    );

    const header =
        document.querySelector(
            '.calendar-header-branding'
        );

    if (header) {
        header.appendChild(status);
    } else {
        document.body.appendChild(status);
    }

    return status;
}


function setWaffleConnectionStatus(
    mode,
    label
) {
    const status =
        ensureWaffleConnectionStatus();

    status.dataset.mode =
        mode || 'live';

    if (label) {
        status.textContent =
            label;
        return;
    }

    if (mode === 'offline') {
        status.textContent =
            '● Offline · saved data';
        return;
    }

    if (mode === 'updating') {
        status.textContent =
            '↻ Updating';
        return;
    }

    status.textContent =
        '● Live';
}


function beginWaffleNetworkActivity() {
    waffleActiveNetworkRequests++;

    if (navigator.onLine !== false) {
        setWaffleConnectionStatus(
            'updating'
        );
    }
}


function endWaffleNetworkActivity() {
    waffleActiveNetworkRequests =
        Math.max(
            0,
            waffleActiveNetworkRequests - 1
        );

    if (
        waffleActiveNetworkRequests === 0
    ) {
        setWaffleConnectionStatus(
            navigator.onLine === false
                ? 'offline'
                : 'live'
        );
    }
}


function ensureWaffleInstallButton() {
    if (isWaffleStandalone()) {
        return null;
    }

    let button =
        document.getElementById(
            'waffleInstallButton'
        );

    if (button) return button;

    button =
        document.createElement(
            'button'
        );

    button.id =
        'waffleInstallButton';

    button.type =
        'button';

    button.className =
        'waffle-install-button';

    button.innerHTML =
        '<span aria-hidden="true">⬇️</span><span>Install</span>';

    button.hidden =
        true;

    const header =
        document.querySelector(
            '.calendar-header-branding'
        );

    if (header) {
        const theme =
            document.getElementById(
                'themeToggle'
            );

        if (
            theme &&
            theme.parentNode === header
        ) {
            header.insertBefore(
                button,
                theme
            );
        } else {
            header.appendChild(button);
        }
    }

    return button;
}


function showWaffleIosInstallGuide() {
    let modal =
        document.getElementById(
            'waffleInstallGuide'
        );

    if (!modal) {
        modal =
            document.createElement(
                'div'
            );

        modal.id =
            'waffleInstallGuide';

        modal.className =
            'waffle-install-guide';

        modal.innerHTML = `
            <div
                class="waffle-install-guide-card"
                role="dialog"
                aria-modal="true"
                aria-labelledby="waffleInstallGuideTitle">
                <button
                    type="button"
                    class="waffle-install-guide-close"
                    aria-label="Close install instructions">
                    ×
                </button>

                <div class="waffle-install-guide-icon">🐾</div>

                <h3 id="waffleInstallGuideTitle">
                    Add Waffle House to your Home Screen
                </h3>

                <ol>
                    <li>Tap the browser <strong>Share</strong> button.</li>
                    <li>Choose <strong>Add to Home Screen</strong>.</li>
                    <li>Tap <strong>Add</strong>.</li>
                </ol>

                <p>
                    It will open as a standalone Waffle House app after installation.
                </p>
            </div>
        `;

        document.body.appendChild(
            modal
        );

        modal
            .querySelector(
                '.waffle-install-guide-close'
            )
            ?.addEventListener(
                'click',
                () => {
                    modal.hidden =
                        true;
                }
            );

        modal.addEventListener(
            'click',
            event => {
                if (
                    event.target ===
                    modal
                ) {
                    modal.hidden =
                        true;
                }
            }
        );
    }

    modal.hidden = false;
}


async function handleWaffleInstallClick() {
    if (waffleDeferredInstallPrompt) {
        try {
            waffleDeferredInstallPrompt.prompt();

            await waffleDeferredInstallPrompt
                .userChoice;

        } catch (error) {
            console.warn(
                'Install prompt failed:',
                error
            );
        }

        waffleDeferredInstallPrompt =
            null;

        const button =
            document.getElementById(
                'waffleInstallButton'
            );

        if (button) {
            button.hidden =
                true;
        }

        return;
    }

    if (isWaffleIosDevice()) {
        showWaffleIosInstallGuide();
    }
}


function initialiseWafflePwaUi() {
    document.documentElement
        .classList
        .toggle(
            'waffle-standalone',
            isWaffleStandalone()
        );

    const installButton =
        ensureWaffleInstallButton();

    installButton
        ?.addEventListener(
            'click',
            handleWaffleInstallClick
        );

    /*
     * iOS Safari does not expose beforeinstallprompt.
     * Keep the install button available there so the user can
     * open the Add to Home Screen instructions.
     */
    if (
        installButton &&
        isWaffleIosDevice() &&
        !isWaffleStandalone()
    ) {
        installButton.hidden =
            false;
    }

    setWaffleConnectionStatus(
        navigator.onLine === false
            ? 'offline'
            : 'live'
    );
}


function registerWaffleServiceWorker() {
    if (
        !('serviceWorker' in navigator)
    ) {
        return;
    }

    window.addEventListener(
        'load',
        () => {
            navigator
                .serviceWorker
                .register(
                    './service-worker.js?v=11.0.5',
                    {
                        scope: './'
                    }
                )
                .then(registration => {
                    registration
                        .update()
                        .catch(() => {});
                })
                .catch(error => {
                    console.warn(
                        'Waffle service worker registration failed:',
                        error
                    );
                });
        }
    );
}


window.addEventListener(
    'beforeinstallprompt',
    event => {
        event.preventDefault();

        waffleDeferredInstallPrompt =
            event;

        const button =
            ensureWaffleInstallButton();

        if (button) {
            button.hidden =
                false;
        }
    }
);


window.addEventListener(
    'appinstalled',
    () => {
        waffleDeferredInstallPrompt =
            null;

        const button =
            document.getElementById(
                'waffleInstallButton'
            );

        if (button) {
            button.hidden =
                true;
        }

        document.documentElement
            .classList
            .add(
                'waffle-standalone'
            );
    }
);


window.addEventListener(
    'online',
    () => {
        setWaffleConnectionStatus(
            'live'
        );

        /*
         * Revalidate the active operational page after connectivity
         * returns. Existing per-page freshness/dedupe guards remain.
         */
        if (WAFFLE_PAGE === 'directory') {
            directoryConsolidatedLastFetch =
                0;

            if (document.visibilityState !== 'hidden') {
                loadGuestDirectoryConsolidated({
                    quiet: true
                }).catch(() => {});
            }
        } else if (
            WAFFLE_PAGE ===
            'reminders'
        ) {
            loadRemindersNotes()
                .catch(() => {});
        } else if (
            WAFFLE_PAGE ===
            'audit'
        ) {
            loadAuditLog()
                .catch(() => {});
        } else if (
            WAFFLE_PAGE ===
            'calendar'
        ) {
            syncSpreadsheetData()
                .catch(() => {});
        }
    }
);


window.addEventListener(
    'offline',
    () => {
        setWaffleConnectionStatus(
            'offline'
        );
    }
);


registerWaffleServiceWorker();


    const APPS_SCRIPT_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbwn4HL49K9c3AZbXJRUjPw3UYWxJt8DmqXwMnTytyqdSstj3ZIJwWdDEC2IsBjetOf3pw/exec';

    // Let the first spreadsheet read overlap script loading. Only Calendar/Home consumes it.
    let startupBoardingRead = WAFFLE_PAGE === 'calendar'
        ? (calendarViewUsesPostgres() ? readCalendarBookingCsv() : fetchSpreadsheetCsv()) : null;
    startupBoardingRead?.catch(() => {}); // The initial sync handles rejection once the UI is mounted.

    let globalCalendar = null;
    let dailyCapacityCounts = {};
    let auditLogRecords = [];
    let remindersNotesRecords = [];
    let activeReminderNoteId = null;
    let activeReminderUpdatedAt;
    let directoryPhotoRecordsCache = {};
    let directoryIntakeStatusCache = {};
    const directoryIntakeReads = new Map();
    const directoryIntakeStatusFreshness = new Map();
    let directoryLegacyIntakeCache = {};
    let directoryLegacyIntakeCacheLastFetch = 0;
    let activeDirectoryEditContext = null; 
    const directoryProfileEditDrafts = new Map();
    const belongingsItemDrafts = new Map();
    let isUpdatingDropdowns = false; 
    let selectedClickDateStr = ""; 
    let activeEditingEvent = null; 
    let activeEditingPotentialId = null;
    let activeEditingPotential = null;
    let belongingsRecordsCache = {};
    let belongingsUploadInProgress = false;
    // Keep uncertain uploads only in memory. A token is the server-side
    // idempotency/status handle; retaining it prevents a late success from
    // being mistaken for a failed upload and submitted a second time.
    const uncertainBelongingsPhotoUploads = new Map();
    const hostedPendingPhotoConfirmations = new Map();
    // Hosted iframe sessions and their selected image bytes stay in page memory
    // only. The iframe remains mounted while hidden so its prepared upload can
    // resume without asking the user to select the photos again.
    const hostedPhotoSessions = new Map();
    let belongingsCameraStream = null;
    let belongingsCameraCard = null;
    let hostedBelongingsPhotoContext = null;

    const BELONGINGS_ITEMS = [
        { key: 'waterBowls', label: 'Water Bowls', placeholder: 'e.g. 2 stainless steel bowls, one marked BLUE' },
        { key: 'foodBowls', label: 'Food Bowls', placeholder: 'e.g. 1 slow-feeder bowl, grey silicone' },
        { key: 'blankets', label: 'Blankets', placeholder: 'e.g. 2 fleece blankets, blue and white' },
        { key: 'beds', label: 'Beds', placeholder: 'e.g. Large round bed with grey cover' },
        { key: 'petCrates', label: 'Pet Crates', placeholder: 'e.g. Black folding crate, medium size' },
        { key: 'toys', label: 'Toys', placeholder: 'e.g. Red Kong, rope toy and tennis ball' },
        { key: 'leadsHarnesses', label: 'Leads / Harnesses', placeholder: 'e.g. Purple harness and black lead' },
        { key: 'medication', label: 'Medication', placeholder: 'e.g. Labelled container in zip-lock bag' },
        { key: 'other', label: 'Other', placeholder: 'Anything else the owner supplied' }
    ];


    const CARE_SAFETY_FLAGS = [
        { key: 'escapeRisk', label: 'Escape Risk', icon: '🚪', brandIcon: "checkout", className: 'risk-escape' },
        { key: 'foodAllergy', label: 'Food Allergy', icon: '⚠️', brandIcon: "alert", className: 'risk-allergy' },
        { key: 'medicated', label: 'Medicated', icon: '💊', brandIcon: "medicine", className: 'risk-medicated' },
        { key: 'separationAnxiety', label: 'Separation Anxiety', icon: '😟', brandIcon: "heart", className: 'risk-anxiety' },
        { key: 'weightManagement', label: 'Weight Management', icon: '⚖️', brandIcon: "scale", className: 'risk-weight' }
    ];


    const INTAKE_ATTRIBUTE_UI_GROUPS = [
        {
            title: 'Owner & Emergency',
            fields: [
                { key: 'emergencyContact', label: 'Emergency Contact' },
                { key: 'emergencyPhone', label: 'Emergency Phone' },
                { key: 'preferredContactMethod', label: 'Preferred Contact Method', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Dog Information',
            fields: [
                { key: 'age', label: 'Age' },
                { key: 'weight', label: 'Weight' },
                { key: 'sex', label: 'Sex', type: 'sex' },
                { key: 'desexed', label: 'Desexed', type: 'yesno' },
                { key: 'vaccinated', label: 'Vaccinated', type: 'yesno' },
                { key: 'microchipped', label: 'Microchipped', type: 'yesno' },
                { key: 'weightManagement', label: 'Weight Management', type: 'yesno' },
                { key: 'vaccinationDetails', label: 'Vaccination Details', type: 'textarea', enhanced: true },
                { key: 'fleaTickTreatment', label: 'Flea and Tick Treatment', type: 'textarea', enhanced: true },
                { key: 'fleaTickValidUntil', label: 'Flea and Tick Protection Until', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Behaviour & Personality',
            fields: [
                { key: 'friendlyDogs', label: 'Friendly with Dogs', type: 'yesno' },
                { key: 'friendlyCats', label: 'Friendly with Cats', type: 'yesno' },
                { key: 'friendlyChildren', label: 'Friendly with Children', type: 'yesno' },
                { key: 'friendlyStrangers', label: 'Friendly with Strangers', type: 'yesno' },
                { key: 'separationAnxiety', label: 'Separation Anxiety', type: 'yesno' },
                { key: 'aggression', label: 'Aggression', type: 'yesno' },
                { key: 'foodAggression', label: 'Food Aggression', type: 'yesno' },
                { key: 'escapeAttempts', label: 'Escape Attempts', type: 'yesno' },
                { key: 'indoorAccidents', label: 'Indoor Accidents', type: 'yesno' },
                { key: 'chewingFurniture', label: 'Chewing Furniture', type: 'yesno' },
                { key: 'triggersFears', label: 'Triggers or Fears', type: 'textarea', wide: true },
                { key: 'aggressionDetails', label: 'Aggression or Bite History', type: 'textarea', enhanced: true },
                { key: 'possessiveToysFood', label: 'Possessive of Toys or Food', type: 'textarea', enhanced: true },
                { key: 'barkingIndoors', label: 'Barking Indoors', type: 'textarea', enhanced: true },
                { key: 'unfamiliarDogsInteraction', label: 'Interaction with Unfamiliar Dogs', type: 'textarea', enhanced: true },
                { key: 'handlingTips', label: 'Handling Tips', type: 'textarea', enhanced: true },
                { key: 'favouriteActivities', label: 'Favourite Activities', type: 'textarea', enhanced: true },
                { key: 'additionalHandlingInstructions', label: 'Additional Handling Instructions', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Feeding',
            fields: [
                { key: 'foodBrandType', label: 'Food Brand / Type' },
                { key: 'feedingTimes', label: 'Feeding Times' },
                { key: 'foodAmount', label: 'Food Amount', type: 'textarea', wide: true },
                { key: 'allowedTreats', label: 'Allowed Treats', type: 'yesno' },
                { key: 'foodAllergies', label: 'Food Allergies', type: 'textarea', wide: true },
                { key: 'approvedTreats', label: 'Approved Treats and Restrictions', type: 'textarea', enhanced: true },
                { key: 'otherFeedingInstructions', label: 'Other Feeding Instructions', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Walking',
            fields: [
                { key: 'walksPerDay', label: 'Walks per Day' },
                { key: 'walkDuration', label: 'Walk Duration' },
                { key: 'offLeashAllowed', label: 'Off-Leash Allowed', type: 'yesno' },
                { key: 'pullsOnLeash', label: 'Pulls on Leash', type: 'yesno' },
                { key: 'preferredWalkTiming', label: 'Preferred Walk Timing', type: 'textarea', enhanced: true },
                { key: 'walkingEquipment', label: 'Walking Equipment', type: 'textarea', enhanced: true },
                { key: 'outdoorRestrictions', label: 'Outdoor Restrictions', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Medical',
            fields: [
                { key: 'medicalConditions', label: 'Medical Conditions', type: 'textarea', wide: true },
                { key: 'medicationInstructions', label: 'Medication Instructions', type: 'textarea', wide: true },
                { key: 'regularVetClinic', label: 'Regular Vet Clinic' },
                { key: 'vetPhone', label: 'Vet Phone' },
                { key: 'petInsurance', label: 'Pet Insurance', type: 'textarea', enhanced: true },
                { key: 'insuranceDetails', label: 'Insurance Details', type: 'textarea', enhanced: true },
                { key: 'insuranceNumber', label: 'Insurance Number', enhanced: true },
                { key: 'emergencyVet', label: 'Emergency Vet', type: 'textarea', enhanced: true },
                { key: 'medicalEmergencyInstructions', label: 'Medical Emergency Instructions', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Sleeping & Home Routine',
            fields: [
                { key: 'sleepLocation', label: 'Where Dog Sleeps', type: 'textarea', wide: true },
                { key: 'crateTrained', label: 'Crate Trained', type: 'yesno' },
                { key: 'canBeLeftAlone', label: 'Can Be Left Alone', type: 'yesno' },
                { key: 'aloneDuration', label: 'If Yes, How Long?', wide: true },
                { key: 'ownBedCrateProvided', label: 'Own Bed or Crate Provided', type: 'textarea', enhanced: true },
                { key: 'houseTrained', label: 'House-Trained', type: 'textarea', enhanced: true },
                { key: 'toiletBreakFrequency', label: 'Toilet Break Frequency', type: 'textarea', enhanced: true },
                { key: 'couchAllowed', label: 'Couch Allowed', type: 'textarea', enhanced: true },
                { key: 'stairsSafe', label: 'Stairs Safe', type: 'textarea', enhanced: true },
                { key: 'indoorRoutine', label: 'Indoor Routine', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Grooming & Transport',
            fields: [
                { key: 'needsBrushing', label: 'Needs Brushing', type: 'textarea', enhanced: true },
                { key: 'brushingInstructions', label: 'Brushing Instructions', type: 'textarea', enhanced: true },
                { key: 'needsBathing', label: 'Needs Bathing', type: 'textarea', enhanced: true },
                { key: 'bathingInstructions', label: 'Bathing Instructions', type: 'textarea', enhanced: true },
                { key: 'dryingInstructions', label: 'Drying Instructions', type: 'textarea', enhanced: true },
                { key: 'otherGroomingCare', label: 'Other Grooming Care', type: 'textarea', enhanced: true },
                { key: 'enjoysCarRides', label: 'Enjoys Car Rides', type: 'textarea', enhanced: true },
                { key: 'transportPermission', label: 'Transport Permission', type: 'textarea', enhanced: true },
                { key: 'carTravelMethod', label: 'Car Travel Method', type: 'textarea', enhanced: true },
                { key: 'transportRestrictions', label: 'Transport Restrictions', type: 'textarea', enhanced: true }
            ]
        },
        {
            title: 'Commands & Other Instructions',
            fields: [
                { key: 'commandComeHere', label: 'Come Here', type: 'textarea', enhanced: true },
                { key: 'commandDropIt', label: 'Drop It', type: 'textarea', enhanced: true },
                { key: 'commandSit', label: 'Sit', type: 'textarea', enhanced: true },
                { key: 'commandLeaveIt', label: 'Leave It', type: 'textarea', enhanced: true },
                { key: 'commandDown', label: 'Down', type: 'textarea', enhanced: true },
                { key: 'commandHeel', label: 'Heel', type: 'textarea', enhanced: true },
                { key: 'commandStayWait', label: 'Stay / Wait', type: 'textarea', enhanced: true },
                { key: 'commandOther', label: 'Other Commands', type: 'textarea', enhanced: true },
                { key: 'additionalInstructions', label: 'Additional Instructions', type: 'textarea', enhanced: true }
            ]
        }
    ];




    const DIRECTORY_PROFILE_SECONDARY_TABS = [
        {
            key: 'foodWalks', label: 'Food & Walks', icon: '🥣',
            groups: ['Feeding', 'Walking']
        },
        {
            key: 'behaviour', label: 'Behaviour', icon: '🧠',
            groups: ['Behaviour & Personality', 'Commands & Other Instructions']
        },
        {
            key: 'healthHome', label: 'Health & Home', icon: '🩺',
            groups: ['Owner & Emergency', 'Dog Information', 'Medical', 'Sleeping & Home Routine', 'Grooming & Transport']
        },
        {
            key: 'safety', label: 'Safety', icon: '🛡️',
            groups: []
        }
    ].map(tab => ({
        ...tab,
        fields: INTAKE_ATTRIBUTE_UI_GROUPS.filter(group => tab.groups.includes(group.title))
            .flatMap(group => group.fields.map(field => field.key))
    }));

    // Keep blank descriptive fields out of the way while leaving care and safety
    // instructions directly visible in the editor.
    const DIRECTORY_PROFILE_OPTIONAL_FIELDS = new Set([
        'age', 'weight', 'sex', 'allowedTreats'
    ]);

    function directoryCareEditorGroupFields(group, tab, attributes) {
        const fields = (group?.fields || []).filter(field => tab.fields.includes(field.key));
        const optional = fields.filter(field =>
            (field.enhanced || DIRECTORY_PROFILE_OPTIONAL_FIELDS.has(field.key)) && !String(attributes?.[field.key] ?? '').trim()
        );
        const optionalKeys = new Set(optional.map(field => field.key));
        return {
            visible: fields.filter(field => !optionalKeys.has(field.key)),
            optional
        };
    }

    let careRiskRecordsCache = {};

    function getLocalTodayDateString() {
        const tzOffset = (new Date()).getTimezoneOffset() * 60000; 
        return (new Date(Date.now() - tzOffset)).toISOString().split('T')[0];
    }

    let waffleLayoutResizeTimer = null;
    window.addEventListener('resize', function() {
        clearTimeout(waffleLayoutResizeTimer);
        waffleLayoutResizeTimer = setTimeout(function() {
            if (globalCalendar) {
                globalCalendar.updateSize();
            }
        }, 120);
    });

    window.addEventListener('pageshow', function(event) {
        console.log(
            '[Waffle House] pageshow',
            { persisted: !!event.persisted, time: new Date().toISOString() }
        );
    });

    window.addEventListener('beforeunload', function() {
        console.log('[Waffle House] browser page is unloading');
    });

    function initialiseMobileDashboardLayout() {
        const panel =
            document.getElementById(
                'calendarTabPanel'
            );

        if (panel) {
            panel.classList.remove(
                'mobile-dashboards-collapsed'
            );
        }
    }


    document.addEventListener('DOMContentLoaded', function() {
        initialiseWafflePwaUi();
        initialiseWafflePushUi();
        initialiseV101Polish();
        maybeOpenDirectoryPushDeepLink();
        initialiseMobileDashboardLayout();
        ensureV10QuickAdd();

        setTimeout(
            handleV10ActionDeepLink,
            120
        );

        const cachedData = localStorage.getItem('boardingDataCache');

        if (
            WAFFLE_PAGE === 'calendar' &&
            cachedData
        ) {
            parseCSVToEvents(cachedData);
        }

        const jumpYearSelect = document.getElementById('jumpYear');

        if (WAFFLE_PAGE === 'calendar') {
        const currentYear = new Date().getFullYear();
        for (let y = currentYear - 2; y <= currentYear + 3; y++) {
            const opt = document.createElement('option'); opt.value = y; opt.innerText = y;
            if (y === currentYear) opt.selected = true;
            jumpYearSelect.appendChild(opt);
        }
        document.getElementById('jumpMonth').value = String(new Date().getMonth()).padStart(2, '0');

        const calendarEl = document.getElementById('calendar');
        globalCalendar = new FullCalendar.Calendar(calendarEl, {
            initialView: 'dayGridMonth',
            displayEventTime: false, 
            height: 'auto',
            headerToolbar: { left: 'prev,next today', center: 'title', right: '' },
            allDaySlot: true,
            selectable: true,
            
            datesSet: function(info) {
                applyCurrentSearchFilter();
                if (!isUpdatingDropdowns) {
                    const viewCurrentDate = globalCalendar.getDate();
                    document.getElementById('jumpMonth').value = String(viewCurrentDate.getMonth()).padStart(2, '0');
                    document.getElementById('jumpYear').value = viewCurrentDate.getFullYear();
                }
            },
            
            dateClick: function(info) {
                openPalzCalendarDay(info.dateStr, info.dayEl.querySelector('.fc-daygrid-day-number'));
            },

            eventClick: function(info) {
                if (info.event.extendedProps.isPotential) {
                    openEditPotentialModal(info.event);
                } else if (info.event.extendedProps.isMeetGreet) {
                    openV10MeetGreetView(info.event);
                } else {
                    routeToDatabaseCell(info.event.extendedProps.editLink, 'B', info.event.title);
                }
            },

            events: function(info, successCallback, failureCallback) {
                const csvText = localStorage.getItem('boardingDataCache') || "";
                const spreadsheetEvents = parseCSVToEvents(csvText);
                const localMeets = getLocalArray('temporaryMeetGreets');
                const localPotentials = getLocalArray('temporaryPotentialStays');
                const localConfirmed = getLocalArray('temporaryConfirmedStays');

                localPotentials.forEach(addLocalEventCapacity);
                localConfirmed.forEach(addLocalEventCapacity);

                const allCalendarEvents =
                    typeof v1104ComposeCalendarEvents === 'function'
                        ? v1104ComposeCalendarEvents(
                            spreadsheetEvents,
                            localMeets,
                            localPotentials,
                            localConfirmed
                          )
                        : spreadsheetEvents.concat(
                            localMeets,
                            localPotentials,
                            localConfirmed
                          );

                if (typeof v110ApplyEffectiveCheckoutDates === 'function') {
                    v110ApplyEffectiveCheckoutDates(allCalendarEvents);
                }

                updateFullyBookedPanel();
                updateTodayMeetGreetPanel(allCalendarEvents);
                updateUpcomingSevenDaysPanel(allCalendarEvents);
                renderV10OperationsHome(allCalendarEvents);
                successCallback(allCalendarEvents);
                if (palzCalendarMeetTarget) queueMicrotask(() => openPalzCalendarNotificationTarget(allCalendarEvents));
            },

            dayCellDidMount: function(info) {
                const dateStr = info.el.dataset.date || info.date.toISOString().split('T')[0];
                const day = info.el.querySelector('.fc-daygrid-day-number');
                if (day) {
                    day.tabIndex = 0;
                    day.setAttribute('role', 'button');
                    day.setAttribute('aria-label', 'Day summary for ' + v10FormatDateLabel(dateStr));
                    day.addEventListener('keydown', event => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        openPalzCalendarDay(dateStr, day);
                    });
                }
                const count = dailyCapacityCounts[dateStr] || 0;
                
                const oldIndicator = info.el.querySelector('.capacity-indicator');
                if (oldIndicator) oldIndicator.remove();

                let topContainer = info.el.querySelector('.fc-daygrid-day-top');
                if (topContainer) {
                    if (count === 3) {
                        info.el.style.backgroundColor = 'rgba(245, 158, 11, 0.08)'; 
                        topContainer.insertAdjacentHTML('afterbegin', '<span class="capacity-indicator" title="3 Dogs - Busy">🟡</span>');
                    } else if (count >= 4) {
                        info.el.style.backgroundColor = 'rgba(239, 68, 68, 0.08)';  
                        topContainer.insertAdjacentHTML('afterbegin', '<span class="capacity-indicator" title="4+ Dogs - Full Capacity">🔴</span>');
                    }
                }
            }
        });

        globalCalendar.render();
        const notification = new URLSearchParams(window.location.search);
        const date = notification.get('meetDate');
        const name = notification.get('meetPet');
        if (/^\d{4}-\d{2}-\d{2}$/.test(date || '') && name) {
            palzCalendarMeetTarget = {date, name, time:notification.get('meetTime')};
            globalCalendar.gotoDate(date);
            openPalzCalendarNotificationTarget(globalCalendar.getEvents());
        }
        }


        if (WAFFLE_PAGE === 'calendar') {
            // Calendar keeps its booking snapshot current on the shared Today and Calendar page.
            syncSpreadsheetData({ read: startupBoardingRead }).catch(() => {});
            startupBoardingRead = null;

            setInterval(function() {
                syncSpreadsheetData({background:true}).catch(() => {});
            }, 60000);
        }

        // Modal Controls
        const meetModal = document.getElementById('customBookingModal');
        const closeMeetModal = () => {
            if (!document.getElementById('saveModalBtn').disabled) meetModal.style.display = 'none';
        };
        document.getElementById('closeModalBtn').addEventListener('click', closeMeetModal);
        meetModal.querySelector('[data-meet-view-close]')?.addEventListener('click', closeMeetModal);
        meetModal.querySelector('[data-meet-create-stay]')?.addEventListener('click', event => {
            const expanded = event.currentTarget.getAttribute('aria-expanded') !== 'true';
            setMeetGreetStayChoices(meetModal, expanded);
            if (expanded) meetModal.querySelector('[data-meet-stay]').focus();
        });
        meetModal.querySelector('#meetStayChoices')?.addEventListener('click', event => {
            const option = event.target.closest('[data-meet-stay]');
            if (option) createStayFromMeetGreet(meetModal, option.dataset.meetStay);
        });
        meetModal.querySelector('[data-meet-edit]')?.addEventListener('click', () => {
            setV10MeetGreetMode('edit', 'Edit Meet & Greet');
            document.getElementById('modalDogName').focus();
        });
        document.getElementById('closePotentialModalBtn').addEventListener('click', function() {
            document.getElementById('potentialStayModal').hidden = true;
        });
        document.querySelector('#potentialStayModal [data-potential-close-x]')?.addEventListener('click', function() {
            document.getElementById('potentialStayModal').hidden = true;
        });

        document.getElementById('openPotentialBtn').addEventListener('click', function() {
            openNewPotentialModal();
        });

        document.getElementById('v10AddPotentialBtn')
            ?.addEventListener('click', openNewPotentialModal);

        document.querySelectorAll('#v10PotentialCards, #whHomePotentials')
            .forEach(host => host.addEventListener('click', function(event) {
                const button = event.target.closest('[data-v10-potential-action]');
                if (!button) return;

                const card = button.closest('[data-v10-potential-key]');
                const key = String(card?.dataset.v10PotentialKey || '');
                const potentialEvent = findV10PotentialEvent(key, card?.dataset.potentialStayId);
                if (!potentialEvent) return;

                openEditPotentialModal(potentialEvent);

                if (button.dataset.v10PotentialAction === 'confirm') {
                    setTimeout(() => {
                        const confirmButton = document.getElementById('confirmStayBtn');
                        confirmButton?.classList.add('v10-confirm-highlight');
                        confirmButton?.focus();
                        setTimeout(() => confirmButton?.classList.remove('v10-confirm-highlight'), 1600);
                    }, 50);
                }
            }));
        document.getElementById('whHomeAddPotentialBtn')?.addEventListener('click', openNewPotentialModal);

        document.querySelector('.v10-stat-grid')
            ?.addEventListener('click', function() {
                document.getElementById('calendar')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });

        // V8 uses four real HTML pages. Navigation is handled by
        // normal links, so there is no in-page tab switching here.

        document.getElementById('refreshGuestDirectoryBtn').addEventListener('click', async function() {
            if (belongingsUploadInProgress) {
                alert('A photo upload is currently in progress. Please wait for it to finish before refreshing.');
                return;
            }

            await loadGuestDirectoryConsolidated({
                button: this,
                force: true
            }).catch(() => {});
        });

        document.getElementById('refreshAuditBtn').addEventListener('click', function() {
            loadAuditLog({ button: this }).catch(error => console.error(error));
        });

        document.getElementById('addReminderNoteBtn').addEventListener('click', function() {
            openReminderComposer();
        });

        document.getElementById('refreshRemindersBtn').addEventListener('click', function() {
            loadRemindersNotes({ button: this }).catch(error => console.error(error));
        });

        document.getElementById('closeReminderComposerBtn').addEventListener('click', closeReminderComposer);
        document.getElementById('cancelReminderBtn').addEventListener('click', closeReminderComposer);
        document.getElementById('saveReminderBtn').addEventListener('click', saveReminderNote);
        document.getElementById('remindersStatusFilter').addEventListener('change', renderRemindersNotes);

        document.querySelector('.v10-reminder-filters')
            ?.addEventListener('click', function(event) {
                const button = event.target.closest('[data-reminder-filter]');
                if (!button) return;

                const select = document.getElementById('remindersStatusFilter');
                if (!select) return;

                select.value = button.dataset.reminderFilter;
                renderRemindersNotes();
            });

        document.getElementById('remindersNotesGrid').addEventListener('click', function(event) {
            const button = event.target.closest('[data-reminder-action]');
            if (!button) return;

            const card = button.closest('[data-reminder-note-id]');
            const noteId = String(card?.dataset.reminderNoteId || '');
            if (!noteId) return;

            const action = String(button.dataset.reminderAction || '');
            const record = remindersNotesRecords.find(item =>
                String(item.noteId || '') === noteId
            );

            if (action === 'edit' && record) {
                openReminderComposer(record);
                return;
            }

            if (action === 'done') {
                setReminderDone(noteId, true, record?.updatedAt);
                return;
            }

            if (action === 'reopen') {
                setReminderDone(noteId, false, record?.updatedAt);
                return;
            }

            if (action === 'delete') {
                deleteReminderNote(noteId, record?.updatedAt);
            }
        });

        document
            .getElementById('openLegacyIntakeUploadBtn')
            .addEventListener('click', function() {
                openLegacyIntakeUploader();
            });

        window.addEventListener('message', function(event) {
            const data =
                event && event.data
                    ? event.data
                    : null;

            if (
                !data ||
                data.type !==
                    'waffle-legacy-intake-updated'
            ) {
                return;
            }

            if (WAFFLE_PAGE === 'directory') {
                const context = directoryLegacyIntakePopupContexts.get(event.source);
                let expectedOrigin = '';
                try { expectedOrigin = new URL(APPS_SCRIPT_WEBAPP_URL).origin; } catch (_) {}
                if (!isExpectedLegacyIntakeUpdate(event, data, context, expectedOrigin)) return;
                refreshLegacyIntakeAfterUpdate(context, String(data.stayKey));
            }
        });


        let directoryIntakeFocusRefreshTimer = null;

        function refreshDirectoryIntakesAfterReturn() {
            clearTimeout(
                directoryIntakeFocusRefreshTimer
            );

            directoryIntakeFocusRefreshTimer =
                setTimeout(() => {
                    if (
                        document.visibilityState ===
                        'hidden'
                    ) {
                        return;
                    }

                    if (WAFFLE_PAGE !== 'directory') {
                        return;
                    }

                    if (Date.now() < directoryLegacyIntakeReturnUntil) return;
                    const activeUploader = Array.from(directoryLegacyIntakePopupContexts.values()).at(-1);
                    if (activeUploader) {
                        if (activeUploader.stayKey && activeUploader.wasAway && !activeUploader.updated && !activeUploader.returnPromise) {
                            activeUploader.wasAway = false;
                            activeUploader.returnPromise = hydrateDirectoryLegacyIntakes({ force: true, stayKeys: [activeUploader.stayKey], expectedIdentity: activeUploader.identity })
                                .catch(error => console.error(error))
                                .finally(() => {
                                    activeUploader.returnPromise = null;
                                    if (!activeUploader.popup) {
                                        directoryLegacyIntakePopupContexts.forEach((context, key) => { if (context === activeUploader) directoryLegacyIntakePopupContexts.delete(key); });
                                        directoryLegacyIntakeReturnUntil = Date.now() + 1500;
                                    }
                                });
                        }
                        return;
                    }

                    loadGuestDirectoryConsolidated()
                        .catch(error =>
                            console.error(error)
                        );
                }, 250);
        }

        window.addEventListener('blur', function() {
            directoryLegacyIntakePopupContexts.forEach(context => { context.wasAway = true; });
        });

        window.addEventListener(
            'focus',
            refreshDirectoryIntakesAfterReturn
        );

        window.addEventListener('pageshow', function(event) {
            if (!event.persisted || WAFFLE_PAGE !== 'directory') return;
            directoryConsolidatedLastFetch = 0;
            refreshDirectoryIntakesAfterReturn();
        });

        document.addEventListener(
            'visibilitychange',
            function() {
                if (document.visibilityState === 'hidden') {
                    directoryLegacyIntakePopupContexts.forEach(context => { context.wasAway = true; });
                } else if (document.visibilityState === 'visible') {
                    refreshDirectoryIntakesAfterReturn();
                }
            }
        );


        setInterval(() => {
            if (
                WAFFLE_PAGE !== 'directory' ||
                document.visibilityState !== 'visible'
            ) {
                return;
            }

            loadGuestDirectoryConsolidated({
                quiet: true
            }).catch(error =>
                console.error(error)
            );
        }, 60000);

        document.getElementById('auditSearch').addEventListener('input', renderAuditLog);
        document.getElementById('auditCategoryFilter').addEventListener('change', renderAuditLog);

        const directoryGrid = document.getElementById('directory-grid');
        const arrivalReviewCheckinOrigins = new WeakMap();
        const arrivalReviewCheckinContexts = new WeakMap();
        const arrivalReviewCheckinCards = new Set();
        function arrivalReviewIdentity(card) {
            return card && {
                stayKey: String(card.dataset.directoryStayKey || card.dataset.stayKey || ''),
                stayId: String(card.dataset.directoryStayId || ''),
                dogId: String(card.dataset.directoryDogId || ''),
                dogNumber: String(card.dataset.directoryDogNumber || ''),
                dogName: String(card.dataset.directoryDogName || card.dataset.dogName || '').trim(),
                startDate: String(card.dataset.directoryStartDate || card.dataset.startDate || ''),
                endDate: String(card.dataset.directoryEndDate || card.dataset.endDate || '')
            };
        }
        function arrivalReviewHostIsVisible(card) {
            const actions = card?.querySelector('[data-arrival-review-checkin-actions]');
            if (!actions || actions.closest('[hidden]')) return false;
            const category = actions.closest('[data-care-category]');
            const categoryTab = category?.querySelector('[data-profile-subtab]');
            if (categoryTab && categoryTab.getAttribute('aria-expanded') !== 'true') return false;
            let reviewDisclosure = actions.closest('details');
            while (reviewDisclosure) {
                if (!reviewDisclosure.open) return false;
                reviewDisclosure = reviewDisclosure.parentElement?.closest('details') || null;
            }
            return true;
        }
        function restoreArrivalReviewCheckin(card) {
            const button = card?.querySelector('[data-arrival-review-checkin]');
            const origin = button && arrivalReviewCheckinOrigins.get(button);
            const context = button && arrivalReviewCheckinContexts.get(button);
            const bar = card?.querySelector('[data-v110-operation-bar]');
            const current = arrivalReviewIdentity(card);
            const canRestore = button && origin?.parent?.isConnected && context?.bar === bar
                && bar?.dataset.v110RenderSignature === context.signature
                && !bar?.querySelector('[data-v110-checkin]')
                && current && Object.keys(context.identity).every(key => String(context.identity[key] || '') === String(current[key] || ''));
            if (canRestore) {
                origin.parent.insertBefore(button, origin.next?.parentNode === origin.parent ? origin.next : null);
            } else button?.remove();
            button?.removeAttribute('data-arrival-review-checkin');
            card?.querySelector('[data-arrival-review-checkin-actions]')?.remove();
            arrivalReviewCheckinCards.delete(card);
        }
        function activateArrivalReviewCheckin(card, snapshot, reviewedTarget, task) {
            const exactMatches = Array.from(directoryGrid?.querySelectorAll('.directory-card') || []).filter(candidate =>
                candidate.dataset.directoryStayKey === snapshot.stayKey
                && candidate.dataset.directoryStayId === snapshot.stayId
                && candidate.dataset.directoryDogId === snapshot.dogId);
            const current = arrivalReviewIdentity(card);
            if (!card?.isConnected || !card.classList.contains('is-profile-active') || exactMatches.length !== 1 || exactMatches[0] !== card
                || !current || Object.keys(snapshot).some(key => String(current[key] || '') !== String(snapshot[key] || ''))) return false;
            const today = getLocalTodayDateString();
            if (!current.stayKey || !current.stayId || !current.dogId || !current.startDate || !current.endDate
                || current.startDate > today || current.endDate < today) return false;
            const operation = card.querySelector('[data-v110-operation-bar]');
            const stateLabel = operation?.querySelector('.v110-operation-state strong')?.textContent || '';
            if (/checkout paused|collision|conflict/i.test(stateLabel)) return false;
            const button = card.querySelector('[data-v110-checkin]');
            if (!button || button.disabled || !reviewedTarget?.isConnected) return false;
            restoreArrivalReviewCheckin(card);
            const operationBar = card.querySelector('[data-v110-operation-bar]');
            const operationSignature = operationBar?.dataset.v110RenderSignature || '';
            if (!operationBar || !operationSignature) return false;
            const actions = document.createElement('div');
            actions.className = 'directory-arrival-review-checkin-actions';
            actions.dataset.arrivalReviewCheckinActions = '';
            actions.setAttribute('aria-label', 'Arrival review action');
            arrivalReviewCheckinOrigins.set(button, { parent: button.parentNode, next: button.nextSibling });
            arrivalReviewCheckinContexts.set(button, { bar: operationBar, signature: operationSignature, identity: current });
            button.dataset.arrivalReviewCheckin = '';
            actions.appendChild(button);
            const category = reviewedTarget.closest('[data-care-category]');
            const mainPanel = reviewedTarget.closest('[data-directory-main-panel="belongings"]');
            const records = reviewedTarget.closest('.directory-care-records-disclosure');
            if (category) category.querySelector('.care-category-heading')?.after(actions);
            else if (mainPanel) mainPanel.querySelector('.directory-profile-section-heading')?.after(actions);
            else if (records) records.after(actions);
            else reviewedTarget.after(actions);
            arrivalReviewCheckinCards.add(card);
            return true;
        }
        if (directoryGrid && typeof MutationObserver === 'function') {
            const arrivalReviewObserver = new MutationObserver(() => {
                arrivalReviewCheckinCards.forEach(card => {
                    const button = card.querySelector('[data-arrival-review-checkin]');
                    const context = button && arrivalReviewCheckinContexts.get(button);
                    const bar = card.querySelector('[data-v110-operation-bar]');
                    const current = arrivalReviewIdentity(card);
                    const currentMatches = context && Object.keys(context.identity).every(key =>
                        String(context.identity[key] || '') === String(current?.[key] || ''));
                    const barMatches = context && context.bar === bar && bar?.dataset.v110RenderSignature === context.signature
                        && !bar?.querySelector('[data-v110-checkin]');
                    if (!card.isConnected || !card.classList.contains('is-profile-active') || !arrivalReviewHostIsVisible(card) || (context && (!currentMatches || !barMatches))) {
                        restoreArrivalReviewCheckin(card);
                        if (card.isConnected && context && !currentMatches && bar === context.bar) {
                            delete bar.dataset.v110RenderSignature;
                            window.v110EnsureCareOperationBar?.(card);
                        }
                    } else if (!button) {
                        card.querySelector('[data-arrival-review-checkin-actions]')?.remove();
                        arrivalReviewCheckinCards.delete(card);
                    }
                });
            });
            arrivalReviewObserver.observe(directoryGrid, { attributes: true, attributeFilter: ['class', 'data-v110-render-signature', 'data-directory-stay-key', 'data-directory-stay-id', 'data-directory-dog-id', 'data-directory-dog-number', 'data-directory-dog-name', 'data-directory-start-date', 'data-directory-end-date', 'hidden', 'aria-expanded', 'aria-selected', 'open'], childList: true, subtree: true });
        }
        directoryGrid.addEventListener('input', handleDirectoryProfileEditInput);
        directoryGrid.addEventListener('change', handleDirectoryProfileEditInput);
        directoryGrid.addEventListener('input', handleBelongingsItemDraftInput);
        directoryGrid.addEventListener('change', handleBelongingsItemDraftInput);

        document
            .getElementById(
                'directoryBackToGuestsBtn'
            )
            ?.addEventListener(
                'click',
                function() {
                    const activeProfile = document.querySelector('.directory-card.is-profile-active');
                    const draftNotice = directoryProfileDraftNotice(activeProfile);
                    if (draftNotice) {
                        window.WAFFLE_V1118?.showToast?.('Draft kept', draftNotice, { kind: 'info', duration: 5000 });
                    }
                    closeDirectoryGuestProfile();
                }
            );

        directoryGrid.addEventListener('click', async function(event) {
            const changeJump = event.target.closest('[data-care-change-jump]');
            if (changeJump) {
                event.preventDefault();
                event.stopPropagation();
                jumpToDirectoryProfileEditField(changeJump.closest('.directory-card'), changeJump.dataset.careChangeJump);
                return;
            }
            const changeUndo = event.target.closest('[data-care-change-undo]');
            if (changeUndo) {
                event.preventDefault();
                event.stopPropagation();
                undoDirectoryProfileEditField(changeUndo.closest('.directory-card'), changeUndo.dataset.careChangeUndo);
                return;
            }
            const resumeHosted = event.target.closest('[data-hosted-photo-resume]');
            if (resumeHosted) { event.preventDefault(); event.stopPropagation(); resumeHostedPhotoSession(resumeHosted.dataset.hostedPhotoResume); return; }
            const discardHosted = event.target.closest('[data-hosted-photo-discard]');
            if (discardHosted) { event.preventDefault(); event.stopPropagation(); discardHostedPhotoSession(discardHosted.dataset.hostedPhotoDiscard); return; }
            const checkHosted = event.target.closest('[data-hosted-photo-check]');
            if (checkHosted) {
                event.preventDefault(); event.stopPropagation();
                const session = hostedPhotoSessions.get(checkHosted.dataset.hostedPhotoCheck);
                const currentCard = session && findUniqueHostedPhotoCard(session);
                if (currentCard && hostedPendingPhotoConfirmations.has(session.stayKey)) await checkHostedBelongingsPhotoConfirmation(currentCard);
                else if (session) resumeHostedPhotoSession(session.sessionKey);
                return;
            }
            const hostedPhotoCheck = event.target.closest('[data-confirm-hosted-photo]');
            if (hostedPhotoCheck) {
                event.preventDefault();
                event.stopPropagation();
                await checkHostedBelongingsPhotoConfirmation(hostedPhotoCheck.closest('.belongings-pet-card'));
                return;
            }
            const checkBelongingsUploadButton = event.target.closest(
                '[data-check-belongings-photo-upload]'
            );
            if (checkBelongingsUploadButton) {
                event.preventDefault();
                event.stopPropagation();
                const card = checkBelongingsUploadButton.closest('.belongings-pet-card');
                if (card) await checkUncertainBelongingsPhotoUpload(card);
                return;
            }

            const readinessAction = event.target.closest('[data-care-readiness-action]');
            if (readinessAction) {
                event.preventDefault();
                event.stopPropagation();
                const card = readinessAction.closest('.directory-card');
                if (readinessAction.hasAttribute('data-arrival-task')) {
                    const identity = {
                        stayKey: String(card?.dataset.directoryStayKey || ''),
                        stayId: String(card?.dataset.directoryStayId || ''),
                        dogId: String(card?.dataset.directoryDogId || ''),
                        dogNumber: String(card?.dataset.directoryDogNumber || ''),
                        dogName: String(card?.dataset.directoryDogName || card?.dataset.dogName || '').trim(),
                        startDate: String(card?.dataset.directoryStartDate || card?.dataset.startDate || ''),
                        endDate: String(card?.dataset.directoryEndDate || card?.dataset.endDate || '')
                    };
                    const task = readinessAction.dataset.arrivalTask;
                    await openDirectoryGuestProfile(card, { instant: true, awaitProfileRead: true });
                    const profileDetails = card?.querySelector('[data-directory-detail="profile"]');
                    if (!card?.isConnected || !card.classList.contains('is-profile-active') ||
                        identity.stayKey !== String(card.dataset.directoryStayKey || '') ||
                        identity.stayId !== String(card.dataset.directoryStayId || '') ||
                        identity.dogId !== String(card.dataset.directoryDogId || '') ||
                        identity.dogNumber !== String(card.dataset.directoryDogNumber || '') ||
                        !['fresh', 'saved', 'not-found', 'error', 'identity-conflict'].includes(profileDetails?.dataset.profileReadState)) return;
                    const reviewedTarget = openCareReadinessTarget(card, task === 'medication' ? 'arrival-medication' : task);
                    if (['intake', 'medication', 'safety', 'feeding', 'belongings'].includes(task)) activateArrivalReviewCheckin(card, identity, reviewedTarget, task);
                    return;
                }
                openCareReadinessTarget(card, readinessAction.dataset.careReadinessAction);
                return;
            }

            const careBriefAction =
                event.target.closest('[data-care-brief-action]');

            if (careBriefAction) {
                event.preventDefault();
                event.stopPropagation();

                const card = careBriefAction.closest('.directory-card');
                const action = careBriefAction.dataset.careBriefAction;
                const prefersReducedMotion =
                    typeof window.matchMedia === 'function' &&
                    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                const actionScrollBehavior =
                    Number(window.innerWidth || 0) <= 768 || prefersReducedMotion
                        ? 'auto'
                        : 'smooth';

                if (action === 'belongings-photo' || action === 'belongings-camera') {
                    if (!card || card.dataset.v1082PastStay === 'true') return;
                    careBriefAction.disabled = true;
                    const identity = getDirectoryProfileEditIdentity(card);
                    try {
                        const itemsTab=card.querySelector('[data-v11160-tab="belongings"]');
                        if(itemsTab)itemsTab.click();
                        await ensureDirectoryDetailLoaded(card.querySelector('[data-directory-detail="belongings"]'));
                        // Tab activation may already be loading this record. Join that
                        // exact-stay read before finding the freshly rendered control.
                        await window.WAFFLE_CARE_BELONGINGS_READS?.read(card);
                        if (!card.isConnected || !card.classList.contains('is-profile-active') || directoryProfileEditIdentityConflicts(identity, getDirectoryProfileEditIdentity(card))) return;
                        const trigger = card.querySelector(action === 'belongings-camera' ? '[data-take-belongings-photo]' : '[data-upload-belongings-photo]');
                        if (!trigger) throw new Error('Belongings photos could not be loaded. Try again.');
                        trigger.click();
                    } catch (error) {
                        const status = card.querySelector('[data-overview-belongings-status]');
                        const message=error.message || 'Could not load belongings photos. Try again.';
                        if(status)status.textContent=message;
                        if(typeof window.v110ShowActionFeedback==='function')window.v110ShowActionFeedback(card,message);
                    } finally { if(careBriefAction.isConnected)careBriefAction.disabled=false; }
                    return;
                }

                if (action === 'refresh') {
                    const refresh = document.getElementById('refreshGuestDirectoryBtn');
                    if (refresh && !refresh.disabled) refresh.click();
                    return;
                }

                if (action === 'emergency-contact') {
                    openCareReadinessTarget(card, action);
                    return;
                }

                if (action === 'edit-phone') {
                    const phoneTrigger = card?.querySelector('[data-directory-edit-field="phone"]');
                    if (phoneTrigger) openGuestDetailEditor(phoneTrigger, careBriefAction);
                    return;
                }

                if (action === 'edit-routine') {
                    openCareReadinessTarget(card, 'feeding');
                    return;
                }

                if (action === 'handover') {
                    const unifiedOverviewTab = card?.querySelector('[data-v11160-tab="profile"]');
                    if (unifiedOverviewTab) unifiedOverviewTab.click();
                    else switchDirectoryProfileMainTab(card, 'profile');

                    const contactDisclosure = card?.querySelector('[data-directory-stay-contact]');
                    if (contactDisclosure) contactDisclosure.open = true;
                    const notesControl = contactDisclosure?.querySelector('[data-directory-edit-field="notes"]');
                    contactDisclosure?.scrollIntoView({ behavior: actionScrollBehavior, block: 'start' });
                    if (notesControl) {
                        window.setTimeout(() => openGuestDetailEditor(notesControl, careBriefAction), 0);
                    }
                    return;
                }

                if (action === 'belongings') {
                    const unifiedItemsTab = card?.querySelector('[data-v11160-tab="belongings"]');
                    if (unifiedItemsTab) unifiedItemsTab.click();
                    else switchDirectoryProfileMainTab(card, 'belongings');
                    card?.querySelector('[data-directory-main-panel="belongings"]')
                        ?.scrollIntoView({ behavior: actionScrollBehavior, block: 'start' });
                    return;
                }

                const unifiedOverviewTab = card?.querySelector('[data-v11160-tab="profile"]');
                if (unifiedOverviewTab) unifiedOverviewTab.click();
                else switchDirectoryProfileMainTab(card, 'profile');

                if (action === 'edit') {
                    setDirectoryProfileEditMode(card, true);
                }

                const profileSection = card?.querySelector('[data-directory-detail="profile"]');
                profileSection?.scrollIntoView({ behavior: actionScrollBehavior, block: 'start' });
                const focusTarget = action === 'edit'
                    ? profileSection?.querySelector('[data-intake-attribute], [data-care-risk-flag]')
                    : profileSection?.querySelector('.directory-profile-section-heading h4');
                if (focusTarget) {
                    if (focusTarget.matches('h4')) focusTarget.tabIndex = -1;
                    try { focusTarget.focus({ preventScroll: true }); }
                    catch (_) { focusTarget.focus(); }
                }
                return;
            }

            const editProfileButton =
                event.target.closest('[data-toggle-profile-edit]');

            if (editProfileButton) {
                event.preventDefault();
                event.stopPropagation();
                const card = editProfileButton.closest('.directory-card');
                setDirectoryProfileEditMode(card, true);
                return;
            }

            const cancelProfileButton =
                event.target.closest('[data-cancel-profile-edit]');

            if (cancelProfileButton) {
                event.preventDefault();
                event.stopPropagation();
                const card = cancelProfileButton.closest('.directory-card');
                cancelDirectoryProfileEdit(card);
                return;
            }

            const mainProfileTab =
                event.target.closest(
                    '[data-directory-main-tab]'
                );

            if (mainProfileTab) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    mainProfileTab.closest(
                        '.directory-card'
                    );

                switchDirectoryProfileMainTab(
                    card,
                    mainProfileTab.dataset.directoryMainTab
                );

                return;
            }

            const profileSubTab =
                event.target.closest(
                    '[data-profile-subtab]'
                );

            if (profileSubTab) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    profileSubTab.closest(
                        '.directory-card'
                    );

                switchDirectoryProfileSubTab(
                    card,
                    profileSubTab.dataset.profileSubtab,
                    true
                );

                return;
            }

            const openProfileButton =
                event.target.closest(
                    '[data-open-directory-profile]'
                );

            if (openProfileButton) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    openProfileButton.closest(
                        '.directory-card'
                    );

                await openDirectoryGuestProfile(
                    card
                );

                return;
            }

            const retryDetailButton =
                event.target.closest(
                    '[data-retry-directory-detail]'
                );

            if (retryDetailButton) {
                event.preventDefault();
                event.stopPropagation();

                const details =
                    retryDetailButton.closest(
                        '[data-directory-detail]'
                    );

                if (details) {
                    details.dataset.detailLoaded =
                        'false';

                    await ensureDirectoryDetailLoaded(
                        details,
                        {
                            force: true
                        }
                    );
                }

                return;
            }

            const dogPhotoButton =
                event.target.closest(
                    '[data-upload-dog-photo]'
                );

            if (dogPhotoButton) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    dogPhotoButton.closest(
                        '.belongings-pet-card'
                    );

                if (card) {
                    await openHostedBelongingsPhotoUploader(
                        card,
                        'reposition',
                        'dogProfile'
                    );
                }

                return;
            }

            const takePhotoButton =
                event.target.closest(
                    '[data-take-belongings-photo]'
                );

            if (takePhotoButton) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    takePhotoButton.closest(
                        '.belongings-pet-card'
                    );

                if (card) {
                    await openHostedBelongingsPhotoUploader(
                        card,
                        'camera'
                    );
                }

                return;
            }

            const uploadPhotoButton =
                event.target.closest(
                    '[data-upload-belongings-photo]'
                );

            if (uploadPhotoButton) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    uploadPhotoButton.closest(
                        '.belongings-pet-card'
                    );

                if (card) {
                    await openHostedBelongingsPhotoUploader(
                        card,
                        'upload'
                    );
                }

                return;
            }

            const saveBelongingsButton =
                event.target.closest(
                    '[data-save-belongings]'
                );

            const discardBelongingsDraftButton = event.target.closest('[data-discard-belongings-draft]');
            if (discardBelongingsDraftButton) {
                event.preventDefault();
                event.stopPropagation();
                discardBelongingsItemDraft(discardBelongingsDraftButton.closest('.belongings-pet-card'));
                return;
            }

            if (saveBelongingsButton) {
                event.preventDefault();
                event.stopPropagation();

                await saveBelongingsCard(
                    saveBelongingsButton.closest(
                        '.belongings-pet-card'
                    ),
                    saveBelongingsButton
                );

                return;
            }

            const deletePhotoButton =
                event.target.closest(
                    '[data-delete-belongings-photo]'
                );

            if (deletePhotoButton) {
                event.preventDefault();
                event.stopPropagation();

                await deleteBelongingsPhoto(
                    deletePhotoButton.closest(
                        '.belongings-pet-card'
                    ),
                    deletePhotoButton
                );

                return;
            }

            const legacyReassignTrigger =
                event.target.closest(
                    '[data-reassign-legacy-intake]'
                );

            if (legacyReassignTrigger) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    legacyReassignTrigger.closest(
                        '.directory-card'
                    );

                openLegacyIntakeUploader(
                    String(
                        card?.dataset
                            .directoryStayKey ||
                        ''
                    ),
                    String(
                        legacyReassignTrigger.dataset
                            .legacyDocumentId ||
                        ''
                    )
                );

                return;
            }

            const legacyUploadTrigger =
                event.target.closest(
                    '[data-upload-legacy-intake], [data-care-record-upload]'
                );

            if (legacyUploadTrigger) {
                event.preventDefault();
                event.stopPropagation();

                const card =
                    legacyUploadTrigger.closest(
                        '.directory-card'
                    );

                openLegacyIntakeUploader(
                    String(
                        card?.dataset
                            .directoryStayKey ||
                        ''
                    )
                );

                return;
            }

            const intakeTrigger = event.target.closest(
                '[data-create-intake-link]'
            );

            if (intakeTrigger) {
                event.preventDefault();
                event.stopPropagation();

                const card = intakeTrigger.closest(
                    '.directory-card'
                );

                createOrCopyDirectoryIntakeLink(card)
                    .catch(error => {
                        console.error(error);
                        alert(
                            '❌ INTAKE LINK COULD NOT BE CREATED\n\n' +
                            error.message
                        );
                    });

                return;
            }

            const recordsRetry = event.target.closest('[data-care-record-retry]');
            if (recordsRetry) {
                event.preventDefault();
                event.stopPropagation();
                const card = recordsRetry.closest('.directory-card');
                const stayKey = String(card?.dataset.directoryStayKey || '');
                if (!card || !stayKey || stayKey !== String(recordsRetry.dataset.stayKey || '')) return;
                const kind = recordsRetry.dataset.careRecordRetry;
                if (!['intake', 'legacy'].includes(kind)) return;
                recordsRetry.disabled = true;
                recordsRetry.textContent = 'Retrying…';
                recordsRetry.closest('[data-directory-intake], [data-directory-legacy]')?.setAttribute('aria-busy', 'true');
                const retry = kind === 'intake'
                    ? hydrateDirectoryIntakeStatuses({ force: true, card })
                    : hydrateDirectoryLegacyIntakes({ force: true, stayKeys: [stayKey] });
                retry.catch(error => console.error('Care record retry failed:', error));
                return;
            }

            const editTrigger = event.target.closest(
                '[data-directory-edit-field]'
            );

            if (!editTrigger || editTrigger.closest('.directory-card')?.dataset.v1082PastStay === 'true') return;

            event.preventDefault();
            event.stopPropagation();
            openGuestDetailEditor(editTrigger);
        });

        document.getElementById('closeGuestDetailEditModal')
            .addEventListener('click', closeGuestDetailEditor);

        document.getElementById('cancelGuestDetailEdit')
            .addEventListener('click', closeGuestDetailEditor);

        document.getElementById('saveGuestDetailEdit')
            .addEventListener('click', function() {
                saveGuestDetailFromEditor()
                    .catch(error => console.error(error));
            });

        document.getElementById('guestDetailEditModal')
            .addEventListener('click', function(event) {
                if (event.target === this) {
                    closeGuestDetailEditor();
                }
            });

        document.addEventListener('keydown', function(event) {
            const modal = document.getElementById('guestDetailEditModal');
            if (!modal?.classList.contains('open')) return;
            if (event.key === 'Escape') {
                closeGuestDetailEditor();
                return;
            }
            if (event.key !== 'Enter') return;

            const context = activeDirectoryEditContext;
            const activeControl = document.activeElement;
            const input = document.getElementById('guestDetailEditInput');
            const textarea = document.getElementById('guestDetailEditTextarea');
            const saveButton = document.getElementById('saveGuestDetailEdit');
            const isEditorControl = activeControl === input || activeControl === textarea;
            const isModifiedEnter = event.key === 'Enter' && (event.ctrlKey || event.metaKey);
            const isPlainSingleLineEnter = event.key === 'Enter' &&
                !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey &&
                activeControl === input;

            if (
                !event.defaultPrevented && !event.repeat && !event.isComposing && !event.altKey &&
                event.key === 'Enter' && isEditorControl && event.target === activeControl && modal &&
                modal.classList.contains('open') && context &&
                (isModifiedEnter || isPlainSingleLineEnter) &&
                saveButton && !saveButton.disabled
            ) {
                event.preventDefault();
                saveButton.click();
            }
        });

        directoryGrid.addEventListener('change', async function(event) {
            if (event.target.matches('[data-belongings-photo-input]')) {
                event.preventDefault();
                event.stopPropagation();

                const input = event.target;
                const card =
                    input.closest(
                        '.belongings-pet-card'
                    );

                const files =
                    Array.from(
                        input.files ||
                        []
                    );

                if (!card || !files.length) {
                    input.value = '';
                    return;
                }

                try {
                    for (
                        let index = 0;
                        index < files.length;
                        index++
                    ) {
                        await uploadBelongingsPhoto(
                            card,
                            files[index]
                        );
                    }
                } finally {
                    input.value = '';
                }
            }
        });

        document.getElementById('belongingsCameraCancelBtn').addEventListener('click', function() {
            closeBelongingsCamera();
        });

        document.getElementById('closeHostedBelongingsPhotoUploader').addEventListener('click', function() {
            closeHostedBelongingsPhotoUploader();
        });

        document.getElementById('belongingsCameraCaptureBtn').addEventListener('click', async function() {
            await captureBelongingsCameraPhoto();
        });

        // Each section has its own page in V8; no active-tab state is restored.

        if (WAFFLE_PAGE === 'calendar') {
            document.getElementById('calendarSearch')
                .addEventListener(
                    'input',
                    applyCurrentSearchFilter
                );

            const jumpMonthSelect =
                document.getElementById('jumpMonth');

            function executeCalendarJump() {
                if (!globalCalendar) return;

                isUpdatingDropdowns = true;

                const targetDateStr =
                    jumpYearSelect.value +
                    '-' +
                    String(
                        Number(jumpMonthSelect.value) + 1
                    ).padStart(2, '0') +
                    '-02';

                globalCalendar.gotoDate(
                    targetDateStr
                );

                isUpdatingDropdowns = false;
            }

            jumpMonthSelect.addEventListener(
                'change',
                executeCalendarJump
            );

            jumpYearSelect.addEventListener(
                'change',
                executeCalendarJump
            );
        }

        if (WAFFLE_PAGE === 'directory') {
            document.getElementById('guestDirectorySearch')
                .addEventListener(
                    'input',
                    filterGuestDirectoryCards
                );

            const rosterFilters = document.querySelector('.directory-roster-filters');
            if (rosterFilters) {
                const rosterSummaryObserver = new MutationObserver(
                    updateDirectoryRosterSummary
                );
                rosterSummaryObserver.observe(
                    rosterFilters,
                    { childList: true, characterData: true, subtree: true }
                );
            }

            document.addEventListener('click', event => {
                if (!event.target.closest('[data-v1082-stay-tab]')) return;
                window.setTimeout(filterGuestDirectoryCards, 0);
            });
        }

        const themeToggleBtn = document.getElementById('themeToggle');
        const themeToggleIcon = themeToggleBtn.querySelector('.theme-toggle-icon');

        function syncThemeToggleUi() {
            const isDark = document.body.classList.contains('dark-theme');
            themeToggleIcon.textContent = isDark ? '☀️' : '🌙';
            themeToggleBtn.setAttribute(
                'aria-label',
                isDark
                    ? 'Switch to light mode'
                    : 'Switch to dark mode'
            );
            themeToggleBtn.title =
                isDark
                    ? 'Switch to light mode'
                    : 'Switch to dark mode';
        }

        if (localStorage.getItem('theme') === 'dark') {
            document.body.classList.add('dark-theme');
        }

        syncThemeToggleUi();

        themeToggleBtn.addEventListener('click', function() {
            document.body.classList.toggle('dark-theme');

            localStorage.setItem(
                'theme',
                document.body.classList.contains('dark-theme')
                    ? 'dark'
                    : 'light'
            );

            syncThemeToggleUi();
        });

        if (WAFFLE_PAGE === 'calendar') {
            document.getElementById('manualRefreshBtn')
                .addEventListener(
                    'click',
                    function() {
                        syncSpreadsheetData({
                            button: this
                        }).catch(() => {});
                    }
                );
        }

        // Potential Stay Event Handlers
        document.getElementById('potentialIntakeLinkBtn')
            .addEventListener('click', () => void createOrCopyPotentialIntakeLink());

        const potentialModal = document.getElementById('potentialStayModal');
        const potentialSpecies = document.getElementById('potSpecies');
        const potentialBreedChoice = document.getElementById('potBreedChoice');
        potentialSpecies?.addEventListener('change', () => v108SetBoardingBreedChoices(potentialModal));
        potentialBreedChoice?.addEventListener('change', () => {
            const manual = potentialModal.querySelector('[data-v108-manual-breed]');
            manual.hidden = potentialBreedChoice.value !== 'other';
            if (!manual.hidden) manual.querySelector('input').focus();
        });
        v108SetBoardingBreedChoices(potentialModal);

        const potentialValidationFields = [
            ['#potDogName', 'Pet name is required.'], ['#potBreedChoice', 'Breed is required.'], ['#potBreed', 'Enter the breed or mix.'],
            ['#potStartDate', 'Check-in date is required.'], ['#potEndDate', 'Check-out date is required.'],
            ['#potOwnerName', 'Owner name is required.'], ['#potPhone', 'Contact number is required.']
        ];
        let potentialValidationActive = false;
        function resetPotentialValidation() {
            potentialValidationActive = false;
            potentialValidationFields.forEach(([selector], i) => window.v108ValidateInlineFields?.(potentialModal, [{ selector, errorId: `potValidation${i}`, message: '' }]));
            document.getElementById('potBreed')?.removeAttribute('aria-invalid');
        }
        potentialModal.resetValidation = resetPotentialValidation;
        function validatePotentialModal(focusFirst = false) {
            const start = potentialModal.querySelector('#potStartDate').value;
            const end = potentialModal.querySelector('#potEndDate').value;
            const manualBreed = potentialBreedChoice.value === 'other';
            const rules = potentialValidationFields.map(([selector, required], i) => {
                const missing = (selector !== '#potBreed' || manualBreed) && !potentialModal.querySelector(selector).value.trim();
                const reversed = selector === '#potEndDate' && start && end && end < start;
                return { selector, errorId: 'potValidation' + i, message: reversed
                    ? 'Check-out date cannot be before check-in date.' : missing ? required : '' };
            });
            return window.v108ValidateInlineFields(potentialModal, rules, focusFirst);
        }
        for (const [selector] of potentialValidationFields) {
            const field = potentialModal.querySelector(selector);
            for (const type of ['input', 'change']) field.addEventListener(type, () => {
                if (potentialValidationActive) validatePotentialModal();
            });
        }

        document.getElementById('savePotentialBtn').addEventListener('click', async function() {
            const button = this;
            const dogName = document.getElementById('potDogName').value.trim();
            const breed = v108ReadBoardingBreed(potentialModal);
            const species = potentialSpecies.value;
            const startDate = document.getElementById('potStartDate').value;
            const endDate = document.getElementById('potEndDate').value;
            const ownerName = document.getElementById('potOwnerName').value.trim();
            const phone = document.getElementById('potPhone').value.trim();
            const notes = document.getElementById('potNotes').value.trim();
            const waitlisted = document.getElementById('potWaitlisted').checked;

            potentialValidationActive = true;
            if (!validatePotentialModal(true)) return;

            const isEditing = !!activeEditingPotential;
            const original = activeEditingPotential ? {
                dogName: activeEditingPotential.dogName,
                startDate: activeEditingPotential.rawStartDate,
                endDate: activeEditingPotential.rawEndDate
            } : null;

            const potId = (activeEditingPotentialId && !String(activeEditingPotentialId).startsWith('sheet_pot_'))
                ? activeEditingPotentialId
                : 'pot_' + Date.now();

            const stayId = String(activeEditingPotential?.stayId || '').trim();
            const payload = isEditing && original ? {
                action: "update_potential",
                stayId,
                originalDogName: original.dogName,
                originalStartDate: original.startDate,
                originalEndDate: original.endDate,
                dogName: dogName,
                breed: breed,
                startDate: startDate,
                endDate: endDate,
                ownerName: ownerName,
                phone: phone,
                notes: notes,
                species: species,
                bookingType: "Potential Stay"
            } : {
                action: "create_potential",
                id: potId,
                stayId: typeof window.v108StayId === 'function' ? window.v108StayId() : '',
                dogName: dogName,
                breed: breed,
                startDate: startDate,
                endDate: endDate,
                ownerName: ownerName,
                phone: phone,
                notes: notes,
                species: species,
                bookingType: "Potential Stay"
            };

            const originalText = button.innerText;
            button.disabled = true;
            button.innerText = isEditing ? "⏳ Updating..." : "⏳ Saving...";

            try {
                if (waitlisted || activeEditingPotential?.waitlisted) {
                    const capability = await queryAppsScript({ action: 'get_data_versions' });
                    if (capability?.versions?.potentialWaitlistVersion !== 1) {
                        throw new Error('Waitlist is unavailable on the connected server.');
                    }
                    payload.waitlisted = waitlisted;
                }
                const savedResponse = await sendPayloadToAppsScript(payload);
                if (savedResponse?.queued) {
                    button.dataset.queued = 'true';
                    ['confirmStayBtn', 'deletePotentialBtn', 'potentialIntakeLinkBtn'].forEach(id => {
                        document.getElementById(id).disabled = true;
                    });
                    showBookingSaveCheck(button, savedResponse, () => {
                        button.textContent = 'Saved';
                        void syncSpreadsheetData({silent:true}).catch(() => {});
                    });
                    return;
                }
                if (savedResponse?.result !== 'success') throw new Error(savedResponse?.error || 'Save could not be confirmed.');
                const savedStayId = String(savedResponse?.stayId || savedResponse?.booking?.stayId || payload.stayId || '').trim();

                if (isEditing && original) {
                    addPendingPotentialRemoval(
                        makePotentialKey(original.dogName, original.startDate, original.endDate)
                    );
                }

                let localPotentials = getLocalArray('temporaryPotentialStays');
                if (activeEditingPotentialId) {
                    localPotentials = localPotentials.filter(p => p.id !== activeEditingPotentialId);
                }

                localPotentials.push(
                    buildPotentialEvent(
                        potId,
                        dogName,
                        breed,
                        startDate,
                        endDate,
                        ownerName,
                        phone,
                        notes,
                        savedStayId,
                        species,
                        waitlisted
                    )
                );
                setLocalArray('temporaryPotentialStays', localPotentials);

                document.getElementById('potentialStayModal').hidden = true;
                refreshCalendarData();

                activeEditingPotential = null;
                activeEditingPotentialId = null;

            } catch (error) {
                console.error("Potential Stay save failed:", error);
                alert(
                    "❌ NOT SAVED TO GOOGLE SHEETS\n\n" +
                    error.message +
                    "\n\nThe booking has not been added locally, so another device will not see a false booking."
                );
            } finally {
                button.disabled = button.dataset.queued === 'true';
                button.innerText = button.disabled ? 'Queued' : originalText;
            }
        });

        document.getElementById('confirmStayBtn').addEventListener('click', async function() {
            if (!activeEditingPotential) return;

            const button = this;
            const dogName = document.getElementById('potDogName').value.trim();
            const breed = v108ReadBoardingBreed(potentialModal);
            const startDate = document.getElementById('potStartDate').value;
            const endDate = document.getElementById('potEndDate').value;
            const ownerName = document.getElementById('potOwnerName').value.trim();
            const phone = document.getElementById('potPhone').value.trim();
            const notes = document.getElementById('potNotes').value.trim();

            potentialValidationActive = true;
            if (!validatePotentialModal(true)) return;

            if (!confirm(`Confirm stay for ${dogName}? The Google Sheet Booking Type will change from "Potential Stay" to "Confirmed Boarding".`)) return;

            const original = {
                dogName: activeEditingPotential.dogName,
                startDate: activeEditingPotential.rawStartDate,
                endDate: activeEditingPotential.rawEndDate,
                dogId: activeEditingPotential.dogId || '',
                stayId: String(activeEditingPotential.stayId || '').trim(),
                species: activeEditingPotential.species || 'dog'
            };

            const payload = {
                action: "confirm_potential",
                stayId: original.stayId,
                originalDogName: original.dogName,
                originalStartDate: original.startDate,
                originalEndDate: original.endDate,
                dogName: dogName,
                breed: breed,
                startDate: startDate,
                endDate: endDate,
                ownerName: ownerName,
                phone: phone,
                notes: notes,
                bookingType: "Confirmed Boarding"
            };

            const originalText = button.innerText;
            button.disabled = true;
            button.innerText = "⏳ Confirming...";

            try {
                // Do not remove the Potential Stay from the UI until the
                // database confirms the same row was changed successfully.
                const confirmResponse = await sendPayloadToAppsScript(payload);
                if (confirmResponse?.alreadyConfirmed) {
                    document.getElementById('potentialStayModal').hidden = true;
                    if (original.stayId && typeof v1105AddPotentialStayRemoval === 'function') v1105AddPotentialStayRemoval(original.stayId, activeEditingPotential);
                    activeEditingPotential = null;
                    activeEditingPotentialId = null;
                    refreshCalendarData();
                    alert("This stay was already confirmed. Check Calendar for its saved details.");
                    return;
                }
                const confirmedStayId = String(confirmResponse?.stayId || confirmResponse?.booking?.stayId || original.stayId || '').trim();

                document.getElementById('potentialStayModal').hidden = true;

                addPendingPotentialRemoval(
                    makePotentialKey(original.dogName, original.startDate, original.endDate)
                );
                if (original.stayId && typeof v1105AddPotentialStayRemoval === 'function') v1105AddPotentialStayRemoval(original.stayId, activeEditingPotential);

                let localPotentials = getLocalArray('temporaryPotentialStays');
                localPotentials = localPotentials.filter(p => p.id !== activeEditingPotentialId);
                setLocalArray('temporaryPotentialStays', localPotentials);

                let localConfirmed = getLocalArray('temporaryConfirmedStays');
                const confirmedEvent = buildConfirmedEvent(
                    'confirmed_' + Date.now(),
                    dogName,
                    breed,
                    startDate,
                    endDate,
                    ownerName,
                    phone,
                    notes,
                    original.dogId,
                    confirmedStayId,
                    original.species
                );
                localConfirmed.push(confirmedEvent);
                if (typeof v1105DedupeConfirmedStays === 'function') {
                    localConfirmed = v1105DedupeConfirmedStays(localConfirmed);
                }
                setLocalArray('temporaryConfirmedStays', localConfirmed);

                refreshCalendarData();

                activeEditingPotential = null;
                activeEditingPotentialId = null;

            } catch (error) {
                console.error("Potential Stay confirmation failed:", error);
                alert(
                    "❌ CONFIRMATION WAS NOT SAVED\n\n" +
                    error.message +
                    "\n\nThe Potential Stay has been left unchanged so the UI stays consistent with Google Sheets."
                );
            } finally {
                button.disabled = false;
                button.innerText = originalText;
            }
        });

        document.getElementById('deletePotentialBtn').addEventListener('click', async function() {
            if (!activeEditingPotential) return;

            const button = this;
            const dogName = activeEditingPotential.dogName || document.getElementById('potDogName').value.trim();
            if (!confirm(`Delete potential booking request for ${dogName}?`)) return;

            const original = {
                dogName: activeEditingPotential.dogName,
                startDate: activeEditingPotential.rawStartDate,
                endDate: activeEditingPotential.rawEndDate,
                stayId: String(activeEditingPotential.stayId || '').trim()
            };

            const payload = {
                action: "delete_potential",
                stayId: original.stayId,
                originalDogName: original.dogName,
                originalStartDate: original.startDate,
                originalEndDate: original.endDate,
                dogName: original.dogName
            };

            const originalText = button.innerText;
            button.disabled = true;
            button.innerText = "⏳ Deleting...";

            try {
                await sendPayloadToAppsScript(payload);

                document.getElementById('potentialStayModal').hidden = true;

                addPendingPotentialRemoval(
                    makePotentialKey(original.dogName, original.startDate, original.endDate)
                );
                if (original.stayId && typeof v1105AddPotentialStayRemoval === 'function') v1105AddPotentialStayRemoval(original.stayId, activeEditingPotential);

                let localPotentials = getLocalArray('temporaryPotentialStays');
                localPotentials = localPotentials.filter(p => p.id !== activeEditingPotentialId);
                setLocalArray('temporaryPotentialStays', localPotentials);

                refreshCalendarData();

                activeEditingPotential = null;
                activeEditingPotentialId = null;

            } catch (error) {
                console.error("Potential Stay deletion failed:", error);
                alert(
                    "❌ DELETE WAS NOT SAVED\n\n" +
                    error.message +
                    "\n\nThe Potential Stay has been left in place."
                );
            } finally {
                button.disabled = false;
                button.innerText = originalText;
            }
        });

        meetModal.addEventListener('input', event => {
            clearMeetFieldError(event.target);
            setMeetGreetSaveError();
        });
        document.getElementById('saveModalBtn').addEventListener('click', async function() {
            if (this.disabled) return;
            const date = document.getElementById('modalBookingDate');
            if (!date.value) return reportMeetFieldError(date.id, 'Choose a Meet & Greet date.');

            const originalEvent = activeEditingEvent;
            const original = originalEvent?.extendedProps;
            const dogName = document.getElementById('modalDogName').value.trim();
            const ownerField = document.getElementById('modalMeetOwnerName');
            const phoneField = document.getElementById('modalMeetPhone');
            const ownerName = ownerField.value.trim();
            const phone = phoneField.value.trim();
            const requestSource = meetModal.querySelector('[data-v1112-meet-source]')?.value || '';
            const time = normalizeMeetGreetClock(document.getElementById('modalBookingTime').value);
            const breed = document.getElementById('modalBreed').value.trim() || 'N/A';
            const startDate = date.value;
            const originalDate = selectedClickDateStr;
            if (!dogName) return reportMeetFieldError('modalDogName', 'Enter the pet name.');
            if (!time) return reportMeetFieldError('modalBookingTime', 'Enter a valid time, such as 14:30 or 2:30 PM.');
            if (!ownerName && (!original || (original.ownerName || original.owner))) return reportMeetFieldError(ownerField.id, 'Enter the owner name.');
            if (!phone && (!original || (original.phone && original.phone !== 'N/A'))) return reportMeetFieldError(phoneField.id, 'Enter the owner contact number.');

            const details = { dogName, ownerName, phone, requestSource, breed, startDate, endDate: startDate };
            const localMeets = getLocalArray('temporaryMeetGreets');
            if (!original) {
                const notes = `Meet & Greet scheduled at ${time}`;
                const newMeet = {
                    id:'meet_' + Date.now(), title:`⏰ ${time} - Meet & Greet: ${dogName}`, start:startDate, end:startDate,
                    allDay:true, backgroundColor:'#0f766e', textColor:'#ffffff',
                    extendedProps:{ isMeetGreet:true, breed, time, dogName, owner:ownerName, ownerName, phone, requestSource, notes, editLink:'' }
                };
                localMeets.push(newMeet);
                setLocalArray('temporaryMeetGreets', localMeets);
                refreshCalendarData();
                meetModal.style.display = 'none';
                void sendPayloadToAppsScript({ action:'create', ...details, notes }).catch(error => {
                    console.error('Meet & Greet creation failed:', error);
                });
                return;
            }

            const deleteButton = document.getElementById('deleteModalBtn');
            this.disabled = true;
            deleteButton.disabled = true;
            this.textContent = 'Saving…';
            setMeetGreetSaveError();
            try {
                const receipt = await sendPayloadToAppsScript({
                    action:'update', ...details, time, stayId:original.stayId || '',
                    originalDogName:original.dogName, originalStartDate:originalDate, originalNotes:original.notes || ''
                });
                const booking = receipt?.booking;
                if (receipt?.result !== 'success' || !receipt.previousBooking || booking?.startDate !== startDate ||
                    booking.endDate !== startDate || booking.dogName !== dogName || meetGreetTimeFromNotes(booking.notes) !== time) {
                    throw new Error('The saved schedule could not be confirmed. Refresh the Calendar before trying again.');
                }
                const local = getLocalArray('temporaryMeetGreets');
                const localIndex = originalEvent.id ? local.findIndex(event => event.id === originalEvent.id) : -1;
                if (localIndex >= 0) {
                    const event = local[localIndex];
                    event.start = startDate;
                    event.end = startDate;
                    event.title = `⏰ ${time} - Meet & Greet: ${dogName}`;
                    Object.assign(event.extendedProps, { breed, time, timeUnconfirmed:false, dogName, owner:ownerName,
                        ownerName, phone, requestSource:booking.requestSource, notes:booking.notes });
                    setLocalArray('temporaryMeetGreets', local);
                }
                rememberMeetGreetEdit(receipt.previousBooking, booking);
                meetModal.style.display = 'none';
                refreshCalendarData();
            } catch (error) {
                setMeetGreetSaveError(error?.message || 'The schedule could not be saved. Try again.');
            } finally {
                this.disabled = false;
                deleteButton.disabled = false;
                this.textContent = 'Save';
            }
        });

        document.getElementById('deleteModalBtn').addEventListener('click', function() {
            if (!activeEditingEvent) return;
            const originalProps = activeEditingEvent.extendedProps;
            if (!confirm(`Are you sure you want to permanently delete the Meet & Greet for ${originalProps.dogName}?`)) return;

            document.getElementById('customBookingModal').style.display = "none";
            let localMeets = JSON.parse(localStorage.getItem('temporaryMeetGreets') || '[]');
            localMeets = localMeets.filter(meet => !(meet.start === selectedClickDateStr && meet.extendedProps.dogName === originalProps.dogName));
            localStorage.setItem('temporaryMeetGreets', JSON.stringify(localMeets));
            refreshCalendarData();

            sendPayloadToAppsScript({
                action: "delete", originalDogName: originalProps.dogName, originalStartDate: selectedClickDateStr
            });
        });

        if (WAFFLE_PAGE === 'directory') {
            window.addEventListener('scroll', scheduleDirectoryProfileIdentity, {passive:true, capture:true});
            window.addEventListener('resize', scheduleDirectoryProfileIdentity);
            loadGuestDirectoryConsolidated()
                .catch(error =>
                    console.error(error)
                );
        }

        if (WAFFLE_PAGE === 'reminders') {
            loadRemindersNotes()
                .catch(error =>
                    console.error(error)
                );
        }

        if (WAFFLE_PAGE === 'audit') {
            loadAuditLog()
                .catch(error =>
                    console.error(error)
                );
        }
    });

    function refreshPotentialOverlap() {
        const modal = document.getElementById('potentialStayModal');
        if (!modal || modal.hidden) return;
        window.WAFFLE_PHASE4_CORE?.renderBookingOverlap?.(
            document.getElementById('potStartDate').value, document.getElementById('potEndDate').value,
            document.getElementById('potDogName').value, modal.querySelector('[data-potential-overlap]'));
    }
    const potentialOriginalFields = {potDogName:'Pet name', potStartDate:'Check-in', potEndDate:'Check-out',
        potOwnerName:'Owner', potPhone:'Contact number', potBreedChoice:'Breed', potBreed:'Breed', potNotes:'Notes'};
    let potentialOriginalValues = null;
    function updatePotentialOriginal() {
        const summary = document.querySelector('[data-potential-original]');
        if (!summary) return;
        summary.hidden = !potentialOriginalValues;
        const changes = new Set();
        for (const [key, label] of Object.entries(potentialOriginalFields)) {
            const input = document.getElementById(key);
            const changed = Boolean(potentialOriginalValues && input.value !== potentialOriginalValues[key]);
            input.classList.toggle('palz-booking-date-changed', changed);
            if (changed) changes.add(label);
        }
        const status = summary.querySelector('[data-booking-date-changes]');
        const text = changes.size ? 'Changed: ' + [...changes].join(', ') : '';
        if (status.textContent !== text) status.textContent = text;
    }
    document.addEventListener('input', event => {
        if (event.target.matches('#potStartDate,#potEndDate,#potDogName')) refreshPotentialOverlap();
        if (Object.hasOwn(potentialOriginalFields, event.target.id)) updatePotentialOriginal();
    });
    document.addEventListener('change', event => {
        if (Object.hasOwn(potentialOriginalFields, event.target.id)) updatePotentialOriginal();
    });
    function resetPotentialSaveCheck() {
        const button = document.getElementById('savePotentialBtn');
        button.parentElement.querySelector('[data-booking-save-check]')?.remove();
        button.disabled = false;
        delete button.dataset.queued;
        ['confirmStayBtn', 'deletePotentialBtn', 'potentialIntakeLinkBtn'].forEach(id => {
            document.getElementById(id).disabled = false;
        });
    }
    function openNewPotentialModal() {
        document.getElementById('potentialStayModal')?.resetValidation?.();
        activeEditingPotentialId = null;
        activeEditingPotential = null;

        document.getElementById('potentialModalTitle').lastChild.textContent = ' Potential stay request';
        document.getElementById('potDogName').value = "";
        document.getElementById('potBreed').value = "";
        document.getElementById('potSpecies').value = 'dog';
        document.getElementById('potSpecies').disabled = false;
        v108SetBoardingBreedChoices(document.getElementById('potentialStayModal'));
        document.getElementById('potStartDate').value = getLocalTodayDateString();
        document.getElementById('potEndDate').value = getLocalTodayDateString();
        document.getElementById('potOwnerName').value = "";
        document.getElementById('potPhone').value = "";
        document.getElementById('potNotes').value = "";
        document.getElementById('potWaitlisted').checked = false;
        resetPotentialSaveCheck();

        document.getElementById('deletePotentialBtn').style.display = "none";
        document.getElementById('confirmStayBtn').style.display = "none";
        document.getElementById('potentialIntakeLinkBtn').style.display = "none";
        document.getElementById('savePotentialBtn').innerText = "Save potential stay";
        document.getElementById('savePotentialBtn').className = 'primary';

        showPotentialStayModal();
        document.getElementById('potDogName').focus({ preventScroll: true });
    }

    function openEditPotentialModal(event) {
        document.getElementById('potentialStayModal')?.resetValidation?.();
        activeEditingPotentialId = event.id;
        const props = event.extendedProps;

        activeEditingPotential = {
            id: event.id,
            dogName: props.dogName || "",
            breed: props.breed || "N/A",
            species: props.species === 'cat' ? 'cat' : 'dog',
            rawStartDate: props.rawStartDate || event.startStr,
            rawEndDate: props.rawEndDate || props.rawStartDate || event.startStr,
            ownerName: props.owner || props.ownerName || "",
            phone: props.phone || "",
            dogId: props.dogId || "",
            stayId: props.stayId || "",
            notes: props.notes || "",
            waitlisted: props.waitlisted === true
        };

        document.getElementById('potentialModalTitle').lastChild.textContent = ' Manage potential stay';
        document.getElementById('potSpecies').value = activeEditingPotential.species === 'cat' ? 'cat' : 'dog';
        document.getElementById('potSpecies').disabled = true;
        v108SetBoardingBreedChoices(document.getElementById('potentialStayModal'), activeEditingPotential.breed === 'N/A' ? '' : activeEditingPotential.breed);
        document.getElementById('potDogName').value = activeEditingPotential.dogName;
        document.getElementById('potStartDate').value = activeEditingPotential.rawStartDate;
        document.getElementById('potEndDate').value = activeEditingPotential.rawEndDate;
        document.getElementById('potOwnerName').value = activeEditingPotential.ownerName;
        document.getElementById('potPhone').value = activeEditingPotential.phone;
        document.getElementById('potNotes').value = activeEditingPotential.notes;
        document.getElementById('potWaitlisted').checked = activeEditingPotential.waitlisted;
        resetPotentialSaveCheck();

        document.getElementById('deletePotentialBtn').style.display = "inline-block";
        document.getElementById('confirmStayBtn').style.display = "inline-block";
        document.getElementById('potentialIntakeLinkBtn').style.display = "inline-block";
        document.getElementById('savePotentialBtn').innerText = "Update Details";
        document.getElementById('savePotentialBtn').className = '';

        showPotentialStayModal();
    }

    function getLocalArray(key) {
        try {
            const value = JSON.parse(localStorage.getItem(key) || '[]');
            return Array.isArray(value) ? value : [];
        } catch (error) {
            console.warn(`Unable to read ${key} from localStorage.`, error);
            return [];
        }
    }

    function setLocalArray(key, value) {
        localStorage.setItem(key, JSON.stringify(Array.isArray(value) ? value : []));
    }

    function makePotentialKey(dogName, startDate, endDate) {
        return [
            String(dogName || "").trim().toLowerCase(),
            String(startDate || "").trim(),
            String(endDate || startDate || "").trim()
        ].join('|');
    }

    function getPendingPotentialRemovals() {
        return getLocalArray('pendingPotentialRemovals');
    }

    function addPendingPotentialRemoval(key) {
        if (!key) return;
        const pending = getPendingPotentialRemovals();
        if (!pending.includes(key)) {
            pending.push(key);
            setLocalArray('pendingPotentialRemovals', pending);
        }
    }

    function buildDisplayEndDate(endDate) {
        const parts = String(endDate || "").split('-');
        if (parts.length !== 3) return endDate;

        const dateObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        dateObj.setDate(dateObj.getDate() + 1);

        return dateObj.getFullYear() + '-' +
            String(dateObj.getMonth() + 1).padStart(2, '0') + '-' +
            String(dateObj.getDate()).padStart(2, '0');
    }

    function buildPotentialEvent(id, dogName, breed, startDate, endDate, ownerName, phone, notes, stayId = '', species = 'dog', waitlisted = false) {
        return {
            id: id,
            title: `❓ Potential: ${dogName}`,
            start: startDate,
            end: buildDisplayEndDate(endDate),
            allDay: true,
            classNames: ['fc-event-potential'],
            extendedProps: {
                isPotential: true,
                waitlisted,
                isMeetGreet: false,
                stayId: String(stayId || ''),
                dogName: dogName,
                breed: breed,
                species: species === 'cat' ? 'cat' : 'dog',
                owner: ownerName,
                ownerName: ownerName,
                phone: phone,
                rawStartDate: startDate,
                rawEndDate: endDate,
                notes: notes,
                bookingType: "Potential Stay",
                editLink: ""
            }
        };
    }

    function buildConfirmedEvent(id, dogName, breed, startDate, endDate, ownerName, phone, notes, dogId = '', stayId = '', species = 'dog') {
        return {
            id: id,
            title: dogName,
            start: startDate,
            end: buildDisplayEndDate(endDate),
            allDay: true,
            backgroundColor: stringToColor(dogName),
            textColor: '#ffffff',
            extendedProps: {
                isPotential: false,
                isMeetGreet: false,
                dogName: dogName,
                breed: breed,
                species: species === 'cat' ? 'cat' : 'dog',
                owner: ownerName,
                ownerName: ownerName,
                phone: phone,
                dogId: dogId,
                stayId: String(stayId || ''),
                notes: notes || "Confirmed from Potential Stay",
                rawStartDate: startDate,
                rawEndDate: endDate,
                bookingType: "Confirmed Boarding",
                editLink: ""
            }
        };
    }

    function countDogsInName(name) {
        const text = String(name || "");
        if (text.includes('&') || text.toLowerCase().includes(' and ')) {
            return text.split(/&|\s+and\s+/i).map(s => s.trim()).filter(Boolean).length || 1;
        }
        return 1;
    }

    function addLocalEventCapacity(event) {
        if (!event) return;

        const props = event.extendedProps || {};
        const name = props.dogName || event.title || "";
        const dogCount = countDogsInName(name);

        const startDate = props.rawStartDate || event.start;
        const endDate = props.rawEndDate || startDate;
        if (!startDate) return;

        const start = new Date(String(startDate).split('T')[0] + 'T00:00:00');
        const end = new Date(String(endDate).split('T')[0] + 'T00:00:00');
        if (isNaN(start.getTime()) || isNaN(end.getTime())) return;

        const cursor = new Date(start.getTime());
        while (cursor <= end) {
            const dateStr = cursor.getFullYear() + '-' +
                String(cursor.getMonth() + 1).padStart(2, '0') + '-' +
                String(cursor.getDate()).padStart(2, '0');
            dailyCapacityCounts[dateStr] = (dailyCapacityCounts[dateStr] || 0) + dogCount;
            cursor.setDate(cursor.getDate() + 1);
        }
    }

    function parseCsvDate(value) {
        const text = String(value || "").replace(/^"|"$/g, '').trim();
        if (!text) return "";

        if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);

        const slashParts = text.split('/');
        if (slashParts.length === 3) {
            return slashParts[2] + '-' + slashParts[1].padStart(2, '0') + '-' + slashParts[0].padStart(2, '0');
        }

        return text;
    }

    function getCsvBookingRecords(csvText) {
        if (!csvText) return null;

        const parsedCsv = window.WaffleCsv?.parse(csvText);
        if (!parsedCsv?.ok || !parsedCsv.records.length) return null;
        const records = [];
        const header = parsedCsv.records[0].cells.map(value => String(value || '').trim().toLowerCase());
        const dogIdColumn = header.indexOf('dog id');
        const stayIdColumn = header.indexOf('stay id');
        let invalidBookingRow = false;

        for (let i = 1; i < parsedCsv.records.length; i++) {
            const row = parsedCsv.records[i];
            if (!row.raw.trim()) continue;

            const columns = row.cells;
            const dogName = String(columns[1] || '').trim();
            const startDate = parseCsvDate(columns[3]);
            const endDate = parseCsvDate(columns[4]) || startDate;
            const bookingType = String(columns[11] || '').trim();

            if (dogName && startDate) {
                records.push({
                    dogName,
                    stayId: stayIdColumn >= 0 ? String(columns[stayIdColumn] || '').trim() : '',
                    breed: String(columns[2] || '').trim(),
                    startDate,
                    endDate,
                    ownerName: String(columns[5] || '').trim(),
                    phone: String(columns[6] || '').trim(),
                    dogId: dogIdColumn >= 0 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(columns[dogIdColumn] || '').trim())
                        ? String(columns[dogIdColumn] || '').trim()
                        : '',
                    bookingType,
                    key: makePotentialKey(dogName, startDate, endDate)
                });
            } else invalidBookingRow = true;
        }

        return records.length && !invalidBookingRow ? records : null;
    }

    function reconcileTemporaryEvents(csvText) {
        const records = getCsvBookingRecords(csvText);
        // A failed or malformed snapshot is not evidence that optimistic
        // bookings disappeared. In particular, do not clear pending hides.
        if (!records) return false;
        const confirmedIdentity = event =>
            typeof v1105ConfirmedStayIdentity === 'function'
                ? v1105ConfirmedStayIdentity(event)
                : '';
        const sameConfirmedIdentity = (left, right) =>
            typeof v1105SameConfirmedStayIdentity === 'function'
                ? v1105SameConfirmedStayIdentity(left, right)
                : '';

        const sheetPotentialKeys = new Set(
            records
                .filter(r => r.bookingType.toLowerCase() === 'potential stay')
                .map(r => r.key)
        );

        const sheetBoardingEvents = new Map(
            records
                .filter(r => {
                    const type = r.bookingType.toLowerCase();
                    return type === 'boarding' || type === 'confirmed boarding';
                })
                .map(r => ({
                    key: r.key,
                    event: {
                        title: r.dogName,
                        start: r.startDate,
                        end: r.endDate,
                        extendedProps: {
                            dogName: r.dogName,
                            stayId: r.stayId,
                            breed: r.breed,
                            dogId: r.dogId,
                            owner: r.ownerName,
                            ownerName: r.ownerName,
                            phone: r.phone,
                            rawStartDate: r.startDate,
                            rawEndDate: r.endDate,
                            bookingType: 'Confirmed Boarding'
                        }
                    }
                }))
                .reduce((map, r) => {
                    if (!map.has(r.key)) map.set(r.key, new Set());
                    map.get(r.key).add(r.event);
                    return map;
                }, new Map())
        );

        const meetKeys = new Set(
            records
                .filter(r => r.bookingType.toLowerCase() === 'meet & greet')
                .map(r => r.dogName.trim().toLowerCase() + '|' + r.startDate)
        );

        const localPotentials = getLocalArray('temporaryPotentialStays').filter(event => {
            const props = event.extendedProps || {};
            const key = makePotentialKey(
                props.dogName,
                props.rawStartDate || event.start,
                props.rawEndDate || props.rawStartDate || event.start
            );
            return !sheetPotentialKeys.has(key);
        });
        setLocalArray('temporaryPotentialStays', localPotentials);

        const localConfirmed = getLocalArray('temporaryConfirmedStays').filter(event => {
            const props = event.extendedProps || {};
            const key = makePotentialKey(
                props.dogName || event.title,
                props.rawStartDate || event.start,
                props.rawEndDate || props.rawStartDate || event.start
            );
            const stayId = String(props.stayId || '').trim();
            // Keep the optimistic date edit while the stale CSV still shows
            // the same stable booking at its old dates. Do not merge payloads.
            const matchingStableStay = stayId && records.some(record => {
                if (String(record.stayId || '').trim().toLowerCase() !== stayId.toLowerCase()) return false;
                const type = record.bookingType.toLowerCase();
                if (type !== 'boarding' && type !== 'confirmed boarding') return false;
                const authoritative = { title: record.dogName, start: record.startDate, end: record.endDate, extendedProps: {
                    dogName: record.dogName, stayId: record.stayId, dogId: record.dogId, species: record.species, breed: record.breed,
                    owner: record.ownerName, ownerName: record.ownerName, phone: record.phone,
                    rawStartDate: record.startDate, rawEndDate: record.endDate
                } };
                return typeof v1105StableStayCompatible === 'function' && v1105StableStayCompatible(event, authoritative, true);
            });
            if (props.dateUpdatePending && stayId && matchingStableStay) return true;
            const matches = sheetBoardingEvents.get(key);
            if (!matches) return true;
            const identity = confirmedIdentity(event);
            if (!identity) return true;
            const sameIdentityRows = [...matches].filter(authoritative => confirmedIdentity(authoritative) === identity);
            const knownDogIds = new Set(sameIdentityRows.map(row => String(row?.extendedProps?.dogId || '').trim().toLowerCase()).filter(Boolean));
            const localDogId = String(props.dogId || '').trim().toLowerCase();
            if (localDogId && knownDogIds.size && !knownDogIds.has(localDogId)) return true;
            if (knownDogIds.size > 1 && !localDogId) return true;
            const candidates = knownDogIds.size > 1
                ? sameIdentityRows.filter(authoritative => {
                    const authoritativeDogId = String(authoritative?.extendedProps?.dogId || '').trim().toLowerCase();
                    return authoritativeDogId && authoritativeDogId === localDogId;
                })
                : sameIdentityRows;
            return !candidates.some(authoritative => sameConfirmedIdentity(event, authoritative));
        });
        setLocalArray('temporaryConfirmedStays', localConfirmed);

        const localMeets = getLocalArray('temporaryMeetGreets').filter(event => {
            const props = event.extendedProps || {};
            const key = String(props.dogName || "").trim().toLowerCase() + '|' + parseCsvDate(event.start);
            return !meetKeys.has(key);
        });
        setLocalArray('temporaryMeetGreets', localMeets);

        // Drop an optimistic date overlay only once authoritative raw dates
        // for the same stay ID match the edited dates.
        const dateOverlays = getLocalArray('temporaryConfirmedStays').map(event => {
            const props = event.extendedProps || {};
            if (!props.dateUpdatePending || !props.stayId) return event;
            const match = records.find(record => String(record.stayId || '').trim().toLowerCase() === String(props.stayId || '').trim().toLowerCase() &&
                record.startDate === String(props.rawStartDate || '').slice(0, 10) &&
                record.endDate === String(props.rawEndDate || '').slice(0, 10) &&
                typeof v1105StableStayCompatible === 'function' && v1105StableStayCompatible(event, {
                    title: record.dogName, start: record.startDate, end: record.endDate,
                    extendedProps: { dogName: record.dogName, stayId: record.stayId, dogId: record.dogId, species: record.species, breed: record.breed, owner: record.ownerName, ownerName: record.ownerName, phone: record.phone, rawStartDate: record.startDate, rawEndDate: record.endDate }
                }, false));
            if (!match) return event;
            const next = { ...event, extendedProps: { ...props, dateUpdatePending: false } };
            return next;
        });
        setLocalArray('temporaryConfirmedStays', dateOverlays);
        const stillPending = getPendingPotentialRemovals().filter(key => sheetPotentialKeys.has(key));
        setLocalArray('pendingPotentialRemovals', stillPending);
        return true;
    }

    async function fetchSpreadsheetCsv() {
        return (await readCalendarBookingCsv()).csv;
    }

    function calendarViewUsesPostgres() {
        return WAFFLE_PAGE === 'calendar';
    }

    async function readCalendarSnapshot(dedupe = true, background = false) {
        return readVersionedBookingView({action:'get_calendar_postgres',background},90_000,result => {
            if (!(result.source === 'postgres' || (result.source === 'sheets' && result.verified === true)) ||
                typeof result.csv !== 'string' || !Array.isArray(result.potentialStays)) return false;
            const parsed = window.WaffleCsv?.parse(result.csv);
            const headings = parsed?.records[0]?.cells || [];
            if (!parsed?.ok) throw new Error('Malformed spreadsheet CSV.');
            return String(headings[1]).trim().toLowerCase() === 'dog name' &&
                String(headings[3]).trim().toLowerCase() === 'start date' &&
                String(headings[11]).trim().toLowerCase() === 'booking type';
        }, 'Calendar data could not be verified. Refresh to retry.', dedupe);
    }

    async function readCalendarBookingCsv(dedupe = true, background = false) {
        const snapshot = await readCalendarSnapshot(dedupe,background);
        return { csv: snapshot.csv, source: snapshot.source };
    }

    async function readCalendarPotentialWithFallback() {
        const snapshot = await readCalendarSnapshot();
        return { result: 'success', source: snapshot.source, records: snapshot.potentialStays };
    }

    let calendarRefreshCount = 0;
    let calendarReadSequence = 0;
    let appliedCalendarRead = 0;
    function syncSpreadsheetData(options = {}) {
        const backupCache = localStorage.getItem('boardingDataCache');

        const refresh = options.button || document.querySelector('#manualRefreshBtn.palz-refresh-icon');
        const feedback = document.querySelector('[data-calendar-refresh-feedback]');
        if (refresh) {
            calendarRefreshCount += 1;
            refresh.disabled = true;
            refresh.setAttribute('aria-busy', 'true');
        }

        const isCalendar = WAFFLE_PAGE === 'calendar';
        const sequence = isCalendar ? ++calendarReadSequence : 0;
        // A refresh confirming an edit must not join a request sent before it.
        const confirmingEdit = isCalendar && getLocalArray('savedMeetGreetEdits').length > 0;
        if (isCalendar && options.button) {
            readTodayPostgres(true);
            window.dispatchEvent(new Event('waffle:manual-refresh'));
        }
        return (options.read || (calendarViewUsesPostgres() ? readCalendarBookingCsv(!confirmingEdit, options.background === true && !confirmingEdit) : fetchSpreadsheetCsv()))
            .then(read => {
                if (isCalendar && sequence < appliedCalendarRead) return localStorage.getItem('boardingDataCache') || '';
                const source = read?.source === 'postgres' ? 'postgres' : 'sheets';
                let csvText = projectSavedMeetGreetEdits(typeof read === 'string' ? read : read.csv, true);
                localStorage.setItem('boardingDataCache', csvText);
                if (isCalendar) {
                    appliedCalendarRead = sequence;
                    document.body.dataset.calendarReadSource = source;
                    if (typeof showBookingReadSource === 'function') showBookingReadSource('Calendar',source);
                }
                reconcileTemporaryEvents(csvText);
                directoryPhotoRecordsCache = {};
                directoryIntakeStatusCache = {};
                directoryIntakeReads.clear();
                directoryIntakeStatusFreshness.clear();
                directoryLegacyIntakeCache = {};
                refreshCalendarData();
                if (WAFFLE_PAGE === 'calendar' && backupCache && csvText !== backupCache) {
                    window.dispatchEvent(new Event('waffle:boarding-data-updated'));
                }
                loadCareRiskDashboard(csvText).catch(() => {});

                if (feedback) feedback.textContent = '';

                try {
                    window.WaffleStatusSync?.recordAttempt(
                        'boarding',
                        true,
                        { source: source === 'postgres' ? 'postgres' : 'spreadsheet' }
                    );
                } catch (_) { /* Status metadata must never affect the spreadsheet read. */ }

                return csvText;
            })
            .catch(error => {
                try {
                    window.WaffleStatusSync?.recordAttempt(
                        'boarding',
                        false,
                        { source: 'spreadsheet' }
                    );
                } catch (_) { /* Status metadata must never affect the spreadsheet read. */ }
                console.error(error);

                if (isCalendar && sequence >= appliedCalendarRead && typeof showBookingReadSource === 'function') {
                    showBookingReadSource('Calendar',backupCache ? 'cached' : 'unavailable');
                }
                if (feedback) feedback.textContent = backupCache
                    ? 'Refresh failed. Showing the saved calendar.'
                    : 'Calendar could not load. Try refreshing again.';
                throw error;
            }).finally(() => {
                if (refresh && --calendarRefreshCount === 0) {
                    refresh.disabled = false;
                    refresh.removeAttribute('aria-busy');
                }
            });
    }

    function scheduleSpreadsheetSync() {
        [1500, 4000, 10000].forEach(delay => {
            setTimeout(() => {
                syncSpreadsheetData({background:true}).catch(() => {});
            }, delay);
        });
    }

    /**
     * Reliable cross-origin Apps Script call.
     *
     * The previous version used fetch(..., mode: 'no-cors'). That returns an
     * opaque response, so the page cannot tell whether Apps Script saved the
     * row or returned an error. This JSONP call receives the real backend
     * success/error response before the UI is changed.
     */
    function sendPayloadToAppsScript(payload) {
        return new Promise((resolve, reject) => {
            if (!APPS_SCRIPT_WEBAPP_URL || APPS_SCRIPT_WEBAPP_URL.includes('YOUR_APPS_SCRIPT_WEBAPP_URL_HERE')) {
                reject(new Error("Apps Script Web App URL is not configured."));
                return;
            }

            const callbackName = '__waffleAppsScript_' +
                Date.now() + '_' + Math.random().toString(36).slice(2);

            const script = document.createElement('script');
            let finished = false;

            const cleanup = () => {
                if (finished) return;
                finished = true;
                clearTimeout(timeoutId);
                try { delete window[callbackName]; } catch (_) { window[callbackName] = undefined; }
                if (script.parentNode) script.parentNode.removeChild(script);
            };

            const timeoutId = setTimeout(() => {
                cleanup();
                reject(new Error(
                    "Apps Script did not respond. Check that the Web App is deployed as 'Execute as: Me' and 'Who has access: Anyone', then confirm the /exec URL in index.html is the current deployment URL."
                ));
            }, 15000);

            window[callbackName] = response => {
                cleanup();

                if (response && response.result === 'success') {
                    console.log(`Apps Script action (${payload.action}) saved successfully.`, response);

                    // Boarding/calendar actions still need the published CSV to refresh.
                    // Belongings actions use their own shared Pet_Belongings sheet and
                    // should NOT trigger delayed calendar syncs, because those syncs
                    // rebuild the belongings DOM while a photo upload is still running.
                    const belongingsOnlyActions = new Set([
                        'save_belongings',
                        'delete_belongings_photo', 'set_belonging_returned',
                        // These update the operations sheet, not calendar dates.
                        'checkin_stay', 'checkout_stay', 'early_checkout_stay', 'save_business_name', 'mark_meet_greet_done'
                    ]);

                    if (!belongingsOnlyActions.has(String(payload.action || ''))) {
                        scheduleSpreadsheetSync();
                    }

                    resolve(response);
                } else {
                    reject(new Error(
                        response && response.error
                            ? response.error
                            : "Apps Script returned an unknown error."
                    ));
                }
            };

            script.onerror = () => {
                cleanup();
                reject(new Error(
                    "Could not reach the Apps Script Web App. Check the deployment URL and Web App access permissions."
                ));
            };

            const separator = APPS_SCRIPT_WEBAPP_URL.includes('?') ? '&' : '?';
            script.src =
                APPS_SCRIPT_WEBAPP_URL +
                separator +
                'callback=' + encodeURIComponent(callbackName) +
                '&payload=' + encodeURIComponent(JSON.stringify(payload)) +
                '&_ts=' + Date.now();

            document.body.appendChild(script);
        });
    }

    function formatReminderTimestamp(value) {
        if (!value) return '';

        const date =
            new Date(value);

        if (
            Number.isNaN(
                date.getTime()
            )
        ) {
            return String(value);
        }

        return date.toLocaleString(
            'en-AU',
            {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: 'numeric',
                minute: '2-digit'
            }
        );
    }

    function formatReminderDate(dateStr) {
        if (!dateStr) return '';

        const date =
            new Date(
                dateStr +
                'T00:00:00'
            );

        if (
            Number.isNaN(
                date.getTime()
            )
        ) {
            return dateStr;
        }

        return date.toLocaleDateString(
            'en-AU',
            {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
                year: 'numeric'
            }
        );
    }

    function formatReminderTime(timeStr) {
        const text =
            String(timeStr || '')
                .trim();

        if (
            !/^\d{1,2}:\d{2}$/
                .test(text)
        ) {
            return text;
        }

        const [hours, minutes] =
            text.split(':')
                .map(Number);

        const date =
            new Date();

        date.setHours(
            hours,
            minutes,
            0,
            0
        );

        return date.toLocaleTimeString(
            'en-AU',
            {
                hour: 'numeric',
                minute: '2-digit'
            }
        );
    }

    function getReminderState(record) {
        if (
            String(
                record.status || ''
            ).toLowerCase() ===
                'done'
        ) {
            return {
                key: 'done',
                label: 'Done'
            };
        }

        if (!record.reminderDate) {
            return {
                key: 'note',
                label: 'Note'
            };
        }

        const today =
            getLocalTodayDateString();

        if (
            record.reminderDate <
            today
        ) {
            return {
                key: 'overdue',
                label: 'Overdue'
            };
        }

        if (
            record.reminderDate ===
            today
        ) {
            if (
                record.reminderTime &&
                /^\d{1,2}:\d{2}$/.test(
                    String(
                        record.reminderTime
                    )
                )
            ) {
                const now =
                    new Date();

                const [hours, minutes] =
                    String(
                        record.reminderTime
                    )
                        .split(':')
                        .map(Number);

                const due =
                    new Date();

                due.setHours(
                    hours,
                    minutes,
                    0,
                    0
                );

                if (
                    due.getTime() <
                    now.getTime()
                ) {
                    return {
                        key: 'overdue',
                        label: 'Overdue'
                    };
                }
            }

            return {
                key: 'today',
                label: 'Today'
            };
        }

        return {
            key: 'upcoming',
            label: 'Upcoming'
        };
    }

    function getReminderScheduleText(record) {
        if (!record.reminderDate) {
            return '🗒️ General note';
        }

        const dateText =
            formatReminderDate(
                record.reminderDate
            );

        const timeText =
            record.reminderTime
                ? formatReminderTime(
                    record.reminderTime
                )
                : '';

        return (
            '⏰ ' +
            dateText +
            (
                timeText
                    ? ' · ' +
                      timeText
                    : ''
            )
        );
    }

    function renderRemindersNotes() {
        const grid =
            document.getElementById(
                'remindersNotesGrid'
            );

        const countEl =
            document.getElementById(
                'remindersResultCount'
            );

        if (
            !grid ||
            !countEl
        ) {
            return;
        }

        const filter =
            document.getElementById(
                'remindersStatusFilter'
            )?.value ||
            'open';

        const filtered =
            remindersNotesRecords
                .filter(record => {
                    const isDone =
                        String(
                            record.status || ''
                        ).toLowerCase() ===
                            'done';

                    const state =
                        getReminderState(record);

                    if (filter === 'open') {
                        return !isDone;
                    }

                    if (filter === 'done') {
                        return isDone;
                    }

                    if (
                        filter === 'overdue' ||
                        filter === 'today' ||
                        filter === 'upcoming'
                    ) {
                        return state.key === filter;
                    }

                    return true;
                });

        updateV10ReminderFilterCounts();

        countEl.textContent =
            `${filtered.length} ${
                filtered.length === 1
                    ? 'note'
                    : 'notes'
            }`;

        if (!filtered.length) {
            grid.innerHTML =
                filter === 'done'
                    ? '<div class="reminders-empty">No completed reminders yet.</div>'
                    : '<div class="reminders-empty">No open reminders or notes. Use “Add Sticky Note” to leave something for the team.</div>';

            return;
        }

        grid.innerHTML =
            filtered
                .map(record => {
                    const state =
                        getReminderState(
                            record
                        );

                    const dog =
                        String(
                            record.dogName ||
                            ''
                        ).trim();

                    const author =
                        String(
                            record.author ||
                            'Team member'
                        ).trim();

                    const schedule =
                        getReminderScheduleText(
                            record
                        );

                    const created =
                        formatReminderTimestamp(
                            record.createdAt
                        );

                    const completed =
                        record.completedAt
                            ? formatReminderTimestamp(
                                record.completedAt
                            )
                            : '';

                    const isDone =
                        state.key ===
                        'done';

                    return `
                        <article
                            class="reminder-sticky state-${escapeDashboardHtml(state.key)}"
                            data-reminder-note-id="${escapeDashboardHtml(record.noteId || '')}">
                            <div class="reminder-sticky-top">
                                <div class="reminder-sticky-dog">
                                    ${dog
                                        ? `🐾 ${escapeDashboardHtml(dog)}`
                                        : '📌 Team note'}
                                </div>
                                <span class="reminder-state-chip">
                                    ${escapeDashboardHtml(state.label)}
                                </span>
                            </div>

                            <div class="reminder-sticky-schedule">
                                ${escapeDashboardHtml(schedule)}
                            </div>

                            <div class="reminder-sticky-text">${escapeDashboardHtml(record.note || '')}</div>

                            <div class="reminder-sticky-footer">
                                <div class="reminder-sticky-author">
                                    By ${escapeDashboardHtml(author)}
                                    ${created
                                        ? `<br>${escapeDashboardHtml(created)}`
                                        : ''}
                                    ${completed
                                        ? `<br>Completed ${escapeDashboardHtml(completed)}`
                                        : ''}
                                </div>

                                <div class="reminder-sticky-actions">
                                    ${!isDone
                                        ? `
                                            <button
                                                type="button"
                                                class="reminder-icon-btn"
                                                data-reminder-action="edit"
                                                title="Edit note"
                                                aria-label="Edit note">✏️</button>

                                            <button
                                                type="button"
                                                class="reminder-icon-btn"
                                                data-reminder-action="done"
                                                title="Mark complete"
                                                aria-label="Mark complete">✓</button>
                                          `
                                        : `
                                            <button
                                                type="button"
                                                class="reminder-icon-btn"
                                                data-reminder-action="reopen"
                                                title="Reopen reminder"
                                                aria-label="Reopen reminder">↺</button>
                                          `
                                    }

                                    <button
                                        type="button"
                                        class="reminder-icon-btn"
                                        data-reminder-action="delete"
                                        title="Delete note"
                                        aria-label="Delete note">🗑️</button>
                                </div>
                            </div>
                        </article>
                    `;
                })
                .join('');
    }

    async function loadRemindersNotes(options = {}) {
        const button =
            options.button ||
            null;

        const grid =
            document.getElementById(
                'remindersNotesGrid'
            );

        if (button) {
            button.disabled = true;
            button.textContent =
                '⏳ Refreshing...';
        }

        if (
            grid &&
            !remindersNotesRecords.length
        ) {
            grid.innerHTML =
                v101SkeletonHtml(
                    'reminders',
                    4
                );
        }

        const applyResponse =
            response => {
                remindersNotesRecords =
                    Array.isArray(
                        response.records
                    )
                        ? response.records
                        : [];

                renderRemindersNotes();
            };

        try {
            let cachedRendered = false;

            const swr =
                await queryAppsScriptSWR(
                    {
                        action:
                            'get_reminders_notes',
                        limit: 500
                    },
                    {
                        cacheKey:
                            'reminders:all',
                        maxAttempts: 2,
                        timeoutMs: 45000,
                        maxStaleMs:
                            6 * 60 * 60 * 1000,
                        onCached:
                            cachedResponse => {
                                cachedRendered =
                                    true;

                                applyResponse(
                                    cachedResponse
                                );
                            }
                    }
                );

            if (
                !swr.unchanged ||
                !cachedRendered
            ) {
                applyResponse(swr.data);
            }

        } catch (error) {
            console.error(
                'Reminders & Notes load failed:',
                error
            );

            if (
                grid &&
                !remindersNotesRecords.length
            ) {
                grid.innerHTML =
                    `<div class="reminders-error">⚠️ Reminders &amp; Notes could not be loaded.<br>${escapeDashboardHtml(error.message || String(error))}</div>`;
            }

        } finally {
            if (button) {
                button.disabled = false;
                button.textContent =
                    '🔄 Refresh';
            }
        }
    }


    function openReminderComposer(record = null) {
        activeReminderUpdatedAt = record?.updatedAt;
        const composer =
            document.getElementById(
                'reminderComposer'
            );

        activeReminderNoteId =
            record
                ? String(
                    record.noteId ||
                    ''
                )
                : null;

        document.getElementById(
            'reminderComposerTitle'
        ).textContent =
            record
                ? 'Edit Sticky Note'
                : 'Add Sticky Note';

        document.getElementById(
            'reminderDogName'
        ).value =
            record
                ? String(
                    record.dogName ||
                    ''
                )
                : '';

        document.getElementById(
            'reminderDate'
        ).value =
            record
                ? String(
                    record.reminderDate ||
                    ''
                )
                : '';

        document.getElementById(
            'reminderTime'
        ).value =
            record
                ? String(
                    record.reminderTime ||
                    ''
                )
                : '';

        document.getElementById(
            'reminderText'
        ).value =
            record
                ? String(
                    record.note ||
                    ''
                )
                : '';

        const savedAuthor =
            localStorage.getItem(
                'waffleReminderAuthor'
            ) || '';

        document.getElementById(
            'reminderAuthor'
        ).value =
            record
                ? String(
                    record.author ||
                    savedAuthor
                )
                : savedAuthor;

        const status =
            document.getElementById(
                'reminderComposerStatus'
            );

        status.textContent = '';
        status.className =
            'reminder-composer-status';

        document.getElementById(
            'saveReminderBtn'
        ).textContent =
            record
                ? '💾 Save Changes'
                : '📌 Save Sticky Note';

        composer.hidden = false;
        document.body.classList.add('v10-reminder-composer-open');

        setTimeout(() => {
            document.getElementById(
                'reminderText'
            ).focus();

            composer.scrollIntoView({
                behavior: 'smooth',
                block: 'start'
            });
        }, 0);
    }

    function closeReminderComposer() {
        activeReminderNoteId = null;
        activeReminderUpdatedAt = undefined;

        document.getElementById(
            'reminderComposer'
        ).hidden = true;

        document.body.classList.remove('v10-reminder-composer-open');

        document.getElementById(
            'reminderComposerStatus'
        ).textContent = '';
    }

    async function saveReminderNote() {
        const note =
            String(
                document.getElementById(
                    'reminderText'
                ).value ||
                ''
            ).trim();

        const author =
            String(
                document.getElementById(
                    'reminderAuthor'
                ).value ||
                ''
            ).trim();

        const dogName =
            String(
                document.getElementById(
                    'reminderDogName'
                ).value ||
                ''
            ).trim();

        const reminderDate =
            String(
                document.getElementById(
                    'reminderDate'
                ).value ||
                ''
            ).trim();

        const reminderTime =
            String(
                document.getElementById(
                    'reminderTime'
                ).value ||
                ''
            ).trim();

        const status =
            document.getElementById(
                'reminderComposerStatus'
            );

        if (!note) {
            status.textContent =
                'Please enter the reminder or note.';
            status.className =
                'reminder-composer-status error';

            document.getElementById(
                'reminderText'
            ).focus();

            return;
        }

        if (
            reminderTime &&
            !reminderDate
        ) {
            status.textContent =
                'Choose a reminder date when adding an expected time.';
            status.className =
                'reminder-composer-status error';

            document.getElementById(
                'reminderDate'
            ).focus();

            return;
        }

        const button =
            document.getElementById(
                'saveReminderBtn'
            );

        button.disabled = true;
        button.textContent =
            '⏳ Saving...';

        status.textContent =
            'Saving shared note...';
        status.className =
            'reminder-composer-status';

        try {
            if (author) {
                localStorage.setItem(
                    'waffleReminderAuthor',
                    author
                );
            }

            await queryAppsScript(
                {
                    action:
                        'save_reminder_note',
                    noteId:
                        activeReminderNoteId ||
                        '',
                    expectedUpdatedAt: activeReminderUpdatedAt,
                    note,
                    dogName,
                    reminderDate,
                    reminderTime,
                    author
                },
                {
                    maxAttempts: 2,
                    timeoutMs: 45000
                }
            );

            closeReminderComposer();

            await invalidateWaffleClientCaches(['reminders', 'audit']);
            await loadRemindersNotes();

        } catch (error) {
            console.error(
                'Reminder save failed:',
                error
            );

            status.textContent =
                error.message ||
                String(error);

            status.className =
                'reminder-composer-status error';

        } finally {
            button.disabled = false;
            button.textContent =
                activeReminderNoteId
                    ? '💾 Save Changes'
                    : '📌 Save Sticky Note';
        }
    }

    async function setReminderDone(
        noteId,
        isDone,
        expectedUpdatedAt
    ) {
        try {
            await queryAppsScript(
                {
                    action:
                        'set_reminder_note_done',
                    noteId,
                    expectedUpdatedAt,
                    isDone:
                        isDone === true
                },
                {
                    maxAttempts: 2,
                    timeoutMs: 45000
                }
            );

            await invalidateWaffleClientCaches(['reminders', 'audit']);
            await loadRemindersNotes();

        } catch (error) {
            console.error(
                'Reminder status update failed:',
                error
            );

            alert(
                'The reminder could not be updated.\n\n' +
                (
                    error.message ||
                    String(error)
                )
            );
        }
    }

    async function deleteReminderNote(noteId, expectedUpdatedAt) {
        if (
            !confirm(
                'Delete this shared sticky note? This cannot be undone.'
            )
        ) {
            return;
        }

        try {
            await queryAppsScript(
                {
                    action:
                        'delete_reminder_note',
                    noteId,
                    expectedUpdatedAt
                },
                {
                    maxAttempts: 2,
                    timeoutMs: 45000
                }
            );

            await invalidateWaffleClientCaches(['reminders', 'audit']);
            await loadRemindersNotes();

        } catch (error) {
            console.error(
                'Reminder delete failed:',
                error
            );

            alert(
                'The reminder could not be deleted.\n\n' +
                (
                    error.message ||
                    String(error)
                )
            );
        }
    }


    function switchAppTab(tabName) {
        if (tabName === 'calendar' || tabName === 'directory' || tabName === 'reminders' || tabName === 'audit') {
            localStorage.setItem('waffleActiveTab', tabName);
        }

        document.querySelectorAll('[data-app-tab]').forEach(button => {
            const active = button.dataset.appTab === tabName;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', active ? 'true' : 'false');
        });

        document.querySelectorAll('[data-app-panel]').forEach(panel => {
            panel.classList.toggle('active', panel.dataset.appPanel === tabName);
        });

        if (tabName === 'calendar' && globalCalendar) {
            setTimeout(() => globalCalendar.updateSize(), 0);
        }

        if (
            tabName === 'directory' &&
            WAFFLE_PAGE === 'directory' &&
            !belongingsUploadInProgress
        ) {
            setTimeout(() => {
                loadGuestDirectoryConsolidated({
                    quiet: true
                }).catch(error =>
                    console.error(error)
                );
            }, 0);
        }

        if (tabName === 'reminders') {
            loadRemindersNotes()
                .catch(error => console.error(error));
        }

        if (tabName === 'audit') {
            loadAuditLog().catch(error => console.error(error));
        }
    }

    function auditCategoryIcon(category, action) {
        const text = `${category || ''} ${action || ''}`.toLowerCase();

        if (text.includes('reminder') || text.includes('sticky') || text.includes('note')) return '📌';
        if (text.includes('photo')) return '📷';
        if (text.includes('intake')) return '📝';
        if (text.includes('meet')) return '🤝';
        if (text.includes('potential')) return '❓';
        if (text.includes('belong')) return '🧳';
        if (text.includes('detail')) return '✏️';
        if (text.includes('system')) return '⚙️';
        return '🐾';
    }

    function getTrustedDirectoryIntakeReceiptTimestamp(value) {
        const raw = String(value || '');
        const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(raw);
        if (!match) return '';
        const [, yearText, monthText, dayText, hourText, minuteText, secondText, , offsetHourText, offsetMinuteText] = match;
        const year = Number(yearText), month = Number(monthText), day = Number(dayText);
        const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText);
        const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
        const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        if (month < 1 || month > 12 || day < 1 || day > monthDays[month - 1] || hour > 23 || minute > 59 || second > 59) return '';
        if (offsetHourText !== undefined && (Number(offsetHourText) > 23 || Number(offsetMinuteText) > 59)) return '';
        return Number.isFinite(Date.parse(raw)) ? raw : '';
    }

    function formatAuditTimestamp(value) {
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return String(value || '');

        return date.toLocaleString('en-AU', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    function parseAuditObject(value) {
        const text =
            String(value || '').trim();

        if (!text) return null;

        try {
            const parsed = JSON.parse(text);

            return (
                parsed &&
                typeof parsed === 'object'
            )
                ? parsed
                : null;

        } catch (_) {
            return null;
        }
    }

    function auditDisplayLabel(key) {
        const labels = {
            dogName: 'Dog Name',
            breed: 'Breed',
            startDate: 'Start Date',
            endDate: 'End Date',
            ownerName: 'Owner',
            phone: 'Contact Number',
            likes: 'Likes',
            dislikes: 'Dislikes',
            notes: 'Notes',
            editLink: 'Edit Link',
            bookingType: 'Booking Type',
            stayKey: 'Stay',
            escapeRisk: 'Escape Risk',
            foodAllergy: 'Food Allergy',
            medicated: 'Medicated',
            separationAnxiety: 'Separation Anxiety',
            weightManagement: 'Weight Management',
            present: 'Present',
            description: 'Description',
            photoCount: 'Photo Count',
            dogPhoto: 'Dog Photo',
            reminderDate: 'Reminder Date',
            reminderTime: 'Reminder Time',
            note: 'Reminder / Note',
            author: 'Added By',
            status: 'Status',
            completedAt: 'Completed At'
        };

        if (labels[key]) return labels[key];

        return String(key || '')
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/[_-]+/g, ' ')
            .replace(/\b\w/g, letter =>
                letter.toUpperCase()
            );
    }

    function formatAuditValue(value) {
        if (value === true) return 'Yes';
        if (value === false) return 'No';

        if (
            value === null ||
            value === undefined ||
            value === ''
        ) {
            return 'blank';
        }

        if (Array.isArray(value)) {
            return value.length
                ? value
                    .map(item =>
                        formatAuditValue(item)
                    )
                    .join(', ')
                : 'none';
        }

        if (
            typeof value === 'object'
        ) {
            const summary =
                Object.entries(value)
                    .filter(([, nested]) =>
                        nested !== null &&
                        nested !== undefined &&
                        nested !== ''
                    )
                    .slice(0, 5)
                    .map(([key, nested]) =>
                        auditDisplayLabel(key) +
                        ': ' +
                        formatAuditValue(nested)
                    );

            return summary.length
                ? summary.join('; ')
                : 'none';
        }

        const text = String(value).trim();

        if (
            /^\d{4}-\d{2}-\d{2}$/.test(text)
        ) {
            const date =
                new Date(text + 'T00:00:00');

            if (
                !Number.isNaN(
                    date.getTime()
                )
            ) {
                return date.toLocaleDateString(
                    'en-AU',
                    {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric'
                    }
                );
            }
        }

        return text;
    }

    function flattenAuditObject(
        object,
        prefix = '',
        output = {}
    ) {
        if (
            !object ||
            typeof object !== 'object'
        ) {
            return output;
        }

        Object.entries(object)
            .forEach(([key, value]) => {
                const path =
                    prefix
                        ? `${prefix}.${key}`
                        : key;

                if (
                    value &&
                    typeof value === 'object' &&
                    !Array.isArray(value)
                ) {
                    flattenAuditObject(
                        value,
                        path,
                        output
                    );
                    return;
                }

                output[path] = value;
            });

        return output;
    }

    function auditPathLabel(path) {
        const parts =
            String(path || '').split('.');

        if (
            parts[0] === 'items' &&
            parts.length >= 3
        ) {
            const itemLabels = {
                waterBowls: 'Water Bowls',
                foodBowls: 'Food Bowls',
                blankets: 'Blankets',
                beds: 'Beds',
                petCrates: 'Pet Crates',
                toys: 'Toys',
                leadsHarnesses: 'Leads / Harnesses',
                medication: 'Medication',
                other: 'Other Belongings'
            };

            const item =
                itemLabels[parts[1]] ||
                auditDisplayLabel(parts[1]);

            return parts[2] === 'present'
                ? item
                : (
                    item +
                    ' ' +
                    auditDisplayLabel(parts[2])
                );
        }

        if (
            ['riskFlags', 'booking', 'directory', 'care']
                .includes(parts[0]) &&
            parts[1]
        ) {
            return auditDisplayLabel(parts[1]);
        }

        return auditDisplayLabel(
            parts[parts.length - 1]
        );
    }

    function buildReadableAuditChanges(record) {
        const before =
            parseAuditObject(record.beforeJson) || {};

        const after =
            parseAuditObject(record.afterJson) || {};

        const beforeFlat =
            flattenAuditObject(before);

        const afterFlat =
            flattenAuditObject(after);

        const keys =
            Array.from(
                new Set([
                    ...Object.keys(beforeFlat),
                    ...Object.keys(afterFlat)
                ])
            );

        const lines = [];

        keys.forEach(path => {
            if (
                /(^|\.)(stayKey|photoIds|pdfFileId|documentId|noteId|editLink)$/i
                    .test(path)
            ) {
                return;
            }

            const oldValue = beforeFlat[path];
            const newValue = afterFlat[path];

            if (
                JSON.stringify(oldValue ?? '') ===
                JSON.stringify(newValue ?? '')
            ) {
                return;
            }

            const label =
                auditPathLabel(path);

            if (oldValue === undefined) {
                lines.push(
                    `<strong>${escapeDashboardHtml(label)}</strong> set to ${escapeDashboardHtml(formatAuditValue(newValue))}.`
                );
                return;
            }

            if (newValue === undefined) {
                lines.push(
                    `<strong>${escapeDashboardHtml(label)}</strong> removed (was ${escapeDashboardHtml(formatAuditValue(oldValue))}).`
                );
                return;
            }

            lines.push(
                `<strong>${escapeDashboardHtml(label)}</strong> changed from ${escapeDashboardHtml(formatAuditValue(oldValue))} to ${escapeDashboardHtml(formatAuditValue(newValue))}.`
            );
        });

        if (
            !lines.length &&
            Object.keys(afterFlat).length
        ) {
            Object.entries(afterFlat)
                .filter(([path, value]) =>
                    value !== '' &&
                    value !== null &&
                    value !== undefined &&
                    !/(^|\.)(stayKey|photoIds|noteId|editLink)$/i
                        .test(path)
                )
                .slice(0, 8)
                .forEach(([path, value]) => {
                    lines.push(
                        `<strong>${escapeDashboardHtml(auditPathLabel(path))}</strong>: ${escapeDashboardHtml(formatAuditValue(value))}.`
                    );
                });
        }

        if (
            !lines.length &&
            Object.keys(beforeFlat).length
        ) {
            Object.entries(beforeFlat)
                .filter(([path, value]) =>
                    value !== '' &&
                    value !== null &&
                    value !== undefined &&
                    !/(^|\.)(stayKey|photoIds|noteId|editLink)$/i
                        .test(path)
                )
                .slice(0, 8)
                .forEach(([path, value]) => {
                    lines.push(
                        `<strong>${escapeDashboardHtml(auditPathLabel(path))}</strong> was ${escapeDashboardHtml(formatAuditValue(value))}.`
                    );
                });
        }

        return lines.slice(0, 12);
    }

    function getAuditMeetGreetSchedule(record) {
        if (
            String(record.category || '')
                .toLowerCase() !==
                'meet & greet'
        ) {
            return '';
        }

        const before =
            parseAuditObject(record.beforeJson);

        const after =
            parseAuditObject(record.afterJson);

        const snapshot =
            after || before || {};

        const dateValue =
            snapshot.startDate || '';

        const notes =
            String(snapshot.notes || '');

        const timeMatch =
            notes.match(/(\d{1,2}:\d{2})/);

        const dateText =
            dateValue
                ? formatAuditValue(dateValue)
                : '';

        const timeText =
            timeMatch
                ? timeMatch[1]
                : '';

        if (
            dateText &&
            timeText
        ) {
            return `${dateText} at ${timeText}`;
        }

        return dateText || timeText;
    }

    function getReadableAuditSummary(record) {
        const base =
            String(record.summary || '').trim();

        const schedule =
            getAuditMeetGreetSchedule(record);

        if (!schedule) return base;

        if (
            base.toLowerCase()
                .includes(
                    schedule.toLowerCase()
                )
        ) {
            return base;
        }

        return (
            base.replace(/\.$/, '') +
            ' — ' +
            schedule +
            '.'
        );
    }

    function renderAuditLog() {
        const container =
            document.getElementById(
                'auditLogContainer'
            );

        const countEl =
            document.getElementById(
                'auditResultCount'
            );

        if (
            !container ||
            !countEl
        ) {
            return;
        }

        const search =
            (
                document
                    .getElementById(
                        'auditSearch'
                    )
                    ?.value ||
                ''
            )
                .toLowerCase()
                .trim();

        const category =
            document
                .getElementById(
                    'auditCategoryFilter'
                )
                ?.value ||
            '';

        const filtered =
            auditLogRecords.filter(
                record => {
                    if (
                        category &&
                        record.category !==
                            category
                    ) {
                        return false;
                    }

                    if (!search) {
                        return true;
                    }

                    const haystack = [
                        record.category,
                        record.action,
                        record.dogName,
                        record.bookingType,
                        record.reference,
                        record.summary,
                        record.changedFields,
                        record.source,
                        record.actor
                    ]
                        .join(' ')
                        .toLowerCase();

                    return haystack.includes(
                        search
                    );
                }
            );

        countEl.textContent =
            `${filtered.length} ${filtered.length === 1 ? 'activity' : 'activities'}`;

        updateV101AuditChipCounts();

        document
            .querySelectorAll(
                '[data-audit-category-chip]'
            )
            .forEach(button => {
                const selected = (button.dataset.auditCategoryChip || '') === category;
                button.classList.toggle('is-active', selected);
                button.setAttribute('aria-pressed', String(selected));
            });

        if (!filtered.length) {
            container.innerHTML = `
                <div class="audit-empty v101-audit-empty">
                    <span>🔎</span>
                    <strong>No matching activity</strong>
                    <small>Try another dog name, action or category.</small>
                </div>
            `;

            return;
        }

        const groups =
            new Map();

        filtered.forEach(
            record => {
                const key =
                    auditDateGroupKey(
                        record.timestamp
                    );

                if (
                    !groups.has(
                        key
                    )
                ) {
                    groups.set(
                        key,
                        []
                    );
                }

                groups
                    .get(
                        key
                    )
                    .push(
                        record
                    );
            }
        );

        const renderEntry =
            record => {
                const readableChanges =
                    buildReadableAuditChanges(
                        record
                    );

                const icon =
                    auditCategoryIcon(
                        record.category,
                        record.action
                    );

                const actorText =
                    record.actor &&
                    record.actor !==
                        'Web App / Unavailable'
                        ? ` · ${escapeDashboardHtml(record.actor)}`
                        : '';

                const readableSummary =
                    getReadableAuditSummary(
                        record
                    );

                const dogLabel =
                    record.dogName
                        ? `
                            <span class="v101-audit-dog-chip">
                                🐾 ${escapeDashboardHtml(record.dogName)}
                            </span>
                          `
                        : '';

                const timestamp = new Date(record.timestamp);
                const datetime = record.timestamp && Number.isFinite(timestamp.getTime()) ? timestamp.toISOString() : '';
                return `
                    <article class="audit-entry v101-audit-entry">
                        <div class="audit-entry-icon" aria-hidden="true">${icon}</div>

                        <div class="audit-entry-body">
                            <div class="audit-entry-topline">
                                <div class="audit-entry-title">
                                    <strong>${escapeDashboardHtml(record.action || 'Activity')}</strong>
                                    <span class="audit-category-chip audit-category-${String(record.category || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}">
                                        ${escapeDashboardHtml(record.category || 'Activity')}
                                    </span>
                                </div>

                                ${datetime ? `<time datetime="${datetime}">${escapeDashboardHtml(timestamp.toLocaleTimeString('en-AU', {hour:'numeric', minute:'2-digit'}))}</time>` : ''}
                            </div>

                            <div class="audit-entry-summary">
                                ${escapeDashboardHtml(readableSummary)}
                            </div>

                            <div class="audit-entry-meta v101-audit-meta">
                                ${dogLabel}
                                ${record.source ? `<span>📍 ${escapeDashboardHtml(record.source)}${actorText}</span>` : ''}
                            </div>

                            ${readableChanges.length ? `
                                <details class="v10-audit-details">
                                    <summary>
                                        View ${readableChanges.length} change${readableChanges.length === 1 ? '' : 's'}
                                    </summary>
                                    <div class="audit-readable-changes">
                                        ${readableChanges
                                            .map(change =>
                                                `<div class="audit-readable-change">${change}</div>`
                                            )
                                            .join('')}
                                    </div>
                                </details>
                            ` : ''}
                        </div>
                    </article>
                `;
            };

        container.innerHTML =
            Array.from(
                groups.entries()
            )
                .map(
                    ([label, records]) => `
                        <section class="v101-audit-day-group">
                            <header class="v101-audit-day-heading">
                                <h4>${escapeDashboardHtml(label)}</h4>
                                <span aria-label="${records.length} ${records.length === 1 ? 'activity' : 'activities'}">${records.length}</span>
                            </header>

                            <div class="v101-audit-timeline">
                                ${records
                                    .map(renderEntry)
                                    .join('')}
                            </div>
                        </section>
                    `
                )
                .join('');
    }


    async function loadAuditLog(options = {}) {
        const button =
            options.button ||
            null;

        const container =
            document.getElementById(
                'auditLogContainer'
            );

        if (button) {
            button.disabled = true;
            button.textContent =
                '⏳ Refreshing...';
        }

        if (
            container &&
            !auditLogRecords.length
        ) {
            container.innerHTML =
                v101SkeletonHtml(
                    'audit',
                    5
                );
        }

        const applyResponse =
            response => {
                auditLogRecords =
                    Array.isArray(
                        response.records
                    )
                        ? response.records
                        : [];

                renderAuditLog();
            };

        try {
            let cachedRendered = false;

            const swr =
                await queryAppsScriptSWR(
                    {
                        action:
                            'get_audit_log',
                        limit: 500
                    },
                    {
                        cacheKey:
                            'audit:latest-500',
                        maxAttempts: 2,
                        timeoutMs: 45000,
                        maxStaleMs:
                            4 * 60 * 60 * 1000,
                        onCached:
                            cachedResponse => {
                                cachedRendered =
                                    true;

                                applyResponse(
                                    cachedResponse
                                );
                            }
                    }
                );

            if (
                !swr.unchanged ||
                !cachedRendered
            ) {
                applyResponse(swr.data);
            }

        } catch (error) {
            console.error(
                'Audit log load failed:',
                error
            );

            if (
                container &&
                !auditLogRecords.length
            ) {
                container.innerHTML =
                    `<div class="audit-error">⚠️ Audit log could not be loaded.<br>${escapeDashboardHtml(error.message || String(error))}</div>`;
            }

        } finally {
            if (button) {
                button.disabled = false;
                button.textContent =
                    '🔄 Refresh Log';
            }
        }
    }


    function getCurrentBoardingStays(csvText) {
        if (!csvText) return [];

        const parsedCsv = window.WaffleCsv?.parse(csvText);
        if (!parsedCsv?.ok || !parsedCsv.records.length) return [];
        const todayStr = getLocalTodayDateString();
        const today = new Date(todayStr + 'T00:00:00');
        const pickedUpDogs = getLocalArray('pickedUpDogs_' + todayStr);
        const stays = [];

        for (let i = 1; i < parsedCsv.records.length; i++) {
            const row = parsedCsv.records[i];
            if (!row.raw.trim()) continue;
            const columns = row.cells;
            const dogName = String(columns[1] || '').trim();
            const breed = String(columns[2] || '').trim();
            const startDate = parseCsvDate(columns[3]);
            const endDate = parseCsvDate(columns[4]) || startDate;
            const ownerName = String(columns[5] || '').trim();
            const phone = String(columns[6] || '').trim();
            const bookingType = String(columns[11] || '').trim().toLowerCase();

            if (!dogName || !startDate || !endDate) continue;
            if (bookingType === 'meet & greet' || bookingType === 'potential stay') continue;

            const start = new Date(startDate + 'T00:00:00');
            const end = new Date(endDate + 'T00:00:00');
            if (isNaN(start.getTime()) || isNaN(end.getTime())) continue;
            if (today < start || today > end) continue;

            const pickupKey = dogName + '_' + startDate + '_' + endDate;
            if (pickedUpDogs.includes(pickupKey)) continue;

            stays.push({
                stayKey: makePotentialKey(dogName, startDate, endDate),
                dogName,
                breed: breed || 'Unknown',
                ownerName: ownerName || 'N/A',
                phone: phone || 'N/A',
                startDate,
                endDate,
                bookingType: bookingType || 'boarding'
            });
        }

        return stays.sort((a, b) => a.dogName.localeCompare(b.dogName));
    }

    function queryAppsScriptRaw(payload, options = {}) {
        const maxAttempts = Number(options.maxAttempts || 2);
        const timeoutMs = Number(options.timeoutMs || 45000);

        return new Promise((resolve, reject) => {
            if (!APPS_SCRIPT_WEBAPP_URL || APPS_SCRIPT_WEBAPP_URL.includes('YOUR_APPS_SCRIPT_WEBAPP_URL_HERE')) {
                reject(new Error('Apps Script Web App URL is not configured.'));
                return;
            }

            let attempt = 0;

            function runAttempt() {
                attempt += 1;

                const callbackName = '__waffleQuery_' +
                    Date.now() + '_' +
                    Math.random().toString(36).slice(2);

                const script = document.createElement('script');
                let finished = false;
                let scriptSettled = false;
                const removeCallback = () => {
                    try { delete window[callbackName]; } catch (_) { window[callbackName] = undefined; }
                };
                const removeScript = () => {
                    if (script.parentNode) script.parentNode.removeChild(script);
                };
                const retireLateCallback = () => {
                    removeCallback();
                    removeScript();
                };

                const cleanup = (retainLateCallback = false) => {
                    if (finished) return;
                    finished = true;
                    clearTimeout(timeoutId);
                    if (retainLateCallback && !scriptSettled) {
                        // A timed-out JSONP request can still execute after the
                        // caller has retried or failed. Keep a harmless global
                        // callback until the script's request lifecycle settles.
                        window[callbackName] = retireLateCallback;
                    } else {
                        removeCallback();
                        removeScript();
                    }
                };

                const retryOrReject = (message) => {
                    const timedOut = message.indexOf('did not respond in time') !== -1;
                    cleanup(timedOut);

                    if (attempt < maxAttempts) {
                        setTimeout(runAttempt, 1200);
                        return;
                    }

                    const actionName = payload && payload.action
                        ? String(payload.action)
                        : 'unknown action';

                    reject(new Error(
                        message +
                        '\n\nApps Script action: ' + actionName +
                        '\nAttempts: ' + attempt
                    ));
                };

                const timeoutId = setTimeout(() => {
                    retryOrReject(
                        'Apps Script did not respond in time. This can happen during a cold start or when the deployed Web App is not the same version as the front end.'
                    );
                }, timeoutMs);

                window[callbackName] = response => {
                    if (finished) {
                        retireLateCallback();
                        return;
                    }
                    cleanup();

                    if (payload.action === 'get_notification_centre' && response && response.result == null &&
                        !response.error && Array.isArray(response.items) && typeof response.generatedAt === 'string') {
                        resolve({ ...response, result: 'success' });
                    } else if (response && response.result === 'success') {
                        resolve(response);
                    } else {
                        const error = new Error(response?.error || response?.message || 'Apps Script returned an unknown error.');
                        if (response?.mediaSync === 'review') error.mediaSync = 'review';
                        reject(error);
                    }
                };

                script.onload = () => {
                    scriptSettled = true;
                    if (finished) retireLateCallback();
                };

                script.onerror = () => {
                    scriptSettled = true;
                    if (finished) {
                        retireLateCallback();
                        return;
                    }
                    retryOrReject(
                        'Could not reach the Apps Script Web App.'
                    );
                };

                const separator = APPS_SCRIPT_WEBAPP_URL.includes('?') ? '&' : '?';
                script.src =
                    APPS_SCRIPT_WEBAPP_URL +
                    separator +
                    'callback=' + encodeURIComponent(callbackName) +
                    '&payload=' + encodeURIComponent(JSON.stringify(payload)) +
                    '&_ts=' + Date.now() +
                    '&_attempt=' + attempt;

                document.body.appendChild(script);
            }

            runAttempt();
        });
    }

    function queryAppsScript(
        payload,
        options = {}
    ) {
        const key =
            options.dedupe === false
                ? ''
                : waffleReadRequestKey(
                    payload
                );

        if (
            key &&
            waffleInFlightRequests.has(
                key
            )
        ) {
            return waffleInFlightRequests.get(
                key
            );
        }

        beginWaffleNetworkActivity();

        const request =
            queryAppsScriptRaw(
                payload,
                options
            );

        // Profile and history reads can fall back independently of the roster.
        if (['get_guest_profile','get_guest_belongings','get_dog_history','get_dog_master_profile',
            'get_intake_statuses','get_legacy_intake_statuses','get_belongings'].includes(payload.action)) {
            request.then(result => {
                if (result?.source) showBookingReadSource('Care',result.source);
            }, () => showBookingReadSource('Care','cached'));
        }

        request.then(
            endWaffleNetworkActivity,
            endWaffleNetworkActivity
        );

        if (!key) {
            return request;
        }

        waffleInFlightRequests.set(
            key,
            request
        );

        const clearRequest = () => {
            if (
                waffleInFlightRequests.get(
                    key
                ) ===
                request
            ) {
                waffleInFlightRequests.delete(
                    key
                );
            }
        };

        request.then(
            clearRequest,
            clearRequest
        );

        return request;
    }


    function getActiveCareFlags(record) {
        const riskFlags = (record && record.riskFlags) || {};

        return CARE_SAFETY_FLAGS.filter(flag => riskFlags[flag.key] === true);
    }

    function getDirectoryCareBriefRecord(card) {
        const identity = typeof card === 'string'
            ? { stayKey: card, hasStableIds: false, valid: true, cacheKey: card }
            : getDirectoryProfileReadIdentity(card);
        const ambiguous = typeof card === 'object' && directoryProfileIdentityIsAmbiguous(card) && !identity.hasStableIds;
        const candidate = directoryProfileDetailCache[identity.cacheKey];
        const blocked = typeof card === 'object' && card?.dataset?.profileIdentityBlocked === identity.cacheKey;
        const profile = identity.valid && !ambiguous && !blocked && directoryProfileRecordMatchesIdentity(candidate, identity)
            ? candidate
            : null;
        return profile || (!blocked && !identity.hasStableIds && !ambiguous
            ? (belongingsRecordsCache[identity.stayKey] || directorySummaryRecordsCache[identity.stayKey] || null)
            : null);
    }

    function getDirectoryValidatedCareProfileRecord(card) {
        const identity = getDirectoryProfileReadIdentity(card);
        if (!identity.valid || !identity.stayKey) return null;
        if (card?.dataset?.profileIdentityBlocked === identity.cacheKey) return null;
        if (directoryProfileIdentityIsAmbiguous(card) && !identity.hasStableIds) return null;
        const candidate = directoryProfileDetailCache[identity.cacheKey];
        return directoryProfileRecordMatchesIdentity(candidate, identity) && candidate?.resolution?.status !== 'not_found'
            ? candidate
            : null;
    }

    function normalizeDirectoryPhoneForTel(value) {
        const phone = formatWaffleContactPhone(value);
        if (!phone || !/^[+\d\s().-]+$/.test(phone)) return '';
        const digits = phone.replace(/\D/g, '');
        if (digits.length < 7 || digits.length > 15) return '';
        if (phone.includes('+') && !/^\s*\+/.test(phone)) return '';
        if ((phone.match(/\+/g) || []).length > 1) return '';
        return `${phone.trim().startsWith('+') ? '+' : ''}${digits}`;
    }

    function getDirectoryCareBriefFreshness(record, readState, identityState, presentation = {}) {
        if (record?.limitedCare) return { text: 'Booking verified · care details unavailable', state: 'error' };
        if (identityState === 'missing' || readState === 'not-found') return { text: 'No saved care record', state: 'missing' };
        if (identityState === 'unresolved' || readState === 'identity-conflict') return { text: 'Care record identity needs review', state: 'unresolved' };
        const updatedDate = record?.updatedAt ? new Date(record.updatedAt) : null;
        const validUpdatedDate = updatedDate && Number.isFinite(updatedDate.getTime()) && updatedDate.getTime() <= Date.now() ? updatedDate : null;
        const formattedUpdatedAt = validUpdatedDate
            ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(validUpdatedDate)
            : '';
        if (presentation.offline && record && presentation.refreshFailed) return validUpdatedDate
                ? { text: `Offline · refresh unavailable · saved record · updated ${formattedUpdatedAt}`, state: 'offline' }
            : { text: 'Offline · refresh unavailable · saved record · update time unknown', state: 'offline' };
        if (readState === 'error' || presentation.refreshFailed) {
            return validUpdatedDate
                ? { text: `Refresh failed · saved record · updated ${formattedUpdatedAt}`, state: 'error' }
                : { text: record ? 'Refresh failed · saved record · update time unknown' : 'Care record could not be loaded', state: 'error' };
        }
        if (readState === 'loading' || readState === 'refreshing' || !record) {
            return readState === 'refreshing' && record
                ? { text: `Refreshing · saved record${validUpdatedDate ? ` · updated ${formattedUpdatedAt}` : ' · update time unknown'}`, state: 'refreshing' }
                : { text: 'Loading care record…', state: 'loading' };
        }
        if (presentation.offline) return validUpdatedDate
            ? { text: `Offline · saved record · updated ${formattedUpdatedAt}`, state: 'offline' }
            : { text: 'Offline · saved record · update time unknown', state: 'offline' };
        return validUpdatedDate
            ? { text: `Saved record · updated ${formattedUpdatedAt}`, state: 'fresh' }
            : { text: 'Saved record · update time unknown', state: 'saved' };
    }

    function mergeDirectoryCareRecordWithServerTimestamp(record, serverUpdatedAt) {
        const merged = { ...(record && typeof record === 'object' ? record : {}) };
        if (serverUpdatedAt) merged.updatedAt = serverUpdatedAt;
        else delete merged.updatedAt;
        return merged;
    }

    const directorySummaryHtmlState = new WeakMap();

    function setDirectorySummaryText(host, value) {
        const next = String(value ?? '');
        if (host && host.textContent !== next) host.textContent = next;
    }

    function setDirectorySummaryData(host, key, value) {
        const next = String(value ?? '');
        if (host && host.dataset && host.dataset[key] !== next) host.dataset[key] = next;
    }

    function setDirectorySummaryAttribute(host, name, value) {
        const next = String(value ?? '');
        if (host && host.getAttribute(name) !== next) host.setAttribute(name, next);
    }

    function setDirectorySummaryClass(host, name, enabled) {
        if (!host) return;
        const present = host.classList.contains(name);
        if (present !== !!enabled) host.classList.toggle(name, !!enabled);
    }

    function setDirectorySummaryHtml(host, html, generatedKey, preserveFailure = false) {
        if (!host) return;
        const next = String(html ?? '');
        const previous = directorySummaryHtmlState.get(host);
        const failure = preserveFailure ? host.querySelector('[data-legacy-refresh-failure]') : null;
        if (previous?.key === generatedKey && previous.generated === next) {
            // A refresh failure is transient UI owned by the refresh flow. Keep it
            // attached while the server-owned legacy summary remains unchanged.
            if (failure) return;
            if (host.innerHTML === previous.actual) return;
        }
        if (failure && (previous?.key !== generatedKey || previous?.generated !== next)) {
            failure.remove();
            host.innerHTML = next;
            host.append(failure);
        } else if (host.innerHTML !== next) {
            host.innerHTML = next;
        }
        directorySummaryHtmlState.set(host, { generated: next, actual: host.innerHTML, key: generatedKey });
    }

    function renderDirectoryCareBrief(card) {
        if (!card) return;

        const brief = card.querySelector('[data-directory-care-brief]');
        if (!brief) return;

        const stayKey = String(card.dataset.stayKey || card.dataset.directoryStayKey || '').trim();
        const profileIdentity = getDirectoryProfileReadIdentity(card);
        const identityBlocked = card.dataset.profileIdentityBlocked === profileIdentity.cacheKey;
        const identityAmbiguous = (directoryProfileIdentityIsAmbiguous(card) && !profileIdentity.hasStableIds) || (identityBlocked && card.dataset.profileIdentityBlockedReason !== 'missing');
        const profileRecord = getDirectoryCareBriefRecord(card);
        const validatedProfileRecord = getDirectoryValidatedCareProfileRecord(card);
        const ownerNameHost = brief.querySelector('[data-care-brief-owner-name]');
        const safetyCandidate = identityBlocked || identityAmbiguous
            ? null
            : profileIdentity.hasStableIds
                ? validatedProfileRecord
                : (careRiskRecordsCache[stayKey] || belongingsRecordsCache[stayKey] || directorySummaryRecordsCache[stayKey] || null);
        const safetyFlags = safetyCandidate?.riskFlags;
        const validSafetyFlags = !!safetyFlags
            && typeof safetyFlags === 'object'
            && !Array.isArray(safetyFlags)
            && CARE_SAFETY_FLAGS.every(flag => !Object.prototype.hasOwnProperty.call(safetyFlags, flag.key) || typeof safetyFlags[flag.key] === 'boolean');
        const malformedSafetyFlags = !!safetyCandidate && safetyFlags !== undefined && !validSafetyFlags;
        const safetyRecord = validSafetyFlags ? safetyCandidate : null;
        const attributes =
            !profileRecord?.limitedCare && profileRecord?.intakeAttributes && typeof profileRecord.intakeAttributes === 'object'
                ? profileRecord.intakeAttributes
                : null;
        const profileReadState = profileRecord?.limitedCare ? 'error' :
            card.querySelector('[data-directory-detail="profile"]')?.dataset.profileReadState || (attributes ? 'saved' : 'loading');
        const missingProfile = (identityBlocked && card.dataset.profileIdentityBlockedReason === 'missing') || profileReadState === 'not-found';
        const profileIdentityNeedsReview = identityAmbiguous || (identityBlocked && !missingProfile) || profileReadState === 'identity-conflict';
        const activeFlags = safetyRecord ? getActiveCareFlags(safetyRecord) : [];

        const intakeState = window.WAFFLE_INTAKE_STATUS?.getState(card)
            || { code: 'unknown', label: 'Status unknown', detail: 'Current form completion not verified.' };
        const readinessItems = {
            intake: {
                ready: intakeState.code === 'complete',
                pending: intakeState.code === 'unknown',
                status: intakeState.label,
                detail: intakeState.detail || ''
            },
            handover: {
                ready: !!String(card.querySelector('[data-directory-edit-field="notes"]')?.dataset.directoryCurrentValue || card.dataset.v1088Notes || '').trim(),
                status: 'Add note',
                detail: ''
            }
        };
        if (readinessItems.handover.ready) readinessItems.handover.status = 'Ready';
        const checklist = brief.querySelector('[data-care-readiness-list]');
        if (checklist) {
            Object.entries(readinessItems).forEach(([key, item]) => {
                const row = checklist.querySelector(`[data-care-readiness-item="${key}"]`);
                if (!row) return;
                const status = row.querySelector('[data-care-readiness-status]');
                const detail = row.querySelector('[data-care-readiness-detail]');
                const needsAttention = !item.ready && !item.pending && item.status !== 'Loading';
                setDirectorySummaryData(row, 'state', needsAttention ? 'attention' : (item.ready ? 'ready' : 'pending'));
                setDirectorySummaryText(status, item.status);
                setDirectorySummaryText(detail, item.detail);
            });
            const summary = brief.querySelector('[data-care-readiness-summary]');
            if (summary) {
                const identityNeedsReview = identityAmbiguous || identityBlocked;
                const setup = summary.closest('.directory-care-readiness');
                setup?.toggleAttribute('data-care-setup-complete',
                    !identityNeedsReview && readinessItems.intake.ready && readinessItems.handover.ready);
                setDirectorySummaryText(summary, identityNeedsReview ? 'Needs identity review'
                    : !readinessItems.handover.ready ? 'Add handover' : 'Details');
                setDirectorySummaryData(summary, 'state', identityNeedsReview || !readinessItems.handover.ready ? 'attention' : 'neutral');
                setDirectorySummaryAttribute(summary.closest('summary'),
                    'aria-description',
                    'Intake and handover setup checks only. Review safety, feeding and medication separately.');
            }
        }

        const safetyHost = brief.querySelector('[data-care-brief-safety]');
        const feedingHost = brief.querySelector('[data-care-brief-feeding]');
        const medicationHost = brief.querySelector('[data-care-brief-medication]');
        const freshnessHost = brief.querySelector('[data-care-brief-freshness]');
        const callActionHost = brief.querySelector('[data-care-brief-call-owner]');
        const handoverNoteHost = brief.querySelector('[data-care-brief-handover-note]');

        if (handoverNoteHost) {
            const noteField = card.querySelector('[data-directory-edit-field="notes"]');
            const note = String(noteField?.dataset.directoryCurrentValue ?? card.dataset.v1088Notes ?? '').trim();
            const unchangedRenderedNote = handoverNoteHost.dataset.careBriefNoteRendered === 'true'
                && handoverNoteHost.dataset.careBriefHandoverNote === note;
            if (!unchangedRenderedNote) {
                const displayNote = note || 'No pet notes recorded';
                const isLongNote = note.length > 240 || note.split(/\r\n|\r|\n/).length > 3;
                const noteHtml = isLongNote
                    ? `<span data-care-brief-handover-preview>${escapeDashboardHtml(`${note.slice(0, 180).trimEnd()}…`)}</span><details class="directory-care-brief-handover-details" data-care-brief-handover-details><summary>Read full handover summary</summary><div data-care-brief-handover-full>${escapeDashboardHtml(note)}</div></details>`
                    : `<span data-care-brief-handover-preview>${escapeDashboardHtml(displayNote)}</span>`;
                setDirectorySummaryHtml(handoverNoteHost, noteHtml, 'careBriefHandoverNote');
                handoverNoteHost.dataset.careBriefHandoverNote = note;
                handoverNoteHost.dataset.careBriefNoteRendered = 'true';
            }
        }

        if (ownerNameHost) {
            const ownerField = card.querySelector('[data-directory-edit-field="ownerName"]');
            const ownerValue = ownerField
                ? ownerField.dataset.directoryCurrentValue
                : (card.dataset.v1088OwnerName || ownerNameHost.textContent);
            setDirectorySummaryText(ownerNameHost, String(ownerValue || '').trim() || 'Not provided');
        }

        if (safetyHost) {
            if (!safetyRecord) {
                setDirectorySummaryData(safetyHost, 'state', malformedSafetyFlags ? 'error' : 'pending');
                setDirectorySummaryHtml(safetyHost, malformedSafetyFlags
                    ? '<span class="care-brief-state is-error">Safety status unavailable</span>'
                    : '<span class="care-brief-state is-pending">Safety profile not yet available</span>', 'careBriefGeneratedHtml');
            } else if (!activeFlags.length) {
                setDirectorySummaryData(safetyHost, 'state', 'clear');
                setDirectorySummaryHtml(safetyHost, '<span class="care-brief-state is-clear">✓ No active safety flags recorded</span>', 'careBriefGeneratedHtml');
            } else {
                setDirectorySummaryData(safetyHost, 'state', 'attention');
                setDirectorySummaryHtml(safetyHost, activeFlags.map(flag => `
                    <span class="care-brief-alert ${escapeDashboardHtml(flag.className)}">
                        <span aria-hidden="true">${escapeDashboardHtml(flag.icon)}</span>
                        <span>${escapeDashboardHtml(flag.label)}</span>
                    </span>
                `).join(''), 'careBriefGeneratedHtml');
            }
            setDirectorySummaryAttribute(safetyHost.closest('.directory-care-brief-safety'), 'data-state', safetyHost.dataset.state);
        }

        const compactCareValue = value => String(value ?? '').trim();
        const renderCareRows = (host, rows, generatedKey, routineLabel) => {
            const rowsHtml = rows.map(({ key, label, value }) => {
                const safeValue = escapeDashboardHtml(value);
                const safeLabel = escapeDashboardHtml(label);
                return `<span class="directory-care-brief-row" data-care-brief-row="${escapeDashboardHtml(key)}"><strong>${safeLabel}: </strong><span>${safeValue}</span></span>`;
            }).join('');
            const html = `<div class="directory-care-routine-values" data-care-routine-values>${rowsHtml}</div>`;
            const previous = directorySummaryHtmlState.get(host);
            if (previous?.key === generatedKey && previous.generated === html) {
                if (host.innerHTML === html) return;
            }
            setDirectorySummaryHtml(host, html, generatedKey);
        };
        const feedingParts = attributes
            ? [
                ['times', 'Times', compactCareValue(attributes.feedingTimes)],
                ['amount', 'Amount', compactCareValue(attributes.foodAmount)],
                ['food', 'Food', compactCareValue(attributes.foodBrandType)]
            ]
            : [];
        const routineSection = brief.querySelector('.directory-care-brief-feeding-walks');
        const walksSubsection = routineSection?.querySelector('[data-care-walks-subsection]');
        const routineValuesConfirmedEmpty = !!validatedProfileRecord
            && ['fresh', 'saved'].includes(profileReadState)
            && !missingProfile
            && !profileIdentityNeedsReview
            && !!attributes
            && ['feedingTimes', 'foodAmount', 'foodBrandType', 'walksPerDay', 'walkDuration']
                .every(key => !compactCareValue(attributes[key]));
        if (routineSection) {
            setDirectorySummaryData(routineSection, 'routineState', routineValuesConfirmedEmpty ? 'confirmed-empty' : 'available');
        }
        if (walksSubsection && walksSubsection.hidden !== routineValuesConfirmedEmpty) {
            walksSubsection.hidden = routineValuesConfirmedEmpty;
        }
        if (feedingHost) {
            const hasCareAttributes = !!attributes;
            const savedFeedingValues = feedingParts.filter(([, , value]) => value);
            const feedingState = routineValuesConfirmedEmpty
                ? 'No feeding or walking instructions saved'
                : profileIdentityNeedsReview
                ? 'Care record needs identity review'
                : missingProfile
                    ? 'No saved feeding instructions'
                    : hasCareAttributes
                        ? (savedFeedingValues.length ? '' : 'No feeding instructions saved')
                        : profileReadState === 'error'
                            ? 'Feeding details unavailable'
                            : 'Loading with full profile…';
            if (feedingState) {
                setDirectorySummaryText(feedingHost, feedingState);
            } else {
                renderCareRows(feedingHost, feedingParts.filter(([key]) => key !== 'food' || compactCareValue(attributes.foodBrandType)).map(([key, label, value]) => ({
                    key, label, value: value || 'Not recorded'
                })), `careBriefFeedingRows:${profileIdentity.cacheKey}`, 'Feeding');
            }
            feedingHost.classList.toggle('is-pending', !hasCareAttributes && !missingProfile && !profileIdentityNeedsReview && profileReadState !== 'error');
        }

        const walkParts = attributes
            ? [
                ['walks', 'Walks', compactCareValue(attributes.walksPerDay)],
                ['duration', 'Duration', compactCareValue(attributes.walkDuration)]
            ]
            : [];
        const walksHost = brief.querySelector('[data-care-brief-walks]');
        if (walksHost) {
            const savedWalkValues = walkParts.filter(([, , value]) => value);
            const walksState = profileIdentityNeedsReview
                ? 'Care record needs identity review'
                : missingProfile
                    ? 'No saved walking instructions'
                    : attributes
                        ? (savedWalkValues.length ? '' : 'No walking instructions saved')
                        : profileReadState === 'error'
                            ? 'Walking details unavailable'
                            : 'Loading with full profile…';
            if (walksState) setDirectorySummaryText(walksHost, walksState);
            else renderCareRows(walksHost, walkParts.map(([key, label, value]) => ({ key, label, value: value || 'Not recorded' })), `careBriefWalkRows:${profileIdentity.cacheKey}`, 'Walking');
            walksHost.classList.toggle('is-pending', !attributes && !missingProfile && !profileIdentityNeedsReview && profileReadState !== 'error');
        }

        const medicationText = String(
            attributes?.medicationInstructions ||
            (!identityAmbiguous && !profileIdentity.hasStableIds && belongingsRecordsCache[stayKey]?.items?.medication) ||
            ''
        ).trim();
        if (medicationHost) {
            setDirectorySummaryText(medicationHost, profileIdentityNeedsReview
                ? 'Care record needs identity review'
                : missingProfile
                    ? 'No saved medication instructions'
                : medicationText
                    ? medicationText
                    : attributes
                        ? 'No medication instructions saved'
                        : profileReadState === 'error'
                            ? 'Medication details unavailable'
                            : 'Loading with full profile…');
            medicationHost.classList.toggle('is-pending', !attributes && !medicationText && !missingProfile && !profileIdentityNeedsReview && profileReadState !== 'error');
            const medicationSection = medicationHost.closest('.directory-care-brief-item');
            const verifiedCare = !!validatedProfileRecord && ['fresh', 'saved'].includes(profileReadState) && !missingProfile && !profileIdentityNeedsReview;
            setDirectorySummaryData(medicationSection, 'carePriority', !verifiedCare ? 'unknown' : medicationText ? 'attention' : 'routine');
        }

        if (freshnessHost) {
            const missingRecord = missingProfile;
            const unresolvedIdentity = profileIdentityNeedsReview;
            const freshness = getDirectoryCareBriefFreshness(
                validatedProfileRecord,
                profileReadState,
                missingRecord ? 'missing' : unresolvedIdentity ? 'unresolved' : 'resolved',
                (() => {
                    const readStatus = card.querySelector('[data-directory-detail="profile"] [data-directory-profile-read-status]');
                    return { offline: readStatus?.dataset.freshnessOffline === 'true', refreshFailed: readStatus?.dataset.freshnessRefreshFailed === 'true' };
                })()
            );
            const freshnessSummary = freshnessHost.querySelector('[data-care-brief-freshness-summary]');
            const freshnessDetail = freshnessHost.querySelector('[data-care-brief-freshness-detail]');
            if (freshnessSummary && freshnessDetail) {
                const updatedDate = validatedProfileRecord?.updatedAt ? new Date(validatedProfileRecord.updatedAt) : null;
                const validUpdatedDate = updatedDate && Number.isFinite(updatedDate.getTime()) && updatedDate.getTime() <= Date.now() ? updatedDate : null;
                const formattedUpdatedDate = validUpdatedDate
                    ? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', ...(validUpdatedDate.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }).format(validUpdatedDate)
                    : '';
                const compactFreshness = (() => {
                    if (freshness.state === 'fresh') return formattedUpdatedDate ? `Saved · ${formattedUpdatedDate}` : 'Saved · time unknown';
                    if (freshness.state === 'saved') return 'Saved · time unknown';
                    if (freshness.state === 'offline') return 'Offline · saved care';
                    if (freshness.state === 'refreshing') return 'Refreshing saved care';
                    if (freshness.state === 'loading') return 'Loading care record…';
                    if (freshness.state === 'missing') return 'No saved care record';
                    if (freshness.state === 'unresolved' || freshness.state === 'identity-conflict') return 'Care record identity needs review';
                    if (freshness.state === 'error') return freshness.text.includes('saved record') ? 'Refresh failed · saved care' : 'Care record unavailable';
                    return freshness.text;
                })();
                setDirectorySummaryText(freshnessSummary, `${compactFreshness} · Details`);
                setDirectorySummaryText(freshnessDetail, freshness.text);
            } else {
                // Keep extracted legacy render harnesses and older simple hosts compatible.
                setDirectorySummaryText(freshnessHost, freshness.text);
            }
            const refreshButton = brief.querySelector('[data-care-brief-refresh]');
            if (refreshButton) {
                setDirectorySummaryData(refreshButton, 'state', freshness.state);
                setDirectorySummaryAttribute(refreshButton, 'title', 'Refresh care records · ' + freshness.text);
                setDirectorySummaryAttribute(refreshButton, 'aria-busy', String(['loading', 'refreshing'].includes(freshness.state)));
            }
            setDirectorySummaryData(freshnessHost, 'state', freshness.state);
            setDirectorySummaryAttribute(freshnessHost, 'role', 'status');
            setDirectorySummaryAttribute(freshnessHost, 'aria-live', 'polite');
            setDirectorySummaryAttribute(freshnessHost, 'aria-atomic', 'true');
            setDirectorySummaryAttribute(freshnessHost, 'aria-description', 'Update time refers to the shared saved record, including intake imports, photos and booking changes; it does not confirm care instructions were reviewed.');
            const profileReadStatus = card.querySelector('[data-directory-detail="profile"] [data-directory-profile-read-status]');
            const redundantReadStatus = !!profileReadStatus
                && (['fresh', 'saved'].includes(profileReadState) || freshness.state === 'refreshing' || (freshness.state === 'offline' && profileReadState === 'saved'))
                && !profileReadStatus.querySelector('[data-retry-directory-profile-read]');
            setDirectorySummaryClass(profileReadStatus, 'is-visually-redundant', redundantReadStatus);
            if (profileReadStatus) setDirectorySummaryAttribute(profileReadStatus, 'aria-live', redundantReadStatus ? 'off' : 'polite');
        }

        if (profileIdentityNeedsReview) {
            markDirectoryProfileIdentityConflict(card);
            setDirectorySummaryText(feedingHost, 'Care record needs identity review');
            setDirectorySummaryText(medicationHost, 'Care record needs identity review');
            if (freshnessHost) {
                const conflictText = 'Shared name and dates · review the care record identity';
                const summary = freshnessHost.querySelector('[data-care-brief-freshness-summary]');
                if (summary) {
                    setDirectorySummaryText(summary, conflictText);
                    setDirectorySummaryText(freshnessHost.querySelector('[data-care-brief-freshness-detail]'), conflictText);
                } else setDirectorySummaryText(freshnessHost, conflictText);
                setDirectorySummaryData(freshnessHost, 'state', 'identity-conflict');
            }
        }

        if (callActionHost) {
            const phoneField = card.querySelector('[data-directory-edit-field="phone"]');
            const phone = normalizeDirectoryPhoneForTel(
                phoneField ? phoneField.dataset.directoryCurrentValue : card.dataset.v1088Phone
            );
            const readablePhone = formatWaffleContactPhone(phoneField ? phoneField.dataset.directoryCurrentValue : card.dataset.v1088Phone);
            const addNumber = !phone && phoneField
                ? '<button type="button" class="directory-care-brief-action directory-care-owner-add-number" data-care-brief-action="edit-phone">Add number</button>'
                : '';
            setDirectorySummaryHtml(callActionHost, phone
                ? `<span class="directory-care-owner-phone">${escapeDashboardHtml(readablePhone)}</span>`
                : `<span class="directory-owner-contact-missing">Phone unavailable</span>${addNumber}`, 'careBriefGeneratedHtml');

            const header = card.querySelector('.directory-card-header');
            let tools = header?.querySelector('[data-care-header-tools]');
            if (header && !tools) {
                tools = document.createElement('div');
                tools.className = 'care-header-tools';
                tools.dataset.careHeaderTools = '';
                header.append(tools);
            }
            if (tools) {
                let call = tools.querySelector('[data-care-header-call-owner]');
                if (phone) {
                    if (!call) {
                        call = document.createElement('a');
                        call.className = 'care-header-call-owner';
                        call.dataset.careHeaderCallOwner = '';
                        call.setAttribute('aria-label', 'Call owner');
                        call.innerHTML = window.PALZ_ICONS?.svg('phone') || '<svg class="palz-icon" aria-hidden="true" data-palz-icon="phone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="m5 3 4 1 1 5-3 2a14 14 0 0 0 6 6l2-3 5 1 1 4c-7 6-23-10-16-16Z"/></svg>';
                        tools.append(call);
                    }
                    call.href = `tel:${phone}`;
                } else call?.remove();
            }
        }

        window.WAFFLE_CARE_SITTER_SUMMARY?.syncCard?.(card);
    }

    const arrivalTargetFocus = new WeakMap();

    function focusArrivalIntake(card, section) {
        const intake = section?.querySelector('[data-directory-intake]');
        if (!intake) return null;

        const action = () => card.querySelector('[data-care-owner-link-group]:not([hidden]) [data-p4-dir="owner"]:not(:disabled)');
        const fallback = () => intake.querySelector(
            '[data-create-intake-link]:not(:disabled), [data-care-intake-pdf-link], [data-care-record-retry="intake"]:not(:disabled)'
        );
        intake.tabIndex = -1;
        return focusArrivalTarget(card, 'records', () => action() || fallback() || intake);
    }

    // The handover fields can mount after the profile or become enabled
    // after its data arrives. Keep the exact stay in view during hydration.
    function arrivalHandoverTarget(card) {
        const handover = card.querySelector('[data-sitter-handover]');
        if (!handover) return null;
        const fields = [...handover.querySelectorAll('input[type="time"]')].filter(field => !field.closest('[hidden]') && !field.disabled);
        const field = fields.find(field => !field.value) || fields[0];
        const touchControl = field?.closest('.sitter-time-field')?.querySelector('.sitter-touch-time');
        if (!field) handover.tabIndex = -1;
        return touchControl?.getClientRects().length ? touchControl : field || handover;
    }

    function focusArrivalTarget(card, segment, resolveTarget) {
        const root = document.documentElement;
        const identity = getDirectoryProfileReadIdentity(card).cacheKey;
        const visible = node => node?.getClientRects().length && getComputedStyle(node).visibility === 'visible';

        arrivalTargetFocus.get(card)?.abort();
        const focusScope = new AbortController();
        arrivalTargetFocus.set(card, focusScope);
        let frame = 0;
        let placed = document.activeElement;
        const schedule = () => {
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                if (!card.classList.contains('is-profile-active') || !card.isConnected ||
                    getDirectoryProfileReadIdentity(card).cacheKey !== identity) {
                    focusScope.abort();
                    return;
                }
                const tab = card.querySelector('[data-care-profile-segment-button="' + segment + '"]');
                if (tab && tab.getAttribute('aria-pressed') !== 'true') return;
                const active = document.activeElement;
                if (active !== document.body && active !== placed) return;
                const target = resolveTarget();
                if (!visible(target)) return;
                if (target === active && target.getBoundingClientRect().top >= 0 && target.getBoundingClientRect().bottom <= innerHeight) return;
                target.focus({ preventScroll: true });
                if (document.activeElement === target) {
                    placed = target;
                    target.scrollIntoView({ behavior: 'instant', block: 'center' });
                }
            });
        };
        // Startup can move or temporarily hide the link during roster and
        // profile hydration. Restore focus only while the user has not acted.
        const observer = new MutationObserver(schedule);
        observer.observe(card, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-pressed', 'hidden', 'disabled'] });
        observer.observe(root, { attributes: true, attributeFilter: ['data-palz-loading'] });
        const interaction = { capture: true, once: true, signal: focusScope.signal };
        const stop = () => focusScope.abort();
        document.addEventListener('pointerdown', stop, interaction);
        document.addEventListener('keydown', stop, interaction);
        document.addEventListener('focusout', schedule, { capture: true, signal: focusScope.signal });
        const timeout = setTimeout(stop, 5000);
        focusScope.signal.addEventListener('abort', () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
            clearTimeout(timeout);
            arrivalTargetFocus.delete(card);
        }, { once: true });
        schedule();
        return resolveTarget();
    }

    function openCareReadinessTarget(card, action) {
        const profileTab = card?.querySelector('[data-v11160-tab="profile"]');
        if (profileTab) profileTab.click();
        else switchDirectoryProfileMainTab(card, 'profile');

        let target = null;
        if (action === 'arrival-intake') {
            card.querySelector('[data-care-profile-segment-button="records"]')?.click();
            const disclosure = card.querySelector('.directory-care-records-disclosure');
            if (disclosure) disclosure.open = true;
            return focusArrivalIntake(card, disclosure);
        } else if (action === 'arrival-handover-times') {
            card.querySelector('[data-care-profile-segment-button="overview"]')?.click();
            return focusArrivalTarget(card, 'overview', () => arrivalHandoverTarget(card));
        } else if (action === 'arrival-vaccination') {
            card.querySelector('[data-care-profile-segment-button="overview"]')?.click();
            const healthHome = card.querySelector('[data-profile-subtab="healthHome"]');
            if (healthHome?.getAttribute('aria-expanded') !== 'true') healthHome?.click();
            const panel = card.querySelector('[data-profile-subpanel="healthHome"]');
            target = panel?.querySelector('[data-intake-read-attribute="vaccinationDetails"]') || healthHome;
            if (target && target !== healthHome) {
                const missing = target.closest('details');
                if (missing) missing.open = true;
                target.tabIndex = -1;
            }
        } else if (action === 'handover') {
            const disclosure = card.querySelector('[data-directory-stay-contact]');
            if (disclosure) disclosure.open = true;
            target = disclosure?.querySelector('[data-directory-edit-field="notes"]');
            if (target) window.setTimeout(() => target.click(), 0);
        } else if (action === 'belongings') {
            const unifiedItemsTab = card?.querySelector('[data-v11160-tab="belongings"]');
            if (unifiedItemsTab) unifiedItemsTab.click();
            else switchDirectoryProfileMainTab(card, 'belongings');
            target = unifiedItemsTab || card?.querySelector('[data-directory-main-tab="belongings"]');
            target?.focus({ preventScroll: true });
            card?.querySelector('[data-directory-main-panel="belongings"]')
                ?.scrollIntoView({ behavior: Number(window.innerWidth || 0) <= 768 ? 'auto' : 'smooth', block: 'start' });
            return target;
        } else if (action === 'arrival-medication') {
            const healthHome = card.querySelector('[data-profile-subtab="healthHome"]');
            if (healthHome?.getAttribute('aria-expanded') !== 'true') switchDirectoryProfileSubTab(card, 'healthHome', true);
            target = card.querySelector('[data-profile-subtab="healthHome"]');
        } else if (action === 'intake') {
            const disclosure = card.querySelector('.directory-care-records-disclosure');
            if (disclosure) disclosure.open = true;
            target = disclosure?.querySelector('[data-create-intake-link]');
        } else if (action === 'safety') {
            setDirectoryProfileEditMode(card, true);
            switchDirectoryProfileSubTab(card, 'safety');
            target = card.querySelector('[data-directory-detail="profile"] [data-care-risk-flag]');
        } else if (action === 'emergency-contact') {
            const healthHomeToggle = card.querySelector('[data-profile-subtab="healthHome"]');
            if (healthHomeToggle?.getAttribute('aria-expanded') !== 'true') healthHomeToggle?.click();
            const healthHomePanel = card.querySelector('[data-profile-subpanel="healthHome"]');
            target = (!card.classList.contains('is-profile-editing') && healthHomePanel?.querySelector('[data-intake-read-attribute="emergencyContact"], [data-intake-read-attribute="emergencyPhone"]'))
                || healthHomeToggle;
            if (target && target !== healthHomeToggle) target.tabIndex = -1;
        } else {
            const profileSection = card.querySelector('[data-directory-detail="profile"]');
            setDirectoryProfileEditMode(card, true);
            const category = action === 'feeding' ? 'foodWalks' : 'healthHome';
            const categoryToggle = profileSection?.querySelector(`[data-profile-subtab="${category}"]`);
            if (action === 'feeding' && categoryToggle?.getAttribute('aria-expanded') !== 'true') {
                switchDirectoryProfileSubTab(card, category, true);
            } else {
                switchDirectoryProfileSubTab(card, category);
            }
            const selector = action === 'feeding'
                ? '[data-intake-attribute="feedingTimes"], [data-intake-attribute="foodAmount"], [data-intake-attribute="foodBrandType"]'
                : '[data-intake-attribute="medicationInstructions"]';
            target = profileSection?.querySelector(selector);
        }

        const prefersReducedMotion =
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const actionScrollBehavior =
            Number(window.innerWidth || 0) <= 768 || prefersReducedMotion
                ? 'auto'
                : 'smooth';
        if (action === 'emergency-contact' || action.startsWith('arrival-')) target?.scrollIntoView({ behavior: actionScrollBehavior, block: 'center' });
        else target?.closest('section, details, [data-directory-detail]')?.scrollIntoView({ behavior: actionScrollBehavior, block: 'start' });
        if (target && action !== 'handover') {
            try { target.focus({ preventScroll: true }); }
            catch (_) { target.focus(); }
        }
        return target;
    }

    function findDirectoryCareElement(stayKey) {
        return Array.from(
            document.querySelectorAll('[data-directory-care]')
        ).find(element =>
            String(element.dataset.directoryCare || '') === String(stayKey || '')
        ) || null;
    }

    function renderDirectoryRecordReadFailure(host, stayKey, kind, label) {
        if (!host) return;
        host.setAttribute('aria-busy', 'false');
        host.innerHTML = `
            <div class="directory-record-error" role="status">
                <strong>${escapeDashboardHtml(label)} unavailable</strong>
                <span>Could not load this record.</span>
            </div>
            <button type="button" class="directory-intake-action" data-care-record-retry="${escapeDashboardHtml(kind)}" data-stay-key="${escapeDashboardHtml(stayKey)}" aria-label="Retry ${escapeDashboardHtml(label)} status for this guest">Retry</button>
        `;
    }

    function setDirectoryCareFlags(stayKey, record) {
        const hasSafetyFlags = record?.riskFlags && typeof record.riskFlags === 'object';
        if (hasSafetyFlags) directorySafetyReadFailures.delete(String(stayKey || ''));
        const safetyReadFailed = !hasSafetyFlags && directorySafetyReadFailures.has(String(stayKey || ''));
        const profileCard =
            getDirectoryProfileCard(
                stayKey
            );

        if (profileCard && !safetyReadFailed) {
            renderDirectoryCareProfile(
                profileCard,
                record
            );
            renderDirectoryCareBrief(profileCard);
        }

        const container = findDirectoryCareElement(stayKey);
        if (!container) return;
        setDirectorySummaryAttribute(container, 'aria-busy', 'false');

        if (safetyReadFailed) {
            setDirectorySummaryClass(container, 'has-alerts', false);
            setDirectorySummaryClass(container, 'care-clear', false);
            setDirectorySummaryClass(container, 'care-unset', false);
            setDirectorySummaryHtml(container, '<div class="directory-record-error" role="status"><strong>Safety record unavailable</strong><span>Could not load this record.</span></div>', 'directoryCareFlagsGeneratedHtml');
            updateDirectoryRosterStatus(stayKey, 'Safety unavailable', 'is-unset');
            const safetyHost = profileCard?.querySelector('[data-care-brief-safety]');
            if (safetyHost) {
                setDirectorySummaryData(safetyHost, 'state', 'pending');
                setDirectorySummaryHtml(safetyHost, '<span class="care-brief-state is-pending">Safety status unavailable</span>', 'careBriefGeneratedHtml');
            }
            const safetySummary = profileCard?.querySelector('[data-care-category-summary="safety"]');
            if (safetySummary) {
                const summary = directoryCareCategorySummary('safety', {}, 'saved', null, 'error');
                setDirectorySummaryText(safetySummary, summary.text);
                setDirectorySummaryData(safetySummary, 'state', summary.state);
            }
            refreshDirectoryCareSummary();
            return;
        }

        if (!record) {
            setDirectorySummaryClass(container, 'has-alerts', false);
            setDirectorySummaryClass(container, 'care-clear', false);
            setDirectorySummaryClass(container, 'care-unset', true);
            setDirectorySummaryHtml(container,
                '<strong class="directory-record-kicker">Safety record</strong><span class="directory-care-unset">🛡️ Care profile not set</span>',
                'directoryCareFlagsGeneratedHtml');
            updateDirectoryRosterStatus(stayKey, 'Care not set', 'is-unset');
            const safetySummary = profileCard?.querySelector('[data-care-category-summary="safety"]');
            if (safetySummary) {
                const summary = directoryCareCategorySummary('safety', {}, 'saved', null, 'not-set');
                setDirectorySummaryText(safetySummary, summary.text);
                setDirectorySummaryData(safetySummary, 'state', summary.state);
            }
            refreshDirectoryCareSummary();
            return;
        }

        const activeFlags = getActiveCareFlags(record);

        if (!activeFlags.length) {
            setDirectorySummaryClass(container, 'has-alerts', false);
            setDirectorySummaryClass(container, 'care-unset', false);
            setDirectorySummaryClass(container, 'care-clear', true);
            setDirectorySummaryHtml(container,
                '<strong class="directory-record-kicker">Safety record</strong><span class="directory-care-clear">✓ No active care alerts</span>',
                'directoryCareFlagsGeneratedHtml');
            updateDirectoryRosterStatus(stayKey, 'Ready', 'is-ready');
            refreshDirectoryCareSummary();
            return;
        }

        setDirectorySummaryClass(container, 'care-clear', false);
        setDirectorySummaryClass(container, 'care-unset', false);
        setDirectorySummaryClass(container, 'has-alerts', true);

        setDirectorySummaryHtml(container, `<strong class="directory-record-kicker">Safety record</strong>${activeFlags.map(flag => `
            <span
                class="care-alert-badge directory-care-badge ${escapeDashboardHtml(flag.className)}"
                data-directory-care-alert
                title="${escapeDashboardHtml(flag.label)}">
                <span class="directory-care-icon" aria-hidden="true">
                    ${escapeDashboardHtml(flag.icon)}
                </span>
                <span>${escapeDashboardHtml(flag.label)}</span>
            </span>
        `).join('')}`, 'directoryCareFlagsGeneratedHtml');

        updateDirectoryRosterStatus(
            stayKey,
            activeFlags[0].label,
            'is-alert'
        );

        refreshDirectoryCareSummary();
    }

    function directoryProfileAccessibleLabel({ dogName, dogNumber, dogId, stayId, owner, context, stayDates, statusLabel }) {
        dogName = String(dogName || 'Guest').trim();
        dogNumber = String(dogNumber || '').trim();
        if (!/^#?\d{1,5}$/.test(dogNumber)) dogNumber = '';
        const stableId = String(dogId || stayId || '').trim();
        owner = String(owner || '').trim();
        context = String(context || '').trim();
        stayDates = String(stayDates || '').trim();
        statusLabel = String(statusLabel || '').trim();
        const identifier = dogNumber
            ? `Dog Number ${dogNumber}. `
            : stableId ? `ID ${stableId}. ` : '';
        return `Preview ${dogName}. ${identifier}${owner ? `${owner}. ` : ''}${context ? `${context}. ` : ''}${stayDates ? `${stayDates}. ` : ''}${statusLabel ? `${statusLabel}.` : ''}`.trim();
    }

    function updateDirectoryRosterStatus(stayKey, label, stateClass) {
        const card = getDirectoryProfileCard(stayKey);
        const status = card?.querySelector('.directory-roster-status');
        if (!status) return;
        setDirectorySummaryText(status, label);
        ['is-ready', 'is-unset', 'is-alert'].forEach(name => setDirectorySummaryClass(status, name, name === stateClass));
        const openButton = card.querySelector('[data-open-directory-profile]');
        const stayDates = [card.dataset.directoryStartDate, card.dataset.directoryEndDate]
            .filter(Boolean)
            .map(value => {
                try { return typeof formatStayDateShort === 'function' ? formatStayDateShort(value) : value; }
                catch (_) { return value; }
            })
            .join(' – ');
        setDirectorySummaryAttribute(openButton, 'aria-label', directoryProfileAccessibleLabel({
            dogName: card.dataset.directoryDogName || card.dataset.dogName,
            dogNumber: card.dataset.directoryDogNumber,
            dogId: card.dataset.directoryDogId,
            stayId: card.dataset.directoryStayId,
            owner: card.dataset.v1088OwnerName,
            context: card.querySelector('.directory-roster-context')?.textContent,
            stayDates,
            statusLabel: label
        }));
    }

    function refreshDirectoryCareSummary() {
        const summary = document.getElementById('directory-care-summary');
        if (!summary) return;

        const flaggedCards = Array.from(
            document.querySelectorAll(
                '.directory-care-strip.has-alerts'
            )
        );

        const totalAlerts = flaggedCards.reduce((total, container) => {
            return total +
                container.querySelectorAll('[data-directory-care-alert]').length;
        }, 0);

        if (!totalAlerts) {
            const unavailable = document.querySelectorAll('.directory-care-strip .directory-record-error').length > 0;
            setDirectorySummaryText(summary, unavailable ? 'Safety status unavailable' : 'No active care alerts');
            setDirectorySummaryClass(summary, 'has-alerts', false);
            return;
        }

        setDirectorySummaryText(summary,
            `${totalAlerts} ${totalAlerts === 1 ? 'alert' : 'alerts'} · ` +
            `${flaggedCards.length} ${flaggedCards.length === 1 ? 'dog' : 'dogs'}` +
            (document.querySelector('.directory-care-strip .directory-record-error') ? ' · safety status unavailable' : ''));

        setDirectorySummaryClass(summary, 'has-alerts', true);
    }

    function renderCareRiskDashboard(stays) {
        const currentStays = Array.isArray(stays) ? stays : [];

        currentStays.forEach(stay => {
            setDirectoryCareFlags(
                stay.stayKey,
                careRiskRecordsCache[stay.stayKey] || null
            );
        });

        refreshDirectoryCareSummary();
    }

    async function loadCareRiskDashboard(csvText) {
        const csv = csvText || localStorage.getItem('boardingDataCache') || '';
        const stays = getCurrentBoardingStays(csv);

        if (!stays.length) {
            careRiskRecordsCache = {};
            renderCareRiskDashboard([]);
            return;
        }

        try {
            const response = await queryAppsScript({
                action: 'get_belongings',
                stayKeys: stays.map(stay => stay.stayKey)
            }, {
                maxAttempts: 2,
                timeoutMs: 45000
            });

            const nextCareRiskRecordsCache = {
                ...directorySummaryRecordsCache
            };

            (response.records || []).forEach(record => {
                if (!record?.stayKey) return;

                const previousRecord =
                    nextCareRiskRecordsCache[record.stayKey] ||
                    careRiskRecordsCache[record.stayKey] ||
                    {};

                nextCareRiskRecordsCache[record.stayKey] = {
                    ...previousRecord,
                    ...record,
                    riskFlags: {
                        ...(previousRecord.riskFlags || {}),
                        ...(record.riskFlags || {})
                    }
                };
            });

            careRiskRecordsCache = nextCareRiskRecordsCache;

            stays.forEach(stay => directorySafetyReadFailures.delete(String(stay.stayKey)));

            renderCareRiskDashboard(stays);
        } catch (error) {
            console.error('Care & Safety alert load failed:', error);
            stays.forEach(stay => {
                const cached = careRiskRecordsCache[stay.stayKey] || directorySummaryRecordsCache[stay.stayKey];
                if (cached) {
                    setDirectoryCareFlags(stay.stayKey, cached);
                    return;
                }
                directorySafetyReadFailures.add(String(stay.stayKey));
                setDirectoryCareFlags(stay.stayKey, null);
            });

            const list = document.getElementById('care-alert-list');
            const count = document.getElementById('care-alert-count');

            if (list) {
                list.innerHTML =
                    '<div class="care-alert-load-error">⚠️ Care & Safety alerts could not be refreshed.</div>';
            }

            if (count) {
                count.textContent = 'Sync issue';
                count.classList.remove('has-alerts');
            }
        }
    }




    function directoryBookingCsvEscape(value) {
        const text =
            String(
                value ?? ''
            );

        if (
            /[",\n\r]/.test(
                text
            )
        ) {
            return (
                '"' +
                text.replace(
                    /"/g,
                    '""'
                ) +
                '"'
            );
        }

        return text;
    }

    function guestDirectoryBookingsToCsv(bookings) {
        const header = [
            'Timestamp',
            'Dog Name',
            'Breed',
            'Start Date',
            'End Date',
            "Owner's Name",
            'Contact Number',
            'Likes',
            'Dislikes',
            'Notes',
            'Edit Link',
            'Booking Type',
            'Dog ID',
            'Dog Number',
            'Stay ID',
            'Species'
        ];

        const rows = [
            header
        ];

        (Array.isArray(bookings)
            ? bookings
            : []
        ).forEach(booking => {
            rows.push([
                booking.timestamp || '',
                booking.dogName || '',
                booking.breed || '',
                booking.startDate || '',
                booking.endDate || '',
                booking.ownerName || '',
                booking.phone || '',
                '',
                '',
                booking.notes || '',
                booking.editLink || '',
                booking.bookingType || 'Boarding',
                booking.dogId || '',
                booking.dogNumber || '',
                booking.stayId || '',
                booking.species || 'dog'
            ]);
        });

        return rows
            .map(row =>
                row
                    .map(
                        directoryBookingCsvEscape
                    )
                    .join(',')
            )
            .join('\n');
    }


    function getDirectoryBookingSignature(
        bookings
    ) {
        const localDay = new Date();
        const localDateKey = [
            localDay.getFullYear(),
            String(localDay.getMonth() + 1).padStart(2, '0'),
            String(localDay.getDate()).padStart(2, '0')
        ].join('-');
        return JSON.stringify([localDateKey, (
            Array.isArray(bookings)
                ? bookings
                : []
        ).map(booking => [
                booking.timestamp || '',
                booking.stayKey || '',
                booking.stayId || '',
                booking.dogName || '',
                booking.breed || '',
                booking.startDate || '',
                booking.endDate || '',
                booking.ownerName || '',
                booking.phone || '',
                booking.notes || '',
                booking.editLink || '',
                booking.bookingType || 'Boarding',
                booking.dogId || '',
                booking.dogNumber || '',
                booking.species || 'dog'
            ])]);
    }

    function findDirectoryCardByStayKey(
        stayKey
    ) {
        return Array.from(
            document.querySelectorAll(
                '.directory-card[data-directory-stay-key]'
            )
        ).find(card =>
            String(
                card.dataset
                    .directoryStayKey ||
                ''
            ) ===
            String(
                stayKey || ''
            )
        ) || null;
    }

    function renderDirectoryLazySummary(
        stayKey,
        summary
    ) {
        const card =
            findDirectoryCardByStayKey(
                stayKey
            );

        if (!card) return;

        summary =
            summary || {
                stayKey,
                riskFlags: {},
                dogPhoto: null,
                intakeFieldCount: 0,
                intakeAttributesSource: '',
                belongingsItemCount: 0,
                belongingsPhotoCount: 0,
                hasBelongingsRecord: false
            };

        const fieldCount =
            Number(
                summary.intakeFieldCount ||
                0
            );

        const source =
            String(
                summary.intakeAttributesSource ||
                ''
            ).trim();

        const profileChip =
            card.querySelector(
                '[data-intake-profile-summary]'
            );

        if (profileChip) {
            const hidden = fieldCount === 0;
            if (profileChip.hidden !== hidden) profileChip.hidden = hidden;
            setDirectorySummaryText(profileChip, fieldCount ? `${fieldCount} fields · ${source || 'Stored profile'}` : '');
        }

        const profileDetails =
            card.querySelector(
                '[data-directory-detail="profile"]'
            );

        const profileHost =
            card.querySelector(
                '[data-directory-intake-attributes]'
            );

        if (
            profileDetails &&
            profileDetails.dataset
                .detailLoaded !==
                'true' &&
            profileHost
        ) {
            setDirectorySummaryHtml(profileHost, fieldCount
                    ? `
                        <div class="directory-lazy-placeholder">
                            <div>
                                <strong>📋 ${fieldCount} intake fields available</strong>
                                <span>${escapeDashboardHtml(source || 'Stored profile')}</span>
                            </div>
                            <span class="directory-lazy-hint">Open this section to load the full profile.</span>
                        </div>
                      `
                    : `
                        <div class="directory-lazy-placeholder">
                            <div>
                                <strong>📋 No stored intake profile yet</strong>
                                <span>Digital or Legacy Intake details will appear here when available.</span>
                            </div>
                        </div>
                      `, 'lazyProfileGeneratedHtml');
        }

        const belongingsDetails =
            card.querySelector(
                '[data-directory-detail="belongings"]'
            );

        const belongingsHost =
            card.querySelector(
                '[data-directory-belongings]'
            );

        if (
            belongingsDetails &&
            belongingsDetails.dataset
                .detailLoaded !==
                'true' &&
            belongingsHost
        ) {
            const itemCount =
                Number(
                    summary.belongingsItemCount ||
                    0
                );

            const photoCount =
                Number(
                    summary.belongingsPhotoCount ||
                    0
                );

            const bits = [];

            if (itemCount) {
                bits.push(
                    `${itemCount} item${itemCount === 1 ? '' : 's'}`
                );
            }

            if (photoCount) {
                bits.push(
                    `${photoCount} photo${photoCount === 1 ? '' : 's'}`
                );
            }

            setDirectorySummaryHtml(belongingsHost, `
                <div class="directory-lazy-placeholder">
                    <div>
                        <strong>🧳 ${bits.length ? bits.join(' · ') : 'Belongings & care'}</strong>
                        <span>Care alerts stay visible on the card without loading the full belongings record.</span>
                    </div>
                    <span class="directory-lazy-hint">Open this section to load details and photos.</span>
                </div>
            `, 'lazyBelongingsGeneratedHtml');
        }
    }

    function setDirectoryDetailLoading(
        details,
        type
    ) {
        const host =
            details.querySelector(
                type === 'profile'
                    ? '[data-directory-intake-attributes]'
                    : '[data-directory-belongings]'
            );

        if (!host) return;

        host.innerHTML = `
            <div class="directory-lazy-placeholder is-loading">
                <div>
                    <strong>⏳ Loading ${type === 'profile' ? 'intake profile' : 'belongings & photos'}…</strong>
                    <span>Only this dog's details are being requested.</span>
                </div>
            </div>
        `;
    }

    function setDirectoryDetailError(
        details,
        type,
        error,
        options = {}
    ) {
        const host =
            details.querySelector(
                type === 'profile'
                    ? '[data-directory-intake-attributes]'
                    : '[data-directory-belongings]'
            );

        if (!host) return;

        host.innerHTML = `
            <div class="directory-lazy-placeholder is-error">
                <div>
                    <strong>⚠️ Could not load this section</strong>
                    <span>${escapeDashboardHtml(error?.message || String(error || 'Unknown error'))}</span>
                </div>
                ${options.includeRetry === false ? '' : `
                    <button
                        type="button"
                        class="directory-intake-action"
                        data-retry-directory-detail="${escapeDashboardHtml(type)}">
                        ↻ Retry
                    </button>
                `}
            </div>
        `;
    }

    function setDirectoryProfileReadStatus(details, state, message, onRetry, presentation = {}) {
        if (!details) return;
        let status = details.querySelector('[data-directory-profile-read-status]');
        if (!status) {
            status = document.createElement('div');
            status.className = 'directory-profile-read-status';
            status.setAttribute('data-directory-profile-read-status', '');
            status.setAttribute('role', 'status');
            status.setAttribute('aria-live', 'polite');
            status.setAttribute('aria-atomic', 'true');
            const host = details.querySelector('[data-directory-intake-attributes]');
            if (host) host.parentNode.insertBefore(status, host);
            else details.prepend(status);
        }
        status.dataset.state = state;
        status.dataset.freshnessOffline = presentation.offline ? 'true' : 'false';
        status.dataset.freshnessRefreshFailed = presentation.refreshFailed ? 'true' : 'false';
        details.dataset.profileReadState = state;
        status.dataset.message = String(message || '');
        const summaryChip = details.querySelector('[data-intake-profile-summary]');
        if (summaryChip && details.dataset.detailLoaded !== 'true') {
            if ((state === 'loading' || state === 'refreshing') && !summaryChip.textContent.trim()) {
                summaryChip.hidden = false;
                summaryChip.textContent = 'Loading profile…';
            } else if (state === 'error' || state === 'identity-conflict') {
                summaryChip.hidden = true;
                summaryChip.textContent = '';
            }
        }
        const content = details.querySelector('[data-directory-intake-attributes]');
        if (content) content.setAttribute('aria-busy', state === 'loading' || state === 'refreshing' ? 'true' : 'false');
        status.innerHTML = `<span class="directory-profile-read-status-message">${escapeDashboardHtml(message || '')}</span>${state === 'error' ? '<button type="button" class="directory-intake-action directory-profile-read-retry" data-retry-directory-profile-read>↻ Retry</button>' : ''}`;
        const retry = status.querySelector('[data-retry-directory-profile-read]');
        if (retry && typeof onRetry === 'function') retry.addEventListener('click', onRetry, { once: true });
        const card = details.closest?.('.directory-card');
        if (card && typeof renderDirectoryCareBrief === 'function') renderDirectoryCareBrief(card);
    }

    function getDirectoryProfileReadIdentity(card) {
        const stayKey = String(card?.dataset?.directoryStayKey || card?.dataset?.stayKey || '').trim();
        const stayId = String(card?.dataset?.directoryStayId || '').trim();
        const dogId = String(card?.dataset?.directoryDogId || '').trim();
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        return {
            stayKey,
            stayId,
            dogId,
            hasStableIds: !!(stayId || dogId),
            valid: (!stayId || uuidPattern.test(stayId)) && (!dogId || uuidPattern.test(dogId)),
            cacheKey: stayId || dogId
                ? `stable:${stayId.toLowerCase()}::${dogId.toLowerCase()}::${stayKey}`
                : stayKey
        };
    }

    function directoryProfileRecordMatchesIdentity(record, identity) {
        if (!record || !identity?.stayKey) return false;
        const responseIdentity = record.identity;
        const resolution = record.resolution;
        if (identity.hasStableIds) {
            return ['resolved', 'not_found'].includes(resolution?.status) &&
                !!responseIdentity &&
                String(responseIdentity.stayKey || '') === identity.stayKey &&
                (!identity.stayId || String(responseIdentity.stayId || '').toLowerCase() === identity.stayId.toLowerCase()) &&
                (!identity.dogId || String(responseIdentity.dogId || '').toLowerCase() === identity.dogId.toLowerCase());
        }
        if (['resolved', 'not_found'].includes(resolution?.status)) {
            return !!responseIdentity && String(responseIdentity.stayKey || '') === identity.stayKey;
        }
        // Preserve the old endpoint's unique legacy flow only when the card has
        // no stable ID evidence and the existing duplicate-key guard is clear.
        return !identity.hasStableIds && !responseIdentity && !resolution &&
            String(record.stayKey || '') === identity.stayKey;
    }

    // One canonical read per validated dog/stay identity. Consumers still own
    // their render guards; this coordinator only shares transport and cache.
    const directoryProfileSharedReads = new Map();
    const directoryProfileReadFailures = new Map();
    const directoryProfileFreshAt = new Map();
    const directoryProfileMutationVersions = new Map();
    const DIRECTORY_PROFILE_FRESH_MS = 45000;
    const DIRECTORY_PROFILE_READ_FAILURE_COOLDOWN_MS = 15000;
    const DIRECTORY_PROFILE_READ_FAILURE_LIMIT = 50;
    let directoryProfileReadEventSequence = 0;
    const directoryProfileReadNow = () => typeof performance !== 'undefined' && performance.now
        ? performance.now()
        : Date.now();
    const directoryProfileReadEvent = (requestId, startedAt, phase, cacheStatus, outcome, timing = {}) => {
        try {
            window.dispatchEvent(new CustomEvent('waffle:care-profile-read', {
                detail: {
                    requestId,
                    phase,
                    elapsedMs: Math.max(0, Math.round(directoryProfileReadNow() - startedAt)),
                    cacheStatus,
                    outcome: outcome || null,
                    transportMs: Number.isFinite(timing.transportMs) ? timing.transportMs : null,
                    serverMs: Number.isFinite(timing.serverMs) ? timing.serverMs : null,
                    serverCacheState: ['hit', 'miss', 'unchanged'].includes(timing.serverCacheState) ? timing.serverCacheState : null
                }
            }));
        } catch (_) { /* Timing is diagnostic only and must not affect reads. */ }
    };

    function directoryCareProfileReadMatches(card, record) {
        const identity = getDirectoryProfileReadIdentity(card);
        return identity.valid && !!identity.stayKey &&
            !(directoryProfileIdentityIsAmbiguous(card) && !identity.hasStableIds) &&
            directoryProfileRecordMatchesIdentity(record, identity);
    }
    function showProfileMediaStatus(card,identity,state) {
        const badge = card.querySelector?.('[data-profile-media-sync]');
        if (!badge || getDirectoryProfileReadIdentity(card).cacheKey !== identity.cacheKey) return;
        clearTimeout(badge.syncTimer);
        setCareMediaBadge(badge,state);
        if (badge.hidden) return;
        // The return checklist reads Sheets, so polling a queued save never downloads Neon records.
        badge.syncTimer = setTimeout(async () => {
            if (!badge.isConnected || !card.classList.contains('is-profile-active')) return;
            if (document.hidden) return showProfileMediaStatus(card,identity,state);
            const timer = badge.syncTimer;
            const {stayId,dogId,stayKey} = identity;
            let next = state;
            try {
                const record = await window.queryAppsScript({action:'get_belongings_returns',stayId,dogId,stayKey},
                    {maxAttempts:1,timeoutMs:12000});
                if (verifiedPackingRecord(record,identity)) next = record.mediaSync;
            } catch (error) {
                if (error.mediaSync === 'review') next = 'review';
            }
            if (timer === badge.syncTimer) showProfileMediaStatus(card,identity,next);
        },30000);
    }
    async function readDirectoryCareProfile(card, options = {}) {
        const identity = getDirectoryProfileReadIdentity(card);
        if (!identity.valid || !identity.stayKey ||
            (directoryProfileIdentityIsAmbiguous(card) && !identity.hasStableIds)) {
            throw new Error('Care profile identity is not safe to read.');
        }

        const key = identity.cacheKey;
        const existing = directoryProfileSharedReads.get(key);
        if (existing) {
            const invalidatedWhilePending = (directoryProfileMutationVersions.get(key) || 0) !== existing.mutationVersion;
            if (options.force && (!existing.isForcedRead || invalidatedWhilePending)) {
                if (typeof options.onCached === 'function') existing.forceFollowupConsumers.add(options.onCached);
                if (!existing.forceFollowup) {
                    const forceConsumers = existing.forceFollowupConsumers;
                    const forceOptions = {
                        force: true,
                        onCached: async response => {
                            for (const consumer of Array.from(forceConsumers)) {
                                try { await consumer(response); } catch (_) { /* Keep forced refresh delivery isolated. */ }
                            }
                        }
                    };
                    existing.forceFollowup = existing.promise.catch(() => {}).then(() => readDirectoryCareProfile(card, forceOptions));
                }
                directoryProfileReadEvent(existing.requestId, existing.startedAt, 'joined', 'shared');
                return existing.forceFollowup;
            }
            if (typeof options.onCached === 'function') {
                existing.consumers.add(options.onCached);
                if (existing.lastCachedResponse) {
                    Promise.resolve().then(() => options.onCached(existing.lastCachedResponse)).catch(() => {});
                }
            }
            directoryProfileReadEvent(existing.requestId, existing.startedAt, 'joined', 'shared');
            return existing.promise;
        }


        const requestId = String(++directoryProfileReadEventSequence);
        const startedAt = directoryProfileReadNow();
        const consumers = new Set();
        let entry = null;
        if (typeof options.onCached === 'function') consumers.add(options.onCached);
        const cachedRecord = directoryProfileDetailCache[key];
        let cacheStatus = cachedRecord && directoryProfileRecordMatchesIdentity(cachedRecord, identity) ? 'memory' : 'miss';
        const priorFailure = directoryProfileReadFailures.get(key);
        const now = directoryProfileReadNow();
        if (options.force) {
            directoryProfileReadFailures.delete(key);
        } else if (priorFailure && priorFailure.expiresAt > now && cacheStatus !== 'memory') {
            throw priorFailure.error;
        } else if (priorFailure && priorFailure.expiresAt <= now) {
            directoryProfileReadFailures.delete(key);
        }
        if (cacheStatus === 'memory' && !options.force) {
            const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
            if (offline || (priorFailure && priorFailure.expiresAt > now) || (directoryProfileFreshAt.has(key) && now - directoryProfileFreshAt.get(key) < DIRECTORY_PROFILE_FRESH_MS)) {
                await Promise.resolve(options.onCached?.({ record: cachedRecord }));
                if (offline) directoryProfileReadEvent(requestId, startedAt, 'request-end', 'memory', 'offline');
                return { data: { result: 'success', record: cachedRecord }, cacheApplied: true, unchanged: true, offlineFallback: offline, cachedOnly: true, refreshFailed: !!priorFailure };
            }
            await Promise.resolve(options.onCached?.({ record: cachedRecord }));
            const refresh = readDirectoryCareProfile(card, { force: true, onCached: options.onCached });
            void refresh.then(result => {
                if (result?.identityMismatch || result?.offlineFallback || result?.error) {
                    const error = result.error instanceof Error ? result.error : new Error(result.error ? String(result.error.message || result.error) : result?.identityMismatch ? 'Care profile identity could not be verified.' : 'Care profile refresh failed.');
                    directoryProfileReadFailures.set(key, { error, expiresAt: directoryProfileReadNow() + DIRECTORY_PROFILE_READ_FAILURE_COOLDOWN_MS });
                    try { options.onRefreshError?.(error); } catch (_) {}
                }
            }).catch(error => { try { options.onRefreshError?.(error); } catch (_) {} });
            return { data: { result: 'success', record: cachedRecord }, cacheApplied: true, unchanged: true, cachedOnly: true, refreshing: true };
        }
        const notifyCached = async (cachedResponse, meta = {}) => {
            if (!directoryProfileRecordMatchesIdentity(cachedResponse?.record, identity)) return;
            if (entry && (directoryProfileMutationVersions.get(key) || 0) !== entry.mutationVersion) return;
            if (cacheStatus === 'miss') cacheStatus = 'saved';
            if (entry) entry.lastCachedResponse = cachedResponse;
            directoryProfileReadEvent(requestId, startedAt, 'cache-applied', cacheStatus);
            for (const consumer of Array.from(consumers)) {
                try { await consumer(cachedResponse, meta); } catch (_) { /* A consumer cannot block other cards' cache delivery. */ }
            }
        };

        directoryProfileReadEvent(requestId, startedAt, 'request-start', cacheStatus);
        entry = { requestId, startedAt, consumers, promise: null, lastCachedResponse: null, forceFollowup: null, forceFollowupConsumers: new Set(), isForcedRead: !!options.force, mutationVersion: directoryProfileMutationVersions.get(key) || 0 };
        const promise = (async () => {
            let requestStartedAt = startedAt;
            try {
                if (!options.force && cacheStatus === 'memory') {
                    await notifyCached({ record: cachedRecord });
                    requestStartedAt = directoryProfileReadNow();
                    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
                    const result = {
                        data: { result: 'success', record: cachedRecord },
                        cacheApplied: true,
                        unchanged: true,
                        offlineFallback: offline,
                        cachedOnly: true
                    };
                    directoryProfileReadEvent(requestId, requestStartedAt, 'request-end', cacheStatus, offline ? 'offline' : 'success');
                    return result;
                }
                requestStartedAt = directoryProfileReadNow();
                let result = await queryAppsScriptSWR({
                    action: 'get_guest_profile',
                    stayKey: identity.stayKey,
                    ...(identity.stayId ? { stayId: identity.stayId } : {}),
                    ...(identity.dogId ? { dogId: identity.dogId } : {})
                }, {
                    cacheKey: 'directory:profile:' + key,
                    maxAttempts: 1,
                    timeoutMs: 15000,
                    maxStaleMs: 6 * 60 * 60 * 1000,
                    shouldCacheResponse: payload =>
                        (directoryProfileMutationVersions.get(key) || 0) === entry.mutationVersion &&
                        directoryProfileRecordMatchesIdentity(payload?.record, identity),
                    onCached: cachedResponse => { void notifyCached(cachedResponse, { fresh: false }); }
                });
                const responseFailed = result?.data?.result && result.data.result !== 'success';
                const responseRecord = responseFailed ? null : result?.data?.record;
                const superseded = (directoryProfileMutationVersions.get(key) || 0) !== entry.mutationVersion;
                if (superseded) {
                    result = { ...result, data: { ...(result.data || {}), record: null }, superseded: true };
                } else if (responseRecord && !directoryProfileRecordMatchesIdentity(responseRecord, identity)) {
                    result = { ...result, data: { ...(result.data || {}), record: null }, identityMismatch: true };
                } else if (responseRecord && responseRecord?.resolution?.status !== 'not_found') {
                    directoryProfileDetailCache[key] = responseRecord;
                }
                if (responseRecord && !result?.identityMismatch && !result?.offlineFallback && !result?.superseded) {
                    showProfileMediaStatus(card,identity,responseRecord.mediaSync);
                    directoryProfileFreshAt.set(key, directoryProfileReadNow());
                    await notifyCached({ record: responseRecord }, { fresh: true });
                }
                directoryProfileReadEvent(requestId, requestStartedAt, 'request-end', cacheStatus,
                    result?.identityMismatch || responseFailed ? 'error' : result?.offlineFallback ? 'offline' : 'success', result);
                if (!result?.superseded) {
                    if (result?.error?.mediaSync === 'review') showProfileMediaStatus(card,identity,'review');
                    directoryProfileReadFailures.delete(key);
                    if (responseFailed || result?.offlineFallback || result?.identityMismatch) {
                        const failure = new Error(String(result?.error?.message || result?.data?.error || 'Care profile refresh failed.'));
                        directoryProfileReadFailures.set(key, { error: failure, expiresAt: directoryProfileReadNow() + DIRECTORY_PROFILE_READ_FAILURE_COOLDOWN_MS });
                        while (directoryProfileReadFailures.size > DIRECTORY_PROFILE_READ_FAILURE_LIMIT) {
                            directoryProfileReadFailures.delete(directoryProfileReadFailures.keys().next().value);
                        }
                    }
                }
                return result;
            } catch (error) {
                if (error?.mediaSync === 'review') showProfileMediaStatus(card,identity,'review');
                const failure = error instanceof Error ? error : new Error(String(error || 'Care profile read failed.'));
                directoryProfileReadFailures.delete(key);
                directoryProfileReadFailures.set(key, { error: failure, expiresAt: directoryProfileReadNow() + DIRECTORY_PROFILE_READ_FAILURE_COOLDOWN_MS });
                while (directoryProfileReadFailures.size > DIRECTORY_PROFILE_READ_FAILURE_LIMIT) {
                    directoryProfileReadFailures.delete(directoryProfileReadFailures.keys().next().value);
                }
                directoryProfileReadEvent(requestId, requestStartedAt, 'request-end', cacheStatus, 'error');
                throw failure;
            } finally {
                if (directoryProfileSharedReads.get(key) === entry) directoryProfileSharedReads.delete(key);
            }
        })();
        entry.promise = promise;
        directoryProfileSharedReads.set(key, entry);
        return promise;
    }

    if (typeof window !== 'undefined') window.WAFFLE_CARE_PROFILE_READS = Object.freeze({ read: readDirectoryCareProfile, matches: directoryCareProfileReadMatches });
    if (typeof window !== 'undefined') window.WAFFLE_CARE_PROFILE_INVALIDATE = card => {
        const identity = getDirectoryProfileReadIdentity(card); if (!identity.valid || !identity.stayKey) return;
        directoryProfileMutationVersions.set(identity.cacheKey, (directoryProfileMutationVersions.get(identity.cacheKey) || 0) + 1);
        directoryProfileFreshAt.delete(identity.cacheKey); delete directoryProfileDetailCache[identity.cacheKey];
    };
    const directoryBelongingsReads = new Map(), directoryBelongingsFreshAt = new Map(), directoryBelongingsVersions = new Map(), directoryBelongingsFailures = new Map();
    const directoryBelongingsFreshConsumers = new Map();
    function directoryBelongingsRecordMatchesIdentity(record, identity) {
        if (!record || String(record.stayKey || '') !== identity.stayKey) return false;
        const proof = record.identity || record.identityResolution?.identity;
        const status = record.identityResolution?.status;
        if (identity.hasStableIds) return ['resolved', 'not_found'].includes(status) && !!proof &&
            String(proof.stayKey || '') === identity.stayKey &&
            (!identity.stayId || String(proof.stayId || '').toLowerCase() === identity.stayId.toLowerCase()) &&
            (!identity.dogId || String(proof.dogId || '').toLowerCase() === identity.dogId.toLowerCase());
        return !!proof && String(proof.stayKey || '') === identity.stayKey && (status === 'resolved' || status === 'not_found');
    }
    async function readDirectoryBelongings(card, options = {}) {
        const identity = getDirectoryProfileReadIdentity(card);
        if (!identity.valid || !identity.stayKey || (directoryProfileIdentityIsAmbiguous(card) && !identity.hasStableIds)) throw new Error('Belongings identity is not safe to read.');
        const key = identity.cacheKey, cacheCandidate = directoryBelongingsDetailCache[key], cached = directoryBelongingsRecordMatchesIdentity(cacheCandidate, identity) ? cacheCandidate : null, offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const existing = directoryBelongingsReads.get(key), versionNow = directoryBelongingsVersions.get(key) || 0;
        if (existing) {
            if (typeof options.onFresh === 'function') {
                let joinedConsumers = directoryBelongingsFreshConsumers.get(key);
                if (!joinedConsumers) directoryBelongingsFreshConsumers.set(key, joinedConsumers = new Set());
                joinedConsumers.add(options.onFresh);
            }
            if (options.force && existing.version !== versionNow) {
                if (typeof options.onFresh === 'function') {
                    existing.followupConsumers ||= new Set(); existing.followupConsumers.add(options.onFresh);
                }
                if (!existing.followup) existing.followup = existing.promise.catch(() => null).then(() => readDirectoryBelongings(card, { force: true, onFresh: response => {
                    for (const consumer of Array.from(existing.followupConsumers || [])) { try { consumer(response); } catch (_) {} }
                } }));
                return existing.followup;
            }
            return existing.promise;
        }
        const fresh = directoryBelongingsFreshAt.has(key) && directoryProfileReadNow() - directoryBelongingsFreshAt.get(key) < DIRECTORY_PROFILE_FRESH_MS;
        const recentFailure = directoryBelongingsFailures.get(key);
        if (cached && !options.force && (offline || fresh || (recentFailure && recentFailure.expiresAt > directoryProfileReadNow()))) return { data: { record: cached }, cacheApplied: true, unchanged: true, cachedOnly: true, offlineFallback: offline, refreshFailed: !!recentFailure };
        if (cached && !options.force && !offline) {
            void readDirectoryBelongings(card, { force: true, onFresh: options.onFresh }).catch(() => null);
            return { data: { record: cached }, cacheApplied: true, unchanged: true, cachedOnly: true, refreshing: true };
        }
        const version = versionNow, consumers = directoryBelongingsFreshConsumers.get(key) || new Set();
        if (typeof options.onFresh === 'function') consumers.add(options.onFresh);
        directoryBelongingsFreshConsumers.set(key, consumers);
        const entry = { version, promise: null, followup: null };
        const fanout = async (record, result, isNetwork) => {
            if (!directoryBelongingsRecordMatchesIdentity(record, identity) || (directoryBelongingsVersions.get(key) || 0) !== version) return;
            directoryBelongingsDetailCache[key] = record;
            directoryBelongingsDetailCache[identity.stayKey] = record;
            if (isNetwork && !result?.offlineFallback) directoryBelongingsFreshAt.set(key, directoryProfileReadNow());
            for (const consumer of Array.from(consumers)) { try { await consumer({ record, result }); } catch (_) { /* Isolate cards. */ } }
        };
        const request = (async () => {
        try {
            const result = await queryAppsScriptSWR({ action: 'get_guest_belongings', stayKey: identity.stayKey }, { cacheKey: 'directory:belongings:' + key, maxAttempts: 2, timeoutMs: 30000, maxStaleMs: 6 * 60 * 60 * 1000, shouldCacheResponse: payload => (directoryBelongingsVersions.get(key) || 0) === version && directoryBelongingsRecordMatchesIdentity(payload?.record, identity), onCached: payload => fanout(payload?.record, { cacheApplied: true }, false) });
            const record = result?.data?.record;
            if (!directoryBelongingsRecordMatchesIdentity(record, identity)) throw new Error('Belongings response identity could not be verified.');
            if ((directoryBelongingsVersions.get(key) || 0) === version) {
                if (result?.offlineFallback) { consumers.clear(); directoryBelongingsFreshConsumers.delete(key); return result; }
                await fanout(record, result, true);
                showProfileMediaStatus(card,identity,record.mediaSync);
                directoryBelongingsFailures.delete(key);
                consumers.clear(); directoryBelongingsFreshConsumers.delete(key);
                return result;
            }
            consumers.clear(); directoryBelongingsFreshConsumers.delete(key);
            return { ...result, data: { ...(result.data || {}), record: null }, superseded: true };
        } catch (error) {
            directoryBelongingsFailures.set(key, { expiresAt: directoryProfileReadNow() + DIRECTORY_PROFILE_READ_FAILURE_COOLDOWN_MS });
            throw error;
        } finally {
            if (directoryBelongingsFreshConsumers.get(key) === consumers) directoryBelongingsFreshConsumers.delete(key);
            consumers.clear();
            if (directoryBelongingsReads.get(key) === entry) directoryBelongingsReads.delete(key);
        }
        })();
        entry.promise = request;
        directoryBelongingsReads.set(key, entry);
        return request;
    }
    if (typeof window !== 'undefined') {
        window.WAFFLE_CARE_BELONGINGS_READS = Object.freeze({ read: readDirectoryBelongings, invalidate: card => {
            const identity = getDirectoryProfileReadIdentity(card); if (!identity.valid || !identity.stayKey) return;
            directoryBelongingsVersions.set(identity.cacheKey, (directoryBelongingsVersions.get(identity.cacheKey) || 0) + 1);
            directoryBelongingsFreshAt.delete(identity.cacheKey); directoryBelongingsFailures.delete(identity.cacheKey); delete directoryBelongingsDetailCache[identity.cacheKey]; delete directoryBelongingsDetailCache[identity.stayKey];
        } });
    }
    function revalidateSelectedDirectoryProfile() {
        if (typeof document === 'undefined' || document.visibilityState === 'hidden' || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
        const stayKey = String(directorySelectedProfileStayKey || '').trim(); if (!stayKey) return;
        const card = document.querySelector('.directory-card.is-profile-active') || (typeof getDirectoryProfileCard === 'function' ? getDirectoryProfileCard(stayKey) : null);
        const details = card?.querySelector?.('[data-directory-detail="profile"]');
        if (!card || !details || details.dataset.detailLoading === 'true') return;
        void loadDirectoryProfileDetail(card, details, { revalidate: true }).catch(() => {});
    }
    if (typeof window !== 'undefined') {
        if (typeof window.addEventListener === 'function') window.addEventListener('focus', revalidateSelectedDirectoryProfile);
        if (typeof window.addEventListener === 'function') window.addEventListener('pageshow', event => { if (event.persisted) revalidateSelectedDirectoryProfile(); });
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', revalidateSelectedDirectoryProfile);
    }
    function directoryProfileIdentityIsAmbiguous(card) {
        const key = String(card?.dataset?.directoryStayKey || card?.dataset?.stayKey || '').trim();
        if (!key) return false;
        const candidates = Array.from(document.querySelectorAll?.('.directory-card[data-directory-stay-key]') || [])
            .filter(other => other !== card && String(other.dataset.directoryStayKey || other.dataset.stayKey || '').trim() === key);
        return candidates.some(other => {
            const stableFields = ['directoryStayId', 'directoryDogId', 'directoryBookingId'];
            if (stableFields.some(field => {
                const a = String(card.dataset[field] || '').trim().toLowerCase();
                const b = String(other.dataset[field] || '').trim().toLowerCase();
                return a && b && a !== b;
            })) return true;
            if (typeof getDirectoryEditorIdentity === 'function' && typeof directoryIdentityConflicts === 'function') {
                return directoryIdentityConflicts(getDirectoryEditorIdentity(card), getDirectoryEditorIdentity(other));
            }
            return false;
        });
    }

    function markDirectoryProfileIdentityConflict(card) {
        const strip = card?.querySelector?.('.directory-care-strip');
        if (!strip) return;
        const message = '<div class="directory-record-error" role="status"><strong>Care record identity needs review</strong><span>Shared name and dates · safety details cannot be assigned to this dog.</span></div>';
        if (strip.innerHTML === message) return;
        strip.classList.remove('has-alerts');
        strip.innerHTML = message;
        if (typeof refreshDirectoryCareSummary === 'function') refreshDirectoryCareSummary();
    }

    async function loadDirectoryProfileDetail(
        card,
        details,
        options = {}
    ) {
        const identity = getDirectoryProfileReadIdentity(card);
        const stayKey = identity.stayKey;

        if (!stayKey) return;

        const showIdentityConflict = () => {
            card.dataset.profileIdentityBlocked = identity.cacheKey;
            card.dataset.profileIdentityBlockedReason = 'conflict';
            if (card.classList?.contains('is-profile-editing') && typeof restoreDirectoryProfileEditDraft === 'function') restoreDirectoryProfileEditDraft(card);
            markDirectoryProfileIdentityConflict(card);
            details.dataset.detailLoading = 'false';
            details.dataset.detailLoaded = 'false';
            const fields = details.querySelector('[data-directory-intake-attributes]');
            if (fields) fields.hidden = true;
            setDirectoryProfileReadStatus(details, 'identity-conflict', 'Shared name and dates · review the care record identity before loading details.');
            if (typeof renderDirectoryCareBrief === 'function') renderDirectoryCareBrief(card);
        };
        const showMissingProfile = () => {
            card.dataset.profileIdentityBlocked = identity.cacheKey;
            card.dataset.profileIdentityBlockedReason = 'missing';
            delete directoryProfileDetailCache[identity.cacheKey];
            const fields = details.querySelector('[data-directory-intake-attributes]');
            if (fields) fields.hidden = false;
            renderDirectoryIntakeAttributes(card, {
                stayKey,
                intakeAttributes: {},
                intakeAttributesSource: ''
            });
            details.dataset.detailLoaded = 'true';
            setDirectoryProfileReadStatus(details, 'not-found', 'No saved care profile exists for this stay.');
            if (typeof renderDirectoryCareBrief === 'function') renderDirectoryCareBrief(card);
        };
        const ambiguous = directoryProfileIdentityIsAmbiguous(card);
        if (!identity.valid || (ambiguous && !identity.hasStableIds)) {
            showIdentityConflict();
            return;
        }
        const cacheKey = identity.cacheKey;
        const candidateProfileCache = directoryProfileDetailCache[cacheKey] || null;
        const profileCache = directoryProfileRecordMatchesIdentity(candidateProfileCache, identity)
            ? candidateProfileCache
            : null;
        const profileFields = details.querySelector('[data-directory-intake-attributes]');
        if (profileFields) profileFields.hidden = false;
        const hasDirtyProfileDraft = () => {
            const state = typeof directoryProfileEditDrafts !== 'undefined' && typeof directoryProfileEditKey === 'function'
                ? directoryProfileEditDrafts.get(directoryProfileEditKey(card)) : null;
            return !!(state && typeof directoryProfileEditIsDirty === 'function' && directoryProfileEditIsDirty(card, state));
        };

        if (
            !options.force && !options.revalidate &&
            profileCache
        ) {
            if (!hasDirtyProfileDraft()) renderDirectoryIntakeAttributes(card, profileCache);

            details.dataset.detailLoaded =
                'true';

            if (!details.dataset.profileReadState || details.dataset.profileReadState === 'identity-conflict') {
                setDirectoryProfileReadStatus(
                    details,
                    'saved',
                    'Saved details shown'
                );
            }

            return;
        }

        if (
            details.dataset.detailLoading ===
            'true' && details.dataset.profileReadIdentity === cacheKey
        ) {
            return;
        }

        details.dataset.detailLoading =
            'true';

        const cachedRecord = profileCache;
        const readToken = `${identity.cacheKey}::${Date.now()}::${Math.random()}`;
        details.dataset.profileReadToken = readToken;
        details.dataset.profileReadIdentity = identity.cacheKey;
        const profileIsCurrent = () => {
            const currentIdentity = getDirectoryProfileReadIdentity(card);
            if (!currentIdentity.valid || currentIdentity.cacheKey !== identity.cacheKey) return false;
            const activeCards = Array.from(document.querySelectorAll?.('.directory-card.is-profile-active') || []);
            if (activeCards.length && !activeCards.includes(card)) return false;
            return card?.isConnected === false ? false :
            ((card?.dataset?.directoryStayKey || card?.dataset?.stayKey) &&
                (card.dataset.directoryStayKey || card.dataset.stayKey) !== stayKey) ? false :
            typeof directorySelectedProfileStayKey === 'undefined' ||
            !directorySelectedProfileStayKey ||
            directorySelectedProfileStayKey === stayKey;
        };
        const readIsCurrent = () => profileIsCurrent() && details.dataset.profileReadToken === readToken;

        if (cachedRecord) {
            if (!hasDirtyProfileDraft()) renderDirectoryIntakeAttributes(card, cachedRecord);
            setDirectoryProfileReadStatus(
                details,
                'refreshing',
                'Saved details shown · refreshing'
            );
        } else {
            setDirectoryProfileReadStatus(
                details,
                'loading',
                'Loading care details…'
            );
        }

        if (!cachedRecord) {
            setDirectoryDetailLoading(
                details,
                'profile'
            );
        }

        const applyRecord =
            record => {
                if (details.dataset.profileReadIdentity === identity.cacheKey && details.dataset.profileReadToken !== readToken) return false;
                if (directoryProfileIdentityIsAmbiguous(card) && !identity.hasStableIds) {
                    if (readIsCurrent()) showIdentityConflict();
                    return;
                }
                if (!directoryProfileRecordMatchesIdentity(record, identity)) {
                    if (readIsCurrent()) {
                        delete directoryProfileDetailCache[cacheKey];
                        showIdentityConflict();
                    }
                    return false;
                }
                if (record?.resolution?.status === 'not_found') {
                    if (readIsCurrent()) showMissingProfile();
                    return false;
                }
                if (readIsCurrent() && card.dataset.profileIdentityBlocked === identity.cacheKey) {
                    delete card.dataset.profileIdentityBlocked;
                    delete card.dataset.profileIdentityBlockedReason;
                }
                directoryProfileDetailCache[cacheKey] = record;

                if (!identity.hasStableIds && record?.resolution?.method === 'legacy-key-unique' && record?.riskFlags) {
                    const previousCareRecord =
                        careRiskRecordsCache[stayKey] ||
                        directorySummaryRecordsCache[stayKey] ||
                        {};

                    careRiskRecordsCache[stayKey] = {
                        ...previousCareRecord,
                        ...record,
                        riskFlags: {
                            ...(previousCareRecord.riskFlags || {}),
                            ...record.riskFlags
                        }
                    };
                }

                if (!readIsCurrent()) return true;

                if (record.dogPhoto?.previewUrl) setDirectoryDogPhoto(stayKey, record, card);

                if (hasDirtyProfileDraft()) {
                    updateDirectoryIntakeMetadata(card, record);
                    details.dataset.detailLoaded = 'true';
                    return true;
                }

                renderDirectoryIntakeAttributes(
                    card,
                    record
                );

                details.dataset.detailLoaded =
                    'true';

                if (['legacy-key-unique', 'stay-id-unique-legacy-key'].includes(record?.resolution?.method)) {
                    reconcileDirectoryDigitalIntakeFromProfile(
                        stayKey,
                        record
                    );
                }
                return true;
            };

        let cachedRendered = false;
        try {

            const onCachedProfile = (cachedResponse, meta = {}) => {
                cachedRendered = applyRecord(cachedResponse.record) === true;
                if (cachedRendered && readIsCurrent()) {
                    const freshNetworkRecord = meta.fresh === true;
                    setDirectoryProfileReadStatus(details, freshNetworkRecord ? 'fresh' : 'refreshing', freshNetworkRecord ? 'Care details updated' : 'Saved details shown · refreshing');
                    options.onCachedReady?.();
                }
            };
            const swr = typeof window !== 'undefined' && window.WAFFLE_CARE_PROFILE_READS?.read
                ? await window.WAFFLE_CARE_PROFILE_READS.read(card, { force: !!options.force, onCached: onCachedProfile, onRefreshError: error => {
                    if (readIsCurrent() && cachedRendered) setDirectoryProfileReadStatus(details, 'error', 'Saved details shown · refresh failed', () => loadDirectoryProfileDetail(card, details, { force: true }), { refreshFailed: true });
                } })
                : await queryAppsScriptSWR(
                    {
                        action: 'get_guest_profile',
                        stayKey,
                        ...(identity.stayId ? { stayId: identity.stayId } : {}),
                        ...(identity.dogId ? { dogId: identity.dogId } : {})
                    },
                    {
                        cacheKey: 'directory:profile:' + cacheKey,
                        maxAttempts: 1,
                        timeoutMs: 15000,
                        maxStaleMs: 6 * 60 * 60 * 1000,
                        onCached: onCachedProfile
                    }
                );
            if (swr.superseded) return;
            if (swr.cachedOnly) {
                if (readIsCurrent()) {
                    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
                    const failed = !!swr.refreshFailed;
                    const refreshing = !!swr.refreshing;
                    setDirectoryProfileReadStatus(details, failed ? 'error' : refreshing ? 'refreshing' : 'saved', offline ? 'Saved details shown · offline' : failed ? 'Saved details shown · refresh failed' : refreshing ? 'Saved details shown · refreshing' : 'Saved details shown', failed ? () => loadDirectoryProfileDetail(card, details, { force: true }) : null, { offline, refreshFailed: failed });
                }
                return;
            }
            if (swr.identityMismatch) {
                if (readIsCurrent()) {
                    delete directoryProfileDetailCache[cacheKey];
                    showIdentityConflict();
                }
                return;
            }

            if (
                !swr.offlineFallback &&
                (!swr.unchanged || !cachedRendered)
            ) {
                const applied = applyRecord(swr.data.record);
                if (applied && readIsCurrent()) {
                    if (swr.data.record?.limitedCare) {
                        setDirectoryProfileReadStatus(details, 'error', 'Booking verified. Care details could not be verified.',
                            () => loadDirectoryProfileDetail(card, details, { force: true }));
                    } else setDirectoryProfileReadStatus(details, 'fresh', 'Care details updated');
                }
            } else if (readIsCurrent() && swr.offlineFallback && typeof navigator !== 'undefined' && navigator.onLine === false) {
                setDirectoryProfileReadStatus(details, 'error', 'Saved details shown · offline refresh unavailable', () => loadDirectoryProfileDetail(card, details, { force: true }), { offline: true, refreshFailed: true });
            } else if (readIsCurrent() && swr.offlineFallback) {
                setDirectoryProfileReadStatus(details, 'error', 'Unable to refresh saved details', () => loadDirectoryProfileDetail(card, details, { force: true }), { refreshFailed: true });
            } else if (readIsCurrent()) {
                setDirectoryProfileReadStatus(details, 'fresh', 'Saved details current');
            }

        } catch (error) {
            console.error(
                'Guest profile lazy load failed:',
                error
            );

            if (!readIsCurrent()) return;
            if (cachedRendered || cachedRecord) {
                setDirectoryProfileReadStatus(
                    details,
                    'error',
                    'Unable to refresh saved details',
                    () => loadDirectoryProfileDetail(
                        card,
                        details,
                        { force: true }
                    ),
                    { refreshFailed: true }
                );
            } else {
                setDirectoryDetailError(
                    details,
                    'profile',
                    error,
                    { includeRetry: false }
                );
                setDirectoryProfileReadStatus(
                    details,
                    'error',
                    'Unable to load care details',
                    () => loadDirectoryProfileDetail(
                        card,
                        details,
                        { force: true }
                    )
                );
            }

        } finally {
            if (details.dataset.profileReadToken === readToken) details.dataset.detailLoading = 'false';
        }
    }


    async function loadDirectoryBelongingsDetail(
        card,
        details,
        options = {}
    ) {
        const stayKey =
            String(
                card?.dataset?.stayKey ||
                card?.dataset?.directoryStayKey ||
                ''
            ).trim();

        if (!stayKey) return;

        if (
            details.dataset.detailLoading ===
            'true'
        ) {
            return;
        }

        details.dataset.detailLoading =
            'true';

        setDirectoryDetailLoading(
            details,
            'belongings'
        );

        const applyRecord =
            record => {
                const previousCareRecord =
                    careRiskRecordsCache[stayKey] ||
                    directorySummaryRecordsCache[stayKey] ||
                    {};
                const mergedCareRecord = {
                    ...previousCareRecord,
                    ...record,
                    riskFlags: {
                        ...(previousCareRecord.riskFlags || {}),
                        ...(record?.riskFlags || {})
                    }
                };

                directoryBelongingsDetailCache[getDirectoryProfileReadIdentity(card).cacheKey] = record;
                directoryBelongingsDetailCache[stayKey] = record;

                belongingsRecordsCache[
                    stayKey
                ] = {
                    ...(
                        belongingsRecordsCache[
                            stayKey
                        ] ||
                        {}
                    ),
                    ...record
                };

                directoryPhotoRecordsCache[
                    stayKey
                ] = {
                    ...(
                        directoryPhotoRecordsCache[
                            stayKey
                        ] ||
                        {}
                    ),
                    ...record
                };

                careRiskRecordsCache[
                    stayKey
                ] = mergedCareRecord;

                setDirectoryDogPhoto(
                    stayKey,
                    record
                );

                setDirectoryCareFlags(
                    stayKey,
                    mergedCareRecord
                );

                renderDirectoryBelongings(
                    card,
                    record
                );

                details.dataset.detailLoaded =
                    'true';
            };

        try {
            const identityKey = getDirectoryProfileReadIdentity(card).cacheKey;
            const swr = await window.WAFFLE_CARE_BELONGINGS_READS.read(card, { force: !!options.force, onFresh: response => {
                if (getDirectoryProfileReadIdentity(card).cacheKey === identityKey && card.isConnected) applyRecord(response.record);
            } });

            if (swr?.superseded) return;
            if (getDirectoryProfileReadIdentity(card).stayKey === stayKey) {
                if (swr.data?.record) applyRecord(swr.data.record);
            }

        } catch (error) {
            console.error(
                'Guest belongings lazy load failed:',
                error
            );

            setDirectoryDetailError(
                details,
                'belongings',
                error
            );

        } finally {
            details.dataset.detailLoading =
                'false';
        }
    }


    async function ensureDirectoryDetailLoaded(
        details,
        options = {}
    ) {
        if (!details) {
            return;
        }

        const card =
            details.closest(
                '.directory-card'
            );

        if (!card) return;

        const type =
            String(
                details.dataset
                    .directoryDetail ||
                ''
            );

        if (type === 'profile') {
            await loadDirectoryProfileDetail(
                card,
                details,
                options
            );
            return;
        }

        if (type === 'belongings') {
            await loadDirectoryBelongingsDetail(
                card,
                details,
                options
            );
        }
    }


    function captureDirectoryProfileUiState() {
        const stayKey = String(directorySelectedProfileStayKey || '').trim();
        if (!stayKey) return null;

        const modal = document.getElementById('guestDetailEditModal');
        const candidates = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(item => String(item.dataset.directoryStayKey || '').trim() === stayKey);
        const card = candidates.length === 1
            ? candidates[0]
            : getDirectoryProfileCard(stayKey) || document.querySelector('.directory-card.is-profile-active');
        const editorStayKey = String(
            activeDirectoryEditContext?.stayKey ||
            activeDirectoryEditContext?.oldStayKey ||
            ''
        ).trim();
        const editor = activeDirectoryEditContext && modal?.classList.contains('open')
            ? {
                stayKey: editorStayKey,
                fieldKey: String(activeDirectoryEditContext.fieldKey || '').trim(),
                draftValue: getGuestDetailEditorValue(),
                originalDogName: activeDirectoryEditContext.originalDogName || '',
                startDate: activeDirectoryEditContext.startDate || '',
                endDate: activeDirectoryEditContext.endDate || '',
                oldStayKey: activeDirectoryEditContext.oldStayKey || stayKey,
                ...(activeDirectoryEditContext.initialValue !== undefined
                    ? { initialValue: activeDirectoryEditContext.initialValue }
                    : {}),
                ...(activeDirectoryEditContext.failed ? { failed: true } : {}),
                ...(activeDirectoryEditContext.conflict ? { conflict: true } : {}),
                ...(activeDirectoryEditContext.saved ? { saved: true } : {}),
                identity: activeDirectoryEditContext.identity ||
                    getDirectoryEditorIdentity(activeDirectoryEditContext.card || card)
            }
            : null;

        if (candidates.length > 1) return { stayKey, ambiguous: true, editor };
        if (!card || String(card.dataset.directoryStayKey || '').trim() !== stayKey) {
            return { stayKey, editor };
        }

        return {
            stayKey,
            mainTab: card.dataset.mainProfileTab || 'profile',
            secondaryTab: card.dataset.profileSubTab || 'overview',
            secondaryTabs: String(card.dataset.profileSubTabs || card.dataset.profileSubTab || '')
                .split(',').map(value => value.trim()).filter(Boolean),
            desktopTab: card.dataset.v11160ActiveTab || '',
            editing: card.dataset.profileEditing === 'true' || card.classList.contains('is-profile-editing'),
            editor
        };
    }


    function getDirectoryEditorIdentity(card) {
        const currentValue = field => {
            const value = String(
                card?.querySelector(`[data-directory-edit-field="${field}"]`)?.dataset?.directoryCurrentValue || ''
            ).trim().toLowerCase();
            return field === 'phone' ? value.replace(/\s+/g, '') : value.replace(/\s+/g, ' ');
        };
        return {
            breed: String(card?.querySelector('.directory-primary-breed')?.textContent || card?.dataset?.v1088Breed || '')
                .trim().replace(/\s+/g, ' ').toLowerCase(),
            ownerName: currentValue('ownerName') || String(card?.dataset?.v1088OwnerName || '').trim().replace(/\s+/g, ' ').toLowerCase(),
            phone: currentValue('phone') || String(card?.dataset?.v1088Phone || '').trim().replace(/\s+/g, '').toLowerCase()
        };
    }


    function directoryIdentityConflicts(expected, actual) {
        return ['breed', 'ownerName', 'phone'].some(field =>
            expected?.[field] && actual?.[field] && expected[field] !== actual[field]
        );
    }


    function directoryCardsForStayKey(stayKey) {
        const key = String(stayKey || '').trim();
        return Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(card => String(card.dataset.directoryStayKey || '').trim() === key);
    }


    function restoreDirectoryGuestDetailDraft(state, card) {
        const editor = state?.editor;
        if (!editor) return;

        const modal = document.getElementById('guestDetailEditModal');
        const saveButton = document.getElementById('saveGuestDetailEdit');
        const status = document.getElementById('guestDetailEditStatus');
        const fieldKey = String(editor.fieldKey || '').trim();
        const stayKey = String(editor.stayKey || '').trim();
        const candidates = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(item => String(item.dataset.directoryStayKey || '').trim() === stayKey);
        const matchingCard = candidates.length === 1 && card === candidates[0]
            ? candidates[0]
            : null;
        const identityConflict = matchingCard && directoryIdentityConflicts(
            editor.identity,
            getDirectoryEditorIdentity(matchingCard)
        );
        const trigger = matchingCard
            ? Array.from(matchingCard.querySelectorAll('[data-directory-edit-field]'))
                .find(item => String(item.dataset.directoryEditField || '').trim() === fieldKey) || null
            : null;
        const config = DIRECTORY_EDIT_FIELD_CONFIG[fieldKey];
        const control = config?.multiline
            ? document.getElementById('guestDetailEditTextarea')
            : document.getElementById('guestDetailEditInput');
        const initialValue = String(
            editor.initialValue ?? trigger?.dataset?.directoryCurrentValue ?? ''
        );
        if (editor.draftValue !== undefined && control) {
            control.value = String(editor.draftValue);
        }
        const isDirty = String(control?.value ?? '') !== initialValue;
        const blocked = !matchingCard || !trigger || identityConflict || !!editor.conflict;

        activeDirectoryEditContext = {
            ...editor,
            card: matchingCard,
            trigger,
            initialValue,
            conflict: !!editor.conflict || !!identityConflict,
            unmatched: !matchingCard || !trigger || identityConflict
        };

        if (modal) {
            modal.classList.add('open');
            modal.setAttribute('aria-hidden', 'false');
        }

        if (saveButton) saveButton.disabled = blocked || !isDirty || !!editor.saved;
        if (status && blocked) {
            status.textContent = identityConflict
                ? 'This stay has different owner, contact, or breed details. Discard this draft before editing another stay.'
                : 'This stay changed or is no longer available. Discard this draft before editing another stay.';
            status.className = 'guest-detail-edit-status is-error';
        } else if (status && editor.failed) {
            status.textContent = 'Save failed. Your draft is still here. Try saving again or discard it.';
            status.className = 'guest-detail-edit-status is-error';
        } else if (status && editor.saved) {
            status.textContent = 'Your change is saved to the shared booking record.';
            status.className = 'guest-detail-edit-status is-success';
        } else if (status) {
            status.textContent = isDirty ? 'Unsaved changes.' : 'No unsaved changes.';
            status.className = isDirty
                ? 'guest-detail-edit-status is-unsaved'
                : 'guest-detail-edit-status is-clean';
        }
    }


    function applyGuestDirectoryResponse(
        response,
        options = {}
    ) {
        const preservedUiState = captureDirectoryProfileUiState();
        const bookings =
            response.bookings ||
            [];

        const nextSignature =
            getDirectoryBookingSignature(
                bookings
            );

        const existingCards =
            document.querySelector(
                '.directory-card[data-directory-stay-key]'
            );

        const shouldRebuildCards =
            !existingCards ||
            !directoryBookingStateSignature ||
            directoryBookingStateSignature !==
                nextSignature;

        if (preservedUiState) preservedUiState.rebuiltCards = shouldRebuildCards;

        directorySummaryRecordsCache = {};
        directoryPhotoRecordsCache = {};
        careRiskRecordsCache = {};
        directoryIntakeStatusCache = {};
        directoryIntakeReads.clear();
        directoryIntakeStatusFreshness.clear();
        directoryLegacyIntakeCache = {};

        if (options.force) {
            directoryProfileDetailCache = {};
            directoryBelongingsDetailCache = {};
            belongingsRecordsCache = {};
        }

        (response.summaries || [])
            .forEach(summary => {
                if (!summary.stayKey) return;

                directorySummaryRecordsCache[
                    summary.stayKey
                ] = summary;

                directoryPhotoRecordsCache[
                    summary.stayKey
                ] = summary;

                careRiskRecordsCache[
                    summary.stayKey
                ] = summary;
            });

        (response.digitalIntakes || []).forEach(record => {
            const slot = directoryIntakeSlot(record);
            if (slot) directoryIntakeStatusCache[slot] = record;
        });

        (response.legacyIntakes || [])
            .forEach(group => {
                if (group.stayKey) {
                    directoryLegacyIntakeCache[
                        group.stayKey
                    ] = group;
                }
            });

        const intakeFetchedAt = Date.now();

        directoryLegacyIntakeCacheLastFetch =
            Date.now();

        directoryConsolidatedLastFetch =
            Date.now();

        if (shouldRebuildCards) {
            const csv =
                guestDirectoryBookingsToCsv(
                    bookings
                );

            parseCSVToEvents(csv, { preserveDirectoryProfileState: false });

            directoryBookingStateSignature =
                nextSignature;
        }

        Object.entries(
            directorySummaryRecordsCache
        ).forEach(
            ([stayKey, summary]) => {
                setDirectoryDogPhoto(
                    stayKey,
                    summary
                );

                setDirectoryCareFlags(
                    stayKey,
                    summary
                );

                renderDirectoryLazySummary(
                    stayKey,
                    summary
                );

                reconcileDirectoryDigitalIntakeFromProfile(
                    stayKey,
                    summary
                );
            }
        );

        document.querySelectorAll('.directory-card[data-directory-stay-key]')
            .forEach(card => {
                const key = String(card.dataset.directoryStayKey || '').trim();
                if (!key) return;
                if (!Object.prototype.hasOwnProperty.call(directorySummaryRecordsCache, key)) setDirectoryCareFlags(key, null);
                const intakeSlot = directoryIntakeSlot(card);
                if (!Object.prototype.hasOwnProperty.call(directoryIntakeStatusCache, intakeSlot)) directoryIntakeStatusCache[intakeSlot] = null;
                directoryIntakeStatusFreshness.set(intakeSlot, { identity: getDirectoryProfileReadIdentity(card).cacheKey, fetchedAt: intakeFetchedAt });
                setDirectoryIntakeStatus(key, directoryIntakeStatusCache[intakeSlot], card);
                if (!Object.prototype.hasOwnProperty.call(directoryLegacyIntakeCache, key)) directoryLegacyIntakeCache[key] = null;
            });

        Object.entries(
            directoryLegacyIntakeCache
        ).forEach(
            ([stayKey, group]) => {
                setDirectoryLegacyIntakeStatus(
                    stayKey,
                    group
                );
            }
        );

        const dashboard = document.querySelector('.directory-dashboard-fused');
        if (dashboard) {
            dashboard.dataset.directoryRosterLoadState = options.fromCache ? 'cached' : 'success';
            dashboard.dataset.guestRosterSource = options.fromCache ? 'cached' : response.source === 'postgres' ? 'postgres' : 'sheets';
        }
        window.WAFFLE_V11199_FUTURE_DATA_BRIDGE?.setRosterArrivals(response, options.fromCache);
        refreshDirectoryCareSummary();
        filterGuestDirectoryCards();
        restoreSelectedDirectoryProfile({ state: preservedUiState });
        window.WAFFLE_CARE_STARTUP?.ready();
    }


    async function loadGuestDirectoryConsolidated(
        options = {}
    ) {
        if (WAFFLE_PAGE !== 'directory') {
            return;
        }

        if (
            directoryConsolidatedLoadInProgress
        ) {
            return;
        }

        if (
            !options.force &&
            directoryConsolidatedLastFetch &&
            Date.now() -
                directoryConsolidatedLastFetch <
                15000
        ) {
            return;
        }

        directoryConsolidatedLoadInProgress =
            true;
        const rosterDashboard = document.querySelector('.directory-dashboard-fused');
        const hadRoster = ['success', 'cached', 'cached-failure', 'cached-offline']
            .includes(rosterDashboard?.dataset.directoryRosterLoadState);
        if (rosterDashboard && !hadRoster) rosterDashboard.dataset.directoryRosterLoadState = 'loading';

        const button = options.button || document.getElementById('refreshGuestDirectoryBtn');
        const grid = document.getElementById('directory-grid');
        const feedback = document.querySelector('[data-guest-refresh-feedback]');
        if (button) {
            button.disabled = true;
            button.setAttribute('aria-busy', 'true');
        }

        if (
            grid &&
            !hadRoster &&
            !options.quiet &&
            !grid.querySelector(
                '.directory-card'
            )
        ) {
            grid.innerHTML =
                v101SkeletonHtml(
                    'directory',
                    6
                );
        }

        let cachedRendered = false;
        try {
            const swr =
                await queryAppsScriptSWR(
                    {
                        action:
                            'get_guest_directory'
                    },
                    {
                        cacheKey:
                            'directory:summary',
                        read: readGuestRosterWithFallback,
                        background: options.quiet === true && !options.force,
                        maxAttempts: 2,
                        timeoutMs: 45000,
                        maxStaleMs:
                            6 * 60 * 60 * 1000,
                        shouldCacheResponse: data => getDirectoryRosterResponseState({ data }) === 'success',
                        onCached: hadRoster ? undefined : cachedResponse => {
                            applyGuestDirectoryResponse(cachedResponse, {
                                ...options,
                                quiet: false,
                                force: false,
                                fromCache: true
                            });
                            cachedRendered = true;
                        }
                    }
                );

            const rosterState = getDirectoryRosterResponseState(swr);
            if (rosterState === 'failure') throw new Error('Guest list response was unavailable or incomplete.');
            // A failed background read may return an older stored copy.
            // Keep the roster already on screen in that case.
            if (!(swr.unchanged && cachedRendered) && (!hadRoster || rosterState === 'success')) {
                applyGuestDirectoryResponse(
                    swr.data,
                    {
                        ...options,
                        quiet:
                            cachedRendered || hadRoster
                                ? true
                                : options.quiet,
                        force:
                            options.force &&
                            !cachedRendered
                    }
                );
            }

            if (rosterDashboard) {
                rosterDashboard.dataset.directoryRosterLoadState = rosterState;
                rosterDashboard.dataset.guestRosterSource = rosterState === 'success'
                    ? (swr.data?.source === 'postgres' ? 'postgres' : 'sheets') : 'cached';
            }
            if (typeof showBookingReadSource === 'function') showBookingReadSource('Guests',rosterState === 'success' ? swr.data.source : 'cached');
            if (rosterState === 'success') void hydrateMissingDirectoryPortraits(options.force);
            if (feedback) feedback.textContent = rosterState === 'success' || rosterState === 'cached' ? ''
                : navigator.onLine ? 'Refresh failed. Showing saved guests.' : 'Offline. Showing saved guests.';
            updateDirectoryEmptyState();

        } catch (error) {
            const keepRoster = hadRoster || cachedRendered;
            if (typeof showBookingReadSource === 'function') showBookingReadSource('Guests',keepRoster ? 'cached' : 'unavailable');
            if (feedback) feedback.textContent = keepRoster
                ? (navigator.onLine ? 'Refresh failed. Showing saved guests.' : 'Offline. Showing saved guests.') : '';
            if (rosterDashboard) rosterDashboard.dataset.directoryRosterLoadState = keepRoster ? 'cached-failure' : 'failure';
            updateDirectoryEmptyState();
            console.error(
                'Guest Directory load failed:',
                error
            );

            if (
                grid &&
                !keepRoster &&
                !grid.querySelector(
                    '.directory-card'
                )
            ) {
                grid.innerHTML =
                    `<div class="directory-page-loading">⚠️ Guest Directory could not be loaded.<br>${escapeDashboardHtml(error.message || String(error))}</div>`;
            }

            throw error;

        } finally {
            directoryConsolidatedLoadInProgress =
                false;
            window.WAFFLE_CARE_STARTUP?.settled();

            if (button) {
                button.disabled = false;
                button.removeAttribute('aria-busy');
            }
        }
    }



    function getDirectoryProfileCard(stayKey, stayId = '', dogId = '', requireUnique = false) {
        let candidates = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(card => String(card.dataset.directoryStayKey || '') === String(stayKey || ''));
        if (stayId) candidates = candidates.filter(card => String(card.dataset.directoryStayId || '').toLowerCase() === String(stayId).toLowerCase());
        if (dogId) candidates = candidates.filter(card => String(card.dataset.directoryDogId || '').toLowerCase() === String(dogId).toLowerCase());
        if (!stayId && !dogId && !requireUnique) return candidates[0] || null;
        return candidates.length === 1 ? candidates[0] : null;
    }


    function getDirectoryWindowScrollTop() {
        return Math.max(
            0,
            Number(
                window.pageYOffset ??
                document.documentElement?.scrollTop ??
                document.body?.scrollTop ??
                0
            ) || 0
        );
    }


    function captureDirectoryProfileNavigationOrigin(card) {
        if (directoryProfileNavigationOrigin) return;

        const opener = card?.querySelector('[data-open-directory-profile]') ||
            (card?.matches?.('[data-open-directory-profile]') ? card : null);
        const search = document.getElementById('guestDirectorySearch');
        const openerViewportTop = Number(opener?.getBoundingClientRect?.().top);

        directoryProfileNavigationOrigin = {
            stayKey: String(card?.dataset?.directoryStayKey || '').trim(),
            scrollTop: getDirectoryWindowScrollTop(),
            searchValue: search?.value || '',
            openerStayKey: String(card?.dataset?.directoryStayKey || '').trim(),
            openerIdentity: Object.fromEntries([
                'directoryStayId', 'directoryDogId', 'directoryDogNumber',
                'directorySourceRow', 'v1088OwnerName', 'directoryDogName',
                'directoryStartDate', 'directoryEndDate'
            ].map(key => [key, String(card?.dataset?.[key] || '').trim()])),
            openerViewportTop: Number.isFinite(openerViewportTop) ? openerViewportTop : null,
            opener
        };
    }

    function moveDirectoryRosterBadgesIntoProfileHeader(card) {
        const button = card?.querySelector('.directory-guest-tile-open');
        const header = card?.querySelector('.directory-card-header');
        if (!button || !header) return;
        const nameLine = header.querySelector('.directory-profile-name-line') || header;
        let host = header.querySelector('[data-directory-profile-roster-badges]');
        if (!host) {
            host = document.createElement('div');
            host.className = 'directory-profile-roster-badges';
            host.dataset.directoryProfileRosterBadges = '';
            host.setAttribute('role', 'group');
            host.setAttribute('aria-label', 'Booking source and care warnings');
            nameLine.appendChild(host);
        }
        button.querySelectorAll('.v1117-care-source-badge, [data-v1118-status-chip], [data-v1118-care-signals]').forEach(badge => {
            if (badge.parentElement === host) return;
            badge.__directoryRosterBadgeNextSibling = badge.nextSibling;
            host.appendChild(badge);
        });
    }

    function restoreDirectoryRosterBadgesToList(card) {
        const button = card?.querySelector('.directory-guest-tile-open');
        const host = card?.querySelector('[data-directory-profile-roster-badges]');
        if (!button || !host) return;
        Array.from(host.children).reverse().forEach(badge => {
            const next = badge.__directoryRosterBadgeNextSibling;
            const nameLine = badge.matches('[data-v1118-care-signals], [data-v1118-status-chip].is-at-home') && button.querySelector('.directory-roster-name-line');
            if (nameLine) nameLine.appendChild(badge);
            else if (next?.parentNode === button) button.insertBefore(badge, next);
            else button.appendChild(badge);
            delete badge.__directoryRosterBadgeNextSibling;
        });
        host.remove();
    }


    function restoreDirectoryProfileNavigationOrigin(options = {}) {
        const origin = directoryProfileNavigationOrigin;
        if (!origin) return false;

        directoryProfileNavigationOrigin = null;

        const search = document.getElementById('guestDirectorySearch');
        if (search && search.value !== origin.searchValue) {
            search.value = origin.searchValue;
            filterGuestDirectoryCards();
        }

        const restoreLayout = (onlyIfFocusLost = false) => {
            const activeElement = document.activeElement;
            if (
                onlyIfFocusLost &&
                activeElement &&
                activeElement !== document.body &&
                activeElement !== document.documentElement &&
                activeElement.isConnected
            ) {
                return;
            }

            const stayKey = origin.openerStayKey;
            const isVisibleCard = item => {
                if (!item || item.hidden) return false;
                if (typeof item.getClientRects === 'function' && item.getClientRects().length === 0) {
                    return false;
                }
                return typeof window.getComputedStyle !== 'function' || (
                    window.getComputedStyle(item).display !== 'none' &&
                    window.getComputedStyle(item).visibility !== 'hidden'
                );
            };
            const capturedOpener = origin.opener;
            const cardMatchesOrigin = card => {
                if (!card || String(card.dataset.directoryStayKey || '').trim() !== stayKey) return false;
                const identity = origin.openerIdentity || {};
                if (identity.directoryStayId) return card.dataset.directoryStayId === identity.directoryStayId;
                if (identity.directoryDogId) {
                    return card.dataset.directoryDogId === identity.directoryDogId &&
                        String(card.dataset.directoryStartDate || '') === identity.directoryStartDate &&
                        String(card.dataset.directoryEndDate || '') === identity.directoryEndDate;
                }
                return ['directoryDogNumber', 'v1088OwnerName', 'directoryDogName',
                    'directoryStartDate', 'directoryEndDate'].every(key =>
                    !identity[key] || String(card.dataset[key] || '').trim() === identity[key]
                );
            };
            const opener = (
                capturedOpener?.isConnected &&
                isVisibleCard(capturedOpener.closest('.directory-card')) &&
                cardMatchesOrigin(capturedOpener.closest('.directory-card'))
                    ? capturedOpener
                    : null
            ) || (() => {
                const identity = origin.openerIdentity || {};
                const candidates = Array.from(
                    document.querySelectorAll('.directory-card[data-directory-stay-key]')
                ).filter(isVisibleCard);
                const unique = items => items.length === 1 ? items[0] : null;
                const stayId = identity.directoryStayId;
                const dogId = identity.directoryDogId;
                let match = stayId
                    ? unique(candidates.filter(item => item.dataset.directoryStayId === stayId))
                    : null;
                if (!stayId && dogId) {
                    match = unique(candidates.filter(item =>
                        item.dataset.directoryDogId === dogId &&
                        String(item.dataset.directoryStartDate || '') === identity.directoryStartDate &&
                        String(item.dataset.directoryEndDate || '') === identity.directoryEndDate
                    ));
                }
                if (!stayId && !dogId) {
                    const legacyCandidates = candidates.filter(item =>
                        String(item.dataset.directoryStayKey || '').trim() === stayKey
                    );
                    const fields = [
                        'directoryDogNumber', 'v1088OwnerName', 'directoryDogName',
                        'directoryStartDate', 'directoryEndDate'
                    ].filter(key => identity[key]);
                    match = unique(legacyCandidates.filter(item =>
                        fields.every(key => String(item.dataset[key] || '').trim() === identity[key])
                    ));
                }
                return match?.querySelector('[data-open-directory-profile]') || null;
            })();
            const fallback = opener ||
                document.getElementById('guestDirectorySearch') ||
                document.querySelector('[data-v1082-stay-tab]') ||
                document.getElementById('directory-grid');

            const maxScroll = Math.max(
                0,
                (Number(document.documentElement?.scrollHeight) || 0) -
                    (Number(window.innerHeight) || 0)
            );
            const requested = Math.max(0, Number(origin.scrollTop) || 0);
            const currentScroll = getDirectoryWindowScrollTop();
            const openerTop = Number(opener?.getBoundingClientRect?.().top);
            const originalOpenerTop = Number(origin.openerViewportTop);
            const hasAnchor = opener && origin.openerViewportTop !== null &&
                Number.isFinite(openerTop) && Number.isFinite(originalOpenerTop);
            const targetScroll = Math.max(0, Math.min(
                hasAnchor ? currentScroll + openerTop - originalOpenerTop : requested,
                maxScroll
            ));

            try {
                window.scrollTo({ top: targetScroll, left: 0, behavior: 'auto' });
            } catch (_) {
                try { window.scrollTo(0, targetScroll); } catch (_) {}
            }

            if (fallback && typeof fallback.focus === 'function') {
                try { fallback.focus({ preventScroll: true }); }
                catch (_) { try { fallback.focus(); } catch (_) {} }
            }
        };

        /* Most cards rebuild synchronously, while desktop compatibility
         * renderers can replace the visible card shortly afterwards. Repeat
         * the same idempotent restore twice within a bounded window so focus
         * lands on the final opener without a global observer or poll loop. */
        if (typeof window.requestAnimationFrame === 'function') {
            window.requestAnimationFrame(() => window.requestAnimationFrame(restoreLayout));
        } else {
            window.setTimeout(restoreLayout, 0);
        }
        window.setTimeout(() => restoreLayout(true), 160);
        window.setTimeout(() => restoreLayout(true), 640);
        return true;
    }



    function switchDirectoryProfileMainTab(card, tabName) {
        if (!card) return;

        tabName =
            tabName === 'belongings'
                ? 'belongings'
                : 'profile';

        card.dataset.mainProfileTab =
            tabName;

        card
            .querySelectorAll(
                '[data-directory-main-tab]'
            )
            .forEach(button => {
                const active =
                    button.dataset.directoryMainTab ===
                    tabName;

                button.classList.toggle(
                    'is-active',
                    active
                );

                button.setAttribute(
                    'aria-selected',
                    active ? 'true' : 'false'
                );
            });

        card
            .querySelectorAll(
                '[data-directory-main-panel]'
            )
            .forEach(panel => {
                const active =
                    panel.dataset.directoryMainPanel ===
                    tabName;

                panel.classList.toggle(
                    'is-active',
                    active
                );

                panel.hidden =
                    !active;
            });

        if (tabName === 'belongings') {
            const details =
                card.querySelector(
                    '[data-directory-detail="belongings"]'
                );

            if (details) {
                loadDirectoryBelongingsDetail(
                    card,
                    details
                ).catch(error =>
                    console.error(error)
                );
            }
        }
    }


    const directoryCareSectionChoices = new Map();

    function directoryCareSectionIdentity(card) {
        const stayId = String(card?.dataset.directoryStayId || '').trim().toLowerCase();
        const dogId = String(card?.dataset.directoryDogId || '').trim().toLowerCase();
        const stayKey = String(card?.dataset.directoryStayKey || card?.dataset.stayKey || '').trim();
        const complete = stayId && dogId && stayKey;
        const key = JSON.stringify([stayId, dogId, stayKey]);
        const unique = complete && Array.from(document.querySelectorAll('.directory-card'))
            .filter(candidate =>
                String(candidate.dataset.directoryStayId || '').trim().toLowerCase() === stayId &&
                String(candidate.dataset.directoryDogId || '').trim().toLowerCase() === dogId &&
                String(candidate.dataset.directoryStayKey || candidate.dataset.stayKey || '').trim() === stayKey
            ).length === 1;
        return { key, shareable: !!unique };
    }

    function switchDirectoryProfileSubTab(card, tabName, toggleCurrent = false) {
        if (!card) return;
        const valid = DIRECTORY_PROFILE_SECONDARY_TABS.some(tab => tab.key === tabName);
        tabName = valid ? tabName : '';
        const allowed = new Set(DIRECTORY_PROFILE_SECONDARY_TABS.map(tab => tab.key));
        const identity = directoryCareSectionIdentity(card);
        if (card.dataset.profileCareSectionsIdentity !== identity.key) {
            card.dataset.profileSubTabs = '';
            card.dataset.profileSubTab = '';
            const saved = identity.shareable ? directoryCareSectionChoices.get(identity.key) : null;
            card.dataset.profileSubTabs = saved?.join(',') || '';
            card.dataset.profileCareSectionsInitialized = saved ? 'true' : 'false';
            card.dataset.profileCareSectionsIdentity = identity.key;
        }
        const initialized = card.dataset.profileCareSectionsInitialized === 'true';
        const expanded = new Set(String(initialized ? card.dataset.profileSubTabs : (card.dataset.profileSubTabs || card.dataset.profileSubTab || '')).split(',').map(value => value.trim()).filter(value => allowed.has(value)));
        if (toggleCurrent && tabName) {
            if (expanded.has(tabName)) expanded.delete(tabName);
            else expanded.add(tabName);
        } else if (tabName && !initialized) expanded.add(tabName);
        card.dataset.profileCareSectionsInitialized = 'true';
        card.dataset.profileSubTabs = Array.from(expanded).join(',');
        if (identity.shareable) {
            directoryCareSectionChoices.delete(identity.key);
            directoryCareSectionChoices.set(identity.key, Array.from(expanded));
            while (directoryCareSectionChoices.size > 50) directoryCareSectionChoices.delete(directoryCareSectionChoices.keys().next().value);
        }
        if (tabName && expanded.has(tabName)) card.dataset.profileSubTab = tabName;
        else if (!expanded.has(card.dataset.profileSubTab)) {
            const remaining = Array.from(expanded);
            card.dataset.profileSubTab = remaining[remaining.length - 1] || '';
        }
        card.querySelectorAll('[data-profile-subtab]').forEach(button => {
            const isExpanded = expanded.has(button.dataset.profileSubtab);
            const ariaExpanded = isExpanded ? 'true' : 'false';
            if (button.getAttribute('aria-expanded') !== ariaExpanded) button.setAttribute('aria-expanded', ariaExpanded);
            button.classList.toggle('is-expanded', isExpanded);
        });
        card.querySelectorAll('[data-profile-subpanel]').forEach(panel => {
            const isExpanded = expanded.has(panel.dataset.profileSubpanel);
            if (!isExpanded && !panel.hidden && panel.contains(document.activeElement)) {
                const toggle = card.querySelector(`[data-profile-subtab="${panel.dataset.profileSubpanel}"]`);
                if (toggle) {
                    try {
                        toggle.focus({ preventScroll: true });
                    } catch (_) {
                        toggle.focus();
                    }
                }
            }
            if (panel.hidden !== !isExpanded) panel.hidden = !isExpanded;
            panel.closest('[data-care-category]')?.classList.toggle('is-expanded', isExpanded);
        });
    }
    function directoryProfileDraftNotice(card) {
        const state = card && typeof directoryProfileEditDrafts !== 'undefined'
            ? directoryProfileEditDrafts.get(directoryProfileEditKey(card))
            : null;
        if (!directoryProfileEditIsDirty(card, state)) return '';

        const categories = Array.from(card.querySelectorAll('[data-care-change-category-count]:not([hidden])'))
            .map(badge => DIRECTORY_PROFILE_SECONDARY_TABS.find(tab => tab.key === badge.dataset.careChangeCategoryCount)?.label)
            .filter(Boolean);
        const guest = String(card.dataset.directoryDogName || card.dataset.dogName || 'This guest').trim();
        const unfinished = categories.length ? categories.join(', ') : 'care profile';
        return `${guest} has unsaved changes in ${unfinished}. Your draft is kept; reopen the profile to continue editing.`;
    }

    async function openDirectoryGuestProfile(
        card,
        options = {}
    ) {
        if (!card) return;

        if (typeof v1082MountPastProfile === 'function') v1082MountPastProfile(card);

        const profileLoadToken = String(Date.now()) + Math.random().toString(36).slice(2);
        const profileDashboard = card.closest('.directory-dashboard-fused') || document.querySelector('.directory-dashboard-fused');
        const initialStayKey = String(card.dataset.directoryStayKey || card.dataset.stayKey || '').trim();
        const initialIdentity = getDirectoryProfileReadIdentity(card);
        const initialCachedProfile = initialIdentity.valid
            ? directoryProfileDetailCache[initialIdentity.cacheKey]
            : null;
        const profileDetailsBeforeLoad = card.querySelector('[data-directory-detail="profile"]');
        const profileWasReady = !!initialCachedProfile || (
            profileDetailsBeforeLoad?.dataset.detailLoaded === 'true' &&
            !['loading', 'refreshing'].includes(profileDetailsBeforeLoad.dataset.profileReadState)
        );
        const shouldShowProfileLoader = !profileWasReady;
        let profileLoadingScreen = null;
        if (profileDashboard) {
            let screen = profileDashboard.querySelector('[data-care-profile-loading-screen]');
            if (shouldShowProfileLoader && !screen) {
                screen = document.createElement('section');
                screen.className = 'care-profile-loading-screen';
                screen.dataset.careProfileLoadingScreen = '';
                screen.setAttribute('role', 'status');
                screen.setAttribute('aria-live', 'polite');
                const content = document.querySelector('#palzLoadingScreen .palz-loading-content')?.cloneNode(true);
                const subtitle = content?.querySelector('.palz-loading-label') || document.createElement('p');
                subtitle.dataset.careProfileLoadingTitle = '';
                const portrait = document.createElement('span');
                portrait.className = 'wh-home-portrait care-profile-loading-portrait';
                portrait.setAttribute('aria-hidden', 'true');
                if (content) subtitle.before(portrait);
                else screen.appendChild(portrait);
                if (content) screen.appendChild(content);
                else screen.appendChild(subtitle);
                const backBar = profileDashboard.querySelector('#directoryProfileBackBar');
                if (backBar) backBar.insertAdjacentElement('afterend', screen);
                else profileDashboard.prepend(screen);
            }
            profileLoadingScreen = screen;
            if (shouldShowProfileLoader) {
                window.dispatchEvent(new Event('waffle:care-profile-loading'));
                const name = String(card.dataset.directoryDogName || card.dataset.dogName || 'pet').trim();
                const title = screen?.querySelector('[data-care-profile-loading-title]');
                if (title) title.textContent = `Loading ${name}’s Care Profile…`;
                const portrait = screen?.querySelector('.care-profile-loading-portrait');
                if (portrait) {
                    portrait.replaceChildren();
                    portrait.dataset.petSpecies = card.dataset.petSpecies === 'cat' ? 'cat' : 'dog';
                    const tilePhoto = card.querySelector('[data-directory-tile-photo] img');
                    const profilePhoto = card.querySelector('[data-directory-photo] .directory-photo-media img');
                    const url = v10HomeThumbnailUrl(tilePhoto?.currentSrc || tilePhoto?.src || profilePhoto?.src || '');
                    if (url) {
                        const image = document.createElement('img');
                        image.alt = '';
                        image.decoding = 'async';
                        image.addEventListener('error', () => image.remove(), { once: true });
                        image.src = url;
                        portrait.appendChild(image);
                    }
                }
            }
            profileDashboard.dataset.careProfileLoading = shouldShowProfileLoader ? 'true' : 'false';
            profileDashboard.dataset.careProfileLoadToken = profileLoadToken;
        }

        const activeProfile = document.querySelector('.directory-card.is-profile-active');
        if (activeProfile && activeProfile !== card && !options.preserveState) {
            const draftNotice = directoryProfileDraftNotice(activeProfile);
            if (draftNotice) window.WAFFLE_V1118?.showToast?.('Draft kept', draftNotice, { kind: 'info', duration: 5000 });
        }

        const stayKey =
            String(
                card.dataset
                    .directoryStayKey ||
                ''
            ).trim();

        if (!stayKey) {
            if (profileDashboard?.dataset.careProfileLoadToken === profileLoadToken) profileDashboard.dataset.careProfileLoading = 'false';
            return;
        }

        if (typeof captureDirectoryProfileNavigationOrigin === 'function') {
            captureDirectoryProfileNavigationOrigin(card);
        }

        directorySelectedProfileStayKey =
            stayKey;

        const dashboard =
            document.querySelector(
                '.directory-dashboard-fused'
            );

        const backBar =
            document.getElementById(
                'directoryProfileBackBar'
            );

        const breadcrumb =
            document.getElementById(
                'directoryProfileBreadcrumbName'
            );

        const dogName =
            String(
                card.dataset
                    .directoryDogName ||
                card.dataset
                    .dogName ||
                'Guest'
            );

        const wasActive = card.classList.contains('is-profile-active');
        const wasVisited = card.dataset.profileVisited === 'true';

        document
            .querySelectorAll(
                '.directory-card.is-profile-active'
            )
            .forEach(otherCard => {
                if (otherCard !== card) {
                    closeDirectoryProfileEditDialog(otherCard);
                    restoreDirectoryRosterBadgesToList(otherCard);
                    otherCard.classList.remove(
                        'is-profile-active'
                    );
                    window.WAFFLE_CARE_SITTER_SUMMARY?.syncCard?.(otherCard);
                }
            });

        card.classList.add(
            'is-profile-active'
        );
        moveDirectoryRosterBadgesIntoProfileHeader(card);
        window.WAFFLE_V1118?.decorateCareCard?.(card);
        card.dataset.profileVisited = 'true';

        dashboard?.classList.add(
            'is-profile-mode'
        );

        if (backBar) {
            backBar.hidden = false;
        }

        if (breadcrumb) {
            breadcrumb.textContent =
                dogName;
        }

        const preserved = options.preserveState &&
            options.preserveState.stayKey === stayKey
            ? options.preserveState
            : null;
        const reopening = wasActive || wasVisited;

        /* V8.4.1 opens new profiles into Profile; an existing profile keeps
         * its own tab/edit state when harmlessly reopened or restored. */
        setDirectoryProfileEditMode(
            card,
            preserved ? preserved.editing : reopening
                ? card.dataset.profileEditing === 'true'
                : false
        );

        switchDirectoryProfileMainTab(
            card,
            preserved?.mainTab || (reopening ? card.dataset.mainProfileTab : '') || 'profile'
        );

        if (preserved?.secondaryTabs?.length) {
            card.dataset.profileSubTabs = preserved.secondaryTabs.join(',');
        }
        switchDirectoryProfileSubTab(
            card,
            preserved?.secondaryTab || card.dataset.profileSubTab || 'overview'
        );

        if (typeof renderDirectoryCareBrief === 'function') {
            renderDirectoryCareBrief(card);
        }

        if (preserved?.desktopTab) {
            card.dataset.v11160ActiveTab = preserved.desktopTab;
            if (preserved.rebuiltCards) card.dataset.v11160RestoreLoad = 'true';
        }

        const scrollProfileIntoView = () => {
            if (options.preserveScroll) return;
            const prefersReducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            const isCompactViewport = Number(window.innerWidth || 0) <= 768;
            profileDashboard?.scrollIntoView({
                behavior: options.instant || prefersReducedMotion || isCompactViewport ? 'auto' : 'smooth',
                block: 'start'
            });
        };
        scrollProfileIntoView();
        const isCurrentProfile = () => card.isConnected && card.classList.contains('is-profile-active') &&
            document.querySelector('.directory-card.is-profile-active') === card && directorySelectedProfileStayKey === stayKey;

        const profileSection =
            card.querySelector(
                '[data-directory-detail="profile"]'
            );

        const clearProfileLoader = () => {
            if (profileDashboard?.dataset.careProfileLoadToken !== profileLoadToken) return;
            profileDashboard.dataset.careProfileLoading = 'false';
            const title = profileLoadingScreen?.querySelector('[data-care-profile-loading-title]');
            if (title) title.textContent = '';
        };

        // The Records tab owns its intake loading state. The profile can open
        // as soon as its own details settle.
        void hydrateDirectoryIntakeStatuses({ card, force: options.force === true })
            .catch(error => console.error(error));
        if (card.dataset.v1082PastStay === 'true' && profileSection) {
            void hydrateDirectoryLegacyIntakes({ stayKeys: [stayKey], expectedIdentity: getDirectoryProfileEditIdentity(card) })
                .catch(error => console.error(error));
        }
        let profileLoad = null;
        if (profileSection) {
            profileLoad = loadDirectoryProfileDetail(
                card,
                profileSection,
                {
                    force: options.force === true,
                    onCachedReady: () => {
                        if (isCurrentProfile()) clearProfileLoader();
                    }
                }
            ).catch(error =>
                console.error(error)
            );
        }

        try {
            await profileLoad;
        } finally {
            clearProfileLoader();
        }

        if (!isCurrentProfile()) return;

        if (preserved?.editor) restoreDirectoryGuestDetailDraft(preserved, card);
        if (typeof scheduleDirectoryProfileIdentity === 'function') scheduleDirectoryProfileIdentity();
        // A linked action can be ready before the canonical adapter has moved
        // the profile controls into their final sections.
        if (!options.instant || !initialIdentity.valid || !initialIdentity.stayId || !initialIdentity.dogId) return;
        const applyLinkedDestination = () => {
            if (!isCurrentProfile() || profileDashboard?.dataset.careProfileLoadToken !== profileLoadToken ||
                !window.WAFFLE_DIRECTORY_PROFILE_NAV.isCurrent(directoryProfileStartupSelectionVersion)) return;

            const query = new URLSearchParams(window.location.search);
            const current = getDirectoryProfileReadIdentity(card);
            if (!current.valid || current.cacheKey !== initialIdentity.cacheKey ||
                query.get('stayKey') !== current.stayKey ||
                query.get('stayId')?.toLowerCase() !== current.stayId.toLowerCase() ||
                query.get('dogId')?.toLowerCase() !== current.dogId.toLowerCase()) return;

            const action = query.get('prearrival');
            const section = query.get('section');
            if (['intake', 'handover-times', 'vaccination'].includes(action)) {
                openCareReadinessTarget(card, 'arrival-' + action);
            } else if (['records', 'overview'].includes(section)) {
                card.querySelector('[data-care-profile-segment-button="' + section + '"]')?.click();
            }
        };
        if (window.WAFFLE_CARE_CANONICAL) applyLinkedDestination();
        else window.addEventListener('waffle:care-canonical-ready', applyLinkedDestination, { once: true });
    }


    function closeDirectoryGuestProfile(
        options = {}
    ) {
        directorySelectedProfileStayKey =
            '';

        const dashboard =
            document.querySelector(
                '.directory-dashboard-fused'
            );

        if (dashboard) {
            dashboard.dataset.careProfileLoading = 'false';
            dashboard.dataset.careProfileLoadToken = String(Date.now()) + Math.random().toString(36).slice(2);
            const title = dashboard.querySelector('[data-care-profile-loading-title]');
            if (title) title.textContent = '';
        }

        const backBar =
            document.getElementById(
                'directoryProfileBackBar'
            );

        dashboard?.classList.remove(
            'is-profile-mode'
        );

        document
            .querySelectorAll(
                '.directory-card.is-profile-active'
            )
            .forEach(card => {
                closeDirectoryProfileEditDialog(card);
                restoreDirectoryRosterBadgesToList(card);
                card.classList.remove(
                    'is-profile-active'
                );
                window.WAFFLE_CARE_SITTER_SUMMARY?.syncCard?.(card);
            });

        if (backBar) {
            backBar.hidden = true;
        }
        const identityButton = document.querySelector('[data-palz-profile-identity]');
        if (identityButton) identityButton.hidden = true;

        if (typeof v1082FlushPastRoster === 'function') v1082FlushPastRoster();
        filterGuestDirectoryCards();

        let restoringOrigin = false;
        if (options.restoreOrigin === true || !options.preserveScroll) {
            restoringOrigin = restoreDirectoryProfileNavigationOrigin(options);
        } else if (options.discardOrigin === true) {
            /* Explicit stay-view changes replace the list context. Routine
             * refresh and wrapper calls retain the first list origin. */
            directoryProfileNavigationOrigin = null;
        }

        if (!options.preserveScroll && !restoringOrigin) {
            document
                .querySelector(
                    '.directory-dashboard-fused'
                )
                ?.scrollIntoView({
                    behavior:
                        options.instant
                            ? 'auto'
                            : 'smooth',
                    block:
                        'start'
                });
        }
    }


    function restoreSelectedDirectoryProfile(options = {}) {
        if (
            !directorySelectedProfileStayKey
        ) {
            return;
        }

        if (options.state?.ambiguous) {
            restoreDirectoryGuestDetailDraft(options.state, null);
            closeDirectoryGuestProfile({ preserveScroll: true, restoreOrigin: true });
            return;
        }

        const selectedCards = directoryCardsForStayKey(directorySelectedProfileStayKey);
        const card = selectedCards.length === 1 ? selectedCards[0] : null;

        if (!card) {
            restoreDirectoryGuestDetailDraft(options.state, null);
            closeDirectoryGuestProfile({
                preserveScroll: true,
                restoreOrigin: true
            });
            return;
        }

        openDirectoryGuestProfile(
            card,
            {
                preserveScroll:
                    true,
                instant:
                    true,
                preserveState:
                    options.state
            }
        ).catch(error =>
            console.error(error)
        );
    }


    function ensureDirectorySearchStatus() {
        const input = document.getElementById('guestDirectorySearch');
        if (input && input.dataset.directoryResultOpenBound !== 'true') {
            input.dataset.directoryResultOpenBound = 'true';
            input.addEventListener('keydown', event => {
                if (event.key !== 'Enter' || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
                    event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !input.value.trim() ||
                    document.body.dataset.wafflePage !== 'directory' || input.disabled || input.readOnly || !input.getClientRects().length) return;
                const dashboard = input.closest('.directory-dashboard-fused');
                if (!dashboard || dashboard.classList.contains('is-profile-mode')) return;
                const visible = node => {
                    if (!node?.isConnected || node.disabled || node.getAttribute('aria-disabled') === 'true' ||
                        !node.getClientRects().length || node.closest('[hidden],[aria-hidden="true"],[inert]')) return false;
                    for (let parent = node; parent; parent = parent.parentElement) {
                        const style = getComputedStyle(parent);
                        if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false;
                        if (parent.tagName === 'DETAILS' && !parent.open && !parent.querySelector(':scope > summary')?.contains(node)) return false;
                    }
                    return true;
                };
                const activeDialog = node => {
                    if (!visible(node)) return false;
                    const rect = node.getBoundingClientRect();
                    return rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
                };
                if ([...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(activeDialog)) return;
                // Reuse the canonical filter and the selected row's existing profile handler.
                filterGuestDirectoryCards();
                const results = [...dashboard.querySelectorAll('.directory-card > .directory-guest-tile-open[data-open-directory-profile]')].filter(visible);
                if (results.length !== 1) return;
                event.preventDefault();
                results[0].click();
            });
        }
        if (input && input.dataset.directoryEscapeClearBound !== 'true') {
            input.dataset.directoryEscapeClearBound = 'true';
            input.addEventListener('keydown', event => {
                if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !input.value) return;
                event.preventDefault();
                input.value = '';
                input.dispatchEvent(new Event('input', { bubbles: true }));
                filterGuestDirectoryCards();
                input.focus();
            });
        }
        const toolbar = input?.closest('.guest-directory-toolbar');
        if (!input || !toolbar) return null;
        let searchWrap = toolbar.querySelector('.guest-directory-search-wrap');
        if (!searchWrap) {
            searchWrap = document.createElement('div');
            searchWrap.className = 'guest-directory-search-wrap';
            input.parentNode.insertBefore(searchWrap, input);
            searchWrap.appendChild(input);
        }
        let status = document.getElementById('directory-search-status');
        if (!status) {
            status = document.createElement('div');
            status.id = 'directory-search-status';
            status.className = 'directory-search-status';
            status.hidden = true;
            status.innerHTML = '<span data-directory-search-message role="status" aria-live="polite"></span><button type="button" data-directory-search-clear>Clear search</button>';
            toolbar.appendChild(status);
            status.querySelector('[data-directory-search-clear]').addEventListener('click', () => {
                input.value = '';
                input.dispatchEvent(new Event('input', { bubbles: true }));
                filterGuestDirectoryCards();
                window.requestAnimationFrame(() => input.focus());
            });
        }
        const clear = status.querySelector('[data-directory-search-clear]');
        if (clear && searchWrap && clear.parentElement !== searchWrap) searchWrap.appendChild(clear);
        return status;
    }

    function getDirectoryRosterResponseState(swr) {
        if (swr?.data?.result !== 'success' || !Array.isArray(swr.data.bookings)) return 'failure';
        if (swr.error || swr.refreshFailed) return 'cached-failure';
        if (swr.offlineFallback) return 'cached-offline';
        return 'success';
    }

    function directoryRosterCount(id) {
        const text = String(document.getElementById(id)?.textContent || '').trim();
        return /^\d+$/.test(text) ? Number(text) : null;
    }

    function directoryPastLoadState() {
        const grid = document.getElementById('past-directory-grid');
        if (!grid) return 'unknown';
        if (grid.querySelector('.v1082-past-empty.is-error, [data-v1082-past-error]')) return 'failure';
        if (grid.querySelector('.v101-skeleton-list, .v101-skeleton-directory, [aria-label="Loading past stays"]')) return 'loading';
        return directoryRosterCount('v1082PastStayCount') === null ? 'unknown' : 'success';
    }

    function updateDirectoryEmptyState() {
        const empty = document.getElementById('directory-empty-state');
        if (!empty) return;
        if (empty.dataset.actionHandlerBound !== 'true') {
            empty.dataset.actionHandlerBound = 'true';
            empty.addEventListener('click', event => {
                const action = event.target.closest('[data-directory-empty-action]');
                if (!action) return;
                const focusIfStillOnAction = (target, allowFilledSearch = false) => window.requestAnimationFrame(() => {
                    if (!target || !target.isConnected || !(document.activeElement === action || document.activeElement === document.body)) return;
                    if (target === document.getElementById('guestDirectorySearch') && target.value && !allowFilledSearch) return;
                    if (!target.hidden) target.focus();
                });
                const destination = action.dataset.directoryEmptyAction;
                if (destination === 'search') {
                    const input = document.getElementById('guestDirectorySearch');
                    if (input) {
                        input.value = '';
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                        filterGuestDirectoryCards();
                        focusIfStillOnAction(input);
                    }
                    return;
                }
                if (destination === 'filter' || destination === 'search-and-filter') {
                    const searchInput = document.getElementById('guestDirectorySearch');
                    if (destination === 'search-and-filter' && searchInput) {
                        searchInput.value = '';
                        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                    window.WAFFLE_CARE_ROSTER_FOCUS?.clear?.();
                    if (destination === 'search-and-filter' && searchInput) focusIfStillOnAction(searchInput);
                    else focusIfStillOnAction(document.querySelector('[data-care-roster-focus] [data-focus-summary]'));
                    return;
                }
                if (destination === 'expand-later') {
                    const range = window.WAFFLE_V11196_FUTURE_RANGE;
                    if (range?.isExpanded?.() === false && range?.deferredCount?.() > 0) {
                        range.activateLaterArrivals?.();
                        filterGuestDirectoryCards();
                        focusIfStillOnAction(document.getElementById('guestDirectorySearch'), true);
                    }
                    return;
                }
                if (destination === 'refresh') {
                    document.getElementById('manualRefreshBtn')?.click();
                    return;
                }
                if (destination === 'add') {
                    document.getElementById('v10QuickAddButton')?.click();
                    return;
                }
                document.querySelector(`[data-v1082-stay-tab="${destination}"]`)?.click();
            });
        }
        const input = document.getElementById('guestDirectorySearch');
        const dashboard = document.querySelector('.directory-dashboard-fused');
        const profileMode = dashboard?.classList.contains('is-profile-mode');
        const search = String(input && !input.disabled ? input.value : '').trim();
        const activeView = String(document.querySelector('[data-v1082-stay-tab].is-active')?.dataset.v1082StayTab || 'current');
        const panel = document.querySelector(`[data-v1082-stay-panel="${activeView}"]`);
        const cards = Array.from(panel?.querySelectorAll('.directory-card') || []).filter(card => card.style.display !== 'none');
        const title = empty.querySelector('[data-directory-empty-title]');
        const copy = empty.querySelector('[data-directory-empty-copy]');
        const action = empty.querySelector('[data-directory-empty-action]');
        const currentState = String(dashboard?.dataset.directoryRosterLoadState || 'unknown');
        const viewState = activeView === 'past' ? directoryPastLoadState() : currentState;
        const isCachedFailure = activeView !== 'past' && ['cached-failure', 'cached-offline'].includes(viewState);
        const savedCopy = viewState === 'cached-offline'
            ? 'You are offline. This saved list may be out of date; reconnect and refresh to check for changes.'
            : 'The last refresh failed. This saved list may be out of date; reconnect and refresh to check for changes.';

        const setVisible = visible => {
            if (empty.hidden === visible) empty.hidden = !visible;
            if (dashboard && dashboard.dataset.contextualEmptyVisible !== String(visible)) dashboard.dataset.contextualEmptyVisible = String(visible);
        };
        const workflowFilter = window.WAFFLE_CARE_ROSTER_FOCUS;
        const workflowState = workflowFilter?.getState?.() || { mode: 'all' };
        const hasWorkflowFilter = activeView === 'current' && workflowState.mode && workflowState.mode !== 'all';
        const hasSearch = Boolean(search);
        if (document.querySelector('[data-palz-guest-filter]')?.value) {
            setVisible(false);
            return;
        }
        if (!title || !copy || !action || profileMode || cards.length || !['success', 'cached-failure', 'cached-offline'].includes(viewState)) {
            setVisible(false);
            return;
        }
        let titleText, copyText, actionText, actionTarget;

        if (hasSearch || hasWorkflowFilter) {
            const label = activeView === 'future' ? 'Arriving' : activeView === 'past' ? 'Past' : 'Staying';
            const queryLabel = hasWorkflowFilter ? (workflowFilter?.labelForMode?.(workflowState.mode) || 'today’s work') : '';
            const range = window.WAFFLE_V11196_FUTURE_RANGE;
            const deferredArrivals = activeView === 'future' && (typeof range?.isExpanded === 'function' && typeof range?.deferredCount === 'function'
                ? Number(range.deferredCount()) > 0 && !range.isExpanded()
                : document.querySelector('[data-v11196-expand-later]:not([hidden])')?.dataset?.v11196Action === 'expand');
            if (hasSearch && deferredArrivals && !isCachedFailure) {
                titleText = 'No matches in the next 7 days';
                copyText = `No loaded guest matches “${search}”. Later arrivals are not included until opened.`;
                actionText = 'Search later arrivals';
                actionTarget = 'expand-later';
                for (const [host, value] of [[title, titleText], [copy, copyText], [action, actionText]]) if (host.textContent !== value) host.textContent = value;
                if (action.dataset.directoryEmptyAction !== actionTarget) action.dataset.directoryEmptyAction = actionTarget;
                setVisible(true);
                return;
            }
            titleText = `No loaded matches in ${label}`;
            copyText = isCachedFailure ? savedCopy : hasSearch && hasWorkflowFilter
                ? `No loaded guest matches “${search}” for ${queryLabel}.${deferredArrivals ? ' Later arrivals remain outside the loaded range until opened.' : ''}`
                : hasSearch
                    ? `No loaded guest matches “${search}”.${deferredArrivals ? ' Later arrivals remain outside the loaded range until opened.' : ''}`
                    : `No loaded guest matches ${queryLabel}. Unknown or conflicting stay status is excluded.`;
            if (isCachedFailure) copyText += ` No loaded guest matches ${hasSearch ? `“${search}”` : queryLabel}.`;
            actionText = hasSearch && hasWorkflowFilter ? 'Clear search and filter' : hasSearch ? 'Clear search' : 'Clear filter';
            actionTarget = hasSearch && hasWorkflowFilter ? 'search-and-filter' : hasSearch ? 'search' : 'filter';
            for (const [host, value] of [[title, titleText], [copy, copyText], [action, actionText]]) if (host.textContent !== value) host.textContent = value;
            if (action.dataset.directoryEmptyAction !== actionTarget) action.dataset.directoryEmptyAction = actionTarget;
            setVisible(true);
            return;
        }

        const labels = { current: 'Staying', future: 'Arriving', past: 'Past' };
        const others = activeView === 'current' ? ['future', 'past'] : activeView === 'future' ? ['current', 'past'] : ['current', 'future'];
        const destination = others.find(view => directoryRosterCount(view === 'current' ? 'v1082CurrentStayCount' : view === 'future' ? 'v1082FutureStayCount' : 'v1082PastStayCount') > 0);
        if (destination) {
            titleText = isCachedFailure
                ? `No ${labels[activeView].toLowerCase()} guests in the saved roster`
                : `No ${labels[activeView].toLowerCase()} guests right now`;
            copyText = isCachedFailure
                ? savedCopy
                : activeView === 'current' && destination === 'future'
                    ? 'Guests with upcoming stays are listed under Arriving.'
                    : activeView === 'current'
                        ? 'There are no current stays. Review completed visits under Past.'
                        : activeView === 'future'
                            ? 'There are no upcoming stays in the loaded arrival range.'
                            : `No completed stays are available. Review ${labels[destination].toLowerCase()} guests instead.`;
            actionText = `View ${labels[destination]}`;
            actionTarget = destination;
        } else {
            titleText = isCachedFailure
                ? `No ${labels[activeView].toLowerCase()} guests in the saved roster`
                : `No ${labels[activeView].toLowerCase()} guests to show`;
            copyText = isCachedFailure
                ? savedCopy
                : 'There are no stays in this category yet. Add a booking to start a guest record.';
            actionText = isCachedFailure ? 'Refresh guest list' : 'Add a booking';
            actionTarget = isCachedFailure ? 'refresh' : 'add';
        }
        for (const [host, value] of [[title, titleText], [copy, copyText], [action, actionText]]) {
            if (host.textContent !== value) host.textContent = value;
        }
        if (action.dataset.directoryEmptyAction !== actionTarget) action.dataset.directoryEmptyAction = actionTarget;
        setVisible(true);
    }

    const directoryFilterHandovers = new Map();
    let directoryFilterLoad = 0;
    let directoryFilterFeedback = '';
    let directoryFilterReadKey = '';

    function matchesPalzGuestFilter(card, condition) {
        if (condition === 'intake') return card.dataset.v1082PastStay !== 'true' &&
            ['not_prepared','awaiting','link_ready'].includes(window.WAFFLE_INTAKE_STATUS?.getState?.(card)?.code);
        if (condition === 'host-again') return Boolean(card.querySelector('[data-roster-host-again], [data-care-host-again][aria-pressed="true"]'));
        if (condition !== 'handover') return true;
        if (card.dataset.v1082PastStay === 'true') return false;
        const state = directoryFilterHandovers.get(String(card.dataset.directoryStayId || '').toLowerCase());
        if (!state || state.dogId !== card.dataset.directoryDogId || state.stayKey !== card.dataset.directoryStayKey) return false;
        const operation = window.v110OperationDisplayState?.(card)?.code;
        return operation !== 'checked_out' && (!state.pickup || (!state.dropoff && operation !== 'checked_in'));
    }

    async function readPalzGuestFilter(condition, cards) {
        cards = cards.filter(card => card.dataset.v1082PastStay !== 'true');
        const ids = [...new Set(cards.map(card => card.dataset.directoryStayId).filter(Boolean))].sort();
        if (condition !== 'intake' && condition !== 'handover') return;
        const keys = condition === 'intake' ? [...new Set(cards.map(card => card.dataset.directoryStayKey).filter(Boolean))].sort() : ids;
        const key = condition + JSON.stringify(keys);
        if (!keys.length || key === directoryFilterReadKey) return;
        directoryFilterReadKey = key;
        const request = ++directoryFilterLoad;
        directoryFilterFeedback = condition === 'handover' ? 'Checking handover times…' : 'Checking intake status…';
        try {
            if (condition === 'intake') {
                await hydrateDirectoryIntakeStatuses({stayKeys: keys});
            } else {
                const batches = [];
                for (let i = 0; i < ids.length; i += 40) batches.push(ids.slice(i, i + 40));
                const replies = await Promise.all(batches.map(stayIds =>
                    queryAppsScript({action:'get_sitter_day_handovers',stayIds},{maxAttempts:1})));
                if (request !== directoryFilterLoad) return;
                if (replies.some(response => !Array.isArray(response?.statuses))) throw new Error('Handover times unavailable');
                directoryFilterHandovers.clear();
                replies.flatMap(response => response.statuses).forEach(row => directoryFilterHandovers.set(row.stayId.toLowerCase(), row));
            }
            if (request === directoryFilterLoad) directoryFilterFeedback = '';
        } catch (_) {
            if (request === directoryFilterLoad) directoryFilterFeedback = 'Status unavailable. Clear and select the filter to try again.';
        } finally {
            if (request === directoryFilterLoad) filterGuestDirectoryCards();
        }
    }

    function resetPalzGuestFilterRead() {
        directoryFilterLoad++;
        directoryFilterReadKey = '';
        directoryFilterFeedback = '';
    }
    document.addEventListener('change', event => {
        if (!event.target.matches('[data-palz-guest-filter]')) return;
        resetPalzGuestFilterRead();
        filterGuestDirectoryCards();
    });
    document.addEventListener('click', event => {
        if (!event.target.closest('[data-palz-clear-guest-filter]')) return;
        const select = document.querySelector('[data-palz-guest-filter]');
        select.value = '';
        resetPalzGuestFilterRead();
        filterGuestDirectoryCards();
        select.focus();
    });
    ['waffle:intake-status-updated','waffle:host-again-updated'].forEach(name => window.addEventListener(name, () => {
        if (document.querySelector('[data-palz-guest-filter]')?.value) filterGuestDirectoryCards();
    }));
    window.addEventListener('waffle:handover-saved', () => {
        if (document.querySelector('[data-palz-guest-filter]')?.value !== 'handover') return;
        resetPalzGuestFilterRead();
        filterGuestDirectoryCards();
    });

    function filterGuestDirectoryCards() {
        const input = document.getElementById('guestDirectorySearch');
        const search = String(input && !input.disabled ? input.value : '').toLowerCase().trim();

        if (typeof v1082ExpandPastForSearch === 'function') v1082ExpandPastForSearch(search);

        const profileMode =
            document
                .querySelector(
                    '.directory-dashboard-fused'
                )
                ?.classList
                .contains(
                    'is-profile-mode'
                ) ||
            false;

        const activeView = String(
            document.querySelector('[data-v1082-stay-tab].is-active')?.dataset.v1082StayTab ||
            'current'
        );
        const workflowFilter = window.WAFFLE_CARE_ROSTER_FOCUS;
        workflowFilter?.beginFilterPass?.();
        const quickFilter = document.querySelector('[data-palz-guest-filter]');
        const condition = quickFilter?.value || '';
        const filterCards = [];

        let visibleMatches = 0;
        document
            .querySelectorAll(
                '.directory-card'
            )
            .forEach(card => {
                if (profileMode) {
                    const profileDisplay = card.classList.contains('is-profile-active') ? 'block' : 'none';
                    if (card.style.display !== profileDisplay) card.style.display = profileDisplay;
                    return;
                }

                const isPast = card.dataset.v1082PastStay === 'true';
                const isFuture = card.dataset.v1082StayKind === 'future' ||
                    (card.dataset.directoryStartDate || card.dataset.startDate || '') >
                    (typeof getLocalTodayDateString === 'function'
                        ? getLocalTodayDateString()
                        : new Date().toISOString().slice(0, 10));
                const matchesView = activeView === 'past'
                    ? isPast
                    : !isPast && (activeView === 'future' ? isFuture : !isFuture);

                const dogNumber = String(card.dataset.directoryDogNumber || '').trim();
                const dogNumberIdentity = /^#?\d{1,5}$/.test(dogNumber)
                    ? [dogNumber, dogNumber.replace(/^#/, ''), `#${dogNumber.replace(/^#/, '').padStart(5, '0')}`]
                    : [];
                const identity = [
                    card.dataset.directoryDogName,
                    card.dataset.v1088OwnerName,
                    ...dogNumberIdentity,
                    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(card.dataset.directoryDogId || '') ? card.dataset.directoryDogId : ''
                ].map(value => String(value || '').trim())
                    .filter(value => value && !/^(?:unknown|n\/a|not provided|none|-)$/i.test(value))
                    .join(' ').toLowerCase();
                const matchesSearch = !search || identity.includes(search);
                const matchesWorkflow = activeView !== 'current' || !workflowFilter || typeof workflowFilter.matches !== 'function' || workflowFilter.matches(card);
                if (matchesView) filterCards.push(card);
                const matchesAll = matchesView && matchesSearch && matchesWorkflow && matchesPalzGuestFilter(card, condition);
                if (matchesAll) visibleMatches += 1;

                const nextDisplay = matchesAll ? 'block' : 'none';
                if (card.style.display !== nextDisplay) card.style.display = nextDisplay;
            });
        if (quickFilter) {
            const controls = quickFilter.closest('[data-palz-guest-filters]');
            controls.hidden = profileMode;
            controls.querySelector('[data-palz-clear-guest-filter]').hidden = !condition;
            if (!profileMode && condition) {
                void readPalzGuestFilter(condition, filterCards);
            }
            const feedback = controls.querySelector('[data-palz-filter-feedback]');
            const message = condition && !profileMode
                ? directoryFilterFeedback || (visibleMatches ? visibleMatches + ' matching ' + (visibleMatches === 1 ? 'guest' : 'guests') : 'No loaded guests match this filter.')
                : '';
            if (feedback.textContent !== message) feedback.textContent = message;
        }

        updateDirectoryRosterSummary();
        const status = ensureDirectorySearchStatus();
        if (status) {
            const workflowState = workflowFilter?.getState?.() || { mode: 'all' };
            const hasWorkflowFilter = activeView === 'current' && workflowState.mode && workflowState.mode !== 'all';
            const hideStatus = (!search && !hasWorkflowFilter) || profileMode;
            const clearSearch = status.closest('.guest-directory-toolbar')?.querySelector('[data-directory-search-clear]');
            if (clearSearch && clearSearch.hidden !== !search) clearSearch.hidden = !search;
            if (status.hidden !== hideStatus) status.hidden = hideStatus;
            status.dataset.baseHidden = String(hideStatus);
            status.closest('.guest-directory-toolbar')?.classList.toggle('has-search-status', (Boolean(search) || Boolean(hasWorkflowFilter)) && !profileMode);
            const label = activeView === 'future' ? 'Arriving' : activeView === 'past' ? 'Past' : 'Staying';
            const message = status.querySelector('[data-directory-search-message]');
            if (message && (search || hasWorkflowFilter)) {
                const deferredControl = activeView === 'future' && document.querySelector('[data-v11196-expand-later]:not([hidden])');
                const range = window.WAFFLE_V11196_FUTURE_RANGE;
                const rangeStateKnown = typeof range?.isExpanded === 'function' && typeof range?.deferredCount === 'function';
                const deferredArrivals = activeView === 'future' && (rangeStateKnown
                    ? Number(range.deferredCount()) > 0 && !range.isExpanded()
                    : deferredControl?.dataset?.v11196Action === 'expand');
                const queryLabel = hasWorkflowFilter ? (workflowFilter?.labelForMode?.(workflowState.mode) || '') : '';
                const nextMessage = visibleMatches
                    ? `${visibleMatches} ${visibleMatches === 1 ? 'match' : 'matches'}${queryLabel ? ` for ${queryLabel}` : ''} in ${label}${deferredArrivals ? ' · next 7 days' : ''}`
                    : deferredArrivals && !hasWorkflowFilter
                        ? `No loaded arrivals match “${input.value.trim()}”. Later arrivals are not included until opened.`
                        : search && hasWorkflowFilter
                            ? `No loaded guests match “${input.value.trim()}” and ${queryLabel} in ${label}.`
                            : search
                                ? `No guests match “${input.value.trim()}” in ${label}.`
                                : `No loaded guests match ${queryLabel} in ${label}. Unknown or conflicting stay status is excluded.`;
                if (message && message.textContent !== nextMessage) message.textContent = nextMessage;
            }
            status.classList.toggle('is-empty', (Boolean(search) || Boolean(hasWorkflowFilter)) && visibleMatches === 0);
        }
        workflowFilter?.afterCanonicalFilter?.({ activeView, search, profileMode, visibleMatches });
        updateDirectoryEmptyState();
        const contextualEmpty = document.getElementById('directory-empty-state');
        if (status) status.hidden = status.dataset.baseHidden === 'true' || Boolean(contextualEmpty && !contextualEmpty.hidden);
    }

    window.WAFFLE_REFRESH_CARE_SETUP = card => {
        if (card?.isConnected) renderDirectoryCareBrief(card);
    };

    window.WAFFLE_REAPPLY_DIRECTORY_FILTER = filterGuestDirectoryCards;

    function updateDirectoryRosterSummary() {
        const summary = document.getElementById('directory-roster-summary');
        if (!summary) return;
        const staying = directoryRosterCount('v1082CurrentStayCount');
        const arriving = directoryRosterCount('v1082FutureStayCount');
        if (staying === null || arriving === null) return;
        summary.textContent = `${staying} staying · ${arriving} arriving soon`;
        updateDirectoryEmptyState();
    }

    function intakeAttributeControlHtml(field, value, controlPrefix) {
        const safeKey =
            escapeDashboardHtml(
                field.key
            );
        const controlId = `intake-${String(controlPrefix || 'profile').replace(/[^a-zA-Z0-9_-]/g, '-')}-${safeKey}`;

        const safeLabel =
            escapeDashboardHtml(
                field.label
            );

        const safeValue =
            escapeDashboardHtml(
                value || ''
            );

        const wideClass =
            field.wide
                ? ' is-wide'
                : '';

        if (field.type === 'yesno') {
            return `
                <div class="intake-profile-field${wideClass}">
                    <label for="${controlId}">${safeLabel}</label>
                    <select
                        id="${controlId}"
                        class="intake-profile-control"
                        data-intake-attribute="${safeKey}">
                        <option value="" ${!value ? 'selected' : ''}>Not provided</option>
                        <option value="Yes" ${String(value).toLowerCase() === 'yes' ? 'selected' : ''}>Yes</option>
                        <option value="No" ${String(value).toLowerCase() === 'no' ? 'selected' : ''}>No</option>
                    </select>
                </div>
            `;
        }

        if (field.type === 'sex') {
            return `
                <div class="intake-profile-field${wideClass}">
                    <label for="${controlId}">${safeLabel}</label>
                    <select
                        id="${controlId}"
                        class="intake-profile-control"
                        data-intake-attribute="${safeKey}">
                        <option value="" ${!value ? 'selected' : ''}>Not provided</option>
                        <option value="Male" ${String(value).toLowerCase() === 'male' ? 'selected' : ''}>Male</option>
                        <option value="Female" ${String(value).toLowerCase() === 'female' ? 'selected' : ''}>Female</option>
                        <option value="Other" ${String(value).toLowerCase() === 'other' ? 'selected' : ''}>Other</option>
                    </select>
                </div>
            `;
        }

        if (field.type === 'textarea') {
            return `
                <div class="intake-profile-field${wideClass} intake-profile-field-${safeKey}">
                    <label for="${controlId}">${safeLabel}</label>
                    <textarea
                        id="${controlId}"
                        rows="${field.key === 'medicationInstructions' ? '5' : '3'}"
                        class="intake-profile-control"
                        data-intake-attribute="${safeKey}"
                        placeholder="Not provided">${safeValue}</textarea>
                </div>
            `;
        }

        return `
            <div class="intake-profile-field${wideClass}${field.key === 'feedingTimes' ? ' intake-profile-field-feedingTimes' : ''}">
                <label for="${controlId}">${safeLabel}</label>
                ${field.key === 'feedingTimes' ? `<textarea id="${controlId}" rows="2" class="intake-profile-control" data-intake-attribute="${safeKey}" placeholder="Not provided">${safeValue}</textarea>` : `<input
                    id="${controlId}"
                    type="text"
                    class="intake-profile-control"
                    data-intake-attribute="${safeKey}"
                    value="${safeValue}"
                    placeholder="Not provided">`}
            </div>
        `;
    }

    function intakeAttributeReadViewHtml(fields, attributes, profileState, tabKey) {
        const safe = value => escapeDashboardHtml(value);
        const populated = fields.filter(field => String(attributes?.[field.key] ?? '').trim());
        const rows = populated.map(field => {
            const originalValue = String(attributes[field.key]);
            const tel = ['emergencyPhone', 'vetPhone'].includes(field.key) ? normalizeDirectoryPhoneForTel(originalValue) : '';
            const valueHtml = tel
                ? `<a href="tel:${safe(tel)}" aria-label="Call ${safe(field.label)}: ${safe(originalValue)}">${safe(originalValue)}</a>`
                : safe(originalValue);
            return `<div class="intake-profile-read-field" data-intake-read-attribute="${safe(field.key)}"><span class="intake-profile-read-label">${safe(field.label)}</span><span class="intake-profile-read-value">${valueHtml}</span></div>`;
        }).join('');
        if (profileState === 'identity-conflict') {
            return '<p class="intake-profile-read-status">Care details are not verified for this stay.</p>' +
                (tabKey === 'healthHome' ? '<p class="intake-profile-medication-status">Medication instructions are not verified.</p>' : '');
        }
        if (profileState === 'error') {
            return `<p class="intake-profile-read-status">Profile refresh failed; missing details are not confirmed.</p><div class="intake-profile-read-fields">${rows}</div>` +
                (tabKey === 'healthHome' ? '<p class="intake-profile-medication-status">Medication instructions are not verified.</p>' : '');
        }
        if (profileState === 'loading' || profileState === 'not-found') {
            const status = profileState === 'loading' ? 'Care details are still loading.' :
                profileState === 'error' ? 'Care details could not be verified.' : 'No saved care profile.';
            return `<p class="intake-profile-read-status">${safe(status)}</p>` +
                (tabKey === 'healthHome' ? `<p class="intake-profile-medication-status">${safe(profileState === 'not-found' ? 'Medication instructions not provided.' : 'Medication instructions are not verified.')}</p>` : '');
        }
        const missing = fields.filter(field => !String(attributes?.[field.key] ?? '').trim());
        const medicationMissing = tabKey === 'healthHome' && missing.some(field => field.key === 'medicationInstructions');
        const otherMissing = missing.filter(field => field.key !== 'medicationInstructions');
        const medication = medicationMissing ? '<p class="intake-profile-medication-status" data-medication-instructions-state="missing">Medication instructions not provided.</p>' : '';
        const disclosure = otherMissing.length
            ? `<details class="intake-profile-missing" data-missing-category="${safe(tabKey)}"><summary>Missing information (${otherMissing.length})</summary><ul>${otherMissing.map(field => `<li>${safe(field.label)}</li>`).join('')}</ul></details>`
            : '';
        return `${medication}<div class="intake-profile-read-fields">${rows || (medication ? '' : '<p class="intake-profile-read-status">No details saved.</p>')}</div>${disclosure}`;
    }
    const directoryIntakeRenderSnapshots = new WeakMap();

    function directoryCareCategorySummary(tabKey, attributes, profileState, safetyRecord, safetyState) {
        if (tabKey === 'safety') {
            if (safetyState === 'error') return { text: 'Safety status unavailable', state: 'unknown' };
            if (safetyState === 'loading') return { text: 'Loading safety status…', state: 'unknown' };
            if (safetyState === 'not-set') return { text: 'Care profile not set', state: 'unknown' };
            if (!safetyRecord || !safetyRecord.riskFlags || typeof safetyRecord.riskFlags !== 'object') return { text: 'Safety status not loaded', state: 'unknown' };
            if (Array.isArray(safetyRecord.riskFlags)) return { text: 'Safety status unavailable', state: 'unknown' };
            const malformedFlag = CARE_SAFETY_FLAGS.some(flag =>
                Object.prototype.hasOwnProperty.call(safetyRecord.riskFlags, flag.key) &&
                typeof safetyRecord.riskFlags[flag.key] !== 'boolean'
            );
            if (malformedFlag) return { text: 'Safety status unavailable', state: 'unknown' };
            const activeFlags = CARE_SAFETY_FLAGS.filter(flag => safetyRecord.riskFlags[flag.key] === true);
            return activeFlags.length
                ? { text: `${activeFlags.length} active ${activeFlags.length === 1 ? 'alert' : 'alerts'} · ${activeFlags.slice(0, 2).map(flag => flag.label).join(', ')}`, state: 'attention' }
                : { text: 'No active alerts', state: 'clear' };
        }

        const priorities = {
            foodWalks: [
                ['feedingTimes', 'Feed'], ['foodAmount', 'Amount'], ['walksPerDay', 'Walks'],
                ['walkDuration', 'Walk'], ['foodBrandType', 'Food'], ['foodAllergies', 'Allergy'],
                ['allowedTreats', 'Treats'], ['offLeashAllowed', 'Off-leash'], ['pullsOnLeash', 'Leash pulling']
            ],
            behaviour: [
                ['triggersFears', 'Triggers & handling'], ['aggression', 'Aggression'], ['foodAggression', 'Food guarding'],
                ['separationAnxiety', 'Separation'], ['escapeAttempts', 'Escape attempts'],
                ['indoorAccidents', 'Indoor accidents'], ['chewingFurniture', 'Chewing'],
                ['friendlyDogs', 'Dogs'], ['friendlyCats', 'Cats'], ['friendlyChildren', 'Children'],
                ['friendlyStrangers', 'Strangers']
            ],
            healthHome: [
                ['medicationInstructions', 'Medication'], ['medicalConditions', 'Conditions'],
                ['sleepLocation', 'Sleep'], ['crateTrained', 'Crate trained'],
                ['canBeLeftAlone', 'Left alone'], ['aloneDuration', 'Alone for'],
                ['regularVetClinic', 'Vet']
            ]
        };
        const saved = priorities[tabKey] || [];
        const values = saved
            .map(([key, label]) => [key, label, String(attributes?.[key] ?? '').trim().replace(/\s+/g, ' ')])
            .filter(([, , value]) => value);
        if (tabKey === 'behaviour') {
            const trigger = values.filter(([key]) => key === 'triggersFears');
            const riskKeys = new Set(['aggression', 'foodAggression', 'separationAnxiety', 'escapeAttempts', 'indoorAccidents', 'chewingFurniture']);
            const affirmativeRisks = values.filter(([key, , value]) => riskKeys.has(key) && /^(yes|true)$/i.test(value));
            const descriptiveRisks = values.filter(([key, , value]) => riskKeys.has(key) && !/^(yes|true|no|false)$/i.test(value));
            const otherSaved = values.filter(([key]) => key !== 'triggersFears' && !riskKeys.has(key));
            const negativeRisks = values.filter(([key, , value]) => riskKeys.has(key) && /^(no|false)$/i.test(value));
            values.splice(0, values.length, ...trigger, ...affirmativeRisks, ...descriptiveRisks, ...otherSaved, ...negativeRisks);
        }
        const selected = values.slice(0, 3)
            .map(([, label, value]) => `${label}: ${value.length > 54 ? `${value.slice(0, 51)}…` : value}`);
        if (selected.length) return { text: selected.join(' · '), state: 'saved' };
        if (profileState === 'loading') return { text: 'Loading care details…', state: 'unknown' };
        if (profileState === 'error') return { text: 'Care details unavailable', state: 'unknown' };
        if (profileState === 'not-found') return { text: 'No saved care profile', state: 'unknown' };
        if (profileState === 'identity-conflict') return { text: 'Review care record identity', state: 'unknown' };
        const emptySummaries = {
            foodWalks: 'No food or walk details saved',
            behaviour: 'No behaviour details saved',
            healthHome: 'No health or home details saved'
        };
        return { text: emptySummaries[tabKey] || 'No care details saved', state: 'empty' };
    }

    function updateDirectoryIntakeMetadata(card, record) {
        const attributes = record?.intakeAttributes && typeof record.intakeAttributes === 'object' ? record.intakeAttributes : {};
        const populatedCount = Object.values(attributes).filter(value => String(value ?? '').trim()).length;
        const source = String(record?.intakeAttributesSource || '').trim();
        const sourceLabel = source || (populatedCount ? 'Stored profile' : 'No intake saved yet');
        const recordSource = card.querySelector('[data-care-record-form-source]');
        if (recordSource) {
            const text = source && populatedCount ? 'Form source: ' + sourceLabel : '';
            if (recordSource.textContent !== text) recordSource.textContent = text;
            if (recordSource.hidden === Boolean(text)) recordSource.hidden = !text;
        }
        const summaryChip = card.querySelector('[data-intake-profile-summary]');
        if (summaryChip) {
            const hidden = populatedCount === 0;
            const text = populatedCount ? sourceLabel : '';
            if (summaryChip.hidden !== hidden) summaryChip.hidden = hidden;
            if (summaryChip.textContent !== text) summaryChip.textContent = text;
        }
        return { attributes, sourceLabel };
    }

    function renderDirectoryIntakeAttributes(card, record) {
        const host =
            card.querySelector(
                '[data-directory-intake-attributes]'
            );

        if (!host) return;

        const details =
            host.closest(
                '[data-directory-detail="profile"]'
            );

        if (details) {
            details.dataset.detailLoaded =
                'true';
        }

        const { attributes, sourceLabel } = updateDirectoryIntakeMetadata(card, record);

        const identity = directoryCareSectionIdentity(card);
        if (card.dataset.profileCareSectionsIdentity !== identity.key) {
            card.dataset.profileSubTabs = '';
            card.dataset.profileSubTab = '';
            const saved = identity.shareable ? directoryCareSectionChoices.get(identity.key) : null;
            card.dataset.profileSubTabs = saved?.join(',') || '';
            card.dataset.profileCareSectionsInitialized = saved ? 'true' : 'false';
            card.dataset.profileCareSectionsIdentity = identity.key;
        }
        const selectedSubTab = String(card.dataset.profileSubTab || '');
        const initialized = card.dataset.profileCareSectionsInitialized === 'true';
        const expandedSubTabs = new Set(String(initialized ? card.dataset.profileSubTabs : (card.dataset.profileSubTabs || selectedSubTab)).split(',').map(value => value.trim()).filter(Boolean));
        const profileDetails = card.querySelector('[data-directory-detail="profile"]');
        const profileReadState = record?.limitedCare ? 'error' : profileDetails?.dataset.profileReadState || (record ? 'saved' : 'loading');
        const stayKey = String(card.dataset.stayKey || card.dataset.directoryStayKey || '').trim();
        const hasStableIdentity = !!(card.dataset.directoryStayId || card.dataset.directoryDogId);
        const recordIdentity = record?.identity;
        const scopedProfileSafety = hasStableIdentity && record?.resolution?.status === 'resolved' &&
            String(recordIdentity?.stayKey || '') === stayKey &&
            (!card.dataset.directoryStayId || String(recordIdentity?.stayId || '').toLowerCase() === String(card.dataset.directoryStayId).toLowerCase()) &&
            (!card.dataset.directoryDogId || String(recordIdentity?.dogId || '').toLowerCase() === String(card.dataset.directoryDogId).toLowerCase());
        const safetyRecord = (card.dataset.profileIdentityBlocked && card.dataset.profileIdentityBlocked === directoryProfileIdentityCacheKey(card)) || hasStableIdentity
            ? (scopedProfileSafety && record?.riskFlags ? record : null)
            : (careRiskRecordsCache[stayKey] || directorySummaryRecordsCache[stayKey] || belongingsRecordsCache[stayKey] || null);
        const safetyState = record?.limitedCare || directorySafetyReadFailures.has(stayKey) ? 'error' : safetyRecord?.riskFlags && typeof safetyRecord.riskFlags === 'object' ? 'saved' : 'loading';
        const categoryIdPrefix = String(card.dataset.directorySourceRow || stayKey || card.id || 'profile').replace(/[^a-zA-Z0-9_-]/g, '-');
        const previousSnapshot = directoryIntakeRenderSnapshots.get(host);
        const previousIdentity = previousSnapshot?.identity || '';
        const missingDisclosureState = previousIdentity === identity.key
            ? new Map(previousSnapshot.disclosures || [])
            : new Map();
        if (previousIdentity === identity.key) {
            host.querySelectorAll('.intake-profile-missing[data-missing-category]').forEach(details => {
                missingDisclosureState.set(`missing:${details.dataset.missingCategory}`, details.open);
            });
            host.querySelectorAll('.intake-profile-optional[data-optional-category]').forEach(details => {
                missingDisclosureState.set(`optional:${details.dataset.optionalCategory}`, details.open);
            });
        }
        const cardsHtml = DIRECTORY_PROFILE_SECONDARY_TABS.map((tab, index) => {
            const active = expandedSubTabs.has(tab.key);
            const categoryId = `care-category-${categoryIdPrefix}-${tab.key}-${index}`;
            const categoryFields = tab.fields.map(key => INTAKE_ATTRIBUTE_UI_GROUPS.flatMap(group => group.fields).find(field => field.key === key)).filter(Boolean);
            const groupsHtml = tab.groups.map(groupTitle => {
                const group = INTAKE_ATTRIBUTE_UI_GROUPS.find(item => item.title === groupTitle);
                if (!group) return '';
                const { visible, optional } = directoryCareEditorGroupFields(group, tab, attributes);
                const controlHtml = fields => fields
                    .map(field => intakeAttributeControlHtml(field, attributes[field.key], card.dataset.directorySourceRow || card.dataset.directoryStayKey))
                    .join('');
                const fieldsHtml = controlHtml(visible);
                const optionalKey = `${tab.key}-${group.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
                const optionalHtml = optional.length
                    ? `<details class="intake-profile-optional" data-optional-category="${escapeDashboardHtml(optionalKey)}"><summary>More details (${optional.length})</summary><div class="intake-profile-grid">${controlHtml(optional)}</div></details>`
                    : '';
                return `<section class="intake-profile-group intake-profile-editor-fields"><div class="intake-profile-group-title">${escapeDashboardHtml(group.title)}</div>${fieldsHtml ? `<div class="intake-profile-grid">${fieldsHtml}</div>` : ''}${optionalHtml}</section>`;
            }).join('');
            const summary = directoryCareCategorySummary(tab.key, attributes, profileReadState, safetyRecord, safetyState);
            const content = tab.key === 'safety'
                ? '<div class="directory-profile-care-host" data-directory-profile-care><div class="intake-profile-empty">' +
                    (record?.limitedCare ? 'Safety status unavailable' : 'Loading safety settings…') + '</div></div>'
                : `${groupsHtml}<div class="intake-profile-read-view" data-intake-read-category="${escapeDashboardHtml(tab.key)}">${intakeAttributeReadViewHtml(categoryFields.filter(field => !field.enhanced || String(attributes[field.key] ?? '').trim()), attributes, profileReadState, tab.key)}</div>`;
            return `
                <section class="care-category-card${active ? ' is-expanded' : ''}" data-care-category="${escapeDashboardHtml(tab.key)}">
                    <h5 class="care-category-heading">
                        <button type="button" class="care-category-toggle directory-profile-subtab${active ? ' is-expanded' : ''}" id="${escapeDashboardHtml(categoryId)}" aria-expanded="${active ? 'true' : 'false'}" aria-controls="${escapeDashboardHtml(categoryId)}-panel" data-profile-subtab="${escapeDashboardHtml(tab.key)}">
                            <span class="care-category-title"><span aria-hidden="true">${escapeDashboardHtml(tab.icon)}</span><span>${escapeDashboardHtml(tab.label)}</span><span class="care-category-changed-count" data-care-change-category-count="${escapeDashboardHtml(tab.key)}" hidden></span></span>
                            <span class="care-category-summary" data-care-category-summary="${escapeDashboardHtml(tab.key)}" data-state="${escapeDashboardHtml(summary.state)}">${escapeDashboardHtml(summary.text)}</span>
                            <span class="care-category-chevron" aria-hidden="true">⌄</span>
                        </button>
                    </h5>
                    <div class="care-category-panel" id="${escapeDashboardHtml(categoryId)}-panel" role="region" aria-labelledby="${escapeDashboardHtml(categoryId)}" data-profile-subpanel="${escapeDashboardHtml(tab.key)}"${active ? '' : ' hidden'}>${content}</div>
                </section>`;
        }).join('');

        const markup = `
            <div class="intake-profile-source directory-profile-source-line">
            📋 ${escapeDashboardHtml(sourceLabel)}
            </div>
            <div class="care-category-list" aria-label="Detailed care categories">${cardsHtml}</div>
        `;
        const normalizeDisclosureState = node => {
            const normalized = node.cloneNode(true);
            normalized.querySelectorAll('.intake-profile-missing, .intake-profile-optional').forEach(details => { details.open = false; });
            normalized.querySelectorAll('[data-care-category]').forEach(category => { category.classList.remove('is-expanded'); });
            normalized.querySelectorAll('[data-profile-subtab]').forEach(button => {
                button.classList.remove('is-expanded');
                button.setAttribute('aria-expanded', 'false');
            });
            normalized.querySelectorAll('[data-profile-subpanel]').forEach(panel => { panel.hidden = false; });
            normalized.querySelectorAll('[data-intake-attribute], [data-care-risk-flag]').forEach(control => {
                control.disabled = false;
                if (!String(control.getAttribute('style') || '').trim()) control.removeAttribute('style');
            });
            normalized.querySelectorAll('[data-directory-profile-care]').forEach(host => { host.replaceChildren(); });
            return normalized.innerHTML;
        };
        const desiredMarkup = document.createElement('div');
        desiredMarkup.innerHTML = markup;
        const normalizedDesiredMarkup = normalizeDisclosureState(desiredMarkup);
        const existingCategoryList = host.querySelector(':scope > .care-category-list');
        const expectedCategoryCount = DIRECTORY_PROFILE_SECONDARY_TABS.length;
        const expectedIntakeControlCount = desiredMarkup.querySelectorAll('[data-intake-attribute]').length;
        const intactCategoryStructure = !!existingCategoryList &&
            existingCategoryList.querySelectorAll(':scope > [data-care-category]').length === expectedCategoryCount &&
            existingCategoryList.querySelectorAll('[data-profile-subpanel]').length === expectedCategoryCount &&
            existingCategoryList.querySelectorAll('[data-intake-attribute]').length === expectedIntakeControlCount;
        // Compare the app-generated snapshot, rather than browser-serialized live markup. Nested safety
        // rendering, edit-mode disabled attributes, and native details state are owned by their controls.
        // A missing/replaced category list still forces recovery if an error renderer replaced this host.
        const snapshotChanged = previousSnapshot?.generated !== normalizedDesiredMarkup;
        const mustReplace = previousIdentity !== identity.key || snapshotChanged || !intactCategoryStructure;
        if (mustReplace) host.innerHTML = markup;
        host.querySelectorAll('.intake-profile-missing[data-missing-category]').forEach(details => {
            const stateKey = `missing:${details.dataset.missingCategory}`;
            if (missingDisclosureState.has(stateKey) && details.open !== missingDisclosureState.get(stateKey)) {
                details.open = missingDisclosureState.get(stateKey);
            }
        });
        host.querySelectorAll('.intake-profile-optional[data-optional-category]').forEach(details => {
            const stateKey = `optional:${details.dataset.optionalCategory}`;
            if (missingDisclosureState.has(stateKey) && details.open !== missingDisclosureState.get(stateKey)) {
                details.open = missingDisclosureState.get(stateKey);
            }
        });
        if (host.dataset.careCategoryCardsBound !== 'true') {
            host.dataset.careCategoryCardsBound = 'true';
            host.addEventListener('click', event => {
                const button = event.target instanceof Element ? event.target.closest('[data-profile-subtab]') : null;
                if (!button || !host.contains(button)) return;
                event.preventDefault();
                event.stopPropagation();
                switchDirectoryProfileSubTab(card, button.dataset.profileSubtab, true);
            });
        }

        if (selectedSubTab || initialized) switchDirectoryProfileSubTab(card, selectedSubTab);

        renderDirectoryCareProfile(
            card,
            record?.limitedCare ? record :
            careRiskRecordsCache[
                card.dataset.stayKey
            ] ||
            directorySummaryRecordsCache[
                card.dataset.stayKey
            ] ||
            belongingsRecordsCache[
                card.dataset.stayKey
            ] || null
        );

        restoreDirectoryProfileEditDraft(card, { checkConflict: true });

        if (typeof renderDirectoryCareBrief === 'function') {
            renderDirectoryCareBrief(card);
        }

        applyDirectoryProfileEditMode(card);
        directoryIntakeRenderSnapshots.set(host, { identity: identity.key, generated: normalizedDesiredMarkup, disclosures: Array.from(missingDisclosureState.entries()) });
    }


    function renderDirectoryCareProfile(card, record) {
        const host =
            card.querySelector(
                '[data-directory-profile-care]'
            );

        if (!host) return;
        if (record?.limitedCare) {
            setDirectorySummaryHtml(host, '<div class="intake-profile-empty">Safety status unavailable</div>', 'directoryProfileSafetyGeneratedHtml');
            const summary = host.closest('[data-care-category]')?.querySelector('[data-care-category-summary="safety"]');
            if (summary) {
                setDirectorySummaryText(summary, 'Safety status unavailable');
                setDirectorySummaryData(summary, 'state', 'unknown');
            }
            return;
        }

        const riskFlags =
            record &&
            record.riskFlags &&
            typeof record.riskFlags === 'object'
                ? record.riskFlags
                : {};

        const riskFlagsHtml =
            CARE_SAFETY_FLAGS
                .map(flag => `
                    <label class="care-risk-option ${escapeDashboardHtml(flag.className)}">
                        <input
                            type="checkbox"
                            data-care-risk-flag="${escapeDashboardHtml(flag.key)}"
                            ${riskFlags[flag.key] ? 'checked' : ''}>
                        <span class="care-risk-icon" aria-hidden="true">${window.PALZ_ICONS?.svg(flag.brandIcon) || escapeDashboardHtml(flag.icon)}</span>
                        <span class="care-risk-label">${escapeDashboardHtml(flag.label)}</span>
                    </label>
                `)
                .join('');

        setDirectorySummaryHtml(host, `
            <div class="care-profile-compact">
                <div class="care-risk-section-heading">
                    <div>
                        <strong>Active safety alerts</strong>
                        <span>Use these flags to keep important risks visible to the team.</span>
                    </div>
                </div>

                <div class="care-risk-grid">
                    ${riskFlagsHtml}
                </div>
            </div>
        `, 'directoryProfileSafetyGeneratedHtml');

        const safetySummary = host.closest('[data-care-category]')?.querySelector('[data-care-category-summary="safety"]');
        const stayKey = String(card.dataset.stayKey || card.dataset.directoryStayKey || '').trim();
        const savedSafetyRecord = careRiskRecordsCache[stayKey] || directorySummaryRecordsCache[stayKey] || belongingsRecordsCache[stayKey] || (record?.riskFlags ? record : null);
        const safetyState = record?.limitedCare || directorySafetyReadFailures.has(stayKey) ? 'error' : savedSafetyRecord?.riskFlags && typeof savedSafetyRecord.riskFlags === 'object' ? 'saved' : 'loading';
        if (safetySummary) {
            const summary = directoryCareCategorySummary('safety', {}, 'saved', savedSafetyRecord, safetyState);
            setDirectorySummaryText(safetySummary, summary.text);
            setDirectorySummaryData(safetySummary, 'state', summary.state);
        }

        restoreDirectoryProfileEditDraft(card, { checkConflict: true });
        applyDirectoryProfileEditMode(card);
    }


    function renderDirectoryBelongings(card, record) {
        const host =
            card.querySelector(
                '[data-directory-belongings]'
            );

        if (!host) return;

        const details =
            host.closest(
                '[data-directory-detail="belongings"]'
            );

        const checklistWasOpen = !!host.querySelector('[data-belongings-checklist-details]')?.open;
        const photoToolsWereOpen = !!card.querySelector('[data-belongings-photo-tools-details]')?.open;
        const photoNote = card.querySelector('[data-belongings-photo-label]')?.value || '';
        const draftBeforeRender = belongingsItemDrafts.get(directoryProfileEditKey(card));
        const draftIsDirty = !!draftBeforeRender && !belongingsItemsEqual(draftBeforeRender.values, draftBeforeRender.initial);

        if (details) {
            details.dataset.detailLoaded =
                'true';
        }

        record =
            record || {
                items: {},
                photos: [],
                riskFlags: {},
                dogPhoto: null
            };

        const stayKey = String(
            card.dataset.stayKey ||
            card.dataset.directoryStayKey ||
            ''
        );

        renderDirectoryCareProfile(
            card,
            careRiskRecordsCache[stayKey] ||
            directorySummaryRecordsCache[stayKey] ||
            record
        );

        const itemsHtml =
            BELONGINGS_ITEMS
                .map(item => {
                    const saved =
                        record.items?.[item.key] ||
                        {};

                    return `
                        <div class="belongings-item-row">
                            <label class="belongings-item-label">
                                <input
                                    type="checkbox"
                                    data-belongings-item-present="${escapeDashboardHtml(item.key)}"
                                    ${saved.present ? 'checked' : ''}>
                                <span>${escapeDashboardHtml(item.label)}</span>
                            </label>
                            <input
                                type="text"
                                class="belongings-description"
                                data-belongings-item-description="${escapeDashboardHtml(item.key)}"
                                value="${escapeDashboardHtml(saved.description || '')}"
                                placeholder="${escapeDashboardHtml(item.placeholder)}">
                        </div>
                    `;
                })
                .join('');

        const savedItems = record.items || {};
        const presentItems = BELONGINGS_ITEMS.filter(item => savedItems[item.key]?.present);
        const presentCount = presentItems.length;
        const recordedItems = BELONGINGS_ITEMS.filter(item => savedItems[item.key]?.present || String(savedItems[item.key]?.description || '').trim());
        const belongingsSummaryHtml = recordedItems.length
            ? `<ul class="belongings-summary-list">${recordedItems.map(item => {
                const description = String(savedItems[item.key]?.description || '').trim();
                const state = savedItems[item.key]?.present ? 'Present' : 'Not marked present';
                return `<li><strong>${escapeDashboardHtml(item.label)}</strong><span class="belongings-summary-state">${state}</span>${description ? `<span>${escapeDashboardHtml(description)}</span>` : ''}</li>`;
            }).join('')}</ul>`
            : `<p class="belongings-summary-empty">${card.dataset.v1082PastStay === 'true' ? 'No items were saved for this visit.' : 'No items saved. Use Edit checklist to record belongings.'}</p>`;

        const photos =
            Array.isArray(record.photos)
                ? record.photos
                : [];

        const photosHtml =
            photos.length
                ? photos
                    .map(photo => `
                        <div class="belongings-photo-card">
                            <button
                                type="button"
                                class="belongings-photo-delete"
                                data-delete-belongings-photo="${escapeDashboardHtml(photo.id || '')}"
                                title="Delete photo">×</button>
                            <a
                                href="${escapeDashboardHtml(photo.driveUrl || photo.previewUrl || '#')}"
                                target="_blank"
                                rel="noopener noreferrer">
                                <img
                                    src="${escapeDashboardHtml(photo.previewUrl || '')}"
                                    alt="${escapeDashboardHtml(photo.label || 'Belongings photo')}"
                                    loading="lazy">
                            </a>
                            <div class="belongings-photo-caption">
                                ${escapeDashboardHtml(photo.label || 'Belongings photo')}
                            </div>
                        </div>
                    `)
                    .join('')
                : `
                    <div class="belongings-photo-status belongings-photo-empty">
                        ${card.dataset.v1082PastStay === 'true' ? 'No belongings photos were saved for this visit.' : 'No belongings photos saved. Use Add Photos to add one.'}
                    </div>
                `;

        host.innerHTML = `
            <div class="directory-belongings-section">
                <section class="belongings-saved-summary" data-belongings-summary aria-label="Saved belongings summary">
                    <h4>Saved items</h4>
                    <p data-belongings-summary-count>${presentCount} marked present · ${BELONGINGS_ITEMS.length} checklist items</p>
                    ${belongingsSummaryHtml}
                </section>

                <div data-return-checklist></div>
                <details class="belongings-edit-disclosure" data-belongings-checklist-details>
                    <summary data-belongings-checklist-summary>Edit checklist · ${presentCount} marked present</summary>
                    <div class="belongings-item-section-heading">
                        <div>
                            <strong>Belongings Checklist</strong>
                            <span>Tick what arrived and add a short note only where needed.</span>
                        </div>
                    </div>
                    <div class="belongings-item-list">${itemsHtml}</div>
                    <div class="directory-profile-save-bar directory-belongings-save-bar">
                        <button type="button" class="belongings-save-btn" data-save-belongings>Save Belongings</button>
                        <button type="button" class="belongings-save-btn" data-discard-belongings-draft>Discard draft</button>
                    </div>
                </details>

                <details class="belongings-photo-tools-disclosure" data-belongings-photo-tools-details>
                    <summary>Add belongings photos</summary>
                    <div class="belongings-photo-upload-card">
                        <div class="belongings-photo-upload-copy">
                            <strong>Belongings Photos</strong>
                            <span>Add several photos from your library in one selection, or use the camera.</span>
                        </div>

                        <input
                            type="text"
                            class="belongings-description belongings-photo-note"
                            data-belongings-photo-label
                            aria-label="Optional note for this group of belongings photos"
                            placeholder="Optional note for this group of photos">

                        <div class="belongings-actions belongings-actions-compact">
                            <button type="button" class="belongings-camera-btn" data-take-belongings-photo>Take Photo</button>
                            <button type="button" class="belongings-upload-btn" data-upload-belongings-photo>Add Photos</button>

                            <input type="file" accept="image/*" data-belongings-photo-input multiple hidden>
                        </div>

                    </div>
                </details>

                <div class="belongings-photo-feedback" aria-label="Photo upload status">
                    <div class="belongings-photo-status" data-belongings-photo-status role="status" aria-live="polite" aria-atomic="true"></div>
                    <button type="button" data-confirm-hosted-photo hidden>Check whether photo was saved</button>
                </div>

                <div class="belongings-photo-gallery">
                    ${photosHtml}
                </div>

                <div class="directory-profile-edit-status is-clean" data-belongings-edit-status role="status" aria-live="polite" aria-atomic="true">No unsaved belongings changes.</div>
            </div>
        `;
        mountBelongingsReturns(host.querySelector('[data-return-checklist]'), {
            stayId:card.dataset.directoryStayId, dogId:card.dataset.directoryDogId, stayKey
        }, card.dataset.v1082PastStay === 'true');
        host.querySelector('[data-belongings-checklist-details]').open = checklistWasOpen || draftIsDirty;
        host.querySelector('[data-belongings-photo-tools-details]').open = photoToolsWereOpen;
        restoreBelongingsItemDraft(card, record.items || {});
        if (uncertainBelongingsPhotoUploads.has(stayKey)) {
            setBelongingsUploadCheckVisible(card, true);
        }
        const hostedCheck = card.querySelector('[data-confirm-hosted-photo]');
        if (hostedCheck) hostedCheck.hidden = !hostedPendingPhotoConfirmations.has(stayKey);
        syncHostedPhotoSessionControls();
    }


    function renderDirectoryOperationalSections(
        stayKey,
        record
    ) {
        const card =
            Array.from(
                document.querySelectorAll(
                    '.directory-card[data-directory-stay-key]'
                )
            )
            .find(item =>
                String(
                    item.dataset
                        .directoryStayKey ||
                    ''
                ) ===
                String(
                    stayKey || ''
                )
            );

        if (!card) return;

        const normalized =
            record || {
                stayKey,
                items: {},
                photos: [],
                riskFlags: {},
                dogPhoto: null,
                intakeAttributes: {}
            };

        renderDirectoryIntakeAttributes(
            card,
            normalized
        );

        renderDirectoryBelongings(
            card,
            normalized
        );
    }

    function collectIntakeAttributes(card) {
        const attributes = {};

        card
            .querySelectorAll(
                '[data-intake-attribute]'
            )
            .forEach(control => {
                const key =
                    String(
                        control.dataset
                            .intakeAttribute ||
                        ''
                    ).trim();

                if (!key) return;

                attributes[key] =
                    String(
                        control.value || ''
                    ).trim();
            });

        return attributes;
    }

    function hasMeaningfulProfileText(value) {
        const text =
            String(
                value || ''
            )
                .trim()
                .toLowerCase();

        return !!text &&
            ![
                'no',
                'none',
                'nil',
                'n/a',
                'na',
                'not applicable',
                'none known'
            ].includes(text);
    }

    function syncPositiveCareFlagsFromIntake(
        card,
        attributes
    ) {
        const shouldEnable = {
            escapeRisk:
                String(
                    attributes.escapeAttempts ||
                    ''
                ).toLowerCase() ===
                    'yes',
            foodAllergy:
                hasMeaningfulProfileText(
                    attributes.foodAllergies
                ),
            medicated:
                hasMeaningfulProfileText(
                    attributes.medicationInstructions
                ),
            separationAnxiety:
                String(
                    attributes.separationAnxiety ||
                    ''
                ).toLowerCase() ===
                    'yes',
            weightManagement:
                String(
                    attributes.weightManagement ||
                    ''
                ).toLowerCase() ===
                    'yes'
        };

        Object.entries(
            shouldEnable
        ).forEach(([key, enabled]) => {
            if (!enabled) return;

            const checkbox =
                card.querySelector(
                    `[data-care-risk-flag="${key}"]`
                );

            if (checkbox) {
                checkbox.checked = true;
            }
        });
    }


    async function loadBelongingsDashboard(options = {}) {
        /*
         * Backwards-compatible alias retained for older callbacks.
         * Belongings are now rendered inside Guest Directory & Care.
         */
        await hydrateDirectoryDogPhotos({
            force:
                options.force === true
        });
    }

    function formatStayDateShort(dateStr) {
        const date = new Date(dateStr + 'T00:00:00');
        if (isNaN(date.getTime())) return dateStr;
        return date.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
    }

    function renderBelongingsDashboard(stays, loadError = '') {
        // Legacy compatibility alias. Belongings now render inside Guest Directory & Care.
        document
            .querySelectorAll(
                '.directory-card[data-directory-stay-key]'
            )
            .forEach(card => {
                const stayKey =
                    card.dataset
                        .directoryStayKey;

                renderDirectoryOperationalSections(
                    stayKey,
                    belongingsRecordsCache[
                        stayKey
                    ] || null
                );
            });
    }

    function collectBelongingsItems(card) {
        const items = {};
        BELONGINGS_ITEMS.forEach(item => {
            const present = card.querySelector(`[data-belongings-item-present="${item.key}"]`)?.checked || false;
            const description = card.querySelector(`[data-belongings-item-description="${item.key}"]`)?.value.trim() || '';
            items[item.key] = { present, description };
        });
        return items;
    }

    function belongingsItemsEqual(left, right) {
        return JSON.stringify(left || {}) === JSON.stringify(right || {});
    }

    function updateBelongingsSavedSummary(card, savedItems) {
        const summary = card?.querySelector('[data-belongings-summary]');
        if (!summary) return;
        const presentItems = BELONGINGS_ITEMS.filter(item => savedItems?.[item.key]?.present);
        const recordedItems = BELONGINGS_ITEMS.filter(item => savedItems?.[item.key]?.present || String(savedItems?.[item.key]?.description || '').trim());
        const count = summary.querySelector('[data-belongings-summary-count]');
        if (count) count.textContent = `${presentItems.length} marked present · ${BELONGINGS_ITEMS.length} checklist items`;
        const editSummary = card.querySelector('[data-belongings-checklist-summary]');
        if (editSummary) editSummary.textContent = `Edit checklist · ${presentItems.length} marked present`;
        const content = recordedItems.length
            ? recordedItems.map(item => {
                const row = document.createElement('li');
                const name = document.createElement('strong');
                const state = document.createElement('span');
                name.textContent = item.label;
                state.className = 'belongings-summary-state';
                state.textContent = savedItems[item.key]?.present ? 'Present' : 'Not marked present';
                row.append(name, state);
                const description = String(savedItems[item.key]?.description || '').trim();
                if (description) { const note = document.createElement('span'); note.textContent = description; row.append(note); }
                return row;
            })
            : null;
        let list = summary.querySelector('.belongings-summary-list');
        if (content) {
            if (!list) { list = document.createElement('ul'); list.className = 'belongings-summary-list'; summary.querySelector('.belongings-summary-empty')?.replaceWith(list); }
            list.replaceChildren(...content);
        } else {
            list?.remove();
            if (!summary.querySelector('.belongings-summary-empty')) {
                const empty = document.createElement('p');
                empty.className = 'belongings-summary-empty';
                empty.textContent = 'No items saved. Use Edit checklist to record belongings.';
                summary.append(empty);
            }
        }
    }

    function restoreBelongingsItemDraft(card, savedItems) {
        const key = directoryProfileEditKey(card);
        let state = belongingsItemDrafts.get(key);
        const rendered = Object.fromEntries(BELONGINGS_ITEMS.map(item => {
            const value = savedItems?.[item.key] || {};
            return [item.key, { present: !!value.present, description: String(value.description || '') }];
        }));
        if (!state) {
            state = { initial: JSON.parse(JSON.stringify(rendered)), values: JSON.parse(JSON.stringify(rendered)), photoLabel: card.querySelector('[data-belongings-photo-label]')?.value || '', identity: getDirectoryProfileEditIdentity(card), conflict: false, failed: false, saving: false };
            state.initialPhotoLabel = state.photoLabel;
            belongingsItemDrafts.set(key, state);
        } else {
            for (const item of BELONGINGS_ITEMS) {
                const actual = rendered[item.key] || { present: false, description: '' };
                const original = state.initial[item.key] || { present: false, description: '' };
                const draft = state.values[item.key] || original;
                if ((actual.present !== original.present || String(actual.description || '') !== String(original.description || '')) &&
                    (actual.present !== draft.present || String(actual.description || '') !== String(draft.description || ''))) state.conflict = true;
            }
        }
        if (Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).filter(candidate => directoryProfileEditKey(candidate) === key).length !== 1 || directoryProfileEditIdentityConflicts(state.identity, getDirectoryProfileEditIdentity(card))) state.conflict = true;
        BELONGINGS_ITEMS.forEach(item => {
            const present = card.querySelector(`[data-belongings-item-present="${item.key}"]`);
            const description = card.querySelector(`[data-belongings-item-description="${item.key}"]`);
            if (present) present.checked = !!state.values[item.key]?.present;
            if (description) description.value = state.values[item.key]?.description || '';
        });
        const photoLabel = card.querySelector('[data-belongings-photo-label]');
        if (photoLabel) photoLabel.value = state.photoLabel || '';
        updateBelongingsItemDraftFeedback(card);
    }

    function updateBelongingsItemDraftFeedback(card, message) {
        const status = card?.querySelector('[data-belongings-edit-status]');
        const state = belongingsItemDrafts.get(directoryProfileEditKey(card));
        const save = card?.querySelector('[data-save-belongings]');
        const discard = card?.querySelector('[data-discard-belongings-draft]');
        if (!state) return;
        const itemDirty = !belongingsItemsEqual(collectBelongingsItems(card), state.initial);
        const photoLabelDirty = (card?.querySelector('[data-belongings-photo-label]')?.value || '') !== (state.initialPhotoLabel || '');
        const dirty = itemDirty || photoLabelDirty;
        if (status) {
            status.textContent = message || (state.conflict ? 'This stay changed or is ambiguous. Draft retained; discard it before saving.' : state.saving ? 'Saving belongings…' : state.failed ? (state.failureMessage || 'Save failed. Your draft is still here. Try again or discard it.') : itemDirty && photoLabelDirty ? 'Unsaved belongings changes. Photo note ready for your next upload.' : itemDirty ? 'Unsaved belongings changes.' : photoLabelDirty ? 'Photo note ready for your next upload.' : 'No unsaved belongings changes.');
            status.className = `directory-profile-edit-status${state.conflict || state.failed ? ' is-error' : state.saving ? ' is-saving' : dirty ? ' is-unsaved' : ' is-clean'}`;
        }
        if (save) save.disabled = state.saving || state.conflict || !itemDirty;
        if (discard) { discard.disabled = state.saving; discard.hidden = !dirty && !state.conflict && !state.failed; }
        card?.querySelectorAll('[data-belongings-item-present], [data-belongings-item-description]').forEach(control => { control.disabled = !!state.saving || !!state.conflict; });
    }

    function handleBelongingsItemDraftInput(event) {
        const control = event.target?.closest?.('[data-belongings-item-present], [data-belongings-item-description], [data-belongings-photo-label]');
        if (!control) return;
        const card = control.closest('.directory-card');
        const state = belongingsItemDrafts.get(directoryProfileEditKey(card));
        if (!state || state.saving || state.conflict) return;
        state.values = collectBelongingsItems(card);
        state.photoLabel = card.querySelector('[data-belongings-photo-label]')?.value || '';
        state.failed = false;
        updateBelongingsItemDraftFeedback(card);
    }

    function discardBelongingsItemDraft(card) {
        if (!card) return;
        const key = directoryProfileEditKey(card);
        belongingsItemDrafts.delete(key);
        const record = directoryBelongingsDetailCache[key] || belongingsRecordsCache[key] || { items: {} };
        renderDirectoryBelongings(card, record);
        const photoLabel = card.querySelector('[data-belongings-photo-label]');
        if (photoLabel) photoLabel.value = '';
        const fresh = belongingsItemDrafts.get(key);
        if (fresh) { fresh.photoLabel = ''; fresh.initialPhotoLabel = ''; }
        updateBelongingsItemDraftFeedback(card, 'Draft discarded. Saved belongings restored.');
    }

    function collectCareSafetyFlags(card) {
        const riskFlags = {};

        CARE_SAFETY_FLAGS.forEach(flag => {
            riskFlags[flag.key] =
                card.querySelector(`[data-care-risk-flag="${flag.key}"]`)?.checked || false;
        });

        return riskFlags;
    }

    function getBelongingsCardPayload(card) {
        const profileDetails =
            card.querySelector(
                '[data-directory-detail="profile"]'
            );

        const belongingsDetails =
            card.querySelector(
                '[data-directory-detail="belongings"]'
            );

        const profileLoaded =
            profileDetails?.dataset.detailLoaded ===
                'true';

        const belongingsLoaded =
            belongingsDetails?.dataset.detailLoaded ===
                'true';

        const intakeAttributes =
            profileLoaded
                ? collectIntakeAttributes(card)
                : undefined;

        if (profileLoaded) {
            syncPositiveCareFlagsFromIntake(
                card,
                intakeAttributes
            );
        }

        const payload = {
            stayKey: card.dataset.stayKey,
            dogName: card.dataset.dogName,
            startDate: card.dataset.startDate,
            endDate: card.dataset.endDate,
            riskFlags:
                collectCareSafetyFlags(card)
        };

        if (belongingsLoaded) {
            payload.items =
                collectBelongingsItems(card);
        }

        if (profileLoaded) {
            payload.intakeAttributes =
                intakeAttributes;
        }

        return payload;
    }

    function isCareSaveRecoveryContextCurrent(card, stayKey, identity) {
        if (!card || card.isConnected === false || directoryProfileEditKey(card) !== stayKey) return false;
        const matches = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(candidate => directoryProfileEditKey(candidate) === stayKey);
        return matches.length === 1 &&
            (!identity.readCacheKey || getDirectoryProfileReadIdentity(card).cacheKey === identity.readCacheKey) &&
            !directoryProfileEditIdentityConflicts(identity, getDirectoryProfileEditIdentity(card));
    }

    async function refreshSavedCareViewsReadOnly(card, payload, profileEdit, stayKey, identity) {
        if (!isCareSaveRecoveryContextCurrent(card, stayKey, identity)) throw new Error('The selected stay changed. Open that stay again to refresh it.');
        const refreshProfile = !!(profileEdit || payload.intakeAttributes);
        const refreshBelongings = !!payload.items;
        if (refreshProfile) {
            const result = await window.WAFFLE_CARE_PROFILE_READS?.read(card, { force: true });
            if (result?.identityMismatch || result?.offlineFallback || result?.superseded || result?.data?.result === 'error' || !result?.data?.record || result.data.record.resolution?.status === 'not_found') {
                throw new Error('Saved care details could not be read from the server.');
            }
            if (!isCareSaveRecoveryContextCurrent(card, stayKey, identity)) throw new Error('The selected stay changed. Open that stay again to refresh it.');
            const details = card.querySelector('[data-directory-detail="profile"]');
            if (details) await loadDirectoryProfileDetail(card, details);
        }
        if (refreshBelongings) {
            const result = await window.WAFFLE_CARE_BELONGINGS_READS?.read(card, { force: true });
            if (result?.identityMismatch || result?.offlineFallback || result?.superseded || result?.data?.result === 'error' || !result?.data?.record || result.data.record.identityResolution?.status === 'not_found') {
                throw new Error('Saved belongings details could not be read from the server.');
            }
            if (!isCareSaveRecoveryContextCurrent(card, stayKey, identity)) throw new Error('The selected stay changed. Open that stay again to refresh it.');
            const details = card.querySelector('[data-directory-detail="belongings"]');
            if (details) await loadDirectoryBelongingsDetail(card, details);
        }
    }

    function appendCareSaveRefreshRetry(status, card, payload, profileEdit, stayKey, identity) {
        if (!status || typeof document === 'undefined' || typeof status.append !== 'function') return;
        const brief = profileEdit ? card.querySelector('[data-directory-care-brief]') : null;
        if (brief) {
            let notice = brief.querySelector('[data-care-save-recovery]');
            if (!notice) {
                notice = document.createElement('div');
                notice.dataset.careSaveRecovery = '';
                notice.className = 'directory-profile-edit-status is-success directory-care-save-recovery';
                notice.setAttribute('role', 'status');
                notice.setAttribute('aria-live', 'polite');
                brief.append(notice);
            }
            notice.textContent = status.textContent;
            status = notice;
        }
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'directory-profile-refresh-retry';
        retry.textContent = 'Retry refresh';
        if (retry.style) retry.style.minHeight = '44px';
        const message = document.createElement('span');
        message.textContent = status.textContent;
        status.replaceChildren(message, retry);
        retry.addEventListener('click', async () => {
            if (retry.disabled || !isCareSaveRecoveryContextCurrent(card, stayKey, identity)) return;
            retry.disabled = true;
            message.textContent = 'Your changes were saved to the shared Care record. Refreshing its details…';
            try {
                await refreshSavedCareViewsReadOnly(card, payload, profileEdit, stayKey, identity);
                if (!isCareSaveRecoveryContextCurrent(card, stayKey, identity) || retry.isConnected === false) return;
                message.textContent = 'Your changes were saved to the shared Care record. Care details refreshed.';
                status.className = 'directory-profile-edit-status is-success';
                retry.remove();
                status.tabIndex = -1;
                status.focus?.({ preventScroll: true });
            } catch (_) {
                if (!isCareSaveRecoveryContextCurrent(card, stayKey, identity) || retry.isConnected === false) return;
                message.textContent = 'Your changes were saved to the shared Care record. The refresh is still unavailable.';
                retry.disabled = false;
            }
        });
        status.append(retry);
    }

    async function saveBelongingsCard(card, button) {
        if (!card || !button) return;

        const profileEdit = !!button.closest('[data-directory-main-panel="profile"]');
        const belongingsState = !profileEdit ? belongingsItemDrafts.get(directoryProfileEditKey(card)) : null;
        if (belongingsState) {
            const key = directoryProfileEditKey(card);
            const unique = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).filter(candidate => directoryProfileEditKey(candidate) === key).length === 1;
            if (!unique || directoryProfileEditIdentityConflicts(belongingsState.identity, getDirectoryProfileEditIdentity(card))) belongingsState.conflict = true;
            if (belongingsState.conflict || belongingsItemsEqual(collectBelongingsItems(card), belongingsState.initial)) {
                updateBelongingsItemDraftFeedback(card);
                return;
            }
            belongingsState.saving = true;
            updateBelongingsItemDraftFeedback(card);
        }
        const profileKey = directoryProfileEditKey(card);
        const editState = profileEdit ? directoryProfileEditDrafts.get(profileKey) : null;
        if (profileEdit && editState?.queued) {
            updateDirectoryProfileEditFeedback(card);
            return;
        }
        if (profileEdit && editState) {
            validateDirectoryProfileEditContext(card, editState);
            if (editState.conflict) updateDirectoryProfileEditFeedback(card);
        }
        if (card.dataset.profileSaving === 'true' || (profileEdit && (!editState || editState.conflict || !directoryProfileEditIsDirty(card, editState)))) return;

        const originalText = button.innerText;
        let recoveryError = null;
        let savedPayload = null;
        button.disabled = true;
        button.innerText = '⏳ Saving...';
        const saveStayKey = directoryProfileEditKey(card);
        const saveReadIdentity = getDirectoryProfileReadIdentity(card);
        const saveIdentity = { ...getDirectoryProfileEditIdentity(card), readCacheKey: saveReadIdentity.cacheKey };
        const saveIdentityCard = { dataset: { ...card.dataset } };
        let cardContextChanged = false;
        const saveContextIsCurrent = () => isCareSaveRecoveryContextCurrent(card, saveStayKey, saveIdentity);
        if (profileEdit) {
            editState.saving = true;
            card.dataset.profileSaving = 'true';
            applyDirectoryProfileEditMode(card);
            updateDirectoryProfileEditFeedback(card);
        }
        let serverSaved = false;

        try {
            const payload = getBelongingsCardPayload(card);
            savedPayload = payload;
            if (belongingsState) {
                const key = directoryProfileEditKey(card);
                const unique = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).filter(candidate => directoryProfileEditKey(candidate) === key).length === 1;
                if (!unique || directoryProfileEditIdentityConflicts(belongingsState.identity, getDirectoryProfileEditIdentity(card)) || payload.stayKey !== card.dataset.stayKey) {
                    belongingsState.conflict = true;
                    throw new Error('This stay changed or is ambiguous. Your draft is retained.');
                }
            }
            if (profileEdit && editState && typeof window.v108QueueAll === 'function') {
                const queuedEntries = await window.v108QueueAll();
                if (!saveContextIsCurrent()) {
                    cardContextChanged = true;
                    return;
                }
                const existingQueueEntry = queuedEntries.find(entry =>
                    entry?.payload?.action === 'save_belongings' && entry.payload.stayKey === payload.stayKey
                );
                if (existingQueueEntry) {
                    const mutationId = String(existingQueueEntry.payload?.clientMutationId || existingQueueEntry.id || 'unavailable');
                    editState.queued = true;
                    editState.clientMutationId = mutationId;
                    editState.queuedPayload = Object.freeze({ ...existingQueueEntry.payload });
                    editState.queuedIdentity = Object.freeze({ ...saveIdentity });
                    editState.queuedDraftMatches = false;
                    editState.legacyQueueMatch = true;
                    editState.saving = false;
                    card.dataset.profileSaving = 'false';
                    updateDirectoryProfileEditFeedback(card);
                    button.innerText = 'Queued on this device';
                    return;
                }
            }
            const saveReceipt = await sendPayloadToAppsScript({ action: 'save_belongings', ...payload });
            if (saveReceipt?.queued === true) {
                const mutationId = String(saveReceipt.clientMutationId || saveReceipt.queueId || saveReceipt.id || '').trim();
                if (profileEdit && editState) {
                    editState.queued = true;
                    editState.clientMutationId = mutationId || 'unavailable';
                    editState.queuedPayload = Object.freeze({ ...payload, clientMutationId: mutationId });
                    editState.queuedIdentity = Object.freeze({ ...saveIdentity });
                    editState.queuedDraftMatches = true;
                    editState.legacyQueueMatch = false;
                    editState.saving = false;
                    cardContextChanged = !saveContextIsCurrent();
                    if (!cardContextChanged) {
                        card.dataset.profileSaving = 'false';
                        updateDirectoryProfileEditFeedback(card);
                        button.innerText = 'Queued on this device';
                    }
                    return;
                }
                throw new Error(`The response says this save was queued${mutationId ? ` (ID ${mutationId})` : ''}; the shared Care record is not confirmed. Check Pending Sync before trying again.`);
            }
            serverSaved = true;
            cardContextChanged = !saveContextIsCurrent();
            window.WAFFLE_CARE_BELONGINGS_READS?.invalidate(saveIdentityCard);
            if (profileEdit) window.WAFFLE_CARE_PROFILE_INVALIDATE?.(saveIdentityCard);

            belongingsRecordsCache[payload.stayKey] = {
                ...(belongingsRecordsCache[payload.stayKey] || {}),
                stayKey: payload.stayKey,
                dogName: payload.dogName,
                startDate: payload.startDate,
                endDate: payload.endDate,
                ...(payload.items
                    ? {
                        items:
                            payload.items
                      }
                    : {}),
                riskFlags: payload.riskFlags,
                ...(payload.intakeAttributes
                    ? {
                        intakeAttributes:
                            payload.intakeAttributes,
                        intakeAttributesSource:
                            'Web App'
                      }
                    : {}),
                photos: belongingsRecordsCache[payload.stayKey]?.photos || [],
                dogPhoto: belongingsRecordsCache[payload.stayKey]?.dogPhoto || null
            };

            careRiskRecordsCache[payload.stayKey] = {
                ...(careRiskRecordsCache[payload.stayKey] || {}),
                stayKey: payload.stayKey,
                dogName: payload.dogName,
                riskFlags: payload.riskFlags
            };

            const savedProfileIdentity = saveReadIdentity;
            if (directoryProfileDetailCache[savedProfileIdentity.cacheKey]) {
                directoryProfileDetailCache[savedProfileIdentity.cacheKey] = mergeDirectoryCareRecordWithServerTimestamp(
                    directoryProfileDetailCache[savedProfileIdentity.cacheKey],
                    ''
                );
            }

            directoryBelongingsDetailCache[
                payload.stayKey
            ] = {
                ...(directoryBelongingsDetailCache[
                    payload.stayKey
                ] || {}),
                stayKey: payload.stayKey,
                dogName: payload.dogName,
                startDate: payload.startDate,
                endDate: payload.endDate,
                ...(payload.items
                    ? {
                        items:
                            payload.items
                      }
                    : {}),
                riskFlags: payload.riskFlags,
                photos:
                    belongingsRecordsCache[
                        payload.stayKey
                    ]?.photos ||
                    [],
                dogPhoto:
                    belongingsRecordsCache[
                        payload.stayKey
                    ]?.dogPhoto ||
                    null
            };

            if (!cardContextChanged && payload.items) updateBelongingsSavedSummary(card, payload.items);

            if (payload.intakeAttributes) {
                const profileIdentity = saveReadIdentity;
                if (profileIdentity.hasStableIds) {
                    // save_belongings still writes through the legacy key API;
                    // force a fresh identity-scoped profile read after that save.
                    delete directoryProfileDetailCache[profileIdentity.cacheKey];
                } else {
                    directoryProfileDetailCache[payload.stayKey] = {
                        ...mergeDirectoryCareRecordWithServerTimestamp(directoryProfileDetailCache[payload.stayKey], ''),
                        stayKey: payload.stayKey,
                        dogName: payload.dogName,
                        intakeAttributes: payload.intakeAttributes,
                        intakeAttributesSource: 'Web App'
                    };
                }
            }

            if (!cardContextChanged) {
                renderDirectoryCareBrief(card);
                renderCareRiskDashboard(
                    getCurrentBoardingStays(
                        localStorage.getItem('boardingDataCache') || ''
                    )
                );
            }

            await invalidateWaffleClientCaches(
                [
                    'directory',
                    'audit'
                ]
            );

            cardContextChanged = !saveContextIsCurrent();
            if (cardContextChanged) return;

            button.innerText = '✅ Saved';

            if (profileEdit) {
                directoryProfileEditDrafts.delete(profileKey);
                card.dataset.profileSaving = 'false';
                setDirectoryProfileEditMode(
                    card,
                    false
                );
                const status = card.querySelector('[data-directory-profile-edit-status]');
                if (status) {
                    status.textContent = 'Saved to the shared Care record. Its update time is shown in Care essentials when available.';
                    status.className = 'directory-profile-edit-status is-success';
                }
            }
            if (belongingsState) {
                belongingsState.initial = JSON.parse(JSON.stringify(payload.items || {}));
                belongingsState.values = JSON.parse(JSON.stringify(payload.items || {}));
                belongingsState.saving = false;
                belongingsState.failed = false;
                belongingsState.failureMessage = '';
                const status = card.querySelector('[data-belongings-edit-status]');
                updateBelongingsItemDraftFeedback(card, 'Belongings saved to the shared Care record.');
            }

            setTimeout(() => { if (saveContextIsCurrent()) button.innerText = originalText; }, 1800);
        } catch (error) {
            console.error(error);
            cardContextChanged = !saveContextIsCurrent();
            if (profileEdit && serverSaved && !cardContextChanged) {
                recoveryError = error;
                directoryProfileEditDrafts.delete(profileKey);
                card.dataset.profileSaving = 'false';
                setDirectoryProfileEditMode(card, false);
                const status = card.querySelector('[data-directory-profile-edit-status]');
                if (status) {
                    status.textContent = 'Saved to the shared Care record. Its update time is shown in Care essentials when available; refresh the profile if other views look out of date.';
                    status.className = 'directory-profile-edit-status is-success';
                }
                button.innerText = '✅ Saved';
            } else if (profileEdit && !cardContextChanged) {
                editState.saving = false;
                editState.failed = true;
                editState.failureMessage = `Save failed. Your draft is still here. ${error.message || String(error)}`;
                card.dataset.profileSaving = 'false';
                updateDirectoryProfileEditFeedback(card);
            } else if (belongingsState && serverSaved && !cardContextChanged) {
                recoveryError = error;
                belongingsState.initial = JSON.parse(JSON.stringify(savedPayload?.items || {}));
                belongingsState.values = JSON.parse(JSON.stringify(belongingsState.initial));
                belongingsState.saving = false;
                belongingsState.failed = false;
                updateBelongingsItemDraftFeedback(card, 'Belongings saved. Some shared details could not be refreshed.');
                button.innerText = '✅ Saved';
            } else if (!cardContextChanged) {
                if (belongingsState) {
                    belongingsState.saving = false;
                    belongingsState.failed = true;
                    belongingsState.failureMessage = `Save failed. Your draft is still here. ${error.message || String(error)}`;
                    updateBelongingsItemDraftFeedback(card);
                } else alert('❌ BELONGINGS WERE NOT SAVED\n\n' + error.message);
            }
            if (!cardContextChanged) button.innerText = originalText;
        } finally {
            if (cardContextChanged) {
                if (editState) {
                    editState.saving = false;
                    if (serverSaved && directoryProfileEditDrafts.get(profileKey) === editState) directoryProfileEditDrafts.delete(profileKey);
                }
                if (belongingsState) {
                    belongingsState.saving = false;
                    if (serverSaved) {
                        belongingsState.initial = JSON.parse(JSON.stringify(savedPayload?.items || {}));
                        belongingsState.values = JSON.parse(JSON.stringify(belongingsState.initial));
                    }
                }
            } else if (profileEdit) {
                editState.saving = false;
                card.dataset.profileSaving = 'false';
                applyDirectoryProfileEditMode(card);
                if (editState.failed) updateDirectoryProfileEditFeedback(card);
            } else {
                if (belongingsState) updateBelongingsItemDraftFeedback(card);
                else button.disabled = false;
            }
        }
        if (serverSaved && recoveryError && !cardContextChanged) {
            const status = card.querySelector(profileEdit ? '[data-directory-profile-edit-status]' : '[data-belongings-edit-status]');
            if (status) {
                status.textContent = 'Saved to the shared Care record. Its update time is shown in Care essentials when available; some details could not be refreshed.';
                status.className = 'directory-profile-edit-status is-success';
                appendCareSaveRefreshRetry(status, card, savedPayload || {}, profileEdit, saveStayKey, saveIdentity);
            }
        }
    }

    function makeHostedPhotoRequestToken() {
        return 'hosted_photo_' + Date.now() + '_' +
            Math.random().toString(36).slice(2, 12);
    }

    function closeHostedBelongingsPhotoUploader() {
        const modal = document.getElementById('hostedBelongingsPhotoUploaderModal');
        const frame = document.getElementById('hostedBelongingsPhotoUploaderFrame');

        if (modal) {
            modal.style.display = 'none';
            modal.setAttribute('aria-hidden', 'true');
        }

        // Closing pauses the hosted session; its loading cover must not block Care.
        const contextCard = hostedBelongingsPhotoContext?.card;
        if (contextCard?.querySelector('[data-v1089-upload-loading]') &&
                typeof v1089SetCardUploadLoading === 'function') {
            v1089SetCardUploadLoading(contextCard, false);
        }

        // Keep the frame, source, and context alive. A hidden modal is a paused
        // view of the same in-memory session, not a cancelled upload.
        syncHostedPhotoSessionControls();
    }

    function hostedPhotoSessionKey(stayKey, photoType) {
        return String(stayKey || '') + '::' + String(photoType || 'belongings');
    }

    function canOpenHostedPhotoSession(requestedSessionKey) {
        return !hostedBelongingsPhotoContext || hostedBelongingsPhotoContext.sessionKey === requestedSessionKey;
    }

    function findUniqueHostedPhotoCard(context) {
        const matches = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(candidate => directoryProfileEditKey(candidate) === context.stayKey);
        if (matches.length !== 1 || directoryProfileEditIdentityConflicts(context.identity, getDirectoryProfileEditIdentity(matches[0]))) return null;
        return matches[0];
    }

    function syncHostedPhotoSessionControls() {
        const liveKeys = new Set(hostedPhotoSessions.keys());
        document.querySelectorAll('[data-hosted-photo-session-controls]').forEach(control => {
            if (!liveKeys.has(control.dataset.sessionKey)) control.remove();
        });
        for (const context of hostedPhotoSessions.values()) {
            const card = findUniqueHostedPhotoCard(context);
            if (!card) continue;
            const host = card.querySelector('[data-belongings-photo-status]')?.parentNode;
            if (!host) continue;
            let controls = host.querySelector('[data-hosted-photo-session-controls]');
            if (!controls) {
                controls = document.createElement('div');
                controls.dataset.hostedPhotoSessionControls = '';
                controls.dataset.sessionKey = context.sessionKey;
                controls.className = 'hosted-photo-session-controls';
                host.appendChild(controls);
            }
            const state = context.sessionState || (context.submitted ? 'uploading' : 'prepared');
            const labels = { prepared: 'Photo session prepared', uploading: 'Uploading photos', awaiting: 'Awaiting confirmation', failed: 'Upload paused with an error', saved: 'Photos saved' };
            controls.innerHTML = `<span class="hosted-photo-session-state">${labels[state] || labels.prepared}</span><button type="button" data-hosted-photo-resume="${escapeDashboardHtml(context.sessionKey)}">Resume</button>${context.submitted ? `<button type="button" data-hosted-photo-check="${escapeDashboardHtml(context.sessionKey)}">Check</button>` : ''}<button type="button" data-hosted-photo-discard="${escapeDashboardHtml(context.sessionKey)}">Discard</button>`;
        }
    }

    function resumeHostedPhotoSession(key) {
        const context = hostedPhotoSessions.get(key);
        if (!context) return;
        const card = findUniqueHostedPhotoCard(context);
        if (!card) {
            const status = context.card?.querySelector('[data-belongings-photo-status]');
            if (status) status.textContent = 'This stay is ambiguous or changed. Select the original stay before resuming.';
            return;
        }
        context.card = card;
        hostedBelongingsPhotoContext = context;
        const modal = document.getElementById('hostedBelongingsPhotoUploaderModal');
        if (modal) { modal.style.display = 'flex'; modal.setAttribute('aria-hidden', 'false'); }
        syncHostedPhotoSessionControls();
    }

    function discardHostedPhotoSession(key) {
        const context = hostedPhotoSessions.get(key);
        if (!context) return;
        const discardMessage = context.submitted || context.confirmationPending
            ? 'This photo upload has started. Discarding its session can leave its save status uncertain. Continue?'
            : 'Discard this prepared photo session and clear its selected photos?';
        if (!confirm(discardMessage)) return;
        const frame = document.getElementById('hostedBelongingsPhotoUploaderFrame');
        const modal = document.getElementById('hostedBelongingsPhotoUploaderModal');
        if (frame && hostedBelongingsPhotoContext === context) frame.src = 'about:blank';
        if (modal && hostedBelongingsPhotoContext === context) { modal.style.display = 'none'; modal.setAttribute('aria-hidden', 'true'); }
        hostedPhotoSessions.delete(key);
        if (hostedBelongingsPhotoContext === context) hostedBelongingsPhotoContext = null;
        syncHostedPhotoSessionControls();
    }

    function releaseHostedPhotoSession(context) {
        if (!context) return;
        const frame = document.getElementById('hostedBelongingsPhotoUploaderFrame');
        const modal = document.getElementById('hostedBelongingsPhotoUploaderModal');
        if (frame) frame.src = 'about:blank';
        if (modal) { modal.style.display = 'none'; modal.setAttribute('aria-hidden', 'true'); }
        hostedPhotoSessions.delete(context.sessionKey);
        if (hostedBelongingsPhotoContext === context) hostedBelongingsPhotoContext = null;
        belongingsUploadInProgress = false;
        syncHostedPhotoSessionControls();
    }

    async function openHostedBelongingsPhotoUploader(card, mode, photoType = 'belongings') {
        if (!card) return;

        const status = card.querySelector('[data-belongings-photo-status]');
        const photoLabelInput = card.querySelector('[data-belongings-photo-label]');
        const payloadBase = getBelongingsCardPayload(card);
        const isDogProfile = photoType === 'dogProfile';
        const isStayPhoto = photoType === 'stayPhoto';
        const requestToken = makeHostedPhotoRequestToken();
        const identity = getDirectoryProfileEditIdentity(card);
        const stayKey = directoryProfileEditKey(card);
        if (hostedPendingPhotoConfirmations.has(stayKey)) {
            const check = card.querySelector('[data-confirm-hosted-photo]');
            if (check) check.hidden = false;
            if (status) status.textContent = 'A previous photo upload still needs confirmation. Check its saved record before starting another upload.';
            return;
        }
        const existingSession = hostedPhotoSessions.get(hostedPhotoSessionKey(payloadBase.stayKey, photoType));
        if (existingSession) {
            resumeHostedPhotoSession(existingSession.sessionKey);
            return;
        }
        const requestedSessionKey = hostedPhotoSessionKey(payloadBase.stayKey, photoType);
        if (!canOpenHostedPhotoSession(requestedSessionKey)) {
            const live = hostedBelongingsPhotoContext;
            const liveCard = findUniqueHostedPhotoCard(live);
            const liveStatus = liveCard?.querySelector('[data-belongings-photo-status]');
            if (liveStatus) liveStatus.textContent = 'A photo session for another stay is still prepared. Resume or discard it before opening a different stay.';
            return;
        }
        const previousRecord = belongingsRecordsCache[payloadBase.stayKey] || directoryBelongingsDetailCache[payloadBase.stayKey] || {};
        const beforePhotosValue = photoType === 'stayPhoto' ? previousRecord.stayPhotos : previousRecord.photos;
        const beforePhotos = Array.isArray(beforePhotosValue) ? beforePhotosValue : [];
        const previousPhotoIds = beforePhotos.map(photo => String(photo.id || photo.driveFileId || photo.fileId || '')).filter(Boolean);
        const previousDogPhoto = JSON.stringify(previousRecord.dogPhoto || null);
        const assertCurrentStay = () => {
            const matches = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).filter(candidate => directoryProfileEditKey(candidate) === stayKey);
            if (matches.length !== 1 || directoryProfileEditIdentityConflicts(identity, getDirectoryProfileEditIdentity(card)) || payloadBase.stayKey !== card.dataset.stayKey) throw new Error('This stay changed or is ambiguous. Reopen the photo uploader after checking the selected stay.');
        };
        const itemDraft = belongingsItemDrafts.get(stayKey);
        let checklistLockedForPreparation = false;

        belongingsUploadInProgress = true;

        try {
            if (status) {
                status.textContent = isDogProfile
                    ? '💾 Preparing dog profile...'
                    : (isStayPhoto ? '💾 Preparing stay media...' : '💾 Saving belongings details...');
            }

            // Ensure an existing shared Pet_Belongings row is present. The
            // Apps Script-hosted uploader only appends a photo to this record.
            //
            // Historical stays are read-only except for the dog profile photo.
            // Do NOT send save_belongings for those cards because collecting
            // disabled historical controls could overwrite archived care flags
            // or belongings. The dedicated ensure action creates only a missing
            // Pet_Belongings row and otherwise leaves the snapshot untouched.
            if (mode === 'reposition') {
                // Opening a reposition editor is read-only; Cancel must not
                // save the card's checklist or create a missing Care row.
                assertCurrentStay();
            } else if (
                card.dataset.v1082PastStay ===
                'true'
            ) {
                assertCurrentStay();
                await sendPayloadToAppsScript({
                    action:
                        'ensure_belongings_record',
                    stayKey:
                        payloadBase.stayKey,
                    dogName:
                        payloadBase.dogName,
                    startDate:
                        payloadBase.startDate,
                    endDate:
                        payloadBase.endDate
                });
            } else {
                assertCurrentStay();
                if (itemDraft) {
                    itemDraft.saving = true;
                    checklistLockedForPreparation = true;
                    updateBelongingsItemDraftFeedback(card);
                }
                await sendPayloadToAppsScript({
                    action:
                        'save_belongings',
                    ...payloadBase
                });
            }

            assertCurrentStay();

            if (mode !== 'reposition' && itemDraft && card.dataset.v1082PastStay !== 'true') {
                // The uploader saves the checklist before opening. Keep a
                // reopened Belongings tab aligned with that confirmed save.
                for (const cache of [belongingsRecordsCache, directoryBelongingsDetailCache]) {
                    cache[stayKey] = { ...(cache[stayKey] || {}), stayKey,
                        ...(payloadBase.items ? { items: payloadBase.items } : {}) };
                }
                itemDraft.initial = JSON.parse(JSON.stringify(payloadBase.items || {}));
                itemDraft.values = JSON.parse(JSON.stringify(payloadBase.items || {}));
                itemDraft.failed = false;
                itemDraft.failureMessage = '';
                itemDraft.saving = false;
                checklistLockedForPreparation = false;
                updateBelongingsItemDraftFeedback(card, 'Belongings saved. Continue with photo upload.');
            }

            hostedBelongingsPhotoContext = {
                card,
                stayKey: payloadBase.stayKey,
                requestToken,
                photoType,
                identity,
                previousPhotoIds,
                previousDogPhoto,
                previousPhotoCount: beforePhotos.length,
                sessionKey: hostedPhotoSessionKey(payloadBase.stayKey, photoType),
                sessionState: 'prepared'
            };
            hostedPhotoSessions.set(hostedBelongingsPhotoContext.sessionKey, hostedBelongingsPhotoContext);

            const params = new URLSearchParams({
                action: 'photo_uploader',
                mode: mode || 'camera',
                stayKey: payloadBase.stayKey || '',
                dogName: payloadBase.dogName || '',
                startDate: payloadBase.startDate || '',
                endDate: payloadBase.endDate || '',
                photoLabel: isDogProfile
                    ? `${payloadBase.dogName || 'Dog'} profile photo`
                    : (isStayPhoto ? (photoLabelInput?.value.trim() || 'Stay photo') : (photoLabelInput?.value.trim() || '')),
                photoType,
                editProfilePhoto: isDogProfile && mode === 'reposition',
                dogId: card.dataset.directoryDogId || '',
                stayId: card.dataset.directoryStayId || '',
                requestToken,
                _ts: String(Date.now())
            });

            const frame = document.getElementById('hostedBelongingsPhotoUploaderFrame');
            const modal = document.getElementById('hostedBelongingsPhotoUploaderModal');
            const modalTitle =
                document.getElementById(
                    'hostedBelongingsPhotoUploaderTitle'
                );

            if (modalTitle) {
                modalTitle.textContent =
                    isDogProfile
                        ? '🐶 Position Dog Photo'
                        : (isStayPhoto ? '📸 Add Stay Photos' : '📷 Add Belongings Photos');
            }

            frame.src = APPS_SCRIPT_WEBAPP_URL + '?' + params.toString();
            modal.style.display = 'flex';
            modal.setAttribute('aria-hidden', 'false');

            if (status) {
                status.textContent = isDogProfile
                    ? '🐶 Dog photo uploader opened.'
                    : (isStayPhoto ? '📸 Stay photo uploader opened.' : '📷 Photo uploader opened. Choose or take a photo.');
            }
            syncHostedPhotoSessionControls();

        } catch (error) {
            belongingsUploadInProgress = false;
            hostedBelongingsPhotoContext = null;
            if (checklistLockedForPreparation && itemDraft) {
                itemDraft.saving = false;
                itemDraft.failed = true;
                itemDraft.failureMessage = `Details save failed. Your draft is still here. ${error.message || String(error)}`;
                checklistLockedForPreparation = false;
                updateBelongingsItemDraftFeedback(card);
            }
            if (status) status.textContent = '❌ ' + error.message;
            alert('❌ PHOTO UPLOADER COULD NOT OPEN\n\n' + error.message);
        } finally {
            if (checklistLockedForPreparation && itemDraft) {
                itemDraft.saving = false;
                updateBelongingsItemDraftFeedback(card);
            }
        }
    }

    window.addEventListener('message', async function(event) {
        const data = event && event.data;
        const context = hostedBelongingsPhotoContext;

        if (!context || !data || typeof data !== 'object') return;
        if (data.requestToken !== context.requestToken) return;
        if (data.stayKey !== context.stayKey) return;
        if ((data.photoType || 'belongings') !== (context.photoType || 'belongings')) return;

        const card = context.card;
        const status = card && card.querySelector('[data-belongings-photo-status]');

        if (data.type === 'waffleBelongingsPhotoUploaderReady') {
            context.sessionState = 'prepared';
            if (status) {
                status.textContent =
                    context.photoType === 'dogProfile'
                        ? '🐶 Dog photo uploader ready.'
                        : '📷 Photo uploader ready.';
            }
            return;
        }

        if (data.type === 'waffleBelongingsPhotoProgress') {
            if (data.phase === 'uploading') {
                context.submitted = true;
                context.sessionState = 'uploading';
                const current = Math.max(1, Number(data.current || 1));
                hostedPendingPhotoConfirmations.set(context.stayKey, {
                    stayKey: context.stayKey,
                    photoType: context.photoType,
                    identity: context.identity,
                    previousPhotoIds: context.previousPhotoIds || [],
                    previousDogPhoto: context.previousDogPhoto,
                    previousPhotoCount: context.previousPhotoCount || 0,
                    expectedCount: Math.max(current, Number(data.total || current)),
                    expectedPhotoIds: [],
                    requestToken: context.requestToken
                });
            }
            if (status && data.message) status.textContent = String(data.message);
            syncHostedPhotoSessionControls();
            return;
        }

        if (data.type === 'waffleBelongingsPhotoError') {
            belongingsUploadInProgress = false;
            context.sessionState = 'failed';
            if (context.submitted) {
                const savedCount = Array.isArray(data.savedPhotoIds) ? data.savedPhotoIds.length : (Number(data.savedPhotos) || 0);
                const remaining = Number(data.pendingPhotoCount);
                const pending = hostedPendingPhotoConfirmations.get(context.stayKey);
                const check = card?.querySelector('[data-confirm-hosted-photo]');
                if (check) check.hidden = false;
                if (status) status.textContent = savedCount
                    ? `⚠️ ${savedCount} photo${savedCount === 1 ? '' : 's'} saved, ${Number.isFinite(remaining) ? remaining : 'some'} remaining. Resume upload to continue.`
                    : '⚠️ Upload confirmation failed after submission began. Check whether it was saved before trying another upload.';
                if (pending) {
                    pending.error = String(data.error || 'Photo upload confirmation failed.');
                    pending.savedPhotoIds = Array.isArray(data.savedPhotoIds) ? data.savedPhotoIds : [];
                    pending.pendingPhotoCount = Number.isFinite(remaining) ? remaining : null;
                }
            } else {
                if (status) status.textContent = '❌ ' + (data.error || 'Photo upload failed before submission.');
                alert('❌ PHOTO WAS NOT SAVED\n\n' + (data.error || 'Photo upload failed before submission.'));
            }
            syncHostedPhotoSessionControls();
            return;
        }

        if (data.type === 'waffleBelongingsPhotoSaved') {
            context.confirmationPending = true;
            context.sessionState = 'awaiting';
            const pending = {
                stayKey: context.stayKey,
                photoType: context.photoType,
                identity: context.identity,
                previousPhotoIds: context.previousPhotoIds || [],
                previousDogPhoto: context.previousDogPhoto,
                previousPhotoCount: context.previousPhotoCount || 0,
                expectedCount: Math.max(1, Number(data.count || 1)),
                expectedPhotoIds: [data.photo, ...(Array.isArray(data.photos) ? data.photos : [])].filter(Boolean).map(photo => String(photo.id || photo.driveFileId || photo.fileId || '')).filter(Boolean).concat(Array.isArray(data.savedPhotoIds) ? data.savedPhotoIds.map(String) : []),
                requestToken: context.requestToken
            };
            hostedPendingPhotoConfirmations.set(context.stayKey, pending);
            const check = card?.querySelector('[data-confirm-hosted-photo]');
            if (check) check.hidden = false;
            if (status) status.textContent = 'Checking for the newly saved photo…';
            await checkHostedBelongingsPhotoConfirmation(card);
        }
    });

    async function checkHostedBelongingsPhotoConfirmation(card) {
        if (!card) return;
        const stayKey = directoryProfileEditKey(card);
        const pending = hostedPendingPhotoConfirmations.get(stayKey);
        if (!pending) return;
        const matches = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).filter(candidate => directoryProfileEditKey(candidate) === stayKey);
        const currentCard = matches.length === 1 ? matches[0] : card;
        const status = currentCard.querySelector('[data-belongings-photo-status]');
        const button = currentCard.querySelector('[data-confirm-hosted-photo]');
        if (matches.length !== 1 || directoryProfileEditIdentityConflicts(pending.identity, getDirectoryProfileEditIdentity(currentCard))) {
            if (status) status.textContent = 'This stay is ambiguous or its identity changed. The upload remains pending; select the original stay to check again.';
            return;
        }
        if (button) button.disabled = true;
        if (status) status.textContent = '🔎 Checking the shared photo record…';
        try {
            const response = await queryAppsScript({ action: 'get_belongings', stayKeys: [pending.stayKey] }, { maxAttempts: 2, timeoutMs: 45000 });
            const record = (response.records || []).find(item => item.stayKey === pending.stayKey);
            if (!record) {
                if (status) status.textContent = 'The photo record is still not visible. Check again later before uploading another photo.';
                return;
            }
            const photos = pending.photoType === 'stayPhoto'
                ? (Array.isArray(record.stayPhotos) ? record.stayPhotos : [])
                : (Array.isArray(record.photos) ? record.photos : []);
            const previousIds = new Set(pending.previousPhotoIds || []);
            const expectedIds = new Set(pending.expectedPhotoIds || []);
            const newlyAdded = photos.filter(photo => {
                const id = String(photo.id || photo.driveFileId || photo.fileId || '');
                return id ? !previousIds.has(id) : photos.length > (pending.previousPhotoCount || 0);
            });
            const confirmed = pending.photoType === 'dogProfile'
                ? !!record.dogPhoto && (expectedIds.size
                    ? expectedIds.has(String(record.dogPhoto.id || record.dogPhoto.driveFileId || ''))
                    : JSON.stringify(record.dogPhoto) !== pending.previousDogPhoto)
                : expectedIds.size
                    ? Array.from(expectedIds).every(id => photos.some(photo => String(photo.id || photo.driveFileId || photo.fileId || '') === id))
                    : newlyAdded.length >= (pending.expectedCount || 1);
            if (!confirmed) {
                if (status) status.textContent = 'The shared record is visible, but it does not show the newly uploaded photo yet. Check again before uploading another photo.';
                return;
            }
            belongingsRecordsCache[pending.stayKey] = record;
            careRiskRecordsCache[pending.stayKey] = record;
            directoryPhotoRecordsCache[pending.stayKey] = record;
            directoryBelongingsDetailCache[pending.stayKey] = record;
            directoryProfileDetailCache[pending.stayKey] = {
                ...mergeDirectoryCareRecordWithServerTimestamp(directoryProfileDetailCache[pending.stayKey], record.updatedAt),
                stayKey: pending.stayKey,
                dogPhoto: record.dogPhoto || null,
                dogPhotoGallery: record.dogPhotoGallery || [],
                stayPhotos: record.stayPhotos || []
            };
            const confirmedProfileIdentity = getDirectoryProfileReadIdentity(currentCard);
            if (confirmedProfileIdentity.hasStableIds && directoryProfileDetailCache[confirmedProfileIdentity.cacheKey]) {
                directoryProfileDetailCache[confirmedProfileIdentity.cacheKey] = mergeDirectoryCareRecordWithServerTimestamp(
                    directoryProfileDetailCache[confirmedProfileIdentity.cacheKey],
                    ''
                );
            }
            directorySummaryRecordsCache[pending.stayKey] = {
                ...(directorySummaryRecordsCache[pending.stayKey] || {}),
                stayKey: pending.stayKey,
                dogPhoto: record.dogPhoto || null,
                dogPhotoGallery: record.dogPhotoGallery || [],
                stayPhotos: record.stayPhotos || [],
                photos: record.photos || []
            };
            setDirectoryDogPhoto(pending.stayKey, record);
            setDirectoryCareFlags(pending.stayKey, record);
            hostedPendingPhotoConfirmations.delete(pending.stayKey);
            const completedContext = hostedBelongingsPhotoContext?.stayKey === pending.stayKey ? hostedBelongingsPhotoContext : null;
            if (completedContext?.sessionKey) hostedPhotoSessions.delete(completedContext.sessionKey);
            renderDirectoryOperationalSections(pending.stayKey, record);
            const refreshedCard = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).find(candidate => directoryProfileEditKey(candidate) === stayKey) || currentCard;
            const refreshedStatus = refreshedCard.querySelector('[data-belongings-photo-status]');
            const refreshedButton = refreshedCard.querySelector('[data-confirm-hosted-photo]');
            if (refreshedStatus) refreshedStatus.textContent = pending.photoType === 'dogProfile' ? '✅ Dog photo saved.' : '✅ Newly uploaded photo confirmed.';
            if (refreshedButton) refreshedButton.hidden = true;
            if (completedContext) {
                releaseHostedPhotoSession(completedContext);
            }
            syncHostedPhotoSessionControls();
        } catch (error) {
            if (status) status.textContent = `Photo confirmation check failed. Your upload may have succeeded; check again before uploading another photo. ${error.message || error}`;
        } finally {
            if (button) button.disabled = false;
        }
    }


    function closeBelongingsCamera() {
        if (belongingsCameraStream) {
            belongingsCameraStream.getTracks().forEach(track => {
                try { track.stop(); } catch (_) {}
            });
        }
        belongingsCameraStream = null;

        const video = document.getElementById('belongingsCameraVideo');
        if (video) video.srcObject = null;

        const modal = document.getElementById('belongingsCameraModal');
        if (modal) {
            modal.style.display = 'none';
            modal.setAttribute('aria-hidden', 'true');
        }
    }

    async function openBelongingsCamera(card) {
        belongingsCameraCard = card;
        localStorage.setItem('waffleActiveTab', 'belongings');

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            const input = card && card.querySelector('[data-belongings-photo-input]');
            alert('This browser cannot open the in-page camera. Please use "Upload Photo" instead.');
            if (input) input.click();
            return;
        }

        closeBelongingsCamera();

        const modal = document.getElementById('belongingsCameraModal');
        const video = document.getElementById('belongingsCameraVideo');

        try {
            modal.style.display = 'flex';
            modal.setAttribute('aria-hidden', 'false');

            belongingsCameraStream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {
                    facingMode: { ideal: 'environment' },
                    width: { ideal: 1280 },
                    height: { ideal: 960 }
                }
            });

            video.srcObject = belongingsCameraStream;
            await video.play();
        } catch (error) {
            closeBelongingsCamera();
            console.error('Camera could not be opened:', error);
            alert(
                'Camera access could not be opened.\n\n' +
                'Please allow camera permission for this site, or use "Upload Photo" instead.'
            );
        }
    }

    async function captureBelongingsCameraPhoto() {
        const card = belongingsCameraCard;
        const video = document.getElementById('belongingsCameraVideo');
        if (!card || !video || !video.videoWidth || !video.videoHeight) {
            alert('The camera is not ready yet. Please wait a moment and try again.');
            return;
        }

        const captureButton = document.getElementById('belongingsCameraCaptureBtn');
        captureButton.disabled = true;
        captureButton.innerText = '⏳ Capturing...';

        try {
            const maxDimension = 900;
            const scale = Math.min(1, maxDimension / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.max(1, Math.round(video.videoWidth * scale));
            const height = Math.max(1, Math.round(video.videoHeight * scale));

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;

            const context = canvas.getContext('2d', { alpha: false });
            context.drawImage(video, 0, 0, width, height);

            const photoData = canvas.toDataURL('image/jpeg', 0.68);

            closeBelongingsCamera();

            await uploadBelongingsPhotoData(card, photoData, null);
        } catch (error) {
            console.error('Camera capture failed:', error);
            alert(uncertainBelongingsPhotoUploads.has(
                getBelongingsCardPayload(card).stayKey
            )
                ? '⏳ PHOTO UPLOAD STATUS IS UNCERTAIN\n\nCheck upload status before sending another photo. ' + error.message
                : '❌ PHOTO WAS NOT SAVED\n\n' + error.message);
        } finally {
            captureButton.disabled = false;
            captureButton.innerText = '📸 Capture Photo';
        }
    }

    function readFileAsDataUrl(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Unable to read the selected photo.'));
            reader.readAsDataURL(file);
        });
    }

    async function compressBelongingsPhoto(file) {
        if (!file || !String(file.type || '').startsWith('image/')) {
            throw new Error('Please choose an image file.');
        }

        let imageSource = null;
        let sourceWidth = 0;
        let sourceHeight = 0;
        let objectToClose = null;

        try {
            if ('createImageBitmap' in window) {
                try {
                    const bitmap = await createImageBitmap(file);
                    imageSource = bitmap;
                    objectToClose = bitmap;
                    sourceWidth = bitmap.width;
                    sourceHeight = bitmap.height;
                } catch (_) {
                    // Fall back to FileReader/Image below.
                }
            }

            if (!imageSource) {
                const sourceDataUrl = await readFileAsDataUrl(file);
                const image = new Image();

                await new Promise((resolve, reject) => {
                    image.onload = resolve;
                    image.onerror = () => reject(new Error(
                        'This image format could not be opened. Try taking or uploading a JPG/PNG photo instead.'
                    ));
                    image.src = sourceDataUrl;
                });

                imageSource = image;
                sourceWidth = image.naturalWidth || image.width;
                sourceHeight = image.naturalHeight || image.height;
            }

            const maxDimension = 900;
            const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
            const width = Math.max(1, Math.round(sourceWidth * scale));
            const height = Math.max(1, Math.round(sourceHeight * scale));

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;

            const context = canvas.getContext('2d', { alpha: false });
            context.drawImage(imageSource, 0, 0, width, height);

            const compressed = canvas.toDataURL('image/jpeg', 0.68);
            if (compressed.length > 6.5 * 1024 * 1024) {
                throw new Error('The photo is still too large after compression. Please choose a smaller photo.');
            }

            return compressed;
        } finally {
            if (objectToClose && typeof objectToClose.close === 'function') {
                try { objectToClose.close(); } catch (_) {}
            }
        }
    }

    async function uploadBelongingsPhoto(card, file, input) {
        if (!card || !file) return;

        const status = card.querySelector('[data-belongings-photo-status]');
        if (status) status.textContent = '⏳ Preparing photo...';
        if (input) input.disabled = true;

        try {
            const photoData = await compressBelongingsPhoto(file);
            await uploadBelongingsPhotoData(card, photoData, input);
        } catch (error) {
            console.error('Photo upload failed:', error);
            const uncertain = uncertainBelongingsPhotoUploads.has(
                getBelongingsCardPayload(card).stayKey
            );
            if (status) status.textContent = uncertain
                ? '⏳ Upload completion is unconfirmed. Check upload status before sending another photo.'
                : '❌ ' + error.message;
            alert(uncertain
                ? '⏳ PHOTO UPLOAD STATUS IS UNCERTAIN\n\nCheck upload status before sending another photo. ' + error.message
                : '❌ PHOTO WAS NOT SAVED\n\n' + error.message);
            if (input) input.disabled = false;
        }
    }

    function submitBelongingsPhotoViaForm(payload) {
        return new Promise((resolve, reject) => {
            if (
                !APPS_SCRIPT_WEBAPP_URL ||
                APPS_SCRIPT_WEBAPP_URL.includes('YOUR_APPS_SCRIPT_WEBAPP_URL_HERE')
            ) {
                reject(new Error('Apps Script Web App URL is not configured.'));
                return;
            }

            const uploadToken = String(
                (payload && payload.uploadToken) || Date.now()
            ).replace(/[^A-Za-z0-9_-]/g, '');

            const frameName = 'wafflePhotoUploadFrame_' + uploadToken;
            const appendOnly = payload.action === 'upload_belongings_photo_only';
            const action = appendOnly ? payload.action : 'upload_belongings_photo';

            const iframe = document.createElement('iframe');
            iframe.name = frameName;
            iframe.id = frameName;
            iframe.style.display = 'none';
            iframe.setAttribute('aria-hidden', 'true');

            const form = document.createElement('form');
            form.method = 'POST';

            // Also place action/token in the URL. If the body is rejected or
            // truncated, Apps Script can still mark the exact upload as failed.
            const urlSeparator = APPS_SCRIPT_WEBAPP_URL.includes('?') ? '&' : '?';
            form.action =
                APPS_SCRIPT_WEBAPP_URL +
                urlSeparator +
                'action=' + action +
                '&uploadToken=' + encodeURIComponent(uploadToken);

            form.target = frameName;
            form.enctype = 'application/x-www-form-urlencoded';
            form.acceptCharset = 'UTF-8';
            form.style.display = 'none';

            const addField = (name, value, useTextarea = false) => {
                const field = useTextarea
                    ? document.createElement('textarea')
                    : document.createElement('input');

                field.name = name;

                if (!useTextarea) {
                    field.type = 'hidden';
                }

                field.value = value == null ? '' : String(value);
                form.appendChild(field);
            };

            // Send separate form fields rather than one very large JSON field.
            addField('action', action);
            addField('uploadToken', uploadToken);
            addField('stayKey', payload.stayKey || '');
            addField('dogName', payload.dogName || '');
            addField('startDate', payload.startDate || '');
            addField('endDate', payload.endDate || '');
            addField('photoLabel', payload.photoLabel || '');
            if (appendOnly) {
                addField('stayId', payload.stayId);
                addField('dogId', payload.dogId);
            } else {
                addField('itemsJson', JSON.stringify(payload.items || {}), true);
            }
            addField('photoData', payload.photoData || '', true);

            document.body.appendChild(iframe);
            document.body.appendChild(form);

            let submitted = false;

            iframe.addEventListener('load', function() {
                if (!submitted) return;
                console.log(
                    '[Waffle House] hidden photo upload iframe completed a navigation'
                );
            });

            try {
                submitted = true;
                form.submit();

                // Keep BOTH the form and iframe alive while Google follows its
                // Apps Script redirect chain. Removing either too quickly can
                // cancel a large POST on mobile browsers.
                setTimeout(() => {
                    if (form.parentNode) form.parentNode.removeChild(form);
                    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
                }, 120000);

                // We cannot read the cross-origin iframe response, so the
                // separate upload-status endpoint remains the source of truth.
                resolve();

            } catch (error) {
                if (form.parentNode) form.parentNode.removeChild(form);
                if (iframe.parentNode) iframe.parentNode.removeChild(iframe);

                reject(new Error(
                    'The browser could not submit the photo to Apps Script: ' +
                    (error && error.message
                        ? error.message
                        : String(error))
                ));
            }
        });
    }


    function makeBelongingsPhotoUploadToken() {
        return 'photo_' + Date.now() + '_' +
            Math.random().toString(36).slice(2, 12);
    }

    function setBelongingsUploadCheckVisible(card, visible) {
        const status = card && card.querySelector('[data-belongings-photo-status]');
        if (!status) return null;
        let button = status.parentNode && status.parentNode.querySelector(
            '[data-check-belongings-photo-upload]'
        );
        if (!button && visible) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'belongings-upload-btn';
            button.dataset.checkBelongingsPhotoUpload = '';
            button.textContent = '🔎 Check upload status';
            button.setAttribute('aria-label', 'Check the existing belongings photo upload status');
            status.insertAdjacentElement('afterend', button);
        }
        if (button) button.hidden = !visible;
        return button;
    }

    async function checkUncertainBelongingsPhotoUpload(card) {
        const payload = getBelongingsCardPayload(card);
        const pending = uncertainBelongingsPhotoUploads.get(payload.stayKey);
        const status = card.querySelector('[data-belongings-photo-status]');
        const button = setBelongingsUploadCheckVisible(card, !!pending);
        if (!pending || !button || button.disabled) return;

        button.disabled = true;
        try {
            if (status) status.textContent = '🔎 Checking the existing upload…';
            const response = await queryAppsScript({
                action: 'get_belongings_photo_upload_status',
                uploadToken: pending.uploadToken
            }, { maxAttempts: 2, timeoutMs: 45000 });
            if (!isCurrentBelongingsPhotoUploadCheck(card, pending)) return;
            const uploadStatus = response.uploadStatus || null;

            if (uploadStatus && uploadStatus.state === 'success') {
                try {
                    const record = await waitForBelongingsPhotoRecord(
                        pending.stayKey,
                        pending.previousCount
                    );
                    if (!isCurrentBelongingsPhotoUploadCheck(card, pending)) return;
                    uncertainBelongingsPhotoUploads.delete(pending.stayKey);
                    setBelongingsUploadCheckVisible(card, false);
                    await refreshBelongingsPhotoRecord(pending.stayKey, record);
                    if (status) status.textContent = '✅ Photo saved to Google Drive';
                } catch (_) {
                    if (isCurrentBelongingsPhotoUploadCheck(card, pending) && status) {
                        status.textContent = '⏳ Google Drive confirmed the upload. The photo record is still updating; check again shortly. No new upload was sent.';
                    }
                }
            } else if (uploadStatus && uploadStatus.state === 'error') {
                uncertainBelongingsPhotoUploads.delete(pending.stayKey);
                setBelongingsUploadCheckVisible(card, false);
                if (status) status.textContent = '❌ The server rejected this upload: ' +
                    (uploadStatus.error || 'Please try again.');
            } else {
                if (status) status.textContent = '⏳ Upload status is still ' +
                    ((uploadStatus && uploadStatus.state) || 'unknown') +
                    '. Check again before selecting or sending another photo.';
            }
        } catch (error) {
            if (isCurrentBelongingsPhotoUploadCheck(card, pending) && status) {
                status.textContent = '⏳ Could not confirm the existing upload: ' +
                    error.message + ' Check again before sending another photo.';
            }
        } finally {
            if (button.isConnected !== false) button.disabled = false;
        }
    }

    function isCurrentBelongingsPhotoUploadCheck(card, pending) {
        const current = card && getBelongingsCardPayload(card);
        return !!current && String(current.stayKey) === String(pending.stayKey) &&
            uncertainBelongingsPhotoUploads.get(pending.stayKey) === pending;
    }

    async function refreshBelongingsPhotoRecord(stayKey, record) {
        const card = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).find(item => String(item.dataset.directoryStayKey || item.dataset.stayKey || '') === String(stayKey));
        if (card) window.WAFFLE_CARE_BELONGINGS_READS?.invalidate(card);
        belongingsRecordsCache[stayKey] = record;
        directoryPhotoRecordsCache[stayKey] = record;
        careRiskRecordsCache[stayKey] = record;
        setDirectoryDogPhoto(stayKey, record);
        setDirectoryCareFlags(stayKey, record);
        renderDirectoryOperationalSections(stayKey, record);
    }

    async function uploadBelongingsPhotoData(card, photoData, input) {
        if (!card || !photoData) return;

        belongingsUploadInProgress = true;

        const status = card.querySelector('[data-belongings-photo-status]');
        const photoLabelInput = card.querySelector('[data-belongings-photo-label]');
        const payloadBase = getBelongingsCardPayload(card);
        const existingUpload = uncertainBelongingsPhotoUploads.get(payloadBase.stayKey);
        if (existingUpload) {
            if (input) input.disabled = false;
            setBelongingsUploadCheckVisible(card, true);
            if (status) status.textContent = '⏳ An earlier photo upload may still be finishing. Check its status before sending another photo.';
            return;
        }
        const previousCount = belongingsRecordsCache[payloadBase.stayKey]?.photos?.length || 0;
        const uploadToken = makeBelongingsPhotoUploadToken();
        let serverConfirmed = false;

        if (input) input.disabled = true;

        try {
            if (status) status.textContent = '💾 Saving belongings details...';

            await sendPayloadToAppsScript({
                action: 'save_belongings',
                ...payloadBase
            });

            await queryAppsScript({
                action: 'begin_belongings_photo_upload',
                uploadToken
            });

            const photoLabel = photoLabelInput?.value.trim() || 'Belongings photo';
            uncertainBelongingsPhotoUploads.set(payloadBase.stayKey, {
                uploadToken,
                photoData,
                photoLabel,
                stayKey: payloadBase.stayKey,
                previousCount
            });
            setBelongingsUploadCheckVisible(card, true);
            if (status) status.textContent = '☁️ Sending photo securely to Apps Script...';

            await submitBelongingsPhotoViaForm({
                action: 'upload_belongings_photo',
                uploadToken,
                ...payloadBase,
                photoLabel,
                photoData
            });

            if (status) status.textContent = '🔎 Waiting for Google Drive confirmation...';

            const uploadResult = await waitForBelongingsPhotoUploadStatus(uploadToken);

            if (uploadResult.state !== 'success') {
                throw new Error(
                    uploadResult.error ||
                    uploadResult.message ||
                    'The photo upload failed.'
                );
            }
            serverConfirmed = true;

            const updatedRecord = await waitForBelongingsPhotoRecord(
                payloadBase.stayKey,
                previousCount
            );

            belongingsRecordsCache[payloadBase.stayKey] = updatedRecord;
            uncertainBelongingsPhotoUploads.delete(payloadBase.stayKey);
            setBelongingsUploadCheckVisible(card, false);

            if (status) status.textContent = '✅ Photo saved to Google Drive';

            directoryPhotoRecordsCache[
                payloadBase.stayKey
            ] = updatedRecord;

            careRiskRecordsCache[
                payloadBase.stayKey
            ] = updatedRecord;

            setDirectoryDogPhoto(
                payloadBase.stayKey,
                updatedRecord
            );

            setDirectoryCareFlags(
                payloadBase.stayKey,
                updatedRecord
            );

            renderDirectoryOperationalSections(
                payloadBase.stayKey,
                updatedRecord
            );

        } catch (error) {
            console.error('Photo upload failed:', error);
            if (uncertainBelongingsPhotoUploads.has(payloadBase.stayKey)) {
                setBelongingsUploadCheckVisible(card, true);
                if (status) status.textContent = serverConfirmed
                    ? '⏳ The server confirmed the upload, but the photo record is still updating. Check upload status again shortly; no new photo was sent.'
                    : '⏳ Upload completion is unconfirmed. ' + error.message +
                        ' Check upload status before sending another photo.';
            } else if (status) status.textContent = '❌ ' + error.message;
            throw error;
        } finally {
            belongingsUploadInProgress = false;
            if (input) input.disabled = false;
        }
    }

    async function waitForBelongingsPhotoUploadStatus(uploadToken) {
        let lastStatus = null;

        for (let attempt = 0; attempt < 30; attempt++) {
            await new Promise(resolve =>
                setTimeout(resolve, attempt === 0 ? 800 : 1400)
            );

            const response = await queryAppsScript({
                action: 'get_belongings_photo_upload_status',
                uploadToken
            }, {
                maxAttempts: 2,
                timeoutMs: 45000
            });

            lastStatus = response.uploadStatus || null;

            if (!lastStatus) continue;

            if (lastStatus.state === 'success') {
                return lastStatus;
            }

            if (lastStatus.state === 'error') {
                throw new Error(
                    lastStatus.error ||
                    'Apps Script reported an unknown photo upload error.'
                );
            }
        }

        if (lastStatus && (lastStatus.state === 'pending' || lastStatus.state === 'missing')) {
            throw new Error(
                'The browser prepared the upload, but the photo POST request did not reach Apps Script. Check the Web App URL and deployment access.'
            );
        }

        if (lastStatus && (lastStatus.state === 'received' || lastStatus.state === 'processing')) {
            throw new Error(
                lastStatus.state === 'received'
                    ? 'The photo POST reached Apps Script, but Apps Script did not finish decoding the form body. Check Apps Script > Executions for the exact doPost error.'
                    : 'Apps Script decoded the photo but did not finish saving it within 45 seconds. Check Apps Script > Executions for the exact Drive/Sheets error.'
            );
        }

        throw new Error(
            'No server-side photo upload status was returned. Check that the latest Code.gs version is deployed.'
        );
    }

    async function waitForBelongingsPhotoRecord(stayKey, previousCount) {
        for (let attempt = 0; attempt < 8; attempt++) {
            if (attempt > 0) {
                await new Promise(resolve => setTimeout(resolve, 700));
            }

            const response = await queryAppsScript({
                action: 'get_belongings',
                stayKeys: [stayKey]
            }, {
                maxAttempts: 2,
                timeoutMs: 45000
            });

            const record = (response.records || [])
                .find(item => item.stayKey === stayKey);

            if (
                record &&
                Array.isArray(record.photos) &&
                record.photos.length > previousCount
            ) {
                return record;
            }
        }

        throw new Error(
            'Google Drive reported success, but the new photo is not visible in the Pet_Belongings sheet yet.'
        );
    }

    async function deleteBelongingsPhoto(card, button) {
        if (!card || !button) return;
        const photoId = button.dataset.deleteBelongingsPhoto;
        if (!photoId) return;
        if (!confirm('Delete this belongings photo from the shared record and Google Drive?')) return;

        button.disabled = true;
        try {
            await sendPayloadToAppsScript({
                action: 'delete_belongings_photo',
                stayKey: card.dataset.stayKey,
                photoId
            });
            window.WAFFLE_CARE_BELONGINGS_READS?.invalidate(card);

            const response = await queryAppsScript({
                action: 'get_belongings',
                stayKeys: [card.dataset.stayKey]
            });

            const record =
                (response.records || [])
                    .find(item =>
                        item.stayKey ===
                        card.dataset.stayKey
                    );

            if (record) {
                belongingsRecordsCache[
                    card.dataset.stayKey
                ] = record;

                careRiskRecordsCache[
                    card.dataset.stayKey
                ] = record;

                directoryPhotoRecordsCache[
                    card.dataset.stayKey
                ] = record;

                setDirectoryDogPhoto(
                    card.dataset.stayKey,
                    record
                );

                setDirectoryCareFlags(
                    card.dataset.stayKey,
                    record
                );

                renderDirectoryOperationalSections(
                    card.dataset.stayKey,
                    record
                );
            }
        } catch (error) {
            alert('❌ PHOTO WAS NOT DELETED\n\n' + error.message);
            button.disabled = false;
        }
    }

    function escapeDashboardHtml(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function getCalendarEventDateString(event) {
        if (!event) return "";

        const props = event.extendedProps || {};
        const rawValue = props.rawStartDate || event.start || event.startStr || "";

        if (rawValue instanceof Date) {
            return rawValue.getFullYear() + '-' +
                String(rawValue.getMonth() + 1).padStart(2, '0') + '-' +
                String(rawValue.getDate()).padStart(2, '0');
        }

        return parseCsvDate(rawValue).slice(0, 10);
    }

    function getMeetGreetTime(event) {
        const props = (event && event.extendedProps) || {};

        if (props.time && String(props.time).trim()) {
            return String(props.time).trim();
        }

        const titleMatch = String((event && event.title) || "").match(/(\d{1,2}:\d{2})/);
        if (titleMatch) return titleMatch[1];

        const notesMatch = String(props.notes || "").match(/(\d{1,2}:\d{2})/);
        return notesMatch ? notesMatch[1] : "10:00";
    }

    function meetGreetTimeToMinutes(timeValue) {
        const match = String(timeValue || "").match(/(\d{1,2}):(\d{2})/);
        if (!match) return 24 * 60;

        const hours = Math.max(0, Math.min(23, Number(match[1])));
        const minutes = Math.max(0, Math.min(59, Number(match[2])));
        return (hours * 60) + minutes;
    }

    function updateTodayMeetGreetPanel(events) {
        const list = document.getElementById('today-meet-greet-list');
        const dateLabel = document.getElementById('meet-greet-today-date');
        if (!list) return;

        const todayStr = getLocalTodayDateString();
        const todayDate = new Date(todayStr + 'T00:00:00');

        if (dateLabel && !isNaN(todayDate.getTime())) {
            dateLabel.textContent = todayDate.toLocaleDateString('en-AU', {
                weekday: 'short',
                day: 'numeric',
                month: 'short'
            });
        }

        const todayMeetGreets = (Array.isArray(events) ? events : [])
            .filter(event => {
                const props = (event && event.extendedProps) || {};
                return props.isMeetGreet === true &&
                    getCalendarEventDateString(event) === todayStr;
            })
            .map(event => {
                const props = event.extendedProps || {};
                return {
                    time: getMeetGreetTime(event),
                    dogName: props.dogName || String(event.title || "").replace(/^.*Meet & Greet:\s*/i, '').trim() || "Unnamed dog",
                    breed: props.breed && props.breed !== "N/A" ? props.breed : ""
                };
            })
            .sort((a, b) => {
                const timeDiff = meetGreetTimeToMinutes(a.time) - meetGreetTimeToMinutes(b.time);
                if (timeDiff !== 0) return timeDiff;
                return a.dogName.localeCompare(b.dogName);
            });

        if (todayMeetGreets.length === 0) {
            list.innerHTML = '<li class="no-dogs">No Meet & Greets scheduled today</li>';
            return;
        }

        list.innerHTML = todayMeetGreets.map(item => {
            const safeTime = escapeDashboardHtml(item.time);
            const safeDogName = escapeDashboardHtml(item.dogName);
            const safeBreed = escapeDashboardHtml(item.breed);

            return `
                <li class="meet-greet-item">
                    <span class="meet-greet-time-badge">⏰ ${safeTime}</span>
                    <span class="meet-greet-details">
                        <span class="meet-greet-dog-name">🐾 ${safeDogName}</span>
                        ${safeBreed ? `<span class="meet-greet-breed">${safeBreed}</span>` : ''}
                    </span>
                </li>
            `;
        }).join('');
    }

    function updateUpcomingSevenDaysPanel(events) {
        const list =
            document.getElementById(
                'upcoming-list'
            );

        if (!list) return;

        const todayStr =
            getLocalTodayDateString();

        const today =
            new Date(
                todayStr +
                'T00:00:00'
            );

        const sevenDaysFromNow =
            new Date(
                today.getTime()
            );

        sevenDaysFromNow.setDate(
            sevenDaysFromNow.getDate() +
            7
        );

        const endStr =
            sevenDaysFromNow
                .getFullYear() +
            '-' +
            String(
                sevenDaysFromNow
                    .getMonth() + 1
            ).padStart(2, '0') +
            '-' +
            String(
                sevenDaysFromNow
                    .getDate()
            ).padStart(2, '0');

        const items = [];
        const seen = new Set();

        (Array.isArray(events)
            ? events
            : []
        ).forEach(event => {
            const props =
                (event &&
                 event.extendedProps) ||
                {};

            const dateStr =
                getCalendarEventDateString(
                    event
                );

            /*
             * Keep the same behaviour as the existing arrivals panel:
             * tomorrow through seven days from today. Today's Meet & Greets
             * remain in the separate "Meet & Greets Today" panel.
             */
            if (
                !dateStr ||
                dateStr <= todayStr ||
                dateStr > endStr
            ) {
                return;
            }

            if (
                props.isPotential === true
            ) {
                return;
            }

            const dogName =
                String(
                    props.dogName ||
                    event.title ||
                    'Unnamed dog'
                )
                    .replace(
                        /^.*Meet & Greet:\s*/i,
                        ''
                    )
                    .replace(
                        /^⏰\s*\d{1,2}:\d{2}\s*-\s*/i,
                        ''
                    )
                    .trim() ||
                'Unnamed dog';

            if (
                props.isMeetGreet === true
            ) {
                const time =
                    getMeetGreetTime(
                        event
                    );

                const key =
                    [
                        'meet',
                        dogName.toLowerCase(),
                        dateStr,
                        time
                    ].join('|');

                if (seen.has(key)) {
                    return;
                }

                seen.add(key);

                items.push({
                    type: 'meet',
                    dateStr,
                    time,
                    sortTime:
                        meetGreetTimeToMinutes(
                            time
                        ),
                    dogName
                });

                return;
            }

            /*
             * Normal/confirmed boarding event:
             * the event start is the arrival date.
             */
            const bookingType =
                String(
                    props.bookingType ||
                    ''
                ).toLowerCase();

            if (
                bookingType ===
                    'meet & greet' ||
                bookingType ===
                    'potential stay'
            ) {
                return;
            }

            const key =
                [
                    'arrival',
                    dogName.toLowerCase(),
                    dateStr
                ].join('|');

            if (seen.has(key)) {
                return;
            }

            seen.add(key);

            items.push({
                type: 'arrival',
                dateStr,
                time: '',
                sortTime: -1,
                dogName
            });
        });

        items.sort((a, b) => {
            const dateCompare =
                a.dateStr.localeCompare(
                    b.dateStr
                );

            if (dateCompare !== 0) {
                return dateCompare;
            }

            /*
             * Boarding arrivals appear first on a shared date,
             * followed by Meet & Greets in expected-time order.
             */
            if (a.type !== b.type) {
                return a.type ===
                    'arrival'
                    ? -1
                    : 1;
            }

            if (
                a.type === 'meet'
            ) {
                const timeCompare =
                    a.sortTime -
                    b.sortTime;

                if (timeCompare !== 0) {
                    return timeCompare;
                }
            }

            return a.dogName
                .localeCompare(
                    b.dogName
                );
        });

        if (!items.length) {
            list.innerHTML =
                '<li class="no-dogs">No arrivals or Meet & Greets scheduled in the next 7 days</li>';
            return;
        }

        list.innerHTML =
            items.map(item => {
                const date =
                    new Date(
                        item.dateStr +
                        'T00:00:00'
                    );

                const dateLabel =
                    Number.isNaN(
                        date.getTime()
                    )
                        ? item.dateStr
                        : (
                            date.getDate() +
                            '/' +
                            (
                                date.getMonth() +
                                1
                            )
                        );

                const safeDog =
                    escapeDashboardHtml(
                        item.dogName
                    );

                const safeDate =
                    escapeDashboardHtml(
                        dateLabel
                    );

                if (
                    item.type ===
                    'meet'
                ) {
                    const safeTime =
                        escapeDashboardHtml(
                            item.time
                        );

                    return `
                        <li class="upcoming-meet-greet">
                            <span class="upcoming-meet-greet-label">
                                🤝 Meet &amp; Greet: ${safeDog}
                            </span>
                            <span class="upcoming-meet-greet-meta">
                                <span class="upcoming-meet-time">
                                    ⏰ ${safeTime}
                                </span>
                                <span class="date-badge">
                                    ${safeDate}
                                </span>
                            </span>
                        </li>
                    `;
                }

                return `
                    <li>
                        <span>
                            ⏳ ${safeDog}
                        </span>
                        <span class="date-badge">
                            ${safeDate}
                        </span>
                    </li>
                `;
            }).join('');
    }


    function refreshCalendarData() {
        if (!globalCalendar) return;

        const csvText = localStorage.getItem('boardingDataCache') || "";
        const parsedCsv = window.WaffleCsv?.parse(csvText);
        if (!parsedCsv?.ok) return false;

        globalCalendar.getEventSources().forEach(source => source.remove());

        dailyCapacityCounts = {}; 

        const spreadsheetEvents = parseCSVToEvents(csvText);
        const localMeets = getLocalArray('temporaryMeetGreets');
        const localPotentials = getLocalArray('temporaryPotentialStays');
        const localConfirmed = getLocalArray('temporaryConfirmedStays');

        localPotentials.forEach(addLocalEventCapacity);
        localConfirmed.forEach(addLocalEventCapacity);

        const allCalendarEvents =
            typeof v1104ComposeCalendarEvents === 'function'
                ? v1104ComposeCalendarEvents(
                    spreadsheetEvents,
                    localMeets,
                    localPotentials,
                    localConfirmed
                  )
                : spreadsheetEvents.concat(
                    localMeets,
                    localPotentials,
                    localConfirmed
                  );

        updateFullyBookedPanel();
        updateTodayMeetGreetPanel(allCalendarEvents);
        updateUpcomingSevenDaysPanel(allCalendarEvents);
        renderV10OperationsHome(allCalendarEvents);
        globalCalendar.addEventSource(allCalendarEvents);
        applyCurrentSearchFilter();
    }

    function updateFullyBookedPanel() {
        const capacityList =
            document.getElementById('full-dates-list');

        if (!capacityList) return;

        const todayStr =
            getLocalTodayDateString();

        const addDays = (dateStr, days) => {
            const date =
                new Date(dateStr + 'T00:00:00');

            date.setDate(
                date.getDate() + days
            );

            return (
                date.getFullYear() +
                '-' +
                String(date.getMonth() + 1).padStart(2, '0') +
                '-' +
                String(date.getDate()).padStart(2, '0')
            );
        };

        // Always show at least a 14-day capacity outlook.
        const minimumHorizonEnd =
            addDays(todayStr, 13);

        const futureScheduledDates =
            Object.keys(dailyCapacityCounts)
                .filter(dateStr =>
                    dateStr >= todayStr
                )
                .sort();

        const latestScheduledDate =
            futureScheduledDates.length
                ? futureScheduledDates[
                    futureScheduledDates.length - 1
                  ]
                : todayStr;

        const horizonEnd =
            latestScheduledDate > minimumHorizonEnd
                ? latestScheduledDate
                : minimumHorizonEnd;

        const capacityBand = count => {
            if (count >= 4) {
                return {
                    key: 'red',
                    label: 'Full',
                    dot: '🔴',
                    badgeClass: 'capacity-red'
                };
            }

            if (count === 3) {
                return {
                    key: 'amber',
                    label: 'Busy',
                    dot: '🟠',
                    badgeClass: 'capacity-amber'
                };
            }

            return {
                key: 'green',
                label: 'Available',
                dot: '🟢',
                badgeClass: 'capacity-green'
            };
        };

        const dates = [];
        let cursor = todayStr;

        while (cursor <= horizonEnd) {
            const count =
                Number(
                    dailyCapacityCounts[cursor] || 0
                );

            dates.push({
                date: cursor,
                count,
                band: capacityBand(count)
            });

            cursor = addDays(cursor, 1);
        }

        // Group consecutive dates by colour/status.
        const ranges = [];

        dates.forEach(item => {
            const current =
                ranges[ranges.length - 1];

            if (
                current &&
                current.band.key === item.band.key &&
                addDays(current.end, 1) === item.date
            ) {
                current.end = item.date;
                current.counts.push(item.count);
                return;
            }

            ranges.push({
                start: item.date,
                end: item.date,
                counts: [item.count],
                band: item.band
            });
        });

        const formatCapacityDate = dateStr => {
            const dateObj =
                new Date(dateStr + 'T00:00:00');

            return dateObj.toLocaleDateString(
                'en-AU',
                {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric'
                }
            );
        };

        capacityList.innerHTML =
            ranges.map(range => {
                const startLabel =
                    formatCapacityDate(range.start);

                const endLabel =
                    formatCapacityDate(range.end);

                const dateLabel =
                    range.start === range.end
                        ? startLabel
                        : `${startLabel} – ${endLabel}`;

                const minDogs =
                    Math.min(...range.counts);

                const maxDogs =
                    Math.max(...range.counts);

                const dogLabel =
                    minDogs === maxDogs
                        ? `${minDogs} ${minDogs === 1 ? 'DOG' : 'DOGS'}`
                        : `${minDogs}–${maxDogs} DOGS`;

                return `
                    <li>
                        <span class="capacity-range-label">
                            ${range.band.dot}
                            📅 ${dateLabel}
                        </span>
                        <span
                            class="date-badge ${range.band.badgeClass}"
                            title="${range.band.label}">
                            ${dogLabel}
                        </span>
                    </li>
                `;
            }).join('');
    }

    function applyCurrentSearchFilter() {
        if (!globalCalendar) return;
        const searchTerm = (document.getElementById('calendarSearch')?.value || "").toLowerCase().trim();
        globalCalendar.getEvents().forEach(ev => {
            if (searchTerm === "") { ev.setProp('display', 'auto'); } 
            else {
                const title = ev.title.toLowerCase();
                const breed = (ev.extendedProps.breed || '').toLowerCase();
                ev.setProp('display', (title.includes(searchTerm) || breed.includes(searchTerm)) ? 'auto' : 'none');
            }
        });

    }

    const BOARDING_EVENT_PALETTE = [
        '#334155', // slate
        '#1e3a8a', // navy blue
        '#1d4ed8', // royal blue
        '#4338ca', // indigo
        '#5b21b6', // violet
        '#166534', // forest green
        '#3f6212', // olive green
        '#7c2d12', // earth brown
        '#9f1239', // deep rose
        '#374151'  // graphite
    ];

    function stringToColor(str) {
        let hash = 0;
        const value = String(str || 'Boarding');
        for (let i = 0; i < value.length; i++) {
            hash = value.charCodeAt(i) + ((hash << 5) - hash);
        }
        return BOARDING_EVENT_PALETTE[Math.abs(hash) % BOARDING_EVENT_PALETTE.length];
    }

    function triggerCheckoutFlow(stayId, dogName) {
        if (confirm(`Has ${dogName} been picked up?`)) {
            const todayStr = getLocalTodayDateString();
            let currentlyPickedUp = JSON.parse(localStorage.getItem('pickedUpDogs_' + todayStr) || '[]');
            if (!currentlyPickedUp.includes(stayId)) {
                currentlyPickedUp.push(stayId);
                localStorage.setItem('pickedUpDogs_' + todayStr, JSON.stringify(currentlyPickedUp));
            }
            const csvText = localStorage.getItem('boardingDataCache') || "";
            parseCSVToEvents(csvText);
            if (globalCalendar) globalCalendar.refetchEvents();
        }
    }

    function routeToCalendarDate(dateStr) {
        if (globalCalendar && dateStr) {
            globalCalendar.gotoDate(dateStr);
        }
    }

    const DIRECTORY_EDIT_FIELD_CONFIG = {
        dogName: {
            label: 'Dog Name',
            placeholder: 'e.g. Waffle',
            multiline: false
        },
        breed: {
            label: 'Breed',
            placeholder: 'e.g. Pug',
            multiline: false
        },
        ownerName: {
            label: 'Owner',
            placeholder: 'Owner name',
            multiline: false
        },
        phone: {
            label: 'Contact Number',
            placeholder: 'e.g. 0412 345 678',
            multiline: false
        },
        notes: {
            label: 'Handover note',
            placeholder: 'Handover note for this stay',
            multiline: true
        }
    };

    function closeGuestDetailEditor() {
        const modal = document.getElementById('guestDetailEditModal');
        if (!modal) return;
        if (activeDirectoryEditContext?.saving) return;

        if (isGuestDetailEditorDirty() && !confirm('Discard your unsaved changes?')) {
            return;
        }

        const returnFocusTarget = activeDirectoryEditContext?.returnFocusTarget || activeDirectoryEditContext?.trigger;
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
        activeDirectoryEditContext = null;
        if (returnFocusTarget?.isConnected) returnFocusTarget.focus?.();

        const status = document.getElementById('guestDetailEditStatus');
        if (status) {
            status.textContent = '';
            status.className = 'guest-detail-edit-status';
        }
    }

    function getGuestDetailEditorValue() {
        const context = activeDirectoryEditContext;
        if (!context) return '';
        const control = DIRECTORY_EDIT_FIELD_CONFIG[context.fieldKey]?.multiline
            ? document.getElementById('guestDetailEditTextarea')
            : document.getElementById('guestDetailEditInput');
        return String(control?.value ?? '');
    }

    function isGuestDetailEditorDirty() {
        const context = activeDirectoryEditContext;
        return !!context && getGuestDetailEditorValue() !== String(context.initialValue ?? '');
    }

    function updateGuestDetailEditorDraftStatus() {
        const context = activeDirectoryEditContext;
        const status = document.getElementById('guestDetailEditStatus');
        const saveButton = document.getElementById('saveGuestDetailEdit');
        if (!context || !status || context.saving || context.conflict || context.failed || context.saved) return;
        const dirty = isGuestDetailEditorDirty();
        status.textContent = dirty ? 'Unsaved changes.' : 'No unsaved changes.';
        status.className = dirty ? 'guest-detail-edit-status is-unsaved' : 'guest-detail-edit-status is-clean';
        if (saveButton) saveButton.disabled = !dirty || !!context.unmatched;
    }

    function openGuestDetailEditor(trigger, returnFocusTarget = trigger) {
        if (!trigger) return;

        const card = trigger.closest('.directory-card');
        const fieldKey = String(
            trigger.dataset.directoryEditField || ''
        ).trim();

        const config = DIRECTORY_EDIT_FIELD_CONFIG[fieldKey];

        if (!card || !config) return;

        const dogName = String(
            card.dataset.directoryDogName || ''
        ).trim();

        const startDate = String(
            card.dataset.directoryStartDate || ''
        ).trim();

        const endDate = String(
            card.dataset.directoryEndDate || ''
        ).trim();

        const currentValue = String(
            trigger.dataset.directoryCurrentValue || ''
        );

        activeDirectoryEditContext = {
            card,
            trigger,
            returnFocusTarget,
            fieldKey,
            originalDogName: dogName,
            startDate,
            endDate,
            stayKey: String(card.dataset.directoryStayKey || '').trim(),
            identity: getDirectoryEditorIdentity(card),
            unmatched: directoryCardsForStayKey(card.dataset.directoryStayKey).length !== 1,
            initialValue: currentValue,
            saving: false,
            oldStayKey: String(
                card.dataset.directoryStayKey || ''
            ).trim()
        };

        const modal = document.getElementById('guestDetailEditModal');
        const title = document.getElementById('guestDetailEditTitle');
        const dogLine = document.getElementById('guestDetailEditDog');
        const label = document.getElementById('guestDetailEditLabel');
        const input = document.getElementById('guestDetailEditInput');
        const textarea = document.getElementById('guestDetailEditTextarea');
        const status = document.getElementById('guestDetailEditStatus');

        const rawDogNumber = String(card.dataset.directoryDogNumber || '').trim();
        const dogNumberDigits = rawDogNumber.replace(/^#/, '');
        const dogNumber = /^\d+$/.test(dogNumberDigits) && Number.isSafeInteger(Number(dogNumberDigits)) && Number(dogNumberDigits) > 0
            ? `#${dogNumberDigits.padStart(5, '0')}`
            : '';
        dogLine.textContent = [dogNumber, dogName,
            `${formatStayDateShort(startDate)} – ${formatStayDateShort(endDate)}`]
            .filter(Boolean).join(' · ');
        title.textContent = `Edit ${config.label}`;
        label.textContent = config.label;

        input.style.display = config.multiline ? 'none' : 'block';
        textarea.style.display = config.multiline ? 'block' : 'none';
        label.htmlFor = config.multiline ? textarea.id : input.id;

        input.autocomplete = 'off';
        input.inputMode = fieldKey === 'phone' ? 'tel' : 'text';
        input.spellcheck = fieldKey === 'breed';
        input.autocapitalize = ['dogName', 'ownerName', 'breed'].includes(fieldKey) ? 'words' : 'off';
        textarea.autocomplete = 'off';
        textarea.spellcheck = true;
        textarea.autocapitalize = 'sentences';
        textarea.rows = 3;
        textarea.maxLength = 2000;
        textarea.style.height = '';
        textarea.style.maxHeight = '240px';
        textarea.style.overflowY = 'auto';

        if (config.multiline) {
            textarea.value = currentValue;
            textarea.placeholder = config.placeholder;
        } else {
            input.value = currentValue;
            input.placeholder = config.placeholder;
            input.type = fieldKey === 'phone' ? 'tel' : 'text';
        }

        status.textContent = 'No unsaved changes.';
        status.className = 'guest-detail-edit-status is-clean';

        const resizeNotesEditor = () => {
            textarea.style.height = 'auto';
            const maxHeight = 240;
            const contentHeight = Number(textarea.scrollHeight) || 56;
            const nextHeight = Math.min(Math.max(contentHeight, 56), maxHeight);
            textarea.style.height = `${nextHeight}px`;
            textarea.style.overflowY = 'auto';
        };
        const handleDraftInput = () => {
            if (activeDirectoryEditContext) {
                activeDirectoryEditContext.failed = false;
                activeDirectoryEditContext.saved = false;
            }
            if (config.multiline) resizeNotesEditor();
            updateGuestDetailEditorDraftStatus();
        };
        input.oninput = handleDraftInput;
        textarea.oninput = handleDraftInput;

        const saveButton = document.getElementById('saveGuestDetailEdit');
        if (saveButton) saveButton.disabled = activeDirectoryEditContext.unmatched || currentValue === String(activeDirectoryEditContext.initialValue ?? '');
        if (activeDirectoryEditContext.unmatched) {
            status.textContent = 'This stay is ambiguous. Discard this draft before editing another stay.';
            status.className = 'guest-detail-edit-status is-error';
        }

        modal.classList.add('open');
        modal.setAttribute('aria-hidden', 'false');
        if (config.multiline) resizeNotesEditor();

        const openingContext = activeDirectoryEditContext;
        const openingFocus = document.activeElement;
        setTimeout(() => {
            const control = config.multiline ? textarea : input;
            const hasLayoutInfo = 'offsetWidth' in control || 'offsetHeight' in control ||
                typeof control.getClientRects === 'function';
            const controlVisible = control.isConnected !== false && control.style.display !== 'none' &&
                (!hasLayoutInfo || !!(control.offsetWidth || control.offsetHeight ||
                    (typeof control.getClientRects === 'function' && control.getClientRects().length)));
            if (
                activeDirectoryEditContext !== openingContext ||
                !modal.classList.contains('open') || !controlVisible ||
                document.activeElement !== openingFocus
            ) return;
            control.focus();
            if (!config.multiline) control.select();
        }, 30);
    }

    function decodeDirectoryCsvCell(value) {
        let text = String(value ?? '');

        if (text.startsWith('"') && text.endsWith('"')) {
            text = text.slice(1, -1).replace(/""/g, '"');
        }

        return text;
    }

    function encodeDirectoryCsvCell(value) {
        const text = String(value ?? '');

        if (/[",\r\n]/.test(text)) {
            return '"' + text.replace(/"/g, '""') + '"';
        }

        return text;
    }

    // Published CSV can lag a confirmed Sheets write. Keep the saved edit
    // visible only while the feed still shows that exact previous appointment.
    function projectSavedMeetGreetEdits(csv, fromFeed = false) {
        const edits = getLocalArray('savedMeetGreetEdits').filter(edit => edit.expires > Date.now());
        if (!edits.length) return csv;
        const parsed = window.WaffleCsv?.parse(csv);
        if (!parsed?.ok || !parsed.records.length) return csv;
        const headers = parsed.records[0].cells.map(value => String(value || '').trim().toLowerCase());
        const idColumn = headers.indexOf('stay id');
        const sourceColumn = headers.indexOf('request source');
        const data = parsed.records.slice(1);
        const matches = (cells, booking) => {
            if (String(cells[11] || '').trim().toLowerCase() !== 'meet & greet') return false;
            if (booking.stayId && idColumn >= 0 &&
                String(cells[idColumn] || '').trim().toLowerCase() !== booking.stayId.toLowerCase()) return false;
            return String(cells[1] || '').trim().toLowerCase() === booking.dogName.trim().toLowerCase() &&
                parseCsvDate(cells[3]) === booking.startDate &&
                parseCsvDate(cells[4]) === booking.endDate &&
                String(cells[2] || '').trim() === booking.breed.trim() &&
                (sourceColumn < 0 || !booking.requestSource || String(cells[sourceColumn] || '').trim() === booking.requestSource) &&
                String(cells[5] || '').trim() === booking.ownerName.trim() &&
                String(cells[6] || '').trim() === booking.phone.trim() &&
                String(cells[9] || '').trim() === booking.notes.trim();
        };
        let changed = false;
        const pending = edits.filter(({ before, booking }) => {
            const oldRows = data.filter(row => matches(row.cells, before));
            const savedRows = data.filter(row => matches(row.cells, booking));
            if (savedRows.length === 1 || oldRows.length !== 1) return false;
            const row = oldRows[0];
            const cells = [...row.cells];
            [cells[1], cells[2], cells[3], cells[4], cells[5], cells[6], cells[9]] =
                [booking.dogName, booking.breed, booking.startDate, booking.endDate, booking.ownerName, booking.phone, booking.notes];
            if (sourceColumn >= 0 && booking.requestSource) cells[sourceColumn] = booking.requestSource;
            row.cells = cells;
            row.raw = cells.map(window.WaffleCsv.encodeField).join(',');
            changed = true;
            return true;
        });
        if (fromFeed) setLocalArray('savedMeetGreetEdits', pending);
        return changed ? window.WaffleCsv.serialize(parsed.records) : csv;
    }

    function rememberMeetGreetEdit(before, booking) {
        const edits = getLocalArray('savedMeetGreetEdits').filter(edit => edit.expires > Date.now());
        edits.push({ before, booking, expires:Date.now() + 120000 });
        setLocalArray('savedMeetGreetEdits', edits);
        const cached = localStorage.getItem('boardingDataCache') || '';
        const updated = projectSavedMeetGreetEdits(cached);
        if (updated !== cached) localStorage.setItem('boardingDataCache', updated);
    }

    function patchGuestRecordInCachedCsv(original, record) {
        const csv = localStorage.getItem('boardingDataCache') || '';
        if (!csv || !record) return false;

        const parsedCsv = window.WaffleCsv?.parse(csv);
        if (!parsedCsv?.ok || !parsedCsv.records.length) return false;
        const targetDog = String(
            original.originalDogName || ''
        ).trim().toLowerCase();

        const targetStart = String(original.startDate || '').trim();
        const targetEnd = String(
            original.endDate || original.startDate || ''
        ).trim();

        for (let i = 1; i < parsedCsv.records.length; i++) {
            const row = parsedCsv.records[i];
            if (!row.raw.trim()) continue;
            const cells = [...row.cells];

            while (cells.length < 12) cells.push('');

            const rowDog = String(cells[1] || '').trim().toLowerCase();
            const rowStart = parseCsvDate(cells[3]);
            const rowEnd = parseCsvDate(cells[4]) || rowStart;
            const rowType = String(cells[11] || '').trim().toLowerCase();

            if (
                rowType === 'meet & greet' ||
                rowType === 'potential stay'
            ) {
                continue;
            }

            if (rowDog !== targetDog) continue;
            if (rowStart !== targetStart) continue;
            if (rowEnd !== targetEnd) continue;

            cells[1] = record.dogName || '';
            cells[2] = record.breed || '';
            cells[3] = record.startDate || targetStart;
            cells[4] = record.endDate || targetEnd;
            cells[5] = record.ownerName || '';
            cells[6] = record.phone || '';
            // Likes / Dislikes columns are legacy and no longer managed by the Web App.
            cells[9] = record.notes || '';
            cells[10] = record.editLink || cells[10] || '';
            cells[11] = record.bookingType || cells[11] || 'Boarding';

            row.raw = cells.map(window.WaffleCsv.encodeField).join(',');

            localStorage.setItem(
                'boardingDataCache',
                window.WaffleCsv.serialize(parsedCsv.records)
            );

            return true;
        }

        return false;
    }

    function migrateDirectoryClientStayKey(
        oldStayKey,
        newStayKey,
        newDogName,
        startDate,
        endDate
    ) {
        if (!oldStayKey || !newStayKey || oldStayKey === newStayKey) {
            return;
        }

        [
            belongingsRecordsCache,
            careRiskRecordsCache,
            directoryPhotoRecordsCache,
            directoryLegacyIntakeCache
        ].forEach(cache => {
            if (
                !cache ||
                !Object.prototype.hasOwnProperty.call(cache, oldStayKey)
            ) {
                return;
            }

            const oldRecord = cache[oldStayKey];
            delete cache[oldStayKey];

            if (oldRecord && typeof oldRecord === 'object') {
                cache[newStayKey] = {
                    ...oldRecord,
                    stayKey: newStayKey,
                    dogName: newDogName
                };
            } else {
                cache[newStayKey] = oldRecord;
            }
        });

        const todayKey =
            'pickedUpDogs_' + getLocalTodayDateString();

        const pickedUp = getLocalArray(todayKey);
        const oldPickupKey =
            `${activeDirectoryEditContext?.originalDogName || ''}_${startDate}_${endDate}`;
        const newPickupKey =
            `${newDogName}_${startDate}_${endDate}`;

        const oldIndex = pickedUp.indexOf(oldPickupKey);

        if (oldIndex !== -1) {
            pickedUp[oldIndex] = newPickupKey;
            setLocalArray(todayKey, Array.from(new Set(pickedUp)));
        }
    }

    async function saveGuestDetailFromEditor() {
        const context = activeDirectoryEditContext;
        if (!context || context.saving || context.conflict) return;

        const currentStayKey = String(
            context.card?.dataset?.directoryStayKey ||
            context.card?.dataset?.stayKey ||
            ''
        ).trim();
        const triggerCard = context.trigger?.closest?.('.directory-card') || null;
        const triggerField = String(
            context.trigger?.dataset?.directoryEditField || ''
        ).trim();
        const identityConflict = directoryIdentityConflicts(
            context.identity,
            getDirectoryEditorIdentity(context.card)
        );
        const stayCards = directoryCardsForStayKey(currentStayKey);
        if (
            context.unmatched ||
            !context.card?.isConnected ||
            !context.trigger?.isConnected ||
            !currentStayKey ||
            currentStayKey !== String(context.stayKey || context.oldStayKey || '').trim() ||
            triggerCard !== context.card ||
            triggerField !== String(context.fieldKey || '').trim() ||
            identityConflict ||
            stayCards.length !== 1
        ) {
            const status = document.getElementById('guestDetailEditStatus');
            const saveButton = document.getElementById('saveGuestDetailEdit');
            context.conflict = true;
            if (status) {
                status.textContent = identityConflict
                    ? 'This stay has different owner, contact, or breed details. Discard this draft before editing another stay.'
                    : 'This stay changed or is no longer available. Discard this draft before editing another stay.';
                status.className = 'guest-detail-edit-status is-error';
            }
            if (saveButton) saveButton.disabled = true;
            return;
        }

        const config = DIRECTORY_EDIT_FIELD_CONFIG[context.fieldKey];
        if (!config) return;

        const input = document.getElementById('guestDetailEditInput');
        const textarea = document.getElementById('guestDetailEditTextarea');
        const saveButton = document.getElementById('saveGuestDetailEdit');
        const cancelButton = document.getElementById('cancelGuestDetailEdit');
        const closeButton = document.getElementById('closeGuestDetailEditModal');
        const status = document.getElementById('guestDetailEditStatus');

        const value = String(
            config.multiline ? textarea.value : input.value
        ).trim();

        if (context.fieldKey === 'dogName' && !value) {
            status.textContent = '⚠️ Dog Name cannot be blank.';
            status.className =
                'guest-detail-edit-status is-error';
            return;
        }

        context.saving = true;
        saveButton.disabled = true;
        cancelButton.disabled = true;
        closeButton.disabled = true;
        input.disabled = true;
        textarea.disabled = true;
        saveButton.textContent = '⏳ Saving...';

        status.textContent =
            'Saving to the shared Google Sheet...';
        status.className = 'guest-detail-edit-status is-saving';

        try {
            const response = await sendPayloadToAppsScript({
                action: 'update_guest_detail',
                stayId: context.card.dataset.directoryStayId || '',
                dogId: context.card.dataset.directoryDogId || '',
                fieldKey: context.fieldKey,
                value,
                originalDogName: context.originalDogName,
                startDate: context.startDate,
                endDate: context.endDate
            });

            const record = response.record || null;

            if (!record) {
                throw new Error(
                    'The server saved the change but did not return the updated guest record.'
                );
            }

            patchGuestRecordInCachedCsv(context, record);

            if (context.fieldKey === 'notes') {
                const savedNote = String(record.notes ?? value).trim();
                context.trigger.dataset.directoryCurrentValue = savedNote;
                const fieldValue = context.trigger.querySelector('.directory-field-value');
                if (fieldValue) fieldValue.textContent = savedNote || 'No pet notes provided';
                context.card.dataset.v1088Notes = savedNote;
                renderDirectoryCareBrief(context.card);
            }

            const oldStayKey =
                response.oldStayKey ||
                context.oldStayKey ||
                makePotentialKey(
                    context.originalDogName,
                    context.startDate,
                    context.endDate
                );

            const newStayKey =
                response.newStayKey ||
                makePotentialKey(
                    record.dogName,
                    record.startDate,
                    record.endDate
                );

            migrateDirectoryClientStayKey(
                oldStayKey,
                newStayKey,
                record.dogName,
                record.startDate,
                record.endDate
            );

            status.textContent =
                `${response.fieldLabel || config.label} saved to the shared booking record.`;
            status.className =
                'guest-detail-edit-status is-success';
            context.initialValue = config.multiline ? textarea.value : input.value;
            context.saved = true;

            // Re-render all dashboard and calendar references immediately
            // from the locally patched copy while the published CSV catches up.
            refreshCalendarData();
            if (typeof v110LoadOperations === 'function') void v110LoadOperations({ noRender: true });

            const cachedCsv =
                localStorage.getItem('boardingDataCache') || '';

            loadCareRiskDashboard(cachedCsv)
                .catch(() => {});

        } catch (error) {
            console.error('Guest detail update failed:', error);

            status.textContent =
                'Save failed. Your draft is still here. ' + (error.message || String(error));

            status.className =
                'guest-detail-edit-status is-error';
            context.failed = true;

        } finally {
            context.saving = false;
            input.disabled = false;
            textarea.disabled = false;
            saveButton.disabled = !!context.unmatched || !!context.conflict ||
                String(config.multiline ? textarea.value : input.value) === String(context.initialValue ?? '');
            cancelButton.disabled = false;
            closeButton.disabled = false;
            saveButton.textContent = '💾 Save Changes';
        }
    }

    function routeToDatabaseCell(
        baseEditLink,
        targetColumnLetter,
        petName,
        attributeName = 'Booking Details'
    ) {
        // Kept only for calendar-event compatibility. Guest Directory
        // attributes now edit directly in the web app.
        if (baseEditLink && baseEditLink.startsWith('http')) {
            const confirmRedirect = confirm(
                `✏️ Open ${attributeName} for ${petName} in the master Google Sheet?`
            );

            if (confirmRedirect) {
                let targetUrl = baseEditLink
                    .replace(
                        /range=\d+/,
                        `range=${targetColumnLetter}\$&`
                    )
                    .replace(
                        'range=',
                        `range=${targetColumnLetter}`
                    );

                if (!targetUrl.includes('range=')) {
                    const rowMatch =
                        baseEditLink.match(/range=(\d+)/) ||
                        baseEditLink.match(/=(\d+)$/);

                    const rowNum = rowMatch ? rowMatch[1] : '';

                    targetUrl =
                        baseEditLink.split('&range=')[0] +
                        `&range=${targetColumnLetter}${rowNum}`;
                }

                window.open(targetUrl, '_blank');
            }
        }
    }

    function buildExternalIntakeLink(token) {
        if (!token) return '';
        const url = new URL('palz-intake.html', window.location.href);
        url.hash = new URLSearchParams({ token }).toString();
        return url.href;
    }

    function directoryIntakeMatchesCard(record, card) {
        const id = value => String(value || '').trim().toLowerCase();
        if (!record || record.storedProfileFallback || !card?.dataset.directoryStayId || !card.dataset.directoryDogId) return false;
        return id(record.stayId) === id(card.dataset.directoryStayId) &&
            id(record.dogId) === id(card.dataset.directoryDogId) &&
            record.stayKey === card.dataset.directoryStayKey &&
            id(record.dogName) === id(card.dataset.directoryDogName) &&
            record.startDate === card.dataset.directoryStartDate &&
            record.endDate === card.dataset.directoryEndDate;
    }

    function directoryIntakeSlot(value) {
        const stayId = String(value?.dataset?.directoryStayId || value?.stayId || '').trim().toLowerCase();
        const stayKey = String(value?.dataset?.directoryStayKey || value?.stayKey || '').trim();
        return stayId ? 'id:' + stayId : stayKey ? 'legacy:' + stayKey : '';
    }

    function getCurrentDirectoryOwnerCareLink(card) {
        if (!card?.matches?.('.directory-card')) return null;
        const stayKey = String(card.dataset.directoryStayKey || card.dataset.stayKey || '');
        const stayId = String(card.dataset.directoryStayId || '');
        const dogId = String(card.dataset.directoryDogId || '');
        const dogName = String(card.dataset.directoryDogName || card.dataset.dogName || '').trim();
        const startDate = String(card.dataset.directoryStartDate || card.dataset.startDate || '');
        const endDate = String(card.dataset.directoryEndDate || card.dataset.endDate || '');
        if (!stayKey || !stayId || !dogId || !dogName || !startDate || !endDate) return null;
        const slot = directoryIntakeSlot(card);
        const stayMatches = Array.from(document.querySelectorAll('.directory-card')).filter(candidate =>
            directoryIntakeSlot(candidate) === slot);
        if (stayMatches.length !== 1 || stayMatches[0] !== card) return null;
        const record = directoryIntakeStatusCache[slot];
        if (!record?.token || !directoryIntakeMatchesCard(record, card)) return null;
        const link = buildExternalIntakeLink(record.token);
        if (!link) return null;
        return { link, stayKey, stayId, dogId, dogName, startDate, endDate };
    }
    window.WAFFLE_CARE_LINKS = Object.freeze({ getCurrent: getCurrentDirectoryOwnerCareLink });

    async function copyIntakeLinkToClipboard(link) {
        if (!link) return false;

        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(link);
                return true;
            }
        } catch (_) {}

        window.prompt(
            'Copy this Waffle Boarding House intake link:',
            link
        );
        return false;
    }

    function getIntakeCompletionTimestamp(record, fallback = Infinity) {
        if (!record) return fallback;

        const raw =
            record.submittedAt ||
            record.uploadedAt ||
            record.updatedAt ||
            '';

        const parsed =
            Date.parse(String(raw || ''));

        return Number.isFinite(parsed)
            ? parsed
            : fallback;
    }

    function getStoredDigitalProfileIntakeStatus(stayKey) {
        const record =
            directoryPhotoRecordsCache[stayKey] ||
            belongingsRecordsCache[stayKey] ||
            careRiskRecordsCache[stayKey] ||
            null;

        if (!record) return null;

        const source =
            String(record.intakeAttributesSource || '')
                .trim()
                .toLowerCase();

        const attributes =
            record.intakeAttributes &&
            typeof record.intakeAttributes === 'object'
                ? record.intakeAttributes
                : {};

        const hasAttributes =
            Number(
                record.intakeFieldCount ||
                0
            ) > 0 ||
            Object.values(attributes)
                .some(value =>
                    String(value ?? '').trim()
                );

        if (
            !hasAttributes ||
            !source.startsWith('digital intake')
        ) {
            return null;
        }

        return {
            stayKey,
            status: 'Complete',
            token: '',
            dogName: record.dogName || '',
            submittedAt: record.updatedAt || '',
            pdfUrl: '',
            storedProfileFallback: true
        };
    }

    function getEffectiveDirectoryDigitalIntakeRecord(stayKey, card) {
        const cached = directoryIntakeStatusCache[directoryIntakeSlot(card)];
        if (directoryIntakeMatchesCard(cached, card)) return cached;
        if (cached?.storedProfileFallback) return { ...cached, token:'', pdfUrl:'' };
        return getStoredDigitalProfileIntakeStatus(stayKey);
    }

    function reconcileDirectoryDigitalIntakeFromProfile(
        stayKey,
        profileRecord
    ) {
        if (!profileRecord) return;

        const source =
            String(profileRecord.intakeAttributesSource || '')
                .trim()
                .toLowerCase();

        const attributes =
            profileRecord.intakeAttributes &&
            typeof profileRecord.intakeAttributes === 'object'
                ? profileRecord.intakeAttributes
                : {};

        const hasAttributes =
            Object.values(attributes)
                .some(value =>
                    String(value ?? '').trim()
                );

        if (
            !hasAttributes ||
            !source.startsWith('digital intake')
        ) {
            return;
        }

        const matchingCards = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(card => card.dataset.directoryStayKey === stayKey);
        if (matchingCards.length !== 1) return;
        const card = matchingCards[0];
        const slot = directoryIntakeSlot(card);
        if (directoryIntakeStatusCache[slot]) return;
        const fallback = {
            stayKey, status: 'Complete', token: '', pdfUrl: '',
            dogName: profileRecord.dogName || '',
            submittedAt: profileRecord.updatedAt || '',
            storedProfileFallback: true
        };
        directoryIntakeStatusCache[slot] = fallback;
        setDirectoryIntakeStatus(stayKey, fallback, card);
    }

    function applyDirectoryIntakeMethodVisibility(stayKey, selectedCard) {
        const digitalStrip = selectedCard?.querySelector('[data-directory-intake]') || Array.from(
            document.querySelectorAll(
                '[data-directory-intake]'
            )
        ).find(element =>
            String(
                element.dataset.directoryIntake ||
                ''
            ) ===
            String(stayKey || '')
        );

        const legacyStrip = selectedCard?.querySelector('[data-directory-legacy]') || Array.from(
            document.querySelectorAll(
                '[data-directory-legacy]'
            )
        ).find(element =>
            String(
                element.dataset.directoryLegacy ||
                ''
            ) ===
            String(stayKey || '')
        );

        if (
            !digitalStrip ||
            !legacyStrip
        ) {
            return;
        }

        const digitalRecord =
            getEffectiveDirectoryDigitalIntakeRecord(stayKey, digitalStrip.closest('.directory-card'));

        const legacyGroup =
            directoryLegacyIntakeCache[
                stayKey
            ] || null;

        const digitalComplete =
            !!digitalRecord &&
            String(
                digitalRecord.status || ''
            ).toLowerCase() ===
                'complete';

        const legacyComplete =
            !!legacyGroup &&
            !!legacyGroup.latest;

        // These are independent records. Keep both states visible so a saved
        // legacy PDF cannot hide an outstanding digital intake link.
        if (digitalStrip.hidden) digitalStrip.hidden = false;
        if (legacyStrip.hidden) legacyStrip.hidden = false;

        const card =
            digitalStrip.closest(
                '.directory-card'
            );

        if (card) {
            const intakeMethod = digitalComplete
                ? 'digital'
                : legacyComplete
                    ? 'legacy'
                    : 'none';
            if (card.dataset.intakeMethod !== intakeMethod) card.dataset.intakeMethod = intakeMethod;
        }
    }


    function notifyOwnerCareLinkAvailability(stayKey, record, card) {
        if (!card) return;
        const detail = {
            stayKey,
            stayId: String(card.dataset.directoryStayId || ''),
            dogId: String(card.dataset.directoryDogId || ''),
            dogName: String(card.dataset.directoryDogName || '').trim(),
            startDate: String(card.dataset.directoryStartDate || ''),
            endDate: String(card.dataset.directoryEndDate || '')
        };
        if (record?.token && directoryIntakeMatchesCard(record, card)) {
            const link = buildExternalIntakeLink(record.token);
            if (link) {
                window.dispatchEvent(new CustomEvent('waffle:owner-care-link-ready', { detail: { ...detail, link } }));
                return;
            }
        }
        window.dispatchEvent(new CustomEvent('waffle:owner-care-link-unavailable', { detail }));
    }

    function setDirectoryIntakeStatus(stayKey, record, selectedCard) {
        const strip = selectedCard?.querySelector('[data-directory-intake]') || Array.from(
            document.querySelectorAll('[data-directory-intake]')
        ).find(element =>
            String(element.dataset.directoryIntake || '') ===
            String(stayKey || '')
        );

        const card = strip?.closest('.directory-card');
        if (!directoryIntakeMatchesCard(record, card)) {
            const stored = record?.storedProfileFallback ? record : null;
            record = stored ? { ...stored, token:'', pdfUrl:'', storedProfileFallback:true } : null;
        }
        notifyOwnerCareLinkAvailability(stayKey, record, card);
        if (!strip) return;
        setDirectorySummaryAttribute(strip, 'aria-busy', 'false');
        const dogName = strip.closest('.directory-card')?.dataset.directoryDogName || 'this dog';

        const websiteLink = record?.token ? new URL('palz-intake.html', window.location.href) : null;
        if (websiteLink) websiteLink.hash = new URLSearchParams({ token: record.token }).toString();
        const websiteAction = websiteLink ? `<a class="directory-intake-action" href="${escapeDashboardHtml(websiteLink.href)}" target="_blank" rel="noopener noreferrer">Open website intake</a>` : '';

        // Render the final icon markup once so a refresh preserves existing
        // controls and focus after the icon decorator has run.
        const icon = name => window.PALZ_ICONS?.svg(name) || '';
        if (!record) {
            setDirectorySummaryHtml(strip, `
                <div class="directory-intake-state">
                    <strong class="directory-record-kicker">Digital intake</strong>
                    <span class="directory-intake-dot is-not-sent"></span>
                    <span>No digital intake on file</span>
                </div>
                <button
                    type="button"
                    class="directory-intake-action is-primary"
                    data-create-intake-link
                    aria-label="Create ${escapeDashboardHtml(dogName)} intake link">
                    ${icon('document')} Create Link
                </button>
            `, 'digitalIntakeGeneratedHtml');

            applyDirectoryIntakeMethodVisibility(stayKey, card);
            renderDirectoryCareBriefForStay(stayKey, card);
            return;
        }

        const status = String(record.status || 'Awaiting Owner');
        const submittedAt = !record.storedProfileFallback
            ? getTrustedDirectoryIntakeReceiptTimestamp(record.submittedAt)
            : '';
        const submitted = submittedAt
            ? formatAuditTimestamp(submittedAt)
            : '';
        const profileUpdatedAt = record.storedProfileFallback
            ? getTrustedDirectoryIntakeReceiptTimestamp(record.submittedAt)
            : '';
        const profileUpdated = profileUpdatedAt ? formatAuditTimestamp(profileUpdatedAt) : '';
        const receiptCard = strip.closest('.directory-card');
        const receiptIdentity = receiptCard ? [
            String(receiptCard.dataset.directoryStayKey || receiptCard.dataset.stayKey || ''),
            String(receiptCard.dataset.directoryDogId || ''),
            String(receiptCard.dataset.directoryStayId || ''),
            String(receiptCard.dataset.directoryDogName || receiptCard.dataset.dogName || '').trim().toLocaleLowerCase(),
            String(receiptCard.dataset.directoryStartDate || receiptCard.dataset.startDate || ''),
            String(receiptCard.dataset.directoryEndDate || receiptCard.dataset.endDate || '')
        ].join('|') : '';

        if (status === 'Complete') {
            setDirectorySummaryHtml(strip, `
                <div class="directory-intake-state">
                    <strong class="directory-record-kicker">Digital intake</strong>
                    <span class="directory-intake-dot is-complete"></span>
                    <span class="directory-record-status">Intake complete</span>
                    ${record.storedProfileFallback || submitted ? `
                        <span class="directory-record-meta"${submittedAt && receiptIdentity ? ` data-intake-received-at="${escapeDashboardHtml(submittedAt)}" data-intake-received-for="${escapeDashboardHtml(receiptIdentity)}"` : ''}>${record.storedProfileFallback ? 'Stored profile' : ''}${profileUpdated ? ` · Updated ${escapeDashboardHtml(profileUpdated)}` : ''}${submitted ? escapeDashboardHtml(submitted) : ''}</span>
                    ` : ''}
                </div>
                <div class="directory-intake-actions">
                    ${record.pdfUrl ? `
                        <a
                            href="${escapeDashboardHtml(record.pdfUrl)}"
                            target="_blank"
                            rel="noopener"
                            class="directory-intake-action is-pdf is-primary" data-care-intake-pdf-link="${escapeDashboardHtml(receiptIdentity)}"
                            aria-label="View ${escapeDashboardHtml(dogName)} submitted intake PDF">
                            📄 View PDF
                        </a>
                    ` : ''}
                    ${record.token ? `
                        <button
                            type="button"
                            class="directory-intake-action${record.pdfUrl ? '' : ' is-primary'}"
                            data-create-intake-link
                            aria-label="Copy ${escapeDashboardHtml(dogName)} intake link">
                            ${icon('link')} Copy Link
                        </button>
                    ` : `
                        <span class="directory-intake-action is-pdf">
                            ${icon('check')} Saved
                        </span>
                    `}
                    ${websiteAction}
                </div>
            `, 'digitalIntakeGeneratedHtml');

            applyDirectoryIntakeMethodVisibility(stayKey, card);
            renderDirectoryCareBriefForStay(stayKey, card);
            return;
        }

        setDirectorySummaryHtml(strip, `
            <div class="directory-intake-state">
                <strong class="directory-record-kicker">Digital intake</strong>
                <span class="directory-intake-dot is-awaiting"></span>
                <span>Awaiting owner</span>
            </div>
            <button
                type="button"
                class="directory-intake-action is-primary"
                data-create-intake-link
                aria-label="Copy ${escapeDashboardHtml(dogName)} intake link">
                ${icon('link')} Copy Link
            </button>
            ${websiteAction}
        `, 'digitalIntakeGeneratedHtml');

        applyDirectoryIntakeMethodVisibility(stayKey, card);
        renderDirectoryCareBriefForStay(stayKey, card);
    }

    function renderDirectoryCareBriefForStay(stayKey, selectedCard) {
        const card = selectedCard || Array.from(document.querySelectorAll('.directory-card')).find(item =>
            String(item.dataset.stayKey || item.dataset.directoryStayKey || '') === String(stayKey || '')
        );
        if (card) renderDirectoryCareBrief(card);
    }

    async function hydrateDirectoryIntakeStatuses(options = {}) {
        const requestedKeys = Array.isArray(options.stayKeys) ? new Set(options.stayKeys.map(String)) : null;
        const cards = options.card ? [options.card] : Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]'))
            .filter(card => !requestedKeys || requestedKeys.has(card.dataset.directoryStayKey));
        const batches = { stayIds: [], stayKeys: [] };
        const waiting = new Set();
        for (const card of cards) {
            const slot = directoryIntakeSlot(card);
            if (!slot) continue;
            const key = card.dataset.directoryStayKey;
            const cached = directoryIntakeStatusCache[slot];
            const identity = getDirectoryProfileReadIdentity(card).cacheKey;
            const known = directoryIntakeStatusFreshness.get(slot);
            const sameIdentity = known?.identity === identity;
            const fresh = !options.force && sameIdentity && known.fetchedAt > Date.now() - 15000;
            const verified = directoryIntakeMatchesCard(cached, card);
            const knownMissing = cached === null && sameIdentity;
            if (verified || knownMissing || cached?.storedProfileFallback) setDirectoryIntakeStatus(key, cached, card);
            if (fresh && (verified || knownMissing)) continue;
            let entry = directoryIntakeReads.get(slot);
            if (!entry || entry.identity !== identity) {
                const stayId = card.dataset.directoryStayId;
                entry = { slot, identity, value: stayId || key, cards: new Set(), promise: null };
                directoryIntakeReads.set(slot, entry);
                batches[stayId ? 'stayIds' : 'stayKeys'].push(entry);
            }
            entry.cards.add(card);
            waiting.add(entry);
        }
        const fetchStatus = async (field, entries) => {
            const currentCards = entry => [...entry.cards].filter(card => card.isConnected &&
                directoryIntakeSlot(card) === entry.slot &&
                getDirectoryProfileReadIdentity(card).cacheKey === entry.identity);
            try {
                const response = await queryAppsScript({ action:'get_intake_statuses', [field]:entries.map(entry => entry.value) }, {
                    maxAttempts: 2, timeoutMs: 45000
                });
                if (response?.result !== 'success' || !Array.isArray(response.records)) throw new Error('Invalid intake status response');
                const results = new Map(response.records.map(record => [directoryIntakeSlot(record), record]));
                const fetchedAt = Date.now();
                for (const entry of entries) {
                    if (directoryIntakeReads.get(entry.slot) !== entry) continue;
                    for (const card of currentCards(entry)) {
                        const record = results.get(entry.slot) || null;
                        directoryIntakeStatusCache[entry.slot] = record;
                        directoryIntakeStatusFreshness.set(entry.slot, { identity: entry.identity, fetchedAt });
                        setDirectoryIntakeStatus(card.dataset.directoryStayKey, record, card);
                    }
                }
            } catch (error) {
                console.error('Digital intake status could not be loaded:', error);
                for (const entry of entries) {
                    if (directoryIntakeReads.get(entry.slot) !== entry || directoryIntakeStatusCache[entry.slot]) continue;
                    for (const card of currentCards(entry)) {
                        renderDirectoryRecordReadFailure(card.querySelector('[data-directory-intake]'),
                            card.dataset.directoryStayKey, 'intake', 'Digital intake');
                    }
                }
            } finally {
                for (const entry of entries) {
                    if (directoryIntakeReads.get(entry.slot) === entry) directoryIntakeReads.delete(entry.slot);
                }
            }
        };
        for (const [field, entries] of Object.entries(batches)) {
            if (entries.length) {
                const promise = fetchStatus(field, entries);
                for (const entry of entries) entry.promise = promise;
            }
        }
        await Promise.all([...waiting].map(entry => entry.promise));
    }

    async function createOrCopyDirectoryIntakeLink(card) {
        if (!card) return;

        const dogName = String(
            card.dataset.directoryDogName || ''
        ).trim();

        const startDate = String(
            card.dataset.directoryStartDate || ''
        ).trim();

        const endDate = String(
            card.dataset.directoryEndDate || ''
        ).trim();

        const stayKey = String(
            card.dataset.directoryStayKey || ''
        ).trim();

        const stayId = String(card.dataset.directoryStayId || '').trim();
        const dogId = String(card.dataset.directoryDogId || '').trim();
        if (!stayId || !dogId) throw new Error('Refresh the profile to verify the pet and stay before preparing an intake link.');

        const existing = getCurrentDirectoryOwnerCareLink(card);
        if (existing) {
            await copyIntakeLinkToClipboard(existing.link);
            alert(`Intake link copied for ${dogName}.`);
            return;
        }

        const response = await sendPayloadToAppsScript({
            action: 'create_intake_link', dogName, startDate, endDate, stayId, dogId
        });
        const intake = response.intake;
        if (!card.isConnected || !intake?.token || !directoryIntakeMatchesCard(intake, card)) {
            throw new Error('The intake link could not be verified for this booking. Refresh the profile and try again.');
        }

        const slot = directoryIntakeSlot(card);
        directoryIntakeReads.delete(slot);
        directoryIntakeStatusCache[slot] = intake;
        directoryIntakeStatusFreshness.set(slot, { identity: getDirectoryProfileReadIdentity(card).cacheKey, fetchedAt: Date.now() });
        setDirectoryIntakeStatus(stayKey, intake, card);
        await copyIntakeLinkToClipboard(buildExternalIntakeLink(intake.token));
        alert(`Digital intake link ready for ${dogName}.`);
    }

    function showPotentialStayModal() {
        const original = document.querySelector('[data-potential-original]');
        if (original) {
            potentialOriginalValues = activeEditingPotential
                ? Object.fromEntries(Object.keys(potentialOriginalFields).map(key => [key, document.getElementById(key).value]))
                : null;
            const {dogName, ownerName, rawStartDate, rawEndDate} = activeEditingPotential || {};
            original.querySelector('[data-original-booking-details]').textContent = [dogName, ownerName,
                [rawStartDate, rawEndDate].filter(Boolean).map(formatStayDateShort).join(' – ')].filter(Boolean).join(' · ');
            updatePotentialOriginal();
        }
        queueMicrotask(refreshPotentialOverlap);
        const modal = document.getElementById('potentialStayModal');
        modal.querySelector('[data-potential-intake-result]')?.remove();
        document.getElementById('potentialIntakeLinkBtn').disabled = false;
        modal.hidden = false;
        modal.scrollTop = 0;
        modal.querySelector('.modal-content-panel').scrollTop = 0;
    }

    async function createOrCopyPotentialIntakeLink() {
        const selected = activeEditingPotential;
        if (!selected) return;
        const modal = document.getElementById('potentialStayModal');
        const button = document.getElementById('potentialIntakeLinkBtn');
        let result = modal.querySelector('[data-potential-intake-result]');
        if (!result) {
            result = document.createElement('div');
            result.dataset.potentialIntakeResult = '';
            result.innerHTML = '<p role="status"></p><input type="url" readonly aria-label="Owner intake link" hidden>';
            document.getElementById('potentialActionControls').before(result);
        }
        const status = result.querySelector('[role=status]');
        const field = result.querySelector('input');
        const isCurrent = () => selected === activeEditingPotential && result.isConnected && modal.style.display !== 'none';
        button.disabled = true;
        try {
            if (!field.value) {
                status.textContent = 'Preparing the intake link for the saved stay…';
                const response = await sendPayloadToAppsScript({
                    action: 'create_intake_link',
                    potentialStay: true,
                    stayId: selected.stayId,
                    dogId: selected.dogId,
                    dogName: selected.dogName,
                    startDate: selected.rawStartDate,
                    endDate: selected.rawEndDate
                });
                if (!isCurrent()) return;
                const link = response?.intake?.link;
                if (!link || new URL(link).protocol !== 'https:') throw new Error('No valid intake link was returned.');
                field.value = link;
                field.hidden = false;
            }
            try {
                await navigator.clipboard.writeText(field.value);
                if (isCurrent()) status.textContent = 'Intake link copied.';
            } catch (_) {
                if (!isCurrent()) return;
                status.textContent = 'Intake link ready. Copy the selected link below or tap Copy Intake Link again.';
                field.focus();
                field.select();
            }
        } catch (error) {
            if (isCurrent()) status.textContent = error.message;
        } finally {
            if (isCurrent()) button.disabled = false;
        }
    }


    function isExpectedLegacyIntakeUpdate(event, data, context, expectedOrigin) {
        const trustedAppsScriptOrigin = event.origin === 'https://script.googleusercontent.com' && expectedOrigin === 'https://script.google.com';
        if (!context || !context.popup || event.source !== context.popup || (event.origin !== expectedOrigin && !trustedAppsScriptOrigin)) return false;
        if (!data?.stayKey || (context.stayKey && String(data.stayKey) !== context.stayKey)) return false;
        if (context.documentId && String(data.documentId || '') !== context.documentId) return false;
        return true;
    }

    function refreshLegacyIntakeAfterUpdate(context, stayKey) {
        context.updated = true;
        // Wait for any pre-upload focus read before checking confirmed state.
        const prior = context.returnPromise || Promise.resolve();
        context.returnPromise = prior.catch(() => {}).then(() =>
            hydrateDirectoryLegacyIntakes({ force: true, stayKeys: [stayKey], expectedIdentity: context.identity })
        ).catch(error => console.error(error)).finally(() => { context.returnPromise = null; });
        return context.returnPromise;
    }

    function buildLegacyIntakeUrl(
        stayKey = '',
        documentId = ''
    ) {
        const baseUrl =
            String(APPS_SCRIPT_WEBAPP_URL || '')
                .replace(/[?#].*$/, '');

        if (!baseUrl) return '';

        const params = new URLSearchParams({
            action: 'legacy_intake'
        });

        if (stayKey) {
            params.set('stayKey', stayKey);
        }

        if (documentId) {
            params.set('documentId', documentId);
        }

        return baseUrl + '?' + params.toString();
    }

    function openLegacyIntakeUploader(
        stayKey = '',
        documentId = ''
    ) {
        const url = buildLegacyIntakeUrl(
            stayKey,
            documentId
        );

        if (!url) {
            alert(
                'The Apps Script Web App URL is not configured.'
            );
            return;
        }

        const requestedStayKey = String(stayKey || '').trim();
        const requestedDocumentId = String(documentId || '').trim();
        let popup = window.open(
            url,
            'waffleLegacyIntake',
            'width=860,height=860,resizable=yes,scrollbars=yes'
        );

        if (!popup) {
            popup =
                window.open(
                    url,
                    '_blank'
                );
        }

        if (!popup) {
            renderLegacyIntakeUploaderFeedback(requestedStayKey, url);
            return;
        }
        const selectedCard = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).find(card => String(card.dataset.directoryStayKey || '') === requestedStayKey);
        const popupContext = { stayKey: requestedStayKey, documentId: requestedDocumentId, popup, updated: false, returnChecked: false, wasAway: false, returnPromise: null, identity: selectedCard ? { stayId: String(selectedCard.dataset.directoryStayId || ''), dogId: String(selectedCard.dataset.directoryDogId || ''), dogNumber: String(selectedCard.dataset.directoryDogNumber || ''), editIdentity: getDirectoryProfileEditIdentity(selectedCard) } : null };
        directoryLegacyIntakePopupContexts.set(popup, popupContext);
        const priorFeedback = Array.from(document.querySelectorAll('[data-directory-legacy]')).find(item => String(item.dataset.directoryLegacy || '') === requestedStayKey)?.querySelector('[data-legacy-uploader-feedback]');
        priorFeedback?.remove();

        /*
         * The Apps Script intake page and GitHub dashboard are on
         * different origins. postMessage normally refreshes this card,
         * but some mobile/PWA navigation paths do not keep window.opener.
         * Polling for the child window to close gives us a second,
         * browser-independent refresh path.
         */
        if (popup) {
            const closeWatch =
                setInterval(() => {
                    try {
                        if (!popup.closed) {
                            return;
                        }
                    } catch (_) {
                        return;
                    }

                    clearInterval(
                        closeWatch
                    );

                    const context = directoryLegacyIntakePopupContexts.get(popup);
                    if (context !== popupContext) return;
                    directoryLegacyIntakePopupContexts.delete(popup);
                    directoryLegacyIntakeReturnUntil = Date.now() + 1500;
                    if (!context?.stayKey || context.updated) return;
                    // A focus check may have started before the upload finished.
                    // Closing is a separate return signal: check after that read.
                    const prior = context.returnPromise || Promise.resolve();
                    prior.finally(() => hydrateDirectoryLegacyIntakes({ force: true, stayKeys: [context.stayKey], expectedIdentity: context.identity }).catch(error => console.error(error)));
                }, 700);
        }
    }

    function renderLegacyIntakeUploaderFeedback(stayKey, url) {
        const strip = Array.from(document.querySelectorAll('[data-directory-legacy]')).find(item => String(item.dataset.directoryLegacy || '') === String(stayKey || ''));
        if (!strip) return;
        let feedback = strip.querySelector('[data-legacy-uploader-feedback]');
        if (!feedback) {
            feedback = document.createElement('div');
            feedback.dataset.legacyUploaderFeedback = '';
            feedback.setAttribute('role', 'status');
            feedback.setAttribute('aria-live', 'polite');
            feedback.className = 'directory-record-error';
            strip.appendChild(feedback);
        }
        feedback.innerHTML = `<span>The uploader could not open in a new window.</span> <a class="directory-intake-action" href="${escapeDashboardHtml(url)}" target="_blank" rel="noopener">Open uploader</a>`;
        feedback.querySelector('a').addEventListener('click', () => {
            const card = strip.closest('.directory-card');
            // Native links can open when window.open is blocked; opener-less PWA
            // returns use the same scoped read without trusting an upload result.
            directoryLegacyIntakePopupContexts.set(feedback, { stayKey: String(stayKey), popup: null, wasAway: false, updated: false, returnPromise: null, identity: card ? { stayId: String(card.dataset.directoryStayId || ''), dogId: String(card.dataset.directoryDogId || ''), dogNumber: String(card.dataset.directoryDogNumber || ''), editIdentity: getDirectoryProfileEditIdentity(card) } : null });
        });
    }

    function setDirectoryLegacyIntakeStatus(
        stayKey,
        group
    ) {
        const strip = Array.from(
            document.querySelectorAll(
                '[data-directory-legacy]'
            )
        ).find(element =>
            String(
                element.dataset.directoryLegacy || ''
            ) ===
            String(stayKey || '')
        );

        if (!strip) return;
        setDirectorySummaryAttribute(strip, 'aria-busy', 'false');
        const dogName = strip.closest('.directory-card')?.dataset.directoryDogName || 'this dog';

        if (
            !group ||
            !group.latest
        ) {
            strip.classList.remove(
                'has-document'
            );

            setDirectorySummaryHtml(strip, `
                <div class="directory-legacy-state">
                    <strong class="directory-record-kicker">Legacy PDFs</strong>
                    <span>📚 No legacy PDF on file</span>
                </div>
                <button
                    type="button"
                    class="directory-intake-action directory-legacy-upload-action"
                    data-care-record-upload
                    aria-label="Upload a legacy intake PDF for ${escapeDashboardHtml(dogName)} for OCR">
                    Upload PDF for OCR
                </button>
            `, 'legacyIntakeGeneratedHtml', true);

            applyDirectoryIntakeMethodVisibility(
                stayKey
            );
            return;
        }

        const latest = group.latest;
        const count =
            Number(group.count || 1);

        const uploaded =
            latest.uploadedAt
                ? formatAuditTimestamp(
                    latest.uploadedAt
                )
                : '';

        const aiStatus =
            String(
                latest.aiStatus || ''
            ).trim();

        const conflictCount =
            Number(
                latest.conflictCount || 0
            );

        let aiStatusHtml = '';

        if (aiStatus === 'Review Required') {
            const reviewCount = conflictCount
                ? `${conflictCount} ${conflictCount === 1 ? 'item' : 'items'} to review`
                : 'Needs review';
            aiStatusHtml =
                `<span class="directory-legacy-ai-status review directory-record-status">⚠️ OCR needs review${conflictCount ? ` · ${reviewCount}` : ''}</span>`;
        } else if (aiStatus === 'Complete') {
            aiStatusHtml =
                '<span class="directory-legacy-ai-status directory-record-status">✓ OCR complete</span>';
        } else if (aiStatus === 'AI Failed') {
            aiStatusHtml =
                '<span class="directory-legacy-ai-status failed directory-record-status">⚠️ OCR failed</span>';
        } else if (aiStatus === 'Retry Needed') {
            aiStatusHtml =
                '<span class="directory-legacy-ai-status failed directory-record-status">⚠️ OCR delayed</span>';
        } else if (aiStatus === 'Queued') {
            aiStatusHtml =
                '<span class="directory-legacy-ai-status directory-record-status">⏳ OCR queued</span>';
        } else if (aiStatus === 'Saved · Ready for Free OCR') {
            aiStatusHtml =
                '<span class="directory-legacy-ai-status directory-record-status">OCR not started</span>';
        } else if (
            aiStatus === 'Saved · Pending AI' ||
            aiStatus === 'Processing'
        ) {
            aiStatusHtml =
                '<span class="directory-legacy-ai-status directory-record-status">⏳ OCR processing</span>';
        } else {
            aiStatusHtml =
                '<span class="directory-legacy-ai-status directory-record-status">OCR status unavailable</span>';
        }

        strip.classList.add(
            'has-document'
        );

        setDirectorySummaryHtml(strip, `
            <div class="directory-legacy-state">
                <strong class="directory-record-kicker">Legacy PDFs</strong>
                <span class="directory-record-status">📚 Legacy PDF on file</span>
                <span class="directory-record-meta">${count} ${count === 1 ? 'file' : 'files'}${uploaded ? ` · ${escapeDashboardHtml(uploaded)}` : ''}</span>
                ${aiStatusHtml}
            </div>
            <div class="directory-legacy-actions">
                ${latest.pdfUrl ? `
                    <a
                        href="${escapeDashboardHtml(latest.pdfUrl)}"
                        target="_blank"
                        rel="noopener"
                        class="directory-intake-action directory-legacy-view is-primary"
                        aria-label="View ${escapeDashboardHtml(dogName)} legacy intake PDF">
                        📄 View
                    </a>
                ` : ''}
                <button
                    type="button"
                    class="directory-intake-action directory-legacy-upload-action${latest.pdfUrl || aiStatus === 'Review Required' || aiStatus === 'AI Failed' ? '' : ' is-primary'}"
                    data-care-record-upload
                    aria-label="Upload another legacy intake PDF for ${escapeDashboardHtml(dogName)} for OCR">
                    Upload PDF for OCR
                </button>
                <button
                    type="button"
                    class="directory-intake-action${!latest.pdfUrl && (aiStatus === 'Review Required' || aiStatus === 'AI Failed') ? ' is-primary' : ''}"
                    data-reassign-legacy-intake
                    aria-label="Review or reassign ${escapeDashboardHtml(dogName)} legacy intake PDF"
                    data-legacy-document-id="${escapeDashboardHtml(latest.documentId || '')}">
                    ✨ Review / Reassign
                </button>
            </div>
        `, 'legacyIntakeGeneratedHtml', true);

        applyDirectoryIntakeMethodVisibility(
            stayKey
        );
    }

    async function hydrateDirectoryLegacyIntakes(
        options = {}
    ) {
        const force =
            options.force === true;

        const requestedKeys = Array.isArray(options.stayKeys) ? new Set(options.stayKeys.map(String)) : null;
        const expectedIdentity = options.expectedIdentity || null;
        const cards = Array.from(
            document.querySelectorAll(
                '.directory-card[data-directory-stay-key]'
            )
        ).filter(card => {
            if (requestedKeys && !requestedKeys.has(String(card.dataset.directoryStayKey || ''))) return false;
            if (!expectedIdentity) return true;
            const stableIdentityMatches = (!expectedIdentity.stayId || String(card.dataset.directoryStayId || '') === expectedIdentity.stayId) && (!expectedIdentity.dogId || String(card.dataset.directoryDogId || '') === expectedIdentity.dogId) && (!expectedIdentity.dogNumber || String(card.dataset.directoryDogNumber || '') === expectedIdentity.dogNumber);
            return stableIdentityMatches && !directoryProfileEditIdentityConflicts(expectedIdentity.editIdentity, getDirectoryProfileEditIdentity(card));
        });

        if (!cards.length) return;
        const requestCards = new Map();
        cards.forEach(card => {
            const key = String(card.dataset.directoryStayKey || '');
            if (requestCards.has(key)) requestCards.set(key, null);
            else requestCards.set(key, { stable: ['directoryStayId', 'directoryDogId', 'directoryBookingId'].map(field => String(card.dataset[field] || '')), descriptive: getDirectoryProfileEditIdentity(card) });
        });
        const identityStillMatches = key => {
            const snapshot = requestCards.get(key);
            const current = Array.from(document.querySelectorAll('.directory-card[data-directory-stay-key]')).filter(card => String(card.dataset.directoryStayKey || '') === key);
            if (!snapshot || current.length !== 1) return false;
            return ['directoryStayId', 'directoryDogId', 'directoryBookingId'].every((field, index) => String(current[0].dataset[field] || '') === snapshot.stable[index]) && !directoryProfileEditIdentityConflicts(snapshot.descriptive, getDirectoryProfileEditIdentity(current[0]));
        };

        const keys = Array.from(
            new Set(
                cards
                    .map(card =>
                        String(
                            card.dataset
                                .directoryStayKey ||
                            ''
                        ).trim()
                    )
                    .filter(key => key && identityStillMatches(key))
            )
        );

        const cacheAge =
            Date.now() -
            Number(
                directoryLegacyIntakeCacheLastFetch ||
                0
            );

        const cacheFresh =
            !force &&
            directoryLegacyIntakeCacheLastFetch > 0 &&
            cacheAge < 15000;

        const keysToFetch =
            force
                ? keys
                : keys.filter(key =>
                    !Object.prototype.hasOwnProperty.call(
                        directoryLegacyIntakeCache,
                        key
                    ) ||
                    !cacheFresh
                );

        const requestVersions = new Map();
        keysToFetch.forEach(key => {
            const version = (directoryLegacyIntakeRequestVersions.get(key) || 0) + 1;
            directoryLegacyIntakeRequestVersions.set(key, version);
            requestVersions.set(key, version);
        });

        keys.forEach(key => {
            if (
                Object.prototype.hasOwnProperty.call(
                    directoryLegacyIntakeCache,
                    key
                )
            ) {
                setDirectoryLegacyIntakeStatus(
                    key,
                    directoryLegacyIntakeCache[key]
                );
            }
        });

        if (!keysToFetch.length) return;

        try {
            const response =
                await queryAppsScript({
                    action:
                        'get_legacy_intake_statuses',
                    stayKeys:
                        keysToFetch
                }, {
                    maxAttempts: requestedKeys ? 1 : 2,
                    timeoutMs: requestedKeys ? 15000 : 45000
                });

            if (!response || response.result !== 'success' || !Array.isArray(response.records)) {
                throw new Error('Legacy intake status response was not successful.');
            }

            keysToFetch.forEach(key => {
                if (identityStillMatches(key) && directoryLegacyIntakeRequestVersions.get(key) === requestVersions.get(key)) directoryLegacyIntakeCache[key] = null;
            });

            (response.records || [])
                .forEach(group => {
                    const groupKey = String(group?.stayKey || '');
                    if (!group || !groupKey || !requestVersions.has(groupKey) || !identityStillMatches(groupKey) || directoryLegacyIntakeRequestVersions.get(groupKey) !== requestVersions.get(groupKey)) return;
                    directoryLegacyIntakeCache[groupKey] = group;
                });

            keysToFetch.forEach(key => {
                if (!identityStillMatches(key) || directoryLegacyIntakeRequestVersions.get(key) !== requestVersions.get(key)) return;
                if (!Object.prototype.hasOwnProperty.call(directoryLegacyIntakeCache, key)) directoryLegacyIntakeCache[key] = null;
                const host = Array.from(document.querySelectorAll('[data-directory-legacy]')).find(item => String(item.dataset.directoryLegacy || '') === key);
                if (host) {
                    const failure = host.querySelector('[data-legacy-refresh-failure]');
                    const retry = host.querySelector('[data-care-record-retry="legacy"]');
                    const readError = host.querySelector('.directory-record-error[role="status"]');
                    if (failure) failure.remove();
                    if (retry) retry.remove();
                    if (readError) readError.remove();
                    const rendered = directorySummaryHtmlState.get(host);
                    if (readError && readError !== failure) {
                        // A cold-read error replaced the entire status. Its removal
                        // leaves no saved markup to reuse, so render the status again.
                        directorySummaryHtmlState.delete(host);
                    } else if (rendered?.key === 'legacyIntakeGeneratedHtml' && (failure || retry)) {
                        directorySummaryHtmlState.set(host, { ...rendered, actual: host.innerHTML });
                    }
                }
                setDirectoryLegacyIntakeStatus(key, directoryLegacyIntakeCache[key]);
            });
            directoryLegacyIntakeCacheLastFetch = Date.now();

        } catch (error) {
            console.error(
                'Legacy intake status could not be loaded:',
                error
            );
            keysToFetch.forEach(key => {
                if (!identityStillMatches(key) || directoryLegacyIntakeRequestVersions.get(key) !== requestVersions.get(key)) return;
                const host = Array.from(document.querySelectorAll('[data-directory-legacy]')).find(item => String(item.dataset.directoryLegacy || '') === key);
                if (!directoryLegacyIntakeCache[key]) {
                    renderDirectoryRecordReadFailure(host, key, 'legacy', 'Legacy PDFs');
                } else if (host) {
                    host.setAttribute('aria-busy', 'false');
                    let failure = host.querySelector('[data-legacy-refresh-failure]');
                    if (!failure) {
                        failure = document.createElement('div');
                        failure.dataset.legacyRefreshFailure = '';
                        failure.setAttribute('role', 'status');
                        failure.setAttribute('aria-live', 'polite');
                        failure.className = 'directory-record-error';
                        failure.textContent = 'Could not refresh. Showing previously available document.';
                        host.appendChild(failure);
                    }
                    let retry = host.querySelector('[data-care-record-retry="legacy"]');
                    if (!retry) {
                        retry = document.createElement('button');
                        retry.type = 'button';
                        retry.className = 'directory-intake-action';
                        retry.dataset.careRecordRetry = 'legacy';
                        retry.dataset.stayKey = key;
                        retry.setAttribute('aria-label', 'Retry legacy PDF status for this guest');
                        host.appendChild(retry);
                    }
                    retry.disabled = false;
                    retry.textContent = 'Retry status check';
                }
            });
        }
    }


    // A roster can omit portraits even when the stay's photo is available.
    // Use one batch for the visible directory, never an individual profile read per dog.
    const directoryPortraitChecks = new Map();
    async function hydrateMissingDirectoryPortraits(force = false) {
        const targets = new Map();
        for (const card of document.querySelectorAll('#directory-grid .directory-card[data-directory-stay-key]')) {
            const {directoryStayKey:stayKey, directoryStayId:stayId, directoryDogId:dogId} = card.dataset;
            if (!stayKey || !stayId || !dogId || card.querySelector('[data-directory-tile-photo] img')) continue;
            const key = packingKey({stayKey,stayId,dogId});
            if (!force && Date.now() - (directoryPortraitChecks.get(key) || 0) < 300000) continue;
            directoryPortraitChecks.set(key,Date.now());
            targets.set(stayKey,{card,stayId,dogId,key,checked:directoryPortraitChecks.get(key)});
        }
        if (!targets.size) return;
        try {
            const response = await queryAppsScript({action:'get_belongings',stayKeys:[...targets.keys()],background:true},
                {maxAttempts:1,timeoutMs:15000});
            if (response?.result !== 'success' || !Array.isArray(response.records)) return;
            for (const record of response.records) {
                const target = targets.get(record.stayKey);
                if (!target?.card.isConnected || directoryPortraitChecks.get(target.key) !== target.checked ||
                    target.card.dataset.directoryStayKey !== record.stayKey ||
                    target.card.dataset.directoryStayId !== target.stayId || target.card.dataset.directoryDogId !== target.dogId ||
                    String(record.stayId).toLowerCase() !== target.stayId.toLowerCase() ||
                    String(record.dogId).toLowerCase() !== target.dogId.toLowerCase() ||
                    target.card.querySelector('[data-directory-tile-photo] img')) continue;
                const photo = record.dogPhoto || record.dogPhotoGallery?.at(-1);
                if (photo) setDirectoryDogPhoto(record.stayKey,{dogPhoto:photo},target.card);
            }
        } catch (_) { /* Keep the guest list usable if photos are unavailable. */ }
    }

    function directoryPhotoTilePreviewUrl(previewUrl, tileShell) {
        const originalUrl = String(previewUrl || '').trim();
        if (!originalUrl) return '';

        let parsed;
        try {
            parsed = new URL(originalUrl, window.location.href);
        } catch (_) {
            return originalUrl;
        }
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'drive.google.com' ||
            parsed.pathname !== '/thumbnail' || !parsed.searchParams.get('id')) {
            return originalUrl;
        }

        const cssWidth = Number(tileShell?.getBoundingClientRect?.().width) || 48;
        const deviceScale = Math.max(1, Number(window.devicePixelRatio) || 1);
        const targetWidth = cssWidth * deviceScale;
        const renditionWidth = [320, 640, 960, 1280, 1600].find(width => width >= targetWidth) || 1600;
        const currentWidth = Number(parsed.searchParams.get('sz')?.match(/^w(\d+)$/)?.[1]) || 0;
        if (currentWidth === renditionWidth) return originalUrl;

        parsed.searchParams.set('sz', `w${renditionWidth}`);
        return parsed.toString();
    }

    function setDirectoryDogPhotoImage(host, selector, imageUrl, altText, className, originalUrl = '', showPlaceholder = true) {
        if (!host) return;
        const existing = host.querySelector(selector);
        if (!imageUrl) {
            if (existing?.tagName === 'IMG') {
                if (!showPlaceholder) {
                    existing.remove();
                    return;
                }
                const placeholder = document.createElement('div');
                placeholder.className = 'directory-photo-placeholder';
                placeholder.setAttribute('aria-label', 'No pet profile photo');
                existing.replaceWith(placeholder);
            }
            return;
        }

        let image = existing;
        if (!image || image.tagName !== 'IMG') {
            image = document.createElement('img');
            image.className = className;
            image.loading = 'lazy';
            const placeholder = showPlaceholder ? host.querySelector('.directory-photo-placeholder') : null;
            if (placeholder) placeholder.replaceWith(image);
            else host.appendChild(image);
        }
        if (image.getAttribute('src') !== imageUrl) image.setAttribute('src', imageUrl);
        if (image.alt !== altText) image.alt = altText;
        if (image.className !== className) image.className = className;
        if (image.loading !== 'lazy') image.loading = 'lazy';

        if (originalUrl) {
            const previousOriginal = image.dataset.directoryPhotoOriginalUrl || '';
            if (previousOriginal !== originalUrl) {
                image.dataset.directoryPhotoOriginalUrl = originalUrl;
                delete image.dataset.directoryPhotoFallbackAttempted;
                delete image.dataset.directoryPhotoFailed;
                image.style.removeProperty('display');
            }
            if (!image.dataset.directoryPhotoFallbackBound) {
                image.dataset.directoryPhotoFallbackBound = 'true';
                image.addEventListener('error', () => {
                    const fallbackUrl = image.dataset.directoryPhotoOriginalUrl || '';
                    if (!fallbackUrl) return;
                    if (image.dataset.directoryPhotoFallbackAttempted === 'true' || image.getAttribute('src') === fallbackUrl) {
                        image.dataset.directoryPhotoFailed = 'true';
                        image.style.setProperty('display', 'none', 'important');
                        image.closest('.directory-card')?.classList.remove('has-profile-photo');
                        return;
                    }
                    image.dataset.directoryPhotoFallbackAttempted = 'true';
                    image.setAttribute('src', fallbackUrl);
                });
            }
        }
    }

    function updateDirectoryProfileIdentity() {
        const card = document.querySelector('.directory-card.is-profile-active');
        const header = card?.querySelector('.directory-profile-name-line');
        let button = document.querySelector('[data-palz-profile-identity]');
        if (!header?.getClientRects().length) {
            if (button) button.hidden = true;
            return;
        }
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'palz-profile-identity';
            button.dataset.palzProfileIdentity = '';
            button.innerHTML = '<span class="wh-home-portrait" aria-hidden="true"><img alt="" hidden></span><span><strong data-palz-identity-name></strong><small data-palz-identity-dates></small></span><span aria-hidden="true">↑</span>';
            document.body.append(button);
            button.onclick = () => {
                document.getElementById('directoryProfileBackBar')?.scrollIntoView({block:'center'});
                document.getElementById('directoryBackToGuestsBtn')?.focus({preventScroll:true});
            };
        }
        const topbar = document.querySelector('#wh75MobileTopbar, #wh75MobileTopBar, .wh75-mobile-topbar');
        const top = Math.max(0, topbar?.getBoundingClientRect().bottom || 0) + 6;
        button.style.setProperty('--palz-profile-identity-top', top + 'px');
        button.hidden = header.getBoundingClientRect().bottom > top;
        if (button.hidden) return;
        const name = card.dataset.directoryDogName || 'Guest';
        const id = card.dataset.directoryDogNumber;
        const start = card.dataset.directoryStartDate;
        const end = card.dataset.directoryEndDate;
        const nameText = id ? name + ' · ' + id : name;
        const dateText = start && end ? formatStayDateShort(start) + ' – ' + formatStayDateShort(end) : '';
        const nameNode = button.querySelector('[data-palz-identity-name]');
        const dateNode = button.querySelector('[data-palz-identity-dates]');
        if (nameNode.textContent !== nameText) nameNode.textContent = nameText;
        if (dateNode.textContent !== dateText) dateNode.textContent = dateText;
        button.setAttribute('aria-label', nameText + ', ' + dateText + '. Back to profile header');
        const image = button.querySelector('img');
        const profileImage = card.querySelector('[data-directory-photo] .directory-photo-media img:not([data-directory-photo-failed])');
        const url = profileImage?.getAttribute('src') || '';
        image.parentElement.dataset.petSpecies = card.dataset.petSpecies || 'dog';
        if (url && image.getAttribute('src') !== url) image.src = url;
        image.hidden = !url;
    }

    let directoryIdentityFrame = 0;
    function scheduleDirectoryProfileIdentity() {
        if (directoryIdentityFrame || !document.querySelector('.directory-dashboard-fused.is-profile-mode')) return;
        directoryIdentityFrame = requestAnimationFrame(() => {
            directoryIdentityFrame = 0;
            updateDirectoryProfileIdentity();
        });
    }
    function setDirectoryDogPhoto(stayKey, record, card = getDirectoryProfileCard(stayKey)) {
        if (!card) return;
        if (card.classList.contains('is-profile-active')) scheduleDirectoryProfileIdentity();

        const shell =
            card.querySelector(
                '[data-directory-photo]'
            );

        const media =
            shell?.querySelector(
                '.directory-photo-media'
            ) ||
            null;

        const tileShell =
            card.querySelector(
                '[data-directory-tile-photo]'
            );

        const dogPhoto =
            record &&
            record.dogPhoto
                ? record.dogPhoto
                : null;

        const imageUrl =
            String(dogPhoto?.previewUrl || dogPhoto?.url || dogPhoto?.driveUrl || '');

        const dogName =
            card.dataset
                .directoryDogName ||
            'Dog';

        /*
         * IMPORTANT:
         * Only replace the media inside the photo shell.
         * The edit button is a sibling and must remain mounted.
         */
        if (!imageUrl) {
            if (card.classList.contains('has-profile-photo')) card.classList.remove('has-profile-photo');
            setDirectoryDogPhotoImage(media, '.directory-dog-photo', '', '', 'directory-dog-photo');
            setDirectoryDogPhotoImage(tileShell, '.directory-guest-tile-image', '', '', 'directory-guest-tile-image', '', false);
            return;
        }

        setDirectoryDogPhotoImage(media, '.directory-dog-photo', imageUrl, dogName, 'directory-dog-photo');

        const previousTile = tileShell?.querySelector('.directory-guest-tile-image');
        const previousOriginal = previousTile?.dataset.directoryPhotoOriginalUrl || '';
        const fallbackActive = previousOriginal === imageUrl &&
            previousTile?.dataset.directoryPhotoFallbackAttempted === 'true';
        const tileUrl = fallbackActive ? imageUrl : directoryPhotoTilePreviewUrl(imageUrl, tileShell);
        setDirectoryDogPhotoImage(tileShell, '.directory-guest-tile-image', tileUrl, '', 'directory-guest-tile-image', imageUrl);
        const failedTile = tileShell?.querySelector('.directory-guest-tile-image')?.dataset.directoryPhotoFailed === 'true';
        if (card.classList.contains('has-profile-photo') === failedTile) card.classList.toggle('has-profile-photo', !failedTile);
    }

    async function hydrateDirectoryDogPhotos(options = {}) {
        const force = options.force === true;
        const cards = Array.from(
            document.querySelectorAll('.directory-card[data-directory-stay-key]')
        );

        if (!cards.length) return;

        const keys = Array.from(new Set(
            cards
                .map(card => String(card.dataset.directoryStayKey || '').trim())
                .filter(Boolean)
        ));

        const queryKeys = [];

        keys.forEach(stayKey => {
            let record = null;
            let hasKnownValue = false;

            if (
                Object.prototype.hasOwnProperty.call(
                    directoryPhotoRecordsCache,
                    stayKey
                )
            ) {
                record = directoryPhotoRecordsCache[stayKey];
                hasKnownValue = true;
            } else if (belongingsRecordsCache[stayKey]) {
                record = belongingsRecordsCache[stayKey];
                directoryPhotoRecordsCache[stayKey] = record;
                hasKnownValue = true;
            } else if (careRiskRecordsCache[stayKey]) {
                record = careRiskRecordsCache[stayKey];
                directoryPhotoRecordsCache[stayKey] = record;
                hasKnownValue = true;
            }

            if (hasKnownValue && !force) {
                setDirectoryDogPhoto(stayKey, record);
                setDirectoryCareFlags(stayKey, record);
                renderDirectoryOperationalSections(
                    stayKey,
                    record
                );

                reconcileDirectoryDigitalIntakeFromProfile(
                    stayKey,
                    record
                );
            } else {
                queryKeys.push(stayKey);
            }
        });

        if (!queryKeys.length && !force) {
            refreshDirectoryCareSummary();
            return;
        }

        const keysToFetch = force ? keys : queryKeys;

        try {
            const response = await queryAppsScript({
                action: 'get_belongings',
                stayKeys: keysToFetch
            }, {
                maxAttempts: 2,
                timeoutMs: 45000
            });

            // A null cache entry means we checked this stay and no shared
            // belongings/profile record exists yet.
            keysToFetch.forEach(key => {
                directoryPhotoRecordsCache[key] = null;
            });

            (response.records || []).forEach(record => {
                if (!record || !record.stayKey) return;

                directoryPhotoRecordsCache[record.stayKey] = record;
                careRiskRecordsCache[record.stayKey] = record;

                if (belongingsRecordsCache[record.stayKey]) {
                    belongingsRecordsCache[record.stayKey] = record;
                }
            });

            keysToFetch.forEach(key => {
                const record = directoryPhotoRecordsCache[key];
                setDirectoryDogPhoto(key, record);
                setDirectoryCareFlags(key, record);
                renderDirectoryOperationalSections(
                    key,
                    record
                );

                reconcileDirectoryDigitalIntakeFromProfile(
                    key,
                    record
                );
            });

            refreshDirectoryCareSummary();
        } catch (error) {
            console.error(
                'Directory dog profile photos could not be loaded:',
                error
            );
        }
    }


    const directoryCardGeneratedMarkup = new WeakMap();

    function directoryCardReuseKey(card) {
        const stayKey = String(card?.dataset?.directoryStayKey || '').trim();
        const stayId = String(card?.dataset?.directoryStayId || '').trim().toLowerCase();
        const dogId = String(card?.dataset?.directoryDogId || '').trim().toLowerCase();
        return stayKey && stayId && dogId
            ? JSON.stringify([stayId, dogId, stayKey])
            : '';
    }

    function directoryCardCanReuse(oldEntry, newEntry, oldCard, generatedMarkup) {
        return !!oldCard && oldEntry?.count === 1 && newEntry?.count === 1 &&
            directoryCardGeneratedMarkup.get(oldCard) === generatedMarkup;
    }

    function reconcileDirectoryGridCards(grid, generatedHtml) {
        if (!grid || typeof document.createElement !== 'function') {
            if (grid) grid.innerHTML = generatedHtml;
            return;
        }

        const template = document.createElement('template');
        template.innerHTML = generatedHtml;
        const incoming = Array.from(template.content.querySelectorAll('.directory-card[data-directory-stay-key]'));
        if (!incoming.length) {
            grid.innerHTML = generatedHtml;
            return;
        }

        const existing = Array.from(grid.querySelectorAll('.directory-card[data-directory-stay-key]'));
        const oldByKey = new Map();
        const newByKey = new Map();
        const count = (map, key, card) => {
            if (!key) return;
            const entry = map.get(key) || { count: 0, card: null };
            entry.count++;
            entry.card = card;
            map.set(key, entry);
        };
        existing.forEach(card => count(oldByKey, directoryCardReuseKey(card), card));
        incoming.forEach(card => count(newByKey, directoryCardReuseKey(card), card));

        const targetCards = incoming.map(card => {
            const key = directoryCardReuseKey(card);
            const oldEntry = oldByKey.get(key);
            const newEntry = newByKey.get(key);
            if (key && directoryCardCanReuse(oldEntry, newEntry, oldEntry?.card, card.outerHTML)) {
                return oldEntry.card;
            }
            return card;
        });

        targetCards.forEach(card => {
            if (!directoryCardGeneratedMarkup.has(card)) directoryCardGeneratedMarkup.set(card, card.outerHTML);
        });

        const targetSet = new Set(targetCards);
        existing.forEach(card => { if (!targetSet.has(card)) card.remove(); });
        Array.from(grid.children).forEach(child => {
            if (!targetSet.has(child)) child.remove();
        });

        targetCards.forEach((card, index) => {
            const currentCards = Array.from(grid.children);
            if (currentCards[index] !== card) grid.insertBefore(card, currentCards[index] || null);
        });
    }

    function renderDirectoryStayCardMarkup({directoryStayKey, dogName, breed, breedTxt, ownerName, phone, notes, dogId, stayId, dogNumber, species, startParsed, endParsed, sourceRow, isCurrentlyAtHome = false, hasBeenPickedUp = false, pastStay = null, rosterOnly = false, localTodayStr = getLocalTodayDateString()}) {
        const pastStatus = pastStay?.checkedOut ? 'Checked out' : 'Completed';
        const statusTag = pastStay
            ? `<span class="directory-status-tag tag-checked-out v1082-past-status">${pastStatus}</span>`
            : (isCurrentlyAtHome && !hasBeenPickedUp) ? '<span class="directory-status-tag tag-at-home" title="At Home">At Home</span>' : (hasBeenPickedUp ? '<span class="directory-status-tag tag-checked-out">Checked Out</span>' : '<span class="directory-status-tag tag-upcoming">Upcoming</span>');

        const stayDateLabel =
            `${formatStayDateShort(startParsed)} – ${formatStayDateShort(endParsed)}`;
        const rosterContext = startParsed === endParsed
            ? `Same-day care · ${formatStayDateShort(startParsed)}`
            : `Check-in ${formatStayDateShort(startParsed)} · Check-out ${formatStayDateShort(endParsed)}`;
        const rosterStatus = pastStay ? pastStatus : hasBeenPickedUp
            ? 'Checked out'
            : (isCurrentlyAtHome ? 'Staying' : 'Arriving');
        const rosterIcon = pastStay?.checkedOut ? 'checkout'
            : !pastStay && !hasBeenPickedUp && startParsed > localTodayStr ? 'checkin' : '';
        const rosterIconLabel = rosterIcon === 'checkout' ? 'Checked out' : 'Upcoming';
        const cleanOwnerName = String(ownerName || '').trim();
        const cleanPhone = String(phone || '').trim();
        const cleanHandoverNote = String(notes || '').trim();

        return `
                                    <div
                                        class="directory-card directory-card-fused belongings-pet-card${pastStay ? ' v1082-past-card' : ''}"
                                        data-directory-stay-key="${escapeDashboardHtml(directoryStayKey)}"
                                        data-directory-dog-name="${escapeDashboardHtml(dogName.trim())}"
                                        data-pet-species="${species}"
                                        data-directory-dog-id="${escapeDashboardHtml(dogId)}"
                                        data-directory-stay-id="${escapeDashboardHtml(stayId)}"
                                        data-directory-dog-number="${escapeDashboardHtml(dogNumber)}"
                                        data-directory-start-date="${escapeDashboardHtml(startParsed)}"
                                        data-directory-end-date="${escapeDashboardHtml(endParsed)}"
                                        data-directory-source-row="${escapeDashboardHtml(sourceRow)}"
                                        data-guest-handover="${pastStay || hasBeenPickedUp ? '' : isCurrentlyAtHome ? 'pickupTime' : 'dropoffTime'}"
                                        data-guest-checked-out="${Boolean(pastStay?.checkedOut || hasBeenPickedUp)}"
                                        data-v1088-breed="${escapeDashboardHtml(breedTxt)}"
                                        data-v1088-owner-name="${escapeDashboardHtml(ownerName ? ownerName.trim() : '')}"
                                        data-v1088-phone="${escapeDashboardHtml(phone ? phone.trim() : '')}"
                                        data-stay-key="${escapeDashboardHtml(directoryStayKey)}"
                                        data-dog-name="${escapeDashboardHtml(dogName.trim())}"
                                        data-start-date="${escapeDashboardHtml(startParsed)}"
                                        data-end-date="${escapeDashboardHtml(endParsed)}"
                                        style="${hasBeenPickedUp ? 'opacity: 0.6;' : ''}"${pastStay ? ' data-v1082-past-stay="true"' : ''}>

                                        <button
                                            type="button"
                                            class="directory-guest-tile-open${pastStay ? ' v1082-past-tile' : ''}"
                                            data-open-directory-profile aria-haspopup="dialog"
                                            aria-label="${escapeDashboardHtml(directoryProfileAccessibleLabel({ dogName: dogName.trim(), dogNumber, dogId, stayId, owner: ownerName, context: isCurrentlyAtHome ? rosterContext : breedTxt, stayDates: stayDateLabel, statusLabel: rosterStatus }))}">
                                            <span
                                                class="directory-guest-tile-photo"
                                                data-directory-tile-photo="${escapeDashboardHtml(directoryStayKey)}"
                                                aria-hidden="true"></span>
                                            <span class="directory-roster-avatar" aria-hidden="true"></span>
                                            <span class="directory-roster-copy">
                                                <span class="directory-roster-name-line">
                                                    <span class="directory-guest-tile-name">${escapeDashboardHtml(dogName.trim())}</span>
                                                    ${rosterIcon ? `<span data-care-roster-stay-icon="${rosterIcon}" title="${rosterIconLabel}" aria-hidden="true">${window.PALZ_ICONS?.svg(rosterIcon) || (rosterIcon === 'checkout' ? '↗' : '↪')}</span>` : ''}
                                                </span>
                                                ${dogNumber ? `<span class="directory-dog-id">${species === 'cat' ? 'Pet ID' : 'Dog ID'} ${escapeDashboardHtml(dogNumber)}</span>` : ''}
                                                ${startParsed === endParsed ? `<span class="directory-roster-owner">Same-day care</span>` : ''}
                                                ${startParsed >= localTodayStr && cleanOwnerName && !/^(n\/a|unknown)$/i.test(cleanOwnerName) ? `<span class="directory-roster-owner">Owner: ${escapeDashboardHtml(cleanOwnerName)}</span>` : ''}
                                            </span>
                                                <span class="directory-roster-context directory-roster-dates">
                                                    <span><span>Check-in</span><strong>${escapeDashboardHtml(formatStayDateShort(startParsed))}</strong></span>
                                                    <span><span>Check-out</span><strong>${escapeDashboardHtml(formatStayDateShort(pastStay?.checkedOut && pastStay.checkoutDate ? pastStay.checkoutDate : endParsed))}</strong></span>
                                                </span>
                                            ${rosterIcon ? '' : `<span class="directory-roster-status${pastStay || hasBeenPickedUp ? ' is-past' : ''}">${rosterStatus}</span>`}
                                        </button>

                                        ${rosterOnly ? '' : `<div class="directory-profile-content">
                                        <div class="directory-card-header">
                                            <div
                                                class="directory-photo-shell"
                                                data-directory-photo="${escapeDashboardHtml(directoryStayKey)}">
                                                <div class="directory-photo-media">
                                                    <div
                                                        class="directory-photo-placeholder"
                                                        aria-label="No pet profile photo"></div>
                                                </div>
                                            </div>

                                            <div class="directory-card-identity">
                                                <div class="directory-name-row">
                                                  <div class="directory-profile-name-line">
                                                    <button
                                                        type="button"
                                                        class="directory-dog-name-btn"
                                                        data-directory-edit-field="dogName"
                                                        data-directory-current-value="${escapeDashboardHtml(dogName.trim())}"
                                                        title="Tap to edit Dog Name">
                                                        ${escapeDashboardHtml(dogName.trim())}
                                                    </button>
                                                    ${statusTag}
                                                  </div>
                                                    ${dogNumber ? `<span class="directory-dog-id">${species === 'cat' ? 'Pet ID' : 'Dog ID'} ${escapeDashboardHtml(dogNumber)}</span>` : ''}
                                                </div>

                                                <button
                                                    type="button"
                                                    class="directory-primary-breed"
                                                    data-directory-edit-field="breed"
                                                    data-directory-current-value="${escapeDashboardHtml(breed ? breed.trim() : '')}"
                                                    title="Tap to edit Breed">
                                                    ${escapeDashboardHtml(breedTxt)}
                                                </button>

                                                <div class="directory-stay-dates directory-profile-stay-dates" aria-label="Stay dates">
                                                    <span><strong>Check-in</strong> ${escapeDashboardHtml(startParsed ? formatStayDateShort(startParsed) : 'Not recorded')}</span>
                                                    <span><strong>Check-out</strong> ${escapeDashboardHtml(endParsed ? formatStayDateShort(endParsed) : 'Not recorded')}</span>
                                                </div>
                                                ${pastStay?.checkoutDate ? `<div class="v1082-past-checkout-date">${escapeDashboardHtml(pastStay.checkoutDateLabel || (pastStay.checkedOut ? 'Checked out' : 'Scheduled checkout'))} ${escapeDashboardHtml(formatStayDateShort(pastStay.checkoutDate))}</div>` : ''}
                                            </div>
                                        </div>

                                        <section
                                            class="directory-care-brief"
                                            data-directory-care-brief
                                            aria-label="Care essentials">
                                            <div class="directory-care-brief-heading">
                                                <div>
                                                    <h3>Care essentials</h3>
                                                    <span data-profile-media-sync class="palz-media-sync" role="status" hidden></span>
                                                </div>
                                                <button type="button" class="directory-care-brief-action" data-care-brief-action="emergency-contact"><span class="care-tool-icon" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M10 2.5 16 5v4.2c0 3.8-2.4 6.5-6 8.3-3.6-1.8-6-4.5-6-8.3V5z"/><path d="M10 6.2v5.2M7.4 8.8h5.2"/></svg></span>Emergency details</button>
                                                <button type="button" class="directory-care-brief-refresh" data-care-brief-action="refresh" data-care-brief-refresh aria-label="Refresh care records" title="Refresh care records"></button>
                                                <span class="directory-care-brief-announcement" data-care-brief-freshness role="status" aria-live="polite">Loading care record…</span>
                                            </div>

                                            <!-- Arrival review and sitter summaries use the same resolved safety state. -->
                                            <div data-care-brief-safety hidden></div>
                                            <div class="directory-care-brief-grid">
                                                <section class="directory-care-brief-item">
                                                    <div class="directory-care-brief-note-heading"><h4>Medication</h4></div>
                                                    <p class="directory-care-brief-value is-pending" data-care-brief-medication>
                                                        Loading with full profile…
                                                    </p>
                                                </section>
                                                <div class="directory-care-brief-supporting-grid">
                                                <section class="directory-care-brief-item directory-care-brief-feeding-walks" aria-label="Feeding and walks">
                                                    <div class="directory-care-brief-note-heading">
                                                        <h4>Feeding &amp; walks</h4>
                                                        <button type="button" class="directory-care-brief-action directory-care-brief-edit-routine" data-care-brief-action="edit-routine"><span class="care-tool-icon" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M4 14.8 13.8 5l2.2 2.2-9.8 9.8L3 17z"/><path d="m12.7 6.1 2.2 2.2M10 17h7"/></svg></span>Edit routine</button>
                                                    </div>
                                                    <div class="directory-care-brief-subsection">
                                                    <div class="directory-care-brief-value is-pending" data-care-brief-feeding>
                                                        Loading with full profile…
                                                    </div>
                                                    </div>
                                                    <div class="directory-care-brief-subsection" data-care-walks-subsection>
                                                    <div class="directory-care-brief-value is-pending" data-care-brief-walks>
                                                        Loading with full profile…
                                                    </div>
                                                    </div>
                                                </section>
                                                <div class="directory-care-owner-line" aria-label="Owner contact">
                                                    <strong class="directory-care-owner-label">Owner</strong>
                                                    <div class="directory-care-owner-inline">
                                                        <strong data-care-brief-owner-name>${escapeDashboardHtml(ownerName ? ownerName.trim() : 'Not provided')}</strong>
                                                        <span class="directory-care-owner-action" data-care-brief-call-owner>
                                                            <span class="directory-owner-contact-missing">Phone unavailable</span>
                                                        </span>
                                                    </div>
                                                </div>
                                                <section class="directory-care-brief-item directory-care-brief-note" aria-label="Handover note">
                                                    <div class="directory-care-brief-note-heading">
                                                        <h4>Pet Notes</h4>
                                                        <button type="button" class="directory-care-brief-action" data-care-brief-action="handover"><span class="care-tool-icon" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M4 3.5h12v13H4z"/><path d="M7 7h6M7 10h6M7 13h3"/></svg></span>Edit pet notes</button>
                                                    </div>
                                                    <div class="directory-care-brief-value" data-care-brief-handover-note>${escapeDashboardHtml(notes ? notes.trim() : 'No pet notes recorded')}</div>
                                                </section>
                                                </div>
                                            </div>



                                            <div class="directory-care-brief-actions" aria-label="Care profile actions">
                                                <div class="directory-care-more-actions" aria-label="Profile tools">
                                                <div class="directory-care-more-actions-list">
                                                <section class="directory-care-photo-tools" aria-label="Photo tools">
                                                    <div>
                                                        <button type="button" class="directory-photo-edit-button" data-upload-dog-photo title="Change and position dog profile photo" aria-label="Change and position ${escapeDashboardHtml(dogName.trim())} profile photo">Change profile photo</button>
                                                    </div>
                                                </section>
                                        <details class="directory-care-contact-disclosure" data-directory-stay-contact>
                                            <summary>
                                                <span>
                                                    <strong>Stay contact &amp; handover</strong>
                                                    <small>Owner details and pet notes</small>
                                                </span>
                                                <span class="directory-care-records-chevron" aria-hidden="true">⌄</span>
                                            </summary>
                                            <div class="directory-care-contact-body directory-attributes-grid directory-core-attributes">
                                            <button
                                                type="button"
                                                class="directory-attribute"
                                                data-directory-edit-field="ownerName"
                                                data-directory-current-value="${escapeDashboardHtml(cleanOwnerName)}"
                                                aria-label="Edit ${escapeDashboardHtml(dogName.trim())} owner">
                                                <span class="directory-field-label">Owner</span>
                                                <span class="directory-field-value">${escapeDashboardHtml(cleanOwnerName || 'Owner not provided')}</span>
                                                <span class="directory-contact-edit-hint" aria-hidden="true">Edit</span>
                                            </button>

                                            <button
                                                type="button"
                                                class="directory-attribute"
                                                data-directory-edit-field="phone"
                                                data-directory-current-value="${escapeDashboardHtml(cleanPhone)}"
                                                aria-label="Edit ${escapeDashboardHtml(dogName.trim())} contact">
                                                <span class="directory-field-label">Contact</span>
                                                <span class="directory-field-value">${escapeDashboardHtml(formatWaffleContactPhone(cleanPhone) || 'Contact not provided')}</span>
                                                <span class="directory-contact-edit-hint" aria-hidden="true">Edit</span>
                                            </button>

                                            <button
                                                type="button"
                                                class="directory-attribute directory-attribute-wide"
                                                data-directory-edit-field="notes"
                                                data-directory-current-value="${escapeDashboardHtml(cleanHandoverNote)}"
                                                aria-label="Edit ${escapeDashboardHtml(dogName.trim())} pet notes">
                                                <span class="directory-field-label">Handover note</span>
                                                <span class="directory-field-value">${escapeDashboardHtml(cleanHandoverNote || 'No pet notes provided')}</span>
                                                <span class="directory-contact-edit-hint" aria-hidden="true">Edit</span>
                                            </button>
                                        </div>
                                        </details>
                                                <details class="directory-care-readiness">
                                                    <summary>
                                                        <span>Booking setup</span>
                                                        <strong data-care-readiness-summary>Loading</strong>
                                                    </summary>
                                                    <div class="directory-care-readiness-list" data-care-readiness-list>
                                                        <div class="directory-care-readiness-row" data-care-readiness-item="intake" data-state="attention">
                                                            <span class="directory-care-readiness-copy"><strong>Owner intake</strong><small data-care-readiness-detail>Owner intake form</small></span>
                                                            <span class="directory-care-readiness-status" data-care-readiness-status>Not sent</span>
                                                            <button type="button" data-care-readiness-action="intake" aria-label="Review intake form">Review</button>
                                                        </div>
                                                        <div class="directory-care-readiness-row" data-care-readiness-item="handover" data-state="attention">
                                                            <span class="directory-care-readiness-copy"><strong>Handover</strong><small data-care-readiness-detail>Handover note</small></span>
                                                            <span class="directory-care-readiness-status" data-care-readiness-status>Add note</span>
                                                            <button type="button" data-care-readiness-action="handover" aria-label="Review handover note">Review</button>
                                                        </div>
                                                    </div>
                                                </details>
                                                </div>
                                                </div>
                                            </div>
                                        </section>

                                        <nav
                                            class="directory-main-profile-tabs"
                                            role="tablist"
                                            aria-label="${escapeDashboardHtml(dogName.trim())} profile sections">
                                            <button
                                                type="button"
                                                class="directory-main-profile-tab is-active"
                                                role="tab"
                                                aria-selected="true"
                                                data-directory-main-tab="profile">
                                                <span aria-hidden="true">🐶</span>
                                                <span>Profile</span>
                                            </button>
                                            <button
                                                type="button"
                                                class="directory-main-profile-tab"
                                                role="tab"
                                                aria-selected="false"
                                                data-directory-main-tab="belongings">
                                                <span aria-hidden="true">🧳</span>
                                                <span>Belongings</span>
                                            </button>
                                        </nav>

                                        <section
                                            class="directory-main-profile-panel is-active"
                                            role="tabpanel"
                                            data-directory-main-panel="profile">

                                        <details class="directory-care-records-disclosure"${pastStay ? ' data-v1082-past-records' : ''}>
                                            <summary>
                                                <span>
                                                    <strong>Records &amp; forms</strong>
                                                    ${pastStay ? '<small data-v1082-records-status></small>' : '<small>Intake forms and saved documents</small>'}
                                                </span>
                                                <span class="directory-care-records-chevron" aria-hidden="true">⌄</span>
                                            </summary>
                                            <div class="directory-care-records-body">
                                                <p data-care-record-form-source hidden></p>
                                        <div
                                            class="directory-care-strip"
                                            data-directory-care="${escapeDashboardHtml(directoryStayKey)}"
                                            hidden aria-busy="true">
                                        </div>

                                        <div
                                            class="directory-intake-strip"
                                            data-directory-intake="${escapeDashboardHtml(directoryStayKey)}"
                                            aria-busy="true">
                                            <div class="directory-intake-state">
                                                <span class="directory-record-loading">Loading intake status…</span>
                                            </div>
                                        </div>

                                        <div
                                            class="directory-legacy-strip"
                                            data-directory-legacy="${escapeDashboardHtml(directoryStayKey)}"
                                            aria-busy="true">
                                            <div class="directory-legacy-state">
                                                <span class="directory-record-loading">Loading PDF records…</span>
                                            </div>
                                        </div>
                                        <section class="directory-dog-records" data-care-dog-records>
                                            <h4>Dog record &amp; stay history</h4>
                                            <div class="directory-dog-records-content" data-care-dog-records-content></div>
                                        </section>
                                            </div>
                                        </details>



                                        <section
                                            class="directory-profile-section directory-profile-intake-section"
                                            data-directory-detail="profile"
                                            data-detail-loaded="false">
                                            <div class="directory-profile-section-heading">
                                                <div>
                                                    <span class="directory-profile-section-kicker">Detailed care</span>
                                                    <h4>Routine, behaviour &amp; health</h4>
                                                </div>
                                                <div class="directory-profile-section-tools">
                                                    <span
                                                        class="intake-profile-source"
                                                        data-intake-profile-summary>
                                                        Loading profile…
                                                    </span>
                                                    <button
                                                        type="button"
                                                        class="directory-profile-edit-toggle"
                                                        data-toggle-profile-edit
                                                        aria-haspopup="dialog"
                                                        aria-label="Edit detailed care for ${escapeDashboardHtml(dogName.trim())}">
                                                        ✏️ Edit
                                                    </button>
                                                </div>
                                            </div>
                                            <div
                                                class="directory-fused-details-body"
                                                data-directory-intake-attributes>
                                                <div class="intake-profile-empty">
                                                    Loading profile…
                                                </div>
                                            </div>
                                            <dialog class="directory-care-edit-dialog" data-care-edit-dialog aria-label="Edit detailed care for ${escapeDashboardHtml(dogName.trim())}">
                                                <header><h3>Edit detailed care</h3><span>${escapeDashboardHtml(dogName.trim())}</span></header>
                                                <div class="directory-care-edit-fields" data-care-edit-fields></div>
                                                <footer data-care-edit-footer>
                                                    <button type="button" class="directory-profile-edit-cancel" data-cancel-profile-edit
                                                        aria-label="Discard detailed care changes for ${escapeDashboardHtml(dogName.trim())}" hidden>Discard changes</button>
                                                </footer>
                                            </dialog>
                                        </section>

                                        <div class="directory-profile-save-bar">
                                            <div class="directory-profile-edit-status is-clean" data-directory-profile-edit-status role="status" aria-live="polite" aria-atomic="true">No unsaved changes.</div>
                                            <details class="care-change-review" data-care-change-review hidden>
                                                <summary>Review changes (<span data-care-change-count>0</span>)</summary>
                                                <ul data-care-change-list></ul>
                                            </details>
                                            <button
                                                type="button"
                                                class="belongings-save-btn"
                                                data-save-belongings>
                                                💾 Save changes
                                            </button>
                                        </div>
                                        </section>

                                        <section
                                            class="directory-main-profile-panel"
                                            role="tabpanel"
                                            data-directory-main-panel="belongings"
                                            hidden>
                                            <section
                                                class="directory-profile-section directory-belongings-only-section"
                                                data-directory-detail="belongings"
                                                data-detail-loaded="false">
                                                <div class="directory-profile-section-heading">
                                                    <div>
                                                        <span class="directory-profile-section-kicker">Belongings</span>
                                                        <h4>🧳 Items &amp; Photos</h4>
                                                    </div>
                                                </div>
                                                <div
                                                    class="directory-fused-details-body"
                                                    data-directory-belongings>
                                                    <div class="intake-profile-empty">
                                                        Open Belongings to load items and photos.
                                                    </div>
                                                </div>
                                            </section>
                                        </section>
                                        </div>`}
                                    </div>
                                `;
    }

    function parseCSVToEvents(csvText, options = {}) {
        const preservedProfileState = options.preserveDirectoryProfileState !== false && WAFFLE_PAGE === 'directory' && !directoryConsolidatedLoadInProgress
            ? captureDirectoryProfileUiState()
            : null;
        const previouslyActiveCard = preservedProfileState
            ? document.querySelector('.directory-card.is-profile-active')
            : null;
        if (!csvText) return [];
        const parsedCsv = window.WaffleCsv?.parse(csvText);
        if (!parsedCsv?.ok || !parsedCsv.records.length) return [];
        const csvRows = parsedCsv.records; const events = [];
        const headerColumns = csvRows[0].cells
            .map(value => String(value || '').trim().toLowerCase());
        const dogIdColumn = headerColumns.indexOf('dog id');
        const stayIdColumn = headerColumns.indexOf('stay id');
        const dogNumberColumn = headerColumns.indexOf('dog number');
        const speciesColumn = headerColumns.indexOf('species');
        const waitlistColumn = headerColumns.indexOf('waitlisted');
        const requestSourceColumn = headerColumns.indexOf('request source');
        const legacySourceColumn = headerColumns.indexOf('source');
        const localTodayStr = getLocalTodayDateString(); const today = new Date(localTodayStr + 'T00:00:00');
        const sevenDaysFromNow = new Date(today.getTime()); sevenDaysFromNow.setDate(today.getDate() + 7); sevenDaysFromNow.setHours(23,59,59,999);

        const pickedUpDogs = JSON.parse(localStorage.getItem('pickedUpDogs_' + localTodayStr) || '[]');
        const atHomeDogs = []; const leavingDogs = []; const upcomingDogs = []; const directoryCardsHTML = [];

        dailyCapacityCounts = {};

        for (let i = 1; i < csvRows.length; i++) {
            if (!csvRows[i].raw.trim()) continue;
            const columns = csvRows[i].cells;

            const dogName = String(columns[1] || '');
            const breed = String(columns[2] || '');
            const startDate = columns[3]; const endDate = columns[4];
            const ownerName = String(columns[5] || '');
            const phone = String(columns[6] || '');
            // Columns 8 and 9 (Likes / Dislikes) are retained only for historical sheet compatibility.
            // The Web App no longer reads or writes them.
            const notes = String(columns[9] || '');
            const editLink = String(columns[10] || '');
            const bookingType = String(columns[11] || '').trim();
            const rawDogId = dogIdColumn >= 0 && columns[dogIdColumn]
                ? String(columns[dogIdColumn] || '').trim() : '';
            const dogId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawDogId)
                ? rawDogId : '';
            const stayId = stayIdColumn >= 0 ? String(columns[stayIdColumn] || '').trim() : '';
            if (stayId && typeof v1105IsStableStayTombstoned === 'function' && v1105IsStableStayTombstoned(stayId, { dogName, dogId, ownerName, phone })) continue;
            const species = String(columns[speciesColumn] || '').trim().toLowerCase() === 'cat' ? 'cat' : 'dog';
            const rawDogNumber = dogNumberColumn >= 0 && columns[dogNumberColumn]
                ? String(columns[dogNumberColumn] || '').trim() : '';
            const dogNumber = dogId && /^#?\d{1,5}$/.test(rawDogNumber)
                ? `#${rawDogNumber.replace('#', '').padStart(5, '0')}` : '';

            const isMeetGreetType = (bookingType.toLowerCase() === 'meet & greet');
            const isPotentialType = (bookingType.toLowerCase() === 'potential stay');
            if (isPotentialType && stayId && typeof v1105IsPotentialStayTombstoned === 'function' && v1105IsPotentialStayTombstoned(stayId)) continue;

            if (dogName && startDate) {
                let startParsed = "", endParsed = "";
                if (startDate.includes('/')) {
                    const sParts = startDate.trim().split('/'); if (sParts[2]) startParsed = sParts[2] + '-' + sParts[1].padStart(2, '0') + '-' + sParts[0].padStart(2, '0');
                } else if (startDate.includes('-')) { startParsed = startDate.trim().split('T')[0]; }

                if (endDate && endDate.includes('/')) {
                    const eParts = endDate.trim().split('/'); if (eParts[2]) endParsed = eParts[2] + '-' + eParts[1].padStart(2, '0') + '-' + eParts[0].padStart(2, '0');
                } else if (endDate && endDate.includes('-')) { endParsed = endDate.trim().split('T')[0]; }
                else { endParsed = startParsed; }

                if (startParsed && endParsed) {
                    const checkStart = new Date(startParsed + 'T00:00:00'); const checkEnd = new Date(endParsed + 'T00:00:00');

                    if (!isNaN(checkStart.getTime()) && !isNaN(checkEnd.getTime())) {
                        const breedTxt = breed ? breed.trim() : 'Unknown';
                        const displayDate = checkEnd.getDate() + '/' + (checkEnd.getMonth() + 1);

                        const potentialKey = makePotentialKey(dogName.trim(), startParsed, endParsed);
                        if (isPotentialType && getPendingPotentialRemovals().includes(potentialKey)) {
                            continue;
                        }

                        let dogsInBooking = 1;
                        if (dogName.includes('&') || dogName.toLowerCase().includes(' and ')) {
                            dogsInBooking = dogName.split(/&|\s+and\s+/i).map(s => s.trim()).filter(Boolean).length || 1;
                        }

                        if (!isMeetGreetType) {
                            let tempLoopDate = new Date(checkStart.getTime());

                            while (tempLoopDate <= checkEnd) {
                                const tempStr =
                                    tempLoopDate
                                        .toISOString()
                                        .split('T')[0];

                                dailyCapacityCounts[tempStr] =
                                    (dailyCapacityCounts[tempStr] || 0) +
                                    dogsInBooking;

                                tempLoopDate.setDate(
                                    tempLoopDate.getDate() + 1
                                );
                            }
                        }

                        if (isPotentialType) {
                            const parts = endParsed.split('-'); const dateObject = new Date(parts[0], parts[1] - 1, parts[2]); dateObject.setDate(dateObject.getDate() + 1);
                            const forcedDisplayEnd = dateObject.getFullYear() + '-' + String(dateObject.getMonth() + 1).padStart(2, '0') + '-' + String(dateObject.getDate()).padStart(2, '0');

                            events.push({
                                id: 'sheet_pot_' + i,
                                title: `❓ Potential: ${dogName.trim()}`, start: startParsed, end: forcedDisplayEnd, allDay: true,
                                classNames: ['fc-event-potential'],
                                extendedProps: {
                                    isPotential: true, waitlisted: String(columns[waitlistColumn]).toLowerCase() === 'true', dogName: dogName.trim(), species, breed: breedTxt,
                                    dogId, stayId,
                                    owner: ownerName ? ownerName.trim() : "", ownerName: ownerName ? ownerName.trim() : "",
                                    phone: phone ? phone.trim() : "",
                                    rawStartDate: startParsed, rawEndDate: endParsed, notes: notes.trim(), bookingType: "Potential Stay", editLink: editLink.trim()
                                }
                            });
                            continue;
                        }

                        if (!isMeetGreetType) {
                            const listLabel = dogsInBooking > 1 ? '👥 ' + dogName.trim() : '🐾 ' + dogName.trim();
                            let isTodayTheEndDate = (endParsed === localTodayStr);
                            let isCurrentlyAtHome = (today >= checkStart && today <= checkEnd);
                            let isUpcoming = (checkStart > today && checkStart <= sevenDaysFromNow);

                            const localizedStayId = dogName.trim() + '_' + startParsed + '_' + endParsed;
                            const hasBeenPickedUp = pickedUpDogs.includes(localizedStayId);

                            if (!hasBeenPickedUp) {
                                if (isCurrentlyAtHome) atHomeDogs.push('<li><span>' + listLabel + ' (' + breedTxt + ')</span></li>');
                                if (isTodayTheEndDate) {
                                    const cleanDogName = dogName.trim().replace(/'/g, "\\'");
                                    leavingDogs.push('<li><span>' + listLabel + ' (' + breedTxt + ')</span> <span class="date-badge today-badge" style="cursor: pointer;" onclick="triggerCheckoutFlow(\'' + localizedStayId + '\', \'' + cleanDogName + '\')">TODAY</span></li>');
                                } else if (checkEnd > today && checkEnd <= sevenDaysFromNow) {
                                    leavingDogs.push('<li><span>' + listLabel + ' (' + breedTxt + ')</span> <span class="date-badge">' + displayDate + '</span></li>');
                                }
                            }

                            if (isUpcoming) upcomingDogs.push('<li><span>⏳ ' + dogName.trim() + '</span> <span class="date-badge">' + (checkStart.getDate() + '/' + (checkStart.getMonth() + 1)) + '</span></li>');

                            if ((isCurrentlyAtHome || isUpcoming) && WAFFLE_PAGE === 'directory') {
                                directoryCardsHTML.push(renderDirectoryStayCardMarkup({
                                    directoryStayKey: potentialKey, dogName, breed, breedTxt, ownerName, phone, notes,
                                    dogId, stayId, dogNumber, species, startParsed, endParsed, sourceRow: i + 1,
                                    isCurrentlyAtHome, hasBeenPickedUp, localTodayStr
                                }));
                            }
                        } else {
                            const timeParts = meetGreetTimeFromNotes(notes);
                            const parsedTime = timeParts || "10:00";
                            
                            events.push({
                                title: `⏰ ${parsedTime} - Meet & Greet: ${dogName.trim()}`, start: startParsed, end: startParsed, allDay: true, backgroundColor: '#0f766e', textColor: '#ffffff',
                                extendedProps: { isMeetGreet: true, stayId, dogId, breed: breedTxt, time: parsedTime, timeUnconfirmed: !timeParts, dogName: dogName.trim(), owner: ownerName.trim(), ownerName: ownerName.trim(), phone: phone.trim(), requestSource: String(columns[requestSourceColumn] || columns[legacySourceColumn] || '').trim(), species, notes: notes.trim(), editLink: "" }
                            });
                            continue;
                        }

                        const parts = endParsed.split('-'); const dateObject = new Date(parts[0], parts[1] - 1, parts[2]); dateObject.setDate(dateObject.getDate() + 1);
                        const forcedDisplayEnd = dateObject.getFullYear() + '-' + String(dateObject.getMonth() + 1).padStart(2, '0') + '-' + String(dateObject.getDate()).padStart(2, '0');

                        events.push({
                            title: dogName.trim(), start: startParsed, end: forcedDisplayEnd, allDay: true, backgroundColor: stringToColor(dogName.trim()), textColor: '#ffffff',
                            extendedProps: { isMeetGreet: false, isPotential: false, stayId, sourceRow: i + 1, dogId, dogNumber, species, breed: breedTxt, dogName: dogName.trim(), owner: ownerName ? ownerName.trim() : "N/A", ownerName: ownerName ? ownerName.trim() : "N/A", phone: phone ? phone.trim() : "N/A", notes: notes ? notes.trim() : "None", rawStartDate: startParsed, rawEndDate: endParsed, bookingType: bookingType || "Boarding", editLink: editLink.trim() }
                        });
                    }
                }
            }
        }

        document.getElementById('at-home-list').innerHTML = atHomeDogs.length > 0 ? atHomeDogs.join('') : '<li class="no-dogs">No remaining guests at home right now</li>';
        document.getElementById('leaving-list').innerHTML = leavingDogs.length > 0 ? leavingDogs.join('') : '<li class="no-dogs">No checkouts scheduled this week</li>';
        document.getElementById('upcoming-list').innerHTML = upcomingDogs.length > 0 ? upcomingDogs.join('') : '<li class="no-dogs">No new arrivals scheduled this week</li>';
        const directoryGrid = document.getElementById('directory-grid');
        reconcileDirectoryGridCards(directoryGrid, directoryCardsHTML.join(''));

        document
            .querySelectorAll('.directory-card[data-directory-stay-key]')
            .forEach(card => renderDirectoryCareBrief(card));

        if (preservedProfileState && (!previouslyActiveCard || !previouslyActiveCard.isConnected)) {
            restoreSelectedDirectoryProfile({ state: preservedProfileState });
        }

        if (
            WAFFLE_PAGE === 'directory' &&
            directoryCardsHTML.length > 0 &&
            !directoryConsolidatedLoadInProgress
        ) {
            loadGuestDirectoryConsolidated({
                force: true,
                quiet: true
            }).catch(error =>
                console.error(error)
            );
        }

        return events;
    }
