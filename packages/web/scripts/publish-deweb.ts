// npm run publish:deweb: stores the built site in a chip's container on X Layer, which is where
// TapeOut's DeWEB readers (the tapekit.org gateway, tape:// clients, a bound domain) fetch it from.
//
// Without --send it only reads: it compares the folder with what the chain holds and prints what a
// publish would send and what that costs. With --send it sends, one transaction for every 24,000
// bytes, then reads every file back from the chain and compares the bytes.
//
// A run that stops half way can simply be run again: files the chain already holds are skipped and
// a file that was cut off goes on at its next chunk.
//
// The signer must hold the chip. It is DEWEB_PRIVATE_KEY from the environment; on a private fork on
// this machine, --unlocked <address> has the node sign instead, so a rehearsal needs no key.
//
//   --dir <folder>     the built site (default out, which npm run build writes without the lab)
//   --chip <id>        the chip whose container holds the site (default 19, the computer)
//   --rpc <url>        default X Layer's public endpoint
//   --skip <prefix>    leave out paths that start with this; may be given more than once
//   --open             pay the one-time fee that opens the container, if it is not open yet
//   --public           make the stored site public (readers refuse a site that is not)
//   --prune            take down paths the chain holds and the folder does not
//   --fallback <path>  the file served for an address that matches nothing (default 404.html)
//   --fee-step <n>     when running again after a dropped send: 1, then 2, and so on
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, formatEther, getAddress, http, parseAbi, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { xLayer } from "viem/chains";

const web = fileURLToPath(new URL("..", import.meta.url));
const record = JSON.parse(readFileSync(join(web, "../contracts/deployments/xlayer-mainnet.json"), "utf8"));
const CIRCUITS = getAddress(record.sillu.processorCircuits);
const PROCESSOR_NUMBER: number = record.sillu.processorNumber;

// TapeOut's DeWEB contracts on X Layer, as TapeKit's kernel/src/config.js lists them.
const OPENER = "0x536adD8F30f03b69f6fbF29d425A816A0dC50106";
const REGISTRY = "0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6";
const BINDING = "0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9";
const X_LAYER_AREA = 2;

// The site store's own limits (SiteRegistry: CHUNK_MAX, CHUNKS_MAX) and the reader's (5,000 paths).
const CHUNK = 24_000;
const MAX_CHUNKS = 350;
const MAX_PATHS = 5_000;
const READ_PIECE = 96 * 1024;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const openerAbi = parseAbi([
  "function FEE() view returns (uint256)",
  "function accountOf(address circuits, uint256 tokenId) view returns (address)",
  "function isOpened(address circuits, uint256 tokenId) view returns (bool)",
  "function open(address circuits, uint256 tokenId) payable returns (address)",
]);
const registryAbi = parseAbi([
  "function canEdit(address container, address who) view returns (bool)",
  "function pathCount(address container) view returns (uint256)",
  "function pathsRange(address container, uint256 from, uint256 n) view returns (string[])",
  "function fileInfo(address container, string path) view returns (uint32 size, string contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount)",
  "function readRange(address container, string path, uint256 offset, uint256 len) view returns (bytes)",
  "function fallbackPath(address container) view returns (string)",
  "function putFile(address container, string path, string contentType, bytes32 sha256Hash, bytes data)",
  "function appendChunk(address container, string path, uint256 expectIndex, bytes data)",
  "function removeFile(address container, string path)",
  "function setFallback(address container, string path)",
]);
const bindingAbi = parseAbi([
  "function monthlyFee() view returns (uint256)",
  "function isContainerLive(address container) view returns (bool)",
  "function bind(string domain, address container, uint256 months) payable",
]);
const circuitsAbi = parseAbi(["function ownerOf(uint256 id) view returns (address)"]);

const args = process.argv.slice(2);
const has = (name: string) => args.includes(name);
const valuesOf = (name: string) => args.flatMap((a, i) => (a === name && args[i + 1] !== undefined ? [args[i + 1]!] : []));
const valueOf = (name: string, fallback: string) => valuesOf(name)[0] ?? fallback;

