// npm run fork: everything the lesson screen talks to, on this machine, with nothing real at stake.
//
//   1. anvil, forking X Layer mainnet, on port 8547 (chain id 196 kept, so signatures are the real
//      shape), a block every second, and a fresh set of accounts the node itself holds the keys of.
//   2. On that fork only: the Fab's operator is impersonated to name a relay key made fresh for this
//      run, open the day's free cap and fill the floats.
//   3. The relay Worker from packages/relay under wrangler dev on port 8787, open, reading the fork.
//   4. A stand-in for sign-in on port 8788: it signs tokens shaped like Privy's with a key made for
//      this run, and the relay is told to trust that key instead of Privy's.
//
// With --real-sign-in, step 4 is left out and the relay checks genuine Privy tokens, so a person can
// sign in for real and tape out free on the fork.
//
// Needs anvil (Foundry) on the PATH, or its full path in ANVIL. Every transaction goes to the fork.
// Port 8545 and X Layer itself are never written to. Stop with Ctrl+C: both servers stop with it.
import { execFile, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { encodeFunctionData, erc20Abi, getAddress, isAddress, parseAbi, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const REAL_SIGN_IN = process.argv.includes("--real-sign-in");
const UPSTREAM = process.env.FORK_UPSTREAM ?? "https://xlayerrpc.okx.com";
const ANVIL = process.env.ANVIL ?? "anvil";
const FORK = "http://127.0.0.1:8547";
const RELAY_PORT = 8787;
const TOKENS_PORT = 8788;
const SITE = "http://localhost:3101";

const FAB = "0x223A525F6C129A56049e91f1469E41474a0E9528";
const BEM = "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952";
// An address that holds BEM on mainnet. Impersonated on the fork only, to fill the Fab's BEM float.
const BEM_HOLDER = "0x571d447f4f24688ec35ccf07f1d6993655f6af15";
const PRODUCTION_RELAYS = ["0x8Bc0b3Fd444F31b351D90c8f3Af5d71A04e4f57c", "0x0DfB6b2f8De9F28d90798381C34076450cb09114"];
const fabAbi = parseAbi([
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
  "function unpause()",
  "function setRelay(address)",
  "function setDailyFreeCap(uint64)",
  "function fundOkbFloat() payable",
  "function okbFloat() view returns (uint256)",
]);

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const relayDir = here("../../relay/");
const logs = here("../.fork-logs/");
mkdirSync(logs, { recursive: true });

let rpcId = 0;
async function rpc(method, params = []) {
  const res = await fetch(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
  const body = await res.json();
  if (body.error !== undefined) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}
const answers = async () => rpc("eth_chainId").then(() => true, () => false);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.pid === undefined || child.exitCode !== null) continue;
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  }
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop(0));
const fail = (why) => {
  console.error(`fork-stack: ${why}`);
  stop(1);
};

async function sendAs(from, to, data, value = 0n) {
  await rpc("anvil_impersonateAccount", [from]);
  const hash = await rpc("eth_sendTransaction", [{ from, to, data, value: toHex(value) }]);
  for (let i = 0; i < 60; i++) {
    const receipt = await rpc("eth_getTransactionReceipt", [hash]);
    if (receipt !== null) {
      if (receipt.status !== "0x1") throw new Error("a set-up transaction failed on the fork");
      // The node lists an address it impersonates among its own accounts. It is only borrowed for
      // this one transaction.
      await rpc("anvil_stopImpersonatingAccount", [from]);
      return;
    }
    await sleep(250);
  }
  throw new Error("a set-up transaction was not mined on the fork");
}
const read = async (to, abi, functionName, args = []) => rpc("eth_call", [{ to, data: encodeFunctionData({ abi, functionName, args }) }, "latest"]);

if (await answers()) fail("something already answers on port 8547; stop it first");

// On Windows the node runs from a copy of anvil under a name of its own. Another chain project on
// the same machine ends every anvil.exe when its tests start: the fork went down that way (exit
// code 1, nothing in its logs), and later so did a decoy named anvil.exe left running beside the
// renamed fork, which stayed up.
function ownCopy() {
  if (process.platform !== "win32") return ANVIL;
  let source = ANVIL;
  if (!existsSync(source)) {
    const found = spawnSync("where.exe", [ANVIL], { encoding: "utf8" });
    source = found.status === 0 ? found.stdout.split(/\r?\n/)[0].trim() : "";
  }
  if (source === "" || !existsSync(source)) return ANVIL;
  const copy = join(logs, "sillu-fork-node.exe");
  try {
    copyFileSync(source, copy);
  } catch {
    // A copy that is in use cannot be written over, and is as good as a new one.
    if (!existsSync(copy)) return ANVIL;
  }
  return copy;
}

