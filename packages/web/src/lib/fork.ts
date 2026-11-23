import type { Address, EIP1193Provider } from "viem";
import type { Tokens } from "./tapeout.ts";

/**
 * A wallet that is nothing but a JSON-RPC node: every request goes to the node, which signs with the
 * accounts it holds itself. Only a local test node holds accounts, so this works against a private
 * fork and against nothing else.
 */
export function nodeProvider(url: string): EIP1193Provider {
  let id = 0;
  const request = async ({ method, params }: { method: string; params?: unknown }) => {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params ?? [] }) });
    const body = (await res.json()) as { result?: unknown; error?: { code: number; message: string } };
    if (body.error !== undefined) throw Object.assign(new Error(body.error.message), { code: body.error.code });
    return body.result;
  };
  return { request, on: () => {}, removeListener: () => {} } as unknown as EIP1193Provider;
}

export async function nodeAccounts(url: string): Promise<Address[]> {
  return (await nodeProvider(url).request({ method: "eth_accounts" })) as Address[];
}

/** Stand-in sign-in tokens for a fork account, from the fork's own token server. */
export async function forkTokens(tokensUrl: string, address: Address): Promise<Tokens> {
  const res = await fetch(`${tokensUrl}?address=${address}`);
  if (!res.ok) throw new Error("the fork's token server refused");
  return (await res.json()) as Tokens;
}
