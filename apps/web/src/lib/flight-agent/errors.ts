export class FlightError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function stale(): never {
  throw new FlightError('This tracker or its group changed. Request a new preview.', 409);
}

export function noAccess(): never {
  throw new FlightError('Use a flight credential with the required permission.', 401);
}

export function rejected(error: unknown): FlightError {
  return error instanceof FlightError ? error
    : new FlightError('Flight Finder could not complete the request. Check your trackers before retrying.', 503);
}
