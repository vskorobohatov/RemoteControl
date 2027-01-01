import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import { createServer } from "../src/api/server.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrations.js";
import { EventBus } from "../src/lib/bus.js";
import { FieldSecretStore } from "../src/services/keystore.js";
import { FieldValueStore } from "../src/services/valuestore.js";
import { ServiceStopStore } from "../src/services/stopstore.js";
import { ServiceManager } from "../src/services/manager.js";
import { ServiceRegistry } from "../src/services/registry.js";
import { SessionStore } from "../src/users/sessions.js";
import { UserRepository } from "../src/users/repository.js";
import { UserService } from "../src/users/service.js";
import type { HostControl } from "../src/host/power.js";
import type { MetricsStore } from "../src/metrics/store.js";
import type { UpdateService } from "../src/update/service.js";
import type { LoginResponse, SystemInfo } from "../src/types.js";

const HOUR_MS = 3_600_000;
const PASSWORD = "long enough password";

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

const stubStore = { latest: () => null, count: () => 0, history: () => [] } as unknown as MetricsStore;
const stubUpdates = {
  status: () => ({}),
  check: async () => ({}),
  reset: () => ({ phase: "unknown", canApply: false }),
  apply: async () => ({ ok: true, message: "", status: {}, httpStatus: 202 }),
  readLog: async () => ({ id: "update", logPath: "", lines: [], truncated: false }),
} as unknown as UpdateService;
const stubHost = {
  status: async () => ({ canShutdown: false, canRestart: false, detail: "stub" }),
  shutdown: async () => ({ ok: false, httpStatus: 409, message: "stub" }),
  restart: async () => ({ ok: false, httpStatus: 409, message: "stub" }),
} as unknown as HostControl;

const MAIN_SERVICES = `services:
  - id: legacy-one
    name: Legacy One
    start:
      command: /opt/legacy/start.sh
`;

interface BuilderFixture {
  app: FastifyInstance;
  root: string;
  services: ServiceManager;
  admin: string;
  cleanup: () => Promise<void>;
}

