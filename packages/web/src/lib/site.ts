/**
 * Where the site reads and writes. The defaults are X Layer mainnet and the live relay. Every one can
 * be set at build time, which is how the site is pointed at a private copy of the chain for testing.
 */
const env = {
  rpc: process.env.NEXT_PUBLIC_RPC_URL,
  relay: process.env.NEXT_PUBLIC_RELAY_URL,
  privy: process.env.NEXT_PUBLIC_PRIVY_APP_ID,
  forkWallet: process.env.NEXT_PUBLIC_FORK_WALLET,
  forkTokens: process.env.NEXT_PUBLIC_FORK_TOKENS_URL,
};

const set = (v: string | undefined): v is string => v !== undefined && v.trim() !== "";
const loopback = (url: string) => {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

export const XLAYER_CHAIN_ID = 196;

/** Tried in order; the first that answers is used. */
export const RPC_URLS: readonly string[] = set(env.rpc) ? [env.rpc] : ["https://xlayerrpc.okx.com", "https://rpc.xlayer.tech"];

export const RELAY_URL = set(env.relay) ? env.relay.replace(/\/$/, "") : "https://sillu-relay.ramakrishnanhulk20.workers.dev";

/** A Privy app id is public by design: it ships in every page that offers sign-in. */
export const PRIVY_APP_ID = set(env.privy) ? env.privy : "cmwixqnlr01ye0hlesc0sxei0";

/**
 * Set only when the site reads a private copy of the chain on this machine and was built to use that
 * node's own first account in place of sign-in. It cannot be switched on against a real network: the
 * RPC must be a loopback address, and a real node holds no account to lend.
 */
export const FORK_WALLET: { rpc: string; tokensUrl: string | null } | null =
  env.forkWallet === "1" && set(env.rpc) && loopback(env.rpc) ? { rpc: env.rpc, tokensUrl: set(env.forkTokens) && loopback(env.forkTokens) ? env.forkTokens : null } : null;

/** Where a lesson lives on the site, by its place in the course. */
export const lessonPath = (place: number) => `/lessons/${place}/`;
export const COURSE_PATH = "/lessons/";

/** Where anyone checks a wallet's chips. The address rides in the link so a learner can send it. */
export const VERIFY_PATH = "/verify/";
export const verifyPath = (address: string) => `${VERIFY_PATH}?address=${address}`;

/**
 * The wallet that made the course's sixteen reference chips, by passing the lessons like any learner.
 * It is Sillu's own and is offered on the verify page as an example, named as ours.
 */
export const REFERENCE_MAKER = "0x7ba9f0169b73fB1766e100E16e5Ed37a925f5f01";

/**
 * The wallets of the people who build Sillu, so that a count of learners leaves them out: the
 * reference maker, the payout wallet that runs the Fab, the relay, the founder's own sign-in
 * wallet, which made the first free chip (chip 20) on 30 November 2026, and the sign-in wallet of
 * the founder's second account, which made chip 21 for the demo video on 7 December 2026.
 */
export const TEAM_WALLETS = [
  REFERENCE_MAKER,
  "0x96E854aBDdc5C618ca843956d1303017b586aB75",
  "0x0DfB6b2f8De9F28d90798381C34076450cb09114",
  "0x3A1753eEc39BA790Fedb160F538d8B1b122F136D",
  "0x6FAC7D78C5f8B897Ec913DDb87Ff42bb44Ca64a0",
] as const;

export const EXPLORER = "https://www.oklink.com/xlayer";
export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;
