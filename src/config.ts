import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { loadDotEnv } from "./lib/env.js";
import { DATABASE_FILE_NAME } from "./db/connection.js";
import type { ServiceConfig, ServiceField } from "./services/types.js";

export interface ServerConfig {
  host: string;
  port: number;
  publicUrl: string | null;
}

export interface GpuConfig {
  cardPath: string;
  expectPciDevice: string | null;
  rocmSmiFallback: boolean;
  rocmSmiIntervalMs: number;
  nvidiaSmiFallback: boolean;
  nvidiaSmiIntervalMs: number;
}

export interface MetricsConfig {
  sampleIntervalMs: number;
  retentionMinutes: number;
  statusIntervalMs: number;
  cpu: { hwmonLabel: string };
  gpu: GpuConfig;
}

export interface UpdateConfig {
  enabled: boolean;
  remote: string;
  releasePattern: string;
  allowDirty: boolean;
  runInstall: boolean;
  runBuild: boolean;
  restartUnit: string | null;
  fetchTimeoutMs: number;
  autoCheckMinutes: number;
}

export interface AuthConfig {
  /**
   * The shared API token. Kept working from the old single-token setup: scripts, curl
   * and health probes can keep using it as a break-glass admin credential while people
   * log in with accounts.
   */
  apiToken: string;
  sessionTtlMs: number;
}

export interface StorageConfig {
  dataDir: string;
  databasePath: string;
}

export interface AppConfig {
  rootDir: string;
  logDir: string;
  server: ServerConfig;
  auth: AuthConfig;
  storage: StorageConfig;
  metrics: MetricsConfig;
  update: UpdateConfig;
  services: ServiceConfig[];
  /** The main services file every include directory is measured against. */
  servicesFile: string;
  /** Ids defined inside the include directory, i.e. editable through the builder. */
  ownedServiceIds: string[];
}

export class ConfigError extends Error {}

const isHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const httpUrl = z.string().refine(isHttpUrl, { message: "must be an http(s) URL" });

const isRegExp = (value: string): boolean => {
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
};

const SERVER_DEFAULTS = { host: "127.0.0.1", port: 8790 } as const;
const AUTH_DEFAULTS = { token: "", session_ttl_hours: 168 } as const;
const STORAGE_DEFAULTS = { path: "data" } as const;
const GPU_DEFAULTS = {
  card_path: "",
  rocm_smi_fallback: true,
  rocm_smi_interval_ms: 10_000,
  nvidia_smi_fallback: true,
  nvidia_smi_interval_ms: 10_000,
} as const;
const METRICS_DEFAULTS = {
  sample_interval_ms: 2000,
  retention_minutes: 15,
  status_interval_ms: 5000,
  cpu: { hwmon_label: "k10temp" },
  gpu: GPU_DEFAULTS,
} as const;

const serverSchema = z
  .object({
    host: z.string().min(1).default(SERVER_DEFAULTS.host),
    port: z.number().int().min(1).max(65535).default(SERVER_DEFAULTS.port),
    public_url: z.string().optional(),
  })
  .default(SERVER_DEFAULTS);

const authSchema = z
  .object({
    /* Kept from the single-token version; auth.api_token overrides it when present. */
    token: z.string().default(AUTH_DEFAULTS.token),
    api_token: z.string().optional(),
    session_ttl_hours: z.number().int().min(1).max(8760).default(AUTH_DEFAULTS.session_ttl_hours),
  })
  .default(AUTH_DEFAULTS);

const storageSchema = z
  .object({ path: z.string().min(1).default(STORAGE_DEFAULTS.path) })
  .default(STORAGE_DEFAULTS);

const gpuSchema = z
  .object({
    card_path: z.string().default(GPU_DEFAULTS.card_path),
    expect_pci_device: z.string().optional(),
    rocm_smi_fallback: z.boolean().default(GPU_DEFAULTS.rocm_smi_fallback),
    rocm_smi_interval_ms: z.number().int().min(1000).max(600_000).default(GPU_DEFAULTS.rocm_smi_interval_ms),
    nvidia_smi_fallback: z.boolean().default(GPU_DEFAULTS.nvidia_smi_fallback),
    nvidia_smi_interval_ms: z.number().int().min(1000).max(600_000).default(GPU_DEFAULTS.nvidia_smi_interval_ms),
  })
  .default(GPU_DEFAULTS);

