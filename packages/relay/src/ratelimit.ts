import { DurableObject } from "cloudflare:workers";
import ipaddr from "ipaddr.js";
import type { Address } from "viem";
import type { Config } from "./config";
import type { RelayEnv } from "./env";
import { RelayError, withTimeout } from "./errors";

/** One sliding window: at most `max` hits in any `ms` milliseconds. */
export interface Window {
  ms: number;
  max: number;
}

/** What one hit came to. Returned rather than thrown, so a refusal never surfaces as an RPC error. */
export type HitResult = "ok" | "full" | "invalid";

const DAY = 86_400_000;
const MINUTE = 60_000;
const STORE_TIMEOUT_MS = 3_000;

/**
 * One counter key, one object. The check and the increment run in one synchronous call with no await
 * in between, so two requests landing together cannot both take the last slot. Storage is SQLite: a
 * row per accepted hit, pruned past the longest window, so it never holds more than `max` rows.
 */
export class RateLimiter extends DurableObject<RelayEnv> {
  constructor(ctx: DurableObjectState, env: RelayEnv) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER NOT NULL)");
  }

  /**
   * Records a hit if every window still has room.
   * @param windows One to four windows, each up to a week long, each allowing 1 to 100,000 hits.
   * @returns "ok" when the hit was recorded, "full" when a window is full (nothing is recorded), and
   *          "invalid" for malformed windows, which the caller treats as a store failure.
   */
  hit(windows: Window[]): HitResult {
    if (
      !Array.isArray(windows) ||
      windows.length < 1 ||
      windows.length > 4 ||
      !windows.every((w) => Number.isInteger(w.ms) && w.ms > 0 && w.ms <= 7 * DAY && Number.isInteger(w.max) && w.max > 0 && w.max <= 100_000)
    ) {
      return "invalid";
    }
    const now = Date.now();
    const longest = Math.max(...windows.map((w) => w.ms));
    const sql = this.ctx.storage.sql;
    return this.ctx.storage.transactionSync((): HitResult => {
      sql.exec("DELETE FROM hits WHERE at <= ?", now - longest);
      for (const w of windows) {
        const { n } = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM hits WHERE at > ?", now - w.ms).one();
        if (n >= w.max) return "full";
      }
      sql.exec("INSERT INTO hits (at) VALUES (?)", now);
      return "ok";
    });
  }

  /** Answers true, for the health check. */
  ping(): boolean {
    return true;
  }
}

/**
 * The client address the platform set, as a counter key. IPv4 counts per address. IPv6 counts per
 * /64, the block one subscriber is usually given, so rotating inside it does not reset the count.
 * An IPv4 address written inside IPv6 counts as the IPv4 address. Covers spoofing through request
 * headers (only CF-Connecting-IP is read, which Cloudflare sets) and /64 rotation; does not cover a
 * caller with many /64s or many IPv4 addresses.
 * @throws RelayError UNAVAILABLE when the header is missing or not an address.
 */
export function clientIpKey(header: string | null): string {
  if (header === null || !ipaddr.isValid(header.trim())) throw new RelayError("UNAVAILABLE", "client_ip");
  const ip = ipaddr.process(header.trim());
  if (ip.kind() === "ipv4") return `ip4:${ip.toNormalizedString()}`;
  const parts = (ip as ipaddr.IPv6).parts.slice(0, 4).map((p) => p.toString(16));
  return `ip6:${parts.join(":")}::/64`;
}

/**
 * The outer limit: Cloudflare's rate-limit binding, at most 60 requests a minute per client address
 * (IPv6 per /64), on every route, before any sign-in check or outside call. It is approximate and
 * counted per Cloudflare location, which is enough to keep anonymous traffic from costing RPC calls
 * and key-list fetches; the exact limits per identity, wallet and address are the RateLimiter's. An
 * address that cannot be read shares one counter, so leaving the header out buys no extra room.
 * @throws RelayError RATE_LIMITED ("limit:ip_minute") over the limit; UNAVAILABLE ("ip_limit") when
 *         the binding is missing, fails, gives no clear answer or takes longer than three seconds.
 */
export async function enforceIpMinuteLimit(env: RelayEnv, header: string | null): Promise<void> {
  let key: string;
  try {
    key = clientIpKey(header);
  } catch {
    key = "unreadable";
  }
  let outcome: unknown;
  try {
    outcome = await withTimeout(Promise.resolve(env.IP_MINUTE_LIMIT.limit({ key })), STORE_TIMEOUT_MS, "ip_limit");
  } catch {
    throw new RelayError("UNAVAILABLE", "ip_limit");
  }
  const success = (outcome as { success?: unknown } | null)?.success;
  if (typeof success !== "boolean") throw new RelayError("UNAVAILABLE", "ip_limit");
  if (!success) throw new RelayError("RATE_LIMITED", "limit:ip_minute");
}

/** A short, stable stand-in for a Privy user id, for counter keys and log lines. */
export async function hashSub(sub: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub)));
  return [...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Counts this request against the signed-in identity, the signing wallet and the client address
 * (R1). Each key is its own object, so the three are checked at once. A hit counts on every key
 * even when another key refuses, which only ever errs towards refusing.
 * @throws RelayError RATE_LIMITED when any window is full; UNAVAILABLE when the store fails or takes
 *         longer than three seconds (R5).
 */
export async function enforceRateLimits(env: RelayEnv, cfg: Config, subHash: string, signer: Address, ipKey: string): Promise<void> {
  const l = cfg.limits;
  const checks: Array<[string, Window[]]> = [
    [`id:${subHash}`, [{ ms: DAY, max: l.identityPerDay }, { ms: MINUTE, max: l.identityPerMinute }]],
    [`addr:${signer.toLowerCase()}`, [{ ms: DAY, max: l.addressPerDay }]],
    [ipKey, [{ ms: DAY, max: l.ipPerDay }]],
  ];
  const results = await Promise.allSettled(
    checks.map(([name, windows]) => withTimeout(Promise.resolve(env.RATE_LIMITER.getByName(name).hit(windows)), STORE_TIMEOUT_MS, "store")),
  );
  if (results.some((r) => r.status === "rejected" || (r.value !== "ok" && r.value !== "full"))) {
    throw new RelayError("UNAVAILABLE", "store");
  }
  const full = results.findIndex((r) => r.status === "fulfilled" && r.value === "full");
  if (full !== -1) throw new RelayError("RATE_LIMITED", `limit:${checks[full]![0].split(":")[0]}`);
}
