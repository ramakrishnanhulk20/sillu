// Attacks on the free path end to end: the real Worker and its Durable Objects in front of the live
// Fab, Grader and Credential, read into a local anvil fork of X Layer on port 8546 (chain id 196 is
// kept, so the Fab's signing domain is the real one). The relay key is the throwaway key this test
// run made for itself; the fork's Fab is told to name it by the impersonated operator, and the real
// relay key signs nothing. Before touching anything the file checks that the node on port 8546 is
// anvil, on this machine, with chain id 196, and the whole file is skipped when it is not there:
// start it with: anvil --fork-url https://xlayerrpc.okx.com --port 8546 --chain-id 196. Every test asserts a
// refusal. Does not cover real Privy tokens (a stand-in key signs them), Cloudflare's network, or X
// Layer's sequencer: anvil makes a block only when a transaction arrives.
import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { encodeFunctionData, getAddress, hexToBigInt, parseAbi, slice, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { fabAbi } from "../../src/abi/fab";
import { privyJwksUrl } from "../../src/privy";
import { json, routeFetch } from "../helpers/fetch";
import { fakePrivy, type FakePrivy } from "../helpers/privy";
import { freeBody, freeHeaders, newLearner, NOT_GATE, RELAY_URL, type FreeRequestOptions, type Learner } from "../helpers/request";

const realFetch = globalThis.fetch;
const FORK = "http://127.0.0.1:8546";
const FAB: Address = "0x223A525F6C129A56049e91f1469E41474a0E9528";
const GRADER: Address = "0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D";
const CREDENTIAL: Address = "0x7488BcbFc997737129df58F6A929423df51EE454";
const BEM: Address = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** An address holding BEM on mainnet, the one scripts/fork-e2e.sh uses. Impersonated on the fork only. */
const BEM_HOLDER: Address = "0x571d447f4f24688ec35ccf07f1d6993655f6af15";
/** The real relay's public address. Its key must not be the one in use here. */
const REAL_RELAY: Address = "0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c";
/** A wrong NOT gate: one NAND of constant zero with itself, which answers one whatever goes in. */
const ALWAYS_ONE: Hex = "0x00000000000000";
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

const e = env as unknown as { RELAY_PRIVATE_KEY: Hex; TEST_RELAY_ADDRESS: Address };
const self = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
const views = parseAbi([
  "function owner() view returns (address)",
  "function ownerOf(uint256) view returns (address)",
  "function passedBy(uint256) view returns (address)",
  "function tokenOf(address, uint256) view returns (uint256)",
  "function statusOf(uint256) view returns (uint8, uint32, uint32)",
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address, uint256) returns (bool)",
  "function getCurrentBlockTimestamp() view returns (uint256)",
]);

let rpcId = 0;
async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const res = await realFetch(FORK, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error !== undefined) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

// The scope check: only a local anvil with chain id 196 is ever sent anything.
async function forkIsOurs(): Promise<boolean> {
  try {
    const host = new URL(FORK).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") return false;
    const client = await rpc<string>("web3_clientVersion");
    const chainId = await rpc<string>("eth_chainId");
    return client.toLowerCase().startsWith("anvil") && chainId === "0xc4";
  } catch {
    return false;
  }
}
const forkUp = await forkIsOurs();

interface Receipt {
  status: Hex;
  gasUsed: Hex;
  effectiveGasPrice: Hex;
  from: Address;
  to: Address | null;
}

async function call(to: Address, data: Hex): Promise<Hex> {
  return rpc<Hex>("eth_call", [{ to, data }, "latest"]);
}

/** The first word of a view call's answer. */
const read = async (to: Address, functionName: string, args: readonly unknown[] = []) =>
  hexToBigInt(slice(await call(to, encodeFunctionData({ abi: views, functionName, args } as never)), 0, 32));

const fabRead = async (functionName: string, args: readonly unknown[] = []) =>
  hexToBigInt(slice(await call(FAB, encodeFunctionData({ abi: fabAbi, functionName, args } as never)), 0, 32));

