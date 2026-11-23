import { createPublicClient, fallback, http, parseAbi } from "viem";

/** X Layer mainnet and the Sillu contracts on it. Addresses are public and fixed. */
export const XLAYER_CHAIN_ID = 196;
export const SILLU_CIRCUITS = "0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4" as const;

const RPC_URLS = ["https://xlayerrpc.okx.com", "https://rpc.xlayer.tech"] as const;

const circuitsAbi = parseAbi(["function nextId() view returns (uint256)"]);

let client: ReturnType<typeof createPublicClient> | undefined;

function publicClient() {
  client ??= createPublicClient({
    transport: fallback(RPC_URLS.map((url) => http(url, { timeout: 8_000, retryCount: 1 }))),
  });
  return client;
}

/**
 * How many chips have been taped out on the Sillu processor. TapeOut numbers circuits from 1, so
 * the last id issued is the count.
 */
export async function chipsOnProcessor(): Promise<number> {
  const c = publicClient();
  const id = await c.getChainId();
  if (id !== XLAYER_CHAIN_ID) throw new Error("not X Layer mainnet");
  const last = await c.readContract({ address: SILLU_CIRCUITS, abi: circuitsAbi, functionName: "nextId" });
  return Number(last);
}
