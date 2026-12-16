import { UnknownFieldChoiceError, UnexpectedFieldValueError, InvalidFieldValueError } from "./errors.js";
import type { ServiceField, ServiceStartConfig } from "./types.js";

export interface ResolvedFields {
  /** `start.args` plus every field's argv contribution, in declared field order. */
  args: string[];
  /** The resolved value of each non-secret field, by key. */
  values: Record<string, string>;
}

const isToggleOn = (value: string): boolean => value === "true" || value === "on";
const isToggleValue = (value: string): boolean => value === "true" || value === "false" || value === "on" || value === "off";

/** The value a field takes for one start: what the browser sent, else the last start's, else the default. */
function resolveFieldValue(
  serviceId: string,
  field: ServiceField,
  requested: string | null,
  previous: string | null,
): string | null {
  const value = requested ?? previous ?? field.default;
  if (value === null) {
    return null;
  }

  switch (field.kind) {
    case "select": {
      if (!field.options.some((option) => option.value === value)) {
        throw new UnknownFieldChoiceError(serviceId, field.key, value);
      }
      return value;
    }
    case "int": {
      const parsed = Number(value);
      if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(parsed)) {
        throw new InvalidFieldValueError(serviceId, field.key);
      }
      return String(parsed);
    }
    case "toggle": {
      if (!isToggleValue(value)) {
        throw new InvalidFieldValueError(serviceId, field.key);
      }
      return isToggleOn(value) ? "true" : "false";
    }
    default:
      return value;
  }
}

function fieldArgs(field: ServiceField, value: string): string[] {
  switch (field.kind) {
    case "select": {
      const option = field.options.find((entry) => entry.value === value);
      return option ? [...option.args] : [];
    }
    case "toggle":
      return isToggleOn(value) ? [...field.trueArgs] : [];
    case "secret":
      /* A secret never reaches argv; it travels through the environment only. */
      return [];
    default:
      return field.env === null ? [...field.args, value] : [];
  }
}

/** Drops stored values the current fields would refuse, so a hand-edited config does not poison the next start. */
export function sanitizeStoredValues(fields: ServiceField[], stored: Record<string, string>): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const field of fields) {
    if (field.kind === "secret") {
      continue;
    }
    const value = stored[field.key];
    if (value === undefined) {
      continue;
    }
    switch (field.kind) {
      case "select":
        if (!field.options.some((option) => option.value === value)) {
          continue;
        }
        break;
      case "int":
        if (!/^-?\d+$/.test(value)) {
          continue;
        }
        break;
      case "toggle":
        if (!isToggleValue(value)) {
          continue;
        }
        break;
    }
    clean[field.key] = value;
  }
  return clean;
}

/** Composes the argv of one start from every declared field, in declared order. */
export function resolveFieldInputs(
  serviceId: string,
  start: ServiceStartConfig,
  fields: ServiceField[],
  requested: Record<string, string>,
  previous: Record<string, string>,
): ResolvedFields {
  const args = [...start.args];
  const values: Record<string, string> = {};

  for (const [key] of Object.entries(requested)) {
    if (!fields.some((field) => field.key === key)) {
      throw new UnexpectedFieldValueError(serviceId, key);
    }
  }

  for (const field of fields) {
    const value = resolveFieldValue(serviceId, field, requested[field.key] ?? null, previous[field.key] ?? null);
    if (value === null) {
      continue;
    }
    args.push(...fieldArgs(field, value));
    if (field.kind !== "secret") {
      values[field.key] = value;
    }
  }

  return { args, values };
}

/** The environment of one start: every secret field that has both a name and a value. */
export function resolveSecretEnv(
  fields: ServiceField[],
  secrets: Record<string, string>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const field of fields) {
    if (field.kind !== "secret" || field.env === null) {
      continue;
    }
    const value = secrets[field.key];
    if (value !== undefined) {
      env[field.env] = value;
    }
  }
  return env;
}
