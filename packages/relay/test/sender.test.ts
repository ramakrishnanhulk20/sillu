// Covers the Sender object against a fake chain that keeps the Fab's free-path rules: it simulates
// before sending, maps the Fab's errors, chooses gas, fee and nonce, sends each signature at most
// once, refuses a second request for a learner already in flight, waits out a stuck transaction,
// re-checks the deadline margin and the fee headroom on the block it builds on, keeps one endpoint per
// turn no older than its own record, and drops a request whose caller has stopped waiting. Does not
// cover a real chain's mempool or fee market: the fork test sends through a real Fab.
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { numberToHex, parseTransaction, recoverTransactionAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { RelayEnv } from "../src/env";
import type { Sender, SendOutcome } from "../src/sender";
import { FakeChain, FAB } from "./helpers/chain";
import { routeFetch, type Handler } from "./helpers/fetch";
import { fakePrivy, type FakePrivy } from "./helpers/privy";
import { freeBody, newLearner, type Learner } from "./helpers/request";

const e = env as unknown as RelayEnv & { TEST_RELAY_ADDRESS: Address };
let chain: FakeChain;
let privy: FakePrivy;
let n = 0;

beforeEach(async () => {
  chain = new FakeChain(e.TEST_RELAY_ADDRESS);
  privy ??= await fakePrivy("sillu-test-app");
  const rpc = (_u: string, r: Request) => chain.respond(r);
  routeFetch({ "https://rpc.test.invalid/": rpc, "https://rpc2.test.invalid/": rpc });
});

// A fresh object per test, so one test's queue never holds up another's.
const sender = () => e.SENDER.getByName(`sender-test-${++n}`);
const wire = (learner: Learner, extra: Record<string, unknown> = {}) => freeBody({ privy, learner, fab: FAB, ...extra });
// The Worker hands the sender its own deadline, 85 seconds after the request arrived.
const send = async (s: ReturnType<typeof sender>, w: unknown, callerDeadline = Date.now() + 85_000) =>
  (await s.send(w, callerDeadline)) as unknown as SendOutcome;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const signerOf = (raw: Hex) => recoverTransactionAddress({ serializedTransaction: raw as never });

/** Gives a sender object a new relay key, as a new secret on Cloudflare would. Returns its address. */
async function changeKey(s: ReturnType<typeof sender>): Promise<Address> {
  const key = generatePrivateKey();
  await runInDurableObject(s, async (instance: Sender) => {
    const target = instance as unknown as { env: Record<string, unknown> };
    target.env = { ...target.env, RELAY_PRIVATE_KEY: key };
  });
  return privateKeyToAccount(key).address;
}

/**
 * The fake chain as an endpoint that lags: it answers block number `at` and, unless told otherwise,
 * nonce `nonce` for the relay, and passes every other call through. Counts what it was asked.
 */
function lagging(at: bigint, nonce?: number): { handler: Handler; asked: string[] } {
  const asked: string[] = [];
  const handler: Handler = async (url, request) => {
    const text = await request.text();
    const body = JSON.parse(text) as { id: number; method: string };
    asked.push(body.method);
    const reply = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), { headers: { "content-type": "application/json" } });
    if (body.method === "eth_blockNumber") return reply(numberToHex(at));
    if (body.method === "eth_getTransactionCount" && nonce !== undefined) return reply(numberToHex(nonce));
    const res = await chain.respond(new Request(url, { method: "POST", body: text, headers: { "content-type": "application/json" } }));
    if (body.method !== "eth_getBlockByNumber") return res;
    const parsed = (await res.json()) as { result: Record<string, unknown> };
    return reply({ ...parsed.result, number: numberToHex(at) });
  };
  return { handler, asked };
}