async function builderFixture(): Promise<BuilderFixture> {
  const root = mkdtempSync(path.join(tmpdir(), "rc-builder-"));
  mkdirSync(path.join(root, "config", "services.d"), { recursive: true });
  writeFileSync(path.join(root, "config", "config.yaml"), "server:\n  host: 127.0.0.1\n  port: 8790\n");
  writeFileSync(path.join(root, "config", "services.yaml"), MAIN_SERVICES);

  const config: AppConfig = loadConfig(root);
  const db = openDatabase(path.join(root, "remotecontrol.db"));
  runMigrations(db);
  const bus = new EventBus();
  const secrets = new FieldSecretStore(db);
  const values = new FieldValueStore(db);
  const stops = new ServiceStopStore(db);
  const existingIds = new Set(config.services.map((service) => service.id));
  const ownedIds = new Set(config.ownedServiceIds);
  const services = new ServiceManager(config, bus, secrets, values, stops, ownedIds);
  const registry = new ServiceRegistry(config.servicesFile, existingIds, ownedIds);

  const sessions = new SessionStore(HOUR_MS, db);
  const users = new UserService(new UserRepository(db), sessions);

  const app = await createServer({
    config,
    bus,
    store: stubStore,
    services,
    registry,
    updates: stubUpdates,
    host: stubHost,
    users,
    sessions,
    systemInfo: SYSTEM_INFO,
    startedAt: Date.now(),
    ownedServiceIds: ownedIds,
    reloadConfig: () => {
      const fresh = loadConfig(root);
      replaceIds(existingIds, fresh.services.map((service) => service.id));
      replaceIds(ownedIds, fresh.ownedServiceIds);
      services.reload(fresh.services, ownedIds);
    },
  });

  const bootstrapped = await request(app, "POST", "/api/auth/bootstrap", undefined, { login: "admin", password: PASSWORD });
  assert.equal(bootstrapped.statusCode, 201, bootstrapped.body);
  const admin = (bootstrapped.json() as LoginResponse).token;

  return {
    app,
    root,
    services,
    admin,
    cleanup: async () => {
      await app.close();
      db.close();
      rmSync(root, { recursive: true, force: true });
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

const DRAFT = {
  id: "new-service",
  name: "New Service",
  description: "made in the builder",
  start: { command: "/opt/new/start.sh", args: ["--serve"], env: {} },
};

function replaceIds(target: Set<string>, ids: readonly string[]): void {
  target.clear();
  for (const id of ids) {
    target.add(id);
  }
}

describe("service builder api", () => {
  it("validates a draft without writing anything", async () => {
    const f = await builderFixture();
    try {
      const ok = await request(f.app, "POST", "/api/services/draft", f.admin, DRAFT);
      assert.equal(ok.statusCode, 200, ok.body);
      assert.equal(ok.json().service.id, "new-service");
      assert.equal(existsSync(path.join(f.root, "config", "services.d", "new-service.yaml")), false);

      const bad = await request(f.app, "POST", "/api/services/draft", f.admin, { ...DRAFT, start: { command: "" } });
      assert.equal(bad.statusCode, 400);
    } finally {
      await f.cleanup();
    }
  });

  it("creates a service through PUT and lists it afterwards", async () => {
    const f = await builderFixture();
    try {
      const created = await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, DRAFT);
      assert.equal(created.statusCode, 200, created.body);

      const file = path.join(f.root, "config", "services.d", "new-service.yaml");
      assert.ok(existsSync(file));
      assert.match(readFileSync(file, "utf8"), /id: new-service/);

      const listed = await request(f.app, "GET", "/api/services", f.admin);
      const ids = (listed.json() as { services: { id: string; editable: boolean }[] }).services;
      assert.deepEqual(ids.map((entry) => [entry.id, entry.editable]), [
        ["legacy-one", false],
        ["new-service", true],
      ]);
    } finally {
      await f.cleanup();
    }
  });

  it("round-trips a definition through GET definition", async () => {
    const f = await builderFixture();
    try {
      await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, DRAFT);
      const fetched = await request(f.app, "GET", "/api/services/definition/new-service", f.admin);
      assert.equal(fetched.statusCode, 200, fetched.body);
      assert.equal(fetched.json().name, "New Service");

      const edited = { ...fetched.json(), name: "Renamed" };
      const saved = await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, edited);
      assert.equal(saved.statusCode, 200, saved.body);
      const again = await request(f.app, "GET", "/api/services/definition/new-service", f.admin);
      assert.equal(again.json().name, "Renamed");
    } finally {
      await f.cleanup();
    }
  });

  it("refuses editing a service defined in the hand-written services file", async () => {
    const f = await builderFixture();
    try {
      const refused = await request(f.app, "PUT", "/api/services/definition/legacy-one", f.admin, {
        ...DRAFT,
        id: "legacy-one",
      });
      assert.equal(refused.statusCode, 409);
      assert.match(refused.json().error, /already defined|only files under config\/services\.d/);
    } finally {
      await f.cleanup();
    }
  });

  it("refuses an edit while the service is running", async () => {
    const f = await builderFixture();
    try {
      await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, DRAFT);
      /* Pretend the service came up: state change without touching systemd. */
      const managed = f.services.protected("new-service");
      assert.ok(managed);
      managed.state.status = "running";

      const refused = await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, {
        ...DRAFT,
        name: "Should not stick",
      });
      assert.equal(refused.statusCode, 409);
      assert.match(refused.json().error, /stop new-service before editing it/);
      assert.ok(
        !readFileSync(path.join(f.root, "config", "services.d", "new-service.yaml"), "utf8").includes("Should not stick"),
      );
    } finally {
      await f.cleanup();
    }
  });

  it("refuses a draft that would break boot, leaving the file untouched", async () => {
    const f = await builderFixture();
    try {
      await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, DRAFT);
      const before = readFileSync(path.join(f.root, "config", "services.d", "new-service.yaml"), "utf8");
      /* The env ref expands at load time and fails there, not in the draft schema. */
      const refused = await request(f.app, "PUT", "/api/services/definition/other-service", f.admin, {
        ...DRAFT,
        id: "other-service",
        start: { command: "/opt/new/start.sh", args: [], env: {}, cwd: "${THIS_VAR_IS_NOT_SET}" },
      });
      assert.equal(refused.statusCode, 400);
      assert.match(refused.json().error, /THIS_VAR_IS_NOT_SET/);
      assert.equal(existsSync(path.join(f.root, "config", "services.d", "other-service.yaml")), false);
      assert.equal(readFileSync(path.join(f.root, "config", "services.d", "new-service.yaml"), "utf8"), before);
    } finally {
      await f.cleanup();
    }
  });

  it("keeps a stopped service's stored secrets across an edit", async () => {
    const f = await builderFixture();
    try {
      await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, DRAFT);
      /* Store a secret the way a start would, in the same database the app uses. */
      const storeDb = openDatabase(path.join(f.root, "remotecontrol.db"));
      new FieldSecretStore(storeDb).set("new-service", "api_key", "NEW_SERVICE_API_KEY", "s3cret");
      storeDb.close();

      const saved = await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, {
        ...DRAFT,
        fields: [{ key: "api_key", type: "secret", label: "API key", env: "NEW_SERVICE_API_KEY" }],
      });
      assert.equal(saved.statusCode, 200, saved.body);

      const keys = await request(f.app, "GET", "/api/keys", f.admin);
      const rows = (keys.json() as { keys: { serviceId: string; fieldKey: string; value: string }[] }).keys;
      assert.deepEqual(rows.filter((row) => row.serviceId === "new-service").map((row) => [row.fieldKey, row.value]), [
        ["api_key", "s3cret"],
      ]);
    } finally {
      await f.cleanup();
    }
  });

  it("refuses the builder routes for a guest", async () => {
    const f = await builderFixture();
    try {
      const created = await request(f.app, "POST", "/api/users", f.admin, { login: "viewer", password: PASSWORD, role: "guest" });
      assert.equal(created.statusCode, 201, created.body);
      const login = await request(f.app, "POST", "/api/auth/login", undefined, { login: "viewer", password: PASSWORD });
      const guest = (login.json() as LoginResponse).token;

      const draft = await request(f.app, "POST", "/api/services/draft", guest, DRAFT);
      assert.equal(draft.statusCode, 403);
      const write = await request(f.app, "PUT", "/api/services/definition/new-service", guest, DRAFT);
      assert.equal(write.statusCode, 403);
      const imported = await request(f.app, "POST", "/api/services/import", guest, { yaml: "id: guest-service\nname: Guest\nstart:\n  command: /opt/guest/start.sh\n" });
      assert.equal(imported.statusCode, 403);
    } finally {
      await f.cleanup();
    }
  });

  it("exports a stored definition as YAML and imports it back", async () => {
    const f = await builderFixture();
    try {
      await request(f.app, "PUT", "/api/services/definition/new-service", f.admin, DRAFT);

      const exported = await request(f.app, "GET", "/api/services/definition/new-service/export", f.admin);
      assert.equal(exported.statusCode, 200, exported.body);
      const yaml = (exported.json() as { yaml: string }).yaml;
      assert.match(yaml, /id: new-service/);
      assert.match(yaml, /command: \/opt\/new\/start\.sh/);

      /* The exported file shape - services: [ ... ] - imports back as-is. */
      const imported = await request(f.app, "POST", "/api/services/import", f.admin, { yaml });
      assert.equal(imported.statusCode, 200, imported.body);
      const service = imported.json().service;
      assert.equal(service.id, "new-service");
      assert.equal(service.name, "New Service");
      assert.equal(service.start.command, "/opt/new/start.sh");

      /* A bare single definition, without the services: wrapper, imports too. */
      const single = yaml.replace(/^services:\n/, "");
      const bare = await request(f.app, "POST", "/api/services/import", f.admin, { yaml: single });
      assert.equal(bare.statusCode, 200, bare.body);
      assert.equal(bare.json().service.id, "new-service");
    } finally {
      await f.cleanup();
    }
  });

  it("refuses exporting a service from the hand-written services file", async () => {
    const f = await builderFixture();
    try {
      const refused = await request(f.app, "GET", "/api/services/definition/legacy-one/export", f.admin);
      assert.equal(refused.statusCode, 409);
    } finally {
      await f.cleanup();
    }
  });

  it("refuses an import that is not one valid definition", async () => {
    const f = await builderFixture();
    try {
      const notYaml = await request(f.app, "POST", "/api/services/import", f.admin, { yaml: "id: [unclosed" });
      assert.equal(notYaml.statusCode, 400);

      const notAService = await request(f.app, "POST", "/api/services/import", f.admin, { yaml: "hello: world\n" });
      assert.equal(notAService.statusCode, 400);

      const several = await request(f.app, "POST", "/api/services/import", f.admin, {
        yaml: `services:
  - id: first-one
    name: First
    start:
      command: /opt/first/start.sh
  - id: second-one
    name: Second
    start:
      command: /opt/second/start.sh
`,
      });
      assert.equal(several.statusCode, 400);
      assert.match(several.json().error, /one at a time/);
    } finally {
      await f.cleanup();
    }
  });
});