const metricsSchema = z
  .object({
    sample_interval_ms: z.number().int().min(250).max(60_000).default(METRICS_DEFAULTS.sample_interval_ms),
    retention_minutes: z.number().int().min(1).max(240).default(METRICS_DEFAULTS.retention_minutes),
    status_interval_ms: z.number().int().min(1000).max(60_000).default(METRICS_DEFAULTS.status_interval_ms),
    cpu: z
      .object({ hwmon_label: z.string().min(1).default(METRICS_DEFAULTS.cpu.hwmon_label) })
      .default(METRICS_DEFAULTS.cpu),
    gpu: gpuSchema,
  })
  .default(METRICS_DEFAULTS);

const UPDATE_DEFAULTS = {
  enabled: true,
  remote: "origin",
  release_pattern: "^release_(\\d+\\.\\d+(?:\\.\\d+)?)$",
  allow_dirty: false,
  run_install: true,
  run_build: true,
  restart_unit: "",
  fetch_timeout_ms: 30_000,
  auto_check_minutes: 0,
} as const;

const updateSchema = z
  .object({
    enabled: z.boolean().default(UPDATE_DEFAULTS.enabled),
    remote: z.string().min(1).max(64).default(UPDATE_DEFAULTS.remote),
    release_pattern: z
      .string()
      .min(3)
      .refine(isRegExp, { message: "must be a valid regular expression" })
      .default(UPDATE_DEFAULTS.release_pattern),
    allow_dirty: z.boolean().default(UPDATE_DEFAULTS.allow_dirty),
    run_install: z.boolean().default(UPDATE_DEFAULTS.run_install),
    run_build: z.boolean().default(UPDATE_DEFAULTS.run_build),
    restart_unit: z.string().max(128).default(UPDATE_DEFAULTS.restart_unit),
    fetch_timeout_ms: z.number().int().min(1_000).max(300_000).default(UPDATE_DEFAULTS.fetch_timeout_ms),
    auto_check_minutes: z.number().int().min(0).max(1_440).default(UPDATE_DEFAULTS.auto_check_minutes),
  })
  .default(UPDATE_DEFAULTS);

const appConfigSchema = z.object({
  server: serverSchema,
  auth: authSchema,
  storage: storageSchema,
  metrics: metricsSchema,
  update: updateSchema,
  services_file: z.string().min(1).default("config/services.yaml"),
});

/*
 * A start option of a service. The browser sends its value back on start under the field's
 * key; what that value contributes to the command line (or to the environment) is decided here.
 * A select's default has to be one of its options, otherwise the "press start without
 * choosing" path would resolve to a choice that cannot be named.
 */
const FIELD_KEY_PATTERN = /^[a-z0-9][a-z0-9_]{0,31}$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

const fieldOptionSchema = z.object({
  value: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "option value must be lowercase letters, digits, dots, underscores or dashes"),
  label: z.string().min(1).max(96),
  args: z.array(z.string().max(4096)).max(32).default([]),
});

const fieldBase = {
  key: z.string().regex(FIELD_KEY_PATTERN, "field key must be lowercase letters, digits or underscores"),
  label: z.string().min(1).max(96),
};

const selectFieldSchema = z
  .object({
    ...fieldBase,
    type: z.literal("select"),
    default: z.string(),
    options: z.array(fieldOptionSchema).min(1).max(16),
  })
  .refine((field) => field.options.some((option) => option.value === field.default), {
    message: "default must be one of the select options",
  })
  .refine((field) => new Set(field.options.map((option) => option.value)).size === field.options.length, {
    message: "select option values must be unique",
  });

const secretFieldSchema = z.object({
  ...fieldBase,
  type: z.literal("secret"),
  env: z.string().regex(ENV_NAME_PATTERN, "env must be an environment variable name"),
});

const textFieldSchema = z.object({
  ...fieldBase,
  type: z.literal("text"),
  default: z.string().optional(),
  args: z.array(z.string().max(4096)).max(32).default([]),
  env: z.string().regex(ENV_NAME_PATTERN, "env must be an environment variable name").optional(),
});

const intFieldSchema = z.object({
  ...fieldBase,
  type: z.literal("int"),
  default: z.string().optional(),
  args: z.array(z.string().max(4096)).max(32).default([]),
  env: z.string().regex(ENV_NAME_PATTERN, "env must be an environment variable name").optional(),
});

const toggleFieldSchema = z.object({
  ...fieldBase,
  type: z.literal("toggle"),
  default: z.enum(["true", "false"]).optional(),
  true_args: z.array(z.string().max(4096)).max(32).default([]),
});

