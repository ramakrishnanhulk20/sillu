// Covers the Worker end to end against a stand-in for Privy and a fake chain: one test for every
// refusal the relay makes, the success path, the health check, the free-path switch, the per-address
// minute limit and the log line. The minute limit here is miniflare's stand-in for Cloudflare's
// binding, which is exact; the real one is approximate and per location. Does not cover real
// Privy tokens, a real chain or Cloudflare's own network (CF-Connecting-IP is set by the test here,
// by Cloudflare in production): the fork test runs the success path against a real Fab.
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { generateKeyPair } from "jose";
import type { Address } from "viem";
import type { RelayEnv } from "../src/env";
import worker from "../src/index";
import { privyJwksUrl } from "../src/privy";
import { FakeChain, FAB } from "./helpers/chain";
import { freshSender } from "./helpers/sender";
import { calls, hang, json, routeFetch, type Handler } from "./helpers/fetch";
import { fakePrivy, type FakePrivy } from "./helpers/privy";
import { AND_GATE, freeBody, freeHeaders, freeRequest, newLearner, ORIGIN, RELAY_URL, type FreeRequestOptions } from "./helpers/request";

const e = env as unknown as RelayEnv & { TEST_RELAY_ADDRESS: Address };
// The Worker under test, as Cloudflare would call it.
const self = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
const RPC = ["https://rpc.test.invalid/", "https://rpc2.test.invalid/"];
let privy: FakePrivy;
let chain: FakeChain;

function routes(extra: Record<string, Handler> = {}): void {
  const rpc: Handler = (_u, r) => chain.respond(r);
  routeFetch({ [privyJwksUrl(privy.appId)]: () => json(privy.jwks), [RPC[0]!]: rpc, [RPC[1]!]: rpc, ...extra });
}

beforeAll(async () => {
  privy = await fakePrivy("sillu-test-app");
});

beforeEach(async () => {
  await freshSender(e);
  chain = new FakeChain(e.TEST_RELAY_ADDRESS);
  routes();
});

const opts = (o: Partial<FreeRequestOptions> = {}): FreeRequestOptions => ({ privy, learner: newLearner(), fab: FAB, ...o });

interface Called {
  status: number;
  body: Record<string, unknown>;
  res: Response;
  /** The reason tag from the log line, to tell apart refusals that share a code. */
  reason: string | undefined;
  /** Everything written to the log during the call. */
  lines: string[];
}

async function call(request: Request, override?: Record<string, unknown>): Promise<Called> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  let res: Response;
  try {
    res = override === undefined ? await self.fetch(request) : await worker.fetch(request, { ...e, ...override } as RelayEnv);
  } finally {
    spy.mockRestore();
  }
  const text = await res.text();
  const line = lines.map((l) => JSON.parse(l) as { reason?: string; route?: string }).find((l) => l.route !== undefined);
  return { status: res.status, body: text === "" ? {} : (JSON.parse(text) as Record<string, unknown>), res, reason: line?.reason, lines };
}

async function refused(request: Request, status: number, error: string, override?: Record<string, unknown>, reason?: string) {
  const r = await call(request, override);
  expect(r.body).toEqual({ error });
  expect(r.status).toBe(status);
  if (reason !== undefined) expect(r.reason).toBe(reason);
  return r;
}

function nothingSent() {
  expect(chain.sent).toHaveLength(0);
  expect(chain.relayNonce).toBe(0);
}

describe("POST /v1/free-tape-out succeeds", () => {
  it("tapes out for a learner with no coin and answers the hash and the Fab's chip id", async () => {
    const o = opts();
    const r = await call(await freeRequest(o));
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ txHash: expect.stringMatching(/^0x[0-9a-f]{64}$/), circuitId: "100" });
    expect(r.res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(chain.sent).toHaveLength(1);
    expect(chain.usedOf(o.learner.account.address, 1n)).toBe(1n);
  });
});

