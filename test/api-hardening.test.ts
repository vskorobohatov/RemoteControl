import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createServer } from "../src/api/server.js";
import { bearerOrTokenParam } from "../src/auth/middleware.js";
import { openDatabase } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrations.js";
import { EventBus } from "../src/lib/bus.js";
import { InvalidFieldValueError, UnknownServiceError, UnknownFieldChoiceError, UnexpectedFieldValueError } from "../src/services/errors.js";
import { UserRepository } from "../src/users/repository.js";
import { SessionStore } from "../src/users/sessions.js";
import { UserService } from "../src/users/service.js";
import type { AppConfig } from "../src/config.js";
import type { HostControl } from "../src/host/power.js";
import type { MetricsStore } from "../src/metrics/store.js";
import type { ServiceManager } from "../src/services/manager.js";
import type { ServiceRegistry } from "../src/services/registry.js";
import type { UpdateService } from "../src/update/service.js";
import type { LoginResponse, SystemInfo } from "../src/types.js";

/* The internals a failure may expose in the log but must never expose in a response. */
const INTERNAL_DETAIL = "sqlite disk I/O error at /var/lib/remotecontrol/remotecontrol.db";

const stubServices = {
  list: () => [],
  get: () => undefined,
  storedSecrets: () => [
    { serviceId: "my-service", fieldKey: "api_key", envName: "MY_SERVICE_API_KEY", value: "stored-key", updatedAt: 1_000 },
  ],
  start: (id: string, values: Record<string, string>) => {
    if (id === "pick") {
      throw new UnknownFieldChoiceError(id, "model", values.model ?? "default");
    }
    if (id === "plain" && Object.keys(values).length > 0) {
      throw new UnexpectedFieldValueError(id, Object.keys(values)[0] ?? "unknown");
    }
    throw new UnknownServiceError(id);
  },
  setSecret: (id: string, fieldKey: string, value: string) => {
    if (id === "plain") {
      throw new InvalidFieldValueError(id, fieldKey);
    }
    return { service: { id, name: id, rememberedFields: value.length === 0 ? [] : [fieldKey] }, message: "secret saved" };
  },
  setOptions: (id: string, values: Record<string, string>) => {
    if (id === "plain") {
      throw new UnexpectedFieldValueError(id, Object.keys(values)[0] ?? "unknown");
    }
    return { service: { id, name: id, values }, message: "options saved" };
  },
} as unknown as ServiceManager;

const stubStore = {
  latest: () => {
    throw new Error(INTERNAL_DETAIL);
  },
  count: () => 0,
  history: () => [],
} as unknown as MetricsStore;

const stubUpdates = {
  status: () => ({}),
  check: async () => ({}),
  reset: () => ({ phase: "unknown", canApply: false }),
  apply: async () => ({ ok: true, message: "", status: {}, httpStatus: 202 }),
  readLog: async () => ({ id: "update", logPath: "", lines: [], truncated: false }),
} as unknown as UpdateService;

/* Nothing in these suites may come near the machine's power state. */
const stubHost = {
  status: async () => ({ canShutdown: false, canRestart: false, detail: "stub host has no power" }),
  shutdown: async () => ({ ok: false, httpStatus: 409, message: "stub host cannot be powered off" }),
  restart: async () => ({ ok: false, httpStatus: 409, message: "stub host cannot be rebooted" }),
} as unknown as HostControl;

const HOUR_MS = 3_600_000;
const PASSWORD = "long enough password";
const PUBLIC_URL = "https://dashboard.example.test";
const BREAK_GLASS_TOKEN = "break-glass-token-for-tests";

const SYSTEM_INFO: SystemInfo = {
  hostname: "test-host",
  kernel: "6.9.0-test",
  arch: "x64-linux",
  appVersion: "0.0.1",
  startedAt: 1000,
  uptimeSeconds: 42,
  cpuModel: "Test CPU",
  logicalCores: 4,
  memoryTotalBytes: 1024,
  gpuModel: null,
  vramTotalBytes: null,
};

interface TestApp {
  app: FastifyInstance;
  cleanup: () => Promise<void>;
}