function stop(message: string): never {
  console.error(`publish: ${message}`);
  process.exit(1);
}

const folder = resolve(web, valueOf("--dir", "out"));
const chip = BigInt(valueOf("--chip", "19"));
const rpcUrl = valueOf("--rpc", process.env.DEWEB_RPC_URL ?? xLayer.rpcUrls.default.http[0]);
const skips = valuesOf("--skip");
const fallback = valueOf("--fallback", "404.html");
const sending = has("--send");
const unlocked = valuesOf("--unlocked")[0];
const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(new URL(rpcUrl).hostname);
if (unlocked !== undefined && !loopback) stop("--unlocked is for a private fork on this machine; the endpoint given is not one");

const pub = createPublicClient({ chain: xLayer, transport: http(rpcUrl, { retryCount: 5, retryDelay: 800, timeout: 60_000 }) });
if ((await pub.getChainId()) !== xLayer.id) stop(`${rpcUrl} is not X Layer`);

// ---- the folder

type LocalFile = { path: string; bytes: Buffer; sha: Hex; type: string; chunks: number };

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const local: LocalFile[] = walk(folder)
  .map((full) => ({ full, path: relative(folder, full).split(sep).join("/") }))
  .filter(({ path }) => !skips.some((prefix) => path.startsWith(prefix)))
  .map(({ full, path }) => {
    const type = TYPES[extname(path)];
    if (type === undefined) stop(`${path}: no content type is known for this kind of file`);
    const bytes = readFileSync(full);
    if (bytes.length === 0) stop(`${path} is empty`);
    const chunks = Math.ceil(bytes.length / CHUNK);
    if (chunks > MAX_CHUNKS) stop(`${path} is ${bytes.length} bytes; the site store takes ${MAX_CHUNKS * CHUNK} a file at most`);
    return { path, bytes, sha: `0x${createHash("sha256").update(bytes).digest("hex")}` as Hex, type, chunks };
  });
if (!local.some((f) => f.path === "index.html")) stop(`${folder} has no index.html; build the site first`);
if (local.some((f) => f.path.startsWith("lab/"))) stop(`${folder} holds the lab page, which is never published; publish the out/ folder that npm run build writes`);
if (local.length > MAX_PATHS) stop(`${local.length} files; DeWEB readers list ${MAX_PATHS} at most`);

// ---- what the chain holds

const container = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: "accountOf", args: [CIRCUITS, chip] });
const name = `${chip}.${X_LAYER_AREA}.${PROCESSOR_NUMBER}.tape`;
const holder = await pub.readContract({ address: CIRCUITS, abi: circuitsAbi, functionName: "ownerOf", args: [chip] });
const opened = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: "isOpened", args: [CIRCUITS, chip] });
const openFee = await pub.readContract({ address: OPENER, abi: openerAbi, functionName: "FEE" });
const live = await pub.readContract({ address: BINDING, abi: bindingAbi, functionName: "isContainerLive", args: [container] });
const monthlyFee = await pub.readContract({ address: BINDING, abi: bindingAbi, functionName: "monthlyFee" });

async function inBatches<T, R>(items: T[], size: number, work: (batch: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await work(items.slice(i, i + size))));
  return out;
}

type RemoteFile = { size: number; type: string; sha: Hex; chunks: number };

async function remoteFiles(): Promise<Map<string, RemoteFile>> {
  const count = Number(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "pathCount", args: [container] }));
  const starts = Array.from({ length: Math.ceil(count / 200) }, (_, i) => BigInt(i * 200));
  const paths = (await Promise.all(starts.map((from) => pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "pathsRange", args: [container, from, 200n] })))).flat();
  const infos = await inBatches(paths, 100, (batch) =>
    pub.multicall({ allowFailure: false, contracts: batch.map((path) => ({ address: REGISTRY, abi: registryAbi, functionName: "fileInfo", args: [container, path] }) as const) }),
  );
  return new Map(paths.map((path, i) => [path, { size: infos[i]![0], type: infos[i]![1], sha: infos[i]![2], chunks: Number(infos[i]![4]) }]));
}

