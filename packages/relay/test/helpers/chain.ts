import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeEventTopics,
  encodeFunctionResult,
  erc20Abi,
  getAddress,
  keccak256,
  multicall3Abi,
  numberToHex,
  parseAbi,
  parseTransaction,
  recoverTransactionAddress,
  recoverTypedDataAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { fabAbi } from "../../src/abi/fab";
import { MULTICALL3 } from "../../src/chain";
import { countParts } from "../../src/netlist";
import { DESIGN_TYPES } from "../../src/signature";

const circuitsAbi = parseAbi(["function TAPEOUT_FEE() view returns (uint256)"]);
const partsAbi = parseAbi(["function mintPrice() view returns (uint256)", "function protocolFee() view returns (uint256)"]);
const bookAbi = parseAbi([
  "struct Lesson { uint32 nIn; uint32 nOut; bool stateful; uint32 runs; uint32 tests; uint32 fixedTests; uint32 beats; uint32 maxParts; uint32 maxGates; uint32 maxStateBits; uint32 maxReuses; uint32 maxNetlistBytes; uint32 gasPerBeat; bool retired; }",
  "function lesson(uint256 lessonId) view returns (Lesson)",
]);

/** The fields of a lesson the Fab checks a design against. */
export interface FakeLesson {
  nIn: number;
  nOut: number;
  maxParts: number;
  maxNetlistBytes: number;
  retired: boolean;
}

// Lessons 1 to 4 as the live LessonBook holds them on 18 Nov 2026.
const LESSONS: Array<[bigint, FakeLesson]> = [
  [1n, { nIn: 1, nOut: 1, maxParts: 8, maxNetlistBytes: 56, retired: false }],
  [2n, { nIn: 2, nOut: 1, maxParts: 8, maxNetlistBytes: 56, retired: false }],
  [3n, { nIn: 2, nOut: 1, maxParts: 8, maxNetlistBytes: 56, retired: false }],
  [4n, { nIn: 2, nOut: 1, maxParts: 12, maxNetlistBytes: 84, retired: false }],
];

export const FAB: Address = "0x223A525F6C129A56049e91f1469E41474a0E9528";
const CIRCUITS: Address = "0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4";
const PARTS: Address = "0x80a7EB72bC4E559c47304Efe6a0f6e73717df5Cb";
const BEM: Address = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
const BOOK: Address = "0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668";
const STRANGER: Address = "0x000000000000000000000000000000000000dEaD";

class Revert {
  constructor(
    readonly errorName: string,
    readonly args: readonly unknown[] = [],
  ) {}
}

interface Rpc {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params: unknown[];
}

/**
 * A JSON-RPC endpoint holding the Fab's state for the free path, with the Fab's checks in the Fab's
 * order. It answers the reads the relay makes, simulates and mines tapeOutSponsored, and keeps every
 * raw transaction it was sent, so a test can count exactly what the relay broadcast.
 */
export class FakeChain {
  relay: Address;
  free = new Set<bigint>([1n, 2n, 3n]);
  /** The LessonBook. A lesson id not in it reverts UnknownLesson, as on chain. */
  lessons = new Map<bigint, FakeLesson>(LESSONS.map(([id, l]) => [id, { ...l }]));
  triesPerLesson = 3n;
  used = new Map<string, bigint>();
  dailyCap = 10n;
  freeDay = 0n;
  chipsToday = 0n;
  okbFloat = 10n ** 17n;
  tapeoutFee = 1_300_000_000_000_000n;
  bemBalance = 10n ** 8n;
  mintPrice = 1n;
  protocolFee = 1_000_000n;
  relayBalance = 10n ** 16n;
  /** Transactions mined per sending address, so the relay key can change during a test. */
  private nonces = new Map<Address, number>();
  baseFee = 20_000_000n;
  tip = 1n;
  now = BigInt(Math.floor(Date.now() / 1000));
  block = 76_000_000n;
  nextCircuit = 100n;
  /** When set, every simulation and estimate reverts with this Fab error. */
  forceRevert: Revert | undefined;
  /** When true, a mined transaction fails on chain. */
  revertOnChain = false;
  /** While true, sent transactions wait in a mempool and are not mined until release(). */
  hold = false;
  private mempool: { raw: Hex; from: Address }[] = [];
  down = false;
  sent: Hex[] = [];
  methods: string[] = [];
  private receipts = new Map<Hex, Record<string, unknown>>();
  private txs = new Map<Hex, Record<string, unknown>>();