async function testApp(apiToken = ""): Promise<TestApp> {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-hardening-"));
  const databasePath = path.join(dir, "remotecontrol.db");
  const db = openDatabase(databasePath);
  runMigrations(db);
  const sessions = new SessionStore(HOUR_MS, db);
  const users = new UserService(new UserRepository(db), sessions);

  const config = {
    rootDir: dir,
    logDir: path.join(dir, "logs"),
    server: { host: "127.0.0.1", port: 8790, publicUrl: PUBLIC_URL },
    auth: { apiToken, sessionTtlMs: HOUR_MS },
    storage: { dataDir: dir, databasePath },
    metrics: {
      sampleIntervalMs: 1000,
      retentionMinutes: 1,
      statusIntervalMs: 1000,
      cpu: { hwmonLabel: "test" },
      gpu: {
        cardPath: "",
        expectPciDevice: null,
        rocmSmiFallback: false,
        rocmSmiIntervalMs: 10_000,
        nvidiaSmiFallback: false,
        nvidiaSmiIntervalMs: 10_000,
      },
    },
    update: {
      enabled: false,
      remote: "origin",
      releasePattern: "^release_(\\d+)$",
      allowDirty: false,
      runInstall: false,
      runBuild: false,
      restartUnit: null,
      fetchTimeoutMs: 1000,
      autoCheckMinutes: 0,
    },
    services: [],
    servicesFile: path.join(dir, "services.yaml"),
    ownedServiceIds: [],
  } as AppConfig;

  const app = await createServer({
    config,
    bus: new EventBus(),
    store: stubStore,
    services: stubServices,
    registry: {} as ServiceRegistry,
    ownedServiceIds: new Set<string>(),
    reloadConfig: () => undefined,
    updates: stubUpdates,
    host: stubHost,
    users,
    sessions,
    systemInfo: SYSTEM_INFO,
    startedAt: Date.now(),
  });

  return {
    app,
    cleanup: async () => {
      await app.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function request(app: FastifyInstance, method: string, url: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = token === undefined ? {} : { authorization: `Bearer ${token}` };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return app.inject({
    method: method as "GET",
    url,
    headers,
    payload: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function bootstrapAdmin(app: FastifyInstance): Promise<LoginResponse> {
  const response = await request(app, "POST", "/api/auth/bootstrap", undefined, {
    login: "admin",
    password: PASSWORD,
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json() as LoginResponse;
}

async function guestToken(app: FastifyInstance, adminToken: string): Promise<string> {
  const created = await request(app, "POST", "/api/users", adminToken, {
    login: "viewer",
    password: PASSWORD,
    role: "guest",
  });
  assert.equal(created.statusCode, 201, created.body);
  const login = await request(app, "POST", "/api/auth/login", undefined, {
    login: "viewer",
    password: PASSWORD,
  });
  assert.equal(login.statusCode, 200, login.body);
  return (login.json() as LoginResponse).token;
}

describe("security headers", () => {
  it("sets them on API responses and on the HTML fallback", async () => {
    const fixture = await testApp();
    try {
      const responses = [
        await request(fixture.app, "GET", "/api/health"),
        await request(fixture.app, "GET", "/dashboard"),
      ];

      for (const response of responses) {
        assert.equal(response.headers["x-content-type-options"], "nosniff");
        assert.equal(response.headers["x-frame-options"], "DENY");
        assert.equal(response.headers["referrer-policy"], "no-referrer");
      }

      const csp = responses[0]?.headers["content-security-policy"] ?? "";
      for (const directive of [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
      ]) {
        assert.ok(csp.includes(directive), `missing CSP directive: ${directive}`);
      }
      assert.ok(!csp.includes("fonts.g"), "CSP must not allow third-party font origins");
    } finally {
      await fixture.cleanup();
    }
  });

  it("keeps the health probe free of host details", async () => {
    const fixture = await testApp();
    try {
      const health = await request(fixture.app, "GET", "/api/health");
      assert.equal(health.statusCode, 200);
      assert.deepEqual(health.json(), { ok: true });
    } finally {
      await fixture.cleanup();
    }
  });
});

describe("token placement", () => {
  it("reads a query token only when the route is allowed to", () => {
    const queryOnly = { headers: {}, query: { token: "abc" } } as unknown as FastifyRequest;
    assert.equal(bearerOrTokenParam(queryOnly), null);
    assert.equal(bearerOrTokenParam(queryOnly, true), "abc");

    const header = { headers: { authorization: "Bearer abc" }, query: {} } as unknown as FastifyRequest;
    assert.equal(bearerOrTokenParam(header), "abc");
  });

  it("refuses a session carried in the query string on a normal API route", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);

      const viaQuery = await request(fixture.app, "GET", `/api/services?token=${admin.token}`);
      assert.equal(viaQuery.statusCode, 401);

      const viaHeader = await request(fixture.app, "GET", "/api/services", admin.token);
      assert.equal(viaHeader.statusCode, 200);

      const events = await request(fixture.app, "GET", "/api/events");
      assert.equal(events.statusCode, 401);
    } finally {
      await fixture.cleanup();
    }
  });

  it("still accepts the query token on the event stream, and answers it with the headers", async () => {
    const fixture = await testApp(BREAK_GLASS_TOKEN);
    try {
      const address = await fixture.app.listen({ port: 0, host: "127.0.0.1" });
      const controller = new AbortController();
      const stream = await fetch(`${address}/api/events?token=${BREAK_GLASS_TOKEN}`, {
        signal: controller.signal,
      });
      try {
        assert.equal(stream.status, 200);
        assert.equal(stream.headers.get("content-type"), "text/event-stream");
        assert.equal(stream.headers.get("x-content-type-options"), "nosniff");
        assert.equal(stream.headers.get("x-frame-options"), "DENY");
      } finally {
        await stream.body?.cancel().catch(() => undefined);
        controller.abort();
      }
    } finally {
      await fixture.cleanup();
    }
  });
});

describe("system report", () => {
  it("is limited to roles that may watch the machine, and without server internals", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);
      const guest = await guestToken(fixture.app, admin.token);

      const anonymous = await request(fixture.app, "GET", "/api/system");
      assert.equal(anonymous.statusCode, 401);

      const refused = await request(fixture.app, "GET", "/api/system", guest);
      assert.equal(refused.statusCode, 403);

      const allowed = await request(fixture.app, "GET", "/api/system", admin.token);
      assert.equal(allowed.statusCode, 200);
      const body = allowed.json() as SystemInfo & { server: Record<string, unknown> };
      assert.equal(body.hostname, "test-host");
      assert.deepEqual(body.server, { publicUrl: PUBLIC_URL });
      for (const hidden of ["host", "port", "configPath"]) {
        assert.ok(!(hidden in body.server), `server.${hidden} should not be exposed`);
      }
    } finally {
      await fixture.cleanup();
    }
  });
});

describe("stored api keys", () => {
  it("answers only the roles that may start a service", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);
      const guest = await guestToken(fixture.app, admin.token);

      const anonymous = await request(fixture.app, "GET", "/api/keys");
      assert.equal(anonymous.statusCode, 401);

      const refused = await request(fixture.app, "GET", "/api/keys", guest);
      assert.equal(refused.statusCode, 403);
      assert.ok(!refused.body.includes("stored-key"), "a refused role never hears the key");

      const allowed = await request(fixture.app, "GET", "/api/keys", admin.token);
      assert.equal(allowed.statusCode, 200);
      assert.deepEqual(
        allowed.json(),
        {
          keys: [
            {
              serviceId: "my-service",
              fieldKey: "api_key",
              envName: "MY_SERVICE_API_KEY",
              value: "stored-key",
              updatedAt: 1_000,
            },
          ],
        },
      );

      const cards = await request(fixture.app, "GET", "/api/services", guest);
      assert.equal(cards.statusCode, 200);
      assert.ok(!cards.body.includes("stored-key"), "the service state carries no key");
    } finally {
      await fixture.cleanup();
    }
  });

  it("refuses a secret write the caller may not make or cannot name", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);
      const guest = await guestToken(fixture.app, admin.token);

      assert.equal((await request(fixture.app, "PUT", "/api/services/my-service/secret")).statusCode, 401);
      assert.equal(
        (await request(fixture.app, "PUT", "/api/services/my-service/secret", guest, { fieldKey: "api_key", value: "x" })).statusCode,
        403,
      );

      const noField = await request(fixture.app, "PUT", "/api/services/my-service/secret", admin.token, { value: "x" });
      assert.equal(noField.statusCode, 400);

      const oddKey = await request(fixture.app, "PUT", "/api/services/my-service/secret", admin.token, {
        fieldKey: "Api Key",
        value: "x",
      });
      assert.equal(oddKey.statusCode, 400);

      const undeclared = await request(fixture.app, "PUT", "/api/services/plain/secret", admin.token, {
        fieldKey: "api_key",
        value: "x",
      });
      assert.equal(undeclared.statusCode, 400);

      const saved = await request(fixture.app, "PUT", "/api/services/my-service/secret", admin.token, {
        fieldKey: "api_key",
        value: "typed-key",
      });
      assert.equal(saved.statusCode, 200);
      assert.deepEqual(saved.json(), { message: "secret saved", service: { id: "my-service", name: "my-service", rememberedFields: ["api_key"] } });

      const cleared = await request(fixture.app, "PUT", "/api/services/my-service/secret", admin.token, {
        fieldKey: "api_key",
        value: "",
      });
      assert.equal(cleared.statusCode, 200);
      assert.deepEqual((cleared.json() as { service: { rememberedFields: string[] } }).service.rememberedFields, []);
    } finally {
      await fixture.cleanup();
    }
  });

  it("keeps changed start options without starting", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);
      const guest = await guestToken(fixture.app, admin.token);

      assert.equal((await request(fixture.app, "POST", "/api/services/my-service/options")).statusCode, 401);
      assert.equal(
        (await request(fixture.app, "POST", "/api/services/my-service/options", guest, { values: { model: "x" } })).statusCode,
        403,
      );

      const rejected = await request(fixture.app, "POST", "/api/services/plain/options", admin.token, {
        values: { nope: "x" },
      });
      assert.equal(rejected.statusCode, 400);

      const saved = await request(fixture.app, "POST", "/api/services/my-service/options", admin.token, {
        values: { model: "coder-iq1" },
      });
      assert.equal(saved.statusCode, 200);
      assert.deepEqual((saved.json() as { service: { values: Record<string, string> } }).service.values, { model: "coder-iq1" });
    } finally {
      await fixture.cleanup();
    }
  });
});

