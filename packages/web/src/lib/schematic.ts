import { FIRST_INPUT, type NetRecord } from "./netlist.ts";

export interface SchemNode {
  key: string;
  kind: "nand" | "latch" | "ref";
  x: number;
  y: number;
  w: number;
  h: number;
  /** The node's first output signal: a gate is lit when this is high. */
  signal: number;
  label: string;
}

export interface SchemPin {
  index: number;
  signal: number;
  x: number;
  y: number;
}

export interface SchemWire {
  key: string;
  signal: number;
  d: string;
}

export interface Schematic {
  width: number;
  height: number;
  nodes: SchemNode[];
  ins: SchemPin[];
  outs: SchemPin[];
  wires: SchemWire[];
}

interface Point {
  x: number;
  y: number;
}

const PIN_GAP = 40;
const NODE_GAP = 20;
const COLUMN_GAP = 58;
const MARGIN = 28;
const LANE = 6;
const NAND = { w: 46, h: 30 };
const LATCH = { w: 34, h: 34 };
const REF_W = 118;

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Lays one chip's own records out as a schematic, left to right in the order signals flow: inputs,
 * then each gate or reused chip one column after the latest thing it reads, then the outputs.
 * Memory sits in the first column, as the source of what it holds, and the wire that feeds it loops
 * back under the drawing. A reused chip is one block; its inside is not drawn here.
 */
export function layoutSchematic(records: NetRecord[], nIn: number, nOut: number, signalCount: number, nameOf: (chipId: number) => string, outSignals?: number[]): Schematic {
  const firstRecordSignal = FIRST_INPUT + nIn;
  const level = new Map<number, number>();
  const levelOf = (signal: number) => (signal < firstRecordSignal ? 0 : (level.get(signal) ?? 1));

  interface Draft {
    rec: NetRecord;
    index: number;
    column: number;
    w: number;
    h: number;
    sources: number[];
    outs: number[];
    x: number;
    y: number;
  }
  const drafts: Draft[] = records.map((rec, index) => {
    if (rec.kind === "nand") {
      const column = 1 + Math.max(levelOf(rec.a), levelOf(rec.b));
      level.set(rec.out, column);
      return { rec, index, column, ...NAND, sources: [rec.a, rec.b], outs: [rec.out], x: 0, y: 0 };
    }
    if (rec.kind === "latch") {
      level.set(rec.out, 1);
      return { rec, index, column: 1, ...LATCH, sources: [rec.d], outs: [rec.out], x: 0, y: 0 };
    }
    const column = 1 + Math.max(0, ...rec.ins.map(levelOf));
    const outs = Array.from({ length: rec.nOut }, (_, k) => rec.firstOut + k);
    for (const s of outs) level.set(s, column);
    return { rec, index, column, w: REF_W, h: Math.max(44, 18 * Math.max(rec.ins.length, rec.nOut) + 16), sources: rec.ins, outs, x: 0, y: 0 };
  });

  const lastColumn = Math.max(0, ...drafts.map((d) => d.column));
  const columns: Draft[][] = Array.from({ length: lastColumn + 1 }, () => []);
  for (const d of drafts) columns[d.column]!.push(d);

  const columnWidth = columns.map((c) => Math.max(0, ...c.map((d) => d.w)));
  const columnX: number[] = [];
  let x = MARGIN + 58 + COLUMN_GAP;
  for (let c = 1; c <= lastColumn; c++) {
    columnX[c] = x;
    x += columnWidth[c]! + COLUMN_GAP;
  }
  const outX = x;

  const columnHeight = columns.map((c) => c.reduce((sum, d) => sum + d.h, 0) + NODE_GAP * Math.max(0, c.length - 1));
  const core = Math.max(PIN_GAP * nIn, PIN_GAP * nOut, ...columnHeight, 80);
  const middle = MARGIN + core / 2;

  const where = new Map<number, Point>();
  const ins: SchemPin[] = Array.from({ length: nIn }, (_, index) => {
    const pin = { index, signal: FIRST_INPUT + index, x: MARGIN + 44, y: middle + (index - (nIn - 1) / 2) * PIN_GAP };
    where.set(pin.signal, { x: pin.x + 14, y: pin.y });
    return pin;
  });

  for (let c = 1; c <= lastColumn; c++) {
    const column = columns[c]!;
    // Order a column by where its inputs come from, so wires cross as little as they can.
    const weight = (d: Draft) => {
      const ys = d.sources.map((s) => where.get(s)?.y).filter((v): v is number => v !== undefined);
      return ys.length === 0 ? d.index * 1000 : ys.reduce((a, b) => a + b, 0) / ys.length;
    };
    if (c > 1) column.sort((p, q) => weight(p) - weight(q) || p.index - q.index);
    let y = middle - columnHeight[c]! / 2;
    for (const d of column) {
      d.x = columnX[c]! + (columnWidth[c]! - d.w) / 2;
      d.y = y;
      y += d.h + NODE_GAP;
      d.outs.forEach((s, k) => where.set(s, { x: d.x + d.w, y: d.y + ((k + 1) * d.h) / (d.outs.length + 1) }));
    }
  }

  const wires: SchemWire[] = [];
  let loops = 0;
  const lanes = new Map<number, number>();
  const connect = (signal: number, to: Point, key: string) => {
    const from = where.get(signal);
    if (from === undefined) return;
    if (to.x > from.x + 8) {
      const used = lanes.get(Math.round(to.x)) ?? 0;
      lanes.set(Math.round(to.x), used + 1);
      const turn = Math.max(from.x + 8, to.x - 14 - LANE * (used % 7));
      wires.push({ key, signal, d: `M${r1(from.x)} ${r1(from.y)}H${r1(turn)}V${r1(to.y)}H${r1(to.x)}` });
    } else {
      const under = MARGIN + core + 16 + LANE * loops;
      const out = from.x + 10 + LANE * loops;
      const back = to.x - 14 - LANE * loops;
      loops += 1;
      wires.push({ key, signal, d: `M${r1(from.x)} ${r1(from.y)}H${r1(out)}V${r1(under)}H${r1(back)}V${r1(to.y)}H${r1(to.x)}` });
    }
  };

  const nodes: SchemNode[] = [];
  for (const d of drafts) {
    const label = d.rec.kind === "ref" ? nameOf(d.rec.chipId) : "";
    nodes.push({ key: `n${d.index}`, kind: d.rec.kind, x: r1(d.x), y: r1(d.y), w: d.w, h: d.h, signal: d.outs[0]!, label });
    d.sources.forEach((s, k) => {
      if (s < FIRST_INPUT) return;
      connect(s, { x: d.x, y: d.y + ((k + 1) * d.h) / (d.sources.length + 1) }, `w${d.index}.${k}`);
    });
  }

  const outs: SchemPin[] = Array.from({ length: nOut }, (_, index) => {
    // A chip's outputs are its last signals. A caller that leaves records out of the drawing says
    // which signal each lamp shows instead.
    const signal = outSignals?.[index] ?? signalCount - nOut + index;
    const pin = { index, signal, x: outX + 14, y: middle + (index - (nOut - 1) / 2) * PIN_GAP };
    connect(signal, { x: pin.x - 12, y: pin.y }, `o${index}`);
    return pin;
  });

  return {
    width: r1(outX + 14 + 12 + MARGIN + 64),
    height: r1(MARGIN * 2 + core + (loops > 0 ? 16 + LANE * loops : 0)),
    nodes,
    ins: ins.map((p) => ({ ...p, y: r1(p.y) })),
    outs: outs.map((p) => ({ ...p, y: r1(p.y) })),
    wires,
  };
}