  constructor(relay: Address) {
    this.relay = getAddress(relay);
  }

  /** The nonce of the address the fake Fab names as relay now. */
  get relayNonce(): number {
    return this.nonceOf(this.relay);
  }

  nonceOf(address: Address): number {
    return this.nonces.get(getAddress(address)) ?? 0;
  }

  static revert(errorName: string, args: readonly unknown[] = []): Revert {
    return new Revert(errorName, args);
  }

  usedOf(learner: Address, lesson: bigint): bigint {
    return this.used.get(`${getAddress(learner)}|${lesson}`) ?? 0n;
  }

  /** The fetch handler for the endpoint. */
  async respond(request: Request): Promise<Response> {
    if (this.down) throw new TypeError("connection refused");
    const body = (await request.json()) as Rpc | Rpc[];
    const one = async (r: Rpc) => {
      this.methods.push(r.method);
      try {
        return { jsonrpc: "2.0", id: r.id, result: await this.call(r.method, r.params) };
      } catch (err) {
        if (err instanceof Revert) {
          return {
            jsonrpc: "2.0",
            id: r.id,
            error: { code: 3, message: "execution reverted", data: encodeErrorResult({ abi: fabAbi, errorName: err.errorName as never, args: err.args as never }) },
          };
        }
        return { jsonrpc: "2.0", id: r.id, error: { code: -32000, message: String((err as Error).message) } };
      }
    };
    const out = Array.isArray(body) ? await Promise.all(body.map(one)) : await one(body);
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  }

  private today(): bigint {
    return this.now / 86_400n;
  }

  private triesLeft(learner: Address, lesson: bigint): bigint {
    if (!this.free.has(lesson)) return 0n;
    const used = this.usedOf(learner, lesson);
    return used >= this.triesPerLesson ? 0n : this.triesPerLesson - used;
  }

