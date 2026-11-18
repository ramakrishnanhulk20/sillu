import {
  createPublicClient,
  defineChain,
  erc20Abi,
  fallback,
  getAddress,
  http,
  multicall3Abi,
  parseAbi,
  zeroHash,
  type Address,
  type PublicClient,
} from "viem";
import { fabAbi } from "./abi/fab";
import type { Config, SenderConfig } from "./config";
import { RelayError, type Code } from "./errors";
import { bemCost, type PartCount } from "./netlist";
import type { Design } from "./schema";
import type { FabDomain } from "./signature";

/** How long the relay waits for one RPC answer before trying the next endpoint. */
export const RPC_TIMEOUT_MS = 8_000;
/** The most gas the relay ever gives one tape-out. */
export const GAS_LIMIT_CAP = 8_000_000n;
/** Multicall3, at the address it has on X Layer and on most EVM chains. */
export const MULTICALL3: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";

const circuitsAbi = parseAbi(["function TAPEOUT_FEE() view returns (uint256)"]);
const partsAbi = parseAbi(["function mintPrice() view returns (uint256)", "function protocolFee() view returns (uint256)"]);
const bookAbi = parseAbi([
  "struct Lesson { uint32 nIn; uint32 nOut; bool stateful; uint32 runs; uint32 tests; uint32 fixedTests; uint32 beats; uint32 maxParts; uint32 maxGates; uint32 maxStateBits; uint32 maxReuses; uint32 maxNetlistBytes; uint32 gasPerBeat; bool retired; }",
  "function lesson(uint256 lessonId) view returns (Lesson)",
]);

type ChainSettings = Pick<Config, "chainId" | "rpcUrls"> | Pick<SenderConfig, "chainId" | "rpcUrls">;

const clients = new Map<string, PublicClient>();

/**
 * A read client over the configured endpoints, tried in order on every call: the first that answers
 * is used. No retries, an 8 second timeout per endpoint and a 1 MB cap on any answer. A revert is an
 * answer and is not retried elsewhere.
 */
export function chainClient(cfg: ChainSettings): PublicClient {
  const key = `${cfg.chainId}|${cfg.rpcUrls.join(",")}`;
  let client = clients.get(key);
  if (client === undefined) {
    client = createPublicClient({
      chain: defineChain({
        id: cfg.chainId,
        name: "X Layer",
        nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
        rpcUrls: { default: { http: [...cfg.rpcUrls] } },
        contracts: { multicall3: { address: MULTICALL3 } },
      }),
      transport: fallback(
        cfg.rpcUrls.map((url) => http(url, { timeout: RPC_TIMEOUT_MS, retryCount: 0, maxResponseBodySize: 1_000_000 })),
        { retryCount: 0 },
      ),
      cacheTime: 0,
    }) as PublicClient;
    clients.set(key, client);
  }
  return client;
}

/** The Fab's fixed facts: its signing domain and the TapeOut and BEM contracts it is wired to. */
export interface FabStatics {
  domain: FabDomain;
  circuits: Address;
  parts: Address;
  bem: Address;
  book: Address;
}

const statics = new Map<string, FabStatics>();

/**
 * Reads the Fab's EIP-712 domain and its wiring, once per isolate: the Fab cannot be upgraded, so
 * none of it can change. The domain must name the configured chain and the Fab's own address, with no
 * salt or extensions, or the relay refuses to run.
 * @throws RelayError UNAVAILABLE ("rpc" when the chain cannot be read, "domain" when it disagrees).
 */
