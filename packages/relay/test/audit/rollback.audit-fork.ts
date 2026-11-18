// F1 on the real Fab: a local anvil fork of X Layer (port 8546 only). A learner is served through the
// relay, then the fork is rolled back to the block before that transaction, as a sequencer reorg of
// its unsafe head would. The relay's own nonce on chain is back at its old value while its record says
// one higher; once the chain is well past the block it last saw mined, the relay lowers its record and
// serves learners again. Does not cover how often X Layer's sequencer reorgs, nor whether it would
// put the transaction back in a later block.
import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { createPublicClient, defineChain, encodeFunctionData, erc20Abi, getAddress, http, numberToHex, parseAbi, toHex, type Address, type Hex } from "viem";
import { fabAbi } from "../../src/abi/fab";
import { privyJwksUrl } from "../../src/privy";
import { json, routeFetch } from "../helpers/fetch";
import { fakePrivy, type FakePrivy } from "../helpers/privy";
import { freeBody, freeHeaders, newLearner, RELAY_URL } from "../helpers/request";

const realFetch = globalThis.fetch;
const FAB: Address = "0x223A525F6C129A56049e91f1469E41474a0E9528";
const BEM: Address = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
const BEM_HOLDER: Address = "0x571d447f4f24688ec35ccf07f1d6993655f6af15";
const e = env as unknown as { RPC_URLS: string; FORK_RELAY_ADDRESS: Address };
const self = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
const fork = createPublicClient({
  chain: defineChain({ id: 196, name: "X Layer fork", nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 }, rpcUrls: { default: { http: [e.RPC_URLS] } } }),
  transport: http(e.RPC_URLS, { timeout: 120_000, retryCount: 0 }),
});
let privy: FakePrivy;
let rpcId = 0;
async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  const res = await realFetch(e.RPC_URLS, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error !== undefined) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}
async function sendAs(from: Address, to: Address, data: Hex, value = 0n): Promise<void> {
  await rpc("anvil_impersonateAccount", [from]);
  const hash = await rpc<Hex>("eth_sendTransaction", [{ from, to, data, value: toHex(value) }]);
  const receipt = await fork.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error("a fork set-up transaction failed");
}

beforeAll(async () => {
  expect(["127.0.0.1", "localhost"]).toContain(new URL(e.RPC_URLS).hostname);
  expect(new URL(e.RPC_URLS).port).toBe("8546");
  expect((await rpc<string>("web3_clientVersion")).toLowerCase().startsWith("anvil")).toBe(true);
  expect(await rpc<string>("eth_chainId")).toBe("0xc4");
  privy = await fakePrivy("sillu-fork-app");
  routeFetch({ [privyJwksUrl(privy.appId)]: () => json(privy.jwks), [new URL(e.RPC_URLS).href]: (_u, r) => realFetch(r) });
  const relay = getAddress(e.FORK_RELAY_ADDRESS);
  const operator = await fork.readContract({ address: FAB, abi: parseAbi(["function owner() view returns (address)"]), functionName: "owner" });
  await rpc("anvil_setBalance", [operator, toHex(10n ** 19n)]);
  await rpc("anvil_setBalance", [BEM_HOLDER, toHex(10n ** 18n)]);
  await rpc("anvil_setBalance", [relay, toHex(10n ** 16n)]);
  await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setRelay", args: [relay] }));
  await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setDailyFreeCap", args: [10n] }));
  await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "fundOkbFloat" }), 10n ** 16n);
  await sendAs(BEM_HOLDER, BEM, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [FAB, 10_000_000n] }));
});

async function serve(): Promise<{ status: number; body: Record<string, string> }> {
  const learner = newLearner();
  const o = { privy, learner, fab: FAB, deadline: (await fork.getBlock()).timestamp + 900n };
  const res = await self.fetch(new Request(RELAY_URL, { method: "POST", headers: await freeHeaders(o), body: JSON.stringify(await freeBody(o)) }));
  return { status: res.status, body: (await res.json()) as Record<string, string> };
}

// F1: a nonce record left above the chain by a rollback.
it("F1: after a rollback of the relay's last transaction, later learners are served again", async () => {
  const relay = getAddress(e.FORK_RELAY_ADDRESS);
  const snapshot = await rpc<string>("evm_snapshot");
  const nonceStart = await fork.getTransactionCount({ address: relay });

  const first = await serve();
  expect(first.status).toBe(200);
  expect(await fork.getTransactionCount({ address: relay })).toBe(nonceStart + 1);

  // The chain forgets the transaction, then grows past the block the relay last saw mined.
  expect(await rpc<boolean>("evm_revert", [snapshot])).toBe(true);
  await rpc("anvil_mine", [numberToHex(50)]);
  expect(await fork.getTransactionCount({ address: relay })).toBe(nonceStart);

  const answers: string[] = [];
  for (let i = 0; i < 3; i++) {
    const again = await serve();
    answers.push(`${again.status} ${again.body.error ?? "OK"}`);
    expect(again.status).toBe(200);
    await rpc("anvil_mine", [numberToHex(20)]);
  }
  expect(await fork.getTransactionCount({ address: relay })).toBe(nonceStart + 3);
  console.log(`PROOF F1 on the fork: first learner ${first.status}; after rollback the relay nonce is ${nonceStart} again and three more learners got ${answers.join(" | ")}; relay nonce now ${nonceStart + 3}`);
});
