import { UnknownModelChoiceError, ApiKeyNotAllowedError } from "./errors.js";
import type { ServiceModelConfig, ServiceStartConfig } from "./types.js";

export interface StartArgs {
  args: string[];
  model: string | null;
}

/** Composes the argv of one start: `start.args` plus the argv of the chosen model option. */
export function resolveStartArgs(
  serviceId: string,
  start: ServiceStartConfig,
  model: ServiceModelConfig | undefined,
  requested: string | null,
  previous: string | null,
): StartArgs {
  if (model === undefined) {
    return { args: [...start.args], model: null };
  }

  const chosen = requested ?? previous ?? model.default;
  const option = model.options.find((entry) => entry.value === chosen);
  if (option === undefined) {
    throw new UnknownModelChoiceError(serviceId, chosen);
  }

  return { args: [...start.args, ...option.args], model: option.value };
}

/** Composes the key of one start: what the browser typed, else what the last start used. */
export function resolveStartApiKey(
  serviceId: string,
  apiKeyEnv: string | null,
  requested: string | null,
  previous: string | null,
): string | null {
  if (apiKeyEnv === null) {
    if (requested !== null) {
      throw new ApiKeyNotAllowedError(serviceId);
    }
    return null;
  }

  return requested ?? previous;
}
