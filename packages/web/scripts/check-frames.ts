// Checks what the lessons say against what the chips do, without the chain or a browser. Every
// figure is run through the simulator and held to its claim: one said to be the lesson's chip must
// answer as the reference chip does (on every setting, or beat for beat over a long random run when
// it has memory), and one said to be its opposite must disagree on every setting. A "find the one
// setting" task must have exactly one and must not start on it. A task that names a setting must
// read what the text says it reads. Every fact a frame's words rest on is run. A question must have
// exactly one right answer. A board that starts partly built must still be walked to the reference
// chip by the guide's steps.
// Run with: npm run check:frames
// Not covered: whether the words teach, and how the frames look on a screen.
import data from "../src/data/chips.json" with { type: "json" };
import { walkToward, type Armed } from "../src/lib/coach.ts";
import { compile, fromNetlist, type Design } from "../src/lib/design.ts";
import { resolveFigure, type Figure } from "../src/lib/figure.ts";
import { framesFor, type Fact, type Frame } from "../src/lib/lesson-frames.ts";
import { LESSON_TEXT, pinNames, type Words } from "../src/lib/lesson-text.ts";
import { Simulator } from "../src/lib/sim.ts";

let failed = 0;
let checks = 0;
const check = (ok: boolean, what: string) => {
  checks += 1;
  if (!ok) failed += 1;
  if (!ok || process.argv.includes("--all")) console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

const sim = new Simulator(data.chips);
const settings = (nIn: number) => Array.from({ length: 1 << nIn }, (_, v) => Array.from({ length: nIn }, (_, i) => (v >> i) & 1));
// The long dash the house style bans, named by its number so this file does not hold one.
const LONG_DASH = String.fromCharCode(8212);
const said = (w: Words) => w.en.trim() !== "" && w.zh.trim() !== "" && !(w.en + w.zh).includes(LONG_DASH);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let seed = 0xf4a3e;
const random = (below: number) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  // The low bits of this kind of generator repeat in short cycles (the lowest just alternates), so the
  // number is taken from the high ones.
  return Math.floor((seed / 4294967296) * below);
};

/** What a figure's lamps read after these beats from a cleared memory. */
function after(figure: Figure, beats: number[][]): number[] {
  let state = figure.cleared();
  let outputs: number[] = [];
  for (const inputs of beats) ({ outputs, state } = figure.step(state, inputs));
  return outputs;
}
const holds = (figure: Figure, fact: Fact) => same(fact.beats !== undefined ? after(figure, fact.beats) : figure.run(fact.set ?? figure.start).outputs, fact.reads);

/** Presses what the guide's steps point at until they end, as scripts/check-coach.ts does. */
function walked(start: Design, target: Design, names: { ins: string[]; outs: string[] }): Design | null {
  const design: Design = JSON.parse(JSON.stringify(start));
  let armed: Armed = null;
  let made = 0;
  for (let presses = 0; presses < 2_000; presses++) {
    const step = walkToward(design, armed, target, names.ins, names.outs);
    if (step === null) return design;
    const spot = step.spots[0];
    if (spot === undefined) armed = null;
    else if (spot.kind === "add") design.nodes.push({ id: `w${++made}`, kind: "nand", ins: [null, null] });
    else if (spot.kind === "add-latch") design.nodes.push({ id: `w${++made}`, kind: "latch", ins: [null] });
    else if (spot.kind === "source") armed = { end: "source", source: spot.source };
    else if (spot.kind === "target" && armed?.end === "source") {
      if ("out" in spot.target) design.outs[spot.target.out] = armed.source;
      else design.nodes.find((n) => n.id === (spot.target as { node: string }).node)!.ins[(spot.target as { port: number }).port] = armed.source;
      armed = null;
    } else return null;
  }
  return null;
}

