import { FIRST_INPUT, parseNetlist } from "./netlist.ts";

/** Where a wire starts: a constant, one of the chip's inputs, or an output of a part in the design. */
export type Source = { from: "low" } | { from: "high" } | { from: "input"; index: number } | { from: "node"; id: string; port: number };

export type DesignNode =
  | { id: string; kind: "nand"; ins: [Source | null, Source | null] }
  | { id: string; kind: "latch"; ins: [Source | null] }
  | { id: string; kind: "ref"; chipId: number; nOut: number; ins: Array<Source | null> };

/** A chip as the learner draws it: parts, what feeds each of their inputs, and what feeds each output. */
export interface Design {
  nIn: number;
  nOut: number;
  nodes: DesignNode[];
  outs: Array<Source | null>;
}

export type Problem =
  | { kind: "open-input"; node: string; port: number }
  | { kind: "open-output"; index: number }
  | { kind: "loop"; nodes: string[] }
  | { kind: "missing"; node: string };

export interface Compiled {
  ok: true;
  netlist: `0x${string}`;
  nands: number;
  latches: number;
  refs: number;
  bytes: number;
  /** Gates the compiler added to bring a signal to an output; they are part of the chip. */
  added: number;
  /** The signal each part's outputs ended up as, by node id, for lighting the drawing. */
  signals: Map<string, number[]>;
  signalCount: number;
}

export type CompileResult = Compiled | { ok: false; problems: Problem[] };

const nOutOf = (n: DesignNode) => (n.kind === "ref" ? n.nOut : 1);
const hex = (value: number, bytes: number) => value.toString(16).padStart(bytes * 2, "0");

type Emit =
  | { node: DesignNode }
  | { buffer: "first"; of: Source; key: string }
  | { buffer: "last"; key: string };

/**
 * Turns a design into a TapeOut netlist.
 *
 * TapeOut has two rules a drawing does not show. A NAND or a reused chip may only read signals made
 * before it, so the parts are put in an order where that holds; a loop is allowed only through a
 * LATCH, whose input may come from anywhere. And a chip's outputs are its last signals, in order,
 * so the parts that drive the outputs go last; where a signal cannot go last (it is an input, a
 * constant, feeds another part, or drives two outputs), two NANDs in a row carry a copy of it there.
 * Those two gates are real parts of the chip and are counted in `added`.
 */
export function compile(design: Design, processor: string): CompileResult {
  const problems: Problem[] = [];
  const byId = new Map(design.nodes.map((n) => [n.id, n]));
  const known = (s: Source | null): s is Source => s !== null && (s.from !== "node" || byId.has(s.id));

  for (const n of design.nodes) {
    n.ins.forEach((s, port) => {
      if (s === null) problems.push({ kind: "open-input", node: n.id, port });
      else if (!known(s)) problems.push({ kind: "missing", node: n.id });
    });
  }
  design.outs.forEach((s, index) => {
    if (!known(s)) problems.push({ kind: "open-output", index });
  });
  if (problems.length > 0) return { ok: false, problems };

  // A part must come after everything it reads, except a LATCH, which may read what comes later.
  const readsInOrder = new Map<string, Set<string>>();
  const feedsInOrder = new Set<string>();
  for (const n of design.nodes) {
    const reads = new Set<string>();
    if (n.kind !== "latch") {
      for (const s of n.ins) {
        if (s !== null && s.from === "node") {
          reads.add(s.id);
          feedsInOrder.add(s.id);
        }
      }
    }
    readsInOrder.set(n.id, reads);
  }

  const order: DesignNode[] = [];
  const placed = new Set<string>();
  const left = [...design.nodes];
  while (left.length > 0) {
    const i = left.findIndex((n) => [...readsInOrder.get(n.id)!].every((id) => placed.has(id)));
    if (i === -1) return { ok: false, problems: [{ kind: "loop", nodes: left.map((n) => n.id) }] };
    const [n] = left.splice(i, 1);
    order.push(n!);
    placed.add(n!.id);
  }

  const drives = new Map<string, number>();
  const tag = (s: Source) => (s.from === "node" ? `${s.id}.${s.port}` : s.from === "input" ? `in.${s.index}` : s.from);
  for (const s of design.outs) drives.set(tag(s!), (drives.get(tag(s!)) ?? 0) + 1);

  // Which parts can sit at the very end and be an output as they are.
  const tail: Emit[] = [];
  const last = new Set<string>();
  const firsts: Emit[] = [];
  for (let k = 0; k < design.nOut; ) {
    const s = design.outs[k]!;
    const node = s.from === "node" ? byId.get(s.id)! : undefined;
    const span = node === undefined ? 0 : nOutOf(node);
    const whole =
      node !== undefined &&
      s.from === "node" &&
      s.port === 0 &&
      !feedsInOrder.has(node.id) &&
      !last.has(node.id) &&
      k + span <= design.nOut &&
      Array.from({ length: span }, (_, p) => {
        const o = design.outs[k + p]!;
        return o.from === "node" && o.id === node.id && o.port === p && drives.get(tag(o)) === 1;
      }).every(Boolean);
    if (whole) {
      tail.push({ node });
      last.add(node.id);
      k += span;
    } else {
      const key = `out${k}`;
      firsts.push({ buffer: "first", of: s, key });
      tail.push({ buffer: "last", key });
      k += 1;
    }
  }

  const sequence: Emit[] = [...order.filter((n) => !last.has(n.id)).map((node) => ({ node })), ...firsts, ...tail];

  const signals = new Map<string, number[]>();
  let next = FIRST_INPUT + design.nIn;
  for (const e of sequence) {
    if ("node" in e) {
      signals.set(e.node.id, Array.from({ length: nOutOf(e.node) }, () => next++));
    } else {
      signals.set(`${e.key}.${e.buffer}`, [next++]);
    }
  }
  const at = (s: Source): number => {
    if (s.from === "low") return 0;
    if (s.from === "high") return 1;
    if (s.from === "input") return FIRST_INPUT + s.index;
    return signals.get(s.id)![s.port]!;
  };

  let out = "";
  let nands = 0;
  let latches = 0;
  let refs = 0;
  for (const e of sequence) {
    if ("node" in e) {
      const n = e.node;
      if (n.kind === "nand") {
        out += "00" + hex(at(n.ins[0]!), 3) + hex(at(n.ins[1]!), 3);
        nands += 1;
      } else if (n.kind === "latch") {
        out += "01" + hex(at(n.ins[0]!), 3);
        latches += 1;
      } else {
        out += "02" + processor.slice(2).toLowerCase() + hex(n.chipId, 8) + hex(n.ins.length, 1) + hex(n.nOut, 1);
        for (const s of n.ins) out += hex(at(s!), 3);
        refs += 1;
      }
    } else if (e.buffer === "first") {
      const from = hex(at(e.of), 3);
      out += "00" + from + from;
      nands += 1;
    } else {
      const from = hex(signals.get(`${e.key}.first`)![0]!, 3);
      out += "00" + from + from;
      nands += 1;
    }
  }

  return { ok: true, netlist: `0x${out}`, nands, latches, refs, bytes: out.length / 2, added: firsts.length * 2, signals, signalCount: next };
}

