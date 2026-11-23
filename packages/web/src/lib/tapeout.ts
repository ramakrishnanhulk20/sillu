import {
  BaseError,
  ContractFunctionRevertedError,
  UserRejectedRequestError,
  createWalletClient,
  custom,
  defineChain,
  hexToBigInt,
  keccak256,
  multicall3Abi,
  numberToHex,
  parseEventLogs,
  slice,
  zeroAddress,
  type Address,
  type EIP1193Provider,
  type Hex,
  type PublicClient,
} from "viem";
import { credentialAbi, errorsAbi, fabAbi, graderAbi } from "./abi.ts";
import { CREDENTIAL, FAB, GRADER, MULTICALL3, type CourseLesson } from "./course.ts";
import { EXPLORER, RPC_URLS, XLAYER_CHAIN_ID } from "./site.ts";

export const xlayer = defineChain({
  id: XLAYER_CHAIN_ID,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: [...RPC_URLS] } },
  blockExplorers: { default: { name: "OKLink", url: EXPLORER } },
  contracts: { multicall3: { address: MULTICALL3 } },
});

/** The Grader's Status, in its order. */
export const STATUS = ["none", "waiting", "running", "passed", "failed", "expired"] as const;
export type Status = (typeof STATUS)[number];

export type ProblemCode =
  | "rejected"
  | "wrong-network"
  | "low-balance"
  | "paused"
  | "not-for-sale"
  | "price-changed"
  | "retired"
  | "does-not-fit"
  | "needs-lesson"
  | "reuse-not-yours"
  | "already-passed"
  | "no-tries"
  | "daily-cap"
  | "free-closed"
  | "not-stocked"
  | "sign-in"
  | "wallet-not-linked"
  | "expired"
  | "repeat"
  | "slow-down"
  | "unavailable"
  | "not-mined"
  | "unknown";

/** Something that stopped a tape-out, by a fixed code the page has words for. `detail` is for the log. */
export class Problem extends Error {
  readonly code: ProblemCode;
  readonly detail: string;

  constructor(code: ProblemCode, detail = "") {
    super(detail === "" ? code : `${code}: ${detail}`);
    this.name = "Problem";
    this.code = code;
    this.detail = detail;
  }
}

const REVERTS: Record<string, ProblemCode> = {
  EnforcedPause: "paused",
  NotForSale: "not-for-sale",
  WrongPrice: "price-changed",
  LessonRetired: "retired",
  PinMismatch: "does-not-fit",
  NetlistTooLong: "does-not-fit",
  TooManyParts: "does-not-fit",
  TooManyGates: "does-not-fit",
  TooMuchMemory: "does-not-fit",
  TooManyReuses: "does-not-fit",
  TruncatedRecord: "does-not-fit",
  MissingRequiredLesson: "needs-lesson",
  ReuseNotPassedByMaker: "reuse-not-yours",
  ForeignReuse: "reuse-not-yours",
  UnknownRecord: "reuse-not-yours",
  AlreadyPassed: "already-passed",
  NoFreeTriesLeft: "no-tries",
  DailyFreeCapReached: "daily-cap",
  BemFloatTooLow: "not-stocked",
  OkbFloatTooLow: "not-stocked",
  BemCostAboveCeiling: "not-stocked",
};

const RELAY_CODES: Record<string, ProblemCode> = {
  UNAUTHORIZED: "sign-in",
  WALLET_NOT_LINKED: "wallet-not-linked",
  NOT_FREE: "not-for-sale",
  NO_TRIES_LEFT: "no-tries",
  STALE_NONCE: "repeat",
  EXPIRED: "expired",
  DAILY_CAP: "daily-cap",
  RATE_LIMITED: "slow-down",
  FLOAT_EMPTY: "not-stocked",
  FREE_PATH_CLOSED: "free-closed",
  UNAVAILABLE: "unavailable",
  FORBIDDEN_ORIGIN: "unavailable",
};

/** Turns whatever a wallet, the chain or the network threw into a Problem. */
export function toProblem(err: unknown): Problem {
  if (err instanceof Problem) return err;
  if (err instanceof BaseError) {
    if (err.walk((e) => e instanceof UserRejectedRequestError) !== null) return new Problem("rejected");
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName ?? "";
      return new Problem(REVERTS[name] ?? "unknown", name === "" ? "revert" : `${name}(${(revert.data?.args ?? []).join(",")})`);
    }
    const text = err.shortMessage.toLowerCase();
    if (text.includes("insufficient funds") || text.includes("exceeds the balance")) return new Problem("low-balance");
    if (text.includes("chain") && text.includes("match")) return new Problem("wrong-network");
    if (text.includes("rejected") || text.includes("denied")) return new Problem("rejected");
    return new Problem("unavailable", err.shortMessage);
  }
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 4001 || code === "ACTION_REJECTED") return new Problem("rejected");
  return new Problem("unknown", err instanceof Error ? err.message : String(err));
}

