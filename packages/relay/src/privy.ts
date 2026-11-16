import { createRemoteJWKSet, errors, importSPKI, jwtVerify, type CryptoKey, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { getAddress, isAddress, type Address } from "viem";
import type { Config } from "./config";
import { RelayError } from "./errors";

/** How long the relay waits for Privy's key list. */
export const JWKS_TIMEOUT_MS = 5_000;
const ISSUER = "privy.io";
const MAX_TOKEN_CHARS = 16_384;
const MAX_LINKED_ACCOUNTS = 50;
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** A signed-in learner, as Privy vouches for them. */
export interface Identity {
  /** The Privy user id (a DID), the same in both tokens. */
  sub: string;
  /** Every Ethereum wallet address linked to that user, checksummed. */
  wallets: ReadonlySet<Address>;
}

/**
 * The one key list URL the relay trusts for an app. The app id is checked to be URL-safe in config,
 * so it cannot steer this to another path or host.
 */
export function privyJwksUrl(appId: string): string {
  return `https://auth.privy.io/api/v1/apps/${appId}/jwks.json`;
}

// Kept per isolate, so the key list is fetched once and then served from memory until jose's cache
// expires. A token naming an unknown key id can force at most one refetch per 30 seconds.
const remoteSets = new Map<string, JWTVerifyGetKey>();
const pinnedKeys = new Map<string, Promise<CryptoKey>>();

function keyFor(cfg: Config): JWTVerifyGetKey | Promise<CryptoKey> {
  if (cfg.privyVerificationKey !== undefined) {
    const pem = cfg.privyVerificationKey;
    let key = pinnedKeys.get(pem);
    if (key === undefined) {
      key = importSPKI(pem, "ES256");
      key.catch(() => pinnedKeys.delete(pem));
      pinnedKeys.set(pem, key);
    }
    return key;
  }
  const url = privyJwksUrl(cfg.privyAppId);
  let set = remoteSets.get(url);
  if (set === undefined) {
    set = createRemoteJWKSet(new URL(url), {
      timeoutDuration: JWKS_TIMEOUT_MS,
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
    });
    remoteSets.set(url, set);
  }
  return set;
}

// A JOSE error about the token itself is the caller's fault. Failing to reach or read the key list,
// or anything unexpected, is ours: the request is refused either way, never passed.
function classify(err: unknown): RelayError {
  const ours = ["ERR_JWKS_TIMEOUT", "ERR_JWKS_INVALID", "ERR_JOSE_GENERIC"];
  if (err instanceof errors.JOSEError && !ours.includes(err.code)) return new RelayError("UNAUTHORIZED", "token");
  return new RelayError("UNAVAILABLE", "jwks");
}

async function verifyOne(token: string, cfg: Config, key: JWTVerifyGetKey | CryptoKey): Promise<JWTPayload> {
  const options = {
    issuer: ISSUER,
    audience: cfg.privyAppId,
    algorithms: ["ES256"],
    requiredClaims: ["sub", "exp", "iat"],
    clockTolerance: 5,
  };
  try {
    const { payload } =
      typeof key === "function" ? await jwtVerify(token, key, options) : await jwtVerify(token, key, options);
    return payload;
  } catch (err) {
    throw classify(err);
  }
}

function bearer(headers: Headers): string | undefined {
  const m = /^Bearer ([^\s]+)$/.exec(headers.get("authorization") ?? "");
  return m?.[1];
}

function wellFormed(token: string | undefined | null): token is string {
  return typeof token === "string" && token.length <= MAX_TOKEN_CHARS && JWT_SHAPE.test(token);
}

// Privy sends linked_accounts as a JSON string. Only plain Ethereum wallets count: a smart wallet is a
// contract and cannot sign for the Fab.
function linkedWallets(claim: unknown): Set<Address> {
  if (typeof claim !== "string") throw new RelayError("UNAUTHORIZED", "linked_accounts");
  let accounts: unknown;
  try {
    accounts = JSON.parse(claim);
  } catch {
    throw new RelayError("UNAUTHORIZED", "linked_accounts");
  }
  if (!Array.isArray(accounts) || accounts.length > MAX_LINKED_ACCOUNTS) {
    throw new RelayError("UNAUTHORIZED", "linked_accounts");
  }
  const wallets = new Set<Address>();
  for (const a of accounts) {
    if (typeof a !== "object" || a === null) continue;
    const { type, chain_type: chainType, address } = a as Record<string, unknown>;
    if (type === "wallet" && chainType === "ethereum" && typeof address === "string" && isAddress(address, { strict: false })) {
      wallets.add(getAddress(address));
    }
  }
  return wallets;
}

/**
 * Verifies the Privy access token (Authorization: Bearer) and identity token (privy-id-token header):
 * ES256 only, issuer privy.io, audience the app id, not expired, signed by a key from the app's own
 * key list or the pinned key. Both must name the same user.
 * @returns The user id and their linked Ethereum wallets.
 * @throws RelayError UNAUTHORIZED for a missing, malformed, forged, expired or mismatched token;
 *         UNAVAILABLE when the key list cannot be fetched or read.
 */
export async function verifyPrivy(headers: Headers, cfg: Config): Promise<Identity> {
  const access = bearer(headers);
  const identity = headers.get("privy-id-token");
  if (!wellFormed(access) || !wellFormed(identity)) throw new RelayError("UNAUTHORIZED", "no_token");

  let key: JWTVerifyGetKey | CryptoKey;
  try {
    key = await keyFor(cfg);
  } catch {
    throw new RelayError("UNAVAILABLE", "pinned_key");
  }

  // One after the other: on a cold isolate the first fills the key cache and the second reads it. In
  // parallel, jose on Workers would fetch the key list twice.
  const ap = await verifyOne(access, cfg, key);
  const ip = await verifyOne(identity, cfg, key);

  // Only an access token carries a session id. Without this check an identity token, which may be
  // kept in a cookie, could stand in for the access token.
  if (typeof ap.sid !== "string" || ap.sid.length === 0) throw new RelayError("UNAUTHORIZED", "not_access_token");
  if (typeof ap.sub !== "string" || ap.sub.length === 0 || ap.sub.length > 256 || ap.sub !== ip.sub) {
    throw new RelayError("UNAUTHORIZED", "sub_mismatch");
  }
  return { sub: ap.sub, wallets: linkedWallets(ip.linked_accounts) };
}