const fieldSchema = z.discriminatedUnion("type", [
  selectFieldSchema,
  secretFieldSchema,
  textFieldSchema,
  intFieldSchema,
  toggleFieldSchema,
]);

/* Deprecated spellings kept working so an existing services.yaml loads unchanged:
   `model:` is one select field and `api_key_env:` is one secret field. */
const legacyModelOptionSchema = fieldOptionSchema;
const legacyModelSchema = z
  .object({
    default: z.string(),
    options: z.array(legacyModelOptionSchema).min(1).max(16),
  })
  .refine((model) => model.options.some((option) => option.value === model.default), {
    message: "model.default must be one of model.options",
  })
  .refine((model) => new Set(model.options.map((option) => option.value)).size === model.options.length, {
    message: "model.options values must be unique",
  })
  .optional();

const serviceSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "id must be lowercase letters, digits or dashes"),
  name: z.string().min(1),
  description: z.string().default(""),
  unit: z.string().regex(/^[A-Za-z0-9_.:@-]{1,64}$/).optional(),
  start: z.object({
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    cwd: z.string().optional(),
    env: z.record(z.string(), z.string()).default({}),
  }),
  stop: z
    .object({
      signal: z.enum(["SIGINT", "SIGTERM", "SIGHUP"]).default("SIGINT"),
      grace_seconds: z.number().int().min(1).max(900).default(60),
    })
    .default({ signal: "SIGINT", grace_seconds: 60 }),
  health: z
    .object({
      url: httpUrl,
      ready_timeout_seconds: z.number().int().min(5).max(3600).default(120),
    })
    .optional(),
  external_stop_command: z.string().min(1).optional(),
  external_stop_args: z.array(z.string().max(4096)).max(64).default([]),
  fields: z.array(fieldSchema).max(16).default([]),
  api_key_env: z.string().regex(ENV_NAME_PATTERN, "api_key_env must be an environment variable name").optional(),
  model: legacyModelSchema,
});

const servicesFileSchema = z.object({ services: z.array(serviceSchema).min(0) });

/** The one definition shape, shared by the services files and the builder's draft route. */
export const serviceDefinitionSchema = serviceSchema;
export type RawServiceDefinition = z.infer<typeof serviceDefinitionSchema>;

/** Directory of the per-service include files the service builder owns. */
export const SERVICE_INCLUDE_DIR_NAME = "services.d";

export function expandEnvRefs(value: string, source: string): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => {
    const resolved = process.env[name];
    if (resolved === undefined) {
      throw new ConfigError(`${source}: environment variable ${name} is not set`);
    }
    return resolved;
  });
}

