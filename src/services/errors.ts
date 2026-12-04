/** Domain-level rejections. The API maps each one to a status code. */

/** Raised when a route names a service that is not in the services file. */
export class UnknownServiceError extends Error {
  public constructor(public readonly serviceId: string) {
    super(`unknown service: ${serviceId}`);
  }
}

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
