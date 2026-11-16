/** Every answer the relay gives on failure, with its HTTP status. The body is only ever the code. */
export const STATUS = {
  BAD_REQUEST: 400,
  TOO_LARGE: 413,
  UNAUTHORIZED: 401,
  WALLET_NOT_LINKED: 403,
  BAD_SIGNATURE: 403,
  NOT_FREE: 403,
  NO_TRIES_LEFT: 403,
  STALE_NONCE: 409,
  EXPIRED: 403,
  DAILY_CAP: 429,
  RATE_LIMITED: 429,
  FLOAT_EMPTY: 503,
  SIMULATION_FAILED: 422,
  UNAVAILABLE: 503,
  FORBIDDEN_ORIGIN: 403,
  FREE_PATH_CLOSED: 503,
  NOT_FOUND: 404,
} as const;

export type Code = keyof typeof STATUS;

/**
 * A refusal. `reason` is a short fixed tag for our own log line ("jwks", "rpc", "limit:ip"), never
 * text from a provider, a token or the request, so it can be logged as it stands.
 */
export class RelayError extends Error {
  constructor(
    readonly code: Code,
    readonly reason: string = code.toLowerCase(),
  ) {
    super(code);
    this.name = "RelayError";
  }
}

/** Anything that is not already a RelayError becomes UNAVAILABLE, so no foreign text ever escapes. */
export function toRelayError(err: unknown, reason: string): RelayError {
  return err instanceof RelayError ? err : new RelayError("UNAVAILABLE", reason);
}

/** Settles with `work`, or rejects with UNAVAILABLE (`reason`) once `ms` have passed. */
export async function withTimeout<T>(work: Promise<T>, ms: number, reason: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new RelayError("UNAVAILABLE", reason)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