const remote = await remoteFiles();

// A file is skipped when the chain holds all of it. A file whose first chunks are there, under the
// same hash and whole, goes on from its next chunk; anything else is sent again from the start.
type Work = { file: LocalFile; from: number };
const work: Work[] = [];
let same = 0;
for (const file of local) {
  const there = remote.get(file.path);
  if (there !== undefined && there.sha === file.sha && there.type === file.type) {
    if (there.size === file.bytes.length && there.chunks === file.chunks) { same += 1; continue; }
    if (there.chunks < file.chunks && there.size === there.chunks * CHUNK) { work.push({ file, from: there.chunks }); continue; }
  }
  work.push({ file, from: 0 });
}
const localPaths = new Set(local.map((f) => f.path));
const remoteOnly = [...remote.keys()].filter((path) => !localPaths.has(path));

// What a transaction that stores `length` bytes is given, and what it has been seen to use. The
// first is a ceiling with room to spare, since gas that is not used is not paid for. The second is
// what the cost is told from: measured on a private fork on 25 Nov 2026 with bytes that hold no
// zeros, the dearest kind, so a real site comes in about one part in a hundred under it.
const gasLimitFor = (length: number) => 400_000n + 230n * BigInt(length);
const gasSeenFor = (length: number, firstChunk: boolean) => (firstChunk ? 335_000n : 165_000n) + 217n * BigInt(length);

const pieces = work.flatMap(({ file, from }) =>
  Array.from({ length: file.chunks - from }, (_, k) => ({ file, index: from + k, data: file.bytes.subarray((from + k) * CHUNK, (from + k + 1) * CHUNK) })),
);
const block = await pub.getBlock();
const baseFee = block.baseFeePerGas ?? (await pub.getGasPrice());
// A run that goes on after the network dropped a send takes --fee-step 1, 2, and so on. Each step
// offers a little more, so its transactions replace any copy a node still holds under the same
// number, where an identical one would be refused as already known. A transaction pays the base fee
// plus the tip, so the higher ceiling costs nothing and the tip is a few wei.
const feeStep = BigInt(valueOf("--fee-step", "0"));
const tip = 1n + feeStep;
const maxFeePerGas = baseFee * (2n + feeStep) + tip;
const expectedGas = pieces.reduce((sum, p) => sum + gasSeenFor(p.data.length, p.index === 0), 0n);
const expectedCost = expectedGas * (baseFee + tip);

const bytesOf = (files: LocalFile[]) => files.reduce((n, f) => n + f.bytes.length, 0);
console.log(`site        ${folder}: ${local.length} files, ${bytesOf(local)} bytes${skips.length > 0 ? ` (left out: ${skips.join(", ")})` : ""}`);
console.log(`container   ${container} of chip ${chip}, held by ${holder}`);
console.log(`name        ${name}   https://${chip}-${X_LAYER_AREA}-${PROCESSOR_NUMBER}.tapekit.org/`);
console.log(`on chain    ${remote.size} files; opened ${opened ? "yes" : `no (opening costs ${formatEther(openFee)} OKB, once)`}; public ${live ? "yes" : "no"}`);
console.log(`to send     ${work.length} files in ${pieces.length} transactions (${bytesOf(work.map((w) => w.file))} bytes); ${same} already there; ${remoteOnly.length} on chain only`);
console.log(`cost        about ${formatEther(expectedCost)} OKB of gas (${expectedGas} gas at ${baseFee + tip} wei)${opened ? "" : `, plus ${formatEther(openFee)} OKB to open`}`);

if (!sending) {
  console.log("Nothing was sent. Add --send to publish.");
  process.exit(0);
}

// ---- sending

