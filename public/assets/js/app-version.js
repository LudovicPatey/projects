// Whether the site was deployed again since this tab loaded it. A tab keeps running the code it loaded, so after a deployment it
// would mix old pages with a new server until reloaded. No dependency: tests run it.

/**
 * A check to call now and then: it remembers the first version it reads, and answers true once the server names another. A failed
 * request or an empty answer changes nothing (offline, or the server busy), and does not count as the first version.
 */
export function versionWatch(fetchVersion) {
  let first = null;
  return async () => {
    let v = null;
    try { v = await fetchVersion(); } catch { return false; }
    if (!v) return false;
    if (first === null) { first = v; return false; }
    return v !== first;
  };
}

export const fetchAppVersion = async () => {
  const res = await fetch('api/app-version', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
  return res.ok ? (await res.json()).version : null;
};

/** How often an open tab asks, and the soonest it asks again when it comes back to the front. */
export const VERSION_POLL_MS = 5 * 60 * 1000;
