// Adapt the existing synthetic directory data to the scoped roster contract.
// The real request is still checked by the local read-only network policy.
const { resolveLocalBackendAction } = require('../../scripts/local-network-policy');

function resolveFixtureAction(request) {
  const resolved = resolveLocalBackendAction(request);
  if (resolved.action !== 'get_guest_roster_postgres' || !resolved.policy.allowed) return resolved;
  const payload = JSON.parse(new URL(request.url).searchParams.get('payload') || '{}');
  if (!['active', 'past'].includes(payload.roster)) return resolved;
  return { ...resolved, action: payload.roster === 'past' ? 'get_past_guest_directory' : 'get_guest_directory' };
}

async function fixtureRosterResponse(page, url, result) {
  const params = new URL(url).searchParams;
  const payload = JSON.parse(params.get('payload') || '{}');
  if (payload.action !== 'get_guest_roster_postgres' || result.result !== 'success') return result;
  const past = payload.roster === 'past';
  // The request clock matches the page's simulated date, including on reload.
  // Avoid evaluating in a page that may be closing when the response arrives.
  const capturedAt = Number(params.get('_ts')) || (page.isClosed() ? 0 : await page.evaluate(() => Date.now()).catch(error => {
    if (!page.isClosed()) throw error;
    return 0;
  }));
  return {
    ...result, source: 'postgres', verified: true, capturedAt,
    bookings: result.bookings || [], rosterOnly: past, laterArrivals: result.laterArrivals || []
  };
}

module.exports = { resolveFixtureAction, fixtureRosterResponse };
