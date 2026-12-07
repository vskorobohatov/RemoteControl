/**
 * The service worker's decisions about a response, kept free of any browser global so
 * they can be unit tested. `web/public/sw.js` is plain JavaScript that vite copies from
 * `web/public`, so it cannot import this file; the two are kept in step by
 * `test/offline-shell.test.ts`, which reads sw.js and asserts these rules appear in it.
 */

/** What a fetch produced, reduced to what the shell decision needs. */
export interface ResponseFacts {
  status: number;
  /** The `content-type` header, lowercased, or null when absent. */
  contentType: string | null;
  /** True when the response came from the same origin the app is served from. */
  sameOrigin: boolean;
}

/**
 * A tunnel in front of a stopped host answers with its own error page (Cloudflare `1033`)
 * at a status that is not ours and HTML that is not ours. Serving that to an installed app
 * hides the cached shell, so anything that is not our own HTML document counts as unreachable.
 */
export function isOwnHtml(facts: ResponseFacts): boolean {
  if (!facts.sameOrigin) {
    return false;
  }
  if (facts.status < 200 || facts.status >= 300) {
    return false;
  }
  return facts.contentType !== null && facts.contentType.includes("text/html");
}

/** A page navigation may fall back to the cached shell whenever the network did not bring our own HTML. */
export function shouldServeCachedShell(facts: ResponseFacts): boolean {
  return !isOwnHtml(facts);
}

/** Only our own HTML may overwrite the cached shell; a proxy error page must never poison it. */
export function shouldCacheShell(facts: ResponseFacts): boolean {
  return isOwnHtml(facts);
}
