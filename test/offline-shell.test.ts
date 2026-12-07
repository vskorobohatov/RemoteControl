import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { isOwnHtml, shouldCacheShell, shouldServeCachedShell, type ResponseFacts } from "../src/lib/offlinerules.js";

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
    assert.match(source, /SHELL_CACHE = "rc-shell-v3"/);
  });
});