const fab = { address: FAB, abi: [...fabAbi, ...errorsAbi] } as const;
const grader = { address: GRADER, abi: [...graderAbi, ...errorsAbi] } as const;
const multicall = { address: MULTICALL3, abi: multicall3Abi } as const;

/** What stands between one learner and one lesson, read in one go at the latest block. */
export interface Access {
  paused: boolean;
  /** The learner's passing chip for this lesson, or 0n. */
  passedChip: bigint;
  /** The first lesson this one needs that the learner has not passed, by its id in the LessonBook. */
  missing: number | null;
  freeTriesLeft: number;
  /** Whether the Fab could serve a free chip right now, as far as the chain shows. */
  freeOpen: boolean;
  /** What the lesson costs right now, which is the amount a paid tape-out must carry exactly. */
  price: bigint;
  balance: bigint;
}

export async function readAccess(client: PublicClient, lesson: CourseLesson, learner: Address): Promise<Access> {
  const id = BigInt(lesson.id);
  const [[paused, passedChip, triesLeft, relay, cap, chipsToday, freeDay, price, now, balance], passes] = await Promise.all([
    client.multicall({
      multicallAddress: MULTICALL3,
      allowFailure: false,
      contracts: [
        { ...fab, functionName: "paused" },
        { ...grader, functionName: "passOf", args: [learner, id] },
        { ...fab, functionName: "freeTriesLeft", args: [learner, id] },
        { ...fab, functionName: "relay" },
        { ...fab, functionName: "dailyFreeCap" },
        { ...fab, functionName: "freeChipsToday" },
        { ...fab, functionName: "freeDay" },
        { ...fab, functionName: "priceOf", args: [id] },
        { ...multicall, functionName: "getCurrentBlockTimestamp" },
        { ...multicall, functionName: "getEthBalance", args: [learner] },
      ],
    }),
    client.multicall({
      multicallAddress: MULTICALL3,
      allowFailure: false,
      contracts: lesson.requires.map((needed) => ({ ...grader, functionName: "passOf", args: [learner, BigInt(needed)] }) as const),
    }),
  ]);
  const missingAt = (passes as bigint[]).findIndex((chip) => chip === 0n);
  // The Fab's own rule: the day's count starts again when the UTC day moves on.
  const madeToday = BigInt(now) / 86_400n === BigInt(freeDay) ? BigInt(chipsToday) : 0n;
  return {
    paused,
    passedChip,
    missing: missingAt === -1 ? null : lesson.requires[missingAt]!,
    freeTriesLeft: Number(triesLeft),
    freeOpen: relay !== zeroAddress && madeToday < BigInt(cap),
    price,
    balance,
  };
}

/** Asks the wallet to be on X Layer, adding the network if the wallet has never heard of it. */
export async function ensureXLayer(provider: EIP1193Provider): Promise<void> {
  const want = numberToHex(XLAYER_CHAIN_ID);
  const current = (await provider.request({ method: "eth_chainId" })) as string;
  if (hexToBigInt(current as Hex) === BigInt(XLAYER_CHAIN_ID)) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] });
  } catch (err) {
    if ((err as { code?: number }).code !== 4902) throw toProblem(err).code === "rejected" ? new Problem("rejected") : new Problem("wrong-network");
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: want, chainName: "X Layer", nativeCurrency: xlayer.nativeCurrency, rpcUrls: ["https://xlayerrpc.okx.com", "https://rpc.xlayer.tech"], blockExplorerUrls: [EXPLORER] }],
    });
  }
}

const walletFor = (provider: EIP1193Provider, account: Address) => createWalletClient({ account, chain: xlayer, transport: custom(provider) });

/** Told when the wallet is being asked, and again once the transaction is on its way, with its hash when the page knows it. */
export type StageReport = (stage: "confirm" | "mining", hash?: Hex) => void;

export interface TapedOut {
  hash: Hex;
  circuitId: bigint;
}

async function chipFromReceipt(client: PublicClient, hash: Hex): Promise<bigint> {
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000, pollingInterval: 1_000 }).catch(() => {
    throw new Problem("not-mined", hash);
  });
  if (receipt.status !== "success") throw new Problem("unknown", "reverted");
  const made = parseEventLogs({ abi: fabAbi, eventName: "ChipTapedOut", logs: receipt.logs }).find((log) => log.address.toLowerCase() === FAB.toLowerCase());
  if (made === undefined) throw new Problem("unknown", "no chip in the receipt");
  return made.args.circuitId;
}

