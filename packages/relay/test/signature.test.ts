// Covers recoverLearner and assertCanonicalSignature against the Fab's domain. Does not cover reading
// that domain from the chain (route.test.ts) or the Fab's own digest, which the fork test compares.
import { describe, expect, it } from "vitest";
import { concat, keccak256, numberToHex, slice, hexToBigInt, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { RelayError } from "../src/errors";
import { DESIGN_TYPES, recoverLearner, type FabDomain } from "../src/signature";
import { parseFreeTapeOut, type FreeTapeOut } from "../src/schema";

const domain: FabDomain = {
  name: "Sillu Fab",
  version: "1",
  chainId: 196,
  verifyingContract: "0x223A525F6C129A56049e91f1469E41474a0E9528",
};
const NOT_GATE: Hex = "0x00000002000002";
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

async function signed(key = generatePrivateKey(), d: FabDomain = domain, netlist: Hex = NOT_GATE) {
  const account = privateKeyToAccount(key);
  const design = {
    learner: account.address,
    lessonId: 1n,
    netlistHash: keccak256(NOT_GATE),
    nIn: 1,
    nOut: 1,
    nonce: 0n,
    deadline: 1_900_000_000n,
  };
  const signature = await account.signTypedData({ domain: d, types: DESIGN_TYPES, primaryType: "Design", message: design });
  const req: FreeTapeOut = parseFreeTapeOut({
    design: { ...design, lessonId: "1", nonce: "0", deadline: "1900000000" },
    signature,
    netlist,
  });
  return { account, req, identity: { sub: "did:privy:a", wallets: new Set([account.address]) } };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof RelayError ? err.code : "THREW_OTHER";
  }
  return "PASSED";
}

describe("recoverLearner", () => {
  it("returns the learner who signed under the Fab's domain", async () => {
    const { account, req, identity } = await signed();
    expect(await recoverLearner(req, domain, identity)).toBe(account.address);
  });

  it("refuses a design signed by a wallet other than its learner", async () => {
    const { req, identity } = await signed();
    const other = await signed();
    const forged = { ...req, signature: other.req.signature };
    expect(await codeOf(recoverLearner(forged, domain, identity))).toBe("BAD_SIGNATURE");
  });

  it("refuses a signature made for another chain or another Fab", async () => {
    for (const d of [{ ...domain, chainId: 1 }, { ...domain, verifyingContract: "0x0000000000000000000000000000000000000001" as const }]) {
      const { req, identity } = await signed(undefined, d);
      expect(await codeOf(recoverLearner(req, domain, identity))).toBe("BAD_SIGNATURE");
    }
  });

  it("refuses a signer the identity has not linked", async () => {
    const { req } = await signed();
    const stranger = { sub: "did:privy:b", wallets: new Set([privateKeyToAccount(generatePrivateKey()).address]) };
    expect(await codeOf(recoverLearner(req, domain, stranger))).toBe("WALLET_NOT_LINKED");
  });

  it("refuses a netlist that is not the one signed", async () => {
    const { req, identity } = await signed(undefined, domain, "0x00000002000003");
    expect(await codeOf(recoverLearner(req, domain, identity))).toBe("BAD_SIGNATURE");
  });

  it("refuses the malleable twin and a v of 0 or 1, as the Fab does", async () => {
    const { req, identity } = await signed();
    const r = slice(req.signature, 0, 32);
    const s = hexToBigInt(slice(req.signature, 32, 64));
    const v = Number(hexToBigInt(slice(req.signature, 64, 65)));
    const twin = concat([r, numberToHex(N - s, { size: 32 }), numberToHex(v === 27 ? 28 : 27, { size: 1 })]);
    const zeroV = concat([r, numberToHex(s, { size: 32 }), numberToHex(v - 27, { size: 1 })]);
    for (const signature of [twin, zeroV]) {
      expect(await codeOf(recoverLearner({ ...req, signature }, domain, identity))).toBe("BAD_SIGNATURE");
    }
  });
});
