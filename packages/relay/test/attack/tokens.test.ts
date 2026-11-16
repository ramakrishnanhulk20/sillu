// Attacks on who the relay believes is asking (R1, R2): forged, confused and misused Privy tokens,
// and linked wallets that were never linked. Each test builds the forgery an attacker could really
// build, without Privy's signing key, and asserts it is refused. Run against a stand-in for Privy
// whose key list is served to the relay exactly as Privy's would be. Does not cover a token Privy
// itself signs for an attacker (many accounts for one person are a named non-goal), Privy's own
// rules on which wallets a user may link, or Privy's allowed origins (W2), which live in its dashboard.
import { describe, expect, it } from "vitest";
import { SignJWT, exportJWK, generateKeyPair, type JWTPayload } from "jose";
import { loadConfig } from "../../src/config";
import { RelayError } from "../../src/errors";
import { privyJwksUrl, verifyPrivy } from "../../src/privy";
import { calls, json, routeFetch } from "../helpers/fetch";
import { fakePrivy, tokens, type FakePrivy } from "../helpers/privy";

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

const VICTIM_WALLET = "0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c";

// Each test uses its own app id, so a key list cached for one test never answers for another.
let n = 0;
async function setup() {
  const appId = `privy-attack-${++n}`;
  const privy = await fakePrivy(appId);
  const cfg = loadConfig({ ...baseEnv, PRIVY_APP_ID: appId });
  const url = privyJwksUrl(appId);
  routeFetch({ [url]: () => json(privy.jwks) });
  return { privy, cfg, url };
}

const headersOf = (access: string, identity: string) => new Headers({ authorization: `Bearer ${access}`, "privy-id-token": identity });

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof RelayError ? `${err.code}:${err.reason}` : "THREW_OTHER";
  }
  return "PASSED";
}

const refusedAsForged = (o: string) => expect(o.startsWith("UNAUTHORIZED:")).toBe(true);

const b64 = (v: unknown) =>
  btoa(JSON.stringify(v))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const linked = (address: string) => JSON.stringify([{ type: "wallet", address, chain_type: "ethereum" }]);

function claims(privy: FakePrivy, kind: "access" | "identity", sub = "did:privy:attacker"): JWTPayload {
  const now = Math.floor(Date.now() / 1000);
  const base = { sub, iss: "privy.io", aud: privy.appId, iat: now, exp: now + 3600 };
  return kind === "access" ? { ...base, sid: "session-forged" } : { ...base, linked_accounts: linked(VICTIM_WALLET) };
}

describe("a forged token", () => {
  it("signed with HS256, using Privy's public key as the shared secret in every form it is published", async () => {
    const { privy, cfg } = await setup();
    const jwk = privy.jwks.keys[0]!;
    const raw = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const point = new Uint8Array([4, ...raw(jwk.x!), ...raw(jwk.y!)]);
    const secrets = [
      new TextEncoder().encode(privy.pem),
      new TextEncoder().encode(privy.pem.trim()),
      new TextEncoder().encode(JSON.stringify(jwk)),
      new TextEncoder().encode(JSON.stringify(privy.jwks)),
      point,
      raw(jwk.x!),
    ];
    const genuine = await tokens(privy, { sub: "did:privy:attacker", wallets: [VICTIM_WALLET] });
    for (const secret of secrets) {
      const sign = (c: JWTPayload) => new SignJWT(c).setProtectedHeader({ alg: "HS256", typ: "JWT", kid: privy.kid }).sign(secret);
      const access = await sign(claims(privy, "access"));
      const identity = await sign(claims(privy, "identity"));
      refusedAsForged(await outcome(verifyPrivy(headersOf(access, identity), cfg)));
      refusedAsForged(await outcome(verifyPrivy(headersOf(access, genuine.identity), cfg)));
      refusedAsForged(await outcome(verifyPrivy(headersOf(genuine.access, identity), cfg)));
    }
  });

  it("with no signature at all, as alg none in three spellings", async () => {
    const { privy, cfg } = await setup();
    const genuine = await tokens(privy, { sub: "did:privy:attacker", wallets: [] });
    for (const alg of ["none", "None", "NONE"]) {
      const head = b64({ alg, typ: "JWT", kid: privy.kid });
      for (const tail of ["", "AA", b64("sig")]) {
        const identity = `${head}.${b64(claims(privy, "identity"))}.${tail}`;
        const access = `${head}.${b64(claims(privy, "access"))}.${tail}`;
        refusedAsForged(await outcome(verifyPrivy(headersOf(genuine.access, identity), cfg)));
        refusedAsForged(await outcome(verifyPrivy(headersOf(access, genuine.identity), cfg)));
      }
    }
  });

  it("signed by the attacker's own key, carried inside the token's header or named by a borrowed kid", async () => {
    const { privy, cfg, url } = await setup();
    const mine = await generateKeyPair("ES256", { extractable: true });
    const myJwk = await exportJWK(mine.publicKey);
    const headers: Record<string, unknown>[] = [
      { jwk: myJwk },
      { jwk: { ...myJwk, kid: privy.kid } },
      { jku: "https://evil.test/jwks.json" },
      { x5u: "https://evil.test/cert.pem" },
      { kid: "../../../../evil/jwks.json" },
      { kid: "https://evil.test/jwks.json" },
    ];
    for (const header of headers) {
      const t = await tokens(privy, { sub: "did:privy:attacker", wallets: [VICTIM_WALLET], signWith: mine.privateKey, header });
      refusedAsForged(await outcome(verifyPrivy(headersOf(t.access, t.identity), cfg)));
    }
    expect(calls.every((c) => c === url)).toBe(true);
  });

  it("naming key ids the key list does not hold cannot make the relay refetch it more than once", async () => {
    const { privy, cfg, url } = await setup();
    const good = await tokens(privy, { wallets: [VICTIM_WALLET] });
    expect(await outcome(verifyPrivy(headersOf(good.access, good.identity), cfg))).toBe("PASSED");
    for (let i = 0; i < 12; i++) {
      const t = await tokens(privy, { wallets: [VICTIM_WALLET], kid: `no-such-key-${i}` });
      refusedAsForged(await outcome(verifyPrivy(headersOf(t.access, t.identity), cfg)));
    }
    expect(calls.filter((c) => c === url).length).toBeLessThanOrEqual(2);
    expect(await outcome(verifyPrivy(headersOf(good.access, good.identity), cfg))).toBe("PASSED");
  });
});

