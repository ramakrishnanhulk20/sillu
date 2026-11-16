// Covers loadConfig and loadSenderConfig: every setting refused when missing or malformed. Does not
// cover how the route answers a bad setting (route.test.ts) or the values Cloudflare really holds.
import { describe, expect, it } from "vitest";
import { generatePrivateKey } from "viem/accounts";
import { freePathOpen, loadConfig, loadSenderConfig } from "../src/config";
import { RelayError } from "../src/errors";

const good: Record<string, string> = {
  FAB_ADDRESS: "0x223A525F6C129A56049e91f1469E41474a0E9528",
  CHAIN_ID: "196",
  RPC_URLS: "https://xlayerrpc.okx.com, https://rpc.xlayer.tech",
  PRIVY_APP_ID: "clabcdefghijklmnop",
  ALLOWED_ORIGINS: "https://sillu.example",
  RATE_IDENTITY_PER_DAY: "12",
  RATE_IDENTITY_PER_MINUTE: "3",
  RATE_ADDRESS_PER_DAY: "12",
  RATE_IP_PER_DAY: "40",
  MAX_FEE_GWEI: "0.05",
};

function refuses(env: Record<string, unknown>, load = loadConfig) {
  try {
    load(env);
  } catch (err) {
    expect(err).toBeInstanceOf(RelayError);
    expect((err as RelayError).code).toBe("UNAVAILABLE");
    expect((err as RelayError).reason).toBe("config");
    return;
  }
  throw new Error("expected a refusal");
}

describe("loadConfig", () => {
  it("reads a complete environment", () => {
    const c = loadConfig(good);
    expect(c.chainId).toBe(196);
    expect(c.rpcUrls).toEqual(["https://xlayerrpc.okx.com", "https://rpc.xlayer.tech"]);
    expect(c.allowedOrigins.has("https://sillu.example")).toBe(true);
    expect(c.maxFeePerGas).toBe(50_000_000n);
    expect(c.limits).toEqual({ identityPerDay: 12, identityPerMinute: 3, addressPerDay: 12, ipPerDay: 40 });
    expect(c.privyVerificationKey).toBeUndefined();
    expect(c.minDeadlineMarginS).toBe(60);
  });

  it("reads the deadline margin, from 10 seconds to an hour", () => {
    expect(loadConfig({ ...good, MIN_DEADLINE_MARGIN_S: "120" }).minDeadlineMarginS).toBe(120);
    expect(loadConfig({ ...good, MIN_DEADLINE_MARGIN_S: "10" }).minDeadlineMarginS).toBe(10);
    for (const v of ["0", "9", "3601", "60s", "-60", "1e2", " 60", ""]) refuses({ ...good, MIN_DEADLINE_MARGIN_S: v });
  });

  it("refuses when any setting is missing", () => {
    for (const key of Object.keys(good)) {
      const env = { ...good };
      delete env[key];
      refuses(env);
    }
  });

  it("refuses malformed values", () => {
    const bad: Array<[string, string]> = [
      ["FAB_ADDRESS", "0x123"],
      ["FAB_ADDRESS", "0x223a525f6c129a56049e91f1469e41474a0e9528".replace("a", "A")],
      ["CHAIN_ID", "0"],
      ["CHAIN_ID", "196x"],
      ["RPC_URLS", ""],
      ["RPC_URLS", "http://rpc.example.com"],
      ["RPC_URLS", "https://user:pass@rpc.example.com"],
      ["PRIVY_APP_ID", "app/../other"],
      ["ALLOWED_ORIGINS", "*"],
      ["ALLOWED_ORIGINS", "https://sillu.example/"],
      ["ALLOWED_ORIGINS", "https://SILLU.example"],
      ["ALLOWED_ORIGINS", "http://sillu.example"],
      ["RATE_IP_PER_DAY", "0"],
      ["RATE_IP_PER_DAY", "-1"],
      ["RATE_IP_PER_DAY", "1.5"],
      ["MAX_FEE_GWEI", "0"],
      ["MAX_FEE_GWEI", "500"],
      ["MAX_FEE_GWEI", "abc"],
      ["PRIVY_VERIFICATION_KEY", "not a pem"],
    ];
    for (const [key, value] of bad) refuses({ ...good, [key]: value });
  });

  it("accepts a pinned verification key written with escaped newlines", () => {
    const c = loadConfig({
      ...good,
      PRIVY_VERIFICATION_KEY: "-----BEGIN PUBLIC KEY-----\\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQc=\\n-----END PUBLIC KEY-----",
    });
    expect(c.privyVerificationKey).toBe("-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQc=\n-----END PUBLIC KEY-----");
  });

  it("allows plain http only on this machine", () => {
    expect(loadConfig({ ...good, RPC_URLS: "http://127.0.0.1:8546" }).rpcUrls).toEqual(["http://127.0.0.1:8546"]);
  });
});

describe("freePathOpen", () => {
  it("opens only on the exact string true", () => {
    expect(freePathOpen({ FREE_PATH_OPEN: "true" })).toBe(true);
    for (const v of [undefined, null, true, "", "false", "TRUE", "True", "1", "yes", " true", "true\n"]) {
      expect(freePathOpen({ FREE_PATH_OPEN: v })).toBe(false);
    }
  });
});

describe("loadSenderConfig", () => {
  const freshKey = generatePrivateKey();
  const senderGood = { ...good, RELAY_PRIVATE_KEY: freshKey };

  it("reads the key with the chain settings", () => {
    expect(loadSenderConfig(senderGood).relayKey).toBe(senderGood.RELAY_PRIVATE_KEY);
  });

  it("refuses a missing, short or zero key, and never names it", () => {
    for (const key of [undefined, "", "0x1234", `0x${"0".repeat(64)}`, senderGood.RELAY_PRIVATE_KEY.slice(2)]) {
      const env: Record<string, unknown> = { ...senderGood, RELAY_PRIVATE_KEY: key };
      try {
        loadSenderConfig(env);
        throw new Error("expected a refusal");
      } catch (err) {
        expect((err as RelayError).code).toBe("UNAVAILABLE");
        if (typeof key === "string" && key.length > 8) expect(String((err as Error).message)).not.toContain(key);
      }
    }
  });
});