export async function fabStatics(cfg: Config): Promise<FabStatics> {
  const key = `${cfg.chainId}:${cfg.fabAddress}`;
  const known = statics.get(key);
  if (known !== undefined) return known;
  const fab = { address: cfg.fabAddress, abi: fabAbi } as const;
  let read;
  try {
    read = await chainClient(cfg).multicall({
      contracts: [
        { ...fab, functionName: "eip712Domain" },
        { ...fab, functionName: "circuits" },
        { ...fab, functionName: "parts" },
        { ...fab, functionName: "bem" },
        { ...fab, functionName: "book" },
      ],
      allowFailure: false,
      blockTag: "latest",
    });
  } catch {
    throw new RelayError("UNAVAILABLE", "rpc");
  }
  const [[fields, name, version, chainId, verifyingContract, salt, extensions], circuits, parts, bem, book] = read;
  if (
    fields !== "0x0f" ||
    salt !== zeroHash ||
    extensions.length !== 0 ||
    chainId !== BigInt(cfg.chainId) ||
    getAddress(verifyingContract) !== cfg.fabAddress
  ) {
    throw new RelayError("UNAVAILABLE", "domain");
  }
  const result: FabStatics = {
    domain: { name, version, chainId: cfg.chainId, verifyingContract: cfg.fabAddress },
    circuits: getAddress(circuits),
    parts: getAddress(parts),
    bem: getAddress(bem),
    book: getAddress(book),
  };
  statics.set(key, result);
  return result;
}

/**
 * Checks, in one read at the latest block, everything the Fab will check that the relay can know in
 * advance: the lesson is free, we are the Fab's relay, the nonce is the learner's next, tries are
 * left, the deadline is at least the configured margin ahead of the chain's clock, the day's cap has
 * room, both floats cover this chip, the design fits its lesson (not retired, its pins, its netlist
 * length, its part count), and the relay can pay the most gas a tape-out may take. Nothing is sent
 * from here.
 * @throws RelayError NOT_FREE, UNAVAILABLE ("relay_not_set"), STALE_NONCE, NO_TRIES_LEFT, EXPIRED,
 *         DAILY_CAP, FLOAT_EMPTY, SIMULATION_FAILED for a design that does not fit its lesson, with
 *         the reason the sender would give for the Fab's revert, or UNAVAILABLE ("rpc") when the
 *         chain cannot be read.
 */