describe("Sender", () => {
  it("sends one transaction and reads the chip id from the Fab's own log only", async () => {
    const learner = newLearner();
    const out = await send(sender(), await wire(learner));
    expect(out.ok).toBe(true);
    expect(out.ok && out.circuitId).toBe("100");
    expect(chain.sent).toHaveLength(1);
    expect(chain.usedOf(learner.account.address, 1n)).toBe(1n);
  });

  it("gives 1.2 times the estimate as gas and never more than the fee ceiling", async () => {
    chain.baseFee = 20_000_000n;
    await send(sender(), await wire(newLearner()));
    const tx = parseTransaction(chain.sent[0]!);
    expect(tx.gas).toBe(1_200_000n);
    expect(tx.maxFeePerGas).toBe(40_000_001n);
    expect(tx.nonce).toBe(0);
    chain.baseFee = 30_000_000n;
    await send(sender(), await wire(newLearner()));
    const capped = parseTransaction(chain.sent[1]!);
    expect(capped.maxFeePerGas).toBe(50_000_000n);
    expect(capped.nonce).toBe(1);
  });

  it("maps a Fab revert in simulation to its code and sends nothing", async () => {
    const cases: Array<[ReturnType<typeof FakeChain.revert>, string]> = [
      [FakeChain.revert("DailyFreeCapReached"), "DAILY_CAP"],
      [FakeChain.revert("LessonNotFree", [1n]), "NOT_FREE"],
      [FakeChain.revert("PinMismatch"), "SIMULATION_FAILED"],
      [FakeChain.revert("OkbFloatTooLow", [1n, 0n]), "FLOAT_EMPTY"],
    ];
    for (const [revert, code] of cases) {
      chain.forceRevert = revert;
      const out = await send(sender(), await wire(newLearner()));
      expect(out).toMatchObject({ ok: false, code });
    }
    expect(chain.sent).toHaveLength(0);
    expect(chain.relayNonce).toBe(0);
    expect(chain.methods).not.toContain("eth_sendRawTransaction");
  });

  it("never sends the same signature twice", async () => {
    const s = sender();
    const w = await wire(newLearner());
    expect((await send(s, w)).ok).toBe(true);
    expect(await send(s, w)).toMatchObject({ ok: false, code: "STALE_NONCE" });
    expect(chain.sent).toHaveLength(1);
  });

  it("refuses a second request for a learner already in flight, and sends exactly one", async () => {
    const s = sender();
    const learner = newLearner();
    const [a, b] = await Promise.all([send(s, await wire(learner)), send(s, await wire(learner))]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].find((o) => !o.ok)).toMatchObject({ code: "RATE_LIMITED", reason: "in_flight" });
    expect(chain.sent).toHaveLength(1);
  });

  it("queues different learners one after the other, each with the next nonce", async () => {
    const s = sender();
    const outs = await Promise.all([newLearner(), newLearner(), newLearner()].map(async (l) => send(s, await wire(l))));
    expect(outs.every((o) => o.ok)).toBe(true);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 1, 2]);
  });

  it("refuses when the base fee is at the ceiling or the relay cannot pay, sending nothing", async () => {
    chain.baseFee = 50_000_000n;
    expect(await send(sender(), await wire(newLearner()))).toMatchObject({ ok: false, code: "UNAVAILABLE", reason: "fee_headroom" });
    chain.baseFee = 20_000_000n;
    chain.relayBalance = 1_000_000n;
    expect(await send(sender(), await wire(newLearner()))).toMatchObject({ ok: false, code: "FLOAT_EMPTY" });
    expect(chain.sent).toHaveLength(0);
  });

  it("answers SIMULATION_FAILED when a sent transaction fails on chain", async () => {
    chain.revertOnChain = true;
    expect(await send(sender(), await wire(newLearner()))).toMatchObject({ ok: false, code: "SIMULATION_FAILED", reason: "reverted_on_chain" });
    expect(chain.sent).toHaveLength(1);
  });

  it("waits out a transaction that was not mined in time before sending the next", async () => {
    const s = sender();
    chain.hold = true;
    expect(await send(s, await wire(newLearner()))).toMatchObject({ ok: false, code: "UNAVAILABLE", reason: "receipt_timeout" });
    await chain.release();
    const next = await send(s, await wire(newLearner()));
    expect(next.ok).toBe(true);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 1]);
  }, 40_000);

  it("refuses with UNAVAILABLE when its key is missing", async () => {
    const w = await wire(newLearner());
    const out = await runInDurableObject(sender(), async (instance: Sender) => {
      const target = instance as unknown as { env: Record<string, unknown> };
      target.env = { ...target.env, RELAY_PRIVATE_KEY: undefined };
      return instance.send(w, Date.now() + 85_000);
    });
    expect(out).toEqual({ ok: false, code: "UNAVAILABLE", reason: "config" });
    expect(chain.methods).toEqual([]);
  });
});

describe("Sender, on the block it builds on", () => {
  it("refuses EXPIRED a design whose deadline is inside the margin, even after the Worker let it through", async () => {
    expect(await send(sender(), await wire(newLearner(), { deadline: chain.now + 5n }))).toEqual({ ok: false, code: "EXPIRED", reason: "deadline_margin" });
    expect(await send(sender(), await wire(newLearner(), { deadline: chain.now + 59n }))).toMatchObject({ ok: false, code: "EXPIRED" });
    expect(chain.sent).toHaveLength(0);
    expect(chain.methods).not.toContain("eth_call");
    expect((await send(sender(), await wire(newLearner(), { deadline: chain.now + 60n }))).ok).toBe(true);
  });

  it("refuses unless the fee ceiling is at least 1.25 times the base fee", async () => {
    chain.baseFee = 40_000_001n;
    expect(await send(sender(), await wire(newLearner()))).toEqual({ ok: false, code: "UNAVAILABLE", reason: "fee_headroom" });
    expect(chain.sent).toHaveLength(0);
    chain.baseFee = 40_000_000n;
    expect((await send(sender(), await wire(newLearner()))).ok).toBe(true);
    expect(parseTransaction(chain.sent[0]!).maxFeePerGas).toBe(50_000_000n);
  });
});

