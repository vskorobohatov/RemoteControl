/** Domain-level rejections. The API maps each one to a status code. */

/** Raised when a route names a service that is not in the services file. */
export class UnknownServiceError extends Error {
  public constructor(public readonly serviceId: string) {
    super(`unknown service: ${serviceId}`);
  }
}

import { SERVICE_INCLUDE_DIR_NAME } from "../config.js";

/** A service exists but its definition lives outside the builder's include directory. */
export class NotOwnedServiceError extends Error {
  public constructor(serviceId: string, file: string) {
    super(`service ${serviceId} is defined in ${file}; only files under config/${SERVICE_INCLUDE_DIR_NAME} can be edited here`);
  }
}

/** The builder tried to create an id that already exists somewhere. */
export class ServiceIdTakenError extends Error {
  public constructor(serviceId: string) {
    super(`a service named ${serviceId} is already defined`);
  }
}

/** A definition change was asked for while the service is not fully stopped. */
export class ServiceRunningError extends Error {
  public constructor(serviceId: string) {
    super(`stop ${serviceId} before editing it`);
  }
}

/** The builder wrote a file but the merged config refused it; the write was rolled back. */
export class DefinitionRejectedError extends Error {}

/** Raised when a start names a choice a select field does not offer. */
export class UnknownFieldChoiceError extends Error {
  public constructor(public readonly serviceId: string, public readonly fieldKey: string, public readonly choice: string) {
    super(`unknown choice "${choice}" for ${serviceId}.${fieldKey}`);
  }
}

/** Raised when a start carries a value for a field the service does not declare. Never echoes the value. */
export class UnexpectedFieldValueError extends Error {
  public constructor(public readonly serviceId: string, public readonly fieldKey: string) {
    super(`service ${serviceId} declares no field "${fieldKey}"`);
  }
}

/** Raised when a start carries an out-of-range int or a non-boolean toggle. Never echoes the value. */
export class InvalidFieldValueError extends Error {
  public constructor(public readonly serviceId: string, public readonly fieldKey: string) {
    super(`invalid value for ${serviceId}.${fieldKey}`);
  }
}
