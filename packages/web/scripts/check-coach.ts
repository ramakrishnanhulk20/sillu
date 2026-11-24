// Checks the guide's "show me the steps" walk (walkToward in src/lib/coach.ts) without the chain or
// a browser. A stand-in learner presses only what the walk points at, with the same rules the lesson
// screen applies to a press, and the chip it ends with must be the lesson's reference chip byte for
// byte. It starts from an empty board, from the board of a learner stuck on the AND gate (a lone
// NAND wired straight to the lamp), and from boards filled in at random, wrong wires and a half-made
// wire included. Run with: npm run check:coach
// Not covered: the screen itself (where a ring is drawn, what a press lands on) and the wording.
import data from "../src/data/chips.json" with { type: "json" };
import { canWalk, walkToward, type Armed } from "../src/lib/coach.ts";
import { compile, fromNetlist, type Design, type DesignNode, type Source } from "../src/lib/design.ts";
import type { Target } from "../src/lib/editor-layout.ts";
import { pinNames } from "../src/lib/lesson-text.ts";

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const blank = (nIn: number, nOut: number): Design => ({ nIn, nOut, nodes: [], outs: Array.from({ length: nOut }, () => null) });

interface Board {
  design: Design;
  armed: Armed;
  made: number;
}

function join(board: Board, source: Source, target: Target) {
  if ("out" in target) board.design.outs[target.out] = source;
  else board.design.nodes.find((n) => n.id === target.node)!.ins[target.port] = source;
  board.armed = null;
}

/** Follows the walk to its end, pressing as the lesson screen would take each press. Returns the presses made, or -1 if it never ends. */
function follow(board: Board, target: Design, names: { ins: string[]; outs: string[] }): number {
  for (let presses = 0; presses < 5_000; presses++) {
    const step = walkToward(board.design, board.armed, target, names.ins, names.outs);
    if (step === null) return presses;
    const spot = step.spots[0];
    if (spot === undefined) board.armed = null;
    else if (spot.kind === "add" || spot.kind === "add-latch") {
      board.made += 1;
      board.design.nodes.push(spot.kind === "add" ? { id: `p${board.made}`, kind: "nand", ins: [null, null] } : { id: `p${board.made}`, kind: "latch", ins: [null] });
    } else if (spot.kind === "reset") {
      board.design = blank(target.nIn, target.nOut);
      board.armed = null;
    } else if (spot.kind === "source") {
      if (board.armed?.end === "target") join(board, spot.source, board.armed.target);
      else board.armed = { end: "source", source: spot.source };
    } else if (spot.kind === "target") {
      if (board.armed?.end === "source") join(board, board.armed.source, spot.target);
      else board.armed = { end: "target", target: spot.target };
    } else return -1;
  }
  return -1;
}

// A small generator with a fixed seed, so a failure can be run again.
let seed = 0x51110;
const random = (below: number) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  // The low bits of this kind of generator repeat in short cycles (the lowest just alternates), so the
  // number is taken from the high ones.
  return Math.floor((seed / 4294967296) * below);
};

function messy(target: Design): Board {
  const count = random(target.nodes.length + 1);
  const nodes: DesignNode[] = target.nodes.slice(0, count).map((n, i) => (n.kind === "latch" ? { id: `p${i + 1}`, kind: "latch", ins: [null] } : { id: `p${i + 1}`, kind: "nand", ins: [null, null] }));
  const sources: Source[] = [...Array.from({ length: target.nIn }, (_, index) => ({ from: "input", index }) as Source), ...nodes.map((n) => ({ from: "node", id: n.id, port: 0 }) as Source)];
  const any = (): Source | null => (random(3) === 0 ? null : sources[random(sources.length)]!);
  for (const n of nodes) n.ins.forEach((_, p) => (n.ins[p] = any()));
  const design: Design = { nIn: target.nIn, nOut: target.nOut, nodes, outs: Array.from({ length: target.nOut }, any) };
  const targets: Target[] = [...nodes.flatMap((n) => n.ins.map((_, port) => ({ node: n.id, port }))), ...design.outs.map((_, out) => ({ out }))];
  const pick = random(3);
  const armed: Armed = pick === 0 ? null : pick === 1 ? { end: "source", source: sources[random(sources.length)]! } : { end: "target", target: targets[random(targets.length)]! };
  return { design, armed, made: count };
}

