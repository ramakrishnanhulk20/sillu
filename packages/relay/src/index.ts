import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { chainClient, fabStatics, preCheck } from "./chain";
import { freePathOpen, loadConfig, loadSenderConfig, type Config } from "./config";
import type { RelayEnv } from "./env";
import { RelayError, STATUS, toRelayError, withTimeout, type Code } from "./errors";
import { logLine, type LogLine } from "./log";
import { countParts } from "./netlist";
import { verifyPrivy } from "./privy";
import { clientIpKey, enforceIpMinuteLimit, giveBack, hashSub, spendIdentityAndWallet, spendIpDay, type Spent } from "./ratelimit";
import { parseFreeTapeOut, readJsonBody, toWire } from "./schema";
import { recoverLearner } from "./signature";

export { RateLimiter } from "./ratelimit";
export { Sender } from "./sender";
import type { SendOutcome } from "./sender";

const FREE_TAPE_OUT = "/v1/free-tape-out";
const HEALTH = "/v1/health";
// How long the Worker waits for the sender, counting any wait behind earlier requests. The sender is
// given a deadline CALLER_SLACK_MS earlier and sends nothing after it, so a request the Worker has
// stopped waiting for is never sent. A transaction sent just before it may still be mined after the
// Worker has answered; the next request settles it.
const SENDER_TIMEOUT_MS = 90_000;
const CALLER_SLACK_MS = 5_000;
const PING_TIMEOUT_MS = 3_000;

function corsHeaders(origin: string | null, cfg: Config | undefined): Record<string, string> {
  if (origin === null || cfg === undefined || !cfg.allowedOrigins.has(origin)) return {};
  return { "access-control-allow-origin": origin, vary: "Origin" };
}

function respond(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...cors,
    },
  });
}

const refuse = (code: Code, cors: Record<string, string>) => respond(STATUS[code], { error: code }, cors);

// The relay's own address, derived once per isolate for the pre-check. The Worker reads the key only
// to derive it; only the sender signs with it.
let relayCache: { key: Hex; address: Address } | undefined;
function relayAddress(env: RelayEnv): Address {
  const { relayKey } = loadSenderConfig(env);
  if (relayCache?.key !== relayKey) {
    try {
      relayCache = { key: relayKey, address: privateKeyToAccount(relayKey).address };
    } catch {
      throw new RelayError("UNAVAILABLE", "config");
    }
  }
  return relayCache.address;
}

async function freeTapeOut(request: Request, env: RelayEnv, cfg: Config, line: LogLine, started: number): Promise<{ txHash: Hex; circuitId?: string }> {
  const origin = request.headers.get("origin");
  if (origin === null || !cfg.allowedOrigins.has(origin)) throw new RelayError("FORBIDDEN_ORIGIN");
  const req = parseFreeTapeOut(await readJsonBody(request));
  line.lesson = req.design.lessonId.toString();

  const identity = await verifyPrivy(request.headers, cfg);
  line.id = await hashSub(identity.sub);

  const statics = await fabStatics(cfg);
  const signer = await recoverLearner(req, statics.domain, identity);
  line.signer = signer;
  const parts = countParts(req.netlist);
  if (parts === undefined) throw new RelayError("BAD_REQUEST", "netlist");
  // Read now, so an address that cannot be read is refused before anything is spent; its day is
  // spent only once the chain check has passed.
  const ipKey = clientIpKey(request.headers.get("cf-connecting-ip"));

  const spent: Spent[] = [];
  let sender: "not asked" | "asked" | "answered" = "not asked";
  try {
    spent.push(...(await spendIdentityAndWallet(env, cfg, line.id, signer)));
    await preCheck(cfg, statics, req.design, relayAddress(env), parts, (req.netlist.length - 2) / 2);
    spent.push(...(await spendIpDay(env, cfg, ipKey)));

    // The stub's type wraps each branch of the union separately; the value is a plain SendOutcome.
    const callerDeadline = started + SENDER_TIMEOUT_MS - CALLER_SLACK_MS;
    sender = "asked";
    const sending = env.SENDER.getByName("sender").send(toWire(req), callerDeadline) as unknown as Promise<SendOutcome>;
    const outcome = await withTimeout(sending, SENDER_TIMEOUT_MS, "sender_timeout");
    sender = "answered";
    if (!outcome.ok) throw new RelayError(outcome.code, outcome.reason);
    line.tx = outcome.txHash;
    if (outcome.note !== undefined) line.reason = outcome.note;
    return outcome.circuitId === undefined ? { txHash: outcome.txHash } : { txHash: outcome.txHash, circuitId: outcome.circuitId };
  } catch (err) {
    const e = toRelayError(err, "internal");
    // The relay's own failure, with nothing broadcast: the learner gets back what this request
    // spent. Not after receipt_timeout (sent), and not when the sender gave no answer (perhaps sent).
    // A refusal for the learner's own design or tries is not given back.
    const relaySide = e.code === "UNAVAILABLE" || e.code === "FLOAT_EMPTY";
    const unsent = sender === "not asked" || (sender === "answered" && e.reason !== "receipt_timeout");
    if (relaySide && unsent && spent.length > 0) await giveBack(env, spent);
    throw e;
  }
}

