import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { isDashboardPath, isOwnHtml, shouldCacheShell, shouldServeCachedShell, DASHBOARD_ROOTS, type ResponseFacts } from "../src/lib/offlinerules.js";

/* The service worker lives in web/public and vite copies it verbatim, so it cannot import this
   module. These tests pin the rule set here and assert sw.js still contains each decision, which is
   what keeps the two from drifting apart. */
const SW_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "public", "sw.js");

const own = (status: number, contentType: string | null): ResponseFacts => ({
  status,
  contentType,
  sameOrigin: true,
});

describe("the shell decision the service worker makes", () => {
  it("recognises our own dashboard document", () => {
    assert.equal(isOwnHtml(own(200, "text/html; charset=utf-8")), true);
  });

  it("rejects a Cloudflare tunnel error page for a stopped origin", () => {
    /* Error 1033 arrives as a response that did not fail at the transport level, which is why a
       network-first shell has to judge the response rather than catch an exception. */
    assert.equal(isOwnHtml({ status: 530, contentType: "text/html; charset=utf-8", sameOrigin: false }), false);
  });

  it("rejects our own error statuses so they cannot be read as the app", () => {
    assert.equal(isOwnHtml(own(404, "text/html")), false);
    assert.equal(isOwnHtml(own(500, "text/html")), false);
  });

  it("rejects anything that is not an html document", () => {
    assert.equal(isOwnHtml(own(200, "application/json")), false);
    assert.equal(isOwnHtml(own(200, null)), false);
  });

  it("falls back to the cached shell exactly when the network did not bring our own html", () => {
    assert.equal(shouldServeCachedShell(own(200, "text/html")), false);
    assert.equal(shouldServeCachedShell(own(503, "text/html")), true);
    assert.equal(shouldServeCachedShell({ status: 530, contentType: "text/html", sameOrigin: false }), true);
  });

  it("lets only our own html overwrite the cached shell", () => {
    assert.equal(shouldCacheShell(own(200, "text/html")), true);
    assert.equal(shouldCacheShell({ status: 200, contentType: "text/html", sameOrigin: false }), false);
  });
});

describe("sw.js stays in step with these rules", () => {
  const source = readFileSync(SW_FILE, "utf8");

  it("judges the response instead of relying on fetch rejecting", () => {
    assert.match(source, /isOwnHtml\(response\)/);
    assert.match(source, /content-type/i);
  });

  it("never caches an /api/ response, online or offline", () => {
    assert.match(source, /startsWith\("\/api\/"\)[\s\S]{0,80}return;/);
    assert.doesNotMatch(source, /cache\.put\([^)]*\/api\//);
  });

  it("keeps the shell cache named so an old build's entries are dropped", () => {
    assert.match(source, /SHELL_CACHE = "rc-shell-v4"/);
  });

  it("leaves a path it does not own to the service proxied behind it", () => {
    /* The bug this pins: the worker used to answer every navigation on the origin, so a service under
       its own prefix got our shell back, whose absolute /assets/... references then 404ed. */
    assert.match(source, /isDashboardPath\(url\.pathname\)[\s\S]{0,80}return;/);
  });

  it("caches the shell only for the dashboard's own document", () => {
    assert.match(source, /new URL\(response\.url\)\.pathname === "\/"/);
  });
});

describe("the path rule that decides which requests are ours", () => {
  it("claims the dashboard's own routes and their static roots", () => {
    for (const pathname of ["/", "/monitor", "/settings", "/users", "/services", "/services/comfyui", "/assets/index-abc.js", "/fonts/fonts.css", "/icons/icon.svg", "/api/services"]) {
      assert.equal(isDashboardPath(pathname), true, `${pathname} should be ours`);
    }
  });

  it("leaves every service prefix alone, including ones that do not exist yet", () => {
    for (const pathname of ["/comfyui/", "/comfyui/assets/index-D8i.js", "/comfyui/ws", "/strata-v2/", "/strata-v2/v1/models", "/strata/", "/some-future-service/"]) {
      assert.equal(isDashboardPath(pathname), false, `${pathname} belongs to a service`);
    }
  });

  it("matches sw.js on the same list of roots", () => {
    /* The worker cannot import this module, so the two lists are compared as text instead. */
    const source = readFileSync(SW_FILE, "utf8");
    const match = /const DASHBOARD_ROOTS = (\[[^\]]*\]);/.exec(source);
    assert.ok(match?.[1] !== undefined, "sw.js declares DASHBOARD_ROOTS");
    assert.deepEqual(JSON.parse(match[1]), DASHBOARD_ROOTS);
  });
});
