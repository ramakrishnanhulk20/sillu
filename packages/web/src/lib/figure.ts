import data from "../data/chips.json" with { type: "json" };
import { compile, type Design } from "./design.ts";
import type { FigureSpec } from "./lesson-frames.ts";
import { pinNames } from "./lesson-text.ts";
import { parseNetlist } from "./netlist.ts";
import { layoutSchematic, type Schematic } from "./schematic.ts";
import { Simulator } from "./sim.ts";

/** A figure made ready to draw and to run: its netlist goes through the same simulator as a lesson's tests. */
export interface Figure {
  nIn: number;
  nOut: number;
  ins: string[];
  outs: string[];
  start: number[];
  layout: Schematic;
  run: (inputs: number[]) => { outputs: number[]; signals: ArrayLike<number> };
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
  return {
    nIn: design.nIn,
    nOut: design.nOut,
    ins,
    outs,
    start: spec.set ?? Array.from({ length: design.nIn }, () => 0),
    layout: layoutSchematic(records, design.nIn, design.nOut, signalCount, nameOf),
    run: (inputs) => {
      const step = sim.step(SELF, sim.cleared(SELF), inputs);
      return { outputs: [...step.outputs], signals: step.trace.signals };
    },
  };
}
