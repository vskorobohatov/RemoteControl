import path from "node:path";
import { readAppVersion } from "./appVersion.js";
import { createServer } from "./api/server.js";
import { ConfigError, loadConfig, type AppConfig } from "./config.js";
import { openDatabase } from "./db/connection.js";
import { runMigrations } from "./db/migrations.js";
import { EventBus } from "./lib/bus.js";
import { HostControl } from "./host/power.js";
import { GpuSampler } from "./metrics/gpu.js";
import { MetricsSampler } from "./metrics/sampler.js";
import { MetricsStore } from "./metrics/store.js";
import { collectSystemInfo } from "./systeminfo.js";
import { ServiceManager } from "./services/manager.js";
import { FieldSecretStore } from "./services/keystore.js";
import { FieldValueStore } from "./services/valuestore.js";
import { ServiceStopStore } from "./services/stopstore.js";
import { ServiceRegistry } from "./services/registry.js";
import { SessionStore } from "./users/sessions.js";
import { UserRepository } from "./users/repository.js";
import { UserService } from "./users/service.js";
import { UpdateService } from "./update/service.js";

const rootDir = path.resolve(process.env.RC_ROOT_DIR ?? process.cwd());
const startedAt = Date.now();

function replaceIds(target: Set<string>, ids: readonly string[]): void {
  target.clear();
  for (const id of ids) {
    target.add(id);
  }
}

async function main(): Promise<void> {
  let config: AppConfig = loadConfig(rootDir);
  const db = openDatabase(config.storage.databasePath);
  const migrations = runMigrations(db);
  const bus = new EventBus();
  const store = new MetricsStore(config.metrics.retentionMinutes * 60_000);
  const sampler = new MetricsSampler(config.metrics, store, bus);
  /* Secrets live in the database, so the store opens only after its table exists. */
  const serviceSecrets = new FieldSecretStore(db);
  const serviceValues = new FieldValueStore(db);
  const serviceStops = new ServiceStopStore(db);
  /* The id sets a definition write refreshes: existing = every id known, owned = ids the
     builder wrote itself. Both start from the config that was just loaded. */
  const existingServiceIds = new Set(config.services.map((service) => service.id));
  const ownedServiceIds = new Set(config.ownedServiceIds);
  const services = new ServiceManager(config, bus, serviceSecrets, serviceValues, serviceStops, ownedServiceIds);
  const registry = new ServiceRegistry(config.servicesFile, existingServiceIds, ownedServiceIds);
  const updates = new UpdateService(config, bus);
  const host = new HostControl();
  const sessions = new SessionStore(config.auth.sessionTtlMs, db);
  const users = new UserService(new UserRepository(db), sessions);
  const systemInfo = await collectSystemInfo(new GpuSampler(config.metrics.gpu), readAppVersion(rootDir), startedAt);

  /* A definition write re-reads the whole config: if boot would refuse it, this throws and
     the route reports the failure without having touched anything that is running. The id
     sets are shared with the registry, so a created service becomes editable right away. */
  const reloadConfig = (): void => {
    config = loadConfig(rootDir);
    replaceIds(existingServiceIds, config.services.map((service) => service.id));
    replaceIds(ownedServiceIds, config.ownedServiceIds);
    services.reload(config.services, ownedServiceIds);
  };

  const app = await createServer({
    config,
    bus,
    store,
    services,
    registry,
    updates,
    host,
    users,
    sessions,
    systemInfo,
    startedAt,
    ownedServiceIds,
    reloadConfig,
  });

  await services.adoptRunningUnits();
  const staleSecrets = services.pruneStoredSecrets();
  const staleValues = services.pruneStoredValues();
  const staleStops = services.pruneStoredStopTimes();
  sampler.start();

  const timers: NodeJS.Timeout[] = [];

  const statusTimer = setInterval(() => {
    void services.refreshAll().catch((error: unknown) => {
      app.log.warn({ err: error }, "service status refresh failed");
    });
  }, config.metrics.statusIntervalMs);
  timers.push(statusTimer);

  if (config.update.enabled && config.update.autoCheckMinutes > 0) {
    const checkTimer = setInterval(() => {
      void updates.check().catch((error: unknown) => {
        app.log.warn({ err: error }, "update check failed");
      });
    }, config.update.autoCheckMinutes * 60_000);
    checkTimer.unref();
    timers.push(checkTimer);
  }

  await app.listen({ host: config.server.host, port: config.server.port });
  if (migrations.length > 0) {
    app.log.info({ migrations: migrations.map((migration) => `${migration.id} ${migration.name}`) }, "database migrated");
  }
  const purged = users.purgeExpiredSessions();
  if (purged > 0) {
    app.log.info({ sessions: purged }, "expired sessions removed");
  }
  if (staleSecrets > 0) {
    app.log.info({ secrets: staleSecrets }, "stored service secrets of services no longer in the file removed");
  }
  if (staleValues > 0) {
    app.log.info({ values: staleValues }, "stored service field values of services no longer in the file removed");
  }
  if (staleStops > 0) {
    app.log.info({ stops: staleStops }, "stored service stop times of services no longer in the file removed");
  }
  app.log.info(
    { host: config.server.host, port: config.server.port, services: config.services.length, users: users.list().length },
    "RemoteControl server listening",
  );
  if (users.needsBootstrap()) {
    app.log.info({ database: config.storage.databasePath }, "no accounts yet - open the dashboard to create the first admin");
  }

  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) {
      return;
    }
    closing = true;
    app.log.info({ signal }, "shutting down");
    for (const timer of timers) {
      clearInterval(timer);
    }
    sampler.stop();
    void app
      .close()
      .catch((error: unknown) => app.log.error({ err: error }, "shutdown failed"))
      .finally(() => {
        try {
          db.close();
        } catch (error: unknown) {
          app.log.error({ err: error }, "database close failed");
        }
        process.exit(0);
      });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  const message = error instanceof ConfigError ? `config error: ${error.message}` : String(error);
  console.error(message);
  process.exit(1);
});
