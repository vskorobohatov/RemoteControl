export type ServiceStatus =
  | "stopped"
  | "starting"
  | "running"
  | "ready"
  | "degraded"
  | "stopping"
  | "failed"
  | "external";

/** "rc" means started by RemoteControl, "external" means adopted from outside. */
export type ServiceManagedBy = "rc" | "external" | null;

export interface CpuSocketMetrics {
  id: number;
  logicalCores: number;
  /** Half-open [coreStart, coreEnd) range this socket owns in perCorePercent. */
  coreStart: number;
  coreEnd: number;
  /** Tick-weighted utilisation across the socket's logical cores. */
  totalPercent: number;
  /** Package temperature from this socket's hwmon sensor, when one is matched. */
  temperatureC: number | null;
}

export interface CpuMetrics {
  totalPercent: number;
  perCorePercent: number[];
  /** One entry per physical socket; a single entry on uniprocessor machines. */
  sockets: CpuSocketMetrics[];
  loadAvg: [number, number, number];
}

export interface MemoryMetrics {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
}

export interface GpuMetrics {
  /** Stable ordinal used to pair a card's history series across samples. */
  index: number;
  /** DRM device name when known (card0, card1, ...); null when the source tool does not report it. */
  drmName: string | null;
  source: "sysfs" | "rocm-smi" | "nvidia-smi";
  vendor: "amd" | "nvidia";
  model: string | null;
  busyPercent: number | null;
  vramTotalBytes: number | null;
  vramUsedBytes: number | null;
  temperaturesC: Record<string, number>;
  powerWatts: number | null;
}

export interface MetricsSnapshot {
  t: number;
  cpu: CpuMetrics;
  memory: MemoryMetrics;
  /** Every readable card, sorted by index; empty on machines without GPU metrics. */
  gpus: GpuMetrics[];
}

export interface GpuIdentity {
  model: string | null;
  vramTotalBytes: number | null;
}

export interface SystemInfo {
  hostname: string;
  kernel: string;
  arch: string;
  appVersion: string;
  startedAt: number;
  uptimeSeconds: number;
  cpuModel: string;
  logicalCores: number;
  cpuSocketCount: number;
  memoryTotalBytes: number;
  gpus: GpuIdentity[];
}

export interface ServiceHealth {
  ok: boolean;
  checkedAt: number;
  statusCode: number | null;
  detail: Record<string, unknown> | null;
  error: string | null;
}

export type FieldKind = "select" | "secret" | "text" | "int" | "toggle";

export interface FieldOption {
  value: string;
  label: string;
}

/** One start option of a service, as the client may see it - never the argv it contributes. */
export interface FieldSpec {
  key: string;
  kind: FieldKind;
  label: string;
  default: string | null;
  options: FieldOption[];
  /** The environment a filled value is injected into, or null when the field has no env. */
  env: string | null;
}

export interface ServiceState {
  id: string;
  name: string;
  description: string;
  status: ServiceStatus;
  unit: string;
  managedBy: ServiceManagedBy;
  pid: number | null;
  startedAt: number | null;
  /** When the most recent run ended. Outlives the stop and the server restart; null when it never ran. */
  stoppedAt: number | null;
  uptimeSeconds: number | null;
  lastExitCode: number | null;
  lastError: string | null;
  health: ServiceHealth | null;
  logPath: string;
  link: string | null;
  fields: FieldSpec[];
  /** The resolved value of each non-secret field of the current or last start. */
  values: Record<string, string>;
  /** Field keys whose secret value the database holds from a previous start. Never the value. */
  rememberedFields: string[];
  /** True when the definition lives in config/services.d and may be edited from the dashboard. */
  editable: boolean;
}

export interface LogPage {
  id: string;
  logPath: string;
  lines: string[];
  truncated: boolean;
  error: string | null;
}

export interface ServiceActionResponse {
  service: ServiceState;
  message: string;
}

/** A row of the service_field_secrets table: the secret a service was last started with. */
export interface StoredFieldSecret {
  serviceId: string;
  fieldKey: string;
  envName: string;
  value: string;
  updatedAt: number;
}

