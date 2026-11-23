import { createPublicClient, fallback, http, parseAbi, type Hex, type PublicClient } from "viem";
import { RPC_URLS, XLAYER_CHAIN_ID } from "./site.ts";

export { XLAYER_CHAIN_ID };
export const SILLU_CIRCUITS = "0x99081e1D0CE916Cd5b2c53e769DFC3B000BFE9A4" as const;
export const LESSON_BOOK = "0xDd0e0ae4aE5103D9aad41fc2a483FcC0eA98A668" as const;
export const GRADER = "0xA31268555BF9da44d6efe5F812a2B4A21C48eD9D" as const;
export const FAB = "0x223A525F6C129A56049e91f1469E41474a0E9528" as const;
export const CREDENTIAL = "0x7488BcbFc997737129df58F6A929423df51EE454" as const;
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

export const courseAbi = parseAbi([
  "struct Lesson { uint32 nIn; uint32 nOut; bool stateful; uint32 runs; uint32 tests; uint32 fixedTests; uint32 beats; uint32 maxParts; uint32 maxGates; uint32 maxStateBits; uint32 maxReuses; uint32 maxNetlistBytes; uint32 gasPerBeat; bool retired; }",
  "function lessonCount() view returns (uint256)",
  "function lesson(uint256) view returns (Lesson)",
  "function nameOf(uint256) view returns (string)",
  "function requiredLessons(uint256) view returns (uint256[])",
  "function rowsOf(uint256) view returns (bytes)",
  "function priceOf(uint256) view returns (uint256)",
  "function isFree(uint256) view returns (bool)",
  "function nextId() view returns (uint256)",
  "function netlist(uint256 circuitId) view returns (bytes)",
  "function circuitInfo(uint256 circuitId) view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)",
]);

/** One lesson as the LessonBook and the Fab hold it. `place` is where it sits in the course. */
export interface CourseLesson {
  place: number;
  id: number;
  name: string;
  nIn: number;
  nOut: number;
  stateful: boolean;
  runs: number;
  tests: number;
  fixedTests: number;
  beats: number;
  maxParts: number;
  maxGates: number;
  maxStateBits: number;
  maxReuses: number;
  maxNetlistBytes: number;
  requires: number[];
  priceWei: bigint;
  free: boolean;
}

let shared: PublicClient | undefined;

export function chainClient(): PublicClient {
  shared ??= createPublicClient({
    transport: fallback(RPC_URLS.map((url) => http(url, { timeout: 10_000, retryCount: 1 }))),
  });
  return shared;
}

/**
 * The course, read from the chain and put in order. Lessons are never edited, only retired and
 * added again, so the order is not the order of ids: the first lesson is the live one that requires
 * nothing, and each next one is the live lesson that requires exactly the one before it.
 */
export async function loadCourse(client: PublicClient = chainClient()): Promise<CourseLesson[]> {
  if ((await client.getChainId()) !== XLAYER_CHAIN_ID) throw new Error("not X Layer mainnet");
  const count = Number(await client.readContract({ address: LESSON_BOOK, abi: courseAbi, functionName: "lessonCount" }));
  const ids = Array.from({ length: count }, (_, i) => BigInt(i + 1));
  const book = { address: LESSON_BOOK, abi: courseAbi } as const;
  const fab = { address: FAB, abi: courseAbi } as const;
  const read = await client.multicall({
    multicallAddress: MULTICALL3,
    allowFailure: false,
    contracts: ids.flatMap((id) => [
      { ...book, functionName: "lesson", args: [id] } as const,
      { ...book, functionName: "nameOf", args: [id] } as const,
      { ...book, functionName: "requiredLessons", args: [id] } as const,
      { ...fab, functionName: "priceOf", args: [id] } as const,
      { ...fab, functionName: "isFree", args: [id] } as const,
    ]),
  });

  const live: Omit<CourseLesson, "place">[] = [];
  ids.forEach((id, i) => {
    const spec = read[5 * i] as { retired: boolean } & Record<string, number | boolean>;
    if (spec.retired) return;
    live.push({
      id: Number(id),
      name: read[5 * i + 1] as string,
      nIn: spec.nIn as number,
      nOut: spec.nOut as number,
      stateful: spec.stateful as boolean,
      runs: spec.runs as number,
      tests: spec.tests as number,
      fixedTests: spec.fixedTests as number,
      beats: spec.beats as number,
      maxParts: spec.maxParts as number,
      maxGates: spec.maxGates as number,
      maxStateBits: spec.maxStateBits as number,
      maxReuses: spec.maxReuses as number,
      maxNetlistBytes: spec.maxNetlistBytes as number,
      requires: (read[5 * i + 2] as readonly bigint[]).map(Number),
      priceWei: read[5 * i + 3] as bigint,
      free: read[5 * i + 4] as boolean,
    });
  });

  const course: CourseLesson[] = [];
  let next = live.find((l) => l.requires.length === 0);
  while (next !== undefined) {
    course.push({ ...next, place: course.length + 1 });
    const previous = next.id;
    next = live.find((l) => l.requires.length === 1 && l.requires[0] === previous);
  }
  return course;
}

/** A lesson's stored rows: for each run and each beat, the input bytes then the expected output bytes. */
export async function loadRows(lessonId: number, client: PublicClient = chainClient()): Promise<Hex> {
  return client.readContract({ address: LESSON_BOOK, abi: courseAbi, functionName: "rowsOf", args: [BigInt(lessonId)] });
}
