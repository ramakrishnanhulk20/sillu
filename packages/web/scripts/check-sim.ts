// Checks the browser simulator against X Layer. For every lesson in the LessonBook it runs that
// lesson's reference chip through every stored row, from a cleared chip at the start of each run,
// and compares the answers with the ones the chain stores. It then asks the chain itself to step
// the Sillu-4 computer from random memory and compares. Run with: npm run check:sim
// Not covered: netlists that TapeOut would refuse, and chips that are not in src/data/chips.json.
import { createPublicClient, http, parseAbi, toHex, type Hex } from "viem";
import data from "../src/data/chips.json" with { type: "json" };
import { Simulator } from "../src/lib/sim.ts";

const RPC = process.env.XLAYER_RPC_URL ?? "https://xlayerrpc.okx.com";
const LESSON_BOOK = "0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668";
const CIRCUITS = data.processor as Hex;
const RANDOM_STEPS = 24;

const abi = parseAbi([
  "struct Lesson { uint32 nIn; uint32 nOut; bool stateful; uint32 runs; uint32 tests; uint32 fixedTests; uint32 beats; uint32 maxParts; uint32 maxGates; uint32 maxStateBits; uint32 maxReuses; uint32 maxNetlistBytes; uint32 gasPerBeat; bool retired; }",
  "function lessonCount() view returns (uint256)",
  "function lesson(uint256) view returns (Lesson)",
  "function nameOf(uint256) view returns (string)",
  "function rowsOf(uint256) view returns (bytes)",
  "function step(uint256 circuitId, bytes state, bytes inputs) view returns (bytes newState, bytes outputs)",
]);

const client = createPublicClient({ transport: http(RPC, { timeout: 30_000, retryCount: 3, retryDelay: 800 }) });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sim = new Simulator(data.chips);

const bytesOf = (hex: string) => Uint8Array.from(Buffer.from(hex.slice(2), "hex"));
const bit = (bytes: Uint8Array, i: number) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1;
function pack(bits: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array((bits.length + 7) >> 3);
  for (let i = 0; i < bits.length; i++) if (bits[i]) out[i >> 3] = out[i >> 3]! | (1 << (i & 7));
  return out;
}

// A lesson's reference chip is the one that passed a lesson of the same name among the first 16.
const chipFor = new Map(data.chips.map((c) => [c.name, c]));

let wrong = 0;
let rowsChecked = 0;
const count = Number(await client.readContract({ address: LESSON_BOOK, abi, functionName: "lessonCount" }));
for (let id = 1; id <= count; id++) {
  const name = await client.readContract({ address: LESSON_BOOK, abi, functionName: "nameOf", args: [BigInt(id)] });
  const spec = await client.readContract({ address: LESSON_BOOK, abi, functionName: "lesson", args: [BigInt(id)] });
  const rows = bytesOf(await client.readContract({ address: LESSON_BOOK, abi, functionName: "rowsOf", args: [BigInt(id)] }));
  const chip = chipFor.get(name);
  if (chip === undefined) throw new Error(`no reference chip named ${name}`);

  const inBytes = (spec.nIn + 7) >> 3;
  const outBytes = (spec.nOut + 7) >> 3;
  const rowBytes = inBytes + outBytes;
  if (rows.length !== rowBytes * spec.runs * spec.beats) throw new Error(`lesson ${id}: table is ${rows.length} bytes`);

  let bad = 0;
  for (let run = 0; run < spec.runs; run++) {
    let state = sim.cleared(chip.id);
    for (let beat = 0; beat < spec.beats; beat++) {
      const at = (run * spec.beats + beat) * rowBytes;
      const inputs = Array.from({ length: spec.nIn }, (_, i) => bit(rows.subarray(at, at + inBytes), i));
      const result = sim.step(chip.id, state, inputs);
      state = result.state;
      const expected = rows.subarray(at + inBytes, at + rowBytes);
      for (let i = 0; i < spec.nOut; i++) {
        if (result.outputs[i] !== bit(expected, i)) {
          bad += 1;
          break;
        }
      }
      rowsChecked += 1;
    }
  }
  wrong += bad;
  const rowCount = spec.runs * spec.beats;
  console.log(`lesson ${String(id).padStart(2)} ${name.padEnd(20)} chip ${String(chip.id).padStart(2)}: ${String(rowCount).padStart(4)} rows, ${bad} wrong${spec.retired ? " (retired)" : ""}`);
  await pause(120);
}

const computer = data.chips.reduce((a, b) => (b.lesson > a.lesson ? b : a));
const { nIn, nState } = sim.pins(computer.id);
let stepsWrong = 0;
let seed = 0x5111;
const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
for (let i = 0; i < RANDOM_STEPS; i++) {
  const state = Array.from({ length: nState }, () => next() >>> 31);
  const inputs = Array.from({ length: nIn }, () => next() >>> 31);
  const mine = sim.step(computer.id, state, inputs);
  const [newState, outputs] = await client.readContract({
    address: CIRCUITS,
    abi,
    functionName: "step",
    args: [BigInt(computer.id), toHex(pack(state)), toHex(pack(inputs))],
  });
  if (toHex(pack(mine.state)) !== newState || toHex(pack(mine.outputs)) !== outputs) stepsWrong += 1;
  await pause(120);
}
console.log(`chip ${computer.id} against the chain's own step, ${RANDOM_STEPS} random memories and instructions: ${stepsWrong} wrong`);

console.log(`${rowsChecked} rows in ${count} lessons: ${wrong} wrong`);
if (wrong + stepsWrong > 0) process.exit(1);
