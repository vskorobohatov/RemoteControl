import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { serviceAccessLink } from "../src/lib/publicurl.js";

describe("serviceAccessLink", () => {
  it("appends the service id to the origin of the public url", () => {
    assert.equal(
      serviceAccessLink("https://dashboard.example.com", "my-service"),
      "https://dashboard.example.com/my-service",
    );
  });

  it("keeps the port of a LAN address", () => {
    assert.equal(serviceAccessLink("http://192.168.1.20:8080", "llama"), "http://192.168.1.20:8080/llama");
  });

  it("drops a trailing slash and any dashboard path from the public url", () => {
    assert.equal(serviceAccessLink("https://dashboard.example.com/", "my-service"), "https://dashboard.example.com/my-service");
    assert.equal(
      serviceAccessLink("https://dashboard.example.com/dashboard", "my-service"),
      "https://dashboard.example.com/my-service",
    );
  });

  it("ignores surrounding whitespace", () => {
    assert.equal(serviceAccessLink("  https://example.com  ", "my-service"), "https://example.com/my-service");
  });

  it("returns null when no public url is configured", () => {
    assert.equal(serviceAccessLink(null, "my-service"), null);
    assert.equal(serviceAccessLink("", "my-service"), null);
    assert.equal(serviceAccessLink("   ", "my-service"), null);
  });

  it("returns null for values that are not a usable http origin", () => {
    assert.equal(serviceAccessLink("not a url", "my-service"), null);
    assert.equal(serviceAccessLink("dashboard.example.com", "my-service"), null);
    assert.equal(serviceAccessLink("file:///srv/remotecontrol", "my-service"), null);
  });
});
