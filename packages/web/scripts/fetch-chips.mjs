// Reads the 16 reference chips of the Sillu course from X Layer and saves them to src/data/chips.json.
// A chip's netlist never changes once it is taped out, so the saved copy stays true; the block it
// was read at is kept beside it. Run with: npm run chips
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, http, parseAbi } from "viem";

const RPC = process.env.XLAYER_RPC_URL ?? "https://xlayerrpc.okx.com";
const CIRCUITS = "0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4";
const LESSON_BOOK = "0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668";
const GRADER = "0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D";
// The wallet that taped out the reference chips, one for each of the first 16 lessons.
const REFERENCE_MAKER = "0x7ba9f0169b73fB1766e100E16e5Ed37a925f5f01";
const FIRST_LESSONS = 16;

const abi = parseAbi([
  "function netlist(uint256 circuitId) view returns (bytes)",
  "function circuitInfo(uint256 circuitId) view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)",
  "function nameOf(uint256 lessonId) view returns (string)",
  "function passOf(address learner, uint256 lessonId) view returns (uint256)",
]);

const client = createPublicClient({ transport: http(RPC, { timeout: 20_000, retryCount: 3, retryDelay: 800 }) });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const chainId = await client.getChainId();
if (chainId !== 196) throw new Error(`expected X Layer mainnet (196), got chain ${chainId}`);
const blockNumber = await client.getBlockNumber();
const at = { blockNumber };

const chips = [];
for (let lesson = 1; lesson <= FIRST_LESSONS; lesson++) {
  const name = await client.readContract({ address: LESSON_BOOK, abi, functionName: "nameOf", args: [BigInt(lesson)], ...at });
  const id = await client.readContract({ address: GRADER, abi, functionName: "passOf", args: [REFERENCE_MAKER, BigInt(lesson)], ...at });
  if (id === 0n) throw new Error(`no reference chip passed lesson ${lesson}`);
  const [nIn, nOut, nState, gateCount] = await client.readContract({ address: CIRCUITS, abi, functionName: "circuitInfo", args: [id], ...at });
  const netlist = await client.readContract({ address: CIRCUITS, abi, functionName: "netlist", args: [id], ...at });
  chips.push({ id: Number(id), lesson, name, nIn, nOut, nState, gateCount, netlist });
  await pause(150);
}

const out = {
  chainId,
  processor: CIRCUITS,
  readAtBlock: Number(blockNumber),
  chips,
};
const file = fileURLToPath(new URL("../src/data/chips.json", import.meta.url));
writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
console.log(`saved ${chips.length} chips read at block ${blockNumber} to ${file}`);
for (const c of chips) console.log(`  chip ${c.id}: lesson ${c.lesson}, ${c.name}, ${c.gateCount} gates, ${(c.netlist.length - 2) / 2} bytes`);
