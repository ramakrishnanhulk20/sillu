import { DurableObject } from "cloudflare:workers";
import {
  BaseError,
  ContractFunctionRevertedError,
  encodeFunctionData,
  getAddress,
  keccak256,
  parseEventLogs,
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
export type SendOutcome = { ok: true; txHash: Hex; circuitId?: string } | { ok: false; code: Code; reason: string };

/** The one transaction that may still be on its way, kept in storage until its nonce is used. */
interface Pending {
  hash: Hex;
  nonce: number;
  raw: Hex;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function refusal(err: unknown, reason: string): SendOutcome {
  const e = err instanceof RelayError ? err : new RelayError("UNAVAILABLE", reason);
  return { ok: false, code: e.code, reason: e.reason };
}

// A revert decoded against the Fab's errors becomes its code. Anything else (a timeout, an endpoint
// that is down) is UNAVAILABLE. Provider text never leaves this function.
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
 * through one queue: it is simulated at the latest block from the relay address (R3), estimated,
 * signed with a nonce the sender chose itself, sent, and waited on, before the next one starts.
 * A learner with a request already in flight is refused. The same signature twice can never send
 * twice: the second is simulated after the first is mined, and the Fab answers StaleSignature.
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
   * @returns ok with the transaction hash and the chip id read from the Fab's own ChipTapedOut log,
   *          or the code it was refused with. UNAVAILABLE ("receipt_timeout") means it was sent and
   *          not yet mined; the next request settles it before sending anything new.
   */
  async send(wire: unknown): Promise<SendOutcome> {
    let cfg: SenderConfig;
    let req: FreeTapeOut;
    try {
      cfg = loadSenderConfig(this.env);
      req = parseFreeTapeOut(wire);
    } catch (err) {
      return refusal(err, "config");
    }
    const learner = req.design.learner;
    if (this.inFlight.has(learner)) return { ok: false, code: "RATE_LIMITED", reason: "in_flight" };
    if (this.waiting >= MAX_WAITING) return { ok: false, code: "UNAVAILABLE", reason: "queue_full" };
    this.inFlight.add(learner);
    this.waiting++;
    try {
      return await this.exclusive(() => this.sendNow(cfg, req));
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

  private async sendNow(cfg: SenderConfig, req: FreeTapeOut): Promise<SendOutcome> {
    const client = chainClient(cfg);
    let account: PrivateKeyAccount;
    try {
      account = this.accountFor(cfg.relayKey);
    } catch {
      throw new RelayError("UNAVAILABLE", "config");
    }
    await this.checkChain(client, cfg);
    await this.settlePending(client, account.address);

    const d = req.design;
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
    const baseFee = block.baseFeePerGas;
    if (baseFee === null || baseFee >= cfg.maxFeePerGas) throw new RelayError("UNAVAILABLE", "fee_above_cap");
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
    // Written before the send: a Durable Object holds back outgoing requests until its writes are
    // stored, so a send that went out is always on record.
    this.ctx.storage.kv.put("pending", { hash, nonce, raw } satisfies Pending);
    try {
      await client.request({ method: "eth_sendRawTransaction", params: [raw] });
    } catch {
      if (!(await this.knownToNode(client, hash))) {
        this.ctx.storage.kv.delete("pending");
        throw new RelayError("UNAVAILABLE", "broadcast");
      }
    }

    const receipt = await this.waitForReceipt(client, hash);
    if (receipt === undefined) throw new RelayError("UNAVAILABLE", "receipt_timeout");
    this.ctx.storage.kv.delete("pending");
    if (receipt.status !== "success") return { ok: false, code: "SIMULATION_FAILED", reason: "reverted_on_chain" };

    // Only the Fab's own log names the chip (W8): a log from any other contract in the receipt is ignored.
    const fabLogs = receipt.logs.filter((l) => getAddress(l.address) === cfg.fabAddress);
    const made = parseEventLogs({ abi: fabAbi, eventName: "ChipTapedOut", logs: fabLogs }).find((e) => e.args.maker === d.learner);
    return made === undefined ? { ok: true, txHash: hash } : { ok: true, txHash: hash, circuitId: made.args.circuitId.toString() };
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
  // against a state that is about to change, and no nonce is used twice.
  private async settlePending(client: PublicClient, relay: Address): Promise<void> {
    const pending = this.ctx.storage.kv.get<Pending>("pending");
    if (pending === undefined) return;
    let mined: number;
    try {
      mined = await client.getTransactionCount({ address: relay, blockTag: "latest" });
    } catch {
      throw new RelayError("UNAVAILABLE", "rpc");
    }
    if (mined > pending.nonce) {
      this.ctx.storage.kv.delete("pending");
      return;
    }
    // Sending the same signed bytes again is harmless: it is the same transaction.
    await client.request({ method: "eth_sendRawTransaction", params: [pending.raw] }).catch(() => undefined);
    if ((await this.waitForReceipt(client, pending.hash)) === undefined) throw new RelayError("UNAVAILABLE", "pending_tx");
    this.ctx.storage.kv.delete("pending");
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

  private async waitForReceipt(client: PublicClient, hash: Hex): Promise<TransactionReceipt | undefined> {
    const until = Date.now() + RECEIPT_TIMEOUT_MS;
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
