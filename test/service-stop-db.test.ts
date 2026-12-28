import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { openDatabase, type Db } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrations.js";
import { EventBus } from "../src/lib/bus.js";
import { FieldSecretStore } from "../src/services/keystore.js";
import { FieldValueStore } from "../src/services/valuestore.js";
import { ServiceStopStore } from "../src/services/stopstore.js";
import { ServiceManager } from "../src/services/manager.js";
import type { AppConfig } from "../src/config.js";
import type { ServiceConfig } from "../src/services/types.js";

function tempDatabase(): { db: Db; file: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-stops-db-"));
  const file = path.join(dir, "remotecontrol.db");
  const db = openDatabase(file);
  runMigrations(db);
  return {
    db,
    file,
    cleanup: () => {
      try {
        db.close();
      } catch {
        /* already closed by the test itself */
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const managerConfig = (root: string, services: ServiceConfig[]): AppConfig => ({
  rootDir: root,
  logDir: path.join(root, "logs"),
  server: { host: "127.0.0.1", port: 8790, publicUrl: null },
  auth: { apiToken: "", sessionTtlMs: 168 * 3_600_000 },
  storage: { dataDir: path.join(root, "data"), databasePath: path.join(root, "remotecontrol.db") },
  metrics: {} as AppConfig["metrics"],
  update: {} as AppConfig["update"],
  services,
  servicesFile: path.join(root, "config", "services.yaml"),
  ownedServiceIds: [],
});

const serviceConfig: ServiceConfig = {
  id: "my-service",
  name: "My Service",
  description: "",
  unit: "rc-my-service.scope",
  start: { command: "/bin/true", args: [], env: {} },
  stop: { signal: "SIGTERM", graceSeconds: 10 },
  fields: [],
};

describe("ServiceStopStore", () => {
  it("finds the stop time again in a reopened database", () => {
    const temp = tempDatabase();
    try {
      new ServiceStopStore(temp.db).mark("my-service", 1_000);
      /* A restarted server orders the stopped service by a stop it observed before going down. */
      const reopened = new ServiceStopStore(openDatabase(temp.file));
      assert.equal(reopened.stoppedAtFor("my-service"), 1_000);
      assert.equal(reopened.stoppedAtFor("never-run"), null);
    } finally {
      temp.cleanup();
    }
  });

  it("never moves a stop time backwards", () => {
    const temp = tempDatabase();
    try {
      const store = new ServiceStopStore(temp.db);
      store.mark("my-service", 2_000);
      store.mark("my-service", 1_000);
      assert.equal(store.stoppedAtFor("my-service"), 2_000);
    } finally {
      temp.cleanup();
    }
  });

  it("forgets only the stop times of services the file no longer names", () => {
    const temp = tempDatabase();
    try {
      const store = new ServiceStopStore(temp.db);
      store.mark("my-service", 1_000);
      store.mark("removed-service", 1_000);
      assert.equal(store.pruneUnknown(["my-service"]), 1);
      assert.equal(store.stoppedAtFor("removed-service"), null);
      assert.equal(store.stoppedAtFor("my-service"), 1_000);
    } finally {
      temp.cleanup();
    }
  });
});

describe("ServiceManager stop times", () => {
  it("hands a reopened manager the stop time recorded before the restart", () => {
    const temp = tempDatabase();
    try {
      new ServiceStopStore(temp.db).mark("my-service", 5_000);
      const reopenedDb = openDatabase(temp.file);
      const services = new ServiceManager(
        managerConfig(path.dirname(temp.file), [serviceConfig]),
        new EventBus(),
        new FieldSecretStore(reopenedDb),
        new FieldValueStore(reopenedDb),
        new ServiceStopStore(reopenedDb),
      );
      /* The stopped service still knows when it last ran - that is what "last used" orders by. */
      assert.equal(services.get("my-service")?.stoppedAt, 5_000);
    } finally {
      temp.cleanup();
    }
  });

  it("clears stop times when the service leaves the config", () => {
    const temp = tempDatabase();
    try {
      const store = new ServiceStopStore(temp.db);
      store.mark("my-service", 5_000);
      const services = new ServiceManager(
        managerConfig(path.dirname(temp.file), [serviceConfig]),
        new EventBus(),
        new FieldSecretStore(temp.db),
        new FieldValueStore(temp.db),
        store,
      );
      services.reload([]);
      assert.equal(store.stoppedAtFor("my-service"), null);
    } finally {
      temp.cleanup();
    }
  });
});