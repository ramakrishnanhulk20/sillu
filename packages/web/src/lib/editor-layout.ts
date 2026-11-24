import type { Design, DesignNode, Source } from "./design.ts";

export interface Port {
  x: number;
  y: number;
}

export interface LaidNode {
  id: string;
  kind: DesignNode["kind"];
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  ins: Port[];
  outs: Port[];
}

/** What a wire ends at: an input of a part, or one of the chip's outputs. */
export type Target = { node: string; port: number } | { out: number };

export interface LaidWire {
  key: string;
  source: Source;
  target: Target;
  d: string;
}

export interface EditorLayout {
  width: number;
  height: number;
  nodes: LaidNode[];
  /** The chip's inputs: the switch's centre and the point its wires start from. */
  inPins: Array<{ index: number; x: number; y: number; port: Port }>;
  /** The fixed 0 and the fixed 1, on boards that offer them: where each is drawn and where its wires start. */
  fixed: Array<{ value: 0 | 1; x: number; y: number; port: Port }>;
  /** The chip's outputs: the lamp's centre and the point a wire into it ends at. */
  outPins: Array<{ index: number; x: number; y: number; port: Port }>;
  wires: LaidWire[];
}

const PIN_GAP = 44;
const NODE_GAP = 22;
const COLUMN_GAP = 64;
const MARGIN = 30;
const LANE = 6;
// Larger than in the story's figures: each input here is a port to press, and two ports of one
// part must sit far enough apart that the areas taking the press never overlap.
const SIZE = { nand: { w: 66, h: 52 }, latch: { w: 40, h: 40 } };
const REF_W = 118;
const REF_PITCH = 22;
// How far a switch's or a lamp's port sits from its centre, so a press on one never lands on the other.
const PIN_PORT = 20;

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Draws a design as it stands, finished or not: the chip's inputs on the left, each part one column
 * after the latest thing it reads, memory in the first column with its feeding wire looped under
 * the drawing, the outputs on the right. Inputs with nothing connected keep their port, so the
 * learner can press it. The drawing is worked out again after every change; nothing is dragged.
 */
