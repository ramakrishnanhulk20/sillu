import { FIRST_INPUT, parseNetlist, type NetRecord } from "./netlist.ts";

/** One reference chip as read from the chain (src/data/chips.json). */
export interface ChipData {
  id: number;
  lesson: number;
  name: string;
  nIn: number;
  nOut: number;
  nState: number;
  gateCount: number;
  netlist: string;
}

export interface DieBlock {
  key: string;
  chipId: number;
  lesson: number;
  name: string;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  gates: number;
  labelled: boolean;
}

export interface DieGate {
  kind: "nand" | "latch";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DiePad {
  side: "in" | "out";
  index: number;
  x: number;
  y: number;
  lead: string;
}

export interface DieModel {
  size: number;
  chipId: number;
  name: string;
  gates: number;
  blocks: DieBlock[];
  cells: DieGate[];
  /** Wires of the top chip itself, between its blocks: the die's buses. */
  buses: string[];
  /** Wires inside the reused chips. */
  locals: string[];
  pads: DiePad[];
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Point {
  x: number;
  y: number;
}

export const DIE_SIZE = 1000;
const CORE_INSET = 78;
const PAD = 16;
/** Below this side a block is drawn as a plain cell field: its wires would be noise. */
const MIN_WIRED_SIDE = 34;
const LABEL_MIN_WIDTH = 120;
const LABEL_STRIP = 20;

const round = (n: number) => Math.round(n * 10) / 10;

// A small integer hash, so every jog in a wire is the same on every build.
function unit(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0xffffffff;
}

/**
 * Squarified treemap (Bruls, Huizing, van Wijk): splits a rectangle into one cell per weight, each
 * as close to square as the weights allow. Returns the cells in the order of the weights given.
 */
function treemap(weights: number[], box: Rect): Rect[] {
  const total = weights.reduce((s, w) => s + w, 0);
  const out: Rect[] = new Array(weights.length);
  const order = weights.map((w, i) => ({ area: (w / total) * box.w * box.h, i })).sort((p, q) => q.area - p.area);
  let free: Rect = { ...box };
  let row: typeof order = [];

  const worst = (items: typeof order, side: number) => {
    const sum = items.reduce((s, it) => s + it.area, 0);
    let max = 0;
    let min = Number.POSITIVE_INFINITY;
    for (const it of items) {
      max = Math.max(max, it.area);
      min = Math.min(min, it.area);
    }
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
  };

  const place = (items: typeof order) => {
    const sum = items.reduce((s, it) => s + it.area, 0);
    if (free.w >= free.h) {
      const w = sum / free.h;
      let y = free.y;
      for (const it of items) {
        const h = it.area / w;
        out[it.i] = { x: free.x, y, w, h };
        y += h;
      }
      free = { x: free.x + w, y: free.y, w: free.w - w, h: free.h };
    } else {
      const h = sum / free.w;
      let x = free.x;
      for (const it of items) {
        const w = it.area / h;
        out[it.i] = { x, y: free.y, w, h };
        x += w;
      }
      free = { x: free.x, y: free.y + h, w: free.w, h: free.h - h };
    }
  };

  for (const item of order) {
    const side = Math.min(free.w, free.h);
    if (row.length === 0 || worst([...row, item], side) <= worst(row, side)) {
      row.push(item);
    } else {
      place(row);
      row = [item];
    }
  }
  if (row.length > 0) place(row);
  return out;
}

const inset = (r: Rect, by: number): Rect => ({ x: r.x + by, y: r.y + by, w: Math.max(1, r.w - 2 * by), h: Math.max(1, r.h - 2 * by) });

function wire(from: Point, to: Point, seed: number): string {
  const jog = 0.22 + 0.56 * unit(seed);
  const mx = from.x + (to.x - from.x) * jog;
  return `M${round(from.x)} ${round(from.y)}H${round(mx)}V${round(to.y)}H${round(to.x)}`;
}

/**
 * The Sillu-4 computer as a die: its reused chips are blocks, sized by their gate count and laid
 * out again inside, its own gates are cells, and every connection in the netlist is a wire.
 * Nothing here is invented: block names, sizes, gates and wires all come from the chips' netlists.
 *
 * `gateCap` is the largest a single gate is drawn. The default suits a die shown a full screen wide;
 * a die shown as a thumbnail raises it, so a chip of one gate is not a speck.
 */
export function buildDie(chips: ChipData[], topChipId: number, gateCap: { w: number; h: number } = { w: 30, h: 16 }): DieModel {
  const byId = new Map(chips.map((c) => [c.id, c]));
  const parsed = new Map(chips.map((c) => [c.id, parseNetlist(c.netlist, c.nIn)]));

  const gateMemo = new Map<number, number>();
  const gatesOf = (id: number): number => {
    const known = gateMemo.get(id);
    if (known !== undefined) return known;
    const p = parsed.get(id);
    if (p === undefined) return 1;
    let n = 0;
    for (const r of p.records) n += r.kind === "ref" ? gatesOf(r.chipId) : 1;
    gateMemo.set(id, n);
    return n;
  };

  const top = byId.get(topChipId);
  if (top === undefined) throw new Error(`chip ${topChipId} is not in the data`);
  if (gatesOf(topChipId) !== top.gateCount) {
    throw new Error(`chip ${topChipId}: netlist gives ${gatesOf(topChipId)} gates, the chain says ${top.gateCount}`);
  }

  const blocks: DieBlock[] = [];
  const cells: DieGate[] = [];
  const buses: string[] = [];
  const locals: string[] = [];
  let seed = 1;

  const cellField = (count: number, kinds: Array<"nand" | "latch">, box: Rect): Rect[] => {
    const cols = Math.max(1, Math.round(Math.sqrt((count * box.w) / box.h)));
    const rows = Math.ceil(count / cols);
    const cw = box.w / cols;
    const ch = box.h / rows;
    const gw = Math.min(gateCap.w, cw * 0.58);
    const gh = Math.min(gateCap.h, ch * 0.5);
    const placed: Rect[] = [];
    for (let i = 0; i < count; i++) {
      const cx = box.x + (i % cols) * cw + cw / 2;
      const cy = box.y + Math.floor(i / cols) * ch + ch / 2;
      const kind = kinds[i] ?? "nand";
      const w = kind === "latch" ? Math.min(gw, gh * 1.2) : gw;
      const r = { x: cx - w / 2, y: cy - gh / 2, w, h: gh };
      placed.push(r);
      cells.push({ kind, x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) });
    }
    return placed;
  };

