import { z } from "zod";
import { getAddress, isAddress, parseGwei, type Address, type Hex } from "viem";
import { RelayError } from "./errors";

/** The relay's settings once checked. Built fresh from the environment on every request path. */
export interface Config {
  fabAddress: Address;
  chainId: number;
  rpcUrls: readonly string[];
  privyAppId: string;
  privyVerificationKey: string | undefined;
  allowedOrigins: ReadonlySet<string>;
  limits: {
    identityPerDay: number;
    identityPerMinute: number;
    addressPerDay: number;
    ipPerDay: number;
  };
  maxFeePerGas: bigint;
  /** Seconds a design's deadline must lie ahead of the latest block, so it cannot expire in flight. */
  minDeadlineMarginS: number;
}

/**
 * What the sender needs: the chain settings, the deadline margin and the key. Only the sender signs
 * with the key; the Worker reads it too, but only to work out the relay's address.
 */
export interface SenderConfig {
  fabAddress: Address;
  chainId: number;
  rpcUrls: readonly string[];
  maxFeePerGas: bigint;
  minDeadlineMarginS: number;
  relayKey: Hex;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

// Plain http is accepted only on this machine, for a local fork. Anywhere else an RPC or a page could
// be read or rewritten on the wire.
function secureOrLoopback(url: URL): boolean {
  return url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
}

const list = (raw: string) =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

const address = z.string().refine((v) => isAddress(v, { strict: true }), "address").transform((v) => getAddress(v));

const count = z.string().regex(/^[1-9][0-9]{0,4}$/, "count").transform(Number);

const rpcUrls = z
  .string()
  .transform(list)
  .pipe(
    z
      .array(
        z.string().refine((v) => {
          const u = URL.canParse(v) ? new URL(v) : undefined;
          return u !== undefined && secureOrLoopback(u) && u.username === "" && u.password === "";
        }, "rpc url"),
      )
      .min(1)
      .max(5),
  );

// Each origin must already be in the form a browser sends (scheme, host, port, nothing else), so the
// exact string comparison against the Origin header cannot be fooled by a trailing slash or case.
const origins = z
  .string()
  .transform(list)
  .pipe(
    z
      .array(
        z.string().refine((v) => {
          if (!URL.canParse(v)) return false;
          const u = new URL(v);
          return u.origin === v && secureOrLoopback(u);
        }, "origin"),
      )
      .min(1)
      .max(10),
  )
  .transform((v) => new Set(v) as ReadonlySet<string>);

const pem = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === "" ? undefined : v.replace(/\\n/g, "\n").trim()))
  .refine(
    (v) => v === undefined || /^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----$/.test(v),
    "pem",
  );

// Above 100 gwei is a typo on a chain whose base fee is 0.02 gwei, not a setting.
const maxFee = z
  .string()
  .regex(/^[0-9]{1,3}(\.[0-9]{1,9})?$/, "gwei")
  .transform((v) => parseGwei(v))
  .refine((v) => v > 0n && v <= parseGwei("100"), "gwei range");

// Below 10 seconds a design can still expire between the simulation and the block that takes it.
const margin = z
  .string()
  .refine((v) => /^[0-9]{1,4}$/.test(v) && Number(v) >= 10 && Number(v) <= 3600, "deadline margin")
  .transform(Number)
  .optional();

const envSchema = z.object({
  FAB_ADDRESS: address,
  CHAIN_ID: z.string().regex(/^[1-9][0-9]{0,9}$/, "chain id").transform(Number),
  RPC_URLS: rpcUrls,
  PRIVY_APP_ID: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "privy app id"),
  PRIVY_VERIFICATION_KEY: pem,
  ALLOWED_ORIGINS: origins,
  RATE_IDENTITY_PER_DAY: count,
  RATE_IDENTITY_PER_MINUTE: count,
  RATE_ADDRESS_PER_DAY: count,
  RATE_IP_PER_DAY: count,
  MAX_FEE_GWEI: maxFee,
  MIN_DEADLINE_MARGIN_S: margin,
});

const senderSchema = z.object({
  FAB_ADDRESS: address,
  CHAIN_ID: envSchema.shape.CHAIN_ID,
  RPC_URLS: rpcUrls,
  MAX_FEE_GWEI: maxFee,
  MIN_DEADLINE_MARGIN_S: margin,
  // One predicate, because zod runs every refinement even after an earlier check failed.
  RELAY_PRIVATE_KEY: z
    .string()
    .refine((v) => /^0x[0-9a-fA-F]{64}$/.test(v) && BigInt(v) !== 0n, "key")
    .transform((v) => v as Hex),
});

/**
 * Checks every setting the request path needs. Throws RelayError UNAVAILABLE ("config") when any is
 * missing or malformed. The error never carries a value from the environment.
 */
export function loadConfig(env: Record<string, unknown>): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new RelayError("UNAVAILABLE", "config");
  const e = parsed.data;
  return {
    fabAddress: e.FAB_ADDRESS,
    chainId: e.CHAIN_ID,
    rpcUrls: e.RPC_URLS,
    privyAppId: e.PRIVY_APP_ID,
    privyVerificationKey: e.PRIVY_VERIFICATION_KEY,
    allowedOrigins: e.ALLOWED_ORIGINS,
    limits: {
      identityPerDay: e.RATE_IDENTITY_PER_DAY,
      identityPerMinute: e.RATE_IDENTITY_PER_MINUTE,
      addressPerDay: e.RATE_ADDRESS_PER_DAY,
      ipPerDay: e.RATE_IP_PER_DAY,
    },
    maxFeePerGas: e.MAX_FEE_GWEI,
    minDeadlineMarginS: e.MIN_DEADLINE_MARGIN_S ?? 60,
  };
}

/**
 * Whether free tape-outs are served at all. Only the exact string "true" opens the path: a missing,
 * misspelt or differently written value keeps it shut.
 */
export function freePathOpen(env: Record<string, unknown>): boolean {
  return env.FREE_PATH_OPEN === "true";
}

/**
 * Checks the settings the sender needs, including the relay key. Throws RelayError UNAVAILABLE
 * ("config") on any problem, without the key or any other value in the error.
 */
export function loadSenderConfig(env: Record<string, unknown>): SenderConfig {
  const parsed = senderSchema.safeParse(env);
  if (!parsed.success) throw new RelayError("UNAVAILABLE", "config");
  const e = parsed.data;
  return {
    fabAddress: e.FAB_ADDRESS,
    chainId: e.CHAIN_ID,
    rpcUrls: e.RPC_URLS,
    maxFeePerGas: e.MAX_FEE_GWEI,
    minDeadlineMarginS: e.MIN_DEADLINE_MARGIN_S ?? 60,
    relayKey: e.RELAY_PRIVATE_KEY,
  };
}
