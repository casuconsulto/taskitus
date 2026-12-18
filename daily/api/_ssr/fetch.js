'use strict';
/**
 * fetch.js — data fetching for ssr routes, with a timeout and honest
 * errors. a route that cannot get its data should say so on the page
 * (502 + endpoint links), never render fake or stale-invented entries.
 * the timeout exists because a hung upstream would otherwise hang the
 * page render with it; 4s is generous for our own apis.
 */

/** error thrown when an upstream fetch fails for any reason. */
class FetchError extends Error {
  /**
   * @param {string} url - the url that failed.
   * @param {string} reason - short human-readable cause.
   * @param {number} [status] - upstream http status, when there was one.
   */
  constructor(url, reason, status) {
    super(`fetch ${url} failed: ${reason}`);
    this.name = 'FetchError';
    this.url = url;
    this.reason = reason;
    this.status = status || null;
  }
}

/**
 * fetch a url and parse it as json.
 *
 * @param {string} url
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs=4000] - abort after this long.
 * @param {Function} [opts.fetchImpl] - injectable for tests; defaults
 *   to the global fetch (node 18+ / vercel functions have it).
 * @returns {Promise<*>} parsed json.
 * @throws {FetchError} on network error, timeout, non-2xx, or bad json.
 */
async function fetchJson(url, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || 4000;
  const fetchImpl = o.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new FetchError(url, 'no fetch implementation available');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
  } catch (err) {
    const reason = err && err.name === 'AbortError'
      ? `timed out after ${timeoutMs}ms`
      : String((err && err.message) || err);
    throw new FetchError(url, reason);
  } finally {
    clearTimeout(timer);
  }
  if (!res || !res.ok) {
    throw new FetchError(url, `upstream answered ${res ? res.status : 'nothing'}`, res && res.status);
  }
  try {
    return await res.json();
  } catch (err) {
    throw new FetchError(url, 'upstream did not return json');
  }
}

module.exports = { fetchJson, FetchError };
