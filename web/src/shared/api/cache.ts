const CACHE_PREFIX = "remotecontrol.cache.";

/* Page content is no longer cached, but builds before that decision left copies in
   localStorage; this drops them once at startup so stale views cannot linger. */
export function clearDataCache(): void {
  for (const key of Object.keys(window.localStorage)) {
    if (key.startsWith(CACHE_PREFIX)) {
      window.localStorage.removeItem(key);
    }
  }
}
