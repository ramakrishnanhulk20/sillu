import { hexToBytes, type Hex } from "viem";

/** The parts a netlist burns at tape-out, and the chips it reuses. */
export interface PartCount {
  nands: number;
  latches: number;
  reuses: number;
}

// TapeOut's record lengths, the same as the Fab's NetlistReader: NAND 7 bytes, LATCH 4, REF 31 plus 3
// per input, with the input count at byte 29 of a REF record.
const NAND = 0x00;
const LATCH = 0x01;
const REF = 0x02;

/**
 * Walks a netlist exactly as the Fab's NetlistReader.count does. Used only to price the chip against
 * the Fab's BEM float before sending; the Fab counts again on chain and the simulation is the last
 * word, so a disagreement can only refuse a request, never spend on one.
 * @returns The counts, or undefined when the records do not fill the netlist exactly.
 */
export function countParts(netlist: Hex): PartCount | undefined {
  const nl = hexToBytes(netlist);
  const count: PartCount = { nands: 0, latches: 0, reuses: 0 };
  let p = 0;
  while (p < nl.length) {
    const kind = nl[p]!;
    let end: number;
    if (kind === NAND) {
      end = p + 7;
      count.nands++;
    } else if (kind === LATCH) {
      end = p + 4;
      count.latches++;
    } else if (kind === REF) {
      if (p + 31 > nl.length) return undefined;
      end = p + 31 + 3 * nl[p + 29]!;
      count.reuses++;
    } else {
      return undefined;
    }
    if (end > nl.length) return undefined;
    p = end;
  }
  return count;
}

/** What the Fab pays in BEM for a chip's parts, priced the way Fab._buyParts prices a purchase. */
export function bemCost(parts: PartCount, mintPrice: bigint, protocolFee: bigint): bigint {
  const purchases = (parts.nands > 0 ? 1n : 0n) + (parts.latches > 0 ? 1n : 0n);
  return mintPrice * BigInt(parts.nands + parts.latches) + protocolFee * purchases;
}
