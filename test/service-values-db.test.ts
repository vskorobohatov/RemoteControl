import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { openDatabase, type Db } from "../src/db/connection.js";
import { runMigrations } from "../src/db/migrations.js";
import { EventBus } from "../src/lib/bus.js";
import { FieldSecretStore } from "../src/services/keystore.js";
import { ServiceManager } from "../src/services/manager.js";
import { FieldValueStore } from "../src/services/valuestore.js";
import { ServiceStopStore } from "../src/services/stopstore.js";
import type { AppConfig } from "../src/config.js";
import type { ServiceConfig } from "../src/services/types.js";

function tempDatabase(): { db: Db; file: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-values-db-"));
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

const modelField = {
  key: "model",
  kind: "select" as const,
  label: "Model",
  default: "iq3",
  options: [
    { value: "iq3", label: "IQ3_S", args: ["--profile", "iq3.json"] },
    { value: "qwen4", label: "QWEN4", args: ["--profile", "qwen4.json"] },
  ],
  env: null,
  args: [],
  trueArgs: [],
};

const serviceConfig: ServiceConfig = {
  id: "my-service",
  name: "My Service",
  description: "",
  unit: "rc-my-service.scope",
  start: { command: "/bin/true", args: [], env: {} },
  stop: { signal: "SIGTERM", graceSeconds: 10 },
  fields: [modelField],
};

describe("FieldValueStore", () => {
  it("finds the stored values again in a reopened database", () => {
    const temp = tempDatabase();
    try {
      new FieldValueStore(temp.db).remember("my-service", { model: "qwen4" }, 1_000);
      /* A restarted server reads the preset choice it stored for the service from disk. */
      const reopened = new FieldValueStore(openDatabase(temp.file));
      assert.deepEqual(reopened.valuesFor("my-service"), { model: "qwen4" });
    } finally {
      temp.cleanup();
    }
  });

  it("replaces the whole value set of a service on the next start", () => {
    const temp = tempDatabase();
    try {
      const store = new FieldValueStore(temp.db);
      store.remember("my-service", { model: "qwen4" }, 1_000);
      store.remember("my-service", { model: "iq3" }, 2_000);
      assert.deepEqual(store.valuesFor("my-service"), { model: "iq3" });
    } finally {
      temp.cleanup();
    }
  });

  it("forgets only the values of services the file no longer names", () => {
    const temp = tempDatabase();
    try {
      const store = new FieldValueStore(temp.db);
      store.remember("my-service", { model: "qwen4" }, 1_000);
      store.remember("removed-service", { model: "orphan" }, 1_000);
      assert.equal(store.pruneUnknown(["my-service"]), 1);
      assert.deepEqual(store.valuesFor("removed-service"), {});
      assert.deepEqual(store.valuesFor("my-service"), { model: "qwen4" });
    } finally {
      temp.cleanup();
    }
  });
});

describe("ServiceManager remembered values", () => {
  it("hands a reopened manager the preset chosen before the restart", () => {
    const temp = tempDatabase();
    try {
      const first = new ServiceManager(
        managerConfig(path.dirname(temp.file), [serviceConfig]),
        new EventBus(),
        new FieldSecretStore(temp.db),
        new FieldValueStore(temp.db),
        new ServiceStopStore(temp.db),
      );
      first.setOptions("my-service", { model: "qwen4" });

      const reopenedDb = openDatabase(temp.file);
      const second = new ServiceManager(
        managerConfig(path.dirname(temp.file), [serviceConfig]),
        new EventBus(),
        new FieldSecretStore(reopenedDb),
        new FieldValueStore(reopenedDb),
        new ServiceStopStore(reopenedDb),
      );
      /* The card shows the remembered preset; a plain start resolves its default against it. */
      assert.deepEqual(second.get("my-service")?.values, { model: "qwen4" });
    } finally {
      temp.cleanup();
    }
  });

  it("drops a stored choice the current config no longer offers", () => {
    const temp = tempDatabase();
    try {
      new FieldValueStore(temp.db).remember("my-service", { model: "gone" }, 1_000);
      const services = new ServiceManager(
        managerConfig(path.dirname(temp.file), [serviceConfig]),
        new EventBus(),
        new FieldSecretStore(temp.db),
        new FieldValueStore(temp.db),
        new ServiceStopStore(temp.db),
      );
      assert.deepEqual(services.get("my-service")?.values, {});
    } finally {
      temp.cleanup();
    }
  });

  it("clears stored values when the service leaves the config", () => {
    const temp = tempDatabase();
    try {
      const store = new FieldValueStore(temp.db);
      store.remember("my-service", { model: "qwen4" }, 1_000);
      const services = new ServiceManager(
        managerConfig(path.dirname(temp.file), [serviceConfig]),
        new EventBus(),
        new FieldSecretStore(temp.db),
        store,
        new ServiceStopStore(temp.db),
      );
      services.reload([]);
      assert.deepEqual(store.valuesFor("my-service"), {});
    } finally {
      temp.cleanup();
    }
  });
});