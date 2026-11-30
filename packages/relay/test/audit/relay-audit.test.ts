// Four weaknesses an independent reading of the relay found, F1 to F4, each test asserting the fixed
// behaviour, except F2-A, which documents a launch setting. They run through the whole Worker and its
// Durable Objects against the fake chain in ../helpers/chain.ts, which keeps the Fab's free-path rules
// and the LessonBook's lessons 1 to 4. They do not cover a real chain, a real sequencer or
// Cloudflare's own network; rollback.audit-fork.ts runs F1 against the real Fab on a local fork.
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
import type { SendOutcome } from "../../src/sender";
import { concat, numberToHex, parseTransaction, type Hex } from "viem";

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
  chain.dailyCap = 10_000n;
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

async function post(o: FreeRequestOptions): Promise<Request> {
  return new Request(RELAY_URL, { method: "POST", headers: await freeHeaders(o), body: JSON.stringify(await freeBody(o)) });
}

// wrangler.jsonc's own numbers, which the pool's small test limits replace.
const PRODUCTION = { RATE_IDENTITY_PER_DAY: "21", RATE_IDENTITY_PER_MINUTE: "3", RATE_ADDRESS_PER_DAY: "21", RATE_IP_PER_DAY: "40" };

const nand = (a: number, b: number): Hex => concat(["0x00", numberToHex(a, { size: 3 }), numberToHex(b, { size: 3 })]);
const latch = (d: number): Hex => concat(["0x01", numberToHex(d, { size: 3 })]);

// F1: a nonce record left above the chain by a rollback.
describe("F1: the sender heals itself after a chain rollback", () => {
  it("keeps refusing within 10 blocks of the last block it saw mined, then lowers its record and serves", async () => {
    expect(await send(await post(opts()))).toMatchObject({ status: 200 });
    expect(chain.relayNonce).toBe(1);

    // The sequencer re-orders its unsafe head and the relay's transaction is not in the new chain:
    // the relay's nonce on chain is 0 again and the learner's try is unspent.
    const inner = chain as unknown as { nonces: Map<Address, number> };
    inner.nonces.clear();
    chain.used.clear();
    chain.chipsToday = 0n;

    // Close to that block, a lower nonce looks like an endpoint that lags, and nothing is sent.
    chain.block += 5n;
    expect(await send(await post(opts()))).toMatchObject({ status: 503, error: "UNAVAILABLE", reason: "stale_endpoint" });
    expect(chain.sent).toHaveLength(1);

    // Ten blocks past it, the record is taken to be wrong: lowered to the chain, and the learner served.
    chain.block += 10n;
    expect(await send(await post(opts()))).toMatchObject({ status: 200, reason: "nonce_reset" });
    expect(await send(await post(opts()))).toMatchObject({ status: 200, reason: undefined });
    expect(chain.sent.slice(1).map((r) => parseTransaction(r).nonce)).toEqual([0, 1]);
  });
});

// F2: the client-address day, shared by everyone behind one address.
describe("F2: the client-address day", () => {
  // F2-A, documented: the launch number. RATE_IP_PER_DAY in wrangler.jsonc is 40 until Ram picks the
  // launch numbers; at 40, the 41st learner served behind one address in a day is refused.
  it("refuses the 41st learner served on one address in a day while RATE_IP_PER_DAY is the launch number 40", async () => {
    for (let i = 0; i < 40; i++) {
      expect(await send(await post(opts({ ip: "198.18.9.9" })), PRODUCTION)).toMatchObject({ status: 200 });
    }
    expect(await send(await post(opts({ ip: "198.18.9.9" })), PRODUCTION)).toMatchObject({ status: 429, error: "RATE_LIMITED", reason: "limit:ip4" });
    expect(chain.sent).toHaveLength(40);
  });

  // F2-B: a stranger cannot use up a shared address's day with requests that are never sent.
  it("is not touched by a stranger's requests that the chain check refuses", async () => {
    chain.free.clear();
    for (let i = 0; i < 40; i++) {
      expect(await send(await post(opts({ ip: "198.18.9.10", lessonId: 99n })), PRODUCTION)).toMatchObject({ status: 403, error: "NOT_FREE" });
    }
    expect(chain.sent).toHaveLength(0);
    chain.free.add(1n);
    expect(await send(await post(opts({ ip: "198.18.9.10" })), PRODUCTION)).toMatchObject({ status: 200 });
  });
});

// F3: quota spent by requests the relay itself could not serve.
describe("F3: a refusal the relay causes gives the learner's quota back", () => {
  it("serves a learner after three requests the relay could not serve, and gives nothing back for the learner's own refusals", async () => {
    const learner = newLearner();
    chain.down = true;
    for (let i = 0; i < 3; i++) {
      expect(await send(await post(opts({ learner })), PRODUCTION)).toMatchObject({ status: 503, error: "UNAVAILABLE" });
    }
    chain.down = false;
    expect(await send(await post(opts({ learner })), PRODUCTION)).toMatchObject({ status: 200 });
    expect(chain.usedOf(learner.account.address, 1n)).toBe(1n);

    // A stale nonce is the learner's own: those hits stay spent, and the minute fills.
    const other = newLearner();
    for (let i = 0; i < 3; i++) {
      expect(await send(await post(opts({ learner: other, nonce: 5n })), PRODUCTION)).toMatchObject({ status: 409, error: "STALE_NONCE" });
    }
    expect(await send(await post(opts({ learner: other })), PRODUCTION)).toMatchObject({ status: 429, reason: "limit:id" });
  });
});

// F4: a design the Fab will refuse used to take a turn at the sender.
describe("F4: a design that does not fit its lesson is refused before the sender", () => {
  it("answers as the sender would for a retired lesson, wrong pins, a long netlist or too many parts, and asks the sender nothing", async () => {
    const tooLong = concat(Array.from({ length: 9 }, (_, i) => nand(i === 0 ? 2 : 2 + i, i === 0 ? 2 : 2 + i)));
    const tooMany = concat([...Array.from({ length: 6 }, (_, i) => nand(i === 0 ? 2 : 2 + i, i === 0 ? 2 : 2 + i)), latch(1), latch(1), latch(1)]);
    const cases: Array<[string, Partial<FreeRequestOptions>, () => void]> = [
      ["LessonRetired", {}, () => void (chain.lessons.get(1n)!.retired = true)],
      ["PinMismatch", { nIn: 2 }, () => undefined],
      ["NetlistTooLong", { netlist: tooLong }, () => undefined],
      ["TooManyParts", { netlist: tooMany }, () => undefined],
    ];
    const senderTurn = ["eth_blockNumber", "eth_getBlockByNumber", "eth_getTransactionCount", "eth_getBalance", "eth_estimateGas"];
    for (const [error, o, arrange] of cases) {
      chain.lessons.get(1n)!.retired = false;
      arrange();
      chain.methods.length = 0;
      const learner = newLearner();
      expect(await send(await post(opts({ learner, ...o })), PRODUCTION)).toMatchObject({ status: 422, error: "SIMULATION_FAILED", reason: `sim:${error}` });
      expect(chain.methods.filter((m) => senderTurn.includes(m))).toEqual([]);
      // The sender, asked directly with the same design, gives the same answer.
      const wire = await freeBody(opts({ learner, ...o }));
      const direct = (await e.SENDER.getByName(`audit-f4-${error}`).send(wire, Date.now() + 85_000)) as unknown as SendOutcome;
      expect(direct).toEqual({ ok: false, code: "SIMULATION_FAILED", reason: `sim:${error}` });
    }
    expect(chain.sent).toHaveLength(0);
  });
});
