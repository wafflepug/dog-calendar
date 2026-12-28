#!/usr/bin/env python3
from pathlib import Path
import json
import re

errors = []


def require(path, needle):
    text = Path(path).read_text(encoding='utf-8')
    if needle not in text:
        errors.append(f'{path}: missing {needle}')


def forbid(path, needle):
    text = Path(path).read_text(encoding='utf-8')
    if needle in text:
        errors.append(f'{path}: must not contain {needle}')


require('waffle-bootstrap.js', '"waffle-v11.1.95.js"')
require('waffle-bootstrap.js', '"waffle-v11.1.96.js"')
require('waffle-bootstrap.js', '"waffle-v11.1.97.js"')
require('waffle-bootstrap.js', '"waffle-v11.2.00.js"')
require('waffle-bootstrap.js', '"waffle-v11.1.98.js"')
require('waffle-bootstrap.js', '"waffle-v11.1.99.js"')
require('waffle-bootstrap.js', '"waffle-v11.2.01.js"')
require('waffle-runtime.css', 'waffle-v11.1.95.css')
require('waffle-runtime.css', 'waffle-v11.1.96.css')
require('waffle-v11.1.95.js', 'Future Stays')
require('waffle-v11.1.95.js', 'data-v1082-stay-tab')
require('waffle-v11.1.95.js', 'v1082StayKind')
require('waffle-v11.1.95.js', "panel.dataset.v1082StayPanel === 'current'")
require('waffle-v11.1.95.js', 'filterGuestDirectoryCards')
require('waffle-v11.1.95.css', 'data-v11195-stay-view="future"')
require('waffle-v11.1.95.css', 'data-v1082-stay-kind="future"')
require('waffle-v11.1.95.css', '#directory-grid')

# V11.1.96 must source confirmed events beyond the historical seven-day Care
# subset, retain the existing Care profile machinery and group arrivals by month.
future_range = Path('waffle-v11.1.96.js').read_text(encoding='utf-8')
require('waffle-v11.1.96.js', 'FULL_MONTHS_AHEAD = 6')
require('waffle-v11.1.96.js', 'getCalendarAdapter')
require('waffle-v11.1.96.js', 'props.isMeetGreet === true || props.isPotential === true')
require('waffle-v11.1.96.js', "card.dataset.v11196SyntheticFuture = 'true'")
require('waffle-v11.1.96.js', 'template.innerHTML = renderDirectoryStayCardMarkup({')
require('waffle-app.js', 'function renderDirectoryStayCardMarkup(')
require('waffle-app.js', 'data-directory-detail="profile"')
require('waffle-app.js', 'data-directory-detail="belongings"')
require('waffle-v11.1.96.js', 'groupFutureCardsByMonth')
require('waffle-v11.1.96.js', "button.textContent = 'Show next 7 days only'")
require('waffle-v11.1.96.js', 'View ${deferredCount} later arrivals')
require('waffle-v11.1.96.js', 'updateEvents(events)')
require('waffle-v11.1.96.js', 'totalFutureCount')
require('waffle-v11.1.96.js', "document.getElementById('guestDirectorySearch')?.addEventListener('input'")
require('waffle-v11.1.96.js', 'requestAnimationFrame(updateMonthHeadingVisibility)')
require('waffle-v11.1.96.js', 'requestAnimationFrame(updateRangeControl)')
require('waffle-v11.1.96.js', 'isExpanded: () => expanded')
forbid('waffle-v11.1.96.js', 'matchesDistantStay')

search_listener_start = future_range.index("document.getElementById('guestDirectorySearch')?.addEventListener('input'")
search_listener_end = future_range.index('});', search_listener_start)
search_listener = future_range[search_listener_start:search_listener_end]
for forbidden in ('activateLaterArrivals()', 'readConfirmedEvents()', "[data-v1082-stay-tab='future']"):
    if forbidden in search_listener:
        errors.append(f'waffle-v11.1.96.js: typing in Care search must remain lazy and keep the selected tab ({forbidden})')
require('waffle-v11.1.96.js', 'requestedDeepLinkKey')
require('waffle-v11.1.96.css', '.v11196-future-range-button')
require('waffle-v11.1.96.css', '@media (forced-colors: active)')
require('waffle-v11.1.96.css', '.v11196-month-heading')
require('waffle-v11.1.96.css', 'grid-column: 1 / -1')

