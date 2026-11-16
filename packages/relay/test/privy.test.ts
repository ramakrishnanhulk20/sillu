// Covers verifyPrivy: which key list it trusts, the claims it requires, how it reads linked wallets,
// and that a key list it cannot reach refuses. The plain refusals a learner can trigger (wrong
// audience, expired, another key) are also run through the whole Worker in route.test.ts. Does not
// cover Privy's real tokens: these are signed by a stand-in key in Privy's documented shape.
import { describe, expect, it } from "vitest";
import { SignJWT, generateKeyPair } from "jose";
import { loadConfig } from "../src/config";
import { RelayError } from "../src/errors";
import { privyJwksUrl, verifyPrivy } from "../src/privy";
import { calls, hang, json, routeFetch } from "./helpers/fetch";
import { fakePrivy, tokens } from "./helpers/privy";

const baseEnv = {
  FAB_ADDRESS: "0x223A525F6C129A56049e91f1469E41474a0E9528",
  CHAIN_ID: "196",
  RPC_URLS: "https://rpc.test.invalid",
  ALLOWED_ORIGINS: "https://sillu.test",
  RATE_IDENTITY_PER_DAY: "12",
  RATE_IDENTITY_PER_MINUTE: "3",
  RATE_ADDRESS_PER_DAY: "12",
  RATE_IP_PER_DAY: "40",
  MAX_FEE_GWEI: "0.05",
};

// Each test uses its own app id, so the key list cached for one test never answers for another.
let n = 0;
async function setup(extra: Record<string, string> = {}) {
  const appId = `privy-unit-${++n}`;
  const privy = await fakePrivy(appId);
  const cfg = loadConfig({ ...baseEnv, PRIVY_APP_ID: appId, ...extra });
  return { privy, cfg, url: privyJwksUrl(appId) };
}

const headersOf = (t: { access: string; identity: string }) =>
  new Headers({ authorization: `Bearer ${t.access}`, "privy-id-token": t.identity });

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof RelayError ? err.code : "THREW_OTHER";
  }
  return "PASSED";
}

const wallet = "0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c";

describe("verifyPrivy", () => {
  it("returns the user and their linked Ethereum wallets, fetching the key list once", async () => {
    const { privy, cfg, url } = await setup();
    routeFetch({ [url]: () => json(privy.jwks) });
    const t = await tokens(privy, { wallets: [wallet.toLowerCase() as `0x${string}`] });
    const id = await verifyPrivy(headersOf(t), cfg);
    await verifyPrivy(headersOf(t), cfg);
    expect(id.sub).toBe("did:privy:learner-1");
    expect([...id.wallets]).toEqual([wallet]);
    expect(calls).toEqual([url]);
  });

  it("fetches only the configured key list, whatever the token header names", async () => {
    const { privy, cfg, url } = await setup();
    const attacker = await fakePrivy(privy.appId, "attacker-key");
    const evil = "https://evil.test/jwks.json";
    routeFetch({ [url]: () => json(privy.jwks), [evil]: () => json(attacker.jwks) });
    const t = await tokens(attacker, { wallets: [wallet], header: { jku: evil, x5u: evil } });
    expect(await codeOf(verifyPrivy(headersOf(t), cfg))).toBe("UNAUTHORIZED");
    expect(calls.every((c) => c === url)).toBe(true);
  });

  it("refuses any algorithm but ES256", async () => {
    const { privy, cfg, url } = await setup();
    routeFetch({ [url]: () => json(privy.jwks) });
    const hs = await new SignJWT({ sub: "did:privy:x", sid: "s" })
      .setProtectedHeader({ alg: "HS256", kid: privy.kid })
      .setIssuer("privy.io")
      .setAudience(privy.appId)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("a shared secret that is long enough"));
    const none = `${btoa(JSON.stringify({ alg: "none" })).replace(/=/g, "")}.${btoa(JSON.stringify({ sub: "x" })).replace(/=/g, "")}.sig`;
    const t = await tokens(privy, { wallets: [wallet] });
    expect(await codeOf(verifyPrivy(headersOf({ access: hs, identity: t.identity }), cfg))).toBe("UNAUTHORIZED");
    expect(await codeOf(verifyPrivy(headersOf({ access: none, identity: t.identity }), cfg))).toBe("UNAUTHORIZED");
  });

  it("refuses an identity token presented as the access token", async () => {
    const { privy, cfg, url } = await setup();
    routeFetch({ [url]: () => json(privy.jwks) });
    const t = await tokens(privy, { wallets: [wallet] });
    expect(await codeOf(verifyPrivy(headersOf({ access: t.identity, identity: t.identity }), cfg))).toBe("UNAUTHORIZED");
  });

  it("counts only plain Ethereum wallets as linked", async () => {
    const { privy, cfg, url } = await setup();
    routeFetch({ [url]: () => json(privy.jwks) });
    const linkedAccounts = JSON.stringify([
      { type: "smart_wallet", address: wallet, smart_wallet_type: "kernel" },
      { type: "wallet", address: wallet, chain_type: "solana" },
      { type: "email", address: "learner@example.com" },
      { type: "wallet", address: "not an address", chain_type: "ethereum" },
    ]);
    const id = await verifyPrivy(headersOf(await tokens(privy, { linkedAccounts })), cfg);
    expect(id.wallets.size).toBe(0);
    const bad = await tokens(privy, { linkedAccounts: "{not json" });
    expect(await codeOf(verifyPrivy(headersOf(bad), cfg))).toBe("UNAUTHORIZED");
  });

  it("refuses when the key list answers with an error, garbage or not at all", async () => {
    for (const handler of [() => json({ error: "down" }, 500), () => new Response("<html>"), () => Promise.reject(new TypeError("network"))]) {
      const { privy, cfg, url } = await setup();
      routeFetch({ [url]: handler });
      const t = await tokens(privy, { wallets: [wallet] });
      expect(await codeOf(verifyPrivy(headersOf(t), cfg))).toBe("UNAVAILABLE");
    }
  });

  it("gives up on a key list that hangs after five seconds", async () => {
    const { privy, cfg, url } = await setup();
    routeFetch({ [url]: hang });
    const t = await tokens(privy, { wallets: [wallet] });
    const started = Date.now();
    expect(await codeOf(verifyPrivy(headersOf(t), cfg))).toBe("UNAVAILABLE");
    expect(Date.now() - started).toBeGreaterThanOrEqual(4_900);
  }, 15_000);

  it("verifies against a pinned key without fetching anything", async () => {
    const appId = `privy-unit-${++n}`;
    const privy = await fakePrivy(appId);
    const cfg = loadConfig({ ...baseEnv, PRIVY_APP_ID: appId, PRIVY_VERIFICATION_KEY: privy.pem });
    routeFetch({});
    const id = await verifyPrivy(headersOf(await tokens(privy, { wallets: [wallet] })), cfg);
    expect(id.wallets.has(wallet)).toBe(true);
    const other = await generateKeyPair("ES256");
    const forged = await tokens(privy, { wallets: [wallet], signWith: other.privateKey });
    expect(await codeOf(verifyPrivy(headersOf(forged), cfg))).toBe("UNAUTHORIZED");
    expect(calls).toEqual([]);
  });
});