function readYamlFile(filePath: string): unknown {
  if (!existsSync(filePath)) {
    throw new ConfigError(`config file not found: ${filePath}`);
  }

  try {
    return parseYaml(readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new ConfigError(`failed to parse ${filePath}: ${String(error)}`);
  }
}

type RawField = z.infer<typeof fieldSchema>;
type RawService = z.infer<typeof serviceSchema>;

function mapField(serviceId: string, raw: RawField): ServiceField {
  const expand = (values: string[], source: string): string[] => values.map((value) => expandEnvRefs(value, source));
  const where = `service ${serviceId} field ${raw.key}`;

  switch (raw.type) {
    case "select":
      return {
        key: raw.key,
        kind: "select",
        label: raw.label,
        default: raw.default,
        options: raw.options.map((option) => ({
          value: option.value,
          label: option.label,
          args: expand(option.args, `${where}.args`),
        })),
        env: null,
        args: [],
        trueArgs: [],
      };
    case "secret":
      return { key: raw.key, kind: "secret", label: raw.label, default: null, options: [], env: raw.env, args: [], trueArgs: [] };
    case "text":
    case "int":
      return {
        key: raw.key,
        kind: raw.type,
        label: raw.label,
        default: raw.default ?? null,
        options: [],
        env: raw.env ?? null,
        args: expand(raw.args, `${where}.args`),
        trueArgs: [],
      };
    case "toggle":
      return {
        key: raw.key,
        kind: "toggle",
        label: raw.label,
        default: raw.default ?? null,
        options: [],
        env: null,
        args: [],
        trueArgs: expand(raw.true_args, `${where}.true_args`),
      };
  }
}

/** `fields:` plus the deprecated `model:` / `api_key_env:` spellings, in one list. */
function mapFields(raw: RawService): ServiceField[] {
  const fields = raw.fields.map((field) => mapField(raw.id, field));
  const declared = new Set(fields.map((field) => field.key));

  if (raw.model) {
    if (declared.has("model")) {
      throw new ConfigError(`service ${raw.id}: model: and a fields entry with key model cannot both be used`);
    }
    fields.push({
      key: "model",
      kind: "select",
      label: "Model",
      default: raw.model.default,
      options: raw.model.options.map((option) => ({
        value: option.value,
        label: option.label,
        args: option.args.map((arg) => expandEnvRefs(arg, `service ${raw.id}.model.args`)),
      })),
      env: null,
      args: [],
      trueArgs: [],
    });
  }

  if (raw.api_key_env !== undefined) {
    if (declared.has("api_key")) {
      throw new ConfigError(`service ${raw.id}: api_key_env: and a fields entry with key api_key cannot both be used`);
    }
    fields.push({
      key: "api_key",
      kind: "secret",
      label: "API key",
      default: null,
      options: [],
      env: raw.api_key_env,
      args: [],
      trueArgs: [],
    });
  }

  const keys = fields.map((field) => field.key);
  const duplicates = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
  if (duplicates.length > 0) {
    throw new ConfigError(`service ${raw.id}: duplicate field keys: ${duplicates.join(", ")}`);
  }
  return fields;
}

function mapService(raw: RawService): ServiceConfig {
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description,
    unit: raw.unit ?? `rc-${raw.id}`,
    start: {
      command: expandEnvRefs(raw.start.command, `service ${raw.id}.start.command`),
      args: raw.start.args.map((arg) => expandEnvRefs(arg, `service ${raw.id}.start.args`)),
      cwd: raw.start.cwd ? expandEnvRefs(raw.start.cwd, `service ${raw.id}.start.cwd`) : undefined,
      env: Object.fromEntries(
        Object.entries(raw.start.env).map(([key, value]) => [
          key,
          expandEnvRefs(value, `service ${raw.id}.start.env.${key}`),
        ]),
      ),
    },
    stop: { signal: raw.stop.signal, graceSeconds: raw.stop.grace_seconds },
    health: raw.health ? { url: raw.health.url, readyTimeoutSeconds: raw.health.ready_timeout_seconds } : undefined,
    externalStop: raw.external_stop_command
      ? {
          command: expandEnvRefs(raw.external_stop_command, `service ${raw.id}.external_stop_command`),
          args: raw.external_stop_args.map((arg) => expandEnvRefs(arg, `service ${raw.id}.external_stop_args`)),
        }
      : undefined,
    /* A secret field names only the environment its value is put into; the browser fills the value. */
    fields: mapFields(raw),
  };
}

export interface ServiceSource {
  /** The file this definition was read from, absolute. */
  file: string;
  raw: RawServiceDefinition;
}

/**
 * Every service definition of the install: the hand-written services file first, then each
 * `*.yaml` in the include directory in name order. An id named twice is refused naming both files.
 */
function readServiceDefinitions(servicesPath: string): ServiceSource[] {
  const sources: ServiceSource[] = [];
  const seen = new Map<string, string>();

  const take = (file: string, raws: RawServiceDefinition[]): void => {
    for (const raw of raws) {
      const previous = seen.get(raw.id);
      if (previous !== undefined) {
        throw new ConfigError(`duplicate service id ${raw.id}: defined in both ${previous} and ${file}`);
      }
      seen.set(raw.id, file);
      sources.push({ file, raw });
    }
  };

  take(servicesPath, parseServicesFile(servicesPath));

  const includeDir = serviceIncludeDir(servicesPath);
  if (existsSync(includeDir)) {
    for (const entry of readdirSync(includeDir).sort()) {
      if (!entry.endsWith(".yaml") && !entry.endsWith(".yml")) {
        continue;
      }
      const file = path.join(includeDir, entry);
      take(file, parseServicesFile(file));
    }
  }

  return sources;
}

function parseServicesFile(file: string): RawServiceDefinition[] {
  const parsed = servicesFileSchema.safeParse(readYamlFile(file));
  if (!parsed.success) {
    throw new ConfigError(`${file}: ${formatIssues(parsed.error)}`);
  }
  return parsed.data.services;
}

/** Parses one draft exactly like the services files are parsed, without reading anything. */
export function parseServiceDraft(value: unknown): RawServiceDefinition {
  const parsed = servicesFileSchema.safeParse({ services: [value] });
  if (!parsed.success) {
    throw new ConfigError(formatIssues(parsed.error));
  }
  const raw = parsed.data.services[0];
  if (raw === undefined) {
    throw new ConfigError("service definition missing");
  }
  return raw;
}