# V11.1.97 prevents a future stayKey from falling through to the historical
# V10.8.2 "not in current grid => Past Stays" deep-link assumption.
require('waffle-v11.1.97.js', 'originalTryPastDeepLink')
require('waffle-v11.1.97.js', 'isFutureStayKey')
require('waffle-v11.1.97.js', "window.v1082SwitchStayView('future'")
require('waffle-v11.1.97.js', 'WAFFLE_V11196_FUTURE_RANGE?.maintain?.()')
require('waffle-v11.1.97.js', '#directory-grid .directory-card[data-directory-stay-key]')
require('waffle-v11.1.97.js', 'openDirectoryGuestProfile')
require('waffle-v11.1.97.js', 'A future booking must never be reclassified as Past')
require('waffle-v11.1.97.js', 'return originalTryPastDeepLink.apply')

# V11.2.00 owns confirmed-delete consistency before the older V11.1.98 click
# handler. A deleted row may remain briefly in the published CSV, so a local
# tombstone suppresses it from Calendar/Care until the public feed catches up.
require('waffle-v11.2.00.js', 'CONFIRMED DELETE CONSISTENCY')
require('waffle-v11.2.00.js', "STORAGE_KEY = 'waffleDeletedConfirmedStays'")
require('waffle-v11.2.00.js', 'TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000')
require('waffle-v11.2.00.js', 'recordDeletion(identity)')
require('waffle-v11.2.00.js', 'removeFromCachedCsv(identity)')
require('waffle-v11.2.00.js', 'parseCSVToEvents = function')
require('waffle-v11.2.00.js', 'filterCalendarEvents(events)')
require('waffle-v11.2.00.js', 'confirmed stay not found')
require('waffle-v11.2.00.js', 'already deleted. Stale Calendar data has been cleared.')
require('waffle-v11.2.00.js', "action: 'delete_confirmed_stay'")
require('waffle-v11.2.00.js', 'event.stopImmediatePropagation()')
require('waffle-v11.2.00.js', '[250, 1000, 3000, 8000]')

bootstrap = Path('waffle-bootstrap.js').read_text(encoding='utf-8')
if bootstrap.find('"waffle-v11.2.00.js"') > bootstrap.find('"waffle-v11.1.98.js"'):
    errors.append('waffle-bootstrap.js: delete consistency guard must load before V11.1.98')

# V11.1.98 makes every confirmed Calendar bar route to Care using a stable
# dog/start/end identity. This must also work for grouped labels containing &.
require('waffle-v11.1.98.js', '.wh65-bar.confirmed[data-wh65-event]')
require('waffle-v11.1.98.js', 'parseCalendarEventKey')
require('waffle-v11.1.98.js', 'stableStayKey')
require('waffle-v11.1.98.js', "url.searchParams.set('dogName'")
require('waffle-v11.1.98.js', "url.searchParams.set('startDate'")
require('waffle-v11.1.98.js', "url.searchParams.set('stayView'")
require('waffle-v11.1.98.js', 'findRequestedCard')
require('waffle-v11.1.98.js', 'openDirectoryGuestProfile')
require('waffle-v11.1.98.js', 'Delete Confirmed Stay')
require('waffle-v11.1.98.js', "action: 'delete_confirmed_stay'")

# V11.1.99 fixes the remaining source gap on Care itself. Native directory
# rendering only includes the next seven days, so the full CSV is parsed without
# calling parseCSVToEvents (which mutates the directory) and is temporarily fed
# through V11.1.96's adapter contract.
require('waffle-v11.1.99.js', 'CARE FUTURE STAY DATA BRIDGE')
require('waffle-v11.1.99.js', "localStorage.getItem('boardingDataCache')")
require('waffle-v11.1.99.js', 'confirmedEventsFromCsv')
require('waffle-v11.1.99.js', "lowerType === 'meet & greet'")
require('waffle-v11.1.99.js', "lowerType === 'potential stay'")
require('waffle-v11.1.99.js', 'WAFFLE_V11196_FUTURE_RANGE')
require('waffle-v11.1.99.js', 'range.updateEvents(events)')
require('waffle-v11.1.99.js', 'REFRESH_MS = 15000')
forbid('waffle-v11.1.99.js', 'parseCSVToEvents(')
forbid('waffle-v11.1.99.js', 'globalCalendar = bridge')

