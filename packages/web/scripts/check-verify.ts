// npm run check:verify: what the verify page tells a stranger, held against X Layer itself.
//
// It reads the chips of the wallet that made the course's reference chips, has X Layer run every
// stored test of every one of them, and then makes sure a wrong chip, a wrong answer and a wallet
// with nothing are each reported as such. Reads only: it costs nothing and needs no key.
import { createPublicClient, getAddress, http } from "viem";
import { REFERENCE_MAKER } from "../src/lib/site.ts";
import { MAX_BEATS, chainNodes, clearedState, loadPortfolio, loadTests, pickRuns, recheck, runLive, type ChainNode, type ProvenChip } from "../src/lib/verify.ts";

let failed = 0;
function check(name: string, pass: boolean, detail = "") {
  if (!pass) failed += 1;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${detail === "" ? "" : `: ${detail}`}`);
}

// A public endpoint drops a request now and then. That is not a finding about a chip, so a call is
// tried again before the run gives up on the endpoint.
async function steady<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (attempt === 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1_500 * attempt));
    }
  }
}

const nodes = chainNodes();
const first = nodes[0]!;
console.log(`endpoints: ${nodes.map((n) => n.host).join(", ")}`);

const portfolio = await loadPortfolio(first, getAddress(REFERENCE_MAKER));
const ids = portfolio.chips.map((c) => c.circuitId);
check("the reference maker's chips are read", portfolio.chips.length >= 16, `${portfolio.chips.length} chips in ${Math.round(portfolio.ms)} ms`);
check("every chip inside one of them is the same wallet's own passed chip", portfolio.foreign.length === 0, `foreign: [${portfolio.foreign.join(", ")}]`);
check("the computer is built from the wallet's earlier chips", (portfolio.chips.find((c) => c.name === "Sillu-4 computer")?.inside.length ?? 0) >= 5);

for (const other of nodes.slice(1)) {
  const again = await steady(() => loadPortfolio(other, getAddress(REFERENCE_MAKER)));
  check(`${other.host} lists the same chips`, JSON.stringify(again.chips.map((c) => [c.circuitId, c.lessonId, c.gates, c.netlist])) === JSON.stringify(portfolio.chips.map((c) => [c.circuitId, c.lessonId, c.gates, c.netlist])));
}

// Every stored run of every chip, a call at a time.
let beats = 0;
let slowest = 0;
for (const chip of portfolio.chips) {
  const rows = await loadTests(first, chip.lessonId);
  const perCall = Math.max(1, Math.floor(MAX_BEATS / chip.beats));
  let right = 0;
  for (let from = 0; from < chip.runs; from += perCall) {
    const runs = Array.from({ length: Math.min(perCall, chip.runs - from) }, (_, i) => from + i);
    const result = await steady(() => recheck(first, chip, rows, runs, portfolio.sources));
    right += result.right;
    beats += result.beats;
    slowest = Math.max(slowest, result.ms);
  }
  check(`lesson ${chip.lessonId} ${chip.name}, chip ${chip.circuitId}: X Layer gives every stored answer`, right === chip.runs, `${right} of ${chip.runs} runs`);
}
console.log(`     ${beats} beats run on X Layer; the slowest call took ${Math.round(slowest)} ms`);

// The sample the page takes, on every endpoint.
for (const node of nodes) {
  for (const chip of portfolio.chips.filter((c) => c.runs * c.beats > MAX_BEATS)) {
    const sample = pickRuns(chip);
    const rows = await loadTests(first, chip.lessonId);
    const result = await steady(() => recheck(node, chip, rows, sample.runs, portfolio.sources));
    check(`${node.host}: a fresh sample of ${chip.name}`, sample.sampled && result.right === result.runs && result.beats <= MAX_BEATS, `${result.right} of ${result.runs} runs, ${result.beats} beats, ${Math.round(result.ms)} ms`);
  }
}

const byName = (name: string): ProvenChip => {
  const chip = portfolio.chips.find((c) => c.name === name);
  if (chip === undefined) throw new Error(`no chip named ${name}`);
  return chip;
};
const all = (chip: ProvenChip) => Array.from({ length: chip.runs }, (_, i) => i);

// A chip that does another job is caught: an OR gate asked the AND gate's tests.
const and = byName("AND gate");
const or = byName("OR gate");
const orAsAnd = await recheck(first, { ...and, circuitId: or.circuitId, netlist: or.netlist }, await loadTests(first, and.lessonId), all(and), portfolio.sources);
check("an OR gate fails the AND gate's tests", orAsAnd.right === 2 && orAsAnd.runs === 4, `${orAsAnd.right} of ${orAsAnd.runs} right`);

// One wrong stored answer is caught, and only that one.
const adder = byName("Full adder");
const doctored = Uint8Array.from(await loadTests(first, adder.lessonId));
doctored[doctored.length - 1] = doctored[doctored.length - 1]! ^ 1;
const oneOff = await recheck(first, adder, doctored, all(adder), portfolio.sources);
check("one changed answer makes exactly one run wrong", oneOff.right === adder.runs - 1, `${oneOff.right} of ${oneOff.runs} right`);

// The same for a chip with memory, where the change sits in the middle of a run.
const counter = byName("4-bit counter");
const counterRows = Uint8Array.from(await loadTests(first, counter.lessonId));
const rowBytes = ((counter.nIn + 7) >> 3) + ((counter.nOut + 7) >> 3);
counterRows[rowBytes * 7 + rowBytes - 1] = counterRows[rowBytes * 7 + rowBytes - 1]! ^ 1;
const midRun = await recheck(first, counter, counterRows, all(counter), portfolio.sources);
check("a changed answer in the middle of a run with memory is caught", midRun.right === 0 && midRun.runs === 1);

// Beats asked side by side must prove what beats asked one after another prove. Here the computer
// is walked through one stored run with the memory X Layer itself hands back each time.
const computer = byName("Sillu-4 computer");
const computerRows = await loadTests(first, computer.lessonId);
const inBytes = (computer.nIn + 7) >> 3;
const outBytes = (computer.nOut + 7) >> 3;
let state = clearedState(computer);
let walked = 0;
for (let beat = 0; beat < computer.beats; beat++) {
  const at = (5 * computer.beats + beat) * (inBytes + outBytes);
  const bit = (bytes: Uint8Array, i: number) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1;
  const inputs = Array.from({ length: computer.nIn }, (_, i) => bit(computerRows.subarray(at, at + inBytes), i));
  const want = Array.from({ length: computer.nOut }, (_, i) => bit(computerRows.subarray(at + inBytes, at + inBytes + outBytes), i));
  const answer = await runLive(first, computer, state, inputs);
  state = answer.state;
  if (answer.outputs.every((v, i) => v === want[i])) walked += 1;
}
const sideBySide = await recheck(first, computer, computerRows, [5], portfolio.sources);
check("the computer, walked beat by beat with X Layer's own memory, gives the stored answers", walked === computer.beats, `${walked} of ${computer.beats} beats`);
check("the same run asked side by side agrees", sideBySide.right === 1);

const xor = byName("XOR gate");
const lit = await runLive(first, xor, clearedState(xor), [1, 0]);
const dark = await runLive(first, xor, clearedState(xor), [1, 1]);
check("a live XOR gate answers 1 for (1, 0) and 0 for (1, 1)", lit.outputs[0] === 1 && dark.outputs[0] === 0, `${Math.round(lit.ms)} ms`);

const sample = pickRuns(byName("ALU"));
check("a sample is distinct, in range and as large as one call allows", sample.sampled && sample.runs.length === MAX_BEATS && new Set(sample.runs).size === MAX_BEATS && sample.runs.every((r) => r >= 0 && r < byName("ALU").runs));
check("a small lesson is checked in full", !pickRuns(xor).sampled && pickRuns(xor).runs.length === xor.runs);
check("the computer's sample is whole runs", pickRuns(computer).runs.length === MAX_BEATS / computer.beats);

// An endpoint that is down must never read as a chip that failed: the page would then call a good
// chip bad. Port 9 on this machine answers nobody.
const dead: ChainNode = { host: "127.0.0.1:9", client: createPublicClient({ transport: http("http://127.0.0.1:9", { timeout: 2_000, retryCount: 0 }) }) };
const silence = await recheck(dead, xor, await loadTests(first, xor.lessonId), all(xor), portfolio.sources).then(
  (result) => `answered ${result.right} of ${result.runs}`,
  () => "threw",
);
check("an endpoint that does not answer is an error, not a wrong chip", silence === "threw", silence);
const unread = await loadPortfolio(dead, getAddress(REFERENCE_MAKER)).then(
  (p) => `read ${p.chips.length} chips`,
  () => "threw",
);
check("and is an error, not an empty wallet", unread === "threw", unread);

const nobody = await loadPortfolio(first, "0x0DfB6b2f8De9F28d90798381C34076450cb09114");
check("a wallet that passed nothing has no chips", nobody.chips.length === 0);

console.log(failed === 0 ? `all verify checks pass (chips ${ids[0]} to ${ids[ids.length - 1]})` : `${failed} verify checks FAILED`);
process.exit(failed === 0 ? 0 : 1);
