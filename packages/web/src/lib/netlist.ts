/**
 * A TapeOut netlist (TAP-02), read into records. Signals are numbered in one sequence: 0 is the
 * constant low, 1 the constant high, then the chip's inputs, then every record's outputs in order.
 * A chip's outputs are its last signals.
 */
export type NetRecord =
  | { kind: "nand"; a: number; b: number; out: number }
  | { kind: "latch"; d: number; out: number }
  | { kind: "ref"; processor: string; chipId: number; ins: number[]; firstOut: number; nOut: number };

export interface ParsedNetlist {
  records: NetRecord[];
  /** One past the last signal. */
  signalCount: number;
}

const NAND = 0x00;
const LATCH = 0x01;
const REF = 0x02;
const REF_HEAD = 31;

export const FIRST_INPUT = 2;

function bytesOf(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) throw new Error("netlist is not hex");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(2 * i, 2 * i + 2), 16);
  return out;
}

const u24 = (b: Uint8Array, at: number) => (b[at]! << 16) | (b[at + 1]! << 8) | b[at + 2]!;

export function parseNetlist(hex: string, nIn: number): ParsedNetlist {
  const b = bytesOf(hex);
  const records: NetRecord[] = [];
  let next = FIRST_INPUT + nIn;
  let p = 0;
  while (p < b.length) {
    const kind = b[p]!;
    if (kind === NAND) {
      if (p + 7 > b.length) throw new Error(`netlist cut short at byte ${p}`);
      records.push({ kind: "nand", a: u24(b, p + 1), b: u24(b, p + 4), out: next++ });
      p += 7;
    } else if (kind === LATCH) {
      if (p + 4 > b.length) throw new Error(`netlist cut short at byte ${p}`);
      records.push({ kind: "latch", d: u24(b, p + 1), out: next++ });
      p += 4;
    } else if (kind === REF) {
      if (p + REF_HEAD > b.length) throw new Error(`netlist cut short at byte ${p}`);
      const count = b[p + 29]!;
      const nOut = b[p + 30]!;
      const end = p + REF_HEAD + 3 * count;
      if (end > b.length) throw new Error(`netlist cut short at byte ${p}`);
      let chipId = 0;
      for (let i = 21; i < 29; i++) chipId = chipId * 256 + b[p + i]!;
      const processor = "0x" + [...b.slice(p + 1, p + 21)].map((v) => v.toString(16).padStart(2, "0")).join("");
      const ins: number[] = [];
      for (let i = 0; i < count; i++) ins.push(u24(b, p + REF_HEAD + 3 * i));
      records.push({ kind: "ref", processor, chipId, ins, firstOut: next, nOut });
      next += nOut;
      p = end;
    } else {
      throw new Error(`unknown record ${kind} at byte ${p}`);
    }
  }
  return { records, signalCount: next };
}
