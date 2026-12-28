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
import { UnexpectedFieldValueError } from "../src/services/errors.js";
import type { AppConfig } from "../src/config.js";
import type { ServiceConfig } from "../src/services/types.js";

interface TempDatabase {
  db: Db;
  file: string;
  reopen: () => Db;
  cleanup: () => void;
}

function tempDatabase(): TempDatabase {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-secrets-db-"));
  const file = path.join(dir, "remotecontrol.db");
  const db = openDatabase(file);
  return {
    db,
    file,
    reopen: () => openDatabase(file),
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

function prepared(): TempDatabase & { secrets: FieldSecretStore; values: FieldValueStore; stops: ServiceStopStore } {
  const temp = tempDatabase();
  runMigrations(temp.db);
  return { ...temp, secrets: new FieldSecretStore(temp.db), values: new FieldValueStore(temp.db), stops: new ServiceStopStore(temp.db) };
}

describe("FieldSecretStore", () => {
  it("holds nothing before a start hands over a secret", () => {
    const temp = prepared();
    try {
      assert.equal(temp.secrets.get("my-service", "api_key"), null);
    } finally {
      temp.cleanup();
    }
  });

  it("keeps the secret together with the environment it was read from", () => {
    const temp = prepared();
    try {
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "typed-key", 1_000);
      const stored = temp.secrets.get("my-service", "api_key");
      assert.ok(stored !== null);
      assert.deepEqual(stored, {
        serviceId: "my-service",
        fieldKey: "api_key",
        envName: "MY_SERVICE_API_KEY",
        value: "typed-key",
        updatedAt: 1_000,
      });
    } finally {
      temp.cleanup();
    }
  });

  it("finds the secret again in a reopened database", () => {
    const temp = prepared();
    try {
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "typed-key", 1_000);
      /* A restarted server gets a fresh handle on the same file: the secret it stored
         for the service must still be there, that is the whole point of the table. */
      const reopened = new FieldSecretStore(temp.reopen());
      assert.deepEqual(reopened.get("my-service", "api_key"), {
        serviceId: "my-service",
        fieldKey: "api_key",
        envName: "MY_SERVICE_API_KEY",
        value: "typed-key",
        updatedAt: 1_000,
      });
    } finally {
      temp.cleanup();
    }
  });

  it("replaces a stored secret instead of adding a second row", () => {
    const temp = prepared();
    try {
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "first", 1_000);
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "second", 2_000);
      const stored = temp.secrets.get("my-service", "api_key");
      assert.equal(stored?.value, "second");
      assert.equal(stored?.updatedAt, 2_000);
    } finally {
      temp.cleanup();
    }
  });

  it("keeps one row per secret field of the same service", () => {
    const temp = prepared();
    try {
      temp.secrets.set("my-service", "api_key", "PRIMARY_KEY", "first-key", 1_000);
      temp.secrets.set("my-service", "webhook_token", "WEBHOOK_TOKEN", "second-secret", 1_000);
      assert.equal(temp.secrets.get("my-service", "api_key")?.value, "first-key");
      assert.equal(temp.secrets.get("my-service", "webhook_token")?.envName, "WEBHOOK_TOKEN");
    } finally {
      temp.cleanup();
    }
  });

  it("forgets only the secrets of services the file no longer names", () => {
    const temp = prepared();
    try {
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "kept", 1_000);
      temp.secrets.set("removed-service", "api_key", "OTHER_KEY_ENV", "orphan", 1_000);
      assert.equal(temp.secrets.pruneUnknown(["my-service"]), 1);
      assert.equal(temp.secrets.get("removed-service", "api_key"), null);
      assert.equal(temp.secrets.get("my-service", "api_key")?.value, "kept");
    } finally {
      temp.cleanup();
    }
  });

  it("forgets one field secret and leaves the rest of the service alone", () => {
    const temp = prepared();
    try {
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "first-key", 1_000);
      temp.secrets.set("my-service", "webhook_token", "WEBHOOK_TOKEN", "other-secret", 1_000);
      assert.equal(temp.secrets.forget("my-service", "api_key"), true);
      assert.equal(temp.secrets.forget("my-service", "api_key"), false);
      assert.equal(temp.secrets.get("my-service", "api_key"), null);
      assert.equal(temp.secrets.get("my-service", "webhook_token")?.value, "other-secret");
    } finally {
      temp.cleanup();
    }
  });

  it("clears every secret of a service when asked to", () => {
    const temp = prepared();
    try {
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "kept", 1_000);
      temp.secrets.set("my-service", "webhook_token", "WEBHOOK_TOKEN", "other", 1_000);
      assert.equal(temp.secrets.clear("my-service"), true);
      assert.equal(temp.secrets.clear("my-service"), false);
      assert.deepEqual(temp.secrets.list(), []);
    } finally {
      temp.cleanup();
    }
  });

  it("lists every stored secret, one row per service and field", () => {
    const temp = prepared();
    try {
      assert.deepEqual(temp.secrets.list(), []);
      temp.secrets.set("my-service", "api_key", "MY_SERVICE_API_KEY", "kept", 1_000);
      temp.secrets.set("second-service", "api_key", "OTHER_KEY_ENV", "other", 2_000);
      assert.deepEqual(
        temp.secrets
          .list()
          .map((row) => `${row.serviceId} ${row.fieldKey} ${row.envName} ${row.value} ${row.updatedAt}`)
          .sort(),
        ["my-service api_key MY_SERVICE_API_KEY kept 1000", "second-service api_key OTHER_KEY_ENV other 2000"],
      );
      assert.equal(temp.secrets.pruneUnknown(["my-service"]), 1);
      assert.deepEqual(temp.secrets.list().map((row) => row.serviceId), ["my-service"]);
    } finally {
      temp.cleanup();
    }
  });

  it("carries an existing single api key into the secret of field api_key", () => {
    /* Migration 3 renames the concept: the row a pre-field services server wrote must
       still be readable, or every operator would have to paste their key again. */
    const temp = tempDatabase();
    try {
      runMigrations(temp.db);
      temp.db.exec("DROP TABLE service_field_secrets;");
      temp.db.exec("DROP TABLE service_field_values;");
      temp.db.exec("DROP TABLE service_stop_times;");
      temp.db.exec(`
        CREATE TABLE service_keys (
          service_id  TEXT  PRIMARY KEY,
          env_name    TEXT  NOT NULL,
          api_key     TEXT  NOT NULL,
          updated_at  INTEGER NOT NULL
        );
        INSERT INTO service_keys VALUES ('my-service', 'MY_SERVICE_API_KEY', 'legacy-key', 1_000);
      `);
      /* Pretend migrations 3 to 5 never ran, so runMigrations applies them again. */
      temp.db.exec("DELETE FROM schema_migrations WHERE id >= 3;");
      runMigrations(temp.db);
      assert.deepEqual(new FieldSecretStore(temp.db).get("my-service", "api_key"), {
        serviceId: "my-service",
        fieldKey: "api_key",
        envName: "MY_SERVICE_API_KEY",
        value: "legacy-key",
        updatedAt: 1_000,
      });
    } finally {
      temp.cleanup();
    }
  });
});

