import type { FieldKind } from "../types.js";

export interface ServiceStartConfig {
  command: string;
  args: string[];
  cwd?: string;
  env: Record<string, string>;
}

export interface ServiceStopConfig {
  signal: "SIGINT" | "SIGTERM" | "SIGHUP";
  graceSeconds: number;
}

export interface ServiceHealthConfig {
  url: string;
  readyTimeoutSeconds: number;
}

/** Run directly as argv, never through a shell, so a service id cannot become shell syntax. */
export interface ServiceExternalStopConfig {
  command: string;
  args: string[];
}

/** One option of a `select` field: the argv it appends to `start.args`. */
export interface ServiceFieldOption {
  value: string;
  label: string;
  args: string[];
}

/**
 * One start option of a service. A field influences a start in exactly two ways:
 * argv it appends (`args`/option args/`trueArgs`) and an environment it fills (`env`).
 */
export interface ServiceField {
  key: string;
  kind: FieldKind;
  label: string;
  default: string | null;
  /** select only; empty for every other kind. */
  options: ServiceFieldOption[];
  /** Environment the value is injected into, or null. Secrets use this to avoid argv. */
  env: string | null;
  /** text/int: argv prefix placed before the value. */
  args: string[];
  /** toggle only: argv appended when the toggle is on. */
  trueArgs: string[];
}

export interface ServiceConfig {
  id: string;
  name: string;
  description: string;
  unit: string;
  start: ServiceStartConfig;
  stop: ServiceStopConfig;
  health?: ServiceHealthConfig;
  externalStop?: ServiceExternalStopConfig;
  fields: ServiceField[];
}