  private view(to: Address, data: Hex): Hex {
    const target = getAddress(to);
    if (target === FAB) {
      const { functionName, args } = decodeFunctionData({ abi: fabAbi, data });
      const a = (args ?? []) as readonly unknown[];
      const result: Record<string, () => unknown> = {
        eip712Domain: () => ["0x0f", "Sillu Fab", "1", 196n, FAB, zeroHash, []],
        circuits: () => CIRCUITS,
        parts: () => PARTS,
        bem: () => BEM,
        book: () => BOOK,
        isFree: () => this.free.has(a[0] as bigint),
        relay: () => this.relay,
        freeTriesUsed: () => this.usedOf(a[0] as Address, a[1] as bigint),
        freeTriesLeft: () => this.triesLeft(a[0] as Address, a[1] as bigint),
        dailyFreeCap: () => this.dailyCap,
        freeChipsToday: () => this.chipsToday,
        freeDay: () => this.freeDay,
        okbFloat: () => this.okbFloat,
      };
      const fn = result[functionName];
      if (fn === undefined) throw new Error(`fake Fab has no ${functionName}`);
      return encodeFunctionResult({ abi: fabAbi, functionName: functionName as never, result: fn() as never });
    }
    if (target === CIRCUITS) return encodeFunctionResult({ abi: circuitsAbi, functionName: "TAPEOUT_FEE", result: this.tapeoutFee });
    if (target === BEM) return encodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", result: this.bemBalance });
    if (target === BOOK) {
      const { args } = decodeFunctionData({ abi: bookAbi, data });
      const id = (args as readonly [bigint])[0];
      const l = this.lessons.get(id);
      if (l === undefined) throw new Revert("UnknownLesson", [id]);
      const lesson = { ...l, stateful: false, runs: 2 ** l.nIn, tests: 0, fixedTests: 0, beats: 1, maxGates: l.maxParts, maxStateBits: 0, maxReuses: 0, gasPerBeat: 132_000 };
      return encodeFunctionResult({ abi: bookAbi, functionName: "lesson", result: lesson });
    }
    if (target === PARTS) {
      const { functionName } = decodeFunctionData({ abi: partsAbi, data });
      return encodeFunctionResult({ abi: partsAbi, functionName, result: functionName === "mintPrice" ? this.mintPrice : this.protocolFee });
    }
    if (target === MULTICALL3) {
      const { functionName, args } = decodeFunctionData({ abi: multicall3Abi, data });
      if (functionName === "getCurrentBlockTimestamp") return encodeFunctionResult({ abi: multicall3Abi, functionName, result: this.now });
      if (functionName === "getEthBalance") {
        const who = getAddress((args as readonly [Address])[0]);
        return encodeFunctionResult({ abi: multicall3Abi, functionName, result: who === this.relay ? this.relayBalance : 0n });
      }
      if (functionName === "aggregate3") {
        const calls = (args as readonly [readonly { target: Address; callData: Hex }[]])[0];
        // Multicall3's aggregate3 with allowFailure: a call that reverts answers false with its data.
        const results = calls.map((c) => {
          try {
            return { success: true, returnData: this.view(c.target, c.callData) };
          } catch (err) {
            if (!(err instanceof Revert)) throw err;
            return { success: false, returnData: encodeErrorResult({ abi: fabAbi, errorName: err.errorName as never, args: err.args as never }) };
          }
        });
        return encodeFunctionResult({ abi: multicall3Abi, functionName, result: results });
      }
    }
    throw new Error(`fake chain cannot answer a call to ${to}`);
  }

  // The Fab's tapeOutSponsored checks, in the Fab's order. Returns the learner and lesson it would use.
  private async check(from: Address, data: Hex): Promise<{ learner: Address; lesson: bigint }> {
    const { functionName, args } = decodeFunctionData({ abi: fabAbi, data });
    if (functionName !== "tapeOutSponsored") throw new Error("fake Fab only simulates tapeOutSponsored");
    if (this.forceRevert !== undefined) throw this.forceRevert;
    const [design, signature, netlist] = args as unknown as [
      { learner: Address; lessonId: bigint; netlistHash: Hex; nIn: number; nOut: number; nonce: bigint; deadline: bigint },
      Hex,
      Hex,
    ];
    if (getAddress(from) !== this.relay) throw new Revert("OnlyRelay");
    if (!this.free.has(design.lessonId)) throw new Revert("LessonNotFree", [design.lessonId]);
    if (this.now > design.deadline) throw new Revert("SignatureExpired", [design.deadline]);
    if (keccak256(netlist) !== design.netlistHash) throw new Revert("NetlistHashMismatch");
    const signer = await recoverTypedDataAddress({
      domain: { name: "Sillu Fab", version: "1", chainId: 196, verifyingContract: FAB },
      types: DESIGN_TYPES,
      primaryType: "Design",
      message: design,
      signature,
    });
    if (signer !== getAddress(design.learner)) throw new Revert("WrongSigner", [signer]);
    const used = this.usedOf(signer, design.lessonId);
    if (design.nonce !== used) throw new Revert("StaleSignature", [used, design.nonce]);
    if (used >= this.triesPerLesson) throw new Revert("NoFreeTriesLeft", [design.lessonId]);
    const made = this.today() === this.freeDay ? this.chipsToday : 0n;
    if (made >= this.dailyCap) throw new Revert("DailyFreeCapReached");
    if (this.okbFloat < this.tapeoutFee) throw new Revert("OkbFloatTooLow", [this.tapeoutFee, this.okbFloat]);
    const lesson = this.lessons.get(design.lessonId);
    if (lesson === undefined) throw new Revert("UnknownLesson", [design.lessonId]);
    if (lesson.retired) throw new Revert("LessonRetired", [design.lessonId]);
    if (design.nIn !== lesson.nIn || design.nOut !== lesson.nOut) throw new Revert("PinMismatch");
    const bytes = (netlist.length - 2) / 2;
    if (bytes > lesson.maxNetlistBytes) throw new Revert("NetlistTooLong", [BigInt(bytes), lesson.maxNetlistBytes]);
    const parts = countParts(netlist);
    if (parts !== undefined && parts.nands + parts.latches > lesson.maxParts) throw new Revert("TooManyParts", [BigInt(parts.nands + parts.latches), lesson.maxParts]);
    return { learner: signer, lesson: design.lessonId };
  }