export function layoutDesign(design: Design, nameOf: (chipId: number) => string, constants = false): EditorLayout {
  const byId = new Map(design.nodes.map((n) => [n.id, n]));
  const column = new Map<string, number>(design.nodes.map((n) => [n.id, 1]));
  const columnOf = (s: Source | null) => (s !== null && s.from === "node" ? (column.get(s.id) ?? 1) : 0);
  // A loop without memory cannot settle; the pass count stops it, and the compiler reports it.
  for (let pass = 0; pass < design.nodes.length; pass++) {
    let moved = false;
    for (const n of design.nodes) {
      if (n.kind === "latch") continue;
      const at = 1 + Math.max(0, ...n.ins.map(columnOf));
      if (at !== column.get(n.id) && at <= design.nodes.length) {
        column.set(n.id, at);
        moved = true;
      }
    }
    if (!moved) break;
  }

  const size = (n: DesignNode) => (n.kind === "ref" ? { w: REF_W, h: Math.max(44, REF_PITCH * Math.max(n.ins.length, n.nOut)) } : SIZE[n.kind]);
  const lastColumn = Math.max(0, ...column.values());
  const columns: DesignNode[][] = Array.from({ length: lastColumn + 1 }, () => []);
  for (const n of design.nodes) columns[column.get(n.id)!]!.push(n);

  const columnWidth = columns.map((c) => Math.max(0, ...c.map((n) => size(n).w)));
  const columnX: number[] = [];
  let x = MARGIN + 44 + PIN_PORT + COLUMN_GAP;
  for (let c = 1; c <= lastColumn; c++) {
    columnX[c] = x;
    x += columnWidth[c]! + COLUMN_GAP;
  }
  const outX = Math.max(x, MARGIN + 44 + PIN_PORT + COLUMN_GAP * 2) + 12;

  const columnHeight = columns.map((c) => c.reduce((sum, n) => sum + size(n).h, 0) + NODE_GAP * Math.max(0, c.length - 1));
  // The fixed 0 and 1 sit under the switches, in the same column.
  const slots = design.nIn + (constants ? 2 : 0);
  const core = Math.max(PIN_GAP * slots, PIN_GAP * design.nOut, ...columnHeight, 120);
  const middle = MARGIN + core / 2;
  const slotY = (slot: number) => middle + (slot - (slots - 1) / 2) * PIN_GAP;

  const inPins = Array.from({ length: design.nIn }, (_, index) => {
    const y = slotY(index);
    return { index, x: MARGIN + 44, y, port: { x: MARGIN + 44 + PIN_PORT, y } };
  });
  const fixed = (constants ? ([0, 1] as const) : []).map((value, i) => {
    const y = slotY(design.nIn + i);
    return { value, x: MARGIN + 44, y, port: { x: MARGIN + 44 + PIN_PORT, y } };
  });

  const placed = new Map<string, LaidNode>();
  const sourceAt = (s: Source | null): Port | undefined => {
    if (s === null) return undefined;
    if (s.from === "input") return inPins[s.index]?.port;
    if (s.from === "low") return fixed[0]?.port;
    if (s.from === "high") return fixed[1]?.port;
    if (s.from === "node") return placed.get(s.id)?.outs[s.port];
    return undefined;
  };

  for (let c = 1; c <= lastColumn; c++) {
    const list = columns[c]!;
    const weight = (n: DesignNode) => {
      const ys = n.ins.map((s) => sourceAt(s)?.y).filter((v): v is number => v !== undefined);
      return ys.length === 0 ? Number.POSITIVE_INFINITY : ys.reduce((a, b) => a + b, 0) / ys.length;
    };
    const ordered = c === 1 ? list : [...list].sort((p, q) => weight(p) - weight(q));
    let y = middle - columnHeight[c]! / 2;
    for (const n of ordered) {
      const { w, h } = size(n);
      const nx = columnX[c]! + (columnWidth[c]! - w) / 2;
      const outCount = n.kind === "ref" ? n.nOut : 1;
      placed.set(n.id, {
        id: n.id,
        kind: n.kind,
        x: r1(nx),
        y: r1(y),
        w,
        h,
        label: n.kind === "ref" ? nameOf(n.chipId) : "",
        ins: n.ins.map((_, k) => ({ x: r1(nx), y: r1(y + ((2 * k + 1) * h) / (2 * n.ins.length)) })),
        outs: Array.from({ length: outCount }, (_, k) => ({ x: r1(nx + w), y: r1(y + ((2 * k + 1) * h) / (2 * outCount)) })),
      });
      y += h + NODE_GAP;
    }
  }

  const outPins = Array.from({ length: design.nOut }, (_, index) => {
    const y = middle + (index - (design.nOut - 1) / 2) * PIN_GAP;
    return { index, x: outX + PIN_PORT, y, port: { x: outX, y } };
  });

  const wires: LaidWire[] = [];
  let loops = 0;
  const lanes = new Map<number, number>();
  const connect = (source: Source | null, to: Port, target: Target, key: string) => {
    const from = sourceAt(source);
    if (source === null || from === undefined) return;
    if (to.x > from.x + 8) {
      const used = lanes.get(Math.round(to.x)) ?? 0;
      lanes.set(Math.round(to.x), used + 1);
      const turn = Math.max(from.x + 8, to.x - 14 - LANE * (used % 6));
      wires.push({ key, source, target, d: `M${r1(from.x)} ${r1(from.y)}H${r1(turn)}V${r1(to.y)}H${r1(to.x)}` });
    } else {
      const under = MARGIN + core + 16 + LANE * loops;
      const out = from.x + 10 + LANE * loops;
      const back = to.x - 14 - LANE * loops;
      loops += 1;
      wires.push({ key, source, target, d: `M${r1(from.x)} ${r1(from.y)}H${r1(out)}V${r1(under)}H${r1(back)}V${r1(to.y)}H${r1(to.x)}` });
    }
  };
  for (const n of design.nodes) {
    const laid = placed.get(n.id);
    if (laid === undefined || !byId.has(n.id)) continue;
    n.ins.forEach((s, port) => connect(s, laid.ins[port]!, { node: n.id, port }, `${n.id}.${port}`));
  }
  design.outs.forEach((s, index) => connect(s, outPins[index]!.port, { out: index }, `out.${index}`));

  return {
    width: r1(outX + PIN_PORT + 14 + 70 + MARGIN),
    height: r1(MARGIN * 2 + core + (loops > 0 ? 16 + LANE * loops : 0)),
    nodes: design.nodes.map((n) => placed.get(n.id)!).filter((n) => n !== undefined),
    inPins: inPins.map((p) => ({ ...p, y: r1(p.y), port: { x: p.port.x, y: r1(p.port.y) } })),
    fixed: fixed.map((p) => ({ ...p, y: r1(p.y), port: { x: p.port.x, y: r1(p.port.y) } })),
    outPins: outPins.map((p) => ({ ...p, y: r1(p.y), port: { x: p.port.x, y: r1(p.port.y) } })),
    wires,
  };
}
