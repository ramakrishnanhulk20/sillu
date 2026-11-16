import { hexToBigInt, keccak256, recoverTypedDataAddress, slice, type Address, type Hex } from "viem";
import { RelayError } from "./errors";
import type { Identity } from "./privy";
import type { FreeTapeOut } from "./schema";

/** The Fab's EIP-712 domain, as read from the Fab itself. */
export interface FabDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: Address;
}

/** The Design type, field for field the Fab's DESIGN_TYPEHASH. */
export const DESIGN_TYPES = {
  Design: [
    { name: "learner", type: "address" },
    { name: "lessonId", type: "uint256" },
    { name: "netlistHash", type: "bytes32" },
    { name: "nIn", type: "uint32" },
    { name: "nOut", type: "uint32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const HALF_N = N / 2n;

/**
 * Refuses a signature the Fab would refuse: anything but 65 bytes, v other than 27 or 28, r out of
 * range, or a high s (the malleable twin of a valid signature). The library that recovers the signer
 * accepts v of 0 or 1 and high s, so without this the relay and the Fab would disagree.
 * @throws RelayError BAD_SIGNATURE.
 */
export function assertCanonicalSignature(signature: Hex): void {
  if (signature.length !== 132) throw new RelayError("BAD_SIGNATURE", "length");
  const r = hexToBigInt(slice(signature, 0, 32));
  const s = hexToBigInt(slice(signature, 32, 64));
  const v = Number(hexToBigInt(slice(signature, 64, 65)));
  if (v !== 27 && v !== 28) throw new RelayError("BAD_SIGNATURE", "v");
  if (r === 0n || r >= N || s === 0n || s > HALF_N) throw new RelayError("BAD_SIGNATURE", "malleable");
}

/**
 * Recovers who signed a design under the Fab's own domain and checks it is the learner the design
 * names, a wallet linked to the signed-in identity, and that the netlist sent is the netlist signed.
 * The learner is always the recovered address, never a request field taken on trust (R1, R2).
 * @returns The signer, checksummed.
 * @throws RelayError BAD_SIGNATURE for a malformed signature, a signer other than design.learner, or
 *         a netlist whose hash is not design.netlistHash; WALLET_NOT_LINKED for a signer the
 *         identity does not hold.
 */
export async function recoverLearner(req: FreeTapeOut, domain: FabDomain, identity: Identity): Promise<Address> {
  assertCanonicalSignature(req.signature);
  let signer: Address;
  try {
    signer = await recoverTypedDataAddress({
      domain,
      types: DESIGN_TYPES,
      primaryType: "Design",
      message: req.design,
      signature: req.signature,
    });
  } catch {
    throw new RelayError("BAD_SIGNATURE", "recover");
  }
  // Both sides are checksummed by the same function: getAddress in the schema, and viem's recovery.
  if (signer !== req.design.learner) throw new RelayError("BAD_SIGNATURE", "wrong_signer");
  if (!identity.wallets.has(signer)) throw new RelayError("WALLET_NOT_LINKED");
  if (keccak256(req.netlist) !== req.design.netlistHash) throw new RelayError("BAD_SIGNATURE", "netlist_hash");
  return signer;
}