export interface ServiceKeysResponse {
  keys: StoredFieldSecret[];
}

export interface ApiErrorResponse {
  error: string;
  detail?: string;
}

/* ---------------------------------------------------------------------------
 * Users, roles and sessions. The server is the only place that decides what a
 * role may do; the client receives the resulting permission list with the session
 * so it hides exactly what it would otherwise be refused.
 * ------------------------------------------------------------------------ */

export type UserRole = "admin" | "manager" | "guest";

export const USER_ROLES: readonly UserRole[] = ["admin", "manager", "guest"];

export type Permission =
  | "services:view"
  | "services:control"
  | "services:logs"
  | "metrics:view"
  | "update:view"
  | "update:apply"
  | "host:control"
  | "users:manage";

/** A user as the client may see it - never the password hash. */
export interface PublicUser {
  id: number;
  login: string;
  role: UserRole;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number | null;
}

export interface AuthStatusResponse {
  /** True until the first admin account exists; the UI turns this into a setup form. */
  needsBootstrap: boolean;
}

export interface LoginResponse {
  token: string;
  expiresAt: number;
  user: PublicUser;
  permissions: Permission[];
}

export interface SessionResponse {
  user: PublicUser;
  permissions: Permission[];
  expiresAt: number;
}

export interface UsersResponse {
  users: PublicUser[];
}

export interface CreateUserRequest {
  login: string;
  password: string;
  role: UserRole;
}

export interface UpdateUserRequest {
  login?: string;
  role?: UserRole;
  password?: string;
}


export type UpdatePhase =
  | "unknown"
  | "unavailable"
  | "checking"
  | "up-to-date"
  | "available"
  | "blocked"
  | "applying"
  | "restarting"
  | "failed";

export type UpdateRunStatus = "running" | "done" | "failed";

export type RestartMode = "systemd-unit" | "relaunch" | "none";

export interface ReleaseInfo {
  ref: string;
  branch: string;
  version: string;
}

export interface IncomingCommit {
  shortHash: string;
  author: string;
  date: string;
  subject: string;
}

export interface UpdateRunStep {
  at: number;
  label: string;
  ok: boolean;
  detail: string;
}

export interface UpdateRun {
  startedAt: number;
  finishedAt: number | null;
  status: UpdateRunStatus;
  targetBranch: string | null;
  fromVersion: string | null;
  toVersion: string | null;
  fromHead: string | null;
  toHead: string | null;
  steps: UpdateRunStep[];
  message: string | null;
  /** True when the run was started despite blockers the operator confirmed. */
  forced: boolean;
}

export interface UpdateStatus {
  enabled: boolean;
  phase: UpdatePhase;
  checkedAt: number | null;
  currentVersion: string;
  remote: string;
  branch: string | null;
  upstream: string | null;
  localHead: string | null;
  dirty: boolean;
  ahead: number;
  behind: number;
  releases: ReleaseInfo[];
  target: ReleaseInfo | null;
  incomingCommits: IncomingCommit[];
  canApply: boolean;
  /** Why a blocked update is blocked; empty unless the phase is blocked. */
  blockers: string[];
  /** True when every blocker of a blocked update can be stepped over on request. */
  canForceApply: boolean;
  message: string | null;
  lastRun: UpdateRun | null;
  /**
   * The version a recorded check compared the release branches against. When the
   * running version is no longer this one, the recorded target is meaningless.
   * Absent in files written before this existed, which are treated as unknown.
   */
  checkedAgainstVersion: string | null;
}

export interface UpdateApplyResponse {
  message: string;
  status: UpdateStatus;
}

/** --------------------------------------------------------------------
 * Host power. The machine decides through logind; these are only what the
 * dashboard is told about that decision.
 * ------------------------------------------------------------------ */

export interface PowerStatus {
  canShutdown: boolean;
  canRestart: boolean;
  /** Why a refused action is refused, so the card can say it instead of going dead. */
  detail: string;
}

export interface PowerActionResponse {
  message: string;
}