  /** Forgets every transaction waiting in the mempool, as a node that drops them would. */
  dropMempool(): void {
    this.mempool.length = 0;
  }

  /** Mines every transaction waiting in the mempool, in order. */
  async release(): Promise<void> {
    this.hold = false;
    const waiting = this.mempool.splice(0);
    for (const { raw } of waiting) await this.mine(raw);
  }

  private async accept(raw: Hex): Promise<Hex> {
    const hash = keccak256(raw);
    if (this.txs.has(hash) || this.mempool.some((m) => keccak256(m.raw) === hash)) throw new Error("already known");
    const tx = parseTransaction(raw);
    const from = await recoverTransactionAddress({ serializedTransaction: raw as never });
    if (from !== this.relay) throw new Error("fake chain only takes the relay's transactions");
    if (tx.chainId !== 196) throw new Error("wrong chain id");
    if (tx.nonce !== this.nonceOf(from) + this.mempool.filter((m) => m.from === from).length) throw new Error("nonce too low");
    this.sent.push(raw);
    if (this.hold) this.mempool.push({ raw, from });
    else await this.mine(raw);
    return hash;
  }

  private async mine(raw: Hex): Promise<Hex> {
    const tx = parseTransaction(raw);
    const from = await recoverTransactionAddress({ serializedTransaction: raw as never });
    const hash = keccak256(raw);
    this.nonces.set(from, this.nonceOf(from) + 1);
    this.block++;
    this.relayBalance -= (tx.gas ?? 0n) * this.baseFee;
    let status = "0x1";
    const logs: Record<string, unknown>[] = [];
    try {
      if (this.revertOnChain) throw new Revert("DailyFreeCapReached");
      const { learner, lesson } = await this.check(from, tx.data as Hex);
      const key = `${learner}|${lesson}`;
      this.used.set(key, (this.used.get(key) ?? 0n) + 1n);
      const today = this.today();
      this.chipsToday = today === this.freeDay ? this.chipsToday + 1n : 1n;
      this.freeDay = today;
      this.okbFloat -= this.tapeoutFee;
      const circuitId = this.nextCircuit++;
      const event = (address: Address, id: bigint) => ({
        address,
        topics: encodeEventTopics({ abi: fabAbi, eventName: "ChipTapedOut", args: { maker: learner, lessonId: lesson, circuitId: id } }),
        data: encodeAbiParameters([{ type: "bool" }, { type: "uint256" }, { type: "uint256" }], [true, 1n, 0n]),
        blockNumber: numberToHex(this.block),
        transactionHash: hash,
        transactionIndex: "0x0",
        blockHash: keccak256(numberToHex(this.block)),
        logIndex: numberToHex(logs.length),
        removed: false,
      });
      // A look-alike log from another contract, which the relay must not read a chip id from (W8).
      logs.push(event(STRANGER, 999_999n), event(FAB, circuitId));
    } catch (err) {
      if (!(err instanceof Revert)) throw err;
      status = "0x0";
    }
    const common = {
      blockHash: keccak256(numberToHex(this.block)),
      blockNumber: numberToHex(this.block),
      from,
      to: FAB,
      transactionIndex: "0x0",
      type: "0x2",
    };
    this.txs.set(hash, { ...common, hash, nonce: numberToHex(tx.nonce ?? 0), input: tx.data, value: "0x0", gas: numberToHex(tx.gas ?? 0n), chainId: "0xc4" });
    this.receipts.set(hash, {
      ...common,
      transactionHash: hash,
      status,
      logs,
      gasUsed: "0xf4240",
      cumulativeGasUsed: "0xf4240",
      effectiveGasPrice: numberToHex(this.baseFee),
      contractAddress: null,
      logsBloom: `0x${"00".repeat(256)}`,
    });
    return hash;
  }

