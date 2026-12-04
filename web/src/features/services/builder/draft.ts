/** The service builder's form model: one ServiceConfig in YAML shape, editable row by row. */

export interface DraftOption {
  value: string;
  label: string;
  args: string[];
}

export type DraftFieldKind = "select" | "secret" | "text" | "int" | "toggle";

export interface DraftField {
  key: string;
  type: DraftFieldKind;
  label: string;
  /* select */
  default: string;
  options: DraftOption[];
  /* secret/text/int */
  env: string;
  /* text/int */
  args: string[];
  /* toggle */
  trueArgs: string[];
}

export interface ServiceDraft {
  id: string;
  name: string;
  description: string;
  unit: string;
  command: string;
  args: string[];
  cwd: string;
  stopSignal: "SIGINT" | "SIGTERM" | "SIGHUP";
  stopGraceSeconds: number;
  healthUrl: string;
  healthTimeoutSeconds: number;
  fields: DraftField[];
}

export const FIELD_KINDS: { value: DraftFieldKind; label: string }[] = [
  { value: "select", label: "choice (dropdown)" },
  { value: "secret", label: "secret (api key)" },
  { value: "text", label: "text" },
  { value: "int", label: "number" },
  { value: "toggle", label: "on/off switch" },
];

export const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export function emptyOption(): DraftOption {
  return { value: "", label: "", args: [] };
}

export function emptyField(type: DraftFieldKind = "select"): DraftField {
  return {
    key: "",
    type,
    label: "",
    default: type === "select" ? "" : type === "toggle" ? "false" : "",
    options: type === "select" ? [emptyOption(), emptyOption()] : [],
    env: "",
    args: [],
    trueArgs: [],
  };
}

export function emptyDraft(): ServiceDraft {
  return {
    id: "",
    name: "",
    description: "",
    unit: "",
    command: "",
    args: [],
    cwd: "",
    stopSignal: "SIGINT",
    stopGraceSeconds: 60,
    healthUrl: "",
    healthTimeoutSeconds: 120,
    fields: [],
  };
}

/* The GET definition response is the zod-parsed YAML: every default already filled. */
export interface StoredDefinition {
  id: string;
  name: string;
  description: string;
  unit?: string;
  start: { command: string; args: string[]; cwd?: string; env: Record<string, string> };
  stop: { signal: "SIGINT" | "SIGTERM" | "SIGHUP"; grace_seconds: number };
  health?: { url: string; ready_timeout_seconds: number };
  fields: {
    key: string;
    type: DraftFieldKind;
    label: string;
    default?: string;
    options?: { value: string; label: string; args: string[] }[];
    env?: string;
    args?: string[];
    true_args?: string[];
  }[];
}

export function draftFromStored(stored: StoredDefinition): ServiceDraft {
  return {
    id: stored.id,
    name: stored.name,
    description: stored.description ?? "",
    unit: stored.unit ?? "",
    command: stored.start.command,
    args: [...stored.start.args],
    cwd: stored.start.cwd ?? "",
    stopSignal: stored.stop.signal,
    stopGraceSeconds: stored.stop.grace_seconds,
    healthUrl: stored.health?.url ?? "",
    healthTimeoutSeconds: stored.health?.ready_timeout_seconds ?? 120,
    fields: stored.fields.map((field) => ({
      key: field.key,
      type: field.type,
      label: field.label,
      default: field.default ?? (field.type === "toggle" ? "false" : ""),
      options: (field.options ?? []).map((option) => ({ ...option, args: [...option.args] })),
      env: field.env ?? "",
      args: [...(field.args ?? [])],
      trueArgs: [...(field.true_args ?? [])],
    })),
  };
}

