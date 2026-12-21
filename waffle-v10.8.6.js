/* ============================================================
   WAFFLE HOUSE V10.8.6 — CARE CURRENT / PAST STAYS FIX
   ============================================================ */

const V1086_VERSION =
    '10.8.6';

const V1086_PAST_CACHE_KEY =
    'directory:past-stays:roster-v1';

const v1086BaseApplyGuestDirectoryResponse =
    applyGuestDirectoryResponse;

let v1086BackgroundPastRequested =
    false;


function v1086PastOperationForBooking(
    booking,
    response
) {
    const stayKey =
        String(
            booking?.stayKey ||
            (
                typeof v110MakeStayKey ===
                    'function'
                    ? v110MakeStayKey(
                        booking?.dogName,
                        booking?.startDate,
                        booking?.endDate
                      )
                    : ''
            )
        );

    const responseOperations =
        (Array.isArray(response?.operations)
            ? response.operations
            : []
        ).filter(operation => (booking?.stayId
            ? String(operation?.stayId || operation?.identityStayId || operation?.sourceStayId || '').toLowerCase() === String(booking.stayId).toLowerCase()
            : String(operation?.stayKey || '') === stayKey));

    const stayId = String(booking?.stayId || '').trim().toLowerCase();
    if (stayId && typeof v110ValidStayId === 'function' && !v110ValidStayId(stayId)) return null;
    if (typeof v110OperationIdentityConflicts === 'object' &&
        (v110OperationIdentityConflicts[stayId] || (!stayId && v110OperationIdentityConflicts[`key:${stayKey}`]))) return null;
    if (!stayId && typeof v110IsCheckoutCollision === 'function' && v110IsCheckoutCollision(stayKey)) return null;

    if (responseOperations.some(operation => operation?.identityConflict === true) || responseOperations.length > 1) return null;

    // The shared index already combines this response with a proven local write.
    // A cached directory snapshot must not put a checked-out stay back in Staying.
    if (stayKey && typeof v110OperationForStay === 'function') {
        const indexedOperation = v110OperationForStay(booking);
        if (indexedOperation) return indexedOperation;
    }

    if (responseOperations.length === 1) return responseOperations[0];

    if (
        stayKey &&
        typeof v110OperationForStay ===
            'function'
    ) {
        return v110OperationForStay(booking);
    }

    return (
        stayKey && !booking?.stayId &&
        typeof v110OperationsMap ===
            'object'
            ? v110OperationsMap[stayKey]
            : null
    );
}


function v1086IsCheckedOutBooking(
    booking,
    response
) {
    return String(
        v1086PastOperationForBooking(
            booking,
            response
        )?.status ||
        ''
    )
        .trim()
        .toLowerCase() ===
        'checked_out';
}


function v1086ExcludeCheckedOutCurrent(
    response
) {
    const source =
        response &&
        typeof response ===
            'object'
            ? response
            : {};

    const bookings =
        (Array.isArray(source.bookings)
            ? source.bookings
            : []
        ).filter(
            booking =>
                !v1086IsCheckedOutBooking(
                    booking,
                    source
                )
        );

    return {
        ...source,
        bookings
    };
}


function v1086IsoDate(
    value
) {
    const text =
        String(
            value ||
            ''
        )
            .replace(
                /^"|"$/g,
                ''
            )
            .trim();

    if (!text) {
        return '';
    }

    const iso =
        text.match(
            /^(\d{4})-(\d{2})-(\d{2})/
        );

    if (iso) {
        return (
            iso[1] +
            '-' +
            iso[2] +
            '-' +
            iso[3]
        );
    }

    const au =
        text.match(
            /^(\d{1,2})\/(\d{1,2})\/(\d{4})/
        );

    if (au) {
        return (
            au[3] +
            '-' +
            String(
                au[2]
            ).padStart(
                2,
                '0'
            ) +
            '-' +
            String(
                au[1]
            ).padStart(
                2,
                '0'
            )
        );
    }

    return '';
}


