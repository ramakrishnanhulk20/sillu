// Checks the guide's "show me the steps" walk (walkToward in src/lib/coach.ts) without the chain or
// a browser. A stand-in learner presses only what the walk points at, with the same rules the lesson
// screen applies to a press, and the chip it ends with must be the lesson's reference chip byte for
// byte. The walk aims, as the page does, at the reference design without the gates that only carry a
// signal to an output; the compiler puts those back. It starts from an empty board, from the board
// of a learner stuck on the AND gate (a lone NAND wired straight to the lamp), and from boards filled
// in at random, wrong wires and a half-made wire included. Lessons built from earlier chips are
// walked with the reference chips standing in for the learner's own.
// Run with: npm run check:coach
// Not covered: the screen itself (where a ring is drawn, what a press lands on) and the wording.
import data from "../src/data/chips.json" with { type: "json" };
import { canWalk, walkToward, type Armed, type BlockNames } from "../src/lib/coach.ts";
import { compile, fromNetlist, withoutBuffers, type Design, type DesignNode, type Source } from "../src/lib/design.ts";
import type { Target } from "../src/lib/editor-layout.ts";
import { pinNames } from "../src/lib/lesson-text.ts";

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

const blank = (nIn: number, nOut: number): Design => ({ nIn, nOut, nodes: [], outs: Array.from({ length: nOut }, () => null) });
const chipById = (id: number) => data.chips.find((c) => c.id === id)!;
const blocks: BlockNames = (chipId) => {
  const chip = data.chips.find((c) => c.id === chipId);
  return chip === undefined ? undefined : { name: chip.name, ...pinNames(chip.name, chip.nIn, chip.nOut) };
};
/** A part as the lesson screen adds it: every input open. */
const fresh = (like: DesignNode, id: string): DesignNode =>
  like.kind === "nand" ? { id, kind: "nand", ins: [null, null] } : like.kind === "latch" ? { id, kind: "latch", ins: [null] } : { id, kind: "ref", chipId: like.chipId, nOut: like.nOut, ins: like.ins.map(() => null) };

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
  for (let presses = 0; presses < 20_000; presses++) {
    const step = walkToward(board.design, board.armed, target, names.ins, names.outs, blocks);
    if (step === null) return presses;
    const spot = step.spots[0];
    if (spot === undefined) board.armed = null;
    else if (spot.kind === "add" || spot.kind === "add-latch" || spot.kind === "add-block") {
      board.made += 1;
      const id = `p${board.made}`;
      if (spot.kind === "add") board.design.nodes.push({ id, kind: "nand", ins: [null, null] });
      else if (spot.kind === "add-latch") board.design.nodes.push({ id, kind: "latch", ins: [null] });
      else {
        const chip = chipById(spot.chipId);
        board.design.nodes.push({ id, kind: "ref", chipId: chip.id, nOut: chip.nOut, ins: Array.from({ length: chip.nIn }, () => null) });
      }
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
  const nodes: DesignNode[] = target.nodes.slice(0, count).map((n, i) => fresh(n, `p${i + 1}`));
  const sources: Source[] = [
    ...Array.from({ length: target.nIn }, (_, index) => ({ from: "input", index }) as Source),
    ...nodes.flatMap((n) => Array.from({ length: n.kind === "ref" ? n.nOut : 1 }, (_, port) => ({ from: "node", id: n.id, port }) as Source)),
  ];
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
  const read = fromNetlist(chip.netlist, chip.nIn, chip.nOut);
  const target = withoutBuffers(read);
  // The board offers a fixed 0 and a fixed 1 in the lessons whose chip is built with one.
  const fixedSource = (s: Source | null) => s !== null && (s.from === "low" || s.from === "high");
  const constants = read.nodes.some((n) => n.ins.some(fixedSource)) || read.outs.some(fixedSource);
  if (!canWalk(target, blocks, constants)) {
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

  const fromEmpty: Board = { design: blank(chip.nIn, chip.nOut), armed: null, made: 0 };
  const presses = follow(fromEmpty, target, names);
  const expected = target.nodes.length + 2 * (target.nodes.reduce((sum, n) => sum + n.ins.length, 0) + target.outs.length);
  const reused = target.nodes.filter((n) => n.kind === "ref").length;
  check(
    presses === expected && built(fromEmpty),
    `lesson ${chip.lesson} ${chip.name}: from an empty board, ${presses} presses end at the reference chip (${target.nodes.length} parts placed${reused > 0 ? `, ${reused} of them blocks` : ""}${read.nodes.length > target.nodes.length ? `; ${read.nodes.length - target.nodes.length} more put in by the compiler` : ""})`,
  );

  const boards = target.nodes.length > 30 ? 60 : 300;
  let ended = 0;
  for (let i = 0; i < boards; i++) {
    const board = messy(target);
    if (follow(board, target, names) >= 0 && built(board)) ended += 1;
  }
  check(ended === boards, `lesson ${chip.lesson} ${chip.name}: from ${boards} boards filled in at random, ${ended} end at the reference chip`);
}

// The board a learner showed us: one NAND reading A and B, wired straight to the lamp.
{
  const chip = data.chips.find((c) => c.lesson === 2)!;
  const target = withoutBuffers(fromNetlist(chip.netlist, chip.nIn, chip.nOut));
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
  const target = withoutBuffers(fromNetlist(chip.netlist, chip.nIn, chip.nOut));
  const board: Board = { design: { nIn: 1, nOut: 1, nodes: [{ id: "p1", kind: "nand", ins: [null, null] }, { id: "p2", kind: "nand", ins: [null, null] }], outs: [null] }, armed: null, made: 2 };
  const first = walkToward(board.design, board.armed, target, ["A"], ["out"]);
  const presses = follow(board, target, { ins: ["A"], outs: ["out"] });
  const result = compile(board.design, data.processor);
  check(first?.spots[0]?.kind === "reset" && presses > 0 && result.ok && result.netlist === chip.netlist.toLowerCase(), "a board with one part too many is asked to start over, then walked to the reference chip");
}

// A block of the wrong chip is a part the design has no use for, too.
{
  const chip = data.chips.find((c) => c.lesson === 8)!;
  const target = withoutBuffers(fromNetlist(chip.netlist, chip.nIn, chip.nOut));
  const wrong = data.chips.find((c) => c.lesson === 6)!;
  const board: Board = { design: { nIn: chip.nIn, nOut: chip.nOut, nodes: [{ id: "p1", kind: "ref", chipId: wrong.id, nOut: wrong.nOut, ins: [null, null] }], outs: Array.from({ length: chip.nOut }, () => null) }, armed: null, made: 1 };
  const first = walkToward(board.design, board.armed, target, [], [], blocks);
  const second = walkToward(blank(chip.nIn, chip.nOut), null, target, [], [], blocks);
  check(first?.spots[0]?.kind === "reset" && second?.spots[0]?.kind === "add-block" && /Full adder/.test(second.say.en), `a half adder where the 4-bit adder wants a full adder is refused; from an empty board the walk opens with "${second?.say.en}"`);
}

console.log(`lessons the steps can be shown for: ${walkable.join(", ")}`);
if (notYet.length > 0) console.log(`not for: ${notYet.join(", ")}`);
check(notYet.length === 0, "every lesson of the course can be walked");
console.log(failed === 0 ? "all guide checks pass" : `${failed} guide check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
