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

/** One option of a service's model selector: the argv it appends to `start.args`. */
export interface ServiceModelOption {
  value: string;
  label: string;
  args: string[];
}

export interface ServiceModelConfig {
  default: string;
  options: ServiceModelOption[];
}

export interface ServiceConfig {
  id: string;
  name: string;
  /** The environment variable the started command reads its api key from. `null` means the service takes no key. */
  apiKeyEnv: string | null;
  description: string;
  unit: string;
  start: ServiceStartConfig;
  stop: ServiceStopConfig;
  health?: ServiceHealthConfig;
  externalStop?: ServiceExternalStopConfig;
  model?: ServiceModelConfig;
}