describe("error responses", () => {
  it("answers a server-side failure with a request id instead of the internals", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);
      const failed = await request(fixture.app, "GET", "/api/metrics/latest", admin.token);

      assert.equal(failed.statusCode, 500);
      const body = failed.json() as { error: string; requestId: string };
      assert.equal(body.error, "request failed");
      assert.match(body.requestId, /^[0-9a-f-]{36}$/);
      assert.ok(!failed.body.includes("sqlite"), "the storage error must not reach the client");
      assert.ok(!failed.body.includes("/var/lib"), "paths must not reach the client");
    } finally {
      await fixture.cleanup();
    }
  });

  it("maps an unknown service to a plain 404", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);
      const started = await request(fixture.app, "POST", "/api/services/nope/start", admin.token);
      assert.equal(started.statusCode, 404);
      assert.deepEqual(started.json(), { error: "unknown service" });
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a start body whose values are not strings", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);

      const notAString = await request(fixture.app, "POST", "/api/services/nope/start", admin.token, { values: { model: 42 } });
      assert.equal(notAString.statusCode, 400);
      assert.ok(!notAString.body.includes("sqlite"), "the rejection must stay readable");

      const emptyKey = await request(fixture.app, "POST", "/api/services/nope/start", admin.token, { values: { "": "x" } });
      assert.equal(emptyKey.statusCode, 400);

      const tooLong = await request(
        fixture.app,
        "POST",
        "/api/services/nope/start",
        admin.token,
        { values: { model: "m".repeat(4097) } },
      );
      assert.equal(tooLong.statusCode, 400);
    } finally {
      await fixture.cleanup();
    }
  });

  it("maps an unknown field choice to a plain 400", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);
      const started = await request(fixture.app, "POST", "/api/services/pick/start", admin.token, { values: { model: "turbo" } });
      assert.equal(started.statusCode, 400);
      assert.deepEqual(started.json(), { error: 'unknown choice "turbo" for pick.model' });
    } finally {
      await fixture.cleanup();
    }
  });

  it("refuses a value for a field that the service does not declare", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);

      const refused = await request(
        fixture.app,
        "POST",
        "/api/services/plain/start",
        admin.token,
        { values: { api_key: "a-value-the-service-never-asked-for" } },
      );
      assert.equal(refused.statusCode, 400);
      assert.deepEqual(refused.json(), { error: 'service plain declares no field "api_key"' });
      assert.ok(
        !refused.body.includes("a-value-the-service-never-asked-for"),
        "a rejected value is never echoed back",
      );

      const tooLong = await request(
        fixture.app,
        "POST",
        "/api/services/plain/start",
        admin.token,
        { values: { api_key: "k".repeat(4097) } },
      );
      assert.equal(tooLong.statusCode, 400);
    } finally {
      await fixture.cleanup();
    }
  });

  it("keeps validation and account errors readable", async () => {
    const fixture = await testApp();
    try {
      const admin = await bootstrapAdmin(fixture.app);

      const invalid = await request(fixture.app, "POST", "/api/users", admin.token, {
        login: "Admin One",
        password: PASSWORD,
        role: "guest",
      });
      assert.equal(invalid.statusCode, 400);
      assert.deepEqual(invalid.json(), {
        error: "login must be 2-32 lowercase letters, digits, dots, dashes or underscores",
      });

      const duplicate = await request(fixture.app, "POST", "/api/users", admin.token, {
        login: "admin",
        password: PASSWORD,
        role: "guest",
      });
      assert.equal(duplicate.statusCode, 409);
      assert.deepEqual(duplicate.json(), { error: "login 'admin' is already taken" });
    } finally {
      await fixture.cleanup();
    }
  });
});