describe("a genuine token used where it does not belong", () => {
  it("one token in both headers, or the two swapped", async () => {
    const { privy, cfg } = await setup();
    const t = await tokens(privy, { wallets: [VICTIM_WALLET] });
    refusedAsForged(await outcome(verifyPrivy(headersOf(t.access, t.access), cfg)));
    refusedAsForged(await outcome(verifyPrivy(headersOf(t.identity, t.identity), cfg)));
    refusedAsForged(await outcome(verifyPrivy(headersOf(t.identity, t.access), cfg)));
  });

  it("assumption, not attack: only the session id claim tells an access token from an identity token", async () => {
    // Nobody but Privy can sign this token. It carries both a session id and linked accounts, and
    // the relay takes it in both headers: the day Privy's identity tokens carry a session id, the
    // check that keeps an identity token from standing in for an access token stops checking.
    const { privy, cfg } = await setup();
    const both = await new SignJWT({ ...claims(privy, "identity"), sid: "session-1" })
      .setProtectedHeader({ alg: "ES256", typ: "JWT", kid: privy.kid })
      .sign(privy.privateKey);
    expect(await outcome(verifyPrivy(headersOf(both, both), cfg))).toBe("PASSED");
  });

  it("issued for another app, by another issuer, not yet valid, or without an expiry", async () => {
    const { privy, cfg } = await setup();
    const sign = (c: JWTPayload) => new SignJWT(c).setProtectedHeader({ alg: "ES256", typ: "JWT", kid: privy.kid }).sign(privy.privateKey);
    const good = await tokens(privy, { sub: "did:privy:attacker", wallets: [VICTIM_WALLET] });
    const now = Math.floor(Date.now() / 1000);
    const bad: JWTPayload[] = [
      { ...claims(privy, "access"), aud: "another-privy-app" },
      { ...claims(privy, "access"), aud: `${privy.appId}x` },
      { ...claims(privy, "access"), aud: "" },
      { ...claims(privy, "access"), iss: "https://privy.io" },
      { ...claims(privy, "access"), iss: "privy.io/" },
      { ...claims(privy, "access"), iss: "auth.privy.io" },
      { ...claims(privy, "access"), nbf: now + 600 },
      { ...claims(privy, "access"), exp: undefined },
      { ...claims(privy, "access"), exp: now - 6 },
      { ...claims(privy, "access"), iat: undefined },
      { ...claims(privy, "access"), sub: "" },
      { ...claims(privy, "access"), sub: "x".repeat(257) },
      { ...claims(privy, "access"), sid: "" },
      { ...claims(privy, "access"), sid: 7 },
    ];
    for (const c of bad) {
      refusedAsForged(await outcome(verifyPrivy(headersOf(await sign(c), good.identity), cfg)));
    }
  });

  it("malformed or oversize, in the header it arrives in", async () => {
    const { privy, cfg } = await setup();
    const t = await tokens(privy, { wallets: [VICTIM_WALLET] });
    const shapes: Array<[string, string]> = [
      [`Bearer  ${t.access}`, t.identity],
      [`bearer ${t.access}`, t.identity],
      [`Bearer ${t.access} ${t.access}`, t.identity],
      [`Basic ${t.access}`, t.identity],
      [t.access, t.identity],
      [`Bearer ${t.access}`, `${t.identity}.`],
      [`Bearer ${t.access}`, `${t.identity}=`],
      [`Bearer ${"a".repeat(8200)}.${"b".repeat(8200)}.c`, t.identity],
      [`Bearer ${t.access}`, `${"a".repeat(8200)}.${"b".repeat(8200)}.c`],
    ];
    for (const [authorization, identity] of shapes) {
      const o = await outcome(verifyPrivy(new Headers({ authorization, "privy-id-token": identity }), cfg));
      refusedAsForged(o);
    }
  });
});

