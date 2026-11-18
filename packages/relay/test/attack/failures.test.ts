// Attacks on how the relay fails and on what it sends (R3, R4, R5, R6, R7): an RPC endpoint, a key
// list or a store that is down, slow or lying at each step of a request; provider error text that
// must not reach a client or a log line; the sender's queue; and requests built to pass the relay's
// simulation and then fail on chain. Run through the whole Worker and its Durable Objects against a
// stand-in for Privy and a fake chain that keeps the Fab's free-path rules. Tests under "documented
// limits" assert how far a named limit goes; every other test asserts a refusal. Does not cover a
// real chain's fee market or mempool (fork.test.ts sends through the real Fab on a local fork), or a
// transaction stuck because fees rose above the relay's ceiling, which the report covers by reading.
import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress, parseTransaction, toFunctionSelector, type Address } from "viem";
import type { RelayEnv } from "../../src/env";
import worker from "../../src/index";
import { privyJwksUrl } from "../../src/privy";
import { FakeChain, FAB } from "../helpers/chain";
import { freshSender } from "../helpers/sender";
import { json, routeFetch, type Handler } from "../helpers/fetch";
import { fakePrivy, type FakePrivy } from "../helpers/privy";
import { freeBody, freeHeaders, newLearner, RELAY_URL, type FreeRequestOptions } from "../helpers/request";

const e = env as unknown as RelayEnv & { TEST_RELAY_ADDRESS: Address };
const self = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
const RPC = ["https://rpc.test.invalid/", "https://rpc2.test.invalid/"];
const MARKER = "PROVIDER-SECRET-TEXT-7f3a";
let privy: FakePrivy;
let chain: FakeChain;

type RpcFault = "network" | "http500" | "rpcError" | "garbage";

/** The fake chain, except that calls to the named methods fail in the named way. */
function faulty(methods: string[], fault: RpcFault): Handler {
  return async (url, request) => {
    const text = await request.text();
    const parsed = JSON.parse(text) as { method: string; id: number } | { method: string; id: number }[];
    const first = Array.isArray(parsed) ? parsed[0]! : parsed;
    if (methods.includes(first.method)) {
      if (fault === "network") throw new TypeError(`connect failed ${MARKER}`);
      if (fault === "http500") return new Response(`upstream said ${MARKER}`, { status: 500 });
      if (fault === "garbage") return new Response(`<html>${MARKER}</html>`, { status: 200, headers: { "content-type": "application/json" } });
      return json({ jsonrpc: "2.0", id: first.id, error: { code: -32000, message: `node error ${MARKER}` } });
    }
    return chain.respond(new Request(url, { method: "POST", body: text, headers: { "content-type": "application/json" } }));
  };
}

function routes(rpc: Handler = (_u, r) => chain.respond(r), extra: Record<string, Handler> = {}): void {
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

interface Answer {
  status: number;
  text: string;
  error: string | undefined;
  reason: string | undefined;
  logged: string;
}

async function send(request: Request, override?: Record<string, unknown>): Promise<Answer> {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  const errors = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  const warnings = vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  let res: Response;
  try {
    res = override === undefined ? await self.fetch(request) : await worker.fetch(request, { ...e, ...override } as RelayEnv);
  } finally {
    spy.mockRestore();
    errors.mockRestore();
    warnings.mockRestore();
  }
  const text = await res.text();
  const error = (JSON.parse(text) as { error?: string }).error;
  const line = lines.flatMap((l) => (l.startsWith("{") ? [JSON.parse(l) as { reason?: string; route?: string }] : [])).find((l) => l.route !== undefined);
  return { status: res.status, text, error, reason: line?.reason, logged: lines.join("\n") };
}

async function post(o: FreeRequestOptions): Promise<Request> {
  return new Request(RELAY_URL, { method: "POST", headers: await freeHeaders(o), body: JSON.stringify(await freeBody(o)) });
}

function saysOnlyACode(a: Answer): void {
  expect(a.text).toBe(JSON.stringify({ error: a.error }));
  expect(a.text).not.toContain(MARKER);
  expect(a.logged).not.toContain(MARKER);
}

describe("an RPC endpoint that fails", () => {
  // The read of the Fab's fixed facts is kept for the life of the isolate, so one honest request
  // goes first and every fault below lands on a later step of the request.
  const beforeSending = ["eth_call", "eth_estimateGas", "eth_getBlockByNumber", "eth_maxPriorityFeePerGas", "eth_getTransactionCount", "eth_getBalance"];

  it("at any step before the send, in any way, sends nothing and passes on none of its text", async () => {
    expect((await send(await post(opts()))).status).toBe(200);
    const sentBefore = chain.sent.length;
    for (const method of beforeSending) {
      for (const fault of ["network", "http500", "rpcError", "garbage"] as const) {
        routes(faulty([method], fault));
        const a = await send(await post(opts()));
        expect([503, 422]).toContain(a.status);
        expect(a.error).toBe(a.status === 503 ? "UNAVAILABLE" : "SIMULATION_FAILED");
        saysOnlyACode(a);
        expect(chain.sent).toHaveLength(sentBefore);
      }
    }
    expect(chain.relayNonce).toBe(sentBefore);
  });

  it("on the send itself answers UNAVAILABLE and leaves nothing half sent", async () => {
    expect((await send(await post(opts()))).status).toBe(200);
    for (const fault of ["network", "http500", "rpcError"] as const) {
      routes(faulty(["eth_sendRawTransaction"], fault));
      const a = await send(await post(opts()));
      expect(a).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "broadcast" });
      saysOnlyACode(a);
    }
    expect(chain.sent).toHaveLength(1);
    routes();
    expect((await send(await post(opts()))).status).toBe(200);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 1]);
  });

  it("names another chain: the health check refuses", async () => {
    routes(async (url, request) => {
      const text = await request.text();
      const body = JSON.parse(text) as { method: string; id: number };
      if (body.method === "eth_chainId") return json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
      return chain.respond(new Request(url, { method: "POST", body: text, headers: { "content-type": "application/json" } }));
    });
    const a = await send(new Request("https://relay.test/v1/health"));
    expect(a).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "chain_id" });
  });
});

