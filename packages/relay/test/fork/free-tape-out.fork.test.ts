// The free path end to end, through the real Worker and its Durable Objects, against the live Fab,
// Grader, Credential and TapeOut processor on a local anvil fork of X Layer mainnet (chain id 196 kept,
// so the Fab's signing domain is the real one). Run with scripts/fork-e2e.sh (from packages/relay),
// which starts the fork and stops it again. Before anything else this file checks the node is anvil on
// this machine with chain id 196, then has the fork's operator name this run's throwaway relay key and
// fill the floats, on the fork only. Does not cover real Privy tokens (a stand-in key signs them),
// Cloudflare's network, or X Layer's own sequencer: anvil mines each transaction at once.
import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { concat, createPublicClient, defineChain, encodeFunctionData, erc20Abi, getAddress, hashTypedData, hexToBigInt, http, keccak256, numberToHex, parseAbi, toHex, type Address, type Hex } from "viem";
import { fabAbi } from "../../src/abi/fab";
import { GAS_LIMIT_CAP } from "../../src/chain";
import { privyJwksUrl } from "../../src/privy";
import { DESIGN_TYPES } from "../../src/signature";
import { json, routeFetch } from "../helpers/fetch";
import { fakePrivy, type FakePrivy } from "../helpers/privy";
import { AND_GATE, freeBody, freeHeaders, newLearner, NOT_GATE, RELAY_URL, type FreeRequestOptions } from "../helpers/request";

const realFetch = globalThis.fetch;
const FAB: Address = "0x223A525F6C129A56049e91f1469E41474a0E9528";
const GRADER: Address = "0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D";
const CIRCUITS: Address = "0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4";
const CREDENTIAL: Address = "0x7488BcbFc997737129df58F6A929423df51EE454";
const BOOK: Address = "0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668";
const bookAbi = parseAbi([
  "struct Lesson { uint32 nIn; uint32 nOut; bool stateful; uint32 runs; uint32 tests; uint32 fixedTests; uint32 beats; uint32 maxParts; uint32 maxGates; uint32 maxStateBits; uint32 maxReuses; uint32 maxNetlistBytes; uint32 gasPerBeat; bool retired; }",
  "function lesson(uint256) view returns (Lesson)",
]);
const BEM: Address = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
/** An address holding BEM on mainnet. Impersonated on the fork only, to fill the Fab's BEM float. */
const BEM_HOLDER: Address = "0x571d447f4f24688ec35ccf07f1d6993655f6af15";
/** The production relays, retired and current. This run's throwaway key must be neither. */
const PRODUCTION_RELAYS: Address[] = ["0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c", "0x0DfB6b2f8De9F28d90798381C34076450cb09114"];
const viewAbi = parseAbi([
  "function ownerOf(uint256) view returns (address)",
  "function passedBy(uint256) view returns (address)",
  "function tokenOf(address, uint256) view returns (uint256)",
]);

const e = env as unknown as { RPC_URLS: string; FORK_RELAY_ADDRESS: Address };
const self = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
const fork = createPublicClient({
  chain: defineChain({ id: 196, name: "X Layer fork", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [e.RPC_URLS] } } }),
  transport: http(e.RPC_URLS, { timeout: 120_000, retryCount: 0 }),
});
let privy: FakePrivy;

let rpcId = 0;
async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const res = await realFetch(e.RPC_URLS, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error !== undefined) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

/** Sends a transaction from an impersonated account on the fork and requires it to succeed. */
async function sendAs(from: Address, to: Address, data: Hex, value = 0n): Promise<void> {
  await rpc("anvil_impersonateAccount", [from]);
  const hash = await rpc<Hex>("eth_sendTransaction", [{ from, to, data, value: toHex(value) }]);
  const receipt = await fork.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error("a fork set-up transaction failed");
}