async function health(env: RelayEnv, cfg: Config): Promise<void> {
  loadSenderConfig(env);
  const chainId = await withTimeout(chainClient(cfg).getChainId(), 2 * 8_000 + 1_000, "rpc").catch(() => {
    throw new RelayError("UNAVAILABLE", "rpc");
  });
  if (chainId !== cfg.chainId) throw new RelayError("UNAVAILABLE", "chain_id");
  const [limiter, sender] = await Promise.all([
    withTimeout(Promise.resolve(env.RATE_LIMITER.getByName("health").ping()), PING_TIMEOUT_MS, "store"),
    withTimeout(Promise.resolve(env.SENDER.getByName("sender").ping()), PING_TIMEOUT_MS, "sender"),
  ]).catch(() => {
    throw new RelayError("UNAVAILABLE", "store");
  });
  if (limiter !== true || sender !== true) throw new RelayError("UNAVAILABLE", "store");
}

export default {
  /**
   * POST /v1/free-tape-out: 503 FREE_PATH_CLOSED unless FREE_PATH_OPEN is exactly "true", before
   * anything else is read or asked. Then the per-address minute limit, the origin, the body, both
   * Privy tokens, the signature, the exact rate limits and the chain, then the sender tapes out and
   * waits for the receipt. 200 with the transaction hash and chip id, or a fixed error code.
   * Every other route passes the per-address minute limit first too.
   * GET /v1/health: 200 only when the settings are valid, the RPC answers on the right chain and
   * both Durable Objects answer. OPTIONS: preflight for allowed origins only. Anything else: 404.
   */
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    const started = Date.now();
    const path = new URL(request.url).pathname;
    const origin = request.headers.get("origin");
    const route: LogLine["route"] =
      request.method === "OPTIONS" ? "preflight" : path === FREE_TAPE_OUT ? "free-tape-out" : path === HEALTH ? "health" : "other";
    const line: LogLine = { route, code: "OK", status: 200, ms: 0 };
    const finish = (res: Response, code: string, reason?: string) => {
      line.code = code;
      line.status = res.status;
      line.ms = Date.now() - started;
      if (reason !== undefined) line.reason = reason;
      logLine(line);
      return res;
    };

    let cfg: Config | undefined;
    try {
      if (request.method === "POST" && path === FREE_TAPE_OUT && !freePathOpen(env)) {
        // Only to give a browser on an allowed origin a readable answer; a bad setting is no reason here.
        try {
          cfg = loadConfig(env);
        } catch {
          cfg = undefined;
        }
        throw new RelayError("FREE_PATH_CLOSED");
      }
      cfg = loadConfig(env);
      await enforceIpMinuteLimit(env, request.headers.get("cf-connecting-ip"));
      const known = path === FREE_TAPE_OUT || path === HEALTH;
      if (request.method === "OPTIONS" && known) {
        if (origin === null || !cfg.allowedOrigins.has(origin)) throw new RelayError("FORBIDDEN_ORIGIN");
        const res = new Response(null, {
          status: 204,
          headers: {
            ...corsHeaders(origin, cfg),
            "access-control-allow-methods": path === FREE_TAPE_OUT ? "POST" : "GET",
            "access-control-allow-headers": "authorization, content-type, privy-id-token",
            // Two hours: a browser asks again at most that often, so preflights barely touch the
            // per-address minute limit they count against.
            "access-control-max-age": "7200",
          },
        });
        return finish(res, "OK");
      }
      if (request.method === "POST" && path === FREE_TAPE_OUT) {
        const body = await freeTapeOut(request, env, cfg, line, started);
        return finish(respond(200, body, corsHeaders(origin, cfg)), "OK");
      }
      if (request.method === "GET" && path === HEALTH) {
        await health(env, cfg);
        return finish(respond(200, { ok: true }, corsHeaders(origin, cfg)), "OK");
      }
      return finish(refuse("NOT_FOUND", corsHeaders(origin, cfg)), "NOT_FOUND");
    } catch (err) {
      const e = toRelayError(err, "internal");
      return finish(refuse(e.code, corsHeaders(origin, cfg)), e.code, e.reason);
    }
  },
} satisfies ExportedHandler<RelayEnv>;