describe("a Privy key list that fails", () => {
  let n = 0;
  async function withKeyList(handler: (p: FakePrivy) => Handler): Promise<Answer> {
    const mine = await fakePrivy(`sillu-attack-jwks-${++n}`);
    routes(undefined, { [privyJwksUrl(mine.appId)]: handler(mine) });
    return send(await post(opts({ privy: mine })), { PRIVY_APP_ID: mine.appId });
  }

  it("empty, misshapen, of another key type, or with its text in an error, refuses and leaks nothing", async () => {
    const lists: Array<(p: FakePrivy) => Handler> = [
      () => () => json({ keys: [] }),
      () => () => json({}),
      () => () => json([]),
      () => () => json({ keys: "none" }),
      () => () => json({ keys: [{ kty: "oct", k: "c2VjcmV0LXNlY3JldC1zZWNyZXQtc2VjcmV0LXNlY3JldA", alg: "HS256", kid: "privy-test-key" }] }),
      () => () => new Response(`{"error":"${MARKER}"}`, { status: 502, headers: { "content-type": "application/json" } }),
      () => () => new Response(MARKER, { status: 200 }),
      () => () => {
        throw new TypeError(`dns ${MARKER}`);
      },
    ];
    for (const list of lists) {
      const a = await withKeyList(list);
      expect([401, 503]).toContain(a.status);
      saysOnlyACode(a);
    }
    expect(chain.sent).toHaveLength(0);
  });

  it("after its cached copy has aged out is not trusted from memory", async () => {
    const mine = await fakePrivy(`sillu-attack-jwks-${++n}`);
    let up = true;
    routes(undefined, { [privyJwksUrl(mine.appId)]: () => (up ? json(mine.jwks) : json({ error: "down" }, 503)) });
    const override = { PRIVY_APP_ID: mine.appId, RATE_IDENTITY_PER_MINUTE: "50" };
    expect((await send(await post(opts({ privy: mine })), override)).status).toBe(200);

    up = false;
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 11 * 60_000);
      const a = await send(await post(opts({ privy: mine })), override);
      expect(a).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "jwks" });
    } finally {
      vi.useRealTimers();
    }
    expect(chain.sent).toHaveLength(1);
  });
});

describe("a rate-limit store that fails", () => {
  const real = () => e.RATE_LIMITER;

  it("for one key only, or with an answer that is not an answer, refuses and sends nothing", async () => {
    const answers: unknown[] = [undefined, null, "maybe", 1, true, {}, "OK", "Full"];
    for (const bogus of answers) {
      const store = {
        getByName: (name: string) => (name.startsWith("addr:") ? { hit: () => Promise.resolve(bogus) } : real().getByName(name)),
      };
      expect(await send(await post(opts()), { RATE_LIMITER: store })).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "store" });
    }
    const throwing = {
      getByName: (name: string) => (name.startsWith("ip") ? { hit: () => Promise.reject(new Error(MARKER)) } : real().getByName(name)),
    };
    const a = await send(await post(opts()), { RATE_LIMITER: throwing });
    expect(a).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "store" });
    saysOnlyACode(a);
    expect(chain.sent).toHaveLength(0);
  });

  it("by never answering is given three seconds, then the request is refused", async () => {
    const stuck = { getByName: (name: string) => (name.startsWith("id:") ? { hit: () => new Promise(() => undefined) } : real().getByName(name)) };
    const started = Date.now();
    expect(await send(await post(opts()), { RATE_LIMITER: stuck })).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "store" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(2_900);
    expect(chain.sent).toHaveLength(0);
  }, 15_000);
});