/** Reads a netlist back into a design, so a chip on chain can be opened in the editor. */
export function fromNetlist(netlist: string, nIn: number, nOut: number): Design {
  const { records, signalCount } = parseNetlist(netlist, nIn);
  const source = new Map<number, Source>([
    [0, { from: "low" }],
    [1, { from: "high" }],
  ]);
  for (let i = 0; i < nIn; i++) source.set(FIRST_INPUT + i, { from: "input", index: i });
  records.forEach((r, i) => {
    const id = `n${i}`;
    if (r.kind === "ref") for (let p = 0; p < r.nOut; p++) source.set(r.firstOut + p, { from: "node", id, port: p });
    else source.set(r.out, { from: "node", id, port: 0 });
  });
  const of = (signal: number): Source => {
    const s = source.get(signal);
    if (s === undefined) throw new Error(`netlist reads signal ${signal}, which nothing makes`);
    return s;
  };
  const nodes: DesignNode[] = records.map((r, i) => {
    const id = `n${i}`;
    if (r.kind === "nand") return { id, kind: "nand", ins: [of(r.a), of(r.b)] };
    if (r.kind === "latch") return { id, kind: "latch", ins: [of(r.d)] };
    return { id, kind: "ref", chipId: r.chipId, nOut: r.nOut, ins: r.ins.map(of) };
  });
  const outs = Array.from({ length: nOut }, (_, k) => of(signalCount - nOut + k));
  return { nIn, nOut, nodes, outs };
}

/**
 * The same chip without the pairs of gates that only carry a signal to an output. TapeOut wants a
 * chip's outputs to be its last signals, so a netlist read back from the chain shows such pairs as
 * parts. In a drawing a learner builds from they are noise: an output is joined straight to what it
 * shows, and the compiler puts the pair back where it is needed.
 */
export function withoutBuffers(design: Design): Design {
  const nodes = design.nodes.map((n) => ({ ...n, ins: [...n.ins] }) as DesignNode);
  const outs = [...design.outs];
  const same = (a: Source | null, b: Source | null) => JSON.stringify(a) === JSON.stringify(b);
  const reads = (id: string) => nodes.filter((n) => n.ins.some((s) => s !== null && s.from === "node" && s.id === id)).length;
  for (;;) {
    const last = nodes.find((y) => {
      if (y.kind !== "nand" || !same(y.ins[0], y.ins[1]) || reads(y.id) > 0) return false;
      const from = y.ins[0];
      if (from === null || from === undefined || from.from !== "node") return false;
      const x = nodes.find((n) => n.id === from.id);
      return x !== undefined && x.kind === "nand" && same(x.ins[0], x.ins[1]) && x.ins[0] !== null && reads(x.id) === 1 && !outs.some((o) => o !== null && o.from === "node" && o.id === x.id);
    });
    if (last === undefined) return { nIn: design.nIn, nOut: design.nOut, nodes, outs };
    const first = nodes.find((n) => n.id === (last.ins[0] as { id: string }).id)!;
    const shown = first.ins[0]!;
    outs.forEach((o, k) => {
      if (o !== null && o.from === "node" && o.id === last.id) outs[k] = shown;
    });
    nodes.splice(nodes.indexOf(last), 1);
    nodes.splice(nodes.indexOf(first), 1);
  }
}