const key = process.env.DEWEB_PRIVATE_KEY;
if (unlocked === undefined && (key === undefined || key === "")) stop("set DEWEB_PRIVATE_KEY to the key of the wallet that holds the chip");
const account = unlocked !== undefined ? getAddress(unlocked) : privateKeyToAccount(key as Hex);
const sender: Address = typeof account === "string" ? account : account.address;
const wallet = createWalletClient({ account, chain: xLayer, transport: http(rpcUrl, { retryCount: 0, timeout: 60_000 }) });

if (!opened && !has("--open")) stop("the container is not open; add --open to pay the opening fee");
const balance = await pub.getBalance({ address: sender });
const needed = expectedCost + expectedCost / 5n + (opened ? 0n : openFee);
if (balance < needed) stop(`${sender} holds ${formatEther(balance)} OKB; this publish needs about ${formatEther(needed)}`);

let nonce = await pub.getTransactionCount({ address: sender, blockTag: "pending" });
let gasUsed = 0n;
let spent = 0n;
let sent = 0;
const fees = { maxFeePerGas, maxPriorityFeePerGas: tip } as const;

// Asked for directly and often: a receipt is usually there by the time its turn comes, and waiting
// for a new block before each look would hold the whole run to one transaction a second.
async function receiptOf(hash: Hex, what: string) {
  for (let waited = 0; waited < 180_000; waited += 300) {
    const receipt = await pub.getTransactionReceipt({ hash }).catch(() => null);
    if (receipt !== null) return receipt;
    await new Promise((done) => setTimeout(done, 300));
  }
  stop(`${what}: no receipt for ${hash} after three minutes. Run again to go on from where the chain stands.`);
}

async function settle(hash: Hex, what: string) {
  const receipt = await receiptOf(hash, what);
  gasUsed += receipt.gasUsed;
  spent += receipt.gasUsed * receipt.effectiveGasPrice;
  if (receipt.status !== "success") stop(`${what} failed in transaction ${hash}. Run again to go on from where the chain stands.`);
  return receipt;
}

// A send the endpoint drops is tried again under the same nonce. If the endpoint then says it knows
// the transaction or the nonce is used, the first try did arrive after all, and since its hash was
// never returned the run stops: running again picks up from what the chain holds.
async function submit<T>(what: string, send: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      if (/already known|nonce too low|replacement transaction/i.test(text)) stop(`${what}: the endpoint lost track of a send. Run again to go on from where the chain stands.`);
      if (attempt === 5) stop(`${what}: ${text.split("\n")[0]}`);
      await new Promise((done) => setTimeout(done, 1_500 * attempt));
    }
  }
}

if (!opened) {
  const hash = await submit("opening the container", () => wallet.writeContract({ address: OPENER, abi: openerAbi, functionName: "open", args: [CIRCUITS, chip], value: openFee, gas: 600_000n, nonce: nonce++, ...fees }));
  await settle(hash, "opening the container");
  spent += openFee;
  console.log(`opened      ${formatEther(openFee)} OKB, transaction ${hash}`);
}
if (!(await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "canEdit", args: [container, sender] }))) {
  stop(`${sender} may not write to this container; the chip's holder is ${holder}`);
}

// Chunks of one file must land in order, and transactions of one sender do. So everything goes out
// under consecutive nonces, a few at a time, and the oldest is waited for before the next is sent.
const WINDOW = 12;
const waiting: { hash: Hex; what: string }[] = [];
const started = Date.now();
for (const piece of pieces) {
  while (waiting.length >= WINDOW) { const oldest = waiting.shift()!; await settle(oldest.hash, oldest.what); }
  const what = `${piece.file.path} chunk ${piece.index + 1} of ${piece.file.chunks}`;
  const data = toHex(piece.data);
  const gas = gasLimitFor(piece.data.length);
  const mine = nonce++;
  const hash = await submit(what, () =>
    piece.index === 0
      ? wallet.writeContract({ address: REGISTRY, abi: registryAbi, functionName: "putFile", args: [container, piece.file.path, piece.file.type, piece.file.sha, data], gas, nonce: mine, ...fees })
      : wallet.writeContract({ address: REGISTRY, abi: registryAbi, functionName: "appendChunk", args: [container, piece.file.path, BigInt(piece.index), data], gas, nonce: mine, ...fees }),
  );
  waiting.push({ hash, what });
  sent += 1;
  if (sent % 100 === 0) console.log(`sent        ${sent} of ${pieces.length}`);
}
for (const item of waiting) await settle(item.hash, item.what);
if (pieces.length > 0) console.log(`stored      ${pieces.length} transactions in ${Math.round((Date.now() - started) / 1000)} s`);

