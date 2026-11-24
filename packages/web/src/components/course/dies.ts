import { buildDie, type ChipData, type DieModel } from "@/lib/die.ts";
import { weigh } from "@/lib/own-chips.ts";
import type { SimSource } from "@/lib/sim.ts";

/**
 * Lays out chips read from X Layer as dies, by chip id. `sources` must hold each chip and whatever
 * is reused inside it. A chip that will not lay out is left out, and its caller draws something else.
 */
export function layOutChips(sources: SimSource[], ids: number[], nameOf: (id: number) => string, gateCap: { w: number; h: number }): Map<number, DieModel> {
  const dies = new Map<number, DieModel>();
  let chips: ChipData[];
  try {
    chips = sources.map((source) => {
      const weight = weigh(source.netlist, source.nIn, sources);
      return { ...source, lesson: 0, name: nameOf(source.id), nState: weight.stateBits, gateCount: weight.gates };
    });
  } catch {
    return dies;
  }
  for (const id of ids) {
    try {
      dies.set(id, buildDie(chips, id, gateCap));
    } catch {
      // Left out.
    }
  }
  return dies;
}