describe("Sender, with a transaction it could not see mined", () => {
  // The reviewer's case: A is sent and not mined in time, the node then drops it, and by the next
  // turn A's deadline has passed. Sending A's bytes again would make the relay pay for a revert.
  it("never sends it again once it would revert and the node has dropped it, and frees its nonce", async () => {
    const s = sender();
    chain.hold = true;
    expect(await send(s, await wire(newLearner(), { deadline: chain.now + 60n }))).toMatchObject({ ok: false, code: "UNAVAILABLE", reason: "receipt_timeout" });
    const rawA = chain.sent[0]!;
    chain.dropMempool();
    await chain.release();
    chain.now += 120n;
    const b = await send(s, await wire(newLearner()));
    expect(b.ok).toBe(true);
    expect(chain.sent.filter((r) => r === rawA)).toHaveLength(1);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 0]);
  }, 40_000);
});

describe("Sender, with endpoints that lag", () => {
  it("passes over an endpoint older than the last block it saw mined, and uses one endpoint for the turn", async () => {
    const s = sender();
    expect((await send(s, await wire(newLearner()))).ok).toBe(true);
    const minedAt = chain.block;
    const behind = lagging(minedAt - 1n, 0);
    routeFetch({ "https://rpc.test.invalid/": behind.handler, "https://rpc2.test.invalid/": (_u, r) => chain.respond(r) });
    expect((await send(s, await wire(newLearner()))).ok).toBe(true);
    expect(behind.asked).toEqual(["eth_blockNumber"]);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 1]);
  });

  it("refuses UNAVAILABLE when every endpoint lags, or one lags on the relay's nonce, and sends nothing", async () => {
    const s = sender();
    expect((await send(s, await wire(newLearner()))).ok).toBe(true);
    const minedAt = chain.block;
    const both = lagging(minedAt - 1n);
    routeFetch({ "https://rpc.test.invalid/": both.handler, "https://rpc2.test.invalid/": both.handler });
    expect(await send(s, await wire(newLearner()))).toEqual({ ok: false, code: "UNAVAILABLE", reason: "stale_endpoint" });
    const nonceBehind = lagging(minedAt, 0);
    routeFetch({ "https://rpc.test.invalid/": nonceBehind.handler, "https://rpc2.test.invalid/": nonceBehind.handler });
    expect(await send(s, await wire(newLearner()))).toEqual({ ok: false, code: "UNAVAILABLE", reason: "stale_endpoint" });
    expect(nonceBehind.asked).not.toContain("eth_call");
    expect(chain.sent).toHaveLength(1);
  });
});

describe("Sender, when the caller has stopped waiting", () => {
  it("drops the request before simulating it", async () => {
    expect(await send(sender(), await wire(newLearner()), Date.now() - 1)).toEqual({ ok: false, code: "UNAVAILABLE", reason: "caller_gone" });
    expect(chain.methods).not.toContain("eth_call");
    expect(chain.sent).toHaveLength(0);
  });

  it("drops a request that waited in the queue past its caller's deadline, and serves the one ahead", async () => {
    const s = sender();
    chain.hold = true;
    const first = send(s, await wire(newLearner()));
    await vi.waitFor(() => expect(chain.sent).toHaveLength(1), { timeout: 10_000, interval: 50 });
    const second = send(s, await wire(newLearner()), Date.now() + 1_500);
    await sleep(2_500);
    await chain.release();
    expect((await first).ok).toBe(true);
    expect(await second).toEqual({ ok: false, code: "UNAVAILABLE", reason: "caller_gone" });
    expect(chain.sent).toHaveLength(1);
  }, 30_000);

  it("refuses a call that names no deadline", async () => {
    for (const bad of [undefined, null, "soon", Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(await sender().send(await wire(newLearner()), bad as never)).toEqual({ ok: false, code: "UNAVAILABLE", reason: "caller_deadline" });
    }
    expect(chain.sent).toHaveLength(0);
  });
});

describe("Sender, after the relay key changes", () => {
  it("starts clean after the relay key changes", async () => {
    const s = sender();
    expect((await send(s, await wire(newLearner()))).ok).toBe(true);
    expect((await send(s, await wire(newLearner()))).ok).toBe(true);
    expect(chain.sent.map((r) => parseTransaction(r).nonce)).toEqual([0, 1]);
    const b = await changeKey(s);
    chain.relay = b;
    expect((await send(s, await wire(newLearner()))).ok).toBe(true);
    expect(parseTransaction(chain.sent[2]!).nonce).toBe(0);
    expect(await signerOf(chain.sent[2]!)).toBe(b);
  });

  it("does not wait on or re-send a transaction the old key left pending", async () => {
    const s = sender();
    chain.hold = true;
    expect(await send(s, await wire(newLearner()))).toMatchObject({ ok: false, code: "UNAVAILABLE", reason: "receipt_timeout" });
    const rawA = chain.sent[0]!;
    // The old key's transaction stays in the pool for good, as one from a key with no gas would.
    chain.hold = false;
    const b = await changeKey(s);
    chain.relay = b;
    const started = Date.now();
    expect((await send(s, await wire(newLearner()))).ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(chain.sent.filter((r) => r === rawA)).toHaveLength(1);
    expect(parseTransaction(chain.sent.at(-1)!).nonce).toBe(0);
    expect(await signerOf(chain.sent.at(-1)!)).toBe(b);
  }, 40_000);
});
