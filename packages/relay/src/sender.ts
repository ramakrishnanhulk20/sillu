import { DurableObject } from "cloudflare:workers";
import {
  BaseError,
  ContractFunctionRevertedError,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  keccak256,
  parseEventLogs,
  parseTransaction,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { fabAbi } from "./abi/fab";
import { chainClient, codeForRevert, GAS_LIMIT_CAP } from "./chain";
import { loadSenderConfig, type SenderConfig } from "./config";
import type { RelayEnv } from "./env";
import { RelayError, type Code } from "./errors";
import { parseFreeTapeOut, type FreeTapeOut } from "./schema";

/** How long the sender waits for a transaction to be mined before answering UNAVAILABLE. */
export const RECEIPT_TIMEOUT_MS = 20_000;
const POLL_MS = 500;
/** Requests that may wait their turn behind the one being sent. More are refused, not queued. */
export const MAX_WAITING = 8;

/** What a send came to. Returned rather than thrown, so a refusal never surfaces as an RPC error. */
export type SendOutcome =
  | { ok: true; txHash: Hex; circuitId?: string; note?: "nonce_reset" }
  | { ok: false; code: Code; reason: string };

/** Blocks past the last one seen mined after which a nonce record above the chain is taken to be wrong. */
export const NONCE_RESET_BLOCKS = 10n;

/** The one transaction that may still be on its way, kept in storage until its nonce is used. */
interface Pending {
  hash: Hex;
  nonce: number;
  raw: Hex;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Kept per relay key: after a key change, nothing the old key signed or counted is read for the new one.
const pendingKey = (relay: Address) => `pending:${getAddress(relay)}`;
const nextNonceKey = (relay: Address) => `nextNonce:${getAddress(relay)}`;

function refusal(err: unknown, reason: string): SendOutcome {
  const e = err instanceof RelayError ? err : new RelayError("UNAVAILABLE", reason);
  return { ok: false, code: e.code, reason: e.reason };
}

// A revert decoded against the Fab's errors becomes its code. Anything else (a timeout, an endpoint
// that is down) is UNAVAILABLE ("rpc"). Provider text never leaves this function.
function revertOrUnavailable(err: unknown): RelayError {
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      return new RelayError(codeForRevert(name), `sim:${name ?? "unknown"}`);
    }
  }
  return new RelayError("UNAVAILABLE", "rpc");
}

/**
 * The only place the relay key signs. One object, named "sender", so every relay transaction passes
 * through one queue. Each turn uses one RPC endpoint throughout, at least as far along as the last
 * block the sender saw one of its transactions mined in. The design is checked against that
 * endpoint's latest block (deadline margin, fee headroom), simulated from the relay address (R3),
 * estimated, signed with a nonce no lower than the sender's own record, sent, and waited on, before
 * the next turn starts. A learner with a request already in flight is refused, and a request whose
 * caller has stopped waiting is dropped unsent. The same signature twice can never send twice: the
 * second is simulated after the first is mined, and the Fab answers StaleSignature.
 */
export class Sender extends DurableObject<RelayEnv> {
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private readonly inFlight = new Set<Address>();
  private signer: { key: Hex; account: PrivateKeyAccount } | undefined;
  private chainChecked = false;

  /**
   * Sends one free tape-out for the learner who signed it.
   * @param wire The request in its JSON form; it is parsed again here.
   * @param callerDeadline When the caller stops waiting, in milliseconds since 1970. Nothing is sent
   *        after it, and the wait for a receipt ends at it.
   * @returns ok with the transaction hash and the chip id read from the Fab's own ChipTapedOut log,
   *          or the code it was refused with. UNAVAILABLE ("receipt_timeout") means it was sent and
   *          not yet mined; the next request settles it before sending anything new.
   */
  async send(wire: unknown, callerDeadline: unknown): Promise<SendOutcome> {
    let cfg: SenderConfig;
    let req: FreeTapeOut;
    try {
      cfg = loadSenderConfig(this.env);
      req = parseFreeTapeOut(wire);
    } catch (err) {
      return refusal(err, "config");
    }
    if (typeof callerDeadline !== "number" || !Number.isFinite(callerDeadline)) {
      return { ok: false, code: "UNAVAILABLE", reason: "caller_deadline" };
    }
    const learner = req.design.learner;
    if (this.inFlight.has(learner)) return { ok: false, code: "RATE_LIMITED", reason: "in_flight" };
    if (this.waiting >= MAX_WAITING) return { ok: false, code: "UNAVAILABLE", reason: "queue_full" };
    this.inFlight.add(learner);
    this.waiting++;
    try {
      return await this.exclusive(() => this.sendNow(cfg, req, callerDeadline));
    } catch (err) {
      return refusal(err, "sender");
    } finally {
      this.inFlight.delete(learner);
      this.waiting--;
    }
  }