if (has("--prune")) {
  for (const path of remoteOnly) {
    const hash = await submit(`taking down ${path}`, () => wallet.writeContract({ address: REGISTRY, abi: registryAbi, functionName: "removeFile", args: [container, path], gas: 300_000n, nonce: nonce++, ...fees }));
    await settle(hash, `taking down ${path}`);
  }
  if (remoteOnly.length > 0) console.log(`taken down  ${remoteOnly.length} paths the folder no longer has`);
}

const fallbackNow = await pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "fallbackPath", args: [container] });
if (localPaths.has(fallback) && fallbackNow !== fallback) {
  const hash = await submit("setting the fallback", () => wallet.writeContract({ address: REGISTRY, abi: registryAbi, functionName: "setFallback", args: [container, fallback], gas: 300_000n, nonce: nonce++, ...fees }));
  await settle(hash, "setting the fallback");
  console.log(`fallback    ${fallback}`);
}

// Making a site public is paying its name's activation, which costs nothing on X Layer today. The
// price is a setting of TapeOut's, so a price that has appeared is shown and not paid unasked.
if (has("--public") && !live) {
  if (monthlyFee > 0n) stop(`making the site public now costs ${formatEther(monthlyFee)} OKB a month; it was free when this was written. Nothing was paid.`);
  const hash = await submit("making the site public", () => wallet.writeContract({ address: BINDING, abi: bindingAbi, functionName: "bind", args: [name, container, 120n], value: 0n, gas: 400_000n, nonce: nonce++, ...fees }));
  await settle(hash, "making the site public");
  console.log(`public      ${name} for 120 months, transaction ${hash}`);
}

// ---- reading it back

// The hash the store keeps is whatever the uploader wrote, so it proves nothing. The bytes do.
const after = await remoteFiles();
let wrong = 0;
for (const file of local) {
  const there = after.get(file.path);
  if (there === undefined || there.size !== file.bytes.length) { wrong += 1; console.log(`WRONG       ${file.path}: ${there === undefined ? "not on chain" : `${there.size} bytes on chain, ${file.bytes.length} here`}`); continue; }
  const offsets = Array.from({ length: Math.ceil(file.bytes.length / READ_PIECE) }, (_, i) => BigInt(i * READ_PIECE));
  const parts = await inBatches(offsets, 4, (batch) => Promise.all(batch.map((offset) => pub.readContract({ address: REGISTRY, abi: registryAbi, functionName: "readRange", args: [container, file.path, offset, BigInt(READ_PIECE)] }))));
  const hash = createHash("sha256");
  for (const part of parts) hash.update(Buffer.from(part.slice(2), "hex"));
  if (`0x${hash.digest("hex")}` !== file.sha) { wrong += 1; console.log(`WRONG       ${file.path}: the bytes on chain are not the bytes here`); }
}
const stray = [...after.keys()].filter((path) => !localPaths.has(path));

console.log(`read back   ${local.length - wrong} of ${local.length} files match byte for byte${stray.length > 0 ? `; ${stray.length} paths are on chain only (add --prune to take them down)` : ""}`);
console.log(`spent       ${formatEther(spent)} OKB (${gasUsed} gas)`);
process.exit(wrong === 0 ? 0 : 1);