describe("a sender that fails", () => {
  it("answers UNAVAILABLE without its error text", async () => {
    const broken = { getByName: () => ({ send: () => Promise.reject(new Error(`stack trace ${MARKER}`)) }) };
    const a = await send(await post(opts()), { SENDER: broken });
    expect(a).toMatchObject({ status: 503, error: "UNAVAILABLE" });
    saysOnlyACode(a);
  });
});

describe("what the relay signs", () => {
  it("is only ever a call of tapeOutSponsored on the Fab, with no value, inside its gas and fee ceilings", async () => {
    for (let i = 0; i < 4; i++) {
      expect((await send(await post(opts({ lessonId: BigInt((i % 3) + 1), nIn: i % 3 === 0 ? 1 : 2, netlist: i % 3 === 0 ? "0x00000002000002" : "0x0000000200000300000004000004" })))).status).toBe(200);
    }
    const selector = toFunctionSelector(
      "tapeOutSponsored((address,uint256,bytes32,uint32,uint32,uint256,uint256),bytes,bytes)",
    );
    expect(chain.sent).toHaveLength(4);
    chain.sent.forEach((raw, i) => {
      const tx = parseTransaction(raw);
      expect(getAddress(tx.to!)).toBe(FAB);
      expect(tx.data!.slice(0, 10)).toBe(selector);
      expect(tx.value ?? 0n).toBe(0n);
      expect(tx.chainId).toBe(196);
      expect(tx.type).toBe("eip1559");
      expect(tx.nonce).toBe(i);
      expect(tx.gas!).toBeLessThanOrEqual(8_000_000n);
      expect(tx.maxFeePerGas!).toBeLessThanOrEqual(50_000_000n);
    });
  });

  // R3 says the relay never broadcasts a transaction that fails simulation, so that nobody can
  // make its hot wallet pay for reverts. A design whose deadline is the very next second passes
  // every check and the simulation at the latest block, and is then mined in a later block, past
  // its deadline. The Fab reverts, the relay has paid the gas, and the sender's free try is not
  // even spent, so they can do it again.
  it("is never a transaction built to pass simulation and expire before it is mined", async () => {
    chain.hold = true;
    const attacker = newLearner();
    const balanceBefore = chain.relayBalance;
    const pending = send(await post(opts({ learner: attacker, deadline: chain.now + 1n })));
    const broadcastSeen = vi.waitFor(() => expect(chain.sent).toHaveLength(1), { timeout: 15_000, interval: 50 });
    await Promise.race([pending, broadcastSeen]).catch(() => undefined);
    broadcastSeen.catch(() => undefined);
    // The block that takes the transaction comes three seconds after the one it was simulated on.
    chain.now += 3n;
    await chain.release();
    const a = await pending;

    const paid = balanceBefore - chain.relayBalance;
    console.log(
      `deadline race: answered ${a.status} ${a.error} (${a.reason}); transactions broadcast ${chain.sent.length}; ` +
        `relay paid ${paid} wei; attacker's free tries used ${chain.usedOf(attacker.account.address, 1n)}`,
    );
    expect(chain.sent).toHaveLength(0);
  }, 40_000);
});

describe("documented limits", () => {
  it("the ninth request in the same moment is refused, not queued, and the queue then drains", async () => {
    chain.hold = true;
    const requests = await Promise.all(Array.from({ length: 12 }, () => post(opts())));
    // One spy for all twelve: they run at once, so their log lines cannot be told apart per call.
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
    let statuses: number[];
    try {
      const all = requests.map(async (r) => {
        const res = await self.fetch(r);
        await res.text();
        return res.status;
      });
      await vi.waitFor(() => expect(chain.sent).toHaveLength(1), { timeout: 10_000, interval: 50 });
      await chain.release();
      statuses = await Promise.all(all);
    } finally {
      spy.mockRestore();
    }
    expect(statuses.filter((st) => st === 200)).toHaveLength(8);
    expect(statuses.filter((st) => st === 503)).toHaveLength(4);
    expect(lines.filter((l) => l.includes('"reason":"queue_full"'))).toHaveLength(4);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect((await send(await post(opts()))).status).toBe(200);
  }, 40_000);

  // The sender waits for a transaction it has broadcast before it sends another, and it never
  // replaces one. If a transaction cannot be mined, because fees rose past the ceiling it was signed
  // with, every later request waits twenty seconds and is refused, for as long as that lasts.
  it("while one broadcast transaction stays unmined, every later learner is refused", async () => {
    chain.hold = true;
    const first = await send(await post(opts()));
    expect(first).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "receipt_timeout" });
    const started = Date.now();
    const second = await send(await post(opts()));
    expect(second).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "pending_tx" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(19_000);
    expect(chain.sent).toHaveLength(1);
    expect(chain.relayNonce).toBe(0);

    await chain.release();
    expect((await send(await post(opts()))).status).toBe(200);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 1]);
  }, 90_000);
});