maintain_start = future_range.index('function maintain()')
maintain_end = future_range.index('function scheduleMaintain()', maintain_start)
maintain_body = future_range[maintain_start:maintain_end]
if maintain_body.find('requestedDeepLinkKey()') > maintain_body.find('const initialEvents'):
    errors.append('waffle-v11.1.96.js: expand a requested distant stay before choosing the initial seven-day event set')

# Release metadata is the authority; every entry point and cache must agree.
manifest = json.loads(Path('waffle-build.json').read_text(encoding='utf-8'))
revision = manifest.get('assetRevision', '')
release_name = manifest.get('releaseName', '')
if not isinstance(revision, str) or not re.fullmatch(r'\d{4}\.\d{2}\.\d{2}\.\d{2}', revision):
    errors.append('waffle-build.json: invalid asset revision')
if not isinstance(release_name, str) or not release_name.strip():
    errors.append('waffle-build.json: missing release name')
for path in ('index.html', 'directory.html', 'reminders.html', 'audit.html'):
    require(path, f'rev={revision}')
require('waffle-bootstrap.js', f"ASSET_REVISION = '{revision}'")
worker = Path('service-worker.js').read_text(encoding='utf-8')
if not re.search(r"const WAFFLE_SW_VERSION = '[^']+-" + re.escape(str(revision)) + r"';", worker):
    errors.append('service-worker.js: version must end with the current asset revision')
release = json.loads(Path('waffle-release.json').read_text(encoding='utf-8'))
if release.get('currentRelease') != revision or release.get('currentReleaseName') != release_name:
    errors.append('waffle-release.json: current revision and name must match build metadata')
require('waffle-release.json', 'Stay Operation Identity')

# V11.2.01 is the final count-consistency guard. Current and Future share the
# same DOM grid, so any legacy cards.length write must be replaced/reconciled
# with independently scoped Current/Future counts after all future-card layers.
require('waffle-v11.2.01.js', 'CARE STAY COUNT CONSISTENCY')
require('waffle-v11.2.01.js', "card?.dataset?.v1082StayKind === 'future'")
require('waffle-v11.2.01.js', 'if (start) return start > todayKey();')
require('waffle-v11.2.01.js', "writeCounter('v1082CurrentStayCount', current)")
require('waffle-v11.2.01.js', "writeCounter('v1082FutureStayCount', future)")
require('waffle-v11.2.01.js', 'v1082UpdateCurrentCount = replacement')
require('waffle-v11.2.01.js', 'new MutationObserver')
require('waffle-v11.2.01.js', '#directory-grid, #v1082CurrentStayCount, #v1082FutureStayCount')
forbid('waffle-v11.2.01.js', 'WAFFLE_V11195_FUTURE_STAYS?.classifyAndCount?.()')
if bootstrap.find('"waffle-v11.2.01.js"') < bootstrap.find('"waffle-v11.1.99.js"'):
    errors.append('waffle-bootstrap.js: Care count consistency guard must load after Future Stays data bridge')

# Confirmed-stay deletion is booking-scoped. It must remove the exact confirmed
# boarding row, audit it, invalidate Calendar/Care and retain master profile data.
require('apps-script/V11198ConfirmedStayDelete.js', 'deleteConfirmedStayV11198_')
require('apps-script/V11198ConfirmedStayDelete.js', 'safeLegacyStayRowV11225_')
require('apps-script/V11198ConfirmedStayDelete.js', 'assertStayRowActionCompatibleV11225_')
require('apps-script/V11198ConfirmedStayDelete.js', 'sheet.deleteRow(row)')
require('apps-script/V11198ConfirmedStayDelete.js', 'Confirmed Stay Deleted')
require('apps-script/V11198ConfirmedStayDelete.js', 'masterProfileRetained: true')
require('apps-script/V11198ConfirmedStayDelete.js', 'processSheetAction_ = function(data)')
require('apps-script/V11198ConfirmedStayDelete.js', 'delete_confirmed_stay')

if errors:
    raise SystemExit('\n'.join(errors))

print('Care Future Stays contract passed.')