const walkable: number[] = [];
const notYet: number[] = [];
for (const chip of data.chips) {
  const target = fromNetlist(chip.netlist, chip.nIn, chip.nOut);
  if (!canWalk(target)) {
    notYet.push(chip.lesson);
    continue;
  }
  walkable.push(chip.lesson);
  const names = pinNames(chip.name, chip.nIn, chip.nOut);
  const reference = chip.netlist.toLowerCase();
  const built = (board: Board) => {
    const result = compile(board.design, data.processor);
    return result.ok && result.netlist === reference && board.armed === null;
  };

  const fresh: Board = { design: blank(chip.nIn, chip.nOut), armed: null, made: 0 };
  const presses = follow(fresh, target, names);
  const expected = target.nodes.length + 2 * (target.nodes.reduce((sum, n) => sum + n.ins.length, 0) + target.outs.length);
  check(presses === expected && built(fresh), `lesson ${chip.lesson} ${chip.name}: from an empty board, ${presses} presses end at the reference chip (${target.nodes.length} parts)`);

  let ended = 0;
  for (let i = 0; i < 300; i++) {
    const board = messy(target);
    if (follow(board, target, names) >= 0 && built(board)) ended += 1;
  }
  check(ended === 300, `lesson ${chip.lesson} ${chip.name}: from 300 boards filled in at random, ${ended} end at the reference chip`);
}

// The board a learner showed us: one NAND reading A and B, wired straight to the lamp.
{
  const chip = data.chips.find((c) => c.lesson === 2)!;
  const target = fromNetlist(chip.netlist, chip.nIn, chip.nOut);
  const gate: Source = { from: "node", id: "p1", port: 0 };
  const board: Board = { design: { nIn: 2, nOut: 1, nodes: [{ id: "p1", kind: "nand", ins: [{ from: "input", index: 0 }, { from: "input", index: 1 }] }], outs: [gate] }, armed: null, made: 1 };
  const first = walkToward(board.design, board.armed, target, ["A", "B"], ["out"]);
  const presses = follow(board, target, { ins: ["A", "B"], outs: ["out"] });
  const result = compile(board.design, data.processor);
  check(
    presses === 7 && result.ok && result.netlist === chip.netlist.toLowerCase(),
    `the stuck AND board: ${presses} presses turn the lone NAND into the reference AND gate; the walk opens at step ${first?.step} of ${first?.of} with "${first?.say.en}"`,
  );
}

// A board with a part the design has no use for is sent back to an empty one, then walked.
{
  const chip = data.chips.find((c) => c.lesson === 1)!;
  const target = fromNetlist(chip.netlist, chip.nIn, chip.nOut);
  const board: Board = { design: { nIn: 1, nOut: 1, nodes: [{ id: "p1", kind: "nand", ins: [null, null] }, { id: "p2", kind: "nand", ins: [null, null] }], outs: [null] }, armed: null, made: 2 };
  const first = walkToward(board.design, board.armed, target, ["A"], ["out"]);
  const presses = follow(board, target, { ins: ["A"], outs: ["out"] });
  const result = compile(board.design, data.processor);
  check(first?.spots[0]?.kind === "reset" && presses > 0 && result.ok && result.netlist === chip.netlist.toLowerCase(), "a board with one part too many is asked to start over, then walked to the reference chip");
}

console.log(`lessons the steps can be shown for today: ${walkable.join(", ")}`);
console.log(`not yet, because their designs reuse earlier chips or constants the editor cannot place: ${notYet.join(", ") || "none"}`);
console.log(failed === 0 ? "all guide checks pass" : `${failed} guide check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
