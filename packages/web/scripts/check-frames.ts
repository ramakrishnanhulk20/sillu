// Checks what the lessons say against what the chips do, without the chain or a browser. Every
// figure is run through the simulator and held to its claim: a figure said to be the lesson's chip
// must answer as the reference chip does on every setting, one said to be its opposite must
// disagree on every setting. A "find the one setting" task must have exactly one, and must not start
// on it. A question must have exactly one right answer. A board that starts partly built must still
// be walked to the reference chip by the guide's steps.
// Run with: npm run check:frames
// Not covered: whether the words teach, and how the frames look on a screen.
import data from "../src/data/chips.json" with { type: "json" };
import { walkToward, type Armed } from "../src/lib/coach.ts";
import { compile, fromNetlist, type Design } from "../src/lib/design.ts";
import { resolveFigure } from "../src/lib/figure.ts";
import { framesFor, type Frame } from "../src/lib/lesson-frames.ts";
import { LESSON_TEXT, pinNames, type Words } from "../src/lib/lesson-text.ts";
import { Simulator } from "../src/lib/sim.ts";

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};

const sim = new Simulator(data.chips);
const settings = (nIn: number) => Array.from({ length: 1 << nIn }, (_, v) => Array.from({ length: nIn }, (_, i) => (v >> i) & 1));
// The long dash the house style bans, named by its number so this file does not hold one.
const LONG_DASH = String.fromCharCode(8212);
const said = (w: Words) => w.en.trim() !== "" && w.zh.trim() !== "" && !(w.en + w.zh).includes(LONG_DASH);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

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
  const reference = (inputs: number[]) => [...sim.step(chip.id, sim.cleared(chip.id), inputs).outputs];
  frameCount += frames.length;
  if (frames.length > 2) authored += 1;

  check(frames.at(-1)?.kind === "build" && frames.filter((f) => f.kind === "build").length === 1, `${where}: ${frames.length} frame(s), ending on the board`);

  frames.forEach((frame: Frame, at) => {
    const tag = `${where}, frame ${at + 1} (${frame.kind})`;
    const words: Words[] = [frame.title, frame.say];
    if (frame.kind === "toy") words.push(frame.task, frame.found);
    if (frame.kind === "ask") words.push(frame.question, frame.found, ...frame.choices.flatMap((c) => [c.label, c.reply]));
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
    const all = settings(figure.nIn);
    const out = (inputs: number[]) => figure.run(inputs).outputs;

    const claim = frame.figure.kind === "chip" ? "same-as-lesson" : frame.figure.claim;
    if (claim === "same-as-lesson") check(all.every((s) => same(out(s), reference(s))), `${tag}: the figure answers as the lesson's chip does on all ${all.length} settings`);
    if (claim === "opposite-of-lesson") check(all.every((s) => out(s).every((v, i) => v !== reference(s)[i])), `${tag}: the figure answers the opposite of the lesson's chip on all ${all.length} settings`);
    if (claim === "nand") check(all.every((s) => out(s)[0] === (s[0] === 1 && s[1] === 1 ? 0 : 1)), `${tag}: the figure is a NAND: off only when both inputs are on`);
    if (claim === "not") check(all.every((s) => out(s)[0] === 1 - s[0]!), `${tag}: the figure turns its input over`);
    if (claim === undefined) check(false, `${tag}: the figure makes no claim that can be checked`);

    if (frame.kind === "toy" && frame.goal.kind === "outs") {
      const goal = frame.goal.outs;
      const hits = all.filter((s) => same(out(s), goal));
      check(hits.length === 1 && !same(out(figure.start), goal), `${tag}: exactly one setting reaches the goal (${hits.map((s) => s.join("")).join(" ")}), and the figure does not start on it`);
    }
    if (frame.kind === "toy" && frame.goal.kind === "flips") check(frame.goal.count >= 2 && frame.goal.count <= 2 * all.length, `${tag}: asks for ${frame.goal.count} presses`);
    if (frame.kind === "ask") {
      check(frame.choices.filter((c) => c.right).length === 1 && frame.choices.length >= 3, `${tag}: one right answer among ${frame.choices.length}`);
      if (frame.predict === true) check(out(figure.start)[0] === 1 && out(figure.start.map((v) => 1 - v))[0] === 0, `${tag}: the prediction is true: the lamp is on at the start and off once the switch is pressed`);
    }
  });
}

console.log(`${frameCount} frames in ${data.chips.length} lessons; ${authored} lessons written out by hand`);
console.log(failed === 0 ? "all lesson checks pass" : `${failed} lesson check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