  private async call(method: string, params: unknown[]): Promise<unknown> {
    switch (method) {
      case "eth_chainId":
        return "0xc4";
      case "eth_blockNumber":
        return numberToHex(this.block);
      case "eth_call": {
        const [tx] = params as [{ to: Address; data: Hex; from?: Address }];
        if (getAddress(tx.to) === FAB && tx.data.startsWith("0x") && !this.isView(tx.data)) {
          await this.check(tx.from ?? STRANGER, tx.data);
          return encodeFunctionResult({ abi: fabAbi, functionName: "tapeOutSponsored", result: this.nextCircuit });
        }
        return this.view(tx.to, tx.data);
      }
      case "eth_estimateGas": {
        const [tx] = params as [{ from: Address; data: Hex }];
        await this.check(tx.from, tx.data);
        return "0xf4240";
      }
      case "eth_getBlockByNumber":
        return {
          number: numberToHex(this.block),
          hash: keccak256(numberToHex(this.block)),
          parentHash: zeroHash,
          timestamp: numberToHex(this.now),
          baseFeePerGas: numberToHex(this.baseFee),
          gasLimit: "0xc845880",
          gasUsed: "0x0",
          transactions: [],
          miner: STRANGER,
          difficulty: "0x0",
          extraData: "0x",
          logsBloom: `0x${"00".repeat(256)}`,
          nonce: "0x0000000000000000",
          receiptsRoot: zeroHash,
          sha3Uncles: zeroHash,
          size: "0x0",
          stateRoot: zeroHash,
          transactionsRoot: zeroHash,
          uncles: [],
        };
      case "eth_maxPriorityFeePerGas":
        return numberToHex(this.tip);
      case "eth_getTransactionCount":
        return numberToHex(this.nonceOf((params as [Address])[0]));
      case "eth_getBalance":
        return numberToHex(getAddress((params as [Address])[0]) === this.relay ? this.relayBalance : 0n);
      case "eth_sendRawTransaction":
        return this.accept((params as [Hex])[0]);
      case "eth_getTransactionReceipt":
        return this.receipts.get((params as [Hex])[0]) ?? null;
      case "eth_getTransactionByHash": {
        const hash = (params as [Hex])[0];
        const waiting = this.mempool.find((m) => keccak256(m.raw) === hash);
        if (waiting !== undefined) return { hash, from: waiting.from, to: FAB, nonce: "0x0", input: "0x", value: "0x0", gas: "0x0", type: "0x2", chainId: "0xc4", blockHash: null, blockNumber: null, transactionIndex: null };
        return this.txs.get(hash) ?? null;
      }
      default:
        throw new Error(`fake chain has no ${method}`);
    }
  }

  private isView(data: Hex): boolean {
    try {
      return decodeFunctionData({ abi: fabAbi, data }).functionName !== "tapeOutSponsored";
    } catch {
      return true;
    }
  }
}
