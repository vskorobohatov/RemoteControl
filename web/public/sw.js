const SHELL_CACHE = "rc-shell-v4";
const ASSET_CACHE = "rc-assets-v1";

const KEEP_CACHES = new Set([SHELL_CACHE, ASSET_CACHE]);

/**
 * The paths this app owns. Everything else on the origin belongs to a service that nginx proxies
 * under its own id (see config/services.yaml), and those apps must be left alone: they ship their
 * own HTML, assets and websockets, and none of them survive being answered with our shell.
 *
 * Kept in step with DASHBOARD_ROOTS in src/lib/offlinerules.ts by test/offline-shell.test.ts; this
 * file is plain JavaScript that vite copies verbatim, so it cannot import that module.
 */
const DASHBOARD_ROOTS = ["/", "/monitor", "/settings", "/users", "/services", "/assets", "/fonts", "/icons", "/api"];

/** True when `pathname` belongs to this app rather than to a proxied service. */
function isDashboardPath(pathname) {
  return DASHBOARD_ROOTS.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => !KEEP_CACHES.has(name)).map((name) => caches.delete(name)));
      /* The shell names its assets by hash, so a shell from another build cannot be paired with
         the assets still in the cache: dropping them forces a fresh set on the next online load. */
      const shell = await caches.match("/");
      if (shell !== undefined && !(await assetsMatchShell(shell))) {
        await caches.delete(ASSET_CACHE);
      }
      return self.clients.claim();
    })(),
  );
});

/** True when every asset the cached shell asks for is present. */
async function assetsMatchShell(shell) {
  const cache = await caches.open(ASSET_CACHE);
  const html = await shell.text();
  const paths = [...html.matchAll(/(?:href|src)="(\/(?:assets|fonts|icons)\/[^"]+)"/g)].map((match) => match[1]);
  if (paths.length === 0) {
    return true;
  }
  const found = await Promise.all(paths.map((path) => cache.match(path)));
  return found.every((response) => response !== undefined);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }
  const url = new URL(request.url);
  /* Only ever touch our own origin: a proxied service may live behind another one, and cross-origin
     requests are none of our business. */
  if (url.origin !== self.location.origin) {
    return;
  }
  /* A path we do not own belongs to a service nginx proxies under its id. Serving it our shell would
     hand that app our HTML, whose absolute /assets/... references then 404 under the service's prefix
     and leave a blank page - so let the browser talk to the service directly instead. */
  if (!isDashboardPath(url.pathname)) {
    return;
  }
  /* No /api/* response is ever read from or written to a cache, online or offline: an
     unreachable host must show empty states, never data from whenever it last answered. */
  if (url.pathname.startsWith("/api/")) {
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(networkFirstShell(request));
    return;
  }
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
    return;
  }
  if (request.destination === "style" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(staleWhileRevalidate(request, SHELL_CACHE));
    return;
  }
  if (url.pathname.startsWith("/fonts/")) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
  }
});

async function networkFirstShell(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    /* Cache only the dashboard's own document. A navigation to a path we do not own can no longer
       reach here (the fetch handler returns early), but keying the write on the request URL keeps the
       shell cache honest even if that guard ever changes. */
    if (isOwnHtml(response) && new URL(response.url).pathname === "/") {
      cache.put("/", response.clone());
      return response;
    }
    /* A tunnel in front of a stopped host answers with its own error page (Cloudflare
       `1033`) at a status that is not ours. That is not the app, so fall through to the
       cached shell instead of showing the proxy's HTML inside an installed app. */
    const unreachable = await cache.match("/");
    if (unreachable !== undefined) {
      return unreachable;
    }
    return response;
  } catch {
    const cached = await cache.match("/");
    if (cached !== undefined) {
      return cached;
    }
    return offlineStub();
  }
}

/** Only our own HTML may overwrite the cached shell; a proxy error page must never poison it. */
function isOwnHtml(response) {
  if (new URL(response.url).origin !== self.location.origin) {
    return false;
  }
  if (response.status < 200 || response.status >= 300) {
    return false;
  }
  const type = response.headers.get("content-type") ?? "";
  return type.includes("text/html");
}

/** Shown when the host is unreachable and no shell was ever cached - before any bundle exists. */
function offlineStub() {
  return new Response(
    `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta name="theme-color" content="#090b0a">
<title>RemoteControl</title>
<style>
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#090b0a; color:#e6e8e6;
         font:15px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
  main { max-width:34rem; padding:2rem 1.5rem; border:1px solid #232a26; border-left:3px solid #d8695f;
         border-radius:10px; background:#0e1210; }
  h1 { margin:0 0 .75rem; font-size:.95rem; letter-spacing:.12em; text-transform:uppercase; color:#d8695f; }
  p { margin:0 0 1.25rem; color:#a7ada8; }
  a { display:inline-block; padding:.5rem .9rem; border:1px solid #2c352f; border-radius:6px;
      color:#e6e8e6; text-decoration:none; background:#141a17; }
</style>
<main>
  <h1>host unreachable</h1>
  <p>The machine behind this address is off, and this app has not been opened while it was on yet.
     Turn the host on and reload to install the dashboard.</p>
  <a href="/" rel="noopener">reload</a>
</main>`,
    { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached !== undefined) {
    return cached;
  }
  const response = await fetch(request);
  if (response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const refresh = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => undefined);
  const cached = await cache.match(request);
  if (cached !== undefined) {
    return cached;
  }
  const fresh = await refresh;
  if (fresh !== undefined) {
    return fresh;
  }
  return new Response("", { status: 504 });
}