/** Validates an already-read file's contents, naming the file in the failure. */
export function parseServiceFile(file: string, value: unknown): RawServiceDefinition[] {
  const parsed = servicesFileSchema.safeParse(value);
  if (!parsed.success) {
    throw new ConfigError(`${file}: ${formatIssues(parsed.error)}`);
  }
  return parsed.data.services;
}

/** A definition back to the YAML shape stored on disk; zod defaults are persisted explicitly. */
export function serviceDefinitionToYaml(raw: RawServiceDefinition): Record<string, unknown> {
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description,
    ...(raw.unit !== undefined ? { unit: raw.unit } : {}),
    start: {
      command: raw.start.command,
      args: raw.start.args,
      ...(raw.start.cwd !== undefined ? { cwd: raw.start.cwd } : {}),
      env: raw.start.env,
    },
    stop: { signal: raw.stop.signal, grace_seconds: raw.stop.grace_seconds },
    ...(raw.health !== undefined
      ? { health: { url: raw.health.url, ready_timeout_seconds: raw.health.ready_timeout_seconds } }
      : {}),
    ...(raw.external_stop_command !== undefined
      ? { external_stop_command: raw.external_stop_command, external_stop_args: raw.external_stop_args }
      : {}),
    /* The draft schema accepts the deprecated spellings; only `fields:` is ever written back. */
    fields: raw.fields.map((field) => ({ ...field })),
  };
}

/** The directory the per-service include files live in, next to the services file. */
export function serviceIncludeDir(servicesPath: string): string {
  return path.join(path.dirname(servicesPath), SERVICE_INCLUDE_DIR_NAME);
}

export function loadConfig(rootDir: string): AppConfig {
  loadDotEnv(path.join(rootDir, ".env"));

  const configPath = path.join(rootDir, "config", "config.yaml");
  const parsedConfig = appConfigSchema.safeParse(readYamlFile(configPath));
  if (!parsedConfig.success) {
    throw new ConfigError(`${configPath}: ${formatIssues(parsedConfig.error)}`);
  }
  const cfg = parsedConfig.data;

  const servicesPath = path.resolve(rootDir, cfg.services_file);
  const sources = readServiceDefinitions(servicesPath);
  const services = sources.map((source) => mapService(source.raw));
  const includeDir = serviceIncludeDir(servicesPath);
  const ownedServiceIds = sources
    .filter((source) => source.file.startsWith(includeDir + path.sep))
    .map((source) => source.raw.id);

  const dataDir = path.resolve(rootDir, cfg.storage.path);

  return {
    rootDir,
    logDir: path.join(rootDir, "logs"),
    server: {
      host: cfg.server.host,
      port: cfg.server.port,
      publicUrl: cfg.server.public_url ?? null,
    },
    auth: {
      apiToken: expandEnvRefs(cfg.auth.api_token ?? cfg.auth.token, "auth.api_token"),
      sessionTtlMs: cfg.auth.session_ttl_hours * 3_600_000,
    },
    storage: {
      dataDir,
      databasePath: path.join(dataDir, DATABASE_FILE_NAME),
    },
    metrics: {
      sampleIntervalMs: cfg.metrics.sample_interval_ms,
      retentionMinutes: cfg.metrics.retention_minutes,
      statusIntervalMs: cfg.metrics.status_interval_ms,
      cpu: { hwmonLabel: cfg.metrics.cpu.hwmon_label },
      gpu: {
        cardPath: cfg.metrics.gpu.card_path,
        expectPciDevice: cfg.metrics.gpu.expect_pci_device ?? null,
        rocmSmiFallback: cfg.metrics.gpu.rocm_smi_fallback,
        rocmSmiIntervalMs: cfg.metrics.gpu.rocm_smi_interval_ms,
        nvidiaSmiFallback: cfg.metrics.gpu.nvidia_smi_fallback,
        nvidiaSmiIntervalMs: cfg.metrics.gpu.nvidia_smi_interval_ms,
      },
    },
    update: {
      enabled: cfg.update.enabled,
      remote: cfg.update.remote,
      releasePattern: cfg.update.release_pattern,
      allowDirty: cfg.update.allow_dirty,
      runInstall: cfg.update.run_install,
      runBuild: cfg.update.run_build,
      restartUnit: cfg.update.restart_unit.length > 0 ? cfg.update.restart_unit : null,
      fetchTimeoutMs: cfg.update.fetch_timeout_ms,
      autoCheckMinutes: cfg.update.auto_check_minutes,
    },
    services,
    servicesFile: servicesPath,
    ownedServiceIds,
  };
}

function formatIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
}
