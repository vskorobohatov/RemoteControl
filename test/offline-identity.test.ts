import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseOfflineIdentity, serializeOfflineIdentity } from "../src/lib/offlineidentity.js";

describe("the identity an installed app keeps for an outage", () => {
  it("round-trips the login and role of the last sign-in", () => {
    const saved = serializeOfflineIdentity({ login: "admin", role: "admin", savedAt: 1_700_000_000_000 });
    assert.deepEqual(parseOfflineIdentity(saved), { login: "admin", role: "admin", savedAt: 1_700_000_000_000 });
  });

  it("keeps every role the server can hand out", () => {
    for (const role of ["admin", "manager", "guest"] as const) {
      assert.equal(parseOfflineIdentity(serializeOfflineIdentity({ login: "someone", role, savedAt: 1 }))?.role, role);
    }
  });

  it("refuses an absent or non-json value", () => {
    assert.equal(parseOfflineIdentity(null), null);
    assert.equal(parseOfflineIdentity(""), null);
    assert.equal(parseOfflineIdentity("not json"), null);
    assert.equal(parseOfflineIdentity("null"), null);
    assert.equal(parseOfflineIdentity("[1,2]"), null);
  });

  it("refuses an entry without a login or with a role the server never issues", () => {
    const entry = (overrides: Record<string, unknown>): string =>
      JSON.stringify({ login: "admin", role: "admin", savedAt: 1, ...overrides });
    assert.equal(parseOfflineIdentity(entry({ login: "" })), null);
    assert.equal(parseOfflineIdentity(entry({ login: undefined })), null);
    assert.equal(parseOfflineIdentity(entry({ role: "root" })), null);
    assert.equal(parseOfflineIdentity(entry({ role: undefined })), null);
  });

  it("holds no credential - only what to show while the host answers nothing", () => {
    const parsed = parseOfflineIdentity(serializeOfflineIdentity({ login: "admin", role: "admin", savedAt: 5 }));
    assert.ok(parsed !== null);
    assert.deepEqual(Object.keys(parsed).sort(), ["login", "role", "savedAt"]);
  });

  it("treats a missing or unusable timestamp as unknown rather than rejecting the identity", () => {
    assert.equal(parseOfflineIdentity(JSON.stringify({ login: "admin", role: "admin" }))?.savedAt, 0);
    assert.equal(parseOfflineIdentity(JSON.stringify({ login: "admin", role: "admin", savedAt: "yesterday" }))?.savedAt, 0);
  });
});
