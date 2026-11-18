// Attacks on the relay's rate limits and on what keeps it closed (R1, R2, R4, S2 as the relay sees
// it), run through the whole Worker and its Durable Objects against a stand-in for Privy and a fake
// chain that keeps the Fab's free-path rules. Tests under "documented limits" carry out abuse the
// threat model names as limited, not prevented, and assert exactly how far it goes; every other test
// asserts a refusal. The pool's limits are small (identity 6 a day and 3 a minute, wallet 4 a day,
// client address 5 a day); production's are in wrangler.jsonc. Does not cover Cloudflare's own
// network: CF-Connecting-IP is set by the test here and by Cloudflare in production, and whether a
// client can get a forged one past Cloudflare cannot be tested on this machine.
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Address } from "viem";
import type { RelayEnv } from "../../src/env";
import worker from "../../src/index";
import { privyJwksUrl } from "../../src/privy";
import { FakeChain, FAB } from "../helpers/chain";
import { freshSender } from "../helpers/sender";
import { json, routeFetch } from "../helpers/fetch";
import { fakePrivy, type FakePrivy } from "../helpers/privy";
import { freeBody, freeHeaders, newLearner, RELAY_URL, type FreeRequestOptions } from "../helpers/request";

const e = env as unknown as RelayEnv & { TEST_RELAY_ADDRESS: Address };
const self = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
const RPC = ["https://rpc.test.invalid/", "https://rpc2.test.invalid/"];
let privy: FakePrivy;
let chain: FakeChain;

beforeAll(async () => {
  privy = await fakePrivy("sillu-test-app");
});

beforeEach(async () => {
  await freshSender(e);
  chain = new FakeChain(e.TEST_RELAY_ADDRESS);
  const rpc = (_u: string, r: Request) => chain.respond(r);
  routeFetch({ [privyJwksUrl(privy.appId)]: () => json(privy.jwks), [RPC[0]!]: rpc, [RPC[1]!]: rpc });
});

const opts = (o: Partial<FreeRequestOptions> = {}): FreeRequestOptions => ({ privy, learner: newLearner(), fab: FAB, ...o });

interface Answer {
  status: number;
  error: string | undefined;
  reason: string | undefined;
}

async function send(request: Request, override?: Record<string, unknown>): Promise<Answer> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  let res: Response;
  try {
    res = override === undefined ? await self.fetch(request) : await worker.fetch(request, { ...e, ...override } as RelayEnv);
  } finally {
    spy.mockRestore();
  }
  const body = (await res.json()) as { error?: string };
  const line = lines.map((l) => JSON.parse(l) as { reason?: string; route?: string }).find((l) => l.route !== undefined);
  return { status: res.status, error: body.error, reason: line?.reason };
}

async function post(o: FreeRequestOptions, extraHeaders: Record<string, string> = {}): Promise<Request> {
  return new Request(RELAY_URL, { method: "POST", headers: { ...(await freeHeaders(o)), ...extraHeaders }, body: JSON.stringify(await freeBody(o)) });
}

describe("the client address limit", () => {
  // No lesson is free on the fake chain here, so every request that gets past the limits stops at
  // the chain check with NOT_FREE and nothing is sent.
  it("is not moved by any forwarding header a client can set", async () => {
    chain.free.clear();
    const spoof = (i: number) => ({
      "x-forwarded-for": `10.0.0.${i}`,
      "x-real-ip": `10.0.1.${i}`,
      "true-client-ip": `10.0.2.${i}`,
      "x-client-ip": `10.0.3.${i}`,
      "x-cluster-client-ip": `10.0.4.${i}`,
      forwarded: `for=10.0.5.${i}`,
      "fastly-client-ip": `10.0.6.${i}`,
      "cf-connecting-ipv6": `2001:db8:5::${i}`,
      "cf-pseudo-ipv4": `10.0.7.${i}`,
    });
    for (let i = 1; i <= 5; i++) {
      expect(await send(await post(opts({ ip: "203.0.113.50" }), spoof(i)))).toMatchObject({ status: 403, error: "NOT_FREE" });
    }
    expect(await send(await post(opts({ ip: "203.0.113.50" }), spoof(6)))).toMatchObject({ status: 429, error: "RATE_LIMITED", reason: "limit:ip4" });
  });

  it("counts every way of writing one IPv4 address as that address", async () => {
    chain.free.clear();
    const forms = ["203.0.113.60", "::ffff:203.0.113.60", "::FFFF:203.0.113.60", "0:0:0:0:0:ffff:cb00:713c", "0000:0000:0000:0000:0000:ffff:203.0.113.60"];
    for (const ip of forms) {
      expect(await send(await post(opts({ ip })))).toMatchObject({ status: 403, error: "NOT_FREE" });
    }
    expect(await send(await post(opts({ ip: "203.0.113.60" })))).toMatchObject({ status: 429, reason: "limit:ip4" });
  });

  it("fails closed on an address header it cannot read as exactly one address", async () => {
    for (const ip of ["203.0.113.61, 198.51.100.9", "203.0.113.61 198.51.100.9", "unknown", "203.0.113.61:443", "2001:db8::/64", "203.0.113.256", ""]) {
      expect(await send(await post(opts({ ip })))).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "client_ip" });
    }
    expect(await send(await post(opts({ ip: null })))).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "client_ip" });
    expect(chain.sent).toHaveLength(0);
  });
});