// --prune-history: left to itself anvil keeps the chain's state as it stood at every block. With a
// block a second that was 45 MB a minute on this fork, measured. With the last 64 states kept it
// still grows, in steps, about 0.2 GB an hour (270 MB after 68 minutes): fine for a day's work,
// not for leaving up all week. The page, the relay and the checks only ever ask about the latest
// block.
const anvil = spawn(
  ownCopy(),
  ["--fork-url", UPSTREAM, "--port", "8547", "--chain-id", "196", "--block-time", "1", "--mixed-mining", "--mnemonic-random", "--retries", "10", "--fork-retry-backoff", "1000", "--compute-units-per-second", "150", "--prune-history", "64"],
  { stdio: ["ignore", openSync(join(logs, "anvil.log"), "w"), openSync(join(logs, "anvil.err.log"), "w")] },
);
children.push(anvil);
anvil.on("error", () => fail(`could not start anvil ("${ANVIL}"). Install Foundry, or set ANVIL to anvil's full path`));
// If anvil stops, say how: the exit code tells a crash, a kill and a Ctrl+C apart, and every two
// minutes a line says how much memory it holds and how much the machine has left.
anvil.on("exit", (code, signal) => stopping || fail(`anvil stopped (exit code ${code}, signal ${signal}); its memory up to then is in .fork-logs/anvil.mem.log`));
const memLog = join(logs, "anvil.mem.log");
writeFileSync(memLog, "");
if (process.platform === "win32") {
  const ask = [
    `$p = Get-Process -Id ${anvil.pid}`,
    "$os = Get-CimInstance Win32_OperatingSystem",
    '"anvil working {0:N0} MB, private {1:N0} MB; machine free {2:N1} GB, commit free {3:N1} GB" -f ($p.WorkingSet64/1MB), ($p.PrivateMemorySize64/1MB), ($os.FreePhysicalMemory/1MB), ($os.FreeVirtualMemory/1MB)',
  ].join("; ");
  setInterval(() => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ask], (err, out) => {
      if (!err && !stopping) appendFileSync(memLog, `${new Date().toISOString()} ${out.trim()}\n`);
    });
  }, 120_000).unref();
}

for (let i = 0; i < 120 && !(await answers()); i++) await sleep(1_000);
if ((await rpc("eth_chainId")) !== "0xc4") fail("the fork is not on chain id 196");
if (!(await rpc("web3_clientVersion")).toLowerCase().startsWith("anvil")) fail("port 8547 is not anvil");
const forkBlock = Number(await rpc("eth_blockNumber"));

const relayKey = generatePrivateKey();
const relay = privateKeyToAccount(relayKey).address;
if (PRODUCTION_RELAYS.map((a) => getAddress(a)).includes(relay)) fail("the throwaway relay key equals a production relay");

const operator = getAddress(`0x${(await read(FAB, fabAbi, "owner")).slice(26)}`);
await rpc("anvil_setBalance", [operator, toHex(10n ** 19n)]);
await rpc("anvil_setBalance", [BEM_HOLDER, toHex(10n ** 18n)]);
await rpc("anvil_setBalance", [relay, toHex(10n ** 18n)]);
if (BigInt(await read(FAB, fabAbi, "paused")) === 1n) await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "unpause" }));
await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setRelay", args: [relay] }));
await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "setDailyFreeCap", args: [1_000n] }));
await sendAs(operator, FAB, encodeFunctionData({ abi: fabAbi, functionName: "fundOkbFloat" }), 10n ** 17n);
const held = BigInt(await read(BEM, erc20Abi, "balanceOf", [BEM_HOLDER]));
await sendAs(BEM_HOLDER, BEM, encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [FAB, held / 2n] }));
const bemFloat = BigInt(await read(BEM, erc20Abi, "balanceOf", [FAB]));
const okbFloat = BigInt(await read(FAB, fabAbi, "okbFloat"));
const accounts = await rpc("eth_accounts");

