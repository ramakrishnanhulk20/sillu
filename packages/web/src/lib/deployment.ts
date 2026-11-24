import { CREDENTIAL, FAB, GRADER, LESSON_BOOK, MULTICALL3, SILLU_CIRCUITS } from "./course.ts";

/** One contract the docs name. `verified` is true when Sourcify holds its exact source. */
export interface Deployed {
  key: string;
  name: string;
  address: string;
  job: string;
  verified: boolean;
}

/**
 * Sillu's own contracts on X Layer mainnet (chain 196), in the order they depend on each other.
 * scripts/check-docs.ts holds every address here against the deployment record in
 * packages/contracts/deployments/xlayer-mainnet.json.
 */
export const SILLU_CONTRACTS: Deployed[] = [
  { key: "treasury", name: "SilluTreasury", address: "0x27CD8ceeA211C11Beaa2869A5705637ED65635AD", job: "Created the Sillu processor and forwards its part income to one fixed payout address. No owner.", verified: true },
  { key: "lessonBook", name: "LessonBook", address: LESSON_BOOK, job: "The lessons: pins, limits, and the tests a chip must pass, stored on chain.", verified: true },
  { key: "fab", name: "Fab", address: FAB, job: "The only door to a Sillu chip. Buys the parts, tapes out, records who made the chip, sends it to the Grader.", verified: true },
  { key: "grader", name: "Grader", address: GRADER, job: "Runs a chip against its lesson's tests on chain and records the result for good.", verified: true },
  { key: "credential", name: "Credential", address: CREDENTIAL, job: "One token per learner per lesson passed. It cannot be moved.", verified: true },
  { key: "evalProbe", name: "EvalProbe", address: "0x544469AD0f6E0655a1f3EffD47b0009d50F701B8", job: "Runs a chip from a contract and measures the gas. Used for the numbers in these docs.", verified: true },
  { key: "courseRevision", name: "CourseRevision", address: "0x41a05Ee7Dca342e1c040BFc280D94D4Cd077325b", job: "Replaced five lessons in one transaction on 23 November 2026. It holds no power now.", verified: true },
];

/** TapeOut's contracts that Sillu builds on. They are TapeOut's, not ours. */
export const TAPEOUT_CONTRACTS: Deployed[] = [
  { key: "circuits", name: "Sillu processor, circuits", address: SILLU_CIRCUITS, job: "Every Sillu chip lives here: its wiring, and the functions that run it. TapeOut processor number 417.", verified: false },
  { key: "parts", name: "Sillu processor, parts", address: "0x80a7EB72bC4E559c47304Efe6a0f6e73717df5Cb", job: "The NAND and LATCH parts a chip is burned from.", verified: false },
  { key: "factory", name: "TapeOut processor factory", address: "0x1f09DAeFA827f02CBb40967cc91b259763760761", job: "Created the Sillu processor.", verified: false },
  { key: "bem", name: "BEM token", address: "0x60e62Efa9405d6873C5deaBD4E6CC91c25363952", job: "TapeOut's token. Parts are priced in it.", verified: false },
  { key: "multicall", name: "Multicall3", address: MULTICALL3, job: "Lets a page ask many questions in one free read. Not TapeOut's or ours: the standard deployment.", verified: false },
];

export const sourcifyUrl = (address: string) => `https://repo.sourcify.dev/196/${address}`;