beforeAll(async () => {
  // The scope check: only a local anvil with chain id 196 is ever sent anything.
  expect(["127.0.0.1", "localhost"]).toContain(new URL(e.RPC_URLS).hostname);
  expect((await rpc<string>("web3_clientVersion")).toLowerCase().startsWith("anvil")).toBe(true);
  expect(await rpc<string>("eth_chainId")).toBe("0xc4");
  const relay = getAddress(e.FORK_RELAY_ADDRESS);
  expect(PRODUCTION_RELAYS.map((a) => getAddress(a))).not.toContain(relay);

  privy = await fakePrivy("sillu-fork-app");
  routeFetch({ [privyJwksUrl(privy.appId)]: () => json(privy.jwks), [new URL(e.RPC_URLS).href]: (_u, r) => realFetch(r) });

  const operator = await fork.readContract({ address: FAB, abi: parseAbi(["function owner() view returns (address)"]), functionName: "owner" });
  await rpc("anvil_setBalance", [operator, toHex(10n ** 19n)]);
  await rpc("anvil_setBalance", [BEM_HOLDER, toHex(10n ** 18n)]);
  // 0.01 OKB for the throwaway relay's gas.
  await rpc("anvil_setBalance", [relay, toHex(10n ** 16n)]);
  await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setRelay", args: [relay] }));
  await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setDailyFreeCap", args: [10n] }));
  await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "fundOkbFloat" }), 10n ** 16n);
  await sendAs(BEM_HOLDER, BEM, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [FAB, 10_000_000n] }));
  const okbFloat = await fork.readContract({ address: FAB, abi: fabAbi, functionName: "okbFloat" });
  const bemFloat = await fork.readContract({ address: BEM, abi: erc20Abi, functionName: "balanceOf", args: [FAB] });
  console.log(`SETUP on the fork: relay ${relay} (throwaway), daily cap 10, OKB float ${okbFloat}, BEM float ${bemFloat}`);
});

const post = async (o: FreeRequestOptions) => {
  const headers = await freeHeaders(o);
  const body = JSON.stringify(await freeBody(o));
  return () => new Request(RELAY_URL, { method: "POST", headers, body });
};
const send = async (make: () => Request) => {
  const res = await self.fetch(make());
  return { status: res.status, body: (await res.json()) as Record<string, string> };
};
const triesUsed = (who: Address, lesson: bigint) => fork.readContract({ address: FAB, abi: fabAbi, functionName: "freeTriesUsed", args: [who, lesson] });

it("tapes out and grades a free chip for a learner with no coin, once per signature and once per moment", async () => {
  const learner = newLearner();
  const me = learner.account.address;
  const relay = getAddress(e.FORK_RELAY_ADDRESS);
  expect(await fork.getBalance({ address: me })).toBe(0n);
  expect(await fork.readContract({ address: FAB, abi: fabAbi, functionName: "relay" })).toBe(relay);
  const deadline = (await fork.getBlock()).timestamp + 900n;

  // The digest the learner's wallet signs is the digest the live Fab checks.
  const design = { learner: me, lessonId: 1n, netlistHash: keccak256(NOT_GATE), nIn: 1, nOut: 1, nonce: 0n, deadline };
  const onChain = await fork.readContract({ address: FAB, abi: fabAbi, functionName: "designDigest", args: [design] });
  const local = hashTypedData({ domain: { name: "Sillu Fab", version: "1", chainId: 196, verifyingContract: FAB }, types: DESIGN_TYPES, primaryType: "Design", message: design });
  expect(onChain).toBe(local);

  const lesson1 = await post({ privy, learner, fab: FAB, deadline });
  const first = await send(lesson1);
  expect(first.status).toBe(200);
  const chip = BigInt(first.body.circuitId!);
  const receipt = await fork.getTransactionReceipt({ hash: first.body.txHash as Hex });
  expect(receipt.status).toBe("success");
  expect(getAddress(receipt.from)).toBe(relay);
  expect(await fork.readContract({ address: CIRCUITS, abi: viewAbi, functionName: "ownerOf", args: [chip] })).toBe(me);
  expect(await fork.readContract({ address: GRADER, abi: viewAbi, functionName: "passedBy", args: [chip] })).toBe(me);
  const credential = await fork.readContract({ address: CREDENTIAL, abi: viewAbi, functionName: "tokenOf", args: [me, 1n] });
  expect(credential).toBeGreaterThan(0n);
  expect(await fork.readContract({ address: CREDENTIAL, abi: viewAbi, functionName: "ownerOf", args: [credential] })).toBe(me);
  expect(await fork.getBalance({ address: me })).toBe(0n);
  expect(await triesUsed(me, 1n)).toBe(1n);
  console.log(`PROOF lesson 1: tx ${first.body.txHash} chip ${chip} owner ${me} passedBy ${me} credential ${credential} learner balance 0 freeTriesUsed 1 gas ${receipt.gasUsed}`);

  const nonceBefore = await fork.getTransactionCount({ address: relay });
  const replay = await send(lesson1);
  expect(replay).toEqual({ status: 409, body: { error: "STALE_NONCE" } });
  expect(await fork.getTransactionCount({ address: relay })).toBe(nonceBefore);
  console.log(`PROOF replay: ${replay.status} ${replay.body.error}, relay nonce ${nonceBefore} before and after`);

  const lesson2 = await post({ privy, learner, fab: FAB, deadline, lessonId: 2n, netlist: AND_GATE, nIn: 2, nOut: 1 });
  const both = await Promise.all([send(lesson2), send(lesson2)]);
  const statuses = both.map((r) => r.status).sort();
  expect(statuses.filter((s) => s === 200)).toHaveLength(1);
  const sent = both.find((r) => r.status === 200)!;
  const other = both.find((r) => r.status !== 200)!;
  expect(["RATE_LIMITED", "STALE_NONCE"]).toContain(other.body.error);
  expect(await fork.getTransactionCount({ address: relay })).toBe(nonceBefore + 1);
  expect(await triesUsed(me, 2n)).toBe(1n);
  const chip2 = BigInt(sent.body.circuitId!);
  expect(await fork.readContract({ address: GRADER, abi: viewAbi, functionName: "passedBy", args: [chip2] })).toBe(me);
  expect(await fork.getBalance({ address: me })).toBe(0n);
  console.log(`PROOF two at once: statuses ${statuses.join(",")} refused with ${other.body.error}, relay nonce ${nonceBefore} -> ${nonceBefore + 1}, lesson 2 chip ${chip2} passedBy ${me}`);
});