// The stand-in for Privy: one ES256 key pair for this run. The relay trusts its public half.
const appId = /"PRIVY_APP_ID":\s*"([A-Za-z0-9_-]{8,64})"/.exec(readFileSync(join(relayDir, "wrangler.jsonc"), "utf8"))?.[1];
if (appId === undefined) fail("no PRIVY_APP_ID in packages/relay/wrangler.jsonc");
const standIn = REAL_SIGN_IN ? null : await generateKeyPair("ES256", { extractable: true });
const pem = standIn === null ? null : (await exportSPKI(standIn.publicKey)).trim().replace(/\n/g, "\\n");

const emptyDir = mkdtempSync(join(tmpdir(), "sillu-fork-"));
const emptyEnv = join(emptyDir, "empty.env");
writeFileSync(emptyEnv, "");
process.on("exit", () => rmSync(emptyDir, { recursive: true, force: true }));
const vars = { FREE_PATH_OPEN: "true", RPC_URLS: FORK, ALLOWED_ORIGINS: SITE, ...(pem === null ? {} : { PRIVY_VERIFICATION_KEY: pem }) };
const wrangler = spawn(
  process.execPath,
  [join(relayDir, "node_modules/wrangler/bin/wrangler.js"), "dev", "--env-file", emptyEnv, "--port", String(RELAY_PORT), "--ip", "127.0.0.1", ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])],
  {
    cwd: relayDir,
    stdio: ["ignore", openSync(join(logs, "relay.log"), "w"), openSync(join(logs, "relay.err.log"), "w")],
    // The key reaches wrangler only through its environment, as in packages/relay/scripts/dev.mjs.
    env: { ...process.env, CLOUDFLARE_INCLUDE_PROCESS_ENV: "true", RELAY_PRIVATE_KEY: relayKey },
  },
);
children.push(wrangler);
wrangler.on("exit", () => stopping || fail("the relay stopped; see packages/web/.fork-logs/relay.err.log"));

if (standIn !== null) {
  const sign = (claims) =>
    new SignJWT(claims).setProtectedHeader({ alg: "ES256", typ: "JWT", kid: "fork-stand-in" }).setIssuer("privy.io").setAudience(appId).setSubject(claims.sub).setIssuedAt().setExpirationTime("1h").sign(standIn.privateKey);
  createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${TOKENS_PORT}`);
    const address = url.searchParams.get("address") ?? "";
    const cors = { "access-control-allow-origin": SITE, vary: "Origin", "cache-control": "no-store", "content-type": "application/json" };
    if (req.method !== "GET" || url.pathname !== "/tokens" || !isAddress(address)) {
      res.writeHead(404, cors).end("{}");
      return;
    }
    // One made-up person per wallet, holding exactly that wallet, as Privy would say of a real one.
    const sub = `did:privy:fork-${address.toLowerCase()}`;
    const linked = JSON.stringify([{ type: "wallet", address: getAddress(address), chain_type: "ethereum", wallet_client_type: "privy", connector_type: "embedded" }]);
    const access = await sign({ sub, sid: `fork-session-${address.toLowerCase()}`, app_client_id: "root" });
    const identity = await sign({ sub, linked_accounts: linked });
    res.writeHead(200, cors).end(JSON.stringify({ access, identity }));
  }).listen(TOKENS_PORT, "127.0.0.1");
}

let healthy = false;
for (let i = 0; i < 90 && !healthy; i++) {
  healthy = await fetch(`http://127.0.0.1:${RELAY_PORT}/v1/health`).then((r) => r.status === 200, () => false);
  if (!healthy) await sleep(1_000);
}
if (!healthy) fail("the relay did not come up healthy; see packages/web/.fork-logs/relay.err.log");

console.log(`READY
  fork        ${FORK}  (X Layer at block ${forkBlock}, chain id 196, a block every second)
  relay       http://127.0.0.1:${RELAY_PORT}  open, sending from ${relay} (throwaway)
  sign-in     ${standIn === null ? "genuine Privy tokens" : `stand-in tokens from http://127.0.0.1:${TOKENS_PORT}/tokens?address=...`}
  Fab         free cap 1000 a day, OKB float ${okbFloat}, BEM float ${bemFloat}
  test wallet ${accounts[0]}  (the node holds its key; ${accounts.length} such accounts, 10,000 OKB each)
  site        npm run fork:site, then ${SITE}/lessons/
Stop with Ctrl+C.`);