  const flatKinds = (id: number): Array<"nand" | "latch"> => {
    const p = parsed.get(id);
    if (p === undefined) return ["nand"];
    const out: Array<"nand" | "latch"> = [];
    for (const r of p.records) {
      if (r.kind === "ref") out.push(...flatKinds(r.chipId));
      else out.push(r.kind);
    }
    return out;
  };

  /**
   * Lays one chip out inside `box` and returns where its input and output pins sit on the box's
   * left and right edges, so the chip that reuses it can wire to them.
   */
  const layout = (chipId: number, box: Rect, depth: number, path: string): { ins: Point[]; outs: Point[] } => {
    const chip = byId.get(chipId);
    const p = parsed.get(chipId);
    const nIn = chip?.nIn ?? 0;
    const nOut = chip?.nOut ?? 0;
    const edge = (n: number, x: number): Point[] =>
      Array.from({ length: n }, (_, i) => ({ x, y: box.y + ((i + 1) * box.h) / (n + 1) }));
    const pins = { ins: edge(nIn, box.x), outs: edge(nOut, box.x + box.w) };
    if (chip === undefined || p === undefined) return pins;

    if (Math.min(box.w, box.h) < MIN_WIRED_SIDE) {
      const kinds = flatKinds(chipId);
      cellField(kinds.length, kinds, inset(box, 2));
      return pins;
    }

    const labelled = depth > 0 && box.w >= LABEL_MIN_WIDTH;
    const padding = depth === 0 ? 0 : 5;
    let area = inset(box, padding);
    if (labelled) area = { x: area.x, y: area.y + LABEL_STRIP, w: area.w, h: Math.max(1, area.h - LABEL_STRIP) };

    const refs = p.records.filter((r): r is Extract<NetRecord, { kind: "ref" }> => r.kind === "ref");
    const own = p.records.filter((r): r is Exclude<NetRecord, { kind: "ref" }> => r.kind !== "ref");
    const weights = refs.map((r) => gatesOf(r.chipId));
    if (own.length > 0) weights.push(own.length);
    const rects = treemap(weights, area);

    const signal = new Map<number, Point>();
    for (let i = 0; i < nIn; i++) signal.set(FIRST_INPUT + i, pins.ins[i]!);

    const refPins: Array<{ ins: Point[]; outs: Point[] }> = [];
    refs.forEach((r, i) => {
      const cell = inset(rects[i]!, depth === 0 ? 7 : 3);
      const sub = byId.get(r.chipId);
      const key = `${path}/${i}`;
      blocks.push({
        key,
        chipId: r.chipId,
        lesson: sub?.lesson ?? 0,
        name: sub?.name ?? `chip ${r.chipId}`,
        depth: depth + 1,
        x: round(cell.x),
        y: round(cell.y),
        w: round(cell.w),
        h: round(cell.h),
        gates: gatesOf(r.chipId),
        labelled: cell.w >= LABEL_MIN_WIDTH,
      });
      const at = layout(r.chipId, cell, depth + 1, key);
      refPins.push(at);
      for (let k = 0; k < r.nOut; k++) {
        const out = at.outs[k];
        if (out !== undefined) signal.set(r.firstOut + k, out);
      }
    });

    let ownRects: Rect[] = [];
    if (own.length > 0) {
      ownRects = cellField(own.length, own.map((r) => r.kind), inset(rects[refs.length]!, depth === 0 ? 10 : 3));
      own.forEach((r, i) => {
        const g = ownRects[i]!;
        signal.set(r.out, { x: g.x + g.w, y: g.y + g.h / 2 });
      });
    }

    const sink = depth === 0 ? buses : locals;
    const connect = (from: number, to: Point) => {
      const src = signal.get(from);
      if (src !== undefined) sink.push(wire(src, to, seed++));
    };
    own.forEach((r, i) => {
      const g = ownRects[i]!;
      if (r.kind === "nand") {
        connect(r.a, { x: g.x, y: g.y + g.h * 0.3 });
        if (r.b !== r.a) connect(r.b, { x: g.x, y: g.y + g.h * 0.7 });
      } else {
        connect(r.d, { x: g.x, y: g.y + g.h / 2 });
      }
    });
    refs.forEach((r, i) => {
      r.ins.forEach((from, k) => {
        const to = refPins[i]!.ins[k];
        if (to !== undefined) connect(from, to);
      });
    });

    // The chip's outputs are its last signals: bring each to its pin on the right edge.
    const lastSignal = p.signalCount - 1;
    for (let k = 0; k < nOut; k++) {
      const from = signal.get(lastSignal - (nOut - 1) + k);
      const to = pins.outs[k];
      if (from !== undefined && to !== undefined && Math.abs(from.x - to.x) > 1) sink.push(wire(from, to, seed++));
    }
    return pins;
  };

  const core: Rect = { x: CORE_INSET, y: CORE_INSET, w: DIE_SIZE - 2 * CORE_INSET, h: DIE_SIZE - 2 * CORE_INSET };
  const pins = layout(topChipId, core, 0, String(topChipId));

  const pads: DiePad[] = [];
  pins.ins.forEach((to, index) => {
    const x = 26;
    const y = to.y - PAD / 2;
    pads.push({ side: "in", index, x, y: round(y), lead: `M${x + PAD} ${round(to.y)}H${round(to.x)}` });
  });
  pins.outs.forEach((from, index) => {
    const x = DIE_SIZE - 26 - PAD;
    const y = from.y - PAD / 2;
    pads.push({ side: "out", index, x, y: round(y), lead: `M${round(from.x)} ${round(from.y)}H${x}` });
  });

  return { size: DIE_SIZE, chipId: topChipId, name: top.name, gates: top.gateCount, blocks, cells, buses, locals, pads };
}
