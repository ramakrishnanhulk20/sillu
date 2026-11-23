import { FIRST_INPUT, parseNetlist, type NetRecord } from "./netlist.ts";

/** What the simulator needs to know about a chip. Chips from the chain carry more; this is enough. */
export interface SimSource {
  id: number;
  nIn: number;
  nOut: number;
  netlist: string;
}

/** Every signal of one chip after a step, and the same for each chip it reuses, in record order. */
export interface Trace {
  chipId: number;
  signals: Uint8Array;
  children: Trace[];
}

export interface StepResult {
  outputs: Uint8Array;
  state: Uint8Array;
  trace: Trace;
}

interface Loaded {
  id: number;
  nIn: number;
  nOut: number;
  nState: number;
  records: NetRecord[];
  signalCount: number;
}

/**
 * Runs TapeOut netlists the way TapeOut's own NetlistVM does, one step at a time:
 * - signal 0 is low, signal 1 is high, then the inputs, then each record's outputs in order;
 * - a NAND answers low only when both its inputs are high;
 * - a LATCH answers the bit it held before this step and takes its input's value for the next one,
 *   even when that input is a later signal;
 * - a reused chip is stepped as a whole, with its own slice of the memory;
 * - memory is laid out in record order, one bit a LATCH, a reused chip's bits in a block;
 * - the outputs are the last signals.
 * Bits are held one per byte, 0 or 1. scripts/check-sim.ts checks this against the answers stored
 * on X Layer for every lesson, and against the chain's own step.
 */
export class Simulator {
  private readonly chips = new Map<number, Loaded>();

  constructor(sources: SimSource[]) {
    const pending = new Map(sources.map((s) => [s.id, s]));
    const load = (id: number, path: number[]): Loaded => {
      const done = this.chips.get(id);
      if (done !== undefined) return done;
      const source = pending.get(id);
      if (source === undefined) throw new Error(`chip ${id} is reused but is not in the data`);
      if (path.includes(id)) throw new Error(`chip ${id} reuses itself`);
      const { records, signalCount } = parseNetlist(source.netlist, source.nIn);
      if (signalCount < FIRST_INPUT + source.nIn + source.nOut) throw new Error(`chip ${id} has too few signals for its outputs`);
      let nState = 0;
      for (const r of records) {
        if (r.kind === "latch") nState += 1;
        if (r.kind === "ref") {
          const sub = load(r.chipId, [...path, id]);
          if (sub.nIn !== r.ins.length || sub.nOut !== r.nOut) throw new Error(`chip ${id} reuses chip ${r.chipId} with the wrong pins`);
          nState += sub.nState;
        }
      }
      const loaded = { id, nIn: source.nIn, nOut: source.nOut, nState, records, signalCount };
      this.chips.set(id, loaded);
      return loaded;
    };
    for (const s of sources) load(s.id, []);
  }

  private chip(id: number): Loaded {
    const c = this.chips.get(id);
    if (c === undefined) throw new Error(`chip ${id} is not loaded`);
    return c;
  }

  pins(id: number): { nIn: number; nOut: number; nState: number } {
    const { nIn, nOut, nState } = this.chip(id);
    return { nIn, nOut, nState };
  }

  /** A cleared memory for the chip: every bit low. */
  cleared(id: number): Uint8Array {
    return new Uint8Array(this.chip(id).nState);
  }

  step(id: number, state: ArrayLike<number>, inputs: ArrayLike<number>): StepResult {
    const c = this.chip(id);
    const sig = new Uint8Array(c.signalCount);
    sig[1] = 1;
    for (let i = 0; i < c.nIn; i++) sig[FIRST_INPUT + i] = inputs[i] ? 1 : 0;

    const next = new Uint8Array(c.nState);
    const latches: Array<[input: number, slot: number]> = [];
    const children: Trace[] = [];
    let at = 0;

    for (const r of c.records) {
      if (r.kind === "nand") {
        sig[r.out] = sig[r.a]! & sig[r.b]! ? 0 : 1;
      } else if (r.kind === "latch") {
        sig[r.out] = state[at] ? 1 : 0;
        latches.push([r.d, at]);
        at += 1;
      } else {
        const sub = this.chip(r.chipId);
        const subState = new Uint8Array(sub.nState);
        for (let k = 0; k < sub.nState; k++) subState[k] = state[at + k] ? 1 : 0;
        const result = this.step(sub.id, subState, r.ins.map((s) => sig[s]!));
        next.set(result.state, at);
        for (let k = 0; k < r.nOut; k++) sig[r.firstOut + k] = result.outputs[k]!;
        children.push(result.trace);
        at += sub.nState;
      }
    }
    for (const [input, slot] of latches) next[slot] = sig[input]!;

    return {
      outputs: sig.slice(c.signalCount - c.nOut),
      state: next,
      trace: { chipId: id, signals: sig, children },
    };
  }
}

/** Bits to a number, bit 0 lowest. */
export function toNumber(bits: ArrayLike<number>, from = 0, count = bits.length - from): number {
  let n = 0;
  for (let i = 0; i < count; i++) if (bits[from + i]) n |= 1 << i;
  return n;
}

/** A number to `count` bits, bit 0 lowest. */
export function toBits(value: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) out[i] = (value >> i) & 1;
  return out;
}
