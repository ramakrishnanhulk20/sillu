// The free path end to end, through the real Worker and its Durable Objects, against the live Fab,
// Grader, Credential and TapeOut processor on a local anvil fork of X Layer mainnet (chain id 196 kept,
// so the Fab's signing domain is the real one). Run with scripts/fork-e2e.sh (from packages/relay), which starts the
// fork, opens the free path on it and stops it again. Does not cover real Privy tokens (a stand-in key
// signs them), Cloudflare's network, or X Layer's own sequencer: anvil mines each transaction at once.
import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { createPublicClient, defineChain, getAddress, hashTypedData, http, keccak256, parseAbi, type Address, type Hex } from "viem";
import { fabAbi } from "../../src/abi/fab";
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

beforeAll(async () => {
  privy = await fakePrivy("sillu-fork-app");
  routeFetch({ [privyJwksUrl(privy.appId)]: () => json(privy.jwks), [new URL(e.RPC_URLS).href]: (_u, r) => realFetch(r) });
  expect(await fork.getChainId()).toBe(196);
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