describe("POST /v1/free-tape-out refuses", () => {
  it("no token", async () => {
    await refused(await freeRequest(opts({ noTokens: true })), 401, "UNAUTHORIZED", undefined, "no_token");
    nothingSent();
  });

  it("an access token signed by another key", async () => {
    const other = await generateKeyPair("ES256");
    await refused(await freeRequest(opts({ token: { accessSignWith: other.privateKey } })), 401, "UNAUTHORIZED", undefined, "token");
  });

  it("a wrong audience", async () => {
    await refused(await freeRequest(opts({ token: { audience: "another-privy-app" } })), 401, "UNAUTHORIZED", undefined, "token");
  });

  it("a wrong issuer", async () => {
    await refused(await freeRequest(opts({ token: { issuer: "privy.evil" } })), 401, "UNAUTHORIZED", undefined, "token");
  });

  it("an expired token", async () => {
    await refused(await freeRequest(opts({ token: { expiresIn: Math.floor(Date.now() / 1000) - 60 } })), 401, "UNAUTHORIZED", undefined, "token");
  });

  it("an identity token whose linked accounts lack the signer", async () => {
    await refused(await freeRequest(opts({ token: { wallets: [newLearner().account.address] } })), 403, "WALLET_NOT_LINKED");
    nothingSent();
  });

  it("access and identity tokens for different users", async () => {
    await refused(await freeRequest(opts({ token: { idSub: "did:privy:someone-else" } })), 401, "UNAUTHORIZED", undefined, "sub_mismatch");
  });

  it("a signature by a wallet other than design.learner", async () => {
    await refused(await freeRequest(opts({ signer: newLearner().account })), 403, "BAD_SIGNATURE", undefined, "wrong_signer");
    nothingSent();
  });

  it("a netlist that does not match its hash", async () => {
    await refused(await freeRequest(opts({ sentNetlist: "0x00000002000003" })), 403, "BAD_SIGNATURE", undefined, "netlist_hash");
  });

  it("an oversize body, with a Content-Length and without one", async () => {
    const o = opts();
    const headers = await freeHeaders(o);
    const big = JSON.stringify({ ...(await freeBody(o)), pad: "x".repeat(9_000) });
    await refused(new Request(RELAY_URL, { method: "POST", headers, body: big }), 413, "TOO_LARGE");
    const bytes = new TextEncoder().encode(big);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 1024) c.enqueue(bytes.slice(i, i + 1024));
        c.close();
      },
    });
    const streamed = new Request(RELAY_URL, { method: "POST", headers, body: stream });
    expect(streamed.headers.get("content-length")).toBeNull();
    await refused(streamed, 413, "TOO_LARGE");
  });

  it("an origin that is not allowed, or none", async () => {
    const bad = await refused(await freeRequest(opts({ origin: "https://sillu.test.evil.example" })), 403, "FORBIDDEN_ORIGIN");
    expect(bad.res.headers.get("access-control-allow-origin")).toBeNull();
    await refused(await freeRequest(opts({ origin: null })), 403, "FORBIDDEN_ORIGIN");
  });

  it("a preflight from a bad origin, while answering a good one", async () => {
    const pre = (origin: string) =>
      new Request(RELAY_URL, { method: "OPTIONS", headers: { origin, "access-control-request-method": "POST" } });
    await refused(pre("https://evil.example"), 403, "FORBIDDEN_ORIGIN");
    const ok = await self.fetch(pre(ORIGIN));
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(ok.headers.get("access-control-allow-headers")).toBe("authorization, content-type, privy-id-token");
  });

  // Requests below are refused at the chain check (no lesson is free), so the limits are reached
  // without sending anything.
  it("more than the identity's per-minute limit", async () => {
    chain.free.clear();
    const learner = newLearner();
    for (let i = 0; i < 3; i++) await refused(await freeRequest(opts({ learner, ip: `203.0.113.${i + 1}` })), 403, "NOT_FREE");
    await refused(await freeRequest(opts({ learner, ip: "203.0.113.9" })), 429, "RATE_LIMITED", undefined, "limit:id");
  });

  it("more than the signing wallet's daily limit, across identities", async () => {
    chain.free.clear();
    const wallet = newLearner().account;
    for (let i = 0; i < 4; i++) {
      const learner = { ...newLearner(), account: wallet };
      await refused(await freeRequest(opts({ learner })), 403, "NOT_FREE");
    }
    await refused(await freeRequest(opts({ learner: { ...newLearner(), account: wallet } })), 429, "RATE_LIMITED", undefined, "limit:addr");
  });

  // The address's day is spent only by requests that pass the chain check, so it is filled with
  // served learners.
  it("more than the client address's daily limit, with IPv6 counted per /64", async () => {
    const ips = ["2001:db8:aa:1::1", "2001:db8:aa:1::1", "2001:db8:aa:1::1", "2001:db8:aa:1:ffff::2", "2001:db8:aa:1:ffff::2"];
    for (const ip of ips) expect((await call(await freeRequest(opts({ ip })))).status).toBe(200);
    await refused(await freeRequest(opts({ ip: "2001:db8:aa:1:1234::3" })), 429, "RATE_LIMITED", undefined, "limit:ip6");
    expect((await call(await freeRequest(opts({ ip: "2001:db8:aa:2::1" })))).status).toBe(200);
    expect(chain.sent).toHaveLength(6);
  });

  it("when the rate-limit store is unavailable", async () => {
    const broken = { getByName: () => ({ hit: () => Promise.reject(new Error("store down")) }) };
    await refused(await freeRequest(opts()), 503, "UNAVAILABLE", { RATE_LIMITER: broken }, "store");
    nothingSent();
  });

  it("when every RPC endpoint is unavailable, without passing on their error text", async () => {
    chain.down = true;
    const r = await refused(await freeRequest(opts()), 503, "UNAVAILABLE", undefined, "rpc");
    expect(JSON.stringify(r.body)).not.toContain("connection refused");
  });

  it("when an RPC endpoint hangs, after its timeout", async () => {
    routes({ [RPC[0]!]: hang });
    const started = Date.now();
    await refused(await freeRequest(opts()), 503, "UNAVAILABLE", { RPC_URLS: "https://rpc.test.invalid" }, "rpc");
    expect(Date.now() - started).toBeGreaterThanOrEqual(7_900);
  }, 20_000);

  it("when Privy's key list is unavailable", async () => {
    const down = await fakePrivy("sillu-down-app");
    routes({ [privyJwksUrl(down.appId)]: () => json({ error: "down" }, 503) });
    await refused(await freeRequest(opts({ privy: down })), 503, "UNAVAILABLE", { PRIVY_APP_ID: down.appId }, "jwks");
  });

  it("a lesson that is not free", async () => {
    await refused(await freeRequest(opts({ lessonId: 4n, nIn: 2 })), 403, "NOT_FREE");
    nothingSent();
  });

  it("a stale nonce", async () => {
    await refused(await freeRequest(opts({ nonce: 1n })), 409, "STALE_NONCE");
    nothingSent();
  });

  it("a deadline less than the margin ahead of the latest block, and takes one exactly at it", async () => {
    await refused(await freeRequest(opts({ deadline: chain.now + 59n })), 403, "EXPIRED", undefined, "expired");
    nothingSent();
    expect((await call(await freeRequest(opts({ deadline: chain.now + 60n })))).status).toBe(200);
    const wide = { MIN_DEADLINE_MARGIN_S: "300" };
    await refused(await freeRequest(opts({ deadline: chain.now + 299n })), 403, "EXPIRED", wide, "expired");
    expect((await call(await freeRequest(opts({ deadline: chain.now + 300n })), wide)).status).toBe(200);
    expect(chain.sent).toHaveLength(2);
  });

  it("an expired deadline", async () => {
    await refused(await freeRequest(opts({ deadline: chain.now - 1n })), 403, "EXPIRED");
    nothingSent();
  });

  it("when the daily cap is reached", async () => {
    chain.dailyCap = 5n;
    chain.freeDay = chain.now / 86_400n;
    chain.chipsToday = 5n;
    await refused(await freeRequest(opts()), 429, "DAILY_CAP");
    nothingSent();
  });

  it("when either float or the relay's own gas is empty", async () => {
    chain.okbFloat = 0n;
    await refused(await freeRequest(opts()), 503, "FLOAT_EMPTY", undefined, "okb_float");
    chain.okbFloat = 10n ** 17n;
    chain.bemBalance = 1_000_000n;
    await refused(await freeRequest(opts()), 503, "FLOAT_EMPTY", undefined, "bem_float");
    chain.bemBalance = 10n ** 8n;
    chain.relayBalance = 1n;
    await refused(await freeRequest(opts()), 503, "FLOAT_EMPTY", undefined, "relay_gas");
    nothingSent();
  });

  it("a design the Fab reverts on in simulation, with no transaction sent", async () => {
    chain.forceRevert = FakeChain.revert("PinMismatch");
    await refused(await freeRequest(opts()), 422, "SIMULATION_FAILED", undefined, "sim:PinMismatch");
    nothingSent();
    expect(chain.methods).toContain("eth_call");
    expect(chain.methods).not.toContain("eth_sendRawTransaction");
  });

  it("when the relay is not the Fab's relay", async () => {
    chain.relay = "0x000000000000000000000000000000000000bEEF";
    await refused(await freeRequest(opts()), 503, "UNAVAILABLE", undefined, "relay_not_set");
    nothingSent();
  });

  it("when a setting is missing, before reading anything", async () => {
    await refused(await freeRequest(opts()), 503, "UNAVAILABLE", { ALLOWED_ORIGINS: "" }, "config");
    expect(chain.methods).toEqual([]);
  });

  it("with BAD_REQUEST for a body that fails the schema", async () => {
    const o = opts();
    const body = { ...(await freeBody(o)), netlist: "0xzz" };
    await refused(new Request(RELAY_URL, { method: "POST", headers: await freeHeaders(o), body: JSON.stringify(body) }), 400, "BAD_REQUEST");
  });
});