  /** Answers true, for the health check. Does not wait for the queue. */
  ping(): boolean {
    return true;
  }

  // Outside storage calls, a Durable Object interleaves requests at every await, so the queue is ours.
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.tail.then(work, work);
    this.tail = run.catch(() => undefined);
    return run;
  }

  private accountFor(key: Hex): PrivateKeyAccount {
    if (this.signer?.key !== key) this.signer = { key, account: privateKeyToAccount(key) };
    return this.signer.account;
  }

  private lastMinedBlock(): bigint {
    return BigInt(this.ctx.storage.kv.get<string>("lastMinedBlock") ?? "0");
  }

  private noteMined(receipt: TransactionReceipt): void {
    if (receipt.blockNumber > this.lastMinedBlock()) this.ctx.storage.kv.put("lastMinedBlock", receipt.blockNumber.toString());
  }

  private nextNonce(relay: Address): number {
    return this.ctx.storage.kv.get<number>(nextNonceKey(relay)) ?? 0;
  }

  private async sendNow(cfg: SenderConfig, req: FreeTapeOut, callerDeadline: number): Promise<SendOutcome> {
    let account: PrivateKeyAccount;
    try {
      account = this.accountFor(cfg.relayKey);
    } catch {
      throw new RelayError("UNAVAILABLE", "config");
    }
    const client = await this.pickEndpoint(cfg);
    await this.checkChain(client, cfg);
    await this.settlePending(client, cfg, account.address);
    if (Date.now() >= callerDeadline) throw new RelayError("UNAVAILABLE", "caller_gone");

    let block, tip, nonce, balance;
    try {
      [block, tip, nonce, balance] = await Promise.all([
        client.getBlock({ blockTag: "latest" }),
        client.estimateMaxPriorityFeePerGas(),
        client.getTransactionCount({ address: account.address, blockTag: "latest" }),
        client.getBalance({ address: account.address, blockTag: "latest" }),
      ]);
    } catch {
      throw new RelayError("UNAVAILABLE", "rpc");
    }
    if (block.number === null || block.number < this.lastMinedBlock()) throw new RelayError("UNAVAILABLE", "stale_endpoint");
    let note: "nonce_reset" | undefined;
    if (nonce < this.nextNonce(account.address)) {
      // Behind our own record. Close to the last block we saw mined, that is an endpoint lagging. Well
      // past it, with nothing pending, a transaction we saw mined has gone from the chain (a rollback),
      // and the chain is right: waiting would refuse every learner for good.
      const nothingPending = this.ctx.storage.kv.get(pendingKey(account.address)) === undefined;
      if (!nothingPending || block.number < this.lastMinedBlock() + NONCE_RESET_BLOCKS) throw new RelayError("UNAVAILABLE", "stale_endpoint");
      this.ctx.storage.kv.put(nextNonceKey(account.address), nonce);
      note = "nonce_reset";
    }
    const d = req.design;
    // The request may have waited behind others since the Worker checked it: the margin is checked
    // again against the block this turn builds on.
    if (d.deadline < block.timestamp + BigInt(cfg.minDeadlineMarginS)) throw new RelayError("EXPIRED", "deadline_margin");
    // The base fee can rise 12.5 percent a block. Below 1.25 times it, the ceiling could leave a
    // signed transaction stuck after one busy block.
    const baseFee = block.baseFeePerGas;
    if (baseFee === null || cfg.maxFeePerGas * 4n < baseFee * 5n) throw new RelayError("UNAVAILABLE", "fee_headroom");

    const args = [d, req.signature, req.netlist] as const;
    const call = { address: cfg.fabAddress, abi: fabAbi, functionName: "tapeOutSponsored", args, account: account.address } as const;
    try {
      await client.simulateContract({ ...call, blockTag: "latest" });
    } catch (err) {
      throw revertOrUnavailable(err);
    }
    let estimate: bigint;
    try {
      estimate = await client.estimateContractGas(call);
    } catch (err) {
      throw revertOrUnavailable(err);
    }
    if (estimate > GAS_LIMIT_CAP) throw new RelayError("SIMULATION_FAILED", "gas_above_cap");
    const gas = (estimate * 12n) / 10n < GAS_LIMIT_CAP ? (estimate * 12n) / 10n : GAS_LIMIT_CAP;
    const maxFeePerGas = baseFee * 2n + tip < cfg.maxFeePerGas ? baseFee * 2n + tip : cfg.maxFeePerGas;
    const maxPriorityFeePerGas = tip < maxFeePerGas - baseFee ? tip : maxFeePerGas - baseFee;
    if (balance < gas * maxFeePerGas) throw new RelayError("FLOAT_EMPTY", "relay_gas");

    const raw = await account.signTransaction({
      chainId: cfg.chainId,
      type: "eip1559",
      to: cfg.fabAddress,
      data: encodeFunctionData({ abi: fabAbi, functionName: "tapeOutSponsored", args }),
      value: 0n,
      gas,
      maxFeePerGas,
      maxPriorityFeePerGas,
      nonce,
    });
    const hash = keccak256(raw);
    // Checked once more just before the send: the reads above can take seconds each.
    if (Date.now() >= callerDeadline) throw new RelayError("UNAVAILABLE", "caller_gone");
    // Written before the send: a Durable Object holds back outgoing requests until its writes are
    // stored, so a send that went out is always on record.
    this.ctx.storage.kv.put(pendingKey(account.address), { hash, nonce, raw } satisfies Pending);
    try {
      await client.request({ method: "eth_sendRawTransaction", params: [raw] });
    } catch {
      if (!(await this.knownToNode(client, hash))) {
        this.ctx.storage.kv.delete(pendingKey(account.address));
        throw new RelayError("UNAVAILABLE", "broadcast");
      }
    }
    this.ctx.storage.kv.put(nextNonceKey(account.address), nonce + 1);

    const receipt = await this.waitForReceipt(client, hash, Math.min(Date.now() + RECEIPT_TIMEOUT_MS, callerDeadline));
    if (receipt === undefined) throw new RelayError("UNAVAILABLE", "receipt_timeout");
    this.noteMined(receipt);
    this.ctx.storage.kv.delete(pendingKey(account.address));
    if (receipt.status !== "success") return { ok: false, code: "SIMULATION_FAILED", reason: "reverted_on_chain" };

    // Only the Fab's own log names the chip (W8): a log from any other contract in the receipt is ignored.
    const fabLogs = receipt.logs.filter((l) => getAddress(l.address) === cfg.fabAddress);
    const made = parseEventLogs({ abi: fabAbi, eventName: "ChipTapedOut", logs: fabLogs }).find((e) => e.args.maker === d.learner);
    const served: SendOutcome = made === undefined ? { ok: true, txHash: hash } : { ok: true, txHash: hash, circuitId: made.args.circuitId.toString() };
    return note === undefined ? served : { ...served, note };
  }

  // The first endpoint, in configured order, that answers with a block no older than the last one
  // the sender saw mined. Reads, simulation, send and receipt for this turn all go to it, so they
  // cannot come from backends at different heights.
  private async pickEndpoint(cfg: SenderConfig): Promise<PublicClient> {
    const floor = this.lastMinedBlock();
    let stale = false;
    for (const url of cfg.rpcUrls) {
      const client = chainClient({ chainId: cfg.chainId, rpcUrls: [url] });
      let latest: bigint;
      try {
        latest = await client.getBlockNumber();
      } catch {
        continue;
      }
      if (latest < floor) {
        stale = true;
        continue;
      }
      return client;
    }
    throw new RelayError("UNAVAILABLE", stale ? "stale_endpoint" : "rpc");
  }

  private async checkChain(client: PublicClient, cfg: SenderConfig): Promise<void> {
    if (this.chainChecked) return;
    let id: number;
    try {
      id = await client.getChainId();
    } catch {
      throw new RelayError("UNAVAILABLE", "rpc");
    }
    if (id !== cfg.chainId) throw new RelayError("UNAVAILABLE", "chain_id");
    this.chainChecked = true;
  }

  // A transaction sent earlier whose receipt was not seen: wait for it, so nothing new is simulated
  // against a state that is about to change, and no nonce is used twice. Before anything is sent
  // again, the call it carries is simulated afresh, because its deadline may have passed or its try
  // been used since it was signed.
  private async settlePending(client: PublicClient, cfg: SenderConfig, relay: Address): Promise<void> {
    const pending = this.ctx.storage.kv.get<Pending>(pendingKey(relay));
    if (pending === undefined) return;
    let mined: number;
    try {
      mined = await client.getTransactionCount({ address: relay, blockTag: "latest" });
    } catch {
      throw new RelayError("UNAVAILABLE", "rpc");
    }
    if (mined > pending.nonce) {
      this.ctx.storage.kv.delete(pendingKey(relay));
      return;
    }
    if (!(await this.stillPasses(client, cfg, pending.raw, relay)) && !(await this.knownToNode(client, pending.hash))) {
      // It would revert now and the node no longer holds it: forget it, and its nonce is free again.
      this.ctx.storage.kv.delete(pendingKey(relay));
      this.ctx.storage.kv.put(nextNonceKey(relay), pending.nonce);
      return;
    }
    // Sending the same signed bytes again is harmless: it is the same transaction.
    await client.request({ method: "eth_sendRawTransaction", params: [pending.raw] }).catch(() => undefined);
    const receipt = await this.waitForReceipt(client, pending.hash, Date.now() + RECEIPT_TIMEOUT_MS);
    if (receipt === undefined) throw new RelayError("UNAVAILABLE", "pending_tx");
    this.noteMined(receipt);
    this.ctx.storage.kv.delete(pendingKey(relay));
  }

  // Whether a signed transaction's call still passes at the latest block, from the relay address.
  // A revert answers false; an endpoint that cannot be asked refuses the turn.
  private async stillPasses(client: PublicClient, cfg: SenderConfig, raw: Hex, relay: Address): Promise<boolean> {
    let args;
    try {
      const decoded = decodeFunctionData({ abi: fabAbi, data: parseTransaction(raw).data ?? "0x" });
      if (decoded.functionName !== "tapeOutSponsored") return false;
      args = decoded.args;
    } catch {
      return false;
    }
    try {
      await client.simulateContract({ address: cfg.fabAddress, abi: fabAbi, functionName: "tapeOutSponsored", args, account: relay, blockTag: "latest" });
      return true;
    } catch (err) {
      const e = revertOrUnavailable(err);
      if (e.reason === "rpc") throw e;
      return false;
    }
  }

  private async knownToNode(client: PublicClient, hash: Hex): Promise<boolean> {
    try {
      await client.getTransaction({ hash });
      return true;
    } catch (err) {
      // Only a clear "no such transaction" counts as not sent. If the node cannot be asked, the
      // send stays on record and the next request settles it.
      return !(err instanceof TransactionNotFoundError);
    }
  }

  private async waitForReceipt(client: PublicClient, hash: Hex, until: number): Promise<TransactionReceipt | undefined> {
    for (;;) {
      try {
        return await client.getTransactionReceipt({ hash });
      } catch (err) {
        if (!(err instanceof TransactionReceiptNotFoundError) && !(err instanceof BaseError)) throw err;
      }
      if (Date.now() >= until) return undefined;
      await sleep(POLL_MS);
    }
  }
}
