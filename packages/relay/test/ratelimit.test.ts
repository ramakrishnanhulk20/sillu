// Covers the RateLimiter object, the client address key and enforceRateLimits. The three limits are
// also hit through the whole Worker in route.test.ts. Does not cover a window sliding open again
// with time, since the object reads its own clock and the test cannot move it.
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import type { RelayEnv } from "../src/env";
import { RelayError } from "../src/errors";
import { clientIpKey, enforceRateLimits, RateLimiter } from "../src/ratelimit";

const e = env as unknown as RelayEnv;
const cfg = loadConfig(e);
const DAY = 86_400_000;

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof RelayError ? err.code : "THREW_OTHER";
  }
  return "PASSED";
}

describe("RateLimiter", () => {
  it("lets exactly max hits through when they all land at once", async () => {
    const stub = e.RATE_LIMITER.getByName("unit:concurrent");
    const results = await Promise.all(Array.from({ length: 10 }, () => stub.hit([{ ms: DAY, max: 3 }])));
    expect(results.filter((r) => r === "ok")).toHaveLength(3);
  });

  it("refuses once any of its windows is full, and records nothing for a refusal", async () => {
    const stub = e.RATE_LIMITER.getByName("unit:two-windows");
    const windows = [
      { ms: 60_000, max: 2 },
      { ms: DAY, max: 5 },
    ];
    expect(await stub.hit(windows)).toBe("ok");
    expect(await stub.hit(windows)).toBe("ok");
    for (let i = 0; i < 5; i++) expect(await stub.hit(windows)).toBe("full");
    const rows = await runInDurableObject(stub, (_o: RateLimiter, state) => state.storage.sql.exec("SELECT COUNT(*) AS n FROM hits").one().n);
    expect(rows).toBe(2);
  });

  it("answers invalid for malformed windows instead of guessing", async () => {
    const stub = e.RATE_LIMITER.getByName("unit:bad");
    for (const w of [[], [{ ms: 0, max: 1 }], [{ ms: DAY, max: 0 }], [{ ms: 8 * DAY, max: 1 }], [{ ms: 1.5, max: 1 }]]) {
      expect(await stub.hit(w)).toBe("invalid");
    }
  });
});

describe("clientIpKey", () => {
  it("groups IPv6 by /64 however it is written, and IPv4 by address", () => {
    expect(clientIpKey("2001:db8:1:2::1")).toBe(clientIpKey("2001:0db8:0001:0002:ffff:eeee:dddd:cccc"));
    expect(clientIpKey("2001:db8:1:2::1")).not.toBe(clientIpKey("2001:db8:1:3::1"));
    expect(clientIpKey("203.0.113.7")).toBe("ip4:203.0.113.7");
    expect(clientIpKey("::ffff:203.0.113.7")).toBe("ip4:203.0.113.7");
    expect(clientIpKey("203.0.113.7")).not.toBe(clientIpKey("203.0.113.8"));
  });

  it("refuses a missing or malformed address", () => {
    for (const h of [null, "", "not-an-ip", "203.0.113.7, 10.0.0.1"]) {
      expect(() => clientIpKey(h)).toThrowError(RelayError);
    }
  });
});

describe("enforceRateLimits", () => {
  const signer = "0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c";

  it("refuses with UNAVAILABLE when the store fails", async () => {
    const broken = {
      ...e,
      RATE_LIMITER: {
        getByName: () => ({ hit: () => Promise.reject(new Error("storage exploded")) }),
      },
    } as unknown as RelayEnv;
    expect(await codeOf(enforceRateLimits(broken, cfg, "sub-a", signer, "ip4:198.51.100.1"))).toBe("UNAVAILABLE");
  });

  it("refuses with UNAVAILABLE when the store does not answer within three seconds", async () => {
    const hung = { ...e, RATE_LIMITER: { getByName: () => ({ hit: () => new Promise(() => undefined) }) } } as unknown as RelayEnv;
    const started = Date.now();
    expect(await codeOf(enforceRateLimits(hung, cfg, "sub-b", signer, "ip4:198.51.100.2"))).toBe("UNAVAILABLE");
    expect(Date.now() - started).toBeGreaterThanOrEqual(2_900);
  });

  it("refuses with RATE_LIMITED once the identity's minute is used up", async () => {
    for (let i = 0; i < cfg.limits.identityPerMinute; i++) await enforceRateLimits(e, cfg, "sub-c", signer, `ip4:198.51.100.${10 + i}`);
    expect(await codeOf(enforceRateLimits(e, cfg, "sub-c", signer, "ip4:198.51.100.99"))).toBe("RATE_LIMITED");
  });
});