/**
 * The dearest chip a lesson without memory or reuse allows: its own parts, up to maxParts, each NAND
 * reading the signal before it, as in the chain shape of packages/contracts/test/Allowance.fork.t.sol.
 */
function longestChain(nIn: number, parts: number): Hex {
  const records: Hex[] = [];
  let last = 2 + nIn - 1;
  for (let i = 0; i < parts; i++) {
    records.push(concat(["0x00", numberToHex(last, { size: 3 }), numberToHex(last, { size: 3 })]));
    last = 2 + nIn + i;
  }
  return concat(records);
}

it("gives the dearest chip of every free lesson less than the gas cap over 1.2", async () => {
  const relay = getAddress(e.FORK_RELAY_ADDRESS);
  const learner = newLearner();
  const me = learner.account.address;
  const ceiling = (GAS_LIMIT_CAP * 10n) / 12n;
  // Each lesson needs the one before it passed, so the learner passes each with its reference design
  // through the relay before the next lesson's dearest chip is estimated.
  const reference: Record<number, { netlist: Hex; nIn: number }> = { 1: { netlist: NOT_GATE, nIn: 1 }, 2: { netlist: AND_GATE, nIn: 2 } };
  for (const lessonId of [1n, 2n, 3n]) {
    const l = await fork.readContract({ address: BOOK, abi: bookAbi, functionName: "lesson", args: [lessonId] });
    expect(l.stateful || l.maxStateBits !== 0 || l.maxReuses !== 0).toBe(false);
    const netlist = longestChain(l.nIn, l.maxParts);
    expect((netlist.length - 2) / 2).toBeLessThanOrEqual(l.maxNetlistBytes);
    const design = {
      learner: me,
      lessonId,
      netlistHash: keccak256(netlist),
      nIn: l.nIn,
      nOut: l.nOut,
      nonce: await triesUsed(me, lessonId),
      deadline: (await fork.getBlock()).timestamp + 900n,
    };
    const signature = await learner.account.signTypedData({
      domain: { name: "Sillu Fab", version: "1", chainId: 196, verifyingContract: FAB },
      types: DESIGN_TYPES,
      primaryType: "Design",
      message: design,
    });
    const data = encodeFunctionData({ abi: fabAbi, functionName: "tapeOutSponsored", args: [design, signature, netlist] });
    const estimate = hexToBigInt(await rpc<Hex>("eth_estimateGas", [{ from: relay, to: FAB, data }, "latest"]));
    console.log(`PROOF gas, lesson ${lessonId}: ${l.maxParts} NANDs in a chain estimate ${estimate}, under ${ceiling}`);
    expect(estimate).toBeLessThan(ceiling);

    const ref = reference[Number(lessonId)];
    if (ref !== undefined) {
      const pass = await post({ privy, learner, fab: FAB, lessonId, netlist: ref.netlist, nIn: ref.nIn, nOut: 1, deadline: (await fork.getBlock()).timestamp + 900n });
      expect((await send(pass)).status).toBe(200);
    }
  }
});