function v1086CsvColumns(
    line
) {
    return String(
        line ||
        ''
    )
        .split(
            /,(?=(?:(?:[^"]*"){2})*[^"]*$)/
        )
        .map(
            value =>
                String(
                    value ||
                    ''
                )
                    .replace(
                        /^"|"$/g,
                        ''
                    )
                    .replace(
                        /""/g,
                        '"'
                    )
                    .trim()
        );
}


function v1086PastBookingsFromCsv(
    csvText
) {
    const today =
        getLocalTodayDateString();

    const lines =
        String(
            csvText ||
            ''
        ).split(
            /\r?\n/
        );

    const bookings =
        [];

    for (
        let index = 1;
        index < lines.length;
        index++
    ) {
        if (
            !String(
                lines[index] ||
                ''
            ).trim()
        ) {
            continue;
        }

        const columns =
            v1086CsvColumns(
                lines[index]
            );

        const dogName =
            String(
                columns[1] ||
                ''
            ).trim();

        const startDate =
            v1086IsoDate(
                columns[3]
            );

        const endDate =
            v1086IsoDate(
                columns[4] ||
                columns[3]
            );

        const bookingType =
            String(
                columns[11] ||
                'Boarding'
            )
                .trim();

        const typeLower =
            bookingType
                .toLowerCase();

        if (
            !dogName ||
            !startDate ||
            !endDate ||
            typeLower ===
                'meet & greet' ||
            typeLower ===
                'potential stay'
        ) {
            continue;
        }

        const stayKey =
            (
                typeof v110MakeStayKey ===
                    'function'
                    ? v110MakeStayKey(
                        dogName,
                        startDate,
                        endDate
                      )
                    : [
                        String(
                            dogName ||
                            ''
                        )
                            .trim()
                            .toLowerCase(),
                        startDate,
                        endDate
                      ].join('|')
            );

        const booking = {
            stayKey,
            dogName,
            startDate,
            endDate
        };

        if (
            endDate >= today &&
            !v1086IsCheckedOutBooking(
                booking,
                null
            )
        ) {
            continue;
        }

        bookings.push({
            row:
                index + 1,
            timestamp:
                String(
                    columns[0] ||
                    ''
                ),
            stayKey,
            dogName,
            breed:
                String(
                    columns[2] ||
                    ''
                ).trim(),
            startDate,
            endDate,
            ownerName:
                String(
                    columns[5] ||
                    ''
                ).trim(),
            phone:
                String(
                    columns[6] ||
                    ''
                ).trim(),
            notes:
                String(
                    columns[9] ||
                    ''
                ).trim(),
            editLink:
                String(
                    columns[10] ||
                    ''
                ).trim(),
            bookingType:
                bookingType ||
                'Boarding'
        });
    }

    bookings.sort(
        (a, b) => {
            const endCompare =
                String(
                    b.endDate ||
                    ''
                ).localeCompare(
                    String(
                        a.endDate ||
                        ''
                    )
                );

            if (endCompare) {
                return endCompare;
            }

            return String(
                b.startDate ||
                ''
            ).localeCompare(
                String(
                    a.startDate ||
                    ''
                )
            );
        }
    );

    return bookings.slice(
        0,
        V1082_PAST_LIMIT
    );
}


async function v1086BuildPastFallback() {
    let csvText =
        String(
            localStorage.getItem(
                'boardingDataCache'
            ) ||
            ''
        );

    try {
        csvText =
            await fetchSpreadsheetCsv();

        if (
            csvText &&
            csvText.includes(',')
        ) {
            localStorage.setItem(
                'boardingDataCache',
                csvText
            );
        }
    } catch (error) {
        console.warn(
            'Past Stay fallback is using the last cached spreadsheet snapshot:',
            error
        );
    }

    const bookings =
        v1086PastBookingsFromCsv(
            csvText
        );

    return {
        result:
            'success',
        action:
            'get_past_guest_directory',
        fallback:
            true,
        totalPastStays:
            bookings.length,
        returned:
            bookings.length,
        bookings,
        summaries:
            [],
        digitalIntakes:
            [],
        legacyIntakes:
            []
    };
}


function v1086UpdateCareStayCounts() {
    const current =
        document.getElementById(
            'v1082CurrentStayCount'
        );

    const past =
        document.getElementById(
            'v1082PastStayCount'
        );

    if (current) {
        const currentCards =
            document.querySelectorAll(
                '#directory-grid .directory-guest-tile-open'
            );

        current.textContent =
            String(
                currentCards.length
            );
    }

    if (
        past &&
        v1082PastResponse
    ) {
        past.textContent =
            String(
                Number(
                    v1082PastResponse
                        .totalPastStays ||
                    v1082PastResponse
                        .bookings
                        ?.length ||
                    0
                )
            );
    }
}


function v1086MoveCheckedOutStayToPast(
    card,
    payload = {}
) {
    if (
        WAFFLE_PAGE !==
            'directory' ||
        !card
    ) {
        return;
    }

    const stayKey =
        String(
            payload.stayKey ||
            card.dataset.directoryStayKey ||
            card.dataset.stayKey ||
            ''
        );

    const booking = {
        stayKey,
        dogName:
            String(
                payload.dogName ||
                card.dataset.dogName ||
                ''
            ),
        breed:
            String(
                payload.breed ||
                ''
            ),
        startDate:
            String(
                payload.startDate ||
                card.dataset.directoryStartDate ||
                card.dataset.startDate ||
                ''
            ),
        endDate:
            String(
                payload.endDate ||
                card.dataset.directoryEndDate ||
                card.dataset.endDate ||
                ''
            ),
        ownerName:
            String(
                payload.ownerName ||
                ''
            ),
        phone:
            String(
                payload.phone ||
                ''
            )
    };

    if (
        card.classList.contains(
            'is-profile-active'
        ) &&
        typeof closeDirectoryGuestProfile ===
            'function'
    ) {
        closeDirectoryGuestProfile({
            preserveScroll:
                true,
            restoreOrigin:
                false
        });
    }

    card.dataset.v1082PastStay =
        'true';
    card.dataset.v1082StayKind =
        'past';
    card.classList.remove(
        'is-profile-active'
    );

    const pastGrid =
        document.getElementById(
            'past-directory-grid'
        );

    if (pastGrid) {
        pastGrid.appendChild(
            card
        );
    }

    if (
        typeof v1082ApplyPastReadOnly ===
            'function'
    ) {
        v1082ApplyPastReadOnly(
            card
        );
    }

    const currentPastResponse =
        v1082PastResponse &&
        typeof v1082PastResponse ===
            'object'
            ? v1082PastResponse
            : {};

    const existingBookings =
        Array.isArray(
            currentPastResponse.bookings
        )
            ? currentPastResponse.bookings
            : [];

    if (
        stayKey &&
        !existingBookings.some(
            item =>
                String(
                    item?.stayKey ||
                    ''
                ) === stayKey
        )
    ) {
        const bookings = [
            booking,
            ...existingBookings
        ];

        v1082PastResponse = {
            ...currentPastResponse,
            bookings,
            totalPastStays:
                bookings.length,
            returned:
                bookings.length
        };
    }

    v1086UpdateCareStayCounts();

    if (typeof v1082PastRoster !== 'undefined') {
        v1082PastLoaded = false;
        const refresh = () => v1082LoadPastStays({ skipCachedRender: true });
        void (v1082PastLoadPromise ? v1082PastLoadPromise.then(refresh, refresh) : refresh())
            .catch(error => console.warn('Past refresh failed:', error));
    }

    if (
        typeof filterGuestDirectoryCards ===
            'function'
    ) {
        filterGuestDirectoryCards();
    }
}


/*
 * The original Current count could run before the consolidated directory
 * finished rebuilding the cards. Update it at the exact point the directory
 * response has been applied.
 */
applyGuestDirectoryResponse =
    function(
        response,
        options = {}
    ) {
        const currentResponse =
            v1086ExcludeCheckedOutCurrent(
                response
            );

        const result =
            v1086BaseApplyGuestDirectoryResponse(
                currentResponse,
                options
            );

        queueMicrotask(
            v1086UpdateCareStayCounts
        );

        setTimeout(
            v1086UpdateCareStayCounts,
            80
        );

        return result;
    };


/*
 * V10.8.2 used the generic directory:past-stays IndexedDB key. A cached empty
 * response could therefore remain visible for hours. V10.8.6 deliberately
 * moves Past Stays to a fresh cache key and falls back to the published
 * boarding history if the endpoint returns an unexpected empty result.
 */
v1082LoadPastStays =
    async function(
        options = {}
    ) {
        if (
            v1082PastLoadPromise
        ) {
            return v1082PastLoadPromise;
        }

        const grid =
            document.getElementById(
                'past-directory-grid'
            );

        if (
            grid &&
            (
                !v1082PastLoaded && !grid.querySelector('.directory-card')
            )
        ) {
            grid.innerHTML =
                v101SkeletonHtml(
                    'directory',
                    6
                );
        }

        v1082PastLoadPromise =
            (async () => {
                const started = performance.now();
                let renderMs = 0;
                const apply = response => {
                    const renderStarted = performance.now();
                    v1082ApplyPastResponse(response);
                    const panel = document.getElementById('v1082PastStayPanel');
                    if (panel) panel.dataset.guestRosterSource = response.source === 'postgres' &&
                        Date.now() - response.capturedAt < 60_000 ? 'postgres' : response.source === 'sheets' || response.fallback ? 'sheets' : 'cached';
                    v1086UpdateCareStayCounts();
                    renderMs += performance.now() - renderStarted;
                };
                let cachedRendered =
                    false;

                let response =
                    null;

                let swrRequestMs = null;
                let serverMs = null;
                try {
                    const swr =
                        await queryAppsScriptSWR(
                            {
                                action:
                                    'get_past_guest_directory',
                                limit:
                                    V1082_PAST_LIMIT,
                                rosterOnly: true
                            },
                            {
                                cacheKey:
                                    V1086_PAST_CACHE_KEY,
                                read: readGuestRosterWithFallback,
                                maxStaleMs:
                                    2 *
                                    60 *
                                    60 *
                                    1000,
                                maxAttempts:
                                    2,
                                timeoutMs:
                                    45000,
                                onCached:
                                    cached => {
                                        cachedRendered =
                                            true;

                                        response =
                                            cached;

                                        v1082PastResponse =
                                            cached;

                                        if (!options.skipCachedRender) apply(cached);
                                    }
                            }
                        );

                    swrRequestMs = swr.transportMs ?? null;
                    serverMs = swr.serverMs ?? null;
                    response =
                        swr.data ||
                        response;

                    if (
                        !swr.unchanged ||
                        !cachedRendered || options.skipCachedRender
                    ) {
                        if (Array.isArray(response?.bookings)) {
                            v1082PastResponse =
                                response;

                            apply(response);
                        }
                    }

                } catch (error) {
                    console.warn(
                        'Past Stays endpoint failed; trying boarding-history fallback:',
                        error
                    );
                }

                /*
                 * If the endpoint says zero but the shared published booking
                 * history contains completed boarding rows, use that history
                 * rather than presenting an incorrect empty Past Stays tab.
                 */
                if (
                    !response ||
                    !Array.isArray(
                        response.bookings
                    ) ||
                    response.bookings.length ===
                        0
                ) {
                    const fallback =
                        await v1086BuildPastFallback();

                    if (
                        fallback.bookings.length ||
                        !Array.isArray(response?.bookings)
                    ) {
                        response =
                            fallback;

                        v1082PastResponse =
                            fallback;

                        apply(fallback);
                    }
                }

                performance.measure('palz-past-roster-load', { start: started, end: performance.now(), detail: { renderMs, requestMs: swrRequestMs, serverMs, cacheShown: cachedRendered } });
                v1082PastLoaded = true;

                return (
                    response ||
                    v1082PastResponse
                );

            })();

        try {
            return await v1082PastLoadPromise;
        } finally {
            v1082PastLoadPromise =
                null;
        }
    };


function v1086BackgroundLoadPastStays() {
    if (
        WAFFLE_PAGE !==
            'directory' ||
        v1086BackgroundPastRequested
    ) {
        return;
    }

    v1086BackgroundPastRequested =
        true;

    // A user may have opened Past before this delayed count task runs.
    // Reuse that result instead of rebuilding an already selected profile.
    if (v1082PastLoaded) {
        v1086UpdateCareStayCounts();
        return;
    }

    v1082LoadPastStays()
        .then(
            v1086UpdateCareStayCounts
        )
        .catch(
            error =>
                console.warn(
                    'Background Past Stays count could not be loaded:',
                    error
                )
        );
}


function v1086ObserveCareDirectory() {
    if (
        WAFFLE_PAGE !==
        'directory'
    ) {
        return;
    }

    if (
        window.v1086CareDirectoryObserver ||
        !document.body
    ) {
        return;
    }

    // Observe the page once so late-created/replaced grids are covered too.
    // Count updates only read the grids, so their own text changes cannot
    // feed back into this child-list observer.
    const observer = new MutationObserver(
        (mutations) => {
            const hasGridChange = mutations.some((mutation) => {
                const target = mutation.target;
                return target.matches?.('#directory-grid, #past-directory-grid') ||
                    Array.from(mutation.addedNodes || []).some((node) =>
                        node.nodeType === 1 && (
                            node.matches?.('#directory-grid, #past-directory-grid, .directory-guest-tile-open') ||
                            node.querySelector?.('#directory-grid, #past-directory-grid, .directory-guest-tile-open')
                        )
                    ) ||
                    Array.from(mutation.removedNodes || []).some((node) =>
                        node.nodeType === 1 && (
                            node.matches?.('#directory-grid, #past-directory-grid, .directory-guest-tile-open') ||
                            node.querySelector?.('#directory-grid, #past-directory-grid, .directory-guest-tile-open')
                        )
                    );
            });
            if (hasGridChange) v1086UpdateCareStayCounts();
        }
    );
    observer.observe(document.body, { childList: true, subtree: true });
    window.v1086CareDirectoryObserver = observer;
}


function v1086PolishCareTabs() {
    const tabs =
        document.querySelector(
            '.v1082-stay-tabs'
        );

    if (!tabs) return;

    tabs.setAttribute(
        'aria-label',
        'Filter guests by stay status'
    );

    const current =
        tabs.querySelector(
            '[data-v1082-stay-tab="current"]'
        );

    const past =
        tabs.querySelector(
            '[data-v1082-stay-tab="past"]'
        );

    const future =
        tabs.querySelector(
            '[data-v1082-stay-tab="future"]'
        );

    if (current) {
        current.innerHTML = `
            <span class="v1086-stay-tab-copy"><strong>Staying</strong></span>
            <span class="v1086-stay-tab-count" id="v1082CurrentStayCount">…</span>
        `;
    }

    if (future) {
        future.innerHTML = `
            <span class="v1086-stay-tab-copy"><strong>Arriving</strong></span>
            <span class="v1086-stay-tab-count" id="v1082FutureStayCount">…</span>
        `;
    }

    if (past) {
        past.innerHTML = `
            <span class="v1086-stay-tab-copy"><strong>Past</strong></span>
            <span class="v1086-stay-tab-count" id="v1082PastStayCount">…</span>
        `;
    }
}


document.addEventListener(
    'DOMContentLoaded',
    () => {
        if (
            WAFFLE_PAGE !==
            'directory'
        ) {
            return;
        }

        v1086PolishCareTabs();
        v1086ObserveCareDirectory();

        setTimeout(
            v1086UpdateCareStayCounts,
            350
        );

        /*
         * Populate the historical count in the background so "Past Stays 0"
         * is never shown merely because the user has not clicked the tab yet.
         */
        setTimeout(
            v1086BackgroundLoadPastStays,
            1600
        );

        setTimeout(
            v1086UpdateCareStayCounts,
            2800
        );
    }
);