export async function preCheck(cfg: Config, fs: FabStatics, design: Design, relay: Address, parts: PartCount, netlistBytes: number): Promise<void> {
  const fab = { address: cfg.fabAddress, abi: fabAbi } as const;
  const mc = { address: MULTICALL3, abi: multicall3Abi } as const;
  let r;
  try {
    r = await chainClient(cfg).multicall({
      contracts: [
        { ...fab, functionName: "isFree", args: [design.lessonId] },
        { ...fab, functionName: "relay" },
        { ...fab, functionName: "freeTriesUsed", args: [design.learner, design.lessonId] },
        { ...fab, functionName: "freeTriesLeft", args: [design.learner, design.lessonId] },
        { ...fab, functionName: "dailyFreeCap" },
        { ...fab, functionName: "freeChipsToday" },
        { ...fab, functionName: "freeDay" },
        { ...fab, functionName: "okbFloat" },
        { address: fs.circuits, abi: circuitsAbi, functionName: "TAPEOUT_FEE" },
        { address: fs.bem, abi: erc20Abi, functionName: "balanceOf", args: [cfg.fabAddress] },
        { address: fs.parts, abi: partsAbi, functionName: "mintPrice" },
        { address: fs.parts, abi: partsAbi, functionName: "protocolFee" },
        { ...mc, functionName: "getCurrentBlockTimestamp" },
        { ...mc, functionName: "getEthBalance", args: [relay] },
        { address: fs.book, abi: bookAbi, functionName: "lesson", args: [design.lessonId] },
      ],
      allowFailure: true,
      blockTag: "latest",
    });
  } catch {
    throw new RelayError("UNAVAILABLE", "rpc");
  }
  // Every read must answer except the lesson's, which reverts for a lesson that does not exist: that
  // is answered by isFree first.
  const ok = <T>(read: { status: "success"; result: T } | { status: "failure" }): T => {
    if (read.status !== "success") throw new RelayError("UNAVAILABLE", "rpc");
    return read.result;
  };
  const [isFree, fabRelay, used, left, cap, chipsToday, freeDay, okbFloat, fee, bemHeld, mintPrice, protocolFee, now, relayBalance] = [
    ok(r[0]), ok(r[1]), ok(r[2]), ok(r[3]), ok(r[4]), ok(r[5]), ok(r[6]), ok(r[7]), ok(r[8]), ok(r[9]), ok(r[10]), ok(r[11]), ok(r[12]), ok(r[13]),
  ];

  if (!isFree) throw new RelayError("NOT_FREE");
  if (getAddress(fabRelay) !== relay) throw new RelayError("UNAVAILABLE", "relay_not_set");
  if (used !== design.nonce) throw new RelayError("STALE_NONCE");
  if (left === 0n) throw new RelayError("NO_TRIES_LEFT");
  // The Fab checks the deadline against the block that takes the transaction, which comes after the
  // one simulated on. A deadline inside the margin could pass here and revert there, at our cost.
  if (design.deadline < now + BigInt(cfg.minDeadlineMarginS)) throw new RelayError("EXPIRED");
  // The Fab's own rule: the count resets when the UTC day, in days since 1970, moves on.
  const today = now / 86_400n;
  const made = today === freeDay ? chipsToday : 0n;
  if (made >= cap) throw new RelayError("DAILY_CAP");
  if (okbFloat < fee) throw new RelayError("FLOAT_EMPTY", "okb_float");
  // The Fab's shape checks, in the Fab's order and with the answer the sender gives when the Fab
  // reverts on them, so a design the Fab will refuse never takes a turn at the sender.
  const lesson = ok(r[14]);
  const asTheFab = (name: string) => new RelayError(codeForRevert(name), `sim:${name}`);
  if (lesson.retired) throw asTheFab("LessonRetired");
  if (design.nIn !== lesson.nIn || design.nOut !== lesson.nOut) throw asTheFab("PinMismatch");
  if (netlistBytes > lesson.maxNetlistBytes) throw asTheFab("NetlistTooLong");
  if (parts.nands + parts.latches > lesson.maxParts) throw asTheFab("TooManyParts");
  if (bemHeld < bemCost(parts, mintPrice, protocolFee)) throw new RelayError("FLOAT_EMPTY", "bem_float");
  if (relayBalance < GAS_LIMIT_CAP * cfg.maxFeePerGas) throw new RelayError("FLOAT_EMPTY", "relay_gas");
}

// The Fab's errors that say something a learner or the app can act on. Every other revert, including
// the Grader's and TapeOut's, is SIMULATION_FAILED.
const REVERTS: Record<string, Code> = {
  LessonNotFree: "NOT_FREE",
  SignatureExpired: "EXPIRED",
  NetlistHashMismatch: "BAD_SIGNATURE",
  WrongSigner: "BAD_SIGNATURE",
  ECDSAInvalidSignature: "BAD_SIGNATURE",
  ECDSAInvalidSignatureLength: "BAD_SIGNATURE",
  ECDSAInvalidSignatureS: "BAD_SIGNATURE",
  StaleSignature: "STALE_NONCE",
  AlreadyPassed: "NO_TRIES_LEFT",
  NoFreeTriesLeft: "NO_TRIES_LEFT",
  DailyFreeCapReached: "DAILY_CAP",
  OkbFloatTooLow: "FLOAT_EMPTY",
  BemFloatTooLow: "FLOAT_EMPTY",
  OnlyRelay: "UNAVAILABLE",
  EnforcedPause: "UNAVAILABLE",
};

/** The fixed code for a Fab revert, by its custom error name. */
export function codeForRevert(errorName: string | undefined): Code {
  return (errorName !== undefined && Object.hasOwn(REVERTS, errorName) ? REVERTS[errorName] : undefined) ?? "SIMULATION_FAILED";
}
