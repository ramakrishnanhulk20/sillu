import { keccak256, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { DESIGN_TYPES } from "../../src/signature";
import { tokens, type FakePrivy, type TokenOptions } from "./privy";

export const ORIGIN = "https://sillu.test";
export const RELAY_URL = "https://relay.test/v1/free-tape-out";
/** Lesson 1, a NOT gate from one NAND, as in packages/contracts/script/course/Chips.sol. */
export const NOT_GATE: Hex = "0x00000002000002";
/** Lesson 2, an AND gate from two NANDs. */
export const AND_GATE: Hex = "0x0000000200000300000004000004";

export interface Learner {
  account: PrivateKeyAccount;
  sub: string;
  ip: string;
}

let made = 0;
/** A fresh wallet holding nothing, its own Privy user and its own client address. */
export function newLearner(): Learner {
  made++;
  return {
    account: privateKeyToAccount(generatePrivateKey()),
    sub: `did:privy:learner-${made}-${crypto.randomUUID()}`,
    ip: `198.51.${100 + Math.floor(made / 250)}.${(made % 250) + 1}`,
  };
}

export interface FreeRequestOptions {
  privy: FakePrivy;
  learner: Learner;
  fab: Address;
  chainId?: number;
  lessonId?: bigint;
  netlist?: Hex;
  /** Sent in place of the signed netlist, to break the hash. */
  sentNetlist?: Hex;
  nIn?: number;
  nOut?: number;
  nonce?: bigint;
  deadline?: bigint;
  /** Signs with this wallet instead of the learner's. */
  signer?: PrivateKeyAccount;
  token?: TokenOptions;
  noTokens?: boolean;
  origin?: string | null;
  ip?: string | null;
}

/** The JSON body a learner's browser would send: a design signed under the Fab's domain. */
export async function freeBody(o: FreeRequestOptions): Promise<Record<string, unknown>> {
  const netlist = o.netlist ?? NOT_GATE;
  const design = {
    learner: o.learner.account.address,
    lessonId: o.lessonId ?? 1n,
    netlistHash: keccak256(netlist),
    nIn: o.nIn ?? 1,
    nOut: o.nOut ?? 1,
    nonce: o.nonce ?? 0n,
    deadline: o.deadline ?? BigInt(Math.floor(Date.now() / 1000) + 600),
  };
  const signature = await (o.signer ?? o.learner.account).signTypedData({
    domain: { name: "Sillu Fab", version: "1", chainId: o.chainId ?? 196, verifyingContract: o.fab },
    types: DESIGN_TYPES,
    primaryType: "Design",
    message: design,
  });
  return {
    design: { ...design, lessonId: design.lessonId.toString(), nonce: design.nonce.toString(), deadline: design.deadline.toString() },
    signature,
    netlist: o.sentNetlist ?? netlist,
  };
}

/** Headers for a request from the learner's browser, with both Privy tokens. */
export async function freeHeaders(o: FreeRequestOptions): Promise<Record<string, string>> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const origin = o.origin === undefined ? ORIGIN : o.origin;
  if (origin !== null) h.origin = origin;
  const ip = o.ip === undefined ? o.learner.ip : o.ip;
  if (ip !== null) h["cf-connecting-ip"] = ip;
  if (!o.noTokens) {
    const t = await tokens(o.privy, { sub: o.learner.sub, wallets: [o.learner.account.address], ...o.token });
    h.authorization = `Bearer ${t.access}`;
    h["privy-id-token"] = t.identity;
  }
  return h;
}

export async function freeRequest(o: FreeRequestOptions, url = RELAY_URL): Promise<Request> {
  return new Request(url, { method: "POST", headers: await freeHeaders(o), body: JSON.stringify(await freeBody(o)) });
}