let authored = 0;
let frameCount = 0;
for (const chip of data.chips) {
  const text = LESSON_TEXT[chip.name];
  const frames = framesFor({ name: chip.name, stateful: chip.nState > 0 }, text?.goal);
  const where = `lesson ${chip.lesson} ${chip.name}`;
  frameCount += frames.length;
  if (frames.length > 2) authored += 1;

  check(frames.at(-1)?.kind === "build" && frames.filter((f) => f.kind === "build").length === 1, `${where}: ${frames.length} frame(s), ending on the board`);

  frames.forEach((frame: Frame, at) => {
    const tag = `${where}, frame ${at + 1} (${frame.kind})`;
    const words: Words[] = [frame.title, frame.say];
    if (frame.kind === "toy") words.push(frame.task, frame.found);
    if (frame.kind === "ask") words.push(frame.question, frame.found, ...frame.choices.flatMap((c) => [c.label, c.reply]));
    if (frame.kind === "build" && frame.first !== undefined) words.push(frame.first.say, frame.first.why);
    check(words.every(said), `${tag}: every line is written in both languages`);

    if (frame.kind === "build") {
      if (frame.start === undefined) return;
      const target = fromNetlist(chip.netlist, chip.nIn, chip.nOut);
      const begun = compile(frame.start, data.processor);
      const ended = walked(frame.start, target, pinNames(chip.name, chip.nIn, chip.nOut));
      const result = ended === null ? null : compile(ended, data.processor);
      check(!begun.ok && result !== null && result.ok && result.netlist === chip.netlist.toLowerCase(), `${tag}: the board starts unfinished, and the guide's steps take it to the reference chip`);
      return;
    }

    const figure = resolveFigure(frame.figure, chip.lesson);
    check(figure.nIn === chip.nIn && figure.nOut === chip.nOut ? true : frame.figure.kind === "circuit", `${tag}: a closed box has the lesson's own pins`);
    check(figure.start.length === figure.nIn && figure.ins.length === figure.nIn && figure.outs.length === figure.nOut, `${tag}: every switch and lamp has a name and a starting place`);

    const claim = frame.figure.kind === "chip" ? "same-as-lesson" : frame.figure.claim;
    const all = figure.stateful || figure.nIn > 12 ? [] : settings(figure.nIn);
    const reference = (inputs: number[]) => [...sim.step(chip.id, sim.cleared(chip.id), inputs).outputs];
    const answers = (inputs: number[]) => figure.run(inputs).outputs;

    if (claim === "same-as-lesson" && figure.stateful) {
      let state = figure.cleared();
      let refState = sim.cleared(chip.id);
      let agreed = 0;
      const beats = 400;
      for (let i = 0; i < beats; i++) {
        const inputs = Array.from({ length: figure.nIn }, () => random(2));
        const mine = figure.step(state, inputs);
        const theirs = sim.step(chip.id, refState, inputs);
        state = mine.state;
        refState = theirs.state;
        if (same(mine.outputs, [...theirs.outputs])) agreed += 1;
      }
      check(agreed === beats, `${tag}: the figure answers as the lesson's chip does, beat for beat, over ${beats} random beats`);
    } else if (claim === "same-as-lesson") {
      check(all.length > 0 && all.every((s) => same(answers(s), reference(s))), `${tag}: the figure answers as the lesson's chip does on all ${all.length} settings`);
    } else if (claim === "opposite-of-lesson") {
      check(all.length > 0 && all.every((s) => answers(s).every((v, i) => v !== reference(s)[i])), `${tag}: the figure answers the opposite of the lesson's chip on all ${all.length} settings`);
    } else if (claim === "nand") {
      check(all.length === 4 && all.every((s) => answers(s)[0] === (s[0] === 1 && s[1] === 1 ? 0 : 1)), `${tag}: the figure is a NAND: off only when both inputs are on`);
    } else if (claim === "not") {
      check(all.length === 2 && all.every((s) => answers(s)[0] === 1 - s[0]!), `${tag}: the figure turns its input over`);
    }

    for (const fact of [...(frame.facts ?? [])]) {
      check(holds(figure, fact), `${tag}: ${fact.beats !== undefined ? `after ${fact.beats.length} beat(s)` : `with the switches at ${(fact.set ?? figure.start).join("")}`} the lamps read ${fact.reads.join("")}, as the text says`);
    }

    if (frame.kind === "toy") {
      const goal = frame.goal;
      if (goal.kind === "outs" && figure.stateful) {
        // The task's own way there: Beat, pressed with the switches as the frame sets them.
        let reachedAt = 0;
        for (let n = 1; n <= 16 && reachedAt === 0; n++) if (same(after(figure, Array.from({ length: n }, () => figure.start)), goal.outs)) reachedAt = n;
        check(reachedAt > 0, `${tag}: pressing Beat with the switches as they start reaches the goal, after ${reachedAt} beat(s)`);
      } else if (goal.kind === "outs") {
        const hits = all.filter((s) => same(answers(s), goal.outs));
        check(hits.length === 1 && !same(answers(figure.start), goal.outs), `${tag}: exactly one setting reaches the goal (${hits.map((s) => s.join("")).join(" ")}), and the figure does not start on it`);
      } else if (goal.kind === "inputs") {
        const flips = goal.inputs.filter((v, i) => v !== figure.start[i]).length;
        check(!figure.stateful && flips >= 1 && same(answers(goal.inputs), goal.reads), `${tag}: the setting asked for is ${flips} press(es) away and the lamps then read ${goal.reads.join("")}`);
      } else {
        check(goal.count >= 2 && goal.count <= 8, `${tag}: asks for ${goal.count} presses`);
      }
    }
    if (frame.kind === "ask") check(frame.choices.filter((c) => c.right).length === 1 && frame.choices.length >= 3, `${tag}: one right answer among ${frame.choices.length}`);
  });
}

console.log(`${frameCount} frames in ${data.chips.length} lessons; ${authored} lessons written out by hand; ${checks} checks`);
console.log(failed === 0 ? "all lesson checks pass" : `${failed} lesson check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
