import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SERVICE_PATH_PREFIX, serviceAccessLink } from "../src/lib/publicurl.js";

describe("serviceAccessLink", () => {
  it("puts the service id under the shared apps prefix of the public url", () => {
    assert.equal(
      serviceAccessLink("https://dashboard.example.com", "my-service"),
      "https://dashboard.example.com/apps/my-service",
    );
  });

  it("keeps the port of a LAN address", () => {
    assert.equal(
      serviceAccessLink("http://192.168.1.20:8080", "llama"),
      "http://192.168.1.20:8080/apps/llama",
    );
  });

  it("drops a trailing slash and any dashboard path from the public url", () => {
    assert.equal(
      serviceAccessLink("https://dashboard.example.com/", "my-service"),
      "https://dashboard.example.com/apps/my-service",
    );
    assert.equal(
      serviceAccessLink("https://dashboard.example.com/dashboard", "my-service"),
      "https://dashboard.example.com/apps/my-service",
    );
  });

  it("ignores surrounding whitespace", () => {
    assert.equal(
      serviceAccessLink("  https://example.com  ", "my-service"),
      "https://example.com/apps/my-service",
    );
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

  it("never lets a service id shadow a dashboard route", () => {
    /* The prefix is the whole point: a service called `monitor` must not be reachable at /monitor,
       which is a page of this app. */
    assert.equal(serviceAccessLink("https://example.com", "monitor"), "https://example.com/apps/monitor");
    assert.notEqual(serviceAccessLink("https://example.com", "monitor"), "https://example.com/monitor");
  });

  it("keeps the prefix in one place so the proxy template can be checked against it", () => {
    /* nginx routes `location /apps/<id>/`; if this constant changes, that file has to change too. */
    assert.equal(SERVICE_PATH_PREFIX, "apps");
  });
});