describe("the identity and wallet limits", () => {
  it("let at most three of eight requests through when one learner sends them in the same moment", async () => {
    chain.free.clear();
    const learner = newLearner();
    const requests = await Promise.all(Array.from({ length: 8 }, () => post(opts({ learner }))));
    const answers = await Promise.all(requests.map((r) => send(r)));
    expect(answers.filter((a) => a.status !== 429).length).toBeLessThanOrEqual(3);
    expect(answers.filter((a) => a.status === 429).length).toBeGreaterThanOrEqual(5);
  });

  it("cannot be used up for a learner by someone replaying that learner's signed request", async () => {
    const victim = newLearner();
    const victimBody = JSON.stringify(await freeBody(opts({ learner: victim })));
    const attacker = newLearner();
    const attackerHeaders = await freeHeaders(opts({ learner: attacker, ip: victim.ip }));
    for (let i = 0; i < 6; i++) {
      const replay = new Request(RELAY_URL, { method: "POST", headers: attackerHeaders, body: victimBody });
      expect(await send(replay)).toMatchObject({ status: 403, error: "WALLET_NOT_LINKED" });
    }
    expect(chain.sent).toHaveLength(0);
    expect(chain.usedOf(victim.account.address, 1n)).toBe(0n);

    const own = new Request(RELAY_URL, { method: "POST", headers: await freeHeaders(opts({ learner: victim })), body: victimBody });
    expect(await send(own)).toMatchObject({ status: 200 });
    expect(chain.usedOf(victim.account.address, 1n)).toBe(1n);
  });

  it("stop one identity that signs with many wallets, and one wallet shared by many identities", async () => {
    chain.free.clear();
    const identity = newLearner();
    const roomy = { RATE_IDENTITY_PER_MINUTE: "50" };
    for (let i = 0; i < 6; i++) {
      const wallet = newLearner().account;
      const o = opts({ learner: { ...identity, account: wallet }, ip: `198.51.77.${i + 1}` });
      expect(await send(await post(o), roomy)).toMatchObject({ status: 403, error: "NOT_FREE" });
    }
    const seventh = opts({ learner: { ...identity, account: newLearner().account }, ip: "198.51.77.99" });
    expect(await send(await post(seventh), roomy)).toMatchObject({ status: 429, reason: "limit:id" });
  });
});

describe("what keeps the relay closed", () => {
  // The relay was deployed on 16 November with ALLOWED_ORIGINS set to https://sillu.invalid, and
  // the note beside that setting said every free tape-out is refused with FORBIDDEN_ORIGIN until
  // the site exists. An Origin header is whatever the client writes. A script that writes that
  // one, with a Privy sign-in for the app and a signed design, was served. The relay is now closed
  // by FREE_PATH_OPEN, and this environment is closed the way the deployed relay is.
  it("is not the origin setting: a script naming the placeholder origin is refused", async () => {
    const closed = { ALLOWED_ORIGINS: "https://sillu.invalid", FREE_PATH_OPEN: "false" };
    const fromABrowser = await send(await post(opts({ origin: "https://some-other-site.example" })), closed);
    expect(fromABrowser).toMatchObject({ status: 503, error: "FREE_PATH_CLOSED" });

    const fromAScript = await send(await post(opts({ origin: "https://sillu.invalid" })), closed);
    expect(chain.sent).toHaveLength(0);
    expect(chain.methods).toEqual([]);
    expect(fromAScript).toMatchObject({ status: 503, error: "FREE_PATH_CLOSED" });
  });

  it("is the Fab: with no relay named on chain, the same script gets nothing sent", async () => {
    chain.relay = "0x0000000000000000000000000000000000000000";
    const closed = { ALLOWED_ORIGINS: "https://sillu.invalid" };
    expect(await send(await post(opts({ origin: "https://sillu.invalid" })), closed)).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "relay_not_set" });
    chain.relay = e.TEST_RELAY_ADDRESS;
    chain.dailyCap = 0n;
    expect(await send(await post(opts({ origin: "https://sillu.invalid" })), closed)).toMatchObject({ status: 429, error: "DAILY_CAP" });
    expect(chain.sent).toHaveLength(0);
  });
});

describe("documented limits", () => {
  it("a caller with many IPv6 /64 blocks is not held by the client address limit", async () => {
    chain.free.clear();
    for (let i = 1; i <= 8; i++) {
      expect(await send(await post(opts({ ip: `2001:db8:77:${i}::1` })))).toMatchObject({ status: 403, error: "NOT_FREE" });
    }
  });

  it("requests without a valid sign-in are answered one by one and never counted against their address", async () => {
    let limiterCalls = 0;
    const counting = {
      getByName: (name: string) => {
        limiterCalls++;
        return e.RATE_LIMITER.getByName(name);
      },
    };
    const other = await fakePrivy("sillu-test-app", "forged-key");
    for (let i = 0; i < 25; i++) {
      const o = i % 2 === 0 ? opts({ ip: "203.0.113.77", noTokens: true }) : opts({ ip: "203.0.113.77", token: { signWith: other.privateKey } });
      expect(await send(await post(o), { RATE_LIMITER: counting })).toMatchObject({ status: 401, error: "UNAUTHORIZED" });
    }
    expect(limiterCalls).toBe(0);
    expect(chain.methods).toEqual([]);
  });

  it("every anonymous health check costs one call to the RPC endpoint", async () => {
    for (let i = 0; i < 10; i++) {
      const res = await self.fetch(new Request("https://relay.test/v1/health"));
      expect(res.status).toBe(200);
      await res.text();
    }
    expect(chain.methods.filter((m) => m === "eth_chainId")).toHaveLength(10);
  });

  it("one client address with enough sign-ins can use up a day's free cap that is no larger than its own limit", async () => {
    chain.dailyCap = 5n;
    for (let i = 0; i < 5; i++) {
      expect(await send(await post(opts({ ip: "198.18.0.7" })))).toMatchObject({ status: 200 });
    }
    expect(chain.chipsToday).toBe(5n);
    expect(await send(await post(opts({ ip: "192.0.2.200" })))).toMatchObject({ status: 429, error: "DAILY_CAP" });
  });
});