describe("a wallet that was never linked", () => {
  it("cannot be slipped into linked accounts in any shape but Privy's own", async () => {
    const { privy, cfg } = await setup();
    const shapes: unknown[] = [
      JSON.stringify({ type: "wallet", address: VICTIM_WALLET, chain_type: "ethereum" }),
      JSON.stringify([[{ type: "wallet", address: VICTIM_WALLET, chain_type: "ethereum" }]]),
      JSON.stringify([{ __proto__: null, wallet: { type: "wallet", address: VICTIM_WALLET, chain_type: "ethereum" } }]),
      `[{"__proto__":{"type":"wallet","address":"${VICTIM_WALLET}","chain_type":"ethereum"}}]`,
      JSON.stringify([{ type: "Wallet", address: VICTIM_WALLET, chain_type: "ethereum" }]),
      JSON.stringify([{ type: "wallet", address: VICTIM_WALLET, chain_type: "Ethereum" }]),
      JSON.stringify([{ type: "wallet", address: VICTIM_WALLET }]),
      JSON.stringify([{ type: "smart_wallet", address: VICTIM_WALLET, chain_type: "ethereum" }]),
      JSON.stringify([{ type: "cross_app", embedded_wallets: [{ address: VICTIM_WALLET }], smart_wallets: [{ address: VICTIM_WALLET }] }]),
      JSON.stringify([{ type: "wallet", address: ` ${VICTIM_WALLET}`, chain_type: "ethereum" }]),
      JSON.stringify([{ type: "wallet", address: VICTIM_WALLET.replace("0x", "0X"), chain_type: "ethereum" }]),
      JSON.stringify([{ type: "wallet", address: [VICTIM_WALLET], chain_type: "ethereum" }]),
      JSON.stringify([{ type: ["wallet"], address: VICTIM_WALLET, chain_type: "ethereum" }]),
      JSON.stringify([null, 7, "wallet", VICTIM_WALLET]),
    ];
    for (const linkedAccounts of shapes) {
      const t = await tokens(privy, { sub: "did:privy:attacker", linkedAccounts });
      const p = verifyPrivy(headersOf(t.access, t.identity), cfg);
      const o = await outcome(p);
      if (o === "PASSED") expect((await p).wallets.has(VICTIM_WALLET)).toBe(false);
      else refusedAsForged(o);
    }
  });

  it("is not read from a claim that is not Privy's string, or from a list too long to be one user's", async () => {
    const { privy, cfg } = await setup();
    const asArray = [{ type: "wallet", address: VICTIM_WALLET, chain_type: "ethereum" }];
    const tooMany = JSON.stringify(Array.from({ length: 51 }, () => asArray[0]));
    for (const linkedAccounts of [asArray, { 0: asArray[0] }, 7, true, tooMany]) {
      const t = await tokens(privy, { sub: "did:privy:attacker", linkedAccounts });
      refusedAsForged(await outcome(verifyPrivy(headersOf(t.access, t.identity), cfg)));
    }
  });

  it("is not lent by another user's identity token", async () => {
    const { privy, cfg } = await setup();
    const attacker = await tokens(privy, { sub: "did:privy:attacker", wallets: [] });
    const victim = await tokens(privy, { sub: "did:privy:victim", wallets: [VICTIM_WALLET] });
    expect(await outcome(verifyPrivy(headersOf(attacker.access, victim.identity), cfg))).toBe("UNAUTHORIZED:sub_mismatch");
    expect(await outcome(verifyPrivy(headersOf(victim.access, attacker.identity), cfg))).toBe("UNAUTHORIZED:sub_mismatch");
  });
});
