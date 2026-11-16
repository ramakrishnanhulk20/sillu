import { z } from "zod";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { RelayError } from "./errors";

/** The largest request body the relay reads, in bytes. */
export const MAX_BODY_BYTES = 8 * 1024;
/** The longest netlist the relay accepts, in bytes. Every lesson's own limit is far below this. */
export const MAX_NETLIST_BYTES = 3_000;

/** The Fab's Design struct, exactly as it is signed and sent. */
export interface Design {
  learner: Address;
  lessonId: bigint;
  netlistHash: Hex;
  nIn: number;
  nOut: number;
  nonce: bigint;
  deadline: bigint;
}

export interface FreeTapeOut {
  design: Design;
  signature: Hex;
  netlist: Hex;
}

// A JSON number is safe only up to 2^53, so larger values must come as decimal strings.
function uint(bits: number) {
  const max = (1n << BigInt(bits)) - 1n;
  return z
    .union([z.string().regex(/^(0|[1-9][0-9]{0,77})$/), z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)])
    .transform((v) => BigInt(v))
    .refine((v) => v <= max, "range");
}

const hexBytes = (min: number, max: number) =>
  z
    .string()
    .refine((v) => v.length >= 2 + 2 * min && v.length <= 2 + 2 * max && /^0x([0-9a-fA-F]{2})*$/.test(v), "hex")
    .transform((v) => v.toLowerCase() as Hex);

const designSchema = z.strictObject({
  learner: z
    .string()
    .refine((v) => isAddress(v, { strict: true }), "address")
    .transform((v) => getAddress(v)),
  lessonId: uint(256),
  netlistHash: hexBytes(32, 32),
  nIn: uint(32).transform(Number),
  nOut: uint(32).transform(Number),
  nonce: uint(256),
  deadline: uint(256),
});

const requestSchema = z.strictObject({
  design: designSchema,
  signature: hexBytes(65, 65),
  netlist: hexBytes(1, MAX_NETLIST_BYTES),
});

/**
 * Checks a free tape-out request against the schema: every field present and nothing else, integers
 * in their Solidity ranges, hex of the right length. Hex comes back lower case and the learner
 * checksummed, so later comparisons see one form. Throws RelayError BAD_REQUEST on any problem.
 */
export function parseFreeTapeOut(input: unknown): FreeTapeOut {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) throw new RelayError("BAD_REQUEST", "schema");
  return parsed.data;
}

/** The request back in its JSON form, for handing to the sender, which parses it again. */
export function toWire(req: FreeTapeOut): unknown {
  const d = req.design;
  return {
    design: {
      learner: d.learner,
      lessonId: d.lessonId.toString(),
      netlistHash: d.netlistHash,
      nIn: d.nIn,
      nOut: d.nOut,
      nonce: d.nonce.toString(),
      deadline: d.deadline.toString(),
    },
    signature: req.signature,
    netlist: req.netlist,
  };
}

/**
 * Reads a JSON body of at most `maxBytes`, counting the bytes as they arrive, so a body sent without
 * a Content-Length, or with a false one, is cut off at the limit. Throws RelayError TOO_LARGE above
 * the limit and BAD_REQUEST for a body that is not JSON.
 */
export async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^[0-9]{1,10}$/.test(declared)) throw new RelayError("BAD_REQUEST", "content_length");
    if (Number(declared) > maxBytes) throw new RelayError("TOO_LARGE");
  }
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json(\s*;.*)?$/i.test(type)) throw new RelayError("BAD_REQUEST", "content_type");
  if (request.body === null) throw new RelayError("BAD_REQUEST", "empty");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new RelayError("TOO_LARGE");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    throw new RelayError("BAD_REQUEST", "json");
  }
}