/** The draft in the shape POST /api/services/draft and PUT definition expect. */
export function draftToBody(draft: ServiceDraft): unknown {
  return {
    id: draft.id.trim(),
    name: draft.name.trim(),
    description: draft.description,
    ...(draft.unit.trim().length > 0 ? { unit: draft.unit.trim() } : {}),
    start: {
      command: draft.command.trim(),
      args: draft.args,
      ...(draft.cwd.trim().length > 0 ? { cwd: draft.cwd.trim() } : {}),
      env: {},
    },
    stop: { signal: draft.stopSignal, grace_seconds: draft.stopGraceSeconds },
    ...(draft.healthUrl.trim().length > 0
      ? { health: { url: draft.healthUrl.trim(), ready_timeout_seconds: draft.healthTimeoutSeconds } }
      : {}),
    fields: draft.fields.map((field) => ({
      key: field.key.trim(),
      type: field.type,
      label: field.label.trim(),
      ...(field.type === "select"
        ? {
            default: field.default,
            options: field.options.map((option) => ({
              value: option.value,
              label: option.label || option.value,
              args: option.args,
            })),
          }
        : field.type === "secret"
          ? { env: field.env.trim() }
          : field.type === "toggle"
            ? { ...(field.default === "true" ? { default: "true" } : {}), true_args: field.trueArgs }
            : {
                ...(field.default.length > 0 ? { default: field.default } : {}),
                args: field.args,
                ...(field.env.trim().length > 0 ? { env: field.env.trim() } : {}),
              }),
    })),
  };
}

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,30}$/;
const FIELD_KEY_PATTERN = /^[a-z0-9][a-z0-9_]{0,31}$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

export interface DraftErrors {
  id?: string;
  name?: string;
  command?: string;
  fields: Record<number, string>;
}

/** Light client-side mirror of the boot schema; the server stays authoritative. */
export function validateDraft(draft: ServiceDraft): DraftErrors {
  const errors: DraftErrors = { fields: {} };

  if (!ID_PATTERN.test(draft.id.trim())) {
    errors.id = "id: lowercase letters, digits and dashes, 2-31 characters, no leading dash";
  }
  if (draft.name.trim().length === 0) {
    errors.name = "a display name is required";
  }
  if (draft.command.trim().length === 0) {
    errors.command = "the command to run is required";
  }

  const keys = new Set<string>();
  draft.fields.forEach((field, index) => {
    const key = field.key.trim();
    if (!FIELD_KEY_PATTERN.test(key)) {
      errors.fields[index] = "key: lowercase letters, digits and underscores";
      return;
    }
    if (keys.has(key)) {
      errors.fields[index] = `key ${key} is used by another field`;
      return;
    }
    keys.add(key);
    if (field.label.trim().length === 0) {
      errors.fields[index] = "a label is required";
    } else if (field.type === "secret" && !ENV_NAME_PATTERN.test(field.env.trim())) {
      errors.fields[index] = "an environment variable name is required (e.g. MY_SERVICE_API_KEY)";
    } else if (field.type === "select") {
      const values = field.options.map((option) => option.value).filter((value) => value.length > 0);
      if (values.length === 0) {
        errors.fields[index] = "a choice needs at least one option";
      } else if (!values.includes(field.default)) {
        errors.fields[index] = "the default must be one of the options";
      } else if (new Set(values).size !== values.length) {
        errors.fields[index] = "option values must be unique";
      }
    }
  });

  return errors;
}

export function draftIsValid(errors: DraftErrors): boolean {
  return (
    errors.id === undefined &&
    errors.name === undefined &&
    errors.command === undefined &&
    Object.keys(errors.fields).length === 0
  );
}

/** The command line this draft would run with its defaults - what the preview shows. */
export function previewCommand(draft: ServiceDraft): string {
  const args = [...draft.args];
  for (const field of draft.fields) {
    switch (field.type) {
      case "select": {
        const option = field.options.find((entry) => entry.value === field.default);
        args.push(...(option?.args ?? []));
        break;
      }
      case "toggle":
        if (field.default === "true") {
          args.push(...field.trueArgs);
        }
        break;
      case "secret":
        break;
      default:
        if (field.env.length === 0) {
          args.push(...field.args, field.default.length > 0 ? field.default : `<${field.key}>`);
        }
    }
  }
  return [draft.command.trim(), ...args].filter((part) => part.length > 0).join(" ");
}

/** The environment variables a start of this draft injects. */
export function previewEnv(draft: ServiceDraft): string[] {
  return draft.fields
    .filter((field) => field.type === "secret" || (field.type !== "toggle" && field.env.trim().length > 0))
    .map((field) => field.env.trim());
}