describe("the free-path switch", () => {
  it("refuses every free tape-out unless it is exactly true, before reading the body or asking anything", async () => {
    for (const value of [undefined, "", "false", "TRUE", "True", "1", "yes", " true", "true "]) {
      routes();
      const o = opts();
      const request = new Request(RELAY_URL, { method: "POST", headers: await freeHeaders(o), body: "this is not JSON" });
      const r = await refused(request, 503, "FREE_PATH_CLOSED", { FREE_PATH_OPEN: value }, "free_path_closed");
      expect(request.bodyUsed).toBe(false);
      expect(calls).toEqual([]);
      expect(r.res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    }
    expect(chain.methods).toEqual([]);
    nothingSent();
  });

  it("leaves health and every other route as they were", async () => {
    const closed = { FREE_PATH_OPEN: "false" };
    expect((await call(new Request("https://relay.test/v1/health"), closed)).status).toBe(200);
    await refused(new Request("https://relay.test/v1/free-tape-out"), 404, "NOT_FOUND", closed);
  });
});

describe("the per-address minute limit", () => {
  it("refuses an address with RATE_LIMITED after sixty requests in a minute, on every route, before any sign-in", async () => {
    const ip = "192.0.2.77";
    const answers: Called[] = [];
    for (let i = 0; i < 130; i++) {
      const r = await call(new Request("https://relay.test/v1/health", { headers: { "cf-connecting-ip": ip } }));
      answers.push(r);
      if (r.status !== 200) break;
    }
    const first = answers.length - 1;
    // The stand-in's windows are aligned to the minute, so one may roll over during the run.
    expect(first).toBeGreaterThanOrEqual(60);
    expect(first).toBeLessThanOrEqual(120);
    expect(answers[first]).toMatchObject({ status: 429, body: { error: "RATE_LIMITED" }, reason: "limit:ip_minute" });

    routes();
    const before = chain.methods.length;
    await refused(await freeRequest(opts({ ip, noTokens: true })), 429, "RATE_LIMITED", undefined, "limit:ip_minute");
    await refused(await freeRequest(opts({ ip: "::ffff:192.0.2.77" })), 429, "RATE_LIMITED", undefined, "limit:ip_minute");
    expect(calls).toEqual([]);
    expect(chain.methods.length).toBe(before);
    expect((await call(new Request("https://relay.test/v1/health", { headers: { "cf-connecting-ip": "192.0.2.78" } }))).status).toBe(200);
  });

  it("counts one IPv6 /64 as one address", async () => {
    let first = -1;
    for (let i = 0; i < 130 && first < 0; i++) {
      const ip = `2001:db8:61:1:${(i % 7).toString(16)}::${i.toString(16)}`;
      const r = await call(new Request("https://relay.test/v1/health", { headers: { "cf-connecting-ip": ip } }));
      if (r.status === 429) first = i;
    }
    expect(first).toBeGreaterThanOrEqual(60);
    expect(first).toBeLessThanOrEqual(120);
  });

  it("refuses with UNAVAILABLE when the limit cannot be asked, or gives no clear answer", async () => {
    const broken = [{ limit: () => Promise.reject(new Error("binding down")) }, { limit: () => Promise.resolve({}) }, { limit: () => Promise.resolve(null) }, {}];
    for (const IP_MINUTE_LIMIT of broken) {
      await refused(new Request("https://relay.test/v1/health"), 503, "UNAVAILABLE", { IP_MINUTE_LIMIT }, "ip_limit");
      await refused(await freeRequest(opts()), 503, "UNAVAILABLE", { IP_MINUTE_LIMIT }, "ip_limit");
    }
    expect(chain.methods).toEqual([]);
  });
});

describe("the sender's deadline", () => {
  it("is the moment the Worker stops waiting, less five seconds", async () => {
    let handed: unknown;
    const recording = {
      getByName: () => ({
        send: (_wire: unknown, deadline: unknown) => {
          handed = deadline;
          return Promise.resolve({ ok: true, txHash: `0x${"ab".repeat(32)}`, circuitId: "7" });
        },
      }),
    };
    const before = Date.now();
    const r = await call(await freeRequest(opts()), { SENDER: recording });
    expect(r.status).toBe(200);
    expect(typeof handed).toBe("number");
    expect(handed as number).toBeGreaterThanOrEqual(before + 85_000);
    expect(handed as number).toBeLessThanOrEqual(Date.now() + 85_000);
  });
});

describe("the same learner", () => {
  // Four requests from one identity inside a minute: the minute limit is raised so that what stops
  // the duplicates is the nonce and the in-flight guard, not the rate limit.
  const roomy = { RATE_IDENTITY_PER_MINUTE: "10" };

  it("is sent at most once for the same signature, and once for two requests at the same moment", async () => {
    const o = opts();
    const body = JSON.stringify(await freeBody(o));
    const headers = await freeHeaders(o);
    const req = () => new Request(RELAY_URL, { method: "POST", headers, body });
    expect((await call(req(), roomy)).status).toBe(200);
    await refused(req(), 409, "STALE_NONCE", roomy, "stale_nonce");
    expect(chain.sent).toHaveLength(1);

    const and = opts({ learner: o.learner, lessonId: 2n, netlist: AND_GATE, nIn: 2 });
    const andBody = JSON.stringify(await freeBody(and));
    const andHeaders = await freeHeaders(and);
    const both = await Promise.all([0, 1].map(() => call(new Request(RELAY_URL, { method: "POST", headers: andHeaders, body: andBody }), roomy)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 429]);
    expect(both.find((r) => r.status === 429)?.reason).toBe("in_flight");
    expect(chain.sent).toHaveLength(2);
  });
});

describe("GET /v1/health", () => {
  const health = () => new Request("https://relay.test/v1/health");

  it("answers ok when the RPC and both objects answer", async () => {
    const r = await call(health());
    expect(r).toMatchObject({ status: 200, body: { ok: true } });
  });

  it("answers UNAVAILABLE when the RPC does not", async () => {
    chain.down = true;
    await refused(health(), 503, "UNAVAILABLE");
  });

  it("answers UNAVAILABLE when a Durable Object does not", async () => {
    const broken = { getByName: () => ({ ping: () => Promise.reject(new Error("gone")) }) };
    await refused(health(), 503, "UNAVAILABLE", { RATE_LIMITER: broken });
  });
});

describe("everything else", () => {
  it("is 404", async () => {
    for (const r of [new Request("https://relay.test/"), new Request("https://relay.test/v1/free-tape-out"), new Request("https://relay.test/v1/health", { method: "POST" })]) {
      await refused(r, 404, "NOT_FOUND");
    }
  });
});

describe("the log line", () => {
  it("holds the code, lesson, signer and a hashed identity, and never a token, signature or IP", async () => {
    const o = opts();
    const headers = await freeHeaders(o);
    const body = await freeBody(o);
    const ok = await call(new Request(RELAY_URL, { method: "POST", headers, body: JSON.stringify(body) }));
    chain.down = true;
    const down = await call(await freeRequest(opts()));
    const lines = [...ok.lines, ...down.lines];
    const mine = lines.filter((l) => l.includes('"route":"free-tape-out"'));
    expect(mine).toHaveLength(2);
    const first = JSON.parse(mine[0]!) as Record<string, unknown>;
    expect(first).toMatchObject({ code: "OK", status: 200, lesson: "1", signer: o.learner.account.address });
    expect(first.id).toMatch(/^[0-9a-f]{32}$/);
    const all = lines.join("\n");
    for (const secret of [headers.authorization!.slice(7), headers["privy-id-token"]!, body.signature as string, o.learner.ip, o.learner.sub, e.RELAY_PRIVATE_KEY as string]) {
      expect(all).not.toContain(secret);
    }
    expect(JSON.parse(mine[1]!)).toMatchObject({ code: "UNAVAILABLE", reason: "rpc" });
  });
});
