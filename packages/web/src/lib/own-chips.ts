import type { Address, Hex, PublicClient } from "viem";
import { graderAbi } from "./abi.ts";
import { courseAbi, GRADER, MULTICALL3, SILLU_CIRCUITS, type CourseLesson } from "./course.ts";
import { parseNetlist } from "./netlist.ts";
import type { SimSource } from "./sim.ts";

/** A chip the learner made and passed a lesson with. Only such a chip may be reused inside another. */
export interface OwnChip extends SimSource {
  place: number;
  lessonId: number;
  name: string;
}

export interface OwnChips {
  /** One per lesson passed, in course order: the parts a learner may place as blocks. */
  chips: OwnChip[];
  /** Every chip needed to run those, the learner's own and anything inside them. */
  sources: SimSource[];
}

export const NO_CHIPS: OwnChips = { chips: [], sources: [] };

/**
 * Reads the chips a wallet has passed lessons with, and their netlists, from X Layer. TapeOut lets a
 * chip reuse any chip; Sillu's Grader accepts a reuse only of a chip its maker passed, so these are
 * exactly the blocks a learner can build with.
 */
export async function loadOwnChips(client: PublicClient, learner: Address, course: CourseLesson[]): Promise<OwnChips> {
  const passes = await client.readContract({ address: GRADER, abi: graderAbi, functionName: "passesOf", args: [learner] });
  const mine: Array<{ lesson: CourseLesson; id: number }> = [];
  for (const lesson of course) {
    const pass = passes.find((p) => Number(p.lessonId) === lesson.id);
    if (pass !== undefined) mine.push({ lesson, id: Number(pass.circuitId) });
  }

  const circuits = { address: SILLU_CIRCUITS, abi: courseAbi } as const;
  const loaded = new Map<number, SimSource>();
  let wanted = mine.map((m) => m.id);
  // A learner's chips reuse their own earlier chips, which are in the first round already. The loop
  // is for anything else a netlist may name; it ends when a round finds nothing new.
  for (let round = 0; round < 6 && wanted.length > 0; round++) {
    const read = await client.multicall({
      multicallAddress: MULTICALL3,
      allowFailure: false,
      contracts: wanted.flatMap((id) => [{ ...circuits, functionName: "netlist", args: [BigInt(id)] } as const, { ...circuits, functionName: "circuitInfo", args: [BigInt(id)] } as const]),
    });
    wanted.forEach((id, i) => {
      const [nIn, nOut] = read[2 * i + 1] as readonly [number, number, number, number];
      loaded.set(id, { id, nIn, nOut, netlist: read[2 * i] as Hex });
    });
    const named = new Set<number>();
    for (const chip of loaded.values()) for (const record of parseNetlist(chip.netlist, chip.nIn).records) if (record.kind === "ref" && !loaded.has(record.chipId)) named.add(record.chipId);
    wanted = [...named];
  }

  return {
    chips: mine.map((m) => ({ ...loaded.get(m.id)!, place: m.lesson.place, lessonId: m.lesson.id, name: m.lesson.name })),
    sources: [...loaded.values()],
  };
}

/** What a chip counts for against a lesson's limits, with everything it reuses counted in. */
export interface Weight {
  /** NAND gates and memory bits, at every level. */
  gates: number;
  stateBits: number;
  /** Reused chips, at every level: a chip that reuses a chip that reuses another counts both. */
  reuses: number;
}

/**
 * Weighs a netlist the way the Grader does before it accepts a chip for a lesson.
 * scripts/check-tapeout.ts holds this to the numbers the Grader itself records for a taped-out chip.
 * @throws when the netlist reuses a chip that is not among `sources`.
 */
export function weigh(netlist: string, nIn: number, sources: SimSource[]): Weight {
  const total: Weight = { gates: 0, stateBits: 0, reuses: 0 };
  for (const record of parseNetlist(netlist, nIn).records) {
    if (record.kind === "nand") total.gates += 1;
    else if (record.kind === "latch") {
      total.gates += 1;
      total.stateBits += 1;
    } else {
      const inside = sources.find((s) => s.id === record.chipId);
      if (inside === undefined) throw new Error(`chip ${record.chipId} is reused but not known`);
      const weight = weigh(inside.netlist, inside.nIn, sources);
      total.gates += weight.gates;
      total.stateBits += weight.stateBits;
      total.reuses += 1 + weight.reuses;
    }
  }
  return total;
}
