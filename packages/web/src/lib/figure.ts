import data from "../data/chips.json" with { type: "json" };
import { compile, type Design } from "./design.ts";
import type { FigureSpec } from "./lesson-frames.ts";
import { pinNames } from "./lesson-text.ts";
import { parseNetlist } from "./netlist.ts";
import { layoutSchematic, type Schematic } from "./schematic.ts";
import { Simulator } from "./sim.ts";

/** What a figure answered on one beat, with every signal inside it, and the memory it is left holding. */
export interface Beat {
  outputs: number[];
  signals: ArrayLike<number>;
  state: Uint8Array;
}

/** A figure made ready to draw and to run: its netlist goes through the same simulator as a lesson's tests. */
export interface Figure {
  nIn: number;
  nOut: number;
  ins: string[];
  outs: string[];
  start: number[];
  layout: Schematic;
  /** True when the figure has memory, so it answers beat by beat and not at once. */
  stateful: boolean;
  cleared: () => Uint8Array;
  step: (state: ArrayLike<number>, inputs: number[]) => Beat;
  /** One beat from a cleared figure: all there is to a figure without memory. */
  run: (inputs: number[]) => Beat;
  /**
   * What to draw between beats for a figure with memory: the switches as they stand now, and
   * everything downstream as the last beat left it (all dark before the first beat).
   */
  between: (inputs: number[], last: Beat | null) => ArrayLike<number>;
}

const SELF = 0;
const nameOf = (id: number) => data.chips.find((c) => c.id === id)?.name ?? `chip ${id}`;

/** The lesson's reference chip, by the lesson's place in the course. */
export const referenceChip = (place: number) => data.chips.find((c) => c.lesson === place);

/**
 * Turns a figure's description into something that can be drawn and run. A closed box is one reused
 * chip and nothing else: the lesson's own reference chip, behind its pins.
 * @throws when the figure does not compile, or a closed box is asked for in a lesson with no reference chip.
 */
export function resolveFigure(spec: FigureSpec, place: number): Figure {
  let design: Design;
  let ins: string[];
  let outs: string[];
  if (spec.kind === "circuit") {
    ({ design, ins, outs } = spec);
  } else {
    const chip = referenceChip(place);
    if (chip === undefined) throw new Error(`lesson ${place} has no reference chip to put in a box`);
    design = {
      nIn: chip.nIn,
      nOut: chip.nOut,
      nodes: [{ id: "box", kind: "ref", chipId: chip.id, nOut: chip.nOut, ins: Array.from({ length: chip.nIn }, (_, index) => ({ from: "input", index })) }],
      outs: Array.from({ length: chip.nOut }, (_, port) => ({ from: "node", id: "box", port })),
    };
    ({ ins, outs } = pinNames(chip.name, chip.nIn, chip.nOut));
  }
  const compiled = compile(design, data.processor);
  if (!compiled.ok) throw new Error("a lesson figure does not compile");
  const { records, signalCount } = parseNetlist(compiled.netlist, design.nIn);
  const sim = new Simulator([...data.chips, { id: SELF, nIn: design.nIn, nOut: design.nOut, netlist: compiled.netlist }]);

  // TapeOut wants a chip's outputs to be its last signals, so the compiler may have added pairs of
  // gates that only carry a signal to the end. They are real parts of the chip that runs, and noise
  // in a drawing meant to teach: each lamp is drawn on the signal its pair copies.
  const shown = [...records];
  const lamps = Array.from({ length: design.nOut }, (_, k) => signalCount - design.nOut + k);
  for (let pairs = compiled.added / 2, k = 0; pairs > 0 && k < design.nOut; k++) {
    const last = shown.find((r) => r.kind === "nand" && r.out === lamps[k]);
    if (last === undefined || last.kind !== "nand" || last.a !== last.b) continue;
    const first = shown.find((r) => r.kind === "nand" && r.out === last.a);
    if (first === undefined || first.kind !== "nand" || first.a !== first.b) continue;
    shown.splice(shown.indexOf(last), 1);
    shown.splice(shown.indexOf(first), 1);
    lamps[k] = first.a;
    pairs -= 1;
  }
  const layout = layoutSchematic(shown, design.nIn, design.nOut, signalCount, nameOf, lamps);
  const cleared = () => sim.cleared(SELF);
  const step = (state: ArrayLike<number>, inputs: number[]): Beat => {
    const r = sim.step(SELF, state, inputs);
    return { outputs: [...r.outputs], signals: r.trace.signals, state: r.state };
  };
  return {
    nIn: design.nIn,
    nOut: design.nOut,
    ins,
    outs,
    start: spec.set ?? Array.from({ length: design.nIn }, () => 0),
    layout,
    stateful: cleared().length > 0,
    cleared,
    step,
    run: (inputs) => step(cleared(), inputs),
    between: (inputs, last) => {
      const drawn = new Uint8Array(signalCount);
      if (last !== null) drawn.set(Array.from(last.signals).slice(0, signalCount));
      drawn[1] = 1;
      for (const pin of layout.ins) drawn[pin.signal] = inputs[pin.index] ?? 0;
      return drawn;
    },
  };
}
