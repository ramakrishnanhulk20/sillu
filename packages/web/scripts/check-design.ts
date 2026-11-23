// Checks the design compiler without the chain. Every reference chip is read into a design and
// compiled again: the bytes must come back identical. Then designs that need the compiler's help are
// compiled and run: an output taken straight from an input, one signal driving two outputs, a gate
// that both feeds another gate and is an output, and the mistakes it must refuse.
// Run with: npm run check:design
// Not covered: the editor's own handling of clicks, and the limits a lesson sets.
import data from "../src/data/chips.json" with { type: "json" };
import { compile, fromNetlist, type Design, type Source } from "../src/lib/design.ts";
import { Simulator } from "../src/lib/sim.ts";

const PROCESSOR = data.processor;
let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

let same = 0;
for (const chip of data.chips) {
  const result = compile(fromNetlist(chip.netlist, chip.nIn, chip.nOut), PROCESSOR);
  if (result.ok && result.netlist === chip.netlist.toLowerCase() && result.added === 0) same += 1;
  else check(false, `chip ${chip.id} ${chip.name} does not come back as it went in`);
}
check(same === data.chips.length, `${same} of ${data.chips.length} reference chips compile back to their own bytes, with no gate added`);

const input = (index: number): Source => ({ from: "input", index });
const node = (id: string, port = 0): Source => ({ from: "node", id, port });

function run(design: Design, inputs: number[]): number[] {
  const c = compile(design, PROCESSOR);
  if (!c.ok) throw new Error("did not compile");
  const sim = new Simulator([...data.chips, { id: 0, nIn: design.nIn, nOut: design.nOut, netlist: c.netlist }]);
  return [...sim.step(0, sim.cleared(0), inputs).outputs];
}

const notGate: Design = { nIn: 1, nOut: 1, nodes: [{ id: "g", kind: "nand", ins: [input(0), input(0)] }], outs: [node("g")] };
const notCompiled = compile(notGate, PROCESSOR);
check(notCompiled.ok && notCompiled.netlist === data.chips[0]!.netlist, "a NOT gate drawn by hand is byte for byte the reference chip of lesson 1");

const wire: Design = { nIn: 1, nOut: 1, nodes: [], outs: [input(0)] };
const wireCompiled = compile(wire, PROCESSOR);
check(wireCompiled.ok && wireCompiled.added === 2 && run(wire, [1])[0] === 1 && run(wire, [0])[0] === 0, "an output taken straight from an input gets two gates and still follows the input");

const twice: Design = { nIn: 2, nOut: 2, nodes: [{ id: "g", kind: "nand", ins: [input(0), input(1)] }], outs: [node("g"), node("g")] };
const twiceCompiled = compile(twice, PROCESSOR);
check(twiceCompiled.ok && twiceCompiled.added === 4 && run(twice, [1, 1]).join("") === "00" && run(twice, [1, 0]).join("") === "11", "one gate driving two outputs gets a copy for each");

const shared: Design = {
  nIn: 2,
  nOut: 2,
  nodes: [
    { id: "a", kind: "nand", ins: [input(0), input(1)] },
    { id: "b", kind: "nand", ins: [node("a"), node("a")] },
  ],
  outs: [node("a"), node("b")],
};
const sharedCompiled = compile(shared, PROCESSOR);
check(sharedCompiled.ok && sharedCompiled.added === 2 && run(shared, [1, 1]).join("") === "01" && run(shared, [0, 1]).join("") === "10", "a gate that feeds another gate and is also an output gets one copy");

const swapped: Design = {
  nIn: 2,
  nOut: 2,
  nodes: [
    { id: "x", kind: "nand", ins: [input(0), input(0)] },
    { id: "y", kind: "nand", ins: [input(1), input(1)] },
  ],
  outs: [node("y"), node("x")],
};
const swappedCompiled = compile(swapped, PROCESSOR);
check(swappedCompiled.ok && swappedCompiled.added === 0 && run(swapped, [1, 0]).join("") === "10", "outputs in the other order than the gates were drawn need no extra gate");

const memory: Design = {
  nIn: 2,
  nOut: 1,
  nodes: [
    { id: "q", kind: "latch", ins: [node("next")] },
    { id: "keep", kind: "nand", ins: [node("q"), node("notLoad")] },
    { id: "notLoad", kind: "nand", ins: [input(1), input(1)] },
    { id: "take", kind: "nand", ins: [input(0), input(1)] },
    { id: "next", kind: "nand", ins: [node("keep"), node("take")] },
  ],
  outs: [node("q")],
};
const memoryCompiled = compile(memory, PROCESSOR);
if (memoryCompiled.ok) {
  const sim = new Simulator([{ id: 0, nIn: 2, nOut: 1, netlist: memoryCompiled.netlist }]);
  let state = sim.cleared(0);
  const seen: number[] = [];
  for (const inputs of [[1, 1], [0, 0], [0, 0], [0, 1], [1, 0]]) {
    const r = sim.step(0, state, inputs);
    state = r.state;
    seen.push(r.outputs[0]!);
  }
  check(seen.join("") === "01110" && memoryCompiled.added === 2, "a memory bit drawn with its loop through a LATCH loads, holds and clears, with one copy to bring the bit to the output");
} else {
  check(false, "a memory bit drawn with its loop through a LATCH compiles");
}

const loop: Design = {
  nIn: 1,
  nOut: 1,
  nodes: [
    { id: "a", kind: "nand", ins: [input(0), node("b")] },
    { id: "b", kind: "nand", ins: [node("a"), node("a")] },
  ],
  outs: [node("b")],
};
const loopResult = compile(loop, PROCESSOR);
check(!loopResult.ok && loopResult.problems[0]!.kind === "loop", "a loop with no memory in it is refused");

const open: Design = { nIn: 1, nOut: 1, nodes: [{ id: "g", kind: "nand", ins: [input(0), null] }], outs: [null] };
const openResult = compile(open, PROCESSOR);
check(!openResult.ok && openResult.problems.length === 2, "an unconnected input and an unconnected output are both reported");

console.log(failed === 0 ? "all design checks pass" : `${failed} design checks failed`);
if (failed > 0) process.exit(1);