/**
 * The paid path: the learner's own wallet calls the Fab with the lesson's price. The call is tried
 * as a read first, so a design the Fab would refuse costs nothing and is named. The gas limit is the
 * estimate and a fifth more, as the relay does it: a lesson graded inside its tape-out reverts
 * rather than stopping early when gas runs short, so the estimate already covers the whole grading.
 * @throws Problem
 */
export async function tapeOutPaid(client: PublicClient, provider: EIP1193Provider, account: Address, lesson: CourseLesson, netlist: Hex, onStage: StageReport = () => {}): Promise<TapedOut> {
  const id = BigInt(lesson.id);
  try {
    await ensureXLayer(provider);
    const price = await client.readContract({ ...fab, functionName: "priceOf", args: [id] });
    if (price === 0n) throw new Problem("not-for-sale");
    const call = { ...fab, functionName: "tapeOut", args: [id, netlist, lesson.nIn, lesson.nOut], account, value: price } as const;
    const balance = await client.getBalance({ address: account });
    if (balance <= price) throw new Problem("low-balance");
    await client.simulateContract(call);
    const gas = ((await client.estimateContractGas(call)) * 12n) / 10n;
    onStage("confirm");
    const hash = await walletFor(provider, account).writeContract({ ...call, gas });
    onStage("mining", hash);
    return { hash, circuitId: await chipFromReceipt(client, hash) };
  } catch (err) {
    throw toProblem(err);
  }
}

/** The Fab's Design, exactly as it is signed and sent. */
export interface Design {
  learner: Address;
  lessonId: bigint;
  netlistHash: Hex;
  nIn: number;
  nOut: number;
  nonce: bigint;
  deadline: bigint;
}

