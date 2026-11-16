// Covers the Sender object against a fake chain that keeps the Fab's free-path rules: it simulates
// before sending, maps the Fab's errors, chooses gas, fee and nonce, sends each signature at most
// once, refuses a second request for a learner already in flight, and waits out a stuck transaction.
// Does not cover a real chain's mempool or fee market: the fork test sends through a real Fab.
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { parseTransaction, type Address } from "viem";
import type { RelayEnv } from "../src/env";
import type { Sender, SendOutcome } from "../src/sender";
import { FakeChain, FAB } from "./helpers/chain";
import { routeFetch } from "./helpers/fetch";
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
const send = async (s: ReturnType<typeof sender>, w: unknown) => (await s.send(w)) as unknown as SendOutcome;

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
    expect(await send(sender(), await wire(newLearner()))).toMatchObject({ ok: false, code: "UNAVAILABLE", reason: "fee_above_cap" });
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
      return instance.send(w);
    });
    expect(out).toEqual({ ok: false, code: "UNAVAILABLE", reason: "config" });
    expect(chain.methods).toEqual([]);
  });
});
