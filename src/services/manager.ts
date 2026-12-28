import type { ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { AppConfig } from "../config.js";
import type { ServiceConfig } from "./types.js";
import { EventBus } from "../lib/bus.js";
import { runCommand } from "../lib/run.js";
import { checkHealth } from "./health.js";
import { InvalidFieldValueError, UnknownServiceError } from "./errors.js";
import { resolveFieldInputs, resolveSecretEnv, sanitizeStoredValues } from "./fields.js";
import { FieldSecretStore } from "./keystore.js";
import { FieldValueStore } from "./valuestore.js";
import { ServiceStopStore } from "./stopstore.js";
import { serviceAccessLink } from "../lib/publicurl.js";
import { SystemdSupervisor } from "./systemd.js";
import type { ServiceExit } from "./systemd.js";
import type { ServiceState, StoredFieldSecret, FieldSpec } from "../types.js";

export interface ManagedService {
  config: ServiceConfig;
  state: ServiceState;
  supervisor: ChildProcess | null;
  startedByUs: boolean;
  exited: boolean;
  stopRequested: boolean;
  readyConfirmed: boolean;
  startRequestedAt: number | null;
  busy: boolean;
}

function publicFields(serviceConfig: ServiceConfig): FieldSpec[] {
  return serviceConfig.fields.map((field) => ({
    key: field.key,
    kind: field.kind,
    label: field.label,
    default: field.default,
    options: field.options.map((option) => ({ value: option.value, label: option.label })),
    env: field.env,
  }));
}

function createManaged(config: AppConfig, serviceConfig: ServiceConfig, editable: boolean): ManagedService {
  return {
    config: serviceConfig,
    state: {
      id: serviceConfig.id,
      name: serviceConfig.name,
      description: serviceConfig.description,
      status: "stopped",
      unit: serviceConfig.unit,
      managedBy: null,
      pid: null,
      startedAt: null,
      stoppedAt: null,
      uptimeSeconds: null,
      lastExitCode: null,
      lastError: null,
      health: null,
      logPath: path.join(config.logDir, `${serviceConfig.id}.log`),
      link: serviceAccessLink(config.server.publicUrl, serviceConfig.id),
      fields: publicFields(serviceConfig),
      values: {},
      rememberedFields: [],
      editable,
    },
    supervisor: null,
    startedByUs: false,
    exited: false,
    stopRequested: false,
    readyConfirmed: false,
    startRequestedAt: null,
    busy: false,
  };
}

export class ServiceManager {
  private readonly services = new Map<string, ManagedService>();
  readonly supervisor = new SystemdSupervisor();

  constructor(
    private readonly config: AppConfig,
    private readonly bus: EventBus,
    private readonly secrets: FieldSecretStore,
    /** The non-secret field values of each service's last start, kept across server restarts. */
    private readonly values: FieldValueStore,
    /** When each service's last run ended, kept across server restarts for the "last used" order. */
    private readonly stops: ServiceStopStore,
    /** Ids defined in the include directory the builder owns; every other service is read-only here. */
    private readonly ownedIds: ReadonlySet<string> = new Set(),
  ) {
    mkdirSync(this.config.logDir, { recursive: true });
    for (const serviceConfig of this.config.services) {
      const managed = createManaged(this.config, serviceConfig, this.ownedIds.has(serviceConfig.id));
      /* A secret this service started with before this server came up is still its secret. */
      managed.state.rememberedFields = this.rememberedKeys(managed);
      /* So is its last choice of preset and other non-secret options, once still acceptable. */
      managed.state.values = sanitizeStoredValues(
        serviceConfig.fields,
        this.values.valuesFor(serviceConfig.id),
      );
      /* And so is the moment its last run ended - the "last used" order outlives the stop. */
      managed.state.stoppedAt = this.stops.stoppedAtFor(serviceConfig.id);
      this.services.set(serviceConfig.id, managed);
    }
  }

  /**
   * Adopts a freshly loaded set of definitions. Only stopped services may change: a running
   * service's config is left exactly as it was, because its process already runs the old one.
   */
  reload(services: ServiceConfig[], ownedIds: ReadonlySet<string> = this.ownedIds): void {
    for (const serviceConfig of services) {
      const existing = this.services.get(serviceConfig.id);
      if (existing === undefined) {
        const managed = createManaged(this.config, serviceConfig, ownedIds.has(serviceConfig.id));
        managed.state.rememberedFields = this.rememberedKeys(managed);
        managed.state.values = sanitizeStoredValues(
          serviceConfig.fields,
          this.values.valuesFor(serviceConfig.id),
        );
        managed.state.stoppedAt = this.stops.stoppedAtFor(serviceConfig.id);
        this.services.set(serviceConfig.id, managed);
        this.publish(managed);
        continue;
      }
      if (existing.state.status !== "stopped" || existing.busy) {
        continue;
      }
      /* Same id: the stored secrets and last values survive, everything else follows the file. */
      existing.config = serviceConfig;
      existing.state.name = serviceConfig.name;
      existing.state.description = serviceConfig.description;
      existing.state.unit = serviceConfig.unit;
      existing.state.fields = publicFields(serviceConfig);
      existing.state.editable = ownedIds.has(serviceConfig.id);
      existing.state.rememberedFields = this.rememberedKeys(existing);
      /* New fields may have dropped an old choice: reread the stored values through the new field set. */
      existing.state.values = sanitizeStoredValues(
        serviceConfig.fields,
        this.values.valuesFor(serviceConfig.id),
      );
      this.publish(existing);
    }

    for (const [id, service] of [...this.services]) {
      if (!services.some((serviceConfig) => serviceConfig.id === id) && service.state.status === "stopped" && !service.busy) {
        this.services.delete(id);
        this.values.clear(id);
        this.stops.clear(id);
      }
    }
  }

  /** Forgets stored secrets of services that the services file no longer names. */
  pruneStoredSecrets(): number {
    return this.secrets.pruneUnknown([...this.services.keys()]);
  }

  /** Forgets stored field values of services that the services file no longer names. */
  pruneStoredValues(): number {
    return this.values.pruneUnknown([...this.services.keys()]);
  }

  /** Forgets stop times of services that the services file no longer names. */
  pruneStoredStopTimes(): number {
    return this.stops.pruneUnknown([...this.services.keys()]);
  }

  /** The remembered secrets, for the one route the dashboard reads them back from. */
  storedSecrets(): StoredFieldSecret[] {
    return this.secrets.list();
  }

  list(): ServiceState[] {
    return [...this.services.values()].map((service) => ({ ...service.state }));
  }

  get(id: string): ServiceState | null {
    const service = this.services.get(id);
    return service ? { ...service.state } : null;
  }

  protected(serviceId: string): ManagedService | undefined {
    return this.services.get(serviceId);
  }

  publish(service: ManagedService): void {
    service.state.uptimeSeconds =
      service.state.startedAt === null
        ? null
        : Math.max(0, Math.round((Date.now() - service.state.startedAt) / 1000));
    this.bus.publish("service", { ...service.state });
  }

  /**
   * Ends the run that startedAt describes with a stop time the dashboard can order by. A spawn
   * that never became active leaves no startedAt behind and records nothing.
   */
  private recordStop(service: ManagedService, at: number): void {
    if (service.state.startedAt === null) {
      return;
    }
    service.state.stoppedAt = at;
    this.stops.mark(service.config.id, at);
  }

  /** Adopt services already running, e.g. started by hand or before a server restart. */
  async adoptRunningUnits(): Promise<void> {
    for (const service of this.services.values()) {
      const properties = await this.supervisor.unitProperties(service.config.unit);
      if (properties.activeState !== "active") {
        continue;
      }
      service.startedByUs = false;
      service.readyConfirmed = false;
      service.state.status = service.config.health ? "starting" : "running";
      service.state.managedBy = "external";
      service.state.startedAt = properties.startedAtMs;
      service.state.lastError = null;
      this.publish(service);
    }
  }


  async start(id: string, requested: Record<string, string> = {}): Promise<{ service: ServiceState; message: string }> {
    const service = this.services.get(id);
    if (!service) {
      throw new UnknownServiceError(id);
    }
    if (service.busy) {
      return { service: { ...service.state }, message: "operation already in progress" };
    }

    if (await this.supervisor.isActive(service.config.unit)) {
      await this.refresh(id);
      return { service: { ...service.state }, message: "already running" };
    }

    /* Resolved before anything changes: an unknown choice is a refusal, not a service
       that half started and then reports a failure. */
    const previous = sanitizeStoredValues(service.config.fields, this.values.valuesFor(id));
    const resolved = resolveFieldInputs(id, service.config.start, service.config.fields, requested, previous);

    const secrets: Record<string, string> = {};
    for (const field of service.config.fields) {
      if (field.kind !== "secret") {
        continue;
      }
      const value = requested[field.key] ?? this.secrets.get(id, field.key)?.value ?? null;
      if (value !== null) {
        secrets[field.key] = value;
      }
    }
    const secretEnv = resolveSecretEnv(service.config.fields, secrets);

    service.busy = true;
    service.state.status = "starting";
    service.state.values = resolved.values;
    service.state.rememberedFields = Object.keys(secrets);
    service.state.lastError = null;
    service.state.lastExitCode = null;
    service.readyConfirmed = false;
    service.startRequestedAt = Date.now();
    service.exited = false;
    service.stopRequested = false;
    this.publish(service);

    try {
      const result = await this.supervisor.startUnit({
        unit: service.config.unit,
        command: service.config.start.command,
        args: resolved.args,
        cwd: service.config.start.cwd,
        env: service.config.start.env,
        secretEnv,
        logPath: service.state.logPath,
        killSignal: service.config.stop.signal,
        timeoutStopSec: service.config.stop.graceSeconds,
        onExit: (exit) => this.handleSupervisorExit(service, exit),
      });

      service.busy = false;
      if (!result.ok) {
        service.state.status = "failed";
        service.state.lastError = result.error;
        service.state.startedAt = null;
        service.state.managedBy = null;
        service.state.health = null;
        /* Nothing spawned, so the database still holds exactly the old secrets: show those. */
        service.state.rememberedFields = this.rememberedKeys(service);
        this.publish(service);
        return { service: { ...service.state }, message: `start failed: ${result.error}` };
      }

      service.startedByUs = true;
      service.state.managedBy = "rc";
      if (!service.exited) {
        service.supervisor = result.supervisor;
      }
      this.values.remember(id, resolved.values);
      /* Secrets only earn storage once a start actually spawned something: the values live in
         the database so the next start after a server restart finds them. */
      for (const field of service.config.fields) {
        const value = secrets[field.key];
        if (field.kind === "secret" && field.env !== null && value !== undefined) {
          this.secrets.set(id, field.key, field.env, value);
        }
      }
      await this.refresh(id);
      return { service: { ...service.state }, message: "start requested" };
    } catch (error) {
      service.busy = false;
      service.state.status = "failed";
      service.state.lastError = String(error);
      service.state.rememberedFields = this.rememberedKeys(service);
      this.publish(service);
      return { service: { ...service.state }, message: `start failed: ${String(error)}` };
    }
  }

  /** Stores the chosen values of the non-secret fields for the next start, without starting. */
  public setOptions(id: string, requested: Record<string, string>): { service: ServiceState; message: string } {
    const service = this.services.get(id);
    if (!service) {
      throw new UnknownServiceError(id);
    }
    /* resolveFieldInputs refuses unknown keys and out-of-range values exactly like a start does,
       but nothing spawns here - only its resolved values are kept. */
    const resolved = resolveFieldInputs(id, service.config.start, service.config.fields, requested, {});
    this.values.remember(id, resolved.values);
    service.state.values = resolved.values;
    this.publish(service);
    return { service: { ...service.state }, message: "options saved" };
  }

  /**
   * Writes (or forgets) one declared secret without starting anything. The running process, if
   * any, keeps the environment it was spawned with; the new value is what the next start reads.
   */
  public setSecret(id: string, fieldKey: string, value: string): { service: ServiceState; message: string } {
    const service = this.services.get(id);
    if (!service) {
      throw new UnknownServiceError(id);
    }
    const field = service.config.fields.find((entry) => entry.key === fieldKey);
    if (field === undefined || field.kind !== "secret" || field.env === null) {
      throw new InvalidFieldValueError(id, fieldKey);
    }

    let message: string;
    if (value.length === 0) {
      message = this.secrets.forget(id, fieldKey) ? "secret cleared" : "no secret stored";
    } else {
      this.secrets.set(id, fieldKey, field.env, value);
      message = "secret saved";
    }

    service.state.rememberedFields = this.rememberedKeys(service);
    this.publish(service);
    return { service: { ...service.state }, message };
  }

  /** The secret fields of one service whose value the database holds. */
  private rememberedKeys(service: ManagedService): string[] {
    return service.config.fields
      .filter((field) => field.kind === "secret" && this.secrets.get(service.config.id, field.key) !== null)
      .map((field) => field.key);
  }

  /** Called from the systemd-run exit event, which is attached before the spawn is awaited. */
  private handleSupervisorExit(service: ManagedService, exit: ServiceExit): void {
    /* While startedAt still tells us the run happened, its end becomes the stop time. */
    this.recordStop(service, Date.now());
    service.exited = true;
    service.supervisor = null;
    const exitCode = exit.signal === null ? (exit.code ?? -1) : null;
    service.state.lastExitCode = exitCode;
    service.state.pid = null;
    service.state.startedAt = null;
    service.state.uptimeSeconds = null;
    service.state.managedBy = null;
    service.state.health = null;
    service.readyConfirmed = false;
    service.startRequestedAt = null;

    if (service.stopRequested) {
      /* A stop we asked for: the command's own status says nothing about a failure.
         A process interrupted by its stop signal often exits non-zero (SIGINT gives 130),
         which would otherwise be reported as a crash of a service we just shut down. */
      service.state.status = "stopped";
      service.state.lastError = null;
    } else if (exitCode !== null && exitCode !== 0) {
      service.state.status = "failed";
      service.state.lastError = `process exited with code ${exitCode}`;
    } else {
      service.state.status = "stopped";
      service.state.lastError = null;
    }
    this.publish(service);
  }


  async stop(id: string): Promise<{ service: ServiceState; message: string }> {
    const service = this.services.get(id);
    if (!service) {
      throw new UnknownServiceError(id);
    }
    if (service.busy) {
      return { service: { ...service.state }, message: "operation already in progress" };
    }

    if (!(await this.supervisor.isActive(service.config.unit))) {
      const externalStop = service.config.externalStop;
      if (externalStop !== undefined) {
        const result = await runCommand(externalStop.command, externalStop.args, 15_000).catch(
          (error: unknown) => ({ code: -1, stdout: "", stderr: String(error) }),
        );
        if (result.code !== 0) {
          service.state.lastError = `external stop command failed: ${result.stderr.trim() || `exit code ${result.code}`}`;
          this.publish(service);
          return { service: { ...service.state }, message: service.state.lastError };
        }
      }
      this.recordStop(service, Date.now());
      service.state.status = "stopped";
      service.state.pid = null;
      service.state.startedAt = null;
      service.state.uptimeSeconds = null;
      service.state.managedBy = null;
      service.state.health = null;
      this.publish(service);
      return { service: { ...service.state }, message: "already stopped" };
    }

    service.busy = true;
    service.state.status = "stopping";
    service.stopRequested = true;
    this.publish(service);

    const result = await this.supervisor.stopUnit(service.config.unit, service.config.stop.graceSeconds);
    service.busy = false;

    if (!result.ok) {
      service.state.lastError = result.error;
      this.publish(service);
      return { service: { ...service.state }, message: `stop failed: ${result.error}` };
    }

    await this.refresh(id);
    return { service: { ...service.state }, message: "stop requested" };
  }

  /** Re-reads unit state and service health; safe to call on a timer. */
  async refresh(id: string): Promise<void> {
    const service = this.services.get(id);
    if (!service || service.busy) {
      return;
    }

    const properties = await this.supervisor.unitProperties(service.config.unit);
    if (properties.activeState !== "active") {
      if (service.startedByUs && !service.exited) {
        return;
      }
      if (service.state.status !== "stopped" && service.state.status !== "failed") {
        this.recordStop(service, Date.now());
        service.state.status = "stopped";
        service.state.pid = null;
        service.state.startedAt = null;
        service.state.uptimeSeconds = null;
        service.state.managedBy = null;
        service.state.health = null;
        service.readyConfirmed = false;
        this.publish(service);
      }
      return;
    }

    if (service.startedByUs && service.exited) {
      /* The supervisor already reported an exit; that outcome wins over a stale unit snapshot. */
      return;
    }

    if (service.state.startedAt === null) {
      service.state.startedAt = properties.startedAtMs;
    }
    service.state.pid = await this.supervisor.unitPid(service.config.unit);

    const healthConfig = service.config.health;
    if (healthConfig === undefined) {
      service.state.status = "running";
      this.publish(service);
      return;
    }

    const health = await checkHealth(healthConfig);
    service.state.health = health;
    if (health.ok) {
      service.readyConfirmed = true;
      service.state.status = "ready";
    } else {
      const startTimedOut =
        service.startRequestedAt !== null &&
        Date.now() - service.startRequestedAt > healthConfig.readyTimeoutSeconds * 1000;
      service.state.status = service.readyConfirmed || startTimedOut ? "degraded" : "starting";
    }
    this.publish(service);
  }

  async refreshAll(): Promise<void> {
    for (const id of this.services.keys()) {
      await this.refresh(id);
    }
  }
}