const managerConfig = (root: string, databasePath: string, services: ServiceConfig[]): AppConfig => ({
  rootDir: root,
  logDir: path.join(root, "logs"),
  server: { host: "127.0.0.1", port: 8790, publicUrl: null },
  auth: { apiToken: "", sessionTtlMs: 168 * 3_600_000 },
  storage: { dataDir: path.join(root, "data"), databasePath },
  metrics: {} as AppConfig["metrics"],
  update: {} as AppConfig["update"],
  services,
  servicesFile: path.join(root, "config", "services.yaml"),
  ownedServiceIds: [],
});

const selectField = {
  key: "model",
  kind: "select" as const,
  label: "Model",
  default: "qwen-iq3",
  options: [
    { value: "qwen-iq3", label: "Qwen IQ3", args: ["--quant", "IQ3"] },
    { value: "coder-iq1", label: "Coder IQ1", args: ["--quant", "IQ1_M"] },
  ],
  env: null,
  args: [],
  trueArgs: [],
};

const secretField = {
  key: "api_key",
  kind: "secret" as const,
  label: "API key",
  default: null,
  options: [],
  env: "MY_SERVICE_API_KEY",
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
  fields: [selectField, secretField],
};

describe("ServiceManager.setOptions", () => {
  it("keeps the chosen values of the declared fields without starting anything", () => {
    const temp = prepared();
    try {
      const services = new ServiceManager(managerConfig(path.dirname(temp.file), temp.file, [serviceConfig]), new EventBus(), temp.secrets, temp.values, temp.stops);
      const result = services.setOptions("my-service", { model: "coder-iq1" });
      assert.equal(result.message, "options saved");
      assert.deepEqual(result.service.values, { model: "coder-iq1" });
      assert.deepEqual(services.get("my-service")?.values, { model: "coder-iq1" });
      /* Nothing spawned: the status never moved and no secret was written. */
      assert.equal(services.get("my-service")?.status, "stopped");
      assert.equal(temp.secrets.get("my-service", "api_key"), null);
    } finally {
      temp.cleanup();
    }
  });

  it("refuses a value for a field the service does not declare", () => {
    const temp = prepared();
    try {
      const services = new ServiceManager(managerConfig(path.dirname(temp.file), temp.file, [serviceConfig]), new EventBus(), temp.secrets, temp.values, temp.stops);
      assert.throws(() => services.setOptions("my-service", { nope: "x" }), UnexpectedFieldValueError);
      assert.deepEqual(services.get("my-service")?.values, {});
    } finally {
      temp.cleanup();
    }
  });
});