/** Sends a transaction from an impersonated account on the fork and requires it to succeed. */
async function sendAs(from: Address, to: Address, data: Hex, value = 0n): Promise<void> {
  await rpc("anvil_impersonateAccount", [from]);
  const hash = await rpc<Hex>("eth_sendTransaction", [{ from, to, data, value: `0x${value.toString(16)}` }]);
  let receipt: Receipt | null = null;
  for (let i = 0; i < 240 && receipt === null; i++) {
    receipt = await rpc<Receipt | null>("eth_getTransactionReceipt", [hash]);
    if (receipt === null) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (receipt?.status !== "0x1") throw new Error("a fork set-up transaction failed");
}

const relayNonce = async () => Number(hexToBigInt(await rpc<Hex>("eth_getTransactionCount", [e.TEST_RELAY_ADDRESS, "latest"])));
const latestTimestamp = async () => hexToBigInt((await rpc<{ timestamp: Hex }>("eth_getBlockByNumber", ["latest", false])).timestamp);

/** The receipt of the relay's most recent transaction. */
async function lastRelayReceipt(): Promise<Receipt> {
  const block = await rpc<{ transactions: { hash: Hex; from: Address }[] }>("eth_getBlockByNumber", ["latest", true]);
  const mine = block.transactions.find((t) => getAddress(t.from) === getAddress(e.TEST_RELAY_ADDRESS));
  if (mine === undefined) throw new Error("the latest block holds no relay transaction");
  return (await rpc<Receipt>("eth_getTransactionReceipt", [mine.hash]))!;
}

let privy: FakePrivy;
let operator: Address;
/** Every transaction hash the relay was given back for a broadcast, in order. */
const broadcast: Hex[] = [];
/** While true, the fork makes one block just before each of the relay's broadcasts and one just after. */
let aBlockPassesBeforeEachSend = false;

/** The reason tag of the relay's last log line, which tells apart refusals that share a code. */
let lastReason: string | undefined;

async function post(o: Partial<FreeRequestOptions> & { learner: Learner }, mutate?: (body: Record<string, unknown>) => void): Promise<{ status: number; body: Record<string, string> }> {
  const full: FreeRequestOptions = { privy, fab: FAB, ...o };
  const body = await freeBody(full);
  mutate?.(body);
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void lines.push(a.map(String).join(" ")));
  try {
    const res = await self.fetch(new Request(RELAY_URL, { method: "POST", headers: await freeHeaders(full), body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Record<string, string> };
  } finally {
    spy.mockRestore();
    const line = lines.flatMap((l) => (l.startsWith("{") ? [JSON.parse(l) as { reason?: string }] : [])).at(-1);
    lastReason = line?.reason;
  }
}

const deadlineAhead = async () => (await latestTimestamp()) + 900n;

describe.skipIf(!forkUp)("against the live Fab on a local fork", () => {
  beforeAll(async () => {
    expect(privateKeyToAccount(e.RELAY_PRIVATE_KEY).address).toBe(getAddress(e.TEST_RELAY_ADDRESS));
    expect(getAddress(e.TEST_RELAY_ADDRESS)).not.toBe(REAL_RELAY);

    privy = await fakePrivy("sillu-test-app");
    const toFork = async (_u: string, r: Request) => {
      const text = await r.text();
      const sending = text.includes('"eth_sendRawTransaction"');
      if (sending && aBlockPassesBeforeEachSend) await rpc("evm_mine");
      const res = await realFetch(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: text });
      if (!sending) return res;
      const answer = (await res.json()) as { result?: Hex };
      if (answer.result !== undefined) broadcast.push(answer.result);
      if (aBlockPassesBeforeEachSend) {
        // One second on: the block that takes the relay's transaction.
        await rpc("evm_setNextBlockTimestamp", [`0x${((await latestTimestamp()) + 1n).toString(16)}`]);
        await rpc("evm_mine");
      }
      return json(answer);
    };
    routeFetch({ [privyJwksUrl(privy.appId)]: () => json(privy.jwks), "https://rpc.test.invalid/": toFork, "https://rpc2.test.invalid/": toFork });

    operator = getAddress(slice(await call(FAB, encodeFunctionData({ abi: views, functionName: "owner" })), 12, 32));
    await rpc("anvil_setBalance", [operator, "0x8AC7230489E80000"]);
    await rpc("anvil_setBalance", [BEM_HOLDER, "0xDE0B6B3A7640000"]);
    await rpc("anvil_setBalance", [e.TEST_RELAY_ADDRESS, "0xB1A2BC2EC50000"]);
    await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setRelay", args: [e.TEST_RELAY_ADDRESS] }));
    await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setDailyFreeCap", args: [200n] }));
    await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "fundOkbFloat" }), 50_000_000_000_000_000n);
    await sendAs(BEM_HOLDER, BEM, encodeFunctionData({ abi: views, functionName: "transfer", args: [FAB, 30_000_000n] }));

    // One honest tape-out first, with no clock on it, so the fork has fetched from X Layer every
    // slot a tape-out reads before the timed requests below.
    const first = await post({ learner: newLearner(), deadline: await deadlineAhead() });
    if (first.status !== 200) {
      const again = await post({ learner: newLearner(), deadline: await deadlineAhead() });
      expect(again.status).toBe(200);
    }
  }, 300_000);

  it("serves a learner who holds no coin, and the chip and credential are theirs", async () => {
    const learner = newLearner();
    const me = learner.account.address;
    const r = await post({ learner, deadline: await deadlineAhead() });
    expect(r.status).toBe(200);
    const chip = BigInt(r.body.circuitId!);
    expect(getAddress(slice(await call(GRADER, encodeFunctionData({ abi: views, functionName: "passedBy", args: [chip] })), 12, 32))).toBe(me);
    expect(await read(CREDENTIAL, "tokenOf", [me, 1n])).toBeGreaterThan(0n);
    expect(hexToBigInt(await rpc<Hex>("eth_getBalance", [me, "latest"]))).toBe(0n);
    expect((await lastRelayReceipt()).status).toBe("0x1");
  }, 120_000);

  it("refuses a replayed request without sending anything", async () => {
    const learner = newLearner();
    const deadline = await deadlineAhead();
    expect((await post({ learner, deadline })).status).toBe(200);
    const nonce = await relayNonce();
    expect(await post({ learner, deadline })).toEqual({ status: 409, body: { error: "STALE_NONCE" } });
    expect(await relayNonce()).toBe(nonce);
    expect(await fabRead("freeTriesUsed", [learner.account.address, 1n])).toBe(1n);
  }, 120_000);

  it("refuses a design signed for another chain or another contract", async () => {
    const nonce = await relayNonce();
    const deadline = await deadlineAhead();
    for (const o of [{ chainId: 1 }, { chainId: 195 }, { fab: GRADER }, { fab: REAL_RELAY }]) {
      const learner = newLearner();
      expect(await post({ learner, deadline, ...o })).toEqual({ status: 403, body: { error: "BAD_SIGNATURE" } });
      expect(await fabRead("freeTriesUsed", [learner.account.address, 1n])).toBe(0n);
    }
    expect(await relayNonce()).toBe(nonce);
  }, 120_000);

  it("refuses the malleable twin of a learner's signature, and then takes the signature itself", async () => {
    const learner = newLearner();
    const deadline = await deadlineAhead();
    const nonce = await relayNonce();
    const twin = await post({ learner, deadline }, (body) => {
      const sig = body.signature as Hex;
      const s = SECP256K1_N - hexToBigInt(slice(sig, 32, 64));
      const v = hexToBigInt(slice(sig, 64, 65)) === 27n ? "1c" : "1b";
      body.signature = `${slice(sig, 0, 32)}${s.toString(16).padStart(64, "0")}${v}`;
    });
    expect(twin).toEqual({ status: 403, body: { error: "BAD_SIGNATURE" } });
    expect(await relayNonce()).toBe(nonce);
    expect((await post({ learner, deadline })).status).toBe(200);
  }, 120_000);

  it("cannot pass a chip: a wrong design is sent, failed on chain, and earns nothing", async () => {
    const learner = newLearner();
    const me = learner.account.address;
    const r = await post({ learner, deadline: await deadlineAhead(), netlist: ALWAYS_ONE });
    expect(r.status).toBe(200);
    const chip = BigInt(r.body.circuitId!);
    expect(hexToBigInt(slice(await call(GRADER, encodeFunctionData({ abi: views, functionName: "passedBy", args: [chip] })), 0, 32))).toBe(0n);
    expect(await read(GRADER, "statusOf", [chip])).toBe(4n);
    expect(await read(CREDENTIAL, "tokenOf", [me, 1n])).toBe(0n);
    expect(await fabRead("freeTriesUsed", [me, 1n])).toBe(1n);
  }, 120_000);

  it("sends six learners' requests arriving together one after another, with no gap and no revert", async () => {
    const nonce = await relayNonce();
    const deadline = await deadlineAhead();
    const answers = await Promise.all(Array.from({ length: 6 }, () => post({ learner: newLearner(), deadline })));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(await relayNonce()).toBe(nonce + 6);
    for (const a of answers) {
      const receipt = await rpc<Receipt>("eth_getTransactionReceipt", [a.body.txHash]);
      expect(receipt.status).toBe("0x1");
    }
  }, 240_000);

  it("sends exactly what the day's cap has room for when more arrive together, and nothing that reverts", async () => {
    const today = (await latestTimestamp()) / 86_400n;
    const made = (await fabRead("freeDay")) === today ? await fabRead("freeChipsToday") : 0n;
    await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setDailyFreeCap", args: [made + 3n] }));
    const nonce = await relayNonce();
    const deadline = await deadlineAhead();
    try {
      const answers = await Promise.all(Array.from({ length: 6 }, () => post({ learner: newLearner(), deadline })));
      expect(answers.filter((a) => a.status === 200)).toHaveLength(3);
      for (const a of answers.filter((x) => x.status !== 200)) expect(a).toEqual({ status: 429, body: { error: "DAILY_CAP" } });
      expect(await relayNonce()).toBe(nonce + 3);
      expect(await fabRead("freeChipsToday")).toBe(made + 3n);
    } finally {
      await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setDailyFreeCap", args: [200n] }));
    }
  }, 240_000);

  // R3, on a real Fab. The design's deadline is the timestamp of the block X Layer will make next,
  // so it passes the relay's checks, its simulation on the latest block and its gas estimate on the
  // block being built. X Layer makes a block every second whatever the relay is doing, and here
  // the fork is made to do the same thing once: its clock is taken off the wall clock, the next
  // block is given its timestamp in advance, and that block is made, without the relay's
  // transaction in it, just as the relay sends. The transaction lands in the block one second
  // after that, past its deadline. The Fab reverts, the relay has paid for a failed transaction, and the learner's free
  // try is untouched, so the same learner can do it again.
  it("never broadcasts a design built to pass its simulation and expire before it is mined", async () => {
    const before = broadcast.length;
    const attacker = newLearner();
    const balance = hexToBigInt(await rpc<Hex>("eth_getBalance", [e.TEST_RELAY_ADDRESS, "latest"]));
    let answer: { status: number; body: Record<string, string> };
    await rpc("evm_setAutomine", [false]);
    try {
      const latest = await latestTimestamp();
      await rpc("evm_setNextBlockTimestamp", [`0x${(latest + 1n).toString(16)}`]);
      aBlockPassesBeforeEachSend = true;
      answer = await post({ learner: attacker, deadline: latest + 1n });
    } finally {
      aBlockPassesBeforeEachSend = false;
      await rpc("evm_setAutomine", [true]);
    }

    let reverted = 0;
    let gasOfReverts = 0n;
    const hashes = broadcast.slice(before);
    for (const hash of hashes) {
      const receipt = await rpc<Receipt>("eth_getTransactionReceipt", [hash]);
      if (receipt.status !== "0x1") {
        reverted++;
        gasOfReverts += hexToBigInt(receipt.gasUsed) * hexToBigInt(receipt.effectiveGasPrice);
      }
    }
    const paid = balance - hexToBigInt(await rpc<Hex>("eth_getBalance", [e.TEST_RELAY_ADDRESS, "latest"]));
    console.log(
      `deadline race on the fork: the relay answered ${answer.status} ${answer.body.error ?? "OK"} (${lastReason ?? "no reason"}); it broadcast ${hashes.length} ` +
        `transaction(s) ${hashes.join(",")}; ${reverted} reverted on chain, costing it ${gasOfReverts} wei of ${paid} wei paid; ` +
        `the sender's free tries used ${await fabRead("freeTriesUsed", [attacker.account.address, 1n])}`,
    );
    expect(reverted).toBe(0);
  }, 120_000);
});

describe("the local fork", () => {
  it("is running, or this file's attacks were skipped", () => {
    if (!forkUp) console.log("SKIPPED: no anvil with chain id 196 on 127.0.0.1:8546. Start it with: anvil --fork-url https://xlayerrpc.okx.com --port 8546 --chain-id 196");
    expect(typeof forkUp).toBe("boolean");
  });

  it.skipIf(!forkUp)("answers for chain 196 and the NOT gate is the lesson 1 design", async () => {
    expect(await rpc<string>("eth_chainId")).toBe("0xc4");
    expect(NOT_GATE).toBe("0x00000002000002");
    expect(await read(MULTICALL3, "getCurrentBlockTimestamp")).toBeGreaterThan(0n);
  });
});