export const DESIGN_DOMAIN = { name: "Sillu Fab", version: "1", chainId: XLAYER_CHAIN_ID, verifyingContract: FAB } as const;
export const DESIGN_TYPES = {
  Design: [
    { name: "learner", type: "address" },
    { name: "lessonId", type: "uint256" },
    { name: "netlistHash", type: "bytes32" },
    { name: "nIn", type: "uint32" },
    { name: "nOut", type: "uint32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/**
 * A signature in the one form the Fab and the relay accept: v of 27 or 28 and a low s. Some wallets
 * answer with v of 0 or 1, and a high s is the same signature written its other way.
 */
export function canonicalSignature(signature: Hex): Hex {
  if (signature.length !== 132) throw new Problem("unknown", "signature length");
  const r = slice(signature, 0, 32);
  let s = hexToBigInt(slice(signature, 32, 64));
  let v = Number(hexToBigInt(slice(signature, 64, 65)));
  if (v < 27) v += 27;
  if (s > N / 2n) {
    s = N - s;
    v = v === 27 ? 28 : 27;
  }
  return `${r}${numberToHex(s, { size: 32 }).slice(2)}${numberToHex(v, { size: 1 }).slice(2)}` as Hex;
}

export interface Tokens {
  access: string;
  identity: string;
}

/** How long a signed design stays good. The relay refuses one with under a minute left. */
const DESIGN_LIFE_S = 600n;
/** The relay answers once the chip is mined, or gives up after 90 seconds. */
const RELAY_PATIENCE_MS = 100_000;

/**
 * The free path: the learner signs the design, the relay checks who is asking and sends it, and pays
 * the gas. The nonce is the learner's count of free tries on this lesson, read fresh.
 * @throws Problem
 */
export async function tapeOutFree(client: PublicClient, provider: EIP1193Provider, account: Address, lesson: CourseLesson, netlist: Hex, tokens: Tokens, relayUrl: string, onStage: StageReport = () => {}): Promise<TapedOut> {
  const id = BigInt(lesson.id);
  try {
    const [nonce, block] = await Promise.all([client.readContract({ ...fab, functionName: "freeTriesUsed", args: [account, id] }), client.getBlock()]);
    const design: Design = { learner: account, lessonId: id, netlistHash: keccak256(netlist), nIn: lesson.nIn, nOut: lesson.nOut, nonce, deadline: block.timestamp + DESIGN_LIFE_S };
    onStage("confirm");
    const signed = await walletFor(provider, account).signTypedData({ domain: DESIGN_DOMAIN, types: DESIGN_TYPES, primaryType: "Design", message: design });
    onStage("mining");

    let response: Response;
    try {
      response = await fetch(`${relayUrl}/v1/free-tape-out`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${tokens.access}`, "privy-id-token": tokens.identity },
        body: JSON.stringify({
          design: { ...design, lessonId: design.lessonId.toString(), nonce: design.nonce.toString(), deadline: design.deadline.toString() },
          signature: canonicalSignature(signed),
          netlist,
        }),
        signal: AbortSignal.timeout(RELAY_PATIENCE_MS),
      });
    } catch {
      throw new Problem("unavailable", "relay unreachable");
    }
    const answer = (await response.json().catch(() => ({}))) as { txHash?: Hex; circuitId?: string; error?: string };
    if (!response.ok || answer.txHash === undefined) throw new Problem(RELAY_CODES[answer.error ?? ""] ?? "unknown", `relay ${response.status} ${answer.error ?? ""}`);
    const circuitId = answer.circuitId === undefined ? await chipFromReceipt(client, answer.txHash) : BigInt(answer.circuitId);
    return { hash: answer.txHash, circuitId };
  } catch (err) {
    throw toProblem(err);
  }
}

export interface ChipState {
  status: Status;
  testsDone: number;
  testsTotal: number;
  seedBlock: bigint;
}

export async function readChip(client: PublicClient, circuitId: bigint): Promise<ChipState> {
  const c = await client.readContract({ ...grader, functionName: "chip", args: [circuitId] });
  return { status: STATUS[c.status] ?? "none", testsDone: c.testsDone, testsTotal: c.testsTotal, seedBlock: c.seedBlock };
}

const settled = (s: Status) => s === "passed" || s === "failed" || s === "expired";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The gas given to one grading call: plenty for every lesson but the computer, which gets more. */
const GRADE_GAS = 20_000_000n;
const GRADE_GAS_WIDE = 60_000_000n;
const GRADE_ROUNDS = 8;

/**
 * Finishes a chip whose lesson is graded after the tape-out, on runs picked by the hash of the next
 * block. Anyone may send these calls; here the learner's wallet does. The gas limit is ours, never
 * the wallet's guess: a grading call that runs short stops part of the way without reverting, so a
 * wallet would settle on far too little.
 * @throws Problem
 */
export async function finishGrading(client: PublicClient, provider: EIP1193Provider, account: Address, circuitId: bigint, wide: boolean, onProgress: (chip: ChipState, stage: "waiting" | "confirm" | "mining", hash?: Hex) => void = () => {}): Promise<ChipState> {
  try {
    let chip = await readChip(client, circuitId);
    for (let round = 0; round < GRADE_ROUNDS && !settled(chip.status); round++) {
      onProgress(chip, "waiting");
      // The seed block's hash can be read only once a later block exists.
      for (let waited = 0; waited < 90 && (await client.getBlockNumber({ cacheTime: 0 })) <= chip.seedBlock; waited++) await sleep(1_000);
      const [toFinish, block] = await Promise.all([client.readContract({ ...grader, functionName: "gasToFinish", args: [circuitId] }), client.getBlock()]);
      const ceiling = (block.gasLimit * 9n) / 10n;
      const want = wide ? GRADE_GAS_WIDE : GRADE_GAS;
      const gas = [toFinish + 100_000n, want, ceiling].reduce((least, next) => (next < least ? next : least));
      const call = { ...grader, functionName: "grade", args: [circuitId], account, gas } as const;
      await ensureXLayer(provider);
      await client.simulateContract(call);
      onProgress(chip, "confirm");
      const hash = await walletFor(provider, account).writeContract(call);
      onProgress(chip, "mining", hash);
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000, pollingInterval: 1_000 }).catch(() => {
        throw new Problem("not-mined", hash);
      });
      if (receipt.status !== "success") throw new Problem("unknown", "grading reverted");
      chip = await readChip(client, circuitId);
    }
    return chip;
  } catch (err) {
    throw toProblem(err);
  }
}

export interface CredentialCard {
  tokenId: bigint;
  name: string;
  /** A data: address holding the SVG the Credential contract draws. */
  image: string;
}

/** The learner's credential for a lesson, with the picture the contract itself builds, or null. */
export async function readCredential(client: PublicClient, learner: Address, lessonId: number): Promise<CredentialCard | null> {
  const credential = { address: CREDENTIAL, abi: credentialAbi } as const;
  const tokenId = await client.readContract({ ...credential, functionName: "tokenOf", args: [learner, BigInt(lessonId)] });
  if (tokenId === 0n) return null;
  const uri = await client.readContract({ ...credential, functionName: "tokenURI", args: [tokenId] });
  const prefix = "data:application/json;base64,";
  if (!uri.startsWith(prefix)) return null;
  const bytes = Uint8Array.from(atob(uri.slice(prefix.length)), (ch) => ch.charCodeAt(0));
  const meta = JSON.parse(new TextDecoder().decode(bytes)) as { name?: unknown; image?: unknown };
  if (typeof meta.image !== "string" || !meta.image.startsWith("data:image/svg+xml;base64,")) return null;
  return { tokenId, name: typeof meta.name === "string" ? meta.name : "", image: meta.image };
}
